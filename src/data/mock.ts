// Backend de démonstration en mémoire (stocké dans le navigateur), qui reproduit
// les règles d'accès de la base Supabase. Sert au développement et aux tests visuels.
import type { SignUpInput, Backend, OfferLite, TrashItems } from './backend'
import type { FileRow } from '../lib/files'
import type { InboxItemRow, InvitationRow, NotificationRow, SsoRequestRow, CommentRow, LotAccessRow, LotCatalogItem, LotPrivateRow, LotRow, MemberRow, OfferRow, ProfileRow, ProjectRow, QuestionRow, ReviewRow } from './rows'
import { uid } from '../lib/id'
import { companyTrigram, expectedAnswers, isAnswered, nextFqrIndice, pendingParties, normalizeFqrCodes, normalizeRecipients, normalizeTemplate, type FqrItem, type FqrTemplate, type FqrValue } from '../lib/fqr'
import { DEFAULT_PARTIES, addDays, findLotCode, isLotNumber, lotCodeLike, lotKey, normalizeCodes, normalizePeople, normalizeRows, todayIso, type CprdPerson, type CprdFile, type CprdMailKind, type CprdMailLog, type CprdMember, type CprdNote, type CprdParty, type CprdRow, type CprdSheet, type CprdStatus } from '../lib/cprd'
import { EXAMPLE_ACCOUNTS, buildExampleTemplate, materializeExample } from '../lib/example'

const files = new Map<string, Blob>()
/** En démo aucun email ne part : le code de connexion est toujours le même */
export const DEMO_CODE = '123456'
const pendingSignups = new Map<string, Omit<SignUpInput, 'email' | 'password'>>()

/** Démonstration : feuille CPRD telle qu'elle est rangée en base */
interface CprdStored {
  id: string
  project_id: string
  lot_id: string | null
  lot_code?: string
  company_name: string
  company_email: string
  trigram: string
  token: string
  status: CprdStatus
  visa_weeks: number
  ged_url?: string
  parties: CprdParty[]
  rows: CprdRow[]
  version: number
  updated_at: string
  lead_id?: string | null
  helpers?: string[]
  contacts?: string[]
  people?: CprdPerson[]
  due_date?: string | null
  weekly?: boolean
  company_seen_at?: string | null
  created_at?: string
}

/** Démonstration : équipe CPRD (entreprise générale) et journal des e-mails (aucun ne part) */
interface CprdTeamStored {
  id: string
  project_id: string
  email: string
  user_id: string | null
  name?: string
  role: 'admin' | 'member'
  is_owner: boolean
  token: string
  joined_at: string | null
  created_at: string
}
interface CprdMailStored {
  id: string
  project_id: string
  sheet_id: string | null
  kind: CprdMailKind
  message: string
  sent_by: string | null
  status: CprdMailLog['status']
  to: string[]
  created_at: string
}

interface FqrStored extends Omit<FqrItem, 'project_name' | 'role' | 'my_parties' | 'created_by_name' | 'created_by_company' | 'mails'> {
  created_by: string
}

interface Db {
  fqr?: FqrStored[]
  fqrTemplates?: (FqrTemplate & { owner_id: string })[]
  fqrSettings?: Record<string, unknown>
  fqrMails?: { id: string; fqr_id: string; kind: string; to: string; status: string; at: string }[]
  cprd?: CprdStored[]
  cprdMembers?: { sheet_id: string; user_id: string }[]
  cprdNotes?: CprdNote[]
  cprdTeam?: CprdTeamStored[]
  cprdMails?: CprdMailStored[]
  cprdSettings?: Record<string, { weekly: boolean; paused_until: string | null; codes?: unknown }>
  /** Invitations envoyées par e-mail (démonstration : aucun e-mail ne part) */
  invitations?: InvitationRow[]
  /** Codes de verrouillage par projet (démonstration : en clair dans le navigateur) */
  locks?: Record<string, { code: string; reset?: string }>
  users: { id: string; email: string; password: string }[]
  profiles: ProfileRow[]
  projects: ProjectRow[]
  members: MemberRow[]
  lots: LotRow[]
  privates: LotPrivateRow[]
  access: LotAccessRow[]
  offers: OfferRow[]
  reviews: ReviewRow[]
  comments: CommentRow[]
  notifications: NotificationRow[]
  sso: SsoRequestRow[]
  session: string | null
}

const KEY = 'batimatch:mock'
const empty = (): Db => ({ users: [], profiles: [], projects: [], members: [], lots: [], privates: [], access: [], offers: [], reviews: [], comments: [], notifications: [], sso: [], session: null })

function load(): Db {
  try {
    const raw = localStorage.getItem(KEY)
    return raw ? { ...empty(), ...JSON.parse(raw) } : empty()
  } catch {
    return empty()
  }
}

export function createMockBackend(): Backend {
  let db = load()
  let memFiles: { row: FileRow; url: string }[] = []
  /** Démonstration : mails reçus et adresses autorisées, gardés le temps de la session */
  let inbox: InboxItemRow[] | null = null
  let inboxSenders: string[] = []
  /** Démonstration : questions gardées le temps de la session */
  let questions: (QuestionRow & { lot_id: string; company_id: string })[] = []
  const listeners = new Set<(id: string | null) => void>()
  const save = () => {
    try {
      localStorage.setItem(KEY, JSON.stringify(db))
    } catch {
      /* stockage indisponible : on reste en mémoire */
    }
  }
  const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v))
  /** Même rôle que le déclencheur de la base : une alerte quand une demande d'accès évolue */
  const notify = (kind: NotificationRow['kind'], lotId: string, companyId: string, toOwner: boolean, comment?: string) => {
    const l = db.lots.find((x) => x.id === lotId)
    const p = db.projects.find((x) => x.id === l?.project_id)
    const c = db.profiles.find((x) => x.id === companyId)
    // Projet exemple : entreprises fictives, aucune alerte
    if (!l || !p || p.is_example) return
    db.notifications.push({
      id: uid(),
      user_id: toOwner ? p.owner_id : companyId,
      kind,
      project_id: p.id,
      lot_id: l.id,
      actor_id: toOwner ? companyId : p.owner_id,
      data: { project: p.name, lot: l.name, company: c?.company_name || [c?.first_name, c?.last_name].filter(Boolean).join(' '), contact: [c?.first_name, c?.last_name].filter(Boolean).join(' '), comment },
      read_at: null,
      created_at: new Date().toISOString(),
    })
  }
  const now = () => new Date().toISOString()
  const today = () => new Date().toISOString().slice(0, 10)
  const me = () => {
    if (!db.session) throw new Error('Session expirée : reconnectez-vous.')
    return db.session
  }
  const isOwner = (pid: string) => db.projects.some((p) => p.id === pid && p.owner_id === db.session)
  // ─── CPRD : équipe de l'entreprise générale (mêmes règles que la base) ───
  const cprdRoleOf = (pid: string): 'admin' | 'member' | null =>
    isOwner(pid) ? 'admin' : ((db.cprdTeam ?? []).find((t) => t.project_id === pid && t.user_id === db.session && db.projects.some((p) => p.id === pid && !p.deleted_at))?.role ?? null)
  const cprdStaff = (s: CprdStored) => {
    const r = cprdRoleOf(s.project_id)
    return r === 'admin' || (r === 'member' && (db.cprdTeam ?? []).some((t) => (t.id === s.lead_id || (s.helpers ?? []).includes(t.id)) && t.user_id === db.session))
  }
  /** Co-responsables : sans doublon ni l'interlocuteur, tous de l'équipe du projet */
  const cleanHelpers = (pid: string, lead: string | null | undefined, xs: string[]) => {
    const out = [...new Set(xs)].filter((x) => x && x !== lead)
    if (out.length > 20) throw new Error('cprd_helpers')
    if (out.some((x) => !(db.cprdTeam ?? []).some((t) => t.id === x && t.project_id === pid))) throw new Error('cprd_lead')
    return out
  }
  /** Prévenir ceux qui arrivent sur une entreprise (pas soi-même, ni qui y était déjà) */
  const notifyArrivals = (s: CprdStored, before: string[]) => {
    const meId = db.session
    const p = db.projects.find((x) => x.id === s.project_id)
    for (const id of [s.lead_id, ...(s.helpers ?? [])]) {
      if (!id || before.includes(id)) continue
      const t = (db.cprdTeam ?? []).find((x) => x.id === id)
      if (t?.user_id && t.user_id !== meId) db.notifications.push({ id: uid(), user_id: t.user_id, kind: 'cprd_assigned', project_id: s.project_id, lot_id: s.lot_id, actor_id: meId, data: { sheet: s.id, company: s.company_name, project: p?.name }, read_at: null, created_at: now() })
    }
  }
  const cprdOwnerRow = (pid: string): CprdTeamStored => {
    const team = (db.cprdTeam ??= [])
    let t = team.find((x) => x.project_id === pid && x.is_owner)
    if (!t) {
      const p = db.projects.find((x) => x.id === pid)!
      const pr = db.profiles.find((x) => x.id === p.owner_id)
      t = { id: uid(), project_id: pid, email: (pr?.email ?? '').toLowerCase(), user_id: p.owner_id, role: 'admin', is_owner: true, token: uid().replace(/-/g, ''), joined_at: now(), created_at: now() }
      team.push(t)
    }
    return t
  }
  const teamName = (t: { user_id: string | null; email: string; name?: string }, fallbackEmail = true) => {
    const pr = t.user_id ? db.profiles.find((x) => x.id === t.user_id) : null
    return [pr?.first_name, pr?.last_name].filter(Boolean).join(' ') || t.name || (fallbackEmail ? t.email : '')
  }
  /** Comptes de l'entreprise générale à prévenir : le responsable s'il a un compte, sinon les administrateurs */
  const cprdEgUsers = (s: CprdStored): string[] => {
    const staff = (db.cprdTeam ?? []).filter((t) => (t.id === s.lead_id || (s.helpers ?? []).includes(t.id)) && t.user_id)
    if (staff.length) return [...new Set(staff.map((t) => t.user_id!))]
    const p = db.projects.find((x) => x.id === s.project_id)
    return [...new Set([p?.owner_id, ...(db.cprdTeam ?? []).filter((t) => t.project_id === s.project_id && t.role === 'admin' && t.user_id).map((t) => t.user_id)].filter(Boolean) as string[])]
  }
  const myEmail = () => (db.users.find((u) => u.id === db.session)?.email ?? '').toLowerCase()
  const fqrOf = (id: string) => {
    const f = (db.fqr ?? []).find((x) => x.id === id)
    if (!f) throw new Error('fqr_missing')
    return f
  }
  const cleanLotCode = (c: string | null | undefined) => (c ?? '').replace(/\s+/g, '').toUpperCase().slice(0, 12)
  // Comme la base : un lot de consultation numéroté entre dans la liste des lots du projet s'il n'y est pas déjà
  // (un nom sans numéro n'y entre pas) ; les entreprises du CPRD de ce lot s'y relient et suivent sa renumérotation
  const listProjectLot = (lot: LotRow, renumbered: boolean) => {
    const key = lotKey(lot.code)
    if (!key) return
    const cur = db.cprdSettings?.[lot.project_id] ?? { weekly: true, paused_until: null }
    const codes = normalizeCodes(cur.codes)
    let entry = findLotCode(codes.lots, lot.code)?.code
    if (!entry) {
      if (!isLotNumber(lot.code) || codes.lots.length >= 200) return
      entry = lotCodeLike(lot.code, codes.lots)
      const lots = [...codes.lots, { code: entry, label: (lot.name ?? '').trim().slice(0, 80) }]
      db.cprdSettings = { ...(db.cprdSettings ?? {}), [lot.project_id]: { ...cur, codes: { ...(cur.codes ?? {}), lots } } }
    }
    for (const s of db.cprd ?? []) {
      if (s.project_id === lot.project_id && !s.lot_id && s.lot_code && lotKey(s.lot_code) === key) s.lot_id = lot.id
      if (renumbered && s.lot_id === lot.id && s.lot_code) s.lot_code = entry
    }
  }
  const cleanContacts = (xs: string[]) => [...new Set(xs.map((x) => x.trim().toLowerCase()).filter((x) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(x)))].slice(0, 10)
  // Contacts détaillés → adresses qui reçoivent des e-mails (interlocuteur principal d'abord) et adresse principale
  const fromPeople = (people: CprdPerson[]) => {
    const p = normalizePeople(people)
    const ordered = [...p.filter((x) => x.main), ...p.filter((x) => !x.main)]
    return { people: p, contacts: ordered.filter((x) => x.notify !== 'none').map((x) => x.email), company_email: ordered[0]?.email ?? '' }
  }
  /** Démonstration : l'e-mail est seulement noté au journal */
  const logMail = (s: { project_id: string; id: string | null; contacts?: string[]; company_email?: string }, kind: CprdMailKind, message: string, to?: string[]) => {
    db.cprdMails = [...(db.cprdMails ?? []), { id: uid(), project_id: s.project_id, sheet_id: s.id, kind, message, sent_by: db.session, status: 'sent', to: to ?? s.contacts ?? (s.company_email ? [s.company_email] : []), created_at: now() }]
  }
  /** Contact de l'entreprise en lecture seule (repéré par l'e-mail de son compte) */
  const readOnlyIn = (s: { people?: CprdPerson[] }, uid: string) => {
    const email = (db.profiles.find((u) => u.id === uid)?.email ?? '').toLowerCase()
    return normalizePeople(s.people).some((x) => x.access === 'read' && x.email === email)
  }
  const isMember = (pid: string) => db.members.some((m) => m.project_id === pid && m.user_id === db.session)
  const lotProject = (lid: string) => db.lots.find((l) => l.id === lid)?.project_id ?? ''
  const lotOpen = (lid: string) => {
    const l = db.lots.find((x) => x.id === lid)
    return !!l && (l.status ?? 'published') === 'published' && (!l.due_date || l.due_date >= today())
  }
  /** Entreprise acceptée sur un lot visible */
  const hasAccess = (lid: string) => {
    const l = db.lots.find((x) => x.id === lid)
    return !!l && (l.status ?? 'published') !== 'draft' && isMember(l.project_id) && db.access.some((a) => a.lot_id === lid && a.user_id === db.session && a.status === 'approved')
  }
  const canSeeOffer = (o: OfferRow) => o.company_id === db.session || (isOwner(lotProject(o.lot_id)) && (o.status === 'submitted' || o.source === 'manual'))
  const delay = <T,>(v: T) => new Promise<T>((r) => setTimeout(() => r(v), 60))
  /** Projet verrouillé : aucune écriture */
  const guard = (pid: string) => {
    if (db.projects.find((p) => p.id === pid)?.locked_at) throw new Error('project_locked')
  }
  const deny = () => {
    throw new Error('new row violates row-level security policy')
  }
  const code = () => {
    const a = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'
    let c = ''
    do {
      c = Array.from({ length: 6 }, () => a[Math.floor(Math.random() * a.length)]).join('')
    } while (db.projects.some((p) => p.access_code === c))
    return c
  }

  return {
    kind: 'mock',

    async getUserId() {
      return db.session
    },
    onAuthChange(cb) {
      listeners.add(cb)
      return () => listeners.delete(cb)
    },
    async signUp(i) {
      if (db.users.some((u) => u.email.toLowerCase() === i.email.toLowerCase())) throw new Error('User already registered')
      if (i.password.length < 6) throw new Error('Password should be at least 6 characters')
      const id = uid()
      db.users.push({ id, email: i.email, password: i.password })
      db.profiles.push({ id, role: i.role, email: i.email, first_name: i.firstName, last_name: i.lastName, company_name: i.companyName, phone: i.phone, logo_url: null })
      db.session = id
      save()
      listeners.forEach((l) => l(id))
      return delay({ needsConfirmation: false })
    },
    async signIn(email, password) {
      const u = db.users.find((x) => x.email.toLowerCase() === email.toLowerCase() && x.password === password)
      if (!u) throw new Error('Invalid login credentials')
      db.session = u.id
      save()
      listeners.forEach((l) => l(u.id))
      await delay(null)
    },
    async requestCode(email, signup) {
      const known = db.users.some((u) => u.email.toLowerCase() === email.toLowerCase())
      if (!known && !signup) throw new Error('Signups not allowed for otp')
      if (!known && signup) pendingSignups.set(email.toLowerCase(), signup)
      await delay(null)
    },
    async verifyCode(email, code) {
      if (code !== DEMO_CODE) throw new Error('Token has expired or is invalid')
      let u = db.users.find((x) => x.email.toLowerCase() === email.toLowerCase())
      if (!u) {
        const i = pendingSignups.get(email.toLowerCase())
        if (!i) throw new Error('Token has expired or is invalid')
        u = { id: uid(), email, password: '' }
        db.users.push(u)
        db.profiles.push({ id: u.id, role: i.role, email, first_name: i.firstName, last_name: i.lastName, company_name: i.companyName, phone: i.phone, logo_url: null })
        pendingSignups.delete(email.toLowerCase())
      }
      const id = u.id
      db.session = id
      save()
      listeners.forEach((l) => l(id))
      await delay(null)
    },
    async signOut() {
      db.session = null
      save()
      listeners.forEach((l) => l(null))
    },
    async resetPassword() {
      await delay(null)
    },

    onPasswordRecovery() {
      return () => {}
    },
    async updatePassword() {
      await delay(null)
    },

    async getProfile(id) {
      const p = db.profiles.find((x) => x.id === id)
      if (!p) return null
      const visible =
        id === db.session ||
        db.members.some((m) => m.user_id === id && isOwner(m.project_id)) ||
        db.projects.some((pr) => pr.owner_id === id && isMember(pr.id))
      return delay(visible ? clone(p) : null)
    },
    async mcpStatus() {
      return delay({ allowed: false, read_only: true, last_used: null, drafts_today: 0, sends_today: 0, recent: [] })
    },
    async setMcpReadOnly() {
      await delay(null)
    },
    async oauthRequest() {
      throw new Error('Connexion indisponible en démonstration.')
    },
    async oauthDecide() {
      throw new Error('Connexion indisponible en démonstration.')
    },
    async updateProfile(id, patch) {
      if (id !== me()) deny()
      let p = db.profiles.find((x) => x.id === id)
      if (!p) {
        p = { id, role: 'company', email: db.users.find((u) => u.id === id)?.email ?? '', first_name: '', last_name: '', company_name: '', phone: '', logo_url: null }
        db.profiles.push(p)
      }
      Object.assign(p, patch)
      save()
      return delay(clone(p))
    },
    async uploadImage(_userId, _path, file) {
      // En démonstration, l'image est conservée en data URL
      return new Promise<string>((resolve, reject) => {
        const r = new FileReader()
        r.onload = () => resolve(String(r.result))
        r.onerror = () => reject(r.error)
        r.readAsDataURL(file)
      })
    },

    async listProjects() {
      const uidMe = me()
      const projects = db.projects.filter((p) => !p.deleted_at && (p.owner_id === uidMe || isMember(p.id))).sort((a, b) => b.created_at.localeCompare(a.created_at))
      return delay(
        projects.map((project) => {
          const lots = db.lots.filter((l) => l.project_id === project.id && !l.deleted_at).sort((a, b) => a.position - b.position)
          const ids = new Set(lots.map((l) => l.id))
          const o = db.profiles.find((x) => x.id === project.owner_id)
          return {
            owner: o && project.owner_id !== uidMe ? { company_name: o.company_name, logo_url: o.logo_url } : undefined,
            project: clone(project),
            lots: lots.filter((l) => isOwner(project.id) || hasAccess(l.id)).map(({ id, name, code, due_date }) => ({ id, name, code, due_date })),
            offers: db.offers.filter((o) => ids.has(o.lot_id) && canSeeOffer(o)).map(({ id, lot_id, status, company_id }) => ({ id, lot_id, status, company_id })),
          }
        }),
      )
    },
    async createProject(input) {
      const row: ProjectRow = { id: uid(), owner_id: me(), access_code: code(), created_at: now(), ...input }
      db.projects.push(row)
      save()
      return delay(clone(row))
    },
    async copyProject(id) {
      const src = db.projects.find((p) => p.id === id)
      if (!src || !isOwner(id)) throw new Error('copy_forbidden')
      const ids = new Map<string, string>()
      const nid = (k: string) => ids.get(k) ?? (ids.set(k, uid()), ids.get(k)!)
      const row: ProjectRow = { id: uid(), owner_id: me(), access_code: code(), created_at: now(), name: `${src.name} (copie)`, reference: src.reference, description: src.description }
      const lots = db.lots.filter((l) => l.project_id === id)
      const lotIds = new Set(lots.map((l) => l.id))
      const offers = db.offers.filter((o) => lotIds.has(o.lot_id) && (o.status === 'submitted' || o.source === 'manual'))
      const kept = new Set(offers.map((o) => o.id))
      db.projects.push(row)
      db.lots.push(...lots.map((l) => ({ ...clone(l), id: nid(l.id), project_id: row.id, status: 'draft' as const })))
      db.offers.push(...offers.map((o) => ({ ...clone(o), id: nid(o.id), lot_id: nid(o.lot_id), company_id: null, source: 'manual' as const, status: 'submitted' as const, submitted_at: null })))
      db.privates.push(...db.privates.filter((p) => lotIds.has(p.lot_id)).map((p) => ({ ...clone(p), lot_id: nid(p.lot_id), awarded_offer_id: p.awarded_offer_id && kept.has(p.awarded_offer_id) ? nid(p.awarded_offer_id) : null })))
      db.reviews.push(...db.reviews.filter((r) => kept.has(r.offer_id)).map((r) => ({ ...clone(r), offer_id: nid(r.offer_id), lot_id: nid(r.lot_id) })))
      db.comments.push(...db.comments.filter((c) => kept.has(c.offer_id)).map((c) => ({ ...clone(c), id: uid(), offer_id: nid(c.offer_id), lot_id: nid(c.lot_id), author_id: me() })))
      save()
      return delay(row.id)
    },
    async lockProject(id, lockCode) {
      const p = db.projects.find((x) => x.id === id)
      if (!p || !isOwner(id)) throw new Error('lock_forbidden')
      db.locks ??= {}
      if (!db.locks[id]) {
        if (!lockCode || lockCode.trim().length < 4) throw new Error('lock_code_required')
        db.locks[id] = { code: lockCode.trim() }
      }
      p.locked_at = now()
      save()
    },
    async unlockProject(id, lockCode) {
      const p = db.projects.find((x) => x.id === id)
      if (!p || !isOwner(id)) throw new Error('lock_forbidden')
      if (db.locks?.[id]?.code !== lockCode.trim()) return delay('wrong' as const)
      p.locked_at = null
      save()
      return delay('ok' as const)
    },
    async requestLockReset(id) {
      if (!isOwner(id) || !db.locks?.[id]) throw new Error('lock_missing')
      // Démonstration : pas d'e-mail, le code à usage unique est toujours le même
      db.locks![id].reset = DEMO_CODE
      save()
    },
    async resetLockCode(id, reset, lockCode) {
      const p = db.projects.find((x) => x.id === id)
      const k = db.locks?.[id]
      if (!p || !k || !isOwner(id)) throw new Error('lock_missing')
      if (lockCode.trim().length < 4) throw new Error('lock_code_required')
      if (!k.reset) return delay('expired' as const)
      if (k.reset !== reset.trim()) return delay('wrong' as const)
      db.locks![id] = { code: lockCode.trim() }
      p.locked_at = null
      save()
      return delay('ok' as const)
    },
    async updateProject(id, patch) {
      if (!isOwner(id)) deny()
      guard(id)
      Object.assign(db.projects.find((p) => p.id === id)!, patch)
      save()
    },
    async deleteProject(id) {
      if (!isOwner(id)) deny()
      guard(id)
      db.projects = db.projects.map((p) => (p.id === id ? { ...p, deleted_at: new Date().toISOString() } : p))
      save()
    },
    async listTrash(): Promise<TrashItems> {
      const uidMe = me()
      const projects = db.projects.filter((p) => p.owner_id === uidMe && p.deleted_at)
      const lots = db.lots
        .filter((l) => l.deleted_at && db.projects.some((p) => p.id === l.project_id && p.owner_id === uidMe))
        .map((l) => ({ ...clone(l), project_name: db.projects.find((p) => p.id === l.project_id)?.name ?? '' }))
      return delay({ projects: clone(projects), lots })
    },
    async restoreProject(id) {
      if (!isOwner(id)) deny()
      db.projects = db.projects.map((p) => (p.id === id ? { ...p, deleted_at: null } : p))
      save()
    },
    async restoreLot(id) {
      if (!isOwner(lotProject(id))) deny()
      db.lots = db.lots.map((l) => (l.id === id ? { ...l, deleted_at: null } : l))
      save()
    },
    async purgeProject(id) {
      if (!isOwner(id)) deny()
      guard(id)
      const lots = new Set(db.lots.filter((l) => l.project_id === id).map((l) => l.id))
      db.projects = db.projects.filter((p) => p.id !== id)
      db.members = db.members.filter((m) => m.project_id !== id)
      db.lots = db.lots.filter((l) => !lots.has(l.id))
      db.access = db.access.filter((a) => !lots.has(a.lot_id))
      db.privates = db.privates.filter((p) => !lots.has(p.lot_id))
      db.offers = db.offers.filter((o) => !lots.has(o.lot_id))
      db.reviews = db.reviews.filter((r) => !lots.has(r.lot_id))
      db.comments = db.comments.filter((c) => !lots.has(c.lot_id))
      save()
    },
    async getProject(id) {
      const project = db.projects.find((p) => p.id === id)
      if (!project || !(isOwner(id) || isMember(id))) throw new Error('Projet introuvable.')
      const owner = isOwner(id)
      const all = db.lots.filter((l) => l.project_id === id && !l.deleted_at).sort((a, b) => a.position - b.position || a.created_at.localeCompare(b.created_at))
      const lots = owner ? all : all.filter((l) => hasAccess(l.id))
      const ids = new Set(all.map((l) => l.id))
      const catalog: LotCatalogItem[] = owner
        ? []
        : all
            .filter((l) => (l.status ?? 'published') !== 'draft')
            .map((l) => ({
              id: l.id, name: l.name, code: l.code, due_date: l.due_date, status: l.status ?? 'published',
              line_count: (l.items ?? []).filter((i) => i.kind === 'line').length,
              access: db.access.find((a) => a.lot_id === l.id && a.user_id === db.session)?.status ?? null,
            }))
      const members = db.members.filter((m) => m.project_id === id && (owner || m.user_id === db.session))
      return delay(
        clone({
          project,
          owner: db.profiles.find((p) => p.id === project.owner_id) ?? null,
          lots,
          privates: owner ? db.privates.filter((p) => ids.has(p.lot_id)) : [],
          catalog,
          access: db.access.filter((a) => ids.has(a.lot_id) && (owner || a.user_id === db.session)),
          offers: db.offers
            .filter((o) => ids.has(o.lot_id) && canSeeOffer(o))
            .map((o): OfferLite => ({
              id: o.id, lot_id: o.lot_id, company_id: o.company_id, source: o.source, status: o.status, company_name: o.company_name,
              logo_url: o.logo_url, submitted_at: o.submitted_at, updated_at: o.updated_at, version: o.version, prices: o.prices, quantities: o.quantities, discount_pct: o.discount_pct, discount_amount: o.discount_amount,
            })),
          members: members.map((m) => ({ ...m, profile: db.profiles.find((p) => p.id === m.user_id) ?? null })),
        }),
      )
    },
    async projectPreview(c) {
      const p = db.projects.find((x) => x.access_code === c.trim().toUpperCase().replace(/\s/g, '') && !x.is_example)
      if (!p) return delay(null)
      const owner = db.profiles.find((x) => x.id === p.owner_id)
      const lots = db.lots.filter((l) => l.project_id === p.id && l.status === 'published')
      return delay({ name: p.name, buyer: owner?.company_name ?? '', logo_url: owner?.logo_url ?? null, lots: lots.length, due: lots.map((l) => l.due_date).filter(Boolean).sort()[0] ?? null })
    },
    async trackVisit() {},
    async adminAudience() {
      return delay({ d7: 0, d30: 0, mobile30: 0, installed30: 0, invites30: 0, signups30: 0, accounts: db.profiles.length, buyers: db.profiles.filter((p) => p.role === 'buyer').length, projects: db.projects.length, pro: 0, sources: [], days: [] })
    },
    async joinProject(c) {
      const uidMe = me()
      const p = db.projects.find((x) => x.access_code === c.trim().toUpperCase().replace(/\s/g, '') && !x.is_example)
      if (!p) throw new Error('Code inconnu : vérifiez le code transmis par l’acheteur.')
      if (p.owner_id !== uidMe && !isMember(p.id)) db.members.push({ project_id: p.id, user_id: uidMe, joined_at: now() })
      save()
      return delay(p.id)
    },
    async removeMember(projectId, userId) {
      if (!(isOwner(projectId) || userId === db.session)) deny()
      db.members = db.members.filter((m) => !(m.project_id === projectId && m.user_id === userId))
      save()
    },
    async openExampleProject() {
      const uidMe = me()
      if (db.profiles.find((p) => p.id === uidMe)?.role !== 'buyer') throw new Error('example_buyer_only')
      const existing = db.projects.filter((p) => p.owner_id === uidMe && p.is_example).sort((a, b) => b.created_at.localeCompare(a.created_at))[0]
      if (existing) return delay(existing.id)
      // Entreprises fictives : un profil, mais aucun compte de connexion
      for (const c of EXAMPLE_ACCOUNTS) {
        if (db.profiles.some((p) => p.id === c.id)) continue
        db.profiles.push({ id: c.id, role: 'company', email: c.email, first_name: c.first_name, last_name: c.last_name, company_name: c.company_name, phone: c.phone, logo_url: c.logo_url })
      }
      const ids = new Map<string, string>()
      const r = materializeExample(buildExampleTemplate(), {
        ownerId: uidMe,
        projectId: uid(),
        accessCode: code(),
        id: (k) => ids.get(k) ?? (ids.set(k, uid()), ids.get(k)!),
      })
      db.projects.push(r.project)
      db.members.push(...r.members)
      db.lots.push(...r.lots)
      db.privates.push(...r.privates)
      db.access.push(...r.access)
      db.offers.push(...r.offers)
      db.reviews.push(...r.reviews)
      db.comments.push(...r.comments)
      db.cprd = [...(db.cprd ?? []), ...r.cprd]
      db.cprdMembers = [...(db.cprdMembers ?? []), ...r.cprdMembers]
      db.cprdTeam = [...(db.cprdTeam ?? []), ...r.cprdTeam]
      db.cprdMails = [...(db.cprdMails ?? []), ...r.cprdMails]
      const meP = db.profiles.find((p) => p.id === uidMe)
      const author = (meP && ([meP.first_name, meP.last_name].filter(Boolean).join(' ') || meP.company_name || meP.email)) || ''
      db.cprdNotes = [...(db.cprdNotes ?? []), ...r.cprdNotes.map((n) => ({ ...n, author_name: author }))]
      save()
      return delay(r.project.id)
    },

    async createLot(input) {
      if (!isOwner(input.project_id)) deny()
      guard(input.project_id)
      const row: LotRow = { id: input.id ?? uid(), created_at: now(), updated_at: now(), status: 'draft', ...input }
      db.lots.push(row)
      listProjectLot(row, false)
      save()
      return delay(clone(row))
    },
    async updateLot(id, patch) {
      if (!isOwner(lotProject(id))) deny()
      guard(lotProject(id))
      const lot = db.lots.find((l) => l.id === id)!
      const codeChange = 'code' in patch && lotKey(patch.code) !== lotKey(lot.code)
      Object.assign(lot, patch, { updated_at: now() })
      if (codeChange) listProjectLot(lot, true)
      save()
    },
    async deleteLot(id) {
      if (!isOwner(lotProject(id))) deny()
      guard(lotProject(id))
      db.lots = db.lots.map((l) => (l.id === id ? { ...l, deleted_at: new Date().toISOString() } : l))
      save()
    },
    async purgeLot(id) {
      if (!isOwner(lotProject(id))) deny()
      guard(lotProject(id))
      db.lots = db.lots.filter((l) => l.id !== id)
      db.privates = db.privates.filter((p) => p.lot_id !== id)
      db.access = db.access.filter((a) => a.lot_id !== id)
      db.offers = db.offers.filter((o) => o.lot_id !== id)
      db.reviews = db.reviews.filter((r) => r.lot_id !== id)
      db.comments = db.comments.filter((c) => c.lot_id !== id)
      save()
    },
    async upsertLotPrivate(row) {
      if (!isOwner(lotProject(row.lot_id))) deny()
      guard(lotProject(row.lot_id))
      db.privates = [...db.privates.filter((p) => p.lot_id !== row.lot_id), clone(row)]
      save()
    },
    async requestLotAccess(lotId) {
      const uidMe = me()
      const l = db.lots.find((x) => x.id === lotId)
      if (!l || (l.status ?? 'published') !== 'published' || !isMember(l.project_id)) deny()
      if (db.access.some((a) => a.lot_id === lotId && a.user_id === uidMe)) throw new Error('duplicate key value violates unique constraint "lot_access_pkey"')
      db.access.push({ lot_id: lotId, user_id: uidMe, status: 'pending', requested_at: now(), decided_at: null })
      notify('access_requested', lotId, uidMe, true)
      save()
      await delay(null)
    },
    async decideLotAccess(lotId, userId, status) {
      if (!isOwner(lotProject(lotId))) deny()
      guard(lotProject(lotId))
      const a = db.access.find((x) => x.lot_id === lotId && x.user_id === userId)
      if (a && a.status !== status) {
        if (a.status === 'pending') for (const n of db.notifications) if (n.kind === 'access_requested' && n.lot_id === lotId && n.actor_id === userId && !n.read_at) n.read_at = now()
        notify(status === 'approved' ? 'access_approved' : 'access_refused', lotId, userId, false)
      }
      if (a) Object.assign(a, { status, decided_at: now(), comment: null })
      save()
      await delay(null)
    },
    async declineLot(lotId, comment) {
      const a = db.access.find((x) => x.lot_id === lotId && x.user_id === me())
      if (!a || (a.status !== 'approved' && a.status !== 'declined') || !lotOpen(lotId)) throw new Error('Action non autorisée sur ce lot.')
      if (comment.trim().length < 3) throw new Error('Le motif doit comporter au moins 3 caractères.')
      if (a.status !== 'declined') notify('lot_declined', lotId, a.user_id, true, comment.trim())
      Object.assign(a, { status: 'declined', comment: comment.trim(), decided_at: now() })
      save()
      await delay(null)
    },
    async getMyLotAccess(lotId) {
      const a = db.access.find((x) => x.lot_id === lotId && x.user_id === me())
      return delay(a ? { status: a.status, intent_at: a.intent_at ?? null } : null)
    },
    async confirmLotIntent(lotId) {
      const a = db.access.find((x) => x.lot_id === lotId && x.user_id === me())
      if (a && a.status === 'approved' && !a.intent_at) {
        a.intent_at = now()
        notify('lot_intent', lotId, a.user_id, true)
        save()
      }
      await delay(null)
    },
    async undeclineLot(lotId) {
      const a = db.access.find((x) => x.lot_id === lotId && x.user_id === me())
      if (!a || a.status !== 'declined' || !lotOpen(lotId)) throw new Error('Action non autorisée sur ce lot.')
      Object.assign(a, { status: 'approved', comment: null, decided_at: now() })
      save()
      await delay(null)
    },
    async startCheckout() {
      // Démo : pas de paiement réel
      throw new Error('stripe_failed')
    },
    async listQuestions(lotId) {
      const pid = lotProject(lotId)
      const owner = isOwner(pid)
      const meId = db.session
      return delay(
        questions
          .filter((q) => q.lot_id === lotId && (owner || q.company_id === meId || (q.is_public && q.answer)))
          .map(({ lot_id: _l, company_id, ...q }) => ({ ...q, mine: company_id === meId, company_name: owner || company_id === meId ? q.company_name : null, company_logo: null })),
      )
    },
    async askQuestion(lotId, question) {
      if (!hasAccess(lotId)) deny()
      const me = db.profiles.find((p) => p.id === db.session)
      questions.push({ id: uid(), lot_id: lotId, company_id: db.session ?? '', question: question.trim(), answer: null, is_public: false, answered_at: null, created_at: now(), mine: true, company_name: me?.company_name || 'Entreprise', company_logo: null })
      const l = db.lots.find((x) => x.id === lotId)
      const p = db.projects.find((x) => x.id === l?.project_id)
      if (p) db.notifications.unshift({ id: uid(), user_id: p.owner_id, kind: 'question_asked', project_id: p.id, lot_id: lotId, actor_id: db.session, data: { project: p.name, lot: l?.name, company: me?.company_name, comment: question.trim() }, read_at: null, created_at: now() })
      save()
    },
    async answerQuestion(id, answer, isPublic) {
      const q = questions.find((x) => x.id === id)
      if (!q || !isOwner(lotProject(q.lot_id))) return deny()
      q.answer = answer.trim()
      q.is_public = isPublic
      q.answered_at = q.answered_at ?? now()
    },
    async setQuestionPublic(id, isPublic) {
      const q = questions.find((x) => x.id === id)
      if (!q || !isOwner(lotProject(q.lot_id))) return deny()
      q.is_public = isPublic
    },
    async deleteQuestion(id) {
      questions = questions.filter((x) => x.id !== id)
    },
    async listFiles(projectId, lotId) {
      return delay(memFiles.filter((f) => f.row.project_id === projectId && (f.row.lot_id === null || f.row.lot_id === lotId)).map((f) => ({ ...f.row })))
    },
    async uploadFile({ projectId, lotId, file, folder }, onProgress, signal) {
      if (!isOwner(projectId)) deny()
      // Progression simulée : en démonstration, le fichier reste dans le navigateur
      for (let i = 1; i <= 5; i++) {
        if (signal?.aborted) throw new DOMException('Envoi annulé', 'AbortError')
        await new Promise((r) => setTimeout(r, 120))
        onProgress((file.size * i) / 5, file.size)
      }
      const id = uid()
      const row: FileRow = { id, project_id: projectId, lot_id: lotId, path: `${projectId}/${lotId ?? 'common'}/${id}/${file.name}`, name: file.name, folder, size: file.size, mime: file.type, created_at: now() }
      memFiles.push({ row, url: URL.createObjectURL(file) })
      return row
    },
    async deleteFile(row) {
      if (!isOwner(row.project_id)) deny()
      memFiles = memFiles.filter((f) => f.row.id !== row.id)
    },
    async fileUrl(row) {
      const f = memFiles.find((x) => x.row.id === row.id)
      if (!f) throw new Error('Fichier introuvable (démonstration : les fichiers ne survivent pas au rechargement).')
      return f.url
    },
    async sendOfferCopy() {
      // Démonstration : rien n'est envoyé
      return delay({ buyer: false, company: false })
    },
    async importDpgfFile(lotId, file) {
      guard(lotProject(lotId))
      if (!/\.(pdf|xlsx?|xlsm|csv)$/i.test(file.name)) throw new Error('ai_format')
      // Démonstration : pas d'IA, un extrait type est renvoyé
      await new Promise((r) => setTimeout(r, 1800))
      return {
        rows: [
          ['1', 'Installations de chantier', '', ''],
          ['1.1', 'Installation, clôtures et signalisation de chantier', 'ft', '1'],
          ['1.2', 'Constat d’huissier et référés préventifs', 'ens', '1'],
          ['2', 'Terrassements', '', ''],
          ['2.1', 'Décapage de terre végétale sur 30 cm', 'm2', '1240'],
          ['2.2', 'Déblais en masse, évacuation en décharge', 'm3', '1850,5'],
          ['2.3', 'Remblai en GNT 0/31,5 compacté', 'm3', '640'],
        ],
        truncated: false,
        doc_total: null,
        left: 14,
      }
    },
    async inviteCompany(projectId, email, lotIds) {
      const p = db.projects.find((x) => x.id === projectId)
      if (!p || !isOwner(projectId)) throw new Error('invite_forbidden')
      guard(projectId)
      const mail = email.trim().toLowerCase()
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]{2,}$/.test(mail)) throw new Error('invite_email')
      const ids = lotIds.filter((id) => db.lots.some((l) => l.id === id && l.project_id === projectId))
      if (!ids.length) throw new Error('invite_no_lot')
      if (p.is_example) return delay('example' as const)
      db.invitations ??= []
      const cur = db.invitations.find((i) => i.project_id === projectId && i.email === mail)
      if (cur) Object.assign(cur, { lot_ids: [...new Set([...cur.lot_ids, ...ids])], updated_at: now() })
      else db.invitations.push({ id: uid(), project_id: projectId, email: mail, lot_ids: ids, user_id: null, created_at: now(), updated_at: now() })
      save()
      return delay('sent' as const)
    },
    async listInvitations(projectId) {
      return delay(isOwner(projectId) ? clone((db.invitations ?? []).filter((i) => i.project_id === projectId)) : [])
    },
    async remindCompany(lotId, userId) {
      const l = db.lots.find((x) => x.id === lotId)
      const p = db.projects.find((x) => x.id === l?.project_id)
      if (!l || !p || !isOwner(p.id)) throw new Error('reminder_forbidden')
      if (!lotOpen(lotId)) throw new Error('reminder_closed')
      if (!db.access.some((a) => a.lot_id === lotId && a.user_id === userId && a.status === 'approved')) throw new Error('reminder_no_access')
      if (db.offers.some((o) => o.lot_id === lotId && o.company_id === userId && o.status === 'submitted')) throw new Error('reminder_answered')
      if (p.is_example) return delay('example' as const)
      const dayAgo = new Date(Date.now() - 86_400_000).toISOString()
      if (db.notifications.some((n) => n.kind === 'offer_reminder' && n.lot_id === lotId && n.user_id === userId && n.created_at > dayAgo)) throw new Error('reminder_recent')
      const buyer = db.profiles.find((x) => x.id === p.owner_id)
      db.notifications.push({
        id: uid(), user_id: userId, kind: 'offer_reminder', project_id: p.id, lot_id: lotId, actor_id: p.owner_id,
        data: { project: p.name, lot: l.name, buyer: buyer?.company_name || 'L’acheteur', contact: [buyer?.first_name, buyer?.last_name].filter(Boolean).join(' ') },
        read_at: null, created_at: now(),
      })
      save()
      return delay('sent' as const)
    },
    async listLotReminders(lotId) {
      if (!isOwner(lotProject(lotId))) return []
      const last = new Map<string, string>()
      for (const n of db.notifications) if (n.kind === 'offer_reminder' && n.lot_id === lotId && n.created_at > (last.get(n.user_id) ?? '')) last.set(n.user_id, n.created_at)
      return delay([...last].map(([user_id, last_at]) => ({ user_id, last_at })))
    },
    async listNotifications() {
      const mine = db.notifications.filter((n) => n.user_id === db.session)
      return delay(clone(mine).sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, 30))
    },
    async markNotificationsRead(ids) {
      for (const n of db.notifications) if (ids.includes(n.id) && n.user_id === db.session && !n.read_at) n.read_at = now()
      save()
    },
    // SSO : en démo, les demandes restent dans le navigateur et aucun e-mail ne part
    async requestSso(i) {
      const email = i.email.trim().toLowerCase()
      if (db.sso.some((r) => r.email === email)) return delay(undefined)
      const id = uid()
      db.sso.push({
        id,
        company_name: i.company.trim(),
        contact_name: i.contact.trim(),
        email,
        phone: i.phone.trim(),
        user_count: i.users,
        provider: i.provider,
        message: i.message.trim(),
        status: 'new',
        admin_note: '',
        created_at: now(),
        updated_at: now(),
        messages: [{ id: uid(), request_id: id, kind: 'ack', subject: '', body: '', emailed_at: now(), created_at: now() }],
      })
      save()
      await delay(null)
    },
    async listSsoRequests() {
      return delay(clone(db.sso).sort((a, b) => b.created_at.localeCompare(a.created_at)))
    },
    async updateSsoRequest(id, patch) {
      const r = db.sso.find((x) => x.id === id)
      if (r) Object.assign(r, patch, { updated_at: now() })
      save()
      await delay(null)
    },
    async sendSsoReply(requestId, subject, body) {
      const r = db.sso.find((x) => x.id === requestId)
      if (!r) throw new Error('Demande introuvable.')
      r.messages.push({ id: uid(), request_id: requestId, kind: 'reply', subject: subject.trim(), body: body.trim(), emailed_at: now(), created_at: now() })
      if (r.status === 'new') r.status = 'contacted'
      save()
      await delay(null)
    },
    async deleteSsoRequest(id) {
      db.sso = db.sso.filter((x) => x.id !== id)
      save()
      await delay(null)
    },
    async getLot(id) {
      const lot = db.lots.find((l) => l.id === id)
      if (!lot) throw new Error('Lot introuvable.')
      const pid = lot.project_id
      const owner = isOwner(pid)
      if (!owner && !hasAccess(id)) throw new Error('Lot introuvable.')
      return delay(
        clone({
          project: db.projects.find((p) => p.id === pid)!,
          lot,
          priv: owner ? (db.privates.find((p) => p.lot_id === id) ?? null) : null,
          offers: db.offers.filter((o) => o.lot_id === id && canSeeOffer(o)),
          reviews: owner ? db.reviews.filter((r) => r.lot_id === id) : [],
          comments: owner ? db.comments.filter((c) => c.lot_id === id) : [],
        }),
      )
    },

    async upsertOffer(row) {
      guard(lotProject(row.lot_id))
      const uidMe = me()
      const existing = db.offers.find((o) => o.id === row.id)
      const pid = lotProject(row.lot_id)
      const ok =
        (row.source === 'platform' && row.company_id === uidMe && hasAccess(row.lot_id) && lotOpen(row.lot_id)) ||
        (row.source === 'manual' && row.company_id === null && isOwner(pid))
      if (!ok) deny()
      if (existing) {
        const canUpdate = (existing.source === 'platform' && existing.company_id === uidMe && lotOpen(existing.lot_id)) || (existing.source === 'manual' && isOwner(pid))
        if (!canUpdate) deny()
        Object.assign(existing, clone(row), { updated_at: now() })
      } else {
        if (row.source === 'platform' && db.offers.some((o) => o.source === 'platform' && o.lot_id === row.lot_id && o.company_id === uidMe)) {
          throw new Error('duplicate key value violates unique constraint "offers_one_per_company"')
        }
        db.offers.push({ ...clone(row), updated_at: now() })
      }
      save()
      await delay(null)
    },
    async uploadOfferFile(lotId, folder, offerId, file) {
      const mine = folder === me() && hasAccess(lotId) && lotOpen(lotId)
      if (!mine && !(folder === 'manual' && isOwner(lotProject(lotId)))) deny()
      if (file.type !== 'application/pdf') throw new Error('mime type not supported')
      const path = `${lotId}/${folder}/${offerId}.pdf`
      // En démonstration, le fichier reste en mémoire : il disparaît au rechargement de la page
      files.set(path, file)
      await delay(null)
      return { path, name: file.name, size: file.size, at: now() }
    },
    async removeOfferFile(path) {
      files.delete(path)
    },
    async offerFileUrl(path) {
      const f = files.get(path)
      if (!f) throw new Error('En démonstration, le fichier n’est conservé que jusqu’au rechargement de la page.')
      return URL.createObjectURL(f)
    },
    async deleteOffer(id) {
      const o = db.offers.find((x) => x.id === id)
      if (!o) return
      guard(lotProject(o.lot_id))
      const ok = (o.source === 'manual' && isOwner(lotProject(o.lot_id))) || (o.company_id === db.session && o.status === 'draft')
      if (!ok) deny()
      db.offers = db.offers.filter((x) => x.id !== id)
      db.reviews = db.reviews.filter((r) => r.offer_id !== id)
      db.comments = db.comments.filter((c) => c.offer_id !== id)
      save()
    },
    // Import des offres par e-mail : deux mails d'exemple, rattachés au premier lot de l'acheteur
    async inboxAddress() {
      const meId = me()
      const p = db.profiles.find((x) => x.id === meId)
      return delay({ address: 'offres-demo7k2q9x@ontooznala.resend.app', senders: [...inboxSenders], account: p?.email ?? '' })
    },
    async setInboxSender(change) {
      if (change.add && !inboxSenders.includes(change.add.toLowerCase())) inboxSenders = [...inboxSenders, change.add.toLowerCase()]
      if (change.remove) inboxSenders = inboxSenders.filter((x) => x !== change.remove)
      return delay([...inboxSenders])
    },
    async listInbox() {
      const meId = me()
      if (!inbox) {
        const lots = db.lots.filter((l) => isOwner(l.project_id) && !l.deleted_at && (l.items as { kind: string }[]).some((x) => x.kind === 'line'))
        const lot = lots[0]
        const lines = lot ? (lot.items as { kind: string; scope?: string }[]).filter((x) => x.kind === 'line' && x.scope !== 'option').length : 0
        const t = (min: number) => new Date(Date.now() - min * 60000).toISOString()
        const profile = db.profiles.find((x) => x.id === meId)
        inbox = [
          {
            id: uid(), status: 'questions', error: null, from_email: profile?.email ?? 'vous@exemple.fr', from_name: 'Vous', subject: 'TR: Offre lot ' + (lot?.name ?? 'Gros œuvre'),
            received_at: t(12), original: { email: 'j.martin@martin-btp.fr', name: 'Julien Martin' },
            files: [{ path: 'demo/offre.pdf', name: 'Devis Martin BTP 2026-118.pdf', type: 'application/pdf', size: 412_000 }],
            reading: {
              est_une_offre: true, document_principal: 'Devis Martin BTP 2026-118.pdf',
              entreprise: { nom: 'Martin BTP', siret: null, adresse: '12 rue des Artisans, 95100 Argenteuil', email: 'contact@martin-btp.fr', telephone: null },
              contact: { prenom: 'Julien', nom: 'Martin', email: 'j.martin@martin-btp.fr', telephone: null, fonction: 'Chargé d’affaires' },
              projet_lu: null, lot_lu: lot?.name ?? null, lot_id: lot?.id ?? null, certitude: lot ? 'moyenne' : 'faible',
              raison: 'Le devis reprend la numérotation du DPGF de ce lot.', total_ht: null, delai_semaines: 6, validite: null, reserves: 'Hors raccordements concessionnaires.', resume: 'Offre de Martin BTP, transférée pour comparaison.',
            },
            pricing: lot ? { lot_id: lot.id, lines, priced: Math.max(0, lines - 1), total: 48_250, doc_total: null, total_ok: null, extras: [], delai_semaines: 6, validite: null, sans_correspondance: [], commentaire: null } : null,
            lot_id: lot?.id ?? null,
            questions: [
              ...(lot ? [{ key: 'lot', text: `C’est bien pour le lot « ${lot.name} » ?` }] : [{ key: 'lot', text: 'À quel projet et à quel lot correspond cette offre ?' }]),
              { key: 'contact_phone', text: 'Il manque le numéro de téléphone du contact.' },
            ],
            answers: null, offer_id: null, created_at: t(12), updated_at: t(11),
          },
          {
            id: uid(), status: 'sender', error: null, from_email: 'samy.k@entreprise-generale.fr', from_name: 'Samy K', subject: 'TR: Devis menuiseries extérieures',
            received_at: t(90), original: {}, files: [], reading: null, pricing: null, lot_id: null, questions: [], answers: null, offer_id: null, created_at: t(90), updated_at: t(90),
          },
        ]
      }
      return delay(clone(inbox))
    },
    async inboxAction(id, action) {
      if (!inbox) return
      const it = inbox.find((x) => x.id === id)
      if (!it) throw new Error('inbox_missing')
      if (action === 'delete') inbox = inbox.filter((x) => x.id !== id)
      else if (action === 'ignore') it.status = 'ignored'
      else {
        if (action === 'approve') inboxSenders = [...inboxSenders, it.from_email]
        it.status = 'questions'
        it.questions = [{ key: 'lot', text: 'En démonstration, ce mail n’est pas lu : choisissez un lot pour voir l’import.' }]
      }
      it.updated_at = now()
      await delay(null)
    },
    async importInboxItem(id, answers) {
      const it = inbox?.find((x) => x.id === id)
      if (!it) throw new Error('inbox_missing')
      const lot = db.lots.find((l) => l.id === answers.lot_id)
      if (!lot || !isOwner(lot.project_id)) throw new Error('inbox_lot_missing')
      guard(lot.project_id)
      // Prix de démonstration : autour du budget du lot quand il existe, sinon tirés au hasard
      const budget = db.privates.find((x) => x.lot_id === lot.id)?.budget_prices ?? {}
      const prices: OfferRow['prices'] = {}
      for (const x of lot.items as { id: string; kind: string }[]) {
        if (x.kind !== 'line') continue
        const b = budget[x.id]
        prices[x.id] = Math.round((b ? b * (0.9 + Math.random() * 0.25) : 20 + Math.random() * 400) * 100) / 100
      }
      const same = db.offers.filter((o) => o.lot_id === lot.id && o.company_name.trim().toLowerCase() === answers.company.trim().toLowerCase())
      const offer: OfferRow = {
        id: uid(), lot_id: lot.id, company_id: null, source: 'manual', status: 'submitted', version: same.length ? Math.max(...same.map((o) => o.version)) + 1 : 1,
        company_name: answers.company || 'Entreprise', contact_first_name: answers.first_name, contact_last_name: answers.last_name, contact_email: answers.email, contact_phone: answers.phone,
        logo_url: null, received_at: now().slice(0, 10), prices, discount_pct: 0, extras: [], duration_weeks: it.reading?.delai_semaines ?? null, valid_until: null,
        reserves: it.reading?.reserves ?? '', message: `Offre reçue par e-mail (« ${it.subject} ») et importée par Batimatch.`, submitted_at: now(),
      }
      db.offers.push(offer)
      save()
      Object.assign(it, { status: 'imported', offer_id: offer.id, lot_id: lot.id, answers: { ...answers, confirmed: true }, questions: [], updated_at: now() })
      return delay({ status: 'imported' as const, offer_id: offer.id, project_id: lot.project_id, lot_id: lot.id })
    },
    async inboxFileUrl() {
      throw new Error('En démonstration, les pièces jointes des mails ne sont pas conservées.')
    },
    // CPRD : mêmes règles que la base (équipe de l'entreprise générale, ou entreprise qui a rejoint par le lien)
    async listCprd(sheetId) {
      const meId = me()
      const members = db.cprdMembers ?? []
      const out: CprdSheet[] = []
      for (const s of db.cprd ?? []) {
        if (sheetId && s.id !== sheetId) continue
        const p = db.projects.find((x) => x.id === s.project_id && !x.deleted_at)
        if (!p) continue
        const eg = cprdStaff(s)
        if (!eg && !members.some((m) => m.sheet_id === s.id && m.user_id === meId)) continue
        const l = s.lot_id ? db.lots.find((x) => x.id === s.lot_id) : null
        const lead = (db.cprdTeam ?? []).find((t) => t.id === s.lead_id) ?? null
        const mails = (db.cprdMails ?? []).filter((m) => m.sheet_id === s.id && ['invite', 'point', 'weekly', 'validated', 'rework'].includes(m.kind)).sort((a, b) => b.created_at.localeCompare(a.created_at))
        const rework = s.status === 'draft' ? mails.find((m) => m.kind === 'rework') : undefined
        const seen = s.company_seen_at ?? s.created_at ?? ''
        out.push({
          ...clone(s),
          ged_url: s.ged_url ?? '',
          project_name: p.name,
          lot_code: s.lot_code ?? '',
          lot_name: s.lot_code
            ? [s.lot_code, normalizeCodes(db.cprdSettings?.[s.project_id]?.codes).lots.find((c) => c.code === s.lot_code)?.label || l?.name].filter(Boolean).join(' – ')
            : l
              ? (!l.name || (l.code ?? '').toLowerCase().includes(l.name.toLowerCase()) ? l.code : l.code ? `${l.code} – ${l.name}` : l.name) || null
              : null,
          role: eg ? 'owner' : 'company',
          access: eg ? cprdRoleOf(s.project_id) ?? 'member' : 'company',
          token: eg ? s.token : null,
          members: members.filter((m) => m.sheet_id === s.id).length,
          rows: normalizeRows(s.rows),
          contacts: eg ? (s.contacts ?? (s.company_email ? [s.company_email] : [])) : [],
          people: eg ? normalizePeople(s.people, s.contacts ?? (s.company_email ? [s.company_email] : [])) : undefined,
          joined: eg ? members.filter((m) => m.sheet_id === s.id).map((m) => (db.profiles.find((x) => x.id === m.user_id)?.email ?? '').toLowerCase()).filter(Boolean) : undefined,
          readonly: !eg && normalizePeople(s.people).some((x) => x.access === 'read' && x.email === (db.profiles.find((u) => u.id === db.session)?.email ?? '').toLowerCase()),
          due_date: s.due_date ?? null,
          weekly: s.weekly ?? true,
          codes: normalizeCodes(db.cprdSettings?.[s.project_id]?.codes),
          lead: lead ? { id: lead.id, email: lead.email, user_id: lead.user_id, name: teamName(lead), phone: lead.user_id ? (db.profiles.find((x) => x.id === lead.user_id)?.phone ?? '') : '' } : null,
          helpers: eg
            ? (s.helpers ?? []).flatMap((id) => {
                const t = (db.cprdTeam ?? []).find((x) => x.id === id)
                return t ? [{ id: t.id, email: t.email, user_id: t.user_id, name: teamName(t) }] : []
              })
            : [],
          last_mail: eg && mails[0] ? { at: mails[0].created_at, kind: mails[0].kind, status: mails[0].status, by: mails[0].sent_by ? teamName({ user_id: mails[0].sent_by, email: '' }) : 'auto' } : null,
          nudges: eg ? mails.filter((m) => m.kind === 'weekly' && m.status === 'sent' && m.created_at > seen).length : null,
          rework: rework ? { message: rework.message, at: rework.created_at, by: rework.sent_by ? teamName({ user_id: rework.sent_by, email: '' }) : '' } : null,
        })
      }
      return delay(out.sort((a, b) => a.project_name.localeCompare(b.project_name) || a.company_name.localeCompare(b.company_name)))
    },
    async createCprdSheet(input) {
      const meId = me()
      const role = cprdRoleOf(input.project_id)
      if (!role) throw new Error('cprd_forbidden')
      const mine = (db.cprdTeam ?? []).find((t) => t.project_id === input.project_id && t.user_id === meId) ?? cprdOwnerRow(input.project_id)
      const fp = input.people ? fromPeople(input.people) : null
      const contacts = fp ? fp.contacts : cleanContacts(input.contacts ?? (input.company_email ? [input.company_email] : []))
      const s: CprdStored = {
        id: uid(), project_id: input.project_id, lot_id: input.lot_id ?? null, lot_code: cleanLotCode(input.lot_code), company_name: input.company_name.trim(), company_email: contacts[0] ?? '',
        trigram: input.trigram ?? '', token: uid().replace(/-/g, '') + uid().replace(/-/g, '').slice(0, 8), status: 'draft', visa_weeks: input.visa_weeks ?? 6, ged_url: input.ged_url ?? '',
        parties: input.parties ?? DEFAULT_PARTIES, rows: input.rows ?? [], version: 1, updated_at: now(), created_at: now(),
        contacts, lead_id: role === 'member' ? mine.id : (input.lead_id ?? mine.id), due_date: input.due_date ?? addDays(todayIso(), 14), weekly: true,
        ...(fp ? { people: fp.people, company_email: fp.company_email } : {}),
      }
      s.helpers = role === 'member' ? [] : cleanHelpers(s.project_id, s.lead_id, input.helpers ?? [])
      db.cprd = [...(db.cprd ?? []), s]
      notifyArrivals(s, [])
      save()
      return delay(s.id)
    },
    async updateCprdSheet(id, patch) {
      me()
      const s = (db.cprd ?? []).find((x) => x.id === id)
      if (!s || !cprdStaff(s)) throw new Error('cprd_forbidden')
      const before = [s.lead_id, ...(s.helpers ?? [])].filter(Boolean) as string[]
      const leadChange = 'lead_id' in patch && patch.lead_id !== s.lead_id
      const helpersChange = 'helpers' in patch && JSON.stringify(patch.helpers ?? []) !== JSON.stringify(s.helpers ?? [])
      if (leadChange || helpersChange) {
        if (cprdRoleOf(s.project_id) !== 'admin') throw new Error('cprd_forbidden')
        const lead = 'lead_id' in patch ? patch.lead_id : s.lead_id
        const t = (db.cprdTeam ?? []).find((x) => x.id === lead)
        if (lead && (!t || t.project_id !== s.project_id)) throw new Error('cprd_lead')
      }
      const next = { ...patch }
      if ('lot_code' in next) next.lot_code = cleanLotCode(next.lot_code)
      if (next.people) Object.assign(next, fromPeople(next.people))
      else if (next.contacts) {
        next.contacts = cleanContacts(next.contacts)
        next.company_email = next.contacts[0] ?? ''
      }
      const lead = 'lead_id' in next ? next.lead_id : s.lead_id
      next.helpers = cleanHelpers(s.project_id, lead, next.helpers ?? s.helpers ?? [])
      Object.assign(s, next, { updated_at: now() })
      notifyArrivals(s, before)
      save()
      await delay(null)
    },
    async deleteCprdSheet(id) {
      const s = (db.cprd ?? []).find((x) => x.id === id)
      if (!s || cprdRoleOf(s.project_id) !== 'admin') throw new Error('cprd_forbidden')
      db.cprd = (db.cprd ?? []).filter((x) => x.id !== id)
      db.cprdMembers = (db.cprdMembers ?? []).filter((m) => m.sheet_id !== id)
      save()
      await delay(null)
    },
    async saveCprdRows(id, rows, version) {
      const meId = me()
      const s = (db.cprd ?? []).find((x) => x.id === id)
      if (!s) throw new Error('cprd_missing')
      const eg = cprdStaff(s)
      if (!eg && !(db.cprdMembers ?? []).some((m) => m.sheet_id === id && m.user_id === meId)) throw new Error('cprd_forbidden')
      if (!eg && readOnlyIn(s, meId)) throw new Error('cprd_readonly')
      if (s.version !== version) throw new Error('cprd_conflict')
      const old = new Map(s.rows.map((r) => [r.id, r]))
      // Date de référence figée ; refus signalés à l'entreprise, diffusions au responsable
      const next = clone(rows).map((r) => (old.get(r.id)?.base ? { ...r, base: old.get(r.id)!.base } : r))
      const label = (r: CprdRow) => [r.ref, r.indice].filter(Boolean).join(' ')
      const refused = next.filter((r) => Object.entries(r.visas).some(([k, v]) => v.s === 'REF' && old.get(r.id)?.visas[k]?.s !== 'REF')).map(label)
      const diffused = next.filter((r) => r.sent && !old.get(r.id)?.sent).map(label)
      s.rows = next
      s.version += 1
      s.updated_at = now()
      if (!eg) s.company_seen_at = now()
      const p = db.projects.find((x) => x.id === s.project_id)
      const data = { sheet: s.id, company: s.company_name, project: p?.name }
      if (eg && refused.length) for (const m of (db.cprdMembers ?? []).filter((x) => x.sheet_id === id)) db.notifications.push({ id: uid(), user_id: m.user_id, kind: 'cprd_refused', project_id: s.project_id, lot_id: s.lot_id, actor_id: meId, data: { ...data, refs: refused }, read_at: null, created_at: now() })
      if (!eg && diffused.length) for (const u of cprdEgUsers(s)) db.notifications.push({ id: uid(), user_id: u, kind: 'cprd_diffused', project_id: s.project_id, lot_id: s.lot_id, actor_id: meId, data: { ...data, refs: diffused }, read_at: null, created_at: now() })
      save()
      return delay(s.version)
    },
    async setCprdStatus(id, status, reason) {
      const meId = me()
      const s = (db.cprd ?? []).find((x) => x.id === id)
      if (!s) throw new Error('cprd_missing')
      const eg = cprdStaff(s)
      if (!eg && (status === 'validated' || s.status === 'validated' || !(db.cprdMembers ?? []).some((m) => m.sheet_id === id && m.user_id === meId))) throw new Error('cprd_forbidden')
      if (!eg && readOnlyIn(s, meId)) throw new Error('cprd_readonly')
      if (s.status === status) return
      if (eg && status === 'draft' && (reason ?? '').trim().length < 3) throw new Error('cprd_reason')
      s.status = status
      if (!eg) s.company_seen_at = now()
      if (status === 'validated') {
        s.rows = s.rows.map((r) => (!r.base && r.planned ? { ...r, base: r.planned } : r))
        s.version += 1
      }
      const p = db.projects.find((x) => x.id === s.project_id)
      const data = { sheet: s.id, company: s.company_name, project: p?.name }
      const company = (db.cprdMembers ?? []).filter((x) => x.sheet_id === id)
      if (status === 'proposed' && !eg) for (const u of cprdEgUsers(s)) db.notifications.push({ id: uid(), user_id: u, kind: 'cprd_proposed', project_id: s.project_id, lot_id: s.lot_id, actor_id: meId, data, read_at: null, created_at: now() })
      if (status === 'validated') for (const m of company) db.notifications.push({ id: uid(), user_id: m.user_id, kind: 'cprd_validated', project_id: s.project_id, lot_id: s.lot_id, actor_id: meId, data, read_at: null, created_at: now() })
      if (status === 'draft' && eg) for (const m of company) db.notifications.push({ id: uid(), user_id: m.user_id, kind: 'cprd_rework', project_id: s.project_id, lot_id: s.lot_id, actor_id: meId, data: { ...data, reason: (reason ?? '').trim() }, read_at: null, created_at: now() })
      if (eg && (status === 'validated' || status === 'draft')) logMail(s, status === 'validated' ? 'validated' : 'rework', status === 'draft' ? (reason ?? '').trim() : '')
      save()
      await delay(null)
    },
    async listCprdProjects() {
      const meId = me()
      const out = db.projects
        .filter((p) => !p.deleted_at && ((p.owner_id === meId && ((db.cprd ?? []).some((s) => s.project_id === p.id) || (db.cprdTeam ?? []).some((t) => t.project_id === p.id))) || (db.cprdTeam ?? []).some((t) => t.project_id === p.id && t.user_id === meId)))
        .map((p) => ({ id: p.id, name: p.name, is_example: !!p.is_example, role: cprdRoleOf(p.id) ?? 'member', owner: p.owner_id === meId, weekly: db.cprdSettings?.[p.id]?.weekly ?? true, paused_until: db.cprdSettings?.[p.id]?.paused_until ?? null, codes: normalizeCodes(db.cprdSettings?.[p.id]?.codes) }))
      return delay(out.sort((a, b) => a.name.localeCompare(b.name)))
    },
    async listCprdTeam(projectId) {
      const role = cprdRoleOf(projectId)
      if (!role) throw new Error('cprd_forbidden')
      cprdOwnerRow(projectId)
      const rows: CprdMember[] = (db.cprdTeam ?? [])
        .filter((t) => t.project_id === projectId)
        .map((t) => ({
          id: t.id, email: t.email || (t.user_id ? (db.profiles.find((x) => x.id === t.user_id)?.email ?? '') : ''), user_id: t.user_id, role: t.role, is_owner: t.is_owner, name: teamName(t, false), phone: t.user_id ? (db.profiles.find((x) => x.id === t.user_id)?.phone ?? '') : '',
          joined_at: t.joined_at, created_at: t.created_at, sheets: (db.cprd ?? []).filter((s) => s.lead_id === t.id || (s.helpers ?? []).includes(t.id)).length, token: role === 'admin' && !t.user_id ? t.token : null,
        }))
        .sort((a, b) => Number(b.is_owner) - Number(a.is_owner) || a.role.localeCompare(b.role) || a.created_at.localeCompare(b.created_at))
      save()
      return delay(rows)
    },
    async inviteCprdMember(projectId, email, role) {
      me()
      if (cprdRoleOf(projectId) !== 'admin') throw new Error('cprd_forbidden')
      const e = email.trim().toLowerCase()
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e)) throw new Error('cprd_email')
      const owner = cprdOwnerRow(projectId)
      if (owner.email === e) throw new Error('cprd_self')
      const team = (db.cprdTeam ??= [])
      let t = team.find((x) => x.project_id === projectId && x.email === e)
      const u = db.profiles.find((x) => x.email.toLowerCase() === e)
      if (t) t.role = role
      else {
        t = { id: uid(), project_id: projectId, email: e, user_id: u?.id ?? null, role, is_owner: false, token: uid().replace(/-/g, ''), joined_at: u ? now() : null, created_at: now() }
        team.push(t)
      }
      logMail({ project_id: projectId, id: null }, 'team', '', [e])
      save()
      return delay(t.id)
    },
    async setCprdMemberRole(memberId, role) {
      const t = (db.cprdTeam ?? []).find((x) => x.id === memberId)
      if (!t || cprdRoleOf(t.project_id) !== 'admin') throw new Error('cprd_forbidden')
      if (t.is_owner) throw new Error('cprd_owner')
      t.role = role
      save()
      await delay(null)
    },
    async removeCprdMember(memberId, transferTo) {
      const t = (db.cprdTeam ?? []).find((x) => x.id === memberId)
      if (!t || cprdRoleOf(t.project_id) !== 'admin') throw new Error('cprd_forbidden')
      if (t.is_owner) throw new Error('cprd_owner')
      for (const s of db.cprd ?? []) {
        const rest = (s.helpers ?? []).filter((x) => x !== memberId)
        if (s.lead_id === memberId) s.lead_id = rest[0] ?? transferTo
        s.helpers = rest.filter((x) => x !== s.lead_id)
      }
      db.cprdTeam = (db.cprdTeam ?? []).filter((x) => x.id !== memberId)
      save()
      await delay(null)
    },
    async cprdTeamPreview(token) {
      const t = (db.cprdTeam ?? []).find((x) => x.token === token)
      const p = t && db.projects.find((x) => x.id === t.project_id && !x.deleted_at)
      return delay(t && p ? { project_name: p.name, email: t.email, role: t.role, taken: !!t.user_id } : null)
    },
    async joinCprdTeam(token) {
      const meId = me()
      const t = (db.cprdTeam ?? []).find((x) => x.token === token)
      if (!t) throw new Error('cprd_link')
      if (t.user_id && t.user_id !== meId) throw new Error('cprd_link')
      t.user_id = meId
      t.joined_at = t.joined_at ?? now()
      save()
      return delay(t.project_id)
    },
    async sendCprd(sheetIds, message) {
      me()
      let sent = 0
      const skipped: { id: string; reason: 'forbidden' | 'no_contact' | 'recent' | 'limit' | 'proposed' }[] = []
      const recent = new Date(Date.now() - 30 * 60_000).toISOString()
      for (const id of sheetIds) {
        const s = (db.cprd ?? []).find((x) => x.id === id)
        if (!s || !cprdStaff(s)) { skipped.push({ id, reason: 'forbidden' }); continue }
        if (s.status === 'proposed') { skipped.push({ id, reason: 'proposed' }); continue }
        const members = (db.cprdMembers ?? []).filter((m) => m.sheet_id === id)
        if (!(s.contacts ?? []).length && !members.length) { skipped.push({ id, reason: 'no_contact' }); continue }
        if ((db.cprdMails ?? []).some((m) => m.sheet_id === id && ['invite', 'point', 'weekly'].includes(m.kind) && m.created_at > recent)) { skipped.push({ id, reason: 'recent' }); continue }
        logMail(s, members.length ? 'point' : 'invite', message)
        sent++
      }
      save()
      return delay({ sent, skipped })
    },
    async cprdMailLog(sheetId) {
      const s = (db.cprd ?? []).find((x) => x.id === sheetId)
      if (!s || !cprdStaff(s)) return delay([])
      return delay(
        (db.cprdMails ?? [])
          .filter((m) => m.sheet_id === sheetId)
          .sort((a, b) => b.created_at.localeCompare(a.created_at))
          .map((m) => ({ id: m.id, kind: m.kind, status: m.status, message: m.message, at: m.created_at, to: m.to, by: m.sent_by ? teamName({ user_id: m.sent_by, email: '' }) : 'auto' })),
      )
    },
    async setCprdSettings(projectId, weekly, pausedUntil) {
      if (cprdRoleOf(projectId) !== 'admin') throw new Error('cprd_forbidden')
      db.cprdSettings = { ...(db.cprdSettings ?? {}), [projectId]: { ...db.cprdSettings?.[projectId], weekly, paused_until: pausedUntil } }
      save()
      await delay(null)
    },
    async projectLotList(projectId) {
      if (!cprdRoleOf(projectId)) deny()
      return delay(clone(normalizeCodes(db.cprdSettings?.[projectId]?.codes).lots))
    },
    // ─── FQR (démonstration : mêmes règles que la base, aucun e-mail ne part) ───
    async fqrProjects() {
      return delay(
        db.projects
          .filter((p) => !p.deleted_at && !p.is_example && cprdRoleOf(p.id))
          .map((p) => {
            const company = db.profiles.find((x) => x.id === p.owner_id)?.company_name ?? ''
            return { id: p.id, name: p.name, company, codes: normalizeFqrCodes(db.fqrSettings?.[p.id], companyTrigram(company)), admin: cprdRoleOf(p.id) === 'admin' }
          })
          .sort((a, b) => a.name.localeCompare(b.name)),
      )
    },
    async listFqr(projectId, itemId) {
      const mail = myEmail()
      const out: FqrItem[] = []
      for (const f of db.fqr ?? []) {
        const p = db.projects.find((x) => x.id === f.project_id)
        if (!p || p.deleted_at || (projectId && f.project_id !== projectId) || (itemId && f.id !== itemId)) continue
        const manager = !!cprdRoleOf(f.project_id)
        const mine = f.status === 'draft' ? [] : [...new Set(f.recipients.filter((r) => r.email === mail).map((r) => r.party))]
        if (!manager && !mine.length) continue
        const by = db.profiles.find((x) => x.id === f.created_by)
        out.push({
          ...clone(f),
          reopened: !!f.reopened && (f.status === 'sent' || f.status === 'answered'),
          project_name: p.name,
          role: manager ? 'manager' : 'recipient',
          my_parties: mine,
          created_by_name: [by?.first_name, by?.last_name].filter(Boolean).join(' ') || by?.email || '',
          created_by_company: by?.company_name ?? '',
          mails: manager && itemId ? (db.fqrMails ?? []).filter((m) => m.fqr_id === f.id).map((m) => ({ at: m.at, kind: m.kind, to: m.to, status: m.status })).reverse() : undefined,
        })
      }
      return delay(out.sort((a, b) => (a.project_name ?? '').localeCompare(b.project_name ?? '') || b.number - a.number || b.indice.localeCompare(a.indice)))
    },
    async createFqr(projectId, template, ref, init) {
      if (!cprdRoleOf(projectId)) deny()
      const list = db.fqr ?? []
      const number = Math.max(0, ...list.filter((f) => f.project_id === projectId).map((f) => f.number)) + 1
      const f: FqrStored = {
        id: uid(), project_id: projectId, number, indice: init?.indice || '1', ref: ref.slice(0, 120), subject: '', status: 'draft', template: { ...normalizeTemplate(template), logo: template.logo || init?.logo || '' }, values: {}, recipients: [], copies: '',
        due_date: init?.due_date ?? null, sent_at: null, answered_at: null, closed_at: null, replaced_by: null, created_by: me(), created_at: now(), updated_at: now(), version: 1,
      }
      db.fqr = [...list, f]
      save()
      return delay(f.id)
    },
    async saveFqr(id, patch, version) {
      const f = fqrOf(id)
      if (!cprdRoleOf(f.project_id)) deny()
      if (f.version !== version) throw new Error('fqr_conflict')
      if (f.replaced_by) throw new Error('fqr_old')
      if (f.status === 'draft') {
        if (patch.template) f.template = normalizeTemplate(patch.template)
        if (patch.values) f.values = clone(patch.values)
        if (patch.subject != null) f.subject = patch.subject.trim().slice(0, 200)
        if (patch.indice) f.indice = patch.indice.trim().toUpperCase().slice(0, 8) || f.indice
      } else if ((f.status === 'sent' || f.status === 'answered') && f.reopened) {
        // Rouverte pour modification : cases changées datées, réponses reçues intactes
        if (patch.values) {
          const answers = new Set(f.template.blocks.filter((b) => b.type === 'answer').map((b) => b.id))
          const bare = (v: FqrValue | undefined) => JSON.stringify({ ...(v ?? {}), edited: undefined })
          const out: Record<string, FqrValue> = {}
          for (const k of new Set([...Object.keys(f.values), ...Object.keys(patch.values)])) {
            if (answers.has(k)) {
              if (f.values[k]) out[k] = f.values[k]
            } else if (!(k in patch.values)) continue
            else if (bare(patch.values[k]) !== bare(f.values[k])) out[k] = { ...clone(patch.values[k]), edited: now().slice(0, 10) }
            else if (f.values[k]) out[k] = f.values[k]
          }
          f.values = out
        }
        if (patch.subject != null) f.subject = patch.subject.trim().slice(0, 200)
      }
      if (patch.recipients) f.recipients = normalizeRecipients(patch.recipients)
      if (patch.copies != null) f.copies = patch.copies.slice(0, 1000)
      if ('due_date' in patch) f.due_date = patch.due_date || null
      if (patch.ref != null) f.ref = patch.ref.trim().slice(0, 120)
      f.version++
      f.updated_at = now()
      save()
      return delay(f.version)
    },
    async sendFqr(id, _message, sentOn) {
      const f = fqrOf(id)
      if (!cprdRoleOf(f.project_id)) deny()
      if (f.replaced_by) throw new Error('fqr_old')
      if (f.status === 'closed') throw new Error('fqr_closed')
      if (!f.recipients.length) throw new Error('fqr_no_recipient')
      const kind = f.status === 'draft' ? 'sent' : 'reminder'
      if (kind === 'reminder' && (db.fqrMails ?? []).some((m) => m.fqr_id === id && m.kind === 'reminder' && Date.now() - Date.parse(m.at) < 3_600_000)) throw new Error('fqr_recent')
      if (f.status === 'draft') {
        f.status = 'sent'
        f.sent_at = sentOn && sentOn <= now().slice(0, 10) ? `${sentOn}T11:00:00.000Z` : now()
        f.version++
        for (const x of db.fqr ?? []) if (x.project_id === f.project_id && x.number === f.number && x.id !== f.id && !x.replaced_by && x.created_at < f.created_at) x.replaced_by = f.id
      }
      const waiting = new Set(pendingParties(f))
      const to = f.recipients.filter((r) => kind === 'sent' || waiting.has(r.party))
      db.fqrMails = [...(db.fqrMails ?? []), ...to.map((r) => ({ id: uid(), fqr_id: id, kind, to: r.email, status: 'sent', at: now() }))]
      save()
      return delay(to.length)
    },
    async answerFqr(id, block, value) {
      const f = fqrOf(id)
      if (f.replaced_by) throw new Error('fqr_old')
      if (f.status !== 'sent' && f.status !== 'answered') throw new Error('fqr_closed')
      const b = f.template.blocks.find((x) => x.id === block && x.type === 'answer')
      if (!b) throw new Error('fqr_block')
      const manager = !!cprdRoleOf(f.project_id)
      const mail = myEmail()
      const mine = f.recipients.some((r) => r.email === mail && r.party === b.party)
      if (!manager && !mine) deny()
      const p = db.profiles.find((x) => x.id === me())
      const name = ([p?.first_name, p?.last_name].filter(Boolean).join(' ') || p?.email || mail) + (p?.company_name ? ` (${p.company_name})` : '')
      // L'équipe qui reporte une réponse reçue : qui a répondu, et quand
      const onBehalf = manager && !mine
      const at = onBehalf && /^\d{4}-\d{2}-\d{2}$/.test(value.received ?? '') ? `${value.received}T12:00:00.000Z` : now()
      const files = (value.files ?? []).filter((x) => x && x.path).slice(0, 12)
      const wasYes = f.values[block]?.check === true
      f.values = {
        ...f.values,
        [block]: {
          text: (value.text ?? '').slice(0, 20000),
          images: (value.images ?? []).slice(0, 12),
          ...(files.length ? { files } : {}),
          ...((value.annex ?? []).some((x) => (value.images ?? []).includes(x)) ? { annex: (value.annex ?? []).filter((x) => (value.images ?? []).includes(x)) } : {}),
          ...(b.ask && typeof value.check === 'boolean' ? { check: value.check } : {}),
          by: onBehalf ? value.by_name?.trim().slice(0, 120) || name : name,
          ...(onBehalf ? { entered_by: name } : { by_email: mail }),
          at,
        },
      }
      if (b.ask && value.check === true && !wasYes) {
        const waiting = new Set(pendingParties(f))
        db.fqrMails = [...(db.fqrMails ?? []), ...f.recipients.filter((r) => waiting.has(r.party) && r.party !== b.party).map((r) => ({ id: uid(), fqr_id: id, kind: 'reminder', to: r.email, status: 'sent', at: now() }))]
      }
      const exp = expectedAnswers(f)
      const all = exp.length > 0 && exp.every((x) => isAnswered(f.values[x.id]))
      f.status = all ? 'answered' : 'sent'
      f.answered_at = all ? (f.answered_at ?? now()) : null
      f.version++
      f.updated_at = now()
      if (!onBehalf) db.fqrMails = [...(db.fqrMails ?? []), { id: uid(), fqr_id: id, kind: 'answered', to: db.users.find((u) => u.id === f.created_by)?.email ?? '', status: 'sent', at: now() }]
      save()
      await delay(null)
    },
    async setFqrStatus(id, status) {
      const f = fqrOf(id)
      if (!cprdRoleOf(f.project_id)) deny()
      if (status === 'closed' && (f.status === 'sent' || f.status === 'answered')) {
        f.status = 'closed'
        f.closed_at = now()
      } else if (status === 'open' && f.status === 'closed') {
        f.status = f.answered_at ? 'answered' : 'sent'
        f.closed_at = null
      } else throw new Error('fqr_status')
      f.version++
      save()
      await delay(null)
    },
    async closeFqr(id, notify) {
      await this.setFqrStatus(id, 'closed')
      const f = fqrOf(id)
      if (!notify) return 0
      const to = [...new Set(f.recipients.map((r) => r.email))]
      db.fqrMails = [...(db.fqrMails ?? []), ...to.map((email) => ({ id: uid(), fqr_id: id, kind: 'closed', to: email, status: 'sent', at: now() }))]
      save()
      return delay(to.length)
    },
    async reopenFqr(id, open, notify) {
      const f = fqrOf(id)
      if (!cprdRoleOf(f.project_id)) deny()
      if (f.replaced_by) throw new Error('fqr_old')
      if (f.status !== 'sent' && f.status !== 'answered') throw new Error('fqr_status')
      if (!open && notify && f.reopened) db.fqrMails = [...(db.fqrMails ?? []), ...[...new Set(f.recipients.map((r) => r.email))].map((to) => ({ id: uid(), fqr_id: id, kind: 'modified', to, status: 'sent', at: now() }))]
      f.reopened = open
      f.version++
      f.updated_at = now()
      save()
      return delay(f.version)
    },
    async newFqrIndice(id) {
      const f = fqrOf(id)
      if (!cprdRoleOf(f.project_id)) deny()
      if (f.replaced_by || f.status === 'draft') throw new Error('fqr_status')
      // Un indice suivant déjà en brouillon : on le reprend ; l'indice envoyé reste actif jusqu'à l'envoi du suivant
      const pending = (db.fqr ?? []).find((x) => x.project_id === f.project_id && x.number === f.number && x.status === 'draft' && !x.replaced_by && x.id !== f.id)
      if (pending) return delay(pending.id)
      const answers = new Set(f.template.blocks.filter((b) => b.type === 'answer').map((b) => b.id))
      const n: FqrStored = {
        ...clone(f), id: uid(), indice: nextFqrIndice(f.indice), status: 'draft', reopened: false,
        values: Object.fromEntries(Object.entries(f.values).filter(([k]) => !answers.has(k)).map(([k, v]) => [k, { ...v, edited: undefined, ...(f.template.blocks.some((b) => b.id === k && b.type === 'sign') ? { at: undefined } : {}) }])),
        due_date: null, sent_at: null, answered_at: null, closed_at: null, replaced_by: null, created_by: me(), created_at: now(), updated_at: now(), version: 1, ref: '',
      }
      db.fqr = [...(db.fqr ?? []), n]
      save()
      return delay(n.id)
    },
    async deleteFqr(id) {
      const f = fqrOf(id)
      if (!cprdRoleOf(f.project_id)) deny()
      if (f.status !== 'draft') throw new Error('fqr_status')
      db.fqr = (db.fqr ?? []).filter((x) => x.id !== id).map((x) => (x.replaced_by === id ? { ...x, replaced_by: null } : x))
      save()
      await delay(null)
    },
    async setFqrCodes(projectId, codes) {
      if (cprdRoleOf(projectId) !== 'admin') deny()
      db.fqrSettings = { ...(db.fqrSettings ?? {}), [projectId]: normalizeFqrCodes(codes) }
      save()
      await delay(null)
    },
    async listFqrTemplates() {
      return delay((db.fqrTemplates ?? []).filter((t) => t.owner_id === me()).map((t) => normalizeTemplate(t)).sort((a, b) => a.name.localeCompare(b.name)))
    },
    async saveFqrTemplate(t) {
      const clean = normalizeTemplate(t)
      const list = db.fqrTemplates ?? []
      const cur = list.find((x) => x.id === t.id && x.owner_id === me())
      const row = { ...clean, id: cur ? cur.id : uid(), owner_id: me(), updated_at: now() }
      if (!cur && list.filter((x) => x.owner_id === me()).length >= 30) throw new Error('fqr_templates')
      db.fqrTemplates = cur ? list.map((x) => (x.id === cur.id ? row : x)) : [...list, row]
      save()
      return delay(normalizeTemplate(row))
    },
    async deleteFqrTemplate(id) {
      db.fqrTemplates = (db.fqrTemplates ?? []).filter((x) => !(x.id === id && x.owner_id === me()))
      save()
      await delay(null)
    },
    async uploadFqrImage(_projectId, _fqrId, file) {
      // En démonstration, l'image reste dans le navigateur
      return new Promise<string>((res) => {
        const r = new FileReader()
        r.onload = () => res(String(r.result))
        r.readAsDataURL(file)
      })
    },
    async uploadFqrFile(_projectId, _fqrId, file) {
      if (file.size > 15 * 1024 * 1024) throw new Error('fqr_file_size')
      // En démonstration, le fichier reste dans le navigateur
      const path = await new Promise<string>((res) => {
        const r = new FileReader()
        r.onload = () => res(String(r.result))
        r.readAsDataURL(file)
      })
      return delay({ path, name: file.name.slice(0, 200), size: file.size })
    },
    async uploadFqrProjectLogo(_projectId, file) {
      return new Promise<string>((res) => {
        const r = new FileReader()
        r.onload = () => res(String(r.result))
        r.readAsDataURL(file)
      })
    },
    async copyFqrLogo(_projectId, _fqrId, src) {
      return delay(src)
    },
    async setFqrPdf(_projectId, fqrId) {
      const f = fqrOf(fqrId)
      if (!cprdRoleOf(f.project_id)) deny()
      ;(f as FqrStored & { pdf?: string }).pdf = 'demo.pdf'
      save()
      await delay(null)
    },
    async uploadFqrLogo(file) {
      return new Promise<string>((res) => {
        const r = new FileReader()
        r.onload = () => res(String(r.result))
        r.readAsDataURL(file)
      })
    },
    async fqrFileUrl(path) {
      return delay(path)
    },
    async fqrPreview(id) {
      const f = (db.fqr ?? []).find((x) => x.id === id && x.status !== 'draft')
      const p = f && db.projects.find((x) => x.id === f.project_id && !x.deleted_at)
      return delay(f && p ? { project_name: p.name, number: f.number } : null)
    },
    async setCprdCodes(projectId, codes) {
      if (cprdRoleOf(projectId) !== 'admin') throw new Error('cprd_forbidden')
      const cur = db.cprdSettings?.[projectId] ?? { weekly: true, paused_until: null }
      db.cprdSettings = { ...(db.cprdSettings ?? {}), [projectId]: { ...cur, codes: normalizeCodes(codes) } }
      save()
      await delay(null)
    },
    async cprdPreview(token) {
      const s = (db.cprd ?? []).find((x) => x.token === token)
      const p = s && db.projects.find((x) => x.id === s.project_id && !x.deleted_at)
      return delay(s && p ? { company_name: s.company_name, project_name: p.name } : null)
    },
    async joinCprd(token) {
      const meId = me()
      const s = (db.cprd ?? []).find((x) => x.token === token)
      const p = s && db.projects.find((x) => x.id === s.project_id && !x.deleted_at)
      if (!s || !p) throw new Error('cprd_link')
      // L'équipe qui ouvre le lien d'une entreprise garde sa vue d'entreprise générale
      if (!cprdRoleOf(p.id) && !(db.cprdMembers ?? []).some((m) => m.sheet_id === s.id && m.user_id === meId)) {
        db.cprdMembers = [...(db.cprdMembers ?? []), { sheet_id: s.id, user_id: meId }]
        s.company_seen_at = now()
        for (const u of cprdEgUsers(s)) db.notifications.push({ id: uid(), user_id: u, kind: 'cprd_joined', project_id: p.id, lot_id: s.lot_id, actor_id: meId, data: { sheet: s.id, company: s.company_name, project: p.name }, read_at: null, created_at: now() })
        save()
      }
      return delay(s.id)
    },
    async listCprdNotes(sheetId) {
      return delay(clone((db.cprdNotes ?? []).filter((n) => n.sheet_id === sheetId)))
    },
    async addCprdNote({ sheetId, rowId, party, body, images }) {
      const meId = me()
      const p = db.profiles.find((x) => x.id === meId)
      // En démonstration, les captures restent dans le navigateur
      const urls = await Promise.all(images.slice(0, 8).map((f) => new Promise<string>((res) => { const r = new FileReader(); r.onload = () => res(String(r.result)); r.readAsDataURL(f) })))
      const note: CprdNote = { id: uid(), sheet_id: sheetId, row_id: rowId, party, author_id: meId, author_name: [p?.first_name, p?.last_name].filter(Boolean).join(' ') || p?.company_name || p?.email || '', body, images: urls, created_at: now() }
      db.cprdNotes = [...(db.cprdNotes ?? []), note]
      // Remarque de l'entreprise : cloche de son responsable
      const sh = (db.cprd ?? []).find((x) => x.id === sheetId)
      if (sh && !cprdStaff(sh)) {
        const r = sh.rows.find((x) => x.id === rowId)
        for (const u of cprdEgUsers(sh)) db.notifications.push({ id: uid(), user_id: u, kind: 'cprd_remark', project_id: sh.project_id, lot_id: sh.lot_id, actor_id: meId, data: { sheet: sh.id, company: sh.company_name, project: db.projects.find((x) => x.id === sh.project_id)?.name, refs: r ? [[r.ref, r.indice].filter(Boolean).join(' ')] : [] }, read_at: null, created_at: now() })
        sh.company_seen_at = now()
      }
      save()
      return delay(clone(note))
    },
    async deleteCprdNote(id) {
      db.cprdNotes = (db.cprdNotes ?? []).filter((n) => !(n.id === id && n.author_id === db.session))
      save()
      await delay(null)
    },
    async cprdFileUrl(path) {
      return delay(path)
    },
    async uploadCprdFile(_sheetId, file): Promise<CprdFile> {
      // En démonstration, le PDF reste dans le navigateur : gardé s'il est petit, sinon le temps de la visite
      const path =
        file.size <= 1_500_000
          ? await new Promise<string>((res) => {
              const r = new FileReader()
              r.onload = () => res(String(r.result))
              r.readAsDataURL(file)
            })
          : URL.createObjectURL(file)
      return delay({ path, name: file.name.slice(0, 200), size: file.size })
    },
    async upsertReview(row) {
      if (!isOwner(lotProject(row.lot_id))) deny()
      db.reviews = [...db.reviews.filter((r) => r.offer_id !== row.offer_id), clone(row)]
      save()
    },
    async addComment(row) {
      if (!isOwner(lotProject(row.lot_id))) deny()
      const c: CommentRow = { ...row, id: uid(), author_id: db.session, created_at: now() }
      db.comments.push(c)
      save()
      return delay(clone(c))
    },
    async deleteComment(id) {
      const c = db.comments.find((x) => x.id === id)
      if (c && !isOwner(lotProject(c.lot_id))) deny()
      db.comments = db.comments.filter((x) => x.id !== id)
      save()
    },
  }
}
