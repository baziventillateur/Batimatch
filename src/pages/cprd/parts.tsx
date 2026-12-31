// Petits éléments communs aux pages du CPRD
import { useState, type ReactNode } from 'react'
import { Info, X } from 'lucide-react'
import { STATE_LABEL, STATUS_LABEL, beyondLimit, docState, type CprdKpis, type CprdParty, type CprdRow, type CprdStatus, type DocState } from '../../lib/cprd'
import { cx } from '../../components/ui'

// ─── Repère d'état d'un document : la forme dit où il en est, la couleur seulement s'il y a un problème ───
// ○ pas encore diffusé · ◐ en visa · ✓ visé · ✕ refusé · ○ rouge en retard · ○ ambre prévu après la date limite · – ancien indice
export type MarkKind = DocState | 'beyond' | 'old'

export const MARK_LABEL: Record<MarkKind, string> = {
  todo: 'À diffuser',
  late: 'En retard',
  beyond: 'Prévu après la date limite',
  review: 'En visa',
  refused: 'Refusé',
  ok: 'Visé',
  old: 'Ancien indice',
}

/** État affiché d'une ligne, le plus grave d'abord : ancien indice > refusé > en retard > hors délai > en visa > visé > à diffuser */
export function markKind(row: CprdRow, parties: CprdParty[], today: string, visaWeeks: number, old: boolean): MarkKind {
  if (old) return 'old'
  const { state } = docState(row, parties, today)
  if (state === 'todo' && beyondLimit(row, visaWeeks)) return 'beyond'
  return state
}

/** Jours de retard d'un document non diffusé (date prévue dépassée) */
export const lateDays = (row: CprdRow, today: string) => (row.planned && !row.sent && row.planned < today ? Math.round((Date.parse(today) - Date.parse(row.planned)) / 86_400_000) : 0)

export function StateMark({ kind, label, className }: { kind: MarkKind; label?: string; className?: string }) {
  const tone =
    kind === 'late' || kind === 'refused' ? 'text-bad' : kind === 'beyond' ? 'text-warn' : kind === 'review' ? 'text-plan' : kind === 'ok' ? 'text-good' : 'text-ink-3'
  return (
    <svg viewBox="0 0 10 10" width="10" height="10" className={cx('cprd-mark shrink-0', tone, className)} role="img" aria-label={label ?? MARK_LABEL[kind]}>
      <title>{label ?? MARK_LABEL[kind]}</title>
      {kind === 'old' ? (
        <path d="M2 5h6" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
      ) : kind === 'ok' || kind === 'refused' ? (
        <>
          <circle cx="5" cy="5" r="5" fill="currentColor" />
          <path d={kind === 'ok' ? 'M2.8 5.2l1.5 1.5 3-3.2' : 'M3.3 3.3l3.4 3.4M6.7 3.3l-3.4 3.4'} stroke="var(--color-sheet)" strokeWidth="1.6" fill="none" strokeLinecap="round" strokeLinejoin="round" />
        </>
      ) : (
        <>
          <circle cx="5" cy="5" r="4" fill="none" stroke="currentColor" strokeWidth={kind === 'todo' ? 1.5 : kind === 'review' ? 1.4 : 2} />
          {kind === 'review' && <path d="M5 1a4 4 0 0 0 0 8z" fill="currentColor" />}
        </>
      )}
    </svg>
  )
}

/** Puces d'état : la légende des repères, qui filtre aussi la grille */
export function StateChips({ k, active, onPick, onAll, dup }: { /** N° en double : pastille affichée seulement s'il y en a */ dup?: { n: number; on: boolean; onToggle: () => void }; k: CprdKpis; active?: Pick | null; onPick: (s: Pick | null) => void; onAll: () => void }) {
  const [help, setHelp] = useState(false)
  const chips: { key: Pick; kind: MarkKind; label: string; n: number; alarm?: 'bad' | 'warn'; hint: string }[] = [
    { key: 'late', kind: 'late', label: 'En retard', n: k.late, alarm: 'bad', hint: 'Date de diffusion prévue dépassée, document non diffusé' },
    { key: 'refused', kind: 'refused', label: 'Refusés', n: k.refused, alarm: 'bad', hint: 'Au moins un visa REF : nouvel indice à diffuser' },
    { key: 'beyond', kind: 'beyond', label: 'Hors délai', n: k.beyond, alarm: 'warn', hint: 'Diffusion prévue après la date limite du rétroplanning' },
    { key: 'sent', kind: 'review', label: 'Diffusés', n: k.sent, hint: 'Documents diffusés dans la GED' },
    { key: 'ok', kind: 'ok', label: 'Visés', n: k.ok, hint: 'Tous les visas sont donnés' },
  ]
  return (
    <div className="grid gap-1">
      <div className="cprd-stchips flex flex-wrap items-center gap-1" role="group" aria-label="Filtrer par état">
        <button type="button" onClick={onAll} aria-pressed={!active && !dup?.on} className={cx('cprd-chip', !active && !dup?.on && 'is-on')}>
          Tous <b className="num">{k.total}</b>
        </button>
        {chips.map((c) => {
          const on = active === c.key
          return (
            <button
              key={c.key}
              type="button"
              title={c.hint}
              aria-pressed={on}
              disabled={!c.n && !on}
              onClick={() => onPick(on ? null : c.key)}
              className={cx('cprd-chip', on && 'is-on', on && c.alarm && `is-${c.alarm}`, !c.n && 'is-zero')}
            >
              <StateMark kind={c.kind} label={c.label} />
              {c.label} <b className={cx('num', c.n && c.alarm === 'bad' ? 'text-bad' : c.n && c.alarm === 'warn' ? 'text-warn' : '')}>{c.n}</b>
              {on && <X size={11} className="-mr-0.5" aria-hidden />}
            </button>
          )
        })}
        {dup && (dup.n > 0 || dup.on) && (
          <button type="button" aria-pressed={dup.on} title="Documents qui portent le même n° d’ordre : chaque n° ne doit servir qu’une fois dans ce CPRD (deux n° automatiques de types ou niveaux différents ne comptent pas)" onClick={dup.onToggle} className={cx('cprd-chip', dup.on && 'is-on', dup.on && dup.n > 0 && 'is-bad')}>
            {dup.n ? (
              <>
                ⚠️ N° en double <b className="num text-bad">{dup.n}</b>
              </>
            ) : (
              '✅ Plus de doublon'
            )}
            {dup.on && <X size={11} className="-mr-0.5" aria-hidden />}
          </button>
        )}
        <button type="button" className="grid size-6 place-items-center rounded-full text-ink-3 hover:text-ink" aria-expanded={help} aria-label="Légende des repères" onClick={() => setHelp((h) => !h)}>
          <Info size={14} />
        </button>
      </div>
      {help && (
        <p className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[0.75rem] text-ink-3">
          {(['todo', 'review', 'ok', 'refused', 'late', 'beyond', 'old'] as const).map((m) => (
            <span key={m} className="inline-flex items-center gap-1">
              <StateMark kind={m} /> {MARK_LABEL[m].toLowerCase()}
            </span>
          ))}
          <span>· barre rouge : à traiter · barre ambre : prévu trop tard</span>
        </p>
      )}
    </div>
  )
}

export function StatusChip({ status }: { status: CprdStatus }) {
  const tone = status === 'validated' ? 'bg-good-soft text-good' : status === 'proposed' ? 'bg-warn-soft text-warn' : 'bg-paper text-ink-2 border border-line-2'
  return <span className={cx('inline-flex shrink-0 items-center rounded-full px-2 py-0.5 text-[0.75rem] font-semibold whitespace-nowrap', tone)}>{STATUS_LABEL[status]}</span>
}

export const STATE_TONE: Record<DocState, string> = {
  todo: 'bg-paper text-ink-2 border border-line-2',
  late: 'bg-bad-soft text-bad',
  review: 'bg-plan-soft text-plan',
  refused: 'bg-bad-soft text-bad',
  ok: 'bg-good-soft text-good',
}

export function StatePill({ state, extra, label }: { state: DocState; extra?: string; label?: string }) {
  return (
    <span className={cx('inline-flex items-center gap-1 rounded-full px-1.5 py-px text-[0.7188rem] font-semibold whitespace-nowrap', STATE_TONE[state])}>
      {label ?? STATE_LABEL[state]}
      {extra && <span className="font-medium opacity-80">{extra}</span>}
    </span>
  )
}

/** Barre d'avancement : visés, en visa, refusés, sur l'ensemble des documents */
/** Avancement des documents : visés, en visa, refusés, en retard ; le reste est à diffuser */
export function DocBar({ k, className }: { k: CprdKpis; className?: string }) {
  const parts = [
    { n: k.ok, cls: 'bg-good', label: `${k.ok} visé${k.ok > 1 ? 's' : ''}` },
    { n: k.review, cls: 'bg-plan', label: `${k.review} en visa` },
    { n: k.refused, cls: 'docbar-ref', label: `${k.refused} refusé${k.refused > 1 ? 's' : ''}` },
    { n: k.late, cls: 'bg-bad', label: `${k.late} en retard` },
  ].filter((p) => p.n > 0)
  const rest = k.total - parts.reduce((n, p) => n + p.n, 0)
  const text = [...parts.map((p) => p.label), rest > 0 && `${rest} à diffuser`].filter(Boolean).join(' · ') || 'Aucun document'
  return (
    <div className={cx('gauge-track flex h-1.5 w-full gap-px overflow-hidden rounded-full', className)} role="img" aria-label={`${text}, sur ${k.total} documents`} title={text}>
      {parts.map((p) => (
        <span key={p.cls} className={cx('h-full min-w-1', p.cls)} style={{ width: `${(p.n / k.total) * 100}%` }} />
      ))}
    </div>
  )
}

type Pick = 'sent' | 'ok' | 'late' | 'beyond' | 'refused'

export function Kpi({ label, value, tone, hint, pressed, onClick }: { label: string; value: ReactNode; tone?: 'bad' | 'warn' | 'good'; hint?: string; pressed?: boolean; onClick?: () => void }) {
  const body = (
    <>
      <p className="truncate text-[0.625rem] text-ink-3 sm:text-[0.6875rem]">{label}</p>
      <p className={cx('num text-[0.9375rem] leading-tight font-bold sm:text-[1rem]', tone === 'bad' ? 'text-bad' : tone === 'warn' ? 'text-warn' : tone === 'good' ? 'text-good' : 'text-ink')}>{value}</p>
    </>
  )
  const cls = 'min-w-0 rounded-[7px] border bg-sheet px-1.5 py-0.5 text-left sm:px-2.5 sm:py-1'
  if (!onClick) return <div className={cx(cls, 'border-line-2')} title={hint}>{body}</div>
  return (
    <button type="button" aria-pressed={pressed} title={hint} onClick={onClick} className={cx(cls, 'transition-colors', pressed ? 'border-plan bg-plan-soft ring-1 ring-plan' : 'border-line-2 hover:border-line')}>
      {body}
    </button>
  )
}

export function KpiStrip({ k, companies, active, onPick, onAll }: { k: CprdKpis; companies?: number; active?: Pick | null; onPick?: (s: Pick | null) => void; onAll?: () => void }) {
  // Une tuile cliquée filtre la grille sur ces documents ; « Documents » ou un second clic montre tout
  const pick = (s: Pick) => onPick && (() => onPick(active === s ? null : s))
  return (
    <div className="grid grid-cols-6 gap-1 sm:gap-1.5">
      {companies != null && <Kpi label="Entreprises" value={companies} />}
      <Kpi label="Documents" value={k.total} onClick={onAll} hint={onAll ? 'Tout afficher' : undefined} />
      <Kpi label="Diffusés" value={k.sent} onClick={pick('sent')} pressed={active === 'sent'} hint={onPick ? 'Voir les documents diffusés' : undefined} />
      <Kpi label="Visés" value={k.ok} tone={k.ok && k.ok === k.total ? 'good' : undefined} onClick={pick('ok')} pressed={active === 'ok'} hint={onPick ? 'Voir les documents visés' : undefined} />
      <Kpi label="En retard" value={k.late} tone={k.late ? 'bad' : undefined} onClick={pick('late')} pressed={active === 'late'} hint="Date de diffusion prévue dépassée, document non diffusé" />
      <Kpi label="Hors délai" value={k.beyond} tone={k.beyond ? 'warn' : undefined} onClick={pick('beyond')} pressed={active === 'beyond'} hint="Diffusion prévue après la date limite du rétroplanning" />
      {companies == null && <Kpi label="Refusés" value={k.refused} tone={k.refused ? 'bad' : undefined} onClick={pick('refused')} pressed={active === 'refused'} hint={onPick ? 'Voir les documents refusés' : undefined} />}
    </div>
  )
}

/** Somme des indicateurs de plusieurs feuilles */
export function sumKpis(list: CprdKpis[]): CprdKpis {
  const k: CprdKpis = { total: 0, sent: 0, ok: 0, review: 0, refused: 0, late: 0, beyond: 0, progress: 0, next: null }
  for (const x of list) {
    k.total += x.total
    k.sent += x.sent
    k.ok += x.ok
    k.review += x.review
    k.refused += x.refused
    k.late += x.late
    k.beyond += x.beyond
    if (x.next && (!k.next || x.next < k.next)) k.next = x.next
  }
  k.progress = k.total ? k.ok / k.total : 0
  return k
}
