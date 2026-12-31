// Filtres du CPRD : période (modifiés, prévus, diffusés), étiquettes de type, état choisi dans les indicateurs.
// Une seule ligne compacte au-dessus de la grille ; l'affichage (colonnes, largeurs) dans un petit menu.
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { CalendarDays, Check, ChevronDown, History, SlidersHorizontal, X } from 'lucide-react'
import { DOC_KINDS, extraListFields, type CprdCode, type CprdCodes, beyondLimit, canonKind, dayOf, docState, inPeriod, isDoc, kindKey, type CprdParty, type CprdRow, type DateField, type Period } from '../../lib/cprd'
import { cx } from '../../components/ui'

export type StateFilter = 'sent' | 'ok' | 'late' | 'beyond' | 'refused'

export interface CprdFilter {
  /** Types retenus (kindKey) ; '' : sans type */
  kinds: string[]
  date: { field: DateField; period: Period } | null
  state: StateFilter | null
  /** Lot et niveau de la codification ('' : sans code) */
  lot?: string | null
  level?: string | null
  /** Champs « liste » ajoutés à la codification (Bat…) : clé du champ → code ('' : sans code) */
  extra?: Record<string, string>
  /** Seulement les n° en double (repérés par la page) */
  dup?: boolean
}

export const NO_FILTER: CprdFilter = { kinds: [], date: null, state: null, lot: null, level: null }

export const isFiltered = (f: CprdFilter) => f.kinds.length > 0 || !!f.dup || !!f.date || !!f.state || f.lot != null || f.level != null || Object.keys(f.extra ?? {}).length > 0

export function matchRow(r: CprdRow, f: CprdFilter, parties: CprdParty[], visaWeeks: number, today: string): boolean {
  if (!isDoc(r)) return false
  if (f.kinds.length && !f.kinds.includes(kindKey(r.kind))) return false
  if (f.lot != null && (r.lot ?? '') !== f.lot) return false
  if (f.level != null && (r.level ?? '') !== f.level) return false
  for (const [k, v] of Object.entries(f.extra ?? {})) if ((r.extra?.[k] ?? '') !== v) return false
  if (f.date && !inPeriod(dayOf(r[f.date.field]), f.date.period, today)) return false
  if (f.state) {
    if (f.state === 'sent') return !!r.sent
    if (f.state === 'beyond') return beyondLimit(r, visaWeeks)
    return docState(r, parties, today).state === f.state
  }
  return true
}

/** Types présents dans le CPRD, du plus employé au moins employé ; « Sans type » à part */
export function kindCounts(rows: CprdRow[]): { kinds: { key: string; label: string; n: number }[]; untyped: number } {
  const m = new Map<string, { key: string; label: string; n: number }>()
  let untyped = 0
  for (const r of rows) {
    if (!isDoc(r)) continue
    const key = kindKey(r.kind)
    if (!key) {
      untyped++
      continue
    }
    const cur = m.get(key)
    if (cur) cur.n++
    else m.set(key, { key, label: DOC_KINDS.find((d) => kindKey(d) === key) ?? canonKind(r.kind, []), n: 1 })
  }
  return { kinds: [...m.values()].sort((a, b) => b.n - a.n || a.label.localeCompare(b.label, 'fr')), untyped }
}

// [période, texte de la liste, texte court affiché sur le bouton]
const PERIODS: { field: DateField; label: string; options: [Period, string, string][] }[] = [
  {
    field: 'mod',
    label: 'Modifiés',
    options: [
      ['today', 'Modifiés aujourd’hui', 'Modifiés aujourd’hui'],
      ['last7', 'Modifiés ces 7 derniers jours', 'Modifiés 7 j'],
      ['last30', 'Modifiés ces 30 derniers jours', 'Modifiés 30 j'],
    ],
  },
  {
    field: 'planned',
    label: 'Prévus',
    options: [
      ['today', 'Prévus aujourd’hui', 'Prévus aujourd’hui'],
      ['next7', 'Prévus dans les 7 prochains jours', 'Prévus d’ici 7 j'],
      ['last7', 'Prévus ces 7 derniers jours', 'Prévus 7 j passés'],
      ['last30', 'Prévus ces 30 derniers jours', 'Prévus 30 j passés'],
    ],
  },
  {
    field: 'sent',
    label: 'Diffusés',
    options: [
      ['today', 'Diffusés aujourd’hui', 'Diffusés aujourd’hui'],
      ['last7', 'Diffusés ces 7 derniers jours', 'Diffusés 7 j'],
      ['last30', 'Diffusés ces 30 derniers jours', 'Diffusés 30 j'],
    ],
  },
]

export function FilterBar({
  rows,
  filter,
  onFilter,
  menu,
  history,
  codes,
}: {
  rows: CprdRow[]
  filter: CprdFilter
  onFilter: (f: CprdFilter) => void
  menu: ReactNode
  /** Anciens indices : affichés grisés sous leur document, ou masqués */
  history?: { on: boolean; count: number; onToggle: () => void } | null
  /** Codification du projet : filtres Lot et Niveau */
  codes?: CprdCodes
}) {
  const { kinds, untyped } = kindCounts(rows)
  const toggleKind = (key: string) => onFilter({ ...filter, kinds: filter.kinds.includes(key) ? filter.kinds.filter((k) => k !== key) : [...filter.kinds, key] })
  const dateValue = filter.date ? `${filter.date.field}:${filter.date.period}` : ''
  const dateLabel = (filter.date && PERIODS.find((g) => g.field === filter.date!.field)?.options.find(([p]) => p === filter.date!.period)?.[2]) || 'Période'

  return (
    <div className="flex items-center gap-1.5">
      <label className={cx('cprd-chip relative shrink-0 pr-1.5', filter.date && 'is-on')}>
        <CalendarDays size={13} aria-hidden />
        {dateLabel}
        <ChevronDown size={13} aria-hidden className="opacity-60" />
        <select
          aria-label="Filtrer par période"
          className="absolute inset-0 w-full cursor-pointer opacity-0"
          value={dateValue}
          onChange={(e) => {
            const [field, period] = e.target.value.split(':') as [DateField, Period]
            onFilter({ ...filter, date: e.target.value ? { field, period } : null })
          }}
        >
          <option value="">Période</option>
          {PERIODS.map((g) => (
            <optgroup key={g.field} label={g.label}>
              {g.options.map(([p, label]) => (
                <option key={p} value={`${g.field}:${p}`}>
                  {label}
                </option>
              ))}
            </optgroup>
          ))}
        </select>
      </label>

      <CodeFilter label={labelOf(codes, 'lot', 'Lot')} icon="🏗️" field="lot" rows={rows} codes={codes?.lots ?? []} filter={filter} onFilter={onFilter} />
      <CodeFilter label={labelOf(codes, 'level', 'Niveau')} icon="🪜" field="level" rows={rows} codes={codes?.levels ?? []} filter={filter} onFilter={onFilter} />
      {(codes ? extraListFields(codes) : []).map((f) => (
        <CodeFilter key={f.key} label={f.label} icon="📋" field={f.key} rows={rows} codes={f.codes ?? []} filter={filter} onFilter={onFilter} />
      ))}
      <div className="cprd-chips min-w-0 flex-1" role="group" aria-label="Filtrer par type">
        {kinds.length === 0 ? (
          <span className="truncate text-[0.75rem] text-ink-3">Donnez un type aux documents (Plan, Note de calcul…) pour les filtrer</span>
        ) : (
          <>
            {kinds.map((k) => (
              <button key={k.key} type="button" aria-pressed={filter.kinds.includes(k.key)} className={cx('cprd-chip', filter.kinds.includes(k.key) && 'is-on')} onClick={() => toggleKind(k.key)}>
                {filter.kinds.includes(k.key) && <Check size={12} strokeWidth={3} aria-hidden />}
                {k.label}
                <span className="cprd-chip-n">{k.n}</span>
              </button>
            ))}
            {untyped > 0 && (
              <button type="button" aria-pressed={filter.kinds.includes('')} className={cx('cprd-chip is-muted', filter.kinds.includes('') && 'is-on')} onClick={() => toggleKind('')}>
                Sans type <span className="cprd-chip-n">{untyped}</span>
              </button>
            )}
          </>
        )}
      </div>

      {history && (
        <button
          type="button"
          aria-pressed={history.on}
          aria-label={`Anciens indices (${history.count})`}
          className={cx('cprd-chip shrink-0 px-2', history.on && 'is-on')}
          title={history.on ? 'Masquer les anciens indices' : `Afficher les ${history.count} ancien${history.count > 1 ? 's' : ''} indice${history.count > 1 ? 's' : ''}, grisés sous leur document`}
          onClick={history.onToggle}
        >
          <History size={13} aria-hidden />
          <span className="max-sm:hidden">Anciens indices</span>
          <span className="cprd-chip-n">{history.count}</span>
        </button>
      )}
      {menu}
    </div>
  )
}

/** Résultat d'un filtre, sous la barre : « 2 documents sur 6 · Effacer les filtres » */
export function FilterResult({ shown, total, onClear }: { shown: number; total: number; onClear: () => void }) {
  return (
    <p className="-my-1 flex flex-wrap items-center gap-x-2 text-[0.8125rem] text-ink-2" role="status">
      <span>
        {shown === 0 ? (
          <>Aucun document sur {total} ne correspond</>
        ) : (
          <>
            <b className="num font-semibold text-ink">{shown}</b> document{shown > 1 ? 's' : ''} sur {total}
          </>
        )}
      </span>
      <button type="button" className="inline-flex h-6 items-center gap-0.5 rounded-full px-1.5 font-medium text-plan hover:bg-plan-soft" onClick={onClear}>
        <X size={13} strokeWidth={2.6} aria-hidden /> Effacer les filtres
      </button>
    </p>
  )
}

/** Petit menu d'affichage : colonnes facultatives, largeurs d'origine, aide au clavier */
export function ViewMenu({
  cols,
  onToggle,
  customWidths,
  onResetWidths,
}: {
  cols: { visas: boolean; planning: boolean }
  onToggle: (key: 'visas' | 'planning') => void
  customWidths: boolean
  onResetWidths: () => void
}) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const down = (e: PointerEvent) => !ref.current?.contains(e.target as Node) && setOpen(false)
    const key = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false)
    document.addEventListener('pointerdown', down)
    document.addEventListener('keydown', key)
    return () => {
      document.removeEventListener('pointerdown', down)
      document.removeEventListener('keydown', key)
    }
  }, [open])
  return (
    <div ref={ref} className="relative shrink-0">
      <button type="button" aria-label="Affichage de la grille" title="Affichage : colonnes, largeurs" aria-expanded={open} className={cx('cprd-chip px-1.5', open && 'is-on')} onClick={() => setOpen((o) => !o)}>
        <SlidersHorizontal size={14} aria-hidden />
      </button>
      {open && (
        <div role="menu" className="absolute right-0 z-40 mt-1 w-60 rounded-[8px] border border-line bg-sheet p-1.5 text-[0.8125rem] shadow-xl">
          <p className="px-1.5 pt-0.5 pb-1 text-[0.6875rem] font-semibold text-ink-3">Colonnes</p>
          {(
            [
              ['visas', 'Visas des intervenants'],
              ['planning', 'Rétroplanning'],
            ] as const
          ).map(([key, label]) => (
            <button key={key} type="button" role="menuitemcheckbox" aria-checked={cols[key]} className="flex w-full items-center gap-2 rounded-[5px] px-1.5 py-1.5 text-left hover:bg-paper" onClick={() => onToggle(key)}>
              <span className={cx('grid size-4 place-items-center rounded-[4px] border', cols[key] ? 'border-plan bg-plan text-white' : 'border-line')}>{cols[key] && <Check size={11} strokeWidth={3} />}</span>
              {label}
            </button>
          ))}
          {customWidths && (
            <button
              type="button"
              role="menuitem"
              className="mt-1 w-full rounded-[5px] px-1.5 py-1.5 text-left text-plan hover:bg-paper"
              onClick={() => {
                onResetWidths()
                setOpen(false)
              }}
            >
              Largeurs d’origine
            </button>
          )}
          <p className="mt-1 border-t border-line-2 px-1.5 pt-1.5 text-[0.7188rem] leading-snug text-ink-3">
            Glissez le trait d’un en-tête pour régler la largeur.
            <span className="max-sm:hidden"> Collez depuis Excel (Ctrl+V), Entrée pour modifier une case, clic droit pour insérer ou supprimer une ligne.</span>
          </p>
        </div>
      )}
    </div>
  )
}

/** Filtre Lot ou Niveau : une liste déroulante compacte, affichée dès que les documents portent au moins deux codes différents */
const labelOf = (codes: CprdCodes | undefined, key: string, fallback: string) => codes?.fields.find((f) => f.key === key)?.label || fallback

/** Filtre sur un champ « liste » : lot, niveau, ou champ ajouté (Bat…) */
function CodeFilter({ label, icon, field, rows, codes, filter, onFilter }: { label: string; icon: string; field: string; rows: CprdRow[]; codes: CprdCode[]; filter: CprdFilter; onFilter: (f: CprdFilter) => void }) {
  const builtin = field === 'lot' || field === 'level'
  const valueOf = (r: CprdRow) => (field === 'lot' ? r.lot : field === 'level' ? r.level : r.extra?.[field]) ?? ''
  const counts = new Map<string, number>()
  for (const r of rows) if (isDoc(r)) counts.set(valueOf(r), (counts.get(valueOf(r)) ?? 0) + 1)
  const current = builtin ? filter[field as 'lot' | 'level'] : filter.extra?.[field]
  const set = (v: string | null) => {
    if (builtin) return onFilter({ ...filter, [field]: v })
    const extra = { ...(filter.extra ?? {}) }
    if (v === null) delete extra[field]
    else extra[field] = v
    onFilter({ ...filter, extra })
  }
  const used = [...counts.keys()].filter(Boolean)
  if (used.length + (counts.has('') ? 1 : 0) < 2 && current == null) return null
  // Ordre de la codification, puis les codes hors liste
  const order = [...codes.map((c) => c.code).filter((c) => counts.has(c)), ...used.filter((c) => !codes.some((x) => x.code === c)).sort()]
  const value = current ?? null
  return (
    <label className={cx('cprd-chip relative shrink-0 pr-1.5', value != null && 'is-on')}>
      <span aria-hidden>{icon}</span>
      {value == null ? label : value || `Sans ${label.toLowerCase()}`}
      <ChevronDown size={13} aria-hidden className="opacity-60" />
      <select
        aria-label={`Filtrer par ${label.toLowerCase()}`}
        className="absolute inset-0 w-full cursor-pointer opacity-0"
        value={value == null ? '*' : value}
        onChange={(e) => set(e.target.value === '*' ? null : e.target.value)}
      >
        <option value="*">Tous ({label})</option>
        {order.map((c) => (
          <option key={c} value={c}>
            {c}
            {codes.find((x) => x.code === c)?.label ? ` · ${codes.find((x) => x.code === c)!.label}` : ''} ({counts.get(c)})
          </option>
        ))}
        {counts.has('') && <option value="">Sans {label.toLowerCase()} ({counts.get('')})</option>}
      </select>
    </label>
  )
}
