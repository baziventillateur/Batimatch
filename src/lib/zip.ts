import { api } from '../data'
import type { FileRow } from './files'

type SavePicker = (o: { suggestedName: string; types: { description: string; accept: Record<string, string[]> }[] }) => Promise<{ createWritable: () => Promise<WritableStream> }>

/**
 * Télécharge plusieurs pièces dans un seul .zip, construit au fil de l'eau (client-zip) :
 * sur Chrome et Edge, l'archive s'écrit directement sur le disque, sans tout garder en mémoire.
 * `prefix` place chaque pièce dans un dossier de l'archive (« Pièces communes », « Lot 03 »…).
 */
export async function downloadZip(zipName: string, groups: { prefix: string; files: FileRow[] }[], onProgress?: (done: number, total: number) => void): Promise<void> {
  // Le choix de l'emplacement doit suivre immédiatement le clic : on le demande avant tout chargement
  const picker = (window as Window & { showSaveFilePicker?: SavePicker }).showSaveFilePicker
  let handle: Awaited<ReturnType<SavePicker>> | null = null
  if (picker) {
    try {
      handle = await picker({ suggestedName: zipName, types: [{ description: 'Archive ZIP', accept: { 'application/zip': ['.zip'] } }] })
    } catch (e) {
      if ((e as Error).name === 'AbortError') return
    }
  }
  const { downloadZip: zip } = await import('client-zip')
  const all = groups.flatMap((g) => g.files.map((f) => ({ f, prefix: g.prefix })))
  const total = all.length
  let done = 0
  const used = new Set<string>()
  async function* entries() {
    for (const { f, prefix } of all) {
      let name = [prefix, f.folder, f.name].filter(Boolean).join('/')
      // Deux pièces du même nom au même endroit : on numérote la seconde
      for (let i = 2; used.has(name); i++) name = name.replace(/(\.[^./]+)?$/, ` (${i})$1`)
      used.add(name)
      const res = await fetch(await api.fileUrl(f))
      if (!res.ok) throw new Error(`Téléchargement impossible : ${f.name}`)
      yield { name, input: res, lastModified: new Date(f.created_at) }
      onProgress?.(++done, total)
    }
  }
  const response = zip(entries())
  if (handle) {
    await response.body!.pipeTo(await handle.createWritable())
    return
  }
  const blob = await response.blob()
  const url = URL.createObjectURL(blob)
  const a = Object.assign(document.createElement('a'), { href: url, download: zipName })
  document.body.append(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 60_000)
}

/** Téléchargement d'une seule pièce, sous son nom d'origine */
export async function downloadOne(f: FileRow) {
  const url = await api.fileUrl(f, true)
  const a = Object.assign(document.createElement('a'), { href: url, download: f.name, rel: 'noopener' })
  document.body.append(a)
  a.click()
  a.remove()
}
