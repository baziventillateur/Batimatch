// 📊 Suivi du CPRD d'un projet : où en est-on, à la semaine près, et qui relancer.
// Chaque visuel répond à une question : ça dérape ? le calendrier tient-il ? qui relancer ? qui bloque les visas ?
import { useMemo, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { Bar, BarChart, CartesianGrid, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { Send } from 'lucide-react'
import { addDays, beyondLimit, currentVisa, docState, fmtShort, isDoc, kpis, staffLabel, versionIndex, type CprdRow, type CprdSheet } from '../../lib/cprd'
import { HAND_ORDER, handOf, pointOf, toNudge } from '../../lib/cprdMail'
import { OLD_DAYS, daysBetween } from '../../lib/cprdStats'
import { cx } from '../../components/ui'
import { HAND_ICON, ago, handTone } from './CprdProject'
import { recentMail } from './SendDialog'
import { sumKpis } from './parts'
import { InfoTip } from './IndiceDialog'

/** Lundi de la semaine d'une date (AAAA-MM-JJ) */
function monday(iso: string): string {
  const d = new Date(`${iso}T12:00:00Z`)
  const wd = (d.getUTCDay() + 6) % 7
  return addDays(iso, -wd)
}

interface Doc {
  sheet: CprdSheet
  row: CprdRow
  /** Date de référence (figée à la validation), sinon prévue */
  ref: string | null
}

function docsOf(sheets: CprdSheet[]): Doc[] {
  const out: Doc[] = []
  for (const s of sheets) {
    const replaced = versionIndex(s.rows).next
    for (const r of s.rows) if (isDoc(r) && !replaced.has(r.id)) out.push({ sheet: s, row: r, ref: r.base ?? r.planned })
  }
  return out
}

const PERIODS = [
  { key: 'near', label: '±4 sem.', back: 4, ahead: 4 },
  { key: 'wide', label: '3 mois', back: 8, ahead: 6 },
  { key: 'long', label: '6 mois', back: 16, ahead: 10 },
] as const

export default function CprdDashboard({ sheets, today, onOpen, onSend, onParty }: { sheets: CprdSheet[]; today: string; onOpen: (id: string) => void; onSend: (ids: string[]) => void; /** Ouvre le suivi avancé sur ce viseur */ onParty: (key: string) => void }) {
  const docs = useMemo(() => docsOf(sheets), [sheets])
  const k = useMemo(() => sumKpis(sheets.map((s) => ({ ...kpis(s.rows, s.parties, s.visa_weeks, today), ...(s.status === 'validated' ? {} : { late: 0 }) }))), [sheets, today])
  const phone = typeof window !== 'undefined' && window.matchMedia?.('(max-width: 639px)').matches
  const [period, setPeriod] = useState<(typeof PERIODS)[number]['key']>(phone ? 'near' : 'wide')
  const [week, setWeek] = useState<string | null>(null)
  const [table, setTable] = useState(false)
  const conf = PERIODS.find((p) => p.key === period)!

  // Semaine par semaine : prévus (date de référence), dont encore en retard, et diffusés
  const series = useMemo(() => {
    const m0 = monday(today)
    const out = []
    for (let i = -conf.back; i <= conf.ahead; i++) {
      const w = addDays(m0, i * 7)
      const end = addDays(w, 6)
      const planned = docs.filter((d) => d.ref && d.ref >= w && d.ref <= end)
      const late = planned.filter((d) => !d.row.sent && d.ref! < today && d.sheet.status === 'validated')
      const sent = docs.filter((d) => d.row.sent && d.row.sent >= w && d.row.sent <= end)
      out.push({ week: w, label: fmtShort(w).slice(0, 5), planned: planned.length - late.length, late: late.length, sent: sent.length, now: i === 0, past: end < today })
    }
    return out
  }, [docs, today, conf])

  const weekDocs = useMemo(() => {
    if (!week) return []
    const end = addDays(week, 6)
    return docs.filter((d) => (d.ref && d.ref >= week && d.ref <= end) || (d.row.sent && d.row.sent >= week && d.row.sent <= end))
  }, [docs, week])

  // Visas en attente par intervenant : qui bloque, et depuis quand
  const pending = useMemo(() => {
    const by = new Map<string, { key: string; label: string; n: number; old: number }>()
    for (const d of docs) {
      if (!d.row.sent) continue
      for (const p of d.sheet.parties) {
        if (currentVisa(d.row, p.key)) continue
        const e = by.get(p.key) ?? { key: p.key, label: p.label, n: 0, old: 0 }
        e.n++
        if (daysBetween(d.row.sent, today) > OLD_DAYS) e.old++
        by.set(p.key, e)
      }
    }
    return [...by.values()].sort((a, b) => b.old - a.old || b.n - a.n)
  }, [docs, today])

  const rows = useMemo(
    () =>
      sheets
        .map((s) => ({ s, h: handOf(s, today), p: pointOf(s.rows, s.parties, s.status, today), k: kpis(s.rows, s.parties, s.visa_weeks, today) }))
        .sort((a, b) => HAND_ORDER[a.h.hand] - HAND_ORDER[b.h.hand] || b.p.late.length - a.p.late.length),
    [sheets, today],
  )
  const [allRows, setAllRows] = useState(false)
  // Entreprises à relancer d'un clic : quelque chose à faire, pas d'e-mail ces 3 derniers jours, pas d'appel en attente
  const nudge = rows.filter((x) => toNudge(x.s, today) && !recentMail(x.s) && x.s.status !== 'proposed')
  const pct = k.total ? Math.round((k.ok / k.total) * 100) : 0
  const beyond = docs.filter((d) => beyondLimit(d.row, d.sheet.visa_weeks)).length

  if (!sheets.length) return <p className="panel px-3 py-4 text-center text-[0.875rem] text-ink-3">Aucune entreprise à suivre pour l’instant.</p>

  return (
    <div className="grid gap-3">
      {/* Est-ce que ça dérape ? */}
      <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
        <Tile label="Visés" value={`${pct} %`} sub={`${k.ok} / ${k.total} documents`} tone={pct === 100 ? 'good' : undefined} />
        <Tile label="⏰ Docs en retard" value={k.late} sub="prévus, pas diffusés" tone={k.late ? 'bad' : undefined} />
        <Tile label="🚧 Hors délai" value={beyond} sub="trop tard pour le chantier" tone={beyond ? 'warn' : undefined} />
        <Tile label="✗ Docs refusés" value={k.refused} sub="nouvel indice attendu" tone={k.refused ? 'bad' : undefined} />
      </div>

      {/* Le calendrier tient-il ? Quelle semaine chargera les visas ? */}
      <section className="panel p-3" aria-labelledby="dash-weeks">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="dash-weeks" className="flex items-center gap-1 text-[0.9375rem] font-semibold">
            Diffusions par semaine
            <InfoTip>Prévus : date de référence figée à la validation du CPRD (sinon la date prévue). En retard : prévus d’une semaine passée, toujours pas diffusés. Cliquez une semaine pour voir ses documents.</InfoTip>
          </h2>
          <div className="flex items-center gap-1.5">
            <div role="tablist" aria-label="Période" className="inline-flex rounded-[6px] border border-line-2 bg-paper p-0.5">
              {PERIODS.map((p) => (
                <button key={p.key} type="button" role="tab" aria-selected={period === p.key} onClick={() => setPeriod(p.key)} className={cx('rounded-[4px] px-2 py-0.5 text-[0.6875rem] font-medium', period === p.key ? 'bg-sheet text-ink shadow-sm' : 'text-ink-3 hover:text-ink')}>
                  {p.label}
                </button>
              ))}
            </div>
            <button type="button" className="text-[0.6875rem] font-semibold text-plan hover:underline" onClick={() => setTable(!table)}>
              {table ? 'Graphique' : 'Tableau'}
            </button>
          </div>
        </div>
        <p className="mt-0.5 text-[0.75rem] text-ink-3">
          Cette semaine : <b className="num text-ink">{series.find((x) => x.now)?.sent ?? 0}</b> diffusé(s) sur <b className="num text-ink">{(series.find((x) => x.now)?.planned ?? 0) + (series.find((x) => x.now)?.late ?? 0)}</b> prévu(s)
          {k.late ? <> · <span className="text-bad">{k.late} en retard au total</span></> : null}
        </p>
        {table ? (
          <div className="mt-2 max-h-[260px] overflow-auto">
            <table className="w-full text-[0.8125rem]">
              <thead className="text-left text-[0.7188rem] text-ink-3">
                <tr>
                  <th className="py-1 font-medium">Semaine du</th>
                  <th className="py-1 text-right font-medium">Prévus</th>
                  <th className="py-1 text-right font-medium">En retard</th>
                  <th className="py-1 text-right font-medium">Diffusés</th>
                </tr>
              </thead>
              <tbody className="num divide-y divide-line-2">
                {series.map((x) => (
                  <tr key={x.week} className={cx(x.now && 'font-semibold')}>
                    <td className="py-1">{x.label}{x.now ? ' (cette semaine)' : ''}</td>
                    <td className="py-1 text-right">{x.planned + x.late}</td>
                    <td className={cx('py-1 text-right', x.late > 0 && 'text-bad')}>{x.late}</td>
                    <td className="py-1 text-right">{x.sent}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="mt-2 h-[210px]">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={series} margin={{ top: 14, right: 6, left: -14, bottom: 0 }} barGap={2} barCategoryGap="22%" onClick={(e) => e?.activePayload?.[0] && setWeek((w) => (w === e.activePayload![0].payload.week ? null : e.activePayload![0].payload.week))}>
                <CartesianGrid vertical={false} stroke="var(--color-line-2)" />
                <XAxis dataKey="label" tick={{ fontSize: 10, fill: 'var(--color-ink-3)' }} axisLine={false} tickLine={false} interval="preserveStartEnd" minTickGap={12} />
                <YAxis allowDecimals={false} tick={{ fontSize: 10, fill: 'var(--color-ink-3)' }} axisLine={false} tickLine={false} width={36} />
                <Tooltip cursor={{ fill: 'var(--color-paper)' }} content={<WeekTip />} />
                <ReferenceLine x={series.find((x) => x.now)?.label} stroke="var(--color-ink-3)" strokeDasharray="6 4" strokeWidth={1.5} label={{ value: 'auj.', position: 'top', fontSize: 10, fill: 'var(--color-ink-3)' }} />
                <Bar isAnimationActive={false} dataKey="late" name="En retard" stackId="p" fill="var(--color-bad)" maxBarSize={22} cursor="pointer" />
                <Bar isAnimationActive={false} dataKey="planned" name="Prévus" stackId="p" fill="var(--viz-planned)" maxBarSize={22} radius={[4, 4, 0, 0]} cursor="pointer" />
                <Bar isAnimationActive={false} dataKey="sent" name="Diffusés" fill="var(--color-s1)" maxBarSize={22} radius={[4, 4, 0, 0]} cursor="pointer" />
              </BarChart>
            </ResponsiveContainer>
          </div>
        )}
        <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[0.6875rem] text-ink-3">
          <Key color="var(--viz-planned)">Prévus</Key>
          <Key color="var(--color-bad)">⏰ dont en retard</Key>
          <Key color="var(--color-s1)">Diffusés</Key>
        </p>
        {week && (
          <div className="mt-2 rounded-[8px] border border-line-2">
            <p className="flex items-center justify-between border-b border-line-2 px-2.5 py-1 text-[0.75rem] font-semibold">
              Semaine du {fmtShort(week)} · {weekDocs.length} document{weekDocs.length > 1 ? 's' : ''}
              <button type="button" className="text-ink-3 hover:text-ink" onClick={() => setWeek(null)} aria-label="Fermer">
                ✕
              </button>
            </p>
            <ul className="max-h-[220px] divide-y divide-line-2 overflow-y-auto text-[0.8125rem]">
              {weekDocs.map((d) => {
                const st = docState(d.row, d.sheet.parties, today).state
                return (
                  <li key={`${d.sheet.id}:${d.row.id}`}>
                    <button type="button" className="flex w-full items-center gap-2 px-2.5 py-1 text-left hover:bg-paper" onClick={() => onOpen(d.sheet.id)}>
                      <span className="w-24 shrink-0 truncate text-ink-3">{d.sheet.company_name}</span>
                      <span className="min-w-0 flex-1 truncate">
                        <b>{[d.row.ref, d.row.indice].filter(Boolean).join(' ')}</b> {d.row.title}
                      </span>
                      <span className={cx('shrink-0 text-[0.7188rem] font-semibold', st === 'late' || st === 'refused' ? 'text-bad' : st === 'ok' ? 'text-good' : 'text-ink-3')}>
                        {d.row.sent ? `diffusé ${fmtShort(d.row.sent).slice(0, 5)}` : st === 'late' ? 'en retard' : `prévu ${fmtShort(d.ref).slice(0, 5)}`}
                      </span>
                    </button>
                  </li>
                )
              })}
            </ul>
          </div>
        )}
      </section>

      {/* Qui relancer ? */}
      <section className="panel p-0" aria-labelledby="dash-co">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line-2 px-3 py-2">
          <h2 id="dash-co" className="text-[0.9375rem] font-semibold">
            Entreprises, par urgence
          </h2>
          {nudge.length > 0 && (
            <button type="button" className="inline-flex items-center gap-1 rounded-[5px] bg-plan px-2 py-1 text-[0.75rem] font-semibold text-white hover:brightness-110" onClick={() => onSend(nudge.map((x) => x.s.id))}>
              ✉️ Relancer {nudge.length} entreprise{nudge.length > 1 ? 's' : ''}
            </button>
          )}
        </div>
        <table className="w-full text-[0.8125rem]">
          <thead className="text-left text-[0.7188rem] text-ink-3">
            <tr className="border-b border-line-2">
              <th className="px-3 py-1 font-medium">Entreprise</th>
              <th className="px-1 py-1 font-medium max-sm:hidden">👉 Au tour de</th>
              <th className="px-1 py-1 text-right font-medium">Retard</th>
              <th className="px-1 py-1 text-right font-medium max-sm:hidden">Refusés</th>
              <th className="px-1 py-1 font-medium max-md:hidden">Prochaine</th>
              <th className="px-1 py-1 font-medium max-md:hidden">Dernier envoi</th>
              <th className="w-9 px-1 py-1" />
            </tr>
          </thead>
          <tbody className="divide-y divide-line-2">
            {(allRows ? rows : rows.slice(0, 5)).map(({ s, h, p, k: sk }) => (
              <tr key={s.id}>
                <td className="max-w-0 px-3 py-1.5">
                  <Link to={`/cprd/s/${s.id}`} className="block truncate font-semibold hover:underline">
                    {s.company_name}
                  </Link>
                  <span className="block truncate text-[0.6875rem] text-ink-3 max-sm:hidden">
                    {staffLabel(s) ? `👤 ${staffLabel(s)}` : '👤 sans responsable'} · {sk.total} doc.
                  </span>
                  <span className={cx('mt-0.5 inline-block max-w-full truncate rounded-full px-1.5 py-px text-[0.6875rem] font-semibold sm:hidden', handTone(h))}>
                    {HAND_ICON[h.hand]} {h.label}
                  </span>
                </td>
                <td className="px-1 py-1.5 max-sm:hidden">
                  <span className={cx('inline-block rounded-full px-1.5 py-px text-[0.6875rem] font-semibold whitespace-nowrap', handTone(h))}>
                    {HAND_ICON[h.hand]} {h.label}
                  </span>
                </td>
                <td className={cx('num px-1 py-1.5 text-right', s.status === 'validated' && p.late.length > 0 && 'font-semibold text-bad')}>{(s.status === 'validated' && p.late.length) || '·'}</td>
                <td className={cx('num px-1 py-1.5 text-right max-sm:hidden', p.refused.length > 0 && 'font-semibold text-bad')}>{p.refused.length || '·'}</td>
                <td className="num px-1 py-1.5 whitespace-nowrap max-md:hidden">{sk.next ? fmtShort(sk.next).slice(0, 5) : '·'}</td>
                <td className="px-1 py-1.5 text-[0.75rem] whitespace-nowrap text-ink-3 max-md:hidden">{s.last_mail ? `${ago(s.last_mail.at)}${s.last_mail.by === 'auto' ? ' · auto' : ''}` : '·'}</td>
                <td className="px-1 py-1.5">
                  {h.hand === 'us' ? (
                    <button type="button" className="grid size-7 place-items-center rounded-[5px] hover:bg-paper" title="Ouvrir pour valider" onClick={() => onOpen(s.id)}>
                      ✅
                    </button>
                  ) : (s.nudges ?? 0) >= 3 ? (
                    <button type="button" className="grid size-7 place-items-center rounded-[5px] hover:bg-paper" title="3 relances sans réaction : appelez l’entreprise" onClick={() => onOpen(s.id)}>
                      📞
                    </button>
                  ) : (
                    <button type="button" className={cx('grid size-7 place-items-center rounded-[5px] hover:bg-paper', recentMail(s) ? 'text-ink-3' : 'text-plan')} title={recentMail(s) ? `Envoyé ${ago(s.last_mail!.at)}` : 'Envoyer'} onClick={() => onSend([s.id])}>
                      <Send size={15} />
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {rows.length > 5 && (
          <button type="button" className="px-3 py-1.5 text-[0.8125rem] font-semibold text-plan hover:underline" onClick={() => setAllRows(!allRows)}>
            {allRows ? 'Réduire' : `Tout voir (${rows.length})`}
          </button>
        )}
      </section>

      {/* Qui bloque les visas ? */}
      {pending.length > 0 && (
        <details className="panel p-3" open={!phone}>
          <summary className="flex cursor-pointer list-none items-center gap-1 text-[0.9375rem] font-semibold">
            Visas en attente par intervenant
            <span className="text-[0.75rem] font-normal text-ink-3">
              · {pending.reduce((n, x) => n + x.n, 0)} en attente{pending.some((x) => x.old) ? ` · ${pending.reduce((n, x) => n + x.old, 0)} depuis plus de 3 sem.` : ''}
            </span>
            <InfoTip>Documents diffusés dont le visa n’est pas encore revenu. En orange : en attente depuis plus de 3 semaines, à relancer auprès de l’intervenant.</InfoTip>
          </summary>
          <ul className="mt-2 grid gap-1.5">
            {pending.map((x) => {
              const max = Math.max(...pending.map((y) => y.n))
              return (
                <li key={x.key}>
                  <button type="button" onClick={() => onParty(x.key)} title={`${x.label} : voir son suivi et ses documents`} className="grid w-full grid-cols-[4.5rem_minmax(0,1fr)_3.5rem] items-center gap-2 rounded-[5px] text-left text-[0.8125rem] hover:bg-paper">
                  <span className="truncate font-semibold" title={x.label}>
                    {x.key}
                  </span>
                  <span className="flex h-3 gap-[2px]" role="img" aria-label={`${x.n} en attente, dont ${x.old} depuis plus de 3 semaines`}>
                    {x.old > 0 && <span className="h-full rounded-[3px] bg-warn" style={{ width: `${(x.old / max) * 100}%` }} />}
                    {x.n - x.old > 0 && <span className="h-full rounded-[3px] bg-plan/60" style={{ width: `${((x.n - x.old) / max) * 100}%` }} />}
                  </span>
                  <span className="num text-right text-ink-2">
                    {x.n}
                    {x.old ? <span className="text-warn"> ({x.old})</span> : null}
                  </span>
                  </button>
                </li>
              )
            })}
          </ul>
          <p className="mt-1.5 flex gap-3 text-[0.6875rem] text-ink-3">
            <Key color="var(--color-warn)">depuis plus de 3 sem.</Key>
            <Key color="color-mix(in srgb, var(--color-plan) 60%, transparent)">plus récents</Key>
          </p>
        </details>
      )}
    </div>
  )
}

function Tile({ label, value, sub, tone }: { label: string; value: ReactNode; sub: string; tone?: 'bad' | 'warn' | 'good' }) {
  return (
    <div className="rounded-[8px] border border-line-2 bg-sheet px-2.5 py-1.5">
      <p className="truncate text-[0.6875rem] text-ink-3">{label}</p>
      <p className={cx('num text-[1.25rem] leading-tight font-bold', tone === 'bad' ? 'text-bad' : tone === 'warn' ? 'text-warn' : tone === 'good' ? 'text-good' : 'text-ink')}>{value}</p>
      <p className="truncate text-[0.6875rem] text-ink-3">{sub}</p>
    </div>
  )
}

function Key({ color, children }: { color: string; children: ReactNode }) {
  return (
    <span className="inline-flex items-center gap-1">
      <span className="inline-block size-2 rounded-[2px]" style={{ background: color }} />
      {children}
    </span>
  )
}

function WeekTip({ active, payload }: { active?: boolean; payload?: { payload: { week: string; planned: number; late: number; sent: number; now: boolean } }[] }) {
  if (!active || !payload?.[0]) return null
  const x = payload[0].payload
  return (
    <div className="rounded-[8px] border border-line-2 bg-sheet px-2.5 py-1.5 text-[0.75rem] shadow-md">
      <p className="mb-0.5 font-semibold text-ink-2">Semaine du {fmtShort(x.week)}{x.now ? ' · en cours' : ''}</p>
      <p><b className="num text-ink">{x.planned + x.late}</b> <span className="text-ink-3">prévus</span>{x.late ? <> · <b className="num text-bad">{x.late}</b> <span className="text-ink-3">en retard</span></> : null}</p>
      <p><b className="num text-ink">{x.sent}</b> <span className="text-ink-3">diffusés</span></p>
    </div>
  )
}
