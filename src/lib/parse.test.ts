import { describe, expect, it } from 'vitest'
import { auditDpgfImport, rowsToItems, type ColumnRole } from './parse'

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

describe('auditDpgfImport : contrôle avant import d’un DPGF lu par l’IA', () => {
  const roles: ColumnRole[] = ['ref', 'label', 'unit', 'qty', 'pu']
  const rows = [
    ['1', 'Terrassements', '', '', ''],
    ['1.1', 'Déblais en masse', 'm3', '100', '10'],
    ['1.2', 'Remblai GNT', 'm3', '50', '20'],
    ['PSE 1', 'Option drainage', 'ml', '10', '30'],
  ]

  it('rien à signaler quand tout concorde, total de base ou total avec PSE', () => {
    expect(auditDpgfImport(rows, roles, { docTotal: 2000 })).toEqual([])
    expect(auditDpgfImport(rows, roles, { docTotal: 2300 })).toEqual([])
    expect(auditDpgfImport(rows, roles)).toEqual([])
  })

  it('signale une lecture incomplète et un total qui ne correspond pas', () => {
    const out = auditDpgfImport(rows, roles, { truncated: true, docTotal: 2500 })
    expect(out[0]).toEqual({ key: 'truncated' })
    expect(out[1]).toEqual({ key: 'total', docTotal: 2500, sum: 2000 })
  })

  it('signale un total écrit sans aucun prix unitaire lu', () => {
    const blank = rows.map((r) => [...r.slice(0, 4), ''])
    expect(auditDpgfImport(blank, roles, { docTotal: 2000 })).toEqual([{ key: 'total', docTotal: 2000, sum: 0 }])
  })

  it('repère unités inconnues, quantités sans unité, lignes sans quantité et prix perdus', () => {
    const out = auditDpgfImport(
      [
        ['2', 'Gros œuvre', '', '', '1500'],
        ['2.1', 'Béton C25/30', 'm3/j', '12', ''],
        ['2.2', 'Acier HA', '', '800', ''],
        ['2.3', 'Coffrage', 'm2', '', ''],
      ],
      roles,
    )
    expect(out).toEqual([
      { key: 'lostPrice', refs: ['2'] },
      { key: 'unit', refs: ['2.1 (m3/j)'] },
      { key: 'noUnit', refs: ['2.2'] },
      { key: 'noQty', refs: ['2.3'] },
    ])
  })
})
