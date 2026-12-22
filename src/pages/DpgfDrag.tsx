// DPGF : sélection de plusieurs lignes et déplacement par glisser-déposer.
// Même principe que les notes de PaceApp (dnd-kit, poignée à gauche, carte qui suit le doigt), en plus simple :
// rien ne glisse pendant le geste, un trait bleu montre où les lignes vont tomber et dans quel chapitre.
// Souris : on glisse dès 4 px. Doigt : appui court = sélection, appui long = on soulève la ligne, sinon la page défile.
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { DndContext, DragOverlay, MouseSensor, TouchSensor, useDraggable, useSensor, useSensors, type DragStartEvent } from '@dnd-kit/core'
import { restrictToWindowEdges } from '@dnd-kit/modifiers'
import { ArrowDown, ArrowUp, Check, FolderInput, GripVertical, Trash2, Undo2, X } from 'lucide-react'
import type { DpgfItem } from '../lib/types'
import { blockIds, chapterAt, dropSlot, rangeIds, restOf } from '../lib/dpgfMove'
import { Menu, cx } from '../components/ui'

export type DropPos = 'before' | 'after'
export interface Drop {
  /** Ligne près de laquelle tracer le trait */
  id: string
  pos: DropPos
  /** Place dans le reste du DPGF (sans les lignes déplacées) */
  slot: number
  /** Chapitre d'arrivée, annoncé au bout du trait */
  dest: string
}
export interface DragState {
  /** Lignes en cours de déplacement */
  moving: Set<string> | null
  drop: Drop | null
}

const chapterName = (c: DpgfItem | null) => (c ? [c.ref, c.label].filter(Boolean).join(' ') || 'Chapitre sans titre' : 'Début du DPGF')

/** Sélection : un appui sur la poignée prend la ligne (ou le chapitre avec son contenu), Maj + appui prend une plage */
export function useRowSelection(items: DpgfItem[]) {
  const [picked, setPicked] = useState<string[]>([])
  const anchor = useRef<string | null>(null)
  const exists = new Set(items.map((x) => x.id))
  const selected = new Set(picked.filter((id) => exists.has(id)))
  const toggle = (id: string, range: boolean) => {
    if (range && anchor.current && exists.has(anchor.current)) {
      const add = rangeIds(items, anchor.current, id)
      setPicked((p) => [...new Set([...p, ...add])])
    } else {
      const block = blockIds(items, id)
      setPicked((p) => (p.includes(id) ? p.filter((x) => !block.includes(x)) : [...new Set([...p, ...block])]))
    }
    anchor.current = id
  }
  const clear = () => {
    setPicked([])
    anchor.current = null
  }
  // Échap : désélectionne
  const any = selected.size > 0
  useEffect(() => {
    if (!any) return
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && (setPicked([]), (anchor.current = null))
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [any])
  return { selected, toggle, clear }
}

/** Zone de glisser-déposer : suit le doigt ou la souris et calcule la place visée (jamais au milieu d'un autre chapitre) */
export function DpgfDragArea({
  items,
  selected,
  onDrop,
  children,
}: {
  items: DpgfItem[]
  selected: Set<string>
  onDrop: (ids: Set<string>, slot: number, dest: string) => void
  children: (s: DragState) => ReactNode
}) {
  const sensors = useSensors(useSensor(MouseSensor, { activationConstraint: { distance: 4 } }), useSensor(TouchSensor, { activationConstraint: { delay: 220, tolerance: 6 } }))
  const [moving, setMoving] = useState<Set<string> | null>(null)
  const [drop, setDrop] = useState<Drop | null>(null)
  const dropRef = useRef<Drop | null>(null)

  useEffect(() => {
    if (!moving) return
    // La place visée se lit sous le pointeur : fiable même quand la page défile pendant le geste
    const at = (x: number, y: number) => {
      const row = document
        .elementsFromPoint(x, y)
        .map((el) => el.closest<HTMLElement>('[data-row]'))
        .find(Boolean)
      let next: Drop | null = null
      const id = row?.dataset.row
      if (row && id) {
        const r = row.getBoundingClientRect()
        const slot = dropSlot(items, moving, id, y < r.top + r.height / 2 ? 'before' : 'after')
        if (slot != null) {
          // Trait tracé sur la ligne qui suit la place (ou sous la dernière)
          const rest = restOf(items, moving)
          const dest = chapterName(chapterAt(items, moving, slot))
          next = slot < rest.length ? { id: rest[slot].id, pos: 'before', slot, dest } : { id: rest[rest.length - 1].id, pos: 'after', slot, dest }
        }
      }
      // Hors du tableau : rien ne sera déplacé
      if (next?.id !== dropRef.current?.id || next?.pos !== dropRef.current?.pos) {
        dropRef.current = next
        setDrop(next)
      }
    }
    const onPointer = (e: PointerEvent) => at(e.clientX, e.clientY)
    const onTouch = (e: TouchEvent) => e.touches[0] && at(e.touches[0].clientX, e.touches[0].clientY)
    window.addEventListener('pointermove', onPointer)
    window.addEventListener('touchmove', onTouch, { passive: true })
    return () => {
      window.removeEventListener('pointermove', onPointer)
      window.removeEventListener('touchmove', onTouch)
    }
  }, [moving, items])

  const start = (e: DragStartEvent) => {
    const id = String(e.active.id)
    // Une ligne sélectionnée emmène toute la sélection ; sinon elle part seule (un chapitre avec son contenu)
    setMoving(new Set(selected.has(id) ? [...selected] : blockIds(items, id)))
    dropRef.current = null
    setDrop(null)
    navigator.vibrate?.(10)
  }
  const end = () => {
    if (moving && dropRef.current) onDrop(moving, dropRef.current.slot, dropRef.current.dest)
    setMoving(null)
    setDrop(null)
    dropRef.current = null
    lastDragEnd = Date.now()
  }
  const cancel = () => {
    dropRef.current = null
    end()
  }
  const first = moving ? items.find((x) => moving.has(x.id)) : null
  const count = moving ? items.filter((x) => moving.has(x.id)).length : 0

  return (
    <DndContext sensors={sensors} onDragStart={start} onDragEnd={end} onDragCancel={cancel} autoScroll={{ threshold: { x: 0, y: 0.15 }, acceleration: 12 }}>
      {children({ moving, drop })}
      {createPortal(
        <DragOverlay dropAnimation={null} modifiers={[restrictToWindowEdges]}>
          {first ? (
            <div className="pointer-events-none flex w-[min(26rem,64vw)] -rotate-1 items-center gap-2 rounded-md border border-plan/50 bg-sheet px-2.5 py-2 shadow-xl">
              <GripVertical size={15} className="shrink-0 text-plan" />
              <span className="num shrink-0 text-[0.8125rem] text-ink-3">{first.ref}</span>
              <span className={cx('min-w-0 flex-1 truncate text-[0.875rem]', first.kind === 'chapter' && 'font-semibold')}>{first.label || 'Sans désignation'}</span>
              {count > 1 && <span className="num shrink-0 rounded-full bg-plan px-2 py-0.5 text-[0.75rem] font-bold text-white">{count} lignes</span>}
            </div>
          ) : null}
        </DragOverlay>,
        document.body,
      )}
    </DndContext>
  )
}

// Un appui qui termine un glissé ne doit pas aussi (dé)sélectionner la ligne
let lastDragEnd = 0

/**
 * Poignée à gauche de la ligne : glisser pour déplacer, appuyer pour sélectionner.
 * Dès qu'une ligne est sélectionnée, chaque poignée montre sa case à cocher (comme une boîte mail).
 * Clavier : Espace coche, Maj + Espace prend une plage, Alt + ↑ / ↓ déplace, Suppr supprime la sélection.
 */
export function RowHandle({
  item,
  selected,
  selecting,
  onToggle,
  onNudge,
  onDelete,
}: {
  item: DpgfItem
  selected: boolean
  selecting: boolean
  onToggle: (range: boolean) => void
  onNudge: (dir: -1 | 1) => void
  onDelete: () => void
}) {
  const { attributes, listeners, setNodeRef } = useDraggable({ id: item.id })
  const name = [item.ref, item.label].filter(Boolean).join(' ') || 'sans désignation'
  return (
    <button
      ref={setNodeRef}
      type="button"
      {...attributes}
      {...listeners}
      aria-pressed={selected}
      aria-label={`${selected ? 'Désélectionner' : 'Sélectionner'} ou déplacer : ${name}`}
      aria-keyshortcuts="Space Shift+Space Alt+ArrowUp Alt+ArrowDown Delete"
      title="Glisser pour déplacer · appui pour sélectionner (Maj : plage)"
      onClick={(e) => {
        if (Date.now() - lastDragEnd < 250) return
        onToggle(e.shiftKey)
      }}
      onKeyDown={(e) => {
        if (e.key === ' ' && e.shiftKey) {
          e.preventDefault()
          onToggle(true)
        } else if (e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
          e.preventDefault()
          onNudge(e.key === 'ArrowUp' ? -1 : 1)
        } else if ((e.key === 'Delete' || e.key === 'Backspace') && selected) {
          e.preventDefault()
          onDelete()
        }
      }}
      className={cx(
        'no-print absolute inset-y-0 left-0 flex w-6 cursor-grab touch-manipulation flex-col items-center gap-1 pt-2.5 select-none active:cursor-grabbing md:w-7 md:pt-2',
        selected ? 'text-plan' : selecting ? 'text-ink-3' : 'text-ink-3 md:opacity-35 md:group-hover:opacity-100 md:focus-visible:opacity-100',
      )}
    >
      {(selected || selecting) && (
        <span className={cx('grid size-4 shrink-0 place-items-center rounded-[4px] border', selected ? 'border-plan bg-plan text-white' : 'border-line bg-sheet')}>
          {selected && <Check size={12} strokeWidth={3} />}
        </span>
      )}
      <GripVertical size={selected || selecting ? 14 : 16} className="shrink-0" />
    </button>
  )
}

/** Trait d'insertion, avec le chapitre d'arrivée au bout */
export function DropLine({ pos, dest }: { pos: DropPos; dest: string }) {
  return (
    <span aria-hidden="true" className={cx('pointer-events-none absolute inset-x-1 z-[3] flex h-[3px] items-center justify-end rounded-full bg-plan shadow-[0_0_0_2px_var(--color-sheet)]', pos === 'before' ? '-top-[2px]' : '-bottom-[2px]')}>
      <span className="mr-2 max-w-[60%] truncate rounded-full bg-plan px-2 py-0.5 text-[0.6875rem] font-semibold text-white">→ {dest}</span>
    </span>
  )
}

/** Barre d'actions de la sélection, en bas de l'écran (au-dessus de la barre système de l'appli installée) */
export function SelectionBar({
  count,
  chapters,
  noPriceAll,
  canMark,
  undo,
  onUp,
  onDown,
  onMoveInto,
  onMark,
  onDelete,
  onClear,
}: {
  count: number
  /** Chapitres où l'on peut déplacer la sélection */
  chapters: DpgfItem[]
  /** Toutes les lignes sélectionnées sont déjà « sans prix » */
  noPriceAll: boolean
  /** La sélection contient au moins une ligne (pas seulement des chapitres) */
  canMark: boolean
  /** Dernier déplacement, annulable */
  undo: { text: string; run: () => void } | null
  onUp: () => void
  onDown: () => void
  onMoveInto: (chapterId: string) => void
  onMark: () => void
  onDelete: () => void
  onClear: () => void
}) {
  const btn = 'grid size-9 shrink-0 place-items-center rounded-[6px] hover:bg-white/10 active:scale-95'
  return (
    <div
      role="toolbar"
      aria-label="Lignes sélectionnées"
      className="no-print anim-fade fixed left-1/2 z-40 flex max-w-[96vw] -translate-x-1/2 items-center gap-0.5 rounded-lg bg-ink py-1 pr-1 pl-3 text-[0.875rem] text-sheet shadow-xl"
      style={{ bottom: 'calc(1rem + env(safe-area-inset-bottom))' }}
    >
      <span className="num mr-1 font-semibold whitespace-nowrap" aria-live="polite">
        {count} <span className="max-sm:hidden">sélectionnée{count > 1 ? 's' : ''}</span>
        <span className="sm:hidden">✓</span>
      </span>
      <span className="sr-only" aria-live="polite">
        {undo?.text}
      </span>
      {undo && (
        <button type="button" className="mr-0.5 inline-flex h-9 items-center gap-1 rounded-[6px] px-2 font-semibold text-marker hover:bg-white/10" title={undo.text} aria-label={`Annuler : ${undo.text}`} onClick={undo.run}>
          <Undo2 size={15} /> <span className="max-sm:hidden">Annuler</span>
        </button>
      )}
      <button type="button" className={btn} title="Monter (Alt + ↑)" aria-label="Monter la sélection" onClick={onUp}>
        <ArrowUp size={17} />
      </button>
      <button type="button" className={btn} title="Descendre (Alt + ↓)" aria-label="Descendre la sélection" onClick={onDown}>
        <ArrowDown size={17} />
      </button>
      {chapters.length > 0 && (
        <div className="text-ink [&>div>button]:text-sheet [&>div>button]:hover:bg-white/10">
          <Menu up align="left" label="Déplacer dans un chapitre" icon={<FolderInput size={17} />}>
            {(close) => (
              <div className="max-h-[50vh] overflow-y-auto">
                <p className="px-3 pt-1.5 pb-1 text-[0.6875rem] font-semibold text-ink-3">📂 Déplacer à la fin de…</p>
                {chapters.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    role="menuitem"
                    className="block w-full truncate px-3 py-1.5 text-left text-[0.875rem] hover:bg-paper"
                    style={{ paddingLeft: `${0.75 + ((c.level ?? 1) - 1) * 0.75}rem` }}
                    onClick={() => (close(), onMoveInto(c.id))}
                  >
                    <span className="num mr-1.5 text-ink-3">{c.ref}</span>
                    <span className={cx((c.level ?? 1) === 1 && 'font-semibold')}>{c.label || 'Chapitre sans titre'}</span>
                  </button>
                ))}
              </div>
            )}
          </Menu>
        </div>
      )}
      {canMark && (
        <button type="button" className={cx(btn, 'w-auto px-2 text-[0.8125rem] font-semibold')} title={noPriceAll ? 'Remettre à chiffrer' : 'Marquer sans objet : rien à chiffrer'} onClick={onMark}>
          {noPriceAll ? '↩ À chiffrer' : '∅ SO'}
        </button>
      )}
      <button type="button" className={cx(btn, 'text-[#ffb4a8]')} title="Supprimer (Suppr)" aria-label="Supprimer la sélection" onClick={onDelete}>
        <Trash2 size={17} />
      </button>
      <span className="mx-0.5 h-5 w-px shrink-0 bg-white/20" />
      <button type="button" className={btn} title="Désélectionner (Échap)" aria-label="Désélectionner" onClick={onClear}>
        <X size={17} />
      </button>
    </div>
  )
}

/** Confirmation annulable d'un déplacement (quand rien n'est sélectionné) */
export function MoveToast({ text, onUndo }: { text: string; onUndo: () => void }) {
  return (
    <div
      role="status"
      className="no-print anim-fade fixed left-1/2 z-40 flex w-max max-w-[92vw] -translate-x-1/2 items-center gap-1 rounded-lg bg-ink py-1 pr-1 pl-3 text-[0.875rem] text-sheet shadow-xl"
      style={{ bottom: 'calc(1rem + env(safe-area-inset-bottom))' }}
    >
      <Check size={15} className="shrink-0 text-good" />
      <span className="ml-1 min-w-0">{text}</span>
      <button type="button" className="rounded-[6px] px-2 py-1.5 font-semibold text-marker hover:bg-white/10" onClick={onUndo}>
        Annuler
      </button>
    </div>
  )
}
