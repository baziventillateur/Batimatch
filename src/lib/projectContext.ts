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
  /** Le projet s'ouvre côté Consultation (propriétaire) */
  consult: boolean
  /** Le projet s'ouvre côté CPRD (propriétaire ou équipe CPRD) */
  cprd: boolean
}

type Last = Record<string, { consult?: string; cprd?: string }>

export const useProjectContext = create<{ ctx: ProjectContext | null; last: Last; set: (ctx: ProjectContext | null) => void; remember: (pid: string, tool: 'consult' | 'cprd', path: string) => void }>((set) => ({
  ctx: null,
  last: {},
  set: (ctx) => set({ ctx }),
  remember: (pid, tool, path) => set((s) => (s.last[pid]?.[tool] === path ? s : { last: { ...s.last, [pid]: { ...s.last[pid], [tool]: path } } })),
}))

/** Où l'on est par rapport au projet du contexte */
export function placeOf(pathname: string, ctx: ProjectContext | null): 'consult' | 'cprd' | null {
  if (!ctx) return null
  if (pathname === `/p/${ctx.pid}` || pathname.startsWith(`/p/${ctx.pid}/`)) return 'consult'
  if (pathname === `/cprd/p/${ctx.pid}` || (!!ctx.sid && pathname === `/cprd/s/${ctx.sid}`)) return 'cprd'
  return null
}

/** Liens du sélecteur pour la page affichée (null : accueil de l'outil) */
export function crossLink(pathname: string, ctx: ProjectContext | null, last: Last = {}): { consult: string | null; cprd: string | null } {
  const at = placeOf(pathname, ctx)
  if (!ctx || !at) return { consult: null, cprd: null }
  const home = { consult: `/p/${ctx.pid}`, cprd: `/cprd/p/${ctx.pid}` }
  const seen = last[ctx.pid] ?? {}
  return at === 'consult'
    ? { consult: home.consult, cprd: ctx.cprd ? (seen.cprd ?? home.cprd) : null }
    : { cprd: home.cprd, consult: ctx.consult ? (seen.consult ?? home.consult) : null }
}
