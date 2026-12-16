// Grille du CPRD, façon Excel : react-datasheet-grid (MIT, nick-keller), avec copier-coller depuis Excel,
// sélection à la souris, poignée de recopie, ajout et suppression de lignes au clic droit.
import { memo, useLayoutEffect, useMemo, useRef } from 'react'
import {
  DataSheetGrid,
  createAddRowsComponent,
  createContextMenuComponent,
  createTextColumn,
  keyColumn,
  type CellProps,
  type Column,
  type AddRowsComponentProps,
  type ContextMenuComponentProps,
  type ContextMenuItem,
} from 'react-datasheet-grid'
import 'react-datasheet-grid/dist/style.css'
import { Check, MessageSquareText, RotateCcw } from 'lucide-react'
import { uid } from '../../lib/id'
import {
  DOC_KINDS,
  VISA_LABEL,
  beyondLimit,
  currentVisa,
  docState,
  fmtFr,
  fmtShort,
  isBlank,
  limitDate,
  newRow,
  nextIndice,
  parseDate,
  type CprdParty,
  type CprdRow,
  type VisaCode,
} from '../../lib/cprd'
import { cx } from '../../components/ui'
import { StatePill } from './parts'

export interface GridCtx {
  parties: CprdParty[]
  visaWeeks: number
  owner: boolean
  today: string
  trigram: string
  notes: Record<string, number>
  showVisas: boolean
  showPlanning: boolean
  onOpen: (rowId: string) => void
}

// ─── Colonnes de texte et de dates ───────────────────────────────────────────
const oneLine = (v: string) => v.replace(/[\r\n\t]+/g, ' ').trim()

const textCol = (max: number, transform: (v: string) => string = (v) => v) =>
  createTextColumn<string>({
    continuousUpdates: false,
    deletedValue: '',
    parseUserInput: (v) => transform(v).slice(0, max),
    parsePastedValue: (v) => transform(oneLine(v)).slice(0, max),
    formatBlurredInput: (v) => v ?? '',
    formatInputOnFocus: (v) => v ?? '',
    formatForCopy: (v) => v ?? '',
  })

const dateCol = createTextColumn<string | null>({
  continuousUpdates: false,
  deletedValue: null,
  placeholder: 'jj/mm/aaaa',
  parseUserInput: parseDate,
  parsePastedValue: parseDate,
  formatBlurredInput: fmtFr,
  formatInputOnFocus: fmtFr,
  formatForCopy: fmtFr,
})

const weeksCol = createTextColumn<number | null>({
  continuousUpdates: false,
  deletedValue: null,
  alignRight: true,
  placeholder: '2',
  parseUserInput: (v) => {
    const n = Number(v.replace(',', '.').replace(/[^\d.]/g, ''))
    return v.trim() && Number.isFinite(n) ? Math.min(104, Math.max(0, Math.round(n * 10) / 10)) : null
  },
  parsePastedValue: (v) => {
    const n = Number(v.replace(',', '.').replace(/[^\d.]/g, ''))
    return v.trim() && Number.isFinite(n) ? Math.min(104, Math.max(0, n)) : null
  },
  formatBlurredInput: (v) => (v == null ? '' : String(v).replace('.', ',')),
  formatInputOnFocus: (v) => (v == null ? '' : String(v).replace('.', ',')),
  formatForCopy: (v) => (v == null ? '' : String(v).replace('.', ',')),
})

// ─── Liste déroulante (type de document) ─────────────────────────────────────
const SelectCell = memo(({ rowData, setRowData, focus, active, stopEditing, columnData }: CellProps<string, { options: string[] }>) => {
  const ref = useRef<HTMLSelectElement>(null)
  useLayoutEffect(() => {
    if (focus) ref.current?.focus()
    else ref.current?.blur()
  }, [focus])
  const options = rowData && !columnData.options.includes(rowData) ? [...columnData.options, rowData] : columnData.options
  return (
    <select
      ref={ref}
      tabIndex={-1}
      className={cx('cprd-select', !rowData && 'is-empty')}
      value={rowData ?? ''}
      style={{ pointerEvents: focus ? 'auto' : 'none' }}
      onChange={(e) => {
        setRowData(e.target.value)
        setTimeout(() => stopEditing({ nextRow: false }))
      }}
    >
      <option value="">{active ? 'Choisir…' : ''}</option>
      {options.map((o) => (
        <option key={o} value={o}>
          {o}
        </option>
      ))}
    </select>
  )
})

const matchOption = (v: string, options: string[]) => {
  const t = oneLine(v)
  const n = t.toLowerCase()
  return options.find((o) => o.toLowerCase() === n || o.toLowerCase().startsWith(n)) ?? t.slice(0, 60)
}

const selectCol = (options: string[]): Partial<Column<string, { options: string[] }, string>> => ({
  component: SelectCell as never,
  columnData: { options },
  disableKeys: true,
  keepFocus: true,
  deleteValue: () => '',
  copyValue: ({ rowData }) => rowData ?? '',
  pasteValue: ({ value }) => matchOption(value, options),
  isCellEmpty: ({ rowData }) => !rowData,
})

// ─── Visas ───────────────────────────────────────────────────────────────────
const VISA_TONE: Record<Exclude<VisaCode, ''>, string> = {
  VSO: 'bg-good-soft text-good',
  VAO: 'bg-good-soft text-good',
  REF: 'bg-bad-soft text-bad',
  SO: 'bg-paper text-ink-3',
}

export function setVisa(row: CprdRow, key: string, s: VisaCode, today: string): CprdRow {
  const visas = { ...row.visas }
  if (!s) delete visas[key]
  else visas[key] = { s, d: row.visas[key]?.s === s && row.visas[key]?.d ? row.visas[key].d : today }
  return { ...row, visas }
}

const parseVisa = (v: string): VisaCode => {
  const t = oneLine(v).toUpperCase().replace(/\s+/g, '')
  if (['VSO', 'BPE', 'OK', 'V', 'VISÉ', 'VISE'].includes(t)) return 'VSO'
  if (['VAO', 'VAOB', 'AO'].includes(t)) return 'VAO'
  if (['REF', 'REFUSÉ', 'REFUSE', 'R', 'NV'].includes(t)) return 'REF'
  if (['SO', 'HM', 'NC', 'SANSOBJET'].includes(t)) return 'SO'
  return ''
}

interface VisaData {
  key: string
  label: string
  today: string
  owner: boolean
}

const VisaCell = memo(({ rowData, setRowData, focus, stopEditing, columnData }: CellProps<CprdRow, VisaData>) => {
  const ref = useRef<HTMLSelectElement>(null)
  useLayoutEffect(() => {
    if (focus) ref.current?.focus()
    else ref.current?.blur()
  }, [focus])
  const stored = rowData.visas[columnData.key]?.s ?? ''
  const cur = currentVisa(rowData, columnData.key)
  const outdated = !!stored && !cur
  if (!focus || !columnData.owner) {
    return (
      <span className="flex w-full items-center justify-center" title={stored ? `${columnData.label} : ${VISA_LABEL[stored as Exclude<VisaCode, ''>]}${rowData.visas[columnData.key]?.d ? ` le ${fmtFr(rowData.visas[columnData.key]?.d)}` : ''}${outdated ? ' (indice précédent)' : ''}` : columnData.label}>
        {stored ? <span className={cx('rounded px-1 text-[0.7188rem] font-bold', outdated ? 'bg-paper text-ink-3 line-through' : VISA_TONE[stored as Exclude<VisaCode, ''>])}>{stored}</span> : <span className="text-ink-3/50">·</span>}
      </span>
    )
  }
  return (
    <select
      ref={ref}
      tabIndex={-1}
      className="cprd-select text-center"
      value={stored}
      onChange={(e) => {
        setRowData(setVisa(rowData, columnData.key, e.target.value as VisaCode, columnData.today))
        setTimeout(() => stopEditing({ nextRow: false }))
      }}
    >
      <option value="">—</option>
      {(['VSO', 'VAO', 'REF', 'SO'] as const).map((v) => (
        <option key={v} value={v}>
          {v} · {VISA_LABEL[v]}
        </option>
      ))}
    </select>
  )
})

// ─── Colonnes calculées ──────────────────────────────────────────────────────
type StateData = Pick<GridCtx, 'parties' | 'today'>

const StateCell = memo(({ rowData, setRowData, columnData }: CellProps<CprdRow, StateData>) => {
  if (isBlank(rowData)) return <span />
  const { state, done, needed } = docState(rowData, columnData.parties, columnData.today)
  const action =
    !rowData.sent ? (
      <button
        type="button"
        className="cprd-mini"
        title="Le document est diffusé (dans la GED) : date du jour"
        onMouseDown={(e) => e.stopPropagation()}
        onClick={() => setRowData({ ...rowData, sent: columnData.today })}
      >
        <Check size={12} strokeWidth={3} /> Diffusé
      </button>
    ) : state === 'refused' ? (
      <button
        type="button"
        className="cprd-mini"
        title={`Rediffuser à l’indice ${nextIndice(rowData.indice)} : les visas repartent de zéro`}
        onMouseDown={(e) => e.stopPropagation()}
        onClick={() => setRowData({ ...rowData, sent: columnData.today, indice: nextIndice(rowData.indice) })}
      >
        <RotateCcw size={12} strokeWidth={2.6} /> Rediffuser
      </button>
    ) : null
  return (
    <span className="flex w-full items-center gap-1 px-1.5">
      <StatePill state={state} extra={state === 'review' ? `${done}/${needed}` : undefined} />
      {action}
    </span>
  )
})

const LimitCell = memo(({ rowData, columnData }: CellProps<CprdRow, { visaWeeks: number }>) => {
  const lim = limitDate(rowData, columnData.visaWeeks)
  const beyond = beyondLimit(rowData, columnData.visaWeeks)
  return (
    <span className={cx('w-full px-2 text-right text-[0.8125rem] tabular-nums', beyond ? 'font-semibold text-warn' : 'text-ink-2')} title={beyond ? 'Diffusion prévue après la date limite : le document arrivera trop tard pour le chantier' : 'Besoin chantier, moins le circuit de visa et le délai de commande'}>
      {lim ? fmtShort(lim) : ''}
      {beyond && ' ⚠'}
    </span>
  )
})

const OpenCell = memo(({ rowData, columnData }: CellProps<CprdRow, { notes: Record<string, number>; onOpen: (id: string) => void }>) => {
  const n = columnData.notes[rowData.id] ?? 0
  return (
    <button
      type="button"
      className={cx('cprd-open', n > 0 && 'has-notes')}
      title={n ? `${n} remarque${n > 1 ? 's' : ''} : ouvrir le document` : 'Ouvrir le document : visas, remarques, captures'}
      aria-label={`Ouvrir ${rowData.title || 'le document'}`}
      onMouseDown={(e) => e.stopPropagation()}
      onClick={() => columnData.onOpen(rowData.id)}
    >
      <MessageSquareText size={14} />
      {n > 0 && <span>{n}</span>}
    </button>
  )
})

// ─── Menus en français ───────────────────────────────────────────────────────
const MENU: Record<ContextMenuItem['type'], string> = {
  INSERT_ROW_BELLOW: 'Insérer une ligne dessous',
  DELETE_ROW: 'Supprimer la ligne',
  DUPLICATE_ROW: 'Dupliquer la ligne',
  COPY: 'Copier',
  CUT: 'Couper',
  PASTE: 'Coller',
  DELETE_ROWS: 'Supprimer les lignes',
  DUPLICATE_ROWS: 'Dupliquer les lignes',
}
const ContextMenu = createContextMenuComponent((item) => (
  <>
    {MENU[item.type]}
    {'fromRow' in item ? (
      <b>
        {' '}
        {item.fromRow + 1} à {item.toRow + 1}
      </b>
    ) : null}
  </>
))
const AddRowsFr = createAddRowsComponent({ button: 'Ajouter', unit: 'ligne(s)' })
const AddRows = (p: AddRowsComponentProps) => <AddRowsFr {...p} />
const ContextMenuFr = (p: ContextMenuComponentProps) => <ContextMenu {...p} />

const header = (title: string, hint?: string) => (
  <span className="cprd-head" title={hint ?? title}>
    {title}
  </span>
)

export function CprdGrid({ rows, onChange, ctx, height }: { rows: CprdRow[]; onChange: (rows: CprdRow[]) => void; ctx: GridCtx; height: number }) {
  const columns = useMemo(() => {
    const cols: Partial<Column<CprdRow, any, any>>[] = [ // eslint-disable-line @typescript-eslint/no-explicit-any
      { ...keyColumn<CprdRow, 'ref'>('ref', textCol(60)), id: 'ref', title: header('N°', 'N° ou code du document'), basis: 96, grow: 0, minWidth: 72 },
      { ...keyColumn<CprdRow, 'title'>('title', textCol(300)), id: 'title', title: header('Désignation du document'), basis: 300, grow: 1, minWidth: 220 },
      { ...keyColumn<CprdRow, 'kind'>('kind', selectCol(DOC_KINDS)), id: 'kind', title: header('Type'), basis: 128, grow: 0, minWidth: 110 },
      { ...keyColumn<CprdRow, 'trigram'>('trigram', textCol(12, (v) => v.toUpperCase().trim())), id: 'trigram', title: header('Émetteur', 'Trigramme : code émetteur de diffusion'), basis: 78, grow: 0, minWidth: 64 },
      { ...keyColumn<CprdRow, 'indice'>('indice', textCol(8, (v) => v.toUpperCase().trim())), id: 'indice', title: header('Ind.', 'Indice du document'), basis: 48, grow: 0, minWidth: 44 },
      { ...keyColumn<CprdRow, 'planned'>('planned', dateCol), id: 'planned', title: header('Prévu le', 'Date de diffusion prévue'), basis: 98, grow: 0, minWidth: 92 },
      { ...keyColumn<CprdRow, 'sent'>('sent', dateCol), id: 'sent', title: header('Diffusé le', 'Date de diffusion réelle (dans la GED)'), basis: 98, grow: 0, minWidth: 92 },
      {
        id: 'state',
        title: header('État'),
        basis: 168,
        grow: 0,
        minWidth: 150,
        component: StateCell as never,
        columnData: { parties: ctx.parties, today: ctx.today },
        disableKeys: true,
        keepFocus: false,
        copyValue: ({ rowData }) => docState(rowData, ctx.parties, ctx.today).state,
        pasteValue: ({ rowData }) => rowData,
        deleteValue: ({ rowData }) => rowData,
        isCellEmpty: () => true,
      },
    ]
    if (ctx.showVisas) {
      for (const p of ctx.parties) {
        cols.push({
          id: `visa-${p.key}`,
          title: header(p.key, `${p.label}${ctx.owner ? '' : ' (visa posé par l’entreprise générale)'}`),
          basis: 56,
          grow: 0,
          minWidth: 52,
          headerClassName: 'cprd-visa-head',
          component: VisaCell as never,
          columnData: { key: p.key, label: p.label, today: ctx.today, owner: ctx.owner } satisfies VisaData,
          disabled: !ctx.owner,
          disableKeys: true,
          keepFocus: true,
          copyValue: ({ rowData }) => rowData.visas[p.key]?.s ?? '',
          pasteValue: ({ rowData, value }) => (ctx.owner ? setVisa(rowData, p.key, parseVisa(value), ctx.today) : rowData),
          deleteValue: ({ rowData }) => (ctx.owner ? setVisa(rowData, p.key, '', ctx.today) : rowData),
          isCellEmpty: ({ rowData }) => !rowData.visas[p.key]?.s,
        })
      }
    }
    if (ctx.showPlanning) {
      cols.push(
        { ...keyColumn<CprdRow, 'need'>('need', dateCol), id: 'need', title: header('Besoin chantier', 'Date à laquelle le chantier a besoin du matériel ou de l’ouvrage'), basis: 108, grow: 0, minWidth: 96 },
        { ...keyColumn<CprdRow, 'supply'>('supply', weeksCol), id: 'supply', title: header('Appro', 'Délai de commande et d’approvisionnement, en semaines (2 par défaut)'), basis: 62, grow: 0, minWidth: 56 },
        {
          id: 'limit',
          title: header('Date limite', `Date limite de diffusion : besoin chantier − visa (${ctx.visaWeeks} sem.) − appro`),
          basis: 92,
          grow: 0,
          minWidth: 86,
          component: LimitCell as never,
          columnData: { visaWeeks: ctx.visaWeeks },
          disabled: true,
          copyValue: ({ rowData }) => fmtFr(limitDate(rowData, ctx.visaWeeks)),
        },
      )
    }
    cols.push({ ...keyColumn<CprdRow, 'note'>('note', textCol(1000)), id: 'note', title: header('Observations'), basis: 180, grow: 0.4, minWidth: 140 })
    return cols
  }, [ctx.parties, ctx.today, ctx.owner, ctx.showVisas, ctx.showPlanning, ctx.visaWeeks])

  const sticky = useMemo(
    () => ({ component: OpenCell as never, columnData: { notes: ctx.notes, onOpen: ctx.onOpen }, basis: 44, grow: 0, minWidth: 44 }),
    [ctx.notes, ctx.onOpen],
  )

  return (
    <div className="cprd-grid">
      {/* La grille ne relit pas ses colonnes après coup : un nouveau jeu de colonnes la remonte */}
      <DataSheetGrid<CprdRow>
        key={columns.map((c) => c.id).join('|')}
        value={rows}
        onChange={onChange}
        columns={columns}
        stickyRightColumn={sticky}
        gutterColumn={{ basis: 36, minWidth: 36 }}
        height={height}
        rowHeight={32}
        headerRowHeight={34}
        createRow={() => newRow(ctx.trigram)}
        duplicateRow={({ rowData }) => ({ ...rowData, id: uid(), sent: null, visas: {} })}
        rowKey="id"
        autoAddRow
        addRowsComponent={AddRows}
        contextMenuComponent={ContextMenuFr}
        rowClassName={({ rowData }) => (beyondLimit(rowData, ctx.visaWeeks) ? 'cprd-row-beyond' : undefined)}
      />
    </div>
  )
}
