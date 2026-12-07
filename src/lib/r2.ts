/**
 * Envoi direct vers Cloudflare R2 (S3) avec des liens signés donnés par la fonction dce-storage :
 * un seul envoi jusqu'à 16 Mo, au-delà des morceaux de 10 Mo envoyés 3 par 3, chacun retenté 3 fois.
 */
import type { SupabaseClient } from '@supabase/supabase-js'

type Invoke = <T>(body: Record<string, unknown>) => Promise<T>

export function r2Invoker(sb: SupabaseClient): Invoke {
  return async <T,>(body: Record<string, unknown>) => {
    const { data, error } = await sb.functions.invoke('dce-storage', { body })
    if (error) {
      const detail = await (error as { context?: Response }).context?.json?.().catch(() => null)
      throw new Error(detail?.error ?? 'Stockage indisponible pour le moment.')
    }
    return data as T
  }
}

/** PUT avec progression ; rend l'ETag (nécessaire pour assembler un envoi en morceaux) */
function put(url: string, body: Blob, type: string, onProgress: (sent: number) => void, signal?: AbortSignal): Promise<string> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    xhr.open('PUT', url)
    if (type) xhr.setRequestHeader('Content-Type', type)
    xhr.upload.onprogress = (e) => onProgress(e.loaded)
    xhr.onload = () => (xhr.status >= 200 && xhr.status < 300 ? resolve(xhr.getResponseHeader('ETag') ?? '') : reject(new Error(`R2 ${xhr.status}`)))
    xhr.onerror = () => reject(new Error('Coupure réseau pendant l’envoi.'))
    xhr.onabort = () => reject(new DOMException('Envoi annulé', 'AbortError'))
    signal?.addEventListener('abort', () => xhr.abort())
    xhr.send(body)
  })
}

async function retry<T>(fn: () => Promise<T>, signal?: AbortSignal): Promise<T> {
  for (let i = 0; ; i++) {
    try {
      return await fn()
    } catch (e) {
      if (signal?.aborted || (e as Error).name === 'AbortError' || i >= 2) throw e
      await new Promise((r) => setTimeout(r, 1500 * (i + 1)))
    }
  }
}

export async function uploadToR2(
  invoke: Invoke,
  input: { projectId: string; lotId: string | null; file: File },
  onProgress: (sent: number, total: number) => void,
  signal?: AbortSignal,
): Promise<string> {
  const { file } = input
  const type = file.type || 'application/octet-stream'
  const start = await invoke<{ key: string; mode: 'single' | 'multipart'; url?: string; uploadId?: string; partSize?: number }>({
    action: 'start',
    projectId: input.projectId,
    lotId: input.lotId,
    name: file.name,
    size: file.size,
    type,
  })
  try {
    if (start.mode === 'single') {
      await retry(() => put(start.url!, file, type, (s) => onProgress(s, file.size), signal), signal)
      onProgress(file.size, file.size)
      return start.key
    }
    // Envoi en morceaux : les liens sont demandés par paquets de 20
    const size = start.partSize!
    const count = Math.ceil(file.size / size)
    const sent = new Array<number>(count + 1).fill(0)
    const etags: { n: number; etag: string }[] = []
    const report = () => onProgress(sent.reduce((a, b) => a + b, 0), file.size)
    let next = 1
    const urls: Record<number, string> = {}
    const urlFor = async (n: number) => {
      if (!urls[n]) {
        const numbers = Array.from({ length: Math.min(20, count - n + 1) }, (_, i) => n + i)
        Object.assign(urls, (await invoke<{ urls: Record<number, string> }>({ action: 'parts', key: start.key, uploadId: start.uploadId, numbers })).urls)
      }
      return urls[n]
    }
    const worker = async () => {
      while (next <= count) {
        const n = next++
        const blob = file.slice((n - 1) * size, Math.min(n * size, file.size))
        const etag = await retry(async () => put(await urlFor(n), blob, '', (s) => ((sent[n] = s), report()), signal), signal)
        if (!etag) throw new Error('Le stockage n’a pas confirmé un morceau (règle CORS « ExposeHeaders: ETag » manquante).')
        sent[n] = blob.size
        etags.push({ n, etag })
        report()
      }
    }
    await Promise.all([worker(), worker(), worker()])
    await invoke({ action: 'complete', key: start.key, uploadId: start.uploadId, parts: etags })
    return start.key
  } catch (e) {
    await invoke({ action: start.mode === 'multipart' ? 'abort' : 'discard', key: start.key, uploadId: start.uploadId }).catch(() => {})
    throw e
  }
}
