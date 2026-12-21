// Responsables d'une entreprise en ronds d'initiales ; un appui montre qui, avec l'e-mail.
import { Avatar, AvatarStack } from '../../components/Avatar'
import { Menu } from '../../components/ui'
import { personName, type Person } from '../../lib/person'

export interface StaffPerson extends Person {
  id: string
  email: string
  user_id?: string | null
}

/** Une personne dans un menu : rond, nom, e-mail cliquable */
export function PersonRow({ m, me, lead }: { m: StaffPerson; me: boolean; lead: boolean }) {
  return (
    <div className="flex items-center gap-2.5 px-3 py-1.5">
      <Avatar p={m} lead={lead} />
      <span className="min-w-0 flex-1 leading-tight">
        <span className="block truncate text-[0.875rem]">
          {personName(m)}
          {me && <span className="ml-1 text-[0.75rem] text-ink-3">(vous)</span>}
        </span>
        <a className="block truncate text-[0.7188rem] text-plan hover:underline" href={`mailto:${m.email}`}>
          {m.email}
        </a>
      </span>
    </div>
  )
}

/** Lecture seule : les ronds, puis la liste avec les e-mails */
export function StaffAvatars({ people, company, meId, size = 'sm', align }: { people: StaffPerson[]; company: string; meId: string; size?: 'xs' | 'sm'; align?: 'left' | 'right' }) {
  return (
    <Menu wide align={align} label={`Responsables de ${company} : ${people.map(personName).join(', ') || 'aucun'}`} icon={<AvatarStack people={people} size={size} empty="Sans responsable" />}>
      {() => (
        <>
          <p className="px-3 pt-1.5 pb-1 text-[0.6875rem] font-semibold text-ink-3">👥 Responsables</p>
          {people.map((m, i) => (
            <PersonRow key={m.id} m={m} me={!!m.user_id && m.user_id === meId} lead={i === 0 && people.length > 1} />
          ))}
          {!people.length && <p className="px-3 py-1.5 text-[0.8125rem] text-warn">Personne pour l’instant.</p>}
        </>
      )}
    </Menu>
  )
}
