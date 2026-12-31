// Suivi avancé du CPRD : répartition des documents par état, et des visas d'un intervenant.
// Une seule règle par chiffre, partagée par les camemberts, les listes et l'export.
import { addDays, currentVisa, docState, isDoc, versionIndex, type CprdRow, type CprdSheet } from './cprd'

/** Un visa attendu depuis plus de 3 semaines est à relancer (même seuil que le suivi simple) */
export const OLD_DAYS = 21

export interface StatDoc {
  id: string
  sheet: CprdSheet
  row: CprdRow
}
/** Où en est un document : visé par tous, refusé, en visa, en retard de diffusion, ou à diffuser */
export type DocSlice = 'ok' | 'review' | 'refused' | 'late' | 'todo'
/** Où en est le visa d'un intervenant ; soon : document pas encore diffusé, il n'a rien à viser */
export type VisaSlice = 'VSO' | 'VAO' | 'REF' | 'wait' | 'old' | 'soon'
export type Slice = DocSlice | VisaSlice

const day = (iso: string) => Date.parse(`${iso.slice(0, 10)}T12:00:00Z`)
export const daysBetween = (a: string, b: string) => Math.round((day(b) - day(a)) / 86_400_000)

/** Documents en cours (un ancien indice ne compte plus) */
export function statDocs(sheets: CprdSheet[]): StatDoc[] {
  return sheets.flatMap((sheet) => {
    const old = versionIndex(sheet.rows).next
    return sheet.rows.filter((r) => isDoc(r) && !old.has(r.id)).map((row) => ({ id: `${sheet.id}:${row.id}`, sheet, row }))
  })
}

/** Toutes les lignes, anciens indices compris : pour le délai moyen (un refus sur l'indice A reste un visa rendu) */
export const allRowsOf = (sheets: CprdSheet[]): StatDoc[] => sheets.flatMap((sheet) => sheet.rows.filter(isDoc).map((row) => ({ id: `${sheet.id}:${row.id}`, sheet, row })))

/** Autres viseurs qui ont déjà refusé ce document : inutile de réclamer un visa, l'indice suivant est attendu */
export const refusedBy = (d: StatDoc, except: string) => d.sheet.parties.filter((p) => p.key !== except && currentVisa(d.row, p.key) === 'REF').map((p) => p.key)
export const inCircuit = (d: StatDoc, key: string) => d.sheet.parties.some((p) => p.key === key)
/** Un visa au moins a-t-il été saisi ? Sinon un « 0 % » accuserait à tort */
export const anyVisa = (docs: StatDoc[]) => docs.some((d) => d.sheet.parties.some((p) => !['', 'SO'].includes(currentVisa(d.row, p.key))))
/** Pourcentage entier qui n'annonce 0 ou 100 que si c'est exact */
export const pct = (n: number, t: number) => (!t || !n ? 0 : n === t ? 100 : Math.min(99, Math.max(1, Math.round((n / t) * 100))))

/** Un CPRD pas encore validé n'engage pas ses dates : ses documents restent « à diffuser », pas « en retard » */
export function docSlice(d: StatDoc, today: string): DocSlice {
  const { state } = docState(d.row, d.sheet.parties, today)
  return state === 'late' && d.sheet.status !== 'validated' ? 'todo' : state
}

/** null : ce document ne concerne pas cet intervenant (sans objet, ou absent du circuit) */
export function visaSlice(d: StatDoc, key: string, today: string): VisaSlice | null {
  if (!d.sheet.parties.some((p) => p.key === key)) return null
  const v = currentVisa(d.row, key)
  if (v === 'SO') return null
  if (!d.row.sent) return 'soon'
  if (v) return v
  return daysBetween(d.row.sent, today) > OLD_DAYS ? 'old' : 'wait'
}

/** Jours entre la diffusion et le visa, s'il est rendu et daté */
export function visaDays(d: StatDoc, key: string): number | null {
  const v = d.row.visas[key]
  const cur = currentVisa(d.row, key)
  if (!cur || cur === 'SO' || !v?.d || !d.row.sent) return null
  return Math.max(0, daysBetween(d.row.sent, v.d))
}

export interface VisaStats {
  n: Record<VisaSlice, number>
  /** Documents diffusés qui attendent ou ont reçu son visa */
  asked: number
  /** Visas rendus, refus compris */
  given: number
  /** Délai moyen des visas datés, et leur nombre */
  avg: number | null
  dated: number
  /** Plus longue attente en cours, en jours */
  longest: number
  /** Parmi les visas en attente : documents déjà refusés par un autre viseur */
  moot: number
}
/** history : lignes sur lesquelles se calcule le délai moyen (anciens indices compris) */
export function visaStats(docs: StatDoc[], key: string, today: string, history: StatDoc[] = docs): VisaStats {
  const n: Record<VisaSlice, number> = { VSO: 0, VAO: 0, REF: 0, wait: 0, old: 0, soon: 0 }
  let sum = 0
  let dated = 0
  let longest = 0
  let moot = 0
  for (const d of docs) {
    const s = visaSlice(d, key, today)
    if (!s) continue
    n[s]++
    if (s === 'wait' || s === 'old') {
      longest = Math.max(longest, daysBetween(d.row.sent!, today))
      if (refusedBy(d, key).length) moot++
    }
  }
  for (const d of history) {
    const t = visaDays(d, key)
    if (t != null) (sum += t), dated++
  }
  const given = n.VSO + n.VAO + n.REF
  return { n, given, asked: given + n.wait + n.old, avg: dated ? Math.round(sum / dated) : null, dated, longest, moot }
}

export interface DocStats {
  n: Record<DocSlice, number>
  total: number
  sent: number
}
export function docStats(docs: StatDoc[], today: string): DocStats {
  const n: Record<DocSlice, number> = { ok: 0, review: 0, refused: 0, late: 0, todo: 0 }
  for (const d of docs) n[docSlice(d, today)]++
  return { n, total: docs.length, sent: docs.filter((d) => d.row.sent).length }
}

/** Intervenants du circuit de visa, tous CPRD confondus, dans l'ordre du premier qui les cite */
export function partiesOf(sheets: CprdSheet[]): { key: string; label: string }[] {
  const by = new Map<string, string>()
  for (const s of sheets) for (const p of s.parties) if (!by.has(p.key)) by.set(p.key, p.label)
  return [...by].map(([key, label]) => ({ key, label }))
}

/** Documents attendus dans les 7 jours */
export const dueSoon = (docs: StatDoc[], today: string) => docs.filter((d) => !d.row.sent && d.row.planned && d.row.planned >= today && d.row.planned <= addDays(today, 7))

// ─── Tableau à coller dans Excel ────────────────────────────────────────────
export type Cell = string | number | { date: string } | null
export interface Grid {
  head: string[]
  rows: Cell[][]
}
const frDate = (iso: string) => iso.slice(0, 10).split('-').reverse().join('/')
const plain = (c: Cell) => (c == null ? '' : typeof c === 'object' ? frDate(c.date) : String(c).replace(/[\t\r\n]+/g, ' ').trim())
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

/** Texte tabulé : une désignation qui commence par = + - @ ne doit pas devenir une formule */
export const gridText = (g: Grid) => [g.head, ...g.rows].map((r) => r.map((c) => (typeof c === 'string' && /^[=+\-@]/.test(plain(c)) ? ` ${plain(c)}` : plain(c as Cell))).join('\t')).join('\n')
/** Même tableau en HTML : Excel garde les « 001 » en texte et reconnaît les dates */
export const gridHtml = (g: Grid) =>
  `<meta charset="utf-8"><table border="1"><tr>${g.head.map((h) => `<th style="background:#1b2a3a;color:#ffffff;text-align:left">${esc(h)}</th>`).join('')}</tr>${g.rows
    .map((r) => `<tr>${r.map((c) => `<td${typeof c === 'string' ? ` style="mso-number-format:'\\@'"` : c && typeof c === 'object' ? ` style="mso-number-format:'dd\\/mm\\/yyyy'"` : ''}>${esc(plain(c))}</td>`).join('')}</tr>`)
    .join('')}</table>`

export async function copyGrid(g: Grid): Promise<void> {
  const text = gridText(g)
  try {
    await navigator.clipboard.write([new ClipboardItem({ 'text/plain': new Blob([text], { type: 'text/plain' }), 'text/html': new Blob([gridHtml(g)], { type: 'text/html' }) })])
  } catch {
    await navigator.clipboard.writeText(text)
  }
}
