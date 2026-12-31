// Fichiers d'une offre : devis et notices techniques, déposés par glisser-déposer, lus dans la visionneuse de l'appli.
import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { ArrowLeftRight, FileSpreadsheet, FileText, FileX2, ImageIcon, Plus, Receipt, Trash2 } from 'lucide-react'
import { api, errorMessage } from '../data'
import { useStore } from '../store'
import { fmtSize, kindOf, type FileRow } from '../lib/files'
import { uid } from '../lib/id'
import { OFFER_FILES_MAX, OFFER_FILE_ACCEPT, extOf, filesOf, filesOfKind, filesPatch, refusal, trustedPath, viewerRow } from '../lib/offerFiles'
import { useFileDrop } from '../lib/useFileDrop'
import type { Consultation, Offer, OfferFile, OfferFileKind } from '../lib/types'
import { IconButton, Spinner, cx } from './ui'
import { ask, notice } from './confirm'

const FileViewer = lazy(() => import('./FileViewer'))

export function FileIcon({ name, size = 16 }: { name: string; size?: number }) {
  const k = kindOf({ name, mime: '' })
  if (k === 'image') return <ImageIcon size={size} className="shrink-0 text-plan" aria-hidden />
  if (k === 'excel' || /\.xls$/i.test(name)) return <FileSpreadsheet size={size} className="shrink-0 text-good" aria-hidden />
  return <FileText size={size} className={cx('shrink-0', k === 'pdf' ? 'text-bad' : 'text-plan')} aria-hidden />
}

async function download(f: FileRow) {
  try {
    const a = Object.assign(document.createElement('a'), { href: await api.offerFileUrl(f.path, f.name), download: f.name, rel: 'noopener' })
    document.body.append(a)
    a.click()
    a.remove()
  } catch (e) {
    notice(errorMessage(e))
  }
}

/** Visionneuse des pièces du stockage privé des offres (fichiers et commentaires) */
export function OfferFileViewer({ files, start, onClose }: { files: FileRow[]; start: string; onClose: () => void }) {
  const [id, setId] = useState(start)
  const file = files.find((f) => f.id === id) ?? files[0]
  if (!file) return null
  return (
    <Suspense fallback={null}>
      <FileViewer file={file} files={files} onClose={onClose} onOpen={(f) => setId(f.id)} getUrl={(f) => api.offerFileUrl(f.path)} onDownload={(f) => void download(f)} />
    </Suspense>
  )
}

const KINDS: Record<OfferFileKind, { title: string; one: string; other: OfferFileKind; otherLabel: string; hint: string }> = {
  devis: { title: 'Devis', one: 'un devis', other: 'notice', otherLabel: 'Notices techniques', hint: 'Offre chiffrée, avenant, version négociée' },
  notice: { title: 'Notices techniques', one: 'une notice', other: 'devis', otherLabel: 'Devis', hint: 'Fiches produit, mode opératoire, références' },
}

/** Devis et notices de l'offre. Modifiable par l'entreprise, ou par l'acheteur sur une offre qu'il saisit. */
export function OfferFilesPanel({ c, offer, editable, folder, dragging, audience }: { c: Consultation; offer: Offer; editable: boolean; folder: string; dragging?: boolean; /** Qui voit ces fichiers */ audience: string }) {
  // Un fichier retiré n'est effacé du stockage qu'en quittant la page : « Annuler » le retrouve intact
  const removed = useRef(new Set<string>())
  useEffect(() => {
    const gone = removed.current
    const lot = c.id
    return () => {
      const offers = useStore.getState().consultations.find((x) => x.id === lot)?.offers
      // Une version négociée peut partager le fichier de l'offre d'origine : on ne l'efface que s'il n'est plus utilisé
      if (offers) for (const path of gone) if (!offers.some((o) => filesOf(o).some((f) => f.path === path))) void api.removeOfferFile(path).catch(() => undefined)
      gone.clear()
    }
  }, [c.id])
  const [viewing, setViewing] = useState<string | null>(null)
  const all = filesOf(offer)
  return (
    <section className="panel grid gap-3 p-4" aria-label="Fichiers de l’offre">
      <p className="-mb-1 text-[0.75rem] text-ink-3">{audience}</p>
      {(['devis', 'notice'] as const).map((k) => (
        <FileGroup key={k} kind={k} c={c} offer={offer} editable={editable} folder={folder} dragging={!!dragging} onOpen={setViewing} onRemoved={(p) => removed.current.add(p)} />
      ))}
      {editable && <p className="text-[0.75rem] text-ink-3">PDF, images, Word ou Excel · 25 Mo par fichier</p>}
      {viewing && <OfferFileViewer files={all.filter((f) => trustedPath(c, offer, f.path)).map(viewerRow)} start={viewing} onClose={() => setViewing(null)} />}
    </section>
  )
}

function FileGroup({ kind, c, offer, editable, folder, dragging, onOpen, onRemoved }: { kind: OfferFileKind; c: Consultation; offer: Offer; editable: boolean; folder: string; dragging: boolean; onOpen: (path: string) => void; onRemoved: (path: string) => void }) {
  const [all, setAll] = useState(false)
  const updateOffer = useStore((s) => s.updateOffer)
  const input = useRef<HTMLInputElement>(null)
  const [sending, setSending] = useState<string[]>([])
  const [error, setError] = useState<string | null>(null)
  const k = KINDS[kind]
  const list = filesOfKind(offer, kind)

  /** Liste relue au moment d'écrire : plusieurs envois peuvent se terminer en même temps */
  const change = (fn: (l: OfferFile[]) => OfferFile[]) => {
    const fresh = useStore.getState().consultations.find((x) => x.id === c.id)?.offers.find((o) => o.id === offer.id)
    if (fresh) updateOffer(c.id, offer.id, filesPatch(fn(filesOf(fresh))))
  }

  const add = async (files: File[]) => {
    const refused = files.map(refusal).filter(Boolean)
    let ok = files.filter((f) => !refusal(f))
    const room = OFFER_FILES_MAX - filesOf(offer).length
    if (ok.length > room) {
      refused.push(`${OFFER_FILES_MAX} fichiers au plus par offre.`)
      ok = ok.slice(0, Math.max(0, room))
    }
    setError(refused.join(' ') || null)
    setSending((s) => [...s, ...ok.map((f) => f.name)])
    for (const f of ok) {
      try {
        const saved = await api.uploadOfferFile(c.id, folder, `${offer.id}-${uid().slice(0, 8)}.${extOf(f.name)}`, f)
        change((l) => [...l, { ...saved, kind }])
      } catch (e) {
        setError(`« ${f.name} » : ${errorMessage(e)}`)
      } finally {
        setSending((s) => {
          const i = s.indexOf(f.name)
          return i < 0 ? s : s.filter((_, j) => j !== i)
        })
      }
    }
  }

  const remove = async (f: OfferFile) => {
    if (!(await ask(`Retirer « ${f.name} » de cette offre ?`))) return
    change((l) => l.filter((x) => x.path !== f.path))
    onRemoved(f.path)
  }

  const { over, props } = useFileDrop(editable ? (fs) => void add(fs) : undefined)

  return (
    <div {...props} className="grid min-w-0 gap-1.5">
      <p className="flex items-center gap-1.5 text-[0.875rem] font-semibold">
        {kind === 'devis' ? <Receipt size={15} className="text-ink-3" aria-hidden /> : <FileText size={15} className="text-ink-3" aria-hidden />}
        {k.title}
        {list.length > 0 && <span className="num font-normal text-ink-3">{list.length}</span>}
      </p>
      {(list.length > 0 || sending.length > 0) && (
        <ul className="grid min-w-0 divide-y divide-line-2 overflow-hidden rounded-md border border-line-2">
          {(all ? list : list.slice(0, 5)).map((f) => (
            <li key={f.path} className="group flex min-w-0 items-center gap-0.5 pr-0.5 hover:bg-paper">
              <button
                type="button"
                className="flex min-w-0 flex-1 items-center gap-2 py-1.5 pl-2 text-left"
                title={`Ouvrir ${f.name}`}
                onClick={() => (trustedPath(c, offer, f.path) ? onOpen(f.path) : notice('Ce fichier n’est pas rattaché à cette offre.'))}
              >
                <FileIcon name={f.name} />
                <span className="min-w-0 flex-1 truncate text-[0.8438rem] font-medium group-hover:text-plan">{f.name}</span>
                <span className="num shrink-0 text-[0.75rem] text-ink-3">{fmtSize(f.size)}</span>
              </button>
              {editable && (
                <>
                  <IconButton label={`Classer « ${f.name} » dans ${k.otherLabel}`} title={`Classer dans ${k.otherLabel}`} className="size-7 text-ink-3" onClick={() => change((l) => l.map((x) => (x.path === f.path ? { ...x, kind: k.other } : x)))}>
                    <ArrowLeftRight size={13} />
                  </IconButton>
                  <IconButton label={`Retirer ${f.name}`} className="size-7 text-ink-3 hover:text-bad" onClick={() => void remove(f)}>
                    <Trash2 size={14} />
                  </IconButton>
                </>
              )}
            </li>
          ))}
          {sending.map((n, i) => (
            <li key={`${n}-${i}`} className="flex min-w-0 items-center gap-2 px-2 py-1.5 text-[0.8438rem] text-ink-3">
              <Spinner className="size-3.5" /> <span className="min-w-0 flex-1 truncate">{n}</span> envoi…
            </li>
          ))}
        </ul>
      )}
      {list.length > 5 && !all && (
        <button type="button" className="justify-self-start text-[0.8125rem] font-semibold text-plan hover:underline" onClick={() => setAll(true)}>
          Tout voir ({list.length})
        </button>
      )}
      {editable ? (
        <button type="button" className={cx('offer-drop', dragging && 'is-ready', over && 'is-over')} title={k.hint} onClick={() => input.current?.click()}>
          <Plus size={14} aria-hidden />
          {over ? 'Lâchez pour ajouter' : `Ajouter ${k.one}`}
          {!over && <span className="font-normal text-ink-3 max-sm:hidden">ou glisser ici</span>}
        </button>
      ) : (
        !list.length && (
          <p className="flex items-center gap-1.5 text-[0.8125rem] text-ink-3">
            <FileX2 size={14} aria-hidden /> Aucun fichier joint.
          </p>
        )
      )}
      {error && (
        <p className="text-[0.8125rem] break-words text-bad" role="alert">
          {error}
        </p>
      )}
      <input
        ref={input}
        type="file"
        multiple
        hidden
        accept={OFFER_FILE_ACCEPT}
        aria-label={k.title}
        onChange={(e) => {
          const fs = [...(e.target.files ?? [])]
          e.target.value = ''
          if (fs.length) void add(fs)
        }}
      />
    </div>
  )
}

/** Comparatif et décision : notices fournies (ouvrables d'un clic) ou non, et devis s'il y en a */
export function OfferFilesBadge({ c, offer, className }: { c: Consultation; offer: Offer; className?: string }) {
  const [viewing, setViewing] = useState<string | null>(null)
  const files = filesOf(offer).filter((f) => trustedPath(c, offer, f.path))
  const pill = (kind: OfferFileKind, one: string, many: string) => {
    const l = files.filter((f) => f.kind === kind)
    if (!l.length) return null
    return (
      <button
        type="button"
        onClick={() => setViewing(l[0].path)}
        title={l.map((f) => f.name).join('\n')}
        className={cx('inline-flex items-center gap-1 rounded-[4px] px-1.5 py-0.5 text-[0.8125rem] font-medium hover:underline', kind === 'notice' ? 'bg-good-soft text-good' : 'bg-plan-soft text-plan-dark')}
      >
        {kind === 'notice' ? <FileText size={14} aria-hidden /> : <Receipt size={14} aria-hidden />} {l.length > 1 ? `${l.length} ${many}` : one}
      </button>
    )
  }
  return (
    <span className={cx('inline-flex flex-wrap items-center gap-1', className)}>
      {pill('notice', 'Notice fournie', 'notices') ?? (
        <span className="inline-flex items-center gap-1 text-[0.8125rem] text-ink-2">
          <FileX2 size={14} aria-hidden /> Notice non fournie
        </span>
      )}
      {pill('devis', 'Devis', 'devis')}
      {viewing && <OfferFileViewer files={files.map(viewerRow)} start={viewing} onClose={() => setViewing(null)} />}
    </span>
  )
}
