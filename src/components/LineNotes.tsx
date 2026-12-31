// Commentaires de l'acheteur sur une ligne de l'offre, avec photos et fichiers (glissés, collés ou choisis). Internes.
import { create } from 'zustand'
import { useEffect, useMemo, useRef, useState } from 'react'
import { ImagePlus, Lock, Send, Trash2, X } from 'lucide-react'
import { api, errorMessage } from '../data'
import { addComment, deleteComment } from '../data/sync'
import { useAuth } from '../data/auth'
import { useStore } from '../store'
import { fmtSize, kindOf } from '../lib/files'
import { uid } from '../lib/id'
import { resizeImage } from '../lib/image'
import { OFFER_FILE_ACCEPT, extOf, refusal, viewerRow } from '../lib/offerFiles'
import { useFileDrop } from '../lib/useFileDrop'
import type { Comment, NoteFile } from '../lib/types'
import { FileIcon, OfferFileViewer } from './OfferFiles'
import { Button, IconButton, Spinner, cx } from './ui'
import { ask, notice } from './confirm'

const MAX = 12
/** Brouillons gardés quand on referme la ligne : texte et pièces pas encore publiés */
interface Draft {
  text: string
  files: File[]
}
const EMPTY: Draft = { text: '', files: [] }
const useDrafts = create<{ by: Record<string, Draft> }>(() => ({ by: {} }))
const setDraft = (key: string, fn: (d: Draft) => Draft) =>
  useDrafts.setState((s) => {
    const next = fn(s.by[key] ?? EMPTY)
    const by = { ...s.by }
    if (next.text || next.files.length) by[key] = next
    else delete by[key]
    return { by }
  })
const noteKey = (offerId: string, itemId: string) => `${offerId}:${itemId}`

/** Lignes de l'offre dont un commentaire est commencé mais pas publié ; prévient avant de fermer l'onglet */
export function useNoteDrafts(offerId: string): (itemId: string) => boolean {
  const by = useDrafts((s) => s.by)
  const any = Object.keys(by).length > 0
  useEffect(() => {
    if (!any) return
    const warn = (e: BeforeUnloadEvent) => e.preventDefault()
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [any])
  return (itemId) => noteKey(offerId, itemId) in by
}

const urls = new Map<string, { url: string; at: number }>()
/** Vignette : le lien signé (5 min) est gardé 4 min pour ne pas le redemander à chaque affichage */
export function NoteThumb({ file, onOpen }: { file: NoteFile; onOpen: () => void }) {
  const [url, setUrl] = useState<string | null>(() => {
    const u = urls.get(file.path)
    return u && Date.now() - u.at < 240_000 ? u.url : null
  })
  const image = kindOf({ name: file.name, mime: '' }) === 'image'
  useEffect(() => {
    if (!image || url) return
    let alive = true
    api.offerFileUrl(file.path).then(
      (u) => {
        urls.set(file.path, { url: u, at: Date.now() })
        if (alive) setUrl(u)
      },
      () => {},
    )
    return () => {
      alive = false
    }
  }, [file.path, image, url])
  return (
    <button type="button" onClick={onOpen} title={`Ouvrir ${file.name}`} className={cx('overflow-hidden rounded-[6px] border border-line bg-sheet hover:border-plan', !image && 'flex max-w-full items-center gap-1.5 px-2 py-1')}>
      {image ? (
        url ? (
          <img src={url} alt={file.name} className="h-16 w-24 object-cover" />
        ) : (
          <span className="block h-16 w-24 animate-pulse bg-paper" />
        )
      ) : (
        <>
          <FileIcon name={file.name} size={14} />
          <span className="min-w-0 truncate text-[0.8125rem] font-medium">{file.name}</span>
        </>
      )}
    </button>
  )
}

export const noteWhen = (iso: string) => new Date(iso).toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit' })

export function LineNotes({ lotId, offerId, itemId, label, notes, incoming, onTaken, onClose, locked }: { lotId: string; offerId: string; itemId: string; label: string; notes: Comment[]; incoming?: File[]; onTaken: () => void; onClose: () => void; locked?: boolean }) {
  const { userId } = useAuth()
  const key = noteKey(offerId, itemId)
  const { text, files } = useDrafts((s) => s.by[key]) ?? EMPTY
  const setText = (t: string) => setDraft(key, (d) => ({ ...d, text: t }))
  const setFiles = (fn: (f: File[]) => File[]) => setDraft(key, (d) => ({ ...d, files: fn(d.files) }))
  const [all, setAll] = useState(false)
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])
  const [busy, setBusy] = useState(false)
  /** Commentaire en cours d'envoi, affiché le temps qu'il parte */
  const [pending, setPending] = useState<Draft | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [viewing, setViewing] = useState<string | null>(null)
  const area = useRef<HTMLTextAreaElement>(null)
  const input = useRef<HTMLInputElement>(null)

  const add = (list: File[]) => {
    const bad = list.map(refusal).filter(Boolean)
    const ok = list.filter((f) => !refusal(f))
    if (files.length + ok.length > MAX) bad.push(`${MAX} pièces au plus par commentaire.`)
    setError(bad.join(' ') || null)
    setFiles((xs) => [...xs, ...ok].slice(0, MAX))
    area.current?.focus()
  }
  // Fichiers lâchés directement sur la ligne
  useEffect(() => {
    if (!incoming?.length) return
    add(incoming)
    onTaken()
    // eslint-disable-next-line react-hooks/exhaustive-deps -- une seule fois par dépôt
  }, [incoming])
  useEffect(() => {
    if (!locked) area.current?.focus({ preventScroll: true })
  }, [locked])

  const previews = useMemo(() => files.map((f) => (f.type.startsWith('image/') ? URL.createObjectURL(f) : null)), [files])
  useEffect(() => () => previews.forEach((u) => u && URL.revokeObjectURL(u)), [previews])

  const publish = async () => {
    const body = text.trim()
    if (busy || (!body && !files.length)) return
    setBusy(true)
    // Retiré du brouillon dès l'envoi (refermer la ligne ne le fait pas revenir en double) ; remis en cas d'échec
    const mine: Draft = { text, files }
    setPending(mine)
    setDraft(key, () => EMPTY)
    setError(null)
    const sent: NoteFile[] = []
    try {
      for (const f of files) {
        let up = f
        // Photo de téléphone : réduite avant l'envoi ; un format que le navigateur ne lit pas part tel quel
        if (/\.(jpe?g|png|webp)$/i.test(f.name) && f.size > 400_000) {
          const b = await resizeImage(f, 2000).catch(() => null)
          if (b && b.size < f.size) up = new File([b], f.name.replace(/\.[^.]+$/, b.type === 'image/png' ? '.png' : '.webp'), { type: b.type })
        }
        const s = await api.uploadOfferFile(lotId, 'manual', `note-${offerId}-${uid().slice(0, 8)}.${extOf(up.name)}`, up)
        sent.push({ path: s.path, name: up.name, size: s.size })
      }
      await addComment(lotId, offerId, body || (files.length > 1 ? `${files.length} pièces jointes` : `📎 ${files[0].name}`), { itemId, files: sent })
      if (mounted.current) area.current?.focus()
    } catch (e) {
      // Rien de publié : on ne laisse pas de pièces orphelines dans le stockage
      for (const s of sent) void api.removeOfferFile(s.path).catch(() => undefined)
      setDraft(key, (d) => ({ text: [mine.text, d.text].filter(Boolean).join('\n'), files: [...mine.files, ...d.files] }))
      if (mounted.current) setError(errorMessage(e))
      else notice(`Commentaire non publié (${label}) : ${errorMessage(e)}`)
    } finally {
      if (mounted.current) {
        setBusy(false)
        setPending(null)
      }
    }
  }

  const { over, props } = useFileDrop(locked || busy ? undefined : add)
  const pieces = notes.flatMap((n) => n.files ?? [])

  return (
    <div {...props} className={cx('line-notes anim-fade grid gap-2', over && 'is-over')} role="group" aria-label={`Commentaires, ${label}`} onKeyDown={(e) => e.key === 'Escape' && !viewing && (e.stopPropagation(), onClose())}>
      <p className="flex items-center gap-1 text-[0.75rem] text-ink-3">
        <Lock size={11} className="shrink-0" aria-hidden /> Interne : l’entreprise ne voit pas ces commentaires
        <IconButton label="Fermer les commentaires" className="-my-1 ml-auto size-7" onClick={onClose}>
          <X size={14} />
        </IconButton>
      </p>
      {!all && notes.length > 3 && (
        <button type="button" className="justify-self-start text-[0.8125rem] font-semibold text-plan hover:underline" onClick={() => setAll(true)}>
          Tout voir ({notes.length})
        </button>
      )}
      {notes.length > 0 && (
        <ul className="grid gap-1.5">
          {(all ? notes : notes.slice(-3)).map((n) => (
            <li key={n.id} className="group flex min-w-0 items-start gap-2 rounded-md border border-line-2 bg-sheet px-2.5 py-1.5">
              <div className="min-w-0 flex-1">
                <p className="text-[0.875rem] leading-snug break-words whitespace-pre-line">{n.body}</p>
                {!!n.files?.length && (
                  <div className="mt-1.5 flex flex-wrap gap-1.5">
                    {n.files.map((f) => (
                      <NoteThumb key={f.path} file={f} onOpen={() => setViewing(f.path)} />
                    ))}
                  </div>
                )}
                <p className="mt-0.5 text-[0.7188rem] text-ink-3">{noteWhen(n.createdAt)}</p>
              </div>
              {n.authorId === userId && !locked && (
                <IconButton
                  label="Supprimer ce commentaire"
                  className="size-7 shrink-0 text-ink-3 hover:text-bad"
                  onClick={async () => {
                    if (!(await ask('Supprimer ce commentaire ?'))) return
                    try {
                      await deleteComment(offerId, n.id)
                      for (const f of n.files ?? []) void api.removeOfferFile(f.path).catch(() => undefined)
                    } catch (e) {
                      setError(errorMessage(e))
                    }
                  }}
                >
                  <Trash2 size={13} />
                </IconButton>
              )}
            </li>
          ))}
        </ul>
      )}
      {pending && (
        <p className="flex min-w-0 items-center gap-2 rounded-md border border-line-2 bg-sheet px-2.5 py-1.5 text-[0.875rem] text-ink-3">
          <Spinner className="size-3.5 shrink-0" /> <span className="min-w-0 flex-1 truncate">{pending.text || pending.files.map((f) => f.name).join(', ')}</span> envoi…
        </p>
      )}
      {!locked && (
        <form
          className="grid gap-1.5"
          onSubmit={(e) => {
            e.preventDefault()
            void publish()
          }}
        >
          <textarea
            ref={area}
            rows={notes.length ? 1 : 2}
            maxLength={4000}
            aria-label={`Ajouter un commentaire, ${label}`}
            className="field min-h-9 resize-y py-1.5 text-[0.875rem]"
            placeholder={window.matchMedia('(pointer: coarse)').matches ? 'Commentaire…' : 'Commentaire… glissez ou collez une photo, un PDF'}
            disabled={busy}
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
                e.preventDefault()
                void publish()
              }
            }}
            onPaste={(e) => {
              const fs = [...e.clipboardData.files]
              if (!fs.length) return
              e.preventDefault()
              // Une capture collée s'appelle toujours « image.png »
              add(fs.map((f) => (/^image\.\w+$/.test(f.name) ? new File([f], `capture-${new Date().toLocaleTimeString('fr-FR').replace(/:/g, 'h')}.${extOf(f.name)}`, { type: f.type }) : f)))
            }}
          />
          {files.length > 0 && (
            <ul className="flex flex-wrap gap-1.5">
              {files.map((f, i) => (
                <li key={`${f.name}-${i}`} className="relative">
                  {previews[i] ? (
                    <img src={previews[i]} alt={f.name} title={f.name} className="h-16 w-24 rounded-[6px] border border-line object-cover" />
                  ) : (
                    <span className="flex h-8 max-w-[15rem] items-center gap-1.5 rounded-[6px] border border-line bg-sheet pr-7 pl-2 text-[0.8125rem]">
                      <FileIcon name={f.name} size={14} /> <span className="truncate">{f.name}</span> <small className="shrink-0 text-ink-3">{fmtSize(f.size)}</small>
                    </span>
                  )}
                  <button type="button" aria-label={`Retirer ${f.name}`} className="note-x absolute top-1 right-1 grid size-5 place-items-center rounded-full bg-ink/75 text-sheet hover:bg-ink" onClick={() => setFiles((xs) => xs.filter((_, j) => j !== i))}>
                    <X size={12} />
                  </button>
                </li>
              ))}
            </ul>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" variant="ghost" icon={<ImagePlus size={15} />} disabled={busy} onClick={() => input.current?.click()}>
              Photo ou fichier
            </Button>
            <Button size="sm" type="submit" variant="primary" className="ml-auto" disabled={busy || (!text.trim() && !files.length)} icon={busy ? <Spinner /> : <Send size={14} />} title="Ctrl + Entrée">
              {busy ? 'Envoi…' : 'Publier'}
            </Button>
          </div>
          <input
            ref={input}
            type="file"
            multiple
            hidden
            accept={OFFER_FILE_ACCEPT}
            onChange={(e) => {
              const fs = [...(e.target.files ?? [])]
              e.target.value = ''
              if (fs.length) add(fs)
            }}
          />
        </form>
      )}
      {error && (
        <p className="text-[0.8125rem] text-bad" role="alert">
          {error}
        </p>
      )}
      {viewing && <OfferFileViewer files={pieces.map(viewerRow)} start={viewing} onClose={() => setViewing(null)} />}
    </div>
  )
}

const NONE: Comment[] = []
/** Commentaires de l'offre, regroupés par ligne */
export function useLineNotes(offerId: string) {
  const list = useStore((s) => s.comments[offerId]) ?? NONE
  return useMemo(() => {
    const by = new Map<string, Comment[]>()
    for (const n of list) if (n.itemId) by.set(n.itemId, [...(by.get(n.itemId) ?? []), n])
    return by
  }, [list])
}
