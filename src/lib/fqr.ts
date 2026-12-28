// FQR (fiche question réponse) : l'entreprise générale pose une question à la maîtrise d'œuvre, au maître d'ouvrage…
// et suit les réponses. Chaque FQR suit un modèle (blocs modifiables), porte un code GED (phase, émetteur, type, n°, indice)
// et se répond dans l'appli (texte et images). Logique pure ici : la base et l'affichage s'appuient dessus.

// ─── Modèle : des blocs dans l'ordre de la fiche ────────────────────────────────
export type FqrBlockType = 'heading' | 'parties' | 'field' | 'text' | 'images' | 'files' | 'due' | 'sign' | 'answer' | 'copies'

export interface FqrBlock {
  id: string
  type: FqrBlockType
  label: string
  /** Réponse : qui répond (MOE, MOA, BC…) ; les destinataires de ce rôle remplissent ce bloc */
  party?: string
  /** Réponse : case oui / non posée avec la réponse (« Avis du représentant du client à solliciter ») */
  ask?: string
}

export interface FqrTemplate {
  id: string
  name: string
  /** Titre de la fiche */
  title: string
  /** Logo (chemin dans le stockage), '' : aucun */
  logo: string
  blocks: FqrBlock[]
  updated_at?: string
}

export const BLOCK_TYPES: Record<FqrBlockType, { icon: string; name: string; hint: string }> = {
  heading: { icon: '🔖', name: 'Titre de partie', hint: 'Bandeau qui ouvre une partie de la fiche' },
  parties: { icon: '👥', name: 'Émetteur / destinataires', hint: 'Rempli tout seul : vous et les destinataires de la FQR' },
  field: { icon: '✏️', name: 'Champ court', hint: 'Une ligne : ouvrage concerné, impact planning…' },
  text: { icon: '📝', name: 'Texte', hint: 'Plusieurs lignes : constat, question posée…' },
  images: { icon: '🖼️', name: 'Images', hint: 'Captures, extraits de plans, photos' },
  files: { icon: '📎', name: 'Pièces jointes', hint: 'PDF, plans, notes de calcul joints à la question' },
  due: { icon: '📅', name: 'Retour demandé pour le', hint: 'La date de réponse attendue (suivi des retards)' },
  sign: { icon: '✍️', name: 'Date / nom / visa', hint: 'Rempli tout seul à l’envoi' },
  answer: { icon: '💬', name: 'Réponse', hint: 'Bloc rempli par un destinataire (maîtrise d’œuvre, maître d’ouvrage…)' },
  copies: { icon: '📨', name: 'Copies', hint: 'Personnes en copie : elles reçoivent la fiche, sans y répondre' },
}

/** Rôles proposés pour les destinataires et les blocs de réponse */
export const FQR_PARTIES: { key: string; label: string }[] = [
  { key: 'MOE', label: 'Maîtrise d’œuvre' },
  { key: 'MOA', label: 'Maître d’ouvrage' },
  { key: 'AMO', label: 'Assistant au maître d’ouvrage' },
  { key: 'BC', label: 'Bureau de contrôle' },
  { key: 'BET', label: 'Bureau d’études' },
  { key: 'ARC', label: 'Architecte' },
  { key: 'OPC', label: 'OPC' },
]
/** Destinataire en copie : reçoit la fiche (envoi, clôture), n'y répond pas */
export const COPY_PARTY = 'COPIE'
export const partyLabel = (key: string | undefined) => (key === COPY_PARTY ? 'Copie (lecture seule)' : (FQR_PARTIES.find((p) => p.key === key)?.label ?? key ?? ''))

/** Modèle de base : la fiche question réponse classique */
export const BASE_TEMPLATE: FqrTemplate = {
  id: 'base',
  name: 'Modèle de base',
  title: 'FQR – Fiche question réponse',
  logo: '',
  blocks: [
    { id: 'parties', type: 'parties', label: 'Émetteur / Destinataire' },
    { id: 'demande', type: 'heading', label: 'Formulation de la demande' },
    { id: 'ouvrage', type: 'field', label: 'Ouvrage concerné' },
    { id: 'refs', type: 'text', label: 'Documents de référence' },
    { id: 'constat', type: 'text', label: 'Constat' },
    { id: 'question', type: 'text', label: 'Question posée' },
    { id: 'images', type: 'images', label: 'Illustrations' },
    { id: 'due', type: 'due', label: 'Retour demandé pour le' },
    { id: 'joints', type: 'files', label: 'Documents joints' },
    { id: 'planning', type: 'field', label: 'Impact planning' },
    { id: 'cout', type: 'field', label: 'Impact financier' },
    { id: 'visa', type: 'sign', label: 'Date / nom / visa' },
    { id: 'moe', type: 'answer', label: 'Réponse de la maîtrise d’œuvre', party: 'MOE', ask: 'Avis du représentant du client à solliciter' },
    { id: 'moa', type: 'answer', label: 'Réponse du représentant du maître d’ouvrage', party: 'MOA', ask: 'Accord du représentant du client' },
    { id: 'copies', type: 'copies', label: 'Copies' },
  ],
}

const TYPES = Object.keys(BLOCK_TYPES) as FqrBlockType[]
const cleanText = (v: unknown, max: number) =>
  String(v ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max)

/** Modèle relu (base, fichier, autre version) : blocs connus, identifiants uniques, au moins un bloc */
export function normalizeTemplate(raw: unknown): FqrTemplate {
  const o = (raw && typeof raw === 'object' ? raw : {}) as Partial<FqrTemplate>
  const seen = new Set<string>()
  const blocks: FqrBlock[] = []
  for (const b of Array.isArray(o.blocks) ? o.blocks : []) {
    if (!b || typeof b !== 'object' || !TYPES.includes((b as FqrBlock).type)) continue
    const x = b as FqrBlock
    let id = cleanText(x.id, 24).replace(/[^a-z0-9_-]/gi, '') || x.type
    while (seen.has(id)) id = `${id}-${seen.size}`
    seen.add(id)
    const block: FqrBlock = { id, type: x.type, label: cleanText(x.label, 80) || BLOCK_TYPES[x.type].name }
    if (x.type === 'answer') {
      block.party = cleanText(x.party, 12).toUpperCase() || 'MOE'
      const ask = cleanText(x.ask, 120)
      if (ask) block.ask = ask
    }
    blocks.push(block)
    if (blocks.length >= 40) break
  }
  return {
    id: cleanText(o.id, 40) || 'base',
    name: cleanText(o.name, 60) || 'Modèle',
    title: cleanText(o.title, 80) || BASE_TEMPLATE.title,
    logo: typeof o.logo === 'string' && (o.logo.length <= 300 || (o.logo.startsWith('data:image/') && o.logo.length <= 400_000)) ? o.logo : '',
    blocks: blocks.length ? blocks : BASE_TEMPLATE.blocks.map((b) => ({ ...b })),
    ...(o.updated_at ? { updated_at: o.updated_at } : {}),
  }
}

/** Nouvel identifiant de bloc, absent du modèle */
export function newBlockId(t: FqrTemplate, type: FqrBlockType): string {
  let i = 1
  while (t.blocks.some((b) => b.id === `${type}${i}`)) i++
  return `${type}${i}`
}

/** Rôles qui répondent dans ce modèle (dans l'ordre des blocs) */
export const answerParties = (t: Pick<FqrTemplate, 'blocks'>) => [...new Set(t.blocks.filter((b) => b.type === 'answer').map((b) => b.party ?? 'MOE'))]

// ─── Codification GED de la FQR ─────────────────────────────────────────────────
/** Morceau du code : valeur fixe (phase, émetteur…), n° de la FQR (num) ou indice */
export interface FqrSegment {
  key: string
  label: string
  /** Valeur fixe (même code pour toutes les FQR) */
  value?: string
  /** Saisi sur chaque FQR (localisation…) : choisi dans la liste au moment de la rédaction */
  each?: boolean
  options?: string[]
}
/** Réglages des FQR d'un projet : codification GED, délai de réponse, indices, logo, intervenants */
export interface FqrCodes {
  segments: FqrSegment[]
  sep: '-' | '_' | '.'
  /** Chiffres du n° (0001) */
  digits: number
  /** Délai de réponse en jours calendaires : retour demandé = date d'envoi + délai */
  delay: number
  /** Premier indice : 1 (1, 2, 3…) ou A (A, B, C…) */
  indiceStart: '1' | 'A'
  /** Logo des fiches (stockage du projet), pour les modèles sans logo */
  logo?: string
  /** Intervenants du projet (répondent seulement), proposés à l'envoi */
  people?: FqrRecipient[]
}

export const DEFAULT_FQR_CODES: FqrCodes = {
  segments: [
    { key: 'phase', label: 'Phase', value: 'EXE' },
    { key: 'emet', label: 'Émetteur', value: '' },
    { key: 'act', label: 'Activité', value: 'EG' },
    { key: 'loc', label: 'Localisation', value: '' },
    { key: 'type', label: 'Type doc', value: 'FQR' },
    { key: 'num', label: 'N° de doc' },
    { key: 'indice', label: 'Indice' },
  ],
  sep: '-',
  digits: 4,
  delay: 15,
  indiceStart: '1',
}

const codeValue = (v: unknown) =>
  String(v ?? '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 12)

/** Codification relue ; jamais enregistrée : celle par défaut, l'émetteur pré-rempli avec le trigramme de l'entreprise */
export function normalizeFqrCodes(raw: unknown, emitter = ''): FqrCodes {
  const o = (raw && typeof raw === 'object' ? raw : {}) as Partial<FqrCodes>
  const seen = new Set<string>()
  const segments: FqrSegment[] = []
  for (const s of Array.isArray(o.segments) ? o.segments : []) {
    if (!s || typeof s !== 'object') continue
    const key = cleanText((s as FqrSegment).key, 16)
      .replace(/[^a-z0-9]/gi, '')
      .toLowerCase()
    if (!key || seen.has(key)) continue
    seen.add(key)
    const seg: FqrSegment = { key, label: cleanText((s as FqrSegment).label, 24) || key }
    if (key !== 'num' && key !== 'indice') {
      seg.value = codeValue((s as FqrSegment).value)
      if ((s as FqrSegment).each) {
        seg.each = true
        seg.options = [...new Set((Array.isArray((s as FqrSegment).options) ? (s as FqrSegment).options! : []).map(codeValue).filter(Boolean))].slice(0, 30)
      }
    }
    segments.push(seg)
    if (segments.length >= 12) break
  }
  if (!segments.some((s) => s.key === 'num')) segments.push({ key: 'num', label: 'N° de doc' })
  const sep = o.sep === '_' || o.sep === '.' ? o.sep : '-'
  const digits = Number.isInteger(o.digits) && Number(o.digits) >= 1 && Number(o.digits) <= 6 ? Number(o.digits) : 4
  const delay = Number.isInteger(o.delay) && Number(o.delay) >= 1 && Number(o.delay) <= 120 ? Number(o.delay) : 15
  const indiceStart = o.indiceStart === 'A' ? 'A' : '1'
  const extra = {
    delay,
    indiceStart,
    // Chemin du stockage (la démonstration garde l'image elle-même)
    ...(typeof o.logo === 'string' && o.logo && (o.logo.length <= 300 || (o.logo.startsWith('data:image/') && o.logo.length <= 400_000)) ? { logo: o.logo } : {}),
    ...(Array.isArray(o.people) && o.people.length ? { people: normalizeRecipients(o.people, 50) } : {}),
  } as const
  return segments.length > 1 || o.segments
    ? { segments, sep, digits, ...extra }
    : { ...DEFAULT_FQR_CODES, ...extra, segments: DEFAULT_FQR_CODES.segments.map((s) => (s.key === 'emet' && emitter ? { ...s, value: codeValue(emitter) } : { ...s })) }
}

/** Annexes de la fiche : les images cochées « annexe », dans l'ordre des blocs, numérotées */
export function fqrAnnexes(f: Pick<FqrItem, 'template' | 'values'>): { path: string; label: string; n: number }[] {
  const out: { path: string; label: string; n: number }[] = []
  for (const b of f.template.blocks) {
    const v = f.values[b.id]
    if (!v?.annex?.length || !v.images?.length) continue
    for (const p of v.images) if (v.annex.includes(p)) out.push({ path: p, label: b.label, n: out.length + 1 })
  }
  return out
}

/** Réponse pré-remplie par l'équipe dans un bloc de réponse (le destinataire la retrouve dans son formulaire) */
export const prefillKey = (blockId: string) => `pre-${blockId}`

/** Valeur d'un morceau « saisi sur chaque FQR », rangée dans les valeurs de la fiche */
export const segValueKey = (key: string) => `code-${key}`
type SegValues = Record<string, { text?: string } | undefined> | undefined

/** Morceaux du code d'une FQR, dans l'ordre (vides compris, pour le cartouche) */
export const fqrSegments = (codes: FqrCodes, number: number, indice: string, values?: SegValues) =>
  codes.segments.map((s) => ({
    ...s,
    text:
      s.key === 'num'
        ? String(number).padStart(codes.digits, '0')
        : s.key === 'indice'
          ? codeValue(indice)
          : s.each
            ? codeValue(values?.[segValueKey(s.key)]?.text) || (s.value ?? '')
            : (s.value ?? ''),
  }))

/** Code GED de la FQR (morceaux vides sautés) : EXE-EIF-EG-FQR-0001-1 */
export const fqrRef = (codes: FqrCodes, number: number, indice: string, values?: SegValues) =>
  fqrSegments(codes, number, indice, values)
    .map((s) => s.text)
    .filter(Boolean)
    .join(codes.sep)

/** Morceaux « saisis sur chaque FQR » encore vides : le code GED est incomplet */
export const missingSegments = (codes: FqrCodes, values: SegValues) => fqrSegments(codes, 1, '1', values).filter((s) => s.each && !s.text)

/** Trigramme proposé pour l'émetteur, tiré du nom de la société (« Léon Grosse » → LGR) */
export function companyTrigram(name: string | undefined): string {
  const words = String(name ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/[^A-Z0-9 ]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 1 || /\d/.test(w))
  if (!words.length) return ''
  if (words.length === 1) return words[0].slice(0, 3)
  const init = words.map((w) => w[0]).join('')
  return (init.length >= 3 ? init : init + words[words.length - 1].slice(1, 1 + 3 - init.length)).slice(0, 3)
}

// ─── FQR et suivi ───────────────────────────────────────────────────────────────
export type FqrStatus = 'draft' | 'sent' | 'answered' | 'closed'

export interface FqrRecipient {
  email: string
  name: string
  /** Société ou service (« NOVE », « DTA ») */
  company?: string
  /** Rôle : le bloc de réponse de ce rôle lui revient */
  party: string
}

/** Pièce jointe (PDF, plan…) d'un bloc */
export interface FqrFile {
  path: string
  name: string
  size: number
}

/** Valeur d'un bloc : texte, images, pièces jointes, case ; une réponse porte aussi qui l'a donnée et quand */
export interface FqrValue {
  text?: string
  images?: string[]
  files?: FqrFile[]
  /** Commentaire sur le champ (imprimé en italique sous la valeur) */
  comment?: string
  /** Images à reprendre en grand format en annexe de la fiche */
  annex?: string[]
  check?: boolean | null
  by?: string
  by_email?: string
  at?: string
  /** Réponse reçue autrement, reportée par l'équipe : qui l'a saisie */
  entered_by?: string
  /** Équipe qui reporte une réponse : nom de celui qui a répondu, date de réception */
  by_name?: string
  /** Case modifiée après l'envoi (fiche rouverte) : date de la modification */
  edited?: string
}

export interface FqrItem {
  id: string
  project_id: string
  project_name?: string
  number: number
  indice: string
  ref: string
  subject: string
  status: FqrStatus
  template: FqrTemplate
  values: Record<string, FqrValue>
  recipients: FqrRecipient[]
  copies: string
  due_date: string | null
  sent_at: string | null
  answered_at: string | null
  closed_at: string | null
  replaced_by: string | null
  /** Envoyée puis rouverte pour modification (sinon une fiche envoyée est figée) */
  reopened?: boolean
  created_by_name?: string
  /** Société de l'auteur (en-tête et émetteur de la fiche) */
  created_by_company?: string
  created_at: string
  updated_at: string
  version: number
  /** Ce que l'utilisateur peut y faire : gérer (équipe du projet) ou répondre (destinataire) */
  role: 'manager' | 'recipient'
  /** Destinataire : les rôles qui lui reviennent */
  my_parties?: string[]
  mails?: { at: string; kind: string; to: string; status: string }[]
}

export const isAnswered = (v: FqrValue | undefined) => !!v && (!!v.text?.trim() || !!v.images?.length || !!v.files?.length)

/**
 * Blocs de réponse attendus : ceux d'un rôle qui a un destinataire. Une réponse avec sa case à « non »
 * (« Avis du représentant du client à solliciter : non ») rend les réponses suivantes sans objet.
 */
export function expectedAnswers(f: Pick<FqrItem, 'template' | 'recipients' | 'values'>): FqrBlock[] {
  const out: FqrBlock[] = []
  let skip = false
  for (const b of f.template.blocks) {
    if (b.type !== 'answer' || skip) continue
    if (f.recipients.some((r) => r.party === b.party)) out.push(b)
    if (b.ask && f.values?.[b.id]?.check === false) skip = true
  }
  return out
}
/** Réponse sans objet : après une case « non » d'une réponse précédente */
export function answerSkipped(f: Pick<FqrItem, 'template' | 'values'>, blockId: string): FqrBlock | null {
  for (const b of f.template.blocks) {
    if (b.id === blockId) return null
    if (b.type === 'answer' && b.ask && f.values?.[b.id]?.check === false) return b
  }
  return null
}
/** Rôles dont la réponse attendue manque encore */
export const pendingParties = (f: Pick<FqrItem, 'template' | 'recipients' | 'values'>) => [
  ...new Set(
    expectedAnswers(f)
      .filter((b) => !isAnswered(f.values[b.id]))
      .map((b) => b.party ?? ''),
  ),
]

export type FqrState = 'draft' | 'waiting' | 'late' | 'partial' | 'answered' | 'closed' | 'old'

export const FQR_STATE: Record<FqrState, { label: string; tone: string; mark: 'todo' | 'late' | 'review' | 'ok' | 'old' }> = {
  draft: { label: 'Brouillon', tone: 'bg-paper text-ink-2 border border-line-2', mark: 'todo' },
  waiting: { label: 'En attente', tone: 'bg-plan-soft text-plan', mark: 'review' },
  partial: { label: 'En attente', tone: 'bg-plan-soft text-plan', mark: 'review' },
  late: { label: 'En retard', tone: 'bg-bad-soft text-bad', mark: 'late' },
  answered: { label: 'Répondue', tone: 'bg-good-soft text-good', mark: 'ok' },
  closed: { label: 'Clôturée', tone: 'bg-paper text-ink-3 border border-line-2', mark: 'ok' },
  old: { label: 'Ancien indice', tone: 'bg-paper text-ink-3 border border-dashed border-line', mark: 'old' },
}

/** État de suivi : brouillon, en attente (partielle), en retard (date de retour passée sans toutes les réponses), répondue, clôturée */
export function fqrState(f: Pick<FqrItem, 'status' | 'template' | 'recipients' | 'values' | 'due_date' | 'replaced_by'>, today: string): { state: FqrState; done: number; needed: number } {
  const expected = expectedAnswers(f)
  const done = expected.filter((b) => isAnswered(f.values[b.id])).length
  const needed = expected.length
  if (f.replaced_by) return { state: 'old', done, needed }
  if (f.status === 'draft') return { state: 'draft', done, needed }
  if (f.status === 'closed') return { state: 'closed', done, needed }
  if (needed > 0 && done >= needed) return { state: 'answered', done, needed }
  if (f.status === 'answered') return { state: 'answered', done, needed }
  if (f.due_date && f.due_date < today) return { state: 'late', done, needed }
  return { state: done > 0 ? 'partial' : 'waiting', done, needed }
}

/** Jours de retard d'une FQR en attente */
export const fqrLateDays = (f: Pick<FqrItem, 'due_date'>, today: string) => (f.due_date && f.due_date < today ? Math.round((Date.parse(today) - Date.parse(f.due_date)) / 86_400_000) : 0)

export interface FqrKpis {
  total: number
  draft: number
  waiting: number
  late: number
  answered: number
  closed: number
  /** En attente : réponses attendues, retards compris (late en est le détail) */
  /** Diffusées (envoyées, quel que soit leur état) */
  sent: number
  /** Délai moyen de réponse (jours), null sans réponse */
  avgDays: number | null
  /** Part des FQR répondues à temps (date de retour tenue), null sans réponse datée */
  onTimePct: number | null
}

/** Indicateurs du registre (anciens indices exclus) */
export function fqrKpis(items: FqrItem[], today: string): FqrKpis {
  const k: FqrKpis = { total: 0, draft: 0, waiting: 0, late: 0, answered: 0, closed: 0, sent: 0, avgDays: null, onTimePct: null }
  const delays: number[] = []
  let dated = 0
  let onTime = 0
  for (const f of items) {
    const { state } = fqrState(f, today)
    if (state === 'old') continue
    k.total++
    if (state === 'draft') k.draft++
    else if (state === 'late') (k.late++, k.waiting++)
    else if (state === 'waiting' || state === 'partial') k.waiting++
    else if (state === 'answered') k.answered++
    else if (state === 'closed') k.closed++
    if (state !== 'draft') k.sent++
    if (f.sent_at && f.answered_at) delays.push((Date.parse(f.answered_at) - Date.parse(f.sent_at)) / 86_400_000)
    if (f.answered_at && f.due_date) {
      dated++
      if (f.answered_at.slice(0, 10) <= f.due_date) onTime++
    }
  }
  if (dated) k.onTimePct = Math.round((onTime / dated) * 100)
  if (delays.length) k.avgDays = Math.round((delays.reduce((a, b) => a + b, 0) / delays.length) * 10) / 10
  return k
}

/** Où en est un destinataire : sa réponse à donner (en retard ou non), donnée, ou rien à répondre */
export function myFqrState(f: FqrItem, today: string): 'todo' | 'late' | 'done' | 'none' {
  const mine = expectedAnswers(f).filter((b) => f.my_parties?.includes(b.party ?? ''))
  if (!mine.length) return 'none'
  if (mine.every((b) => isAnswered(f.values[b.id]))) return 'done'
  if (f.status === 'closed' || f.replaced_by) return 'none'
  return f.due_date && f.due_date < today ? 'late' : 'todo'
}

/** Jours restants avant la date de retour (négatif : en retard) */
export const fqrDaysLeft = (f: Pick<FqrItem, 'due_date'>, today: string) => (f.due_date ? Math.round((Date.parse(f.due_date) - Date.parse(today)) / 86_400_000) : null)

/** Lundi de la semaine d'une date (AAAA-MM-JJ) */
export function mondayOf(iso: string): string {
  const d = new Date(`${iso.slice(0, 10)}T12:00:00Z`)
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7))
  return d.toISOString().slice(0, 10)
}
const plusDays = (iso: string, n: number) => new Date(Date.parse(`${iso.slice(0, 10)}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10)

/** Semaine par semaine : FQR diffusées (tous indices), FQR répondues, et FQR en retard en fin de semaine (le retard s'aggrave-t-il ?) */
export function fqrWeekly(items: FqrItem[], today: string, back = 8, ahead = 0) {
  const m0 = mondayOf(today)
  const out: { week: string; sent: number; answered: number; late: number; now: boolean }[] = []
  for (let i = -back; i <= ahead; i++) {
    const w = plusDays(m0, i * 7)
    const end = plusDays(w, 6)
    const at = end < today ? end : today
    const inWeek = (d: string | null | undefined) => !!d && d.slice(0, 10) >= w && d.slice(0, 10) <= end
    const late = items.filter(
      (f) =>
        !f.replaced_by &&
        f.status !== 'draft' &&
        !!f.sent_at &&
        f.sent_at.slice(0, 10) <= at &&
        !!f.due_date &&
        f.due_date < at &&
        (!f.answered_at || f.answered_at.slice(0, 10) > at) &&
        (f.status !== 'closed' || (!!f.closed_at && f.closed_at.slice(0, 10) > at)),
    ).length
    out.push({ week: w, sent: items.filter((f) => inWeek(f.sent_at)).length, answered: items.filter((f) => inWeek(f.answered_at)).length, late, now: i === 0 })
  }
  return out
}

/** Impact planning signalé sur la fiche (champ « Impact planning » rempli d'autre chose que « non » ou « à définir ») */
export function hasPlanningImpact(f: Pick<FqrItem, 'template' | 'values'>): boolean {
  const b = f.template.blocks.find((x) => x.type === 'field' && /planning|d[ée]lai/i.test(x.label))
  const t = (b && f.values[b.id]?.text?.trim()) || ''
  return !!t && !/^(non|aucun|aucune|n[ée]ant|sans|sans objet|-|0|à d[ée]finir|a d[ée]finir|nc|\/)\.?$/i.test(t)
}

/** À relancer : les FQR en retard (les plus en retard d'abord), puis les échéances des 7 prochains jours */
export function fqrToChase(items: FqrItem[], today: string, days = 7) {
  const open = items.filter((f) => !f.replaced_by && f.status === 'sent' && f.due_date)
  const late = open.filter((f) => f.due_date! < today).sort((a, b) => a.due_date!.localeCompare(b.due_date!))
  const soon = open.filter((f) => f.due_date! >= today && f.due_date! <= plusDays(today, days)).sort((a, b) => a.due_date!.localeCompare(b.due_date!))
  return [...late, ...soon]
}

/** Échéances des 7 prochains jours (réponses encore attendues) */
export const fqrDueSoon = (items: FqrItem[], today: string, days = 7) =>
  items.filter((f) => !f.replaced_by && f.status === 'sent' && f.due_date && f.due_date >= today && f.due_date <= plusDays(today, days)).sort((a, b) => a.due_date!.localeCompare(b.due_date!))

/** Filtre du registre */
export type FqrFilter = 'sent' | 'waiting' | 'late' | 'answered' | 'closed' | 'draft'
export function matchesFqrFilter(f: FqrItem, filter: FqrFilter | null, today: string): boolean {
  if (!filter) return true
  const { state } = fqrState(f, today)
  if (filter === 'sent') return state !== 'draft' && state !== 'old'
  if (filter === 'waiting') return state === 'waiting' || state === 'partial' || state === 'late'
  return state === filter
}

/** Indice suivant : 1 → 2, A → B */
export function nextFqrIndice(indice: string): string {
  const s = indice.trim()
  if (/^\d+$/.test(s)) return String(Number(s) + 1)
  if (/^[A-Ya-y]$/.test(s)) return String.fromCharCode(s.toUpperCase().charCodeAt(0) + 1)
  return s ? `${s}2` : '2'
}

/** Destinataires nettoyés : adresses valides, sans doublon, 20 au plus */
export function normalizeRecipients(raw: unknown, max = 20): FqrRecipient[] {
  const out: FqrRecipient[] = []
  for (const r of Array.isArray(raw) ? raw : []) {
    if (!r || typeof r !== 'object') continue
    const email = String((r as FqrRecipient).email ?? '')
      .trim()
      .toLowerCase()
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) || out.some((x) => x.email === email)) continue
    const company = cleanText((r as FqrRecipient).company, 60)
    out.push({ email, name: cleanText((r as FqrRecipient).name, 80), ...(company ? { company } : {}), party: cleanText((r as FqrRecipient).party, 12).toUpperCase() || 'MOE' })
    if (out.length >= max) break
  }
  return out
}

/** « NOVE / DTA » : sociétés (sinon noms) des destinataires, rôle par rôle */
export const recipientsText = (rs: FqrRecipient[]) => [...new Set(rs.filter((r) => r.party !== COPY_PARTY).map((r) => r.company || r.name || r.email))].join(' / ')
/** Qui répond (nom et société), pour pré-remplir une réponse reportée : « Jean Durand (NOVE) » */
export const recipientLabel = (r: FqrRecipient) => (r.name ? `${r.name}${r.company ? ` (${r.company})` : ''}` : r.company || r.email)

/** État de chaque rôle attendu (registre : « NOVE ✓ · DTA ⏳ ») */
export function partyStates(f: FqrItem, today: string): { party: string; who: string; state: 'done' | 'waiting' | 'late' | 'skipped' }[] {
  if (f.status === 'draft') return []
  const expected = new Set(expectedAnswers(f).map((b) => b.id))
  const late = !!f.due_date && f.due_date < today && f.status !== 'closed' && !f.replaced_by
  return f.template.blocks
    .filter((b) => b.type === 'answer' && f.recipients.some((r) => r.party === b.party))
    .map((b) => {
      const who = recipientsText(f.recipients.filter((r) => r.party === b.party)) || partyLabel(b.party)
      const state = isAnswered(f.values[b.id]) ? 'done' : !expected.has(b.id) ? 'skipped' : late ? 'late' : 'waiting'
      return { party: b.party ?? '', who, state } as const
    })
}

/** Qui fait attendre : par destinataire (société), les réponses en attente et celles en retard */
export function waitingByRecipient(items: FqrItem[], today: string) {
  type Row = { who: string; party: string; waiting: number; late: number; worst: number; avg: number | null; _d: number[] }
  const m = new Map<string, Row>()
  const row = (who: string, party: string) => {
    const k = `${who}|${party}`
    if (!m.has(k)) m.set(k, { who, party, waiting: 0, late: 0, worst: 0, avg: null, _d: [] })
    return m.get(k)!
  }
  for (const f of items) {
    if (f.status === 'draft') continue
    // Délai de réponse de chaque destinataire (réponses données, tous indices)
    for (const b of f.template.blocks) {
      const v = f.values[b.id]
      if (b.type !== 'answer' || !f.sent_at || !v?.at || !isAnswered(v)) continue
      const who = recipientsText(f.recipients.filter((r) => r.party === b.party)) || partyLabel(b.party)
      row(who, b.party ?? '')._d.push(Math.max(0, (Date.parse(v.at) - Date.parse(f.sent_at)) / 86_400_000))
    }
    if (f.replaced_by || f.status === 'closed') continue
    for (const p of partyStates(f, today)) {
      if (p.state !== 'waiting' && p.state !== 'late') continue
      const cur = row(p.who, p.party)
      cur.waiting++
      if (p.state === 'late') {
        cur.late++
        cur.worst = Math.max(cur.worst, fqrLateDays(f, today))
      }
    }
  }
  return [...m.values()]
    .filter((r) => r.waiting > 0)
    .map(({ _d, ...r }) => ({ ...r, avg: _d.length ? Math.round((_d.reduce((a, b) => a + b, 0) / _d.length) * 10) / 10 : null }))
    .sort((a, b) => b.late - a.late || b.worst - a.worst || b.waiting - a.waiting)
}

/** Date de retour par défaut d'une nouvelle FQR : 8 jours */
export const defaultDueDate = (today: string, days = 15) => new Date(Date.parse(today) + days * 86_400_000).toISOString().slice(0, 10)

/** Nouvelle FQR vierge sur un modèle (le n° est donné par la base) */
export function blankFqr(template: FqrTemplate): Pick<FqrItem, 'template' | 'values' | 'recipients' | 'copies' | 'subject' | 'indice' | 'due_date'> {
  return { template: normalizeTemplate(template), values: {}, recipients: [], copies: '', subject: '', indice: '1', due_date: null }
}

/** Objet affiché dans le registre : le champ « Ouvrage concerné » (ou le premier champ court), sinon la question */
export function fqrSubject(f: Pick<FqrItem, 'template' | 'values'>): string {
  const field = f.template.blocks.find((b) => b.type === 'field' && /ouvrage|objet|sujet/i.test(b.label)) ?? f.template.blocks.find((b) => b.type === 'field')
  const text =
    (field && f.values[field.id]?.text) ||
    f.template.blocks
      .filter((b) => b.type === 'text')
      .map((b) => f.values[b.id]?.text ?? '')
      .find((t) => t.trim()) ||
    ''
  return text.replace(/\s+/g, ' ').trim().slice(0, 140)
}

/** FQR ouverte depuis un lien avant connexion : rouverte juste après */
const PENDING_FQR = 'batimatch:fqr-open'
export const pendingFqr = {
  get: () => {
    try {
      return sessionStorage.getItem(PENDING_FQR)
    } catch {
      return null
    }
  },
  set: (id: string) => {
    try {
      sessionStorage.setItem(PENDING_FQR, id)
    } catch {
      /* ignoré */
    }
  },
  clear: () => {
    try {
      sessionStorage.removeItem(PENDING_FQR)
    } catch {
      /* ignoré */
    }
  },
}
