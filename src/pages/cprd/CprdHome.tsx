// Accueil du CPRD : les projets où l'on reçoit les CPRD des entreprises, et les CPRD à remplir
import { useEffect, useMemo, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { ChevronRight, FolderKanban, Plus } from 'lucide-react'
import { api, errorMessage } from '../../data'
import { useAuth } from '../../data/auth'
import type { ProjectListItem } from '../../data/backend'
import { fmtShort, kpis, type CprdProjectInfo, type CprdSheet, lotText } from '../../lib/cprd'
import { Button, Dialog, ErrorBox, Field, Loading, Spinner, cx } from '../../components/ui'
import { DocBar, StatusChip, sumKpis } from './parts'

export default function CprdHome() {
  const { profile, mode } = useAuth()
  const nav = useNavigate()
  const [sheets, setSheets] = useState<CprdSheet[] | null>(null)
  const [projects, setProjects] = useState<ProjectListItem[]>([])
  const [teams, setTeams] = useState<CprdProjectInfo[]>([])
  const [error, setError] = useState<string | null>(null)
  const [starting, setStarting] = useState(false)

  const load = () => {
    api.listCprd().then(setSheets, (e) => setError(errorMessage(e)))
    api.listProjects().then(setProjects, () => {})
    api.listCprdProjects().then(setTeams, () => {})
  }
  useEffect(load, [])

  const mine = useMemo(() => projects.filter((p) => p.project.owner_id === profile?.id && !p.project.is_example), [projects, profile?.id])
  // Projets où l'on fait partie de l'équipe CPRD (créateur, administrateur ou collaborateur), avec leurs feuilles
  const owned = useMemo(() => {
    const by = new Map<string, { id: string; name: string; sheets: CprdSheet[]; role?: 'admin' | 'member' }>()
    for (const t of teams) by.set(t.id, { id: t.id, name: t.name, sheets: [], role: t.role })
    for (const s of sheets ?? []) {
      if (s.role !== 'owner') continue
      const e = by.get(s.project_id) ?? { id: s.project_id, name: s.project_name, sheets: [] }
      e.sheets.push(s)
      by.set(s.project_id, e)
    }
    return [...by.values()]
  }, [sheets, teams])
  const todo = (sheets ?? []).filter((s) => s.role === 'company')

  if (error) return <ErrorBox message={error} onRetry={load} />
  if (!sheets) return <Loading label="Chargement du CPRD" />

  const nothing = !owned.length && !todo.length
  return (
    <div className="mx-auto flex max-w-[960px] flex-col gap-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <h1 className="font-title text-[1.75rem] leading-none font-bold sm:text-[2rem]">CPRD</h1>
          <p className="mt-1.5 max-w-[64ch] text-[0.875rem] text-ink-2">
            Calendrier prévisionnel de remise des documents : chaque entreprise liste ses documents et leur date de diffusion, puis suit les visas jusqu’au feu vert.
          </p>
        </div>
        {!nothing && (mode === 'buyer' || owned.length > 0 || mine.length > 0) && (
          <Button variant="primary" icon={<Plus size={16} />} onClick={() => setStarting(true)}>
            Démarrer un CPRD
          </Button>
        )}
      </div>

      {nothing && (
        <div className="panel grid gap-3 p-4 sm:grid-cols-2 sm:p-5">
          <div className="flex flex-col gap-2">
            <p className="font-semibold">Vous êtes l’entreprise générale</p>
            <p className="text-[0.875rem] text-ink-2">Choisissez un projet, ajoutez vos sous-traitants et envoyez-leur leur lien : chacun remplit son calendrier.</p>
            <Button variant="primary" size="sm" className="self-start" icon={<Plus size={15} />} onClick={() => setStarting(true)}>
              Démarrer un CPRD
            </Button>
          </div>
          <div className="flex flex-col gap-2 border-line-2 sm:border-l sm:pl-4">
            <p className="font-semibold">Vous êtes une entreprise</p>
            <p className="text-[0.875rem] text-ink-2">Ouvrez le lien reçu de l’entreprise générale : votre CPRD apparaîtra ici, prêt à remplir.</p>
          </div>
        </div>
      )}

      {owned.length > 0 && (
        <section className="flex flex-col gap-2" aria-labelledby="cprd-owned">
          <h2 id="cprd-owned" className="text-[0.8125rem] font-semibold text-ink-3">
            Mes projets
          </h2>
          <ul className="flex flex-col gap-1.5">
            {owned.map((p) => {
              const k = sumKpis(p.sheets.map((s) => ({ ...kpis(s.rows, s.parties, s.visa_weeks), ...(s.status === 'validated' ? {} : { late: 0 }) })))
              const waiting = p.sheets.filter((s) => s.status === 'proposed').length
              return (
                <li key={p.id}>
                  <Link to={`/cprd/p/${p.id}`} className="panel flex items-center gap-3 px-3 py-2.5 hover:border-line">
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-semibold">{p.name}</span>
                      <span className="block truncate text-[0.7812rem] text-ink-3">
                        {p.role === 'member' ? '👤 ' : ''}{p.sheets.length} entreprise{p.sheets.length > 1 ? 's' : ''}, {k.total} document{k.total > 1 ? 's' : ''}, {k.ok} visé{k.ok > 1 ? 's' : ''}
                        {k.next ? `, prochaine diffusion le ${fmtShort(k.next)}` : ''}
                      </span>
                      <DocBar k={k} className="mt-1.5 max-w-[320px]" />
                    </span>
                    {waiting > 0 && <span className="shrink-0 rounded-full bg-warn-soft px-2 py-0.5 text-[0.75rem] font-semibold text-warn">{waiting} à valider</span>}
                    {k.late > 0 && <span className="shrink-0 rounded-full bg-bad-soft px-2 py-0.5 text-[0.75rem] font-semibold text-bad">{k.late} doc{k.late > 1 ? 's' : ''} en retard</span>}
                    <ChevronRight size={16} className="shrink-0 text-ink-3" />
                  </Link>
                </li>
              )
            })}
          </ul>
        </section>
      )}

      {todo.length > 0 && (
        <section className="flex flex-col gap-2" aria-labelledby="cprd-todo">
          <h2 id="cprd-todo" className="text-[0.8125rem] font-semibold text-ink-3">
            Mes CPRD à remplir
          </h2>
          <ul className="flex flex-col gap-1.5">
            {todo.map((s) => {
              const k = kpis(s.rows, s.parties, s.visa_weeks)
              return (
                <li key={s.id}>
                  <Link to={`/cprd/s/${s.id}`} className="panel flex items-center gap-3 px-3 py-2.5 hover:border-line">
                    <span className="grid size-8 shrink-0 place-items-center rounded-full bg-paper text-ink-2">
                      <FolderKanban size={16} />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-semibold">{s.project_name}</span>
                      <span className="block truncate text-[0.7812rem] text-ink-3">
                        {s.company_name}
                        {s.lot_name ? `, ${lotText(s.lot_name).replace(/^Lot/, 'lot')}` : ''} : {k.total} document{k.total > 1 ? 's' : ''}, {k.sent} diffusé{k.sent > 1 ? 's' : ''}
                      </span>
                    </span>
                    {k.late > 0 && <span className="shrink-0 rounded-full bg-bad-soft px-2 py-0.5 text-[0.75rem] font-semibold text-bad">{k.late} en retard</span>}
                    <StatusChip status={s.status} />
                    <ChevronRight size={16} className="shrink-0 text-ink-3" />
                  </Link>
                </li>
              )
            })}
          </ul>
        </section>
      )}

      <StartDialog open={starting} onClose={() => setStarting(false)} projects={mine} onStart={(pid) => nav(`/cprd/p/${pid}`)} />
    </div>
  )
}

/** Choix du projet : un projet existant, ou un nouveau projet créé ici */
function StartDialog({ open, onClose, projects, onStart }: { open: boolean; onClose: () => void; projects: ProjectListItem[]; onStart: (pid: string) => void }) {
  const [pid, setPid] = useState('')
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const creating = pid === 'new' || !projects.length

  const submit = async () => {
    setBusy(true)
    setError(null)
    try {
      if (creating) {
        const p = await api.createProject({ name: name.trim(), reference: '', description: '' })
        onStart(p.id)
      } else onStart(pid)
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Démarrer un CPRD"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Annuler
          </Button>
          <Button variant="primary" disabled={busy || (creating ? !name.trim() : !pid)} icon={busy ? <Spinner /> : undefined} onClick={submit}>
            Continuer
          </Button>
        </>
      }
    >
      <div className="grid gap-3">
        {projects.length > 0 && (
          <Field label="Projet" htmlFor="cprd-project">
            <select id="cprd-project" className={cx('field py-1.5')} value={pid} onChange={(e) => setPid(e.target.value)}>
              <option value="">Choisir un projet…</option>
              {projects.map((p) => (
                <option key={p.project.id} value={p.project.id}>
                  {p.project.name}
                </option>
              ))}
              <option value="new">Nouveau projet…</option>
            </select>
          </Field>
        )}
        {creating && (
          <Field label="Nom du nouveau projet" htmlFor="cprd-name">
            <input id="cprd-name" className="field py-1.5" value={name} onChange={(e) => setName(e.target.value)} placeholder="Ex. Résidence Les Tilleuls" autoFocus />
          </Field>
        )}
        <p className="text-[0.8125rem] text-ink-2">Ensuite, ajoutez vos sous-traitants : chacun reçoit un lien pour remplir son propre calendrier.</p>
        {error && <p className="text-[0.875rem] text-bad">{error}</p>}
      </div>
    </Dialog>
  )
}
