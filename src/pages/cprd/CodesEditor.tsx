// Codification du projet : listes de codes (types de document, lots, niveaux) proposées dans la grille du CPRD.
// Une rangée de pastilles par liste : codes (× pour retirer), propositions en pointillés, et « ＋ » qui ouvre la saisie
// sur place (« PLA Plan, COFF Coffrage », « R0-R9 » ; Entrée ajoute, Échap ferme). Un retrait s'annule d'un appui.
import { useEffect, useRef, useState } from 'react'
import { ChevronLeft, Plus, X } from 'lucide-react'
import { Segmented, Toggle, cx } from '../../components/ui'
import { CODE_LISTS, CODE_PRESETS, DEFAULT_FORMAT, REF_PARTS, mergeCodes, parseCodes, refExample, type CodeList, type CprdCode, type CprdCodes, type RefFormat } from '../../lib/cprd'
import { InfoTip } from './IndiceDialog'

export function CodesEditor({
  codes,
  onChange,
  readOnly,
  lotSuggestions = [],
  usage,
  trigram,
  sampleTrigram,
}: {
  codes: CprdCodes
  onChange: (next: CprdCodes) => void
  readOnly?: boolean
  /** Lots du projet (Consultation), proposés comme codes de lot */
  lotSuggestions?: { code: string; label: string }[]
  /** Nombre de documents portant ce code, pour prévenir au retrait */
  usage?: (list: CodeList, code: string) => number
  /** Trigramme de l'entreprise (fiche) pour l'exemple de N° ; absent : exemple générique */
  trigram?: string
  /** Trigramme d'une des entreprises, pour un exemple parlant dans les réglages du projet */
  sampleTrigram?: string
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
      <RefFormatEditor codes={codes} onChange={onChange} readOnly={readOnly} trigram={trigram} sample={sampleTrigram} />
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

// ─── Numérotation automatique : N° composé des codes (PLD-PLA-LOT11-R1-001) ───
function RefFormatEditor({ codes, onChange, readOnly, trigram, sample }: { codes: CprdCodes; onChange: (next: CprdCodes) => void; readOnly?: boolean; trigram?: string; sample?: string }) {
  const f = codes.format ?? null
  const set = (patch: Partial<RefFormat> | null) => onChange({ ...codes, format: patch === null ? null : { ...(f ?? DEFAULT_FORMAT), ...patch } })
  const off = REF_PARTS.filter((p) => !f?.parts.includes(p.key))
  const move = (i: number) => {
    if (!f || i < 1) return
    const parts = [...f.parts]
    ;[parts[i - 1], parts[i]] = [parts[i], parts[i - 1]]
    set({ parts })
  }
  const tri = trigram || sample || 'ABC'
  return (
    <section className="grid gap-1.5 border-t border-line-2 pt-2" aria-label="Numérotation automatique">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[0.8438rem] font-medium text-ink-2">
        <span>
          <span aria-hidden>🔢</span> Numérotation automatique
        </span>
        <InfoTip>
          Chaque document reçoit son N° dès qu’on tape sa désignation : les codes choisis, puis un n° d’ordre. Le N° suit le type, le lot ou le niveau tant que le document n’est pas diffusé ; un N°
          tapé à la main est gardé.
        </InfoTip>
        {!readOnly && (
          <span className="ml-auto">
            <Toggle checked={!!f} onChange={(on) => set(on ? {} : null)} label={<span className="sr-only">Numéroter automatiquement</span>} />
          </span>
        )}
      </div>
      {!f ? (
        <p className="text-[0.75rem] text-ink-3">{readOnly ? 'N° saisis à la main.' : 'N° saisis à la main. Activez pour composer les N° à partir des codes.'}</p>
      ) : (
        <>
          <p className="text-[0.8125rem] text-ink-2">
            Exemple : <b className="tracking-[0.02em] text-ink">{refExample(codes, tri)}</b>
            {f.parts.includes('trigram') && !trigram && <span className="text-[0.6875rem] text-ink-3"> · {tri} = trigramme de chaque entreprise</span>}
          </p>
          {!readOnly && (
            <>
              <ul className="flex flex-wrap items-center gap-1" aria-label="Morceaux du N°">
                {f.parts.map((k, i) => {
                  const p = REF_PARTS.find((x) => x.key === k)!
                  return (
                    <li key={k} className={`${chip} border border-line-2 bg-sheet px-0.5`}>
                      {i > 0 ? (
                        <button
                          type="button"
                          className="grid size-6 place-items-center rounded-full text-ink-3 hover:bg-paper hover:text-ink"
                          aria-label={`Avancer ${p.label} d’un cran`}
                          title="Avancer d’un cran"
                          onClick={() => move(i)}
                        >
                          <ChevronLeft size={12} />
                        </button>
                      ) : (
                        <span className="w-1" />
                      )}
                      <span aria-hidden>{p.icon}</span>
                      <span className="font-semibold">{p.label}</span>
                      {k === 'prefix' && <CodeInput label="" title="Code du projet en tête du N°" value={f.prefix} max={16} placeholder="TIL" onCommit={(prefix) => set({ prefix })} />}
                      <button
                        type="button"
                        className="grid size-6 place-items-center rounded-full text-ink-3 hover:bg-paper hover:text-bad"
                        aria-label={`Retirer ${p.label} du N°`}
                        onClick={() => set({ parts: f.parts.filter((x) => x !== k) })}
                      >
                        <X size={12} />
                      </button>
                    </li>
                  )
                })}
                <li className={`${chip} border border-line-2 bg-paper px-2 font-semibold text-ink-3`} title="Le n° d’ordre ferme toujours le N°">
                  #{'0'.repeat(Math.max(0, f.digits - 1))}1
                </li>
                {off.map((p) => (
                  <li key={p.key}>
                    <button type="button" className={`${chip} border border-dashed border-line px-2 text-ink-2 hover:border-plan hover:text-plan`} onClick={() => set({ parts: [...f.parts, p.key] })}>
                      <Plus size={11} /> {p.label}
                    </button>
                  </li>
                ))}
              </ul>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[0.75rem] text-ink-3">
                <span className="inline-flex items-center gap-1">
                  Compteur
                  <Segmented
                    size="sm"
                    label="Compteur"
                    value={f.count}
                    onChange={(count) => set({ count })}
                    options={[
                      { value: 'combo', label: '🔁 par combinaison' },
                      { value: 'sheet', label: '➡️ continu' },
                    ]}
                  />
                  <InfoTip>Par combinaison : 001 repart pour chaque suite de codes (PLA-R1-001, PLA-R2-001). Continu : 001, 002, 003… sur tout le CPRD de l’entreprise.</InfoTip>
                </span>
                <details className="group">
                  <summary className="cursor-pointer list-none rounded-[6px] px-1.5 py-1 font-medium text-ink-2 hover:bg-paper hover:text-ink">⚙️ Options</summary>
                  <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1.5">
                    <span className="inline-flex items-center gap-1">
                      Séparateur
                      <Segmented
                        size="sm"
                        label="Séparateur"
                        value={f.sep}
                        onChange={(sep) => set({ sep })}
                        options={(['-', '_', '.'] as const).map((v) => ({ value: v, label: <b className="px-0.5">{v}</b> }))}
                      />
                    </span>
                    <span className="inline-flex items-center gap-1">
                      Chiffres
                      <Segmented
                        size="sm"
                        label="Chiffres du n° d’ordre"
                        value={String(f.digits)}
                        onChange={(d) => set({ digits: Number(d) })}
                        options={['2', '3', '4'].map((v) => ({ value: v, label: '0'.repeat(Number(v) - 1) + '1' }))}
                      />
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <CodeInput label="Si vide" value={f.joker} max={4} placeholder="XX" onCommit={(joker) => set({ joker })} />
                      <InfoTip>Remplace un code non renseigné (document « tous niveaux »…). Vide : le morceau est sauté.</InfoTip>
                    </span>
                  </div>
                </details>
              </div>
            </>
          )}
        </>
      )}
    </section>
  )
}

/** Petit champ en capitales, enregistré à la sortie du champ (pas à chaque lettre) */
function CodeInput({ label, title, value, max, placeholder, onCommit }: { label: string; title?: string; value: string; max: number; placeholder: string; onCommit: (v: string) => void }) {
  const [text, setText] = useState(value)
  useEffect(() => setText(value), [value])
  const commit = () => {
    const v = text
      .toUpperCase()
      .replace(/[^A-Z0-9._-]/g, '')
      .slice(0, max)
    setText(v)
    if (v !== value) onCommit(v)
  }
  return (
    <label className="inline-flex items-center gap-1" title={title}>
      {label}
      {!label && <span className="sr-only">{title}</span>}
      <input
        className={cx('field h-7 rounded-[6px] px-1.5 py-0 text-[0.8125rem] font-semibold uppercase', max > 4 ? 'w-20' : 'w-12')}
        value={text}
        maxLength={max}
        placeholder={placeholder}
        onChange={(e) => setText(e.target.value.toUpperCase())}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault()
            commit()
          }
        }}
      />
    </label>
  )
}
