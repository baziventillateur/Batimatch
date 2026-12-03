import { create } from 'zustand'
import { api, errorMessage } from '../data'
import { MAX_FILE, fmtSize } from './files'

/** Événement émis quand une pièce est déposée : les listes ouvertes se rechargent */
export const FILES_EVENT = 'batimatch:files'

export interface UploadJob {
  id: string
  projectId: string
  lotId: string | null
  file: File
  folder: string
  sent: number
  status: 'waiting' | 'sending' | 'done' | 'error'
  error?: string
  ctrl: AbortController
}

interface UploadState {
  jobs: UploadJob[]
  add: (projectId: string, lotId: string | null, files: { file: File; folder: string }[]) => void
  cancel: (id: string) => void
  clearDone: () => void
}

const PARALLEL = 2

/**
 * File d'envoi commune à toute l'application : les envois continuent si l'on change de page
 * (par exemple de la création du lot vers son dossier).
 */
export const useUploads = create<UploadState>((set, get) => {
  const patch = (id: string, p: Partial<UploadJob>) => set((s) => ({ jobs: s.jobs.map((j) => (j.id === id ? { ...j, ...p } : j)) }))

  const pump = () => {
    const { jobs } = get()
    const running = jobs.filter((j) => j.status === 'sending').length
    for (const job of jobs.filter((j) => j.status === 'waiting').slice(0, Math.max(0, PARALLEL - running))) {
      patch(job.id, { status: 'sending' })
      api
        .uploadFile({ projectId: job.projectId, lotId: job.lotId, file: job.file, folder: job.folder }, (sent) => patch(job.id, { sent }), job.ctrl.signal)
        .then(() => {
          patch(job.id, { status: 'done', sent: job.file.size })
          window.dispatchEvent(new CustomEvent(FILES_EVENT, { detail: { projectId: job.projectId } }))
        })
        .catch((e) => {
          if ((e as Error).name === 'AbortError') set((s) => ({ jobs: s.jobs.filter((j) => j.id !== job.id) }))
          else patch(job.id, { status: 'error', error: errorMessage(e) })
        })
        .finally(pump)
    }
  }

  return {
    jobs: [],
    add: (projectId, lotId, files) => {
      const jobs: UploadJob[] = files.map(({ file, folder }) => ({
        id: crypto.randomUUID(),
        projectId,
        lotId,
        file,
        folder,
        sent: 0,
        status: file.size > MAX_FILE ? 'error' : 'waiting',
        error: file.size > MAX_FILE ? `Plus de ${fmtSize(MAX_FILE)} : fichier refusé.` : undefined,
        ctrl: new AbortController(),
      }))
      set((s) => ({ jobs: [...s.jobs, ...jobs] }))
      pump()
    },
    cancel: (id) => {
      const job = get().jobs.find((j) => j.id === id)
      if (!job) return
      if (job.status === 'sending') job.ctrl.abort()
      else set((s) => ({ jobs: s.jobs.filter((j) => j.id !== id) }))
    },
    clearDone: () => set((s) => ({ jobs: s.jobs.filter((j) => j.status !== 'done') })),
  }
})

/** Fichiers d'un glisser-déposer, dossiers compris (le chemin relatif devient le sous-dossier) */
export async function filesFromDrop(dt: DataTransfer): Promise<{ file: File; folder: string }[]> {
  const out: { file: File; folder: string }[] = []
  const entries = [...dt.items].map((i) => i.webkitGetAsEntry?.()).filter((e): e is FileSystemEntry => !!e)
  if (!entries.length) return [...dt.files].map((file) => ({ file, folder: '' }))
  const walk = async (entry: FileSystemEntry, dir: string): Promise<void> => {
    if (entry.isFile) {
      const file = await new Promise<File>((res, rej) => (entry as FileSystemFileEntry).file(res, rej))
      out.push({ file, folder: dir })
      return
    }
    const reader = (entry as FileSystemDirectoryEntry).createReader()
    const sub = dir ? `${dir}/${entry.name}` : entry.name
    // readEntries rend les entrées par paquets : on lit jusqu'à épuisement
    for (;;) {
      const batch = await new Promise<FileSystemEntry[]>((res, rej) => reader.readEntries(res, rej))
      if (!batch.length) break
      for (const e of batch) await walk(e, sub)
    }
  }
  for (const e of entries) await walk(e, '')
  return out.filter((f) => !f.file.name.startsWith('.'))
}

/** Fichiers choisis avec « Ajouter un dossier » : le chemin relatif donne le sous-dossier */
export const filesFromInput = (list: FileList | null) =>
  [...(list ?? [])]
    .filter((file) => !file.name.startsWith('.'))
    .map((file) => {
      const rel = (file as File & { webkitRelativePath?: string }).webkitRelativePath ?? ''
      return { file, folder: rel.includes('/') ? rel.slice(0, rel.lastIndexOf('/')) : '' }
    })
