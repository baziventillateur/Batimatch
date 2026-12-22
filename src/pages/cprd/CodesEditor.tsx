// Codification du projet : listes de codes (types de document, lots, niveaux) proposées dans la grille du CPRD.
// Une rangée de pastilles par liste : codes (× pour retirer), propositions en pointillés, et « ＋ » qui ouvre la saisie
// sur place (« PLA Plan, COFF Coffrage », « R0-R9 » ; Entrée ajoute, Échap ferme). Un retrait s'annule d'un appui.
import { useEffect, useRef, useState } from 'react'
import { Plus, X } from 'lucide-react'
import { CODE_LISTS, CODE_PRESETS, mergeCodes, parseCodes, type CodeList, type CprdCode, type CprdCodes } from '../../lib/cprd'
import { InfoTip } from './IndiceDialog'

export function CodesEditor({
  codes,
  onChange,
  readOnly,
  lotSuggestions = [],
  usage,
}: {
  codes: CprdCodes
  onChange: (next: CprdCodes) => void
  readOnly?: boolean
  /** Lots du projet (Consultation), proposés comme codes de lot */
  lotSuggestions?: { code: string; label: string }[]
  /** Nombre de documents portant ce code, pour prévenir au retrait */
  usage?: (list: CodeList, code: string) => number
}) {
  return (
    <div className="grid gap-2">
      {CODE_LISTS.map((l) => (
        <CodeListEditor
          key={l.key}
          list={l.key}
          codes={codes}
          onChange={onChange}
          readOnly={readOnly}
          usage={usage}
          suggestions={(l.key === 'lots' ? lotSuggestions : CODE_PRESETS[l.key]).filter((p) => !codes[l.key].some((c) => c.code === p.code))}
        />
      ))}
    </div>
  )
}

const chip = 'inline-flex h-7 max-w-full items-center gap-1 rounded-[6px] text-[0.8125rem]'

function CodeListEditor({
  list,
  codes,
  onChange,
  readOnly,
  suggestions,
  usage,
}: {
  list: CodeList
  codes: CprdCodes
  onChange: (next: CprdCodes) => void
  readOnly?: boolean
  suggestions: { code: string; label: string }[]
  usage?: (list: CodeList, code: string) => number
}) {
  const meta = CODE_LISTS.find((x) => x.key === list)!
  const [adding, setAdding] = useState(false)
  const [text, setText] = useState('')
  // Dernier code retiré : un appui sur « Annuler » le remet à sa place
  const [removed, setRemoved] = useState<{ code: CprdCode; at: number; used: number } | null>(null)
  const input = useRef<HTMLInputElement>(null)
  const items = codes[list]
  const set = (next: CprdCode[]) => onChange({ ...codes, [list]: next })
  useEffect(() => {
    if (adding) input.current?.focus()
  }, [adding])
  useEffect(() => {
    if (!removed) return
    const t = window.setTimeout(() => setRemoved(null), 8000)
    return () => window.clearTimeout(t)
  }, [removed])
  const add = () => {
    const parsed = parseCodes(text)
    if (parsed.length) set(mergeCodes(items, parsed))
    setText('')
  }
  const remove = (c: CprdCode) => {
    const at = items.findIndex((x) => x.code === c.code)
    set(items.filter((x) => x.code !== c.code))
    setRemoved({ code: c, at, used: usage?.(list, c.code) ?? 0 })
  }
  const restore = () => {
    if (!removed) return
    if (!items.some((x) => x.code === removed.code.code)) set([...items.slice(0, removed.at), removed.code, ...items.slice(removed.at)])
    setRemoved(null)
  }
  return (
    <section className="grid gap-1" aria-label={meta.title}>
      <div className="flex items-center gap-1 text-[0.8438rem] font-medium text-ink-2">
        <span aria-hidden>{meta.icon}</span> {meta.title}
        <span className="num text-[0.75rem] font-normal text-ink-3">{items.length ? `· ${items.length}` : ''}</span>
        <InfoTip>
          {meta.hint}. Sans code, la colonne reste libre.
          {!readOnly && ' « ＋ » ajoute plusieurs codes d’un coup, séparés par des virgules ; une plage se déroule (R0-R9, LOT01-LOT12). Le premier mot est le code, la suite son libellé.'}
        </InfoTip>
      </div>
      <ul className="flex flex-wrap items-center gap-1">
        {items.map((c) => (
          <li key={c.code} className={`${chip} border border-line-2 bg-sheet pl-2 ${readOnly ? 'pr-2' : 'pr-0.5'}`} title={c.label || c.code}>
            <span className="font-bold tracking-[0.02em]">{c.code}</span>
            {c.label && <span className="max-w-[9rem] truncate text-ink-3">{c.label}</span>}
            {!readOnly && (
              <button type="button" aria-label={`Retirer ${c.code}`} className="grid size-6 place-items-center rounded-full text-ink-3 hover:bg-paper hover:text-bad" onClick={() => remove(c)}>
                <X size={12} />
              </button>
            )}
          </li>
        ))}
        {readOnly && !items.length && <li className="text-[0.75rem] text-ink-3">Aucun code.</li>}
        {!readOnly && (
          <>
            {!adding &&
              suggestions.slice(0, 10).map((s) => (
                <li key={`+${s.code}`}>
                  <button
                    type="button"
                    className={`${chip} border border-dashed border-line px-2 text-ink-2 hover:border-plan hover:text-plan`}
                    title={s.label ? `Ajouter ${s.code} : ${s.label}` : `Ajouter ${s.code}`}
                    onClick={() => set(mergeCodes(items, [s]))}
                  >
                    <Plus size={11} /> {s.code}
                  </button>
                </li>
              ))}
            {!adding && suggestions.length > 1 && (
              <li>
                <button type="button" className="h-7 px-1 text-[0.75rem] font-semibold text-plan hover:underline" onClick={() => set(mergeCodes(items, suggestions))}>
                  Tout ajouter
                </button>
              </li>
            )}
            <li className={adding ? 'min-w-[12rem] flex-1' : ''}>
              {adding ? (
                <form
                  className="flex"
                  onSubmit={(e) => {
                    e.preventDefault()
                    add()
                  }}
                >
                  <input
                    ref={input}
                    className="field h-7 min-w-0 flex-1 rounded-[6px] py-0 text-[0.8125rem]"
                    placeholder={meta.placeholder}
                    value={text}
                    enterKeyHint="done"
                    aria-label={`Ajouter : ${meta.title}`}
                    onChange={(e) => setText(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Escape') {
                        e.stopPropagation()
                        setText('')
                        setAdding(false)
                      }
                    }}
                    onBlur={() => {
                      add()
                      setAdding(false)
                    }}
                  />
                </form>
              ) : (
                <button
                  type="button"
                  className={`${chip} w-7 justify-center border border-dashed border-plan/60 text-plan hover:bg-plan-soft`}
                  aria-label={`Ajouter des codes : ${meta.title}`}
                  title="Ajouter des codes"
                  onClick={() => setAdding(true)}
                >
                  <Plus size={14} />
                </button>
              )}
            </li>
          </>
        )}
      </ul>
      {removed && (
        <p role="status" className="flex flex-wrap items-center gap-x-1.5 text-[0.75rem] text-ink-3">
          <span>
            {removed.code.code} retiré
            {removed.used > 0 ? ` · ${removed.used} document${removed.used > 1 ? 's le portent' : ' le porte'} encore` : ''}
          </span>
          <button type="button" className="font-semibold text-plan hover:underline" onClick={restore}>
            Annuler
          </button>
        </p>
      )}
    </section>
  )
}
