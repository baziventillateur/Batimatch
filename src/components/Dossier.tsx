import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Archive, ChevronRight, CornerLeftUp, Download, Eye, File as FileIcon, FileImage, FileSpreadsheet, FileText, FileType, Folder, FolderSymlink, FolderUp, Info, Search, Trash2, Upload, X } from 'lucide-react'
import { api, errorMessage } from '../data'
import { fmtSize, kindOf, viewable, type FileRow } from '../lib/files'
import { FILES_EVENT, filesFromDrop, filesFromInput, useUploads } from '../lib/uploads'
import { downloadOne, downloadZip } from '../lib/zip'
import { Button, IconButton, Progress, Spinner, cx } from './ui'
import { ask, notice } from './confirm'

// La visionneuse charge EmbedPDF, docx-preview et ExcelJS : seulement à l'ouverture d'une pièce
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
  // Pièces du dossier ouvert : la visionneuse passe de l'une à l'autre
  const [siblings, setSiblings] = useState<FileRow[]>([])
  // Emplacement ouvert dans l'explorateur : les fichiers ajoutés y sont rangés
  const [space, setSpace] = useState<'main' | 'common'>('main')
  const [path, setPath] = useState('')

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
      notice(errorMessage(e))
    } finally {
      setZipping(null)
    }
  }

  /** Archive d'un sous-dossier : ses pièces, chemins relatifs à ce dossier */
  const zipFolder = async (name: string, list: FileRow[], base: string) => {
    setZipping({ done: 0, total: list.length })
    try {
      const rel = list.map((f) => ({ ...f, folder: f.folder.slice(base.length).replace(/^\//, '') }))
      await downloadZip(`${name}.zip`.replace(/[\\/:*?"<>|]+/g, '-'), [{ prefix: name, files: rel }], (done, t) => setZipping({ done, total: t }))
    } catch (e) {
      notice(errorMessage(e))
    } finally {
      setZipping(null)
    }
  }

  const remove = async (f: FileRow) => {
    if (!(await ask(`Supprimer « ${f.name} » du dossier ? Les entreprises ne le verront plus.`))) return
    try {
      await api.deleteFile(f)
      load()
    } catch (e) {
      notice(errorMessage(e))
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
          base={space === 'main' ? path : ''}
          compact={count > 0}
          note={
            lotId
              ? 'Visibles seulement par les entreprises acceptées sur ce lot.'
              : 'Attention : ces pièces sont communes à tous les lots. Toute entreprise acceptée sur au moins un lot de ce projet pourra les lire et les télécharger.'
          }
          warn={!lotId}
        />
      )}

      {files && (
        <Browser
          space={space}
          setSpace={setSpace}
          path={path}
          setPath={setPath}
          lotFiles={lotFiles}
          common={common}
          lot={!!lotId}
          canDelete={(f) => editable && (lotId ? f.lot_id === lotId : f.lot_id === null)}
          editableHint={lotId && editable ? 'Elles se gèrent depuis la page du projet.' : undefined}
          empty={!editable ? 'L’acheteur n’a pas encore déposé de pièce pour ce lot.' : null}
          onOpen={(f, siblings) => {
            setSiblings(siblings)
            setOpen(f)
          }}
          onDelete={remove}
          onZip={zipFolder}
          zipping={!!zipping}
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
          <FileViewer file={open} files={siblings.filter(viewable)} onClose={() => setOpen(null)} onOpen={setOpen} />
        </Suspense>
      )}
    </section>
  )
}

const COMMON = 'Pièces communes au projet'

interface Folder {
  name: string
  /** Chemin du dossier dans son espace (« Plans/RDC ») */
  path: string
  files: FileRow[]
  size: number
}

/** Sous-dossiers directs et pièces d'un dossier */
function listing(files: FileRow[], path: string) {
  const here: FileRow[] = []
  const subs = new Map<string, Folder>()
  for (const f of files) {
    if (f.folder === path) {
      here.push(f)
      continue
    }
    if (path && !f.folder.startsWith(`${path}/`)) continue
    const rest = path ? f.folder.slice(path.length + 1) : f.folder
    const name = rest.split('/')[0]
    const full = path ? `${path}/${name}` : name
    const d = subs.get(name) ?? { name, path: full, files: [], size: 0 }
    d.files.push(f)
    d.size += f.size
    subs.set(name, d)
  }
  const byName = (a: string, b: string) => a.localeCompare(b, 'fr', { numeric: true, sensitivity: 'base' })
  return { folders: [...subs.values()].sort((a, b) => byName(a.name, b.name)), files: here.sort((a, b) => byName(a.name, b.name)) }
}

/**
 * Explorateur du dossier : on entre dans les sous-dossiers, on remonte par le fil d'Ariane,
 * on ouvre une pièce dans la visionneuse ou on télécharge un dossier entier en .zip.
 * Dans un lot, les pièces communes au projet forment un dossier à part.
 */
function Browser({
  space,
  setSpace,
  path,
  setPath,
  lotFiles,
  common,
  lot,
  canDelete,
  editableHint,
  empty,
  onOpen,
  onDelete,
  onZip,
  zipping,
}: {
  space: 'main' | 'common'
  setSpace: (s: 'main' | 'common') => void
  path: string
  setPath: (p: string) => void
  lotFiles: FileRow[]
  common: FileRow[]
  lot: boolean
  canDelete: (f: FileRow) => boolean
  editableHint?: string
  empty: string | null
  onOpen: (f: FileRow, siblings: FileRow[]) => void
  onDelete: (f: FileRow) => void
  onZip: (name: string, files: FileRow[], base: string) => void
  zipping: boolean
}) {
  const [query, setQuery] = useState('')
  const all = lot ? [...lotFiles, ...common] : common
  const pool = space === 'common' || !lot ? common : lotFiles
  const { folders, files } = useMemo(() => listing(pool, path), [pool, path])
  const showCommonFolder = lot && space === 'main' && !path && common.length > 0

  const q = query.trim().toLocaleLowerCase('fr')
  const found = q ? all.filter((f) => `${f.folder}/${f.name}`.toLocaleLowerCase('fr').includes(q)) : null

  if (!all.length) return empty ? <p className="px-4 py-3 text-[0.875rem] text-ink-3">{empty}</p> : null

  const crumbs = [
    { label: lot ? 'Dossier du lot' : 'Pièces communes', go: () => (setSpace('main'), setPath('')) },
    ...(space === 'common' ? [{ label: COMMON, go: () => setPath('') }] : []),
    ...(path ? path.split('/') : []).map((seg, i, arr) => ({ label: seg, go: () => setPath(arr.slice(0, i + 1).join('/')) })),
  ]

  return (
    <div>
      <div className="flex flex-wrap items-center gap-2 border-b border-line-2 px-4 py-2">
        <nav aria-label="Emplacement dans le dossier" className="flex min-w-0 flex-1 flex-wrap items-center gap-1 text-[0.875rem]">
          {crumbs.map((c, i) => (
            <span key={i} className="flex min-w-0 items-center gap-1">
              {i > 0 && <ChevronRight size={14} className="shrink-0 text-ink-3" />}
              {i < crumbs.length - 1 ? (
                <button type="button" className="truncate text-plan hover:underline" onClick={c.go}>
                  {c.label}
                </button>
              ) : (
                <span className="truncate font-semibold">{c.label}</span>
              )}
            </span>
          ))}
        </nav>
        {all.length > 6 && (
          <label className="relative w-full sm:w-52">
            <Search size={14} className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-ink-3" />
            <input className="field h-8 w-full pl-8 text-[0.875rem]" placeholder="Chercher une pièce" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Chercher une pièce" />
          </label>
        )}
      </div>

      {space === 'common' && editableHint && <p className="bg-paper/60 px-4 py-1.5 text-[0.8125rem] text-ink-3">{editableHint}</p>}

      <ul className="py-1">
        {found ? (
          found.length ? (
            found.map((f) => <FileItem key={f.id} f={f} where={(f.lot_id === null && lot ? `${COMMON}/` : '') + f.folder} canDelete={canDelete(f)} onOpen={() => onOpen(f, found)} onDelete={() => onDelete(f)} />)
          ) : (
            <li className="px-4 py-3 text-[0.875rem] text-ink-3">Aucune pièce ne correspond.</li>
          )
        ) : (
          <>
            {(path || space === 'common') && (
              <li>
                <button
                  type="button"
                  className="flex w-full items-center gap-2 px-4 py-1.5 text-left text-[0.875rem] text-ink-2 hover:bg-paper"
                  onClick={() => (path ? setPath(path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '') : setSpace('main'))}
                >
                  <CornerLeftUp size={16} className="text-ink-3" /> Dossier parent
                </button>
              </li>
            )}
            {showCommonFolder && (
              <FolderItem
                name={COMMON}
                meta={`${common.length} pièce${common.length > 1 ? 's' : ''}, ${fmtSize(common.reduce((s, f) => s + f.size, 0))}, visibles de tous les lots`}
                shared
                onEnter={() => (setSpace('common'), setPath(''))}
                onZip={() => onZip(COMMON, common, '')}
                zipping={zipping}
              />
            )}
            {folders.map((d) => (
              <FolderItem
                key={d.path}
                name={d.name}
                meta={`${d.files.length} pièce${d.files.length > 1 ? 's' : ''}, ${fmtSize(d.size)}`}
                onEnter={() => setPath(d.path)}
                onZip={() => onZip(d.name, d.files, d.path)}
                zipping={zipping}
              />
            ))}
            {files.map((f) => (
              <FileItem key={f.id} f={f} canDelete={canDelete(f)} onOpen={() => onOpen(f, files)} onDelete={() => onDelete(f)} />
            ))}
            {!folders.length && !files.length && !showCommonFolder && <li className="px-4 py-3 text-[0.875rem] text-ink-3">{lot && space === 'main' && !path ? 'Aucune pièce propre à ce lot.' : 'Dossier vide.'}</li>}
          </>
        )}
      </ul>
    </div>
  )
}

function FolderItem({ name, meta, shared, onEnter, onZip, zipping }: { name: string; meta: string; shared?: boolean; onEnter: () => void; onZip: () => void; zipping: boolean }) {
  return (
    <li className="group flex items-center gap-2 py-1 pr-2 pl-4 hover:bg-paper/70">
      <button type="button" className="flex min-w-0 flex-1 items-center gap-2.5 text-left" onClick={onEnter}>
        {shared ? <FolderSymlink size={20} className="shrink-0 text-plan" /> : <Folder size={20} className="shrink-0 fill-[#f8e04e]/40 text-[#c9a400]" />}
        <span className="min-w-0">
          <span className="block truncate text-[0.9062rem] font-medium">{name}</span>
          <span className="block truncate text-[0.75rem] text-ink-3">{meta}</span>
        </span>
      </button>
      <IconButton label={`Télécharger le dossier ${name} (.zip)`} className="size-8" disabled={zipping} onClick={onZip}>
        <Archive size={15} />
      </IconButton>
      <ChevronRight size={16} className="shrink-0 text-ink-3" />
    </li>
  )
}

function FileItem({ f, where, canDelete, onOpen, onDelete }: { f: FileRow; where?: string; canDelete: boolean; onOpen: () => void; onDelete: () => void }) {
  const k = kindOf(f)
  const Icon = ICONS[k]
  return (
    <li className="group flex items-center gap-2 py-1 pr-2 pl-4 hover:bg-paper/70">
      <Icon size={18} className={cx('shrink-0', TINT[k])} />
      <button
        type="button"
        className="min-w-0 flex-1 text-left"
        title={viewable(f) ? `Ouvrir ${f.name}` : `Télécharger ${f.name}`}
        onClick={() => (viewable(f) ? onOpen() : downloadOne(f).catch((e) => notice(errorMessage(e))))}
      >
        <span className="block truncate text-[0.9062rem] hover:text-plan hover:underline">{f.name}</span>
        {where && <span className="block truncate text-[0.75rem] text-ink-3">{where}</span>}
      </button>
      <span className="num hidden shrink-0 text-[0.75rem] text-ink-3 sm:inline">{fmtSize(f.size)}</span>
      {viewable(f) && (
        <IconButton label={`Voir ${f.name}`} className="size-8" onClick={onOpen}>
          <Eye size={16} />
        </IconButton>
      )}
      <IconButton label={`Télécharger ${f.name}`} className="size-8" onClick={() => downloadOne(f).catch((e) => notice(errorMessage(e)))}>
        <Download size={16} />
      </IconButton>
      {canDelete && (
        <IconButton label={`Supprimer ${f.name}`} className="size-8 hover:text-bad" onClick={onDelete}>
          <Trash2 size={15} />
        </IconButton>
      )}
    </li>
  )
}

/** Zone de dépôt : fichiers ou dossiers entiers, par glisser-déposer ou par les boutons */
export function Dropzone({ projectId, lotId, note, warn, base = '', compact }: { projectId: string; lotId: string | null; note: string; warn?: boolean; base?: string; compact?: boolean }) {
  const addRaw = useUploads((s) => s.add)
  // Rangement dans le dossier ouvert de l'explorateur
  const add = (pid: string, lid: string | null, list: { file: File; folder: string }[]) => addRaw(pid, lid, list.map((x) => ({ ...x, folder: [base, x.folder].filter(Boolean).join('/') })))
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
        className={cx(
          'flex rounded-lg border-2 border-dashed transition-colors',
          compact ? 'flex-wrap items-center gap-2 px-3 py-2' : 'flex-col items-center gap-2 px-4 py-4 text-center',
          over ? 'border-plan bg-plan-soft' : 'border-line bg-paper/50',
        )}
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
        <Upload size={compact ? 16 : 20} className="text-ink-3" />
        <p className={cx('text-[0.875rem] text-ink-2', compact && 'min-w-0 flex-1')}>
          {compact ? 'Glissez ici d’autres fichiers ou dossiers' : 'Glissez ici vos fichiers ou des dossiers entiers (plans, CCTP, notices…)'}
          {base && <span className="text-ink-3"> : ils iront dans « {base} »</span>}
        </p>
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
