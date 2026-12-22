// Sélection et déplacement de lignes du DPGF (glisser-déposer, Monter / Descendre, Déplacer vers…).
// Un chapitre emporte son contenu : ses lignes et ses sous-chapitres, jusqu'au prochain chapitre de même niveau ou plus haut.
// Un chapitre déplacé ne se pose qu'à une limite de bloc : il n'« avale » jamais les lignes d'un autre chapitre.
import type { DpgfItem } from './types'

const levelOf = (it: DpgfItem) => it.level ?? 1

/** La ligne, ou le chapitre avec tout son contenu */
export function blockIds(items: DpgfItem[], id: string): string[] {
  const i = items.findIndex((x) => x.id === id)
  if (i < 0) return []
  const it = items[i]
  if (it.kind !== 'chapter') return [id]
  const out = [id]
  for (let j = i + 1; j < items.length; j++) {
    const x = items[j]
    if (x.kind === 'chapter' && levelOf(x) <= levelOf(it)) break
    out.push(x.id)
  }
  return out
}

/** Lignes de « from » à « to » comprises, dans l'ordre du DPGF (sans déborder sur le contenu d'un chapitre borne) */
export function rangeIds(items: DpgfItem[], from: string, to: string): string[] {
  const a = items.findIndex((x) => x.id === from)
  const b = items.findIndex((x) => x.id === to)
  if (a < 0 || b < 0) return blockIds(items, to)
  const [lo, hi] = a < b ? [a, b] : [b, a]
  return items.slice(lo, hi + 1).map((x) => x.id)
}

/** Ce qui reste quand on retire les lignes déplacées */
export const restOf = (items: DpgfItem[], ids: Set<string>) => items.filter((x) => !ids.has(x.id))

/** Place actuelle des lignes déplacées dans le reste (nombre de lignes restantes avant elles) */
export function slotOf(items: DpgfItem[], ids: Set<string>): number {
  const first = items.findIndex((x) => ids.has(x.id))
  return first < 0 ? 0 : items.slice(0, first).filter((x) => !ids.has(x.id)).length
}

/** Niveau le plus haut des chapitres déplacés (null : que des lignes) */
function topLevel(items: DpgfItem[], ids: Set<string>): number | null {
  const levels = items.filter((x) => ids.has(x.id) && x.kind === 'chapter').map(levelOf)
  return levels.length ? Math.min(...levels) : null
}

/** Places autorisées dans le reste : partout pour des lignes ; devant un chapitre de même niveau ou plus haut, ou à la fin, pour un chapitre */
export function validSlots(items: DpgfItem[], ids: Set<string>): number[] {
  const rest = restOf(items, ids)
  const n = topLevel(items, ids)
  const out: number[] = []
  for (let i = 0; i <= rest.length; i++) {
    if (n == null || i === rest.length || (rest[i].kind === 'chapter' && levelOf(rest[i]) <= n)) out.push(i)
  }
  return out
}

/** Place autorisée la plus proche (à égalité, la suivante) */
export function snapSlot(items: DpgfItem[], ids: Set<string>, slot: number): number {
  const ok = validSlots(items, ids)
  let best = ok[ok.length - 1] ?? 0
  for (const s of ok) if (Math.abs(s - slot) < Math.abs(best - slot) || (Math.abs(s - slot) === Math.abs(best - slot) && s > best)) best = s
  return best
}

/** Insère les lignes déplacées (dans leur ordre) à la place « slot » du reste */
export function insertAt(items: DpgfItem[], ids: Set<string>, slot: number): DpgfItem[] {
  const moving = items.filter((x) => ids.has(x.id))
  if (!moving.length) return items
  const rest = restOf(items, ids)
  const at = Math.max(0, Math.min(slot, rest.length))
  const next = [...rest.slice(0, at), ...moving, ...rest.slice(at)]
  return next.every((x, i) => x === items[i]) ? items : next
}

/** Place visée en déposant avant / après une ligne (dans le reste), ramenée à une place autorisée */
export function dropSlot(items: DpgfItem[], ids: Set<string>, target: string, pos: 'before' | 'after'): number | null {
  if (ids.has(target)) return null
  const t = restOf(items, ids).findIndex((x) => x.id === target)
  if (t < 0) return null
  return snapSlot(items, ids, pos === 'after' ? t + 1 : t)
}

/** Déplace les lignes « ids » juste avant ou juste après « target » (place corrigée si besoin) */
export function moveTo(items: DpgfItem[], ids: Set<string>, target: string, pos: 'before' | 'after'): DpgfItem[] {
  const slot = dropSlot(items, ids, target, pos)
  return slot == null ? items : insertAt(items, ids, slot)
}

/**
 * Monte (-1) ou descend (+1) les lignes sélectionnées d'un cran, en bloc.
 * Des lignes passent une ligne à la fois (et changent de chapitre en passant un titre) ;
 * un chapitre saute le chapitre voisin en entier, pour garder chaque contenu sous son titre.
 */
export function nudge(items: DpgfItem[], ids: Set<string>, dir: -1 | 1): DpgfItem[] {
  if (!items.some((x) => ids.has(x.id))) return items
  const cur = slotOf(items, ids)
  const ok = validSlots(items, ids)
  const slot = dir < 0 ? [...ok].reverse().find((s) => s < cur) : ok.find((s) => s > cur)
  return slot == null ? items : insertAt(items, ids, slot)
}

/** Déplace la sélection dans un chapitre : à la fin de ses lignes directes (lignes) ou de tout son contenu (chapitres) */
export function moveInto(items: DpgfItem[], ids: Set<string>, chapterId: string): DpgfItem[] {
  if (ids.has(chapterId)) return items
  const rest = restOf(items, ids)
  const c = rest.findIndex((x) => x.id === chapterId)
  if (c < 0) return items
  let end = c + 1
  if (topLevel(items, ids) != null) end = c + blockIds(rest, chapterId).length
  else while (end < rest.length && rest[end].kind !== 'chapter') end++
  return insertAt(items, ids, snapSlot(items, ids, end))
}

/** Chapitre qui contiendra la première ligne posée à la place « slot » (pour annoncer la destination) */
export function chapterAt(items: DpgfItem[], ids: Set<string>, slot: number): DpgfItem | null {
  const rest = restOf(items, ids)
  const n = topLevel(items, ids)
  for (let i = Math.min(slot, rest.length) - 1; i >= 0; i--) {
    const x = rest[i]
    if (x.kind === 'chapter' && (n == null || levelOf(x) < n)) return x
  }
  return null
}

/** Remet les lignes dans un ordre donné, sans toucher à leur contenu (annulation d'un déplacement) */
export function restoreOrder(items: DpgfItem[], order: string[]): DpgfItem[] {
  const byId = new Map(items.map((x) => [x.id, x]))
  const known = new Set(order)
  const out = order.map((id) => byId.get(id)).filter((x): x is DpgfItem => !!x)
  // Lignes créées depuis : gardées, à la fin
  for (const x of items) if (!known.has(x.id)) out.push(x)
  return out
}
