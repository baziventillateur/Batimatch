import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { Link } from 'react-router-dom'
import { Sparkles, FileUp,
  ClipboardPaste,
  FileSpreadsheet,
  Heading,
  ListOrdered,
  MoreVertical,
  Plus,
  Repeat,
  Trash2,
} from 'lucide-react'
import { api, errorMessage } from '../data'
import { LotUndoRedo, SaveIndicator, useC } from './ConsultationLayout'
import { newItem, useStore } from '../store'
import { linesOf, NO_PRICE_LABEL, noPriceOf } from '../lib/calc'
import { UNITS, auditDpgfImport, guessDpgfColumns, rowsToItems, splitClipboard, type ColumnRole, type ImportCheck } from '../lib/parse'
import { exportBlankDpgf } from '../lib/io'
import { ProPaywall } from '../components/ProPaywall'
import { fmtEur } from '../lib/format'
import type { ChapterLevel, DpgfItem } from '../lib/types'
import { CHAPTER_STYLE, levelBefore, levelFromRef, renumber } from '../lib/chapters'
import { DossierStrip } from '../components/DossierStrip'
import { AnimatedNumber, Button, Descriptif, Dialog, EmptyState, Menu, MenuItem, NumberInput, Progress, Segmented, Toggle, cx } from '../components/ui'
import { ask } from '../components/confirm'
import { blockIds, insertAt, moveInto, nudge, restoreOrder } from '../lib/dpgfMove'
import { DpgfDragArea, DropLine, MoveToast, RowHandle, SelectionBar, useRowSelection } from './DpgfDrag'
import { NoPricePill } from '../components/NoPricePill'

/** Propose le numéro suivant : « 2.3 » → « 2.4 », « PSE 1 » → « PSE 2 » */
function nextRef(prev: string | undefined): string {
  if (!prev) return ''
  const m = prev.match(/^(.*?)(\d+)$/)
  if (!m) return ''
  return m[1] + (Number(m[2]) + 1)
}

export default function DpgfTab() {
  const c = useC()
  const updateItem = useStore((s) => s.updateItem)
  const removeItem = useStore((s) => s.removeItem)
  const importItems = useStore((s) => s.importItems)
  const insertItems = useStore((s) => s.insertItems)
  const setItems = useStore((s) => s.setItems)
  const updateConsultation = useStore((s) => s.updateConsultation)
  const [pasting, setPasting] = useState(false)
  // Lignes extraites d'un fichier par l'IA, à relire dans le dialogue de collage
  const [aiText, setAiText] = useState<string | null>(null)
  // Ce que le serveur sait de la lecture : complète ou non, total général écrit sur le document
  const [aiMeta, setAiMeta] = useState<AiMeta | null>(null)
  const [aiOpen, setAiOpen] = useState(false)
  const closePaste = () => (setPasting(false), setAiText(null), setAiMeta(null))
  const aiDialog = (
    <AiImportDialog
      open={aiOpen}
      lotId={c.id}
      onClose={() => setAiOpen(false)}
      onRows={(text, meta) => {
        setAiOpen(false)
        setAiText(text)
        setAiMeta(meta)
        setPasting(true)
      }}
    />
  )
  const [focusId, setFocusId] = useState<string | null>(null)
  const [addedId, setAddedId] = useState<string | null>(null)
  // Sélection de plusieurs lignes, déplacement par glisser-déposer ou Monter / Descendre, annulable
  const sel = useRowSelection(c.items)
  // Annulation : on remet l'ordre d'avant la série de déplacements (les textes corrigés entre-temps restent)
  const [moved, setMoved] = useState<{ text: string; order: string[]; at: number } | null>(null)
  useEffect(() => {
    if (!moved) return
    const t = window.setTimeout(() => setMoved(null), 7000)
    return () => window.clearTimeout(t)
  }, [moved])
  const applyMove = (next: DpgfItem[], ids: Set<string>, dest?: string) => {
    if (next === c.items) return
    const n = ids.size
    const text = `${n} ligne${n > 1 ? 's' : ''} déplacée${n > 1 ? 's' : ''}${dest ? ` dans ${dest}` : ''}`
    setMoved((m) => ({ text, order: m?.order ?? c.items.map((x) => x.id), at: Date.now() }))
    setItems(c.id, next)
  }
  const undoMove = () => {
    if (!moved) return
    setItems(c.id, restoreOrder(c.items, moved.order))
    setMoved(null)
  }
  const selLines = c.items.filter((x) => sel.selected.has(x.id) && x.kind === 'line')
  const markSelected = () => {
    const back = selLines.every((x) => noPriceOf(x))
    for (const x of selLines) updateItem(c.id, x.id, back ? { unit: 'u' } : { unit: 'SO', qty: null })
  }
  const removeSelected = async () => {
    const ids = [...sel.selected]
    const priced = ids.filter((id) => pricedIds.has(id)).length
    const n = ids.length
    const msg = `Supprimer ${n > 1 ? `ces ${n} lignes` : 'cette ligne'} ?${priced ? ` ${priced > 1 ? `${priced} contiennent` : 'Une contient'} des prix saisis dans les offres.` : ''}`
    if (!(await ask(msg))) return
    for (const id of ids) removeItem(c.id, id)
    sel.clear()
    setMoved(null)
  }
  const listRef = useRef<HTMLDivElement>(null)

  const lineCount = useMemo(() => linesOf(c.items).length, [c.items])
  const pseCount = useMemo(() => c.items.filter((i) => i.kind === 'line' && i.scope === 'option').length, [c.items])
  const noPriceCount = useMemo(() => c.items.filter((i) => noPriceOf(i)).length, [c.items])
  const pricedIds = useMemo(() => new Set(c.offers.flatMap((o) => Object.keys(o.prices))), [c.offers])

  /** Budget estimé : somme qty × prix unitaire budget, lignes chiffrées uniquement. Jamais envoyé aux entreprises. */
  const budgetTotal = useMemo(() => {
    let total = 0
    let priced = 0
    for (const { item } of linesOf(c.items)) {
      const pu = c.budgetPrices[item.id]
      if (pu == null || item.qty == null) continue
      total += pu * item.qty
      priced++
    }
    return { total, priced }
  }, [c.items, c.budgetPrices])

  const setBudgetPrice = (itemId: string, v: number | null) => {
    const next = { ...c.budgetPrices }
    if (v == null) delete next[itemId]
    else next[itemId] = v
    updateConsultation(c.id, { budgetPrices: next })
  }

  useEffect(() => {
    if (!focusId) return
    const el = listRef.current?.querySelector<HTMLInputElement>(`[data-label="${focusId}"]`)
    el?.focus()
    setFocusId(null)
  }, [focusId, c.items])

  const add = (kind: DpgfItem['kind'], afterId?: string, levelOverride?: ChapterLevel) => {
    const after = afterId ? c.items.find((i) => i.id === afterId) : c.items[c.items.length - 1]
    const lastLine = [...c.items.slice(0, after ? c.items.indexOf(after) + 1 : c.items.length)].reverse().find((i) => i.kind === 'line')
    const at = after ? c.items.indexOf(after) : c.items.length - 1
    const level = kind === 'chapter' ? (levelOverride ?? levelBefore(c.items, at)) : undefined
    const it = newItem({
      kind,
      unit: kind === 'chapter' ? '' : (lastLine?.unit ?? 'u'),
      scope: after?.kind === 'line' ? after.scope : 'base',
      ref: kind === 'chapter' ? '' : after?.kind === 'chapter' ? (after.ref ? `${after.ref}.1` : '') : nextRef(lastLine?.ref),
      ...(level && level > 1 ? { level } : {}),
    })
    // Numéro d'un nouveau chapitre : celui qu'il aurait après renumérotation, selon son niveau
    if (kind === 'chapter') {
      const next = [...c.items.slice(0, at + 1), it, ...c.items.slice(at + 1)]
      it.ref = renumber(next)[at + 1].ref
    }
    insertItems(c.id, [it], after?.id ?? null)
    setFocusId(it.id)
    setAddedId(it.id)
  }

  /** Ligne → chapitre : niveau d'après son numéro (2.3.5 → 3), sinon celui du chapitre précédent ; annonce les lignes qu'il va englober */
  const toChapter = async (it: DpgfItem, idx: number) => {
    const level = (/^\d+(\.\d+)*\.?$/.test(it.ref.trim()) ? levelFromRef(it.ref) : levelBefore(c.items, idx - 1)) as ChapterLevel
    const next = c.items.map((x) => (x.id === it.id ? { ...x, kind: 'chapter' as const, unit: '', qty: null, scope: 'base' as const, level } : x))
    const caught = blockIds(next, it.id).slice(1).map((id) => next.find((x) => x.id === id)!).filter((x) => x.kind === 'line')
    if (caught.length) {
      const names = caught.slice(0, 3).map((x) => x.ref || x.label).join(', ') + (caught.length > 3 ? ` +${caught.length - 3}` : '')
      if (!(await ask(`Ce titre englobera ${caught.length} ligne${caught.length > 1 ? 's' : ''} (${names}) : leur sous-total passera sous ce chapitre. Pour une ligne sans prix, préférez « Sans objet (SO) ». Continuer ?`))) return
    }
    updateItem(c.id, it.id, { kind: 'chapter', unit: '', qty: null, scope: 'base', level })
  }

  const remove = async (it: DpgfItem) => {
    if (pricedIds.has(it.id) && !(await ask('Supprimer cette ligne ? Elle contient des prix saisis dans les offres.'))) return
    removeItem(c.id, it.id)
  }

  /** Entrée : passe à la ligne suivante, ou en crée une à la fin */
  const onEnter = (e: KeyboardEvent<HTMLInputElement>, idx: number, col: string) => {
    if (e.key !== 'Enter') return
    e.preventDefault()
    // Saute les chapitres et les lignes sans prix (pas de case quantité ou budget)
    for (let k = idx + 1; k < c.items.length; k++) {
      const next = listRef.current?.querySelector<HTMLInputElement>(`[data-cell="${k}-${col}"]`)
      if (next) return next.focus()
    }
    add('line')
  }

  if (c.items.length === 0) {
    return (
      <>
        <DossierStrip projectId={c.projectId} lotId={c.id} />
        <EmptyState
          title="Saisissez le DPGF"
          action={
            <>
              <Button variant="primary" icon={<ClipboardPaste size={17} />} onClick={() => setPasting(true)}>
                Coller depuis Excel
              </Button>
              <Button icon={<Sparkles size={17} />} onClick={() => setAiOpen(true)}>
                Importer un PDF ou un Excel <BetaBadge />
              </Button>
              <Button icon={<Heading size={17} />} onClick={() => add('chapter')}>
                Commencer par un chapitre
              </Button>
              <Button icon={<Plus size={17} />} onClick={() => add('line')}>
                Ajouter une ligne
              </Button>
            </>
          }
        >
          Copiez les colonnes N°, désignation, unité et quantité de votre DPGF Excel, puis collez-les : Batimatch reconnaît les
          colonnes et crée les chapitres. Ou déposez le fichier (PDF ou Excel) : l’IA en extrait les lignes, vous les relisez avant d’importer.
        </EmptyState>
        <PasteDpgfDialog open={pasting} onClose={closePaste} initialText={aiText} aiMeta={aiMeta} hasItems={false} onImport={(items, _replace, prices) => importItems(c.id, items, true, prices)} />
        {aiDialog}
      </>
    )
  }

  return (
    <div className="flex flex-col gap-3 sm:gap-4">
      <DossierStrip projectId={c.projectId} lotId={c.id} />
      <div className="no-print flex flex-wrap items-center justify-between gap-2">
        <p className="text-[0.875rem] text-ink-2">
          <span className="num font-semibold text-ink">{lineCount}</span> ligne{lineCount > 1 ? 's' : ''}
          {pseCount > 0 && (
            <>
              , dont <span className="num font-semibold text-ink">{pseCount}</span> PSE
            </>
          )}
          {noPriceCount > 0 && (
            <span title="Lignes SO, PM ou « compris » : rien à chiffrer pour les entreprises">
              {' '}
              · <span className="num font-semibold text-ink">{noPriceCount}</span> ∅ sans prix
            </span>
          )}
          {!c.locked && (
            <span className="ml-1 inline-flex items-center gap-1 align-middle">
              <span aria-hidden>·</span>
              <SaveIndicator always />
              <LotUndoRedo />
            </span>
          )}
        </p>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" icon={<ClipboardPaste size={15} />} onClick={() => setPasting(true)}>
            Coller depuis Excel
          </Button>
          <Button size="sm" icon={<Sparkles size={15} />} onClick={() => setAiOpen(true)}>
            Importer un fichier <BetaBadge />
          </Button>
          <Button size="sm" icon={<ListOrdered size={15} />} onClick={() => setItems(c.id, renumber(c.items))}>
            Renuméroter
          </Button>
          <Button size="sm" icon={<FileSpreadsheet size={15} />} onClick={() => exportBlankDpgf(c)}>
            DPGF vierge (CSV)
          </Button>
        </div>
      </div>

      <div ref={listRef} className={cx('panel', sel.selected.size > 0 && 'mb-16')}>
        <div className="relative hidden grid-cols-[4.5rem_minmax(0,1fr)_5.5rem_6.5rem_11rem_8rem_2.5rem] gap-2 border-b border-line bg-paper/70 py-2 pr-3 pl-7 text-[0.8125rem] text-ink-3 md:grid">
          <span className="absolute top-1/2 left-1.5 -translate-y-1/2 cursor-help text-[0.75rem]" title="⠿ à gauche de chaque ligne : appui = sélectionner (Maj : plage), glisser = déplacer. Un chapitre part avec ses lignes.">
            ⓘ
          </span>
          <span className="pl-2">N°</span>
          <span className="pl-2">Désignation</span>
          <span className="pl-2">Unité</span>
          <span className="pr-2 text-right">Quantité</span>
          <span className="pr-2" title="Visible de vous seul">PU budget HT</span>
          <span className="pl-1">Type</span>
          <span />
        </div>
        <datalist id="units">
          {UNITS.map((u) => (
            <option key={u} value={u} />
          ))}
        </datalist>
        <DpgfDragArea items={c.items} selected={sel.selected} onDrop={(ids, slot, dest) => applyMove(insertAt(c.items, ids, slot), ids, dest)}>
          {({ moving, drop }) => (
            <ul>
              {c.items.map((it, idx) => (
                <li
                  key={it.id}
                  data-row={it.id}
                  className={cx(
                    'group relative grid grid-cols-[3.5rem_minmax(0,1fr)_2rem] items-center gap-x-1.5 gap-y-0 border-b border-line-2 py-1 pr-1.5 pl-6 last:border-0 md:gap-x-2 md:grid-cols-[4.5rem_minmax(0,1fr)_5.5rem_6.5rem_11rem_8rem_2.5rem] md:pr-3 md:pl-7',
                    it.kind === 'chapter' && CHAPTER_STYLE[it.level ?? 1].row,
                    sel.selected.has(it.id) && 'bg-plan-soft/80 shadow-[inset_3px_0_0_var(--color-plan)]',
                    moving?.has(it.id) && 'opacity-40',
                    it.id === addedId && 'anim-pop',
                  )}
                >
                  <RowHandle
                    item={it}
                    selected={sel.selected.has(it.id)}
                    selecting={sel.selected.size > 0}
                    onToggle={(range) => sel.toggle(it.id, range)}
                    onNudge={(dir) => {
                      const ids = sel.selected.has(it.id) ? sel.selected : new Set(blockIds(c.items, it.id))
                      applyMove(nudge(c.items, ids, dir), ids)
                    }}
                    onDelete={removeSelected}
                  />
                  {drop?.id === it.id && <DropLine pos={drop.pos} dest={drop.dest} />}
                  <input
                    aria-label="Numéro"
                    className={cx('field-bare num text-ink-2', it.kind === 'chapter' && 'font-semibold text-ink')}
                    value={it.ref}
                    onChange={(e) => updateItem(c.id, it.id, { ref: e.target.value })}
                  />
                  <input
                    aria-label={it.kind === 'chapter' ? 'Titre du chapitre' : 'Désignation'}
                    data-label={it.id}
                    data-cell={`${idx}-label`}
                    className={cx('field-bare min-w-0', it.kind === 'chapter' && `${CHAPTER_STYLE[it.level ?? 1].title} ${CHAPTER_STYLE[it.level ?? 1].indent} md:col-span-4`)}
                    placeholder={it.kind === 'chapter' ? ((it.level ?? 1) === 1 ? 'Titre du chapitre' : 'Titre du sous-chapitre') : 'Désignation de l’ouvrage'}
                    value={it.label}
                    onChange={(e) => updateItem(c.id, it.id, { label: e.target.value })}
                    onKeyDown={(e) => onEnter(e, idx, 'label')}
                  />
                  {it.kind === 'chapter' && (
                    <div className="col-span-2 col-start-2 row-start-2 flex items-center gap-1.5 pb-1 md:col-span-1 md:col-start-auto md:row-start-auto md:pb-0" title="Niveau du chapitre">
                      <span className="text-[0.75rem] text-ink-3">Niveau</span>
                      <Segmented<'1' | '2' | '3'>
                        size="sm"
                        label="Niveau du chapitre"
                        value={String(it.level ?? 1) as '1' | '2' | '3'}
                        onChange={(v) => updateItem(c.id, it.id, { level: Number(v) as ChapterLevel })}
                        options={[
                          { value: '1', label: '1' },
                          { value: '2', label: '2' },
                          { value: '3', label: '3' },
                        ]}
                      />
                    </div>
                  )}
                  {it.kind === 'line' && (
                    <Descriptif
                      className="col-span-2 col-start-2 row-start-2 md:col-start-2 md:col-end-7 md:row-start-2"
                      label={`Descriptif, ${it.ref} ${it.label}`}
                      value={it.description ?? ''}
                      onChange={(description) => updateItem(c.id, it.id, { description })}
                    />
                  )}
                  {it.kind === 'line' && (
                    <div className="col-span-full row-start-3 flex items-center gap-1.5 md:contents">
                      <input
                        aria-label="Unité"
                        list="units"
                        className={cx('field-bare w-14 min-w-0 text-ink-2 md:w-full md:text-ink', noPriceOf(it) && 'text-ink-3 md:text-ink-3')}
                        title={noPriceOf(it) ? `Unité « ${it.unit} » : ${NO_PRICE_LABEL[noPriceOf(it)!].toLowerCase()}, rien à chiffrer` : undefined}
                        value={it.unit}
                        onChange={(e) => updateItem(c.id, it.id, { unit: e.target.value })}
                      />
                      {noPriceOf(it) ? (
                        // Ligne sans prix : une pastille à la place de Quantité / PU budget / Type, comme dans la saisie des offres
                        <span className="min-w-0 md:col-span-3">
                          <NoPricePill item={it} />
                        </span>
                      ) : (
                        <>
                          <NumberInput
                            bare
                            aria-label="Quantité"
                            data-cell={`${idx}-qty`}
                            className={cx('w-16 shrink-0 text-right md:w-full', it.qty == null && 'bg-warn-soft/60')}
                            placeholder="Qté"
                            value={it.qty}
                            onCommit={(v) => updateItem(c.id, it.id, { qty: v })}
                            onKeyDown={(e) => onEnter(e, idx, 'qty')}
                          />
                          <div className="flex min-w-0 shrink-0 items-center gap-1.5 md:w-full" title="Visible de vous seul, jamais par les entreprises">
                            <NumberInput
                              bare
                              aria-label="Prix unitaire budget"
                              data-cell={`${idx}-pu`}
                              className="w-[4.75rem] shrink-0 text-right text-budget md:w-24"
                              placeholder="PU budget"
                              value={c.budgetPrices[it.id] ?? null}
                              onCommit={(v) => setBudgetPrice(it.id, v)}
                              onKeyDown={(e) => onEnter(e, idx, 'pu')}
                            />
                            {c.budgetPrices[it.id] != null && it.qty != null && (
                              <span className="num hidden truncate text-[0.8125rem] text-ink-3 md:inline">= {fmtEur(c.budgetPrices[it.id] * it.qty)}</span>
                            )}
                          </div>
                          <div className="ml-auto shrink-0 md:ml-0">
                            <Segmented
                              size="sm"
                              label="Type de ligne"
                              value={it.scope}
                              onChange={(scope) => updateItem(c.id, it.id, { scope })}
                              options={[
                                { value: 'base', label: 'Base' },
                                { value: 'option', label: 'PSE' },
                              ]}
                            />
                          </div>
                        </>
                      )}
                    </div>
                  )}
                  <div className="col-start-3 row-start-1 justify-self-end md:col-start-auto md:row-start-auto">
                    <Menu label="Actions sur la ligne" icon={<MoreVertical size={17} />}>
                      {(close) => (
                        <>
                          <MenuItem icon={<Plus />} onClick={() => (close(), add('line', it.id))}>
                            Insérer une ligne dessous
                          </MenuItem>
                          <MenuItem icon={<Heading />} onClick={() => (close(), add('chapter', it.id))}>
                            Insérer un chapitre dessous
                          </MenuItem>
                          {it.kind === 'chapter' && (it.level ?? 1) < 3 && (
                            <MenuItem icon={<Heading />} onClick={() => (close(), add('chapter', it.id, ((it.level ?? 1) + 1) as ChapterLevel))}>
                              Insérer un sous-chapitre dessous
                            </MenuItem>
                          )}
                          {it.kind === 'line' &&
                            (noPriceOf(it) ? (
                              <MenuItem icon={<span className="text-[0.875rem]">↩</span>} onClick={() => (close(), updateItem(c.id, it.id, { unit: 'u' }))}>
                                Remettre à chiffrer
                              </MenuItem>
                            ) : (
                              <>
                                <MenuItem icon={<span className="text-[0.875rem]">∅</span>} onClick={() => (close(), updateItem(c.id, it.id, { unit: 'SO', qty: null }))}>
                                  Sans objet (SO)
                                </MenuItem>
                                <MenuItem icon={<span className="text-[0.875rem]">📝</span>} onClick={() => (close(), updateItem(c.id, it.id, { unit: 'PM', qty: null }))}>
                                  Pour mémoire (PM)
                                </MenuItem>
                                <MenuItem icon={<span className="text-[0.875rem]">✓</span>} onClick={() => (close(), updateItem(c.id, it.id, { unit: 'compris', qty: null }))}>
                                  Compris dans une autre ligne
                                </MenuItem>
                              </>
                            ))}
                          <MenuItem
                            icon={<Repeat />}
                            onClick={() => {
                              close()
                              if (it.kind === 'chapter') updateItem(c.id, it.id, { kind: 'line', unit: 'u', level: undefined })
                              else toChapter(it, idx)
                            }}
                          >
                            {it.kind === 'chapter' ? 'Transformer en ligne' : 'Transformer en chapitre'}
                          </MenuItem>
                          <MenuItem icon={<Trash2 />} danger onClick={() => (close(), remove(it))}>
                            Supprimer
                          </MenuItem>
                        </>
                      )}
                    </Menu>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </DpgfDragArea>
        <div className="no-print flex flex-wrap gap-2 border-t border-line bg-paper/50 px-3 py-2.5">
          <Button size="sm" variant="ghost" icon={<Plus size={15} />} onClick={() => add('line')}>
            Ligne
          </Button>
          <Button size="sm" variant="ghost" icon={<Heading size={15} />} onClick={() => add('chapter')}>
            Chapitre
          </Button>
          <span className="ml-auto hidden self-center text-[0.7812rem] text-ink-3 sm:block">Entrée : ligne suivante</span>
        </div>
      </div>

      {budgetTotal.priced > 0 && (
        <div className="no-print flex flex-wrap items-baseline justify-between gap-2 rounded-md border border-line bg-paper/50 px-4 py-3">
          <p className="text-[0.875rem] text-ink-2">
            Budget estimé HT <span className="text-ink-3">(visible de vous seul, {budgetTotal.priced} ligne{budgetTotal.priced > 1 ? 's' : ''} chiffrée{budgetTotal.priced > 1 ? 's' : ''})</span>
          </p>
          <span className="num text-[1.125rem] font-semibold text-budget">
            <AnimatedNumber value={budgetTotal.total} format={fmtEur} duration={450} />
          </span>
        </div>
      )}

      {lineCount > 0 && (
        <div className="no-print flex flex-wrap items-center justify-between gap-3 rounded-md border border-plan/25 bg-plan-soft/60 px-4 py-3">
          <p className="text-[0.9062rem]">
            {c.offers.length
              ? 'Le DPGF est à jour dans toutes les offres.'
              : 'DPGF prêt ? Envoyez-le aux entreprises, puis saisissez leurs prix.'}
          </p>
          <Link to="../offres" relative="path" className="inline-flex h-9 items-center rounded-[5px] bg-plan px-3.5 font-medium text-sheet hover:bg-plan-dark">
            {c.offers.length ? 'Voir les offres' : 'Saisir les offres'}
          </Link>
        </div>
      )}

      <PasteDpgfDialog
        open={pasting}
        onClose={closePaste}
        initialText={aiText}
        aiMeta={aiMeta}
        hasItems={c.items.length > 0}
        canReplace={c.offers.length === 0}
        onImport={(items, replace, prices) => importItems(c.id, items, replace, prices)}
      />
      {aiDialog}
      {sel.selected.size > 0 && (
        <SelectionBar
          count={sel.selected.size}
          chapters={c.items.filter((x) => x.kind === 'chapter' && !sel.selected.has(x.id))}
          canMark={selLines.length > 0}
          noPriceAll={selLines.length > 0 && selLines.every((x) => noPriceOf(x))}
          undo={moved ? { text: moved.text, run: undoMove } : null}
          onUp={() => applyMove(nudge(c.items, sel.selected, -1), sel.selected)}
          onDown={() => applyMove(nudge(c.items, sel.selected, 1), sel.selected)}
          onMoveInto={(id) => {
            const ch = c.items.find((x) => x.id === id)
            applyMove(moveInto(c.items, sel.selected, id), sel.selected, ch ? [ch.ref, ch.label].filter(Boolean).join(' ') : undefined)
          }}
          onMark={markSelected}
          onDelete={removeSelected}
          onClear={sel.clear}
        />
      )}
      {moved && sel.selected.size === 0 && <MoveToast text={moved.text} onUndo={undoMove} />}
    </div>
  )
}

const ROLE_LABEL: Record<ColumnRole, string> = { ref: 'N°', label: 'Désignation', desc: 'Descriptif', unit: 'Unité', qty: 'Quantité', pu: 'PU budget', ignore: 'Ignorer' }

/** Colonnes renvoyées par l'import IA : N°, désignation, unité, quantité, PU budget. */
const AI_ROLES: ColumnRole[] = ['ref', 'label', 'unit', 'qty', 'pu']

function PasteDpgfDialog({
  open,
  onClose,
  onImport,
  hasItems,
  canReplace = true,
  initialText,
  aiMeta,
}: {
  /** Tableau déjà extrait (import par IA) : il remplit la zone de collage, à relire */
  initialText?: string | null
  aiMeta?: AiMeta | null
  open: boolean
  onClose: () => void
  onImport: (items: DpgfItem[], replace: boolean, prices: Record<string, number>) => void
  hasItems: boolean
  canReplace?: boolean
}) {
  const [text, setText] = useState('')
  const fromAi = !!initialText
  useEffect(() => {
    if (open && initialText) setText(initialText)
  }, [open, initialText])
  const [roles, setRoles] = useState<ColumnRole[] | null>(null)
  const [chapters, setChapters] = useState(true)
  const [mode, setMode] = useState<'append' | 'replace'>('append')
  const rows = useMemo(() => splitClipboard(text), [text])
  const guessed = useMemo(() => guessDpgfColumns(rows), [rows])
  const activeRoles = roles && roles.length === guessed.length ? roles : fromAi && guessed.length === AI_ROLES.length ? AI_ROLES : guessed
  const parsed = useMemo(() => {
    const prices: Record<string, number> = {}
    const items = rowsToItems(rows, activeRoles, chapters, prices)
    return { items, prices }
  }, [rows, activeRoles, chapters])
  const { items } = parsed
  const width = activeRoles.length
  // Contrôle automatique de l'extraction IA, recalculé si l'acheteur corrige le texte ou les colonnes
  const checks = useMemo(
    () => (fromAi ? auditDpgfImport(rows, activeRoles, { chaptersFromEmpty: chapters, truncated: aiMeta?.truncated, docTotal: aiMeta?.docTotal }) : []),
    [fromAi, rows, activeRoles, chapters, aiMeta],
  )

  const close = () => {
    setText('')
    setRoles(null)
    onClose()
  }

  return (
    <Dialog
      open={open}
      onClose={close}
      title={fromAi ? 'Relire le DPGF extrait par l’IA' : 'Coller le DPGF depuis Excel'}
      wide
      footer={
        <>
          <Button variant="ghost" onClick={close}>
            Annuler
          </Button>
          <Button
            variant="primary"
            disabled={!items.length}
            onClick={() => {
              onImport(items, mode === 'replace', parsed.prices)
              close()
            }}
          >
            Importer {items.length || ''} ligne{items.length > 1 ? 's' : ''}
          </Button>
        </>
      }
    >
      <div className="grid gap-4">
        {fromAi ? (
          <p className="flex items-start gap-2 rounded-md bg-plan-soft/60 px-3 py-2 text-[0.875rem]">
            <Sparkles size={16} className="mt-0.5 shrink-0 text-plan" />
            <span>
              Lignes extraites par l’IA <BetaBadge /> : une IA peut se tromper. Relisez l’aperçu avant d’importer ; vous pouvez corriger le texte ci-dessous.
            </span>
          </p>
        ) : (
          <p className="text-[0.875rem] text-ink-2">
            Dans Excel, sélectionnez les colonnes N°, désignation, unité et quantité, et la colonne PU budget si vous voulez la garder, copiez, puis collez ici.
          </p>
        )}
        {fromAi && rows.length > 0 && <ImportChecks checks={checks} docTotal={aiMeta?.docTotal ?? null} />}
        <textarea
          autoFocus={!fromAi}
          rows={text ? 4 : 7}
          className="field num resize-y text-[0.8438rem]"
          placeholder={'1\tTerrassements\n1.1\tDéblais en masse\tm3\t1850\n1.2\tRemblai GNT 0/31,5\tm3\t640'}
          value={text}
          onChange={(e) => {
            setText(e.target.value)
            setRoles(null)
          }}
        />
        {rows.length > 0 && width > 0 && (
          <>
            <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
              <Toggle checked={chapters} onChange={setChapters} label="Lignes sans unité ni quantité = chapitres" />
              {hasItems && canReplace && (
                <Segmented
                  size="sm"
                  label="Mode d'import"
                  value={mode}
                  onChange={setMode}
                  options={[
                    { value: 'append', label: 'Ajouter à la fin' },
                    { value: 'replace', label: 'Remplacer le DPGF' },
                  ]}
                />
              )}
            </div>
            <div className="scroll-x rounded-md border border-line">
              <table className="w-full text-[0.8438rem]">
                <thead className="bg-paper">
                  <tr>
                    {activeRoles.map((r, i) => (
                      <th key={i} className="p-1.5 text-left font-normal">
                        <select
                          aria-label={`Colonne ${i + 1}`}
                          className="field py-1 text-[0.8125rem]"
                          value={r}
                          onChange={(e) => {
                            const next = [...activeRoles]
                            const role = e.target.value as ColumnRole
                            // Un rôle ne peut être porté que par une colonne
                            if (role !== 'ignore') next.forEach((x, k) => x === role && (next[k] = 'ignore'))
                            next[i] = role
                            setRoles(next)
                          }}
                        >
                          {(Object.keys(ROLE_LABEL) as ColumnRole[]).map((k) => (
                            <option key={k} value={k}>
                              {ROLE_LABEL[k]}
                            </option>
                          ))}
                        </select>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {rows.slice(0, 8).map((r, k) => (
                    <tr key={k} className="border-t border-line-2">
                      {Array.from({ length: width }, (_, i) => (
                        <td key={i} className={cx('max-w-[260px] truncate px-2.5 py-1', activeRoles[i] === 'ignore' && 'text-ink-3/70 line-through')}>
                          {r[i]}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="text-[0.8438rem] text-ink-2">
              <span className="num font-semibold text-ink">{items.filter((i) => i.kind === 'line').length}</span> lignes et{' '}
              <span className="num font-semibold text-ink">{items.filter((i) => i.kind === 'chapter').length}</span> chapitres
              détectés{rows.length > 8 ? ` (aperçu des 8 premières lignes sur ${rows.length})` : ''}.
            </p>
          </>
        )}
      </div>
    </Dialog>
  )
}

/** Lecture IA d'un DPGF : complète ou non, et total général HT écrit sur le document */
type AiMeta = { truncated: boolean; docTotal: number | null }

const CHECK_LABEL: Record<'lostPrice' | 'unit' | 'noUnit' | 'noQty', string> = {
  lostPrice: 'Prix sans unité ni quantité, lus comme des chapitres (prix non importés)',
  unit: 'Unités non reconnues',
  noUnit: 'Quantités sans unité',
  noQty: 'Lignes sans quantité',
}

const refList = (refs: string[]) => refs.slice(0, 4).join(', ') + (refs.length > 4 ? ` +${refs.length - 4}` : '')

/** Résultat du contrôle automatique d'un DPGF extrait par l'IA, affiché avant l'import */
function ImportChecks({ checks, docTotal }: { checks: ImportCheck[]; docTotal: number | null }) {
  if (!checks.length)
    return (
      <p className="flex items-center gap-1.5 rounded-md bg-good-soft px-3 py-1.5 text-[0.8125rem] text-good">
        ✓ Contrôle automatique : document lu en entier, unités et quantités cohérentes{docTotal != null ? ', total conforme au document' : ''}.
      </p>
    )
  return (
    <div role="alert" className="rounded-md border border-warn/30 bg-warn-soft px-3 py-2 text-[0.8125rem]">
      <p className="font-semibold text-warn">⚠️ À vérifier avant d’importer</p>
      <ul className="mt-1 grid gap-1">
        {checks.map((ch) => (
          <li key={ch.key} className={cx(ch.key === 'truncated' && 'font-semibold')}>
            {ch.key === 'truncated' ? (
              <>Document peut-être pas lu en entier : les dernières lignes manquent sans doute. Comparez la fin avec votre fichier, ou déposez-le en plusieurs morceaux (un lot par fichier).</>
            ) : ch.key === 'total' ? (
              ch.sum === 0 ? (
                <>Le document affiche un total de {fmtEur(ch.docTotal)} HT, mais aucun prix unitaire n’a été lu.</>
              ) : (
                <>
                  Total du document : <span className="num">{fmtEur(ch.docTotal)}</span> HT ; quantités × PU lus : <span className="num">{fmtEur(ch.sum)}</span> HT. Un prix ou une quantité est
                  sans doute mal lu.
                </>
              )
            ) : (
              <>
                {CHECK_LABEL[ch.key]} : <span className="num text-ink-2">{refList(ch.refs)}</span>
              </>
            )}
          </li>
        ))}
      </ul>
    </div>
  )
}

/** Pastille « Bêta » des fonctions encore en rodage */
function BetaBadge() {
  return <span className="ml-1 inline-block rounded-[3px] bg-marker px-1 py-px align-[1px] text-[0.625rem] leading-tight font-bold tracking-wide text-night uppercase">Bêta</span>
}

const AI_ACCEPT = '.pdf,.xlsx,.xls,.xlsm,.csv,application/pdf,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel,text/csv'

/** Dépôt d'un DPGF PDF ou Excel : l'IA en extrait les lignes, relues ensuite dans le dialogue de collage */
function AiImportDialog({ open, lotId, onClose, onRows }: { open: boolean; lotId: string; onClose: () => void; onRows: (text: string, meta: AiMeta) => void }) {
  const [file, setFile] = useState<File | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [paywall, setPaywall] = useState(false)
  const [paying, setPaying] = useState(false)
  const [over, setOver] = useState(false)
  const [secs, setSecs] = useState(0)
  useEffect(() => {
    if (!busy) return
    setSecs(0)
    const t = setInterval(() => setSecs((s) => s + 1), 1000)
    return () => clearInterval(t)
  }, [busy])
  useEffect(() => {
    if (!open) {
      setFile(null)
      setError(null)
      setBusy(false)
    }
  }, [open])

  const pay = async (priceId: string) => {
    setPaying(true)
    try {
      window.location.href = await api.startCheckout(priceId)
    } catch (e) {
      setError(errorMessage(e))
      setPaying(false)
    }
  }

  const run = async (f: File) => {
    setFile(f)
    setError(null)
    setPaywall(false)
    if (f.size > 7 * 1024 * 1024) return setError(errorMessage(new Error('ai_too_big')))
    setBusy(true)
    try {
      const out = await api.importDpgfFile(lotId, f)
      onRows(
        out.rows.map((r) => r.join('\t')).join('\n'),
        { truncated: !!out.truncated, docTotal: typeof out.doc_total === 'number' ? out.doc_total : null },
      )
    } catch (e) {
      const raw = e instanceof Error ? e.message : String(e)
      setPaywall(/ai_paywall/.test(raw))
      setError(errorMessage(e))
    }
    setBusy(false)
  }
  const STEPS = ['Envoi du fichier', 'Lecture du document par l’IA', 'Repérage des chapitres et des lignes', 'Contrôle des unités et des quantités']
  const step = Math.min(STEPS.length - 1, Math.floor(secs / 9))

  return (
    <Dialog open={open} onClose={busy ? () => {} : onClose} title="Importer un DPGF par IA (bêta)">
      {busy ? (
        <div className="flex flex-col items-center gap-3 py-4 text-center" role="status">
          <span className="relative grid size-12 place-items-center rounded-full bg-plan-soft text-plan">
            <Sparkles size={22} className="animate-pulse" />
          </span>
          <p className="font-semibold">{STEPS[step]}…</p>
          <p className="max-w-[34ch] text-[0.8438rem] text-ink-2">
            « {file?.name} » : comptez de 20 secondes à 2 minutes selon la longueur du document. Gardez cette fenêtre ouverte.
          </p>
          <Progress value={Math.min(0.95, secs / 90)} className="max-w-[16rem]" />
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          <label
            onDragOver={(e) => (e.preventDefault(), setOver(true))}
            onDragLeave={() => setOver(false)}
            onDrop={(e) => {
              e.preventDefault()
              setOver(false)
              const f = e.dataTransfer.files?.[0]
              if (f) run(f)
            }}
            className={cx(
              'flex cursor-pointer flex-col items-center gap-1.5 rounded-lg border-2 border-dashed px-4 py-6 text-center transition-colors',
              over ? 'border-plan bg-plan-soft/60' : 'border-line hover:border-plan/60 hover:bg-paper',
            )}
          >
            <FileUp size={26} className="text-plan" />
            <span className="font-semibold">Choisir un fichier</span>
            <span className="text-[0.8438rem] text-ink-2">PDF, Excel (.xlsx, .xls) ou CSV, 7 Mo maximum</span>
            <input
              type="file"
              accept={AI_ACCEPT}
              className="sr-only"
              onChange={(e) => {
                const f = e.target.files?.[0]
                e.target.value = ''
                if (f) run(f)
              }}
            />
          </label>
          {error && (
            <p className="rounded-md bg-bad-soft px-3 py-2 text-[0.875rem] text-bad" role="alert">
              {error}
            </p>
          )}
          <ul className="list-disc space-y-0.5 pl-5 text-[0.8125rem] leading-snug text-ink-2">
            <li>L’IA repère les chapitres, les désignations, les unités, les quantités et vos PU budget ; les montants et totaux sont ignorés.</li>
            <li>Rien n’est importé d’office : vous relisez et corrigez le résultat avant de valider.</li>
            <li>Le fichier est envoyé à Anthropic (Claude) pour être lu ; il n’est pas conservé par Batimatch.</li>
            <li>Fonction en bêta : 15 imports par 24 heures.</li>
          </ul>
          <ProPaywall open={paywall} busy={paying} onClose={() => setPaywall(false)} onChoose={pay} />
        </div>
      )}
    </Dialog>
  )
}
