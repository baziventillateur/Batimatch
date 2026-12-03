import { describe, expect, it } from 'vitest'
import { levelFromRef, pruneChapters, renumber } from './chapters'
import type { DpgfItem } from './types'

const ch = (label: string, level?: 1 | 2 | 3): DpgfItem => ({ id: label, kind: 'chapter', ref: '', label, unit: '', qty: null, scope: 'base', ...(level ? { level } : {}) })
const ln = (label: string): DpgfItem => ({ id: label, kind: 'line', ref: '', label, unit: 'u', qty: 1, scope: 'base' })

describe('chapitres à niveaux', () => {
  it('renumérote 1 / 1.1 / 1.1.1 et les lignes sous le chapitre le plus profond', () => {
    const out = renumber([ch('Description'), ch('Étude', 2), ln('Note'), ln('Base vie'), ch('Forages', 2), ch('Forage destructif', 3), ln('Forage'), ch('Équipement')])
    expect(out.map((i) => i.ref)).toEqual(['1', '1.1', '1.1.1', '1.1.2', '1.2', '1.2.1', '1.2.1.1', '2'])
  })
  it('déduit le niveau de la numérotation importée', () => {
    expect(levelFromRef('2')).toBe(1)
    expect(levelFromRef('2.1')).toBe(2)
    expect(levelFromRef('2.1.4')).toBe(3)
    expect(levelFromRef('2.1.4.2')).toBe(3)
    expect(levelFromRef('PSE 1')).toBe(1)
  })
  it('garde un chapitre dont seuls les sous-chapitres ont des lignes', () => {
    const rows = [ch('A'), ch('A1', 2), ln('x'), ch('B'), ch('B1', 2), ch('C')]
    const kept = pruneChapters(rows, (r) => (r.kind === 'chapter' ? (r.level ?? 1) : null)).map((r) => r.id)
    expect(kept).toEqual(['A', 'A1', 'x'])
  })
})
