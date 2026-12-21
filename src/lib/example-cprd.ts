// CPRD du projet exemple : un calendrier de remise des documents par entreprise, sur six lots,
// avec des documents diffusés, visés, refusés, en retard ou hors délai, pour montrer l'outil rempli.
// Les dates sont en jours par rapport au jour où l'acheteur ouvre l'exemple (0 = ce jour-là).
import { DEFAULT_PARTIES, type CprdRow, type CprdStatus, type VisaCode } from './cprd'

export interface ExampleCprdRow {
  id: string
  ref: string
  title: string
  kind: string
  trigram: string
  indice: string
  planned: number | null
  sent: number | null
  need: number | null
  supply: number | null
  note: string
  link: string
  visas: Record<string, { s: VisaCode; d: number | null }>
  /** Dernière modification : jour (partie entière) et heure (partie décimale) */
  mod: number
  mod_by: string
  /** Indice précédent (id de sa ligne) */
  prev?: string | null
}

export interface ExampleCprdNote {
  row: string
  party: string | null
  body: string
  at: number
}

export interface ExampleCprd {
  key: string
  /** Lot du projet exemple (clé de example.ts) */
  lot: string
  company_name: string
  company_email: string
  trigram: string
  status: CprdStatus
  visa_weeks: number
  ged_url: string
  /** Compte de l'entreprise qui a ouvert son lien (null : lien pas encore ouvert) */
  member: string | null
  joined: number
  created: number
  /** Responsable dans l'équipe (clé de EXAMPLE_CPRD_TEAM) ; null : le propriétaire du projet */
  lead: string | null
  /** Co-responsables (clés de EXAMPLE_CPRD_TEAM) */
  helpers?: string[]
  /** Journal des e-mails déjà envoyés à l'entreprise (en jours relatifs) */
  mails: { kind: 'invite' | 'point' | 'weekly'; at: number; auto?: boolean; message?: string }[]
  rows: ExampleCprdRow[]
  notes: ExampleCprdNote[]
}

const EG = 'Entreprise générale'
const GED = 'https://example.com/ged/clos-des-lilas'

// ─── Saisie compacte d'une ligne ───────────────────────────────────────────────
// visas : « ARC:VSO@-20 BC:REF@-18 ACO:SO » (statut et jour du retour ; SO sans date)
export interface Spec {
  ref: string
  title: string
  kind: string
  planned: number | null
  sent?: number | null
  visas?: string
  indice?: string
  need?: number
  supply?: number
  note?: string
  link?: boolean | string
  /** Indices précédents, du plus récent au plus ancien : chacun a sa ligne, grisée sous le document */
  versions?: { indice: string; planned: number; sent: number; visas?: string; note?: string }[]
}

function parseVisas(s = ''): ExampleCprdRow['visas'] {
  const out: ExampleCprdRow['visas'] = {}
  for (const part of s.split(/\s+/).filter(Boolean)) {
    const m = /^(\w+):(VSO|VAO|REF|SO)(?:@(-?\d+))?$/.exec(part)
    if (!m) throw new Error(`Visa mal écrit : ${part}`)
    out[m[1]] = { s: m[2] as VisaCode, d: m[3] == null ? null : Number(m[3]) }
  }
  return out
}

/** Lignes d'un CPRD : la date de modification suit le dernier événement (diffusion par l'entreprise, visa reporté par l'EG) */
export function cprdRows(prefix: string, trigram: string, company: string, created: number, specs: Spec[], gedBase = GED): ExampleCprdRow[] {
  const one = (s: Spec, id: string, i: number, sub = 0): ExampleCprdRow => {
    const visas = parseVisas(s.visas)
    const visaDays = Object.values(visas)
      .map((v) => v.d)
      .filter((d): d is number => d != null)
    const lastVisa = visaDays.length ? Math.max(...visaDays) : null
    const sent = s.sent ?? null
    let day = created
    let by = company
    if (sent != null && sent > day) day = sent
    if (lastVisa != null && lastVisa >= day) {
      day = lastVisa
      by = EG
    }
    // Heures de bureau, variées d'une ligne à l'autre
    const hour = 8 + ((i * 37 + prefix.length * 11 + sub * 5) % 10) + ((i * 13) % 4) / 4
    for (const d of visaDays) if (sent != null && d < sent) throw new Error(`${s.ref} ${s.indice ?? ''} : visa avant la diffusion`)
    return {
      id,
      ref: s.ref,
      title: s.title,
      kind: s.kind,
      trigram,
      indice: s.indice ?? 'A',
      planned: s.planned,
      sent,
      need: s.need ?? null,
      supply: s.supply ?? null,
      note: s.note ?? '',
      link: s.link === true ? `${gedBase}/${s.ref}` : typeof s.link === 'string' ? s.link : '',
      visas,
      mod: Math.round((day + hour / 24) * 10_000) / 10_000,
      mod_by: by,
    }
  }
  const out: ExampleCprdRow[] = []
  specs.forEach((s, i) => {
    const id = `${prefix}-${String(i + 1).padStart(2, '0')}`
    const olds = (s.versions ?? []).map((v, k) => one({ ...s, ...v, link: s.link, versions: undefined, need: s.need, supply: s.supply, note: v.note ?? '' }, `${id}-${v.indice.toLowerCase()}`, i, k + 1))
    // Ligne en cours, puis ses anciens indices juste dessous, du plus récent au plus ancien
    const rows = [one(s, id, i), ...olds]
    for (let k = 0; k < rows.length - 1; k++) rows[k].prev = rows[k + 1].id
    out.push(...rows)
  })
  return out
}

// ─── Les six CPRD ──────────────────────────────────────────────────────────────

const go = (): Spec[] => [
  { ref: 'GO-001', title: 'Note d’hypothèses et descente de charges', kind: 'Note de calcul', planned: -62, sent: -60, visas: 'ARC:VSO@-52 BC:VAO@-48 ACO:SO THE:SO MOEX:VSO@-49 EG:VSO@-46', link: true },
  { ref: 'GO-002', title: 'Plan d’installation de chantier (PIC)', kind: 'Plan', planned: -58, sent: -58, visas: 'ARC:SO BC:SO ACO:SO THE:SO MOEX:VSO@-52 EG:VSO@-51' },
  { ref: 'GO-003', title: 'Méthodologie de levage et plan de rotation de grue', kind: 'Méthodologie', planned: -45, sent: -44, visas: 'ARC:SO BC:VAO@-36 ACO:SO THE:SO MOEX:VSO@-38 EG:VSO@-35' },
  { ref: 'GO-010', title: 'Note de calcul des fondations (semelles et longrines)', kind: 'Note de calcul', planned: -50, sent: -49, visas: 'ARC:SO BC:VAO@-38 ACO:SO THE:SO MOEX:VSO@-40 EG:VSO@-36', link: true },
  {
    ref: 'GO-011', title: 'Plan de fondations et longrines', kind: 'Plan', planned: -24, sent: -24, indice: 'C',
    visas: 'ARC:VSO@-20 BC:VSO@-17 ACO:SO THE:SO MOEX:VSO@-19 EG:VSO@-16', link: true,
    versions: [
      { indice: 'B', planned: -36, sent: -36, visas: 'ARC:VSO@-33 BC:VAO@-30 ACO:SO THE:SO MOEX:VSO@-32', note: 'Ferraillage des longrines repris après le refus du BC' },
      { indice: 'A', planned: -48, sent: -47, visas: 'ARC:VSO@-44 BC:REF@-40 ACO:SO THE:SO MOEX:VAO@-43' },
    ],
  },
  { ref: 'GO-012', title: 'Fiche technique béton C25/30 XC1 (fondations)', kind: 'Fiche technique', planned: -40, sent: -40, visas: 'ARC:SO BC:VSO@-33 ACO:SO THE:SO MOEX:VSO@-35 EG:VSO@-32' },
  { ref: 'GO-013', title: 'PV d’essais d’écrasement béton (fondations)', kind: 'PV d’essai', planned: -14, sent: -12, visas: 'ARC:SO BC:VSO@-6 ACO:SO THE:SO MOEX:VSO@-7 EG:VSO@-5' },
  { ref: 'GO-020', title: 'Plan de coffrage du sous-sol', kind: 'Plan', planned: -35, sent: -33, visas: 'ARC:VAO@-20 BC:VSO@-22 ACO:SO THE:SO MOEX:VSO@-21', link: true },
  {
    ref: 'GO-021', title: 'Plan d’armatures des voiles du sous-sol', kind: 'Plan', planned: -33, sent: -31,
    visas: 'ARC:SO BC:REF@-18 ACO:SO THE:SO MOEX:VAO@-20', note: 'Refus BC : rediffusion à l’indice B attendue',
  },
  {
    ref: 'GO-022', title: 'Plan de réservations du sous-sol (synthèse des lots techniques)', kind: 'Plan', planned: -20, sent: -19,
    visas: 'ARC:VSO@-10 BC:SO ACO:SO THE:VSO@-9 MOEX:VSO@-12', need: 30, supply: 0,
  },
  { ref: 'GO-023', title: 'Plan des traitements acoustiques (désolidarisation des escaliers)', kind: 'Plan', planned: -9, sent: -8, visas: 'ARC:VSO@-3 BC:SO ACO:VAO@-2 THE:SO' },
  { ref: 'GO-030', title: 'Plan de coffrage du RDC', kind: 'Plan', planned: -6, need: 45, supply: 1 },
  { ref: 'GO-031', title: 'Plan d’armatures du RDC', kind: 'Plan', planned: -2, need: 40, supply: 2, note: 'Attente du retour BC sur GO-021' },
  { ref: 'GO-032', title: 'Note de calcul des prédalles et dalles', kind: 'Note de calcul', planned: 3, need: 45, supply: 3 },
  { ref: 'GO-033', title: 'Plan de calepinage des prédalles (fournisseur)', kind: 'Plan', planned: 12, need: 60, supply: 4 },
  { ref: 'GO-034', title: 'Plan de coffrage du R+1', kind: 'Plan', planned: 10, need: 70, supply: 1 },
  { ref: 'GO-035', title: 'Plans de coffrage du R+2 et du R+3', kind: 'Plan', planned: 24, need: 95, supply: 1 },
  { ref: 'GO-040', title: 'Carnet de détails acrotères et relevés d’étanchéité', kind: 'Carnet de détails', planned: 18 },
]

const vrd = (): Spec[] => [
  { ref: 'VRD-001', title: 'Plan d’implantation et de nivellement', kind: 'Plan', planned: -70, sent: -69, visas: 'ARC:VSO@-60 BC:SO ACO:SO THE:SO MOEX:VSO@-61 EG:VSO@-58', link: true },
  { ref: 'VRD-002', title: 'Plan des réseaux EU / EP', kind: 'Plan', planned: -60, sent: -58, visas: 'ARC:VSO@-49 BC:SO ACO:SO THE:SO MOEX:VAO@-50 EG:VSO@-47', link: true },
  { ref: 'VRD-003', title: 'Note de calcul du bassin de rétention', kind: 'Note de calcul', planned: -55, sent: -55, visas: 'ARC:SO BC:VSO@-44 ACO:SO THE:SO MOEX:VSO@-46 EG:VSO@-43' },
  { ref: 'VRD-004', title: 'Fiche technique des structures alvéolaires (bassin)', kind: 'Fiche technique', planned: -50, sent: -47, visas: 'ARC:SO BC:VSO@-40 ACO:SO THE:SO MOEX:VSO@-41 EG:VSO@-39' },
  {
    ref: 'VRD-005', title: 'Plan des réseaux secs (Enedis, télécom, éclairage)', kind: 'Plan', planned: -20, sent: -20, indice: 'B',
    visas: 'ARC:VSO@-15 BC:SO ACO:SO THE:SO MOEX:VSO@-12', link: true,
    versions: [{ indice: 'A', planned: -40, sent: -38, visas: 'ARC:VSO@-33 BC:SO ACO:SO THE:SO MOEX:REF@-30' }],
  },
  { ref: 'VRD-006', title: 'PV d’essais de compactage (plaque)', kind: 'PV d’essai', planned: -10, sent: -9, visas: 'ARC:SO BC:VSO@-5 ACO:SO THE:SO MOEX:VSO@-6 EG:VSO@-4' },
  { ref: 'VRD-007', title: 'Plan de voirie et du parking (structure de chaussée)', kind: 'Plan', planned: -15, note: 'Attente des cotes de seuil de l’architecte' },
  { ref: 'VRD-008', title: 'Carnet de détails bordures, caniveaux et regards', kind: 'Carnet de détails', planned: -5, sent: -4 },
  { ref: 'VRD-009', title: 'Plan des espaces verts et des clôtures', kind: 'Plan', planned: 12 },
  { ref: 'VRD-010', title: 'Fiche technique des enrobés BB 0/10', kind: 'Fiche technique', planned: 20 },
]

const eta = (): Spec[] => [
  { ref: 'ETA-001', title: 'Note de calcul de l’isolation thermique des terrasses', kind: 'Note de calcul', planned: 8, need: 80, supply: 3 },
  { ref: 'ETA-002', title: 'Fiche technique membrane bitume élastomère (avis technique)', kind: 'Fiche technique', planned: 10, need: 80, supply: 3 },
  { ref: 'ETA-003', title: 'Fiche technique isolant PIR', kind: 'Fiche technique', planned: 10, need: 80, supply: 3 },
  { ref: 'ETA-004', title: 'Note de calcul des évacuations pluviales', kind: 'Note de calcul', planned: 12, need: 85, supply: 2 },
  { ref: 'ETA-005', title: 'Plan de calepinage des terrasses inaccessibles', kind: 'Plan', planned: 15, need: 85, supply: 2 },
  { ref: 'ETA-006', title: 'Carnet de détails relevés, acrotères et entrées d’eau pluviale', kind: 'Carnet de détails', planned: 15, need: 85, supply: 2 },
  { ref: 'ETA-007', title: 'Méthodologie de mise en œuvre et de protection des ouvrages', kind: 'Méthodologie', planned: 21 },
]

const mex = (): Spec[] => [
  { ref: 'MEX-001', title: 'Plan de repérage et nomenclature des menuiseries', kind: 'Plan', planned: -25, sent: -24, visas: 'ARC:VAO@-10 BC:SO ACO:VSO@-12 THE:VSO@-11', need: 60, supply: 8, link: true },
  { ref: 'MEX-002', title: 'Note de calcul au vent (Eurocode 1)', kind: 'Note de calcul', planned: -20, sent: -20, visas: 'ARC:SO BC:VSO@-8 ACO:SO THE:SO', need: 60, supply: 8 },
  {
    ref: 'MEX-003', title: 'Carnet de détails : coupes et liaisons avec le gros œuvre', kind: 'Carnet de détails', planned: -10, sent: -9,
    visas: 'ARC:REF@-2 BC:VSO@-4 ACO:SO THE:VSO@-5', need: 60, supply: 8, note: 'Refus architecte sur l’appui de baie', link: true,
  },
  { ref: 'MEX-004', title: 'Fiche technique profilés aluminium à rupture de pont thermique', kind: 'Fiche technique', planned: -18, sent: -18, visas: 'ARC:VSO@-11 BC:SO ACO:SO THE:VSO@-12 MOEX:VSO@-10 EG:VSO@-9' },
  { ref: 'MEX-005', title: 'Fiche technique des vitrages (feuilletés et acoustiques)', kind: 'Fiche technique', planned: -12, need: 60, supply: 8 },
  { ref: 'MEX-006', title: 'Fiche technique des volets roulants motorisés', kind: 'Fiche technique', planned: 5, need: 75, supply: 6 },
  { ref: 'MEX-007', title: 'Échantillon de teinte RAL (châssis et volets)', kind: 'Échantillon', planned: -8, sent: -8, visas: 'ARC:VSO@-6 BC:SO ACO:SO THE:SO MOEX:SO EG:VSO@-5' },
  { ref: 'MEX-008', title: 'PV d’essais AEV (air, eau, vent)', kind: 'PV d’essai', planned: 14, need: 90, supply: 2 },
  { ref: 'MEX-009', title: 'Plan de pose des garde-corps vitrés', kind: 'Plan', planned: 21, need: 110, supply: 6 },
]

const pla = (): Spec[] => [
  { ref: 'PLA-001', title: 'Fiche technique cloisons 72/48 et 98/48', kind: 'Fiche technique', planned: 25 },
  { ref: 'PLA-002', title: 'Note acoustique (indices d’affaiblissement des cloisons)', kind: 'Note de calcul', planned: 28 },
  { ref: 'PLA-003', title: 'Plan de cloisonnement par niveau', kind: 'Plan', planned: 30 },
  { ref: 'PLA-004', title: 'Carnet de détails jonctions, trémies et gaines', kind: 'Carnet de détails', planned: 35 },
  { ref: 'PLA-005', title: 'Plan des faux plafonds et des trappes de visite', kind: 'Plan', planned: 40 },
]

const ele = (): Spec[] => [
  { ref: 'ELE-001', title: 'Note de calcul des sections et bilan de puissance', kind: 'Note de calcul', planned: -30, sent: -29, visas: 'ARC:SO BC:VSO@-20 ACO:SO THE:SO MOEX:VSO@-21 EG:VSO@-19', link: true },
  { ref: 'ELE-002', title: 'Schémas unifilaires du TGBT et des tableaux', kind: 'Plan', planned: -26, sent: -25, visas: 'ARC:SO BC:VAO@-14 ACO:SO THE:SO' },
  { ref: 'ELE-003', title: 'Plan des réservations électriques (dalle du RDC)', kind: 'Plan', planned: -16, sent: -15, visas: 'ARC:SO BC:VSO@-9 ACO:SO THE:SO MOEX:VSO@-10 EG:VSO@-8' },
  {
    ref: 'ELE-004', title: 'Plan de la colonne montante et des gaines palières', kind: 'Plan', planned: -11, sent: -10,
    visas: 'ARC:SO BC:VAO@-4 ACO:SO THE:SO MOEX:REF@-3', note: 'Gaines palières à recaler sur la synthèse',
  },
  { ref: 'ELE-005', title: 'Fiche technique éclairage de sécurité (BAES)', kind: 'Fiche technique', planned: -7, sent: -7, visas: 'ARC:SO BC:VSO@0 ACO:SO THE:SO' },
  { ref: 'ELE-006', title: 'Plans d’implantation des appareillages (logements)', kind: 'Plan', planned: -3 },
  { ref: 'ELE-007', title: 'Fiche technique interphonie et contrôle d’accès', kind: 'Fiche technique', planned: 7 },
  { ref: 'ELE-008', title: 'Note d’éclairage des parties communes', kind: 'Note de calcul', planned: 14 },
]

export function buildExampleCprd(companies: Record<'vexin' | 'oise' | 'toits' | 'alu' | 'platre' | 'lumiere', { id: string | null; company_name: string; email: string }>): ExampleCprd[] {
  const sheet = (
    key: string,
    lot: string,
    co: { id: string | null; company_name: string; email: string },
    trigram: string,
    status: CprdStatus,
    created: number,
    specs: Spec[],
    notes: ExampleCprdNote[] = [],
    opts: { member?: boolean; ged?: boolean; lead?: string; helpers?: string[]; mails?: ExampleCprd['mails'] } = {},
  ): ExampleCprd => ({
    key,
    lot,
    company_name: co.company_name,
    company_email: co.email,
    trigram,
    status,
    visa_weeks: 6,
    ged_url: opts.ged === false ? '' : GED,
    member: opts.member === false ? null : co.id,
    joined: created + 1,
    created,
    rows: cprdRows(key, trigram, co.company_name, created + 2, specs),
    notes,
    lead: opts.lead ?? null,
    ...(opts.helpers ? { helpers: opts.helpers } : {}),
    mails: [{ kind: 'invite', at: created }, ...(opts.mails ?? [])],
  })
  const C = companies
  return [
    sheet('go', 'go', C.oise, 'BDO', 'validated', -66, go(), [
      { row: 'go-05-a', party: 'BC', body: 'Refus : ferraillage des longrines insuffisant entre les axes 3 et 5.', at: -40 },
      { row: 'go-05-b', party: 'BC', body: 'Visa avec observations : reprendre les attentes des longrines L4 et L5.', at: -30 },
      { row: 'go-05', party: null, body: 'Indice C visé par tous : on peut lancer le coulage des longrines.', at: -16 },
      { row: 'go-09', party: 'BC', body: 'Refus BC : recouvrements insuffisants en pied de voile (axe C). Reprendre et rediffuser à l’indice B.', at: -18 },
      { row: 'go-12', party: null, body: 'Relancé par téléphone : diffusion promise pour la fin de semaine.', at: -1 },
    ], { lead: 'paul', helpers: ['sophie'], mails: [{ kind: 'weekly', at: -7, auto: true }, { kind: 'point', at: -2, message: 'Merci de diffuser les coffrages et armatures du RDC cette semaine : le ferrailleur attend.' }] }),
    sheet('vrd', 'vrd', C.vexin, 'VTP', 'validated', -74, vrd(), [
      { row: 'vrd-05-a', party: 'MOEX', body: 'Refus : tracé Enedis à reprendre selon la convention de raccordement.', at: -30 },
      { row: 'vrd-07', party: null, body: 'Retard : attente des cotes de seuil de l’architecte. Relance envoyée.', at: -13 },
    ], { lead: 'paul', mails: [{ kind: 'weekly', at: -14, auto: true }, { kind: 'weekly', at: -7, auto: true }] }),
    sheet('mex', 'mex', C.alu, 'ACM', 'validated', -32, mex(), [
      { row: 'mex-03', party: 'ARC', body: 'Architecte : appui de baie non conforme au carnet de détails façade, voir la coupe 4.', at: -2 },
      { row: 'mex-05', party: null, body: 'Délai de fabrication des vitrages : 8 semaines. La diffusion est déjà après la date limite.', at: -6 },
    ]),
    sheet('ele', 'ele', C.lumiere, 'ELS', 'validated', -36, ele(), [
      { row: 'ele-04', party: 'MOEX', body: 'MOEX : gaines palières en conflit avec la colonne EU, à recaler sur la synthèse.', at: -3 },
    ]),
    sheet('eta', 'eta', C.toits, 'TET', 'proposed', -6, eta(), [], { lead: 'paul' }),
    sheet('pla', 'pla', C.platre, 'PFR', 'draft', -3, pla(), [], { ged: false }),
  ]
}

/** Équipe CPRD de l'entreprise générale du projet exemple (invitations en attente : comptes fictifs) */
export const EXAMPLE_CPRD_TEAM: { key: string; email: string; name: string; role: 'admin' | 'member' }[] = [
  { key: 'paul', email: 'paul.martin@leon-grosse.example', name: 'Paul Martin', role: 'member' },
  { key: 'sophie', email: 'sophie.bernard@leon-grosse.example', name: 'Sophie Bernard', role: 'admin' },
]

// ─── Copie pour un acheteur (même logique que example_cprd_rows() dans la base) ───────
/** Jour (AAAA-MM-JJ) et date-heure à partir des décalages en jours */
export function materializeCprdRows(rows: ExampleCprdRow[], now = new Date()): CprdRow[] {
  const day = (n: number | null) => {
    if (n == null) return null
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + n)
    const p = (x: number) => String(x).padStart(2, '0')
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
  }
  const stamp = (m: number) => {
    const whole = Math.floor(m)
    const base = new Date(now.getFullYear(), now.getMonth(), now.getDate() + whole)
    const t = new Date(base.getTime() + Math.round((m - whole) * 86_400_000))
    return (t > now ? now : t).toISOString()
  }
  return rows.map((r) => ({
    ...r,
    planned: day(r.planned),
    sent: day(r.sent),
    need: day(r.need),
    visas: Object.fromEntries(Object.entries(r.visas).map(([k, v]) => [k, { s: v.s, d: day(v.d) }])),
    mod: stamp(r.mod),
  }))
}

export const EXAMPLE_CPRD_PARTIES = DEFAULT_PARTIES
