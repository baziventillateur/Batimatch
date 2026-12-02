import { describe, expect, it } from 'vitest'
import { rowsToItems, type ColumnRole } from './parse'

describe('rowsToItems avec colonne PU budget', () => {
  const roles: ColumnRole[] = ['ref', 'label', 'unit', 'qty', 'pu']

  it('garde le PU budget de chaque ligne et ignore les chapitres', () => {
    const rows = [
      ['1', 'Terrassements', '', '', ''],
      ['1.1', 'Déblais en masse', 'm3', '1850', '12,50'],
      ['1.2', 'Remblai GNT', 'm3', '640', ''],
    ]
    const prices: Record<string, number> = {}
    const items = rowsToItems(rows, roles, true, prices)
    expect(items.map((i) => i.kind)).toEqual(['chapter', 'line', 'line'])
    expect(Object.values(prices)).toEqual([12.5])
    expect(prices[items[1].id]).toBe(12.5)
    expect(prices[items[2].id]).toBeUndefined()
  })

  it("sans sortie de prix, le comportement ne change pas", () => {
    const items = rowsToItems([['1.1', 'Déblais', 'm3', '10', '3']], roles)
    expect(items[0].qty).toBe(10)
  })
})
