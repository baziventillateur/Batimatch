// Vue d'ensemble par projet (accueil) : consultations, CPRD et FQR réunis, avec ce qui demande une action.
import { create } from 'zustand'
import { api } from '../data'
import type { FqrProjectInfo, ProjectListItem } from '../data/backend'
import { kpis, type CprdKpis, type CprdProjectInfo, type CprdSheet } from './cprd'
import { daysUntil } from './format'
import { fqrKpis, fqrToChase, type FqrItem, type FqrKpis } from './fqr'

export interface CprdOverview extends CprdKpis {
  companies: number
  /** CPRD proposés par une entreprise : à valider par l'équipe */
  toValidate: number
}
export interface ProjectOverview {
  id: string
  name: string
  reference: string
  example: boolean
  /** Projet à soi (consultation ouverte) ; null : membre de l'équipe seulement */
  item: ProjectListItem | null
  lots: number
  offers: number
  /** Jours avant la prochaine remise d'offres */
  nextDue: number | null
  cprd: CprdOverview | null
  fqr: (FqrKpis & { soon: number }) | null
  /** Simple collaborateur : le CPRD ne montre que ses entreprises */
  mineOnly: boolean
  /** Les FQR existent pour ce projet (pas pour le projet exemple) */
  hasFqr: boolean
  /** Points à traiter : retards, refus, validations, réponses à clôturer */
  actions: number
}

/** Projets de démonstration : rangés à part, hors des totaux */
const isExample = (p: ProjectListItem['project']) => !!p.is_example || (/^exemple\b/i.test(p.name) && /^d[ée]mo$/i.test(p.reference ?? ''))

export function buildOverview(d: { items: ProjectListItem[]; sheets: CprdSheet[]; cprdProjects: CprdProjectInfo[]; fqrProjects: FqrProjectInfo[]; fqr: FqrItem[] }, today: string): ProjectOverview[] {
  const names = new Map<string, string>()
  for (const p of [...d.cprdProjects, ...d.fqrProjects]) names.set(p.id, p.name)
  for (const s of d.sheets) if (s.role === 'owner') names.set(s.project_id, s.project_name)
  for (const it of d.items) names.set(it.project.id, it.project.name)
  const out = [...names].map(([id, name]): ProjectOverview => {
    const item = d.items.find((x) => x.project.id === id) ?? null
    const due = (item?.lots ?? []).map((l) => daysUntil(l.due_date)).filter((n): n is number => n != null && n >= 0)
    const sheets = d.sheets.filter((s) => s.project_id === id && s.role === 'owner')
    let cprd: CprdOverview | null = null
    if (sheets.length) {
      const k: CprdOverview = { total: 0, sent: 0, ok: 0, review: 0, refused: 0, late: 0, beyond: 0, progress: 0, next: null, companies: sheets.length, toValidate: 0 }
      for (const s of sheets) {
        const x = kpis(s.rows, s.parties, s.visa_weeks, today)
        for (const key of ['total', 'sent', 'ok', 'review', 'refused', 'beyond'] as const) k[key] += x[key]
        // Un calendrier pas encore validé n'engage pas : ses dates passées ne sont pas des retards (même règle que la page du projet)
        if (s.status === 'validated') k.late += x.late
        if (x.next && (!k.next || x.next < k.next)) k.next = x.next
        if (s.status === 'proposed') k.toValidate++
      }
      k.progress = k.total ? k.ok / k.total : 0
      cprd = k
    }
    const mine = d.fqr.filter((f) => f.project_id === id && f.role === 'manager')
    const fk = fqrKpis(mine, today)
    const fqr = fk.total ? { ...fk, soon: fqrToChase(mine, today, 7).length - fk.late } : null
    return {
      id,
      name,
      reference: item?.project.reference ?? '',
      example: !!item && isExample(item.project),
      item,
      lots: item?.lots.length ?? 0,
      offers: item?.offers.filter((o) => o.status === 'submitted').length ?? 0,
      nextDue: due.length ? Math.min(...due) : null,
      cprd,
      fqr,
      mineOnly: d.cprdProjects.find((p) => p.id === id)?.role === 'member',
      hasFqr: !item?.project.is_example,
      actions: (cprd ? cprd.late + cprd.refused + cprd.toValidate : 0) + (fqr ? fqr.late + fqr.answered : 0),
    }
  })
  // Ceux qui demandent une action d'abord, puis les projets actifs ; l'ordre d'origine sinon
  return out.sort((a, b) => Number(a.example) - Number(b.example) || b.actions - a.actions || Number(!!(b.cprd || b.fqr)) - Number(!!(a.cprd || a.fqr)))
}

/** Projets que l'on pilote (à soi ou en équipe) : pour le sélecteur de l'en-tête */
export interface MyProject {
  id: string
  name: string
  reference: string
  example: boolean
  consult: boolean
  fqr: boolean
}
export const useMyProjects = create<{ uid: string | null; list: MyProject[] | null; set: (uid: string, list: MyProject[]) => void; load: (userId: string) => Promise<void> }>((set, get) => ({
  uid: null,
  list: null,
  set: (uid, list) => set({ uid, list }),
  load: async (userId) => {
    // Autre compte : on n'affiche jamais les projets du précédent
    if (get().uid !== userId) set({ uid: userId, list: null })
    const [items, cprd, fqr] = await Promise.all([api.listProjects(), api.listCprdProjects().catch(() => []), api.fqrProjects().catch(() => [])])
    if (get().uid !== userId) return
    set({
      list: toMyProjects(
        items.filter((x) => x.project.owner_id === userId),
        cprd,
        fqr,
      ),
    })
  },
}))
export function toMyProjects(items: ProjectListItem[], cprd: { id: string; name: string }[], fqr: { id: string; name: string }[]): MyProject[] {
  const own: MyProject[] = items.map((x) => ({
    id: x.project.id,
    name: x.project.name,
    reference: x.project.reference ?? '',
    example: isExample(x.project),
    consult: true,
    fqr: !x.project.is_example,
  }))
  const team = [...new Map([...cprd, ...fqr].map((p) => [p.id, p])).values()]
    .filter((p) => !own.some((o) => o.id === p.id))
    .map((p) => ({ id: p.id, name: p.name, reference: '', example: false, consult: false, fqr: fqr.some((f) => f.id === p.id) }))
  return [...own, ...team].sort((a, b) => Number(a.example) - Number(b.example))
}
