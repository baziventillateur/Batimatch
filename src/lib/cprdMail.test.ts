import { describe, expect, it } from 'vitest'
import { DEFAULT_PARTIES, type CprdRow } from './cprd'
import { composeCprdMail, handOf, pointOf } from './cprdMail'

const row = (o: Partial<CprdRow>): CprdRow => ({ id: 'r', ref: 'GO-01', title: 'Plan', kind: 'Plan', trigram: 'BDO', indice: 'A', planned: null, sent: null, need: null, supply: null, note: '', link: '', visas: {}, ...o })
const base = { project: 'Clos des Lilas', lot: '02 – Gros œuvre', company: 'BDO', eg: 'Léon Grosse', lead: { name: 'Paul Martin', phone: '06 00 00 00 00' }, sender: 'Samy K', message: '', due: '2027-01-15', today: '2027-01-10' }

describe('e-mails du CPRD', () => {
  it('fait le point : retards, semaine, refus', () => {
    const rows = [
      row({ id: 'a', ref: 'GO-01', planned: '2027-01-05' }),
      row({ id: 'b', ref: 'GO-02', planned: '2027-01-14' }),
      row({ id: 'c', ref: 'GO-03', planned: '2027-01-02', sent: '2027-01-02', visas: { BC: { s: 'REF', d: '2027-01-06' } } }),
      row({ id: 'd', ref: 'GO-04', planned: '2027-03-01' }),
    ]
    const p = pointOf(rows, DEFAULT_PARTIES, 'validated', '2027-01-10')
    expect(p.late.map((x) => x.ref)).toEqual(['GO-01'])
    expect(p.soon.map((x) => x.ref)).toEqual(['GO-02'])
    expect(p.refused.map((x) => x.ref)).toEqual(['GO-03'])
    expect(handOf({ status: 'validated', members: 1, rows, parties: DEFAULT_PARTIES }, '2027-01-10')).toMatchObject({ hand: 'company', label: '1 en retard · 1 refusé', urgent: true })
    const m = composeCprdMail({ ...base, kind: 'point', point: p })!
    expect(m.subject).toBe('CPRD · Clos des Lilas · Lot 02 – Gros œuvre : 1 en retard, 1 à diffuser cette semaine, 1 refusé')
    expect(m.lists.map((l) => l.icon)).toEqual(['⏰', '📅', '✗'])
    expect(m.paragraphs.at(-1)).toBe('Votre interlocuteur : Paul Martin, 06 00 00 00 00.')
  })

  it('relance du lundi : rien à faire, rien ne part', () => {
    const p = pointOf([row({ planned: '2027-03-01' })], DEFAULT_PARTIES, 'validated', '2027-01-10')
    expect(composeCprdMail({ ...base, kind: 'weekly', point: p })).toBeNull()
    expect(composeCprdMail({ ...base, kind: 'weekly', point: { ...p, status: 'proposed' } })).toBeNull()
  })

  it('invitation, à reprendre, refus regroupés, équipe', () => {
    const inv = composeCprdMail({ ...base, kind: 'invite', message: 'Merci !' })!
    expect(inv.subject).toMatch(/vos documents à planifier$/)
    expect(inv.paragraphs[0]).toMatch(/avant le 15\/01\/2027/)
    expect(inv.quote).toEqual({ who: 'Samy K', text: 'Merci !' })
    expect(composeCprdMail({ ...base, kind: 'rework', message: 'Ajoutez les notes de calcul' })!.quote?.text).toBe('Ajoutez les notes de calcul')
    expect(composeCprdMail({ ...base, kind: 'refused', refs: ['GO-21 B', 'GO-22 A', 'GO-30 A', 'GO-31 A'] })!.subject).toMatch(/4 documents refusés : GO-21 B, GO-22 A, GO-30 A…$/)
    expect(composeCprdMail({ ...base, kind: 'team', role: 'admin' })!.subject).toBe('Samy K vous ajoute à l’équipe CPRD : Clos des Lilas')
  })
})
