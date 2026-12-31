// Grille du CPRD, façon Excel : react-datasheet-grid (MIT, nick-keller), avec copier-coller depuis Excel,
// sélection à la souris, poignée de recopie, ajout et suppression de lignes au clic droit.
// En plus : N° et titre figés quand on défile vers la droite, largeurs réglables à la poignée,
// type en étiquette libre avec suggestions, lien et date de modification par ligne.
import { createContext, memo, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ComponentType, type CSSProperties, type ReactNode, type UIEvent, Fragment } from 'react'
import { createPortal } from 'react-dom'
import {
  DynamicDataSheetGrid,
  createTextColumn,
  keyColumn,
  type CellProps,
  type Column,
  type AddRowsComponentProps,
  type ContextMenuComponentProps,
  type ContextMenuItem,
  type DataSheetGridRef,
} from 'react-datasheet-grid'
import 'react-datasheet-grid/dist/style.css'
import { ArrowUpRight, Check, ChevronRight, History, Link2, MessageSquareText, MoreHorizontal, RotateCcw, Send } from 'lucide-react'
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
  isDoc,
  kindKey,
  canBeHeading,
  newHeading,
  toDocument,
  toHeading,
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
  extraListFields,
  duplicateRefs,
  numOf,
  refNumberText,
  fullRefParts,
} from '../../lib/cprd'
import { cx } from '../../components/ui'
import { MARK_LABEL, StateMark, StatePill, lateDays, markKind } from './parts'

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
  /** Indice suivant créé tout de suite, sans fenêtre (clic droit) */
  onNextIndice: (rowId: string) => void
  onToggleHistory: (rowId: string) => void
  /** PDF déposés sur la grille : sur une ligne, ou à côté (null) */
  onDropFiles: (files: File[], rowId: string | null) => void
  /** Lecture seule (contact de l'entreprise sans droit de modifier) : toutes les cases sont figées */
  readOnly?: boolean
  /** Sous un filtre : n° de chaque ligne dans le CPRD entier (la gouttière garde les n° d'origine) */
  rowNo?: Map<string, number>
  /** Déplace une ligne juste avant ou juste après une autre (glisser le n° de ligne, ou menu Monter / Descendre) */
  onMoveRow?: (id: string, anchorId: string, after: boolean) => void
  /** N° d'ordre en double : ligne → explication (qui d'autre le porte, premier n° libre) */
  numDups: Map<string, string>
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

// ─── Champ ajouté à la codification (Bat, Zone…) : sa valeur vit dans row.extra[clé], comme keyColumn pour une clé simple ───
type ExtraData = { key: string; original: Column<string, KindData> }
const ExtraCell = memo((p: CellProps<CprdRow, ExtraData>) => {
  const row = useRef(p.rowData)
  row.current = p.rowData
  const { setRowData } = p
  const { key, original } = p.columnData
  const set = useCallback(
    (v: string) => {
      const extra = { ...(row.current.extra ?? {}) }
      if (v) extra[key] = v
      else delete extra[key]
      setRowData({ ...row.current, extra: Object.keys(extra).length ? extra : undefined })
    },
    [key, setRowData],
  )
  const C = original.component as ComponentType<CellProps<string, KindData>>
  return <C {...(p as unknown as CellProps<string, KindData>)} rowData={p.rowData.extra?.[key] ?? ''} setRowData={set} columnData={original.columnData as KindData} />
})
function extraColumn(key: string, original: Column<string, KindData>): Partial<Column<CprdRow, ExtraData>> {
  const put = (r: CprdRow, v: string): CprdRow => {
    const extra = { ...(r.extra ?? {}) }
    if (v) extra[key] = v
    else delete extra[key]
    return { ...r, extra: Object.keys(extra).length ? extra : undefined }
  }
  return {
    component: ExtraCell as never,
    columnData: { key, original },
    disableKeys: original.disableKeys,
    keepFocus: original.keepFocus,
    copyValue: ({ rowData }) => rowData.extra?.[key] ?? '',
    deleteValue: ({ rowData }) => put(rowData, ''),
    pasteValue: ({ rowData, value, rowIndex }) => put(rowData, String(original.pasteValue?.({ rowData: rowData.extra?.[key] ?? '', value, rowIndex }) ?? '')),
    isCellEmpty: ({ rowData }) => !rowData.extra?.[key],
  }
}

// ─── Désignation : texte, avec un accès direct au lien de la ligne s'il y en a un ───
const titleText = textCol(300)
const TitleInput = titleText.component as ComponentType<CellProps<string, unknown>>

const TitleCell = memo((p: CellProps<CprdRow, unknown>) => {
  const row = useRef(p.rowData)
  row.current = p.rowData
  const { setRowData } = p
  const setTitle = useCallback((v: string) => setRowData({ ...row.current, title: v }), [setRowData])
  const href = !p.focus ? safeHref(p.rowData.link) : null
  // Ligne de titre : le texte, en gras, court sur toute la largeur de la ligne (le champ reprend la main à la saisie)
  const heading = !!p.rowData.heading && !p.focus
  return (
    <span className={cx('cprd-titlecell', href && 'has-link', heading && 'is-heading')}>
      <TitleInput {...p} rowData={p.rowData.title} setRowData={setTitle as never} columnData={titleText.columnData} />
      {heading && <span className={cx('cprd-heading-text', !p.rowData.title && 'is-empty')}>{p.rowData.title || 'Titre de la section…'}</span>}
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

// ─── N° d'ordre imposé (colonne Num) : tapé, il remplace le n° d'ordre automatique ; vide, celui du N° s'affiche en gris ───
const numText = textCol(6, (v) => v.replace(/\D/g, ''))
const NumInput = numText.component as ComponentType<CellProps<string, unknown>>
type NumData = { auto: (r: CprdRow) => string; digits: number; dups: Map<string, string> }
const NumCell = memo((p: CellProps<CprdRow, NumData>) => {
  const row = useRef(p.rowData)
  row.current = p.rowData
  const { setRowData } = p
  const set = useCallback((v: string | null) => setRowData({ ...row.current, num: numOf(v) || undefined }), [setRowData])
  const free = !p.focus && !p.rowData.num && !p.rowData.heading
  const auto = free ? p.columnData.auto(p.rowData) || (p.rowData.ref.trim() ? '—' : '') : ''
  const shown = !p.focus && p.rowData.num ? p.rowData.num.padStart(p.columnData.digits, '0') : ''
  const dup = p.columnData.dups.get(p.rowData.id)
  return (
    <span
      className={cx('cprd-titlecell', (auto || shown) && 'is-autoref', dup && 'is-dupnum')}
      title={
        dup ? dup : p.rowData.num
          ? 'N° imposé : il remplace le n° automatique (effacez-le pour revenir à l’automatique)'
          : auto === '—'
            ? 'N° hors format : tapez un n° pour le recomposer, ou « Renuméroter »'
            : auto
              ? 'N° automatique : tapez un n° pour l’imposer'
              : undefined
      }
    >
      <NumInput {...p} rowData={p.rowData.num ?? ''} setRowData={set as never} columnData={numText.columnData} />
      {(auto || shown) && <span className={cx('cprd-autoref', shown && 'is-forced')}>{shown || auto}</span>}
      {dup && <span className="sr-only">{dup}</span>}
    </span>
  )
})
type RefData = Pick<GridCtx, 'replaced' | 'older' | 'codes'> & { sep: string; joker: string; numAt: number; dups: Map<string, { id: string; label: string }[]>; numDups: Map<string, string> }

const RefCell = memo((p: CellProps<CprdRow, RefData>) => {
  const row = useRef(p.rowData)
  row.current = p.rowData
  const { setRowData } = p
  const set = useCallback((v: string) => setRowData({ ...row.current, ref: v }), [setRowData])
  const chained = p.columnData.replaced.has(p.rowData.id) || (p.columnData.older.get(p.rowData.id) ?? 0) > 0
  // N° automatique encore modifiable (non diffusé) : en gris, les codes manquants (XX) en orange
  const { sep, joker } = p.columnData
  const auto = !p.focus && !!p.rowData.ref_auto && !!p.rowData.ref && !p.rowData.sent && !chained && !!sep
  // Indice dans la codification : le N° s'affiche complet (« …-001-B »), l'indice repris de sa colonne
  const full = p.focus ? null : fullRefParts(p.rowData, p.columnData.codes)
  const parts = full ? full.segs : auto ? p.rowData.ref.split(sep) : []
  const missing = (auto || !!full) && !!joker && parts.some((s, i) => s === joker && (auto || i === full?.ind))
  const others = !p.focus && p.rowData.ref.trim() ? (p.columnData.dups.get(p.rowData.ref.trim().toUpperCase()) ?? []).filter((o) => o.id !== p.rowData.id) : []
  const numDup = p.focus ? undefined : p.columnData.numDups.get(p.rowData.id)
  const dup = others.length > 0
  return (
    <span
      className={cx('cprd-titlecell', chained && !p.focus && !full && 'has-refind', (auto || full) && 'is-autoref', full && !auto && 'is-fullref', dup && 'is-dupref', numDup && 'has-dupmark')}
      title={
        numDup
          ? `${p.rowData.ref}\n${numDup}`
          : dup
          ? `${p.rowData.ref}\n⚠️ N° déjà pris par ${others.map((o) => o.label).join(', ')}`
          : auto || full
            ? `${parts.join(sep)}\n${missing ? `${joker} = code manquant à renseigner` : auto ? 'N° automatique : il suit les codes du document jusqu’à la diffusion' : ''}${full ? `${missing || auto ? '\n' : ''}Indice repris de la colonne Indice` : ''}`
            : p.rowData.ref || undefined
      }
    >
      <RefInput {...p} rowData={p.rowData.ref} setRowData={set as never} columnData={refText.columnData} />
      {(auto || full) && (
        <span className="cprd-autoref" aria-hidden>
          {parts.map((s, i) => (
            <Fragment key={i}>
              {i > 0 && sep}
              {joker && s === joker && (auto || i === full?.ind) ? (
                <mark className="cprd-joker">{s}</mark>
              ) : full && i === full.ind ? (
                <span className="cprd-ref-indseg">{s}</span>
              ) : numDup && i === p.columnData.numAt ? (
                <b className="text-bad">{s}</b>
              ) : p.rowData.num && i === p.columnData.numAt ? (
                <b className="text-ink">{s}</b>
              ) : (
                s
              )}
            </Fragment>
          ))}
        </span>
      )}
      {(dup || numDup) && (
        <span className="cprd-dupmark" role="img" aria-label="N° en double">
          ⚠️
        </span>
      )}
      {chained && !p.focus && !full && p.rowData.indice && <span className="cprd-ref-ind">{p.rowData.indice}</span>}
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
  // Visas favorables neutres : la couleur reste pour les refus
  VSO: 'bg-paper text-ink-2',
  VAO: 'bg-paper text-ink-2',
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
type StateData = Pick<GridCtx, 'parties' | 'today' | 'replaced' | 'onRediffuse' | 'readOnly'>

/** État d'un document et son action (diffuser, nouvel indice) ; compact : boutons en icône (colonne collée à droite) */
function StateBody({ rowData, setRowData, data, compact }: { rowData: CprdRow; setRowData: (r: CprdRow) => void; data: StateData; compact?: boolean }) {
  const by = data.replaced.get(rowData.id)
  if (by != null) {
    return (
      <span className="cprd-replaced-pill" title={`Ancien indice : le document est passé à l’indice ${by}`}>
        → {by}
      </span>
    )
  }
  const { state, done, needed } = docState(rowData, data.parties, data.today)
  const late = state === 'late' ? lateDays(rowData, data.today) : 0
  // Lecture seule : l'état se lit, sans bouton
  const action = data.readOnly ? null : !rowData.sent ? (
    <button
      type="button"
      className={cx('cprd-mini', compact && 'is-icon')}
      title="Marquer diffusé (dans la GED) : date du jour"
      aria-label="Marquer diffusé aujourd’hui"
      onMouseDown={(e) => e.stopPropagation()}
      onClick={() => setRowData({ ...rowData, sent: data.today })}
    >
      {compact ? <Send size={12} strokeWidth={2.4} /> : <><Check size={12} strokeWidth={3} /> Diffusé</>}
    </button>
  ) : state === 'refused' ? (
    <button
      type="button"
      className={cx('cprd-mini', compact && 'is-icon')}
      title={`Créer l’indice ${nextIndice(rowData.indice)} sur une nouvelle ligne : l’indice ${rowData.indice || 'actuel'} reste visible, grisé`}
      aria-label={`Créer l’indice ${nextIndice(rowData.indice)}`}
      onMouseDown={(e) => e.stopPropagation()}
      onClick={() => data.onRediffuse(rowData.id)}
    >
      <RotateCcw size={12} strokeWidth={2.6} /> {compact ? nextIndice(rowData.indice) : `Indice ${nextIndice(rowData.indice)}`}
    </button>
  ) : null
  return (
    <>
      <StatePill state={state} label={compact && state === 'review' ? 'Visa' : undefined} extra={state === 'review' ? `${done}/${needed}` : late ? `+${late} j` : undefined} />
      {action}
    </>
  )
}

const StateCell = memo(({ rowData, setRowData, columnData }: CellProps<CprdRow, StateData>) => {
  if (!isDoc(rowData)) return <span />
  return (
    <span className="flex w-full items-center gap-1 px-1.5">
      <StateBody rowData={rowData} setRowData={setRowData} data={columnData} />
    </span>
  )
})

const LimitCell = memo(({ rowData, columnData }: CellProps<CprdRow, { visaWeeks: number }>) => {
  const lim = limitDate(rowData, columnData.visaWeeks)
  const beyond = beyondLimit(rowData, columnData.visaWeeks)
  return (
    <span className={cx('w-full px-2 text-right text-[0.8125rem] tabular-nums', beyond ? 'font-semibold text-warn' : 'text-ink-3')} title={beyond ? 'Diffusion prévue après la date limite : le document arrivera trop tard pour le chantier' : 'Besoin chantier, moins le circuit de visa et le délai de commande'}>
      {lim ? fmtShort(lim) : ''}
      {beyond && ' ⚠'}
    </span>
  )
})

type OpenData = { notes: Record<string, number>; onOpen: (id: string) => void; headingMenu: (id: string) => RowAction[]; state?: StateData }
const OpenCell = memo(({ rowData, setRowData, columnData }: CellProps<CprdRow, OpenData>) => {
  const n = columnData.notes[rowData.id] ?? 0
  // Ligne de titre : pas de fiche, un petit menu (redevenir un document, insérer un titre, supprimer)
  if (rowData.heading) return <HeadingMenu actions={() => columnData.headingMenu(rowData.id)} />
  const open = (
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
  // Sur ordinateur, l'état du document reste collé à droite, toujours visible
  if (!columnData.state) return open
  return (
    <span className="flex w-full items-center gap-1 pl-1.5">
      {isDoc(rowData) && <StateBody rowData={rowData} setRowData={setRowData} data={columnData.state} compact />}
      <span className="ml-auto">{open}</span>
    </span>
  )
})

/** « ⋯ » d'une ligne de titre : le menu s'ouvre par-dessus la page (la grille rogne ce qui dépasse de ses cases) */
function HeadingMenu({ actions }: { actions: () => RowAction[] }) {
  return (
    <PopMenu label="Actions du titre" className="cprd-open" actions={actions}>
      <MoreHorizontal size={14} />
    </PopMenu>
  )
}

/** Bouton qui ouvre un petit menu d'actions par-dessus la page */
function PopMenu({
  label,
  className,
  actions,
  children,
  drag,
}: {
  label: string
  className: string
  actions: () => RowAction[]
  children: ReactNode
  /** Poignée de déplacement : n° de la ligne, nombre de lignes, déplacement */
  drag?: { index: number; count: number; move: (from: number, to: number) => void } | null
}) {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null)
  const dragged = useRef(false)
  const box = useRef<HTMLDivElement>(null)
  const none = actions().length === 0
  useEffect(() => {
    if (!at) return
    const out = (e: PointerEvent) => !box.current?.contains(e.target as Node) && setAt(null)
    const key = (e: KeyboardEvent) => e.key === 'Escape' && setAt(null)
    document.addEventListener('pointerdown', out)
    document.addEventListener('keydown', key)
    return () => {
      document.removeEventListener('pointerdown', out)
      document.removeEventListener('keydown', key)
    }
  }, [at])
  if (none) return <span className={className}>{children}</span>
  return (
    <>
      <button
        type="button"
        className={className}
        title={label}
        aria-label={label}
        tabIndex={-1}
        aria-haspopup="menu"
        aria-expanded={!!at}
        data-count={drag?.count}
        style={drag ? { touchAction: 'none', cursor: 'grab' } : undefined}
        onMouseDown={(e) => e.stopPropagation()}
        onPointerDown={drag ? (e) => ((dragged.current = false), startRowDrag(e, drag.index, drag.move, () => (dragged.current = true))) : undefined}
        onClick={(e) => {
          // Fin d'un glisser : pas de menu
          if (dragged.current) return void (dragged.current = false)
          const r = e.currentTarget.getBoundingClientRect()
          setAt(at ? null : { x: Math.max(8, r.right - 230), y: r.bottom + 4 })
        }}
      >
        {children}
      </button>
      {at &&
        createPortal(
          <div ref={box} role="menu" className="cprd-popmenu" style={{ left: at.x, top: Math.min(at.y, window.innerHeight - 240) }}>
            {actions().map((a) => (
              <button
                key={a.label}
                type="button"
                role="menuitem"
                className={cx('cprd-popmenu-item', a.danger && 'is-danger')}
                onClick={() => {
                  setAt(null)
                  a.run()
                }}
              >
                {a.label}
              </button>
            ))}
          </div>,
          document.body,
        )}
    </>
  )
}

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
type GutterData = { onOpen: (id: string) => void; replaced: Map<string, string>; older: Map<string, number>; rowNo?: Map<string, number>; parties: CprdParty[]; today: string; visaWeeks: number }
const GutterCell = memo(({ rowData, rowIndex, columnData }: CellProps<CprdRow, GutterData>) => {
  const { rowMenu, moveRow, count } = useContext(GridActions)
  const href = safeHref(rowData.link)
  const old = columnData.replaced.has(rowData.id)
  const n = columnData.older.get(rowData.id) ?? 0
  // Repère d'état (○ ◐ ✓ ✕) et, sur l'étiquette figée, le détail utile : retard, visas, refus, date limite
  const doc = isDoc(rowData)
  const kind = doc ? markKind(rowData, columnData.parties, columnData.today, columnData.visaWeeks, old) : null
  const late = kind === 'late' ? lateDays(rowData, columnData.today) : 0
  const st = doc && (kind === 'review' || kind === 'refused') ? docState(rowData, columnData.parties, columnData.today) : null
  const refusedBy = kind === 'refused' ? columnData.parties.filter((p) => currentVisa(rowData, p.key) === 'REF').map((p) => p.key) : []
  const lim = kind === 'beyond' ? limitDate(rowData, columnData.visaWeeks) : null
  const info =
    kind === 'late' ? (
      <span className="cprd-freeze-info text-bad">+{late} j</span>
    ) : kind === 'refused' ? (
      <span className="cprd-freeze-info text-bad">REF {refusedBy.join(' ')}</span>
    ) : kind === 'review' && st ? (
      <span className="cprd-freeze-info text-ink-3">
        Visa {st.done}/{st.needed}
      </span>
    ) : kind === 'beyond' && lim ? (
      <span className="cprd-freeze-info text-warn">⚠ {fmtShort(lim)}</span>
    ) : null
  const markLabel = kind === 'late' ? `En retard de ${late} jour${late > 1 ? 's' : ''}` : kind ? MARK_LABEL[kind] : undefined
  return (
    <>
      <span data-row={rowIndex} className="contents">
        <PopMenu
          label={`Ligne ${columnData.rowNo?.get(rowData.id) ?? rowIndex + 1} : glisser pour déplacer, cliquer pour les actions`}
          className="cprd-gutter-no"
          actions={() => rowMenu(rowIndex)}
          drag={moveRow && !old && !isBlank(rowData) ? { index: rowIndex, count, move: moveRow } : null}
        >
          {rowData.heading && <span aria-hidden>🔖</span>}
          {kind && <StateMark kind={kind} label={markLabel} />}
          {columnData.rowNo?.get(rowData.id) ?? rowIndex + 1}
        </PopMenu>
      </span>
      {rowData.heading ? (
        <span className="cprd-freeze is-heading">
          <span className="cprd-freeze-text">{rowData.title}</span>
        </span>
      ) : isBlank(rowData) ? (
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
            {/* N° en petit, coupé à gauche (on lit sa fin : …FLI-PLA-003), l'indice à côté ; le titre dessous */}
            <span className={cx('cprd-freeze-text', old && 'is-old', rowData.ref && 'has-ref')}>
              {rowData.ref ? (
                <>
                  <span className="cprd-freeze-ref">
                    <span className="cprd-freeze-reftext">
                      <bdi>{rowData.ref}</bdi>
                    </span>
                    {rowData.indice && (
                      <span className="cprd-freeze-ind" title={n > 0 ? `${n} ancien${n > 1 ? 's' : ''} indice${n > 1 ? 's' : ''}` : undefined}>
                        {rowData.indice}
                        {n > 0 && <span className="cprd-freeze-n">+{n}</span>}
                      </span>
                    )}
                    {info}
                  </span>
                  <span className="cprd-freeze-title">{rowData.title || <i>Sans titre</i>}</span>
                </>
              ) : (
                <>
                  {rowData.indice && (
                    <span className="cprd-freeze-ind" title={n > 0 ? `${n} ancien${n > 1 ? 's' : ''} indice${n > 1 ? 's' : ''}` : undefined}>
                      {rowData.indice}
                      {n > 0 && <span className="cprd-freeze-n">+{n}</span>}
                    </span>
                  )}{' '}
                  {rowData.title || <i>Sans titre</i>}
                </>
              )}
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
export interface RowAction {
  label: string
  run: () => void
  danger?: boolean
}
/** Actions propres au CPRD (titres) glissées dans le menu du clic droit et à côté du bouton « Ajouter » */
const GridActions = createContext<{ rowMenu: (rowIndex: number) => RowAction[]; addHeading: () => void; headingAt: number | null; moveRow: ((from: number, to: number) => void) | null; count: number }>({
  rowMenu: () => [],
  addHeading: () => {},
  headingAt: null,
  moveRow: null,
  count: 0,
})

/**
 * Glisser le n° d'une ligne pour la déplacer (souris ou doigt) : un trait bleu montre où elle sera posée.
 * Les écouteurs sont sur la fenêtre : la grille ne dessine que les lignes visibles, la poignée peut disparaître en route.
 */
const ROW_H = 32
function startRowDrag(e: React.PointerEvent<HTMLElement>, from: number, move: (from: number, to: number) => void, onDragged: () => void) {
  if (e.button !== 0) return
  const el = e.currentTarget
  const row = el.closest('.dsg-row') as HTMLElement | null
  const box = el.closest('.dsg-container') as HTMLElement | null
  if (!row || !box) return
  const y0 = e.clientY
  const top0 = row.getBoundingClientRect().top
  const scroll0 = box.scrollTop
  const count = Number(el.dataset.count) || 1
  let to = from
  let line: HTMLDivElement | null = null
  const place = (ev: PointerEvent) => {
    const dy = ev.clientY - y0 + (box.scrollTop - scroll0)
    if (!line && Math.abs(dy) < 6) return
    if (!line) {
      line = document.createElement('div')
      line.className = 'cprd-drop-line'
      document.body.appendChild(line)
      row.classList.add('cprd-row-dragging')
      document.body.classList.add('cprd-dragging')
      onDragged()
    }
    ev.preventDefault()
    to = Math.max(0, Math.min(count - 1, from + Math.round(dy / ROW_H)))
    const r = box.getBoundingClientRect()
    // Près d'un bord : la grille défile
    if (ev.clientY > r.bottom - 36) box.scrollTop += 14
    else if (ev.clientY < r.top + 70) box.scrollTop -= 14
    const y = top0 - (box.scrollTop - scroll0) + (to - from + (to > from ? 1 : 0)) * ROW_H
    line.style.cssText = `left:${r.left}px;width:${r.width}px;top:${Math.max(r.top, Math.min(r.bottom, y)) - 1}px;display:${to === from ? 'none' : 'block'}`
  }
  const end = (ev: PointerEvent) => {
    window.removeEventListener('pointermove', place)
    window.removeEventListener('pointerup', end)
    window.removeEventListener('pointercancel', end)
    if (!line) return
    line.remove()
    row.classList.remove('cprd-row-dragging')
    document.body.classList.remove('cprd-dragging')
    if (ev.type === 'pointerup' && to !== from) move(from, to)
  }
  window.addEventListener('pointermove', place, { passive: false })
  window.addEventListener('pointerup', end)
  window.addEventListener('pointercancel', end)
}

// Menu du clic droit : celui de la grille (copier, insérer, supprimer…), en français, précédé des actions des titres
function ContextMenuFr({ clientX, clientY, items, cursorIndex, close }: ContextMenuComponentProps) {
  const { rowMenu } = useContext(GridActions)
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const out = (e: MouseEvent) => {
      if (!box.current?.contains(e.target as Node)) close()
    }
    document.addEventListener('mousedown', out)
    return () => document.removeEventListener('mousedown', out)
  }, [close])
  const extra = rowMenu(cursorIndex.row)
  return (
    <div className="dsg-context-menu" style={{ left: `${clientX}px`, top: `${clientY}px` }} ref={box}>
      {extra.map((a) => (
        <div
          key={a.label}
          className="dsg-context-menu-item"
          onClick={() => {
            a.run()
            close()
          }}
        >
          {a.label}
        </div>
      ))}
      {extra.length > 0 && <div className="cprd-menu-sep" aria-hidden />}
      {items.map((item) => (
        <div key={item.type} onClick={item.action} className="dsg-context-menu-item">
          {MENU[item.type]}
          {'fromRow' in item ? (
            <b>
              {' '}
              {item.fromRow + 1} à {item.toRow + 1}
            </b>
          ) : null}
        </div>
      ))}
    </div>
  )
}

// Sous la grille : « Ajouter n ligne(s) », et « 🔖 Titre » au-dessus de la ligne choisie (sinon à la fin)
function AddRows({ addRows }: AddRowsComponentProps) {
  const { addHeading, headingAt } = useContext(GridActions)
  const [value, setValue] = useState(1)
  const [raw, setRaw] = useState('1')
  return (
    <div className="dsg-add-row">
      <button type="button" className="dsg-add-row-btn" onClick={() => addRows(value)}>
        Ajouter
      </button>
      <input
        className="dsg-add-row-input"
        value={raw}
        type="number"
        min={1}
        aria-label="Nombre de lignes à ajouter"
        onBlur={() => setRaw(String(value))}
        onChange={(e) => {
          setRaw(e.target.value)
          setValue(Math.max(1, Math.round(parseInt(e.target.value) || 0)))
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') addRows(value)
        }}
      />
      <span>ligne(s)</span>
      <span className="cprd-add-sep" aria-hidden />
      <button
        type="button"
        className="dsg-add-row-btn cprd-add-heading"
        onClick={addHeading}
        title={`${headingAt ? `Insérer un titre au-dessus de la ligne ${headingAt}` : 'Ajouter un titre à la fin'} : il structure le CPRD (Fondations, Superstructure…), sans N° ni compte. Clic droit ou appui sur le numéro d’une ligne : « Insérer un titre au-dessus »`}
      >
        <span aria-hidden>🔖</span> Titre
        {headingAt && <span className="cprd-add-at">↑{headingAt}</span>}
      </button>
    </div>
  )
}

/** Largeurs d'origine (ordinateur / téléphone) */
const DEFAULT_W: Record<string, [number, number]> = {
  ref: [96, 66],
  title: [300, 170],
  kind: [128, 112],
  lot: [86, 74],
  level: [76, 66],
  trigram: [78, 70],
  num: [62, 54],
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
/** Gouttière : repère d'état et n° de ligne */
const GUTTER_W = 40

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
  // Colonnes Lot et Niveau : dès que la liste existe (ou qu'un document en porte un) ; en-têtes aux noms de la codification
  const hasLot = ctx.codes.lots.length > 0 || rows.some((r) => r.lot)
  const hasLevel = ctx.codes.levels.length > 0 || rows.some((r) => r.level)
  const nameOf = (key: string, fallback: string) => ctx.codes.fields.find((f) => f.key === key)?.label || fallback
  // Colonne Num : avec la numérotation automatique (n° d'ordre dans le N°), ou dès qu'un n° est imposé
  const hasNum = (!!ctx.codes.format && ctx.codes.fields.some((f) => f.mode === 'num' && f.inRef)) || rows.some((r) => r.num)
  // N° en double : pour chacun, les lignes qui le portent (« ligne 4 · Fiche technique… »)
  const dups = useMemo(() => {
    const set = duplicateRefs(rows, ctx.replaced)
    const map = new Map<string, { id: string; label: string }[]>()
    rows.forEach((r, i) => {
      const k = r.ref.trim().toUpperCase()
      if (!set.has(k) || !isDoc(r) || ctx.replaced.has(r.id)) return
      map.set(k, [...(map.get(k) ?? []), { id: r.id, label: `la ligne ${ctx.rowNo?.get(r.id) ?? i + 1} (${r.title.trim().slice(0, 40)})` }])
    })
    return map
  }, [rows, ctx.replaced, ctx.rowNo])
  const extras = useMemo(
    () =>
      extraListFields(ctx.codes).map((f) => ({
        field: f,
        data: { options: (f.codes ?? []).map((c) => c.code), labels: codeLabels(f.codes ?? []), placeholder: (f.codes ?? []).slice(0, 3).map((c) => c.code).join(', ') + '…', noun: f.label.toLowerCase(), upper: true } as KindData,
      })),
    [ctx.codes],
  )

  // Largeur d'une colonne : réglée par l'utilisateur, sinon celle d'origine ; Observations prend la place restante
  // N° composés (TIL-PLD-PLA-LOT11-R1-001) : colonne N° élargie d'office à la longueur d'un N° type
  const refChars = ctx.codes.format ? refExample(ctx.codes, 'ABC').length : 0
  const size = useCallback(
    (id: string, grow = 0) => {
      const def = DEFAULT_W[id.startsWith('visa-') ? 'visa' : id.startsWith('x-') ? 'level' : id] ?? [100, 90]
      const auto = id === 'ref' && refChars ? Math.min(phone ? 140 : 260, Math.round(refChars * 7.4 + 22)) : 0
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
        columnData: {
          replaced: ctx.replaced,
          older: ctx.older,
          codes: ctx.codes,
          sep: ctx.codes.format?.sep ?? '',
          joker: ctx.codes.format?.joker ?? '',
          numAt: ctx.codes.fields.filter((f) => f.inRef).findIndex((f) => f.mode === 'num'),
          dups,
          numDups: ctx.numDups,
        } satisfies RefData,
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
      { ...keyColumn<CprdRow, 'kind'>('kind', kindCol(kindData)), id: 'kind', title: head('kind', nameOf('kind', 'Type'), ctx.codes.types.length ? 'Type du document : code de la codification du projet' : 'Type du document : Plan, Note de calcul… ou un type à vous'), ...size('kind') },
      ...(hasLot ? [{ ...keyColumn<CprdRow, 'lot'>('lot', kindCol(lotData) as never), id: 'lot', title: head('lot', nameOf('lot', 'Lot'), 'Lot concerné par le document (codification du projet) ; les nouvelles lignes reçoivent le lot de la fiche'), ...size('lot') }] : []),
      ...(hasLevel ? [{ ...keyColumn<CprdRow, 'level'>('level', kindCol(levelData) as never), id: 'level', title: head('level', nameOf('level', 'Niveau'), 'Étage concerné par le document (codification du projet)'), ...size('level') }] : []),
      ...extras.map(({ field, data }) => ({
        ...(extraColumn(field.key, kindCol(data) as never) as object),
        id: `x-${field.key}`,
        title: head(`x-${field.key}`, field.label, `${field.label} : code de la codification du projet`),
        ...size(`x-${field.key}`),
      })) as Column<CprdRow, unknown>[],
      ...(hasNum
        ? [
            {
              id: 'num',
              title: head('num', nameOf('num', 'Num') === 'N° d’ordre' ? 'Num' : nameOf('num', 'Num'), 'N° d’ordre : tapez un n° (de plan…) pour l’imposer dans le N° ; vide, le n° automatique s’affiche en gris'),
              ...size('num'),
              component: NumCell as never,
              columnData: { auto: (r: CprdRow) => refNumberText(r.ref, ctx.codes), digits: ctx.codes.format?.digits ?? 3, dups: ctx.numDups } satisfies NumData,
              copyValue: ({ rowData }: { rowData: CprdRow }) => rowData.num ?? '',
              pasteValue: ({ rowData, value }: { rowData: CprdRow; value: string }) => ({ ...rowData, num: numOf(value) || undefined }),
              deleteValue: ({ rowData }: { rowData: CprdRow }) => ({ ...rowData, num: undefined }),
              isCellEmpty: ({ rowData }: { rowData: CprdRow }) => !rowData.num,
            },
          ]
        : []),
      { ...keyColumn<CprdRow, 'trigram'>('trigram', textCol(12, (v) => v.toUpperCase().trim())), id: 'trigram', title: head('trigram', nameOf('trigram', 'Émetteur'), 'Trigramme : code émetteur de diffusion'), ...size('trigram') },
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
      {
        ...keyColumn<CprdRow, 'planned'>('planned', dateCol),
        id: 'planned',
        title: head('planned', 'Prévu le', 'Date de diffusion prévue'),
        ...size('planned'),
        // Dépassée sans diffusion : en rouge ; une fois diffusé, en retrait
        cellClassName: ({ rowData }: { rowData: CprdRow | undefined }) => (!rowData || !isDoc(rowData) ? undefined : rowData.sent ? 'cprd-d-past' : rowData.planned && rowData.planned < ctx.today ? 'cprd-d-late' : undefined),
      },
      {
        ...keyColumn<CprdRow, 'sent'>('sent', dateCol),
        id: 'sent',
        title: head('sent', 'Diffusé le', 'Date de diffusion réelle (dans la GED)'),
        ...size('sent'),
        cellClassName: ({ rowData }: { rowData: CprdRow | undefined }) => (rowData?.sent ? 'cprd-d-sent' : undefined),
      },
      {
        id: 'state',
        title: head('state', 'État'),
        ...size('state'),
        component: StateCell as never,
        columnData: { parties: ctx.parties, today: ctx.today, replaced: ctx.replaced, onRediffuse: ctx.onRediffuse, readOnly: ctx.readOnly } satisfies StateData,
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
    // Sur ordinateur, l'état est collé à droite (toujours visible) ; sur téléphone, il garde sa colonne
    if (!phone) cols.splice(cols.findIndex((c) => c.id === 'state'), 1)
    // Un ancien indice se lit mais ne se modifie plus (seules ses remarques, dans la fiche) ; N°, désignation et indice barrés
    const replaced = ctx.replaced
    const strike = new Set(['ref', 'title', 'indice'])
    // Ligne de titre : seule sa désignation se saisit, elle court sur toute la ligne
    return cols.map((c) => {
      const base = c.disabled
      const own = c.id === 'title'
      const off = (r: CprdRow | undefined) => !r || ctx.readOnly || replaced.has(r.id) || (!own && !!r.heading)
      return {
        ...c,
        disabled:
          typeof base === 'function'
            ? // Ligne absente : la case active peut pointer un instant au-delà des lignes (après un Annuler qui en retire)
              (o: { rowData: CprdRow | undefined; rowIndex: number }) => off(o.rowData) || base(o as { rowData: CprdRow; rowIndex: number })
            : base === true
              ? true
              : ({ rowData }: { rowData: CprdRow | undefined }) => off(rowData),
        cellClassName: own
          ? ({ rowData }: { rowData: CprdRow | undefined }) => (rowData?.heading ? 'cprd-cell-heading' : rowData && replaced.has(rowData.id) ? 'cprd-strike' : undefined)
          : strike.has(c.id ?? '')
            ? ({ rowData }: { rowData: CprdRow | undefined }) => (rowData && replaced.has(rowData.id) ? 'cprd-strike' : undefined)
            : c.cellClassName,
      }
    })
  }, [ctx.numDups, ctx.parties, ctx.today, ctx.showVisas, ctx.showPlanning, ctx.visaWeeks, ctx.replaced, ctx.older, ctx.expanded, ctx.showOld, ctx.onToggleHistory, ctx.onRediffuse, kindData, lotData, levelData, hasLot, hasLevel, size, head, ctx.codes.format, ctx.codes.fields, extras, hasNum, dups, ctx.codes, ctx.readOnly, phone])

  // ─── Lignes de titre : insérer, transformer, supprimer (toujours par onChange, donc annulables) ───
  const grid = useRef<DataSheetGridRef>(null)
  const rowsNow = useRef(rows)
  rowsNow.current = rows
  const [selRow, setSelRow] = useState<string | null>(null)
  const titleCol = columns.findIndex((c) => c.id === 'title')
  const insertHeading = useCallback(
    (index: number) => {
      const cur = rowsNow.current
      const at = Math.max(0, Math.min(index, cur.length))
      onChange([...cur.slice(0, at), newHeading(), ...cur.slice(at)])
      // La désignation du titre est prête à la saisie
      requestAnimationFrame(() => grid.current?.setActiveCell({ col: Math.max(0, titleCol), row: at }))
    },
    [onChange, titleCol],
  )
  const setRow = useCallback((id: string, fn: (r: CprdRow) => CprdRow) => onChange(rowsNow.current.map((r) => (r.id === id ? fn(r) : r))), [onChange])
  const headingAllowed = useCallback(
    (r: CprdRow) => !isBlank(r) && canBeHeading(r, rowsNow.current) && !ctx.replaced.has(r.id) && !(ctx.older.get(r.id) ?? 0),
    [ctx.replaced, ctx.older],
  )
  // Déplacer une ligne : parmi les lignes affichées (sous un filtre, elle se pose à côté de la ligne visée dans le CPRD entier)
  const onMoveRow = ctx.onMoveRow
  const moveRow = useMemo(
    () =>
      ctx.readOnly || !onMoveRow
        ? null
        : (from: number, to: number) => {
            const cur = rowsNow.current
            const r = cur[from]
            const anchor = cur[Math.max(0, Math.min(to, cur.length - 1))]
            if (r && anchor && r.id !== anchor.id) onMoveRow(r.id, anchor.id, to > from)
          },
    [ctx.readOnly, onMoveRow],
  )
  const moveMenu = useCallback(
    (index: number): RowAction[] => {
      if (!moveRow) return []
      const cur = rowsNow.current
      // Dernière ligne utile : on ne descend pas sous les lignes vides de fin de tableau
      const last = cur.reduce((n, r, k) => (isBlank(r) && !r.heading ? n : k), -1)
      return [
        ...(index > 0 ? [{ label: '⬆️ Monter la ligne', run: () => moveRow(index, index - 1) }] : []),
        ...(index < last ? [{ label: '⬇️ Descendre la ligne', run: () => moveRow(index, index + 1) }] : []),
      ]
    },
    [moveRow],
  )
  const headingMenu = useCallback(
    (id: string): RowAction[] => {
      const i = rowsNow.current.findIndex((r) => r.id === id)
      if (ctx.readOnly) return []
      return [
        ...moveMenu(i),
        { label: '📄 Transformer en document', run: () => setRow(id, (r) => toDocument(r, ctx.trigram)) },
        { label: '🔖 Insérer un titre au-dessus', run: () => insertHeading(i) },
        { label: '🗑️ Supprimer le titre', run: () => onChange(rowsNow.current.filter((r) => r.id !== id)), danger: true },
      ]
    },
    [setRow, insertHeading, onChange, ctx.trigram, ctx.readOnly, moveMenu],
  )
  const rowMenu = useCallback(
    (index: number): RowAction[] => {
      const r = rowsNow.current[index]
      if (!r || ctx.readOnly) return []
      const canUp = isDoc(r) && !ctx.replaced.has(r.id)
      const up = nextIndice(r.indice)
      const out: RowAction[] = [
        ...(canUp
          ? [
              { label: `🔼 Passer à l’indice ${up === r.indice ? 'suivant…' : up}`, run: () => ctx.onNextIndice(r.id) },
              { label: `📎 Indice ${up === r.indice ? 'suivant' : up} avec PDF, date, commentaire…`, run: () => ctx.onRediffuse(r.id) },
            ]
          : []),
        ...(isBlank(r) && !r.heading ? [] : moveMenu(index)), { label: '🔖 Insérer un titre au-dessus', run: () => insertHeading(index) }]
      if (r.heading) out.push({ label: '📄 Transformer en document', run: () => setRow(r.id, (x) => toDocument(x, ctx.trigram)) })
      else if (headingAllowed(r)) out.push({ label: '🔖 Transformer en titre', run: () => setRow(r.id, toHeading) })
      return out
    },
    [insertHeading, setRow, headingAllowed, ctx.trigram, ctx.readOnly, ctx.replaced, ctx.onNextIndice, ctx.onRediffuse, moveMenu],
  )
  // « 🔖 Titre » : au-dessus de la dernière ligne choisie, sinon après le dernier document
  const selIndex = selRow ? rows.findIndex((r) => r.id === selRow) : -1
  const addHeading = useCallback(() => {
    const cur = rowsNow.current
    const i = selRow ? cur.findIndex((r) => r.id === selRow) : -1
    insertHeading(i >= 0 ? i : cur.reduce((n, r, k) => (isBlank(r) && !r.heading ? n : k + 1), 0))
  }, [selRow, insertHeading])
  // N° de ligne affiché : celui du CPRD entier, même sous un filtre
  const rowNo = useCallback((r: CprdRow | undefined, i: number) => (r && ctx.rowNo?.get(r.id)) || i + 1, [ctx.rowNo])
  const actions = useMemo(
    () => ({ rowMenu, addHeading, headingAt: selIndex >= 0 ? rowNo(rows[selIndex], selIndex) : null, moveRow, count: rows.length }),
    [rowMenu, addHeading, selIndex, rowNo, rows, moveRow],
  )

  // Colonne collée à droite : la fiche du document ; sur ordinateur, son état et son action aussi
  const sticky = useMemo(() => {
    const state: StateData | undefined = phone ? undefined : { parties: ctx.parties, today: ctx.today, replaced: ctx.replaced, onRediffuse: ctx.onRediffuse, readOnly: ctx.readOnly }
    const w = phone ? 40 : 172
    return { component: OpenCell as never, columnData: { notes: ctx.notes, onOpen: ctx.onOpen, headingMenu, state } satisfies OpenData, basis: w, grow: 0, minWidth: w }
  }, [ctx.notes, ctx.onOpen, headingMenu, phone, ctx.parties, ctx.today, ctx.replaced, ctx.onRediffuse, ctx.readOnly])
  const gutter = useMemo(
    () => ({
      component: GutterCell as never,
      columnData: { onOpen: ctx.onOpen, replaced: ctx.replaced, older: ctx.older, rowNo: ctx.rowNo, parties: ctx.parties, today: ctx.today, visaWeeks: ctx.visaWeeks } satisfies GutterData,
      basis: GUTTER_W,
      minWidth: GUTTER_W,
      title: (
        <>
          <div className="dsg-corner-indicator" />
          <span className="cprd-freeze cprd-freeze-head" onMouseDown={(e) => e.stopPropagation()}>
            N° · Document
          </span>
        </>
      ),
    }),
    [ctx.onOpen, ctx.replaced, ctx.older, ctx.rowNo, ctx.parties, ctx.today, ctx.visaWeeks],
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
      if (cell) setSelRow(rowsNow.current[cell.row]?.id ?? null)
      if (!cell || cell.col < 2) return
      requestAnimationFrame(() => {
        const outer = box.current?.querySelector<HTMLElement>('.dsg-container')
        const active = box.current?.querySelector<HTMLElement>('.dsg-active-cell')
        if (!outer || !active || outer.scrollLeft <= frozenAt.current) return
        const left = active.offsetLeft - GUTTER_W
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
    ({ rowData }: { rowData: CprdRow }) =>
      rowData.heading
        ? 'cprd-row-heading'
        : ctx.replaced.has(rowData.id)
          ? 'cprd-row-old'
          : isDoc(rowData)
            ? cx(`st-${docState(rowData, ctx.parties, ctx.today).state}`, beyondLimit(rowData, ctx.visaWeeks) && 'is-beyond')
            : undefined,
    [ctx.visaWeeks, ctx.replaced, ctx.parties, ctx.today],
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
    if (!row || !isDoc(row) || !el || !box) {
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
        ctx.onDropFiles([...e.dataTransfer.files], row && isDoc(row) ? row.id : null)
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
      <GridActions.Provider value={actions}>
      <DynamicDataSheetGrid<CprdRow>
        ref={grid}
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
        addRowsComponent={ctx.readOnly ? false : AddRows}
        lockRows={!!ctx.readOnly}
        contextMenuComponent={ContextMenuFr}
        onScroll={onScroll}
        onActiveCellChange={onActiveCellChange}
        rowClassName={rowClassName}
      />
      </GridActions.Provider>
    </div>
  )
}
