// Annuler / Rétablir : historique tenu par zundo (middleware « temporal » de zustand, https://github.com/charkour/zundo).
// Les modifications rapprochées (saisie, action groupée) forment une seule étape, comme dans PaceApp.

/** Regroupe en une étape les modifications qui se suivent à moins de « ms » millisecondes */
export function groupEdits(ms = 800) {
  let last = 0
  const wrap =
    <A extends unknown[]>(handleSet: (...args: A) => void) =>
    (...args: A) => {
      const now = Date.now()
      if (now - last > ms) handleSet(...args)
      last = now
    }
  /** Après Annuler / Rétablir, la modification suivante ouvre une nouvelle étape */
  const cut = () => {
    last = 0
  }
  return { wrap, cut }
}

/** Ctrl + Z annule ; Ctrl + Maj + Z ou Ctrl + Y rétablit. Dans un champ de saisie, le navigateur garde la main. */
export function isUndoKey(e: KeyboardEvent): 'undo' | 'redo' | null {
  if (!(e.ctrlKey || e.metaKey) || e.altKey) return null
  const t = e.target as HTMLElement | null
  if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return null
  const k = e.key.toLowerCase()
  if (k === 'z') return e.shiftKey ? 'redo' : 'undo'
  if (k === 'y' && !e.shiftKey) return 'redo'
  return null
}
