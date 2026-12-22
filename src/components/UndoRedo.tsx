// Boutons Annuler / Rétablir et raccourcis clavier (Ctrl + Z, Ctrl + Maj + Z, Ctrl + Y), comme dans PaceApp.
// Chaque annulation se voit : un court message dit ce qui a changé, avec le geste inverse à portée de doigt.
import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Redo2, Undo2 } from 'lucide-react'
import { isUndoKey } from '../lib/history'
import { cx } from './ui'

const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform)
const MOD = isMac ? '⌘' : 'Ctrl'

/** Résultat d'une annulation : false si rien n'a changé, sinon la description du changement ('' : sans détail) */
export type UndoResult = string | false | void

export function useUndoShortcuts(onUndo: () => void, onRedo: () => void, enabled = true) {
  const fns = useRef({ onUndo, onRedo })
  useEffect(() => {
    fns.current = { onUndo, onRedo }
  })
  useEffect(() => {
    if (!enabled) return
    const onKey = (e: KeyboardEvent) => {
      const k = isUndoKey(e)
      if (!k) return
      e.preventDefault()
      if (k === 'undo') fns.current.onUndo()
      else fns.current.onRedo()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [enabled])
}

export function UndoRedo({ canUndo, canRedo, onUndo, onRedo, className }: { canUndo: boolean; canRedo: boolean; onUndo: () => UndoResult; onRedo: () => UndoResult; className?: string }) {
  const [msg, setMsg] = useState<{ dir: 'undo' | 'redo'; text: string; n: number } | null>(null)
  useEffect(() => {
    if (!msg) return
    const t = window.setTimeout(() => setMsg(null), 4000)
    return () => window.clearTimeout(t)
  }, [msg])
  const run = (dir: 'undo' | 'redo') => {
    const r = (dir === 'undo' ? onUndo : onRedo)()
    if (r !== false) setMsg((m) => ({ dir, text: typeof r === 'string' ? r : '', n: (m?.n ?? 0) + 1 }))
  }
  useUndoShortcuts(
    () => run('undo'),
    () => run('redo'),
  )
  const btn = 'grid size-7 place-items-center rounded-full text-ink hover:bg-paper disabled:pointer-events-none disabled:text-ink-3 disabled:opacity-40'
  return (
    <span className={cx('no-print inline-flex items-center', className)} role="group" aria-label="Historique des modifications">
      <button type="button" className={btn} disabled={!canUndo} onClick={() => run('undo')} aria-label="Annuler" title={`Annuler (${MOD} + Z)`}>
        <Undo2 size={16} />
      </button>
      <button type="button" className={btn} disabled={!canRedo} onClick={() => run('redo')} aria-label="Rétablir" title={`Rétablir (${MOD} + Maj + Z)`}>
        <Redo2 size={16} />
      </button>
      {/* Message posé sur la page (et non dans la barre), pour rester en bas de l'écran quel que soit le conteneur */}
      {msg &&
        createPortal(
          <span
            key={msg.n}
            role="status"
            className="anim-fade fixed left-1/2 z-40 flex w-max max-w-[92vw] -translate-x-1/2 items-center gap-1 rounded-lg bg-ink py-1 pr-1 pl-3 text-[0.875rem] text-sheet shadow-xl"
            style={{ bottom: 'calc(1rem + env(safe-area-inset-bottom))' }}
          >
            <span aria-hidden>{msg.dir === 'undo' ? '↶' : '↷'}</span>
            <span className="ml-1 min-w-0 truncate">
              {msg.dir === 'undo' ? 'Annulé' : 'Rétabli'}
              {msg.text ? ` : ${msg.text}` : ''}
            </span>
            <button type="button" className="shrink-0 rounded-[6px] px-2 py-1.5 font-semibold text-marker hover:bg-white/10" onClick={() => run(msg.dir === 'undo' ? 'redo' : 'undo')}>
              {msg.dir === 'undo' ? 'Rétablir' : 'Annuler'}
            </button>
          </span>,
          document.body,
        )}
    </span>
  )
}
