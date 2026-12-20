// CPRD d'un projet, côté entreprise générale : entreprises, suivi, équipe et réglages.
// Administrateur : tout le projet ; collaborateur : les entreprises dont il est responsable.
import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { Check, ChevronLeft, ChevronRight, Copy, History, MoreHorizontal, Pencil, Plus, Send, Trash2, UserRound, X } from 'lucide-react'
import { api, errorMessage } from '../../data'
import { useAuth } from '../../data/auth'
import type { ProjectListItem } from '../../data/backend'
import { addDays, fmtFr, fmtShort, inviteUrl, kpis, todayIso, type CprdMailLog, type CprdMember, type CprdProjectInfo, type CprdSheet, lotText } from '../../lib/cprd'
import { HAND_ORDER, handOf, pointOf, toNudge, type Hand, type HandInfo } from '../../lib/cprdMail'
import { Button, Dialog, EmptyState, ErrorBox, Field, IconButton, Loading, Menu, MenuItem, Spinner, cx } from '../../components/ui'
import { ask, notice } from '../../components/confirm'
import { DocBar, StatusChip } from './parts'
import { SendDialog, recentMail } from './SendDialog'
import { TeamTab } from './CprdTeam'
import { InfoTip } from './IndiceDialog'

const CprdDashboard = lazy(() => import('./CprdDashboard'))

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
  const [team, setTeam] = useState<CprdMember[]>([])
  const [project, setProject] = useState<ProjectListItem | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [editing, setEditing] = useState<CprdSheet | 'new' | null>(null)
  const [sending, setSending] = useState<{ ids: string[]; all: boolean } | null>(null)
  const [log, setLog] = useState<CprdSheet | null>(null)
  const [toast, setToast] = useState<string | null>(null)
  const [quick, setQuick] = useState<Quick | null>(null)
  const today = todayIso()

  const load = useCallback(() => {
    Promise.all([api.listCprdProjects(), api.listCprd(), api.listProjects().catch(() => [] as ProjectListItem[])]).then(
      ([ps, xs, projects]) => {
        const own = projects.find((p) => p.project.id === pid) ?? null
        setProject(own)
        // Projet à soi sans CPRD encore : on démarre en administrateur
        const mineNew = own && own.project.owner_id === profile?.id ? { id: pid, name: own.project.name, is_example: !!own.project.is_example, role: 'admin' as const, owner: true, weekly: true, paused_until: null } : null
        setInfo(ps.find((p) => p.id === pid) ?? mineNew)
        setSheets(xs.filter((s) => s.project_id === pid && s.role === 'owner'))
      },
      (e) => setError(errorMessage(e)),
    )
    api.listCprdTeam(pid).then(setTeam, () => setTeam([]))
  }, [pid, profile?.id])
  useEffect(load, [load])
  useEffect(() => {
    if (!toast) return
    const t = window.setTimeout(() => setToast(null), 4500)
    return () => window.clearTimeout(t)
  }, [toast])

  const admin = info?.role === 'admin'
  const tab = ((params.get('t') as Tab | null) ?? 'entreprises') as Tab
  const setTab = (t: Tab) => setParams((p) => (t === 'entreprises' ? (p.delete('t'), p) : (p.set('t', t), p)), { replace: true })
  // Administrateur : bascule « Mes entreprises / Tout le projet »
  const [scope, setScope] = useState<'all' | 'mine'>('all')
  const mine = useCallback((s: CprdSheet) => !!profile && s.lead?.user_id === profile.id, [profile])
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
    <div className="mx-auto flex max-w-[1100px] flex-col gap-3">
      <Link to="/cprd" className="inline-flex items-center gap-1 self-start text-[0.8438rem] text-ink-2 hover:text-ink">
        <ChevronLeft size={15} /> CPRD
      </Link>
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div className="min-w-0">
          <p className="text-[0.75rem] font-semibold text-ink-3">
            CPRD du projet · {admin ? '👑 Administrateur' : '👤 Collaborateur'}
            {info.is_example ? ' · projet exemple : aucun e-mail ne part' : ''}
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
          <CprdDashboard sheets={visible} today={today} onOpen={(id) => nav(`/cprd/s/${id}`)} onSend={(ids) => setSending({ ids, all: ids.length > 1 })} />
        </Suspense>
      )}
      {tab === 'equipe' && <TeamTab projectId={pid} team={team} sheets={sheets} admin={admin} meId={profile?.id ?? ''} onChanged={load} onToast={setToast} />}
      {tab === 'reglages' && admin && <SettingsTab info={info} sheets={sheets} onChanged={load} onToast={setToast} />}

      {editing && (
        <CompanyDialog
          sheet={editing === 'new' ? null : editing}
          projectId={pid}
          lots={project?.lots ?? lotsFromSheets(sheets)}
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
        <div role="status" className="fixed bottom-4 left-1/2 z-50 flex max-w-[92vw] -translate-x-1/2 items-center gap-2 rounded-[10px] bg-night px-3.5 py-2 text-[0.875rem] text-white shadow-lg">
          <Check size={15} className="shrink-0 text-good" />
          <span className="min-w-0">{toast}</span>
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
  onToast: (t: string) => void
}) {
  const [all, setAll] = useState(false)
  const [copied, setCopied] = useState<string | null>(null)
  const sorted = useMemo(
    () =>
      sheets
        .map((s) => ({ s, h: handOf(s, today), k: kpis(s.rows, s.parties, s.visa_weeks, today) }))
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
  const assign = async (s: CprdSheet, memberId: string) => {
    try {
      await api.updateCprdSheet(s.id, { lead_id: memberId })
      const m = team.find((t) => t.id === memberId)
      onToast(`${s.company_name} : ${m?.name || m?.email || 'responsable'} est prévenu.`)
      onChanged()
    } catch (e) {
      notice(errorMessage(e))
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
                  <StatusChip status={s.status} />
                </span>
                <span className="block truncate text-[0.7812rem] text-ink-3 max-sm:hidden">
                  {[s.lot_name && lotText(s.lot_name), `${k.total} doc.`, k.next && `prochaine diffusion ${fmtShort(k.next)}`, s.last_mail && `✉️ ${ago(s.last_mail.at)}${s.last_mail.by === 'auto' ? ' (auto)' : ''}`]
                    .filter(Boolean)
                    .join(' · ')}
                </span>
                {/* Téléphone : qui doit agir d'abord, puis le dernier envoi */}
                <span className="block truncate text-[0.7812rem] sm:hidden">
                  <span className={cx('font-semibold', h.urgent ? 'text-bad' : h.hand === 'us' ? 'text-warn' : 'text-ink-2')}>
                    {HAND_ICON[h.hand]} {h.label}
                  </span>
                  <span className="text-ink-3">{s.last_mail ? ` · ✉️ ${ago(s.last_mail.at)}` : ''}</span>
                </span>
                <DocBar k={k} className="mt-1 max-w-[320px]" />
              </span>
              <span className={cx('hidden shrink-0 rounded-full px-2 py-0.5 text-[0.7188rem] font-semibold sm:inline', handTone(h))} title="Au tour de qui d’agir">
                {HAND_ICON[h.hand]} {h.label}
              </span>
            </Link>
            <LeadChip sheet={s} team={team} admin={admin} onAssign={(id) => assign(s, id)} />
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

/** « 👤 Paul ▾ » : le responsable ; l'administrateur le change d'un clic */
function LeadChip({ sheet, team, admin, onAssign }: { sheet: CprdSheet; team: CprdMember[]; admin: boolean; onAssign: (id: string) => void }) {
  const name = sheet.lead ? sheet.lead.name.split(' ')[0] || sheet.lead.email : null
  const label = name ? `👤 ${name}` : '👤 ?'
  if (!admin) return null
  if (team.length < 2) return <span className={cx('hidden shrink-0 text-[0.75rem] sm:inline', name ? 'text-ink-3' : 'font-semibold text-warn')} title={sheet.lead ? `Responsable : ${sheet.lead.name}` : 'Sans responsable'}>{label}</span>
  return (
    <Menu label={`Responsable de ${sheet.company_name} : ${sheet.lead?.name ?? 'aucun'}`} icon={<span className={cx('text-[0.75rem] font-medium whitespace-nowrap', name ? 'text-ink-2' : 'font-semibold text-warn')}>{label} ▾</span>}>
      {(close) => (
        <>
          <p className="px-3 pt-1.5 pb-1 text-[0.6875rem] font-semibold text-ink-3">Responsable (nommé dans ses e-mails)</p>
          {team.map((m) => (
            <MenuItem key={m.id} icon={m.id === sheet.lead?.id ? <Check /> : <UserRound />} onClick={() => (close(), m.id !== sheet.lead?.id && onAssign(m.id))}>
              {m.name || m.email}
              <span className="ml-1 text-[0.75rem] text-ink-3">{m.is_owner ? '(vous)' : m.user_id ? '' : '(invité)'}</span>
            </MenuItem>
          ))}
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
  const [form, setForm] = useState({
    company_name: sheet?.company_name ?? '',
    lot_id: sheet?.lot_id ?? '',
    contacts: (sheet?.contacts ?? (sheet?.company_email ? [sheet.company_email] : [])).join(', '),
    trigram: sheet?.trigram ?? '',
    lead_id: sheet?.lead?.id ?? meMember?.id ?? '',
    due_date: sheet?.due_date ?? addDays(todayIso(), 14),
    weekly: sheet?.weekly ?? true,
  })
  // À l'ajout : envoyer l'invitation tout de suite, ou préremplir d'abord (GED, intervenants, liste)
  const [now, setNow] = useState(true)
  // Entreprise déjà créée (si l'envoi de l'invitation a échoué, un nouveau clic ne la recrée pas)
  const [createdId, setCreatedId] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const emails = form.contacts.split(/[\s,;]+/).map((x) => x.trim()).filter(Boolean)
  const bad = emails.filter((x) => !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(x))
  const set = (k: 'company_name' | 'lot_id' | 'contacts' | 'trigram' | 'lead_id' | 'due_date') => (e: { target: { value: string } }) =>
    setForm((f) => ({ ...f, [k]: k === 'trigram' ? e.target.value.toUpperCase() : e.target.value }))

  const submit = async () => {
    if (bad.length) return setError(`Adresse invalide : ${bad[0]}`)
    setBusy(true)
    setError(null)
    try {
      const data = { company_name: form.company_name.trim(), lot_id: form.lot_id || null, contacts: emails, trigram: form.trigram.trim(), due_date: form.due_date || null }
      if (sheet) {
        await api.updateCprdSheet(sheet.id, { ...data, weekly: form.weekly, ...(admin && form.lead_id && form.lead_id !== sheet.lead?.id ? { lead_id: form.lead_id } : {}) })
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
          ...(admin && form.lead_id ? { lead_id: form.lead_id } : {}),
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
        className="grid gap-2.5 sm:grid-cols-2"
        onSubmit={(e) => {
          e.preventDefault()
          if (form.company_name.trim()) submit()
        }}
      >
        <Field label="Entreprise" htmlFor="cc-name" className="sm:col-span-2">
          <input id="cc-name" className="field py-1.5" value={form.company_name} onChange={set('company_name')} autoFocus required placeholder="Ex. Plomberie Durand" />
        </Field>
        <Field label="Lot (facultatif)" htmlFor="cc-lot">
          <select id="cc-lot" className="field py-1.5" value={form.lot_id} onChange={set('lot_id')}>
            <option value="">Aucun</option>
            {lots.map((l) => (
              <option key={l.id} value={l.id}>
                {[l.code, l.name].filter(Boolean).join(' ')}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Trigramme (code émetteur)" htmlFor="cc-tri">
          <input id="cc-tri" className="field py-1.5 uppercase" maxLength={12} value={form.trigram} onChange={set('trigram')} placeholder="Ex. PLD" />
        </Field>
        <Field label="E-mails de l’entreprise" htmlFor="cc-mail" className="sm:col-span-2" hint="Plusieurs adresses : séparez-les par une virgule.">
          <input id="cc-mail" className={cx('field py-1.5', bad.length > 0 && 'border-bad')} value={form.contacts} onChange={set('contacts')} placeholder="conducteur@plomberie-durand.fr, etudes@…" inputMode="email" />
        </Field>
        <Field label="👤 Responsable" htmlFor="cc-lead">
          <select id="cc-lead" className="field py-1.5" value={form.lead_id} onChange={set('lead_id')} disabled={!admin}>
            {!form.lead_id && <option value="">Aucun</option>}
            {team.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name || m.email}
                {m.user_id ? '' : ' (invité)'}
              </option>
            ))}
          </select>
        </Field>
        <Field label="CPRD à rendre avant le" htmlFor="cc-due">
          <input id="cc-due" type="date" className="field py-1.5" value={form.due_date ?? ''} onChange={set('due_date')} />
        </Field>
        {sheet ? (
          <label className="flex items-center gap-2 text-[0.875rem] sm:col-span-2">
            <input type="checkbox" className="size-4 accent-[var(--color-plan)]" checked={form.weekly} onChange={(e) => setForm((f) => ({ ...f, weekly: e.target.checked }))} />
            Relance du lundi pour cette entreprise
            <InfoTip>Le lundi à 8 h, un point lui part seulement s’il y a quelque chose à faire, et jamais moins de 3 jours après un autre e-mail.</InfoTip>
          </label>
        ) : (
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
function SettingsTab({ info, sheets, onChanged, onToast }: { info: CprdProjectInfo; sheets: CprdSheet[]; onChanged: () => void; onToast: (t: string) => void }) {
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
