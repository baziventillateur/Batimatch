// Équipe CPRD d'un projet (entreprise générale) : administrateurs et collaborateurs, invitations, responsables.
import { useState } from 'react'
import { Building2, Copy, Mail, MoreHorizontal, Trash2, UserPlus } from 'lucide-react'
import { api, errorMessage } from '../../data'
import type { CprdMember, CprdSheet } from '../../lib/cprd'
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
}: {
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
  const companies = (m: CprdMember) => sheets.filter((s) => s.lead?.id === m.id)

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
          👥 Équipe CPRD <span className="font-normal text-ink-3">({team.length})</span>
          <InfoTip>Les droits de l’équipe s’arrêtent au CPRD : ni DPGF, ni offres, ni budgets. Administrateur : tous les CPRD, l’équipe et les relances. Collaborateur : les entreprises dont il est responsable.</InfoTip>
        </h2>
        <ul className="divide-y divide-line-2">
          {team.map((m) => {
            const cs = companies(m)
            return (
              <li key={m.id} className="flex flex-wrap items-center gap-x-2 gap-y-1 px-3 py-2">
                <span className="grid size-8 shrink-0 place-items-center rounded-full bg-plan-soft text-[0.75rem] font-bold text-plan">{(m.name || m.email).slice(0, 2).toUpperCase()}</span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-semibold">
                    {m.name || m.email}
                    {m.user_id === meId && <span className="font-normal text-ink-3"> (vous)</span>}
                  </span>
                  <span className="block truncate text-[0.75rem] text-ink-3">
                    {m.name && m.email ? `${m.email} · ` : ''}
                    {m.user_id ? (m.phone ? m.phone : '✓ actif') : `✉️ invité ${ago(m.created_at)}`}
                  </span>
                  {cs.length > 0 && (
                    <span className="mt-0.5 flex flex-wrap gap-1">
                      {cs.slice(0, 5).map((s) => (
                        <span key={s.id} className="rounded-full bg-paper px-1.5 text-[0.6875rem] whitespace-nowrap text-ink-2">
                          {s.company_name}
                        </span>
                      ))}
                      {cs.length > 5 && <span className="text-[0.6875rem] text-ink-3">+{cs.length - 5}</span>}
                    </span>
                  )}
                </span>
                {m.is_owner ? (
                  <span className="rounded-full bg-plan-soft px-2 py-0.5 text-[0.7188rem] font-semibold text-plan">👑 Propriétaire</span>
                ) : admin ? (
                  <select className="field h-8 w-auto py-0 text-[0.8125rem]" value={m.role} onChange={(e) => changeRole(m, e.target.value as 'admin' | 'member')} aria-label={`Rôle de ${m.name || m.email}`}>
                    <option value="admin">👑 Admin</option>
                    <option value="member">👤 Collaborateur</option>
                  </select>
                ) : (
                  <span className="text-[0.75rem] text-ink-3">{m.role === 'admin' ? '👑 Admin' : '👤 Collaborateur'}</span>
                )}
                {admin && (
                  <Menu label={`Actions pour ${m.name || m.email}`} icon={<MoreHorizontal size={18} />}>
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
                ['member', '👤 Collaborateur', 'Ses entreprises'],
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
              <InfoTip>Il reçoit un e-mail et se connecte avec cette adresse. Attribuez-lui ensuite ses entreprises (menu ••• de sa ligne, ou 👤 sur chaque entreprise).</InfoTip>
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
          onDone={(n) => {
            setAssigning(null)
            onToast(`${assigning.name || assigning.email} : ${n} entreprise${n > 1 ? 's' : ''} attribuée${n > 1 ? 's' : ''}.`)
            onChanged()
          }}
        />
      )}
      {removing && (
        <RemoveDialog
          member={removing}
          team={team}
          count={companies(removing).length}
          onClose={() => setRemoving(null)}
          onDone={() => {
            setRemoving(null)
            onToast(`${removing.name || removing.email} ne fait plus partie de l’équipe.`)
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
      title={`Retirer ${member.name || member.email} ?`}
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
              Ses {count} CPRD passent à
            </span>
            <select className="field py-1.5" value={to} onChange={(e) => setTo(e.target.value)}>
              {others.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name || t.email}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>
    </Dialog>
  )
}

/** Attribuer des entreprises à un membre : celles qu'on décoche repassent au propriétaire */
function AssignDialog({ member, sheets, owner, onClose, onDone }: { member: CprdMember; sheets: CprdSheet[]; owner: CprdMember | null; onClose: () => void; onDone: (n: number) => void }) {
  const [picked, setPicked] = useState(() => new Set(sheets.filter((s) => s.lead?.id === member.id).map((s) => s.id)))
  const [busy, setBusy] = useState(false)
  const go = async () => {
    setBusy(true)
    try {
      for (const s of sheets) {
        const was = s.lead?.id === member.id
        const now = picked.has(s.id)
        if (now && !was) await api.updateCprdSheet(s.id, { lead_id: member.id })
        if (!now && was && owner && owner.id !== member.id) await api.updateCprdSheet(s.id, { lead_id: owner.id })
      }
      onDone(picked.size)
    } catch (e) {
      notice(errorMessage(e))
      setBusy(false)
    }
  }
  return (
    <Dialog
      open
      onClose={onClose}
      title={`🏢 Entreprises de ${member.name || member.email}`}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Annuler
          </Button>
          <Button variant="primary" disabled={busy} icon={busy ? <Spinner /> : undefined} onClick={go}>
            Enregistrer
          </Button>
        </>
      }
    >
      <p className="mb-2 text-[0.8125rem] text-ink-2">Il devient leur responsable : leurs alertes lui arrivent et son nom figure dans leurs e-mails.</p>
      <ul className="max-h-[50vh] divide-y divide-line-2 overflow-y-auto rounded-[8px] border border-line-2 text-[0.875rem]">
        {sheets.map((s) => (
          <li key={s.id}>
            <label className="flex items-center gap-2 px-2.5 py-1.5">
              <input
                type="checkbox"
                className="size-4 accent-[var(--color-plan)]"
                checked={picked.has(s.id)}
                onChange={() => setPicked((cur) => {
                  const n = new Set(cur)
                  if (n.has(s.id)) n.delete(s.id)
                  else n.add(s.id)
                  return n
                })}
              />
              <span className="min-w-0 flex-1 truncate">{s.company_name}</span>
              {s.lead && s.lead.id !== member.id && <span className="shrink-0 text-[0.75rem] text-ink-3">👤 {s.lead.name.split(' ')[0]}</span>}
            </label>
          </li>
        ))}
      </ul>
    </Dialog>
  )
}

