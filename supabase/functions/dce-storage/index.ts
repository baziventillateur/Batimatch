// Stockage S3 (Cloudflare R2) des pièces du dossier de consultation.
// Les fichiers ne transitent pas par ici : la fonction vérifie les droits puis donne des liens signés
// de courte durée, et le navigateur envoie ou lit directement dans R2.
//   • envoi : simple (≤ 16 Mo) ou en plusieurs morceaux de 10 Mo (multipart S3), réservé à l'acheteur du projet ;
//   • lecture et téléchargement : à qui peut lire la ligne dans consultation_files (règles de la base) ;
//   • suppression : la ligne est supprimée avec les droits de l'appelant, puis l'objet.
// Tant que les secrets R2 ne sont pas posés, « config » répond { r2: false } et l'appli garde le stockage Supabase.
import { createClient } from 'jsr:@supabase/supabase-js@2'
import { AwsClient } from 'npm:aws4fetch@1.0.20'

const env = (k: string) => Deno.env.get(k) ?? ''
const ACCOUNT = env('R2_ACCOUNT_ID')
const BUCKET = env('R2_BUCKET') || 'batimatch-dce'
const READY = !!(ACCOUNT && env('R2_ACCESS_KEY_ID') && env('R2_SECRET_ACCESS_KEY'))
const aws = READY ? new AwsClient({ accessKeyId: env('R2_ACCESS_KEY_ID'), secretAccessKey: env('R2_SECRET_ACCESS_KEY'), service: 's3', region: 'auto' }) : null
const ENDPOINT = `https://${ACCOUNT}.r2.cloudflarestorage.com/${BUCKET}`
const SINGLE_MAX = 16 * 1024 * 1024
const PART_SIZE = 10 * 1024 * 1024
const FILE_MAX = 5 * 1024 * 1024 * 1024

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } })
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const objectUrl = (key: string) => `${ENDPOINT}/${key.split('/').map(encodeURIComponent).join('/')}`
const safeName = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-zA-Z0-9._-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 120) || 'fichier'

/** Lien signé dans l'adresse (valable `seconds`) */
async function presign(method: string, url: string, seconds: number, query: Record<string, string> = {}) {
  const u = new URL(url)
  for (const [k, v] of Object.entries(query)) u.searchParams.set(k, v)
  u.searchParams.set('X-Amz-Expires', String(seconds))
  const signed = await aws!.sign(u.toString(), { method, aws: { signQuery: true } })
  return signed.url
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  if (req.method !== 'POST') return json({ error: 'method' }, 405)
  const body = await req.json().catch(() => null)
  const action = body?.action
  if (action === 'config') return json({ r2: READY })
  if (!READY) return json({ error: 'Stockage R2 non configuré.' }, 503)

  const auth = req.headers.get('Authorization') ?? ''
  const admin = createClient(env('SUPABASE_URL'), env('SUPABASE_SERVICE_ROLE_KEY'))
  // Client aux droits de l'appelant : les règles de la base décident de la lecture et de la suppression
  const asUser = createClient(env('SUPABASE_URL'), env('SUPABASE_ANON_KEY'), { global: { headers: { Authorization: auth } } })
  const { data: who } = await admin.auth.getUser(auth.replace(/^Bearer\s+/i, ''))
  const user = who?.user
  if (!user) return json({ error: 'auth' }, 401)

  /** L'appelant est l'acheteur du projet de cette clé (<projet>/<lot|common>/<id>/<nom>) */
  const ownsKey = async (key: unknown) => {
    if (typeof key !== 'string') return false
    const [pid, scope, id] = key.split('/')
    if (!UUID.test(pid ?? '') || !UUID.test(id ?? '') || !(scope === 'common' || UUID.test(scope ?? ''))) return false
    const { data: p } = await admin.from('projects').select('id').eq('id', pid).eq('owner_id', user.id).maybeSingle()
    if (!p) return false
    if (scope === 'common') return true
    const { data: l } = await admin.from('lots').select('id').eq('id', scope).eq('project_id', pid).maybeSingle()
    return !!l
  }

  if (action === 'start') {
    const { projectId, lotId, name, size, type } = body ?? {}
    if (typeof name !== 'string' || typeof size !== 'number' || size <= 0) return json({ error: 'request' }, 400)
    if (size > FILE_MAX) return json({ error: 'Fichier de plus de 5 Go.' }, 413)
    const key = `${projectId}/${lotId ?? 'common'}/${crypto.randomUUID()}/${safeName(name)}`
    if (!(await ownsKey(key))) return json({ error: 'forbidden' }, 403)
    const contentType = typeof type === 'string' && type ? type : 'application/octet-stream'
    if (size <= SINGLE_MAX) return json({ key, mode: 'single', url: await presign('PUT', objectUrl(key), 3600) })
    const res = await aws!.fetch(`${objectUrl(key)}?uploads`, { method: 'POST', headers: { 'Content-Type': contentType } })
    const uploadId = (await res.text()).match(/<UploadId>([^<]+)<\/UploadId>/)?.[1]
    if (!res.ok || !uploadId) return json({ error: 'Envoi impossible pour le moment.' }, 502)
    return json({ key, mode: 'multipart', uploadId, partSize: PART_SIZE })
  }

  if (action === 'parts') {
    const { key, uploadId, numbers } = body ?? {}
    if (typeof uploadId !== 'string' || !Array.isArray(numbers) || numbers.length > 50 || !(await ownsKey(key))) return json({ error: 'forbidden' }, 403)
    const urls: Record<number, string> = {}
    for (const n of numbers) if (Number.isInteger(n) && n >= 1 && n <= 10000) urls[n] = await presign('PUT', objectUrl(key), 3600, { partNumber: String(n), uploadId })
    return json({ urls })
  }

  if (action === 'complete') {
    const { key, uploadId, parts } = body ?? {}
    if (typeof uploadId !== 'string' || !Array.isArray(parts) || !(await ownsKey(key))) return json({ error: 'forbidden' }, 403)
    const xml = `<CompleteMultipartUpload>${parts
      .sort((a: { n: number }, b: { n: number }) => a.n - b.n)
      .map((p: { n: number; etag: string }) => `<Part><PartNumber>${p.n}</PartNumber><ETag>${String(p.etag).replace(/[<>&]/g, '')}</ETag></Part>`)
      .join('')}</CompleteMultipartUpload>`
    const res = await aws!.fetch(`${objectUrl(key)}?uploadId=${encodeURIComponent(uploadId)}`, { method: 'POST', body: xml, headers: { 'Content-Type': 'application/xml' } })
    const text = await res.text()
    if (!res.ok || /<Error>/.test(text)) return json({ error: 'Assemblage du fichier impossible.' }, 502)
    return json({ ok: true })
  }

  if (action === 'abort' || action === 'discard') {
    const { key, uploadId } = body ?? {}
    if (!(await ownsKey(key))) return json({ error: 'forbidden' }, 403)
    // Un objet déjà référencé dans le dossier ne s'efface que par « delete »
    const { data: used } = await admin.from('consultation_files').select('id').eq('path', key).maybeSingle()
    if (used) return json({ error: 'used' }, 409)
    const url = action === 'abort' && typeof uploadId === 'string' ? `${objectUrl(key)}?uploadId=${encodeURIComponent(uploadId)}` : objectUrl(key)
    await aws!.fetch(url, { method: 'DELETE' })
    return json({ ok: true })
  }

  if (action === 'url') {
    const { id, download } = body ?? {}
    if (typeof id !== 'string' || !UUID.test(id)) return json({ error: 'request' }, 400)
    const { data: f } = await asUser.from('consultation_files').select('path, name, storage').eq('id', id).maybeSingle()
    if (!f || f.storage !== 'r2') return json({ error: 'Fichier introuvable.' }, 404)
    const disposition = `${download ? 'attachment' : 'inline'}; filename*=UTF-8''${encodeURIComponent(f.name)}`
    return json({ url: await presign('GET', objectUrl(f.path), 3600, { 'response-content-disposition': disposition }) })
  }

  if (action === 'delete') {
    const { id } = body ?? {}
    if (typeof id !== 'string' || !UUID.test(id)) return json({ error: 'request' }, 400)
    const { data: gone } = await asUser.from('consultation_files').delete().eq('id', id).select('path, storage').maybeSingle()
    if (!gone) return json({ error: 'Suppression impossible.' }, 403)
    if (gone.storage === 'r2') await aws!.fetch(objectUrl(gone.path), { method: 'DELETE' })
    return json({ ok: true })
  }

  return json({ error: 'action' }, 400)
})
