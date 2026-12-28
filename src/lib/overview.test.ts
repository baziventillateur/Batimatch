import { describe, expect, it, vi } from 'vitest'
vi.mock('../data', () => ({ api: {} }))
import { buildOverview, toMyProjects } from './overview'
import { newRow, type CprdSheet } from './cprd'
import type { ProjectListItem } from '../data/backend'

const today = '2026-12-28'
const item = (id: string, x: object = {}) => ({ project: { id, name: id, reference: '', access_code: 'A', ...x }, lots: [], offers: [] }) as unknown as ProjectListItem
const sheet = (pid: string, status: string, rows: object[]) =>
  ({ id: `${pid}-${status}`, project_id: pid, project_name: pid, role: 'owner', status, parties: [], visa_weeks: 6, rows }) as unknown as CprdSheet
const doc = (id: string, x: object = {}) => ({ ...newRow('Plan de coffrage'), id, planned: '2026-01-05', ...x })
const base = { items: [] as ProjectListItem[], sheets: [] as CprdSheet[], cprdProjects: [], fqrProjects: [], fqr: [] }

describe('vue d’ensemble des projets', () => {
  it('ne compte pas en retard un calendrier pas encore validé', () => {
    const run = (status: string) => buildOverview({ ...base, items: [item('p')], sheets: [sheet('p', status, [doc('r1')])] }, today)[0]
    const ok = run('validated')
    expect(ok.cprd!.total).toBe(1)
    expect(ok.cprd!.late).toBe(1)
    expect(ok.actions).toBe(1)
    const proposed = run('proposed')
    expect(proposed.cprd!.late).toBe(0)
    expect(proposed.cprd!.toValidate).toBe(1)
    expect(proposed.actions).toBe(1)
  })
  it('range les exemples en dernier, sans FQR, et signale le simple collaborateur', () => {
    const o = buildOverview({ ...base, items: [item('ex', { is_example: true }), item('p')], cprdProjects: [{ id: 'eq', name: 'Équipe', role: 'member' }] as never }, today)
    expect(o.map((x) => x.id)).toEqual(['eq', 'p', 'ex'])
    expect(o[0]).toMatchObject({ mineOnly: true, item: null, cprd: null })
    expect(o[2]).toMatchObject({ example: true, hasFqr: false })
  })
  it('un projet à soi garde sa consultation, un projet d’équipe non', () => {
    const l = toMyProjects(
      [item('p')],
      [
        { id: 'p', name: 'p' },
        { id: 'e', name: 'e' },
      ],
      [{ id: 'e', name: 'e' }],
    )
    expect(l).toMatchObject([
      { id: 'p', consult: true, fqr: true },
      { id: 'e', consult: false, fqr: true },
    ])
  })
})
