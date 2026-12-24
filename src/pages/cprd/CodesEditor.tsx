// Codification du projet, façon GED : une liste de champs dans l'ordre du N° (Ptvx, EI, Phase, Lot, Ent, Type, Bat, Niv, Num…).
// Chaque champ est fixe (même valeur pour tous les documents), une liste de codes choisie document par document,
// l'entreprise (son trigramme) ou le n° d'ordre. On les ajoute, renomme, supprime et déplace (glisser-déposer, dnd-kit).
// Un champ se replie sur une ligne ; déplié, il montre sa valeur ou ses codes (pastilles, saisie « PLA Plan, R0-R9 »).
import { useEffect, useRef, useState } from 'react'
import { DndContext, KeyboardSensor, PointerSensor, TouchSensor, closestCenter, useSensor, useSensors, type DragEndEvent } from '@dnd-kit/core'
import { SortableContext, arrayMove, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable'
import { restrictToParentElement, restrictToVerticalAxis } from '@dnd-kit/modifiers'
import { CSS } from '@dnd-kit/utilities'
import { ChevronDown, ChevronUp, GripVertical, Plus, Trash2, X } from 'lucide-react'
import { Segmented, Toggle, cx } from '../../components/ui'
import {
  CODE_PRESETS,
  DEFAULT_FORMAT,
  FIELD_MAX,
  FIELD_PRESETS,
  fieldCodes,
  isBuiltinField,
  mergeCodes,
  newFieldKey,
  parseCodes,
  refExample,
  withFieldCodes,
  type CodeField,
  type CprdCode,
  type CprdCodes,
  type RefFormat,
} from '../../lib/cprd'
import { InfoTip } from './IndiceDialog'

const MODE_ICON: Record<CodeField['mode'], string> = { fixed: '📌', list: '📋', company: '🏢', num: '#️⃣', indice: '🔤' }
const BUILTIN_ICON: Record<string, string> = { trigram: '🏢', kind: '📄', lot: '🏗️', level: '🪜', num: '#️⃣', indice: '🔤' }
const PLACEHOLDER: Record<string, string> = { kind: 'PLA Plan, NOT Note…', lot: 'L04 Gros œuvre, ou L01-L20', level: 'R0, R1-R9, FO Fondations, TN' }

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
  /** Nombre de documents portant ce code (champ « liste »), pour prévenir au retrait */
  usage?: (field: string, code: string) => number
  /** Trigramme de l'entreprise (fiche) pour l'exemple de N° ; absent : exemple générique */
  trigram?: string
  /** Trigramme d'une des entreprises, pour un exemple parlant dans les réglages du projet */
  sampleTrigram?: string
}) {
  const fmt = codes.format ?? null
  const [open, setOpen] = useState<string | null>(null)
  // Champ tout juste ajouté : sa valeur (ou ses codes) prend la main
  const [fresh, setFresh] = useState<string | null>(null)
  const [adding, setAdding] = useState(false)
  const setFields = (fields: CodeField[]) => onChange({ ...codes, fields })
  const setField = (key: string, patch: Partial<CodeField>) => setFields(codes.fields.map((f) => (f.key === key ? { ...f, ...patch } : f)))
  const setFmt = (patch: Partial<RefFormat> | null) => onChange({ ...codes, format: patch === null ? null : { ...(fmt ?? DEFAULT_FORMAT), ...patch } })
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 150, tolerance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  )
  const onDragEnd = (e: DragEndEvent) => {
    if (!e.over || e.active.id === e.over.id) return
    const from = codes.fields.findIndex((f) => f.key === e.active.id)
    const to = codes.fields.findIndex((f) => f.key === e.over!.id)
    if (from >= 0 && to >= 0) setFields(arrayMove(codes.fields, from, to))
  }
  const custom = codes.fields.filter((f) => !isBuiltinField(f.key)).length
  const addField = (p: (typeof FIELD_PRESETS)[number] | null) => {
    const key = newFieldKey()
    const field: CodeField = p
      ? { key, label: p.label, mode: p.mode, inRef: true, ...(p.mode === 'fixed' ? { value: p.value ?? '' } : { codes: p.codes ?? [] }) }
      : { key, label: 'Champ', mode: 'fixed', value: '', inRef: true }
    // Un champ ajouté se place avant le n° d'ordre
    const at = codes.fields.findIndex((f) => f.mode === 'num')
    setFields(at < 0 ? [...codes.fields, field] : [...codes.fields.slice(0, at), field, ...codes.fields.slice(at)])
    setOpen(key)
    setFresh(key)
    setAdding(false)
  }
  const tri = trigram || sampleTrigram || 'ABC'
  const example = fmt ? refExample(codes, tri) : ''
  // L'exemple morceau par morceau, chacun sous le nom de son champ (comme l'en-tête de la GED)
  const parts = fmt ? codes.fields.filter((f) => f.inRef) : []
  const segs = fmt ? example.split(fmt.sep) : []
  const used = new Set(codes.fields.map((f) => f.label.toLowerCase()))
  // Dernier champ supprimé : un appui sur « Annuler » le remet à sa place
  const [removed, setRemoved] = useState<{ field: CodeField; at: number } | null>(null)
  useEffect(() => {
    if (!removed) return
    const t = window.setTimeout(() => setRemoved(null), 8000)
    return () => window.clearTimeout(t)
  }, [removed])
  const move = (key: string, by: number) => {
    const from = codes.fields.findIndex((f) => f.key === key)
    const to = from + by
    if (from >= 0 && to >= 0 && to < codes.fields.length) setFields(arrayMove(codes.fields, from, to))
  }

  return (
    <div className="grid gap-2">
      {/* Aperçu du N° et numérotation automatique : ce que la codification produit */}
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-[8px] bg-paper px-2.5 py-1.5">
        <span className="text-[0.8125rem] font-medium text-ink-2">
          <span aria-hidden>🔢</span> N° automatique
        </span>
        <InfoTip>
          Chaque document reçoit son N° dès qu’on tape sa désignation : les champs cochés « N° », dans l’ordre de la liste. Il suit le type, le lot, le niveau… tant que le document n’est pas diffusé ;
          un N° tapé à la main est gardé.
        </InfoTip>
        {!readOnly && (
          <span className="ml-auto">
            <Toggle checked={!!fmt} onChange={(on) => setFmt(on ? {} : null)} label={<span className="sr-only">Numéroter automatiquement</span>} />
          </span>
        )}
        {fmt && segs.length === parts.length ? (
          <ol className="flex w-full min-w-0 flex-wrap items-start gap-x-0.5 gap-y-1" aria-label={`Exemple de N° : ${example}`}>
            {parts.map((f, i) => (
              <li key={f.key} className="flex items-start">
                {i > 0 && (
                  <span aria-hidden className="px-px pt-0.5 text-[0.8125rem] font-bold text-ink-3">
                    {fmt.sep}
                  </span>
                )}
                <button
                  type="button"
                  className={cx('grid justify-items-center rounded-[5px] px-1 py-0.5 hover:bg-sheet', open === f.key && 'bg-sheet ring-1 ring-plan')}
                  title={`${f.label} : régler`}
                  onClick={() => setOpen(open === f.key ? null : f.key)}
                >
                  <b className="text-[0.8125rem] leading-tight tracking-[0.02em] text-ink">{segs[i] || '·'}</b>
                  <span className="text-[0.5625rem] leading-tight text-ink-3">{f.label}</span>
                </button>
              </li>
            ))}
            {codes.fields.some((f) => f.inRef && f.key === 'trigram') && !trigram && <li className="self-center pl-1 text-[0.6875rem] text-ink-3">· {tri} = trigramme de chaque entreprise</li>}
          </ol>
        ) : (
          <p className="w-full min-w-0 text-[0.8125rem] text-ink-2">
            {fmt ? (
              <b className="break-all tracking-[0.02em] text-ink">{example}</b>
            ) : (
              <span className="text-ink-3">{readOnly ? 'N° saisis à la main.' : 'N° saisis à la main. Activez pour les composer à partir des champs ci-dessous.'}</span>
            )}
          </p>
        )}
      </div>

      <DndContext sensors={sensors} collisionDetection={closestCenter} modifiers={[restrictToVerticalAxis, restrictToParentElement]} onDragEnd={onDragEnd}>
        <SortableContext items={codes.fields.map((f) => f.key)} strategy={verticalListSortingStrategy}>
          <ul className="grid gap-1" aria-label="Champs de la codification">
            {codes.fields.map((f) => (
              <FieldRow
                key={f.key}
                field={f}
                codes={codes}
                fmt={fmt}
                open={open === f.key}
                fresh={fresh === f.key}
                onToggle={() => setOpen(open === f.key ? null : f.key)}
                readOnly={readOnly}
                onField={(patch) => setField(f.key, patch)}
                onCodes={(list) => onChange(withFieldCodes(codes, f.key, list))}
                onFmt={setFmt}
                onRemove={() => {
                  setRemoved({ field: f, at: codes.fields.findIndex((x) => x.key === f.key) })
                  setFields(codes.fields.filter((x) => x.key !== f.key))
                  setOpen(null)
                }}
                onMove={(by) => move(f.key, by)}
                suggestions={(f.key === 'kind' ? CODE_PRESETS.types : f.key === 'level' ? CODE_PRESETS.levels : f.key === 'lot' ? lotSuggestions : []).filter(
                  (p) => !fieldCodes(codes, f.key).some((c) => c.code === p.code),
                )}
                usage={usage ? (code) => usage(f.key, code) : undefined}
              />
            ))}
          </ul>
        </SortableContext>
      </DndContext>
      {removed && (
        <p role="status" className="flex flex-wrap items-center gap-x-1.5 text-[0.75rem] text-ink-3">
          <span>Champ « {removed.field.label} » supprimé</span>
          <button
            type="button"
            className="font-semibold text-plan hover:underline"
            onClick={() => {
              if (!codes.fields.some((x) => x.key === removed.field.key)) setFields([...codes.fields.slice(0, removed.at), removed.field, ...codes.fields.slice(removed.at)])
              setRemoved(null)
            }}
          >
            Annuler
          </button>
        </p>
      )}

      {!readOnly && (
        <div className="flex flex-wrap items-center gap-1">
          {adding ? (
            <>
              {FIELD_PRESETS.filter((p) => !used.has(p.label.toLowerCase())).map((p) => (
                <button key={p.label} type="button" className={`${chip} border border-dashed border-line px-2 text-ink-2 hover:border-plan hover:text-plan`} onClick={() => addField(p)}>
                  <span aria-hidden>{p.icon}</span> {p.label}
                </button>
              ))}
              <button type="button" className={`${chip} border border-dashed border-line px-2 text-ink-2 hover:border-plan hover:text-plan`} onClick={() => addField(null)}>
                <span aria-hidden>🏷️</span> Autre
              </button>
              <button type="button" className="grid size-7 place-items-center rounded-full text-ink-3 hover:bg-paper" aria-label="Fermer" onClick={() => setAdding(false)}>
                <X size={14} />
              </button>
            </>
          ) : (
            custom < FIELD_MAX && (
              <button type="button" className={`${chip} border border-dashed border-plan/60 px-2 font-medium text-plan hover:bg-plan-soft`} onClick={() => setAdding(true)}>
                <Plus size={13} /> Champ
              </button>
            )
          )}
          {fmt && !adding && (
            <span className="ml-auto inline-flex flex-wrap items-center gap-x-3 gap-y-1 text-[0.75rem] text-ink-3">
              <span className="inline-flex items-center gap-1">
                Séparateur
                <Segmented
                  size="sm"
                  label="Séparateur"
                  value={fmt.sep}
                  onChange={(sep) => setFmt({ sep })}
                  options={(['-', '_', '.'] as const).map((v) => ({ value: v, label: <b className="px-0.5">{v}</b> }))}
                />
              </span>
              <span className="inline-flex items-center gap-1">
                <CodeInput label="Si vide" value={fmt.joker} max={4} placeholder="XX" onCommit={(joker) => setFmt({ joker })} />
                <InfoTip>Remplace un code non renseigné (document « tous niveaux »…).</InfoTip>
              </span>
            </span>
          )}
        </div>
      )}
    </div>
  )
}

const chip = 'inline-flex h-7 max-w-full items-center gap-1 rounded-[6px] text-[0.8125rem]'

/** Un champ : replié sur une ligne (poignée, nom, résumé, « N° »), déplié pour le régler */
function FieldRow({
  field: f,
  codes,
  fmt,
  open,
  fresh,
  onToggle,
  readOnly,
  onField,
  onCodes,
  onFmt,
  onRemove,
  onMove,
  suggestions,
  usage,
}: {
  field: CodeField
  codes: CprdCodes
  fmt: RefFormat | null
  open: boolean
  fresh?: boolean
  onToggle: () => void
  readOnly?: boolean
  onField: (patch: Partial<CodeField>) => void
  onCodes: (list: CprdCode[]) => void
  onFmt: (patch: Partial<RefFormat>) => void
  onRemove: () => void
  onMove: (by: number) => void
  suggestions: CprdCode[]
  usage?: (code: string) => number
}) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({ id: f.key, disabled: readOnly })
  const builtin = isBuiltinField(f.key)
  const list = f.mode === 'list' ? fieldCodes(codes, f.key) : []
  const summary =
    f.mode === 'fixed' ? (
      f.value ? (
        <b className="tracking-[0.02em]">{f.value}</b>
      ) : (
        <i className="text-ink-3">à renseigner</i>
      )
    ) : f.mode === 'company' ? (
      <span className="text-ink-3">trigramme de chaque entreprise</span>
    ) : f.mode === 'indice' ? (
      <span className="text-ink-3">colonne Indice de chaque document</span>
    ) : f.mode === 'num' ? (
      <span>
        <b className="tracking-[0.02em]">{'0'.repeat(Math.max(0, (fmt?.digits ?? 3) - 1))}1</b>
        <span className="text-ink-3"> · {fmt?.count === 'sheet' ? 'continu' : 'par combinaison'}</span>
      </span>
    ) : list.length ? (
      <span className="truncate">
        {list
          .slice(0, 4)
          .map((c) => c.code)
          .join(' · ')}
        {list.length > 4 && <span className="text-ink-3"> +{list.length - 4}</span>}
      </span>
    ) : (
      <span className="text-ink-3">saisie libre</span>
    )
  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className={cx('rounded-[8px] border bg-sheet', isDragging ? 'relative z-10 border-plan shadow-lg' : 'border-line-2', open && 'border-line')}
    >
      <div className="flex min-h-9 items-center gap-1 pr-1 pl-0.5">
        {!readOnly ? (
          <button
            ref={setActivatorNodeRef}
            type="button"
            className="grid h-8 w-6 shrink-0 cursor-grab touch-none place-items-center rounded text-ink-2 hover:bg-paper hover:text-ink active:cursor-grabbing"
            aria-label={`Déplacer ${f.label}`}
            title="Glisser pour réordonner"
            {...attributes}
            {...listeners}
          >
            <GripVertical size={14} />
          </button>
        ) : (
          <span className="w-1.5" />
        )}
        <button type="button" className="flex min-w-0 flex-1 items-center gap-1.5 py-1 text-left text-[0.8125rem]" onClick={onToggle} aria-expanded={open}>
          <span aria-hidden className="shrink-0">
            {builtin ? BUILTIN_ICON[f.key] : (FIELD_PRESETS.find((p) => p.label === f.label)?.icon ?? MODE_ICON[f.mode])}
          </span>
          <span className="shrink-0 font-semibold">{f.label}</span>
          <span className="flex min-w-0 items-center text-ink-2">{summary}</span>
        </button>
        {fmt &&
          (f.mode === 'num' ? (
            <span className="h-6 shrink-0 rounded-full border border-plan/40 px-2 text-[0.6875rem] leading-[22px] font-semibold text-plan" title="Le n° d’ordre est toujours dans le N°">
              🔒 N°
            </span>
          ) : (
            <button
              type="button"
              disabled={readOnly}
              className={cx('h-6 shrink-0 rounded-full border px-2 text-[0.6875rem] font-semibold', f.inRef ? 'border-plan bg-plan text-sheet' : 'border-line text-ink-3 line-through')}
              title={f.inRef ? 'Inclus dans le N° : un clic l’en retire' : 'Hors du N° : un clic l’y ajoute'}
              aria-pressed={f.inRef}
              onClick={() => onField({ inRef: !f.inRef })}
            >
              {f.inRef ? '✓ N°' : 'N°'}
            </button>
          ))}
        <button type="button" className="grid size-7 shrink-0 place-items-center rounded-full text-ink-3 hover:bg-paper" aria-label={open ? 'Replier' : 'Régler'} onClick={onToggle}>
          <ChevronDown size={14} className={cx('transition-transform', open && 'rotate-180')} />
        </button>
      </div>
      {open && (
        <div className="grid gap-2 border-t border-line-2 px-2.5 pt-2 pb-2.5 text-[0.75rem] text-ink-3">
          {!readOnly && (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
              <TextInput label="Nom" value={f.label} max={24} onCommit={(label) => onField({ label: label || f.label })} />
              {!builtin && (
                <Segmented
                  size="sm"
                  label="Sorte de champ"
                  value={f.mode}
                  onChange={(mode) => onField(mode === 'fixed' ? { mode, value: f.value ?? '' } : { mode, codes: f.codes ?? [] })}
                  options={[
                    { value: 'fixed', label: '📌 Fixe' },
                    { value: 'list', label: '📋 Liste' },
                  ]}
                />
              )}
              <span className="ml-auto inline-flex items-center gap-0.5">
                <button type="button" className="grid size-7 place-items-center rounded-full hover:bg-paper hover:text-ink" aria-label={`Monter ${f.label}`} title="Monter" onClick={() => onMove(-1)}>
                  <ChevronUp size={14} />
                </button>
                <button
                  type="button"
                  className="grid size-7 place-items-center rounded-full hover:bg-paper hover:text-ink"
                  aria-label={`Descendre ${f.label}`}
                  title="Descendre"
                  onClick={() => onMove(1)}
                >
                  <ChevronDown size={14} />
                </button>
                {!builtin && (
                  <button
                    type="button"
                    className="grid size-7 place-items-center rounded-full text-bad hover:bg-bad/10"
                    aria-label={`Supprimer le champ ${f.label}`}
                    title="Supprimer le champ"
                    onClick={onRemove}
                  >
                    <Trash2 size={13} />
                  </button>
                )}
              </span>
            </div>
          )}
          {f.mode === 'fixed' &&
            (readOnly ? (
              <span>
                Valeur : <b className="text-ink">{f.value || '—'}</b>
              </span>
            ) : (
              <CodeInput label="Valeur pour tous les documents" value={f.value ?? ''} max={16} placeholder="75NPAR2" autoFocus={fresh} onCommit={(value) => onField({ value })} />
            ))}
          {f.mode === 'company' && <span>Le trigramme de chaque entreprise (colonne Émetteur de sa fiche).</span>}
          {f.mode === 'indice' && (
            <span>
              L’indice de chaque document, repris de la colonne Indice (A, B, C…). Tant qu’il est vide : {fmt?.joker ? <b className="text-ink">{fmt.joker}</b> : 'rien'}. Un nouvel indice garde le même N° : seul ce morceau
              change.
            </span>
          )}
          {f.mode === 'num' && (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
              <span className="inline-flex items-center gap-1">
                Chiffres
                <Segmented
                  size="sm"
                  label="Chiffres du n° d’ordre"
                  value={String(fmt?.digits ?? 3)}
                  onChange={(d) => onFmt({ digits: Number(d) })}
                  options={['2', '3', '4'].map((v) => ({ value: v, label: '0'.repeat(Number(v) - 1) + '1' }))}
                />
              </span>
              <span className="inline-flex items-center gap-1">
                Compteur
                <Segmented
                  size="sm"
                  label="Compteur"
                  value={fmt?.count ?? 'combo'}
                  onChange={(count) => onFmt({ count })}
                  options={[
                    { value: 'combo', label: '🔁 par combinaison' },
                    { value: 'sheet', label: '➡️ continu' },
                  ]}
                />
                <InfoTip>Par combinaison : 001 repart pour chaque suite de codes (PLA-R1-001, PLA-R2-001). Continu : 001, 002, 003… sur tout le CPRD de l’entreprise.</InfoTip>
              </span>
            </div>
          )}
          {f.mode === 'list' && (
            <CodeChips
              items={list}
              onChange={onCodes}
              readOnly={readOnly}
              suggestions={suggestions}
              placeholder={PLACEHOLDER[f.key] ?? '001, 002, ou 001-005'}
              usage={usage}
              hint={`Proposés dans la colonne ${f.label} de chaque document. Sans code, la colonne reste libre. Plusieurs codes d’un coup, séparés par des virgules ; une plage se déroule (R0-R9, L01-L12). Le premier mot est le code, la suite son libellé.`}
            />
          )}
        </div>
      )}
    </li>
  )
}

/** Codes d'un champ « liste » : pastilles (× pour retirer, annulable), propositions, « ＋ » pour en saisir plusieurs */
function CodeChips({
  items,
  onChange,
  readOnly,
  suggestions,
  placeholder,
  usage,
  hint,
}: {
  items: CprdCode[]
  onChange: (next: CprdCode[]) => void
  readOnly?: boolean
  suggestions: CprdCode[]
  placeholder: string
  usage?: (code: string) => number
  hint: string
}) {
  const [adding, setAdding] = useState(false)
  const [text, setText] = useState('')
  const [removed, setRemoved] = useState<{ code: CprdCode; at: number; used: number } | null>(null)
  const input = useRef<HTMLInputElement>(null)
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
    if (parsed.length) onChange(mergeCodes(items, parsed))
    setText('')
  }
  const remove = (c: CprdCode) => {
    onChange(items.filter((x) => x.code !== c.code))
    setRemoved({ code: c, at: items.findIndex((x) => x.code === c.code), used: usage?.(c.code) ?? 0 })
  }
  const restore = () => {
    if (removed && !items.some((x) => x.code === removed.code.code)) onChange([...items.slice(0, removed.at), removed.code, ...items.slice(removed.at)])
    setRemoved(null)
  }
  return (
    <div className="grid gap-1">
      <ul className="flex flex-wrap items-center gap-1">
        {items.map((c) => (
          <li key={c.code} className={`${chip} border border-line-2 bg-sheet pl-2 text-ink ${readOnly ? 'pr-2' : 'pr-0.5'}`} title={c.label || c.code}>
            <span className="font-bold tracking-[0.02em]">{c.code}</span>
            {c.label && <span className="max-w-[9rem] truncate text-ink-3">{c.label}</span>}
            {!readOnly && (
              <button type="button" aria-label={`Retirer ${c.code}`} className="grid size-6 place-items-center rounded-full text-ink-3 hover:bg-paper hover:text-bad" onClick={() => remove(c)}>
                <X size={12} />
              </button>
            )}
          </li>
        ))}
        {readOnly && !items.length && <li>Aucun code : saisie libre.</li>}
        {!readOnly && !adding && (
          <>
            {suggestions.slice(0, 8).map((s) => (
              <li key={`+${s.code}`}>
                <button
                  type="button"
                  className={`${chip} border border-dashed border-line px-2 text-ink-2 hover:border-plan hover:text-plan`}
                  title={s.label ? `Ajouter ${s.code} : ${s.label}` : `Ajouter ${s.code}`}
                  onClick={() => onChange(mergeCodes(items, [s]))}
                >
                  <Plus size={11} /> {s.code}
                </button>
              </li>
            ))}
            {suggestions.length > 1 && (
              <li>
                <button type="button" className="h-7 px-1 font-semibold text-plan hover:underline" onClick={() => onChange(mergeCodes(items, suggestions))}>
                  Tout ajouter
                </button>
              </li>
            )}
          </>
        )}
        {!readOnly && (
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
                  placeholder={placeholder}
                  value={text}
                  enterKeyHint="done"
                  aria-label="Ajouter des codes"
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
                aria-label="Ajouter des codes"
                title="Ajouter des codes"
                onClick={() => setAdding(true)}
              >
                <Plus size={14} />
              </button>
            )}
          </li>
        )}
        <li>
          <InfoTip>{hint}</InfoTip>
        </li>
      </ul>
      {removed && (
        <p role="status" className="flex flex-wrap items-center gap-x-1.5">
          <span>
            {removed.code.code} retiré
            {removed.used > 0 ? ` · ${removed.used} document${removed.used > 1 ? 's le portent' : ' le porte'} encore` : ''}
          </span>
          <button type="button" className="font-semibold text-plan hover:underline" onClick={restore}>
            Annuler
          </button>
        </p>
      )}
    </div>
  )
}

/** Petit champ en capitales, enregistré à la sortie du champ (pas à chaque lettre) */
function CodeInput({
  label,
  title,
  value,
  max,
  placeholder,
  autoFocus,
  onCommit,
}: {
  label: string
  title?: string
  value: string
  max: number
  placeholder: string
  autoFocus?: boolean
  onCommit: (v: string) => void
}) {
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
      <input
        className={cx('field h-7 rounded-[6px] px-1.5 py-0 text-[0.8125rem] font-semibold uppercase', max > 4 ? 'w-24' : 'w-12')}
        value={text}
        maxLength={max}
        placeholder={placeholder}
        autoFocus={autoFocus}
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

/** Nom d'un champ, enregistré à la sortie du champ */
function TextInput({ label, value, max, onCommit }: { label: string; value: string; max: number; onCommit: (v: string) => void }) {
  const [text, setText] = useState(value)
  useEffect(() => setText(value), [value])
  const commit = () => {
    const v = text.replace(/\s+/g, ' ').trim().slice(0, max)
    if (v && v !== value) onCommit(v)
    else setText(value)
  }
  return (
    <label className="inline-flex items-center gap-1">
      {label}
      <input
        className="field h-7 w-28 rounded-[6px] px-1.5 py-0 text-[0.8125rem] font-semibold"
        value={text}
        maxLength={max}
        onChange={(e) => setText(e.target.value)}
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
