// 🔍 Suivi avancé : on choisit un viseur, une entreprise ou les deux, on lit son camembert,
// et un clic sur une part donne la liste des documents, à copier dans Excel.
import { useId, useMemo, useRef, useState, type ReactNode } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { ArrowLeft, ClipboardCopy, Download } from 'lucide-react'
import { errorMessage } from '../../data'
import { VISA_LABEL, currentVisa, fmtFr, fullRef, lotText, type CprdSheet } from '../../lib/cprd'
import { allRowsOf, anyVisa, copyGrid, daysBetween, inCircuit, pct, refusedBy, docSlice, docStats, dueSoon, partiesOf, statDocs, visaDays, visaSlice, visaStats, type Cell, type DocSlice, type Grid, type Slice, type StatDoc, type VisaSlice } from '../../lib/cprdStats'
import { Button, cx } from '../../components/ui'
import { notice } from '../../components/confirm'

interface Part {
  key: Slice
  label: string
  color: string
  hint: string
}
/** Refusé : rouge rayé, comme sur la barre d'avancement ; le rouge plein est réservé au retard */
const STRIPE = 'stripe'
const Swatch = ({ color }: { color: string }) => <span className={cx('size-2.5 shrink-0 rounded-[3px]', color === STRIPE && 'docbar-ref')} style={color === STRIPE ? undefined : { background: color }} aria-hidden />
const DOC_PARTS: (Part & { key: DocSlice })[] = [
  { key: 'ok', label: 'Visés', color: 'var(--viz-ok)', hint: 'Tous les visas requis sont favorables (ou aucun visa requis)' },
  { key: 'review', label: 'En visa', color: 'var(--viz-wait)', hint: 'Diffusés, il manque au moins un visa' },
  { key: 'refused', label: 'Refusés', color: STRIPE, hint: 'Au moins un REF : indice suivant attendu' },
  { key: 'late', label: 'En retard', color: 'var(--viz-ref)', hint: 'Date prévue dépassée, pas encore diffusés' },
  { key: 'todo', label: 'À diffuser', color: 'var(--viz-planned)', hint: 'Pas encore diffusés, dans les temps' },
]
const VISA_PARTS: (Part & { key: VisaSlice })[] = [
  { key: 'VSO', label: 'VSO', color: 'var(--viz-ok)', hint: 'Visa sans observation' },
  { key: 'VAO', label: 'VAO', color: 'var(--viz-vao)', hint: 'Visa avec observations' },
  { key: 'REF', label: 'Refusés', color: STRIPE, hint: 'REF : indice suivant attendu' },
  { key: 'wait', label: 'En attente', color: 'var(--viz-wait)', hint: 'Diffusés depuis 3 semaines ou moins, visa pas encore rendu' },
  { key: 'old', label: 'En attente > 3 sem.', color: 'var(--viz-old)', hint: 'Diffusés depuis plus de 3 semaines : à relancer, sauf si un autre viseur a déjà refusé' },
]
const LABEL: Record<Slice, string> = { ok: 'Visé', review: 'En visa', refused: 'Refusé', late: 'En retard', todo: 'À diffuser', VSO: 'VSO', VAO: 'VAO', REF: 'REF', wait: 'En attente', old: 'En attente > 3 sem.', soon: 'Pas encore diffusé' }
const TONE: Partial<Record<Slice, string>> = { ok: 'text-good', VSO: 'text-good', VAO: 'text-good', refused: 'text-bad', REF: 'text-bad', late: 'text-bad', old: 'text-warn', review: 'text-plan', wait: 'text-plan' }
/** Ce qui demande une action d'abord */
const ORDER: Slice[] = ['refused', 'late', 'old', 'review', 'wait', 'REF', 'VAO', 'todo', 'VSO', 'ok', 'soon']
const short = (label: string) => label.replace(/\s*\(.*\)$/, '')
const s = (n: number) => (n > 1 ? 's' : '')

/** Anneau : la part cliquée se détache ; les noms et les chiffres sont dans la légende */
function Donut({ parts, size, width, value, sub, active, onPick }: { parts: { key: Slice; n: number; color: string; label: string }[]; size: number; width: number; value: string; sub?: string; active?: Slice | null; onPick?: (k: Slice) => void }) {
  const total = parts.reduce((n, p) => n + p.n, 0)
  const r = (size - width) / 2
  const c = 2 * Math.PI * r
  const shown = parts.filter((p) => p.n > 0)
  const gap = shown.length > 1 ? 2 : 0
  let at = 0
  const stripe = `adv-${useId().replace(/:/g, '')}`
  return (
    <span className="relative inline-grid shrink-0 place-items-center" style={{ width: size, height: size }}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="-rotate-90" aria-hidden>
        <defs>
          <pattern id={stripe} width="5" height="5" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <rect width="5" height="5" fill="color-mix(in srgb, var(--color-bad) 45%, white)" />
            <rect width="3" height="5" fill="var(--color-bad)" />
          </pattern>
        </defs>
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--color-line-2)" strokeWidth={width} />
        {shown.map((p) => {
          const len = (p.n / total) * c
          const off = at
          at += len
          return (
            <circle
              key={p.key}
              cx={size / 2}
              cy={size / 2}
              r={r}
              fill="none"
              stroke={p.color === STRIPE ? `url(#${stripe})` : p.color}
              strokeWidth={width}
              strokeDasharray={`${Math.max(1.5, len - gap)} ${c}`}
              strokeDashoffset={-off}
              className={cx('transition-opacity', onPick && 'cursor-pointer hover:opacity-80', active && active !== p.key && 'opacity-25')}
              onClick={onPick ? () => onPick(p.key) : undefined}
            >
              <title>{`${p.label} : ${p.n} (${pct(p.n, total)} %)`}</title>
            </circle>
          )
        })}
      </svg>
      <span className="pointer-events-none absolute inset-0 grid place-content-center text-center leading-none">
        <b className="num text-ink" style={{ fontSize: size * 0.2 }}>
          {value}
        </b>
        {sub && <span className="mt-1 text-[0.6875rem] text-ink-3">{sub}</span>}
      </span>
    </span>
  )
}

/** Petit camembert cliquable : un viseur ou une entreprise */
function Mini({ title, name, parts, value, sub, onClick }: { title: string; name: string; parts: { key: Slice; n: number; color: string; label: string }[]; value: string; sub: string; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} title={`${name} : voir son suivi`} className="adv-mini flex min-w-0 items-center gap-2.5 rounded-[8px] border border-line-2 bg-sheet px-2.5 py-2 text-left hover:border-plan">
      <Donut parts={parts} size={56} width={9} value={value} />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[0.8438rem] font-semibold">{title}</span>
        <span className="block text-[0.7188rem] leading-snug text-ink-3">{sub}</span>
      </span>
    </button>
  )
}

export default function CprdAdvanced({ sheets, today, project, mine }: { sheets: CprdSheet[]; today: string; project: string; /** Filtre « Moi » : seulement les entreprises dont on est responsable */ mine: boolean }) {
  const [params, setParams] = useSearchParams()
  const parties = useMemo(() => partiesOf(sheets), [sheets])
  // Le choix est dans l'adresse : « Retour » revient au choix d'avant, et le lien se partage dans l'équipe
  const party = parties.find((p) => p.key === params.get('viseur')) ?? null
  const company = sheets.find((x) => x.id === params.get('ent')) ?? null
  // La part choisie ne vaut que pour ce viseur et cette entreprise (« Retour » change les filtres sans passer par go)
  const scope = `${party?.key ?? ''}|${company?.id ?? ''}`
  const [picked, setPicked] = useState<{ scope: string; key: Slice } | null>(null)
  const pick = picked?.scope === scope ? picked.key : null
  const setPick = (key: Slice | null) => setPicked(key && { scope, key })
  const [all, setAll] = useState(false)
  const [allCo, setAllCo] = useState(false)
  const [copied, setCopied] = useState(false)
  const go = (next: { viseur?: string | null; ent?: string | null }) => {
    setPick(null)
    setAll(false)
    setParams((p) => {
      for (const [k, v] of Object.entries(next)) if (v) p.set(k, v)
        else p.delete(k)
      return p
    })
  }
  const listRef = useRef<HTMLElement>(null)
  const toggle = (k: Slice) => {
    setPick(pick === k ? null : k)
    setAll(false)
    // La liste des documents vient à l'écran
    if (pick !== k) requestAnimationFrame(() => listRef.current?.scrollIntoView({ behavior: 'smooth', block: window.matchMedia('(max-width: 639px)').matches ? 'start' : 'nearest' }))
  }

  const everything = useMemo(() => statDocs(sheets), [sheets])
  const docs = useMemo(() => (company ? everything.filter((d) => d.sheet.id === company.id) : everything), [everything, company])
  const sliceOf = (d: StatDoc): Slice | null => (party ? visaSlice(d, party.key, today) : docSlice(d, today))
  const dst = docStats(docs, today)
  const history = useMemo(() => allRowsOf(company ? [company] : sheets), [sheets, company])
  const vst = party ? visaStats(docs, party.key, today, history) : null
  const noVisa = !anyVisa(docs)
  const parts = party ? VISA_PARTS.map((p) => ({ ...p, n: vst!.n[p.key] })) : DOC_PARTS.map((p) => ({ ...p, n: dst.n[p.key] }))
  const total = parts.reduce((n, p) => n + p.n, 0)

  const list = docs
    .map((d) => ({ d, k: sliceOf(d) }))
    .filter((x): x is { d: StatDoc; k: Slice } => !!x.k && (pick ? x.k === pick : x.k !== 'soon'))
    .sort((a, b) => ORDER.indexOf(a.k) - ORDER.indexOf(b.k) || (a.d.row.sent ?? a.d.row.planned ?? '9').localeCompare(b.d.row.sent ?? b.d.row.planned ?? '9'))
  const waiting = (d: StatDoc, k: Slice) => (k === 'wait' || k === 'old' ? daysBetween(d.row.sent!, today) : null)
  const lateBy = (d: StatDoc, k: Slice) => (k === 'late' ? daysBetween(d.row.planned!, today) : null)
  const given = (k: Slice) => k === 'VSO' || k === 'VAO' || k === 'REF'
  /** Visa d'un intervenant dans le tableau des documents */
  const visaText = (d: StatDoc, key: string, long: boolean) => currentVisa(d.row, key) || (!inCircuit(d, key) ? (long ? 'Hors circuit' : '–') : d.row.sent ? (long ? 'En attente' : '…') : '')
  const noOf = (d: StatDoc) => (d.sheet.codes ? fullRef(d.row, d.sheet.codes) : d.row.ref)

  const date = (iso: string | null | undefined): Cell => (iso ? { date: iso } : null)
  const grid = (): Grid => {
    const cols = company ? company.parties : parties
    return party
      ? {
          head: ['Entreprise', 'Lot', 'N°', 'Indice', 'Désignation', 'Type', 'Diffusé le', `Visa ${party.key}`, 'Rendu le', 'Attente (j)', 'Délai de visa (j)', 'Refusé par'],
          rows: list.map(({ d, k }) => [d.sheet.company_name, d.sheet.lot_name ? lotText(d.sheet.lot_name) : '', noOf(d), d.row.indice, d.row.title, d.row.kind, date(d.row.sent), LABEL[k], given(k) ? date(d.row.visas[party.key]?.d) : null, waiting(d, k), visaDays(d, party.key), refusedBy(d, party.key).join(', ')]),
        }
      : {
          head: ['Entreprise', 'Lot', 'N°', 'Indice', 'Désignation', 'Type', 'Prévu le', 'Diffusé le', 'État', 'Retard (j)', ...cols.map((p) => p.key)],
          rows: list.map(({ d, k }) => [d.sheet.company_name, d.sheet.lot_name ? lotText(d.sheet.lot_name) : '', noOf(d), d.row.indice, d.row.title, d.row.kind, date(d.row.planned), date(d.row.sent), LABEL[k], lateBy(d, k), ...cols.map((p) => visaText(d, p.key, true))]),
        }
  }
  const whole = mine ? 'Mes entreprises' : 'Tout le projet'
  const who = [party && short(party.label), company?.company_name ?? (party && mine && 'mes entreprises')].filter(Boolean).join(' · ') || whole
  const what = pick ? (pick === 'soon' ? 'À venir' : parts.find((p) => p.key === pick)?.label) : null
  const heading = [who, what].filter(Boolean).join(' · ')

  const facts: ReactNode[] = []
  if (party && vst) {
    if (vst.asked && !vst.given) facts.push(<><b className="num text-ink">{vst.asked}</b> document{s(vst.asked)} à viser · aucun visa saisi à ce jour</>)
    else if (vst.asked) facts.push(<><b className="num text-ink">{vst.given}</b> visa{s(vst.given)} rendu{s(vst.given)} sur <b className="num text-ink">{vst.asked}</b> demandé{s(vst.asked)}</>)
    if (vst.longest) facts.push(<>⏳ Plus longue attente : <b className={cx('num', vst.n.old ? 'text-warn' : 'text-ink')}>{vst.longest} j</b></>)
    if (vst.moot) facts.push(<>✗ Dans l’attente, <b className="num text-ink">{vst.moot}</b> déjà refusé{s(vst.moot)} par un autre viseur</>)
    if (vst.avg != null) facts.push(<>⏱️ Délai moyen : <b className="num text-ink">{vst.avg} j</b> <span className="text-ink-3">(sur {vst.dated} visa{s(vst.dated)}, tous indices)</span></>)
  } else {
    const soon = dueSoon(docs, today).length
    facts.push(<><b className="num text-ink">{dst.sent}</b> diffusé{s(dst.sent)} sur <b className="num text-ink">{dst.total}</b> ({pct(dst.sent, dst.total)} %)</>)
    const worst = Math.max(0, ...docs.map((d) => lateBy(d, docSlice(d, today)) ?? 0))
    if (worst) facts.push(<>⏰ Plus gros retard : <b className="num text-bad">{worst} j</b></>)
    if (soon) facts.push(<>📅 <b className="num text-ink">{soon}</b> prévu{s(soon)} sous 7 jours</>)
  }

  const visaMini = (key: string, ds: StatDoc[]) => {
    const v = visaStats(ds, key, today)
    const wait = v.n.wait + v.n.old
    return { v, parts: VISA_PARTS.map((p) => ({ ...p, n: v.n[p.key] })), value: !v.asked ? '—' : v.given ? `${pct(v.given, v.asked)}%` : String(v.asked), sub: v.asked && !v.given ? `à viser · aucun visa saisi` : v.asked ? `${v.given} rendu${s(v.given)} sur ${v.asked}${wait ? ` · ${wait} en attente` : ''}` : v.n.soon ? `${v.n.soon} à venir` : 'rien à viser' }
  }
  const byParty = !party && (company ? company.parties : parties).map((p) => ({ p, ...visaMini(p.key, docs) }))
  const byCompany = !company
    ? sheets
        .map((x) => {
          const ds = everything.filter((d) => d.sheet.id === x.id)
          if (party) {
            const m = visaMini(party.key, ds)
            return { x, ...m, rank: m.v.n.old * 1000 + m.v.n.wait, any: m.v.asked + m.v.n.soon }
          }
          const t = docStats(ds, today)
          const bits = [t.n.late && `${t.n.late} en retard`, t.n.refused && `${t.n.refused} refusé${s(t.n.refused)}`].filter(Boolean)
          return { x, parts: DOC_PARTS.map((p) => ({ ...p, n: t.n[p.key] })), value: t.total ? `${pct(noVisa ? t.sent : t.n.ok, t.total)}%` : '—', sub: t.total ? `${t.sent} diffusé${s(t.sent)} sur ${t.total}${bits.length ? ` · ${bits.join(' · ')}` : ''}` : 'aucun document', rank: t.n.late * 1000 + t.n.refused * 1000 + t.n.review, any: t.total }
        })
        .sort((a, b) => b.rank - a.rank || b.any - a.any)
    : null

  const copy = async () => {
    try {
      await copyGrid(grid())
      setCopied(true)
      window.setTimeout(() => setCopied(false), 3500)
    } catch (e) {
      notice(errorMessage(e))
    }
  }
  const save = async () => {
    try {
      const { exportGrid } = await import('../../lib/cprdExport')
      await exportGrid(grid(), `Suivi CPRD : ${project}`, `${heading} · ${list.length} document${s(list.length)} · au ${fmtFr(today)}`, `Suivi ${project} - ${heading}.xlsx`)
    } catch (e) {
      notice(errorMessage(e))
    }
  }

  const chip = (on: boolean, label: ReactNode, run: () => void, key: string, title?: string) => (
    <button key={key} type="button" aria-pressed={on} title={title} className={cx('cprd-chip', on && 'is-on font-semibold')} onClick={run}>
      {label}
    </button>
  )
  const rows = all ? list : list.slice(0, 10)

  return (
    <div className="grid gap-3">
      <section className="panel grid gap-1.5 px-3 py-2" aria-label="Filtres du suivi">
        <div className="adv-filter" role="group" aria-label="Viseur">
          <span>👁️ Viseur</span>
          <div>
            {chip(!party, 'Tous', () => go({ viseur: null }), 'all')}
            {parties.map((p) => chip(party?.key === p.key, <><b>{p.key}</b> <span className="max-sm:hidden">{short(p.label)}</span></>, () => go({ viseur: party?.key === p.key ? null : p.key }), p.key, p.label))}
          </div>
        </div>
        <div className="adv-filter" role="group" aria-label="Entreprise">
          <span>🏢 Entreprise</span>
          <div>
            {chip(!company, 'Toutes', () => go({ ent: null }), 'all')}
            {(allCo ? sheets : sheets.filter((x, i) => i < 8 || x.id === company?.id)).map((x) => chip(company?.id === x.id, x.company_name, () => go({ ent: company?.id === x.id ? null : x.id }), x.id, x.lot_name ? lotText(x.lot_name) : undefined))}
            {sheets.length > 8 && !allCo && (
              <button type="button" className="px-1 text-[0.75rem] font-semibold text-plan hover:underline" onClick={() => setAllCo(true)}>
                Tout voir ({sheets.length})
              </button>
            )}
          </div>
        </div>
      </section>

      <div className={cx('grid items-start gap-3', (byParty || byCompany) && 'lg:grid-cols-[minmax(0,27rem)_minmax(0,1fr)]')}>
        <section className="panel grid grid-cols-[minmax(0,1fr)] gap-3 p-3 sm:p-4" aria-labelledby="adv-main">
          <div className="flex items-start justify-between gap-2">
            <h2 id="adv-main" className="min-w-0 font-title text-[1.25rem] leading-tight font-bold">
              {who}
              <span className="block font-sans text-[0.75rem] font-normal text-ink-3">{party ? 'Ses visas, sur les documents diffusés' : 'Avancement des documents'}</span>
            </h2>
            {(party || company) && (
              <button type="button" className="inline-flex shrink-0 items-center gap-1 text-[0.75rem] font-semibold text-plan hover:underline" onClick={() => go({ viseur: null, ent: null })}>
                <ArrowLeft size={13} /> {whole}
              </button>
            )}
          </div>
          <div className="flex flex-wrap items-center justify-center gap-x-5 gap-y-3 sm:flex-nowrap sm:justify-start">
            <Donut parts={parts} size={156} width={24} value={!total ? '—' : party ? (vst!.given ? `${pct(vst!.given, vst!.asked)} %` : String(vst!.asked)) : `${pct(noVisa ? dst.sent : dst.n.ok, dst.total)} %`} sub={!total ? undefined : party ? (vst!.given ? 'rendus' : 'à viser') : noVisa ? 'diffusés' : 'visés'} active={pick} onPick={toggle} />
            <ul className="grid w-full min-w-0 flex-1 gap-0.5 sm:max-w-[24rem]">
              {parts.map((p) => (
                <li key={p.key}>
                  <button type="button" title={p.hint} disabled={!p.n} aria-pressed={pick === p.key} onClick={() => toggle(p.key)} className={cx('flex w-full items-center gap-2 rounded-[6px] px-1.5 py-1 text-left text-[0.8438rem]', pick === p.key ? 'bg-plan-soft font-semibold' : 'enabled:hover:bg-paper', !p.n && 'opacity-45')}>
                    <Swatch color={p.color} />
                    <span className="min-w-0 flex-1 truncate">{p.label}</span>
                    <b className="num">{p.n}</b>
                    <span className="num w-9 text-right text-[0.75rem] text-ink-3">{pct(p.n, total)} %</span>
                  </button>
                </li>
              ))}
              {party && vst!.n.soon > 0 && (
                <li className="mt-0.5 border-t border-line-2 pt-0.5">
                  <button type="button" title="Documents pas encore diffusés : il devra les viser ensuite. Ils ne comptent pas dans son pourcentage." aria-pressed={pick === 'soon'} onClick={() => toggle('soon')} className={cx('flex w-full items-center gap-2 rounded-[6px] px-1.5 py-1 text-left text-[0.8125rem] text-ink-3', pick === 'soon' ? 'bg-plan-soft font-semibold' : 'hover:bg-paper')}>
                    <span className="size-2.5 shrink-0 rounded-[3px] border border-dashed border-ink-3" aria-hidden />
                    <span className="flex-1">À venir</span>
                    <b className="num">{vst!.n.soon}</b>
                    <span className="w-9" />
                  </button>
                </li>
              )}
            </ul>
          </div>
          <p className="flex flex-wrap gap-x-4 gap-y-0.5 border-t border-line-2 pt-2 text-[0.8125rem] text-ink-2">
            {facts.map((f, i) => (
              <span key={i}>{f}</span>
            ))}
          </p>
        </section>

        {(byParty || byCompany) && (
          <div className="grid min-w-0 gap-3">
            {byParty && (
              <section className="grid gap-1.5" aria-labelledby="adv-party">
                <h3 id="adv-party" className="text-[0.875rem] font-semibold">
                  👁️ Par viseur <span className="text-[0.75rem] font-normal text-ink-3">· {noVisa ? 'documents à viser' : '% de visas rendus'}</span>
                </h3>
                <p className="flex flex-wrap gap-x-3 gap-y-0.5 text-[0.6875rem] text-ink-3">
                  {VISA_PARTS.map((p) => (
                    <span key={p.key} className="inline-flex items-center gap-1">
                      <Swatch color={p.color} /> {p.label}
                    </span>
                  ))}
                </p>
                <div className="adv-minis">
                  {byParty.map((x) => (
                    <Mini key={x.p.key} title={`${x.p.key} · ${short(x.p.label)}`} name={x.p.label} parts={x.parts} value={x.value} sub={x.sub} onClick={() => go({ viseur: x.p.key })} />
                  ))}
                </div>
              </section>
            )}
            {byCompany && (
              <section className="grid gap-1.5" aria-labelledby="adv-co">
                <h3 id="adv-co" className="text-[0.875rem] font-semibold">
                  🏢 Par entreprise <span className="text-[0.75rem] font-normal text-ink-3">· {party ? (vst!.given ? `% de visas rendus par ${party.key}` : `documents à viser par ${party.key}`) : noVisa ? '% de documents diffusés' : '% de documents visés'}</span>
                </h3>
                <div className="adv-minis">
                  {(allCo ? byCompany : byCompany.slice(0, 8)).map((x) => (
                    <Mini key={x.x.id} title={x.x.company_name} name={x.x.company_name} parts={x.parts} value={x.value} sub={x.sub} onClick={() => go({ ent: x.x.id })} />
                  ))}
                </div>
              </section>
            )}
          </div>
        )}
      </div>

      <section ref={listRef} className="panel min-w-0 scroll-mt-24 overflow-hidden" aria-labelledby="adv-list">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 border-b border-line-2 px-3 py-2">
          <h3 id="adv-list" className="w-full min-w-0 text-[0.9375rem] font-semibold sm:w-auto sm:flex-1">
            📄 {list.length} document{s(list.length)} <span className="font-normal text-ink-3">· {heading}</span>
          </h3>
          {pick && (
            <button type="button" className="text-[0.75rem] font-semibold text-plan hover:underline" onClick={() => setPick(null)}>
              ✕ Toutes les parts
            </button>
          )}
          <span className="flex gap-1.5">
            <Button size="sm" variant="primary" disabled={!list.length} icon={<ClipboardCopy size={14} />} onClick={() => void copy()} title="Copie la liste entière : collez-la dans Excel avec Ctrl + V">
              {copied ? '✓ Copié, collez dans Excel' : 'Copier pour Excel'}
            </Button>
            <Button size="sm" disabled={!list.length} icon={<Download size={14} />} onClick={() => void save()} title="Télécharger la liste en fichier Excel">
              Excel
            </Button>
          </span>
        </div>
        {!list.length ? (
          <p className="px-3 py-4 text-center text-[0.875rem] text-ink-3">{party && !pick && vst!.n.soon ? 'Rien à viser pour l’instant : ses documents ne sont pas encore diffusés.' : 'Aucun document ici.'}</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="adv-table w-full text-[0.8125rem]">
              <thead>
                <tr>
                  {!company && <th className="max-sm:hidden">Entreprise</th>}
                  <th>N°</th>
                  <th>{party ? `Visa ${party.key}` : 'État'}</th>
                  <th className="max-sm:hidden">Ind.</th>
                  <th>Désignation</th>
                  {!party && <th>Prévu le</th>}
                  <th>Diffusé le</th>
                  {party ? (
                    <>
                      <th>Rendu le</th>
                      <th className="text-right" title="Jours d’attente depuis la diffusion">Attente</th>
                      <th className="text-right" title="Jours entre la diffusion et le visa">Délai</th>
                      <th>Refusé par</th>
                    </>
                  ) : (
                    (company ? company.parties : parties).map((p) => (
                      <th key={p.key} title={p.label} className="text-center">
                        {p.key}
                      </th>
                    ))
                  )}
                </tr>
              </thead>
              <tbody>
                {rows.map(({ d, k }) => {
                  const w = waiting(d, k)
                  return (
                    <tr key={d.id}>
                      {!company && <td className="max-w-[9rem] truncate text-ink-2 max-sm:hidden">{d.sheet.company_name}</td>}
                      <td className="num whitespace-nowrap">
                        <Link to={`/cprd/s/${d.sheet.id}?doc=${d.row.id}`} className="font-semibold hover:text-plan hover:underline" title="Ouvrir le document">
                          {noOf(d) || 'Sans N°'}
                        </Link>
                        {!company && <span className="block max-w-[11rem] truncate text-[0.7188rem] text-ink-3 sm:hidden">{d.sheet.company_name}</span>}
                      </td>
                      <td className={cx('font-semibold whitespace-nowrap', TONE[k] ?? 'text-ink-3')}>
                        {LABEL[k]}
                        {k === 'late' && <span className="num font-normal"> +{lateBy(d, k)} j</span>}
                      </td>
                      <td className="max-sm:hidden">{d.row.indice}</td>
                      <td className="max-w-[24rem] min-w-[11rem] truncate" title={d.row.title}>
                        {d.row.title}
                      </td>
                      {!party && <td className={cx('num whitespace-nowrap', k === 'late' && 'font-semibold text-bad')}>{d.row.planned ? fmtFr(d.row.planned) : ''}</td>}
                      <td className="num whitespace-nowrap">{d.row.sent ? fmtFr(d.row.sent) : <span className="text-ink-3">—</span>}</td>
                      {party ? (
                        <>
                          <td className="num whitespace-nowrap">{given(k) && d.row.visas[party.key]?.d ? fmtFr(d.row.visas[party.key].d!) : ''}</td>
                          <td className={cx('num text-right', k === 'old' && 'font-semibold text-warn')}>{w != null ? `${w} j` : ''}</td>
                          <td className="num text-right">{visaDays(d, party.key) != null ? `${visaDays(d, party.key)} j` : ''}</td>
                          <td className="font-semibold text-bad">{refusedBy(d, party.key).join(', ')}</td>
                        </>
                      ) : (
                        (company ? company.parties : parties).map((p) => {
                          const v = currentVisa(d.row, p.key)
                          return (
                            <td key={p.key} title={v ? VISA_LABEL[v] : undefined} className={cx('text-center text-[0.75rem] font-semibold', v === 'REF' ? 'text-bad' : v === 'SO' || !v ? 'text-ink-3' : 'text-good')}>
                              {visaText(d, p.key, false)}
                            </td>
                          )
                        })
                      )}
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
        {list.length > 10 && (
          <button type="button" className="w-full border-t border-line-2 px-3 py-1.5 text-left text-[0.8125rem] font-semibold text-plan hover:bg-paper" onClick={() => setAll(!all)}>
            {all ? 'Réduire' : `Tout voir (${list.length})`}
          </button>
        )}
      </section>
    </div>
  )
}
