// Fichiers d'une offre : devis et notices techniques, plusieurs de chaque
import type { FileRow } from './files'
import type { Consultation, Offer, OfferFile, OfferFileKind } from './types'
import { companyKey } from './calc'

export const OFFER_FILE_MAX = 25 * 1024 * 1024
export const OFFER_FILES_MAX = 40
export const OFFER_FILE_ACCEPT = '.pdf,.jpg,.jpeg,.png,.webp,.gif,.heic,.doc,.docx,.xls,.xlsx'

const MIMES: Record<string, string> = {
  pdf: 'application/pdf',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  gif: 'image/gif',
  heic: 'image/heic',
  heif: 'image/heif',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
}
export const extOf = (name: string) => (/\.([a-z0-9]{2,5})$/i.exec(name)?.[1] ?? '').toLowerCase()
/** Type du fichier d'après son extension (certains navigateurs n'en donnent pas) ; null : format refusé */
export const offerMime = (name: string): string | null => MIMES[extOf(name)] ?? null

/** Pourquoi un fichier est refusé, ou null */
export function refusal(f: Pick<File, 'name' | 'size'>): string | null {
  if (!offerMime(f.name)) return `« ${f.name} » : format refusé (PDF, image, Word ou Excel).`
  if (f.size > OFFER_FILE_MAX) return `« ${f.name} » dépasse 25 Mo.`
  if (!f.size) return `« ${f.name} » est vide.`
  return null
}

/** Tous les fichiers de l'offre. L'ancienne notice unique (tech_note) y figure ; reçue par e-mail, c'est le devis. */
export function filesOf(o: Pick<Offer, 'files' | 'techNote' | 'message'>): OfferFile[] {
  const list = o.files ?? []
  const old = o.techNote
  if (!old || list.some((f) => f.path === old.path)) return list
  const kind: OfferFileKind = /^Offre reçue par e-mail/.test(o.message ?? '') ? 'devis' : 'notice'
  return [{ ...old, kind }, ...list]
}
export const filesOfKind = (o: Pick<Offer, 'files' | 'techNote' | 'message'>, kind: OfferFileKind) => filesOf(o).filter((f) => f.kind === kind)

/** Champs de l'offre à enregistrer pour cette liste : la première notice PDF reste dans tech_note (e-mail de copie) */
export function filesPatch(list: OfferFile[]): Pick<Offer, 'files' | 'techNote'> {
  const n = list.find((f) => f.kind === 'notice' && extOf(f.path) === 'pdf')
  return { files: list, techNote: n ? { path: n.path, name: n.name, size: n.size, at: n.at } : null }
}

/** Le chemin doit désigner le dossier de cette entreprise sur ce lot : une offre ne peut pas pointer le fichier d'une autre */
export function trustedPath(c: Pick<Consultation, 'id' | 'offers'>, offer: Offer, path: string): boolean {
  const [lot, folder] = path.split('/')
  if (lot !== c.id) return false
  return folder === 'manual' || c.offers.some((o) => !!o.companyId && o.companyId === folder && companyKey(o.company) === companyKey(offer.company))
}

/** Pour la visionneuse commune */
export const viewerRow = (f: { path: string; name: string; size: number; mime?: string; at?: string }): FileRow => ({
  id: f.path,
  project_id: '',
  lot_id: null,
  path: f.path,
  name: f.name,
  folder: '',
  size: f.size,
  mime: f.mime ?? offerMime(f.name) ?? '',
  created_at: f.at ?? '',
})
