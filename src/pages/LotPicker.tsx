// Choix du projet et du lot d'une offre reçue par e-mail : liste compacte (projet une fois, ses lots dessous),
// recherche, suggestion d'après ce que l'IA a lu sur le devis. Un projet sans lot propose de créer le lot avec
// les lignes du devis (import du DPGF par IA), pour que les prix puissent ensuite y être rapprochés.
import { useMemo, useState } from 'react'
import { Check, ChevronDown, Plus, Search, Sparkles } from 'lucide-react'
import { api, errorMessage } from '../data'
import type { InboxFile } from '../data/rows'
import { rowsToItems } from '../lib/parse'
import { Button, Dialog, Spinner, cx } from '../components/ui'
import { notice } from '../components/confirm'

export type LotChoice = { id: string; name: string; created_at: string; lots: { id: string; label: string }[] }

const LIMIT = 8
const norm = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()

/** « LOT 08 ÉTANCHÉITÉ » → code « Lot 08 », nom « Étanchéité » */
export function lotFromText(text: string | null | undefined): { code: string; name: string } {
  // « ÉTANCHÉITÉ » → « Étanchéité », mais « Plomberie VMC » reste tel quel
  const cap = (x: string) => (!x ? '' : x === x.toUpperCase() ? x.charAt(0) + x.slice(1).toLowerCase() : x.charAt(0).toUpperCase() + x.slice(1))
  const s = (text ?? '').trim()
  const m = s.match(/^lot\s*(?:n[°o]\s*)?([0-9]+[a-z]?)\s*[-–—:.]?\s*(.*)$/i)
  if (m) return { code: `Lot ${m[1].padStart(2, '0')}`, name: cap(m[2].trim()) }
  return { code: '', name: cap(s) }
}

/**
 * DPGF d'un lot vide tiré du devis reçu : l'IA en recopie les lignes (n°, désignation, unité, quantité), sans les
 * prix de l'entreprise, qui seront rangés ensuite dans son offre. Renvoie le nombre de lignes (0 : le lot n'était
 * plus vide, rien n'est écrit).
 */
export async function dpgfFromQuote(lotId: string, quote: InboxFile): Promise<number> {
  const { lot } = await api.getLot(lotId)
  if ((lot.items ?? []).some((x) => x.kind === 'line')) return 0
  const url = await api.inboxFileUrl(quote.path)
  const blob = await (await fetch(url)).blob()
  const out = await api.importDpgfFile(lotId, new File([blob], quote.name, { type: quote.type || 'application/pdf' }))
  const items = rowsToItems(out.rows, ['ref', 'label', 'unit', 'qty', 'pu'])
  if (!items.some((x) => x.kind === 'line')) throw new Error('Aucune ligne de prix trouvée dans le devis.')
  await api.updateLot(lotId, { items })
  return items.filter((x) => x.kind === 'line').length
}

const fmtDay = (iso: string) => new Date(iso).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' })

export function LotPicker({
  id,
  value,
  choices,
  hint,
  quote,
  onChange,
  onCreated,
}: {
  id: string
  value: string
  choices: LotChoice[]
  /** Lot lu sur le devis par l'IA (ex. « LOT 08 ÉTANCHÉITÉ ») */
  hint: string | null
  /** Devis (PDF) dont tirer les lignes d'un lot à créer */
  quote: InboxFile | null
  onChange: (lotId: string) => void
  onCreated: () => Promise<void> | void
}) {
  const [open, setOpen] = useState(false)
  const [q, setQ] = useState('')
  const [all, setAll] = useState(false)
  const [creating, setCreating] = useState<string | null>(null)
  const [step, setStep] = useState('')
  const guess = lotFromText(hint)
  // Création d'un lot : un seul projet ouvert à la fois, nom proposé d'après le devis
  const [newFor, setNewFor] = useState<string | null>(null)
  const [lotName, setLotName] = useState('')
  const openNew = (pid: string) => {
    setNewFor(pid)
    setLotName([guess.code, guess.name].filter(Boolean).join(' '))
  }

  const selected = useMemo(() => {
    for (const p of choices) for (const l of p.lots) if (l.id === value) return { p, l }
    return null
  }, [choices, value])
  // Même nom pour plusieurs projets : la date de création les distingue
  const dup = useMemo(() => {
    const n = new Map<string, number>()
    for (const p of choices) n.set(p.name, (n.get(p.name) ?? 0) + 1)
    return n
  }, [choices])
  const words = norm(guess.name || hint || '')
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length >= 3 && !['lot', 'les', 'des', 'and', 'et'].includes(w))
  const suggested = useMemo(
    () => (words.length ? choices.flatMap((p) => p.lots.filter((l) => words.some((w) => norm(l.label).includes(w))).map((l) => ({ p, l }))).slice(0, 3) : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [choices, words.join()],
  )
  const ordered = useMemo(
    () => [...choices].sort((a, b) => Number(b.lots.some((l) => l.id === value)) - Number(a.lots.some((l) => l.id === value)) || b.created_at.localeCompare(a.created_at)),
    [choices, value],
  )
  const filtered = useMemo(() => {
    const k = norm(q.trim())
    if (!k) return ordered
    return ordered
      .map((p) => (norm(p.name).includes(k) ? p : { ...p, lots: p.lots.filter((l) => norm(l.label).includes(k)) }))
      .filter((p) => p.lots.length || norm(p.name).includes(k))
  }, [ordered, q])
  const shown = all || q ? filtered : filtered.slice(0, LIMIT)

  const pick = (lotId: string) => {
    onChange(lotId)
    setOpen(false)
  }

  /** Crée le lot dans le projet, puis son DPGF à partir des lignes du devis */
  const create = async (p: LotChoice) => {
    const { code, name } = lotFromText(lotName)
    setCreating(p.id)
    try {
      setStep('Création du lot…')
      const lot = await api.createLot({ project_id: p.id, name: name || 'Lot', code, due_date: null, description: '', items: [], position: p.lots.length })
      let lines = 0
      if (quote) {
        try {
          setStep('Lecture des lignes du devis par l’IA (20 s à 2 min)…')
          lines = await dpgfFromQuote(lot.id, quote)
        } catch (e) {
          notice(`Lot créé, mais ses lignes n’ont pas pu être tirées du devis : ${errorMessage(e)} Ajoutez-les dans le DPGF du lot.`)
        }
      }
      await onCreated()
      onChange(lot.id)
      setOpen(false)
      if (lines) notice(`Lot « ${[code, name].filter(Boolean).join(' ')} » créé dans ${p.name}, avec ${lines} ligne${lines > 1 ? 's' : ''} tirée${lines > 1 ? 's' : ''} du devis. Lancez maintenant la lecture des prix.`)
    } catch (e) {
      notice(errorMessage(e))
    } finally {
      setCreating(null)
      setStep('')
    }
  }

  return (
    <>
      <button
        id={id}
        type="button"
        className={cx('field flex items-center gap-2 py-1 text-left text-[0.875rem]', !selected && 'text-ink-3')}
        onClick={() => {
          setQ('')
          setAll(false)
          setNewFor(null)
          setOpen(true)
        }}
        aria-haspopup="dialog"
      >
        <span className="min-w-0 flex-1 truncate">
          {selected ? (
            <>
              <span className="text-ink-2">{selected.p.name} › </span>
              <span className="font-semibold text-ink">{selected.l.label}</span>
            </>
          ) : (
            'Choisir le projet et le lot…'
          )}
        </span>
        <ChevronDown size={15} className="shrink-0 text-ink-3" />
      </button>

      <Dialog open={open} onClose={() => !creating && setOpen(false)} title="Projet et lot">
        <div className="flex flex-col gap-2">
          {choices.length > 5 && (
            <label className="relative">
              <Search size={15} className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-ink-3" />
              <input className="field py-1.5 pl-8 text-[0.875rem]" placeholder="Rechercher un projet ou un lot" value={q} onChange={(e) => setQ(e.target.value)} />
            </label>
          )}
          {!q && !value && suggested.length > 0 && (
            <div className="rounded-[8px] bg-plan-soft/60 p-1.5">
              <p className="flex items-center gap-1 px-1.5 pb-1 text-[0.75rem] font-semibold text-plan">
                <Sparkles size={13} /> Lu sur le devis{hint ? ` : « ${hint} »` : ''}
              </p>
              {suggested.map(({ p, l }) => (
                <LotRow key={l.id} label={l.label} sub={(dup.get(p.name) ?? 0) > 1 ? `${p.name} · ${fmtDay(p.created_at)}` : p.name} on={l.id === value} onPick={() => pick(l.id)} />
              ))}
            </div>
          )}
          <ul className="flex flex-col">
            {shown.map((p) => (
              <li key={p.id} className="border-b border-line-2 py-1 last:border-0">
                <p className="flex items-baseline gap-1.5 px-1.5 pt-1 text-[0.75rem] font-semibold text-ink-2">
                  <span className="truncate">{p.name}</span>
                  {(dup.get(p.name) ?? 0) > 1 && <span className="shrink-0 font-normal text-ink-3">créé le {fmtDay(p.created_at)}</span>}
                </p>
                {p.lots.map((l) => (
                  <LotRow key={l.id} label={l.label} on={l.id === value} onPick={() => pick(l.id)} />
                ))}
                {creating === p.id ? (
                  <p className="flex items-center gap-2 px-2 py-1.5 text-[0.8125rem] text-ink-2" role="status">
                    <Spinner /> {step}
                  </p>
                ) : newFor === p.id ? (
                  <div className="flex flex-wrap items-center gap-1.5 px-1.5 py-1">
                    <input className="field h-7 w-auto min-w-0 flex-1 py-0 text-[0.8125rem]" value={lotName} onChange={(e) => setLotName(e.target.value)} placeholder="Ex. Lot 08 Étanchéité" aria-label={`Nom du lot à créer dans ${p.name}`} autoFocus />
                    <Button size="sm" variant="secondary" icon={quote ? <Sparkles size={14} /> : <Plus size={14} />} disabled={!!creating || !lotName.trim()} onClick={() => create(p)}>
                      {quote ? 'Créer avec le devis' : 'Créer'}
                    </Button>
                  </div>
                ) : (
                  !p.lots.length && (
                    <button type="button" className="px-2 py-1 text-[0.75rem] font-semibold text-plan hover:underline" onClick={() => openNew(p.id)}>
                      ＋ Aucun lot : créer le lot
                    </button>
                  )
                )}
              </li>
            ))}
            {!shown.length && <li className="px-2 py-3 text-center text-[0.8125rem] text-ink-3">Aucun projet ne correspond.</li>}
          </ul>
          {!all && !q && filtered.length > LIMIT && (
            <button type="button" className="self-start text-[0.8125rem] font-semibold text-plan hover:underline" onClick={() => setAll(true)}>
              Tout voir ({filtered.length} projets)
            </button>
          )}
        </div>
      </Dialog>
    </>
  )
}

function LotRow({ label, sub, on, onPick }: { label: string; sub?: string; on: boolean; onPick: () => void }) {
  return (
    <button type="button" className={cx('flex w-full items-center gap-2 rounded-[6px] px-2 py-1.5 text-left text-[0.875rem] hover:bg-paper', on && 'bg-plan-soft font-semibold text-plan')} onClick={onPick}>
      <span className="min-w-0 flex-1 truncate">
        {label}
        {sub && <span className="ml-1 text-[0.75rem] font-normal text-ink-3">· {sub}</span>}
      </span>
      {on && <Check size={15} className="shrink-0" />}
    </button>
  )
}
