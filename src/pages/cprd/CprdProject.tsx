// CPRD d'un projet, côté entreprise générale : entreprises, suivi, équipe et réglages.
// Administrateur : tout le projet ; collaborateur : les entreprises dont il est responsable.
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { Check, ChevronLeft, ChevronRight, Copy, History, MoreHorizontal, Pencil, Plus, Send, Trash2, X } from 'lucide-react'
import { api, errorMessage } from '../../data'
import { useAuth } from '../../data/auth'
import type { ProjectListItem } from '../../data/backend'
import { addDays, normalizePeople, EMPTY_CODES, fmtFr, fmtShort, inviteUrl, kpis, codesUsage, lotCodes, staffOf, todayIso, toggleStaff, projectLots, projectLotText, type CprdCode, type CprdCodes, type CprdLead, type CprdMailLog, type CprdMember, type CprdProjectInfo, type CprdSheet, lotText } from '../../lib/cprd'
import { HAND_ORDER, handOf, pointOf, toNudge, type Hand, type HandInfo } from '../../lib/cprdMail'
import { Button, Dialog, EmptyState, ErrorBox, Field, IconButton, Loading, Menu, MenuItem, Spinner, cx } from '../../components/ui'
import { ask, notice } from '../../components/confirm'
import { DocBar, StatusChip } from './parts'
import { CodesEditor } from './CodesEditor'
import { PeopleEditor } from './PeopleEditor'
import { SendDialog, recentMail } from './SendDialog'
import { TeamTab } from './CprdTeam'
import { InfoTip } from './IndiceDialog'
import { Avatar, AvatarStack } from '../../components/Avatar'
import { StaffAvatars } from './Staff'
import { personName, shortName } from '../../lib/person'
import { useProjectContext } from '../../lib/projectContext'

const CprdDashboard = lazy(() => import('./CprdDashboard'))
const CprdAdvanced = lazy(() => import('./CprdAdvanced'))

export async function copyText(text: string) {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    window.prompt('Copiez le lien :', text)
    return false
  }
}

/** « il y a 2 h », « hier », « il y a 3 j » */
export function ago(iso: string) {
  const min = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000))
  if (min < 1) return 'à l’instant'
  if (min < 60) return `il y a ${min} min`
  if (min < 60 * 24) return `il y a ${Math.round(min / 60)} h`
  const d = Math.round(min / 1440)
  return d === 1 ? 'hier' : `il y a ${d} j`
}

const HAND_TONES: Record<Hand, string> = {
  us: 'bg-warn-soft text-warn',
  company: 'bg-warn-soft text-warn',
  visas: 'bg-plan-soft text-plan',
  calm: 'bg-paper text-ink-2',
  done: 'bg-good-soft text-good',
}
/** Couleur de « au tour de » : rouge seulement en cas de retard ou de refus */
export const handTone = (h: HandInfo) => (h.urgent ? 'bg-bad-soft text-bad' : HAND_TONES[h.hand])
export const HAND_ICON: Record<Hand, string> = { us: '👉', company: '🏢', visas: '⏳', calm: '·', done: '✓' }

type Tab = 'entreprises' | 'suivi' | 'equipe' | 'reglages'
type Quick = 'link' | 'late' | 'week' | 'refused' | 'unassigned' | 'call' | 'validate'

export default function CprdProject() {
  const { pid = '' } = useParams()
  const nav = useNavigate()
  const { profile } = useAuth()
  const [params, setParams] = useSearchParams()
  const [sheets, setSheets] = useState<CprdSheet[] | null>(null)
  const [info, setInfo] = useState<CprdProjectInfo | null | undefined>(undefined)
  // Le bouton Consultation du bandeau ramène au même projet (si on en est propriétaire)
  const setCtx = useProjectContext((x) => x.set)
  const [team, setTeam] = useState<CprdMember[]>([])
  const [project, setProject] = useState<ProjectListItem | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [editing, setEditing] = useState<CprdSheet | 'new' | null>(null)
  const [sending, setSending] = useState<{ ids: string[]; all: boolean } | null>(null)
  const [log, setLog] = useState<CprdSheet | null>(null)
  const [toast, setToastState] = useState<{ text: string; undo?: () => void } | null>(null)
  const setToast = useCallback((text: string | null, undo?: () => void) => setToastState(text ? { text, undo } : null), [])
  const [quick, setQuick] = useState<Quick | null>(null)
  const today = todayIso()

  const load = useCallback(() => {
    Promise.all([api.listCprdProjects(), api.listCprd(), api.listProjects().catch(() => [] as ProjectListItem[])]).then(
      ([ps, xs, projects]) => {
        const own = projects.find((p) => p.project.id === pid) ?? null
        setProject(own)
        // Projet à soi sans CPRD encore : on démarre en administrateur
        const mineNew = own && own.project.owner_id === profile?.id ? { id: pid, name: own.project.name, is_example: !!own.project.is_example, role: 'admin' as const, owner: true, weekly: true, paused_until: null } : null
        const found = ps.find((p) => p.id === pid) ?? mineNew
        setInfo(found)
        if (found) setCtx({ pid, name: found.name, consult: !!found.owner, cprd: true })
        setSheets(xs.filter((s) => s.project_id === pid && s.role === 'owner'))
      },
      (e) => setError(errorMessage(e)),
    )
    api.listCprdTeam(pid).then(setTeam, () => setTeam([]))
  }, [pid, profile?.id, setCtx])
  useEffect(load, [load])
  useEffect(() => {
    if (!toast) return
    const t = window.setTimeout(() => setToast(null), toast.undo ? 7000 : 4500)
    return () => window.clearTimeout(t)
  }, [toast, setToast])

  const admin = info?.role === 'admin'
  const tab = ((params.get('t') as Tab | null) ?? 'entreprises') as Tab
  const setTab = (t: Tab) => setParams((p) => (t === 'entreprises' ? (p.delete('t'), p) : (p.set('t', t), p)), { replace: true })
  // Suivi avancé : dans l'adresse, avec le viseur et l'entreprise choisis
  const adv = params.get('avance') === '1'
  const openAdv = (on: boolean, viseur?: string) =>
    setParams((p) => {
      for (const k of ['viseur', 'ent']) p.delete(k)
      if (on) p.set('avance', '1')
      else p.delete('avance')
      if (viseur) p.set('viseur', viseur)
      return p
    })
  // Administrateur : bascule « Mes entreprises / Tout le projet »
  const [scope, setScope] = useState<'all' | 'mine'>('all')
  const mine = useCallback((s: CprdSheet) => !!profile && staffOf(s).some((x) => x.user_id === profile.id), [profile])
  const visible = useMemo(() => (sheets ?? []).filter((s) => !admin || scope === 'all' || mine(s)), [sheets, admin, scope, mine])

  // ⚡ À faire : ce qui attend une action, d'un coup d'œil
  const todo = useMemo(() => {
    const by = (f: (s: CprdSheet) => boolean) => visible.filter(f)
    return {
      validate: by((s) => s.status === 'proposed'),
      link: by((s) => !s.members),
      late: by((s) => s.status === 'validated' && pointOf(s.rows, s.parties, s.status, today).late.length > 0),
      week: by((s) => pointOf(s.rows, s.parties, s.status, today).soon.length > 0),
      refused: by((s) => pointOf(s.rows, s.parties, s.status, today).refused.length > 0),
      unassigned: admin ? (sheets ?? []).filter((s) => !s.lead) : [],
      call: by((s) => (s.nudges ?? 0) >= 3),
    }
  }, [visible, sheets, admin, today])

  if (error) return <ErrorBox message={error} onRetry={load} />
  if (!sheets || info === undefined) return <Loading label="Chargement du CPRD" />
  if (!info) {
    return (
      <EmptyState title="Projet introuvable" action={<Button onClick={() => nav('/cprd')}>Revenir au CPRD</Button>}>
        Ce projet n’existe plus, ou vous ne faites pas partie de son équipe CPRD.
      </EmptyState>
    )
  }

  const toAct = visible.filter((s) => toNudge(s, today) && !recentMail(s) && ((s.contacts?.length ?? 0) > 0 || s.members > 0))
  const list = quick ? (quick === 'validate' ? todo.validate : quick === 'unassigned' ? todo.unassigned : todo[quick]) : visible
  const tabs: { key: Tab; label: string }[] = [
    { key: 'entreprises', label: `🏢 Entreprises ${visible.length}` },
    { key: 'suivi', label: '📊 Suivi' },
    { key: 'equipe', label: `👥 Équipe ${team.length || ''}` },
    ...(admin ? [{ key: 'reglages' as Tab, label: '⚙️' }] : []),
  ]
  const chip = (key: Quick, label: string, n: number, tone = '') =>
    n > 0 && (
      <button type="button" aria-pressed={quick === key} className={cx('cprd-chip', quick === key && 'is-on', tone)} onClick={() => (setTab('entreprises'), setQuick(quick === key ? null : key))}>
        {label} <span className="cprd-chip-n">{n}</span>
      </button>
    )

  return (
    <div className={cx('mx-auto flex w-full flex-col gap-3', tab === 'suivi' && adv ? 'max-w-[1500px]' : 'max-w-[1100px]')}>
      <Link to="/" className="inline-flex items-center gap-1 self-start text-[0.8438rem] text-ink-2 hover:text-ink">
        <ChevronLeft size={15} /> Mes projets
      </Link>
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div className="min-w-0">
          <p className="text-[0.75rem] font-semibold text-ink-3">
            {[project?.project.reference, admin ? '👑 Admin' : '👤 Collaborateur', info.is_example && 'projet exemple : aucun e-mail ne part'].filter(Boolean).join(' · ')}
          </p>
          <h1 className="truncate font-title text-[1.625rem] leading-none font-bold sm:text-[2rem]">{info.name}</h1>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {visible.length > 1 && tab !== 'suivi' && (
            <Button size="sm" onClick={() => setSending({ ids: toAct.map((s) => s.id), all: true })} title="Choisir les entreprises à relancer, avec un aperçu de l’e-mail">
              ✉️ Relancer{toAct.length ? ` (${toAct.length})` : ''}
            </Button>
          )}
          <Button size="sm" variant="primary" icon={<Plus size={15} />} onClick={() => setEditing('new')}>
            Entreprise
          </Button>
        </div>
      </div>

      {sheets.length > 0 && tab === 'entreprises' && (
        <div className="cprd-chips -mx-0.5 flex items-center" aria-label="À faire">
          <span className="shrink-0 pr-1 text-[0.75rem] font-semibold text-ink-3">⚡ À faire</span>
          {chip('call', '📞 À appeler', todo.call.length)}
          {chip('validate', '👉 À valider', todo.validate.length)}
          {chip('late', '⏰ En retard', todo.late.length)}
          {chip('refused', '✗ Refusés', todo.refused.length)}
          {chip('link', '🔗 Lien pas ouvert', todo.link.length)}
          {chip('week', '📅 Cette semaine', todo.week.length)}
          {chip('unassigned', '👤 Sans responsable', todo.unassigned.length)}
          {!Object.values(todo).some((x) => x.length) && <span className="text-[0.75rem] text-good">Rien d’urgent ✓</span>}
        </div>
      )}

      <div className="flex items-center gap-2 border-b border-line-2">
        <nav className="cprd-tabs-bar flex min-w-0 flex-1 gap-0.5 overflow-x-auto" role="tablist">
          {tabs.map((t) => (
            <button key={t.key} type="button" role="tab" aria-selected={tab === t.key} className={cx('cprd-tabbtn', tab === t.key && 'is-on')} onClick={() => setTab(t.key)}>
              {t.label}
            </button>
          ))}
        </nav>
        {admin && (tab === 'entreprises' || tab === 'suivi') && (
          <div className="flex shrink-0 rounded-[6px] border border-line-2 p-0.5 text-[0.75rem]" role="group" aria-label="Entreprises affichées">
            {(['all', 'mine'] as const).map((k) => (
              <button key={k} type="button" aria-pressed={scope === k} className={cx('rounded-[4px] px-2 py-0.5 font-medium', scope === k ? 'bg-plan-soft text-plan' : 'text-ink-3 hover:text-ink')} onClick={() => setScope(k)}>
                {k === 'all' ? 'Tout' : '👤 Moi'}
              </button>
            ))}
          </div>
        )}
      </div>

      {tab === 'entreprises' &&
        (!sheets.length ? (
          <EmptyState
            title="Ajoutez votre premier sous-traitant"
            action={
              <Button variant="primary" icon={<Plus size={16} />} onClick={() => setEditing('new')}>
                Entreprise
              </Button>
            }
          >
            Chaque entreprise reçoit son lien par e-mail. Elle y liste ses documents et leurs dates de diffusion, vous le validez puis suivez les visas.
          </EmptyState>
        ) : (
          <CompanyList
            sheets={list}
            team={team}
            admin={admin}
            today={today}
            filtered={!!quick}
            onClearFilter={() => setQuick(null)}
            onEdit={setEditing}
            onSend={(s) => setSending({ ids: [s.id], all: false })}
            onLog={setLog}
            onChanged={load}
            onToast={setToast}
          />
        ))}
      {tab === 'suivi' && (
        <Suspense fallback={<Loading label="Chargement du suivi" />}>
          {sheets.length > 0 && (
            <div className="inline-flex justify-self-start self-start rounded-[7px] border border-line-2 bg-paper p-0.5 text-[0.8125rem]" role="group" aria-label="Niveau de détail du suivi">
              {([false, true] as const).map((v) => (
                <button key={String(v)} type="button" aria-pressed={adv === v} className={cx('rounded-[5px] px-2.5 py-1 font-semibold', adv === v ? 'bg-sheet text-ink shadow-sm' : 'text-ink-3 hover:text-ink')} onClick={() => openAdv(v)}>
                  {v ? '🔍 Suivi avancé' : '📊 Vue d’ensemble'}
                </button>
              ))}
            </div>
          )}
          {adv && sheets.length > 0 ? (
            <CprdAdvanced sheets={visible} today={today} project={info.name} mine={!admin || scope === 'mine'} />
          ) : (
            <CprdDashboard sheets={visible} today={today} onOpen={(id) => nav(`/cprd/s/${id}`)} onSend={(ids) => setSending({ ids, all: ids.length > 1 })} onParty={(key) => openAdv(true, key)} />
          )}
        </Suspense>
      )}
      {tab === 'equipe' && <TeamTab projectId={pid} team={team} sheets={sheets} admin={admin} meId={profile?.id ?? ''} onChanged={load} onToast={setToast} />}
      {tab === 'reglages' && admin && <SettingsTab info={info} sheets={sheets} lots={project?.lots ?? []} onChanged={load} onToast={setToast} />}

      {editing && (
        <CompanyDialog
          sheet={editing === 'new' ? null : editing}
          projectId={pid}
          lots={project?.lots ?? lotsFromSheets(sheets)}
          lotList={(sheets[0]?.codes ?? info.codes ?? EMPTY_CODES).lots}
          team={team}
          admin={admin}
          example={info.is_example}
          model={sheets[0] ?? null}
          onClose={() => setEditing(null)}
          onDone={(text) => {
            load()
            if (text) setToast(text)
          }}
        />
      )}
      {sending && (
        <SendDialog
          sheets={sending.all ? visible : visible.filter((s) => sending.ids.includes(s.id))}
          initial={sending.ids}
          example={info.is_example}
          onClose={() => setSending(null)}
          onSent={(text) => {
            setSending(null)
            setToast(text)
            load()
          }}
        />
      )}
      {log && <MailLogDialog sheet={log} onClose={() => setLog(null)} />}
      {toast && (
        <div role="status" className="pointer-events-none fixed bottom-4 left-1/2 z-50 flex w-max max-w-[92vw] -translate-x-1/2 items-center gap-2 rounded-[10px] bg-night px-3.5 py-2 text-[0.875rem] text-white shadow-lg">
          <Check size={15} className="shrink-0 text-good" />
          <span className="min-w-0">{toast.text}</span>
          {toast.undo && (
            <button
              type="button"
              className="pointer-events-auto -my-1 -mr-1.5 shrink-0 rounded-[6px] px-2 py-1 font-semibold text-marker hover:bg-white/10"
              onClick={() => {
                const undo = toast.undo
                setToast(null)
                undo?.()
              }}
            >
              Annuler
            </button>
          )}
        </div>
      )}
    </div>
  )
}

const lotsFromSheets = (sheets: CprdSheet[]) => {
  const seen = new Map<string, { id: string; name: string; code: string; due_date: string | null }>()
  for (const s of sheets) if (s.lot_id && s.lot_name && !seen.has(s.lot_id)) seen.set(s.lot_id, { id: s.lot_id, name: s.lot_name, code: '', due_date: null })
  return [...seen.values()]
}

type Staff = { lead_id: string | null; helpers: string[] }

// ─── Liste des entreprises, triées par urgence (« la main ») ───────────────────
function CompanyList({
  sheets,
  team,
  admin,
  today,
  filtered,
  onClearFilter,
  onEdit,
  onSend,
  onLog,
  onChanged,
  onToast,
}: {
  sheets: CprdSheet[]
  team: CprdMember[]
  admin: boolean
  today: string
  filtered: boolean
  onClearFilter: () => void
  onEdit: (s: CprdSheet) => void
  onSend: (s: CprdSheet) => void
  onLog: (s: CprdSheet) => void
  onChanged: () => void
  onToast: (t: string, undo?: () => void) => void
}) {
  const { profile } = useAuth()
  const meId = profile?.id ?? ''
  const [all, setAll] = useState(false)
  const [copied, setCopied] = useState<string | null>(null)
  const sorted = useMemo(
    () =>
      sheets
        .map((s) => ({ s, h: handOf(s, today), k: { ...kpis(s.rows, s.parties, s.visa_weeks, today), ...(s.status === 'validated' ? {} : { late: 0 }) } }))
        .sort((a, b) => HAND_ORDER[a.h.hand] - HAND_ORDER[b.h.hand] || b.k.late - a.k.late || a.s.company_name.localeCompare(b.s.company_name)),
    [sheets, today],
  )
  const LIMIT = 8
  const rows = all ? sorted : sorted.slice(0, LIMIT)

  const remove = async (s: CprdSheet) => {
    if (!(await ask(`Supprimer le CPRD de ${s.company_name} ? Ses ${s.rows.length} lignes et ses remarques seront effacées, et son lien ne marchera plus.`, { ok: 'Supprimer' }))) return
    try {
      await api.deleteCprdSheet(s.id)
      onChanged()
    } catch (e) {
      notice(errorMessage(e))
    }
  }
  const copy = async (s: CprdSheet) => {
    if (!s.token) return
    if (await copyText(inviteUrl(s.token))) {
      setCopied(s.id)
      setTimeout(() => setCopied(null), 1800)
    }
  }
  const setStaff = async (s: CprdSheet, next: Staff, msg: string | null, undo?: () => void) => {
    try {
      await api.updateCprdSheet(s.id, next)
      if (msg) onToast(msg, undo)
      return true
    } catch (e) {
      notice(errorMessage(e))
      return false
    } finally {
      onChanged()
    }
  }


  if (!sheets.length)
    return (
      <p className="panel px-3 py-4 text-center text-[0.875rem] text-ink-3">
        Aucune entreprise ici.{' '}
        {filtered && (
          <button type="button" className="font-semibold text-plan hover:underline" onClick={onClearFilter}>
            Tout afficher
          </button>
        )}
      </p>
    )

  return (
    <div className="flex flex-col gap-1.5">
      {filtered && (
        <button type="button" className="inline-flex items-center gap-1 self-start text-[0.75rem] font-semibold text-plan hover:underline" onClick={onClearFilter}>
          <X size={13} /> {sheets.length} entreprise{sheets.length > 1 ? 's' : ''} · effacer le filtre
        </button>
      )}
      <ul className="flex flex-col gap-1.5">
        {rows.map(({ s, h, k }) => (
          <li key={s.id} className="panel flex items-center gap-2 py-2 pr-1.5 pl-3">
            <Link to={`/cprd/s/${s.id}`} className="flex min-w-0 flex-1 items-center gap-2.5">
              <span className="min-w-0 flex-1">
                <span className="flex min-w-0 items-center gap-1.5">
                  <span className="truncate font-semibold">{s.company_name}</span>
                  <span className="max-sm:hidden">
                    <StatusChip status={s.status} />
                  </span>
                </span>
                <span className="block truncate text-[0.7812rem] text-ink-3 max-sm:hidden">
                  {[s.lot_name && lotText(s.lot_name), `${k.total} doc.`, k.next && `prochaine diffusion ${fmtShort(k.next)}`, s.last_mail && `✉️ ${ago(s.last_mail.at)}${s.last_mail.by === 'auto' ? ' (auto)' : ''}`]
                    .filter(Boolean)
                    .join(' · ')}
                </span>
                {/* Téléphone : qui doit agir d'abord, puis le dernier envoi */}
                <span className="flex min-w-0 items-center gap-1.5 text-[0.7812rem] sm:hidden">
                  <span className="[&>span]:px-1.5 [&>span]:py-0 [&>span]:text-[0.6875rem]">
                    <StatusChip status={s.status} />
                  </span>
                  <span className="min-w-0 truncate">
                    <span className={cx('font-semibold', h.urgent ? 'text-bad' : h.hand === 'us' ? 'text-warn' : 'text-ink-2')}>
                      {HAND_ICON[h.hand]} {h.label}
                    </span>
                    <span className="text-ink-3">{s.last_mail ? ` · ✉️ ${ago(s.last_mail.at)}` : ''}</span>
                  </span>
                </span>
                <DocBar k={k} className="mt-1 max-w-[320px]" />
              </span>
              <span className={cx('hidden shrink-0 rounded-full px-2 py-0.5 text-[0.7188rem] font-semibold sm:inline', handTone(h))} title="Au tour de qui d’agir">
                {HAND_ICON[h.hand]} {h.label}
              </span>
            </Link>
            <StaffChip sheet={s} team={team} admin={admin} meId={meId} onChange={(next, msg, undo) => setStaff(s, next, msg, undo)} />
            {h.hand === 'us' ? (
              <Link to={`/cprd/s/${s.id}`} className="inline-flex h-8 shrink-0 items-center gap-1 rounded-[5px] bg-plan px-2 text-[0.8125rem] font-semibold text-white hover:brightness-110" title="Ouvrir pour valider">
                ✅<span className="max-sm:hidden"> Valider</span>
              </Link>
            ) : (s.nudges ?? 0) >= 3 ? (
              <Link to={`/cprd/s/${s.id}`} className="grid size-8 shrink-0 place-items-center rounded-[5px] hover:bg-paper" title="3 relances sans réaction : appelez l’entreprise">
                📞
              </Link>
            ) : (
              <IconButton label={recentMail(s) ? `Envoyé ${ago(s.last_mail!.at)} : renvoyer ?` : `Envoyer à ${s.company_name}`} onClick={() => onSend(s)}>
                <Send size={16} className={recentMail(s) ? 'text-ink-3' : 'text-plan'} />
              </IconButton>
            )}
            <Menu label={`Plus d’actions pour ${s.company_name}`} icon={<MoreHorizontal size={18} />}>
              {(close) => (
                <>
                  <MenuItem icon={copied === s.id ? <Check /> : <Copy />} onClick={() => (close(), copy(s))}>
                    Copier son lien
                  </MenuItem>
                  <MenuItem icon={<History />} onClick={() => (close(), onLog(s))}>
                    E-mails envoyés
                  </MenuItem>
                  <MenuItem icon={<Pencil />} onClick={() => (close(), onEdit(s))}>
                    Modifier l’entreprise
                  </MenuItem>
                  {admin && (
                    <MenuItem icon={<Trash2 />} onClick={() => (close(), remove(s))}>
                      Supprimer ce CPRD
                    </MenuItem>
                  )}
                </>
              )}
            </Menu>
            <ChevronRight size={15} className="hidden shrink-0 text-ink-3 sm:block" />
          </li>
        ))}
      </ul>
      {sorted.length > LIMIT && (
        <button type="button" className="self-start text-[0.8125rem] font-semibold text-plan hover:underline" onClick={() => setAll(!all)}>
          {all ? 'Réduire' : `Tout voir (${sorted.length})`}
        </button>
      )}
    </div>
  )
}

/**
 * « 👤 Paul +1 ▾ » : les responsables de l'entreprise. L'administrateur en coche plusieurs (le menu reste ouvert ;
 * état local et écritures en file, pour que des clics rapides ne s'écrasent pas) ; ⭐ marque l'interlocuteur, nommé
 * dans les e-mails à l'entreprise, ☆ en fait un autre l'interlocuteur. Collaborateur : lecture seule.
 */
function StaffChip({
  sheet,
  team,
  admin,
  meId,
  onChange,
}: {
  sheet: CprdSheet
  team: CprdMember[]
  admin: boolean
  meId: string
  onChange: (next: Staff, msg: string | null, undo?: () => void) => Promise<boolean>
}) {
  const fromSheet = () => ({ lead_id: sheet.lead?.id ?? null, helpers: (sheet.helpers ?? []).map((h) => h.id) })
  const [cur, setCur] = useState(fromSheet)
  // Ordre figé à l'ouverture du menu : rien ne bouge sous le doigt pendant qu'on coche
  const [order, setOrder] = useState<string[]>([])
  const pending = useRef(0)
  const queue = useRef<Promise<unknown>>(Promise.resolve())
  const latest = useRef(fromSheet)
  useEffect(() => {
    latest.current = fromSheet
  })
  const key = `${sheet.lead?.id ?? ''}|${(sheet.helpers ?? []).map((h) => h.id).join(',')}`
  useEffect(() => {
    if (!pending.current) setCur(latest.current())
  }, [key])

  // Membre de l'équipe, ou à défaut la fiche (responsable pas encore dans la liste chargée)
  const personOf = (id: string): CprdLead | CprdMember | undefined => team.find((t) => t.id === id) ?? staffOf(sheet).find((x) => x.id === id)
  const nameOf = (id: string | null) => {
    const m = id ? personOf(id) : undefined
    return m ? personName(m) : ''
  }
  const ids = [...(cur.lead_id ? [cur.lead_id] : []), ...cur.helpers]
  const people = ids.map(personOf).filter(Boolean) as (CprdLead | CprdMember)[]

  if (!admin || team.length < 2) {
    if (!admin && ids.length < 2) return null
    return <StaffAvatars people={people} company={sheet.company_name} meId={meId} />
  }

  const apply = (next: Staff, msg: string | null, undo?: () => void) => {
    setCur(next)
    pending.current++
    queue.current = queue.current.then(async () => {
      const ok = await onChange(next, msg, undo)
      if (!--pending.current && !ok) setCur(latest.current())
    })
  }
  const toggle = (m: CprdMember) => {
    const next = toggleStaff(cur.lead_id, cur.helpers, m.id)
    if (!next) return
    const before = cur
    const added = next.lead_id === m.id ? !ids.includes(m.id) : next.helpers.includes(m.id)
    if (added) return apply(next, m.user_id === meId ? `${sheet.company_name} : vous en êtes responsable.` : `${sheet.company_name} : ${personName(m)} fait partie des responsables.`)
    // Retrait : toujours annulable (un appui de trop sur la ligne suffit à retirer quelqu'un)
    const lead = next.lead_id !== before.lead_id && next.lead_id ? ` · ⭐ ${nameOf(next.lead_id)} devient le référent` : ''
    apply(next, `${personName(m)} retiré des responsables de ${sheet.company_name}${lead}.`, () => apply(before, `${sheet.company_name} : responsables rétablis.`))
  }
  const promote = (m: CprdMember) =>
    apply({ lead_id: m.id, helpers: [...cur.helpers.filter((h) => h !== m.id), ...(cur.lead_id ? [cur.lead_id] : [])] }, `⭐ ${sheet.company_name} : ${personName(m)} devient le référent.`)
  // Responsables d'abord (interlocuteur en tête), un trait, puis le reste de l'équipe
  const rank = (id: string) => (order.includes(id) ? order.indexOf(id) : order.length + team.findIndex((t) => t.id === id))
  const sorted = [...team].sort((a, b) => rank(a.id) - rank(b.id))

  return (
    <Menu
      wide
      label={`Responsables de ${sheet.company_name} : ${ids.map(nameOf).join(', ') || 'aucun'}`}
      icon={<AvatarStack people={people} empty="Attribuer un responsable" />}
      onOpen={() => setOrder(ids)}
    >
      {() => (
        <>
          <p className="px-3 pt-1.5 pb-1 text-[0.6875rem] font-semibold text-ink-3">👥 Responsables</p>
          {sorted.map((m, i) => {
            const isLead = m.id === cur.lead_id
            const on = isLead || cur.helpers.includes(m.id)
            const last = on && ids.length === 1
            const firstOther = i > 0 && i === order.filter((id) => team.some((t) => t.id === id)).length
            return (
              <div key={m.id} className={cx('flex items-center pr-1 hover:bg-paper', firstOther && 'border-t border-line-2')}>
                <button
                  type="button"
                  role="menuitemcheckbox"
                  aria-checked={on}
                  disabled={last}
                  className="flex min-w-0 flex-1 items-center gap-2.5 py-1.5 pl-3 text-left text-[0.875rem] disabled:cursor-default"
                  onClick={() => toggle(m)}
                >
                  {last ? (
                    <span className="grid size-4 shrink-0 place-items-center text-[0.75rem]" title="Seul responsable : ajoutez-en un autre avant de le retirer">
                      🔒
                    </span>
                  ) : (
                    <span className={cx('grid size-4 shrink-0 place-items-center rounded-[4px] border', on ? 'border-plan bg-plan text-white' : 'border-line')}>{on && <Check size={12} strokeWidth={3} />}</span>
                  )}
                  <Avatar p={m} />
                  <span className="min-w-0 flex-1 leading-tight">
                    <span className="block truncate">
                      {personName(m)}
                      {m.user_id === meId && <span className="ml-1 text-[0.75rem] text-ink-3">(vous)</span>}
                    </span>
                    <span className="block truncate text-[0.7188rem] text-ink-3">{m.email}</span>
                  </span>
                </button>
                {isLead ? (
                  <span className="grid size-8 shrink-0 place-items-center text-[0.9375rem]" title="Référent : nommé dans les e-mails à l’entreprise">
                    ⭐
                  </span>
                ) : on ? (
                  <button type="button" className="grid size-8 shrink-0 place-items-center rounded-[5px] text-[1rem] text-ink-3 hover:bg-plan-soft hover:text-plan" title="En faire le référent de l’entreprise" aria-label={`Faire de ${personName(m)} le référent`} onClick={() => promote(m)}>
                    ☆
                  </button>
                ) : (
                  <span className="size-8 shrink-0" />
                )}
              </div>
            )
          })}
          <p className="border-t border-line-2 px-3 pt-1.5 pb-1 text-[0.6875rem] text-ink-3">⭐ référent (nommé dans les e-mails) · ✓ reçoivent les alertes</p>
        </>
      )}
    </Menu>
  )
}

// ─── Ajout ou modification d'une entreprise ─────────────────────────────────────
function CompanyDialog({
  sheet,
  projectId,
  lots,
  lotList,
  team,
  admin,
  example,
  model,
  onClose,
  onDone,
}: {
  sheet: CprdSheet | null
  projectId: string
  lots: { id: string; name: string; code: string }[]
  /** Liste des lots du projet (codification), partagée avec la Consultation */
  lotList: CprdCode[]
  team: CprdMember[]
  admin: boolean
  example: boolean
  model: CprdSheet | null
  onClose: () => void
  onDone: (toast?: string) => void
}) {
  const nav = useNavigate()
  const { profile } = useAuth()
  const meMember = team.find((t) => t.user_id === profile?.id)
  // Lots du projet : la liste de la codification, chaque lot relié à sa consultation, puis les consultations hors liste
  const projectLotList = projectLots(lotList, lots)
  const lotChoice = (code: string | null | undefined, lotId: string | null | undefined) => {
    const byCode = code ? projectLotList.find((l) => l.listed && l.code === code) : undefined
    if (byCode) return `code:${byCode.code}`
    const byLot = lotId ? projectLotList.find((l) => l.lot_id === lotId) : undefined
    return byLot ? (byLot.listed ? `code:${byLot.code}` : `lot:${lotId}`) : ''
  }
  const [form, setForm] = useState({
    company_name: sheet?.company_name ?? '',
    lot: lotChoice(sheet?.lot_code, sheet?.lot_id),
    people: normalizePeople(sheet?.people, sheet?.contacts ?? (sheet?.company_email ? [sheet.company_email] : [])),
    trigram: sheet?.trigram ?? '',
    lead_id: sheet ? (sheet.lead?.id ?? '') : (meMember?.id ?? ''),
    helpers: (sheet?.helpers ?? []).map((h) => h.id),
    due_date: sheet?.due_date ?? addDays(todayIso(), 14),
    weekly: sheet?.weekly ?? true,
  })
  // À l'ajout : envoyer l'invitation tout de suite, ou préremplir d'abord (GED, intervenants, liste)
  const [now, setNow] = useState(true)
  // Entreprise déjà créée (si l'envoi de l'invitation a échoué, un nouveau clic ne la recrée pas)
  const [createdId, setCreatedId] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // Adresses qui recevront l'invitation (contacts qui veulent des e-mails)
  const emails = form.people.filter((p) => p.notify !== 'none').map((p) => p.email)
  const set = (k: 'company_name' | 'lot' | 'trigram' | 'due_date') => (e: { target: { value: string } }) =>
    setForm((f) => ({ ...f, [k]: k === 'trigram' ? e.target.value.toUpperCase() : e.target.value }))
  // Responsables : mêmes règles que le menu 👤 (le premier coché devient l'interlocuteur, on ne retire pas le dernier)
  const toggleStaffIn = (id: string) =>
    setForm((f) => {
      const next = toggleStaff(f.lead_id || null, f.helpers, id)
      return next ? { ...f, lead_id: next.lead_id ?? '', helpers: next.helpers } : f
    })
  const promote = (id: string) => setForm((f) => ({ ...f, lead_id: id, helpers: [...f.helpers.filter((h) => h !== id), ...(f.lead_id ? [f.lead_id] : [])] }))
  const staffIds = [...(form.lead_id ? [form.lead_id] : []), ...form.helpers]
  const staffOrder = [...staffIds.map((id) => team.find((t) => t.id === id)).filter(Boolean), ...team.filter((t) => !staffIds.includes(t.id))] as CprdMember[]
  const staffChanged = !!sheet && (form.lead_id !== (sheet.lead?.id ?? '') || form.helpers.join() !== (sheet.helpers ?? []).map((h) => h.id).join())

  const submit = async () => {
    setBusy(true)
    setError(null)
    try {
      // Lot de la liste : son code, et la consultation du même numéro s'il y en a une ; consultation hors liste : son seul lien
      const chosen = form.lot.startsWith('code:') ? projectLotList.find((l) => l.listed && `code:${l.code}` === form.lot) : undefined
      const lot = chosen ? { lot_code: chosen.code, lot_id: chosen.lot_id } : { lot_code: '', lot_id: form.lot.startsWith('lot:') ? form.lot.slice(4) : null }
      const data = { company_name: form.company_name.trim(), ...lot, people: form.people, trigram: form.trigram.trim(), due_date: form.due_date || null }
      if (sheet) {
        await api.updateCprdSheet(sheet.id, { ...data, weekly: form.weekly, ...(admin && form.lead_id && staffChanged ? { lead_id: form.lead_id, helpers: form.helpers } : {}) })
        onDone('Entreprise enregistrée.')
        onClose()
        return
      }
      // Même GED et mêmes intervenants que les autres entreprises du projet
      const id =
        createdId ??
        (await api.createCprdSheet({
          project_id: projectId,
          ...data,
          ...(admin && form.lead_id ? { lead_id: form.lead_id, helpers: form.helpers } : {}),
          ...(model ? { ged_url: model.ged_url, parties: model.parties, visa_weeks: model.visa_weeks } : {}),
        }))
      setCreatedId(id)
      if (now && emails.length) {
        try {
          const r = await api.sendCprd([id], '')
          onDone(r.sent ? `✉️ Invitation ${example ? 'notée (projet exemple)' : 'envoyée'} à ${form.company_name.trim()}.` : 'Entreprise ajoutée.')
        } catch {
          onDone(`${form.company_name.trim()} ajoutée, mais l’invitation n’est pas partie : réessayez avec ✉️.`)
        }
        onClose()
      } else {
        onDone('Entreprise ajoutée : envoyez-lui son lien quand son CPRD est prêt.')
        nav(`/cprd/s/${id}`)
      }
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog
      open
      onClose={onClose}
      title={sheet ? 'Modifier l’entreprise' : '➕ Entreprise'}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Annuler
          </Button>
          <Button variant="primary" disabled={busy || !form.company_name.trim()} icon={busy ? <Spinner /> : undefined} onClick={submit}>
            {sheet ? 'Enregistrer' : now && emails.length ? '✉️ Ajouter et inviter' : '📝 Ajouter et préremplir'}
          </Button>
        </>
      }
    >
      <form
        className="grid gap-2.5 pb-2 sm:grid-cols-2"
        onSubmit={(e) => {
          e.preventDefault()
          if (form.company_name.trim()) submit()
        }}
      >
        <Field label="Entreprise" htmlFor="cc-name" className="sm:col-span-2">
          <input id="cc-name" className="field py-1.5" value={form.company_name} onChange={set('company_name')} autoFocus required placeholder="Ex. Plomberie Durand" />
        </Field>
        <Field
          label="Lot"
          htmlFor="cc-lot"
          info={<InfoTip>Liste des lots du projet, la même que la Consultation (⚙️ Réglages ▸ Codification). 📋 = lot en consultation : l’entreprise y est reliée.</InfoTip>}
        >
          <select id="cc-lot" className="field py-1.5" value={form.lot} onChange={set('lot')}>
            <option value="">— Aucun lot —</option>
            {projectLotList
              .filter((l) => l.listed)
              .map((l) => (
                <option key={l.code} value={`code:${l.code}`}>
                  {projectLotText(l)}
                  {l.lot_id ? ' 📋' : ''}
                </option>
              ))}
            {projectLotList.some((l) => !l.listed) && (
              <optgroup label="Consultations hors liste">
                {projectLotList
                  .filter((l) => !l.listed)
                  .map((l) => (
                    <option key={l.lot_id} value={`lot:${l.lot_id}`}>
                      {projectLotText(l)} 📋
                    </option>
                  ))}
              </optgroup>
            )}
          </select>
        </Field>
        <Field label="Trigramme (code émetteur)" htmlFor="cc-tri">
          <input id="cc-tri" className="field py-1.5 uppercase" maxLength={12} value={form.trigram} onChange={set('trigram')} placeholder="Ex. PLD" />
        </Field>
        <Field label="CPRD à rendre avant le" htmlFor="cc-due">
          <input id="cc-due" type="date" className="field py-1.5" value={form.due_date ?? ''} onChange={set('due_date')} />
        </Field>
        {sheet && (
          <label className="flex items-center gap-2 text-[0.875rem] sm:self-end sm:pb-2">
            <input type="checkbox" className="size-4 accent-[var(--color-plan)]" checked={form.weekly} onChange={(e) => setForm((f) => ({ ...f, weekly: e.target.checked }))} />
            Relance du lundi
            <InfoTip>Le lundi à 8 h, un point lui part seulement s’il y a quelque chose à faire, et jamais moins de 3 jours après un autre e-mail.</InfoTip>
          </label>
        )}
        <fieldset className="grid gap-1 sm:col-span-2">
          <legend className="mb-1 flex items-center gap-1 text-[0.8125rem] font-semibold text-ink-2">
            <span className="min-w-0 truncate">👷 Contacts {form.company_name.trim() ? `chez ${form.company_name.trim()}` : 'de l’entreprise'}</span>
            {form.people.length > 0 && <span className="num font-normal text-ink-3">({form.people.length})</span>}
            <InfoTip>Les personnes de l’entreprise : chacune avec les e-mails qu’elle reçoit (🔔 tout, ⚡ l’essentiel, 🔕 aucun) et son accès au CPRD une fois connectée (✏️ modifier, 👁️ lecture seule). ⭐ le référent, en tête des destinataires.</InfoTip>
          </legend>
          <PeopleEditor people={form.people} onChange={(people) => setForm((f) => ({ ...f, people }))} joined={sheet?.joined} />
        </fieldset>
        {team.length > 1 && (
          <fieldset className="grid gap-1 sm:col-span-2">
            <legend className="mb-1 flex items-center gap-1 text-[0.8125rem] font-semibold text-ink-2">
              👥 Suivi par votre équipe
              <InfoTip>Vos collègues (onglet 👥 Équipe) qui suivent cette entreprise : tous reçoivent ses alertes et peuvent suivre son CPRD. ⭐ Le référent est nommé dans les e-mails à l’entreprise ; ☆ pour le changer.</InfoTip>
            </legend>
            {admin ? (
              <span className="flex flex-wrap gap-1">
                {staffOrder.map((m) => {
                  const isLead = m.id === form.lead_id
                  const on = isLead || form.helpers.includes(m.id)
                  const last = on && staffIds.length === 1
                  return (
                    <span key={m.id} className={cx('inline-flex items-center rounded-full border text-[0.8125rem]', on ? 'border-plan bg-plan-soft font-semibold text-plan' : 'border-line-2 text-ink-2')}>
                      <button type="button" aria-pressed={on} disabled={last} title={last ? 'Seul responsable' : m.email} className="inline-flex items-center gap-1 py-0.5 pr-1 pl-2 disabled:cursor-default" onClick={() => toggleStaffIn(m.id)}>
                        {last ? <span className="text-[0.6875rem]">🔒</span> : on ? <Check size={13} strokeWidth={3} /> : <Plus size={13} />}
                        <Avatar p={m} size="xs" />
                        {shortName(m)}
                      </button>
                      {isLead ? (
                        <span className="pr-2" title="Référent : nommé dans les e-mails à l’entreprise">
                          ⭐
                        </span>
                      ) : on ? (
                        <button type="button" className="pr-2 pl-0.5 text-ink-3 hover:text-plan" title="En faire le référent" aria-label={`Faire de ${personName(m)} le référent`} onClick={() => promote(m.id)}>
                          ☆
                        </button>
                      ) : (
                        <span className="pr-1" />
                      )}
                    </span>
                  )
                })}
              </span>
            ) : (
              <span className="text-[0.875rem] text-ink-2">{staffOrder.filter((m) => staffIds.includes(m.id)).map((m) => `${shortName(m)}${m.id === form.lead_id ? ' ⭐' : ''}`).join(', ') || 'Aucun'}</span>
            )}
          </fieldset>
        )}
        {!sheet && (
          <fieldset className="grid gap-1 sm:col-span-2">
            <legend className="mb-1 text-[0.8125rem] font-semibold text-ink-2">Ensuite</legend>
            <label className="flex items-center gap-2 text-[0.875rem]">
              <input type="radio" name="cc-next" className="size-4 accent-[var(--color-plan)]" checked={now} disabled={!emails.length} onChange={() => setNow(true)} />
              ✉️ Envoyer l’invitation maintenant{!emails.length && <span className="text-[0.75rem] text-ink-3"> (ajoutez un e-mail)</span>}
            </label>
            <label className="flex items-center gap-2 text-[0.875rem]">
              <input type="radio" name="cc-next" className="size-4 accent-[var(--color-plan)]" checked={!now || !emails.length} onChange={() => setNow(false)} />
              📝 Préremplir d’abord (liste, GED, intervenants), inviter ensuite
            </label>
          </fieldset>
        )}
        {error && <p className="text-[0.875rem] text-bad sm:col-span-2">{error}</p>}
        <button type="submit" hidden />
      </form>
    </Dialog>
  )
}

// ─── Journal des e-mails d'une entreprise ───────────────────────────────────────
const MAIL_LABEL: Record<string, string> = {
  invite: '🔗 Invitation',
  point: '✉️ Point',
  weekly: '🗓️ Relance du lundi',
  validated: '✅ CPRD validé',
  rework: '↩️ À reprendre',
  refused: '✗ Refus',
}
const MAIL_STATUS: Record<CprdMailLog['status'], string> = { queued: 'en attente', sending: 'en cours', sent: '', skipped: 'sautée (rien à faire)', failed: '⚠️ échec' }

function MailLogDialog({ sheet, onClose }: { sheet: CprdSheet; onClose: () => void }) {
  const [log, setLog] = useState<CprdMailLog[] | null>(null)
  useEffect(() => {
    api.cprdMailLog(sheet.id).then(setLog, () => setLog([]))
  }, [sheet.id])
  return (
    <Dialog open onClose={onClose} title={`E-mails · ${sheet.company_name}`}>
      {!log ? (
        <Loading label="Chargement" />
      ) : !log.length ? (
        <p className="text-[0.875rem] text-ink-3">Aucun e-mail envoyé pour l’instant.</p>
      ) : (
        <ul className="divide-y divide-line-2 text-[0.8438rem]">
          {log.map((m) => (
            <li key={m.id} className="py-1.5">
              <span className="font-semibold">{MAIL_LABEL[m.kind] ?? m.kind}</span>
              <span className="text-ink-3">
                {' '}
                · {fmtFr(m.at.slice(0, 10))} · {m.by === 'auto' ? 'automatique' : m.by || 'équipe'}
                {MAIL_STATUS[m.status] ? ` · ${MAIL_STATUS[m.status]}` : ''}
              </span>
              {m.message && <span className="block truncate text-ink-2">« {m.message} »</span>}
            </li>
          ))}
        </ul>
      )}
    </Dialog>
  )
}

// ─── Réglages des relances ──────────────────────────────────────────────────────
function SettingsTab({ info, sheets, lots, onChanged, onToast }: { info: CprdProjectInfo; sheets: CprdSheet[]; lots: ProjectListItem['lots']; onChanged: () => void; onToast: (t: string) => void }) {
  const [codes, setCodes] = useState<CprdCodes>(info.codes ?? EMPTY_CODES)
  const saveCodes = async (next: CprdCodes) => {
    const before = codes
    setCodes(next)
    try {
      await api.setCprdCodes(info.id, next)
      onToast('Codification enregistrée.')
    } catch (e) {
      setCodes(before)
      notice(errorMessage(e))
    }
  }
  const [weekly, setWeekly] = useState(info.weekly)
  const [pause, setPause] = useState(info.paused_until ?? '')
  const [busy, setBusy] = useState(false)
  const [all, setAll] = useState(false)
  const save = async (w: boolean, p: string) => {
    setBusy(true)
    try {
      await api.setCprdSettings(info.id, w, p || null)
      onToast('Réglages enregistrés.')
      onChanged()
    } catch (e) {
      notice(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }
  const toggleSheet = async (s: CprdSheet) => {
    try {
      await api.updateCprdSheet(s.id, { weekly: !(s.weekly ?? true) })
      onChanged()
    } catch (e) {
      notice(errorMessage(e))
    }
  }
  return (
    <div className="grid gap-3 md:grid-cols-2 md:items-start">
      <section className="panel grid gap-2.5 p-3 md:col-span-2">
        <h2 className="flex items-center gap-1 font-semibold">
          🏷️ Codification des documents
          <InfoTip>Les codes de votre charte (trigrammes) : ils sont proposés dans les colonnes Type, Lot et Niveau du CPRD de chaque entreprise du projet. Une liste vide laisse la colonne libre.</InfoTip>
        </h2>
        <CodesEditor codes={codes} onChange={saveCodes} lotSuggestions={lotCodes(lots, codes.lots)} usage={(list, code) => sheets.reduce((n, s) => n + codesUsage(s.rows, list, code), 0)} sampleTrigram={sheets.find((s) => s.trigram)?.trigram} />
      </section>
      <section className="panel grid gap-2.5 p-3">
        <h2 className="flex items-center gap-1 font-semibold">
          🗓️ Relance du lundi
          <InfoTip>Chaque lundi à 8 h, chaque entreprise déjà contactée reçoit un point seulement si elle a quelque chose à faire (retard, diffusion de la semaine, refus, CPRD attendu). Jamais moins de 3 jours après un autre e-mail ; après 3 relances sans réaction, elle s’arrête et son responsable est invité à l’appeler.</InfoTip>
        </h2>
        <label className="flex items-center gap-2 text-[0.875rem]">
          <input type="checkbox" className="size-4 accent-[var(--color-plan)]" checked={weekly} disabled={busy} onChange={(e) => (setWeekly(e.target.checked), save(e.target.checked, pause))} />
          Relancer automatiquement les entreprises
        </label>
        <label className="flex flex-wrap items-center gap-2 text-[0.875rem]">
          ⏸ En pause jusqu’au
          <input type="date" className="field h-8 w-auto py-0 text-[0.8125rem]" value={pause} min={todayIso()} disabled={busy || !weekly} onChange={(e) => (setPause(e.target.value), save(weekly, e.target.value))} />
          {pause && (
            <button type="button" className="text-[0.75rem] font-semibold text-plan hover:underline" onClick={() => (setPause(''), save(weekly, ''))}>
              Reprendre
            </button>
          )}
        </label>
        <p className="text-[0.75rem] text-ink-3">Pratique pour les congés du BTP ou un lundi férié.</p>
      </section>
      <section className="panel grid gap-1.5 p-3">
        <h2 className="font-semibold">Par entreprise</h2>
        <ul className="divide-y divide-line-2 text-[0.875rem]">
          {(all ? sheets : sheets.slice(0, 8)).map((s) => (
            <li key={s.id} className="flex items-center gap-2 py-1.5">
              <input type="checkbox" className="size-4 accent-[var(--color-plan)]" checked={s.weekly ?? true} disabled={!weekly} onChange={() => toggleSheet(s)} aria-label={`Relance du lundi pour ${s.company_name}`} />
              <span className="min-w-0 flex-1 truncate">{s.company_name}</span>
              <span className="text-[0.75rem] text-ink-3">{(s.nudges ?? 0) >= 3 ? '📞 3 relances sans réaction' : s.members ? '' : '🔗 lien pas ouvert'}</span>
            </li>
          ))}
        </ul>
        {sheets.length > 8 && (
          <button type="button" className="self-start text-[0.8125rem] font-semibold text-plan hover:underline" onClick={() => setAll(!all)}>
            {all ? 'Réduire' : `Tout voir (${sheets.length})`}
          </button>
        )}
      </section>
    </div>
  )
}
