// 📊 Suivi des FQR d'un projet : où en est-on d'un coup d'œil (cases chiffrées rangées par action, qui filtrent le registre),
// ce qu'il faut relancer (retards puis échéances proches), et, en détail : l'activité semaine par semaine et qui fait attendre.
// Même esprit que les histogrammes de PaceApp : une carte, des onglets de période, une ligne de résumé, une légende courte.
import { useMemo, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { Bar, CartesianGrid, ComposedChart, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { fmtFr } from '../../lib/cprd'
import { fqrDaysLeft, fqrKpis, fqrLateDays, fqrToChase, fqrWeekly, hasPlanningImpact, partyLabel, waitingByRecipient, type FqrFilter, type FqrItem } from '../../lib/fqr'
import { cx } from '../../components/ui'
import { InfoTip } from '../cprd/IndiceDialog'
import { useNarrow } from './parts'

const short = (iso: string) => iso.slice(8, 10) + '/' + iso.slice(5, 7)
const num = (n: number) => String(n).replace('.', ',')

export const FILTER_LABEL: Record<FqrFilter, string> = {
  late: '🔴 En retard',
  waiting: '⏳ En attente',
  answered: '✅ À clôturer',
  draft: '📝 Brouillons',
  sent: '📤 Diffusées',
  closed: '🔒 Clôturées',
}

export default function FqrDashboard({ items, today, filter, onFilter }: { items: FqrItem[]; today: string; filter: FqrFilter | null; onFilter: (f: FqrFilter | null) => void }) {
  const narrow = useNarrow()
  const k = useMemo(() => fqrKpis(items, today), [items, today])
  const chase = useMemo(() => fqrToChase(items, today), [items, today])
  // Rangées par action : ce qui demande d'agir d'abord
  const tiles: { key: FqrFilter; n: number; sub?: string; tone?: 'bad' | 'good' }[] = [
    { key: 'late', n: k.late, sub: k.late ? 'à relancer' : undefined, tone: k.late ? 'bad' : undefined },
    { key: 'waiting', n: k.waiting, sub: k.late ? `dont ${k.late} en retard` : undefined },
    { key: 'answered', n: k.answered, sub: k.answered ? 'réponses reçues' : undefined, tone: k.answered ? 'good' : undefined },
    { key: 'draft', n: k.draft, sub: k.draft ? 'à envoyer' : undefined },
    { key: 'sent', n: k.sent },
    { key: 'closed', n: k.closed },
  ]
  return (
    <div className="grid gap-3">
      <div className="grid grid-cols-3 gap-1.5 sm:grid-cols-6" role="group" aria-label="Filtrer le registre">
        {tiles.map((t) => {
          const on = filter === t.key
          const [icon, ...label] = FILTER_LABEL[t.key].split(' ')
          return (
            <button
              key={t.key}
              type="button"
              aria-pressed={on}
              onClick={() => onFilter(on ? null : t.key)}
              className={cx(
                'grid min-w-0 content-start gap-0.5 rounded-lg border bg-sheet px-2.5 py-2 text-left transition-colors hover:border-plan',
                on ? 'border-plan ring-1 ring-plan/40' : 'border-line-2',
                t.tone === 'bad' && !on && 'border-bad/40 bg-bad-soft/40',
              )}
            >
              <span className="flex items-center gap-1 text-[0.75rem] font-semibold text-ink-2">
                <span aria-hidden>{icon}</span>
                <span className="truncate">{label.join(' ')}</span>
              </span>
              <b className={cx('num text-[1.5rem] leading-none', t.tone === 'bad' ? 'text-bad' : t.tone === 'good' ? 'text-good' : t.n ? 'text-ink' : 'text-ink-3')}>{t.n}</b>
              {t.sub && <span className="truncate text-[0.6875rem] text-ink-3">{t.sub}</span>}
            </button>
          )
        })}
      </div>
      {chase.length > 0 && <ToChase items={chase} today={today} />}
      {k.sent > 0 && (
        <details className="group rounded-lg border border-line-2 bg-sheet" open={!narrow}>
          <summary className="flex cursor-pointer list-none items-center gap-2 px-3 py-2 text-[0.875rem] font-semibold [&::-webkit-details-marker]:hidden">
            📊 Suivi détaillé
            <span className="text-[0.75rem] font-normal text-ink-3">
              {k.avgDays != null && <>⏱ {k.avgDays < 1 ? '< 1' : num(k.avgDays)} j en moyenne</>}
              {k.onTimePct != null && <> · {k.onTimePct} % à temps</>}
            </span>
            <span className="ml-auto text-ink-3 transition-transform group-open:rotate-180" aria-hidden>
              ▾
            </span>
          </summary>
          <div className="grid grid-cols-[minmax(0,1fr)] gap-3 border-t border-line-2 p-3 md:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
            <Activity items={items} today={today} sent={k.sent} narrow={narrow} />
            <Waiting items={items} today={today} />
          </div>
        </details>
      )}
    </div>
  )
}

function Key({ color, line, children }: { color: string; line?: boolean; children: ReactNode }) {
  return (
    <span className="inline-flex items-center gap-1">
      <span className={cx('inline-block', line ? 'h-0.5 w-3' : 'size-2 rounded-[2px]')} style={{ background: color }} />
      {children}
    </span>
  )
}

interface Week {
  week: string
  label: string
  sent: number
  answered: number
  late: number
  now: boolean
}
function WeekTip({ active, payload }: { active?: boolean; payload?: { payload: Week }[] }) {
  if (!active || !payload?.[0]) return null
  const x = payload[0].payload
  return (
    <div className="rounded-[8px] border border-line-2 bg-sheet px-2.5 py-1.5 text-[0.75rem] shadow-md">
      <p className="mb-0.5 font-semibold text-ink-2">
        Semaine du {fmtFr(x.week)}
        {x.now ? ' · en cours' : ''}
      </p>
      <p>
        <b className="num text-ink">{x.sent}</b> <span className="text-ink-3">diffusée{x.sent > 1 ? 's' : ''}</span> · <b className="num text-ink">{x.answered}</b>{' '}
        <span className="text-ink-3">répondue{x.answered > 1 ? 's' : ''}</span>
      </p>
      {x.late > 0 && (
        <p>
          <b className="num text-bad">{x.late}</b> <span className="text-ink-3">en retard en fin de semaine</span>
        </p>
      )}
    </div>
  )
}

/** Histogramme semaine par semaine (comme PaceApp) : diffusées et répondues en barres, FQR en retard en fin de semaine en courbe rouge */
function Activity({ items, today, sent, narrow }: { items: FqrItem[]; today: string; sent: number; narrow: boolean }) {
  const periods = narrow
    ? [
        { key: '8s', label: '8 sem.', back: 7 },
        { key: '3m', label: '3 mois', back: 12 },
      ]
    : [
        { key: '8s', label: '8 sem.', back: 7 },
        { key: '3m', label: '3 mois', back: 12 },
        { key: '6m', label: '6 mois', back: 25 },
      ]
  const [period, setPeriod] = useState('8s')
  const conf = periods.find((p) => p.key === period) ?? periods[0]
  const data: Week[] = useMemo(() => fqrWeekly(items, today, conf.back).map((w) => ({ ...w, label: short(w.week) })), [items, today, conf.back])
  const cur = data[data.length - 1]
  const totalSent = data.reduce((a, w) => a + w.sent, 0)
  const totalAns = data.reduce((a, w) => a + w.answered, 0)
  const anyLate = data.some((w) => w.late > 0)
  return (
    <section className="min-w-0">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="flex items-center gap-1 text-[0.8125rem] font-semibold">
          Activité par semaine
          <InfoTip>Barres : FQR diffusées et FQR répondues chaque semaine. Courbe rouge : FQR en retard à la fin de chaque semaine — si elle monte, le retard s’aggrave.</InfoTip>
        </h3>
        {sent >= 3 && (
          <div role="tablist" aria-label="Période" className="inline-flex rounded-lg border border-line-2 bg-paper p-0.5">
            {periods.map((p) => (
              <button
                key={p.key}
                type="button"
                role="tab"
                aria-selected={conf.key === p.key}
                onClick={() => setPeriod(p.key)}
                className={cx('rounded-md px-2 py-0.5 text-[0.6875rem] font-medium', conf.key === p.key ? 'bg-sheet text-ink shadow-sm' : 'text-ink-3 hover:text-ink')}
              >
                {p.label}
              </button>
            ))}
          </div>
        )}
      </div>
      <p className="mt-1 text-[0.6875rem] text-ink-3">
        <b className="num text-ink">{cur?.sent ?? 0}</b> diffusée{(cur?.sent ?? 0) > 1 ? 's' : ''} cette semaine · <b className="num text-ink">{totalSent}</b> diffusée{totalSent > 1 ? 's' : ''} et{' '}
        <b className="num text-ink">{totalAns}</b> répondue{totalAns > 1 ? 's' : ''} sur la période
      </p>
      {sent >= 3 ? (
        <>
          <div className="mt-2 h-[160px]">
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={data} margin={{ top: 6, right: 4, left: -18, bottom: 0 }} barGap={2} barCategoryGap="22%">
                <CartesianGrid vertical={false} stroke="var(--color-line-2)" strokeDasharray="3 3" />
                <XAxis dataKey="label" tick={{ fontSize: 10, fill: 'var(--color-ink-3)' }} axisLine={false} tickLine={false} interval="preserveStartEnd" minTickGap={14} />
                <YAxis allowDecimals={false} tick={{ fontSize: 10, fill: 'var(--color-ink-3)' }} axisLine={false} tickLine={false} width={36} />
                <Tooltip cursor={{ fill: 'var(--color-paper)' }} content={<WeekTip />} />
                <Bar isAnimationActive={false} dataKey="sent" name="Diffusées" fill="var(--color-s1)" maxBarSize={18} radius={[4, 4, 0, 0]} />
                <Bar isAnimationActive={false} dataKey="answered" name="Répondues" fill="var(--color-good)" maxBarSize={18} radius={[4, 4, 0, 0]} />
                {anyLate && <Line isAnimationActive={false} dataKey="late" name="En retard (fin de semaine)" type="monotone" stroke="var(--color-bad)" strokeWidth={2} dot={{ r: 2 }} />}
              </ComposedChart>
            </ResponsiveContainer>
          </div>
          <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[0.6875rem] text-ink-3">
            <Key color="var(--color-s1)">Diffusées</Key>
            <Key color="var(--color-good)">Répondues</Key>
            {anyLate && (
              <Key color="var(--color-bad)" line>
                En retard (fin de semaine)
              </Key>
            )}
          </p>
        </>
      ) : (
        <p className="mt-2 rounded-md bg-paper px-2.5 py-2 text-[0.75rem] text-ink-3">L’histogramme apparaît à partir de 3 FQR diffusées.</p>
      )}
    </section>
  )
}

/** Qui fait attendre : barres par destinataire (en attente, dont en retard en rouge), délai moyen et pire retard */
function Waiting({ items, today }: { items: FqrItem[]; today: string }) {
  const who = useMemo(() => waitingByRecipient(items, today), [items, today])
  const [all, setAll] = useState(false)
  const max = Math.max(1, ...who.map((w) => w.waiting))
  return (
    <section className="min-w-0">
      <h3 className="text-[0.8125rem] font-semibold">👥 Qui fait attendre</h3>
      {who.length ? (
        <ul className="mt-2 grid gap-2">
          {(all ? who : who.slice(0, 5)).map((w) => (
            <li key={`${w.who}|${w.party}`} className="grid gap-0.5">
              <span className="flex items-baseline gap-1.5 text-[0.8125rem]">
                <b className="min-w-0 truncate">{w.who}</b>
                <span className="text-[0.6875rem] text-ink-3">{partyLabel(w.party)}</span>
                <span className="ml-auto shrink-0 text-[0.75rem] text-ink-2">
                  <b className="num">{w.waiting}</b> en attente{w.late > 0 && <b className="text-bad"> · {w.late} en retard</b>}
                </span>
              </span>
              <span className="flex h-2 overflow-hidden rounded-full bg-paper" aria-hidden>
                <span className="h-full bg-bad" style={{ width: `${(w.late / max) * 100}%` }} />
                <span className="h-full bg-[var(--viz-planned)]" style={{ width: `${((w.waiting - w.late) / max) * 100}%` }} />
              </span>
              {(w.avg != null || w.worst > 0) && (
                <span className="text-[0.6875rem] text-ink-3">
                  {w.avg != null && <>répond en {w.avg < 1 ? '< 1' : num(w.avg)} j en moyenne</>}
                  {w.avg != null && w.worst > 0 && ' · '}
                  {w.worst > 0 && <span className="text-bad">pire retard +{w.worst} j</span>}
                </span>
              )}
            </li>
          ))}
          {who.length > 5 && !all && (
            <li>
              <button type="button" className="text-[0.75rem] font-semibold text-plan hover:underline" onClick={() => setAll(true)}>
                Tout voir ({who.length})
              </button>
            </li>
          )}
        </ul>
      ) : (
        <p className="mt-1 text-[0.8125rem] text-ink-3">Personne : toutes les réponses attendues sont arrivées. 👍</p>
      )}
    </section>
  )
}

/** À relancer : les retards d'abord (+N j), puis les échéances des 7 prochains jours (J-N), avec un accès direct à la relance */
function ToChase({ items, today }: { items: FqrItem[]; today: string }) {
  const [all, setAll] = useState(false)
  const impact = items.filter((f) => hasPlanningImpact(f)).length
  return (
    <section className="rounded-lg border border-line-2 bg-sheet px-3 py-2.5">
      <h3 className="flex flex-wrap items-center gap-x-2 text-[0.875rem] font-semibold">
        ⏰ À relancer <span className="text-[0.75rem] font-normal text-ink-3">({items.length})</span>
        {impact > 0 && <span className="rounded-full bg-warn-soft px-1.5 text-[0.6875rem] font-semibold text-warn">🚧 {impact} avec impact planning</span>}
      </h3>
      <ul className="mt-1.5 grid gap-0.5">
        {(all ? items : items.slice(0, 5)).map((f) => {
          const late = fqrLateDays(f, today)
          const left = fqrDaysLeft(f, today) ?? 0
          return (
            <li key={f.id} className="flex items-center gap-1">
              <Link to={`/fqr/f/${f.id}`} className="flex min-w-0 flex-1 items-center gap-2 rounded px-1 py-1 text-[0.8125rem] hover:bg-paper">
                <b className="shrink-0">N°{String(f.number).padStart(2, '0')}</b>
                <span className="min-w-0 flex-1 truncate">
                  {hasPlanningImpact(f) && (
                    <span title="Impact planning" aria-label="Impact planning">
                      🚧{' '}
                    </span>
                  )}
                  {f.subject || 'Sans objet'}
                </span>
                <span className={cx('shrink-0 rounded-full px-1.5 text-[0.6875rem] font-semibold', late ? 'bg-bad-soft text-bad' : 'bg-warn-soft text-warn')}>
                  {late ? `+${late} j` : left === 0 ? "aujourd'hui" : `J-${left}`}
                </span>
              </Link>
              <Link
                to={`/fqr/f/${f.id}?relance=1`}
                className="grid size-7 shrink-0 place-items-center rounded text-ink-3 hover:bg-paper hover:text-plan"
                aria-label={`Relancer la FQR N°${f.number}`}
                title="Relancer"
              >
                📧
              </Link>
            </li>
          )
        })}
      </ul>
      {items.length > 5 && !all && (
        <button type="button" className="mt-1 text-[0.75rem] font-semibold text-plan hover:underline" onClick={() => setAll(true)}>
          Tout voir ({items.length})
        </button>
      )}
    </section>
  )
}
