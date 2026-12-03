import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Archive, Download, Eye, File as FileIcon, FileImage, FileSpreadsheet, FileText, FileType, FolderOpen, FolderUp, Info, Trash2, Upload, X } from 'lucide-react'
import { api, errorMessage } from '../data'
import { fmtSize, kindOf, viewable, type FileRow } from '../lib/files'
import { FILES_EVENT, filesFromDrop, filesFromInput, useUploads } from '../lib/uploads'
import { downloadOne, downloadZip } from '../lib/zip'
import { Button, IconButton, Progress, Spinner, cx } from './ui'

// La visionneuse charge pdf.js, docx-preview et ExcelJS : seulement à l'ouverture d'une pièce
const FileViewer = lazy(() => import('./FileViewer'))

const ICONS = { pdf: FileText, word: FileType, excel: FileSpreadsheet, image: FileImage, text: FileText, other: FileIcon }
const TINT = { pdf: 'text-bad', word: 'text-budget', excel: 'text-good', image: 'text-plan', text: 'text-ink-2', other: 'text-ink-3' }

/**
 * Dossier de consultation.
 * Sans lot : les pièces communes au projet (visibles de toute entreprise acceptée sur au moins un lot).
 * Avec un lot : les pièces du lot (visibles des seules entreprises acceptées sur ce lot), puis les pièces communes.
 * `editable` : l'acheteur dépose et supprime ; les pièces communes ne se gèrent que depuis la page du projet.
 */
export function Dossier({ projectId, lotId, editable, lotName, projectName }: { projectId: string; lotId: string | null; editable: boolean; lotName?: string; projectName?: string }) {
  const [files, setFiles] = useState<FileRow[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [open, setOpen] = useState<FileRow | null>(null)
  const [zipping, setZipping] = useState<{ done: number; total: number } | null>(null)

  const load = useCallback(() => {
    api.listFiles(projectId, lotId).then(
      (r) => {
        setFiles(r)
        setError(null)
      },
      (e) => setError(errorMessage(e)),
    )
  }, [projectId, lotId])

  useEffect(() => {
    load()
    const on = (e: Event) => (e as CustomEvent<{ projectId: string }>).detail?.projectId === projectId && load()
    window.addEventListener(FILES_EVENT, on)
    return () => window.removeEventListener(FILES_EVENT, on)
  }, [load, projectId])

  const lotFiles = useMemo(() => (lotId ? (files ?? []).filter((f) => f.lot_id === lotId) : []), [files, lotId])
  const common = useMemo(() => (files ?? []).filter((f) => f.lot_id === null), [files])
  const ordered = useMemo(() => [...lotFiles, ...common].filter(viewable), [lotFiles, common])
  const total = (files ?? []).reduce((s, f) => s + f.size, 0)

  const zipAll = async () => {
    const groups = lotId
      ? [
          { prefix: lotName ? `Lot ${lotName}` : 'Lot', files: lotFiles },
          { prefix: 'Pièces communes', files: common },
        ].filter((g) => g.files.length)
      : [{ prefix: '', files: common }]
    setZipping({ done: 0, total: groups.reduce((s, g) => s + g.files.length, 0) })
    try {
      const base = [projectName, lotName].filter(Boolean).join(' - ') || 'dossier-consultation'
      await downloadZip(`DCE ${base}.zip`.replace(/[\\/:*?"<>|]+/g, '-'), groups, (done, t) => setZipping({ done, total: t }))
    } catch (e) {
      alert(errorMessage(e))
    } finally {
      setZipping(null)
    }
  }

  const remove = async (f: FileRow) => {
    if (!confirm(`Supprimer « ${f.name} » du dossier ? Les entreprises ne le verront plus.`)) return
    try {
      await api.deleteFile(f)
      load()
    } catch (e) {
      alert(errorMessage(e))
    }
  }

  const count = files?.length ?? 0
  // Côté entreprise, pas de cadre vide pour les pièces communes
  if (!editable && !lotId && !count) return null

  return (
    <section className="panel" aria-labelledby={`dce-${lotId ?? projectId}`}>
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-line-2 px-4 py-3">
        <div className="min-w-0">
          <h2 id={`dce-${lotId ?? projectId}`} className="font-title text-[1.25rem] leading-tight font-semibold">
            {lotId ? 'Dossier de consultation' : 'Pièces communes à tous les lots'}
          </h2>
          <p className="text-[0.8125rem] text-ink-2">
            {files == null ? 'Chargement…' : count ? `${count} pièce${count > 1 ? 's' : ''}, ${fmtSize(total)}` : 'Aucune pièce pour l’instant'}
          </p>
        </div>
        {count > 1 && (
          <Button size="sm" icon={zipping ? <Spinner /> : <Archive size={15} />} disabled={!!zipping} onClick={zipAll}>
            {zipping ? `Archive ${zipping.done} / ${zipping.total}` : 'Tout télécharger (.zip)'}
          </Button>
        )}
      </header>

      {error && <p className="px-4 py-3 text-[0.875rem] text-bad">{error}</p>}

      {editable && (
        <Dropzone
          projectId={projectId}
          lotId={lotId}
          note={
            lotId
              ? 'Visibles seulement par les entreprises acceptées sur ce lot.'
              : 'Attention : ces pièces sont communes à tous les lots. Toute entreprise acceptée sur au moins un lot de ce projet pourra les lire et les télécharger.'
          }
          warn={!lotId}
        />
      )}

      {lotId && (lotFiles.length > 0 || !editable) && (
        <FileList title={lotId && common.length ? 'Pièces du lot' : undefined} files={lotFiles} canDelete={editable} onOpen={setOpen} onDelete={remove} empty={!editable ? 'L’acheteur n’a pas encore déposé de pièce pour ce lot.' : undefined} />
      )}
      {common.length > 0 && (
        <FileList
          title={lotId ? 'Pièces communes au projet' : undefined}
          hint={lotId && editable ? 'Elles se gèrent depuis la page du projet.' : undefined}
          files={common}
          canDelete={editable && !lotId}
          onOpen={setOpen}
          onDelete={remove}
        />
      )}

      {open && (
        <Suspense
          fallback={
            <div className="fixed inset-0 z-[80] flex items-center justify-center gap-2 bg-[#11161d] text-white/70">
              <Spinner /> Ouverture…
            </div>
          }
        >
          <FileViewer file={open} files={ordered} onClose={() => setOpen(null)} onOpen={setOpen} />
        </Suspense>
      )}
    </section>
  )
}

function FileList({
  title,
  hint,
  files,
  canDelete,
  onOpen,
  onDelete,
  empty,
}: {
  title?: string
  hint?: string
  files: FileRow[]
  canDelete: boolean
  onOpen: (f: FileRow) => void
  onDelete: (f: FileRow) => void
  empty?: string
}) {
  // Regroupement par sous-dossier, dans l'ordre alphabétique
  const groups = useMemo(() => {
    const m = new Map<string, FileRow[]>()
    for (const f of [...files].sort((a, b) => a.folder.localeCompare(b.folder, 'fr') || a.name.localeCompare(b.name, 'fr', { numeric: true }))) {
      m.set(f.folder, [...(m.get(f.folder) ?? []), f])
    }
    return [...m]
  }, [files])

  return (
    <div className="border-b border-line-2 last:border-0">
      {title && (
        <p className="flex flex-wrap items-baseline gap-x-2 bg-paper/60 px-4 py-1.5 text-[0.8125rem] font-semibold text-ink-2">
          {title}
          {hint && <span className="font-normal text-ink-3">{hint}</span>}
        </p>
      )}
      {files.length === 0 && empty && <p className="px-4 py-3 text-[0.875rem] text-ink-3">{empty}</p>}
      <ul>
        {groups.map(([folder, list]) => (
          <li key={folder || '_'}>
            {folder && (
              <p className="flex items-center gap-1.5 px-4 pt-2 pb-0.5 text-[0.8125rem] font-medium text-ink-2">
                <FolderOpen size={14} className="text-ink-3" /> {folder}
              </p>
            )}
            <ul>
              {list.map((f) => {
                const k = kindOf(f)
                const Icon = ICONS[k]
                return (
                  <li key={f.id} className={cx('group flex items-center gap-2 py-1 pr-2', folder ? 'pl-8' : 'pl-4')}>
                    <Icon size={18} className={cx('shrink-0', TINT[k])} />
                    <button
                      type="button"
                      className="min-w-0 flex-1 truncate text-left text-[0.9062rem] hover:text-plan hover:underline"
                      title={viewable(f) ? `Ouvrir ${f.name}` : `Télécharger ${f.name}`}
                      onClick={() => (viewable(f) ? onOpen(f) : downloadOne(f).catch((e) => alert(errorMessage(e))))}
                    >
                      {f.name}
                    </button>
                    <span className="num hidden shrink-0 text-[0.75rem] text-ink-3 sm:inline">{fmtSize(f.size)}</span>
                    {viewable(f) && (
                      <IconButton label={`Voir ${f.name}`} className="size-8" onClick={() => onOpen(f)}>
                        <Eye size={16} />
                      </IconButton>
                    )}
                    <IconButton label={`Télécharger ${f.name}`} className="size-8" onClick={() => downloadOne(f).catch((e) => alert(errorMessage(e)))}>
                      <Download size={16} />
                    </IconButton>
                    {canDelete && (
                      <IconButton label={`Supprimer ${f.name}`} className="size-8 hover:text-bad" onClick={() => onDelete(f)}>
                        <Trash2 size={15} />
                      </IconButton>
                    )}
                  </li>
                )
              })}
            </ul>
          </li>
        ))}
      </ul>
    </div>
  )
}

/** Zone de dépôt : fichiers ou dossiers entiers, par glisser-déposer ou par les boutons */
export function Dropzone({ projectId, lotId, note, warn }: { projectId: string; lotId: string | null; note: string; warn?: boolean }) {
  const add = useUploads((s) => s.add)
  const [over, setOver] = useState(false)
  const filesRef = useRef<HTMLInputElement>(null)
  const dirRef = useRef<HTMLInputElement>(null)
  useEffect(() => {
    dirRef.current?.setAttribute('webkitdirectory', '')
  }, [])

  return (
    <div className="border-b border-line-2 p-3">
      {warn && (
        <p className="mb-2 flex items-start gap-1.5 rounded-md bg-warn-soft px-2.5 py-1.5 text-[0.8125rem] font-medium text-warn">
          <Info size={14} className="mt-0.5 shrink-0" /> {note}
        </p>
      )}
      <div
        className={cx('flex flex-col items-center gap-2 rounded-lg border-2 border-dashed px-4 py-4 text-center transition-colors', over ? 'border-plan bg-plan-soft' : 'border-line bg-paper/50')}
        onDragOver={(e) => {
          e.preventDefault()
          setOver(true)
        }}
        onDragLeave={() => setOver(false)}
        onDrop={async (e) => {
          e.preventDefault()
          setOver(false)
          const list = await filesFromDrop(e.dataTransfer)
          if (list.length) add(projectId, lotId, list)
        }}
      >
        <Upload size={20} className="text-ink-3" />
        <p className="text-[0.875rem] text-ink-2">Glissez ici vos fichiers ou des dossiers entiers (plans, CCTP, notices…)</p>
        <div className="flex flex-wrap justify-center gap-2">
          <Button size="sm" icon={<Upload size={15} />} onClick={() => filesRef.current?.click()}>
            Ajouter des fichiers
          </Button>
          <Button size="sm" variant="ghost" icon={<FolderUp size={15} />} onClick={() => dirRef.current?.click()}>
            Ajouter un dossier
          </Button>
        </div>
        <input
          ref={filesRef}
          type="file"
          multiple
          className="hidden"
          onChange={(e) => {
            const list = filesFromInput(e.target.files).map((x) => ({ ...x, folder: '' }))
            if (list.length) add(projectId, lotId, list)
            e.target.value = ''
          }}
        />
        <input
          ref={dirRef}
          type="file"
          multiple
          className="hidden"
          onChange={(e) => {
            const list = filesFromInput(e.target.files)
            if (list.length) add(projectId, lotId, list)
            e.target.value = ''
          }}
        />
      </div>
      {!warn && (
        <p className="mt-2 flex items-start gap-1.5 text-[0.8125rem] text-ink-3">
          <Info size={14} className="mt-0.5 shrink-0" /> {note}
        </p>
      )}
      <UploadQueue projectId={projectId} lotId={lotId} />
    </div>
  )
}

function UploadQueue({ projectId, lotId }: { projectId: string; lotId: string | null }) {
  const jobs = useUploads((s) => s.jobs).filter((j) => j.projectId === projectId && j.lotId === lotId)
  const cancel = useUploads((s) => s.cancel)
  const clearDone = useUploads((s) => s.clearDone)
  if (!jobs.length) return null
  const active = jobs.filter((j) => j.status === 'sending' || j.status === 'waiting')
  const sent = jobs.reduce((s, j) => s + j.sent, 0)
  const size = jobs.reduce((s, j) => s + j.file.size, 0)
  return (
    <div className="mt-2.5 rounded-md border border-line bg-sheet">
      <div className="flex items-center justify-between gap-2 border-b border-line-2 px-3 py-1.5 text-[0.8125rem]">
        <span className="font-medium">
          {active.length ? `Envoi de ${active.length} fichier${active.length > 1 ? 's' : ''}, ${fmtSize(sent)} sur ${fmtSize(size)}` : 'Envoi terminé'}
        </span>
        {!active.length && (
          <button type="button" className="text-ink-2 hover:text-ink" onClick={clearDone}>
            Masquer
          </button>
        )}
      </div>
      <ul className="max-h-48 overflow-auto">
        {jobs.map((j) => (
          <li key={j.id} className="flex items-center gap-2 px-3 py-1 text-[0.8125rem]">
            <span className="min-w-0 flex-1 truncate">{[j.folder, j.file.name].filter(Boolean).join('/')}</span>
            {j.status === 'error' ? (
              <span className="shrink-0 text-bad">{j.error}</span>
            ) : j.status === 'done' ? (
              <span className="shrink-0 text-good">Envoyé</span>
            ) : (
              <span className="flex w-28 shrink-0 items-center gap-1.5">
                <Progress value={j.file.size ? j.sent / j.file.size : 0} />
                <span className="num w-8 text-right text-ink-3">{j.status === 'waiting' ? '…' : `${Math.round((j.sent / (j.file.size || 1)) * 100)}%`}</span>
              </span>
            )}
            {j.status !== 'done' && (
              <IconButton label="Annuler l’envoi" className="size-7" onClick={() => cancel(j.id)}>
                <X size={14} />
              </IconButton>
            )}
          </li>
        ))}
      </ul>
    </div>
  )
}
