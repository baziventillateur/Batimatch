// Nouvel indice d'un document, ou PDF déposé sur le CPRD : une seule petite fenêtre qui dit ce qui va se passer.
// Le PDF est reconnu par son nom (« GO-021_C.pdf ») ; rien ne se fait sans confirmation.
import { useEffect, useMemo, useRef, useState } from 'react'
import { AlertTriangle, CalendarDays, FileText, Info, Paperclip, Sparkles, X } from 'lucide-react'
import { api, errorMessage } from '../../data'
import {
  addDays,
  cmpIndice,
  currentOf,
  currentVisa,
  docState,
  fmtFr,
  isBlank,
  nextIndice,
  recognizeFile,
  type CprdFile,
  type CprdParty,
  type CprdRow,
  type CprdSheet,
  type Versions,
} from '../../lib/cprd'
import { fmtSize } from '../../lib/files'
import { Button, Dialog, Spinner, cx } from '../../components/ui'
import { notice } from '../../components/confirm'

export const MAX_PDF = 50 * 1024 * 1024

export type IndiceOp =
  | { type: 'new'; from: string; indice: string; sent: string | null; planned: string; file: CprdFile | null; comment: string }
  | { type: 'file'; id: string; file: CprdFile; markSent: boolean }
  | { type: 'create'; ref: string; title: string; indice: string; sent: string | null; file: CprdFile | null }

/** Ce qui ouvre la fenêtre : « Nouvel indice » sur une ligne, ou des fichiers déposés (sur une ligne, ou à côté) */
export interface IndiceRequest {
  rowId: string | null
  files: File[]
  rediffuse?: boolean
  /** Indice tapé dans la grille, repris dans la fenêtre */
  indice?: string
}

type Action = 'new' | 'attach' | 'replace' | 'older' | 'create'

interface Plan {
  file: File | null
  target: CprdRow | null
  /** N° et indice lus dans le nom du fichier */
  readRef: string | null
  readIndice: string | null
  action: Action
  indice: string
  /** Le nom du fichier désigne un autre document que la ligne visée */
  mismatch: CprdRow | null
}

const isPdf = (f: File) => f.type === 'application/pdf' || /\.pdf$/i.test(f.name)
const baseName = (n: string) => n.replace(/\.[a-z0-9]{2,5}$/i, '').replace(/[_]+/g, ' ').trim()

export function planFor(
  file: File | null,
  rowId: string | null,
  rows: CprdRow[],
  versions: Versions,
  opts: { parties: CprdParty[]; today: string; rediffuse?: boolean; indice?: string },
): Plan {
  const current = rows.filter((r) => !isBlank(r) && !versions.next.has(r.id))
  const rec = file ? recognizeFile(file.name, current) : { row: null, indice: null }
  const target = rowId ? (currentOf(versions, rowId) ?? null) : rec.row ? (currentOf(versions, rec.row.id) ?? null) : null
  const recCurrent = rec.row ? (currentOf(versions, rec.row.id) ?? rec.row) : null
  const mismatch = target && recCurrent && recCurrent.id !== target.id ? recCurrent : null
  const base = { file, target, readRef: rec.row?.ref ?? null, readIndice: rec.indice, mismatch }
  if (!target) return { ...base, action: 'create', indice: rec.indice ?? 'A' }
  if (opts.rediffuse && !file) return { ...base, action: 'new', indice: opts.indice?.trim().toUpperCase() || nextIndice(target.indice) }
  if (!target.sent) return { ...base, action: 'attach', indice: target.indice }
  // L'indice lu dans le nom d'un autre document ne dit rien de celui-ci
  const read = mismatch ? null : rec.indice
  const cmp = read ? cmpIndice(read, target.indice) : null
  if (cmp === 0) return { ...base, action: target.file ? 'replace' : 'attach', indice: target.indice }
  if (cmp != null && cmp < 0) return { ...base, action: 'older', indice: target.indice }
  if (cmp != null && cmp > 0) return { ...base, action: 'new', indice: read! }
  // Pas d'indice dans le nom : sans PDF et sans refus, on le joint à l'indice en cours (les visas obtenus restent valables)
  if (!target.file && docState(target, opts.parties, opts.today).state !== 'refused') return { ...base, action: 'attach', indice: target.indice }
  return { ...base, action: 'new', indice: nextIndice(target.indice) }
}

const ACTION_LABEL: Record<Action, (p: Plan) => string> = {
  new: (p) => `Nouvel indice ${p.indice}`,
  attach: (p) => `Joindre à ${p.indice || 'l’indice en cours'}${p.target && !p.target.sent ? ' · ✓ Diffusé' : ''}`,
  replace: (p) => `Remplacer le PDF de l’indice ${p.indice}`,
  older: (p) => `Ancien indice (${p.readIndice}) : ignoré`,
  create: () => 'Nouveau document',
}

export function IndiceDialog({
  request,
  rows,
  versions,
  sheet,
  today,
  onCancel,
  onDone,
}: {
  request: IndiceRequest
  rows: CprdRow[]
  versions: Versions
  sheet: CprdSheet
  today: string
  onCancel: () => void
  onDone: (ops: IndiceOp[]) => void
}) {
  // Seuls les PDF passent ; le reste est signalé une fois
  const files = useMemo(() => request.files.filter((f) => isPdf(f) && f.size <= MAX_PDF), [request.files])
  const refused = request.files.length - files.length
  useEffect(() => {
    if (refused) notice(`Seuls les PDF de ${MAX_PDF / 1024 / 1024} Mo au plus se joignent au CPRD (copie de consultation).`)
    if (request.files.length && !files.length) onCancel()
  }, [request]) // eslint-disable-line react-hooks/exhaustive-deps
  const multi = files.length > 1
  // « Ranger sur GO-022 » : la fenêtre peut changer de ligne visée
  const [rowId, setRowId] = useState(request.rowId)
  const plans = useMemo(() => {
    const opts = { parties: sheet.parties, today }
    return files.length
      ? files.map((f) => planFor(f, multi ? null : rowId, rows, versions, opts))
      : [planFor(null, rowId, rows, versions, { ...opts, rediffuse: true, indice: request.indice })]
  }, [files, multi, rowId, rows, versions, sheet.parties, today, request.indice])
  const [busy, setBusy] = useState(false)

  if (request.files.length && !files.length) return null

  const upload = async (f: File | null): Promise<CprdFile | null> => (f ? api.uploadCprdFile(sheet.id, f) : null)

  if (multi) {
    return (
      <MultiDrop
        plans={plans}
        busy={busy}
        onCancel={onCancel}
        onApply={async (chosen) => {
      setBusy(true)
      try {
        const ops: IndiceOp[] = []
        for (const p of chosen) {
          const file = await upload(p.file)
          if (!file) continue
          if (p.action === 'create') ops.push({ type: 'create', ref: p.readRef ?? '', title: baseName(p.file!.name), indice: p.indice, sent: today, file })
          else if (p.action === 'new') ops.push({ type: 'new', from: p.target!.id, indice: p.indice, sent: today, planned: p.target!.planned ?? today, file, comment: '' })
          else if (p.action === 'attach' || p.action === 'replace') ops.push({ type: 'file', id: p.target!.id, file, markSent: !p.target!.sent })
        }
        onDone(ops)
      } catch (e) {
        notice(errorMessage(e))
        setBusy(false)
      }
        }}
      />
    )
  }

  return (
    <SingleDrop
      key={rowId ?? ''}
      plan={plans[0]}
      onRetarget={setRowId}
      sheet={sheet}
      today={today}
      busy={busy}
      onCancel={onCancel}
      onSubmit={async (d, file) => {
        setBusy(true)
        try {
          const up = await upload(file)
          if (d.type === 'file') {
            if (up) onDone([{ ...d, file: up }])
          } else onDone([{ ...d, file: up }])
        } catch (e) {
          notice(errorMessage(e))
          setBusy(false)
        }
      }}
    />
  )
}

type Draft = { type: 'new'; from: string; indice: string; sent: string | null; planned: string; comment: string } | { type: 'file'; id: string; markSent: boolean } | { type: 'create'; ref: string; title: string; indice: string; sent: string | null }

function SingleDrop({
  plan,
  sheet,
  today,
  busy,
  onCancel,
  onSubmit,
  onRetarget,
}: {
  plan: Plan
  onRetarget: (rowId: string) => void
  sheet: CprdSheet
  today: string
  busy: boolean
  onCancel: () => void
  onSubmit: (d: Draft, file: File | null) => void
}) {
  const [action, setAction] = useState<Action>(plan.action)
  const [file, setFile] = useState<File | null>(plan.file)
  const t = plan.target
  const [indice, setIndice] = useState(action === 'new' || action === 'create' ? plan.indice : t ? nextIndice(t.indice) : 'A')
  const [now, setNow] = useState(true)
  const [planned, setPlanned] = useState(t?.planned && t.planned >= today ? t.planned : addDays(today, 7))
  const [comment, setComment] = useState('')
  const [markSent, setMarkSent] = useState(true)
  const [ref, setRef] = useState(plan.readRef ?? '')
  const [title, setTitle] = useState(plan.file ? baseName(plan.file.name) : '')
  const pick = useRef<HTMLInputElement>(null)
  const newIndice = indice.trim().toUpperCase() || (t ? nextIndice(t.indice) : 'A')

  const title_ =
    action === 'new'
      ? `Nouvel indice ${newIndice}`
      : action === 'attach'
        ? `Joindre le PDF à l’indice ${t?.indice || 'en cours'}`
        : action === 'replace'
          ? `Remplacer le PDF de l’indice ${t?.indice}`
          : action === 'older'
            ? 'Ancien indice ?'
            : 'Nouveau document'

  const submit = () => {
    if (action === 'new' && t) onSubmit({ type: 'new', from: t.id, indice: newIndice, sent: now ? today : null, planned: now ? (t.planned ?? today) : planned, comment: comment.trim() }, file)
    else if ((action === 'attach' || action === 'replace') && t && file) onSubmit({ type: 'file', id: t.id, markSent: action === 'attach' && !t.sent && markSent }, file)
    else if (action === 'create') onSubmit({ type: 'create', ref: ref.trim(), title: title.trim() || 'Document', indice: newIndice, sent: now ? today : null }, file)
  }

  // Indice choisi librement (les indices sautent parfois : A → C) ; il doit seulement venir après l'indice en cours
  const order = t && action === 'new' && t.indice ? cmpIndice(newIndice, t.indice) : null
  const tooLow = order != null && order <= 0
  const choices = t ? [...new Set([nextIndice(t.indice), nextIndice(nextIndice(t.indice)), nextIndice(nextIndice(nextIndice(t.indice)))])].filter((x) => x !== t.indice) : []
  const skipped = t && action === 'new' && !tooLow && order != null && newIndice !== nextIndice(t.indice)

  const primary =
    action === 'new' ? `Créer l’indice ${newIndice}` : action === 'attach' ? `Joindre à l’indice ${t?.indice || 'en cours'}` : action === 'replace' ? 'Remplacer le PDF' : action === 'create' ? 'Ajouter le document' : null

  return (
    <Dialog
      open
      onClose={busy ? () => {} : onCancel}
      title={title_}
      footer={
        <div className="flex flex-wrap items-center justify-end gap-2">
          {(action === 'replace' || action === 'attach') && t?.sent && (
            <Button variant="ghost" disabled={busy} onClick={() => (setAction('new'), setIndice(nextIndice(t.indice)))}>
              Plutôt un nouvel indice {nextIndice(t.indice)}
            </Button>
          )}
          {(action === 'new' || action === 'older') && file && t?.sent && (
            <Button variant="ghost" disabled={busy} onClick={() => setAction(t.file ? 'replace' : 'attach')}>
              {t.file ? 'Remplacer le PDF de' : 'Joindre à'} l’indice {t.indice}
            </Button>
          )}
          <Button variant="ghost" disabled={busy} onClick={onCancel}>
            Annuler
          </Button>
          {primary && (
            <Button variant="primary" disabled={busy || tooLow || (action === 'create' && !title.trim() && !ref.trim())} icon={busy ? <Spinner /> : undefined} onClick={submit}>
              {primary}
            </Button>
          )}
        </div>
      }
    >
      <div className="grid gap-3 text-[0.875rem]">
        {t && (
          <p className="rounded-[6px] bg-paper px-2.5 py-1.5 text-[0.8125rem]">
            <b>{t.ref}</b> {t.title}
            <span className="text-ink-3">
              {' '}
              · indice en cours {t.indice || '—'},{' '}
              <span className="whitespace-nowrap">{t.sent ? `diffusé le ${fmtFr(t.sent)}` : 'pas encore diffusé'}</span>
            </span>
          </p>
        )}

        {file ? (
          <div className="grid gap-1">
            <span className="cprd-filechip is-static">
              <FileText size={16} className="shrink-0 text-bad" />
              <span className="truncate">{file.name}</span>
              <small>{fmtSize(file.size)}</small>
              {!plan.file && (
                <button type="button" aria-label="Retirer le PDF" className="ml-1 text-ink-3 hover:text-bad" onClick={() => setFile(null)}>
                  <X size={14} />
                </button>
              )}
            </span>
            {plan.file && (
              <span className="flex items-center gap-1 text-[0.75rem] text-ink-3">
                <Sparkles size={12} className="text-plan" />
                {plan.readRef || plan.readIndice
                  ? `Reconnu par son nom : ${[plan.readRef, plan.readIndice && `indice ${plan.readIndice}`].filter(Boolean).join(' · ')}`
                  : 'Nom de fichier non reconnu : vérifiez ci-dessous.'}
              </span>
            )}
          </div>
        ) : (
          action === 'new' && (
            <button type="button" className="cprd-dropzone" onClick={() => pick.current?.click()}>
              <Paperclip size={15} />
              <span>
                <b>Joindre le PDF de l’indice {newIndice}</b> <span className="text-ink-3">(facultatif)</span>
              </span>
            </button>
          )
        )}
        <input
          ref={pick}
          type="file"
          hidden
          accept="application/pdf,.pdf"
          onChange={(e) => {
            const f = e.target.files?.[0]
            e.target.value = ''
            if (f && isPdf(f) && f.size <= MAX_PDF) setFile(f)
            else if (f) notice(`Un PDF de ${MAX_PDF / 1024 / 1024} Mo au plus.`)
          }}
        />

        {plan.mismatch && t && (
          <div className="flex flex-wrap items-center gap-2 rounded-[6px] border border-warn/40 bg-warn-soft/50 px-2.5 py-2 text-[0.8125rem]">
            <AlertTriangle size={16} className="shrink-0 text-warn" />
            <span className="min-w-0 flex-1">
              Le nom indique <b>{plan.mismatch.ref}</b>, pas {t.ref}.
            </span>
            <Button variant="ghost" size="sm" disabled={busy} onClick={() => onRetarget(plan.mismatch!.id)}>
              Ranger sur {plan.mismatch.ref}
            </Button>
          </div>
        )}

        {action === 'older' && t && (
          <p className="flex gap-2 rounded-[6px] border border-warn/40 bg-warn-soft/50 px-2.5 py-2 text-[0.8125rem]">
            <AlertTriangle size={16} className="mt-0.5 shrink-0 text-warn" />
            <span>
              Ce fichier semble être l’indice {plan.readIndice}, plus ancien que l’indice en cours {t.indice}. Rien n’a été modifié.
            </span>
          </p>
        )}

        {action === 'create' && (
          <div className="grid gap-2 sm:grid-cols-[8rem_1fr_5rem]">
            <label className="grid gap-0.5 text-[0.75rem] text-ink-3">
              N°
              <input className="field h-8 py-0 text-[0.875rem]" value={ref} maxLength={60} onChange={(e) => setRef(e.target.value)} placeholder="GO-050" />
            </label>
            <label className="grid gap-0.5 text-[0.75rem] text-ink-3">
              Désignation
              <input className="field h-8 py-0 text-[0.875rem]" value={title} maxLength={300} onChange={(e) => setTitle(e.target.value)} />
            </label>
            <label className="grid gap-0.5 text-[0.75rem] text-ink-3">
              Indice
              <input className="field h-8 py-0 text-[0.875rem] uppercase" value={indice} maxLength={8} onChange={(e) => setIndice(e.target.value)} />
            </label>
          </div>
        )}

        {action === 'new' && t && (
          <>
            <p className="text-[0.8125rem] text-ink-2">
              ↳ <b>{t.ref} · {newIndice}</b> remplace {t.indice || 'l’indice actuel'} (gardé dessous, grisé). Visas remis à zéro
              {Object.values(t.visas).some((v) => v.s === 'SO') ? ', sauf SO' : ''}.
            </p>
            {toLift(t, sheet.parties).length > 0 && (
              <p className="text-[0.8125rem] text-ink-2">
                🔴 À lever : {toLift(t, sheet.parties).map(([k, v]) => `${k} (${v})`).join(' · ')}
              </p>
            )}
            <div className="grid gap-1">
              <span className="text-[0.75rem] text-ink-3" id="ind-label">
                Indice
              </span>
              <div className="flex flex-wrap items-center gap-1.5">
                {choices.map((c) => (
                  <button key={c} type="button" className={cx('cprd-chip px-2.5 font-semibold', newIndice === c && 'is-on')} aria-pressed={newIndice === c} onClick={() => setIndice(c)}>
                    {c}
                  </button>
                ))}
                <input
                  className={cx('field h-8 w-20 py-0 text-[0.875rem] font-semibold uppercase placeholder:font-normal placeholder:normal-case', tooLow && 'border-bad')}
                  aria-labelledby="ind-label"
                  aria-invalid={tooLow}
                  placeholder="Autre"
                  value={choices.includes(newIndice) ? '' : indice}
                  maxLength={8}
                  onChange={(e) => setIndice(e.target.value)}
                />
              </div>
              {tooLow ? (
                <span className="text-[0.75rem] text-bad">Choisissez un indice après {t.indice}.</span>
              ) : (
                skipped && <span className="text-[0.75rem] text-ink-3">Saut d’indice : {t.indice} → {newIndice}.</span>
              )}
            </div>
          </>
        )}

        {(action === 'new' || action === 'create') && (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <label className="flex items-center gap-2">
              <input type="checkbox" className="size-4 accent-[var(--color-plan)]" checked={now} onChange={(e) => setNow(e.target.checked)} />
              Diffusé aujourd’hui
            </label>
            {!now && (
              <label className="flex items-center gap-2 text-[0.8125rem] text-ink-2">
                Prévu le
                <input type="date" className="field h-8 w-auto py-0 text-[0.8125rem]" value={planned} min={today} onChange={(e) => setPlanned(e.target.value || today)} />
              </label>
            )}
            {now && action === 'new' && t?.planned && (
              <span className="flex items-center gap-1 text-[0.75rem] text-ink-3">
                <CalendarDays size={13} />
                Prévu le {fmtFr(t.planned)} (repris de {t.indice || 'l’indice actuel'})
              </span>
            )}
          </div>
        )}

        {action === 'attach' && t && !t.sent && (
          <label className="flex items-center gap-2">
            <input type="checkbox" className="size-4 accent-[var(--color-plan)]" checked={markSent} onChange={(e) => setMarkSent(e.target.checked)} />
            Déposé dans la GED : marquer « Diffusé » aujourd’hui
          </label>
        )}

        {action === 'new' && (
          <label className="grid gap-0.5 text-[0.75rem] text-ink-3">
            💬 Commentaire (facultatif)
            <textarea className="field min-h-[3rem] py-1.5 text-[0.875rem]" maxLength={4000} value={comment} onChange={(e) => setComment(e.target.value)} placeholder="Ce qui change : ex. recouvrements repris axe C" />
          </label>
        )}

        {(file || action === 'new') && <InfoTip label="À propos du PDF">PDF = copie de consultation : {sheet.ged_url ? 'la GED' : 'votre GED'} fait foi.</InfoTip>}
      </div>
    </Dialog>
  )
}

function MultiDrop({ plans, busy, onCancel, onApply }: { plans: Plan[]; busy: boolean; onCancel: () => void; onApply: (chosen: Plan[]) => void }) {
  const [on, setOn] = useState(() => plans.map((p) => p.action !== 'older'))
  const n = on.filter(Boolean).length
  return (
    <Dialog
      open
      onClose={busy ? () => {} : onCancel}
      title={`${plans.length} PDF déposés`}
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="ghost" disabled={busy} onClick={onCancel}>
            Annuler
          </Button>
          <Button variant="primary" disabled={busy || !n} icon={busy ? <Spinner /> : undefined} onClick={() => onApply(plans.filter((_, i) => on[i]))}>
            Appliquer ({n})
          </Button>
        </div>
      }
    >
      <p className="mb-2 text-[0.8125rem] text-ink-2">Chaque PDF est rangé d’après son nom. Décochez ceux à laisser de côté.</p>
      <ul className="divide-y divide-line-2 rounded-[8px] border border-line-2 text-[0.8125rem]">
        {plans.map((p, i) => (
          <li key={i} className={cx('flex items-center gap-2 px-2.5 py-1.5', !on[i] && 'opacity-55')}>
            <input type="checkbox" className="size-4 shrink-0 accent-[var(--color-plan)]" checked={on[i]} disabled={p.action === 'older'} onChange={(e) => setOn((xs) => xs.map((x, j) => (j === i ? e.target.checked : x)))} aria-label={`Prendre ${p.file?.name}`} />
            <FileText size={15} className="shrink-0 text-bad" />
            <span className="min-w-0 flex-1 truncate">{p.file?.name}</span>
            <span className={cx('shrink-0 rounded-full px-1.5 text-[0.75rem] font-semibold', p.action === 'older' ? 'bg-warn-soft text-warn' : p.action === 'create' ? 'bg-paper text-ink-2' : 'bg-plan-soft text-plan')}>
              {p.target ? `${p.target.ref} · ` : ''}
              {ACTION_LABEL[p.action](p)}
            </span>
          </li>
        ))}
      </ul>
    </Dialog>
  )
}

/** Visas à lever d'un indice : REF et VAO */
const toLift = (r: CprdRow, parties: CprdParty[]) => parties.map((p) => [p.key, currentVisa(r, p.key)] as const).filter(([, v]) => v === 'REF' || v === 'VAO')

/** Petit « i » : l'explication ne s'affiche qu'à la demande */
export function InfoTip({ children, className, label }: { children: React.ReactNode; className?: string; label?: string }) {
  const [open, setOpen] = useState(false)
  return (
    <span className={cx('flex items-start gap-1 text-[0.75rem] text-ink-3', className)}>
      <button type="button" className="flex shrink-0 items-center gap-1 rounded-full hover:text-ink" aria-label={label ? undefined : open ? 'Masquer l’explication' : 'Explication'} aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <span className="grid size-5 place-items-center">
          <Info size={13} />
        </span>
        {label && !open && <span>{label}</span>}
      </button>
      {open && <span className="pt-0.5">{children}</span>}
    </span>
  )
}
