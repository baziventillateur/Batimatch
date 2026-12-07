/** Pièces du dossier de consultation : communes au projet (lot_id null) ou propres à un lot */
export interface FileRow {
  id: string
  project_id: string
  lot_id: string | null
  /** Chemin dans le stockage privé */
  path: string
  name: string
  /** Sous-dossier d'origine (« Plans/RDC »), vide à la racine */
  folder: string
  size: number
  mime: string
  created_at: string
  /** Où le fichier est rangé : stockage Supabase, ou Cloudflare R2 pour les gros dossiers */
  storage?: 'supabase' | 'r2'
}

export type FileKind = 'pdf' | 'word' | 'excel' | 'image' | 'text' | 'other'

const ext = (name: string) => name.toLowerCase().split('.').pop() ?? ''

export function kindOf(f: Pick<FileRow, 'name' | 'mime'>): FileKind {
  const e = ext(f.name)
  if (e === 'pdf' || f.mime === 'application/pdf') return 'pdf'
  if (e === 'docx') return 'word'
  if (e === 'xlsx' || e === 'xlsm') return 'excel'
  if (['png', 'jpg', 'jpeg', 'webp', 'gif', 'svg', 'bmp'].includes(e)) return 'image'
  if (['txt', 'csv', 'md', 'json', 'xml'].includes(e)) return 'text'
  return 'other'
}

/** Les formats que la visionneuse sait ouvrir (les anciens .doc et .xls se téléchargent) */
export const viewable = (f: Pick<FileRow, 'name' | 'mime'>) => kindOf(f) !== 'other'

export function fmtSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} o`
  if (bytes < 1024 ** 2) return `${Math.round(bytes / 1024)} Ko`
  if (bytes < 1024 ** 3) return `${(bytes / 1024 ** 2).toFixed(bytes < 10 * 1024 ** 2 ? 1 : 0).replace('.', ',')} Mo`
  return `${(bytes / 1024 ** 3).toFixed(1).replace('.', ',')} Go`
}

/** Nom sûr pour une clé de stockage (le nom affiché reste l'original) */
export const storageName = (name: string) =>
  name
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-zA-Z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 120) || 'fichier'

/** Taille maximale d'un fichier : 5 Go avec R2 (le stockage Supabase refuse au-delà de sa propre limite) */
export const MAX_FILE = 5 * 1024 * 1024 * 1024
