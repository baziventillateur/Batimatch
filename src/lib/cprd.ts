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
  /** Codification du projet : lot et niveau du document (codes des réglages du CPRD) */
  lot?: string
  level?: string
  /** N° posé par la numérotation automatique (et non saisi) : il suit le type, le lot… tant que le document n'est pas diffusé */
  ref_auto?: boolean
  /** Ligne de titre (« Fondations », « Superstructure ») : elle structure le CPRD, ce n'est pas un document */
  heading?: boolean
  /** Valeurs des champs « liste » ajoutés à la codification (Bat : 001…), par clé de champ */
  extra?: Record<string, string>
  /** N° d'ordre imposé (n° de plan à 3 chiffres…) : il remplace le n° d'ordre automatique dans le N° composé */
  num?: string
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
  /** Lot choisi dans la liste des lots du projet (« L04 ») ; '' : lot de consultation seul, ou aucun */
  lot_code?: string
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
  /** Adresses de l'entreprise qui reçoivent des e-mails (équipe seulement) */
  contacts?: string[]
  /** Contacts de l'entreprise : nom, fonction, e-mails reçus, droit sur le CPRD (équipe seulement) */
  people?: CprdPerson[]
  /** Comptes qui ont rejoint le CPRD de l'entreprise (leurs e-mails, équipe seulement) */
  joined?: string[]
  /** Contact de l'entreprise en lecture seule : il consulte (et commente) sans modifier */
  readonly?: boolean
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
  /** Codification du projet (types, lots, niveaux) */
  codes?: CprdCodes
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
  /** Codification du projet (types, lots, niveaux), commune à toutes les entreprises */
  codes?: CprdCodes
}

// ─── Codification : listes de codes du projet (trigrammes) ──────────────────────
/** Un code de la codification : « PLA » = Plan, « R1 » = 1er étage… */
export interface CprdCode {
  code: string
  label: string
}
export interface CprdCodes {
  types: CprdCode[]
  lots: CprdCode[]
  levels: CprdCode[]
  /** Champs de la codification, dans l'ordre du N° (Ptvx, EI, Phase, Lot, Ent, Type, Bat, Niv, Num…) */
  fields: CodeField[]
  /** Numérotation automatique des documents ; null : N° saisis à la main */
  format?: RefFormat | null
}
export type CodeList = 'types' | 'lots' | 'levels'

/**
 * Champ de la codification :
 * - fixed : même valeur pour tous les documents du projet (75NPAR2, 8052, NC, EXE) ;
 * - list : choisi document par document dans une liste de codes (Lot, Type, Bat, Niv), une colonne de la grille ;
 * - company : le trigramme de l'entreprise de la fiche (Ent) ;
 * - num : le n° d'ordre (001) ;
 * - indice : l'indice du document (colonne Indice : A, B…). Il s'ajoute au N° affiché et exporté, sans entrer dans le N°
 *   enregistré : un nouvel indice garde le même N° (le document reste le même).
 * Type, Lot et Niveau gardent leurs listes (types, lots, levels) ; un champ ajouté porte la sienne.
 */
export type FieldMode = 'fixed' | 'list' | 'company' | 'num' | 'indice'
export interface CodeField {
  key: string
  label: string
  mode: FieldMode
  /** Champ fixe : sa valeur */
  value?: string
  /** Champ « liste » ajouté : ses codes */
  codes?: CprdCode[]
  /** Morceau du N° composé */
  inRef: boolean
}
export const BUILTIN_FIELDS: CodeField[] = [
  { key: 'trigram', label: 'Émetteur', mode: 'company', inRef: true },
  { key: 'kind', label: 'Type', mode: 'list', inRef: true },
  { key: 'lot', label: 'Lot', mode: 'list', inRef: true },
  { key: 'level', label: 'Niveau', mode: 'list', inRef: true },
  { key: 'num', label: 'N° d’ordre', mode: 'num', inRef: true },
  { key: 'indice', label: 'Indice', mode: 'indice', inRef: false },
]
const BUILTIN_KEYS = new Set(BUILTIN_FIELDS.map((f) => f.key))
export const isBuiltinField = (key: string) => BUILTIN_KEYS.has(key)
/** Clé d'un champ ajouté (« c » + 2 à 15 lettres ou chiffres) */
const FIELD_KEY = /^c[a-z0-9]{2,15}$/
export const FIELD_MAX = 16
export const newFieldKey = () => `c${uid().replace(/[^a-z0-9]/g, '').slice(0, 8)}`

/** Liste de codes d'un champ « liste » */
export function fieldCodes(codes: CprdCodes, key: string): CprdCode[] {
  if (key === 'kind') return codes.types
  if (key === 'lot') return codes.lots
  if (key === 'level') return codes.levels
  return codes.fields.find((f) => f.key === key)?.codes ?? []
}
/** Champs ajoutés de type liste : une colonne chacun dans la grille */
export const extraListFields = (codes: CprdCodes) => codes.fields.filter((f) => f.mode === 'list' && !isBuiltinField(f.key))
export const EMPTY_CODES: CprdCodes = { types: [], lots: [], levels: [], fields: BUILTIN_FIELDS, format: null }

export interface RefFormat {
  /** Séparateur entre les morceaux */
  sep: '-' | '_' | '.'
  /** Chiffres du n° d'ordre (001 : 3) */
  digits: number
  /** Remplace un code non renseigné (niveau d'un document « tous niveaux »…) */
  joker: string
  /** N° d'ordre : par combinaison (PLA-R1-001, PLA-R2-001) ou à la suite pour toute la fiche */
  count: 'combo' | 'sheet'
}
export const DEFAULT_FORMAT: RefFormat = { sep: '-', digits: 3, joker: 'XX', count: 'combo' }

/** Options de numérotation relues (base, saisie), bornées ; null s'il n'y en a pas */
export function normalizeFormat(raw: unknown): RefFormat | null {
  if (!raw || typeof raw !== 'object') return null
  const o = raw as Record<string, unknown>
  const digits = Math.round(Number(o.digits))
  return {
    sep: o.sep === '_' || o.sep === '.' ? o.sep : '-',
    digits: digits >= 1 && digits <= 6 ? digits : 3,
    joker: codeText(o.joker, 4),
    count: o.count === 'sheet' ? 'sheet' : 'combo',
  }
}

/**
 * Champs relus : clés connues sans doublon, valeurs bornées, champs d'origine toujours présents (ajoutés hors N° s'ils manquent).
 * Sans liste de champs (codification d'avant), l'ordre vient des morceaux de l'ancien format (préfixe projet compris).
 */
export function normalizeFields(raw: unknown, oldFormat?: unknown): CodeField[] {
  const out: CodeField[] = []
  const seen = new Set<string>()
  const push = (f: CodeField) => {
    if (seen.has(f.key)) return
    seen.add(f.key)
    out.push(f)
  }
  if (Array.isArray(raw)) {
    for (const x of raw) {
      if (!x || typeof x !== 'object') continue
      const o = x as Record<string, unknown>
      const key = String(o.key ?? '')
      const builtin = BUILTIN_FIELDS.find((f) => f.key === key)
      if (!builtin && !FIELD_KEY.test(key)) continue
      if (!builtin && out.filter((f) => !isBuiltinField(f.key)).length >= FIELD_MAX) continue
      const label = String(o.label ?? '').replace(/\s+/g, ' ').trim().slice(0, 24) || builtin?.label || 'Champ'
      const mode: FieldMode = builtin ? builtin.mode : o.mode === 'list' ? 'list' : 'fixed'
      push({
        key,
        label,
        mode,
        ...(mode === 'fixed' ? { value: codeText(o.value, 16) } : {}),
        ...(mode === 'list' && !builtin ? { codes: codeList(o.codes) } : {}),
        inRef: mode === 'num' ? true : o.inRef !== false,
      })
    }
  } else if (oldFormat && typeof oldFormat === 'object') {
    // v1.64 : format.parts (prefix, trigram, kind, lot, level), n° d'ordre en dernier
    const o = oldFormat as Record<string, unknown>
    for (const part of Array.isArray(o.parts) ? o.parts : []) {
      if (part === 'prefix') push({ key: 'cprojet', label: 'Projet', mode: 'fixed', value: codeText(o.prefix, 16), inRef: true })
      const b = BUILTIN_FIELDS.find((f) => f.key === part && f.key !== 'num')
      if (b) push({ ...b, inRef: true })
    }
    push({ ...BUILTIN_FIELDS.find((f) => f.key === 'num')! })
    for (const b of BUILTIN_FIELDS) push({ ...b, inRef: false })
    return out
  }
  if (!out.length) return BUILTIN_FIELDS.map((f) => ({ ...f }))
  for (const b of BUILTIN_FIELDS) push({ ...b, inRef: b.key === 'num' })
  return out
}
const codeText = (v: unknown, max: number) =>
  String(v ?? '')
    .toUpperCase()
    .replace(/[^A-Z0-9._-]/g, '')
    .slice(0, max)
export const CODE_MAX = 200

const cleanCode = (c: unknown) =>
  String(c ?? '')
    .normalize('NFC')
    .replace(/\s+/g, '')
    .toUpperCase()
    .slice(0, 12)

/** Codes relus de la base : nettoyés, sans doublon */
export function normalizeCodes(raw: unknown): CprdCodes {
  const src = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  return {
    types: codeList(src.types),
    lots: codeList(src.lots),
    levels: codeList(src.levels),
    fields: normalizeFields(src.fields, src.format),
    format: normalizeFormat(src.format),
  }
}
function codeList(v: unknown): CprdCode[] {
  const seen = new Set<string>()
  const out: CprdCode[] = []
  for (const x of Array.isArray(v) ? v : []) {
    const o = (x && typeof x === 'object' ? x : { code: x }) as Record<string, unknown>
    const code = cleanCode(o.code)
    if (!code || seen.has(code)) continue
    seen.add(code)
    out.push({ code, label: String(o.label ?? '').replace(/\s+/g, ' ').trim().slice(0, 80) })
  }
  return out.slice(0, CODE_MAX)
}

/**
 * Codes saisis d'un coup : « PLA Plan, COFF Coffrage », « R0-R9 », « LOT04 à LOT08 », un par ligne…
 * Le premier mot est le code, la suite son libellé ; une plage se déroule (R0-R3 → R0 R1 R2 R3, LOT04-LOT06 → LOT04 LOT05 LOT06).
 */
export function parseCodes(text: string): CprdCode[] {
  const out: CprdCode[] = []
  for (const part of text.split(/[,;\n]+/)) {
    const t = part.trim()
    if (!t) continue
    const range = t.match(/^([A-Za-z]*)(\d+)\s*(?:-|à|a|→|\.\.)\s*([A-Za-z]*)(\d+)$/)
    if (range && (!range[3] || range[3].toUpperCase() === range[1].toUpperCase())) {
      const [from, to] = [Number(range[2]), Number(range[4])]
      if (to >= from && to - from <= 60) {
        const width = range[2].length > 1 && range[2].startsWith('0') ? range[2].length : 0
        for (let n = from; n <= to; n++) out.push({ code: cleanCode(range[1] + String(n).padStart(width, '0')), label: '' })
        continue
      }
    }
    const m = t.match(/^(\S+)\s*(?:[=:–—-]\s*|\s+)(.+)$/)
    out.push(m ? { code: cleanCode(m[1]), label: m[2].trim().slice(0, 80) } : { code: cleanCode(t), label: '' })
  }
  return out.filter((c) => c.code)
}

/** Ajoute des codes à une liste (un code déjà présent garde sa place, son libellé est complété) */
export function mergeCodes(list: CprdCode[], add: CprdCode[]): CprdCode[] {
  const out = [...list]
  for (const c of add) {
    const i = out.findIndex((x) => x.code === c.code)
    if (i < 0) out.push(c)
    else if (c.label && !out[i].label) out[i] = { ...out[i], label: c.label }
  }
  return out.slice(0, CODE_MAX)
}

/** Propositions pour démarrer une liste (gros œuvre) */
export const CODE_PRESETS: Record<CodeList, CprdCode[]> = {
  types: [
    { code: 'PLA', label: 'Plan' },
    { code: 'COFF', label: 'Coffrage' },
    { code: 'FER', label: 'Ferraillage' },
    { code: 'NDC', label: 'Note de calcul' },
    { code: 'RES', label: 'Réservations' },
    { code: 'DET', label: 'Carnet de détails' },
    { code: 'FT', label: 'Fiche technique' },
    { code: 'MET', label: 'Méthodologie' },
    { code: 'MAQ', label: 'Maquette' },
  ],
  lots: [],
  levels: [
    { code: 'SS1', label: 'Sous-sol 1' },
    { code: 'R0', label: 'Rez-de-chaussée' },
    { code: 'R1', label: '1er étage' },
    { code: 'R2', label: '2e étage' },
    { code: 'R3', label: '3e étage' },
    { code: 'TT', label: 'Toiture' },
    { code: 'TN', label: 'Tous niveaux' },
  ],
}

/** Lots du projet (Consultation) en codes : « Lot 08 » Étanchéité → LOT08 */
// ─── Lots du projet : une seule liste pour la Consultation et le CPRD ─────────────

/** Clé d'un lot pour rapprocher les écritures : « Lot 04 », « L04 », « LOT4 », « 04 » → « 4 » ; « L10A » → « 10A » ; « VRD » → « VRD » */
export function lotKey(code: string | null | undefined): string {
  return String(code ?? '')
    .replace(/^\s*lot\b\s*(?:n°|no\b|n\.)?\s*/i, '')
    .toUpperCase()
    .replace(/\s+/g, '')
    .replace(/^(?:LOT|L)(?:N°|NO|N\.?)?(?=\d)/, '')
    .replace(/^0+(?=\d)/, '')
}
/** Un numéro de lot plutôt qu'un nom : il a un chiffre, ou c'est un sigle de 4 lettres au plus (VRD, GO) */
export const isLotNumber = (v: string | null | undefined) => {
  const k = lotKey(v)
  return /\d/.test(k) || /^[A-Z]{1,4}$/.test(k)
}
/** Texte comparé sans accents ni ligatures : « electricite » trouve Électricité, « gros oeuvre » Gros œuvre */
export const foldText = (v: string) =>
  v
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/œ/gi, 'oe')
    .replace(/æ/gi, 'ae')
    .toLowerCase()
    .trim()
/** Entrée de la liste des lots qui correspond à ce numéro (même lot écrit autrement), ou undefined */
export const findLotCode = (list: CprdCode[], code: string | null | undefined) => {
  const k = lotKey(code)
  return k ? list.find((c) => lotKey(c.code) === k) : undefined
}

/**
 * Code d'un nouveau lot écrit comme ceux de la liste du projet (« Lot 24 » → L24 si la liste dit L04, LOT24 si elle dit LOT04) ;
 * LOT + 2 chiffres par défaut ; nettoyé tel quel s'il n'a pas de numéro (VRD).
 */
export function lotCodeLike(input: string, list: CprdCode[] = []): string {
  const m = lotKey(input).match(/^(\d+)(.*)$/)
  if (!m) return cleanCode(lotKey(input))
  const styles = new Map<string, number>()
  for (const c of list) {
    const x = c.code.match(/^([A-Z]*)(\d+)/)
    if (x) styles.set(`${x[1]}|${x[2].length}`, (styles.get(`${x[1]}|${x[2].length}`) ?? 0) + 1)
  }
  const [prefix, width] = ([...styles].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 'LOT|2').split('|')
  return cleanCode(`${prefix}${m[1].padStart(Number(width), '0')}${m[2]}`)
}

/**
 * Numéro de lot saisi, tel qu'il sera enregistré : l'entrée de la liste qui lui correspond (« 4 » → L04, avec son nom),
 * sinon écrit comme la liste s'il a un chiffre (« Lot 24 » → L24), sinon tel quel.
 */
export function settleLotCode(input: string, list: CprdCode[]): { code: string; entry?: CprdCode } {
  const v = input.trim()
  const entry = findLotCode(list, v)
  if (entry) return { code: entry.code, entry }
  return { code: /\d/.test(lotKey(v)) ? lotCodeLike(v, list) : v }
}

/** Lots des consultations en codes de la liste (écrits comme elle), sans ceux qu'elle a déjà */
export function lotCodes(lots: { code: string | null; name: string | null }[], list: CprdCode[] = []): CprdCode[] {
  const out: CprdCode[] = []
  for (const l of lots) {
    if (!isLotNumber(l.code) || findLotCode(list, l.code) || findLotCode(out, l.code)) continue
    out.push({ code: lotCodeLike(l.code ?? '', list), label: (l.name ?? '').trim().slice(0, 80) })
  }
  return out
}

/** Lot du projet : une entrée de la liste (code, libellé), reliée à la consultation du même numéro s'il y en a une */
export interface ProjectLot {
  code: string
  label: string
  /** Consultation (lot de la DPGF) du même numéro */
  lot_id: string | null
  lot_name: string | null
  /** Dans la liste des lots du projet (sinon : consultation pas encore rangée dans la liste) */
  listed: boolean
}
/** La liste des lots du projet, chaque entrée reliée à sa consultation, puis les consultations sans entrée dans la liste */
export function projectLots(list: CprdCode[], lots: { id: string; code: string | null; name: string | null }[]): ProjectLot[] {
  const used = new Set<string>()
  const out: ProjectLot[] = list.map((c) => {
    const l = lots.find((x) => !used.has(x.id) && lotKey(x.code) && lotKey(x.code) === lotKey(c.code))
    if (l) used.add(l.id)
    return { code: c.code, label: c.label || l?.name || '', lot_id: l?.id ?? null, lot_name: l?.name ?? null, listed: true }
  })
  for (const l of lots) if (!used.has(l.id)) out.push({ code: (l.code ?? '').trim(), label: (l.name ?? '').trim(), lot_id: l.id, lot_name: l.name, listed: false })
  return out
}
/** « L04 – Gros œuvre » */
export const projectLotText = (l: { code: string; label: string }) => [l.code, l.label].filter(Boolean).join(' – ')

export const CODE_LISTS: { key: CodeList; title: string; icon: string; hint: string; placeholder: string }[] = [
  { key: 'types', title: 'Types de document', icon: '📄', hint: 'Proposés dans la colonne Type', placeholder: 'PLA Plan, COFF Coffrage…' },
  { key: 'lots', title: 'Lots', icon: '🏗️', hint: 'Colonne Lot : le lot concerné par chaque document', placeholder: 'LOT04 Gros œuvre, ou LOT01-LOT12' },
  { key: 'levels', title: 'Niveaux', icon: '🪜', hint: 'Colonne Niveau : l’étage concerné par chaque document', placeholder: 'R0 Rez-de-chaussée, ou R1-R9' },
]

/** Documents qui portent ce code dans un champ « liste » (type, lot, niveau ou champ ajouté) */
export function codesUsage(rows: CprdRow[], field: string, code: string): number {
  const value = (r: CprdRow) => (field === 'kind' ? r.kind : field === 'lot' ? r.lot : field === 'level' ? r.level : r.extra?.[field]) ?? ''
  return rows.filter((r) => value(r).toUpperCase() === code).length
}

/** Codification avec une nouvelle liste de codes pour un champ « liste » */
export function withFieldCodes(codes: CprdCodes, key: string, list: CprdCode[]): CprdCodes {
  if (key === 'kind') return { ...codes, types: list }
  if (key === 'lot') return { ...codes, lots: list }
  if (key === 'level') return { ...codes, levels: list }
  return { ...codes, fields: codes.fields.map((f) => (f.key === key ? { ...f, codes: list } : f)) }
}

/** Champs courants d'une codification GED, proposés à l'ajout */
export const FIELD_PRESETS: { label: string; icon: string; mode: 'fixed' | 'list'; value?: string; codes?: CprdCode[] }[] = [
  { label: 'Projet', icon: '📁', mode: 'fixed' },
  { label: 'Phase', icon: '🔁', mode: 'fixed', value: 'EXE' },
  { label: 'État', icon: '📌', mode: 'fixed', value: 'NC' },
  { label: 'Bâtiment', icon: '🏬', mode: 'list', codes: [{ code: '001', label: '' }] },
  { label: 'Zone', icon: '🗺️', mode: 'list' },
]

/**
 * Code du lot de la fiche (« 11 – Plomberie » → LOT11), s'il figure dans la codification :
 * c'est le lot donné d'office aux documents ajoutés
 */
/** Code de la liste pour le lot d'une fiche : son lot choisi (lot_code), sinon rapproché de son nom (« 11 – Plomberie ») */
export function sheetLotCode(lotName: string | null | undefined, lots: CprdCode[], lotCode?: string | null): string {
  if (!lots.length) return ''
  const own = findLotCode(lots, lotCode)
  if (own) return own.code
  if (!lotName?.trim()) return ''
  const [code, ...rest] = lotName.split(' – ')
  const name = rest.join(' – ').trim().toLowerCase()
  return (
    findLotCode(lots, code.trim())?.code ??
    lots.find((c) => c.code === cleanCode(lotName))?.code ??
    lots.find((c) => c.label && (c.label.toLowerCase() === name || c.label.toLowerCase() === lotName.trim().toLowerCase()))?.code ??
    ''
  )
}

const FIELD_LABEL: [keyof CprdRow, string][] = [
  ['ref', 'N°'],
  ['title', 'désignation'],
  ['kind', 'type'],
  ['lot', 'lot'],
  ['level', 'niveau'],
  ['trigram', 'émetteur'],
  ['indice', 'indice'],
  ['planned', 'prévu le'],
  ['sent', 'diffusé le'],
  ['need', 'besoin chantier'],
  ['supply', 'appro'],
  ['note', 'observations'],
  ['link', 'lien'],
  ['visas', 'visa'],
  ['file', 'PDF'],
]

/**
 * Ce qui a changé de « avant » à « après », en clair, pour le message d'Annuler / Rétablir :
 * « PLB-003 · prévu le », « 2 lignes ajoutées », « ordre des lignes ». ids : les lignes touchées encore présentes.
 */
export function rowsChange(before: CprdRow[], after: CprdRow[]): { text: string; ids: string[] } {
  const b = new Map(before.map((r) => [r.id, r]))
  const a = new Set(after.map((r) => r.id))
  const docs = (rs: CprdRow[]) => rs.filter((r) => !isBlank(r))
  const added = docs(after.filter((r) => !b.has(r.id)))
  const removed = docs(before.filter((r) => !a.has(r.id)))
  const changed = after.filter((r) => b.has(r.id) && b.get(r.id) !== r && content(b.get(r.id)!) !== content(r))
  const name = (r: CprdRow) => r.ref.trim() || r.title.trim().slice(0, 40) || 'ligne sans titre'
  const plural = (n: number, word: string) => `${n} ligne${n > 1 ? 's' : ''} ${word}${n > 1 ? 's' : ''}`
  if (!added.length && !removed.length && changed.length === 1) {
    const p = b.get(changed[0].id)!
    const r = changed[0]
    const fields = FIELD_LABEL.filter(([k]) => JSON.stringify(p[k] ?? null) !== JSON.stringify(r[k] ?? null)).map(([, l]) => l)
    return { text: `${name(r)}${fields.length ? ` · ${fields.slice(0, 2).join(', ')}${fields.length > 2 ? '…' : ''}` : ''}`, ids: [r.id] }
  }
  const parts: string[] = []
  if (added.length === 1 && !removed.length && !changed.length) parts.push(`${name(added[0])} ajoutée`)
  else if (added.length) parts.push(plural(added.length, 'ajoutée'))
  if (removed.length === 1 && !added.length && !changed.length) parts.push(`${name(removed[0])} supprimée`)
  else if (removed.length) parts.push(plural(removed.length, 'supprimée'))
  if (changed.length) parts.push(plural(changed.length, 'modifiée'))
  if (!parts.length && before.map((r) => r.id).join() !== after.map((r) => r.id).join()) parts.push('ordre des lignes')
  return { text: parts.join(', '), ids: [...changed, ...added].map((r) => r.id) }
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
/** Document du CPRD : ni ligne vide, ni ligne de titre */
export const isDoc = (r: CprdRow) => !r.heading && !isBlank(r)

/** Nouvelle ligne de titre, vide : elle disparaît à l'enregistrement si rien n'y est tapé */
export const newHeading = (): CprdRow => ({ ...newRow(''), heading: true })

/** Une ligne peut devenir un titre tant qu'elle n'a ni diffusion, ni visa, ni PDF, ni indice lié */
export const canBeHeading = (r: CprdRow, rows: CprdRow[]) =>
  !r.heading && !r.sent && !Object.keys(r.visas).length && !r.file && !r.prev && !rows.some((x) => x.prev === r.id)

/** Ligne → titre : la désignation reste, les champs du document s'effacent */
export function toHeading(r: CprdRow): CprdRow {
  const { lot: _lot, level: _level, ref_auto: _auto, extra: _extra, num: _num, ...rest } = r
  return { ...rest, heading: true, ref: r.ref_auto ? '' : r.ref, kind: '', trigram: '', indice: '', planned: null, need: null, supply: null }
}

/** Titre → document (il reçoit un N° si la numérotation automatique est active) */
export function toDocument(r: CprdRow, trigram: string): CprdRow {
  const { heading: _h, ...rest } = r
  return { ...rest, trigram: r.trigram || trigram }
}

/** Sous un filtre : un titre ne reste affiché que si un document de sa section l'est aussi */
export function pruneHeadings(rows: CprdRow[], keep: (r: CprdRow) => boolean = () => false): CprdRow[] {
  return rows.filter((r, i) => {
    if (!r.heading || keep(r)) return true
    for (let j = i + 1; j < rows.length && !rows[j].heading; j++) if (!isBlank(rows[j])) return true
    return false
  })
}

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
        ...codeOf('lot', r.lot),
        ...codeOf('level', r.level),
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
        ...(r.ref_auto === true ? { ref_auto: true } : {}),
        ...(r.heading === true ? { heading: true } : {}),
        ...extraOf(r.extra),
        ...(numOf(r.num) ? { num: numOf(r.num) } : {}),
      }
    })
}

/** N° d'ordre imposé : chiffres seuls (6 au plus) */
export const numOf = (v: unknown) => String(v ?? '').replace(/\D/g, '').slice(0, 6)

/** Valeurs des champs ajoutés : clés de champ, codes courts ; absentes si vides */
function extraOf(v: unknown): Pick<CprdRow, 'extra'> {
  if (!v || typeof v !== 'object') return {}
  const out: Record<string, string> = {}
  for (const [k, x] of Object.entries(v as Record<string, unknown>).slice(0, FIELD_MAX * 2)) {
    const t = str(x, 24).trim()
    if (FIELD_KEY.test(k) && t) out[k] = t
  }
  return Object.keys(out).length ? { extra: out } : {}
}

/** Lot ou niveau : gardé seulement s'il est renseigné, pour ne pas alourdir les lignes sans codification */
function codeOf(key: 'lot' | 'level', v: unknown): Partial<Pick<CprdRow, 'lot' | 'level'>> {
  const code = str(v, 24).trim()
  return code ? { [key]: code } : {}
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
/** « Lot 11 – Plomberie » ; « L04 – Gros œuvre » ou « LOT04 – … » restent tels quels (pas de « Lot L04 ») */
export const lotText = (lotName: string) => (/^lot\b|^(?:lot|l)\s*(?:n°)?\s*\d/i.test(lotName.trim()) ? lotName.trim() : `Lot ${lotName.trim()}`)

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
  const docs = rows.filter((r) => isDoc(r) && !replaced.has(r.id))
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
    ...(old.lot ? { lot: old.lot } : {}),
    ...(old.level ? { level: old.level } : {}),
    ...(old.extra ? { extra: { ...old.extra } } : {}),
    ...(old.num ? { num: old.num } : {}),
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

// ─── Numérotation automatique : N° composé des champs de la codification, n° d'ordre compris ───

/** Valeur d'un champ pour une ligne : code renseigné, joker sinon (séparateur retiré, pour relire le N°) */
function fieldValue(r: CprdRow, f: CodeField, codes: CprdCodes, fmt: RefFormat): string {
  let raw = ''
  if (f.mode === 'fixed') raw = f.value ?? ''
  else if (f.key === 'trigram') raw = r.trigram
  else if (f.key === 'kind') {
    // Type saisi en toutes lettres (« Plan ») : son code s'il est dans la codification
    const text = r.kind.trim()
    raw = codes.types.find((c) => c.label && c.label.toLowerCase() === text.toLowerCase())?.code ?? text
  } else if (f.key === 'lot') raw = r.lot ?? ''
  else if (f.key === 'level') raw = r.level ?? ''
  else if (f.key === 'indice') raw = r.indice
  else raw = r.extra?.[f.key] ?? ''
  return codeText(raw, 16).split(fmt.sep).join('') || fmt.joker
}

/** Champs du N° enregistré : ceux du N°, sauf l'indice (ajouté seulement à l'affichage et à l'export) */
const storedParts = (codes: CprdCodes) => codes.fields.filter((f) => f.inRef && f.mode !== 'indice')

/** Morceaux du N° d'une ligne, dans l'ordre ; null à la place du n° d'ordre */
function refSegments(r: CprdRow, codes: CprdCodes): (string | null)[] {
  const fmt = codes.format
  if (!fmt) return []
  return storedParts(codes).map((f) => (f.mode === 'num' ? null : fieldValue(r, f, codes, fmt)))
}

/**
 * N° complet d'un document, indice compris quand le champ Indice est dans le N° : « …-001-B ».
 * L'indice se glisse à sa place dans un N° de la forme du format, sinon à la fin ; ind : sa position (-1 sans indice).
 */
export function fullRefParts(r: CprdRow, codes: CprdCodes): { segs: string[]; ind: number } | null {
  const fmt = codes.format
  const ref = r.ref.trim()
  if (!fmt || !ref) return null
  const parts = codes.fields.filter((f) => f.inRef)
  const at = parts.findIndex((f) => f.mode === 'indice')
  if (at < 0) return null
  const value = fieldValue(r, parts[at], codes, fmt)
  if (!value) return null
  const segs = ref.split(fmt.sep)
  const ind = segs.length === parts.length - 1 ? at : segs.length
  segs.splice(ind, 0, value)
  return { segs, ind }
}
/** N° complet (indice compris s'il est dans la codification), pour l'affichage et l'export */
export function fullRef(r: CprdRow, codes: CprdCodes): string {
  const p = fullRefParts(r, codes)
  return p ? p.segs.join(codes.format!.sep) : r.ref
}
const rootKey = (segs: (string | null)[], sep: string) => segs.map((x) => x ?? '#').join(sep)
const compose = (segs: (string | null)[], n: number, fmt: RefFormat) => segs.map((x) => x ?? String(n).padStart(fmt.digits, '0')).join(fmt.sep)

/** Racine du N° (tout sauf le n° d'ordre, marqué #) : « PLD-PLA-LOT11-R1-# » */
export function refRoot(r: CprdRow, codes: CprdCodes): string {
  return codes.format ? rootKey(refSegments(r, codes), codes.format.sep) : ''
}

/** Relit un N° composé : sa racine (n° d'ordre marqué #) et son n° d'ordre ; null s'il n'a pas la forme du format */
function parseRef(ref: string, codes: CprdCodes): { key: string; n: number } | null {
  const fmt = codes.format
  if (!fmt) return null
  const parts = storedParts(codes)
  const at = parts.findIndex((f) => f.mode === 'num')
  const segs = ref.trim().toUpperCase().split(fmt.sep)
  if (at < 0 || segs.length !== parts.length || !/^\d+$/.test(segs[at])) return null
  const n = Number(segs[at])
  segs[at] = '#'
  return { key: segs.join(fmt.sep), n }
}

/** N° d'ordre lu dans le N° d'une ligne (« 007 »), '' s'il n'a pas la forme du format */
export function refNumberText(ref: string, codes: CprdCodes): string {
  const p = codes.format ? parseRef(ref, codes) : null
  return p ? String(p.n).padStart(codes.format!.digits, '0') : ''
}

/** Exemple du N° pour les réglages : premiers codes de chaque liste */
export function refExample(codes: CprdCodes, trigram = 'EMT'): string {
  const fmt = codes.format
  if (!fmt) return ''
  const extra = Object.fromEntries(extraListFields(codes).map((f) => [f.key, f.codes?.[0]?.code ?? 'XX']))
  const r = { ...newRow(trigram), kind: codes.types[0]?.code ?? 'PLA', lot: codes.lots[0]?.code ?? 'LOT01', level: codes.levels[0]?.code ?? 'R0', indice: 'A', extra }
  return fullRef({ ...r, ref: compose(refSegments(r, codes), 1, fmt) }, codes)
}

/**
 * Pose les N° automatiques sur les lignes touchées (de « prev » à « next ») :
 * - une ligne avec une désignation et sans N° en reçoit un (racine + n° d'ordre suivant) ;
 * - un N° automatique suit le type, le lot, le niveau… tant que le document n'est ni diffusé ni réindicé ;
 * - un N° tapé à la main est gardé tel quel ; l'effacer en redonne un automatique.
 * Avec prev = [] : toutes les lignes sont revues (bouton « Numéroter ») ; all : les N° tapés hors format aussi,
 * tant que leur document n'est ni diffusé ni réindicé.
 */
export function autoRefs(prev: CprdRow[], next: CprdRow[], codes: CprdCodes, all = false): CprdRow[] {
  const fmt = codes.format
  if (!fmt || !codes.fields.some((f) => f.inRef && f.mode === 'num')) return next
  const before = new Map(prev.map((r) => [r.id, r]))
  const chained = new Set<string>()
  for (const r of next) if (r.prev) chained.add(r.id).add(r.prev)
  // N° d'ordre suivant, par racine (« combo ») ou pour toute la fiche (« sheet »), sans compter la ligne elle-même
  const key = (root: string) => (fmt.count === 'sheet' ? '*' : root)
  let out: CprdRow[] | null = null
  const nextFree = (k: string, id: string) => {
    let max = 0
    for (const x of out ?? next) {
      if (x.id === id) continue
      const p = parseRef(x.ref, codes)
      if (p && key(p.key) === k) max = Math.max(max, p.n)
    }
    // Un n° tapé ailleurs dans la fiche n'est pas repris par la numérotation automatique
    const typed = new Set((out ?? next).filter((x) => x.num && x.id !== id).map((x) => Number(x.num)))
    let n = max + 1
    while (typed.has(n)) n++
    return n
  }
  next.forEach((r, i) => {
    const p = before.get(r.id)
    if (p === r || !r.title.trim() || r.heading) return
    let row = r
    // N° d'ordre imposé (colonne Num) tapé ou effacé : le N° est recomposé, même tapé à la main ou diffusé
    const numChanged = !!p && (p.num ?? '') !== (r.num ?? '')
    if (!numChanged) {
      // N° retouché à la main : gardé (effacé : il redevient automatique)
      if (p && r.ref !== p.ref && r.ref.trim()) {
        if (r.ref_auto) row = { ...r, ref_auto: undefined }
        if (row !== r) (out ??= [...next])[i] = row
        return
      }
      if (row.ref.trim() && !row.ref_auto && !all) return
      if (row.ref.trim() && (row.sent || chained.has(row.id))) return
    }
    const segs = refSegments(row, codes)
    const root = rootKey(segs, fmt.sep)
    const cur = row.ref.trim() ? parseRef(row.ref, codes) : null
    const forced = row.num ? Number(row.num) : null
    let n: number
    if (forced !== null) {
      if (cur && cur.key === root && cur.n === forced && row.ref_auto) return
      n = forced
    } else {
      if (!numChanged && cur && cur.key === root) return
      // À la suite pour toute la fiche : le document garde son n° d'ordre, seule la racine change
      n = fmt.count === 'sheet' && cur && !numChanged ? cur.n : nextFree(key(root), row.id)
    }
    ;(out ??= [...next])[i] = { ...row, ref: compose(segs, n, fmt), ref_auto: true }
  })
  return out ?? next
}

/** N° en double parmi les documents en cours (anciens indices exclus) */
export function duplicateRefs(rows: CprdRow[], replaced: { has: (id: string) => boolean }): Set<string> {
  const seen = new Map<string, number>()
  for (const r of rows) if (isDoc(r) && !replaced.has(r.id) && r.ref.trim()) seen.set(r.ref.trim().toUpperCase(), (seen.get(r.ref.trim().toUpperCase()) ?? 0) + 1)
  return new Set([...seen].filter(([, n]) => n > 1).map(([ref]) => ref))
}

/** N° d'ordre d'un document (colonne Num) : imposé, sinon lu dans son N° ; null s'il n'en a pas */
export const orderNo = (r: CprdRow, codes: CprdCodes): number | null => {
  const t = r.num || refNumberText(r.ref, codes)
  return t ? Number(t) : null
}

/**
 * N° d'ordre pris par plusieurs documents de l'entreprise : id de chaque ligne concernée → les autres lignes.
 * Les anciens indices d'un même document ne comptent pas. Quand la numérotation automatique repart à 1 par type et niveau,
 * deux n° automatiques égaux sont voulus : il faut qu'un des deux soit tapé pour que ce soit un doublon.
 */
export function duplicateNums(rows: CprdRow[], replaced: { has: (id: string) => boolean }, codes: CprdCodes): Map<string, CprdRow[]> {
  const by = new Map<number, CprdRow[]>()
  for (const r of rows) {
    if (!isDoc(r) || replaced.has(r.id)) continue
    const n = orderNo(r, codes)
    if (n != null) by.set(n, [...(by.get(n) ?? []), r])
  }
  const out = new Map<string, CprdRow[]>()
  for (const list of by.values()) {
    for (const r of list) {
      const others = list.filter((x) => x !== r && (codes.format?.count === 'sheet' || r.num || x.num))
      if (others.length) out.set(r.id, others)
    }
  }
  return out
}

/** Premier n° libre après celui-ci : 201 pris jusqu'à 210 → 211 (on reste dans la série) */
export function freeNumAfter(n: number, rows: CprdRow[], codes: CprdCodes): number {
  const taken = new Set(rows.map((r) => orderNo(r, codes)))
  let x = n + 1
  while (taken.has(x)) x++
  return x
}

// ─── Contacts de l'entreprise : une fiche par personne (nom, fonction, e-mails reçus, droit sur le CPRD) ───

/** E-mails reçus : tout (relances, points…), l'essentiel (invitation, validation, à reprendre, refus de visa) ou rien */
export type NotifyLevel = 'all' | 'key' | 'none'
export interface CprdPerson {
  email: string
  first_name?: string
  last_name?: string
  phone?: string
  /** Fonction : chargé d'affaires, conducteur de travaux… */
  role?: string
  notify: NotifyLevel
  /** Droit sur le CPRD une fois connecté : modifier, ou lecture seule */
  access: 'edit' | 'read'
  /** Interlocuteur principal : en tête des destinataires */
  main?: boolean
}
export const PEOPLE_MAX = 10
export const PERSON_ROLES = ['Chargé d’affaires', 'Conducteur de travaux', 'Ingénieur études', 'Dessinateur / BE', 'Directeur', 'Assistant(e)']
export const NOTIFY_LEVELS: { value: NotifyLevel; icon: string; label: string; hint: string }[] = [
  { value: 'all', icon: '🔔', label: 'Tout', hint: 'Invitation, points, relances du lundi, validation, refus de visa' },
  { value: 'key', icon: '⚡', label: 'L’essentiel', hint: 'Invitation, validation, « à reprendre » et refus de visa ; pas de relances' },
  { value: 'none', icon: '🔕', label: 'Aucun', hint: 'Aucun e-mail (il garde son accès s’il est connecté)' },
]
const MAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/
export const isEmail = (v: string) => MAIL.test(v.trim()) && v.trim().length <= 200

/** Contacts relus : e-mails valides sans doublon, champs bornés, un seul interlocuteur principal ; sinon tirés des anciennes adresses */
export function normalizePeople(raw: unknown, fallback: string[] = []): CprdPerson[] {
  const src = Array.isArray(raw) && raw.length ? raw : fallback.map((email) => ({ email }))
  const seen = new Set<string>()
  const out: CprdPerson[] = []
  for (const x of src) {
    if (!x || typeof x !== 'object') continue
    const o = x as Record<string, unknown>
    const email = String(o.email ?? '').trim().toLowerCase()
    if (!isEmail(email) || seen.has(email)) continue
    seen.add(email)
    const text = (v: unknown, max: number) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max) || undefined
    out.push({
      email,
      first_name: text(o.first_name, 60),
      last_name: text(o.last_name, 60),
      phone: text(String(o.phone ?? '').replace(/[^0-9+ .()-]/g, ''), 30),
      role: text(o.role, 60),
      notify: o.notify === 'key' || o.notify === 'none' ? o.notify : 'all',
      access: o.access === 'read' ? 'read' : 'edit',
      ...(o.main === true && !out.some((p) => p.main) ? { main: true } : {}),
    })
  }
  return out.slice(0, PEOPLE_MAX)
}

/** Nom affiché d'un contact : « Pierre Chicois », sinon son e-mail */
export const personLabel = (p: CprdPerson) => [p.first_name, p.last_name].filter(Boolean).join(' ') || p.email

/** Prénom et nom devinés d'une adresse « pierre.chicois@… » (rien si l'adresse n'en dit pas assez) */
export function guessName(email: string): { first_name?: string; last_name?: string } {
  const local = email.split('@')[0] ?? ''
  const parts = local.split(/[._-]+/).filter((x) => /^[a-zà-ÿ]{2,}$/i.test(x))
  if (parts.length !== 2) return {}
  const cap = (x: string) => x.charAt(0).toUpperCase() + x.slice(1).toLowerCase()
  return { first_name: cap(parts[0]), last_name: cap(parts[1]) }
}

/** Saisie rapide : « Pierre Chicois <p.chicois@ideum.fr>, t.espeche@ideum.fr » → contacts (noms devinés si possible) */
export function parsePeople(text: string): CprdPerson[] {
  const out: CprdPerson[] = []
  for (const chunk of text.split(/[,;\n]+/)) {
    const m = chunk.match(/^\s*(.*?)\s*<\s*([^<>\s]+@[^<>\s]+)\s*>\s*$/)
    const email = (m ? m[2] : chunk).trim().toLowerCase()
    if (!isEmail(email)) continue
    const named = m?.[1]?.trim().split(/\s+/) ?? []
    const names = named.length >= 2 ? { first_name: named[0], last_name: named.slice(1).join(' ') } : guessName(email)
    out.push({ email, ...names, notify: 'all', access: 'edit' })
  }
  return out
}
