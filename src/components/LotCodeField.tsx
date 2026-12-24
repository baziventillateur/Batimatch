// Numéro d'un lot choisi dans la liste des lots du projet : la même liste que la codification du CPRD.
// On choisit une entrée (son nom pré-remplit celui du lot) ou on tape un numéro ; un numéro absent de la liste
// y entre à l'enregistrement, écrit comme les autres (L24 si la liste dit L04). Un nom tapé seul n'y entre pas.
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { Check, ChevronDown, Plus } from 'lucide-react'
import { api } from '../data'
import { findLotCode, foldText, isLotNumber, lotCodeLike, lotKey, settleLotCode, type CprdCode } from '../lib/cprd'
import { cx } from './ui'

type ConsLot = { id: string; code: string | null; name: string | null }

/** Liste des lots du projet et lots de consultation (pour signaler un numéro déjà pris) */
export function useProjectLots(projectId: string, lots?: ConsLot[]) {
  const [list, setList] = useState<CprdCode[] | null>(null)
  const [cons, setCons] = useState<ConsLot[] | null>(null)
  useEffect(() => {
    if (!projectId) return
    let live = true
    api.projectLotList(projectId).then(
      (l) => live && setList(l),
      () => live && setList([]),
    )
    return () => {
      live = false
    }
  }, [projectId])
  useEffect(() => {
    if (lots || !projectId) return
    let live = true
    api.getProject(projectId).then(
      (b) => live && setCons(b.lots.map((l) => ({ id: l.id, code: l.code, name: l.name }))),
      () => live && setCons([]),
    )
    return () => {
      live = false
    }
  }, [projectId, lots])
  return { list: list ?? [], lots: lots ?? cons ?? [], ready: list !== null }
}

/** Explication du champ (bouton ⓘ à côté de son nom) */
export const LOT_CODE_INFO = 'Même liste que le CPRD (⚙️ Réglages ▸ Codification). Un nouveau numéro y est ajouté automatiquement.'

export function LotCodeField({
  id,
  value,
  onChange,
  list,
  lots,
  selfId,
  projectId,
  autoFocus,
}: {
  id: string
  value: string
  /** entry : l'entrée de la liste choisie (pour reprendre son nom) ; created : nouveau numéro choisi dans la liste */
  onChange: (code: string, entry?: CprdCode, created?: boolean) => void
  list: CprdCode[]
  /** Lots de consultation du projet */
  lots: ConsLot[]
  /** Le lot modifié : pas signalé comme déjà pris */
  selfId?: string
  /** Pour ouvrir la consultation qui a déjà ce numéro */
  projectId?: string
  autoFocus?: boolean
}) {
  const listId = useId()
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(0)
  const [query, setQuery] = useState<string | null>(null)
  const ul = useRef<HTMLUListElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const latest = useRef({ value, list, onChange })
  latest.current = { value, list, onChange }
  const others = lots.filter((l) => l.id !== selfId)
  const takenBy = (code: string) => others.find((l) => lotKey(l.code) && lotKey(l.code) === lotKey(code))
  const q = (query ?? '').trim()
  const fq = foldText(q)
  // Le numéro exact d'abord (« 4 » : L04 avant L14), puis les codes qui commencent ainsi, puis les noms ; sans recherche, L00 (généralités) en dernier
  const items = useMemo(() => {
    if (!fq) return [...list].sort((a, b) => Number(lotKey(a.code) === '0') - Number(lotKey(b.code) === '0'))
    const rank = (c: CprdCode) =>
      lotKey(c.code) === lotKey(q) ? 0 : foldText(c.code).startsWith(fq) ? 1 : foldText(c.label).startsWith(fq) ? 2 : foldText(c.code).includes(fq) || foldText(c.label).includes(fq) ? 3 : 9
    return list
      .map((c) => ({ c, r: rank(c) }))
      .filter((x) => x.r < 9)
      .sort((a, b) => a.r - b.r)
      .map((x) => x.c)
  }, [list, fq, q])
  const match = findLotCode(list, value)
  // Numéro absent de la liste : proposé tel qu'il y entrera ; un nom sans résultat n'en crée pas
  const fresh = q && !findLotCode(list, q) && isLotNumber(q) && (/\d/.test(q) || !items.length) ? lotCodeLike(q, list) : ''
  const none = !!q && !items.length && !fresh
  const options = [...items.map((c) => ({ kind: 'entry' as const, c })), ...(fresh ? [{ kind: 'new' as const, c: { code: fresh, label: '' } }] : [])]
  const pick = (c: CprdCode, entry: boolean) => {
    onChange(c.code, entry ? c : undefined, !entry)
    setQuery(null)
    setOpen(false)
  }
  useEffect(() => {
    ul.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' })
  }, [active, open])
  // Liste arrivée après l'ouverture de la fenêtre (champ déjà actif) : elle s'ouvre
  const hasList = list.length > 0
  useEffect(() => {
    if (hasList && document.activeElement === input.current) setOpen(true)
  }, [hasList])
  const example = list.find((c) => /\d/.test(c.code) && lotKey(c.code) !== '0')?.code ?? 'L04'
  const taken = value.trim() ? takenBy(value) : undefined
  const hint = !value.trim()
    ? null
    : match
      ? `🔗 Relié au lot ${match.code} du CPRD`
      : isLotNumber(value)
        ? `➕ ${lotCodeLike(value, list)} sera ajouté aux lots du CPRD`
        : `Pas un numéro de lot : il n’entrera pas dans la liste du CPRD (ex. ${example}).`

  return (
    <div className="grid gap-1">
      <div className="relative">
        <input
          ref={input}
          id={id}
          className="field w-full pr-8"
          role="combobox"
          aria-expanded={open}
          aria-controls={listId}
          aria-autocomplete="list"
          autoComplete="off"
          autoFocus={autoFocus}
          placeholder={`🔍 N° ou nom, ex. ${example}`}
          value={query ?? value}
          onChange={(e) => {
            setQuery(e.target.value)
            onChange(e.target.value)
            setActive(0)
            setOpen(true)
          }}
          onFocus={() => list.length && setOpen(true)}
          onClick={() => list.length && setOpen(true)}
          onBlur={() =>
            setTimeout(() => {
              setOpen(false)
              setQuery(null)
              // Numéro tapé puis quitté : réglé comme un choix dans la liste (« 4 » → L04 et son nom, « Lot 24 » → L24)
              const { value: v, list: l, onChange: set } = latest.current
              if (!v.trim()) return
              const s = settleLotCode(v, l)
              if (s.code !== v) set(s.code, s.entry)
            }, 150)
          }
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
              e.preventDefault()
              if (!open) return setOpen(true)
              if (options.length) setActive((a) => (a + (e.key === 'ArrowDown' ? 1 : -1) + options.length) % options.length)
            } else if (e.key === 'Enter' && open && options[active]) {
              e.preventDefault()
              pick(options[active].c, options[active].kind === 'entry')
            } else if (e.key === 'Escape' && open) {
              e.stopPropagation()
              setOpen(false)
            }
          }}
        />
        {list.length > 0 && (
          <button
            type="button"
            tabIndex={-1}
            className="absolute top-1/2 right-1.5 grid size-7 -translate-y-1/2 place-items-center rounded text-ink-3 hover:text-ink"
            aria-label="Voir la liste des lots du projet"
            onMouseDown={(e) => {
              e.preventDefault()
              setQuery(null)
              setOpen((o) => !o)
              input.current?.focus()
            }}
          >
            <ChevronDown size={15} className={cx('transition-transform', open && 'rotate-180')} />
          </button>
        )}
        {open && (options.length > 0 || none) && (
          <ul
            ref={ul}
            id={listId}
            role="listbox"
            aria-label="Lots du projet"
            className="absolute top-full right-0 left-0 z-30 mt-1 max-h-60 overflow-y-auto rounded-md border border-line bg-sheet py-1 shadow-[var(--shadow-2)]"
          >
            {options.map((o, i) => {
              const by = o.kind === 'entry' ? takenBy(o.c.code) : undefined
              const current = o.kind === 'entry' && match?.code === o.c.code
              return (
                <li
                  key={`${o.kind}-${o.c.code}`}
                  role="option"
                  aria-selected={i === active}
                  className={cx('flex cursor-pointer items-center gap-2 px-2.5 py-1.5 text-[0.875rem]', i === active && 'bg-plan-soft', o.kind === 'new' && 'border-t border-line-2')}
                  onMouseDown={(e) => {
                    e.preventDefault()
                    pick(o.c, o.kind === 'entry')
                  }}
                  onMouseEnter={() => setActive(i)}
                >
                  {o.kind === 'new' ? (
                    <>
                      <Plus size={14} className="shrink-0 text-plan" />
                      <span className="min-w-0 truncate">
                        Créer <b className="tabular-nums">{o.c.code}</b> <span className="text-ink-3">(nouveau lot)</span>
                      </span>
                    </>
                  ) : (
                    <>
                      <span className="w-11 shrink-0 font-semibold tabular-nums">{o.c.code}</span>
                      <span className={cx('min-w-0 flex-1 truncate', !o.c.label && 'text-ink-3')}>{o.c.label || 'sans nom'}</span>
                      {by && (
                        <span className="shrink-0 rounded-full bg-paper px-1.5 text-[0.6875rem] whitespace-nowrap text-ink-3" title={`Déjà en consultation : ${by.name}`}>
                          📋 en cours
                        </span>
                      )}
                      {current && <Check size={14} className="shrink-0 text-plan" />}
                    </>
                  )}
                </li>
              )
            })}
            {none && (
              <li role="option" aria-disabled="true" aria-selected={false} className="px-2.5 py-1.5 text-[0.8125rem] text-ink-3">
                Aucun lot « {q} » · tapez un numéro (ex. {lotCodeLike('24', list)})
              </li>
            )}
          </ul>
        )}
      </div>
      {taken ? (
        <p className="text-[0.7812rem] leading-snug text-warn">
          ⚠️ {match?.code ?? value.trim()} a déjà une consultation : « {taken.name} »
          {projectId && (
            <>
              {' · '}
              <Link to={`/p/${projectId}/l/${taken.id}`} className="font-semibold text-plan hover:underline">
                Ouvrir
              </Link>
            </>
          )}
        </p>
      ) : (
        hint && <p className="text-[0.7812rem] leading-snug text-ink-3">{hint}</p>
      )}
    </div>
  )
}
