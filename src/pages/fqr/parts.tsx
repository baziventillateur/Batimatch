// Petits éléments communs aux pages FQR : état, images (dépôt, aperçu), liste réordonnable
import { Suspense, createContext, lazy, useContext, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { DndContext, KeyboardSensor, PointerSensor, TouchSensor, closestCenter, useSensor, useSensors, type DragEndEvent } from '@dnd-kit/core'
import { SortableContext, arrayMove, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable'
import { restrictToParentElement, restrictToVerticalAxis } from '@dnd-kit/modifiers'
import { CSS } from '@dnd-kit/utilities'
import { FileText, GripVertical, ImagePlus, Paperclip, PenLine, X } from 'lucide-react'
import { api, errorMessage } from '../../data'
import { FQR_STATE, fqrDaysLeft, fqrLateDays, fqrState, myFqrState, type FqrFile, type FqrItem } from '../../lib/fqr'
import { Spinner, cx } from '../../components/ui'
import type { FileRow } from '../../lib/files'
import { StateMark } from '../cprd/parts'

/** Vrai sur un écran étroit (téléphone) : la barre d'actions passe en bas de l'écran */
export function useNarrow(q = '(max-width: 639px)') {
  const [on, setOn] = useState(() => typeof window !== 'undefined' && window.matchMedia(q).matches)
  useEffect(() => {
    const m = window.matchMedia(q)
    const fn = () => setOn(m.matches)
    m.addEventListener('change', fn)
    return () => m.removeEventListener('change', fn)
  }, [q])
  return on
}

const PILL = 'inline-flex items-center gap-1 rounded-full px-1.5 py-px text-[0.7188rem] font-semibold whitespace-nowrap'

/** Pastille d'état d'une FQR : « En attente · 1/2 », « En retard +4 j »… Un destinataire voit où en est sa propre réponse */
export function FqrStatePill({ f, today }: { f: FqrItem; today: string }) {
  if (f.role === 'recipient') {
    const mine = myFqrState(f, today)
    if (mine === 'done') return <span className={cx(PILL, 'bg-good-soft text-good')}>✅ Répondu</span>
    if (mine === 'late') return <span className={cx(PILL, 'bg-bad-soft text-bad')}>En retard +{fqrLateDays(f, today)} j</span>
    if (mine === 'todo') {
      const left = fqrDaysLeft(f, today)
      return <span className={cx(PILL, 'bg-plan-soft text-plan')}>À répondre{left != null && <span className="font-medium opacity-80">· J-{left}</span>}</span>
    }
  }
  const { state, done, needed } = fqrState(f, today)
  const late = state === 'late' ? fqrLateDays(f, today) : 0
  const extra = state === 'partial' || (state === 'waiting' && needed > 1) ? `· ${done}/${needed}` : late ? `+${late} j` : ''
  return (
    <>
      <span className={cx(PILL, FQR_STATE[state].tone)}>
        {FQR_STATE[state].label}
        {extra && <span className="font-medium opacity-80">{extra}</span>}
      </span>
      {f.reopened && <span className={cx(PILL, 'bg-warn-soft text-warn')}>✏️ En correction</span>}
    </>
  )
}

/** Repère d'état (mêmes formes que le CPRD) */
export function FqrMark({ f, today }: { f: FqrItem; today: string }) {
  const { state } = fqrState(f, today)
  return <StateMark kind={FQR_STATE[state].mark} label={FQR_STATE[state].label} />
}

// ─── Images ─────────────────────────────────────────────────────────────────────
const urls = new Map<string, Promise<string>>()
/** Adresse lisible d'une image (lien signé, gardé le temps de la visite) */
export function useFileUrl(path: string | undefined) {
  const [url, setUrl] = useState<string | null>(null)
  useEffect(() => {
    if (!path) return setUrl(null)
    if (/^(data:|blob:|https?:)/.test(path)) return setUrl(path)
    let live = true
    if (!urls.has(path)) urls.set(path, api.fqrFileUrl(path))
    urls.get(path)!.then(
      (u) => live && setUrl(u),
      () => {
        urls.delete(path)
        if (live) setUrl(null)
      },
    )
    return () => {
      live = false
    }
  }, [path])
  return url
}

/** N° d'annexe d'une image (fourni par la fiche), pour l'afficher sur sa vignette */
export const AnnexContext = createContext<(path: string) => number | undefined>(() => undefined)

export function FqrImage({
  path,
  alt,
  onRemove,
  className,
  annex,
  onAnnex,
  onOpen,
  onAnnotate,
  annotateTitle,
  highlight,
}: {
  path: string
  alt: string
  onRemove?: () => void
  /** Ouvre directement l'éditeur d'annotations (badge ✏️) */
  onAnnotate?: () => void
  annotateTitle?: string
  /** Vient d'être annotée / ajoutée : la vignette est montrée et soulignée un instant */
  highlight?: boolean
  /** Ouvre la visionneuse (sinon l'image s'ouvre dans un nouvel onglet) */
  onOpen?: () => void
  className?: string
  /** Cochée pour l'annexe en grand format */
  annex?: boolean
  onAnnex?: () => void
}) {
  const url = useFileUrl(path)
  const no = useContext(AnnexContext)(path)
  const box = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    if (highlight) box.current?.scrollIntoView({ block: 'center', behavior: 'smooth' })
  }, [highlight])
  return (
    <span ref={box} className={cx('fqr-img group relative block overflow-hidden rounded-md border border-line-2 bg-paper transition-shadow', highlight && 'ring-2 ring-plan ring-offset-2', className)}>
      {url ? (
        onOpen ? (
          <button type="button" className="block h-full w-full cursor-zoom-in" aria-label={`Ouvrir ${alt}`} onClick={onOpen}>
            <img src={url} alt={alt} className="h-full w-full object-contain" loading="lazy" />
          </button>
        ) : (
          <a href={url} target="_blank" rel="noreferrer noopener" className="block h-full w-full">
            <img src={url} alt={alt} className="h-full w-full object-contain" loading="lazy" />
          </a>
        )
      ) : (
        <span className="grid h-full w-full place-items-center">
          <Spinner />
        </span>
      )}
      {onRemove && (
        <button
          type="button"
          className="no-print absolute top-1 right-1 grid size-6 place-items-center rounded-full bg-sheet/90 text-ink-2 shadow hover:text-bad"
          aria-label="Retirer l’image"
          onClick={onRemove}
        >
          <X size={13} />
        </button>
      )}
      {onAnnotate && url && (
        <button
          type="button"
          className="no-print absolute right-1 bottom-1 grid size-6 place-items-center rounded-full bg-sheet/90 text-plan shadow hover:bg-plan hover:text-white"
          title={annotateTitle ?? 'Annoter (stylo, surligneur, texte)'}
          aria-label={annotateTitle ?? `Annoter ${alt}`}
          onClick={onAnnotate}
        >
          <PenLine size={12} />
        </button>
      )}
      {onAnnex ? (
        <button
          type="button"
          aria-pressed={!!annex}
          title="Reprendre cette image en grand format, en annexe de la fiche"
          className={cx(
            'no-print absolute bottom-1 left-1 inline-flex items-center gap-1 rounded-full px-1.5 py-0.5 text-[0.6875rem] font-semibold shadow',
            annex ? 'bg-plan text-white' : 'bg-sheet/90 text-ink-2 hover:text-plan',
          )}
          onClick={onAnnex}
        >
          {annex ? '☑' : '☐'} Annexe{annex && no ? ` ${no}` : ''}
        </button>
      ) : (
        annex && no && <span className="absolute bottom-1 left-1 rounded-full bg-sheet/90 px-1.5 py-0.5 text-[0.6875rem] font-semibold text-ink shadow">Annexe {no}</span>
      )}
    </span>
  )
}

/** Image réduite avant l'envoi (1 800 px au plus, JPEG) : rapide à déposer et à ouvrir */
export async function shrinkImage(file: File): Promise<Blob> {
  if (!file.type.startsWith('image/') || file.type === 'image/gif' || file.size < 350_000) return file
  try {
    const bmp = await createImageBitmap(file)
    const k = Math.min(1, 1800 / Math.max(bmp.width, bmp.height))
    const c = document.createElement('canvas')
    c.width = Math.round(bmp.width * k)
    c.height = Math.round(bmp.height * k)
    c.getContext('2d')!.drawImage(bmp, 0, 0, c.width, c.height)
    const blob = await new Promise<Blob | null>((res) => c.toBlob(res, 'image/jpeg', 0.85))
    return blob && blob.size < file.size ? blob : file
  } catch {
    return file
  }
}

// ─── Coller une capture (Ctrl+V) ────────────────────────────────────────────────
// Un seul écouteur pour la page : l'image collée va au bloc où l'on vient de cliquer ou d'écrire
// (zone marquée data-paste-scope) ; sinon au bloc « principal » (les illustrations de la question,
// ou le bloc de réponse du destinataire). Un texte collé dans un champ reste un texte.
type AddOpts = { annex?: boolean; mark?: boolean }
type PasteTarget = { root: () => HTMLElement | null; add: (files: File[], opts?: AddOpts) => void; primary?: boolean }
/** Pièces jointes de la réponse du destinataire (y reçoit un plan PDF annoté) */
type FileTarget = { root: () => HTMLElement | null; add: (files: File[]) => void }
const fileTargets = new Set<FileTarget>()
const regListeners = new Set<() => void>()
const regChanged = () => regListeners.forEach((l) => l())
const subscribeReg = (l: () => void) => (regListeners.add(l), () => void regListeners.delete(l))
const pasteTargets = new Set<PasteTarget>()
let lastTouched: Element | null = null
let pasteReady = false
const scopeOf = (t: PasteTarget) => {
  const r = t.root()
  return (r?.closest('[data-paste-scope]') as HTMLElement | null) ?? r
}
function installPaste() {
  if (pasteReady || typeof document === 'undefined') return
  pasteReady = true
  const touch = (e: Event) => (lastTouched = e.target as Element)
  document.addEventListener('pointerdown', touch, true)
  document.addEventListener('focusin', touch, true)
  document.addEventListener('paste', (e) => {
    const files = [...(e.clipboardData?.files ?? [])].filter((f) => f.type.startsWith('image/'))
    if (!files.length || !pasteTargets.size) return
    const active = document.activeElement && document.activeElement !== document.body ? document.activeElement : null
    // Texte copié (Excel, Word…) collé dans un champ : on le laisse faire
    if (active?.matches('input, textarea, [contenteditable="true"]') && e.clipboardData?.getData('text/plain')?.trim()) return
    const el = active ?? lastTouched
    let best: { t: PasteTarget; scope: HTMLElement } | null = null
    for (const t of pasteTargets) {
      const scope = scopeOf(t)
      if (scope && el && scope.contains(el) && (!best || best.scope.contains(scope))) best = { t, scope }
    }
    if (!best) {
      if (el?.closest('dialog[open], [role="dialog"]')) return
      const main = [...pasteTargets].find((t) => t.primary)
      if (!main) return
      best = { t: main, scope: scopeOf(main)! }
    }
    e.preventDefault()
    best.t.add(files)
    best.scope?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
  })
}
/** Petit message de confirmation en bas de l'écran (au-dessus de la barre d'actions sur téléphone) */
function flash(text: string) {
  const el = document.createElement('div')
  el.setAttribute('role', 'status')
  el.className = 'no-print fixed bottom-20 left-1/2 z-50 -translate-x-1/2 rounded-full bg-ink px-3 py-1.5 text-[0.8125rem] font-medium text-sheet shadow-lg sm:bottom-6'
  el.textContent = text
  document.body.appendChild(el)
  window.setTimeout(() => el.remove(), 2200)
}
/** Inscrit une zone qui accepte les captures collées */
export function usePasteTarget(root: { current: HTMLElement | null }, add: ((files: File[], opts?: AddOpts) => void) | null, primary = false) {
  const addRef = useRef(add)
  addRef.current = add
  const on = !!add
  useEffect(() => {
    if (!on) return
    installPaste()
    const t: PasteTarget = { root: () => root.current, add: (files, opts) => addRef.current?.(files, opts), primary }
    pasteTargets.add(t)
    regChanged()
    return () => {
      pasteTargets.delete(t)
      regChanged()
    }
  }, [on, primary, root])
}
/** Bloc principal qui reçoit les images (la réponse du destinataire) : une image annotée en lecture seule y est ajoutée */
function primaryAdd(): ((files: File[], opts?: AddOpts) => void) | null {
  const t = [...pasteTargets].find((x) => x.primary)
  return t ? t.add : null
}
function primaryFileAdd(): ((files: File[]) => void) | null {
  const t = [...fileTargets][0]
  if (!t) return null
  return (files) => {
    t.add(files)
    t.root()?.scrollIntoView({ block: 'center', behavior: 'smooth' })
  }
}
/** Le destinataire a une réponse ouverte : il peut y ajouter une copie annotée (image ; plan PDF) */
function useAnswerTargets() {
  const v = useSyncExternalStore(subscribeReg, () => `${[...pasteTargets].some((t) => t.primary) ? 'i' : ''}${fileTargets.size ? 'f' : ''}`)
  return { img: v.includes('i'), file: v.includes('f') }
}
/** Message avec une action (« ↩️ Annuler ») pendant quelques secondes */
function flashAction(text: string, label: string, action: () => void, ms = 10000) {
  const el = document.createElement('div')
  el.setAttribute('role', 'status')
  el.className =
    'no-print fixed bottom-20 left-1/2 z-[150] flex -translate-x-1/2 items-center gap-3 rounded-full bg-ink py-1.5 pr-1.5 pl-3.5 text-[0.8125rem] font-medium whitespace-nowrap text-sheet shadow-lg sm:bottom-6'
  el.textContent = text
  const b = document.createElement('button')
  b.type = 'button'
  b.className = 'rounded-full bg-white/15 px-2.5 py-0.5 font-semibold hover:bg-white/25'
  b.textContent = label
  b.onclick = () => (el.remove(), action())
  el.appendChild(b)
  document.body.appendChild(el)
  window.setTimeout(() => el.remove(), ms)
}
const annotatedName = (name: string) => `${name.replace(/\.[a-z0-9]+$/i, '').replace(/-annotee$/, '')}-annotee.jpg`

/** Sur ordinateur (souris) : on peut coller une capture */
const PASTE_HINT = 'hidden [@media(pointer:fine)]:inline'

/** Galerie d'images d'un bloc : ajout par bouton, glisser-déposer ou capture collée (Ctrl+V), 12 au plus */
export function ImageGallery({
  paths,
  onChange,
  upload,
  editable,
  label,
  primary,
  compact,
  collapsed,
  onPasted,
  annex,
  onAnnex,
}: {
  paths: string[]
  onChange?: (paths: string[]) => void
  upload?: (file: Blob) => Promise<string>
  editable: boolean
  label: string
  /** Reçoit les captures collées quand aucun autre bloc n'a la main */
  primary?: boolean
  /** Vignettes plus petites (illustrations d'un champ) */
  compact?: boolean
  /** Rien d'affiché tant qu'il n'y a pas d'image (le collage reste possible) */
  collapsed?: boolean
  onPasted?: () => void
  /** Images cochées « annexe » (grand format en fin de fiche) ; sans onAnnex, pas de case */
  annex?: string[]
  onAnnex?: (paths: string[]) => void
}) {
  const [busy, setBusy] = useState(0)
  const [error, setError] = useState<string | null>(null)
  const [over, setOver] = useState(false)
  const [view, setView] = useState<{ at: number; edit?: boolean } | null>(null)
  const [mark, setMark] = useState<string | null>(null)
  const answer = useAnswerTargets()
  const input = useRef<HTMLInputElement>(null)
  const root = useRef<HTMLDivElement>(null)
  const latest = useRef(paths)
  const annexRef = useRef(annex)
  annexRef.current = annex
  const show = (p: string) => {
    setMark(p)
    window.setTimeout(() => setMark((m) => (m === p ? null : m)), 1800)
  }
  const swap = (from: string, to: string) => {
    if (!onChange) return
    latest.current = latest.current.map((x) => (x === from ? to : x))
    onChange(latest.current)
    const ax = annexRef.current
    if (onAnnex && ax?.includes(from)) onAnnex(ax.map((x) => (x === from ? to : x)))
  }
  // Annotation : dans un bloc qu'on peut modifier, l'image annotée remplace l'originale (même place, même case
  // « annexe »), avec « ↩️ Annuler » quelques secondes ; en lecture seule, la copie annotée va dans la réponse
  // du destinataire (cochée « annexe » pour être lisible dans le PDF) ; l'image de la question ne change pas.
  const canEdit = !!(editable && upload && onChange)
  const canAnnotate = canEdit || answer.img
  const onEdited = canEdit
    ? async (item: ViewItem, blob: Blob) => {
        const path = await upload!(blob)
        swap(item.path, path)
        show(path)
        flashAction('✏️ Annotation enregistrée', '↩️ Annuler', () => swap(path, item.path))
      }
    : answer.img
      ? async (item: ViewItem, blob: Blob) => {
          primaryAdd()?.([new File([blob], annotatedName(item.name), { type: 'image/jpeg' })], { annex: true, mark: true })
          flash('✏️ Copie annotée ajoutée à votre réponse')
        }
      : undefined
  latest.current = paths
  const add = async (files: File[], opts?: AddOpts) => {
    const imgs = files.filter((f) => f.type.startsWith('image/')).slice(0, Math.max(0, 12 - latest.current.length))
    if (!imgs.length || !upload || !onChange) return
    setError(null)
    setBusy((b) => b + imgs.length)
    for (const f of imgs) {
      try {
        const path = await upload(await shrinkImage(f))
        latest.current = [...latest.current, path]
        onChange(latest.current)
        if (opts?.annex && onAnnex) onAnnex([...(annexRef.current ?? []), path])
        if (opts?.mark) show(path)
      } catch (e) {
        setError(errorMessage(e))
      } finally {
        setBusy((b) => b - 1)
      }
    }
  }
  const hidden = collapsed && !paths.length && !busy && !error
  // Une zone fermée (illustrations d'un champ pas encore ouvertes) ne prend pas les captures collées
  usePasteTarget(
    root,
    editable && upload && onChange && !hidden
      ? (files, opts) => {
          onPasted?.()
          if (!opts) flash(`🖼️ Capture ajoutée · ${label}`)
          void add(files, opts)
        }
      : null,
    primary,
  )
  if (!editable && !paths.length) return null
  return (
    <div
      ref={root}
      className={cx('grid gap-1.5', hidden && 'hidden', over && 'rounded-md ring-2 ring-plan/40')}
      onDragOver={editable ? (e) => (e.preventDefault(), setOver(true)) : undefined}
      onDragLeave={editable ? () => setOver(false) : undefined}
      onDrop={
        editable
          ? (e) => {
              e.preventDefault()
              setOver(false)
              void add([...e.dataTransfer.files])
            }
          : undefined
      }
    >
      {(paths.length > 0 || busy > 0) && (
        <div className={cx('fqr-gallery grid gap-1.5', compact ? 'grid-cols-3 sm:grid-cols-4' : 'grid-cols-2 sm:grid-cols-3')}>
          {paths.map((p, i) => (
            <FqrImage
              key={p}
              path={p}
              alt={`${label} ${i + 1}`}
              className="aspect-[4/3]"
              onOpen={() => setView({ at: i })}
              onAnnotate={canAnnotate ? () => setView({ at: i, edit: true }) : undefined}
              annotateTitle={canEdit ? undefined : 'Annoter une copie pour votre réponse'}
              highlight={mark === p}
              onRemove={editable && onChange ? () => onChange(paths.filter((x) => x !== p)) : undefined}
              annex={!!annex?.includes(p)}
              onAnnex={editable && onAnnex ? () => onAnnex(annex?.includes(p) ? annex.filter((x) => x !== p) : [...(annex ?? []), p]) : undefined}
            />
          ))}
          {Array.from({ length: busy }, (_, i) => (
            <span key={`b${i}`} className="grid aspect-[4/3] place-items-center rounded-md border border-dashed border-line bg-paper">
              <Spinner />
            </span>
          ))}
        </div>
      )}
      {editable && paths.length < 12 && (
        <button
          type="button"
          className="no-print inline-flex items-center gap-1.5 justify-self-start rounded-md border border-dashed border-line px-2.5 py-1.5 text-[0.8125rem] text-ink-2 hover:border-plan hover:text-plan"
          onClick={() => input.current?.click()}
        >
          <ImagePlus size={14} /> {compact ? 'Image' : 'Ajouter des images'}
          <span className={cx('text-ink-3', PASTE_HINT)}>· Ctrl+V</span>
        </button>
      )}
      <input
        ref={input}
        type="file"
        accept="image/*"
        multiple
        hidden
        onChange={(e) => {
          void add([...(e.target.files ?? [])])
          e.target.value = ''
        }}
      />
      {error && <p className="text-[0.75rem] text-bad">{error}</p>}
      {view && <FqrViewer items={paths.map((p, i) => imageItem(p, label, i))} start={view.at} editFirst={view.edit} onClose={() => setView(null)} onEdited={onEdited} />}
    </div>
  )
}

// ─── Pièces jointes (PDF, plans…) ───────────────────────────────────────────────
const sizeText = (n: number) => (n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1).replace('.', ',')} Mo` : `${Math.max(1, Math.round(n / 1024))} Ko`)

const annotatable = (name: string) => /\.(pdf|png|jpe?g|webp)$/i.test(name)
function FileChip({ file, onRemove, onOpen, onAnnotate, annotateTitle }: { file: FqrFile; onRemove?: () => void; onOpen?: () => void; onAnnotate?: () => void; annotateTitle?: string }) {
  const url = useFileUrl(file.path)
  return (
    <li className="fqr-file inline-flex max-w-full items-center gap-1.5 rounded-md border border-line-2 bg-paper py-1 pr-1 pl-2 text-[0.8125rem]">
      <FileText size={14} className="shrink-0 text-ink-3" aria-hidden />
      {onOpen ? (
        <button type="button" className="min-w-0 truncate text-left font-medium hover:underline" title="Ouvrir dans la visionneuse" onClick={onOpen}>
          {file.name}
        </button>
      ) : url ? (
        <a href={url} target="_blank" rel="noreferrer noopener" download={file.name} className="min-w-0 truncate font-medium hover:underline">
          {file.name}
        </a>
      ) : (
        <span className="min-w-0 truncate font-medium">{file.name}</span>
      )}
      <span className="shrink-0 text-[0.75rem] text-ink-3">· {sizeText(file.size)}</span>
      {onAnnotate && annotatable(file.name) && (
        <button
          type="button"
          className="no-print grid size-6 shrink-0 place-items-center rounded text-plan hover:bg-plan-soft"
          title={annotateTitle ?? 'Annoter (stylo, surligneur, texte)'}
          aria-label={annotateTitle ?? `Annoter ${file.name}`}
          onClick={onAnnotate}
        >
          <PenLine size={13} />
        </button>
      )}
      {onRemove && (
        <button type="button" className="no-print grid size-6 shrink-0 place-items-center rounded text-ink-3 hover:text-bad" aria-label={`Retirer ${file.name}`} onClick={onRemove}>
          <X size={13} />
        </button>
      )}
    </li>
  )
}

/** Pièces jointes d'un bloc : PDF, plans, images ; 12 au plus, 15 Mo chacune */
export function FileList({
  files,
  onChange,
  upload,
  editable,
  primary,
}: {
  files: FqrFile[]
  onChange?: (files: FqrFile[]) => void
  upload?: (file: File) => Promise<FqrFile>
  editable: boolean
  /** Pièces de la réponse du destinataire : y reçoivent un plan annoté depuis la question */
  primary?: boolean
}) {
  const [busy, setBusy] = useState(0)
  const [error, setError] = useState<string | null>(null)
  const [view, setView] = useState<{ at: number; edit?: boolean } | null>(null)
  const input = useRef<HTMLInputElement>(null)
  const latest = useRef(files)
  latest.current = files
  const root = useRef<HTMLDivElement>(null)
  const addRef = useRef<(list: File[]) => void>(() => {})
  const answer = useAnswerTargets()
  const canEdit = !!(editable && upload && onChange)
  useEffect(() => {
    if (!primary || !canEdit) return
    const t: FileTarget = { root: () => root.current, add: (list) => addRef.current(list) }
    fileTargets.add(t)
    regChanged()
    return () => {
      fileTargets.delete(t)
      regChanged()
    }
  }, [primary, canEdit])
  // Annotation d'une pièce qu'on peut modifier : la version annotée s'ajoute juste après l'originale
  // (« nom annoté.pdf ») ; en lecture seule, elle va dans les pièces de la réponse du destinataire.
  const annotatedFile = (item: ViewItem, blob: Blob) =>
    item.kind === 'image'
      ? new File([blob], annotatedName(item.name), { type: 'image/jpeg' })
      : new File([blob], `${item.name.replace(/\.pdf$/i, '').replace(/ annoté$/, '')} annoté.pdf`, { type: 'application/pdf' })
  const onEdited = canEdit
    ? async (item: ViewItem, blob: Blob) => {
        const x = await upload!(annotatedFile(item, blob))
        const prev = latest.current
        const at = prev.findIndex((y) => y.path === item.path)
        const full = prev.length >= 12 // 12 pièces au plus : la version annotée prend alors la place de l'originale
        const next = [...prev]
        if (full) next.splice(at, 1, x)
        else next.splice(at + 1, 0, x)
        latest.current = next
        onChange!(next)
        flashAction(full ? '✏️ Pièce annotée' : '✏️ Version annotée ajoutée', '↩️ Annuler', () => {
          latest.current = latest.current.flatMap((y) => (y.path === x.path ? (full ? [prev[at]] : []) : [y]))
          onChange!(latest.current)
        })
      }
    : answer.file
      ? async (item: ViewItem, blob: Blob) => {
          primaryFileAdd()?.([annotatedFile(item, blob)])
          flash('✏️ Copie annotée ajoutée à votre réponse')
        }
      : undefined
  const add = async (list: File[]) => {
    const take = list.slice(0, Math.max(0, 12 - latest.current.length))
    if (!take.length || !upload || !onChange) return
    setError(null)
    setBusy((b) => b + take.length)
    for (const f of take) {
      try {
        const x = await upload(f)
        latest.current = [...latest.current, x]
        onChange(latest.current)
      } catch (e) {
        setError(errorMessage(e))
      } finally {
        setBusy((b) => b - 1)
      }
    }
  }
  addRef.current = (list) => void add(list)
  if (!editable && !files.length) return null
  return (
    <div ref={root} className="grid gap-1.5">
      {(files.length > 0 || busy > 0) && (
        <ul className="flex flex-wrap gap-1.5">
          {files.map((x) => (
            <FileChip
              key={x.path}
              file={x}
              onOpen={() => setView({ at: files.indexOf(x) })}
              onAnnotate={onEdited ? () => setView({ at: files.indexOf(x), edit: true }) : undefined}
              annotateTitle={canEdit ? undefined : 'Annoter une copie pour votre réponse'}
              onRemove={editable && onChange ? () => onChange(files.filter((y) => y.path !== x.path)) : undefined}
            />
          ))}
          {busy > 0 && (
            <li className="inline-flex items-center gap-1.5 rounded-md border border-dashed border-line px-2 py-1 text-[0.8125rem] text-ink-3">
              <Spinner /> Envoi…
            </li>
          )}
        </ul>
      )}
      {editable && files.length < 12 && (
        <button
          type="button"
          className="no-print inline-flex items-center gap-1.5 justify-self-start rounded-md border border-dashed border-line px-2.5 py-1.5 text-[0.8125rem] text-ink-2 hover:border-plan hover:text-plan"
          onClick={() => input.current?.click()}
        >
          <Paperclip size={14} /> Joindre <span className="text-ink-3">(PDF, plans)</span>
        </button>
      )}
      <input
        ref={input}
        type="file"
        multiple
        hidden
        onChange={(e) => {
          void add([...(e.target.files ?? [])])
          e.target.value = ''
        }}
      />
      {error && <p className="text-[0.75rem] text-bad">{error}</p>}
      {view && <FqrViewer items={files.map(fileItem)} start={view.at} editFirst={view.edit} onClose={() => setView(null)} onEdited={onEdited} />}
    </div>
  )
}

// ─── Visionneuse et annotation (outils de PaceApp) ──────────────────────────────
const FileViewer = lazy(() => import('../../components/FileViewer'))
const PdfEditorDialog = lazy(() => import('../../components/PdfEditorDialog'))

export interface ViewItem {
  path: string
  name: string
  kind: 'image' | 'pdf' | 'other'
  size?: number
}
const fileUrl = (p: string) => (/^(data:|blob:|https?:)/.test(p) ? Promise.resolve(p) : api.fqrFileUrl(p))
const baseName = (p: string, fallback: string) => (p.startsWith('data:') ? fallback : p.split('/').pop() || fallback)
export const imageItem = (p: string, label: string, i: number): ViewItem => ({ path: p, name: baseName(p, `${label} ${i + 1}.jpg`), kind: 'image' })
export const fileItem = (x: FqrFile): ViewItem => ({ path: x.path, name: x.name, size: x.size, kind: /\.pdf$/i.test(x.name) ? 'pdf' : /\.(png|jpe?g|webp|gif|bmp)$/i.test(x.name) ? 'image' : 'other' })

/**
 * Visionneuse plein écran (celle de PaceApp, déjà utilisée pour les pièces du dossier) : PDF et images, zoom, défilement ;
 * « Annoter » ouvre l'éditeur de PaceApp (stylo, surligneur, texte, images). L'annotation enregistrée remplace la pièce.
 */
export function FqrViewer({
  items,
  start,
  onClose,
  onEdited,
  editFirst,
}: {
  items: ViewItem[]
  start: number
  onClose: () => void
  onEdited?: (item: ViewItem, blob: Blob) => Promise<void>
  /** Ouvre directement l'éditeur (badge ✏️) ; sa fermeture ferme tout */
  editFirst?: boolean
}) {
  const [i, setI] = useState(Math.max(0, Math.min(start, items.length - 1)))
  const [editUrl, setEditUrl] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const direct = !!(editFirst && onEdited)
  const closeAfter = useRef(direct)
  const closeRef = useRef(onClose)
  closeRef.current = onClose
  const item = items[i]
  useEffect(() => () => void (editUrl && URL.revokeObjectURL(editUrl)), [editUrl])
  // Bouton « retour » du téléphone : ferme la visionneuse (l'éditeur gère le sien, avec confirmation s'il y a des changements)
  useEffect(() => {
    const token = `fqr-viewer-${Date.now()}`
    window.history.pushState({ ...window.history.state, __fqrViewer: token }, '')
    const onPop = () => {
      if ((window.history.state as { __fqrViewer?: string } | null)?.__fqrViewer === token) return // l'éditeur vient de se fermer
      closeRef.current()
    }
    window.addEventListener('popstate', onPop)
    return () => {
      window.removeEventListener('popstate', onPop)
      if ((window.history.state as { __fqrViewer?: string } | null)?.__fqrViewer === token) window.history.back()
    }
  }, [])
  const openEditor = async () => {
    if (!item || item.kind === 'other') return
    setBusy(true)
    try {
      const { editableUrl } = await import('../../lib/annotate')
      setEditUrl(await editableUrl(await fileUrl(item.path), item.kind))
    } catch (e) {
      flash(errorMessage(e))
      if (direct) onClose()
    } finally {
      setBusy(false)
    }
  }
  useEffect(() => {
    if (direct) void openEditor()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  if (!item) return null
  const row = (x: ViewItem): FileRow => ({
    id: x.path,
    project_id: '',
    lot_id: null,
    path: x.path,
    name: x.name,
    folder: '',
    size: x.size ?? 0,
    mime: x.kind === 'pdf' ? 'application/pdf' : x.kind === 'image' ? 'image/jpeg' : '',
    created_at: '',
  })
  return (
    <Suspense fallback={null}>
      {!editUrl && !direct && (
        <FileViewer
          file={row(item)}
          files={items.map(row)}
          onClose={onClose}
          onOpen={(f) =>
            setI(
              Math.max(
                0,
                items.findIndex((x) => x.path === f.path),
              ),
            )
          }
          getUrl={(f) => fileUrl(f.path)}
          onDownload={(f) =>
            void fileUrl(f.path).then((u) => {
              const a = Object.assign(document.createElement('a'), { href: u, download: f.name, rel: 'noopener', target: '_blank' })
              document.body.append(a)
              a.click()
              a.remove()
            })
          }
          onEdit={onEdited && !busy ? () => void openEditor() : undefined}
        />
      )}
      {direct && !editUrl && (
        <div className="fixed inset-0 z-[110] grid place-items-center bg-black/30">
          <span className="inline-flex items-center gap-2 rounded-full bg-sheet px-3.5 py-2 text-[0.8125rem] font-medium shadow-lg">
            <Spinner /> Ouverture de l’éditeur…
          </span>
        </div>
      )}
      {editUrl && (
        <PdfEditorDialog
          open
          single={item.kind === 'image'}
          url={editUrl}
          name={item.name}
          onOpenChange={(o) => {
            if (o) return
            setEditUrl(null)
            // laisse l'éditeur rendre son entrée d'historique avant de fermer la visionneuse
            if (closeAfter.current) window.setTimeout(() => closeRef.current(), 120)
          }}
          onSave={async (blob) => {
            const { pdfPageToImage } = await import('../../lib/annotate')
            await onEdited!(item, item.kind === 'image' ? await pdfPageToImage(blob) : blob)
            closeAfter.current = true
          }}
        />
      )}
    </Suspense>
  )
}

// ─── Liste réordonnable (glisser-déposer) ───────────────────────────────────────
export function SortableList<T>({ items, idOf, onMove, children }: { items: T[]; idOf: (x: T) => string; onMove: (items: T[]) => void; children: (x: T, handle: ReactNode) => ReactNode }) {
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 150, tolerance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  )
  const onDragEnd = (e: DragEndEvent) => {
    if (!e.over || e.active.id === e.over.id) return
    const from = items.findIndex((x) => idOf(x) === e.active.id)
    const to = items.findIndex((x) => idOf(x) === e.over!.id)
    if (from >= 0 && to >= 0) onMove(arrayMove(items, from, to))
  }
  return (
    <DndContext sensors={sensors} collisionDetection={closestCenter} modifiers={[restrictToVerticalAxis, restrictToParentElement]} onDragEnd={onDragEnd}>
      <SortableContext items={items.map(idOf)} strategy={verticalListSortingStrategy}>
        <ul className="grid gap-1">
          {items.map((x) => (
            <SortableRow key={idOf(x)} id={idOf(x)}>
              {(handle) => children(x, handle)}
            </SortableRow>
          ))}
        </ul>
      </SortableContext>
    </DndContext>
  )
}

function SortableRow({ id, children }: { id: string; children: (handle: ReactNode) => ReactNode }) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({ id })
  const handle = (
    <button
      type="button"
      ref={setActivatorNodeRef}
      {...attributes}
      {...listeners}
      className="grid size-7 shrink-0 cursor-grab touch-none place-items-center rounded text-ink-3 hover:text-ink active:cursor-grabbing"
      aria-label="Déplacer"
    >
      <GripVertical size={14} />
    </button>
  )
  return (
    <li ref={setNodeRef} style={{ transform: CSS.Transform.toString(transform), transition }} className={cx('rounded-md border border-line-2 bg-sheet', isDragging && 'relative z-10 shadow-lg')}>
      {children(handle)}
    </li>
  )
}
