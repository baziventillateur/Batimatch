// Grille du CPRD, façon Excel : react-datasheet-grid (MIT, nick-keller), avec copier-coller depuis Excel,
// sélection à la souris, poignée de recopie, ajout et suppression de lignes au clic droit.
// En plus : N° et titre figés quand on défile vers la droite, largeurs réglables à la poignée,
// type en étiquette libre avec suggestions, lien et date de modification par ligne.
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ComponentType, type CSSProperties, type UIEvent, Fragment } from 'react'
import { createPortal } from 'react-dom'
import {
  DynamicDataSheetGrid,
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
import { ArrowUpRight, Check, ChevronRight, History, Link2, MessageSquareText, RotateCcw } from 'lucide-react'
import { uid } from '../../lib/id'
import {
  DOC_KINDS,
  VISA_LABEL,
  beyondLimit,
  canonKind,
  currentVisa,
  docState,
  fmtFr,
  fmtShort,
  fmtStamp,
  isBlank,
  kindKey,
  linkLabel,
  limitDate,
  newRow,
  nextIndice,
  normalizeLink,
  parseDate,
  safeHref,
  type CprdCode,
  type CprdCodes,
  type CprdParty,
  type CprdRow,
  type VisaCode,
  refExample,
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
  /** Types déjà employés dans le CPRD, proposés à la saisie */
  kinds: string[]
  /** Codification du projet : codes proposés dans les colonnes Type, Lot et Niveau */
  codes: CprdCodes
  /** Type donné aux lignes ajoutées (filtre sur un seul type) */
  defaultKind: string
  /** Lot et niveau donnés aux lignes ajoutées sous un filtre Lot / Niveau */
  defaultLot?: string
  defaultLevel?: string
  /** Lignes d'un ancien indice → indice qui les remplace */
  replaced: Map<string, string>
  /** Indice en cours → nombre d'indices précédents */
  older: Map<string, number>
  /** Indices en cours dont l'historique est déplié dans la grille */
  expanded: Set<string>
  /** Les anciens indices sont tous affichés */
  showOld: boolean
  onOpen: (rowId: string) => void
  /** Nouvel indice d'un document (boîte « Nouvel indice ») */
  onRediffuse: (rowId: string) => void
  onToggleHistory: (rowId: string) => void
  /** PDF déposés sur la grille : sur une ligne, ou à côté (null) */
  onDropFiles: (files: File[], rowId: string | null) => void
}

// ─── Largeurs des colonnes : réglées à la poignée, gardées sur l'appareil ───────
const WIDTHS_KEY = 'batimatch:cprd-widths'
export type Widths = Record<string, number>

export function useColumnWidths() {
  const [widths, setWidths] = useState<Widths>(() => {
    try {
      const w = JSON.parse(localStorage.getItem(WIDTHS_KEY) ?? '{}')
      return w && typeof w === 'object' ? w : {}
    } catch {
      return {}
    }
  })
  const save = (w: Widths) => {
    try {
      localStorage.setItem(WIDTHS_KEY, JSON.stringify(w))
    } catch {
      /* ignoré */
    }
  }
  const resize = useCallback((id: string, w: number | null) => {
    setWidths((cur) => {
      const next = { ...cur }
      if (w == null) delete next[id]
      else next[id] = w
      save(next)
      return next
    })
  }, [])
  const reset = useCallback(() => {
    setWidths({})
    save({})
  }, [])
  return { widths, resize, reset }
}

/** Petit écran : colonnes et étiquette figée plus étroites */
export function usePhone() {
  const [phone, setPhone] = useState(() => typeof window !== 'undefined' && window.innerWidth < 640)
  useEffect(() => {
    const on = () => setPhone(window.innerWidth < 640)
    window.addEventListener('resize', on)
    return () => window.removeEventListener('resize', on)
  }, [])
  return phone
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

// ─── Type, lot, niveau : étiquette libre, avec la liste des codes proposée sous la case ───────
interface KindData {
  options: string[]
  /** Libellé de chaque code (codification du projet) : « PLA » → Plan */
  labels?: Record<string, string>
  placeholder?: string
  /** Nom de la liste, pour l'aide « nouveau type / nouveau lot » */
  noun?: string
  /** Codes en capitales (lots, niveaux, codes de type) */
  upper?: boolean
}

/** Valeur saisie ramenée à un code connu, sinon nettoyée (en capitales pour les codes) */
const canonCode = (v: string, d: KindData) => {
  const c = canonKind(v, d.options)
  return d.upper && !d.options.some((o) => kindKey(o) === kindKey(c)) ? c.toUpperCase().replace(/\s+/g, '') : c
}

const KindCell = memo(({ rowData, setRowData, focus, active, stopEditing, columnData }: CellProps<string, KindData>) => {
  const ref = useRef<HTMLInputElement>(null)
  const [text, setText] = useState(rowData ?? '')
  // Élément surligné : choisi aux flèches, sinon le premier type qui commence par la saisie
  const [nav, setNav] = useState<number | null>(null)
  const [box, setBox] = useState<{ left: number; top: number; width: number; up: boolean } | null>(null)
  const st = useRef({ esc: false, picked: false, text: '', focusedAt: 0, changedAt: 0, first: true })
  st.current.text = text

  const commit = (v: string) => {
    st.current.picked = true
    const next = canonCode(v, columnData)
    if (next !== (rowData ?? '')) setRowData(next)
  }

  useLayoutEffect(() => {
    const s = st.current
    if (focus) {
      s.esc = false
      s.picked = false
      s.focusedAt = Date.now()
      setText(rowData ?? '')
      setNav(null)
      ref.current?.focus()
      ref.current?.select()
    } else {
      // Fin de la saisie (clic ailleurs) : on garde ce qui a été tapé, sauf après Échap
      if (!s.first && !s.esc && !s.picked && s.changedAt >= s.focusedAt && s.changedAt > 0) commit(s.text)
      ref.current?.blur()
      setBox(null)
    }
    s.first = false
  }, [focus]) // eslint-disable-line react-hooks/exhaustive-deps

  // La liste s'ouvre sous la case (au-dessus s'il n'y a pas la place, clavier du téléphone compris)
  useLayoutEffect(() => {
    if (!focus) return
    const place = () => {
      const r = ref.current?.getBoundingClientRect()
      if (!r) return
      const vh = window.visualViewport?.height ?? window.innerHeight
      const up = r.bottom + 220 > vh && r.top > vh - r.bottom
      const width = Math.max(r.width, 180)
      setBox({ left: Math.max(8, Math.min(r.left, window.innerWidth - width - 8)), top: up ? r.top : r.bottom, width, up })
    }
    place()
    window.addEventListener('scroll', place, true)
    window.addEventListener('resize', place)
    window.visualViewport?.addEventListener('resize', place)
    return () => {
      window.removeEventListener('scroll', place, true)
      window.removeEventListener('resize', place)
      window.visualViewport?.removeEventListener('resize', place)
    }
  }, [focus])

  const q = kindKey(text)
  const typed = st.current.changedAt >= st.current.focusedAt && st.current.changedAt > 0
  const labelOf = (o: string) => columnData.labels?.[o] ?? ''
  const list = (typed && q ? columnData.options.filter((o) => kindKey(o).includes(q) || kindKey(labelOf(o)).includes(q)) : columnData.options).slice(0, 40)
  const hi = nav ?? (typed && q ? list.findIndex((o) => kindKey(o).startsWith(q)) : -1)
  const isNew = typed && q && hi < 0 && !columnData.options.some((o) => kindKey(o) === q)

  if (!focus) {
    return (
      <span className="flex w-full items-center px-1.5">
        {rowData ? (
          <span className="cprd-tag" title={labelOf(canonKind(rowData, columnData.options)) || undefined}>
            {canonKind(rowData, columnData.options)}
          </span>
        ) : active ? (
          <span className="truncate px-0.5 text-[0.75rem] text-ink-3">{columnData.placeholder ?? 'Plan, Note de calcul…'}</span>
        ) : null}
      </span>
    )
  }
  return (
    <>
      <input
        ref={ref}
        tabIndex={-1}
        className="dsg-input"
        value={text}
        maxLength={60}
        autoComplete="off"
        placeholder={columnData.placeholder ?? 'Plan, Note de calcul…'}
        onChange={(e) => {
          st.current.changedAt = Date.now()
          setText(e.target.value)
          setNav(null)
        }}
        onKeyDown={(e) => {
          if (e.key === 'Escape') st.current.esc = true
          else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault()
            const n = list.length
            if (n) setNav(e.key === 'ArrowDown' ? (hi + 1) % n : (hi - 1 + n) % n)
          } else if (e.key === 'Enter' || e.key === 'Tab') {
            e.preventDefault()
            commit(hi >= 0 && list[hi] ? list[hi] : text)
            stopEditing({ nextRow: e.key === 'Enter' })
          }
        }}
      />
      {box &&
        (list.length > 0 || isNew) &&
        createPortal(
          <ul
            role="listbox"
            aria-label={columnData.noun ? `Liste : ${columnData.noun}` : 'Types de document'}
            className="cprd-kinds"
            style={{ left: box.left, width: box.width, ...(box.up ? { bottom: (window.visualViewport?.height ?? window.innerHeight) - box.top + 2 } : { top: box.top + 2 }) }}
            onMouseDown={(e) => {
              e.preventDefault()
              e.stopPropagation()
            }}
          >
            {list.map((o, i) => (
              <li key={o} role="option" aria-selected={i === hi}>
                <button
                  type="button"
                  className={cx(i === hi && 'is-hi')}
                  onMouseDown={(e) => {
                    e.preventDefault()
                    e.stopPropagation()
                    commit(o)
                    stopEditing({ nextRow: false })
                  }}
                >
                  <span className="cprd-tag">{o}</span>
                  {labelOf(o) && <span className="ml-1.5 truncate text-[0.75rem] text-ink-3">{labelOf(o)}</span>}
                </button>
              </li>
            ))}
            {isNew && (
              <li className="cprd-kinds-new">
                Entrée : {columnData.noun ? `hors liste « ${canonCode(text, columnData)} »` : `nouveau type « ${canonCode(text, columnData)} »`}
              </li>
            )}
          </ul>,
          document.body,
        )}
    </>
  )
})

const kindCol = (data: KindData): Partial<Column<string, KindData, string>> => ({
  component: KindCell as never,
  columnData: data,
  disableKeys: true,
  keepFocus: true,
  deleteValue: () => '',
  copyValue: ({ rowData }) => rowData ?? '',
  pasteValue: ({ value }) => canonCode(oneLine(value), data),
  isCellEmpty: ({ rowData }) => !rowData,
})
const codeLabels = (codes: CprdCode[]) => Object.fromEntries(codes.map((c) => [c.code, c.label]))

// ─── Désignation : texte, avec un accès direct au lien de la ligne s'il y en a un ───
const titleText = textCol(300)
const TitleInput = titleText.component as ComponentType<CellProps<string, unknown>>

const TitleCell = memo((p: CellProps<CprdRow, unknown>) => {
  const row = useRef(p.rowData)
  row.current = p.rowData
  const { setRowData } = p
  const setTitle = useCallback((v: string) => setRowData({ ...row.current, title: v }), [setRowData])
  const href = !p.focus ? safeHref(p.rowData.link) : null
  return (
    <span className={cx('cprd-titlecell', href && 'has-link')}>
      <TitleInput {...p} rowData={p.rowData.title} setRowData={setTitle as never} columnData={titleText.columnData} />
      {href && (
        <a href={href} target="_blank" rel="noreferrer noopener" className="cprd-titlelink" title={`Ouvrir le lien : ${href}`} aria-label="Ouvrir le lien du document" onMouseDown={(e) => e.stopPropagation()}>
          <Link2 size={13} />
        </a>
      )}
    </span>
  )
})

// ─── N° : sur téléphone, les lignes d'un même document portent leur indice (« GO-011 B ») ───
const refText = textCol(60)
const RefInput = refText.component as ComponentType<CellProps<string, unknown>>
type RefData = Pick<GridCtx, 'replaced' | 'older'> & { sep: string; joker: string }

const RefCell = memo((p: CellProps<CprdRow, RefData>) => {
  const row = useRef(p.rowData)
  row.current = p.rowData
  const { setRowData } = p
  const set = useCallback((v: string) => setRowData({ ...row.current, ref: v }), [setRowData])
  const chained = p.columnData.replaced.has(p.rowData.id) || (p.columnData.older.get(p.rowData.id) ?? 0) > 0
  // N° automatique encore modifiable (non diffusé) : en gris, les codes manquants (XX) en orange
  const { sep, joker } = p.columnData
  const auto = !p.focus && !!p.rowData.ref_auto && !!p.rowData.ref && !p.rowData.sent && !chained && !!sep
  const parts = auto ? p.rowData.ref.split(sep) : []
  const missing = auto && !!joker && parts.includes(joker)
  return (
    <span
      className={cx('cprd-titlecell', chained && !p.focus && 'has-refind', auto && 'is-autoref')}
      title={auto ? (missing ? `N° automatique : ${joker} = code manquant (type, lot ou niveau à renseigner)` : 'N° automatique : il suit le type, le lot et le niveau jusqu’à la diffusion') : undefined}
    >
      <RefInput {...p} rowData={p.rowData.ref} setRowData={set as never} columnData={refText.columnData} />
      {auto && (
        <span className="cprd-autoref" aria-hidden>
          {parts.map((s, i) => (
            <Fragment key={i}>
              {i > 0 && sep}
              {joker && s === joker ? <mark className="cprd-joker">{s}</mark> : s}
            </Fragment>
          ))}
        </span>
      )}
      {chained && !p.focus && p.rowData.indice && <span className="cprd-ref-ind">{p.rowData.indice}</span>}
    </span>
  )
})

// ─── Indice : texte, avec le nombre d'indices précédents (un clic les déplie) ───
const indiceText = textCol(8, (v) => v.toUpperCase().trim())
const IndiceInput = indiceText.component as ComponentType<CellProps<string, unknown>>
type IndiceData = Pick<GridCtx, 'older' | 'expanded' | 'showOld' | 'onToggleHistory'>

const IndiceCell = memo((p: CellProps<CprdRow, IndiceData>) => {
  const row = useRef(p.rowData)
  row.current = p.rowData
  const { setRowData } = p
  const set = useCallback((v: string) => setRowData({ ...row.current, indice: v }), [setRowData])
  const n = p.columnData.older.get(p.rowData.id) ?? 0
  const open = p.columnData.showOld || p.columnData.expanded.has(p.rowData.id)
  return (
    <span className={cx('cprd-titlecell', n > 0 && !p.focus && 'has-badge')}>
      <IndiceInput {...p} rowData={p.rowData.indice} setRowData={set as never} columnData={indiceText.columnData} />
      {n > 0 && !p.focus && (
        <button
          type="button"
          className={cx('cprd-ind-badge', open && 'is-open')}
          title={`${n} indice${n > 1 ? 's' : ''} précédent${n > 1 ? 's' : ''} : ${p.columnData.showOld ? 'affichés sous la ligne' : open ? 'les masquer' : 'les afficher sous la ligne'}`}
          aria-label={`${n} indice${n > 1 ? 's' : ''} précédent${n > 1 ? 's' : ''}`}
          aria-expanded={open}
          onMouseDown={(e) => e.stopPropagation()}
          onClick={() => !p.columnData.showOld && p.columnData.onToggleHistory(p.rowData.id)}
        >
          <History size={10} strokeWidth={2.5} />
          {n}
        </button>
      )}
    </span>
  )
})

// ─── Lien : saisi comme du texte, affiché en petit lien qui s'ouvre d'un tap ─────
const linkText = createTextColumn<string>({
  continuousUpdates: false,
  deletedValue: '',
  placeholder: 'https://…',
  parseUserInput: normalizeLink,
  parsePastedValue: (v) => normalizeLink(oneLine(v)),
  formatBlurredInput: (v) => v ?? '',
  formatInputOnFocus: (v) => v ?? '',
  formatForCopy: (v) => v ?? '',
})
const LinkInput = linkText.component as ComponentType<CellProps<string, unknown>>

const LinkCell = memo((props: CellProps<string, unknown>) => {
  const href = !props.focus ? safeHref(props.rowData) : null
  return (
    <span className={cx('cprd-linkcell', href && 'has-link')}>
      <LinkInput {...props} />
      {!props.focus && !props.active && !props.rowData && <span className="cprd-linkcell-over text-[0.75rem] text-ink-3/70">+ lien</span>}
      {href && (
        <span className="cprd-linkcell-over">
          <a href={href} target="_blank" rel="noreferrer noopener" className="cprd-link" title={`Ouvrir ${href}`} onMouseDown={(e) => e.stopPropagation()}>
            <ArrowUpRight size={12} strokeWidth={2.4} />
            <span className="truncate">{linkLabel(href)}</span>
          </a>
        </span>
      )}
    </span>
  )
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
  if (!focus) {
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
type StateData = Pick<GridCtx, 'parties' | 'today' | 'replaced' | 'onRediffuse'>

const StateCell = memo(({ rowData, setRowData, columnData }: CellProps<CprdRow, StateData>) => {
  if (isBlank(rowData)) return <span />
  const by = columnData.replaced.get(rowData.id)
  if (by != null) {
    return (
      <span className="flex w-full items-center gap-1 px-1.5">
        <span className="cprd-replaced-pill" title={`Ancien indice : le document est passé à l’indice ${by}`}>
          Remplacé par {by}
        </span>
      </span>
    )
  }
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
        title={`Créer l’indice ${nextIndice(rowData.indice)} sur une nouvelle ligne : l’indice ${rowData.indice || 'actuel'} reste visible, grisé`}
        onMouseDown={(e) => e.stopPropagation()}
        onClick={() => columnData.onRediffuse(rowData.id)}
      >
        <RotateCcw size={12} strokeWidth={2.6} /> Indice {nextIndice(rowData.indice)}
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

const ModCell = memo(({ rowData }: CellProps<CprdRow, unknown>) => {
  if (!rowData.mod) return <span />
  const thisYear = new Date(rowData.mod).getFullYear() === new Date().getFullYear()
  return (
    <span className="w-full truncate px-2 text-[0.75rem] text-ink-3 tabular-nums" title={`Modifié le ${fmtStamp(rowData.mod, true).replace(' ', ' à ')}${rowData.mod_by ? ` par ${rowData.mod_by}` : ''}`}>
      {fmtStamp(rowData.mod, !thisYear)}
    </span>
  )
})

// ─── N° et titre figés : la gouttière porte une étiquette qui apparaît quand on défile ───
const GutterCell = memo(({ rowData, rowIndex, columnData }: CellProps<CprdRow, { onOpen: (id: string) => void; replaced: Map<string, string>; older: Map<string, number> }>) => {
  const href = safeHref(rowData.link)
  const old = columnData.replaced.has(rowData.id)
  const n = columnData.older.get(rowData.id) ?? 0
  return (
    <>
      <span data-row={rowIndex}>{rowIndex + 1}</span>
      {isBlank(rowData) ? (
        <span className="cprd-freeze" aria-hidden />
      ) : (
        <span className={cx('cprd-freeze', old && 'is-old')}>
          <button
            type="button"
            tabIndex={-1}
            className="cprd-freeze-open"
            title={`${[rowData.ref, rowData.title].filter(Boolean).join(' · ')} : ouvrir le document`}
            onMouseDown={(e) => e.stopPropagation()}
            onClick={() => columnData.onOpen(rowData.id)}
          >
            <span className={cx('cprd-freeze-text', old && 'is-old')}>
              {rowData.ref && <b>{rowData.ref} </b>}
              {rowData.indice && (
                <span className="cprd-freeze-ind" title={n > 0 ? `${n} ancien${n > 1 ? 's' : ''} indice${n > 1 ? 's' : ''}` : undefined}>
                  {rowData.indice}
                  {n > 0 && <span className="cprd-freeze-n">+{n}</span>}
                </span>
              )}{' '}
              {rowData.title || <i>Sans titre</i>}
            </span>
            {!href && <ChevronRight size={12} className="cprd-freeze-chev" aria-hidden />}
          </button>
          {href && (
            <a href={href} target="_blank" rel="noreferrer noopener" tabIndex={-1} className="cprd-freeze-link" title={`Ouvrir le lien : ${href}`} aria-label="Ouvrir le lien du document" onMouseDown={(e) => e.stopPropagation()}>
              <Link2 size={13} />
            </a>
          )}
        </span>
      )}
    </>
  )
})

/** Poignée de largeur, au bord droit de chaque en-tête : glisser (souris ou doigt), double-clic pour revenir à la largeur d'origine */
function Grip({ id, onResize }: { id: string; onResize: (id: string, w: number | null) => void }) {
  return (
    <span
      role="separator"
      aria-orientation="vertical"
      aria-label="Glisser pour élargir ou rétrécir la colonne"
      title="Glisser pour élargir ou rétrécir (double-clic : largeur d’origine)"
      className="cprd-grip"
      onMouseDown={(e) => e.stopPropagation()}
      onDoubleClick={(e) => {
        e.stopPropagation()
        onResize(id, null)
      }}
      onPointerDown={(e) => {
        if (e.button !== 0) return
        e.stopPropagation()
        e.preventDefault()
        const el = e.currentTarget
        const start = (el.closest('.dsg-cell') as HTMLElement | null)?.offsetWidth ?? 100
        const x0 = e.clientX
        let raf = 0
        el.setPointerCapture(e.pointerId)
        el.classList.add('is-dragging')
        const move = (ev: PointerEvent) => {
          const w = Math.max(40, Math.min(900, Math.round(start + ev.clientX - x0)))
          cancelAnimationFrame(raf)
          raf = requestAnimationFrame(() => onResize(id, w))
        }
        const up = () => {
          el.classList.remove('is-dragging')
          el.removeEventListener('pointermove', move)
          el.removeEventListener('pointerup', up)
          el.removeEventListener('pointercancel', up)
        }
        el.addEventListener('pointermove', move)
        el.addEventListener('pointerup', up)
        el.addEventListener('pointercancel', up)
      }}
    />
  )
}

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

/** Largeurs d'origine (ordinateur / téléphone) */
const DEFAULT_W: Record<string, [number, number]> = {
  ref: [96, 66],
  title: [300, 170],
  kind: [128, 112],
  lot: [86, 74],
  level: [76, 66],
  trigram: [78, 70],
  indice: [58, 50],
  planned: [98, 94],
  sent: [98, 94],
  state: [168, 156],
  visa: [56, 52],
  need: [108, 100],
  supply: [62, 58],
  limit: [92, 88],
  link: [130, 116],
  note: [200, 160],
  mod: [104, 96],
}
const FREEZE_W = [184, 108]

export function CprdGrid({
  rows,
  onChange,
  ctx,
  height,
  widths,
  onResize,
}: {
  rows: CprdRow[]
  onChange: (rows: CprdRow[]) => void
  ctx: GridCtx
  height: number
  widths: Widths
  onResize: (id: string, w: number | null) => void
}) {
  const phone = usePhone()
  // Types : codes de la codification du projet s'il y en a, sinon les types usuels ; puis ceux déjà employés
  const kindData = useMemo<KindData>(() => {
    const coded = ctx.codes.types.map((c) => c.code)
    const base = coded.length ? coded : DOC_KINDS
    const seen = new Set(base.map(kindKey))
    const options = [...base, ...ctx.kinds.filter((k) => !seen.has(kindKey(k)) && seen.add(kindKey(k)))]
    return coded.length ? { options, labels: codeLabels(ctx.codes.types), placeholder: coded.slice(0, 3).join(', ') + '…', upper: true } : { options }
  }, [ctx.kinds, ctx.codes.types])
  const lotData = useMemo<KindData>(() => ({ options: ctx.codes.lots.map((c) => c.code), labels: codeLabels(ctx.codes.lots), placeholder: ctx.codes.lots.slice(0, 2).map((c) => c.code).join(', ') + '…', noun: 'lot', upper: true }), [ctx.codes.lots])
  const levelData = useMemo<KindData>(() => ({ options: ctx.codes.levels.map((c) => c.code), labels: codeLabels(ctx.codes.levels), placeholder: ctx.codes.levels.slice(0, 3).map((c) => c.code).join(', ') + '…', noun: 'niveau', upper: true }), [ctx.codes.levels])
  // Colonnes Lot et Niveau : dès que la liste existe (ou qu'un document en porte un)
  const hasLot = ctx.codes.lots.length > 0 || rows.some((r) => r.lot)
  const hasLevel = ctx.codes.levels.length > 0 || rows.some((r) => r.level)

  // Largeur d'une colonne : réglée par l'utilisateur, sinon celle d'origine ; Observations prend la place restante
  // N° composés (TIL-PLD-PLA-LOT11-R1-001) : colonne N° élargie d'office à la longueur d'un N° type
  const refChars = ctx.codes.format ? refExample(ctx.codes, 'ABC').length : 0
  const size = useCallback(
    (id: string, grow = 0) => {
      const def = DEFAULT_W[id.startsWith('visa-') ? 'visa' : id] ?? [100, 90]
      const auto = id === 'ref' && refChars ? Math.min(phone ? 120 : 200, Math.round(refChars * 7.4 + 22)) : 0
      const w = widths[id] ?? Math.max(def[phone ? 1 : 0], auto)
      return { basis: w, minWidth: w, grow, shrink: 0 }
    },
    [widths, phone, refChars],
  )
  const head = useCallback(
    (id: string, title: string, hint?: string) => (
      <>
        <span className="cprd-head" title={hint ?? title}>
          {title}
        </span>
        <Grip id={id} onResize={onResize} />
      </>
    ),
    [onResize],
  )

  const columns = useMemo(() => {
    const cols: Partial<Column<CprdRow, any, any>>[] = [ // eslint-disable-line @typescript-eslint/no-explicit-any
      {
        id: 'ref',
        title: head('ref', 'N°', ctx.codes.format ? 'N° automatique dès la désignation tapée ; tapez un N° pour le fixer à la main, effacez-le pour le redonner' : 'N° ou code du document'),
        ...size('ref'),
        component: RefCell as never,
        columnData: { replaced: ctx.replaced, older: ctx.older, sep: ctx.codes.format?.sep ?? '', joker: ctx.codes.format?.joker ?? '' } satisfies RefData,
        copyValue: ({ rowData }) => rowData.ref,
        pasteValue: ({ rowData, value }) => ({ ...rowData, ref: oneLine(value).slice(0, 60) }),
        deleteValue: ({ rowData }) => ({ ...rowData, ref: '' }),
      },
      {
        id: 'title',
        title: head('title', 'Désignation du document'),
        ...size('title'),
        component: TitleCell as never,
        copyValue: ({ rowData }) => rowData.title,
        pasteValue: ({ rowData, value }) => ({ ...rowData, title: oneLine(value).slice(0, 300) }),
        deleteValue: ({ rowData }) => ({ ...rowData, title: '' }),
        isCellEmpty: ({ rowData }) => !rowData.title,
      },
      { ...keyColumn<CprdRow, 'kind'>('kind', kindCol(kindData)), id: 'kind', title: head('kind', 'Type', ctx.codes.types.length ? 'Type du document : code de la codification du projet' : 'Type du document : Plan, Note de calcul… ou un type à vous'), ...size('kind') },
      ...(hasLot ? [{ ...keyColumn<CprdRow, 'lot'>('lot', kindCol(lotData) as never), id: 'lot', title: head('lot', 'Lot', 'Lot concerné par le document (codification du projet) ; les nouvelles lignes reçoivent le lot de la fiche'), ...size('lot') }] : []),
      ...(hasLevel ? [{ ...keyColumn<CprdRow, 'level'>('level', kindCol(levelData) as never), id: 'level', title: head('level', 'Niveau', 'Étage concerné par le document (codification du projet)'), ...size('level') }] : []),
      { ...keyColumn<CprdRow, 'trigram'>('trigram', textCol(12, (v) => v.toUpperCase().trim())), id: 'trigram', title: head('trigram', 'Émetteur', 'Trigramme : code émetteur de diffusion'), ...size('trigram') },
      {
        id: 'indice',
        title: head('indice', 'Ind.', 'Indice du document ; 🕘 n : nombre d’indices précédents, un clic les affiche'),
        ...size('indice'),
        component: IndiceCell as never,
        columnData: { older: ctx.older, expanded: ctx.expanded, showOld: ctx.showOld, onToggleHistory: ctx.onToggleHistory } satisfies IndiceData,
        copyValue: ({ rowData }) => rowData.indice,
        pasteValue: ({ rowData, value }) => ({ ...rowData, indice: oneLine(value).toUpperCase().trim().slice(0, 8) }),
        deleteValue: ({ rowData }) => ({ ...rowData, indice: '' }),
        isCellEmpty: ({ rowData }) => !rowData.indice,
      },
      { ...keyColumn<CprdRow, 'planned'>('planned', dateCol), id: 'planned', title: head('planned', 'Prévu le', 'Date de diffusion prévue'), ...size('planned') },
      { ...keyColumn<CprdRow, 'sent'>('sent', dateCol), id: 'sent', title: head('sent', 'Diffusé le', 'Date de diffusion réelle (dans la GED)'), ...size('sent') },
      {
        id: 'state',
        title: head('state', 'État'),
        ...size('state'),
        component: StateCell as never,
        columnData: { parties: ctx.parties, today: ctx.today, replaced: ctx.replaced, onRediffuse: ctx.onRediffuse } satisfies StateData,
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
        const id = `visa-${p.key}`
        cols.push({
          id,
          title: head(id, p.key, `${p.label} : VSO, VAO, REF ou SO`),
          ...size(id),
          headerClassName: 'cprd-visa-head',
          component: VisaCell as never,
          columnData: { key: p.key, label: p.label, today: ctx.today } satisfies VisaData,
          disableKeys: true,
          keepFocus: true,
          copyValue: ({ rowData }) => rowData.visas[p.key]?.s ?? '',
          pasteValue: ({ rowData, value }) => setVisa(rowData, p.key, parseVisa(value), ctx.today),
          deleteValue: ({ rowData }) => setVisa(rowData, p.key, '', ctx.today),
          isCellEmpty: ({ rowData }) => !rowData.visas[p.key]?.s,
        })
      }
    }
    if (ctx.showPlanning) {
      cols.push(
        { ...keyColumn<CprdRow, 'need'>('need', dateCol), id: 'need', title: head('need', 'Besoin chantier', 'Date à laquelle le chantier a besoin du matériel ou de l’ouvrage'), ...size('need') },
        { ...keyColumn<CprdRow, 'supply'>('supply', weeksCol), id: 'supply', title: head('supply', 'Appro', 'Délai de commande et d’approvisionnement, en semaines (2 par défaut)'), ...size('supply') },
        {
          id: 'limit',
          title: head('limit', 'Date limite', `Date limite de diffusion : besoin chantier − visa (${ctx.visaWeeks} sem.) − appro`),
          ...size('limit'),
          component: LimitCell as never,
          columnData: { visaWeeks: ctx.visaWeeks },
          disabled: true,
          copyValue: ({ rowData }) => fmtFr(limitDate(rowData, ctx.visaWeeks)),
        },
      )
    }
    cols.push(
      { ...keyColumn<CprdRow, 'link'>('link', { ...linkText, component: LinkCell as never }), id: 'link', title: head('link', 'Lien', 'Lien du document (GED, dossier partagé…) : un tap l’ouvre'), ...size('link') },
      { ...keyColumn<CprdRow, 'note'>('note', textCol(1000)), id: 'note', title: head('note', 'Observations'), ...size('note', 1) },
      {
        id: 'mod',
        title: head('mod', 'Modifié le', 'Dernière modification de la ligne, et par qui'),
        ...size('mod'),
        component: ModCell as never,
        disabled: true,
        copyValue: ({ rowData }) => fmtStamp(rowData.mod, true),
      },
    )
    // Un ancien indice se lit mais ne se modifie plus (seules ses remarques, dans la fiche) ; N°, désignation et indice barrés
    const replaced = ctx.replaced
    const strike = new Set(['ref', 'title', 'indice'])
    return cols.map((c) => {
      const base = c.disabled
      return {
        ...c,
        disabled:
          typeof base === 'function'
            ? // Ligne absente : la case active peut pointer un instant au-delà des lignes (après un Annuler qui en retire)
              (o: { rowData: CprdRow | undefined; rowIndex: number }) => !o.rowData || replaced.has(o.rowData.id) || base(o as { rowData: CprdRow; rowIndex: number })
            : base === true
              ? true
              : ({ rowData }: { rowData: CprdRow | undefined }) => !rowData || replaced.has(rowData.id),
        cellClassName: strike.has(c.id ?? '') ? ({ rowData }: { rowData: CprdRow | undefined }) => (rowData && replaced.has(rowData.id) ? 'cprd-strike' : undefined) : c.cellClassName,
      }
    })
  }, [ctx.parties, ctx.today, ctx.showVisas, ctx.showPlanning, ctx.visaWeeks, ctx.replaced, ctx.older, ctx.expanded, ctx.showOld, ctx.onToggleHistory, ctx.onRediffuse, kindData, lotData, levelData, hasLot, hasLevel, size, head, ctx.codes.format])

  const sticky = useMemo(
    () => ({ component: OpenCell as never, columnData: { notes: ctx.notes, onOpen: ctx.onOpen }, basis: 40, grow: 0, minWidth: 40 }),
    [ctx.notes, ctx.onOpen],
  )
  const gutter = useMemo(
    () => ({
      component: GutterCell as never,
      columnData: { onOpen: ctx.onOpen, replaced: ctx.replaced, older: ctx.older },
      basis: 30,
      minWidth: 30,
      title: (
        <>
          <div className="dsg-corner-indicator" />
          <span className="cprd-freeze cprd-freeze-head" onMouseDown={(e) => e.stopPropagation()}>
            N° · Document
          </span>
        </>
      ),
    }),
    [ctx.onOpen, ctx.replaced, ctx.older],
  )

  // L'étiquette figée apparaît quand la fin du titre passe dessous : jamais le titre en double
  const box = useRef<HTMLDivElement>(null)
  const boxRef = box
  const freezeW = FREEZE_W[phone ? 1 : 0]
  const refW = size('ref').basis
  const titleW = size('title').basis
  const threshold = Math.max(8, refW + titleW - freezeW)
  const [frozen, setFrozen] = useState(false)
  const frozenAt = useRef(threshold)
  frozenAt.current = threshold
  const onScroll = useCallback((e: UIEvent<HTMLDivElement>) => {
    const on = e.currentTarget.scrollLeft > frozenAt.current
    setFrozen((cur) => (cur === on ? cur : on))
  }, [])
  // Une case choisie sous l'étiquette figée est ramenée à côté d'elle
  const onActiveCellChange = useCallback(
    ({ cell }: { cell: { col: number; row: number } | null }) => {
      if (!cell || cell.col < 2) return
      requestAnimationFrame(() => {
        const outer = box.current?.querySelector<HTMLElement>('.dsg-container')
        const active = box.current?.querySelector<HTMLElement>('.dsg-active-cell')
        if (!outer || !active || outer.scrollLeft <= frozenAt.current) return
        const left = active.offsetLeft - 30
        const covered = outer.scrollLeft + freezeW
        if (left < covered && left + active.offsetWidth > outer.scrollLeft) outer.scrollLeft = Math.max(0, left - freezeW)
      })
    },
    [freezeW],
  )

  const createRow = useCallback(
    () => ({ ...newRow(ctx.trigram), kind: ctx.defaultKind, ...(ctx.defaultLot ? { lot: ctx.defaultLot } : {}), ...(ctx.defaultLevel ? { level: ctx.defaultLevel } : {}) }),
    [ctx.trigram, ctx.defaultKind, ctx.defaultLot, ctx.defaultLevel],
  )
  const duplicateRow = useCallback(({ rowData }: { rowData: CprdRow }) => ({ ...rowData, id: uid(), sent: null, visas: {}, mod: null, mod_by: '' }), [])
  const rowClassName = useCallback(
    ({ rowData }: { rowData: CprdRow }) => (ctx.replaced.has(rowData.id) ? 'cprd-row-old' : beyondLimit(rowData, ctx.visaWeeks) ? 'cprd-row-beyond' : undefined),
    [ctx.visaWeeks, ctx.replaced],
  )

  // Glisser-déposer d'un PDF : la ligne survolée s'éclaire, avec ce qui va se passer
  const [drop, setDrop] = useState<{ top: number; height: number; label: string } | null>(null)
  const rowsRef = useRef(rows)
  rowsRef.current = rows
  const rowAt = (x: number, y: number): CprdRow | null => {
    const el = document.elementFromPoint(x, y)?.closest('.dsg-row')
    const i = Number(el?.querySelector('[data-row]')?.getAttribute('data-row'))
    return Number.isInteger(i) ? (rowsRef.current[i] ?? null) : null
  }
  const hasFiles = (e: React.DragEvent) => [...e.dataTransfer.types].includes('Files')
  const onDragOver = (e: React.DragEvent<HTMLDivElement>) => {
    if (!hasFiles(e)) return
    e.preventDefault()
    e.stopPropagation()
    e.dataTransfer.dropEffect = 'copy'
    const row = rowAt(e.clientX, e.clientY)
    const el = document.elementFromPoint(e.clientX, e.clientY)?.closest('.dsg-row') as HTMLElement | null
    const box = boxRef.current?.getBoundingClientRect()
    if (!row || isBlank(row) || !el || !box) {
      setDrop((d) => (d?.label === '' ? d : { top: 0, height: 0, label: '' }))
      return
    }
    const r = el.getBoundingClientRect()
    const by = ctx.replaced.get(row.id)
    const label = `Déposer sur ${row.ref || row.title || 'ce document'}${by ? ` · indice en cours ${by}` : row.indice ? ` · indice ${row.indice}` : ''}`
    setDrop({ top: r.top - box.top, height: r.height, label })
  }

  return (
    <div
      ref={box}
      className={cx('cprd-grid', frozen && 'is-frozen', drop && 'is-dropping')}
      style={{ '--cprd-freeze': `${freezeW}px` } as CSSProperties}
      onDragOver={onDragOver}
      onDragLeave={(e) => {
        if (!box.current?.contains(e.relatedTarget as Node | null)) setDrop(null)
      }}
      onDrop={(e) => {
        if (!hasFiles(e)) return
        e.preventDefault()
        e.stopPropagation()
        const row = rowAt(e.clientX, e.clientY)
        setDrop(null)
        ctx.onDropFiles([...e.dataTransfer.files], row && !isBlank(row) ? row.id : null)
      }}
    >
      {drop && (
        <div className="cprd-drop" aria-hidden>
          {drop.label ? (
            <div className="cprd-drop-row" style={{ top: drop.top, height: drop.height }}>
              <span>{drop.label}</span>
            </div>
          ) : (
            <div className="cprd-drop-any">
              <span>Déposez le PDF sur la ligne du document, ou ici : il sera reconnu par son nom</span>
            </div>
          )}
        </div>
      )}
      {/* Grille « dynamique » : elle relit ses colonnes et ses fonctions à chaque rendu, d'où les useMemo / useCallback */}
      <DynamicDataSheetGrid<CprdRow>
        value={rows}
        onChange={onChange}
        columns={columns}
        stickyRightColumn={sticky}
        gutterColumn={gutter}
        height={height}
        rowHeight={32}
        headerRowHeight={34}
        createRow={createRow}
        duplicateRow={duplicateRow}
        rowKey="id"
        autoAddRow
        addRowsComponent={AddRows}
        contextMenuComponent={ContextMenuFr}
        onScroll={onScroll}
        onActiveCellChange={onActiveCellChange}
        rowClassName={rowClassName}
      />
    </div>
  )
}
