import { describe, expect, it } from 'vitest'
import { orderNo, duplicateNums, freeNumAfter, chainOf, cmpIndice, insertIndice, newIndiceRow, recognizeFile, versionIndex, DEFAULT_PARTIES, addDays, nextIndice, beyondLimit, docState, inPeriod, kpis, limitDate, mergeVisible, newRow, normalizeLink, normalizeRows, parseDate, partyKey, safeHref, stampRows, toggleStaff, autoRefs, canBeHeading, codesUsage, isDoc, newHeading, pruneHeadings, toDocument, toHeading, DEFAULT_FORMAT, lotCodes, normalizeFields, normalizeFormat, refExample, refNumberText, duplicateRefs, fullRef, fullRefParts, mergeCodes, normalizeCodes, parseCodes, rowsChange, sheetLotCode, lotKey, findLotCode, lotCodeLike, projectLots, isLotNumber, foldText, lotText, settleLotCode, type CprdRow } from './cprd'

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

  it('reporte dans la liste complète ce qui change dans la grille filtrée', () => {
    const [a, b, c, d] = ['a', 'b', 'c', 'd'].map((id) => row({ id, title: id }))
    const all = [a, b, c, d]
    const before = [b, d] // filtre actif : b et d visibles
    const n1 = row({ id: 'n1' })
    const n0 = row({ id: 'n0' })
    // b modifié, d supprimé, n1 ajouté après b, n0 ajouté en tête
    const after = [n0, { ...b, title: 'B' }, n1]
    expect(mergeVisible(all, before, after).map((r) => `${r.id}:${r.title}`)).toEqual(['a:a', 'n0:Plan', 'b:B', 'n1:Plan', 'c:c'])
    // Rien de visible : les nouvelles lignes vont à la fin
    expect(mergeVisible(all, [], [n1]).map((r) => r.id)).toEqual(['a', 'b', 'c', 'd', 'n1'])
  })

  it('date et signe les lignes modifiées seulement', () => {
    const a = row({ id: 'a' })
    const b = row({ id: 'b' })
    const blank = { ...newRow(), id: 'z' }
    const out = stampRows([a, b], [a, { ...b, sent: '2027-01-02' }, blank, row({ id: 'c' })], 'Ideup', '2027-01-02T10:00:00.000Z')
    expect(out[0]).toBe(a)
    expect(out[1].mod).toBe('2027-01-02T10:00:00.000Z')
    expect(out[1].mod_by).toBe('Ideup')
    expect(out[2].mod).toBeUndefined()
    expect(out[3].mod_by).toBe('Ideup')
    // Même contenu dans un nouvel objet : pas de nouvelle date
    expect(stampRows([out[1]], [{ ...out[1] }], 'EG', '2027-02-01T00:00:00.000Z')[0].mod).toBe('2027-01-02T10:00:00.000Z')
  })

  it('filtre par période', () => {
    const t = '2027-03-10'
    expect(inPeriod('2027-03-10', 'today', t)).toBe(true)
    expect(inPeriod('2027-03-04', 'last7', t)).toBe(true)
    expect(inPeriod('2027-03-03', 'last7', t)).toBe(false)
    expect(inPeriod('2027-03-16', 'next7', t)).toBe(true)
    expect(inPeriod('2027-02-09', 'last30', t)).toBe(true)
    expect(inPeriod('2027-02-08', 'last30', t)).toBe(false)
    expect(inPeriod('2027-03-17', 'next7', t)).toBe(false)
    expect(inPeriod(null, 'today', t)).toBe(false)
  })

  it('ne rend cliquables que les liens http(s)', () => {
    expect(normalizeLink('www.idcapture.fr/doc/12')).toBe('https://www.idcapture.fr/doc/12')
    expect(normalizeLink(' https://x.fr ')).toBe('https://x.fr')
    expect(normalizeLink('voir GED')).toBe('voir GED')
    expect(safeHref('javascript:alert(1)')).toBeNull()
    expect(safeHref('voir GED')).toBeNull()
    expect(safeHref('https://x.fr/a b')).toBe('https://x.fr/a%20b')
    expect(normalizeRows([{ id: 'a', link: 'https://x.fr', mod: '2027-01-01T10:00:00Z', mod_by: 'EG' }])[0]).toMatchObject({ link: 'https://x.fr', mod: '2027-01-01T10:00:00Z', mod_by: 'EG' })
    expect(normalizeRows([{ id: 'a', mod: 'hier' }])[0].mod).toBeNull()
  })

  it('garde chaque indice sur sa propre ligne, l’ancien sous le nouveau', () => {
    const a = row({ id: 'a', ref: 'GO-021', indice: 'A', sent: '2027-01-02', visas: { BC: { s: 'REF', d: '2027-01-10' }, ACO: { s: 'SO', d: null } } })
    const other = row({ id: 'x', ref: 'GO-030' })
    const b = newIndiceRow(a, { indice: 'B', sent: '2027-01-20', planned: '2027-01-20' })
    expect(b).toMatchObject({ prev: 'a', ref: 'GO-021', indice: 'B', sent: '2027-01-20', visas: { ACO: { s: 'SO', d: null } } })
    expect(b.visas.BC).toBeUndefined()
    let rows = insertIndice([other, a], a, b)
    expect(rows.map((r) => r.id)).toEqual(['x', b.id, 'a'])
    const c = newIndiceRow(b, { indice: 'C', sent: null, planned: '2027-02-01' })
    rows = insertIndice(rows, b, c)
    const v = versionIndex(rows)
    expect(chainOf(v, 'a').map((r) => r.indice)).toEqual(['A', 'B', 'C'])
    expect(chainOf(v, c.id).map((r) => r.indice)).toEqual(['A', 'B', 'C'])
    expect([...v.next.keys()].sort()).toEqual(['a', b.id].sort())
    // Les indicateurs ne comptent que l’indice en cours
    expect(kpis(rows, DEFAULT_PARTIES, 6, '2027-02-10')).toMatchObject({ total: 2, refused: 0, late: 1 })
    expect(cmpIndice('B', 'C')).toBeLessThan(0)
    expect(cmpIndice('Z', 'AA')).toBeLessThan(0)
    expect(cmpIndice('2', '10')).toBeLessThan(0)
    expect(cmpIndice('B', '2')).toBeNull()
  })

  it('reconnaît un PDF par son nom', () => {
    const rows = [row({ id: '1', ref: 'GO-021' }), row({ id: '2', ref: 'GO-02' }), row({ id: '3', ref: 'ELE-004' })]
    expect(recognizeFile('GO-021_C.pdf', rows)).toMatchObject({ row: { id: '1' }, indice: 'C' })
    expect(recognizeFile('GO021 ind B.pdf', rows)).toMatchObject({ row: { id: '1' }, indice: 'B' })
    expect(recognizeFile('go-02 indice D.PDF', rows)).toMatchObject({ row: { id: '2' }, indice: 'D' })
    expect(recognizeFile('ELE-004 colonne montante.pdf', rows)).toMatchObject({ row: { id: '3' }, indice: null })
    expect(recognizeFile('Plan RDC.pdf', rows)).toEqual({ row: null, indice: null })
    expect(recognizeFile('GO0210.pdf', [rows[0]]).row).toBeNull()
    // Deux lettres ne font un indice qu'annoncées (« ind AA ») : « SS » (sous-sol) ou « Coupe AA » n'en sont pas
    expect(recognizeFile('GO-021 Plan coffrage SS.pdf', rows)).toMatchObject({ row: { id: '1' }, indice: null })
    expect(recognizeFile('GO-021 Coupe AA.pdf', rows).indice).toBeNull()
    expect(recognizeFile('GO-021 ind AA.pdf', rows).indice).toBe('AA')
    expect(recognizeFile('GO-021 rev C.pdf', rows).indice).toBe('C')
    expect(recognizeFile('GO-02.pdf', rows)).toMatchObject({ row: { id: '2' }, indice: null })
    expect(recognizeFile('GO-021_3.pdf', rows).indice).toBe('3')
  })
})

describe('toggleStaff : plusieurs responsables par entreprise', () => {
  it('ajoute, retire et garde toujours un interlocuteur', () => {
    expect(toggleStaff(null, [], 'a')).toEqual({ lead_id: 'a', helpers: [] })
    expect(toggleStaff('a', [], 'b')).toEqual({ lead_id: 'a', helpers: ['b'] })
    expect(toggleStaff('a', ['b', 'c'], 'b')).toEqual({ lead_id: 'a', helpers: ['c'] })
    expect(toggleStaff('a', ['b', 'c'], 'a')).toEqual({ lead_id: 'b', helpers: ['c'] })
    expect(toggleStaff('a', [], 'a')).toBeNull()
  })
})

describe('codification du projet', () => {
  it('lit les codes saisis d’un coup, plages comprises', () => {
    expect(parseCodes('PLA Plan, COF = Coffrage; fer : Ferraillage')).toEqual([
      { code: 'PLA', label: 'Plan' },
      { code: 'COF', label: 'Coffrage' },
      { code: 'FER', label: 'Ferraillage' },
    ])
    expect(parseCodes('R0-R3').map((c) => c.code)).toEqual(['R0', 'R1', 'R2', 'R3'])
    expect(parseCodes('LOT04 à LOT06').map((c) => c.code)).toEqual(['LOT04', 'LOT05', 'LOT06'])
    expect(parseCodes('lot4-5').map((c) => c.code)).toEqual(['LOT4', 'LOT5'])
    expect(parseCodes('TT').map((c) => c.code)).toEqual(['TT'])
  })
  it('nettoie les listes relues et garde l’ordre sans doublon', () => {
    expect(normalizeCodes({ types: [{ code: ' pla ', label: ' Plan ' }, { code: 'PLA' }, 'cof'], lots: 'x' })).toMatchObject({ types: [{ code: 'PLA', label: 'Plan' }, { code: 'COF', label: '' }], lots: [], levels: [], format: null })
    expect(mergeCodes([{ code: 'R0', label: '' }], [{ code: 'R0', label: 'RDC' }, { code: 'R1', label: '' }])).toEqual([{ code: 'R0', label: 'RDC' }, { code: 'R1', label: '' }])
    expect(lotCodes([{ code: 'Lot 8', name: 'Étanchéité' }, { code: '', name: 'Divers' }])).toEqual([{ code: 'LOT08', label: 'Étanchéité' }])
  })
  it('garde le lot et le niveau des documents relus et des nouveaux indices', () => {
    const [r] = normalizeRows([{ id: 'x', title: 'Plan', lot: 'LOT11', level: ' R1 ' }, { id: 'y', lot: '' }])
    expect([r.lot, r.level]).toEqual(['LOT11', 'R1'])
    expect('lot' in normalizeRows([{ id: 'y', lot: '' }])[0]).toBe(false)
    const n = newIndiceRow(r, { indice: 'B', sent: null, planned: '2027-01-01' })
    expect([n.lot, n.level]).toEqual(['LOT11', 'R1'])
  })
})

describe('annuler / rétablir et lot de la fiche', () => {
  const a = { ...row({ id: 'a', ref: 'PLB-001' }), planned: '2027-01-15' }
  const b = row({ id: 'b', ref: 'PLB-002' })
  it('décrit le changement en clair', () => {
    expect(rowsChange([a, b], [{ ...a, planned: '2027-01-22' }, b]).text).toBe('PLB-001 · prévu le')
    expect(rowsChange([a], [a, b])).toEqual({ text: 'PLB-002 ajoutée', ids: ['b'] })
    expect(rowsChange([a, b], [a]).text).toBe('PLB-002 supprimée')
    expect(rowsChange([a, b], [b, a]).text).toBe('ordre des lignes')
    expect(rowsChange([a, b], [{ ...a, lot: 'LOT11' }, { ...b, lot: 'LOT11' }]).text).toBe('2 lignes modifiées')
  })
  it('retrouve le code du lot de la fiche dans la codification', () => {
    const lots = [{ code: 'LOT11', label: 'Plomberie' }, { code: 'LOT02', label: 'Gros œuvre' }]
    expect(sheetLotCode('11 – Plomberie', lots)).toBe('LOT11')
    expect(sheetLotCode('Gros œuvre', lots)).toBe('LOT02')
    expect(sheetLotCode('08 – Étanchéité', lots)).toBe('')
    expect(sheetLotCode(null, lots)).toBe('')
    expect(codesUsage([{ ...a, lot: 'LOT11' }, b], 'lot', 'LOT11')).toBe(1)
  })
  it('une seule liste de lots pour la Consultation et le CPRD', () => {
    // Le même lot, écrit de plusieurs façons
    expect(['Lot 04', 'L04', 'LOT4', '04', 'lot n°4', 'Lot N° 04'].map(lotKey)).toEqual(['4', '4', '4', '4', '4', '4'])
    expect([lotKey('L10A'), lotKey('VRD'), lotKey('Lot VRD'), lotKey('L00'), lotKey(''), lotKey(null)]).toEqual(['10A', 'VRD', 'VRD', '0', '', ''])
    expect(['L24', 'Lot VRD', 'GO', 'Électricité', 'gros oeuvre', ''].map(isLotNumber)).toEqual([true, true, true, false, false, false])
    expect(foldText(' Gros Œuvre ')).toBe('gros oeuvre')
    expect(lotText('L04 – Gros œuvre')).toBe('L04 – Gros œuvre')
    expect(lotText('LOT04 – GO')).toBe('LOT04 – GO')
    expect(lotText('11 – Plomberie')).toBe('Lot 11 – Plomberie')
    const list = [{ code: 'L00', label: 'Généralités' }, { code: 'L04', label: 'Gros œuvre' }, { code: 'L08', label: '' }]
    expect(findLotCode(list, 'Lot 4')?.code).toBe('L04')
    expect(findLotCode(list, 'Lot 5')).toBeUndefined()
    // Un nouveau lot s'écrit comme ceux de la liste
    expect([lotCodeLike('Lot 24', list), lotCodeLike('3', list), lotCodeLike('vrd', list), lotCodeLike('Lot VRD', list), lotCodeLike('Lot 8', [])]).toEqual(['L24', 'L03', 'VRD', 'VRD', 'LOT08'])
    // Saisie réglée à l'enregistrement : l'entrée de la liste, sinon écrite comme elle, sinon telle quelle
    expect(settleLotCode('4', list)).toEqual({ code: 'L04', entry: list[1] })
    expect(settleLotCode(' Lot 24 ', list)).toEqual({ code: 'L24' })
    expect(settleLotCode('Électricité', list)).toEqual({ code: 'Électricité' })
    expect(lotCodes([{ code: 'Lot 04', name: 'GO' }, { code: 'Lot 12', name: 'Peinture' }, { code: '12', name: 'doublon' }], list)).toEqual([{ code: 'L12', label: 'Peinture' }])
    // Chaque entrée reliée à la consultation du même numéro ; les consultations hors liste à la suite
    const cons = [{ id: 'c8', code: 'Lot 08', name: 'Étanchéité' }, { id: 'c9', code: 'Lot 9', name: 'Menuiseries' }, { id: 'cx', code: '', name: 'Divers' }]
    expect(projectLots(list, cons)).toEqual([
      { code: 'L00', label: 'Généralités', lot_id: null, lot_name: null, listed: true },
      { code: 'L04', label: 'Gros œuvre', lot_id: null, lot_name: null, listed: true },
      { code: 'L08', label: 'Étanchéité', lot_id: 'c8', lot_name: 'Étanchéité', listed: true },
      { code: 'Lot 9', label: 'Menuiseries', lot_id: 'c9', lot_name: 'Menuiseries', listed: false },
      { code: '', label: 'Divers', lot_id: 'cx', lot_name: 'Divers', listed: false },
    ])
    // Lot d'une fiche : le lot choisi d'abord, sinon rapproché de son nom, quelle que soit l'écriture
    expect(sheetLotCode('Lot 08 – Étanchéité', list)).toBe('L08')
    expect(sheetLotCode('Lot 08 – Étanchéité', list, 'L04')).toBe('L04')
    expect(sheetLotCode(null, list, 'Lot 0')).toBe('L00')
  })
})

describe('numérotation automatique', () => {
  const codes = { types: [{ code: 'PLA', label: 'Plan' }], lots: [], levels: [], fields: normalizeFields(undefined), format: DEFAULT_FORMAT }
  const doc = (id: string, o: Partial<CprdRow> = {}): CprdRow => ({ ...row({ id, ref: '' }), title: 'Plan', trigram: 'PLD', kind: 'PLA', lot: 'LOT11', level: 'R1', ...o })
  it('numérote un document dès sa désignation, à la suite de sa combinaison', () => {
    const out = autoRefs([], [doc('a', { ref: 'PLD-PLA-LOT11-R1-004' }), doc('b'), doc('c', { level: '' }), doc('d', { title: '' })], codes)
    expect(out.map((r) => r.ref)).toEqual(['PLD-PLA-LOT11-R1-004', 'PLD-PLA-LOT11-R1-005', 'PLD-PLA-LOT11-XX-001', ''])
    expect([out[0].ref_auto, out[1].ref_auto]).toEqual([undefined, true])
  })
  it('suit le type tant que le document n’est pas diffusé, garde un N° tapé', () => {
    const [a] = autoRefs([], [doc('a')], codes)
    const [b] = autoRefs([a], [{ ...a, kind: 'Plan', level: 'R2' }], codes)
    expect(b.ref).toBe('PLD-PLA-LOT11-R2-001')
    const sent = { ...b, sent: '2027-01-10' }
    expect(autoRefs([sent], [{ ...sent, level: 'R3' }], codes)[0].ref).toBe('PLD-PLA-LOT11-R2-001')
    const typed = autoRefs([b], [{ ...b, ref: 'GO-12' }], codes)[0]
    expect([typed.ref, typed.ref_auto]).toEqual(['GO-12', undefined])
    expect(autoRefs([typed], [{ ...typed, level: 'R4' }], codes)[0].ref).toBe('GO-12')
    expect(autoRefs([typed], [{ ...typed, ref: '' }], codes)[0].ref).toBe('PLD-PLA-LOT11-R2-001')
    // Renuméroter aussi les N° tapés hors format, sauf un document diffusé
    const all = autoRefs([], [typed, { ...doc('z', { ref: 'OLD-1', sent: '2027-01-01' }) }], codes, true)
    expect(all.map((r) => r.ref)).toEqual(['PLD-PLA-LOT11-R2-001', 'OLD-1'])
  })
  it('à la suite pour toute la fiche, préfixe projet, réindiçage figé', () => {
    // Codification de la v1.64 (format.parts, préfixe projet) relue en champs
    const fmt = normalizeCodes({ types: codes.types, format: { parts: ['prefix', 'kind'], count: 'sheet', prefix: 'til', digits: 2, sep: '_', joker: 'XX' } })
    expect(fmt.fields.map((x) => `${x.key}${x.inRef ? '' : '-'}`)).toEqual(['cprojet', 'kind', 'num', 'trigram-', 'lot-', 'level-', 'indice-'])
    const out = autoRefs([], [doc('a'), doc('b', { kind: 'NDC' })], fmt)
    expect(out.map((r) => r.ref)).toEqual(['TIL_PLA_01', 'TIL_NDC_02'])
    expect(autoRefs([out[1]], [{ ...out[1], kind: 'DET' }], fmt)[0].ref).toBe('TIL_DET_02')
    const b2 = { ...doc('b2', { prev: 'a', ref: out[0].ref }), kind: 'DET' }
    expect(autoRefs([out[0]], [out[0], b2], fmt).map((r) => r.ref)).toEqual(['TIL_PLA_01', 'TIL_PLA_01'])
    expect(refExample(fmt)).toBe('TIL_PLA_01')
    expect(normalizeFormat({ sep: '/', digits: 9 })).toEqual({ sep: '-', digits: 3, joker: '', count: 'combo' })
  })
  it('codification façon GED : champs fixes, liste ajoutée, n° d’ordre au milieu', () => {
    const ged = normalizeCodes({
      types: [{ code: 'PLA' }],
      lots: [{ code: 'L19' }],
      levels: [{ code: 'R1' }],
      fields: [
        { key: 'cptvx', label: 'Ptvx', mode: 'fixed', value: '75nPAR2' },
        { key: 'cei', label: 'EI', mode: 'fixed', value: '8052' },
        { key: 'cphase', label: 'Phase', mode: 'fixed', value: 'EXE' },
        { key: 'lot', label: 'Lot' },
        { key: 'trigram', label: 'Ent' },
        { key: 'kind', label: 'Type' },
        { key: 'cbat', label: 'Bat', mode: 'list', codes: [{ code: '001' }] },
        { key: 'level', label: 'Niv' },
        { key: 'num', label: 'Num' },
        { key: 'cetat', label: 'Etat', mode: 'fixed', value: 'NC', inRef: false },
      ],
      format: { sep: '-', digits: 3, joker: 'XX' },
    })
    expect(refExample(ged, 'FLI')).toBe('75NPAR2-8052-EXE-L19-FLI-PLA-001-R1-001')
    const r = doc('g', { trigram: 'FLI', kind: 'PLA', lot: 'L19', level: 'R1', extra: { cbat: '001' } })
    const [a, b] = autoRefs([], [r, { ...r, id: 'h' }], ged)
    expect([a.ref, b.ref]).toEqual(['75NPAR2-8052-EXE-L19-FLI-PLA-001-R1-001', '75NPAR2-8052-EXE-L19-FLI-PLA-001-R1-002'])
    // Le n° d'ordre est relu à sa place : un N° tapé au format compte, l'ordre continue
    const typed = { ...r, id: 'i', ref: '75NPAR2-8052-EXE-L19-FLI-PLA-001-R1-201' }
    expect(autoRefs([], [typed, { ...r, id: 'j' }], ged)[1].ref).toBe('75NPAR2-8052-EXE-L19-FLI-PLA-001-R1-202')
    // N° imposé (colonne Num) : il remplace le n° d'ordre, même sur un N° tapé ou diffusé ; effacé, le n° automatique revient
    const forced = autoRefs([a], [{ ...a, num: '201' }], ged)[0]
    expect(forced.ref).toBe('75NPAR2-8052-EXE-L19-FLI-PLA-001-R1-201')
    const sentManual = { ...r, id: 'k', ref: 'ANCIEN-12', sent: '2027-01-02' }
    expect(autoRefs([sentManual], [{ ...sentManual, num: '7' }], ged)[0].ref).toBe('75NPAR2-8052-EXE-L19-FLI-PLA-001-R1-007')
    const back = autoRefs([forced, b], [{ ...forced, num: undefined }, b], ged)[0]
    expect(back.ref).toBe('75NPAR2-8052-EXE-L19-FLI-PLA-001-R1-003')
    // Le n° imposé tient quand le niveau change
    expect(autoRefs([forced], [{ ...forced, level: 'R2' }], ged)[0].ref).toBe('75NPAR2-8052-EXE-L19-FLI-PLA-001-R2-201')
    expect(refNumberText(forced.ref, ged)).toBe('201')
    expect(duplicateRefs([forced, { ...forced, id: 'z' }, { ...b, ref: 'X' }], new Set()).has(forced.ref)).toBe(true)
    expect(normalizeRows([{ id: 'n', num: ' 2a01 ' }])[0].num).toBe('201')
    // Champs d'origine absents : ajoutés hors N°
    expect(ged.fields.map((x) => x.key)).toEqual(['cptvx', 'cei', 'cphase', 'lot', 'trigram', 'kind', 'cbat', 'level', 'num', 'cetat', 'indice'])
    expect(ged.fields.at(-1)).toMatchObject({ key: 'indice', mode: 'indice', inRef: false })
    expect(fullRef(forced, ged)).toBe(forced.ref)
    expect(normalizeRows([{ id: 'x', extra: { cbat: ' 002 ', Evil: 'x', cvide: '' } }])[0].extra).toEqual({ cbat: '002' })
  })
  it('indice dans le N° : affiché et exporté, hors du N° enregistré', () => {
    const ged = normalizeCodes({
      types: [{ code: 'PLA' }],
      fields: [{ key: 'cptvx', label: 'Ptvx', mode: 'fixed', value: '75NPAR2' }, { key: 'trigram' }, { key: 'kind' }, { key: 'num' }, { key: 'indice', inRef: true }],
      format: { sep: '-', digits: 3, joker: 'XX' },
    })
    expect(refExample(ged, 'IDE')).toBe('75NPAR2-IDE-PLA-001-A')
    const [a, b] = autoRefs([], [doc('a', { trigram: 'IDE', kind: 'PLA', indice: 'B' }), doc('b', { trigram: 'IDE', kind: 'PLA' })], ged)
    // Le N° enregistré ne porte pas l'indice : le n° d'ordre continue, un nouvel indice garde le même N°
    expect([a.ref, b.ref]).toEqual(['75NPAR2-IDE-PLA-001', '75NPAR2-IDE-PLA-002'])
    expect(fullRef(a, ged)).toBe('75NPAR2-IDE-PLA-001-B')
    expect(fullRefParts(b, ged)).toEqual({ segs: ['75NPAR2', 'IDE', 'PLA', '002', 'XX'], ind: 4 })
    expect(refNumberText(a.ref, ged)).toBe('001')
    expect(fullRef(newIndiceRow(a, { indice: 'C', sent: null, planned: '2027-01-10' }), ged)).toBe('75NPAR2-IDE-PLA-001-C')
    // Indice placé avant le n° d'ordre : glissé à sa place ; N° tapé hors format : ajouté à la fin
    const mid = { ...ged, fields: [ged.fields[0], ged.fields[1], ged.fields[2], ged.fields[4], ged.fields[3]] }
    expect(fullRef(a, mid)).toBe('75NPAR2-IDE-PLA-B-001')
    expect(fullRef({ ...a, ref: 'GO-12' }, ged)).toBe('GO-12-B')
    // Sans format, ou indice hors N° : le N° tel quel
    expect(fullRef(a, { ...ged, format: null })).toBe(a.ref)
    expect(fullRef(a, { ...ged, fields: ged.fields.map((f) => ({ ...f, inRef: f.mode === 'indice' ? false : f.inRef })) })).toBe(a.ref)
  })
})

describe('lignes de titre', () => {
  const d = (id: string, o: Partial<CprdRow> = {}): CprdRow => ({ ...row({ id, ref: id.toUpperCase() }), title: `Doc ${id}`, ...o })
  const h = (id: string, title: string): CprdRow => ({ ...newHeading(), id, title })
  it('un titre n’est pas un document : ni compté, ni numéroté', () => {
    const rows = [h('t1', 'Fondations'), d('a'), d('b')]
    expect(rows.map(isDoc)).toEqual([false, true, true])
    expect(kpis(rows, [], 6).total).toBe(2)
    const codes = normalizeCodes({ fields: [{ key: 'kind' }, { key: 'num' }], format: { sep: '-', digits: 3, joker: 'XX' } })
    expect(autoRefs([], [h('t1', 'Fondations'), d('c', { ref: '' })], codes).map((r) => r.ref)).toEqual(['', 'XX-001'])
  })
  it('sous un filtre, un titre suit sa section', () => {
    const rows = [h('t1', 'Fondations'), d('a'), h('t2', 'Superstructure'), h('t3', 'Toiture'), d('b')]
    expect(pruneHeadings([rows[0], rows[2], rows[3], rows[4]]).map((r) => r.id)).toEqual(['t3', 'b'])
    expect(pruneHeadings([rows[0], rows[2]], (r) => r.id === 't2').map((r) => r.id)).toEqual(['t2'])
  })
  it('transforme une ligne en titre et inversement', () => {
    const a = d('a', { kind: 'PLA', lot: 'LOT04', planned: '2027-01-01', ref: 'X-001', ref_auto: true })
    const t = toHeading(a)
    expect([t.heading, t.title, t.kind, t.lot, t.planned, t.ref]).toEqual([true, 'Doc a', '', undefined, null, ''])
    const back = toDocument(t, 'IDE')
    expect([back.heading, back.title, back.trigram]).toEqual([undefined, 'Doc a', 'IDE'])
    expect(canBeHeading(d('b', { sent: '2027-01-01' }), [])).toBe(false)
    expect(canBeHeading(d('c'), [d('c2', { prev: 'c' })])).toBe(false)
  })
})

describe('n° d’ordre en double', () => {
  const codes = normalizeCodes({})
  const d = (id: string, num?: string, x: Partial<CprdRow> = {}): CprdRow => ({ ...newRow('FLI'), id, title: id, ...(num ? { num } : {}), ...x })
  it('repère un n° pris par deux documents, quels que soient leurs zéros, sauf entre indices du même document', () => {
    const rows = [d('a', '201'), d('b', '0201'), d('c', '202'), d('c2', '202', { prev: 'c', indice: 'B' })]
    const dup = duplicateNums(rows, versionIndex(rows).next, codes)
    expect([...dup.keys()]).toEqual(['a', 'b'])
    expect(dup.get('a')!.map((r) => r.id)).toEqual(['b'])
  })
  it('laisse deux n° automatiques égaux quand la numérotation repart par type, sauf face à un n° tapé', () => {
    const auto = normalizeCodes({ types: [{ code: 'PLA', label: 'Plan' }, { code: 'NOT', label: 'Note' }], fields: [{ key: 'kind', label: 'Type' }, { key: 'num', label: 'Num' }], format: DEFAULT_FORMAT })
    const rows = autoRefs([], [d('a', undefined, { kind: 'PLA' }), d('b', undefined, { kind: 'NOT' })], auto)
    expect(orderNo(rows[0], auto)).toBe(1)
    expect(orderNo(rows[1], auto)).toBe(1)
    expect(duplicateNums(rows, new Map(), auto).size).toBe(0)
    const dup = duplicateNums([...rows, d('c', '1')], new Map(), auto)
    expect(dup.get('a')!.map((r) => r.id)).toEqual(['c'])
    expect(dup.get('c')!.map((r) => r.id)).toEqual(['a', 'b'])
  })
  it('propose le premier n° libre de la série', () => {
    expect(freeNumAfter(201, [d('a', '201'), d('b', '202'), d('c', '204')], codes)).toBe(203)
  })
})
