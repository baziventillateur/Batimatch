// Lignes telles qu'elles sont stockées en base, et conversion vers le modèle de l'application.
import {
  DEFAULT_SETTINGS,
  type Comment,
  type CompareSettings,
  type Consultation,
  type DpgfItem,
  type Extra,
  type NoteFile,
  type OfferFile,
  type TechNote,
  type Offer,
  type PriceValue,
  type Profile,
  type Project,
  type Review,
  type Role,
  type Verdict,
} from '../lib/types'

export interface ProfileRow {
  id: string
  role: Role
  email: string
  first_name: string
  last_name: string
  company_name: string
  phone: string
  logo_url: string | null
  /** Adresse de l'entreprise : sa base sur la carte */
  address?: string
  lat?: number | null
  lng?: number | null
}

export interface ProjectRow {
  id: string
  owner_id: string
  deleted_at?: string | null
  name: string
  reference: string
  description: string
  access_code: string
  created_at: string
  /** Projet exemple (copie du modèle proposé à chaque acheteur) */
  is_example?: boolean
  /** Date de verrouillage : le projet se consulte mais ne se modifie plus */
  locked_at?: string | null
  /** Adresse du chantier, géolocalisée pour la carte des entreprises */
  address?: string
  lat?: number | null
  lng?: number | null
}

/** draft = invisible des entreprises ; published = ouvert ; suspended = visible mais gelé */
export type LotStatus = 'draft' | 'published' | 'suspended'
export type AccessStatus = 'pending' | 'approved' | 'refused' | 'declined'

/** Demande d'accès d'une entreprise à un lot */
export interface LotAccessRow {
  lot_id: string
  user_id: string
  status: AccessStatus
  requested_at: string
  decided_at: string | null
  /** Motif de « ne pas répondre », visible de l'acheteur */
  comment?: string | null
  /** L'entreprise a confirmé qu'elle répondra au lot */
  intent_at?: string | null
}

export type NotificationKind = 'access_requested' | 'access_approved' | 'access_refused' | 'lot_declined' | 'lot_intent' | 'sso_requested' | 'offer_reminder' | 'lot_published' | 'question_asked' | 'question_answered' | 'question_published' | 'inbox_imported' | 'inbox_questions' | 'inbox_sender' | 'inbox_error' | 'cprd_joined' | 'cprd_proposed' | 'cprd_validated' | 'cprd_team' | 'cprd_assigned' | 'cprd_rework' | 'cprd_refused' | 'cprd_diffused' | 'cprd_call' | 'cprd_remark'

/** Question d'une entreprise sur un lot, et la réponse de l'acheteur */
export interface QuestionRow {
  id: string
  question: string
  answer: string | null
  /** Échange publié pour toutes les entreprises du lot (sans le nom de l'auteur) */
  is_public: boolean
  answered_at: string | null
  created_at: string
  /** Posée par l'utilisateur connecté */
  mine: boolean
  /** Nom de l'entreprise : visible de l'acheteur et de l'auteur seulement */
  company_name: string | null
  company_logo: string | null
}

/** Invitation d'une entreprise par e-mail, sur un ou plusieurs lots */
export interface InvitationRow {
  id: string
  project_id: string
  email: string
  lot_ids: string[]
  /** Compte rattaché : null tant que l'entreprise ne s'est pas connectée */
  user_id: string | null
  created_at: string
  updated_at: string
}

/** Alerte de la cloche, créée par la base quand une demande d'accès évolue */
export interface NotificationRow {
  id: string
  user_id: string
  kind: NotificationKind
  project_id: string | null
  lot_id: string | null
  /** Celui qui a provoqué l'alerte */
  actor_id: string | null
  data: { project?: string; lot?: string; company?: string; contact?: string; comment?: string | null; request?: string; email?: string; users?: string; buyer?: string; due?: string; answer?: string; public?: boolean; item?: string; subject?: string; sheet?: string; refs?: string[]; reason?: string; role?: string }
  read_at: string | null
  created_at: string
}

/** new = à traiter ; contacted = réponse envoyée ; in_progress = activation en cours ; declined = sans suite */
export type SsoStatus = 'new' | 'contacted' | 'in_progress' | 'activated' | 'declined'
export type SsoProvider = 'microsoft' | 'other'

/** E-mail envoyé à l'entreprise : accusé de réception automatique ou réponse de l'administrateur */
export interface SsoMessageRow {
  id: string
  request_id: string
  kind: 'ack' | 'reply'
  subject: string
  body: string
  emailed_at: string | null
  created_at: string
}

/** Demande de connexion SSO déposée depuis la page de connexion */
export interface SsoRequestRow {
  id: string
  company_name: string
  contact_name: string
  email: string
  phone: string
  user_count: string
  provider: SsoProvider
  message: string
  status: SsoStatus
  /** Note interne de l'administrateur */
  admin_note: string
  created_at: string
  updated_at: string
  messages: SsoMessageRow[]
}

export interface SsoRequestInput {
  company: string
  contact: string
  email: string
  phone: string
  users: string
  provider: SsoProvider
  message: string
}

/** Lot tel que le voit une entreprise avant d'y avoir accès : pas de DPGF */
export interface LotCatalogItem {
  id: string
  name: string
  code: string
  due_date: string | null
  status: LotStatus
  line_count: number
  access: AccessStatus | null
}

export interface LotRow {
  id: string
  project_id: string
  deleted_at?: string | null
  name: string
  code: string
  description: string
  due_date: string | null
  /** Absent tant que la base n'a pas été mise à jour : traité comme publié */
  status?: LotStatus
  items: DpgfItem[]
  position: number
  created_at: string
  updated_at: string
}

export interface LotPrivateRow {
  lot_id: string
  budget: number | null
  budget_prices: Record<string, number> | null
  settings: Partial<CompareSettings>
  awarded_offer_id: string | null
}

export interface OfferRow {
  id: string
  lot_id: string
  company_id: string | null
  source: 'platform' | 'manual'
  status: 'draft' | 'submitted'
  version: number
  company_name: string
  contact_first_name: string
  contact_last_name: string
  contact_email: string
  contact_phone: string
  logo_url: string | null
  received_at: string | null
  prices: Record<string, PriceValue>
  quantities?: Record<string, number>
  discount_pct: number
  discount_amount?: number
  extras: Extra[]
  duration_weeks: number | null
  valid_until: string | null
  reserves: string
  message: string
  tech_note?: TechNote | null
  files?: OfferFile[]
  submitted_at: string | null
  updated_at?: string
}

export interface ReviewRow {
  offer_id: string
  lot_id: string
  scores: Record<string, number>
  verdict: Verdict | null
}

export interface CommentRow {
  id: string
  offer_id: string
  lot_id: string
  author_id: string | null
  body: string
  created_at: string
  item_id?: string | null
  files?: NoteFile[]
}

export interface MemberRow {
  project_id: string
  user_id: string
  joined_at: string
}

// ————————————————————————— Conversions —————————————————————————

const num = (v: unknown): number | null => {
  if (v == null || v === '') return null
  const n = Number(v)
  return isFinite(n) ? n : null
}

export const toProfile = (r: ProfileRow): Profile => ({
  id: r.id,
  role: r.role,
  email: r.email ?? '',
  firstName: r.first_name ?? '',
  lastName: r.last_name ?? '',
  companyName: r.company_name ?? '',
  phone: r.phone ?? '',
  logoUrl: r.logo_url ?? null,
  address: r.address ?? '',
  lat: r.lat ?? null,
  lng: r.lng ?? null,
})

export const fromProfile = (p: Partial<Profile>): Partial<ProfileRow> => {
  const out: Partial<ProfileRow> = {}
  if (p.firstName !== undefined) out.first_name = p.firstName
  if (p.lastName !== undefined) out.last_name = p.lastName
  if (p.companyName !== undefined) out.company_name = p.companyName
  if (p.phone !== undefined) out.phone = p.phone
  if (p.logoUrl !== undefined) out.logo_url = p.logoUrl
  if (p.role !== undefined) out.role = p.role
  return out
}

export const toProject = (r: ProjectRow): Project => ({
  id: r.id,
  ownerId: r.owner_id,
  name: r.name,
  reference: r.reference ?? '',
  description: r.description ?? '',
  accessCode: r.access_code,
  createdAt: r.created_at,
  isExample: !!r.is_example,
})

export const toOffer = (r: OfferRow): Offer => ({
  id: r.id,
  companyId: r.company_id,
  source: r.source,
  status: r.status,
  company: r.company_name ?? '',
  contact: {
    firstName: r.contact_first_name ?? '',
    lastName: r.contact_last_name ?? '',
    email: r.contact_email ?? '',
    phone: r.contact_phone ?? '',
  },
  logoUrl: r.logo_url ?? null,
  version: r.version ?? 1,
  receivedAt: r.received_at ?? null,
  submittedAt: r.submitted_at ?? null,
  prices: r.prices ?? {},
  discountPct: num(r.discount_pct) ?? 0,
  discountAmount: num(r.discount_amount) ?? 0,
  extras: r.extras ?? [],
  durationWeeks: num(r.duration_weeks),
  validUntil: r.valid_until ?? null,
  reserves: r.reserves ?? '',
  message: r.message ?? '',
  techNote: r.tech_note ?? null,
  files: Array.isArray(r.files) ? r.files : [],
  quantities: r.quantities ?? {},
})

export const fromOffer = (o: Offer, lotId: string): OfferRow => ({
  id: o.id,
  lot_id: lotId,
  company_id: o.companyId,
  source: o.source,
  status: o.status,
  version: o.version,
  company_name: o.company,
  contact_first_name: o.contact.firstName,
  contact_last_name: o.contact.lastName,
  contact_email: o.contact.email,
  contact_phone: o.contact.phone,
  logo_url: o.logoUrl,
  received_at: o.receivedAt,
  prices: o.prices,
  discount_pct: o.discountPct || 0,
  discount_amount: o.discountAmount || 0,
  extras: o.extras,
  duration_weeks: o.durationWeeks,
  valid_until: o.validUntil,
  reserves: o.reserves,
  message: o.message,
  tech_note: o.techNote ?? null,
  files: o.files ?? [],
  quantities: o.quantities ?? {},
  submitted_at: o.submittedAt,
})

export const toSettings = (s: Partial<CompareSettings> | null | undefined): CompareSettings => ({
  ...DEFAULT_SETTINGS,
  ...(s ?? {}),
  criteria: s?.criteria?.length ? s.criteria : DEFAULT_SETTINGS.criteria,
  pseRetained: s?.pseRetained ?? {},
  extrasRetained: s?.extrasRetained ?? {},
})

export function toConsultation(lot: LotRow, project: Pick<ProjectRow, 'name' | 'locked_at'> | null, priv: LotPrivateRow | null, offers: OfferRow[]): Consultation {
  return {
    id: lot.id,
    projectId: lot.project_id,
    name: lot.name,
    affaire: project?.name ?? '',
    locked: !!project?.locked_at,
    lot: lot.code ?? '',
    dueDate: lot.due_date,
    status: lot.status ?? 'published',
    budget: num(priv?.budget),
    budgetPrices: priv?.budget_prices ?? {},
    description: lot.description ?? '',
    items: lot.items ?? [],
    offers: offers.map(toOffer),
    settings: toSettings(priv?.settings),
    awardedOfferId: priv?.awarded_offer_id ?? null,
    createdAt: lot.created_at,
    updatedAt: lot.updated_at,
  }
}

export const toReview = (r: ReviewRow): Review => ({ offerId: r.offer_id, scores: r.scores ?? {}, verdict: r.verdict ?? null })

export const toComment = (r: CommentRow): Comment => ({
  id: r.id,
  offerId: r.offer_id,
  body: r.body,
  createdAt: r.created_at,
  authorId: r.author_id,
  itemId: r.item_id ?? null,
  files: Array.isArray(r.files) ? r.files : [],
})

// ─── Import des offres par e-mail ───────────────────────────────────────────
/** sender : expéditeur à confirmer ; queued/reading : lecture ; to_price/pricing : prix ; questions : à compléter ; imported : offre créée */
export type InboxStatus = 'sender' | 'queued' | 'reading' | 'to_price' | 'pricing' | 'questions' | 'imported' | 'ignored' | 'error'

export interface InboxFile {
  path: string
  name: string
  type: string
  size: number
}

export interface InboxQuestion {
  key: string
  text: string
  /** Simple information : ne bloque pas l'import */
  info?: boolean
  /** Correction proposée : « reprice » = relire les prix du devis */
  fix?: 'reprice'
}

/** Ce que l'IA a lu dans le mail transféré */
export interface InboxReading {
  est_une_offre: boolean
  document_principal: string | null
  entreprise: { nom: string | null; siret: string | null; adresse: string | null; email: string | null; telephone: string | null }
  contact: { prenom: string | null; nom: string | null; email: string | null; telephone: string | null; fonction: string | null }
  projet_lu: string | null
  lot_lu: string | null
  lot_id: string | null
  certitude: 'haute' | 'moyenne' | 'faible'
  raison: string | null
  total_ht: number | null
  delai_semaines: number | null
  validite: string | null
  reserves: string | null
  resume: string | null
}

/** Prix rapprochés du DPGF du lot */
export interface InboxPricing {
  lot_id: string
  lines: number
  priced: number
  total: number
  doc_total: number | null
  total_ok: boolean | null
  extras: unknown[]
  delai_semaines: number | null
  validite: string | null
  sans_correspondance: string[]
  commentaire: string | null
}

export interface InboxAnswers {
  lot_id: string
  company: string
  first_name: string
  last_name: string
  email: string
  phone: string
}

export interface InboxItemRow {
  id: string
  status: InboxStatus
  error: string | null
  from_email: string
  from_name: string
  subject: string
  received_at: string
  original: { email?: string; name?: string; subject?: string; date?: string }
  files: InboxFile[]
  reading: InboxReading | null
  pricing: InboxPricing | null
  lot_id: string | null
  questions: InboxQuestion[]
  answers: (InboxAnswers & { confirmed?: boolean }) | null
  offer_id: string | null
  created_at: string
  updated_at: string
}

export interface InboxAddress {
  address: string
  /** Adresses autorisées à transférer, en plus de celle du compte */
  senders: string[]
  account: string
}
