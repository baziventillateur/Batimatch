import { describe, expect, it } from 'vitest'
import { newRow, type CprdRow, type CprdSheet } from './cprd'
import { allRowsOf, anyVisa, pct, refusedBy, docSlice, docStats, gridHtml, gridText, statDocs, visaSlice, visaStats } from './cprdStats'

const today = '2026-12-31'
const row = (id: string, x: Partial<CprdRow>): CprdRow => ({ ...newRow('FLI'), id, title: id, planned: '2026-12-01', ...x })
const sheet = (rows: CprdRow[], x: Partial<CprdSheet> = {}) => ({ id: 's', company_name: 'E', status: 'validated', visa_weeks: 6, parties: [{ key: 'ARC', label: 'Architecte' }, { key: 'BC', label: 'Contrôle' }], rows, ...x }) as CprdSheet

describe('suivi avancé du CPRD', () => {
  const s = sheet([
    row('vso', { sent: '2026-12-01', visas: { ARC: { s: 'VSO', d: '2026-12-11' }, BC: { s: 'VAO', d: '2026-12-15' } } }),
    row('ref', { sent: '2026-12-10', visas: { ARC: { s: 'REF', d: '2026-12-14' } } }),
    row('vieux', { sent: '2026-12-01' }),
    row('recent', { sent: '2026-12-20', visas: { BC: { s: 'SO', d: null } } }),
    row('retard', {}),
    row('a', { sent: '2026-11-01', indice: 'A' }),
    row('b', { prev: 'a', indice: 'B', planned: '2027-01-05' }),
  ])
  const docs = statDocs([s])
  it('répartit les documents sans compter un ancien indice, et la somme tombe juste', () => {
    const t = docStats(docs, today)
    expect(t.n).toEqual({ ok: 1, refused: 1, review: 2, late: 1, todo: 1 })
    expect(Object.values(t.n).reduce((a, b) => a + b)).toBe(t.total)
  })
  it('compte les visas d’un viseur sur les seuls documents diffusés qui le concernent', () => {
    const a = visaStats(docs, 'ARC', today)
    expect(a.n).toEqual({ VSO: 1, VAO: 0, REF: 1, wait: 1, old: 1, soon: 2 })
    expect([a.given, a.asked, a.avg, a.dated, a.longest]).toEqual([2, 4, 7, 2, 30])
    expect(visaStats(docs, 'BC', today).asked).toBe(3)
    expect(visaSlice(docs[3], 'BC', today)).toBeNull()
    expect(visaSlice(docs[0], 'XXX', today)).toBeNull()
  })
  it('repère un document déjà refusé par un autre, et garde les anciens indices dans le délai moyen', () => {
    const x = sheet([
      row('o', { sent: '2026-11-01', indice: 'A', visas: { ARC: { s: 'REF', d: '2026-11-21' } } }),
      row('n', { prev: 'o', indice: 'B', sent: '2026-12-20', visas: { BC: { s: 'REF', d: '2026-12-22' } } }),
    ])
    const v = visaStats(statDocs([x]), 'ARC', today, allRowsOf([x]))
    expect([v.n.wait, v.moot, v.avg, v.dated]).toEqual([1, 1, 20, 1])
    expect(refusedBy(statDocs([x])[0], 'ARC')).toEqual(['BC'])
  })
  it('n’annonce ni 0 % ni 100 % à tort', () => {
    expect([pct(299, 300), pct(1, 900), pct(0, 5), pct(5, 5), pct(0, 0)]).toEqual([99, 1, 0, 100, 0])
    expect(anyVisa(statDocs([sheet([row('x', { sent: '2026-12-20' })])]))).toBe(false)
  })
  it('un visa d’avant une rediffusion ne compte plus', () => {
    const [d] = statDocs([sheet([row('x', { sent: '2026-12-20', visas: { ARC: { s: 'VSO', d: '2026-12-02' } } })])])
    expect(visaSlice(d, 'ARC', today)).toBe('wait')
  })
  it('un CPRD pas encore validé n’a pas de retard', () => {
    expect(docSlice(statDocs([sheet([row('x', {})], { status: 'draft' })])[0], today)).toBe('todo')
  })
  it('prépare un collage Excel sans formule ni colonne décalée', () => {
    const g = { head: ['N°', 'Titre', 'Date', 'Jours'], rows: [['001', '=1+1\tx', { date: '2026-12-31' }, 4]] }
    expect(gridText(g)).toBe('N°\tTitre\tDate\tJours\n001\t =1+1 x\t31/12/2026\t4')
    expect(gridHtml(g)).toContain(`mso-number-format:'\\@'">001<`)
    expect(gridHtml({ head: ['a'], rows: [['<b>']] })).toContain('&lt;b&gt;')
  })
})
