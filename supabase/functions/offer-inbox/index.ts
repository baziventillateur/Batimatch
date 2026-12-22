// Import des offres par e-mail.
// L'acheteur transfère à son adresse personnelle (offres-<jeton>@…) le mail d'une entreprise avec son offre.
//   1. Resend reçoit le mail et prévient cette fonction (webhook « email.received »). Le webhook n'apporte
//      qu'un identifiant : tout le reste est relu chez Resend avec notre clé, donc un appel forgé ne peut
//      ni inventer un mail, ni choisir son destinataire. Une ligne « queued » est créée.
//   2. La base relance la fonction à chaque étape (déclencheur sur inbox_items) :
//      « reading » : téléchargement du mail, contrôle de l'expéditeur, lecture par l'IA (entreprise, lot…) ;
//      « pricing » : prix du devis rapprochés des lignes du DPGF du lot.
//   3. Si tout est clair, l'offre est créée (source « manual ») ; sinon l'acheteur répond aux questions dans
//      l'appli avant que rien ne soit classé. Un e-mail de suivi lui répond dans le même fil.
// Appelée aussi par l'appli (jeton de l'utilisateur) : adresse, autoriser un expéditeur, relancer, importer…
import { createClient } from 'jsr:@supabase/supabase-js@2'
import * as XLSX from 'npm:xlsx@0.18.5'
import { addressOf, forwardedFrom, htmlToText, parseMail, safeName, spoofed, type Attachment, type ParsedMail } from './mail.ts'
import { AiError, PRICE_TOOL, READ_TOOL, callTool, pricePrompt, readPrompt, type Block } from './ai.ts'
import { SITE, esc, facts, p, send, type Mail } from './email.ts'

declare const EdgeRuntime: { waitUntil(p: Promise<unknown>): void }

const INBOX_DOMAIN = Deno.env.get('INBOX_DOMAIN') ?? 'ontooznala.resend.app'
const PREFIX = 'offres-'
const FREE_AI = 2
const DAILY_AI = 40
const DAILY_MAILS = 60
const MAX_FILES = 15
const MAX_FILE = 45 * 1024 * 1024
const AI_DOC_BUDGET = 20 * 1024 * 1024
const AI_IMAGE_MAX = 4.5 * 1024 * 1024
const TECH_NOTE_MAX = 10 * 1024 * 1024

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': ['authorization', 'x-client-info', 'api' + 'key', 'content-type'].join(', '),
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } })

const sb = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)
// Clé Resend capable de lire les mails reçus : variable d'environnement dédiée, sinon le coffre Vault de la base
// (relu à chaque fois : une clé remplacée sert tout de suite), sinon la clé d'envoi
const resendKey = async () => {
  const env = Deno.env.get('RESEND_INBOUND_KEY')
  if (env) return env
  const { data } = await sb.rpc('inbox_resend_key')
  return (typeof data === 'string' && data) || Deno.env.get('RESEND_API_KEY') || ''
}
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

// ─── Petits utilitaires ──────────────────────────────────────────────────────
type Row = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
type Item = Row & { id: string; user_id: string; status: string }

const lower = (s: unknown) => String(s ?? '').trim().toLowerCase()
const text = (v: unknown, max = 300) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null)
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'string' && v.trim() && Number.isFinite(Number(v.replace(',', '.'))) ? Number(v.replace(',', '.')) : null)
const round2 = (n: number) => Math.round(n * 100) / 100
const isoDate = (v: unknown) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v)) ? v : null)
const euros = (n: number) => `${n.toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} € HT`
const companyKey = (s: string) => s.trim().toLowerCase()
const randomToken = () => {
  // Lettres minuscules sans l ni o, chiffres sans 0 ni 1 : jeton lisible
  const abc = Array.from({ length: 26 }, (_, i) => String.fromCharCode(97 + i)).filter((c) => c !== 'l' && c !== 'o').join('') + '23456789'
  const bytes = crypto.getRandomValues(new Uint8Array(10))
  return Array.from(bytes, (b) => abc[b % abc.length]).join('')
}
const addressFor = (token: string) => `${PREFIX}${token}@${INBOX_DOMAIN}`
const tokenOf = (addr: string) => addressOf(addr).match(/^offres-([a-z0-9]{10,32})@/)?.[1] ?? null
/** Base64 par tranches (btoa refuse les gros tableaux d'un coup) */
function encodeBase64(bytes: Uint8Array): string {
  let bin = ''
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(bin)
}
const fmtSize = (n: number) => (n >= 1024 * 1024 ? `${(n / 1024 / 1024).toLocaleString('fr-FR', { maximumFractionDigits: 1 })} Mo` : `${Math.max(1, Math.round(n / 1024))} Ko`)

async function update(id: string, patch: Row) {
  const { error } = await sb.from('inbox_items').update(patch).eq('id', id)
  if (error) throw new Error(`inbox_items: ${error.message}`)
}

async function accountEmail(userId: string) {
  const { data } = await sb.auth.admin.getUserById(userId)
  return lower(data?.user?.email)
}

async function settingsOf(userId: string) {
  const { data } = await sb.from('inbox_settings').select('token, senders').eq('user_id', userId).maybeSingle()
  if (data) return data as { token: string; senders: string[] }
  for (let i = 0; i < 3; i++) {
    const row = { user_id: userId, token: randomToken(), senders: [] as string[] }
    const { error } = await sb.from('inbox_settings').insert(row)
    if (!error) return row
    const again = await sb.from('inbox_settings').select('token, senders').eq('user_id', userId).maybeSingle()
    if (again.data) return again.data as { token: string; senders: string[] }
  }
  throw new Error('inbox_settings')
}

// ─── Webhook Resend ──────────────────────────────────────────────────────────
async function onWebhook(body: Row) {
  if (body?.type !== 'email.received') return json({ ok: true })
  const d = body.data ?? {}
  const emailId = String(d.email_id ?? d.id ?? '')
  if (!/^[\w-]{8,80}$/.test(emailId)) return json({ ok: true })
  const recipients = [...(Array.isArray(d.to) ? d.to : []), ...(Array.isArray(d.cc) ? d.cc : [])].map(String)
  const token = recipients.map(tokenOf).find(Boolean)
  if (!token) return json({ ok: true }) // mail destiné à une autre adresse du compte Resend
  const { data: s } = await sb.from('inbox_settings').select('user_id').eq('token', token).maybeSingle()
  if (!s) return json({ ok: true })
  const since = new Date(Date.now() - 24 * 3600 * 1000).toISOString()
  const { count } = await sb.from('inbox_items').select('id', { count: 'exact', head: true }).eq('user_id', s.user_id).gte('created_at', since)
  if ((count ?? 0) >= DAILY_MAILS) {
    console.warn('inbox: limite quotidienne atteinte', s.user_id)
    return json({ ok: true })
  }
  // Aperçu provisoire : la ligne est réécrite avec les données relues chez Resend
  const { error } = await sb.from('inbox_items').insert({
    user_id: s.user_id,
    resend_id: emailId,
    status: 'queued',
    subject: String(d.subject ?? '').slice(0, 300),
    from_email: addressOf(String(d.from ?? '')).slice(0, 200),
  })
  if (error && error.code !== '23505') {
    console.error('inbox insert', error.message)
    return json({ error: 'db' }, 500) // Resend réessaiera
  }
  return json({ ok: true })
}

// ─── Étape 1 : télécharger le mail et vérifier l'expéditeur ──────────────────
async function resendGet(path: string) {
  const res = await fetch(`https://api.resend.com${path}`, { headers: { Authorization: `Bearer ${(await resendKey())}` } })
  if (res.status === 401 || res.status === 403) throw new AiError('inbox_key')
  return res
}

/** Repli si le fichier .eml brut n'est pas proposé : texte et pièces jointes par l'API */
async function viaApi(meta: Row, emailId: string): Promise<ParsedMail> {
  const attachments: Attachment[] = []
  const res = await resendGet(`/emails/receiving/${emailId}/attachments`)
  if (res.ok) {
    const list = ((await res.json()).data ?? []) as Row[]
    for (const a of list.slice(0, MAX_FILES)) {
      if (!a.download_url || (a.size ?? 0) > MAX_FILE) continue
      const r = await fetch(a.download_url)
      if (r.ok) attachments.push({ name: String(a.filename ?? 'piece-jointe'), type: lower(a.content_type ?? 'application/octet-stream'), bytes: new Uint8Array(await r.arrayBuffer()) })
    }
  }
  const from = String(meta.from ?? '')
  const name = from.match(/^\s*"?([^"<]+?)"?\s*</)?.[1] ?? ''
  const body = String(meta.text ?? '') || htmlToText(String(meta.html ?? ''))
  return { from: { email: addressOf(from), name }, subject: String(meta.subject ?? ''), date: meta.created_at ?? null, messageId: meta.message_id ?? null, text: body.slice(0, 40_000), original: forwardedFrom(body, String(meta.subject ?? '')), attachments, auth: '' }
}

/** Renvoie false si le mail ne doit pas être lu (introuvable, pas pour ce compte, expéditeur à confirmer) */
async function fetchMail(it: Item): Promise<Item | null> {
  if (!(await resendKey())) throw new AiError('inbox_not_configured')
  const res = await resendGet(`/emails/receiving/${it.resend_id}`)
  if (res.status === 404) {
    await sb.from('inbox_items').delete().eq('id', it.id)
    return null
  }
  if (!res.ok) throw new Error(`resend ${res.status}`)
  const meta = await res.json()
  const s = await settingsOf(it.user_id)
  const recipients = [...(meta.to ?? []), ...(meta.cc ?? [])].map(String)
  if (!recipients.some((a) => tokenOf(a) === s.token)) {
    await sb.from('inbox_items').delete().eq('id', it.id)
    return null
  }

  let mail: ParsedMail | null = null
  const rawUrl = meta.raw?.download_url
  if (rawUrl) {
    const r = await fetch(rawUrl)
    if (r.ok) mail = await parseMail(new Uint8Array(await r.arrayBuffer()))
  }
  if (!mail) mail = await viaApi(meta, it.resend_id)

  // Pièces jointes rangées dans le dossier privé de l'acheteur
  const files: Row[] = []
  for (const [i, a] of mail.attachments.slice(0, MAX_FILES).entries()) {
    if (a.bytes.length > MAX_FILE) continue
    const path = `${it.user_id}/${it.id}/${i + 1}-${safeName(a.name)}`
    const { error } = await sb.storage.from('inbox-files').upload(path, a.bytes, { contentType: a.type || 'application/octet-stream', upsert: true })
    if (error) console.error('inbox upload', error.message)
    else files.push({ path, name: a.name, type: a.type, size: a.bytes.length })
  }

  const account = await accountEmail(it.user_id)
  const sender = mail.from.email
  const trusted = !!sender && (sender === account || s.senders.includes(sender)) && !spoofed(mail.auth)
  const received = mail.date && !Number.isNaN(Date.parse(mail.date)) ? new Date(mail.date).toISOString() : meta.created_at ?? new Date().toISOString()
  const patch = {
    from_email: sender.slice(0, 200),
    from_name: mail.from.name.slice(0, 200),
    subject: mail.subject.slice(0, 300),
    message_id: mail.messageId,
    received_at: received,
    original: mail.original ?? {},
    body: mail.text,
    files,
    fetched_at: new Date().toISOString(),
    ...(trusted ? {} : { status: 'sender' }),
  }
  await update(it.id, patch)
  const next = { ...it, ...patch } as Item
  if (!trusted) {
    await notify(next, 'inbox_sender', { email: sender })
    if (account) await send(account, senderMail(next, sender))
    return null
  }
  return next
}

// ─── IA : quotas, contexte, pièces jointes ───────────────────────────────────
async function aiAllowed(userId: string) {
  if (!Deno.env.get('ANTHROPIC_API_KEY')) throw new AiError('ai_not_configured')
  const since = new Date(Date.now() - 24 * 3600 * 1000).toISOString()
  const { count } = await sb.from('ai_imports').select('id', { count: 'exact', head: true }).eq('user_id', userId).gte('created_at', since)
  if ((count ?? 0) >= DAILY_AI) throw new AiError('ai_quota')
  const { data: sub } = await sb.from('subscriptions').select('status, current_period_end').eq('user_id', userId).maybeSingle()
  const pro = !!sub && ['active', 'trialing'].includes(sub.status) && !!sub.current_period_end && new Date(sub.current_period_end) > new Date()
  if (!pro) {
    const { count: used } = await sb.from('ai_imports').select('id', { count: 'exact', head: true }).eq('user_id', userId).not('lines', 'is', null)
    if ((used ?? 0) >= FREE_AI) throw new AiError('ai_paywall')
  }
}

async function logAi(it: Item, lotId: string | null, usage: Row, lines: number | null) {
  await sb.from('ai_imports').insert({
    user_id: it.user_id,
    lot_id: lotId,
    file_name: `E-mail : ${it.subject}`.slice(0, 200),
    bytes: (it.files as Row[]).reduce((n, f) => n + (f.size ?? 0), 0),
    lines,
    input_tokens: usage.input_tokens ?? null,
    output_tokens: usage.output_tokens ?? null,
  })
}

interface Candidate {
  lot_id: string
  project_id: string
  project: string
  lot: string
  emails: Set<string>
  names: string[]
}

/** Lots en cours de l'acheteur (projets à lui, ni exemples, ni à la corbeille), avec les entreprises déjà connues */
async function candidates(userId: string): Promise<Candidate[]> {
  const { data: projects } = await sb.from('projects').select('id, name, reference, address, is_example, created_at').eq('owner_id', userId).is('deleted_at', null).order('created_at', { ascending: false }).limit(40)
  const live = (projects ?? []).filter((p) => !p.is_example)
  if (!live.length) return []
  const byId = new Map(live.map((p) => [p.id, p]))
  const { data: lots } = await sb.from('lots').select('id, project_id, name, code, due_date, items').in('project_id', [...byId.keys()]).is('deleted_at', null).limit(150)
  const lotIds = (lots ?? []).map((l) => l.id)
  if (!lotIds.length) return []
  const [inv, offers, access] = await Promise.all([
    sb.from('project_invitations').select('project_id, email, lot_ids').in('project_id', [...byId.keys()]),
    sb.from('offers').select('lot_id, company_name, contact_email, company_id').in('lot_id', lotIds),
    sb.from('lot_access').select('lot_id, user_id').in('lot_id', lotIds).eq('status', 'approved'),
  ])
  const userIds = [...new Set([...(access.data ?? []).map((a) => a.user_id), ...(offers.data ?? []).map((o) => o.company_id).filter(Boolean)])]
  const { data: profiles } = userIds.length ? await sb.from('profiles').select('id, email, company_name').in('id', userIds) : { data: [] }
  const prof = new Map((profiles ?? []).map((p) => [p.id, p]))
  return (lots ?? []).map((l) => {
    const p = byId.get(l.project_id)!
    const emails = new Set<string>()
    const names = new Set<string>()
    for (const i of inv.data ?? []) if (i.project_id === l.project_id && (i.lot_ids ?? []).includes(l.id)) emails.add(lower(i.email))
    for (const o of offers.data ?? []) {
      if (o.lot_id !== l.id) continue
      if (o.contact_email) emails.add(lower(o.contact_email))
      if (o.company_name) names.add(o.company_name)
    }
    for (const a of access.data ?? []) {
      if (a.lot_id !== l.id) continue
      const pr = prof.get(a.user_id)
      if (pr?.email) emails.add(lower(pr.email))
      if (pr?.company_name) names.add(pr.company_name)
    }
    const lines = Array.isArray(l.items) ? l.items.filter((x: Row) => x.kind === 'line').length : 0
    const project = [p.name, p.reference && `réf. ${p.reference}`, p.address].filter(Boolean).join(', ')
    const lot = [l.code, l.name].filter(Boolean).join(' ')
    return { lot_id: l.id, project_id: l.project_id, project: p.name, lot: lot || 'Lot', emails, names: [...names], line: `- lot_id=${l.id} | Projet « ${project} » | Lot « ${lot} » | ${lines} lignes${l.due_date ? ` | remise le ${l.due_date}` : ''}${names.size || emails.size ? ` | entreprises : ${[...names, ...emails].slice(0, 8).join(', ')}` : ''}` } as Candidate & { line: string }
  })
}

function mailBlock(it: Item): string {
  const o = it.original ?? {}
  const files = (it.files as Row[]).map((f) => `${f.name} (${fmtSize(f.size ?? 0)})`).join(', ')
  return [
    '<mail>',
    `Transféré par : ${it.from_name} <${it.from_email}>, reçu le ${it.received_at}`,
    `Objet : ${it.subject}`,
    o.email ? `Expéditeur d'origine : ${o.name ?? ''} <${o.email}>${o.date ? `, ${o.date}` : ''}` : '',
    `Pièces jointes : ${files || 'aucune'}`,
    '--- Texte du mail ---',
    String(it.body ?? '').slice(0, 15_000),
    '</mail>',
  ].filter(Boolean).join('\n')
}

/** Pièces jointes lisibles par l'IA : PDF, images, tableurs (le devis d'abord) */
async function docBlocks(it: Item, main?: string | null): Promise<Block[]> {
  const files = [...(it.files as Row[])].sort((a, b) => Number(b.name === main) - Number(a.name === main) || Number(b.type === 'application/pdf') - Number(a.type === 'application/pdf'))
  const blocks: Block[] = []
  let budget = AI_DOC_BUDGET
  for (const f of files) {
    const ext = String(f.name).toLowerCase().split('.').pop() ?? ''
    const isPdf = f.type === 'application/pdf' || ext === 'pdf'
    const isImage = /^image\/(jpeg|png|gif|webp)$/.test(f.type)
    const isSheet = ['xlsx', 'xls', 'xlsm', 'csv'].includes(ext)
    if (!isPdf && !isImage && !isSheet) continue
    if ((isPdf && f.size > budget) || (isImage && f.size > AI_IMAGE_MAX)) continue
    const { data } = await sb.storage.from('inbox-files').download(f.path)
    if (!data) continue
    const bytes = new Uint8Array(await data.arrayBuffer())
    if (isPdf) {
      if (!(bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46)) continue
      budget -= bytes.length
      blocks.push({ type: 'document', title: String(f.name).slice(0, 200), source: { type: 'base64', media_type: 'application/pdf', data: encodeBase64(bytes) } })
    } else if (isImage) {
      blocks.push({ type: 'text', text: `Image jointe : ${f.name}` }, { type: 'image', source: { type: 'base64', media_type: f.type, data: encodeBase64(bytes) } })
    } else {
      try {
        const sheet = ext === 'csv' ? new TextDecoder().decode(bytes) : (() => {
          const wb = XLSX.read(bytes, { type: 'array' })
          return wb.SheetNames.map((s) => `### Feuille : ${s}\n${XLSX.utils.sheet_to_csv(wb.Sheets[s], { FS: '\t', blankrows: false })}`).join('\n\n')
        })()
        if (sheet.trim()) blocks.push({ type: 'text', text: `Contenu du fichier « ${f.name} » (colonnes séparées par des tabulations) :\n${sheet.slice(0, 100_000)}` })
      } catch {
        /* tableur illisible : ignoré */
      }
    }
  }
  return blocks
}

// ─── Étape 2 : lecture (entreprise, contact, lot) ────────────────────────────
async function readStep(it0: Item) {
  const it = it0.fetched_at ? it0 : await fetchMail(it0)
  if (!it) return
  await aiAllowed(it.user_id)
  const cands = (await candidates(it.user_id)) as (Candidate & { line: string })[]
  const orig = lower(it.original?.email)
  const domain = orig.split('@')[1] ?? ''
  const free = /^(gmail|yahoo|hotmail|outlook|live|icloud|orange|free|sfr|laposte|wanadoo|aol|gmx)\./.test(domain)
  const known = cands.filter((c) => orig && [...c.emails].some((e) => e === orig || (!free && domain && e.endsWith(`@${domain}`))))
  const hint = known.length ? `l'expéditeur d'origine (${orig}) est déjà connu sur : ${known.map((c) => `« ${c.project} / ${c.lot} » (lot_id=${c.lot_id})`).join(', ')}.` : ''

  const docs = await docBlocks(it)
  const content: Block[] = [...docs, { type: 'text', text: readPrompt(mailBlock(it), cands.map((c) => c.line).join('\n'), hint) }]
  const { input: r, usage } = await callTool(Deno.env.get('ANTHROPIC_API_KEY')!, content, READ_TOOL, 3000, 120_000)
  await logAi(it, null, usage, null)

  const valid = new Set(cands.map((c) => c.lot_id))
  let lotId = typeof r.lot_id === 'string' && valid.has(r.lot_id) ? r.lot_id : null
  let certitude = ['haute', 'moyenne', 'faible'].includes(String(r.certitude)) ? String(r.certitude) : 'faible'
  if (!lotId && known.length === 1) {
    lotId = known[0].lot_id
    certitude = 'moyenne'
  }
  if (!lotId) certitude = 'faible'
  const e = (r.entreprise ?? {}) as Row
  const c = (r.contact ?? {}) as Row
  const reading = {
    est_une_offre: r.est_une_offre !== false,
    document_principal: text(r.document_principal, 200),
    entreprise: { nom: text(e.nom, 160), siret: text(e.siret, 30), adresse: text(e.adresse, 300), email: text(e.email, 200), telephone: text(e.telephone, 40) },
    contact: { prenom: text(c.prenom, 80), nom: text(c.nom, 80), email: text(c.email, 200), telephone: text(c.telephone, 40), fonction: text(c.fonction, 120) },
    projet_lu: text(r.projet_lu, 200),
    lot_lu: text(r.lot_lu, 200),
    lot_id: lotId,
    certitude,
    raison: text(r.raison, 400),
    date_offre: isoDate(r.date_offre),
    validite: isoDate(r.validite),
    delai_semaines: num(r.delai_semaines),
    total_ht: num(r.total_ht),
    remise_pct: num(r.remise_pct),
    remise_montant: num(r.remise_montant),
    reserves: text(r.reserves, 1500),
    resume: text(r.resume, 400),
  }
  const goPrice = reading.est_une_offre && !!lotId && certitude !== 'faible'
  const patch = { reading, lot_id: lotId, error: null, status: goPrice ? 'to_price' : 'questions' } as Row
  if (!goPrice) patch.questions = await questionsFor({ ...it, ...patch } as Item)
  await update(it.id, patch)
  if (!goPrice) await askUser({ ...it, ...patch } as Item)
}

// ─── Étape 3 : prix rapprochés du DPGF ───────────────────────────────────────
async function lotOf(userId: string, lotId: string) {
  const { data: lot } = await sb.from('lots').select('id, project_id, name, code, items, deleted_at').eq('id', lotId).maybeSingle()
  if (!lot || lot.deleted_at) throw new AiError('inbox_lot_missing')
  const { data: project } = await sb.from('projects').select('id, name, owner_id, locked_at, deleted_at').eq('id', lot.project_id).maybeSingle()
  if (!project || project.owner_id !== userId || project.deleted_at) throw new AiError('inbox_lot_missing')
  if (project.locked_at) throw new AiError('project_locked')
  return { lot, project }
}

const lotLabel = (lot: Row) => [lot.code, lot.name].filter(Boolean).join(' ') || 'Lot'

// Ligne du DPGF sans prix : unité « SO », « PM », « compris en 2.1.4 »… (même règle que src/lib/calc.ts)
const NO_PRICE = /^(s\s*[./]?\s*o\.?|sans\s+objet|neant|non\s+concernee?|p\s*\.?\s*m\.?|pour\s+memoire|compris|inclus?|incl\.?)(?=$|[\s,;:()/.-])/
const noPriceUnit = (unit: unknown) =>
  NO_PRICE.test(
    String(unit ?? '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .trim(),
  )

async function priceStep(it: Item) {
  const lotId = it.answers?.lot_id ?? it.lot_id
  if (!lotId) {
    await update(it.id, { status: 'questions', questions: await questionsFor(it) })
    return
  }
  const { lot } = await lotOf(it.user_id, lotId)
  await aiAllowed(it.user_id)
  const items = (Array.isArray(lot.items) ? lot.items : []) as Row[]
  const keys = new Map<string, Row>()
  const dpgf: string[] = []
  for (const x of items) {
    if (x.kind === 'chapter') dpgf.push(`## ${x.ref ?? ''} ${x.label ?? ''}`.trim())
    else {
      const k = `L${keys.size + 1}`
      keys.set(k, x)
      dpgf.push([k, x.ref ?? '', String(x.label ?? '').replace(/\s+/g, ' ').slice(0, 300), x.unit ?? '', x.qty ?? '', x.scope === 'option' ? 'PSE' : '', noPriceUnit(x.unit) ? 'SANS PRIX' : ''].join('\t'))
    }
  }
  if (!keys.size) throw new AiError('inbox_empty_dpgf')

  const docs = await docBlocks(it, it.reading?.document_principal)
  const content: Block[] = [...docs, { type: 'text', text: `${mailBlock(it)}\n\n${pricePrompt(dpgf.join('\n'))}` }]
  const { input: r, usage, truncated } = await callTool(Deno.env.get('ANTHROPIC_API_KEY')!, content, PRICE_TOOL, 16000, 140_000)

  const prices: Record<string, number | 'inclus'> = {}
  const quantities: Record<string, number> = {}
  // Lignes dont le montant écrit sur le devis ne fait pas quantité × prix : la quantité retenue est celle que
  // l'entreprise a réellement chiffrée (souvent masquée par l'arrondi d'affichage : 289,7 pour 289,68)
  const aligned: Row[] = []
  for (const l of (Array.isArray(r.lignes) ? r.lignes : []) as Row[]) {
    const x = keys.get(String(l.ref))
    if (!x) continue
    const pu = num(l.pu)
    if (l.inclus === true && pu == null) prices[x.id] = 'inclus'
    else if (pu != null && Math.abs(pu) < 1e9) prices[x.id] = round2(pu)
    const q = num(l.quantite)
    if (q != null && q >= 0 && q !== x.qty) quantities[x.id] = q
    const m = num(l.montant)
    const pv = prices[x.id]
    if (typeof pv === 'number' && pv !== 0 && m != null) {
      const used = quantities[x.id] ?? x.qty ?? 0
      if (Math.abs(round2(pv * used) - m) > 0.011) {
        const real = Math.round((m / pv) * 1000) / 1000
        if (real >= 0 && Math.abs(round2(pv * real) - m) <= 0.011) {
          quantities[x.id] = real
          aligned.push({ ref: x.ref || '', label: String(x.label ?? '').slice(0, 80), from: used, to: real })
        }
      }
    }
  }
  const extras = ((Array.isArray(r.variantes_options) ? r.variantes_options : []) as Row[]).slice(0, 30).flatMap((v) => {
    const amount = num(v.montant)
    if (amount == null || !text(v.libelle)) return []
    return [{ id: crypto.randomUUID(), kind: v.type === 'variante' ? 'variante' : 'option', label: text(v.libelle, 300)!, description: text(v.descriptif, 2000) ?? undefined, unit: text(v.unite, 20) ?? undefined, qty: num(v.quantite), pu: num(v.pu), amount: round2(amount), retained: false }]
  })

  // Contrôle : somme des lignes de base comparée au total écrit sur le devis
  const base = [...keys.values()].filter((x) => x.scope !== 'option')
  let sum = 0
  for (const x of base) {
    const v = prices[x.id]
    if (typeof v === 'number') sum += round2(v * (quantities[x.id] ?? x.qty ?? 0))
  }
  const remisePct = num(r.remise_pct) ?? it.reading?.remise_pct ?? null
  const remiseMontant = num(r.remise_montant) ?? it.reading?.remise_montant ?? null
  const discount = remiseMontant ? Math.abs(remiseMontant) : remisePct ? (sum * Math.abs(remisePct)) / 100 : 0
  const docTotal = num(r.total_ht) ?? it.reading?.total_ht ?? null
  const close = (a: number, b: number) => Math.abs(a - b) <= 0.05
  const totalOk = docTotal == null ? null : close(sum - discount, docTotal) || close(sum, docTotal)
  // Les lignes SO / PM / compris du DPGF n'attendent pas de prix : hors compteur
  const toPrice = base.filter((x) => !noPriceUnit(x.unit))
  const priced = toPrice.filter((x) => x.id in prices).length

  const pricing = {
    lot_id: lot.id,
    prices,
    quantities,
    extras,
    lines: toPrice.length,
    priced,
    total: round2(sum - discount),
    subtotal: round2(sum),
    doc_total: docTotal,
    total_ok: totalOk,
    remise_pct: remiseMontant ? null : remisePct,
    remise_montant: remiseMontant,
    delai_semaines: num(r.delai_semaines) ?? it.reading?.delai_semaines ?? null,
    validite: isoDate(r.validite) ?? it.reading?.validite ?? null,
    reserves: text(r.reserves, 1500) ?? it.reading?.reserves ?? null,
    aligned,
    sans_correspondance: ((Array.isArray(r.postes_sans_correspondance) ? r.postes_sans_correspondance : []) as unknown[]).map((s) => text(s, 200)).filter(Boolean).slice(0, 20),
    commentaire: text(r.commentaire, 600),
    truncated,
  }
  await logAi(it, lot.id, usage, priced)
  const next = { ...it, pricing, lot_id: lot.id, error: null } as Item
  next.questions = await questionsFor(next)
  const blocking = (next.questions as Row[]).filter((q) => !q.info)
  if (!blocking.length || next.answers?.confirmed) {
    await update(it.id, { pricing, lot_id: lot.id, error: null, questions: next.questions })
    await importOffer(next)
  } else {
    await update(it.id, { pricing, lot_id: lot.id, error: null, questions: next.questions, status: 'questions' })
    await askUser(next)
  }
}

// ─── Questions à l'acheteur ──────────────────────────────────────────────────
interface Fields {
  company: string
  first_name: string
  last_name: string
  email: string
  phone: string
}

/** Ce que l'offre portera, réponses de l'acheteur d'abord, puis ce que l'IA a lu */
function fieldsOf(it: Item): Fields {
  const a = it.answers ?? {}
  const r = it.reading ?? {}
  const e = r.entreprise ?? {}
  const c = r.contact ?? {}
  const pick = (k: keyof Fields, ...xs: unknown[]) => (typeof a[k] === 'string' ? String(a[k]) : String(xs.find((x) => typeof x === 'string' && x.trim()) ?? '')).trim()
  return {
    company: pick('company', e.nom),
    first_name: pick('first_name', c.prenom),
    last_name: pick('last_name', c.nom),
    email: pick('email', c.email, it.original?.email, e.email),
    phone: pick('phone', c.telephone, e.telephone),
  }
}

async function questionsFor(it: Item): Promise<Row[]> {
  const r = it.reading ?? {}
  const f = fieldsOf(it)
  const q: Row[] = []
  const lotId = it.answers?.lot_id ?? it.lot_id
  if (r.est_une_offre === false && !it.answers?.lot_id) q.push({ key: 'not_offer', text: 'Je ne trouve pas d’offre de prix dans ce mail ni dans ses pièces jointes. Si c’en est une, indique le lot.' })
  if (!lotId) q.push({ key: 'lot', text: 'À quel projet et à quel lot correspond cette offre ?' })
  else if (!it.answers?.lot_id && r.certitude !== 'haute') {
    const { data: lot } = await sb.from('lots').select('name, code, project_id').eq('id', lotId).maybeSingle()
    const { data: pr } = lot ? await sb.from('projects').select('name').eq('id', lot.project_id).maybeSingle() : { data: null }
    q.push({ key: 'lot', text: `C’est bien pour le lot « ${lot ? lotLabel(lot) : '?'} » du projet « ${pr?.name ?? '?'} » ?` })
  }
  if (!f.company) q.push({ key: 'company', text: 'Quel est le nom de l’entreprise ?' })
  if (!f.first_name && !f.last_name) q.push({ key: 'contact_name', text: 'Qui présente l’offre ? Il manque le prénom et le nom du contact.' })
  if (!f.phone) q.push({ key: 'contact_phone', text: 'Il manque le numéro de téléphone du contact.' })
  if (!f.email) q.push({ key: 'contact_email', text: 'Il manque l’adresse e-mail du contact.' })
  const pr = it.pricing
  if (pr && pr.lot_id === lotId) {
    if (!pr.priced) q.push({ key: 'prices', text: 'Je n’ai trouvé aucun prix à rapprocher des lignes du DPGF.' })
    else {
      if (pr.total_ok === false) q.push({ key: 'total', text: `Le total du devis (${euros(pr.doc_total)}) et la somme des lignes lues (${euros(pr.total)}) diffèrent de ${euros(Math.abs(pr.total - pr.doc_total))} : relisez les prix du devis pour retrouver le bon total.`, fix: 'reprice' })
      if (pr.aligned?.length) q.push({ key: 'aligned', text: `Quantité réellement chiffrée reprise du montant écrit sur le devis : ${pr.aligned.slice(0, 4).map((a: Row) => `${a.ref || a.label} ${String(a.from).replace('.', ',')} → ${String(a.to).replace('.', ',')}`).join(' ; ')}${pr.aligned.length > 4 ? '…' : ''}.`, info: true })
      if (pr.priced < pr.lines && pr.total_ok !== true) q.push({ key: 'missing', text: `${pr.lines - pr.priced} ligne${pr.lines - pr.priced > 1 ? 's' : ''} du DPGF sans prix sur ${pr.lines}.` })
      if (pr.sans_correspondance?.length) q.push({ key: 'unmatched', text: `Postes du devis sans ligne dans le DPGF : ${pr.sans_correspondance.slice(0, 5).join(' ; ')}${pr.sans_correspondance.length > 5 ? '…' : ''}`, info: true })
    }
    if (pr.truncated) q.push({ key: 'truncated', text: 'Le devis est très long : certaines lignes n’ont peut-être pas été lues.' })
  }
  if (lotId && f.company) {
    const { data: same } = await sb.from('offers').select('company_name, version').eq('lot_id', lotId)
    const prev = (same ?? []).filter((o) => companyKey(o.company_name) === companyKey(f.company))
    if (prev.length) q.push({ key: 'duplicate', text: `${f.company} a déjà une offre sur ce lot : celle-ci deviendra l’indice ${Math.max(...prev.map((o) => o.version)) + 1}.`, info: true })
  }
  return q
}

// ─── Création de l'offre ─────────────────────────────────────────────────────
async function importOffer(it: Item): Promise<string> {
  const lotId = it.answers?.lot_id ?? it.lot_id
  if (!lotId) throw new AiError('inbox_no_lot')
  const { lot, project } = await lotOf(it.user_id, lotId)
  const pr = it.pricing
  if (!pr || pr.lot_id !== lot.id) throw new AiError('inbox_not_priced')
  const f = fieldsOf(it)
  const company = f.company || it.original?.name || it.original?.email || 'Entreprise'
  const { data: same } = await sb.from('offers').select('company_name, version').eq('lot_id', lot.id)
  const prev = (same ?? []).filter((o) => companyKey(o.company_name) === companyKey(company))
  const version = prev.length ? Math.max(...prev.map((o) => o.version)) + 1 : 1
  const offerId = crypto.randomUUID()

  // Le devis reçu devient le PDF joint à l'offre, consultable depuis le comparatif
  let techNote: Row | null = null
  const files = it.files as Row[]
  const main = files.find((x) => x.name === it.reading?.document_principal && x.type === 'application/pdf') ?? files.find((x) => x.type === 'application/pdf')
  if (main && main.size <= TECH_NOTE_MAX) {
    const { data } = await sb.storage.from('inbox-files').download(main.path)
    if (data) {
      const path = `${lot.id}/manual/${offerId}.pdf`
      const { error } = await sb.storage.from('offer-files').upload(path, data, { contentType: 'application/pdf', upsert: true })
      if (!error) techNote = { path, name: main.name, size: main.size, at: new Date().toISOString() }
    }
  }

  const receivedDay = it.reading?.date_offre ?? String(it.received_at ?? new Date().toISOString()).slice(0, 10)
  const offer = {
    id: offerId,
    lot_id: lot.id,
    company_id: null,
    source: 'manual',
    status: 'submitted',
    version,
    company_name: company.slice(0, 160),
    contact_first_name: f.first_name.slice(0, 80),
    contact_last_name: f.last_name.slice(0, 80),
    contact_email: f.email.slice(0, 200),
    contact_phone: f.phone.slice(0, 40),
    received_at: receivedDay,
    prices: pr.prices ?? {},
    quantities: pr.quantities ?? {},
    discount_pct: pr.remise_pct ?? 0,
    discount_amount: pr.remise_montant ?? 0,
    extras: pr.extras ?? [],
    duration_weeks: pr.delai_semaines ?? null,
    valid_until: pr.validite ?? null,
    reserves: pr.reserves ?? '',
    message: `Offre reçue par e-mail (« ${it.subject} ») et importée par Batimatch le ${new Date().toLocaleDateString('fr-FR', { timeZone: 'Europe/Paris' })}.`,
    tech_note: techNote,
    submitted_at: new Date().toISOString(),
  }
  const { error } = await sb.from('offers').insert(offer)
  if (error) throw new Error(`offers: ${error.message}`)
  await update(it.id, { status: 'imported', offer_id: offerId, lot_id: lot.id, error: null, questions: (it.questions as Row[] ?? []).filter((q) => q.info) })
  const done = { ...it, status: 'imported', offer_id: offerId, lot_id: lot.id } as Item
  await notify(done, 'inbox_imported', { company, project: project.name, lot: lotLabel(lot) }, project.id, lot.id)
  await send(await replyTo(done), importedMail(done, company, project, lot, pr, version), it.message_id)
  return offerId
}

// ─── Alertes et e-mails de suivi ─────────────────────────────────────────────
async function notify(it: Item, kind: string, extra: Row = {}, projectId?: string | null, lotId?: string | null) {
  const { error } = await sb.from('notifications').insert({
    user_id: it.user_id,
    kind,
    project_id: projectId ?? null,
    lot_id: lotId ?? null,
    data: { item: it.id, subject: it.subject, company: fieldsOf(it).company || it.original?.name || undefined, ...extra },
  })
  if (error) console.error('notify', error.message)
}

/** Le suivi part à l'adresse qui a transféré (autorisée), sinon à celle du compte */
async function replyTo(it: Item) {
  const account = await accountEmail(it.user_id)
  const s = await settingsOf(it.user_id)
  return it.from_email && (it.from_email === account || s.senders.includes(it.from_email)) ? it.from_email : account
}

const itemUrl = (it: Item) => `${SITE}/#/offres-recues?i=${it.id}`

async function askUser(it: Item) {
  const qs = (it.questions as Row[]).filter((q) => !q.info)
  let project: string | undefined
  let lot: string | undefined
  if (it.lot_id) {
    const { data: l } = await sb.from('lots').select('name, code, project_id').eq('id', it.lot_id).maybeSingle()
    const { data: p } = l ? await sb.from('projects').select('name').eq('id', l.project_id).maybeSingle() : { data: null }
    project = p?.name
    lot = l ? lotLabel(l) : undefined
  }
  await notify(it, 'inbox_questions', { project, lot, comment: qs[0]?.text })
  const company = fieldsOf(it).company || it.original?.name || 'l’entreprise'
  const mail: Mail = {
    subject: `Re: ${it.subject}`.slice(0, 200),
    preheader: `${qs.length} question${qs.length > 1 ? 's' : ''} avant d’importer l’offre de ${company}`,
    title: 'Il me manque quelques infos',
    subtitle: `Offre de ${company}${lot ? `, lot ${lot}` : ''}`,
    bodyHtml: p('J’ai lu le mail et ses pièces jointes. Avant de classer l’offre, réponds à ces questions dans Batimatch :') +
      `<ul style="margin:12px 0 0;padding-left:20px;font:400 15px/24px Arial,Helvetica,sans-serif;color:#1B2A3A;">${qs.map((q) => `<li style="margin:4px 0;">${esc(q.text)}</li>`).join('')}</ul>`,
    cta: { label: 'Répondre dans Batimatch', url: itemUrl(it) },
    reason: 'Vous recevez cet e-mail parce que vous avez transféré une offre à votre adresse d’import Batimatch.',
    text: `Avant de classer l'offre de ${company}, réponds à ces questions dans Batimatch :\n${qs.map((q) => `- ${q.text}`).join('\n')}\n\n${itemUrl(it)}`,
  }
  await send(await replyTo(it), mail, it.message_id)
}

function importedMail(it: Item, company: string, project: Row, lot: Row, pr: Row, version: number): Mail {
  const url = `${SITE}/#/p/${project.id}/l/${lot.id}/offres/${it.offer_id}`
  const info = (it.questions as Row[] ?? []).filter((q) => q.info)
  return {
    subject: `Re: ${it.subject}`.slice(0, 200),
    preheader: `Offre de ${company} importée : ${euros(pr.total)}`,
    title: 'Offre importée',
    subtitle: `${company}, lot ${lotLabel(lot)}`,
    bodyHtml:
      facts([
        ['Projet', project.name],
        ['Lot', lotLabel(lot)],
        ['Entreprise', version > 1 ? `${company} (indice ${version})` : company],
        ['Total', euros(pr.total)],
        ['Lignes', `${pr.priced} sur ${pr.lines} chiffrées`],
      ]) + (info.length ? p(info.map((q) => esc(q.text)).join('<br>')) : '') + p('Relis-la dans le comparatif : tu peux corriger un prix à tout moment.'),
    cta: { label: 'Ouvrir l’offre', url },
    reason: 'Vous recevez cet e-mail parce que vous avez transféré une offre à votre adresse d’import Batimatch.',
    text: `Offre de ${company} importée dans « ${project.name} », lot ${lotLabel(lot)} : ${euros(pr.total)} (${pr.priced} lignes sur ${pr.lines}).\n${url}`,
  }
}

function senderMail(it: Item, sender: string): Mail {
  return {
    subject: 'Un e-mail attend votre accord sur Batimatch',
    preheader: `${sender} a écrit à votre adresse d’import`,
    title: 'Expéditeur à confirmer',
    subtitle: `${sender} a écrit à votre adresse d’import des offres`,
    bodyHtml: p(`Je n’ai pas encore lu ce mail (« ${esc(it.subject)} ») : cette adresse n’est pas autorisée à m’envoyer des offres. Si c’est vous, autorisez-la une fois pour toutes dans Batimatch.`),
    cta: { label: 'Autoriser ou ignorer', url: itemUrl(it) },
    reason: 'Vous recevez cet e-mail parce qu’un message est arrivé sur votre adresse d’import Batimatch.',
    text: `${sender} a écrit à votre adresse d'import (« ${it.subject} »). Autorisez ou ignorez ce mail dans Batimatch : ${itemUrl(it)}`,
  }
}

const ERRORS: Record<string, string> = {
  ai_paywall: 'Vos 2 essais gratuits de l’IA sont utilisés : passez à Batimatch Pro pour importer les offres par e-mail.',
  ai_quota: 'Limite d’imports par IA atteinte pour aujourd’hui.',
  ai_too_big: 'Les pièces jointes sont trop volumineuses pour être lues en une fois.',
  ai_timeout: 'La lecture a pris trop de temps.',
  ai_busy: 'Le service d’IA est très sollicité.',
  ai_not_configured: 'L’IA n’est pas activée sur Batimatch.',
  inbox_key: 'La clé Resend ne permet pas de lire les mails reçus.',
  inbox_not_configured: 'La réception des e-mails n’est pas encore configurée.',
  inbox_empty_dpgf: 'Le DPGF de ce lot est vide : ajoutez ses lignes avant d’importer une offre.',
  inbox_lot_missing: 'Le lot choisi n’existe plus.',
  project_locked: 'Le projet est verrouillé : déverrouillez-le pour importer l’offre.',
}

async function fail(it: Item, code: string) {
  await update(it.id, { status: 'error', error: code }).catch(() => {})
  await notify(it, 'inbox_error', { comment: ERRORS[code] ?? 'La lecture du mail a échoué.' })
}

// ─── Exécution des étapes (appel de la base) ─────────────────────────────────
async function claim(id: string, from: string, to: string): Promise<Item | null> {
  const { data } = await sb.from('inbox_items').update({ status: to }).eq('id', id).eq('status', from).select('*').maybeSingle()
  return (data as Item) ?? null
}

async function runStep(id: string) {
  const { data: it } = await sb.from('inbox_items').select('status').eq('id', id).maybeSingle()
  if (!it) return
  const step = it.status === 'queued' ? (['queued', 'reading'] as const) : it.status === 'to_price' ? (['to_price', 'pricing'] as const) : null
  if (!step) return
  const claimed = await claim(id, step[0], step[1])
  if (!claimed) return
  try {
    if (step[1] === 'reading') await readStep(claimed)
    else await priceStep(claimed)
  } catch (e) {
    console.error('inbox step', id, e)
    await fail(claimed, e instanceof AiError ? e.message : 'inbox_failed')
  }
}

// ─── Actions de l'appli ──────────────────────────────────────────────────────
async function userAction(userId: string, email: string, body: Row) {
  const action = String(body.action ?? '')
  if (action === 'address') {
    const s = await settingsOf(userId)
    return json({ address: addressFor(s.token), senders: s.senders, account: lower(email) })
  }
  if (action === 'senders') {
    const s = await settingsOf(userId)
    let senders = [...s.senders]
    const add = lower(body.add)
    const remove = lower(body.remove)
    if (add) {
      if (!/^[^\s@<>]+@[^\s@<>]+\.[a-z]{2,}$/.test(add)) return json({ error: 'inbox_email' }, 400)
      if (!senders.includes(add) && add !== lower(email)) senders = [...senders, add].slice(-10)
    }
    if (remove) senders = senders.filter((x) => x !== remove)
    await sb.from('inbox_settings').update({ senders }).eq('user_id', userId)
    return json({ senders })
  }

  const id = String(body.id ?? '')
  if (!UUID.test(id)) return json({ error: 'inbox_request' }, 400)
  const { data } = await sb.from('inbox_items').select('*').eq('id', id).eq('user_id', userId).maybeSingle()
  const it = data as Item | null
  if (!it) return json({ error: 'inbox_missing' }, 404)

  if (action === 'approve') {
    if (it.status !== 'sender') return json({ error: 'inbox_state' }, 409)
    const s = await settingsOf(userId)
    if (it.from_email && !s.senders.includes(it.from_email)) await sb.from('inbox_settings').update({ senders: [...s.senders, it.from_email].slice(-10) }).eq('user_id', userId)
    await update(id, { status: 'queued', error: null })
    return json({ status: 'queued' })
  }
  if (action === 'retry') {
    const stuck = ['reading', 'pricing'].includes(it.status) && Date.now() - new Date(it.updated_at).getTime() > 5 * 60 * 1000
    if (it.status !== 'error' && !stuck) return json({ error: 'inbox_state' }, 409)
    const next = it.reading && (it.answers?.lot_id ?? it.lot_id) ? 'to_price' : 'queued'
    // Changement d'état en deux temps pour que la base relance l'étape même si elle était déjà « queued »
    await update(id, { status: 'error', error: null })
    await update(id, { status: next })
    return json({ status: next })
  }
  if (action === 'reprice') {
    if (!['questions', 'error'].includes(it.status) || !it.reading || !(it.answers?.lot_id ?? it.lot_id)) return json({ error: 'inbox_state' }, 409)
    await update(id, { status: 'error', error: null })
    await update(id, { status: 'to_price' })
    return json({ status: 'to_price' })
  }
  if (action === 'ignore') {
    if (it.status === 'imported') return json({ error: 'inbox_state' }, 409)
    await update(id, { status: 'ignored' })
    return json({ status: 'ignored' })
  }
  if (action === 'delete') {
    const paths = (it.files as Row[]).map((f) => f.path).filter(Boolean)
    if (paths.length) await sb.storage.from('inbox-files').remove(paths)
    await sb.from('inbox_items').delete().eq('id', id)
    return json({ status: 'deleted' })
  }
  if (action === 'import') {
    if (!['questions', 'error', 'ignored'].includes(it.status)) return json({ error: 'inbox_state' }, 409)
    const a = (body.answers ?? {}) as Row
    const lotId = String(a.lot_id ?? '')
    if (!UUID.test(lotId)) return json({ error: 'inbox_no_lot' }, 400)
    try {
      await lotOf(userId, lotId)
    } catch (e) {
      return json({ error: e instanceof AiError ? e.message : 'inbox_lot_missing' }, 403)
    }
    const answers = {
      lot_id: lotId,
      company: String(a.company ?? '').trim().slice(0, 160),
      first_name: String(a.first_name ?? '').trim().slice(0, 80),
      last_name: String(a.last_name ?? '').trim().slice(0, 80),
      email: String(a.email ?? '').trim().slice(0, 200),
      phone: String(a.phone ?? '').trim().slice(0, 40),
      confirmed: true,
    }
    const next = { ...it, answers, lot_id: lotId } as Item
    if (it.pricing?.lot_id === lotId) {
      await update(id, { answers, lot_id: lotId })
      try {
        const offerId = await importOffer(next)
        const { data: l } = await sb.from('lots').select('project_id').eq('id', lotId).single()
        return json({ status: 'imported', offer_id: offerId, project_id: l?.project_id, lot_id: lotId })
      } catch (e) {
        console.error('inbox import', e)
        return json({ error: e instanceof AiError ? e.message : 'inbox_failed' }, 500)
      }
    }
    await update(id, { answers, lot_id: lotId, error: null, status: 'to_price' })
    return json({ status: 'to_price' })
  }
  return json({ error: 'inbox_request' }, 400)
}

// ─── Point d'entrée ──────────────────────────────────────────────────────────
Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  if (req.method !== 'POST') return json({ error: 'method' }, 405)
  const body = await req.json().catch(() => null)
  if (!body || typeof body !== 'object') return json({ error: 'inbox_request' }, 400)

  // Webhook Resend (signé par Svix ; le contenu est de toute façon relu chez Resend)
  if (req.headers.get('svix-id') || body.type === 'email.received') return onWebhook(body)

  // Étape lancée par la base : réponse immédiate, travail en arrière-plan
  if (typeof body.run === 'string') {
    if (!UUID.test(body.run)) return json({ error: 'inbox_request' }, 400)
    EdgeRuntime.waitUntil(runStep(body.run))
    return json({ ok: true }, 202)
  }

  // État de la configuration (sans rien révéler) : clé Resend capable de lire les mails reçus, IA présente
  if (body.ping === true) {
    let resend = 0
    try {
      resend = (await resendKey()) ? (await fetch('https://api.resend.com/emails/receiving?limit=1', { headers: { Authorization: `Bearer ${(await resendKey())}` } })).status : 0
    } catch {
      resend = -1
    }
    return json({ resend, ai: !!Deno.env.get('ANTHROPIC_API_KEY'), domain: INBOX_DOMAIN })
  }

  const jwt = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '')
  const { data: auth } = await sb.auth.getUser(jwt)
  if (!auth?.user) return json({ error: 'inbox_auth' }, 401)
  try {
    return await userAction(auth.user.id, auth.user.email ?? '', body)
  } catch (e) {
    console.error('inbox action', e)
    return json({ error: e instanceof AiError ? e.message : 'inbox_failed' }, 500)
  }
})
