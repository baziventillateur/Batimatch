import { describe, expect, it } from 'vitest'
import {
  BASE_TEMPLATE,
  DEFAULT_FQR_CODES,
  answerParties,
  expectedAnswers,
  fqrKpis,
  fqrRef,
  fqrSegments,
  fqrState,
  fqrSubject,
  matchesFqrFilter,
  newBlockId,
  nextFqrIndice,
  normalizeFqrCodes,
  normalizeRecipients,
  normalizeTemplate,
  recipientsText,
  answerSkipped,
  companyTrigram,
  defaultDueDate,
  fqrWeekly,
  fqrToChase,
  hasPlanningImpact,
  missingSegments,
  partyStates,
  waitingByRecipient,
  fqrDaysLeft,
  isAnswered,
  myFqrState,
  pendingParties,
  type FqrItem,
} from './fqr'

const item = (p: Partial<FqrItem> = {}): FqrItem => ({
  id: 'f1',
  project_id: 'p1',
  number: 1,
  indice: '1',
  ref: '',
  subject: '',
  status: 'sent',
  template: BASE_TEMPLATE,
  values: {},
  recipients: [{ email: 'moe@nove.fr', name: 'Moe', company: 'NOVE', party: 'MOE' }],
  copies: '',
  due_date: '2026-12-26',
  sent_at: '2026-12-11T09:00:00Z',
  answered_at: null,
  closed_at: null,
  replaced_by: null,
  created_at: '2026-12-11T09:00:00Z',
  updated_at: '2026-12-11T09:00:00Z',
  version: 1,
  role: 'manager',
  ...p,
})

describe('FQR', () => {
  it('modèle de base et modèle relu', () => {
    expect(answerParties(BASE_TEMPLATE)).toEqual(['MOE', 'MOA'])
    const t = normalizeTemplate({ name: ' Mon modèle ', blocks: [{ id: 'a', type: 'text', label: 'Constat' }, { id: 'a', type: 'answer', label: '' }, { type: 'inconnu' }] })
    expect(t.name).toBe('Mon modèle')
    expect(t.blocks.map((b) => [b.id, b.type, b.label, b.party])).toEqual([
      ['a', 'text', 'Constat', undefined],
      ['a-1', 'answer', 'Réponse', 'MOE'],
    ])
    // Modèle vide : celui de base
    expect(normalizeTemplate({ blocks: [] }).blocks.length).toBe(BASE_TEMPLATE.blocks.length)
    expect(newBlockId(BASE_TEMPLATE, 'text')).toBe('text1')
  })

  it('code GED : morceaux vides sautés, n° sur 4 chiffres, indice', () => {
    const codes = normalizeFqrCodes({ ...DEFAULT_FQR_CODES, segments: DEFAULT_FQR_CODES.segments.map((s) => (s.key === 'emet' ? { ...s, value: 'eif' } : s)) })
    expect(fqrRef(codes, 1, '1')).toBe('EXE-EIF-EG-FQR-0001-1')
    expect(fqrSegments(codes, 12, 'b').map((s) => s.text)).toEqual(['EXE', 'EIF', 'EG', '', 'FQR', '0012', 'B'])
    expect(normalizeFqrCodes({}).segments.length).toBe(DEFAULT_FQR_CODES.segments.length)
    expect(normalizeFqrCodes({ segments: [{ key: 'phase', label: 'Phase', value: 'exe ' }], sep: '_', digits: 3 })).toEqual({
      segments: [
        { key: 'phase', label: 'Phase', value: 'EXE' },
        { key: 'num', label: 'N° de doc' },
      ],
      sep: '_',
      digits: 3,
      delay: 15,
      indiceStart: '1',
    })
    expect(normalizeFqrCodes({ delay: 21, indiceStart: 'A', logo: 'p/x/logo.png', people: [{ email: 'A@b.fr', name: 'A', party: 'moe' }] })).toMatchObject({
      delay: 21,
      indiceStart: 'A',
      logo: 'p/x/logo.png',
      people: [{ email: 'a@b.fr', party: 'MOE' }],
    })
  })

  it('état de suivi : attente, partielle, retard, répondue, clôturée, ancien indice', () => {
    const today = '2026-12-20'
    expect(fqrState(item({ status: 'draft' }), today).state).toBe('draft')
    expect(fqrState(item(), today)).toEqual({ state: 'waiting', done: 0, needed: 1 })
    expect(fqrState(item(), '2026-12-28').state).toBe('late')
    expect(fqrState(item({ values: { moe: { text: 'Voir plan B' } } }), '2026-12-28')).toEqual({ state: 'answered', done: 1, needed: 1 })
    const two = item({ recipients: [...item().recipients, { email: 'moa@x.fr', name: 'Moa', party: 'MOA' }], values: { moe: { images: ['a.png'] } } })
    expect(fqrState(two, today)).toEqual({ state: 'partial', done: 1, needed: 2 })
    expect(expectedAnswers(two).map((b) => b.id)).toEqual(['moe', 'moa'])
    expect(fqrState(item({ status: 'closed' }), today).state).toBe('closed')
    expect(fqrState(item({ replaced_by: 'f2' }), today).state).toBe('old')
  })

  it('avis du client non sollicité : la réponse du maître d’ouvrage devient sans objet', () => {
    const today = '2026-12-20'
    const two = item({ recipients: [...item().recipients, { email: 'moa@x.fr', name: 'Moa', company: 'DTA', party: 'MOA' }] })
    expect(fqrState({ ...two, values: { moe: { text: 'OK', check: false } } }, today)).toEqual({ state: 'answered', done: 1, needed: 1 })
    expect(answerSkipped({ ...two, values: { moe: { text: 'OK', check: false } } }, 'moa')?.id).toBe('moe')
    expect(fqrState({ ...two, values: { moe: { text: 'OK', check: true } } }, today)).toEqual({ state: 'partial', done: 1, needed: 2 })
    expect(pendingParties({ ...two, values: { moe: { text: 'OK', check: true } } })).toEqual(['MOA'])
    expect(isAnswered({ files: [{ path: 'a.pdf', name: 'Plan.pdf', size: 10 }] })).toBe(true)
    // Destinataire : sa propre réponse
    const mine = { ...two, role: 'recipient' as const, my_parties: ['MOE'] }
    expect([myFqrState(mine, today), myFqrState(mine, '2026-12-28'), myFqrState({ ...mine, values: { moe: { text: 'ok' } } }, today), myFqrState({ ...mine, my_parties: ['BC'] }, today)]).toEqual([
      'todo',
      'late',
      'done',
      'none',
    ])
    expect(fqrDaysLeft(two, today)).toBe(6)
  })

  it('code saisi sur chaque FQR, trigramme, état par destinataire', () => {
    const codes = normalizeFqrCodes({ ...DEFAULT_FQR_CODES, segments: DEFAULT_FQR_CODES.segments.map((s) => (s.key === 'loc' ? { ...s, each: true, options: ['zz', 'B1', 'b1'] } : s)) })
    expect(codes.segments.find((s) => s.key === 'loc')).toMatchObject({ each: true, options: ['ZZ', 'B1'] })
    expect(fqrRef(codes, 1, '1', { 'code-loc': { text: 'b1' } })).toBe('EXE-EG-B1-FQR-0001-1')
    expect(missingSegments(codes, {}).map((s) => s.key)).toEqual(['loc'])
    expect([companyTrigram('Léon Grosse'), companyTrigram('Eurovia'), companyTrigram('S A R L Dupont & Fils')]).toEqual(['LGR', 'EUR', 'DFI'])
    const two = item({ recipients: [...item().recipients, { email: 'moa@x.fr', name: 'Moa', company: 'DTA', party: 'MOA' }, { email: 'cc@x.fr', name: 'Cc', party: 'COPIE' }] })
    expect(recipientsText(two.recipients)).toBe('NOVE / DTA')
    expect(partyStates({ ...two, values: { moe: { text: 'ok' } } }, '2026-12-28').map((p) => `${p.who}:${p.state}`)).toEqual(['NOVE:done', 'DTA:late'])
    expect(waitingByRecipient([{ ...two, values: { moe: { text: 'ok' } } }], '2026-12-28')).toMatchObject([{ who: 'DTA', party: 'MOA', waiting: 1, late: 1, worst: 2, avg: null }])
    expect([
      hasPlanningImpact({ ...two, template: { ...two.template, blocks: [{ id: 'p', type: 'field', label: 'Impact planning' }] }, values: { p: { text: '2 semaines' } } }),
      hasPlanningImpact({ ...two, template: { ...two.template, blocks: [{ id: 'p', type: 'field', label: 'Impact planning' }] }, values: { p: { text: 'à définir' } } }),
    ]).toEqual([true, false])
    expect(defaultDueDate('2026-12-28')).toBe('2027-01-12')
  })

  it('indicateurs et filtres du registre', () => {
    const today = '2026-12-28'
    const items = [
      item({ id: 'a', status: 'draft' }),
      item({ id: 'b' }),
      item({ id: 'c', due_date: '2027-01-10' }),
      item({ id: 'd', status: 'answered', values: { moe: { text: 'ok' } }, answered_at: '2026-12-15T09:00:00Z' }),
      item({ id: 'e', status: 'closed' }),
      item({ id: 'f', replaced_by: 'b' }),
    ]
    expect(fqrKpis(items, today)).toEqual({ total: 5, draft: 1, waiting: 2, late: 1, answered: 1, closed: 1, sent: 4, avgDays: 4, onTimePct: 100 })
    const weeks = fqrWeekly(items, today, 2)
    expect(weeks.length).toBe(3)
    expect(weeks[2]).toMatchObject({ week: '2026-12-28', now: true })
    expect(weeks[2].late).toBe(1)
    expect(fqrToChase(items, today).map((f) => f.id)).toEqual(['b'])
    expect(items.filter((f) => matchesFqrFilter(f, 'late', today)).map((f) => f.id)).toEqual(['b'])
    expect(items.filter((f) => matchesFqrFilter(f, 'waiting', today)).map((f) => f.id)).toEqual(['b', 'c'])
  })

  it('destinataires, objet, indice suivant', () => {
    expect(normalizeRecipients([{ email: ' MOE@Nove.fr ', name: 'Jean', company: 'NOVE', party: 'moe' }, { email: 'moe@nove.fr' }, { email: 'bad' }])).toEqual([
      { email: 'moe@nove.fr', name: 'Jean', company: 'NOVE', party: 'MOE' },
    ])
    expect(
      recipientsText([
        { email: 'a@x.fr', name: 'A', company: 'NOVE', party: 'MOE' },
        { email: 'b@x.fr', name: 'B', company: 'DTA', party: 'MOA' },
      ]),
    ).toBe('NOVE / DTA')
    expect(fqrSubject({ template: BASE_TEMPLATE, values: { ouvrage: { text: ' Limite de  propriété ' } } })).toBe('Limite de propriété')
    expect(fqrSubject({ template: BASE_TEMPLATE, values: { constat: { text: 'Têtes de pieux' } } })).toBe('Têtes de pieux')
    expect([nextFqrIndice('1'), nextFqrIndice('A'), nextFqrIndice('')]).toEqual(['2', 'B', '2'])
  })
})
