// Pastilles d'initiales : un rond par personne, empilés, au lieu d'un nom ou d'un e-mail qui déborde.
import { Star, UserPlus } from 'lucide-react'
import { initials, type Person } from '../lib/person'
import { cx } from './ui'

// Teintes calmes, ni rouge ni orange (réservés aux retards et alertes) : la couleur suit la personne
const HUES = [212, 168, 268, 96, 192, 140, 236, 290]
const hueOf = (p: Person) => {
  const key = p.id || p.email || p.name || ''
  let h = 0
  for (const c of key) h = (h * 31 + c.charCodeAt(0)) >>> 0
  return HUES[h % HUES.length]
}

const SIZE = { xs: 'size-5 text-[0.5625rem]', sm: 'size-6 text-[0.625rem]', md: 'size-8 text-[0.75rem]' } as const

export function Avatar({ p, size = 'sm', lead, className, z }: { p: Person; size?: keyof typeof SIZE; lead?: boolean; className?: string; z?: number }) {
  return (
    <span className={cx('avatar relative inline-grid shrink-0 place-items-center rounded-full font-bold tracking-[0.02em] select-none', SIZE[size], className)} style={{ '--av': hueOf(p), zIndex: z } as React.CSSProperties} aria-hidden="true">
      {initials(p)}
      {lead && (
        <span className="absolute -bottom-1 -left-1 grid size-3.5 place-items-center rounded-full bg-sheet shadow-[0_0_0_1px_var(--color-line-2)]" title="Interlocuteur">
          <Star size={9} strokeWidth={0} className="fill-amber-400" />
        </span>
      )}
    </span>
  )
}

/** Ronds empilés : les 3 premiers, puis « +n » ; l'interlocuteur en premier, marqué d'une étoile s'il y a plusieurs responsables */
export function AvatarStack({ people, max = 3, size = 'sm', empty }: { people: Person[]; max?: number; size?: keyof typeof SIZE; empty?: string }) {
  if (!people.length)
    return (
      <span className={cx('inline-grid shrink-0 place-items-center rounded-full border border-dashed border-warn text-warn', SIZE[size])} title={empty}>
        <UserPlus size={12} strokeWidth={2.4} />
      </span>
    )
  const shown = people.length > max ? people.slice(0, max - 1) : people
  const rest = people.length - shown.length
  return (
    <span className="inline-flex items-center">
      {shown.map((p, i) => (
        <Avatar key={p.id ?? p.email ?? i} p={p} size={size} lead={i === 0 && people.length > 1} z={shown.length + 1 - i} className={cx('ring-2 ring-sheet', i > 0 && '-ml-1')} />
      ))}
      {rest > 0 && <span className={cx('-ml-1 inline-grid shrink-0 place-items-center rounded-full bg-line-2 font-bold text-ink-2 ring-2 ring-sheet', SIZE[size])}>+{rest}</span>}
    </span>
  )
}
