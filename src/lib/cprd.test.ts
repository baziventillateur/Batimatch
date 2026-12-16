import { describe, expect, it } from 'vitest'
import { DEFAULT_PARTIES, addDays, nextIndice, beyondLimit, docState, kpis, limitDate, newRow, normalizeRows, parseDate, partyKey } from './cprd'

const row = (p: Partial<ReturnType<typeof newRow>>) => ({ ...newRow(), title: 'Plan', ...p })
const parties = DEFAULT_PARTIES.slice(0, 2) // ARC, BC

describe('CPRD', () => {
  it('lit les dates françaises, ISO et Excel', () => {
    expect(parseDate('15/01/2027')).toBe('2027-01-15')
    expect(parseDate('5/1/27')).toBe('2027-01-05')
    expect(parseDate('15.01.2027')).toBe('2027-01-15')
    expect(parseDate('2027-01-15')).toBe('2027-01-15')
    expect(parseDate('46402')).toBe('2027-01-15')
    expect(parseDate('31/02/2027')).toBeNull()
    expect(parseDate('bientôt')).toBeNull()
  })

  it('suit un document de la diffusion au visa', () => {
    const today = '2027-01-20'
    expect(docState(row({ planned: '2027-02-01' }), parties, today).state).toBe('todo')
    expect(docState(row({ planned: '2027-01-10' }), parties, today).state).toBe('late')
    expect(docState(row({ sent: '2027-01-10', visas: { ARC: { s: 'VSO' } } }), parties, today)).toEqual({ state: 'review', done: 1, needed: 2 })
    expect(docState(row({ sent: '2027-01-10', visas: { ARC: { s: 'VSO' }, BC: { s: 'VAO' } } }), parties, today).state).toBe('ok')
    expect(docState(row({ sent: '2027-01-10', visas: { ARC: { s: 'VSO' }, BC: { s: 'SO' } } }), parties, today).state).toBe('ok')
    expect(docState(row({ sent: '2027-01-10', visas: { ARC: { s: 'REF' } } }), parties, today).state).toBe('refused')
  })

  it('ne compte plus un visa donné avant une rediffusion', () => {
    const r = row({ sent: '2027-02-01', indice: 'B', visas: { ARC: { s: 'REF', d: '2027-01-20' }, BC: { s: 'VSO', d: '2027-02-03' } } })
    expect(docState(r, parties, '2027-02-05')).toEqual({ state: 'review', done: 1, needed: 2 })
    expect(nextIndice('A')).toBe('B')
    expect(nextIndice('3')).toBe('4')
    expect(nextIndice('')).toBe('B')
  })

  it('calcule la date limite à rebours du besoin chantier', () => {
    expect(addDays('2027-03-01', -1)).toBe('2027-02-28')
    // 6 semaines de visa + 2 semaines de commande par défaut
    expect(limitDate(row({ need: '2027-06-01' }), 6)).toBe('2027-04-06')
    expect(limitDate(row({ need: '2027-06-01', supply: 6 }), 6)).toBe('2027-03-09')
    expect(beyondLimit(row({ need: '2027-06-01', planned: '2027-04-10' }), 6)).toBe(true)
    expect(beyondLimit(row({ need: '2027-06-01', planned: '2027-04-01' }), 6)).toBe(false)
  })

  it('résume l’avancement en ignorant les lignes vides', () => {
    const k = kpis([row({ planned: '2027-01-01' }), row({ sent: '2027-01-02', visas: { ARC: { s: 'VSO' }, BC: { s: 'VSO' } } }), newRow()], parties, 6, '2027-01-20')
    expect(k).toMatchObject({ total: 2, sent: 1, ok: 1, late: 1, progress: 0.5 })
  })

  it('nettoie les lignes venues de la base', () => {
    const [r] = normalizeRows([{ id: 'x', title: 'Note', planned: 'pas une date', visas: { BC: { s: 'VSO', d: '2027-01-01' }, ARC: { s: 'n’importe' } }, supply: 'deux' }])
    expect(r).toMatchObject({ id: 'x', title: 'Note', planned: null, supply: null, visas: { BC: { s: 'VSO', d: '2027-01-01' } } })
    expect(normalizeRows('rien')).toEqual([])
  })

  it('donne une clé courte et unique aux intervenants ajoutés', () => {
    expect(partyKey('Bureau d’études structure', [])).toBe('BDS')
    expect(partyKey('Bureau de contrôle', ['BDC'])).toBe('BDC2')
  })
})
