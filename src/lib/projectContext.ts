// Projet ouvert en ce moment, pour passer d'un outil à l'autre sans le rechoisir :
// Consultation (/p/:pid…) ⇄ CPRD du même projet (/cprd/p/:pid, /cprd/s/:sid).
// Le sélecteur ne fait jamais quitter le dossier : l'onglet actif ramène à la page du projet dans cet outil,
// l'autre onglet rouvre la dernière page vue dans l'autre outil (comme des onglets).
import { create } from 'zustand'

export interface ProjectContext {
  pid: string
  name: string
  /** Fiche CPRD ouverte (/cprd/s/:sid) qui appartient à ce projet */
  sid?: string
  /** FQR ouverte (/fqr/f/:fid) qui appartient à ce projet */
  fid?: string
  /** Le projet s'ouvre côté Consultation (propriétaire) */
  consult: boolean
  /** Le projet s'ouvre côté CPRD (propriétaire ou équipe CPRD) */
  cprd: boolean
}

type Last = Record<string, { consult?: string; cprd?: string; fqr?: string }>

export const useProjectContext = create<{ ctx: ProjectContext | null; last: Last; set: (ctx: ProjectContext | null) => void; remember: (pid: string, tool: 'consult' | 'cprd' | 'fqr', path: string) => void }>((set) => ({
  ctx: null,
  last: {},
  set: (ctx) => set({ ctx }),
  remember: (pid, tool, path) => set((s) => (s.last[pid]?.[tool] === path ? s : { last: { ...s.last, [pid]: { ...s.last[pid], [tool]: path } } })),
}))

/** Où l'on est par rapport au projet du contexte */
export function placeOf(pathname: string, ctx: ProjectContext | null): 'consult' | 'cprd' | 'fqr' | null {
  if (!ctx) return null
  if (pathname === `/p/${ctx.pid}` || pathname.startsWith(`/p/${ctx.pid}/`)) return 'consult'
  if (pathname === `/cprd/p/${ctx.pid}` || (!!ctx.sid && pathname === `/cprd/s/${ctx.sid}`)) return 'cprd'
  if (pathname === `/fqr/p/${ctx.pid}` || (!!ctx.fid && pathname === `/fqr/f/${ctx.fid}`)) return 'fqr'
  return null
}

/** Liens du sélecteur pour la page affichée (null : accueil de l'outil) */
export function crossLink(pathname: string, ctx: ProjectContext | null, last: Last = {}): { consult: string | null; cprd: string | null; fqr: string | null } {
  const at = placeOf(pathname, ctx)
  if (!ctx || !at) return { consult: null, cprd: null, fqr: null }
  const home = { consult: `/p/${ctx.pid}`, cprd: `/cprd/p/${ctx.pid}`, fqr: `/fqr/p/${ctx.pid}` }
  const seen = last[ctx.pid] ?? {}
  // L'onglet actif ramène à la page du projet dans cet outil ; les autres rouvrent la dernière page vue
  const link = (tool: 'consult' | 'cprd' | 'fqr', allowed: boolean) => (at === tool ? home[tool] : allowed ? (seen[tool] ?? home[tool]) : null)
  return { consult: link('consult', ctx.consult), cprd: link('cprd', ctx.cprd), fqr: link('fqr', ctx.cprd) }
}
