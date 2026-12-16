// Petits éléments communs aux pages du CPRD
import type { ReactNode } from 'react'
import { STATE_LABEL, STATUS_LABEL, type CprdKpis, type CprdStatus, type DocState } from '../../lib/cprd'
import { cx } from '../../components/ui'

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

export function StatePill({ state, extra }: { state: DocState; extra?: string }) {
  return (
    <span className={cx('inline-flex items-center gap-1 rounded-full px-1.5 py-px text-[0.7188rem] font-semibold whitespace-nowrap', STATE_TONE[state])}>
      {STATE_LABEL[state]}
      {extra && <span className="font-medium opacity-80">{extra}</span>}
    </span>
  )
}

/** Barre d'avancement : visés, en visa, refusés, sur l'ensemble des documents */
export function DocBar({ k, className }: { k: CprdKpis; className?: string }) {
  const pct = (n: number) => (k.total ? `${(n / k.total) * 100}%` : '0%')
  return (
    <div className={cx('gauge-track flex h-1.5 w-full overflow-hidden rounded-full', className)} role="img" aria-label={`${k.ok} visés, ${k.review} en visa, ${k.refused} refusés sur ${k.total} documents`}>
      <span className="h-full bg-good" style={{ width: pct(k.ok) }} />
      <span className="h-full bg-plan" style={{ width: pct(k.review) }} />
      <span className="h-full bg-bad" style={{ width: pct(k.refused) }} />
    </div>
  )
}

export function Kpi({ label, value, tone, hint }: { label: string; value: ReactNode; tone?: 'bad' | 'warn' | 'good'; hint?: string }) {
  return (
    <div className="min-w-0 rounded-[8px] border border-line-2 bg-sheet px-2.5 py-1" title={hint}>
      <p className="truncate text-[0.6875rem] text-ink-3">{label}</p>
      <p className={cx('num text-[1rem] leading-tight font-bold', tone === 'bad' ? 'text-bad' : tone === 'warn' ? 'text-warn' : tone === 'good' ? 'text-good' : 'text-ink')}>{value}</p>
    </div>
  )
}

export function KpiStrip({ k, companies }: { k: CprdKpis; companies?: number }) {
  return (
    <div className="grid grid-cols-3 gap-1.5 sm:grid-cols-6">
      {companies != null && <Kpi label="Entreprises" value={companies} />}
      <Kpi label="Documents" value={k.total} />
      <Kpi label="Diffusés" value={k.sent} />
      <Kpi label="Visés" value={k.ok} tone={k.ok && k.ok === k.total ? 'good' : undefined} />
      <Kpi label="En retard" value={k.late} tone={k.late ? 'bad' : undefined} hint="Date de diffusion prévue dépassée, document non diffusé" />
      <Kpi label="Hors délai" value={k.beyond} tone={k.beyond ? 'warn' : undefined} hint="Diffusion prévue après la date limite du rétroplanning" />
      {companies == null && <Kpi label="Refusés" value={k.refused} tone={k.refused ? 'bad' : undefined} />}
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
