// CPRD d'une entreprise : la grille de ses documents, partagée entre l'entreprise et l'entreprise générale
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { Check, ChevronLeft, CloudOff, Copy, Download, ExternalLink, Info, MoreHorizontal, Plus, RefreshCw, Send, Settings2, Undo2, X } from 'lucide-react'
import { api, errorMessage } from '../../data'
import { useAuth } from '../../data/auth'
import {
  addDays,
  duplicateNums,
  freeNumAfter,
  orderNo,
  DEFAULT_PARTIES,
  EMPTY_CODES,
  autoRefs,
  refExample,
  codesUsage,
  rowsChange,
  sheetLotCode,
  type CprdCodes,
  fmtFr,
  inviteUrl,
  isBlank,
  isDoc,
  pruneHeadings,
  kpis,
  mergeVisible,
  newRow,
  chainOf,
  cmpIndice,
  currentOf,
  insertIndice,
  nextIndice,
  newIndiceRow,
  versionIndex,
  partyKey,
  stampRows,
  todayIso,
  type CprdNote,
  type CprdParty,
  type CprdRow,
  type CprdSheet,
  type CprdStatus,
  lotText,
  staffOf,
} from '../../lib/cprd'
import { useProjectContext } from '../../lib/projectContext'
import { createStore, useStore as useZustand } from 'zustand'
import { temporal } from 'zundo'
import { groupEdits } from '../../lib/history'
import { UndoRedo } from '../../components/UndoRedo'
import { personName } from '../../lib/person'
import { StaffAvatars } from './Staff'
import { Button, Dialog, EmptyState, ErrorBox, Field, Loading, Menu, MenuItem, Spinner, cx } from '../../components/ui'
import { ask, askText, notice } from '../../components/confirm'
import { CprdGrid, useColumnWidths, type GridCtx } from './CprdGrid'
import { FilterBar, FilterResult, NO_FILTER, ViewMenu, isFiltered, kindCounts, matchRow, type CprdFilter } from './Filters'
import { IndiceDialog, type IndiceOp, type IndiceRequest } from './IndiceDialog'
import { RowPanel } from './RowPanel'
import { CodesEditor } from './CodesEditor'
import { StateChips, StatusChip } from './parts'
import { ago, copyText } from './CprdProject'
import { SendDialog } from './SendDialog'

type SaveState = 'saved' | 'dirty' | 'saving' | 'error' | 'conflict'

const COLS_KEY = 'batimatch:cprd-cols'
const readCols = (): { visas: boolean; planning: boolean } => {
  try {
    return { visas: true, planning: false, ...JSON.parse(localStorage.getItem(COLS_KEY) ?? '{}') }
  } catch {
    return { visas: true, planning: false }
  }
}

/** Lignes vides (sans visa) : pas enregistrées, où qu'elles soient dans la grille */
const withoutBlank = (rows: CprdRow[]) => rows.filter((r) => !isBlank(r) || Object.keys(r.visas).length > 0)

/** Historique des lignes d'un CPRD : zundo sur une petite réserve propre à la page */
function rowHistory() {
  const edits = groupEdits(800)
  const store = createStore<{ rows: CprdRow[] }>()(
    temporal(() => ({ rows: [] as CprdRow[] }), {
      limit: 100,
      equality: (a, b) => a.rows === b.rows,
      handleSet: (handleSet) => edits.wrap(handleSet),
    }),
  )
  return { store, edits }
}

const withBlankRows = (rows: CprdRow[], trigram: string) => (rows.length ? rows : Array.from({ length: 6 }, () => newRow(trigram)))

/** Motif du renvoi « à reprendre » : il part à l'entreprise par e-mail */
const askReason = (company: string, reopen: boolean) =>
  askText(`${reopen ? `Rouvrir le CPRD de ${company} ?` : `Renvoyer le CPRD de ${company} à reprendre ?`} Il repasse en préparation. Dites à l’entreprise quoi corriger : elle le reçoit par e-mail.`, {
    ok: reopen ? '🔓 Rouvrir et prévenir' : '↩️ Renvoyer et prévenir',
    placeholder: 'Ex. Ajoutez les notes de calcul et décalez les plans de réservation avant le 15/01.',
    min: 3,
    suggestions: ['Documents manquants.', 'Dates à revoir.', 'Trigrammes à corriger.'],
  })

export default function CprdSheetPage() {
  const { sid = '' } = useParams()
  const { userId } = useAuth()
  const nav = useNavigate()
  const [sheet, setSheet] = useState<CprdSheet | null | undefined>(undefined)
  const [rows, setRows] = useState<CprdRow[]>([])
  const [error, setError] = useState<string | null>(null)
  const [saveState, setSaveState] = useState<SaveState>('saved')
  const [notes, setNotes] = useState<CprdNote[]>([])
  // « ?doc= » (suivi avancé) : ouvre directement ce document
  const [openRow, setOpenRow] = useState<string | null>(() => new URLSearchParams(window.location.hash.split('?')[1] ?? '').get('doc'))
  const [settings, setSettings] = useState(false)
  const [sending, setSending] = useState(false)
  const [cols, setCols] = useState(readCols)
  const [busy, setBusy] = useState(false)
  const [copied, setCopied] = useState(false)
  const [height, setHeight] = useState(480)
  const [filter, setFilterState] = useState<CprdFilter>(NO_FILTER)
  const [helpOpen, setHelpOpen] = useState(false)
  const [toastState, setToastState] = useState<{ text: string; action?: { label: string; run: () => void }; ms: number; warn?: boolean } | null>(null)
  const setToast = useCallback((text: string | null, action?: { label: string; run: () => void }, ms = 2600, warn = false) => setToastState(text ? { text, action, ms, warn } : null), [])
  const toast = toastState?.text ?? null
  useEffect(() => {
    if (!toastState) return
    const t = window.setTimeout(() => setToastState(null), toastState.ms)
    return () => window.clearTimeout(t)
  }, [toastState])
  // Indices : anciens indices masqués par défaut (choix gardé sur l'appareil), dépliables document par document
  const [showOld, setShowOld] = useState(() => {
    try {
      return localStorage.getItem('batimatch:cprd-old') === '1'
    } catch {
      return false
    }
  })
  const toggleOld = () =>
    setShowOld((v) => {
      try {
        localStorage.setItem('batimatch:cprd-old', v ? '0' : '1')
      } catch {
        /* ignoré */
      }
      return !v
    })
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set())
  // Indices remplacés pendant cette visite : ils restent visibles sous le nouveau jusqu'au rechargement
  const [indiceReq, setIndiceReq] = useState<IndiceRequest | null>(null)
  const { widths, resize, reset: resetWidths } = useColumnWidths()
  const gridBox = useRef<HTMLDivElement>(null)
  // Lignes ajoutées ou modifiées sous un filtre : elles restent affichées jusqu'au prochain changement de filtre
  const keep = useRef(new Set<string>())
  const dupSeen = useRef(new Set<string>())
  const setFilter = useCallback((f: CprdFilter) => {
    dupSeen.current.clear()
    keep.current = new Set()
    setFilterState(f)
  }, [])
  // Qui modifie : l'entreprise, ou l'entreprise générale
  const author = useRef('')

  // État d'enregistrement gardé hors du rendu : les minuteries et les rechargements le lisent à jour
  const live = useRef({ rows: [] as CprdRow[], version: 1, dirty: false, saving: false, blocked: false, timer: 0 })
  // Codification du projet : la numérotation automatique s'applique à chaque modification
  const codesRef = useRef<CprdCodes>(EMPTY_CODES)
  codesRef.current = sheet?.codes ?? EMPTY_CODES
  // Contact de l'entreprise en lecture seule : il consulte et commente, sans rien modifier
  const readOnlyRef = useRef(false)
  readOnlyRef.current = !!sheet?.readonly
  const today = todayIso()
  // Annuler / Rétablir : historique des lignes tenu par zundo, comme le DPGF
  const [hist] = useState(() => rowHistory())
  const canUndo = useZustand(hist.store.temporal, (t) => t.pastStates.length > 0)
  const canRedo = useZustand(hist.store.temporal, (t) => t.futureStates.length > 0)

  const apply = useCallback((s: CprdSheet) => {
    setSheet(s)
    const rs = withBlankRows(s.rows, s.trigram)
    setRows(rs)
    // Version relue (ouverture, modification de l'autre partie) : l'historique repart de zéro
    hist.store.setState({ rows: rs })
    hist.store.temporal.getState().clear()
    live.current.rows = rs
    live.current.version = s.version
    live.current.dirty = false
    live.current.blocked = false
    setSaveState('saved')
  }, [hist])

  // Bandeau : Consultation ramène au projet de la fiche (propriétaire), CPRD reste sur son CPRD
  const setCtx = useProjectContext((x) => x.set)
  const sheetPid = sheet?.role === 'owner' ? sheet.project_id : null
  const sheetProject = sheet?.project_name ?? ''
  useEffect(() => {
    if (!sheetPid) return
    const cur = useProjectContext.getState().ctx
    if (cur?.pid === sheetPid) return setCtx({ ...cur, sid })
    setCtx({ pid: sheetPid, name: sheetProject, sid, consult: false, cprd: true })
    api.listCprdProjects().then((ps) => {
      const p = ps.find((x) => x.id === sheetPid)
      if (p?.owner) setCtx({ pid: sheetPid, name: sheetProject, sid, consult: true, cprd: true })
    }, () => {})
  }, [sheetPid, sheetProject, sid, setCtx])

  const load = useCallback(() => {
    setError(null)
    api.listCprd(sid).then(
      ([s]) => (s ? apply(s) : setSheet(null)),
      (e) => setError(errorMessage(e)),
    )
    api.listCprdNotes(sid).then(setNotes, () => {})
  }, [sid, apply])
  useEffect(load, [load])

  const flush = useCallback(async () => {
    const l = live.current
    window.clearTimeout(l.timer)
    if (!l.dirty || l.blocked) return
    if (l.saving) {
      l.timer = window.setTimeout(() => flush(), 500)
      return
    }
    l.saving = true
    l.dirty = false
    setSaveState('saving')
    let ok = false
    try {
      l.version = await api.saveCprdRows(sid, withoutBlank(l.rows), l.version)
      ok = true
      setSaveState(l.dirty ? 'dirty' : 'saved')
    } catch (e) {
      l.dirty = true
      // Quelqu'un a enregistré entre-temps : on s'arrête et on propose de recharger
      if (/modifié par quelqu/.test(errorMessage(e))) {
        l.blocked = true
        setSaveState('conflict')
      } else setSaveState('error')
    } finally {
      l.saving = false
      if (ok && l.dirty) l.timer = window.setTimeout(() => flush(), 600)
    }
  }, [sid])

  // Lignes posées à l'écran et enregistrées après une courte pause
  const put = useCallback(
    (next: CprdRow[]) => {
      const l = live.current
      setRows(next)
      l.rows = next
      l.dirty = true
      if (l.blocked) return
      setSaveState('dirty')
      window.clearTimeout(l.timer)
      l.timer = window.setTimeout(() => flush(), 900)
    },
    [flush],
  )
  // numbered : lignes déjà numérotées (bouton « Numéroter ») ; sinon la numérotation suit la modification
  const change = useCallback(
    (raw: CprdRow[], numbered = false) => {
      if (readOnlyRef.current) return
      const next = stampRows(live.current.rows, numbered ? raw : autoRefs(live.current.rows, raw, codesRef.current), author.current)
      hist.store.setState({ rows: next })
      put(next)
    },
    [put, hist],
  )
  // Lignes affichées (filtres) : le message d'Annuler prévient si la ligne touchée est masquée
  const shownIds = useRef<Set<string> | null>(null)
  const step = useCallback(
    (dir: 'undo' | 'redo'): string | false => {
      const t = hist.store.temporal.getState()
      if (!(dir === 'undo' ? t.pastStates : t.futureStates).length) return false
      const cur = hist.store.getState().rows
      hist.edits.cut()
      if (dir === 'undo') t.undo()
      else t.redo()
      const next = hist.store.getState().rows
      put(next)
      // Le changement défait (ou refait), décrit de l'état ancien vers le récent
      const ch = dir === 'undo' ? rowsChange(next, cur) : rowsChange(cur, next)
      const hidden = shownIds.current && ch.ids.length > 0 && ch.ids.every((id) => !shownIds.current!.has(id))
      return ch.text + (hidden ? ' (masqué par les filtres)' : '')
    },
    [hist, put],
  )
  const undo = useCallback(() => step('undo'), [step])
  const redo = useCallback(() => step('redo'), [step])

  // Les changements de l'autre partie arrivent toutes les 20 secondes, si rien n'est en cours ici
  useEffect(() => {
    const t = window.setInterval(() => {
      const l = live.current
      if (document.visibilityState !== 'visible' || l.dirty || l.saving) return
      api.listCprd(sid).then(([s]) => {
        if (s && s.version > l.version && !l.dirty && !l.saving) apply(s)
        else if (s) setSheet((cur) => (cur ? { ...cur, status: s.status, parties: s.parties, visa_weeks: s.visa_weeks, members: s.members } : cur))
      }, () => {})
      api.listCprdNotes(sid).then(setNotes, () => {})
    }, 20_000)
    return () => window.clearInterval(t)
  }, [sid, apply])

  // Rien ne se perd : enregistrement en quittant l'onglet, avertissement en fermant la page
  useEffect(() => {
    const hide = () => document.visibilityState === 'hidden' && flush()
    const leave = (e: BeforeUnloadEvent) => {
      if (live.current.dirty || live.current.saving) {
        flush()
        e.preventDefault()
      }
    }
    document.addEventListener('visibilitychange', hide)
    window.addEventListener('beforeunload', leave)
    return () => {
      document.removeEventListener('visibilitychange', hide)
      window.removeEventListener('beforeunload', leave)
      flush()
    }
  }, [flush])

  // La grille occupe la hauteur restante de l'écran
  useLayoutEffect(() => {
    const fit = () => {
      const top = gridBox.current?.getBoundingClientRect().top ?? 300
      setHeight(Math.max(320, Math.round(window.innerHeight - top - 28)))
    }
    fit()
    window.addEventListener('resize', fit)
    return () => window.removeEventListener('resize', fit)
  }, [sheet?.id, sheet?.status, helpOpen, filter])

  // Un PDF lâché à côté de la grille : reconnu par son nom (le navigateur ne l'ouvre pas à la place de l'appli)
  useEffect(() => {
    const files = (e: DragEvent) => !!e.dataTransfer && [...e.dataTransfer.types].includes('Files')
    const over = (e: DragEvent) => files(e) && e.preventDefault()
    const dropped = (e: DragEvent) => {
      if (!files(e)) return
      e.preventDefault()
      if (document.querySelector('dialog[open]')) return
      const fs = [...(e.dataTransfer?.files ?? [])]
      if (fs.length) setIndiceReq({ rowId: null, files: fs })
    }
    window.addEventListener('dragover', over)
    window.addEventListener('drop', dropped)
    return () => {
      window.removeEventListener('dragover', over)
      window.removeEventListener('drop', dropped)
    }
  }, [])

  const notesByRow = useMemo(() => {
    const m: Record<string, number> = {}
    for (const n of notes) m[n.row_id] = (m[n.row_id] ?? 0) + 1
    return m
  }, [notes])
  const onOpen = useCallback((id: string) => setOpenRow(id), [])
  const versions = useMemo(() => versionIndex(rows), [rows])
  // Anciens indices → indice qui les remplace ; indice en cours → nombre d'indices précédents (clé stable)
  const replacedKey = [...versions.next].map(([a, b]) => `${a}>${versions.byId.get(b)?.indice ?? ''}`).join('|')
  const replaced = useMemo(() => new Map([...versions.next].map(([a, b]) => [a, versions.byId.get(b)?.indice ?? ''])), [replacedKey]) // eslint-disable-line react-hooks/exhaustive-deps
  const olderKey = rows.filter((r) => r.prev && versions.byId.has(r.prev) && !versions.next.has(r.id)).map((r) => `${r.id}:${chainOf(versions, r.id).length - 1}`).join('|')
  const older = useMemo(() => new Map(olderKey ? olderKey.split('|').map((x) => [x.split(':')[0], Number(x.split(':')[1])] as [string, number]) : []), [olderKey])
  // Ligne déplacée (glissée par son n°, ou « Monter / Descendre ») : posée avant ou après la ligne visée, dans le CPRD
  // entier (les lignes masquées par un filtre restent à leur place) ; ses anciens indices la suivent.
  const onMoveRow = useCallback(
    (id: string, anchorId: string, after: boolean) => {
      const all = live.current.rows
      const byId = new Map(all.map((r) => [r.id, r]))
      const block = new Set<string>([id])
      for (let p = byId.get(id)?.prev; p && byId.has(p) && !block.has(p); p = byId.get(p)?.prev) block.add(p)
      if (block.has(anchorId)) return
      // Posée après un document : après ses anciens indices aussi
      let at = anchorId
      if (after) {
        const olds = new Set<string>()
        for (let p = byId.get(anchorId)?.prev; p && byId.has(p) && !olds.has(p); p = byId.get(p)?.prev) olds.add(p)
        for (const r of all) if (olds.has(r.id)) at = r.id
        if (all.findIndex((r) => r.id === at) < all.findIndex((r) => r.id === anchorId)) at = anchorId
      }
      const moved = all.filter((r) => block.has(r.id))
      const rest = all.filter((r) => !block.has(r.id))
      const i = rest.findIndex((r) => r.id === at)
      if (i < 0) return
      const pos = i + (after ? 1 : 0)
      change([...rest.slice(0, pos), ...moved, ...rest.slice(pos)])
    },
    [change],
  )
  const onRediffuse = useCallback((id: string) => setIndiceReq({ rowId: id, files: [], rediffuse: true }), [])
  // Clic droit « Passer à l'indice B » : la ligne suivante est créée tout de suite, à diffuser ; « Annuler » reste proposé
  const applyRef = useRef<((ops: IndiceOp[]) => Promise<void>) | null>(null)
  const onNextIndice = useCallback(
    (id: string) => {
      const from = live.current.rows.find((r) => r.id === id)
      if (!from) return
      const indice = nextIndice(from.indice)
      // Indice hors suite (« A1 », « Z ») : on demande lequel
      if (indice === from.indice) return onRediffuse(id)
      const planned = from.planned && from.planned >= today ? from.planned : addDays(today, 7)
      void applyRef.current?.([{ type: 'new', from: id, indice, sent: null, planned, file: null, comment: '' }])
    },
    [onRediffuse, today],
  )
  const onToggleHistory = useCallback((id: string) => setExpanded((cur) => { const n = new Set(cur); if (n.has(id)) n.delete(id); else n.add(id); return n }), [])
  const onDropFiles = useCallback((files: File[], rowId: string | null) => files.length && !readOnlyRef.current && setIndiceReq({ rowId, files }), [])
  // Types employés (et type donné aux nouvelles lignes sous un filtre de type) : stables tant que la liste ne change pas
  const kindList = kindCounts(rows).kinds
  const kindsKey = kindList.map((x) => x.label).join('\n')
  const kinds = useMemo(() => (kindsKey ? kindsKey.split('\n') : []), [kindsKey])
  const defaultKind = filter.kinds.length === 1 && filter.kinds[0] ? (kindList.find((x) => x.key === filter.kinds[0])?.label ?? '') : ''
  // Lot de la fiche, s'il figure dans la codification : donné aux documents ajoutés
  const rowNos = useMemo(() => new Map(rows.map((r, i) => [r.id, i + 1])), [rows])
  const sheetLot = sheet ? sheetLotCode(sheet.lot_name, sheet.codes?.lots ?? [], sheet.lot_code) : ''
  // N° d'ordre en double chez cette entreprise : case rouge, pastille de filtre et message au moment de la saisie
  const codes = sheet?.codes ?? EMPTY_CODES
  const dupRows = useMemo(() => duplicateNums(rows, versions.next, codes), [rows, versions, codes])
  const dupText = (r: CprdRow) => `ligne ${rowNos.get(r.id)}${r.title.trim() ? ` (${r.title.trim().slice(0, 40)})` : ''}`
  const padNo = (x: number) => String(x).padStart(codes.format?.digits ?? 3, '0')
  const dupKey = useMemo(() => {
    const free = new Map<number, number>()
    return JSON.stringify(
      [...dupRows].map(([id, others]) => {
        const n = orderNo(others[0], codes) ?? 0
        if (!free.has(n)) free.set(n, freeNumAfter(n, rows, codes))
        return [id, `⚠️ N° ${padNo(n)} déjà pris : ${others.map(dupText).join(', ')}. Premier n° libre : ${padNo(free.get(n)!)}`]
      }),
    )
    // eslint-disable-next-line react-hooks/exhaustive-deps -- dupText et padNo ne dépendent que de rowNos et codes
  }, [dupRows, rows, codes, rowNos])
  const numDups = useMemo(() => new Map(JSON.parse(dupKey) as [string, string][]), [dupKey])
  // Sous le filtre « N° en double », les lignes d'un doublon corrigé restent là le temps de finir
  if (filter.dup) for (const id of dupRows.keys()) dupSeen.current.add(id)
  /** Document signalé par le message du bas : le message part dès que le doublon est réglé */
  const dupToast = useRef<{ id: string; n: number } | null>(null)
  /** Donne à cette ligne le premier n° libre, si elle porte toujours ce n° en double */
  const giveFree = (id: string, n: number) => {
    setToast(null)
    const all = live.current.rows
    const row = all.find((r) => r.id === id)
    if (!row || orderNo(row, codes) !== n) return
    const free = padNo(freeNumAfter(n, all, codes))
    keep.current.add(id)
    change(all.map((r) => (r.id === id ? { ...r, num: free } : r)))
    setToast(`N° ${free} donné`, { label: 'Annuler', run: () => (setToast(null), void step('undo')) }, 5000)
  }
  /** Lignes dont le n° vient d'être tapé ou collé ici : seules celles-là préviennent */
  const numTyped = useRef(new Set<string>())
  useEffect(() => {
    const shown = dupToast.current
    if (shown && (!dupRows.has(shown.id) || orderNo(live.current.rows.find((r) => r.id === shown.id) ?? newRow(), codes) !== shown.n)) {
      dupToast.current = null
      setToastState((t) => (t?.warn ? null : t))
    }
    if (!numTyped.current.size) return
    // Court délai : en tapant « 201 », on passe par 2 puis 20
    const t = window.setTimeout(() => {
      const ids = [...numTyped.current].filter((id) => dupRows.has(id))
      numTyped.current.clear()
      if (!ids.length) return
      if (ids.length > 1) return setToast(`${ids.length} lignes portent un N° déjà pris`, { label: 'Voir', run: () => (setToast(null), setFilter({ ...NO_FILTER, dup: true })) }, 8000, true)
      const id = ids[0]
      const all = live.current.rows
      const row = all.find((r) => r.id === id)
      const n = row && orderNo(row, codes)
      if (!row || n == null) return
      dupToast.current = { id, n }
      setToast(`N° ${padNo(n)} déjà pris : ${dupRows.get(id)!.map(dupText).join(', ')}`, { label: `Mettre ${padNo(freeNumAfter(n, all, codes))}`, run: () => giveFree(id, n) }, 8000, true)
    }, 800)
    return () => window.clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- suit les lignes ; le reste est relu au moment du message
  }, [rows, dupRows])

  const ctx: GridCtx | null = useMemo(
    () =>
      sheet
        ? {
            parties: sheet.parties,
            visaWeeks: sheet.visa_weeks,
            owner: sheet.role === 'owner',
            readOnly: !!sheet.readonly,
            today,
            trigram: sheet.trigram,
            notes: notesByRow,
            showVisas: cols.visas,
            showPlanning: cols.planning,
            kinds,
            codes: sheet.codes ?? EMPTY_CODES,
            defaultKind,
            defaultLot: filter.lot || sheetLot || undefined,
            rowNo: isFiltered(filter) ? rowNos : undefined,
            defaultLevel: filter.level || undefined,
            replaced,
            older,
            expanded,
            showOld,
            onOpen,
            onRediffuse,
            onNextIndice,
            onMoveRow,
            onToggleHistory,
            onDropFiles,
            numDups,
          }
        : null,
    [sheet, today, notesByRow, cols, onOpen, kinds, defaultKind, filter, sheetLot, rowNos, replaced, older, expanded, showOld, onRediffuse, onToggleHistory, onDropFiles, onMoveRow, onNextIndice, numDups],
  )
  const k = useMemo(() => (sheet ? kpis(rows, sheet.parties, sheet.visa_weeks, today) : null), [rows, sheet, today])
  const filtered = isFiltered(filter)
  const visible = useMemo(() => {
    if (!sheet) return rows
    const shown = (r: CprdRow) => (filtered ? keep.current.has(r.id) || ((!filter.dup || dupRows.has(r.id) || dupSeen.current.has(r.id)) && matchRow(r, filter, sheet.parties, sheet.visa_weeks, today)) : true)
    // Sous un filtre, un titre reste affiché si un document de sa section l'est
    const out = rows.filter((r) => {
      if (r.heading) return true
      if (!versions.next.has(r.id)) return shown(r)
      // Ancien indice : affiché sous son document si on le demande, et si le document lui-même est affiché
      const cur = currentOf(versions, r.id)
      return (showOld || (cur && expanded.has(cur.id))) && (!cur || shown(cur))
    })
    return filtered ? pruneHeadings(out, (r) => keep.current.has(r.id)) : out
  }, [rows, filter, filtered, sheet, today, versions, showOld, expanded, dupRows])
  shownIds.current = filtered ? new Set(visible.map((r) => r.id)) : null
  // Documents sans N° (ou au N° automatique d'un ancien format) que « Numéroter » complète, et N° tapés hors format
  const numbering = useMemo(() => {
    const codes = sheet?.codes
    if (!codes?.format) return { missing: 0, other: 0 }
    const changed = (out: CprdRow[]) => (out === rows ? 0 : out.filter((r, i) => r !== rows[i]).length)
    const missing = changed(autoRefs([], rows, codes))
    return { missing, other: changed(autoRefs([], rows, codes, true)) - missing }
  }, [rows, sheet?.codes])
  // Barre masquée (×) : elle revient si le nombre de documents à numéroter change
  const numberingKey = `${numbering.missing}:${numbering.other}`
  const [numberingHidden, setHiddenKey] = useState<string | null>(() => {
    try {
      return localStorage.getItem(`batimatch:cprd-num-hide:${sid}`)
    } catch {
      return null
    }
  })
  const setNumberingHidden = () => {
    setHiddenKey(numberingKey)
    try {
      localStorage.setItem(`batimatch:cprd-num-hide:${sid}`, numberingKey)
    } catch {
      /* stockage indisponible : masquée pour cette visite */
    }
  }
  const renumber = (all: boolean) => {
    const before = live.current.rows
    const next = autoRefs([], before, codesRef.current, all)
    const n = next.filter((r, i) => r !== before[i]).length
    change(next, true)
    setToast(`🔢 ${n} N° attribué${n > 1 ? 's' : ''}`, { label: 'Annuler', run: () => void step('undo') }, 5000)
  }
  const onGridChange = useCallback(
    (after: CprdRow[]) => {
      const partial = visible.length !== live.current.rows.length
      if (filtered) {
        const before = new Map(visible.map((r) => [r.id, r]))
        for (const r of after) if (before.get(r.id) !== r) keep.current.add(r.id)
      }
      let next = partial ? mergeVisible(live.current.rows, visible, after) : after
      // Un ancien indice ne se supprime pas tant que l'indice qui le remplace existe : on le remet à sa place
      const v = versionIndex(live.current.rows)
      const ids = new Set(next.map((r) => r.id))
      const lost = live.current.rows.filter((r) => !ids.has(r.id) && v.next.has(r.id) && ids.has(v.next.get(r.id)!))
      if (lost.length) {
        for (const r of lost) {
          const i = next.findIndex((x) => x.id === v.next.get(r.id))
          next = [...next.slice(0, i + 1), r, ...next.slice(i + 1)]
        }
        setToast('Un ancien indice ne se supprime pas : supprimez d’abord l’indice en cours.')
      }
      // Indice monté ou « Diffusé le » avancé à la main sur un document qui a déjà des retours ou un PDF :
      // c'est un nouvel indice. On remet la ligne comme avant et on ouvre « Nouvel indice », pour garder l'historique.
      const byId = new Map(live.current.rows.map((r) => [r.id, r]))
      let pending: IndiceRequest | null = null
      next = next.map((r) => {
        const old = byId.get(r.id)
        if (pending || !old || r === old || !old.sent || v.next.has(r.id)) return r
        const history = !!old.file || Object.values(old.visas).some((x) => x.s && x.s !== 'SO')
        const bumped = r.indice !== old.indice && (cmpIndice(r.indice.trim().toUpperCase(), old.indice) ?? 0) > 0
        const resent = !!r.sent && r.sent > old.sent
        if (!history || (!bumped && !resent)) return r
        pending = { rowId: r.id, files: [], rediffuse: true, indice: bumped ? r.indice.trim().toUpperCase() : nextIndice(old.indice) }
        const back = { ...r, indice: old.indice, sent: old.sent }
        return JSON.stringify(back) === JSON.stringify(old) ? old : back
      })
      const cs = codesRef.current
      for (const r of next) {
        const old = byId.get(r.id)
        if (r !== old && orderNo(r, cs) !== (old ? orderNo(old, cs) : null)) numTyped.current.add(r.id)
      }
      change(next)
      if (pending) setIndiceReq(pending)
    },
    [filtered, visible, change, setToast],
  )
  // Une fenêtre qui s'ouvre fait partir le message du bas
  useEffect(() => {
    if (indiceReq || openRow) setToastState(null)
  }, [indiceReq, openRow])

  // Nouvel indice, PDF joint ou nouveau document : appliqué d'un coup, avec « Annuler » pendant 10 s
  const applyIndice = async (ops: IndiceOp[]) => {
    setIndiceReq(null)
    let next = live.current.rows
    const created: { row: CprdRow; from: CprdRow; comment: string }[] = []
    const madeDocs: CprdRow[] = []
    for (const op of ops) {
      if (op.type === 'new') {
        const from = next.find((r) => r.id === op.from)
        if (!from) continue
        const row = newIndiceRow(from, { indice: op.indice, sent: op.sent, planned: op.planned, file: op.file })
        next = insertIndice(next, from, row)
        created.push({ row, from, comment: op.comment })
      } else if (op.type === 'file') {
        next = next.map((r) => (r.id === op.id ? { ...r, file: op.file, sent: op.markSent && !r.sent ? today : r.sent } : r))
      } else {
        const row: CprdRow = { ...newRow(sheet?.trigram ?? ''), ref: op.ref, title: op.title, indice: op.indice, sent: op.sent, planned: op.sent ?? today, file: op.file }
        const lastDoc = next.reduce((n, r, i) => (isBlank(r) ? n : i + 1), 0)
        next = [...next.slice(0, lastDoc), row, ...next.slice(lastDoc)]
        madeDocs.push(row)
      }
    }
    for (const c of created) keep.current.add(c.row.id)
    change(next)
    // L'ancien indice reste visible sous le nouveau ; le badge de l'indice le replie
    if (created.length) setExpanded((cur) => new Set([...cur, ...created.map((c) => c.row.id)]))
    const notesMade: string[] = []
    for (const c of created) {
      if (!c.comment || !sheet) continue
      try {
        const n = await api.addCprdNote({ sheetId: sheet.id, rowId: c.row.id, party: null, body: c.comment, images: [] })
        notesMade.push(n.id)
        setNotes((xs) => [...xs, n])
      } catch (e) {
        notice(errorMessage(e))
      }
    }
    const made = [...created.map((c) => c.row.id), ...madeDocs.map((r) => r.id)]
    const undo = () => {
      change(live.current.rows.filter((r) => !made.includes(r.id)))
      for (const id of notesMade) api.deleteCprdNote(id).catch(() => {})
      setNotes((xs) => xs.filter((n) => !notesMade.includes(n.id)))
      setToast(null)
    }
    if (created.length === 1 && ops.length === 1) setToast(`Indice ${created[0].row.indice} créé : l’indice ${created[0].from.indice || 'précédent'} reste dessous, grisé.${created[0].row.sent ? '' : ` Prévu le ${fmtFr(created[0].row.planned)}, à ajuster.`}`, { label: 'Annuler', run: undo }, 10_000)
    else if (made.length) setToast(`${made.length} ligne${made.length > 1 ? 's' : ''} ajoutée${made.length > 1 ? 's' : ''}.`, { label: 'Annuler', run: undo }, 10_000)
    else setToast('PDF joint.')
  }

  applyRef.current = applyIndice

  if (error) return <ErrorBox message={error} onRetry={load} />
  if (sheet === null)
    return (
      <EmptyState title="CPRD introuvable" action={<Button onClick={() => nav('/cprd')}>Voir mes CPRD</Button>}>
        Ce CPRD n’existe plus, ou vous n’y avez pas accès. Ouvrez le lien reçu de l’entreprise générale.
      </EmptyState>
    )
  if (sheet === undefined || !ctx || !k) return <Loading label="Chargement du CPRD" />
  const s = sheet
  const owner = s.role === 'owner'
  author.current = owner ? 'Entreprise générale' : s.company_name

  const setStatus = async (status: CprdStatus, confirmText?: string, ok?: string) => {
    // L'équipe qui renvoie le CPRD en préparation dit à l'entreprise quoi reprendre (motif envoyé par e-mail)
    let reason = ''
    if (owner && status === 'draft') {
      const r = await askReason(s.company_name, s.status === 'validated')
      if (r == null) return
      reason = r
    } else if (confirmText && !(await ask(confirmText, { danger: false, ok }))) return
    setBusy(true)
    try {
      await flush()
      await api.setCprdStatus(s.id, status, reason)
      const [fresh] = await api.listCprd(s.id)
      // La validation fige les dates de référence (nouvelle version) : on reprend la feuille telle qu'enregistrée
      if (fresh && !live.current.dirty) apply(fresh)
      else if (fresh) setSheet((cur) => (cur ? { ...cur, status: fresh.status } : cur))
      if (owner && status === 'draft') setToast(`${s.company_name} est prévenue : CPRD à reprendre.`)
      if (owner && status === 'validated') setToast(`CPRD validé : ${s.company_name} est prévenue.`)
    } catch (e) {
      notice(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }
  const toggleCol = (key: 'visas' | 'planning') => {
    const next = { ...cols, [key]: !cols[key] }
    setCols(next)
    try {
      localStorage.setItem(COLS_KEY, JSON.stringify(next))
    } catch {
      /* ignoré */
    }
  }
  const empty = k.total === 0
  const open = openRow ? rows.find((r) => r.id === openRow) : null

  // Ce qu'il y a à faire maintenant, selon qui regarde et où en est le CPRD
  const rework = s.status === 'draft' && s.rework ? s.rework : null
  const guide: { text: string; short?: string; tone?: string; action?: React.ReactNode } = owner
    ? s.status === 'draft'
      ? { text: rework ? `↩️ Renvoyé à reprendre le ${fmtFr(rework.at.slice(0, 10))}${rework.by ? ` par ${rework.by}` : ''} : « ${rework.message} »` : `${s.company_name} prépare son CPRD${s.members ? '' : ' (lien pas encore ouvert)'}. Vous pouvez aussi le remplir à sa place.`, short: rework ? '↩️ À reprendre (motif envoyé)' : s.members ? '📝 En préparation' : '🔗 Lien pas encore ouvert', action: <Button size="sm" disabled={busy || empty} onClick={() => setStatus('validated', `Valider le CPRD de ${s.company_name} ? Il devient la référence du suivi des diffusions et des visas.`, 'Valider')}>Valider le CPRD</Button> }
      : s.status === 'proposed'
        ? {
            text: `${s.company_name} a envoyé son CPRD : vérifiez les documents et les dates, puis validez.`,
            short: '⏳ À valider',
            tone: 'warn',
            action: (
              <>
                <Button size="sm" variant="ghost" disabled={busy} onClick={() => setStatus('draft')}>
                  ↩️ À reprendre
                </Button>
                <Button size="sm" variant="primary" icon={busy ? <Spinner /> : <Check size={15} />} disabled={busy} onClick={() => setStatus('validated')}>
                  Valider le CPRD
                </Button>
              </>
            ),
          }
        : { text: `CPRD validé : ${s.company_name} coche « Diffusé » après chaque dépôt dans la GED ; les retours de visa se reportent dans les colonnes des intervenants ou dans la fiche du document.`, short: '✅ Validé : suivi des diffusions et visas', action: <Button size="sm" variant="ghost" disabled={busy} onClick={() => setStatus('draft')}>🔓 Rouvrir</Button> }
    : s.readonly
      ? { text: '👁️ Lecture seule : consultez et commentez les documents. Pour les modifier, demandez l’accès à l’entreprise générale.', short: '👁️ Lecture seule : consulter et commenter', tone: 'plan' }
      : s.status === 'draft'
      ? {
          text: rework
            ? `↩️ À reprendre : « ${rework.message} ». Corrigez puis cliquez « Envoyer pour validation ».`
            : 'Listez vos documents (vous pouvez coller depuis Excel) avec leur trigramme et leur date de diffusion prévue, puis envoyez-les pour validation.',
          short: rework ? '↩️ À reprendre : voir le motif' : '📝 Listez vos documents puis envoyez',
          tone: rework ? 'warn' : 'plan',
          action: (
            <Button size="sm" variant="primary" icon={busy ? <Spinner /> : <Send size={15} />} disabled={busy || empty} title={empty ? 'Ajoutez au moins un document' : undefined} onClick={() => setStatus('proposed', `Envoyer votre CPRD (${k.total} document${k.total > 1 ? 's' : ''}) à l’entreprise générale pour validation ?`, 'Envoyer')}>
              Envoyer pour validation
            </Button>
          ),
        }
      : s.status === 'proposed'
        ? { text: 'CPRD envoyé : en attente de validation par l’entreprise générale. Vous pouvez encore le modifier.', action: <Button size="sm" variant="ghost" icon={<Undo2 size={15} />} disabled={busy} onClick={() => setStatus('draft')}>Reprendre la main</Button> }
        : {
            text: `CPRD validé. Diffusez vos documents dans la GED${s.ged_url ? '' : ' (ID Capture)'}, puis cliquez « Diffusé » sur leur ligne. Les retours de visa se reportent dans les colonnes des intervenants.`,
            tone: 'good',
            action: s.ged_url ? (
              <a href={s.ged_url} target="_blank" rel="noreferrer" className="inline-flex h-8 items-center gap-1.5 rounded-[5px] bg-good px-2.5 text-[0.8438rem] font-medium text-white hover:brightness-110">
                <ExternalLink size={15} /> Ouvrir la GED
              </a>
            ) : undefined,
          }

  return (
    <div className="flex flex-col gap-3">
      <Link to={owner ? `/cprd/p/${s.project_id}` : '/cprd'} className="inline-flex items-center gap-1 self-start text-[0.8438rem] text-ink-2 hover:text-ink">
        <ChevronLeft size={15} /> {owner ? s.project_name : 'Mes CPRD'}
      </Link>

      <div className="flex items-end justify-between gap-x-4 gap-y-2 sm:flex-wrap">
        <div className="min-w-0">
          {owner ? (
            // Entreprise générale : le lot, puis les responsables en ronds (un appui montre leurs e-mails)
            <div className={cx('-my-1.5 flex min-w-0 items-center gap-1 text-[0.75rem] font-semibold text-ink-3', !s.lot_name && '-ml-1')}>
              {s.lot_name && <span className="truncate">{lotText(s.lot_name)}</span>}
              {s.lot_name && <span aria-hidden="true">·</span>}
              <StaffAvatars people={staffOf(s)} company={s.company_name} meId={userId ?? ''} align="left" />
            </div>
          ) : (
            <p className="truncate text-[0.75rem] font-semibold text-ink-3">
              CPRD · {s.project_name}
              {s.lot_name ? ` · ${lotText(s.lot_name)}` : ''}
              {s.lead ? ` · 👤 votre interlocuteur : ${personName(s.lead)}` : ''}
            </p>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="truncate font-title text-[1.625rem] leading-tight font-bold sm:text-[1.875rem]">{s.company_name}</h1>
            <StatusChip status={s.status} />
            {/* Enregistré, Annuler, Rétablir : ensemble, sur la même ligne au téléphone */}
            <span className="inline-flex items-center gap-1.5">
              <SaveBadge state={saveState} onRetry={flush} onReload={load} />
              {!s.readonly && <UndoRedo className="-my-1" canUndo={canUndo} canRedo={canRedo} onUndo={undo} onRedo={redo} />}
            </span>
          </div>
        </div>
        {/* Téléphone : les actions secondaires dans un menu, pour laisser la place à la grille */}
        <div className="-mr-1.5 sm:hidden">
          <Menu label="Actions du CPRD" icon={<MoreHorizontal size={20} />}>
            {(close) => (
              <>
                {s.ged_url && (
                  <MenuItem
                    icon={<ExternalLink />}
                    onClick={() => {
                      window.open(s.ged_url, '_blank', 'noopener,noreferrer')
                      close()
                    }}
                  >
                    Ouvrir la GED
                  </MenuItem>
                )}
                {owner && s.token && (
                  <MenuItem
                    icon={<Copy />}
                    onClick={async () => {
                      close()
                      if (await copyText(inviteUrl(s.token!))) setToast('Lien de l’entreprise copié : envoyez-le-lui.')
                    }}
                  >
                    Copier le lien de l’entreprise
                  </MenuItem>
                )}
                {owner && (
                  <MenuItem icon={<Send />} onClick={() => (close(), setSending(true))}>
                    ✉️ Envoyer à l’entreprise
                  </MenuItem>
                )}
                {owner && (
                  <MenuItem
                    icon={<Settings2 />}
                    onClick={() => {
                      close()
                      setSettings(true)
                    }}
                  >
                    Réglages
                  </MenuItem>
                )}
                <MenuItem
                  icon={<Download />}
                  onClick={async () => {
                    close()
                    const { exportCprd } = await import('../../lib/cprdExport')
                    exportCprd({ ...s, rows: showOld ? rows : rows.filter((r) => !versions.next.has(r.id)) }).catch((e) => notice(errorMessage(e)))
                  }}
                >
                  Exporter en Excel
                </MenuItem>
              </>
            )}
          </Menu>
        </div>
        <div className="flex flex-wrap items-center gap-1.5 max-sm:hidden">
          {s.ged_url && (
            <a href={s.ged_url} target="_blank" rel="noreferrer" className="inline-flex h-8 items-center gap-1.5 rounded-[5px] px-2.5 text-[0.8438rem] font-medium text-ink-2 hover:bg-paper hover:text-ink" title="Ouvrir la GED (ID Capture) pour diffuser les documents">
              <ExternalLink size={15} /> GED
            </a>
          )}
          {owner && s.token && (
            <Button
              size="sm"
              variant="ghost"
              icon={copied ? <Check size={15} className="text-good" /> : <Copy size={15} />}
              onClick={async () => {
                if (await copyText(inviteUrl(s.token!))) {
                  setCopied(true)
                  setTimeout(() => setCopied(false), 1800)
                }
              }}
            >
              {copied ? 'Lien copié' : 'Lien de l’entreprise'}
            </Button>
          )}
          {owner && (
            <Button size="sm" variant="ghost" onClick={() => setSending(true)} title={s.last_mail ? `Dernier envoi ${ago(s.last_mail.at)}` : 'Envoyer le CPRD par e-mail'}>
              ✉️ Envoyer
            </Button>
          )}
          {owner && (
            <Button size="sm" variant="ghost" icon={<Settings2 size={15} />} onClick={() => setSettings(true)}>
              Réglages
            </Button>
          )}
          <Button
            size="sm"
            variant="ghost"
            icon={<Download size={15} />}
            onClick={async () => {
              const { exportCprd } = await import('../../lib/cprdExport')
              exportCprd({ ...s, rows: showOld ? rows : rows.filter((r) => !versions.next.has(r.id)) }).catch((e) => notice(errorMessage(e)))
            }}
          >
            Excel
          </Button>
        </div>
      </div>

      {/* Sur téléphone, l'aide tient sur une ligne : le « i » la déplie */}
      <div className={cx('flex flex-wrap items-center gap-x-2 gap-y-1.5 rounded-[8px] border px-2.5 py-1.5 text-[0.8125rem] sm:px-3 sm:py-2 sm:text-[0.8438rem]', guide.tone === 'warn' ? 'border-warn/30 bg-warn-soft/70' : guide.tone === 'good' ? 'border-good/25 bg-good-soft/60' : guide.tone === 'plan' ? 'border-plan/25 bg-plan-soft/60' : 'border-line-2 bg-sheet')}>
        <span className={cx('min-w-0 flex-1', !helpOpen && 'max-sm:truncate')}>
          {/* Téléphone : l'essentiel en quelques mots, le « i » déplie la phrase entière */}
          <span className={cx(guide.short && !helpOpen && 'max-sm:hidden')}>{guide.text}</span>
          {guide.short && !helpOpen && <span className="sm:hidden">{guide.short}</span>}
        </span>
        <button type="button" className="grid size-6 shrink-0 place-items-center rounded-full text-ink-3 hover:text-ink sm:hidden" aria-label={helpOpen ? 'Replier l’aide' : 'Lire l’aide en entier'} aria-expanded={helpOpen} onClick={() => setHelpOpen((o) => !o)}>
          <Info size={15} />
        </button>
        {guide.action && <span className="flex flex-wrap gap-1.5">{guide.action}</span>}
      </div>

      <StateChips k={k} active={filter.state} onPick={(st) => setFilter({ ...filter, state: st })} onAll={() => setFilter({ ...filter, state: null, dup: false })} dup={{ n: dupRows.size, on: !!filter.dup, onToggle: () => setFilter({ ...filter, dup: !filter.dup }) }} />

      <FilterBar
        rows={rows.filter((r) => !versions.next.has(r.id))}
        filter={filter}
        onFilter={setFilter}
        history={versions.next.size > 0 ? { on: showOld, count: versions.next.size, onToggle: toggleOld } : null}
        codes={s.codes}
        menu={<ViewMenu cols={cols} onToggle={toggleCol} customWidths={Object.keys(widths).length > 0} onResetWidths={resetWidths} />}
      />
      {filtered && <FilterResult shown={visible.filter((r) => isDoc(r) && !versions.next.has(r.id)).length} total={k.total} onClear={() => setFilter(NO_FILTER)} />}
      {(numbering.missing > 0 || numbering.other > 0) && numberingHidden !== numberingKey && (
        <div className="flex items-center gap-2 rounded-[8px] border border-plan/25 bg-plan-soft/60 py-1 pr-1 pl-2.5 text-[0.8125rem]" role="status">
          <span className="min-w-0 flex-1">
            🔢 {numbering.missing > 0 ? `${numbering.missing} document${numbering.missing > 1 ? 's' : ''} sans N°` : `${numbering.other} N° hors format`}
            <span className="text-ink-3 max-[480px]:hidden"> · ex. {refExample(s.codes ?? EMPTY_CODES, s.trigram || undefined)}</span>
            {numbering.missing > 0 && numbering.other > 0 && (
              <button type="button" className="ml-2 text-[0.75rem] text-plan hover:underline" onClick={() => renumber(true)} title="Les documents déjà diffusés gardent leur N°">
                + renuméroter {numbering.other} N° hors format
              </button>
            )}
          </span>
          <Button size="sm" onClick={() => renumber(numbering.missing === 0)}>
            {numbering.missing > 0 ? 'Numéroter' : 'Renuméroter'}
          </Button>
          <button type="button" className="grid size-7 shrink-0 place-items-center rounded-full text-ink-3 hover:bg-sheet hover:text-ink" aria-label="Masquer" onClick={setNumberingHidden}>
            <X size={14} />
          </button>
        </div>
      )}

      <div ref={gridBox}>
        <CprdGrid rows={visible} onChange={onGridChange} ctx={ctx} height={height} widths={widths} onResize={resize} />
      </div>

      {open && (
        <RowPanel
          key={open.id}
          rowId={open.id}
          rows={rows}
          versions={versions}
          sheet={s}
          today={today}
          meId={userId ?? undefined}
          notes={notes}
          dup={openRow && dupRows.has(openRow) ? { text: numDups.get(openRow) ?? '', onFix: s.readonly ? undefined : (id) => giveFree(id, orderNo(live.current.rows.find((r) => r.id === id) ?? newRow(), codes) ?? -1) } : null}
          onNewIndice={onRediffuse}
          onFiles={(files, id) => setIndiceReq({ rowId: id, files })}
          onChange={(r) => {
            if (filtered) keep.current.add(r.id)
            change(live.current.rows.map((x) => (x.id === r.id ? r : x)))
          }}
          onNote={(n) => setNotes((xs) => [...xs, n])}
          onDeleteNote={async (id) => {
            try {
              await api.deleteCprdNote(id)
              setNotes((xs) => xs.filter((x) => x.id !== id))
            } catch (e) {
              notice(errorMessage(e))
            }
          }}
          onClose={() => setOpenRow(null)}
        />
      )}
      {settings && owner && <SettingsDialog sheet={s} onClose={() => setSettings(false)} onSaved={load} />}
      {sending && (
        <SendDialog
          sheets={[s]}
          initial={[s.id]}
          onClose={() => setSending(false)}
          onSent={(text) => {
            setSending(false)
            setToast(text)
            api.listCprd(s.id).then(([fresh]) => fresh && setSheet((cur) => (cur ? { ...cur, last_mail: fresh.last_mail } : cur)), () => {})
          }}
        />
      )}
      {indiceReq && <IndiceDialog request={indiceReq} rows={rows} versions={versions} sheet={s} today={today} onCancel={() => setIndiceReq(null)} onDone={applyIndice} />}
      {toast && (
        <div role="status" className="anim-rise fixed inset-x-3 bottom-4 z-[95] mx-auto flex max-w-md items-center gap-2 rounded-lg bg-night px-3.5 py-2.5 text-[0.875rem] text-white shadow-[var(--shadow-3)]">
          {toastState?.warn ? <span aria-hidden>⚠️</span> : <Check size={16} className="shrink-0 text-good" />}
          <span className="min-w-0 flex-1">{toast}</span>
          {toastState?.action && (
            <button type="button" className="shrink-0 rounded px-2 py-0.5 font-semibold text-[#8ab4ff] hover:bg-white/10" onClick={toastState.action.run}>
              {toastState.action.label}
            </button>
          )}
        </div>
      )}
    </div>
  )
}

function SaveBadge({ state, onRetry, onReload }: { state: SaveState; onRetry: () => void; onReload: () => void }) {
  if (state === 'saved') return <span className="inline-flex items-center gap-1 text-[0.75rem] text-ink-3"><Check size={13} /> Enregistré</span>
  if (state === 'saving' || state === 'dirty') return <span className="inline-flex items-center gap-1 text-[0.75rem] text-ink-3"><Spinner className="size-3" /> Enregistrement…</span>
  if (state === 'conflict')
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full bg-warn-soft px-2 py-0.5 text-[0.75rem] font-medium text-warn">
        Modifié par quelqu’un d’autre
        <button type="button" className="inline-flex items-center gap-0.5 underline" onClick={onReload}>
          <RefreshCw size={12} /> Recharger
        </button>
      </span>
    )
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full bg-bad-soft px-2 py-0.5 text-[0.75rem] font-medium text-bad">
      <CloudOff size={13} /> Non enregistré
      <button type="button" className="underline" onClick={onRetry}>
        Réessayer
      </button>
    </span>
  )
}

/** Réglages de l'entreprise générale : intervenants qui visent, durée du circuit de visa, trigramme par défaut */
function SettingsDialog({ sheet, onClose, onSaved }: { sheet: CprdSheet; onClose: () => void; onSaved: () => void }) {
  const [parties, setParties] = useState<CprdParty[]>(sheet.parties)
  const [weeks, setWeeks] = useState(String(sheet.visa_weeks).replace('.', ','))
  const [trigram, setTrigram] = useState(sheet.trigram)
  const [ged, setGed] = useState(sheet.ged_url)
  // Codification : commune au projet, modifiable par ses administrateurs
  const [codes, setCodes] = useState<CprdCodes>(sheet.codes ?? EMPTY_CODES)
  const codesAdmin = sheet.access === 'admin'
  const [label, setLabel] = useState('')
  const [busy, setBusy] = useState(false)
  const missing = DEFAULT_PARTIES.filter((d) => !parties.some((p) => p.key === d.key))

  const addParty = (p?: CprdParty) => {
    const l = (p?.label ?? label).trim()
    if (!l) return
    setParties((xs) => [...xs, p ?? { key: partyKey(l, xs.map((x) => x.key)), label: l.slice(0, 80) }])
    setLabel('')
  }
  const submit = async () => {
    const w = Number(weeks.replace(',', '.'))
    const url = ged.trim() && !/^https?:\/\//i.test(ged.trim()) ? `https://${ged.trim()}` : ged.trim()
    setBusy(true)
    try {
      await api.updateCprdSheet(sheet.id, { parties, visa_weeks: Number.isFinite(w) ? Math.min(52, Math.max(0, w)) : sheet.visa_weeks, trigram: trigram.trim().toUpperCase(), ged_url: url.slice(0, 500) })
      if (codesAdmin && JSON.stringify(codes) !== JSON.stringify(sheet.codes ?? EMPTY_CODES)) await api.setCprdCodes(sheet.project_id, codes)
      onSaved()
      onClose()
    } catch (e) {
      notice(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog
      open
      onClose={onClose}
      title="Réglages du CPRD"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Annuler
          </Button>
          <Button variant="primary" disabled={busy || !parties.length} icon={busy ? <Spinner /> : undefined} onClick={submit}>
            Enregistrer
          </Button>
        </>
      }
    >
      <div className="grid gap-4">
        <div className="grid grid-cols-2 gap-3">
          <Field label="Circuit de visa (semaines)" htmlFor="cs-weeks" hint="Sert à la date limite de diffusion">
            <input id="cs-weeks" inputMode="decimal" className="field py-1.5" value={weeks} onChange={(e) => setWeeks(e.target.value)} />
          </Field>
          <Field label="Trigramme par défaut" htmlFor="cs-tri" hint="Proposé sur les nouvelles lignes">
            <input id="cs-tri" className="field py-1.5 uppercase" maxLength={12} value={trigram} onChange={(e) => setTrigram(e.target.value.toUpperCase())} />
          </Field>
        </div>
        <Field label="Lien de la GED (ID Capture…)" htmlFor="cs-ged" hint="L’entreprise y diffuse ses documents ; un bouton l’y envoie depuis son CPRD">
          <input id="cs-ged" type="url" className="field py-1.5" placeholder="https://…" value={ged} onChange={(e) => setGed(e.target.value)} />
        </Field>
        <details className="group rounded-[8px] border border-line-2 px-2.5 py-1.5" open={!(sheet.codes?.types.length || sheet.codes?.lots.length || sheet.codes?.levels.length)}>
          <summary className="flex cursor-pointer list-none items-center gap-1.5 text-[0.8438rem] font-medium text-ink-2">
            🏷️ Codification du projet
            <span className="text-[0.75rem] font-normal text-ink-3">
              {[codes.types.length && `${codes.types.length} types`, codes.lots.length && `${codes.lots.length} lots`, codes.levels.length && `${codes.levels.length} niveaux`].filter(Boolean).join(' · ') || 'types, lots, niveaux'}
            </span>
            <span className="ml-auto text-[0.75rem] text-ink-3 group-open:rotate-90">›</span>
          </summary>
          <p className="mt-1 mb-2 text-[0.75rem] text-ink-3">
            {codesAdmin ? 'Commune à toutes les entreprises du projet : proposée dans les colonnes Type, Lot et Niveau.' : '🔒 Commune à tout le projet, gérée par ses administrateurs.'}
          </p>
          <CodesEditor codes={codes} onChange={setCodes} readOnly={!codesAdmin} usage={(list, code) => codesUsage(sheet.rows, list, code)} trigram={sheet.trigram} />
        </details>
        <div className="grid gap-1.5">
          <p className="text-[0.8438rem] font-medium text-ink-2">Intervenants qui visent les documents</p>
          <ul className="divide-y divide-line-2 rounded-[8px] border border-line-2">
            {parties.map((p) => (
              <li key={p.key} className="flex items-center gap-2 px-2.5 py-1.5">
                <span className="w-12 shrink-0 text-[0.75rem] font-bold text-ink-3">{p.key}</span>
                <span className="min-w-0 flex-1 truncate text-[0.875rem]">{p.label}</span>
                <button type="button" aria-label={`Retirer ${p.label}`} className="grid size-6 place-items-center rounded-full text-ink-3 hover:bg-paper hover:text-bad" onClick={() => setParties((xs) => xs.filter((x) => x.key !== p.key))}>
                  <X size={14} />
                </button>
              </li>
            ))}
          </ul>
          {missing.length > 0 && (
            <div className="flex flex-wrap gap-1">
              {missing.map((m) => (
                <button key={m.key} type="button" className="inline-flex h-6 items-center gap-1 rounded-full border border-line-2 px-2 text-[0.75rem] text-ink-2 hover:border-plan hover:text-plan" onClick={() => addParty(m)}>
                  <Plus size={12} /> {m.label}
                </button>
              ))}
            </div>
          )}
          <form
            className="flex gap-1.5"
            onSubmit={(e) => {
              e.preventDefault()
              addParty()
            }}
          >
            <input className="field h-8 flex-1 py-0 text-[0.875rem]" placeholder="Autre intervenant, ex. Bureau d’études structure" value={label} onChange={(e) => setLabel(e.target.value)} aria-label="Nouvel intervenant" />
            <Button size="sm" type="submit" disabled={!label.trim()}>
              Ajouter
            </Button>
          </form>
        </div>
      </div>
    </Dialog>
  )
}
