// CPRD : calendrier prévisionnel de remise des documents.
// Une feuille par entreprise sur un projet : ses documents, leur date de diffusion prévue, la diffusion
// réelle (cochée par l'entreprise, la GED restant extérieure) et le visa de chaque intervenant.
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
  /** owner : l'acheteur du projet ; company : l'entreprise invitée */
  role: 'owner' | 'company'
  /** Lien d'invitation (acheteur seulement) */
  token: string | null
  members: number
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
      }
    })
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
  const docs = rows.filter((r) => !isBlank(r))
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
