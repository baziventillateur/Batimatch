// CPRD d'une entreprise : la grille de ses documents, partagée entre l'entreprise et l'entreprise générale
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { Check, ChevronLeft, CloudOff, Copy, Download, ExternalLink, Info, MoreHorizontal, Plus, RefreshCw, Send, Settings2, Undo2, X } from 'lucide-react'
import { api, errorMessage } from '../../data'
import { useAuth } from '../../data/auth'
import {
  DEFAULT_PARTIES,
  inviteUrl,
  isBlank,
  kpis,
  mergeVisible,
  newRow,
  partyKey,
  stampRows,
  todayIso,
  type CprdNote,
  type CprdParty,
  type CprdRow,
  type CprdSheet,
  type CprdStatus,
  lotText,
} from '../../lib/cprd'
import { Button, Dialog, EmptyState, ErrorBox, Field, Loading, Menu, MenuItem, Spinner, cx } from '../../components/ui'
import { ask, notice } from '../../components/confirm'
import { CprdGrid, useColumnWidths, type GridCtx } from './CprdGrid'
import { FilterBar, FilterResult, NO_FILTER, ViewMenu, isFiltered, kindCounts, matchRow, type CprdFilter } from './Filters'
import { RowPanel } from './RowPanel'
import { KpiStrip, StatusChip } from './parts'
import { copyText } from './CprdProject'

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

const withBlankRows = (rows: CprdRow[], trigram: string) => (rows.length ? rows : Array.from({ length: 6 }, () => newRow(trigram)))

export default function CprdSheetPage() {
  const { sid = '' } = useParams()
  const { userId } = useAuth()
  const nav = useNavigate()
  const [sheet, setSheet] = useState<CprdSheet | null | undefined>(undefined)
  const [rows, setRows] = useState<CprdRow[]>([])
  const [error, setError] = useState<string | null>(null)
  const [saveState, setSaveState] = useState<SaveState>('saved')
  const [notes, setNotes] = useState<CprdNote[]>([])
  const [openRow, setOpenRow] = useState<string | null>(null)
  const [settings, setSettings] = useState(false)
  const [cols, setCols] = useState(readCols)
  const [busy, setBusy] = useState(false)
  const [copied, setCopied] = useState(false)
  const [height, setHeight] = useState(480)
  const [filter, setFilterState] = useState<CprdFilter>(NO_FILTER)
  const [helpOpen, setHelpOpen] = useState(false)
  const [toast, setToast] = useState<string | null>(null)
  useEffect(() => {
    if (!toast) return
    const t = window.setTimeout(() => setToast(null), 2600)
    return () => window.clearTimeout(t)
  }, [toast])
  const { widths, resize, reset: resetWidths } = useColumnWidths()
  const gridBox = useRef<HTMLDivElement>(null)
  // Lignes ajoutées ou modifiées sous un filtre : elles restent affichées jusqu'au prochain changement de filtre
  const keep = useRef(new Set<string>())
  const setFilter = useCallback((f: CprdFilter) => {
    keep.current = new Set()
    setFilterState(f)
  }, [])
  // Qui modifie : l'entreprise, ou l'entreprise générale
  const author = useRef('')

  // État d'enregistrement gardé hors du rendu : les minuteries et les rechargements le lisent à jour
  const live = useRef({ rows: [] as CprdRow[], version: 1, dirty: false, saving: false, blocked: false, timer: 0 })
  const today = todayIso()

  const apply = useCallback((s: CprdSheet) => {
    setSheet(s)
    const rs = withBlankRows(s.rows, s.trigram)
    setRows(rs)
    live.current.rows = rs
    live.current.version = s.version
    live.current.dirty = false
    live.current.blocked = false
    setSaveState('saved')
  }, [])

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

  const change = useCallback(
    (raw: CprdRow[]) => {
      const l = live.current
      const next = stampRows(l.rows, raw, author.current)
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

  const notesByRow = useMemo(() => {
    const m: Record<string, number> = {}
    for (const n of notes) m[n.row_id] = (m[n.row_id] ?? 0) + 1
    return m
  }, [notes])
  const onOpen = useCallback((id: string) => setOpenRow(id), [])
  // Types employés (et type donné aux nouvelles lignes sous un filtre de type) : stables tant que la liste ne change pas
  const kindList = kindCounts(rows).kinds
  const kindsKey = kindList.map((x) => x.label).join('\n')
  const kinds = useMemo(() => (kindsKey ? kindsKey.split('\n') : []), [kindsKey])
  const defaultKind = filter.kinds.length === 1 && filter.kinds[0] ? (kindList.find((x) => x.key === filter.kinds[0])?.label ?? '') : ''
  const ctx: GridCtx | null = useMemo(
    () =>
      sheet
        ? {
            parties: sheet.parties,
            visaWeeks: sheet.visa_weeks,
            owner: sheet.role === 'owner',
            today,
            trigram: sheet.trigram,
            notes: notesByRow,
            showVisas: cols.visas,
            showPlanning: cols.planning,
            kinds,
            defaultKind,
            onOpen,
          }
        : null,
    [sheet, today, notesByRow, cols, onOpen, kinds, defaultKind],
  )
  const k = useMemo(() => (sheet ? kpis(rows, sheet.parties, sheet.visa_weeks, today) : null), [rows, sheet, today])
  const filtered = isFiltered(filter)
  const visible = useMemo(
    () => (sheet && filtered ? rows.filter((r) => keep.current.has(r.id) || matchRow(r, filter, sheet.parties, sheet.visa_weeks, today)) : rows),
    [rows, filter, filtered, sheet, today],
  )
  const onGridChange = useCallback(
    (after: CprdRow[]) => {
      if (!filtered) return change(after)
      const before = new Map(visible.map((r) => [r.id, r]))
      for (const r of after) if (before.get(r.id) !== r) keep.current.add(r.id)
      change(mergeVisible(live.current.rows, visible, after))
    },
    [filtered, visible, change],
  )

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
    if (confirmText && !(await ask(confirmText, { danger: false, ok }))) return
    setBusy(true)
    try {
      await flush()
      await api.setCprdStatus(s.id, status)
      const [fresh] = await api.listCprd(s.id)
      if (fresh) setSheet((cur) => (cur ? { ...cur, status: fresh.status } : cur))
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
  const guide = owner
    ? s.status === 'draft'
      ? { text: `${s.company_name} prépare son CPRD${s.members ? '' : ' (lien pas encore ouvert)'}. Vous pouvez aussi le remplir à sa place.`, action: <Button size="sm" disabled={busy || empty} onClick={() => setStatus('validated', `Valider le CPRD de ${s.company_name} ? Il devient la référence du suivi des diffusions et des visas.`, 'Valider')}>Valider le CPRD</Button> }
      : s.status === 'proposed'
        ? {
            text: `${s.company_name} a envoyé son CPRD : vérifiez les documents et les dates, puis validez.`,
            tone: 'warn',
            action: (
              <>
                <Button size="sm" variant="ghost" icon={<Undo2 size={15} />} disabled={busy} onClick={() => setStatus('draft')}>
                  Renvoyer en préparation
                </Button>
                <Button size="sm" variant="primary" icon={busy ? <Spinner /> : <Check size={15} />} disabled={busy} onClick={() => setStatus('validated')}>
                  Valider le CPRD
                </Button>
              </>
            ),
          }
        : { text: `CPRD validé : ${s.company_name} coche « Diffusé » après chaque dépôt dans la GED ; les retours de visa se reportent dans les colonnes des intervenants ou dans la fiche du document.`, action: <Button size="sm" variant="ghost" disabled={busy} onClick={() => setStatus('draft', `Rouvrir le CPRD de ${s.company_name} ? Il repasse en préparation : l’entreprise pourra modifier sa liste et devra la renvoyer.`, 'Rouvrir')}>Rouvrir le CPRD</Button> }
    : s.status === 'draft'
      ? {
          text: 'Listez vos documents (vous pouvez coller depuis Excel) avec leur trigramme et leur date de diffusion prévue, puis envoyez-les pour validation.',
          tone: 'plan',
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
        <ChevronLeft size={15} /> {owner ? `CPRD ${s.project_name}` : 'Mes CPRD'}
      </Link>

      <div className="flex items-end justify-between gap-x-4 gap-y-2 sm:flex-wrap">
        <div className="min-w-0">
          <p className="truncate text-[0.75rem] font-semibold text-ink-3">
            CPRD · {s.project_name}
            {s.lot_name ? ` · ${lotText(s.lot_name)}` : ''}
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="truncate font-title text-[1.625rem] leading-tight font-bold sm:text-[1.875rem]">{s.company_name}</h1>
            <StatusChip status={s.status} />
            <SaveBadge state={saveState} onRetry={flush} onReload={load} />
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
                    exportCprd({ ...s, rows }).catch((e) => notice(errorMessage(e)))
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
              exportCprd({ ...s, rows }).catch((e) => notice(errorMessage(e)))
            }}
          >
            Excel
          </Button>
        </div>
      </div>

      {/* Sur téléphone, l'aide tient sur une ligne : le « i » la déplie */}
      <div className={cx('flex flex-wrap items-center gap-x-2 gap-y-1.5 rounded-[8px] border px-2.5 py-1.5 text-[0.8125rem] sm:px-3 sm:py-2 sm:text-[0.8438rem]', guide.tone === 'warn' ? 'border-warn/30 bg-warn-soft/70' : guide.tone === 'good' ? 'border-good/25 bg-good-soft/60' : guide.tone === 'plan' ? 'border-plan/25 bg-plan-soft/60' : 'border-line-2 bg-sheet')}>
        <span className={cx('min-w-0 flex-1', !helpOpen && 'max-sm:truncate')}>{guide.text}</span>
        <button type="button" className="grid size-6 shrink-0 place-items-center rounded-full text-ink-3 hover:text-ink sm:hidden" aria-label={helpOpen ? 'Replier l’aide' : 'Lire l’aide en entier'} aria-expanded={helpOpen} onClick={() => setHelpOpen((o) => !o)}>
          <Info size={15} />
        </button>
        {guide.action && <span className="flex flex-wrap gap-1.5">{guide.action}</span>}
      </div>

      <KpiStrip k={k} active={filter.state} onPick={(st) => setFilter({ ...filter, state: st })} onAll={() => setFilter(NO_FILTER)} />

      <FilterBar
        rows={rows}
        filter={filter}
        onFilter={setFilter}
        menu={<ViewMenu cols={cols} onToggle={toggleCol} customWidths={Object.keys(widths).length > 0} onResetWidths={resetWidths} />}
      />
      {filtered && <FilterResult shown={visible.filter((r) => !isBlank(r)).length} total={k.total} onClear={() => setFilter(NO_FILTER)} />}

      <div ref={gridBox}>
        <CprdGrid rows={visible} onChange={onGridChange} ctx={ctx} height={height} widths={widths} onResize={resize} />
      </div>

      {open && (
        <RowPanel
          row={open}
          sheet={s}
          today={today}
          meId={userId ?? undefined}
          notes={notes.filter((n) => n.row_id === open.id)}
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
      {toast && (
        <div role="status" className="anim-rise fixed inset-x-3 bottom-4 z-50 mx-auto flex max-w-sm items-center gap-2 rounded-lg bg-night px-3.5 py-2.5 text-[0.875rem] text-white shadow-[var(--shadow-3)]">
          <Check size={16} className="shrink-0 text-good" /> {toast}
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
