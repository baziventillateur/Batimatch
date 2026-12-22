import { describe, expect, it } from 'vitest'
import { blockIds, chapterAt, dropSlot, moveInto, moveTo, nudge, rangeIds, restoreOrder } from './dpgfMove'
import type { DpgfItem } from './types'

const ch = (id: string, level?: 1 | 2 | 3): DpgfItem => ({ id, kind: 'chapter', ref: id, label: id, unit: '', qty: null, scope: 'base', ...(level ? { level } : {}) })
const ln = (id: string): DpgfItem => ({ id, kind: 'line', ref: id, label: id, unit: 'u', qty: 1, scope: 'base' })
const ids = (xs: DpgfItem[]) => xs.map((x) => x.id).join(' ')

// A ─ a1 a2 ─ B(2) ─ b1 ─ C ─ c1
const items = [ch('A'), ln('a1'), ln('a2'), ch('B', 2), ln('b1'), ch('C'), ln('c1')]

describe('déplacement de lignes du DPGF', () => {
  it('un chapitre emporte son contenu et ses sous-chapitres', () => {
    expect(blockIds(items, 'A')).toEqual(['A', 'a1', 'a2', 'B', 'b1'])
    expect(blockIds(items, 'B')).toEqual(['B', 'b1'])
    expect(blockIds(items, 'a1')).toEqual(['a1'])
    expect(rangeIds(items, 'a2', 'a1')).toEqual(['a1', 'a2'])
    expect(rangeIds(items, 'a2', 'B')).toEqual(['a2', 'B'])
  })
  it('déplace plusieurs lignes en gardant leur ordre', () => {
    expect(ids(moveTo(items, new Set(['a1', 'b1']), 'c1', 'after'))).toBe('A a2 B C c1 a1 b1')
    expect(ids(moveTo(items, new Set(['c1']), 'a1', 'before'))).toBe('A c1 a1 a2 B b1 C')
    expect(ids(moveTo(items, new Set(blockIds(items, 'C')), 'A', 'before'))).toBe('C c1 A a1 a2 B b1')
  })
  it('ne bouge rien si la cible est dans la sélection ou si la place est la même', () => {
    expect(moveTo(items, new Set(['a1', 'a2']), 'a2', 'after')).toBe(items)
    expect(moveTo(items, new Set(['a2']), 'a1', 'after')).toBe(items)
  })
  it('monte et descend la sélection d’un cran', () => {
    expect(ids(nudge(items, new Set(['a2']), -1))).toBe('A a2 a1 B b1 C c1')
    expect(ids(nudge(items, new Set(['a1', 'a2']), 1))).toBe('A B a1 a2 b1 C c1')
    expect(nudge(items, new Set(['A']), -1)).toBe(items)
    expect(nudge(items, new Set(['c1']), 1)).toBe(items)
  })
  it('un chapitre saute le chapitre voisin entier', () => {
    const chs = [ch('A'), ln('a1'), ch('A1', 2), ln('x'), ch('A2', 2), ln('y'), ln('z'), ch('B'), ln('b1')]
    const sel = (id: string) => new Set(blockIds(chs, id))
    expect(ids(nudge(chs, sel('A2'), -1))).toBe('A a1 A2 y z A1 x B b1')
    expect(ids(nudge(chs, sel('A1'), 1))).toBe('A a1 A2 y z A1 x B b1')
    expect(ids(nudge(chs, sel('A2'), 1))).toBe('A a1 A1 x B b1 A2 y z')
    expect(ids(nudge(chs, sel('B'), -1))).toBe('B b1 A a1 A1 x A2 y z')
  })
  it('un chapitre ne se pose jamais au milieu des lignes d’un autre', () => {
    // 2.1.4 (niveau 3) descendu sous 2.3 (niveau 2) : il passe après les lignes de 2.3, il ne les avale pas
    const d = [ch('21', 2), ch('213', 3), ln('e'), ch('214', 3), ln('f'), ln('g'), ch('23', 2), ln('231'), ln('235')]
    expect(ids(nudge(d, new Set(blockIds(d, '214')), 1))).toBe('21 213 e 23 231 235 214 f g')
    // Glissé juste après « f » de 2.1.4 : 2.3 reste un bloc, posé à la place autorisée la plus proche
    const moved = moveTo(d, new Set(blockIds(d, '23')), 'f', 'after')
    expect(ids(moved)).toBe('21 213 e 214 f g 23 231 235')
    expect(dropSlot(d, new Set(blockIds(d, '23')), 'e', 'after')).toBe(6)
  })
  it('déplace vers un chapitre et annonce la destination', () => {
    expect(ids(moveInto(items, new Set(['c1']), 'A'))).toBe('A a1 a2 c1 B b1 C')
    expect(ids(moveInto(items, new Set(blockIds(items, 'B')), 'C'))).toBe('A a1 a2 C c1 B b1')
    expect(chapterAt(items, new Set(['c1']), 4)?.id).toBe('B')
    expect(chapterAt(items, new Set(blockIds(items, 'B')), 5)?.id).toBe('C')
  })
  it('annule un déplacement sans perdre une désignation corrigée entre-temps', () => {
    const moved = moveTo(items, new Set(['c1']), 'a1', 'before')
    const edited = moved.map((x) => (x.id === 'c1' ? { ...x, label: 'corrigé' } : x))
    const back = restoreOrder(edited, items.map((x) => x.id))
    expect(ids(back)).toBe(ids(items))
    expect(back.find((x) => x.id === 'c1')!.label).toBe('corrigé')
  })
})
