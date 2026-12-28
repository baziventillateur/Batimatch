// Équipe CPRD d'un projet (entreprise générale) : administrateurs et collaborateurs, invitations, responsables.
import { useState } from 'react'
import { Building2, Copy, Mail, MoreHorizontal, Trash2, UserPlus } from 'lucide-react'
import { api, errorMessage } from '../../data'
import { Avatar } from '../../components/Avatar'
import { personName } from '../../lib/person'
import { staffOf, toggleStaff, type CprdMember, type CprdSheet } from '../../lib/cprd'
import { Button, Dialog, Field, Menu, MenuItem, Spinner, cx } from '../../components/ui'
import { notice } from '../../components/confirm'
import { copyText, ago } from './CprdProject'
import { InfoTip } from './IndiceDialog'

const teamUrl = (token: string) => `${location.origin}${location.pathname}#/cprd/equipe/${token}`

export function TeamTab({
  projectId,
  team,
  sheets,
  admin,
  meId,
  onChanged,
  onToast,
  title = 'Équipe CPRD',
  memberHint = 'Ses entreprises',
  help = 'Les droits de l’équipe s’arrêtent au CPRD : ni DPGF, ni offres, ni budgets. Administrateur : tous les CPRD, l’équipe et les relances. Collaborateur : les entreprises dont il est responsable.',
}: {
  help?: string
  /** Titre de la liste (« Équipe CPRD », « Équipe du projet ») */
  title?: string
  /** Ce que voit un collaborateur (« Ses entreprises » pour le CPRD) */
  memberHint?: string
  projectId: string
  team: CprdMember[]
  sheets: CprdSheet[]
  admin: boolean
  meId: string
  onChanged: () => void
  onToast: (t: string) => void
}) {
  const [email, setEmail] = useState('')
  const [role, setRole] = useState<'admin' | 'member'>('member')
  const [busy, setBusy] = useState(false)
  const [removing, setRemoving] = useState<CprdMember | null>(null)
  const [assigning, setAssigning] = useState<CprdMember | null>(null)
  const companies = (m: CprdMember) => sheets.filter((s) => staffOf(s).some((x) => x.id === m.id))

  const invite = async (e?: string, r?: 'admin' | 'member') => {
    const to = (e ?? email).trim()
    if (!to) return
    setBusy(true)
    try {
      await api.inviteCprdMember(projectId, to, r ?? role)
      setEmail('')
      onToast(`✉️ Invitation envoyée à ${to}.`)
      onChanged()
    } catch (err) {
      notice(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }
  const changeRole = async (m: CprdMember, r: 'admin' | 'member') => {
    try {
      await api.setCprdMemberRole(m.id, r)
      onChanged()
    } catch (err) {
      notice(errorMessage(err))
    }
  }

  return (
    <div className="grid gap-3 md:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)] md:items-start">
      <section className="panel p-0" aria-labelledby="team-h">
        <h2 id="team-h" className="flex items-center gap-1 border-b border-line-2 px-3 py-2 font-semibold">
          👥 {title} <span className="font-normal text-ink-3">({team.length})</span>
          <InfoTip>{help}</InfoTip>
        </h2>
        <ul className="divide-y divide-line-2">
          {team.map((m) => {
            const cs = companies(m)
            return (
              <li key={m.id} className="flex flex-wrap items-center gap-x-2 gap-y-1 px-3 py-2">
                <Avatar p={m} size="md" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-semibold">
                    {personName(m)}
                    {m.user_id === meId && <span className="font-normal text-ink-3"> (vous)</span>}
                  </span>
                  <span className="block truncate text-[0.75rem] text-ink-3">
                    {m.email ? `${m.email} · ` : ''}
                    {m.user_id ? (m.phone ? m.phone : '✓ actif') : `✉️ invité ${ago(m.created_at)}`}
                  </span>
                </span>
                {m.is_owner ? (
                  <span className="rounded-full bg-plan-soft px-2 py-0.5 text-[0.7188rem] font-semibold text-plan">👑 Propriétaire</span>
                ) : admin ? (
                  <select className="field h-8 w-auto py-0 text-[0.8125rem]" value={m.role} onChange={(e) => changeRole(m, e.target.value as 'admin' | 'member')} aria-label={`Rôle de ${personName(m)}`}>
                    <option value="admin">👑 Admin</option>
                    <option value="member">👤 Collaborateur</option>
                  </select>
                ) : (
                  <span className="text-[0.75rem] text-ink-3">{m.role === 'admin' ? '👑 Admin' : '👤 Collaborateur'}</span>
                )}
                {(cs.length > 0 || admin) && (
                  <span className="order-last flex basis-full flex-wrap items-center gap-1 pl-10">
                    {cs.slice(0, 3).map((s) => {
                      const lead = s.lead?.id === m.id
                      return (
                        <span key={s.id} className="rounded-full bg-paper px-1.5 text-[0.6875rem] whitespace-nowrap text-ink-2" title={lead ? 'Référent de l’entreprise' : 'Co-responsable'}>
                          {lead ? (staffOf(s).length > 1 ? '⭐ ' : '') : '👥 '}
                          {s.company_name}
                        </span>
                      )
                    })}
                    {cs.length > 3 && <span className="text-[0.6875rem] text-ink-3">+{cs.length - 3}</span>}
                    {admin && sheets.length > 0 && (
                      <button type="button" className="rounded-full border border-dashed border-plan/50 px-1.5 text-[0.6875rem] font-semibold text-plan hover:bg-plan-soft" onClick={() => setAssigning(m)}>
                        🏢 Attribuer
                      </button>
                    )}
                  </span>
                )}
                {admin && (
                  <Menu label={`Actions pour ${personName(m)}`} icon={<MoreHorizontal size={18} />}>
                    {(close) => (
                      <>
                        <MenuItem icon={<Building2 />} onClick={() => (close(), setAssigning(m))}>
                          🏢 Attribuer des entreprises
                        </MenuItem>
                        {m.token && (
                          <>
                            <MenuItem icon={<Mail />} onClick={() => (close(), invite(m.email, m.role))}>
                              Renvoyer l’invitation
                            </MenuItem>
                            <MenuItem icon={<Copy />} onClick={async () => (close(), (await copyText(teamUrl(m.token!))) && onToast('Lien d’invitation copié.'))}>
                              Copier le lien d’invitation
                            </MenuItem>
                          </>
                        )}
                        {!m.is_owner && (
                          <MenuItem icon={<Trash2 />} onClick={() => (close(), setRemoving(m))}>
                            Retirer de l’équipe
                          </MenuItem>
                        )}
                      </>
                    )}
                  </Menu>
                )}
              </li>
            )
          })}
        </ul>
      </section>
      {admin && (
        <section className="panel grid gap-2.5 p-3" aria-labelledby="invite-h">
          <h2 id="invite-h" className="flex items-center gap-1.5 font-semibold">
            <UserPlus size={16} className="text-plan" /> Inviter un collègue
          </h2>
          <form
            className="grid gap-2"
            onSubmit={(e) => {
              e.preventDefault()
              invite()
            }}
          >
            <Field label="E-mail" htmlFor="tm-mail">
              <input id="tm-mail" type="email" className="field py-1.5" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="prenom.nom@votre-entreprise.fr" required />
            </Field>
            <div className="grid grid-cols-2 gap-1.5" role="radiogroup" aria-label="Rôle">
              {([
                ['member', '👤 Collaborateur', memberHint],
                ['admin', '👑 Admin', 'Tout le projet'],
              ] as const).map(([k, label, hint]) => (
                <button key={k} type="button" role="radio" aria-checked={role === k} className={cx('rounded-[7px] border px-2 py-1.5 text-left', role === k ? 'border-plan bg-plan-soft' : 'border-line-2 hover:border-line')} onClick={() => setRole(k)}>
                  <span className="block text-[0.8438rem] font-semibold">{label}</span>
                  <span className="block text-[0.7188rem] text-ink-3">{hint}</span>
                </button>
              ))}
            </div>
            <span className="flex items-center gap-1">
              <Button variant="primary" type="submit" className="flex-1" disabled={busy || !email.trim()} icon={busy ? <Spinner /> : undefined}>
                ✉️ Inviter
              </Button>
              <InfoTip>Il reçoit un e-mail et se connecte avec cette adresse. Attribuez-lui ensuite ses entreprises : 🏢 Attribuer sur sa ligne, ou 👤 sur chaque entreprise. Une entreprise peut avoir plusieurs responsables.</InfoTip>
            </span>
          </form>
        </section>
      )}
      {assigning && (
        <AssignDialog
          member={assigning}
          sheets={sheets}
          owner={team.find((t) => t.is_owner) ?? null}
          onClose={() => setAssigning(null)}
          onDone={(added, removed) => {
            setAssigning(null)
            onToast(`${personName(assigning)} : ${[added && `+${added} entreprise${added > 1 ? 's' : ''}`, removed && `−${removed}`].filter(Boolean).join(' · ')}.`)
          }}
          onChanged={onChanged}
        />
      )}
      {removing && (
        <RemoveDialog
          member={removing}
          team={team}
          count={sheets.filter((s) => s.lead?.id === removing.id && staffOf(s).length === 1).length}
          onClose={() => setRemoving(null)}
          onDone={() => {
            setRemoving(null)
            onToast(`${personName(removing)} ne fait plus partie de l’équipe.`)
            onChanged()
          }}
        />
      )}
    </div>
  )
}

/** Retirer un collègue : ses CPRD passent à un autre membre (jamais sans responsable par mégarde) */
function RemoveDialog({ member, team, count, onClose, onDone }: { member: CprdMember; team: CprdMember[]; count: number; onClose: () => void; onDone: () => void }) {
  const others = team.filter((t) => t.id !== member.id)
  const [to, setTo] = useState(others.find((t) => t.is_owner)?.id ?? others[0]?.id ?? '')
  const [busy, setBusy] = useState(false)
  const go = async () => {
    setBusy(true)
    try {
      await api.removeCprdMember(member.id, to || null)
      onDone()
    } catch (e) {
      notice(errorMessage(e))
      setBusy(false)
    }
  }
  return (
    <Dialog
      open
      onClose={onClose}
      title={`Retirer ${personName(member)} ?`}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Annuler
          </Button>
          <Button variant="danger" disabled={busy} icon={busy ? <Spinner /> : undefined} onClick={go}>
            Retirer
          </Button>
        </>
      }
    >
      <div className="grid gap-2 text-[0.9062rem]">
        <p className="text-ink-2">Il n’aura plus accès au CPRD du projet.</p>
        {count > 0 && (
          <label className="grid gap-1">
            <span className="font-semibold">
              {count > 1 ? `Les ${count} entreprises dont il est seul responsable passent à` : 'L’entreprise dont il est seul responsable passe à'}
            </span>
            <select className="field py-1.5" value={to} onChange={(e) => setTo(e.target.value)}>
              {others.map((t) => (
                <option key={t.id} value={t.id}>
                  {personName(t)}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>
    </Dialog>
  )
}

/**
 * Attribuer des entreprises à un membre : il s'ajoute à leurs responsables (sans en retirer personne). Décoché, il les
 * quitte ; s'il en était le seul responsable, l'entreprise repasse au propriétaire (le propriétaire seul ne se retire pas).
 */
function AssignDialog({
  member,
  sheets,
  owner,
  onClose,
  onDone,
  onChanged,
}: {
  member: CprdMember
  sheets: CprdSheet[]
  owner: CprdMember | null
  onClose: () => void
  onDone: (added: number, removed: number) => void
  onChanged: () => void
}) {
  const isStaff = (s: CprdSheet) => staffOf(s).some((x) => x.id === member.id)
  const sole = (s: CprdSheet) => isStaff(s) && staffOf(s).length === 1
  const [picked, setPicked] = useState(() => new Set(sheets.filter(isStaff).map((s) => s.id)))
  const [busy, setBusy] = useState(false)
  const changes = sheets.filter((s) => picked.has(s.id) !== isStaff(s))
  const sorted = [...sheets].sort((a, b) => (a.lot_name ?? '~').localeCompare(b.lot_name ?? '~', 'fr', { numeric: true }) || a.company_name.localeCompare(b.company_name, 'fr'))
  const go = async () => {
    setBusy(true)
    try {
      for (const s of changes) {
        const next = toggleStaff(s.lead?.id ?? null, (s.helpers ?? []).map((h) => h.id), member.id) ?? (owner && owner.id !== member.id ? { lead_id: owner.id, helpers: [] } : null)
        if (next) await api.updateCprdSheet(s.id, next)
      }
      onDone(changes.filter((s) => picked.has(s.id)).length, changes.filter((s) => !picked.has(s.id)).length)
    } catch (e) {
      notice(errorMessage(e))
      setBusy(false)
    } finally {
      onChanged()
    }
  }
  const ownerFirst = owner ? personName(owner).split(' ')[0] : 'le propriétaire'
  return (
    <Dialog
      open
      onClose={onClose}
      title={`🏢 Entreprises de ${personName(member)}`}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Annuler
          </Button>
          <Button variant="primary" disabled={busy || !changes.length} icon={busy ? <Spinner /> : undefined} onClick={go}>
            Enregistrer{changes.length ? ` (${changes.length})` : ''}
          </Button>
        </>
      }
    >
      <p className="mb-2 flex items-center gap-1 text-[0.8125rem] text-ink-2">
        ☑️ ses entreprises · les autres responsables restent
        <InfoTip>Cocher l’ajoute aux responsables de l’entreprise : il reçoit ses alertes, sans retirer personne. Décocher le retire ; s’il était seul, l’entreprise repasse à {ownerFirst}.</InfoTip>
      </p>
      <ul className="max-h-[50vh] divide-y divide-line-2 overflow-y-auto rounded-[8px] border border-line-2 text-[0.875rem]">
        {sorted.map((s) => {
          const on = picked.has(s.id)
          const locked = sole(s) && member.id === owner?.id
          const others = staffOf(s).filter((x) => x.id !== member.id)
          const lot = s.lot_name ? s.lot_name.split(' – ')[0].replace(/^Lot\s*/i, 'L') : ''
          return (
            <li key={s.id}>
              <label className={cx('flex items-center gap-2 px-2.5 py-1.5', locked && 'cursor-default')}>
                {locked ? (
                  <span className="grid size-4 place-items-center text-[0.75rem]">🔒</span>
                ) : (
                  <input
                    type="checkbox"
                    className="size-4 accent-[var(--color-plan)]"
                    checked={on}
                    onChange={() =>
                      setPicked((cur) => {
                        const n = new Set(cur)
                        if (n.has(s.id)) n.delete(s.id)
                        else n.add(s.id)
                        return n
                      })
                    }
                  />
                )}
                <span className="min-w-0 flex-1 truncate">
                  {lot && <span className="text-[0.75rem] text-ink-3">{lot} · </span>}
                  {s.company_name}
                </span>
                {locked ? (
                  <span className="shrink-0 text-[0.75rem] text-ink-3">seul</span>
                ) : !on && sole(s) ? (
                  <span className="shrink-0 text-[0.75rem] font-semibold text-warn">→ {ownerFirst}</span>
                ) : (
                  others.length > 0 && <span className="max-w-[45%] shrink-0 truncate text-[0.75rem] text-ink-3">👤 {others.map((x) => x.name.split(' ')[0] || x.email).join(', ')}</span>
                )}
              </label>
            </li>
          )
        })}
      </ul>
    </Dialog>
  )
}
