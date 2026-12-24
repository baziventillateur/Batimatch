// Contacts d'une entreprise : une fiche par personne (prénom, nom, fonction, téléphone), les e-mails qu'elle reçoit
// (tout, l'essentiel, aucun) et son droit sur le CPRD une fois connectée (modifier ou lecture seule).
// Repliée, une fiche tient sur une ligne ; une adresse (ou plusieurs, collées d'un coup) s'ajoute en une frappe.
import { useState } from 'react'
import { ChevronDown, Plus, Trash2, UserPlus } from 'lucide-react'
import { Avatar } from '../../components/Avatar'
import { Segmented, cx } from '../../components/ui'
import { NOTIFY_LEVELS, PEOPLE_MAX, PERSON_ROLES, guessName, isEmail, parsePeople, personLabel, type CprdPerson } from '../../lib/cprd'
import { InfoTip } from './IndiceDialog'

const SHOWN = 5

export function PeopleEditor({ people, onChange, joined }: { people: CprdPerson[]; onChange: (next: CprdPerson[]) => void; joined?: string[] }) {
  const [open, setOpen] = useState<string | null>(null)
  const [text, setText] = useState('')
  const [error, setError] = useState<string | null>(null)
  // Au-delà de 5 contacts, les premiers seulement, puis « Tout voir »
  const [all, setAll] = useState(false)
  const shown = all || people.length <= SHOWN ? people : people.slice(0, SHOWN)
  const joinedSet = new Set((joined ?? []).map((e) => e.toLowerCase()))
  // Comptes entrés par le lien sans être dans les contacts : à ajouter (et à régler) d'un appui
  const strangers = [...joinedSet].filter((e) => !people.some((p) => p.email === e))
  const set = (email: string, patch: Partial<CprdPerson>) => onChange(people.map((p) => (p.email === email ? { ...p, ...patch } : patch.main ? { ...p, main: undefined } : p)))
  const add = (list: CprdPerson[]) => {
    const fresh = list.filter((p) => !people.some((x) => x.email === p.email))
    if (!fresh.length) return
    const room = PEOPLE_MAX - people.length
    if (room <= 0) return setError(`${PEOPLE_MAX} contacts au plus par entreprise.`)
    const next = [...people, ...fresh.slice(0, room)]
    // Le premier contact est l'interlocuteur principal
    if (!next.some((p) => p.main)) next[0] = { ...next[0], main: true }
    onChange(next)
    if (next.length > SHOWN) setAll(true)
    if (fresh.length === 1) setOpen(fresh[0].email)
  }
  const submit = () => {
    const list = parsePeople(text)
    const bad = text
      .split(/[,;\n]+/)
      .map((x) => x.replace(/^.*<|>.*$/g, '').trim())
      .filter((x) => x && !isEmail(x))
    if (bad.length) return setError(`Adresse invalide : ${bad[0]}`)
    setError(null)
    add(list)
    setText('')
  }
  return (
    <div className="grid gap-1.5">
      {people.length > 0 && (
        <ul className="grid gap-1" aria-label="Contacts de l’entreprise">
          {shown.map((p) => (
            <PersonRow
              key={p.email}
              person={p}
              open={open === p.email}
              joined={joined ? joinedSet.has(p.email) : undefined}
              onToggle={() => setOpen(open === p.email ? null : p.email)}
              onChange={(patch) => set(p.email, patch)}
              onRemove={() => {
                const next = people.filter((x) => x.email !== p.email)
                if (p.main && next.length) next[0] = { ...next[0], main: true }
                onChange(next)
                setOpen(null)
              }}
            />
          ))}
        </ul>
      )}
      {shown.length < people.length && (
        <button type="button" className="justify-self-start text-[0.75rem] font-semibold text-plan hover:underline" onClick={() => setAll(true)}>
          Tout voir ({people.length})
        </button>
      )}
      {people.length < PEOPLE_MAX && (
        <div className="flex items-center gap-1">
          <input
            className={cx('field h-8 min-w-0 flex-1 py-0 text-[0.875rem]', error && 'border-bad')}
            value={text}
            inputMode="email"
            placeholder="＋ Un ou plusieurs e-mails (collez une liste)"
            aria-label="Ajouter des contacts par e-mail"
            onChange={(e) => {
              setText(e.target.value)
              setError(null)
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault()
                submit()
              }
            }}
            onBlur={() => text.trim() && submit()}
          />
          <button
            type="button"
            className="grid size-8 shrink-0 place-items-center rounded-[8px] border border-dashed border-plan/60 text-plan hover:bg-plan-soft"
            aria-label="Ajouter"
            title="Ajouter"
            onClick={submit}
          >
            <Plus size={15} />
          </button>
          <InfoTip>
            Plusieurs adresses d’un coup : séparez-les par une virgule (« Pierre Chicois &lt;p.chicois@…&gt; » marche aussi). Touchez un contact pour le nommer et régler ses e-mails et son droit sur
            le CPRD.
          </InfoTip>
        </div>
      )}
      {error && <p className="text-[0.75rem] text-bad">{error}</p>}
      {strangers.length > 0 && (
        <ul className="grid gap-0.5 text-[0.75rem] text-ink-3">
          {strangers.map((e) => (
            <li key={e} className="flex flex-wrap items-center gap-x-1.5">
              <span>👤 {e} a rejoint par le lien</span>
              <button
                type="button"
                className="inline-flex items-center gap-0.5 font-semibold text-plan hover:underline"
                onClick={() => add([{ email: e, ...guessName(e), notify: 'all', access: 'edit' }])}
              >
                <UserPlus size={12} /> Ajouter aux contacts
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

function PersonRow({
  person: p,
  open,
  joined,
  onToggle,
  onChange,
  onRemove,
}: {
  person: CprdPerson
  open: boolean
  /** A rejoint le CPRD par le lien (indéfini : entreprise pas encore créée) */
  joined?: boolean
  onToggle: () => void
  onChange: (patch: Partial<CprdPerson>) => void
  onRemove: () => void
}) {
  const named = !!(p.first_name || p.last_name)
  const level = NOTIFY_LEVELS.find((n) => n.value === p.notify) ?? NOTIFY_LEVELS[0]
  const text = (k: 'first_name' | 'last_name' | 'phone' | 'role', max: number) => ({
    value: p[k] ?? '',
    maxLength: max,
    onChange: (e: { target: { value: string } }) => onChange({ [k]: e.target.value || undefined }),
  })
  return (
    <li className={cx('rounded-[8px] border bg-sheet', open ? 'border-line' : 'border-line-2')}>
      <button type="button" className="flex w-full min-w-0 items-center gap-2 px-2 py-1.5 text-left" onClick={onToggle} aria-expanded={open}>
        <Avatar p={{ name: named ? personLabel(p) : null, email: p.email }} size="sm" lead={p.main} />
        <span className="grid min-w-0 flex-1 leading-tight">
          <span className="truncate text-[0.8125rem] font-semibold">
            {personLabel(p)}
            {p.role && <span className="font-normal text-ink-3"> · {p.role}</span>}
          </span>
          {named && <span className="truncate text-[0.75rem] text-ink-3">{p.email}</span>}
        </span>
        {/* Seulement ce qui sort de l'ordinaire : moins d'e-mails, lecture seule, connexion */}
        <span className="flex shrink-0 items-center gap-1 text-[0.8125rem]" aria-hidden>
          {p.notify !== 'all' && <span title={`E-mails : ${level.label}`}>{level.icon}</span>}
          {p.access === 'read' && <span title="Lecture seule">👁️</span>}
          {joined !== undefined && <span title={joined ? 'A rejoint le CPRD' : 'Pas encore connecté'}>{joined ? '✅' : '⏳'}</span>}
        </span>
        <ChevronDown size={14} className={cx('shrink-0 text-ink-3 transition-transform', open && 'rotate-180')} />
      </button>
      {open && (
        <div className="grid gap-2 border-t border-line-2 px-2.5 pt-2 pb-2.5 text-[0.75rem] text-ink-3 [&_input.field]:text-ink">
          <div className="grid grid-cols-2 gap-1.5">
            <label className="grid gap-0.5">
              Prénom
              <input className="field h-8 py-0 text-[0.8125rem]" autoComplete="off" {...text('first_name', 60)} />
            </label>
            <label className="grid gap-0.5">
              Nom
              <input className="field h-8 py-0 text-[0.8125rem]" autoComplete="off" {...text('last_name', 60)} />
            </label>
            <label className="grid gap-0.5">
              Téléphone
              <input className="field h-8 py-0 text-[0.8125rem]" inputMode="tel" autoComplete="off" placeholder="06…" {...text('phone', 30)} />
            </label>
            <label className="grid gap-0.5">
              Fonction
              <input className="field h-8 py-0 text-[0.8125rem]" list="cprd-roles" autoComplete="off" placeholder="Chargé d’affaires…" {...text('role', 60)} />
            </label>
          </div>
          <datalist id="cprd-roles">
            {PERSON_ROLES.map((r) => (
              <option key={r} value={r} />
            ))}
          </datalist>
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="w-[4.5rem] shrink-0">E-mails</span>
            <Segmented
              size="sm"
              label="E-mails reçus"
              value={p.notify}
              onChange={(notify) => onChange({ notify })}
              options={NOTIFY_LEVELS.map((n) => ({ value: n.value, label: `${n.icon} ${n.label}` }))}
            />
            <InfoTip>
              {NOTIFY_LEVELS.map((n) => (
                <span key={n.value} className="block">
                  {n.icon} {n.label} : {n.hint}
                </span>
              ))}
            </InfoTip>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="w-[4.5rem] shrink-0">Accès</span>
            <Segmented
              size="sm"
              label="Accès au CPRD"
              value={p.access}
              onChange={(access) => onChange({ access })}
              options={[
                { value: 'edit', label: '✏️ Modifier' },
                { value: 'read', label: '👁️ Lecture seule' },
              ]}
            />
            <InfoTip>Une fois connecté par le lien : ✏️ remplit et met à jour le CPRD ; 👁️ le consulte et le commente sans rien modifier.</InfoTip>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <label className="inline-flex items-center gap-1.5 text-ink-2">
              <input type="checkbox" className="size-4 accent-[var(--color-plan)]" checked={!!p.main} disabled={p.main} onChange={() => onChange({ main: true })} />⭐ Référent
            </label>
            <InfoTip>Le référent de l’entreprise passe en tête des destinataires de ses e-mails.</InfoTip>
            <button
              type="button"
              className="ml-auto grid size-8 place-items-center rounded-[6px] text-bad hover:bg-bad/10"
              aria-label={`Retirer ${personLabel(p)}`}
              title="Retirer ce contact"
              onClick={onRemove}
            >
              <Trash2 size={14} />
            </button>
          </div>
        </div>
      )}
    </li>
  )
}
