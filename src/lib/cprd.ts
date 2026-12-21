// CPRD : calendrier prévisionnel de remise des documents.
// Une feuille par entreprise sur un projet : ses documents, leur date de diffusion prévue, la diffusion
// réelle (cochée par l'entreprise, la GED restant extérieure) et le visa de chaque intervenant.
import { personName } from './person'
import { uid } from './id'

/** VSO : visa sans observation ; VAO : avec observations ; REF : refusé ; SO : sans objet pour cet intervenant */
export type VisaCode = '' | 'VSO' | 'VAO' | 'REF' | 'SO'

export interface Visa {
  s: VisaCode
  /** Date du visa */
  d?: string | null
}

export interface CprdRow {
  id: string
  /** N° ou code du document */
  ref: string
  title: string
  kind: string
  /** Code émetteur (trigramme) */
  trigram: string
  indice: string
  /** Date de diffusion prévue */
  planned: string | null
  /** Date de diffusion réelle */
  sent: string | null
  /** Besoin chantier : sert au rétroplanning */
  need: string | null
  /** Délai de commande et d'approvisionnement, en semaines */
  supply: number | null
  note: string
  /** Lien du document (GED, dossier partagé…) : seul un lien http(s) est cliquable */
  link: string
  visas: Record<string, Visa>
  /** Dernière modification de la ligne (date et heure ISO) et qui l'a faite */
  mod?: string | null
  mod_by?: string
  /** Indice précédent du même document (id de sa ligne) : chaque indice a sa propre ligne */
  prev?: string | null
  /** PDF de cet indice : copie de consultation, la GED fait foi */
  file?: CprdFile | null
  /** Date de référence : « prévu le » figé à la validation du CPRD (les retards se mesurent contre elle) */
  base?: string | null
}

export interface CprdFile {
  path: string
  name: string
  size: number
}

export interface CprdParty {
  key: string
  label: string
}

export type CprdStatus = 'draft' | 'proposed' | 'validated'

export interface CprdSheet {
  id: string
  project_id: string
  project_name: string
  lot_id: string | null
  lot_name: string | null
  company_name: string
  company_email: string
  trigram: string
  status: CprdStatus
  visa_weeks: number
  /** Lien de la GED où l'entreprise diffuse (ID Capture…) */
  ged_url: string
  parties: CprdParty[]
  rows: CprdRow[]
  version: number
  updated_at: string
  /** owner : l'équipe de l'entreprise générale ; company : l'entreprise invitée */
  role: 'owner' | 'company'
  /** Rôle précis : administrateur du projet, collaborateur responsable de ce CPRD, ou l'entreprise */
  access?: CprdAccess
  /** Lien d'invitation (équipe seulement) */
  token: string | null
  members: number
  created_at?: string
  /** Date de remise du CPRD demandée à l'entreprise */
  due_date?: string | null
  /** Adresses de l'entreprise (équipe seulement) */
  contacts?: string[]
  /** Relance du lundi active pour cette entreprise */
  weekly?: boolean
  /** Dernière action de l'entreprise (lien ouvert, enregistrement, envoi) */
  company_seen_at?: string | null
  /** Responsable du CPRD dans l'équipe de l'entreprise générale */
  lead?: CprdLead | null
  /** Co-responsables (équipe de l'entreprise générale) : mêmes droits et mêmes alertes que l'interlocuteur */
  helpers?: CprdLead[]
  /** Dernier e-mail d'action envoyé à l'entreprise (invitation, point, relance du lundi) */
  last_mail?: { at: string; kind: CprdMailKind; status: string; by: string } | null
  /** Relances du lundi envoyées depuis la dernière action de l'entreprise */
  nudges?: number | null
  /** Motif du dernier renvoi « à reprendre » (CPRD en préparation) */
  rework?: { message: string; at: string; by: string } | null
}

export type CprdAccess = 'admin' | 'member' | 'company'
export type CprdMailKind = 'invite' | 'point' | 'weekly' | 'validated' | 'rework' | 'refused' | 'team' | 'assigned' | 'to_validate' | 'joined'

export interface CprdLead {
  id: string
  email: string
  user_id: string | null
  name: string
  phone?: string | null
}

/** Responsables d'une entreprise : l'interlocuteur d'abord, puis les co-responsables */
export const staffOf = (s: Pick<CprdSheet, 'lead' | 'helpers'>): CprdLead[] => [...(s.lead ? [s.lead] : []), ...(s.helpers ?? [])]

/**
 * Ajouter ou retirer un membre des responsables d'une entreprise. Sans interlocuteur, le premier ajouté le devient ;
 * si l'on retire l'interlocuteur, le premier co-responsable prend sa place ; null : on ne retire pas le dernier.
 */
export function toggleStaff(lead: string | null, helpers: string[], id: string): { lead_id: string | null; helpers: string[] } | null {
  if (id === lead) return helpers.length ? { lead_id: helpers[0], helpers: helpers.slice(1) } : null
  if (helpers.includes(id)) return { lead_id: lead, helpers: helpers.filter((h) => h !== id) }
  return lead ? { lead_id: lead, helpers: [...helpers, id] } : { lead_id: id, helpers }
}

/** « Paul », « Paul +1 » : les responsables en bref */
export const staffLabel = (s: Pick<CprdSheet, 'lead' | 'helpers'>): string | null => {
  const all = staffOf(s)
  if (!all.length) return null
  const first = personName(all[0]).split(' ')[0]
  return all.length > 1 ? `${first} +${all.length - 1}` : first
}

/** Membre de l'équipe CPRD d'un projet (entreprise générale) */
export interface CprdMember {
  id: string
  email: string
  user_id: string | null
  role: 'admin' | 'member'
  is_owner: boolean
  name: string
  phone: string
  joined_at: string | null
  created_at: string
  /** Nombre de CPRD dont il est responsable */
  sheets: number
  /** Lien d'invitation (administrateurs, invitation pas encore acceptée) */
  token: string | null
}

/** Projet où l'on fait partie de l'équipe CPRD */
export interface CprdProjectInfo {
  id: string
  name: string
  is_example: boolean
  role: 'admin' | 'member'
  owner: boolean
  weekly: boolean
  paused_until: string | null
}

export interface CprdMailLog {
  id: string
  kind: CprdMailKind
  status: 'queued' | 'sending' | 'sent' | 'skipped' | 'failed'
  message: string
  at: string
  to: string[]
  by: string
}

export interface CprdNote {
  id: string
  sheet_id: string
  row_id: string
  party: string | null
  author_id: string | null
  author_name: string
  body: string
  images: string[]
  created_at: string
}

export const STATUS_LABEL: Record<CprdStatus, string> = {
  draft: 'En préparation',
  proposed: 'Proposé',
  validated: 'Validé',
}

export const DOC_KINDS = ['Plan', 'Note de calcul', 'Fiche technique', 'Carnet de détails', 'Méthodologie', 'PV d’essai', 'Échantillon', 'Autre']

export const VISA_LABEL: Record<Exclude<VisaCode, ''>, string> = {
  VSO: 'Visa sans observation',
  VAO: 'Visa avec observations',
  REF: 'Refusé',
  SO: 'Sans objet',
}

export const DEFAULT_PARTIES: CprdParty[] = [
  { key: 'ARC', label: 'Architecte' },
  { key: 'BC', label: 'Bureau de contrôle' },
  { key: 'ACO', label: 'Acoustique' },
  { key: 'THE', label: 'Thermique' },
  { key: 'MOEX', label: 'Maître d’œuvre d’exécution' },
  { key: 'EG', label: 'Entreprise générale (visa chapeau)' },
]

/** Délais par défaut du rétroplanning : circuit de visa (6 semaines) et commande (2 semaines, simple préparation) */
export const DEFAULT_VISA_WEEKS = 6
export const DEFAULT_SUPPLY_WEEKS = 2

// ─── Dates (AAAA-MM-JJ, sans fuseau) ─────────────────────────────────────────
const ISO = /^\d{4}-\d{2}-\d{2}$/

export const isIso = (v: unknown): v is string => typeof v === 'string' && ISO.test(v) && !Number.isNaN(Date.parse(v))

export function todayIso(d = new Date()): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

export function addDays(iso: string, days: number): string {
  const [y, m, d] = iso.split('-').map(Number)
  return todayIso(new Date(y, m - 1, d + days))
}

/** 15/01/2027 */
export const fmtFr = (iso: string | null | undefined) => (isIso(iso) ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : '')
/** 15/01/27 */
export const fmtShort = (iso: string | null | undefined) => (isIso(iso) ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(2, 4)}` : '')

/** Date saisie ou collée depuis Excel : 15/01/2027, 15/1/27, 15.01.2027, 2027-01-15, ou numéro de série Excel */
export function parseDate(input: unknown): string | null {
  if (input == null) return null
  const s = String(input).trim()
  if (!s) return null
  if (ISO.test(s) && !Number.isNaN(Date.parse(s))) return s
  const iso = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/)
  if (iso) return valid(+iso[1], +iso[2], +iso[3])
  const fr = s.match(/^(\d{1,2})[/.\-\s](\d{1,2})[/.\-\s](\d{2}|\d{4})$/)
  if (fr) {
    const y = fr[3].length === 2 ? 2000 + Number(fr[3]) : Number(fr[3])
    return valid(y, +fr[2], +fr[1])
  }
  // Numéro de série Excel (jours depuis le 30/12/1899)
  if (/^\d{5}(\.\d+)?$/.test(s)) {
    const n = Math.floor(Number(s))
    if (n > 20000 && n < 80000) return todayIso(new Date(1899, 11, 30 + n))
  }
  return null
}

function valid(y: number, m: number, d: number): string | null {
  const dt = new Date(y, m - 1, d)
  return dt.getFullYear() === y && dt.getMonth() === m - 1 && dt.getDate() === d ? todayIso(dt) : null
}

// ─── Lignes ──────────────────────────────────────────────────────────────────
export function newRow(trigram = ''): CprdRow {
  return { id: uid(), ref: '', title: '', kind: '', trigram, indice: '', planned: null, sent: null, need: null, supply: null, note: '', link: '', visas: {} }
}

/** Ligne sans document : un type seul (donné d'office sous un filtre) ne suffit pas à en faire un */
export const isBlank = (r: CprdRow) => !r.ref.trim() && !r.title.trim() && !r.planned && !r.sent && !r.need && !r.note.trim() && !r.link?.trim()

const isStamp = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(v) && !Number.isNaN(Date.parse(v))

const str = (v: unknown, max: number) => (typeof v === 'string' ? v.slice(0, max) : v == null ? '' : String(v).slice(0, max))

/** Lignes lues en base : tout ce qui manque reçoit sa valeur par défaut */
export function normalizeRows(raw: unknown): CprdRow[] {
  if (!Array.isArray(raw)) return []
  return raw
    .filter((r): r is Record<string, unknown> => !!r && typeof r === 'object')
    .map((r) => {
      const visas: Record<string, Visa> = {}
      if (r.visas && typeof r.visas === 'object') {
        for (const [k, v] of Object.entries(r.visas as Record<string, Visa>)) {
          if (v && ['', 'VSO', 'VAO', 'REF', 'SO'].includes(v.s)) visas[k] = { s: v.s, d: isIso(v.d) ? v.d : null }
        }
      }
      const supply = typeof r.supply === 'number' && Number.isFinite(r.supply) ? r.supply : null
      return {
        id: str(r.id, 64) || uid(),
        ref: str(r.ref, 60),
        title: str(r.title, 300),
        kind: str(r.kind, 60),
        trigram: str(r.trigram, 12),
        indice: str(r.indice, 8),
        planned: isIso(r.planned) ? r.planned : null,
        sent: isIso(r.sent) ? r.sent : null,
        need: isIso(r.need) ? r.need : null,
        supply,
        note: str(r.note, 1000),
        link: str(r.link, 1000),
        visas,
        mod: isStamp(r.mod) ? r.mod : null,
        mod_by: str(r.mod_by, 80),
        prev: str(r.prev, 64) || null,
        file: asFile(r.file),
        base: isIso(r.base) ? r.base : null,
      }
    })
}

function asFile(v: unknown): CprdFile | null {
  if (!v || typeof v !== 'object') return null
  const f = v as Record<string, unknown>
  // En démo, le PDF est gardé dans le navigateur (data: ou blob:) : on ne le tronque pas
  const raw = typeof f.path === 'string' ? f.path : ''
  const path = str(f.path, /^(data:application\/pdf;base64,|blob:)/.test(raw) ? 2_200_000 : 600)
  return path ? { path, name: str(f.name, 200) || 'document.pdf', size: typeof f.size === 'number' && f.size >= 0 ? f.size : 0 } : null
}

/** « Lot 05 – Menuiseries » : on n'ajoute « Lot » que si le code ne le porte pas déjà */
export const lotText = (lotName: string) => (/^lot\b/i.test(lotName.trim()) ? lotName.trim() : `Lot ${lotName.trim()}`)

// ─── Lien d'une ligne ────────────────────────────────────────────────────────
/** Lien saisi ou collé : « www.site.fr/x » devient « https://www.site.fr/x » ; un texte qui n'est pas une adresse reste tel quel */
export function normalizeLink(v: string): string {
  const t = v.replace(/[\r\n\t]+/g, ' ').trim().slice(0, 1000)
  if (!t || /^https?:\/\//i.test(t)) return t
  if (/^[\w-]+(\.[\w-]+)+(:\d+)?([/?#]\S*)?$/.test(t)) return `https://${t}`
  return t
}

/** Adresse sûre à ouvrir (http ou https seulement), sinon null */
export function safeHref(v: string | null | undefined): string | null {
  const t = (v ?? '').trim()
  if (!/^https?:\/\//i.test(t)) return null
  try {
    const u = new URL(t)
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.href : null
  } catch {
    return null
  }
}

/** « idcapture.fr » pour afficher un lien en court */
export function linkLabel(v: string): string {
  const href = safeHref(v)
  if (!href) return v
  return new URL(href).hostname.replace(/^www\./, '')
}

// ─── Date de modification d'une ligne ────────────────────────────────────────
const content = (r: CprdRow) => JSON.stringify({ ...r, mod: undefined, mod_by: undefined })

/** Lignes changées depuis la version précédente : datées et signées ; une ligne vide ajoutée ne l'est pas */
export function stampRows(prev: CprdRow[], next: CprdRow[], by: string, now = new Date().toISOString()): CprdRow[] {
  const before = new Map(prev.map((r) => [r.id, r]))
  return next.map((r) => {
    const p = before.get(r.id)
    if (p === r) return r
    if (!p) return isBlank(r) && !Object.keys(r.visas).length ? r : { ...r, mod: now, mod_by: by }
    return content(p) === content(r) ? r : { ...r, mod: now, mod_by: by }
  })
}

/** 16/12 15:37 (heure locale) */
export function fmtStamp(iso: string | null | undefined, withYear = false): string {
  if (!iso || Number.isNaN(Date.parse(iso))) return ''
  const d = new Date(iso)
  const p = (n: number) => String(n).padStart(2, '0')
  return `${p(d.getDate())}/${p(d.getMonth() + 1)}${withYear ? `/${d.getFullYear()}` : ''} ${p(d.getHours())}:${p(d.getMinutes())}`
}

// ─── Filtres ─────────────────────────────────────────────────────────────────
export type DateField = 'mod' | 'planned' | 'sent'
export type Period = 'today' | 'last7' | 'last30' | 'next7'

/** Jour (AAAA-MM-JJ, heure locale) d'une date ou d'une date-heure */
export const dayOf = (v: string | null | undefined): string | null => (!v ? null : isIso(v) ? v : Number.isNaN(Date.parse(v)) ? null : todayIso(new Date(v)))

export function inPeriod(day: string | null, period: Period, today: string): boolean {
  if (!day) return false
  switch (period) {
    case 'today':
      return day === today
    case 'last7':
      return day >= addDays(today, -6) && day <= today
    case 'last30':
      return day >= addDays(today, -29) && day <= today
    case 'next7':
      return day >= today && day <= addDays(today, 6)
  }
}

/** Type d'un document, pour le regrouper : « plan », « Plan », « Plan  » et « Note de calcul » / « note de calcul » ne font qu'un */
export const kindKey = (k: string) =>
  k
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[’']/g, "'")
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase()

/** Type saisi ramené à un type connu (« plan » → « Plan »), sinon nettoyé avec une majuscule */
export function canonKind(v: string, known: string[]): string {
  const t = v.replace(/\s+/g, ' ').trim().slice(0, 60)
  if (!t) return ''
  const k = kindKey(t)
  return known.find((o) => kindKey(o) === k) ?? t[0].toUpperCase() + t.slice(1)
}

/**
 * La grille filtrée renvoie sa liste modifiée : on la reporte dans la liste complète.
 * Les lignes masquées restent en place ; les nouvelles se placent après la ligne visible qui les précède.
 */
export function mergeVisible(all: CprdRow[], before: CprdRow[], after: CprdRow[]): CprdRow[] {
  const known = new Set(all.map((r) => r.id))
  const shown = new Set(before.map((r) => r.id))
  const kept = new Map(after.filter((r) => known.has(r.id)).map((r) => [r.id, r]))
  const added = new Map<string | null, CprdRow[]>()
  let anchor: string | null = null
  for (const r of after) {
    if (known.has(r.id)) anchor = r.id
    else added.set(anchor, [...(added.get(anchor) ?? []), r])
  }
  const out: CprdRow[] = []
  const lead = added.get(null) ?? []
  let leadDone = !lead.length
  for (const r of all) {
    if (!leadDone && shown.has(r.id)) {
      out.push(...lead)
      leadDone = true
    }
    if (shown.has(r.id) && !kept.has(r.id)) continue
    out.push(kept.get(r.id) ?? r)
    out.push(...(added.get(r.id) ?? []))
  }
  if (!leadDone) out.push(...lead)
  return out
}

// ─── État d'un document et rétroplanning ─────────────────────────────────────
/** todo : à diffuser ; late : date prévue dépassée ; review : diffusé, visas en cours ; refused : un visa refusé ; ok : visé */
export type DocState = 'todo' | 'late' | 'review' | 'refused' | 'ok'

export const STATE_LABEL: Record<DocState, string> = {
  todo: 'À diffuser',
  late: 'En retard',
  review: 'En visa',
  refused: 'Refusé',
  ok: 'Visé',
}

/** Visa qui porte sur la dernière diffusion : un visa daté d'avant une rediffusion est périmé */
export function currentVisa(row: CprdRow, key: string): VisaCode {
  const v = row.visas[key]
  if (!v?.s) return ''
  if (v.s === 'SO') return 'SO'
  return !v.d || !row.sent || v.d >= row.sent ? v.s : ''
}

export function docState(row: CprdRow, parties: CprdParty[], today = todayIso()): { state: DocState; done: number; needed: number } {
  const applicable = parties.filter((p) => currentVisa(row, p.key) !== 'SO')
  const done = applicable.filter((p) => ['VSO', 'VAO'].includes(currentVisa(row, p.key))).length
  if (!row.sent) return { state: row.planned && row.planned < today ? 'late' : 'todo', done, needed: applicable.length }
  if (applicable.some((p) => currentVisa(row, p.key) === 'REF')) return { state: 'refused', done, needed: applicable.length }
  return { state: done >= applicable.length ? 'ok' : 'review', done, needed: applicable.length }
}

/** Indice suivant pour une rediffusion : A → B, 1 → 2 */
export function nextIndice(indice: string): string {
  const s = indice.trim()
  if (/^[A-Ya-y]$/.test(s)) return String.fromCharCode(s.toUpperCase().charCodeAt(0) + 1)
  if (/^\d+$/.test(s)) return String(Number(s) + 1)
  return s ? s : 'B'
}

/** Date limite de diffusion : besoin chantier moins le circuit de visa et le délai de commande */
export function limitDate(row: CprdRow, visaWeeks: number): string | null {
  if (!row.need) return null
  const weeks = visaWeeks + (row.supply ?? DEFAULT_SUPPLY_WEEKS)
  return addDays(row.need, -Math.round(weeks * 7))
}

/** Date prévue après la date limite : le document arrivera trop tard pour le chantier */
export const beyondLimit = (row: CprdRow, visaWeeks: number) => {
  const lim = limitDate(row, visaWeeks)
  return !!lim && !row.sent && !!row.planned && row.planned > lim
}

export interface CprdKpis {
  total: number
  sent: number
  ok: number
  review: number
  refused: number
  late: number
  beyond: number
  /** Part des documents visés */
  progress: number
  /** Prochaine diffusion attendue */
  next: string | null
}

export function kpis(rows: CprdRow[], parties: CprdParty[], visaWeeks: number, today = todayIso()): CprdKpis {
  // Un indice remplacé par un plus récent ne compte plus : seul l'indice en cours fait le document
  const replaced = versionIndex(rows).next
  const docs = rows.filter((r) => !isBlank(r) && !replaced.has(r.id))
  const k: CprdKpis = { total: docs.length, sent: 0, ok: 0, review: 0, refused: 0, late: 0, beyond: 0, progress: 0, next: null }
  for (const r of docs) {
    const { state } = docState(r, parties, today)
    if (r.sent) k.sent++
    if (state === 'ok') k.ok++
    if (state === 'review') k.review++
    if (state === 'refused') k.refused++
    if (state === 'late') k.late++
    if (beyondLimit(r, visaWeeks)) k.beyond++
    if (!r.sent && r.planned && r.planned >= today && (!k.next || r.planned < k.next)) k.next = r.planned
  }
  k.progress = k.total ? k.ok / k.total : 0
  return k
}

// ─── Indices : une ligne par indice, reliées par « prev » ───────────────────────
export interface Versions {
  byId: Map<string, CprdRow>
  /** id d'une ligne → id de l'indice qui la remplace */
  next: Map<string, string>
}

export function versionIndex(rows: CprdRow[]): Versions {
  const byId = new Map(rows.map((r) => [r.id, r]))
  const next = new Map<string, string>()
  for (const r of rows) if (r.prev && byId.has(r.prev) && r.prev !== r.id && !next.has(r.prev)) next.set(r.prev, r.id)
  return { byId, next }
}

/** Indices d'un document, du plus ancien au plus récent */
export function chainOf(v: Versions, id: string): CprdRow[] {
  let first = v.byId.get(id)
  if (!first) return []
  for (let i = 0; i < 200 && first.prev && v.byId.has(first.prev) && v.next.get(first.prev) === first.id; i++) first = v.byId.get(first.prev)!
  const out = [first]
  for (let i = 0; i < 200; i++) {
    const n = v.next.get(out[out.length - 1].id)
    if (!n || out.some((r) => r.id === n)) break
    out.push(v.byId.get(n)!)
  }
  return out
}

/** Indice en cours du document d'une ligne */
export const currentOf = (v: Versions, id: string): CprdRow | undefined => chainOf(v, id).at(-1)

/** A < B < … < Z < AA ; 1 < 2 ; null si on ne peut pas comparer */
export function cmpIndice(a: string, b: string): number | null {
  const x = a.trim().toUpperCase()
  const y = b.trim().toUpperCase()
  if (/^\d+$/.test(x) && /^\d+$/.test(y)) return Number(x) - Number(y)
  if (/^[A-Z]{1,2}$/.test(x) && /^[A-Z]{1,2}$/.test(y)) return x.length - y.length || (x < y ? -1 : x > y ? 1 : 0)
  return null
}

/**
 * Nouvel indice d'un document : même N°, désignation, type, émetteur, lien, besoin et appro ;
 * visas à zéro sauf les « sans objet » ; « Prévu le » = la diffusion (aujourd'hui) ou la date choisie.
 */
export function newIndiceRow(old: CprdRow, opts: { indice: string; sent: string | null; planned: string; file?: CprdFile | null }): CprdRow {
  const visas: Record<string, Visa> = {}
  for (const [k, v] of Object.entries(old.visas)) if (v.s === 'SO') visas[k] = { s: 'SO', d: null }
  return {
    id: uid(),
    ref: old.ref,
    title: old.title,
    kind: old.kind,
    trigram: old.trigram,
    indice: opts.indice.trim().slice(0, 8) || nextIndice(old.indice),
    planned: opts.planned,
    sent: opts.sent,
    need: old.need,
    supply: old.supply,
    note: '',
    link: old.link,
    visas,
    prev: old.id,
    base: old.base ?? null,
    file: opts.file ?? null,
  }
}

/** Ligne du document rangée à la place de l'ancien indice, l'ancien juste dessous */
export function insertIndice(rows: CprdRow[], old: CprdRow, row: CprdRow): CprdRow[] {
  const i = rows.findIndex((r) => r.id === old.id)
  return i < 0 ? [...rows, row] : [...rows.slice(0, i), row, ...rows.slice(i)]
}

// ─── Reconnaître un PDF par son nom : « GO-021_C.pdf », « GO021 ind C », « Plan RDC - B.pdf » ─────────
const spaced = (s: string) => ` ${s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/[^A-Z0-9]+/g, ' ').trim()} `
const compact = (s: string) => spaced(s).replace(/ /g, '')

export function recognizeFile(name: string, rows: CprdRow[]): { row: CprdRow | null; indice: string | null } {
  const base = name.replace(/\.[a-z0-9]{2,5}$/i, '')
  const m = /(?:^|[\s_\-.(])(?:(?:ind(?:ice)?|rev)\.?[\s_\-]*)?([A-Za-z]{1,2}|\d{1,2})\)?$/.exec(base.trim())
  // Un indice seul en fin de nom (« _B », « ind C », « ind AA ») ; « RDC », « 021 », « Coupe AA » ou « SS » n'en sont pas
  let indice = m && (/ind|rev/i.test(m[0]) || (/[\s_\-.(]/.test(m[0][0]) && (m[1].length === 1 || /^\d+$/.test(m[1])))) ? m[1].toUpperCase() : null
  const sp = spaced(base)
  const cp = compact(base)
  let best: CprdRow | null = null
  for (const r of rows) {
    if (!r.ref.trim()) continue
    const rs = spaced(r.ref)
    const rc = compact(r.ref)
    if (rc.length < 2) continue
    // « GO021C » commence par « GO021 », mais « GO0210 » n'est pas « GO021 »
    const glued = cp.startsWith(rc) && !(/\d$/.test(rc) && /^\d/.test(cp.slice(rc.length)))
    if ((sp.includes(rs) || glued) && (!best || rc.length > compact(best.ref).length)) best = r
  }
  // « GO-02.pdf » : les chiffres de fin appartiennent au N°, ce n'est pas un indice
  if (best && indice && /^\d+$/.test(indice) && cp.endsWith(compact(best.ref))) indice = null
  return { row: best, indice }
}

/** Clé courte d'un nouvel intervenant, à partir de son nom */
export function partyKey(label: string, taken: string[]): string {
  const base =
    label
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
      .replace(/[^A-Za-z ]/g, '')
      .split(/\s+/)
      .filter(Boolean)
      .map((w) => w[0])
      .join('')
      .toUpperCase()
      .slice(0, 5) || 'INT'
  let key = base
  for (let i = 2; taken.includes(key); i++) key = `${base}${i}`
  return key
}

export const inviteUrl = (token: string) => `${location.origin}${location.pathname}#/cprd/rejoindre/${token}`

/** Lien d'invitation ouvert avant connexion : on y revient une fois connecté */
const PENDING = 'batimatch:cprd-invite'
export const pendingCprd = {
  get: () => {
    try {
      return sessionStorage.getItem(PENDING)
    } catch {
      return null
    }
  },
  set: (t: string) => {
    try {
      sessionStorage.setItem(PENDING, t)
    } catch {
      /* ignoré */
    }
  },
  clear: () => {
    try {
      sessionStorage.removeItem(PENDING)
    } catch {
      /* ignoré */
    }
  },
}
