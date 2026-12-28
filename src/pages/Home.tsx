import { useCallback, useEffect, useMemo, useState } from 'react'
import { todayIso, type CprdProjectInfo, type CprdSheet } from '../lib/cprd'
import { myFqrState, type FqrItem } from '../lib/fqr'
import { buildOverview, toMyProjects, useMyProjects } from '../lib/overview'
import { ProjectsOverview } from './ProjectsOverview'
import { Link, useNavigate } from 'react-router-dom'
import { ArrowRight, Inbox, KeyRound, Map as MapIcon, MoreHorizontal, Plus, Search, Sparkles, Trash2 } from 'lucide-react'
import { api, errorMessage } from '../data'
import { pendingCode, useAuth } from '../data/auth'
import type { FqrProjectInfo, ProjectListItem } from '../data/backend'
import { daysUntil, fmtDate } from '../lib/format'
import { Button, CompanyLogo, Dialog, EmptyState, ErrorBox, Field, Loading, Menu, MenuItem, Spinner, cx } from '../components/ui'
import AddressField, { type GeoAddress } from '../components/AddressField'
import { notice } from '../components/confirm'

export interface ProjectInitial {
  id: string
  name: string
  reference: string
  description: string
  address?: string
  lat?: number | null
  lng?: number | null
}

export default function Home() {
  const { profile, mode } = useAuth()
  const [items, setItems] = useState<ProjectListItem[] | null>(null)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    setError(null)
    try {
      setItems(await api.listProjects())
    } catch (e) {
      setError(errorMessage(e))
    }
  }, [])
  useEffect(() => {
    load()
  }, [load])

  if (!profile) return null
  // Chaque mode a ses projets : ceux que je pilote, ou ceux où je suis consulté
  const mine = items && items.filter((it) => (it.project.owner_id === profile.id) === (mode === 'buyer'))
  return mode === 'buyer' ? <BuyerHome items={mine} error={error} reload={load} /> : <CompanyHome items={mine} error={error} reload={load} />
}

// ————————————————————————— Acheteur —————————————————————————

function BuyerHome({ items, error, reload }: { items: ProjectListItem[] | null; error: string | null; reload: () => void }) {
  const nav = useNavigate()
  const [creating, setCreating] = useState(false)
  const [seeding, setSeeding] = useState(false)
  // Mails d'offres qui attendent une réponse (questions, expéditeur à confirmer, échec)
  const [todo, setTodo] = useState(0)
  useEffect(() => {
    api.listInbox().then((xs) => setTodo(xs.filter((x) => x.status === 'questions' || x.status === 'sender' || x.status === 'error').length), () => {})
  }, [])

  // CPRD et FQR de tous les projets : les indicateurs s'ajoutent aux cartes dès qu'ils arrivent
  const [tools, setTools] = useState<{ sheets: CprdSheet[]; cprdProjects: CprdProjectInfo[]; fqrProjects: FqrProjectInfo[]; fqr: FqrItem[] } | null>(null)
  const [partial, setPartial] = useState(false)
  const { userId } = useAuth()
  const setMine = useMyProjects((x) => x.set)
  const loadTools = useCallback(async () => {
    let failed = false
    const safe = <T,>(p: Promise<T[]>) =>
      p.catch(() => {
        failed = true
        return [] as T[]
      })
    const [sheets, cprdProjects, fqrProjects, fqr] = await Promise.all([safe(api.listCprd()), safe(api.listCprdProjects()), safe(api.fqrProjects()), safe(api.listFqr())])
    setPartial(failed)
    setTools({ sheets, cprdProjects, fqrProjects, fqr })
  }, [])
  useEffect(() => void loadTools(), [loadTools])
  const today = todayIso()
  const overview = useMemo(() => (items && tools ? buildOverview({ items, ...tools }, today) : null), [items, tools, today])
  useEffect(() => {
    if (userId && items && tools && !partial) setMine(userId, toMyProjects(items, tools.cprdProjects, tools.fqrProjects))
  }, [userId, items, tools, partial, setMine])
  // Ce que d'autres attendent de moi, hors de mes projets
  const toAnswer = (tools?.fqr ?? []).filter((f) => f.role === 'recipient' && !f.replaced_by && ['todo', 'late'].includes(myFqrState(f, today)))
  const received = (tools?.fqr ?? []).some((f) => f.role === 'recipient')
  const toFill = (tools?.sheets ?? []).filter((x) => x.role === 'company')

  const demo = async () => {
    setSeeding(true)
    try {
      nav(`/p/${await api.openExampleProject()}`)
    } catch (e) {
      notice(errorMessage(e))
    } finally {
      setSeeding(false)
    }
  }

  return (
    <div className="flex min-w-0 flex-col gap-3.5 sm:gap-6">
      <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-2.5">
        <div className="min-w-0">
          <h1 className="font-title text-[1.75rem] leading-none font-bold sm:text-[2.5rem]">Mes projets</h1>
          <p className="mt-2 hidden text-[0.9375rem] text-ink-2 sm:block">Choisissez un projet : consultation, CPRD et FQR y sont réunis.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="ghost" icon={<Inbox size={16} />} onClick={() => nav('/offres-recues')} aria-label={todo ? `Offres reçues par e-mail, ${todo} à traiter` : 'Offres reçues par e-mail'}>
            Offres reçues
            {todo > 0 && <span className="num grid h-[1.125rem] min-w-[1.125rem] place-items-center rounded-full bg-warn px-1 text-[0.6875rem] leading-none font-bold text-white">{todo}</span>}
          </Button>
          <Button variant="primary" icon={<Plus size={18} />} onClick={() => setCreating(true)}>
            Nouveau projet
          </Button>
          <Menu label="Plus d’actions" icon={seeding ? <Spinner /> : <MoreHorizontal size={18} />}>
            {(close) => (
              <>
                <MenuItem icon={<Sparkles />} onClick={() => (close(), void demo())}>
                  Projet exemple
                </MenuItem>
                <MenuItem icon={<Trash2 />} onClick={() => (close(), nav('/corbeille'))}>
                  Corbeille
                </MenuItem>
              </>
            )}
          </Menu>
        </div>
      </div>

      {error && <ErrorBox message={error} onRetry={reload} />}
      {(!items || !overview) && !error && <Loading label="Chargement de vos projets" />}
      {partial && <ErrorBox message="Certains indicateurs n’ont pas pu être chargés : les chiffres affichés sont incomplets." onRetry={() => void loadTools()} />}
      {(toAnswer.length > 0 || toFill.length > 0 || received) && (
        <div className="flex flex-wrap gap-2 text-[0.8438rem]">
          {received && (
            <Link to="/fqr" className="inline-flex items-center gap-1.5 rounded-md border border-line-2 bg-sheet px-2.5 py-1.5 font-semibold hover:border-plan">
              💬 {toAnswer.length ? `${toAnswer.length} FQR à répondre` : 'FQR reçues'} <ArrowRight size={13} aria-hidden />
            </Link>
          )}
          {toFill.length > 0 && (
            <Link to="/cprd" className="inline-flex items-center gap-1.5 rounded-md border border-line-2 bg-sheet px-2.5 py-1.5 font-semibold hover:border-plan">
              🗓️ {toFill.length} CPRD à remplir pour un autre chantier <ArrowRight size={13} aria-hidden />
            </Link>
          )}
        </div>
      )}
      {items && overview && overview.length === 0 && (
        <div className="grid gap-5 lg:grid-cols-[1.1fr_1fr]">
          <div className="panel flex flex-col gap-6 p-6 sm:p-8">
            <h2 className="font-title text-[1.75rem] leading-tight font-semibold">Lancer une consultation en trois temps</h2>
            <ol className="grid gap-4">
              {[
                ['Créez le projet et ses lots', 'Pour chaque lot : la DPGF (collée depuis Excel) et la date de rendu.'],
                ['Partagez le code du projet', 'Les entreprises créent leur compte, saisissent le code et répondent en ligne.'],
                ['Comparez et décidez', 'Podium, critères notés, commentaires internes et synthèse à présenter.'],
              ].map(([t, d], i) => (
                <li key={t} className="grid grid-cols-[2.25rem_1fr] gap-3">
                  <span className="num flex size-9 items-center justify-center rounded-full border border-ink/70 text-[1.0625rem] font-semibold">{i + 1}</span>
                  <div>
                    <p className="font-semibold">{t}</p>
                    <p className="text-ink-2">{d}</p>
                  </div>
                </li>
              ))}
            </ol>
            <div className="flex flex-wrap gap-2">
              <Button variant="primary" icon={<Plus size={18} />} onClick={() => setCreating(true)}>
                Créer mon premier projet
              </Button>
              <Button icon={seeding ? <Spinner /> : <Sparkles size={16} />} disabled={seeding} onClick={demo}>
                Explorer le projet exemple
              </Button>
            </div>
          </div>
          <div className="panel hidden flex-col justify-center gap-3 p-8 text-ink-2 sm:flex">
            <p className="text-[0.875rem] text-ink-3">Ce que voient les entreprises</p>
            <div className="rounded-md border border-line p-4">
              <p className="text-[0.8125rem] text-ink-3">Code du projet</p>
              <p className="num text-[2.125rem] font-semibold tracking-[0.2em] text-ink">K7M4QX</p>
            </div>
            <p className="text-[0.875rem]">Elles ne voient ni votre budget, ni les offres concurrentes, ni vos notes.</p>
          </div>
        </div>
      )}
      {overview && overview.length > 0 && <ProjectsOverview list={overview} partial={partial} />}

      <ProjectForm
        open={creating}
        onClose={() => setCreating(false)}
        onCreated={(id) => {
          setCreating(false)
          nav(`/p/${id}`)
        }}
      />
    </div>
  )
}

export function ProjectForm({
  open,
  onClose,
  onCreated,
  initial,
  onSaved,
}: {
  open: boolean
  onClose: () => void
  onCreated?: (id: string) => void
  initial?: ProjectInitial
  onSaved?: () => void
}) {
  return (
    <Dialog open={open} onClose={onClose} title={initial ? 'Modifier le projet' : 'Nouveau projet'}>
      {open && <ProjectFormBody onClose={onClose} onCreated={onCreated} initial={initial} onSaved={onSaved} />}
    </Dialog>
  )
}

function ProjectFormBody({
  onClose,
  onCreated,
  initial,
  onSaved,
}: {
  onClose: () => void
  onCreated?: (id: string) => void
  initial?: ProjectInitial
  onSaved?: () => void
}) {
  const [geo, setGeo] = useState<GeoAddress>({ address: initial?.address ?? '', lat: initial?.lat ?? null, lng: initial?.lng ?? null })
  const [f, setF] = useState({ name: initial?.name ?? '', reference: initial?.reference ?? '', description: initial?.description ?? '' })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  return (
    <form
      className="grid gap-4"
      onSubmit={async (e) => {
        e.preventDefault()
        setBusy(true)
        setError(null)
        try {
          if (initial) {
            await api.updateProject(initial.id, { name: f.name.trim(), reference: f.reference.trim(), description: f.description, address: geo.address.trim(), lat: geo.lat, lng: geo.lng })
            onSaved?.()
          } else {
            const p = await api.createProject({ name: f.name.trim(), reference: f.reference.trim(), description: f.description, address: geo.address.trim(), lat: geo.lat, lng: geo.lng })
            onCreated?.(p.id)
          }
        } catch (err) {
          setError(errorMessage(err))
        } finally {
          setBusy(false)
        }
      }}
    >
      <Field label="Nom du projet" htmlFor="pr-name">
        <input id="pr-name" className="field" required autoFocus placeholder="Ex. Logements Paris 17e" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
      </Field>
      <Field label="Référence de l’affaire" htmlFor="pr-ref">
        <input id="pr-ref" className="field" placeholder="Ex. 24-017" value={f.reference} onChange={(e) => setF({ ...f, reference: e.target.value })} />
      </Field>
      <Field label="Adresse du chantier" htmlFor="pr-addr" hint="Choisissez une suggestion : le chantier apparaîtra sur la carte des entreprises.">
        <AddressField id="pr-addr" value={geo} onChange={setGeo} placeholder="Ex. 8 avenue de Paris, 95300 Pontoise" />
      </Field>
      <Field label="Présentation pour les entreprises" htmlFor="pr-desc" hint="Planning, contacts, accès au chantier… visible des entreprises.">
        <textarea id="pr-desc" rows={3} className="field resize-y" value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} />
      </Field>
      {error && <p className="text-[0.875rem] text-bad">{error}</p>}
      <div className="flex justify-end gap-2">
        <Button variant="ghost" onClick={onClose}>
          Annuler
        </Button>
        <Button type="submit" variant="primary" disabled={busy || !f.name.trim()}>
          {busy && <Spinner />} {initial ? 'Enregistrer' : 'Créer le projet'}
        </Button>
      </div>
    </form>
  )
}

// ————————————————————————— Entreprise —————————————————————————

function CompanyHome({ items, error, reload }: { items: ProjectListItem[] | null; error: string | null; reload: () => void }) {
  const nav = useNavigate()
  const { userId } = useAuth()
  const [autoJoin, setAutoJoin] = useState(() => pendingCode.get())
  const [q, setQ] = useState('')
  const fold = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
  const shown = items?.filter((it) => !q.trim() || fold(`${it.project.name} ${it.project.reference} ${it.owner?.company_name ?? ''} ${it.lots.map((l) => l.name).join(' ')}`).includes(fold(q.trim())))

  // Arrivée par un lien d'invitation : on rejoint le projet automatiquement
  useEffect(() => {
    if (!autoJoin) return
    let alive = true
    api
      .joinProject(autoJoin)
      .then((pid) => alive && nav(`/p/${pid}`))
      .catch(() => {})
      .finally(() => {
        pendingCode.clear()
        if (alive) setAutoJoin(null)
      })
    return () => {
      alive = false
    }
  }, [autoJoin, nav])

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <h1 className="font-title text-[2.125rem] leading-none font-bold sm:text-[2.5rem]">Mes consultations</h1>
          <p className="mt-2 text-ink-2">Les projets sur lesquels vous êtes invité à remettre une offre.</p>
        </div>
        <Link to="/carte" className="map-cta">
          <span className="map-cta-radar" aria-hidden />
          <MapIcon size={17} /> Carte des chantiers
        </Link>
      </div>
      <JoinCodeBox onJoined={(pid) => nav(`/p/${pid}`)} />
      {error && <ErrorBox message={error} onRetry={reload} />}
      {(!items || autoJoin) && !error && <Loading />}
      {items && !autoJoin && items.length === 0 && (
        <EmptyState title="Aucun projet pour l’instant">Saisissez ci-dessus le code transmis par l’acheteur pour accéder à ses demandes d’offre.</EmptyState>
      )}
      {items && !autoJoin && items.length > 0 && (
        <label className="relative block">
          <Search size={16} className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-ink-3" />
          <input className="field h-10 w-full pl-9" type="search" placeholder="Rechercher un projet, un acheteur, un lot" aria-label="Rechercher" value={q} onChange={(e) => setQ(e.target.value)} />
        </label>
      )}
      {shown && items && items.length > 0 && shown.length === 0 && <p className="text-ink-2">Aucun projet ne correspond à « {q.trim()} ».</p>}
      {shown && shown.length > 0 && (
        <ul className="grid gap-3 md:grid-cols-2">
          {shown.map((it) => {
            const mine = it.offers.filter((o) => o.company_id === userId)
            const sent = mine.filter((o) => o.status === 'submitted').length
            const open = it.lots.filter((l) => (daysUntil(l.due_date) ?? 0) >= 0)
            return (
              <li key={it.project.id}>
                <Link to={`/p/${it.project.id}`} className="panel group flex h-full flex-col gap-2.5 p-4 hover:border-ink-3">
                  <div className="flex items-center gap-3">
                    <CompanyLogo name={it.owner?.company_name || it.project.name} url={it.owner?.logo_url ?? null} size={40} />
                    <div className="min-w-0">
                      <h3 className="truncate text-[1.125rem] leading-tight font-semibold">{it.project.name}</h3>
                      <p className="truncate text-[0.8438rem] text-ink-2">
                        {it.owner?.company_name?.trim() || 'Acheteur'}
                        {it.project.reference && <span className="text-ink-3">, réf. {it.project.reference}</span>}
                      </p>
                    </div>
                  </div>
                  <p className="text-[0.875rem] text-ink-2">
                    <span className="num font-semibold text-ink">{it.lots.length}</span> lot{it.lots.length > 1 ? 's' : ''},{' '}
                    <span className="num font-semibold text-ink">{sent}</span> offre{sent > 1 ? 's' : ''} envoyée{sent > 1 ? 's' : ''}
                    {open.length > 0 && (
                      <>
                        , prochaine remise le <span className="num font-medium">{fmtDate([...open].sort((a, b) => (a.due_date ?? '').localeCompare(b.due_date ?? ''))[0].due_date)}</span>
                      </>
                    )}
                  </p>
                  <span className="mt-auto inline-flex items-center gap-1 text-[0.875rem] font-medium text-plan">
                    Voir les lots <ArrowRight size={15} className="transition-transform group-hover:translate-x-0.5" />
                  </span>
                </Link>
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}

export function JoinCodeBox({ onJoined, initial = '' }: { onJoined: (pid: string) => void; initial?: string }) {
  const [code, setCode] = useState(initial.toUpperCase())
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [shakeKey, setShakeKey] = useState(0)
  const clean = code.replace(/[^A-Za-z0-9]/g, '').toUpperCase().slice(0, 6)
  return (
    <form
      className="panel grid gap-4 p-5 md:grid-cols-[1fr_auto] md:items-center"
      onSubmit={async (e) => {
        e.preventDefault()
        setBusy(true)
        setError(null)
        try {
          onJoined(await api.joinProject(clean))
        } catch (err) {
          setError(errorMessage(err))
          setShakeKey((k) => k + 1)
        } finally {
          setBusy(false)
        }
      }}
    >
      <div className="flex flex-col gap-1">
        <label htmlFor="join-code" className="flex items-center gap-2 text-[1.0625rem] font-semibold">
          <KeyRound size={18} className="text-plan" /> Rejoindre un projet
        </label>
        <p className="text-[0.875rem] text-ink-2">Saisissez le code de 6 caractères transmis par l’acheteur.</p>
        {error && (
          <p className="text-[0.875rem] text-bad" role="alert">
            {error}
          </p>
        )}
      </div>
      <div className="flex gap-2">
        <div key={shakeKey} className={cx('w-full md:w-[260px]', shakeKey > 0 && 'anim-shake')}>
          <input
            id="join-code"
            className="field num h-14 text-center text-[1.75rem] font-semibold tracking-[0.4em] uppercase"
            placeholder="······"
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
            value={clean}
            onChange={(e) => setCode(e.target.value)}
          />
        </div>
        <Button type="submit" variant="primary" className="h-14 px-5" disabled={busy || clean.length < 6}>
          {busy ? <Spinner /> : <ArrowRight size={18} />} Accéder
        </Button>
      </div>
    </form>
  )
}
