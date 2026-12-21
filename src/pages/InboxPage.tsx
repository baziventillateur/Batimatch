// Offres reçues par e-mail : l'acheteur transfère à son adresse d'import le mail d'une entreprise,
// l'IA lit le devis, retrouve le projet et le lot, puis crée l'offre ou pose ses questions ici.
import { lazy, Suspense, useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { Check, ChevronDown, ChevronLeft, Copy, Download, Eye, FileText, Inbox, MailWarning, Plus, RotateCcw, Sparkles, Trash2, X } from 'lucide-react'
import { api, errorMessage } from '../data'
import { useAuth } from '../data/auth'
import type { ProjectListItem } from '../data/backend'
import type { InboxAddress, InboxAnswers, InboxFile, InboxItemRow, InboxStatus } from '../data/rows'
import { fmtEur2 } from '../lib/format'
import { fmtSize, viewable, type FileRow } from '../lib/files'
import { Button, EmptyState, ErrorBox, Field, IconButton, Loading, Spinner, cx } from '../components/ui'
import { ask, notice } from '../components/confirm'
import { LotPicker, dpgfFromQuote, type LotChoice } from './LotPicker'

// La visionneuse (PDF, Word, Excel) n'est chargée qu'à l'ouverture d'une pièce jointe
const FileViewer = lazy(() => import('../components/FileViewer'))

/** « Lot 01 – VRD » plutôt que « Lot 01 – VRD Lot VRD » quand le code dit déjà le nom */
const lotLabel = (code: string | null, name: string | null) => {
  const k = (x: string) => x.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/^lot\s+/, '').trim()
  const c = (code ?? '').trim()
  const n = (name ?? '').trim()
  return (c && n && k(c).includes(k(n)) ? c : [c, n].filter(Boolean).join(' ')) || 'Lot'
}

const WORKING: InboxStatus[] = ['queued', 'reading', 'to_price', 'pricing']
const TODO: InboxStatus[] = ['questions', 'sender', 'error']
const FIRST = 5

/** Messages des échecs de lecture (codes posés par la fonction) */
const FAILURES: Record<string, string> = {
  ai_paywall: 'Vos 2 essais gratuits de l’IA sont utilisés : passez à Batimatch Pro pour importer les offres par e-mail.',
  ai_quota: 'Limite d’imports par IA atteinte pour aujourd’hui : relancez demain.',
  ai_too_big: 'Les pièces jointes sont trop volumineuses pour être lues en une fois.',
  ai_timeout: 'La lecture a pris trop de temps : relancez, ou transférez le devis seul.',
  ai_busy: 'Le service d’IA était très sollicité : relancez dans une minute.',
  ai_failed: 'La lecture a échoué : relancez.',
  ai_not_configured: 'L’IA n’est pas activée sur Batimatch.',
  inbox_key: 'La réception des mails n’est pas encore branchée (clé Resend).',
  inbox_not_configured: 'La réception des mails n’est pas encore branchée.',
  inbox_empty_dpgf: 'Le DPGF de ce lot est vide : ajoutez ses lignes, puis relancez.',
  inbox_lot_missing: 'Le lot choisi n’existe plus.',
  project_locked: 'Le projet est verrouillé : déverrouillez-le, puis relancez.',
}

const ago = (iso: string) => {
  const min = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000))
  if (min < 1) return 'à l’instant'
  if (min < 60) return `il y a ${min} min`
  if (min < 60 * 24) return `il y a ${Math.round(min / 60)} h`
  return new Date(iso).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' })
}

const companyOf = (it: InboxItemRow) => it.answers?.company || it.reading?.entreprise?.nom || it.original?.name || it.original?.email || it.from_name || it.from_email || 'Mail reçu'

function StatusChip({ it }: { it: InboxItemRow }) {
  const blocking = it.questions.filter((q) => !q.info).length
  const [label, tone]: [ReactNode, string] =
    it.status === 'sender' ? ['Expéditeur à confirmer', 'bg-warn-soft text-warn']
    : it.status === 'queued' || it.status === 'reading' ? [<><Spinner className="size-3" /> Lecture du mail</>, 'bg-plan-soft text-plan']
    : it.status === 'to_price' || it.status === 'pricing' ? [<><Spinner className="size-3" /> Lecture des prix</>, 'bg-plan-soft text-plan']
    : it.status === 'questions' ? [blocking ? `${blocking} question${blocking > 1 ? 's' : ''}` : 'À valider', 'bg-warn-soft text-warn']
    : it.status === 'imported' ? ['Importée', 'bg-good-soft text-good']
    : it.status === 'error' ? ['Échec', 'bg-bad-soft text-bad']
    : ['Ignorée', 'bg-paper text-ink-3']
  return <span className={cx('inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[0.75rem] font-medium whitespace-nowrap', tone)}>{label}</span>
}

export default function InboxPage() {
  const { profile } = useAuth()
  const [params] = useSearchParams()
  const [address, setAddress] = useState<InboxAddress | null>(null)
  const [items, setItems] = useState<InboxItemRow[] | null>(null)
  const [projects, setProjects] = useState<ProjectListItem[]>([])
  const [error, setError] = useState<string | null>(null)
  const [open, setOpen] = useState<string | null>(params.get('i'))
  const [all, setAll] = useState(false)

  const load = useCallback(async () => {
    try {
      setItems(await api.listInbox())
      setError(null)
    } catch (e) {
      setError(errorMessage(e))
    }
  }, [])

  useEffect(() => {
    load()
    api.inboxAddress().then(setAddress, (e) => setError(errorMessage(e)))
    api.listProjects().then(setProjects, () => {})
  }, [load])
  const reloadProjects = useCallback(() => api.listProjects().then(setProjects, () => {}), [])

  // Tant qu'un mail est en cours de lecture, la liste se met à jour toute seule
  const working = !!items?.some((it) => WORKING.includes(it.status))
  useEffect(() => {
    if (!working) return
    const t = window.setInterval(load, 4000)
    return () => window.clearInterval(t)
  }, [working, load])
  useEffect(() => {
    const onFocus = () => document.visibilityState === 'visible' && load()
    document.addEventListener('visibilitychange', onFocus)
    return () => document.removeEventListener('visibilitychange', onFocus)
  }, [load])

  const lots = useMemo(
    () =>
      projects
        .filter((p) => p.project.owner_id === profile?.id && !p.project.is_example)
        .map((p) => ({ id: p.project.id, name: p.project.name, created_at: p.project.created_at, lots: p.lots.map((l) => ({ id: l.id, label: lotLabel(l.code, l.name) })) })),
    [projects, profile?.id],
  )

  const sorted = useMemo(() => {
    const list = [...(items ?? [])]
    // Ce qui attend l'acheteur d'abord, puis le reste du plus récent au plus ancien
    return list.sort((a, b) => Number(TODO.includes(b.status)) - Number(TODO.includes(a.status)) || b.created_at.localeCompare(a.created_at))
  }, [items])
  const shown = all ? sorted : sorted.slice(0, Math.max(FIRST, sorted.findIndex((x) => x.id === open) + 1))

  return (
    <div className="mx-auto flex max-w-[860px] flex-col gap-4">
      <Link to="/" className="inline-flex items-center gap-1 text-[0.8438rem] text-ink-2 hover:text-ink">
        <ChevronLeft size={15} /> Accueil
      </Link>
      <div>
        <h1 className="font-title text-[1.75rem] leading-none font-bold sm:text-[2rem]">Offres reçues par e-mail</h1>
        <p className="mt-1.5 max-w-[62ch] text-[0.875rem] text-ink-2">
          Transférez à votre adresse d’import le mail d’une entreprise avec son devis. L’IA lit l’offre, retrouve le projet et le lot, et la range dans le comparatif. S’il lui manque une information, la question vous attend ici avant tout classement.
        </p>
      </div>

      <AddressCard address={address} onChange={setAddress} />

      {error && <ErrorBox message={error} onRetry={load} />}
      {!items && !error && <Loading />}
      {items && !items.length && (
        <EmptyState title="Aucun mail reçu pour l’instant">
          Transférez un mail d’offre à votre adresse d’import : il apparaîtra ici en quelques secondes.
        </EmptyState>
      )}

      {!!shown.length && (
        <ul className="flex flex-col gap-2">
          {shown.map((it) => (
            <InboxRow key={it.id} it={it} lots={lots} open={open === it.id} onToggle={() => setOpen(open === it.id ? null : it.id)} reload={load} reloadProjects={reloadProjects} />
          ))}
        </ul>
      )}
      {!all && sorted.length > shown.length && (
        <Button size="sm" variant="ghost" className="self-start" icon={<ChevronDown size={15} />} onClick={() => setAll(true)}>
          Tout voir ({sorted.length})
        </Button>
      )}
    </div>
  )
}

// ————————————————————————— Adresse d'import —————————————————————————

function AddressCard({ address, onChange }: { address: InboxAddress | null; onChange: (a: InboxAddress) => void }) {
  const [copied, setCopied] = useState(false)
  const [adding, setAdding] = useState(false)
  const [value, setValue] = useState('')
  const [busy, setBusy] = useState(false)

  const copy = async () => {
    if (!address) return
    try {
      await navigator.clipboard.writeText(address.address)
    } catch {
      window.prompt('Copiez l’adresse :', address.address)
      return
    }
    setCopied(true)
    setTimeout(() => setCopied(false), 1800)
  }
  const change = async (c: { add?: string; remove?: string }) => {
    if (!address) return
    setBusy(true)
    try {
      onChange({ ...address, senders: await api.setInboxSender(c) })
      setValue('')
      setAdding(false)
    } catch (e) {
      notice(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="panel flex flex-col gap-2.5 p-3 sm:p-4" aria-label="Votre adresse d’import">
      <div className="flex flex-wrap items-center gap-2">
        <span className="grid size-8 shrink-0 place-items-center rounded-full bg-plan-soft text-plan">
          <Inbox size={16} />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-[0.75rem] text-ink-3">Votre adresse d’import</p>
          {address ? <p className="text-[0.875rem] leading-snug font-semibold break-all select-all sm:text-[0.9375rem]">{address.address}</p> : <Spinner />}
        </div>
        <Button size="sm" variant="primary" icon={copied ? <Check size={15} /> : <Copy size={15} />} disabled={!address} onClick={copy}>
          {copied ? 'Copiée' : 'Copier'}
        </Button>
      </div>
      <p className="text-[0.8125rem] leading-snug text-ink-2">
        Enregistrez-la dans vos contacts, par exemple « Batimatch offres ». Seuls les mails transférés depuis {address?.account ? <strong className="font-medium">{address.account}</strong> : 'l’adresse de votre compte'} ou depuis une adresse autorisée sont lus ; les autres vous sont d’abord soumis.
      </p>
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="text-[0.75rem] text-ink-3">Autorisées :</span>
        {address?.senders.map((s) => (
          <span key={s} className="inline-flex items-center gap-0.5 rounded-full border border-line bg-paper py-0.5 pr-0.5 pl-2 text-[0.75rem]">
            {s}
            <button type="button" aria-label={`Retirer ${s}`} className="grid size-5 place-items-center rounded-full text-ink-3 hover:bg-ink/10 hover:text-ink" disabled={busy} onClick={() => change({ remove: s })}>
              <X size={12} />
            </button>
          </span>
        ))}
        {adding ? (
          <form
            className="flex items-center gap-1"
            onSubmit={(e) => {
              e.preventDefault()
              if (value.trim()) change({ add: value.trim() })
            }}
          >
            <input autoFocus type="email" className="field h-7 w-56 py-0 text-[0.8125rem]" placeholder="adresse@entreprise.fr" value={value} onChange={(e) => setValue(e.target.value)} aria-label="Adresse à autoriser" />
            <Button type="submit" size="sm" disabled={busy || !value.trim()} className="h-7">
              Ajouter
            </Button>
            <IconButton label="Annuler" className="size-7" onClick={() => setAdding(false)}>
              <X size={14} />
            </IconButton>
          </form>
        ) : (
          <button type="button" className="inline-flex items-center gap-1 rounded-full px-1.5 py-0.5 text-[0.75rem] font-medium text-plan hover:bg-plan-soft" disabled={!address} onClick={() => setAdding(true)}>
            <Plus size={13} /> Ajouter une adresse
          </button>
        )}
      </div>
    </section>
  )
}

// ————————————————————————— Un mail reçu —————————————————————————


function InboxRow({ it, lots, open, onToggle, reload, reloadProjects }: { it: InboxItemRow; lots: LotChoice[]; open: boolean; onToggle: () => void; reload: () => void; reloadProjects: () => Promise<void> }) {
  const orig = it.original?.email ? `${it.original.name || it.original.email}` : it.from_name || it.from_email
  return (
    <li id={`mail-${it.id}`} className={cx('panel overflow-hidden', TODO.includes(it.status) && 'border-warn/40')}>
      <button type="button" className="flex w-full items-center gap-2.5 px-3 py-2.5 text-left hover:bg-paper/60" aria-expanded={open} onClick={onToggle}>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[0.9375rem] font-semibold">{companyOf(it)}</span>
          <span className="block truncate text-[0.7812rem] text-ink-3">
            {it.subject || 'Sans objet'}
            {orig && orig !== companyOf(it) ? `, de ${orig}` : ''}, {ago(it.received_at)}
          </span>
        </span>
        <StatusChip it={it} />
        <ChevronDown size={16} className={cx('shrink-0 text-ink-3 transition-transform', open && 'rotate-180')} />
      </button>
      {open && <Detail it={it} lots={lots} reload={reload} reloadProjects={reloadProjects} />}
    </li>
  )
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-[0.7188rem] text-ink-3">{label}</dt>
      <dd className="truncate text-[0.8438rem] font-medium">{children || '—'}</dd>
    </div>
  )
}

function Detail({ it, lots, reload, reloadProjects }: { it: InboxItemRow; lots: LotChoice[]; reload: () => void; reloadProjects: () => Promise<void> }) {
  const nav = useNavigate()
  const [busy, setBusy] = useState<string | null>(null)
  const [viewing, setViewing] = useState<FileRow | null>(null)
  const r = it.reading
  const pr = it.pricing
  const lotOf = (id: string | null | undefined) => {
    for (const p of lots) for (const l of p.lots) if (l.id === id) return { project: p, lot: l }
    return null
  }
  const found = lotOf(it.answers?.lot_id ?? it.lot_id)
  const [form, setForm] = useState<InboxAnswers>(() => ({
    lot_id: it.answers?.lot_id ?? it.lot_id ?? '',
    company: it.answers?.company ?? r?.entreprise?.nom ?? '',
    first_name: it.answers?.first_name ?? r?.contact?.prenom ?? '',
    last_name: it.answers?.last_name ?? r?.contact?.nom ?? '',
    email: it.answers?.email ?? r?.contact?.email ?? it.original?.email ?? r?.entreprise?.email ?? '',
    phone: it.answers?.phone ?? r?.contact?.telephone ?? r?.entreprise?.telephone ?? '',
  }))
  const set = (k: keyof InboxAnswers) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [k]: e.target.value }))

  const act = async (key: string, fn: () => Promise<unknown>) => {
    setBusy(key)
    try {
      await fn()
      reload()
    } catch (e) {
      notice(errorMessage(e))
      reload()
    } finally {
      setBusy(null)
    }
  }
  const submit = () =>
    act('import', async () => {
      const out = await api.importInboxItem(it.id, form)
      if (out.status === 'imported' && out.project_id && out.lot_id && out.offer_id) nav(`/p/${out.project_id}/l/${out.lot_id}/offres/${out.offer_id}`)
    })

  // Devis principal (PDF) et lot choisi : de quoi créer le DPGF d'un lot vide à partir de l'offre
  const quote = it.files.find((f) => f.name === r?.document_principal && f.type === 'application/pdf') ?? it.files.find((f) => f.type === 'application/pdf') ?? null
  const lotId = it.answers?.lot_id ?? it.lot_id ?? null
  const asFile = (f: InboxFile): FileRow => ({ id: f.path, project_id: '', lot_id: null, path: f.path, name: f.name, folder: '', size: f.size, mime: f.type, created_at: it.received_at })
  const files = it.files.map(asFile)
  const stuck = WORKING.includes(it.status) && Date.now() - new Date(it.updated_at).getTime() > 5 * 60 * 1000
  const editable = ['questions', 'error', 'ignored'].includes(it.status) && !!r
  const blocking = it.questions.filter((q) => !q.info)
  const info = it.questions.filter((q) => q.info)

  return (
    <div className="flex flex-col gap-3 border-t border-line-2 px-3 pt-3 pb-3">
      {it.status === 'sender' && (
        <div className="flex flex-col gap-2 rounded-[8px] bg-warn-soft p-2.5 text-[0.8438rem] text-warn">
          <p className="flex gap-1.5">
            <MailWarning size={16} className="mt-0.5 shrink-0" />
            <span>
              Ce mail vient de <strong>{it.from_email || 'une adresse inconnue'}</strong>, qui n’est pas encore autorisée. Je ne l’ai pas lu. Si c’est vous, autorisez-la : les prochains mails de cette adresse seront lus directement.
            </span>
          </p>
          <div className="flex flex-wrap gap-1.5">
            <Button size="sm" variant="primary" icon={busy === 'approve' ? <Spinner /> : <Check size={15} />} disabled={!!busy} onClick={() => act('approve', () => api.inboxAction(it.id, 'approve'))}>
              Autoriser et lire
            </Button>
            <Button size="sm" variant="ghost" disabled={!!busy} onClick={() => act('ignore', () => api.inboxAction(it.id, 'ignore'))}>
              Ignorer
            </Button>
          </div>
        </div>
      )}

      {WORKING.includes(it.status) && (
        <div className="flex flex-wrap items-center gap-2 text-[0.8438rem] text-ink-2">
          {stuck ? (
            <>
              La lecture semble bloquée.
              <Button size="sm" icon={<RotateCcw size={15} />} disabled={!!busy} onClick={() => act('retry', () => api.inboxAction(it.id, 'retry'))}>
                Relancer
              </Button>
            </>
          ) : (
            <>
              <Spinner /> {it.status === 'queued' || it.status === 'reading' ? 'L’IA lit le mail et ses pièces jointes…' : 'L’IA rapproche les prix du devis des lignes du DPGF…'} Comptez une à deux minutes.
            </>
          )}
        </div>
      )}

      {it.status === 'error' && it.error === 'inbox_empty_dpgf' && quote && lotId ? (
        <div className="flex flex-col gap-2 rounded-[8px] bg-plan-soft p-2.5 text-[0.8438rem]">
          <p>
            <strong>📋 Le DPGF de {found ? `« ${found.lot.label} »` : 'ce lot'} est vide.</strong> Créer le DPGF à partir de cette offre ? L’IA recopie les lignes du devis (désignations, unités, quantités), puis range les prix de {r?.entreprise?.nom || 'l’entreprise'} dans le comparatif.
          </p>
          {busy === 'dpgf' ? (
            <p className="flex items-center gap-2 text-ink-2" role="status">
              <Spinner /> Lecture des lignes du devis… comptez 20 secondes à 2 minutes.
            </p>
          ) : (
            <div className="flex flex-wrap gap-1.5">
              <Button
                size="sm"
                variant="primary"
                icon={<Sparkles size={15} />}
                disabled={!!busy}
                onClick={() =>
                  act('dpgf', async () => {
                    await dpgfFromQuote(lotId, quote)
                    await api.inboxAction(it.id, 'retry')
                  })
                }
              >
                Créer le DPGF depuis l’offre
              </Button>
              {found && (
                <Button size="sm" variant="ghost" onClick={() => nav(`/p/${found.project.id}/l/${found.lot.id}`)}>
                  Le remplir moi-même
                </Button>
              )}
            </div>
          )}
        </div>
      ) : it.status === 'error' && (
        <div className="flex flex-wrap items-center gap-2 rounded-[8px] bg-bad-soft p-2.5 text-[0.8438rem] text-bad">
          <span className="min-w-0 flex-1">{FAILURES[it.error ?? ''] ?? 'La lecture du mail a échoué.'}</span>
          {it.error === 'ai_paywall' ? (
            <Button size="sm" variant="primary" onClick={() => nav('/profil')}>
              Passer à Pro
            </Button>
          ) : (
            <Button size="sm" icon={busy === 'retry' ? <Spinner /> : <RotateCcw size={15} />} disabled={!!busy} onClick={() => act('retry', () => api.inboxAction(it.id, 'retry'))}>
              Relancer
            </Button>
          )}
        </div>
      )}

      {r && (
        <dl className="grid grid-cols-2 gap-x-4 gap-y-2 sm:grid-cols-4">
          <Fact label="Entreprise">{r.entreprise?.nom}</Fact>
          <Fact label="Contact">{[r.contact?.prenom, r.contact?.nom].filter(Boolean).join(' ')}</Fact>
          <Fact label="Lot reconnu">{found ? `${found.project.name} › ${found.lot.label}` : r.lot_lu}</Fact>
          <Fact label="Total HT">{pr ? fmtEur2(pr.total) : r.total_ht != null ? fmtEur2(r.total_ht) : null}</Fact>
          {pr && <Fact label="Lignes chiffrées">{`${pr.priced} sur ${pr.lines}`}</Fact>}
          {pr?.doc_total != null && <Fact label="Total écrit sur le devis">{fmtEur2(pr.doc_total)}</Fact>}
          {(pr?.delai_semaines ?? r.delai_semaines) != null && <Fact label="Délai">{`${pr?.delai_semaines ?? r.delai_semaines} semaines`}</Fact>}
          {!!pr?.extras?.length && <Fact label="Variantes et options">{String(pr.extras.length)}</Fact>}
        </dl>
      )}
      {r?.resume && <p className="text-[0.8125rem] text-ink-2">{r.resume}</p>}

      {!!blocking.length && it.status !== 'imported' && (
        <div className="rounded-[8px] border border-warn/30 bg-warn-soft/60 p-2.5">
          <p className="text-[0.8125rem] font-semibold text-warn">Avant de classer l’offre :</p>
          <ul className="mt-1 flex list-disc flex-col gap-0.5 pl-5 text-[0.8438rem]">
            {blocking.map((q) => (
              <li key={q.key}>{q.text}</li>
            ))}
          </ul>
          {blocking.some((q) => q.fix === 'reprice') && (
            <Button size="sm" variant="primary" className="mt-2" icon={busy === 'reprice' ? <Spinner /> : <RotateCcw size={15} />} disabled={!!busy} onClick={() => act('reprice', () => api.inboxAction(it.id, 'reprice'))}>
              Relire les prix du devis
            </Button>
          )}
        </div>
      )}
      {!!info.length && (
        <ul className="flex flex-col gap-0.5 text-[0.8125rem] text-ink-2">
          {info.map((q) => (
            <li key={q.key}>{q.text}</li>
          ))}
        </ul>
      )}

      {editable && (
        <form
          className="grid grid-cols-1 gap-2.5 sm:grid-cols-2"
          onSubmit={(e) => {
            e.preventDefault()
            if (form.lot_id) submit()
          }}
        >
          <Field label="Projet et lot" htmlFor={`lot-${it.id}`} className="sm:col-span-2">
            <LotPicker
              id={`lot-${it.id}`}
              value={form.lot_id}
              choices={lots}
              hint={r?.lot_lu ?? null}
              quote={quote}
              onChange={(lotId) => setForm((f) => ({ ...f, lot_id: lotId }))}
              onCreated={reloadProjects}
            />
          </Field>
          <Field label="Entreprise" htmlFor={`co-${it.id}`}>
            <input id={`co-${it.id}`} className="field py-1 text-[0.875rem]" value={form.company} onChange={set('company')} autoComplete="organization" />
          </Field>
          <div className="grid grid-cols-2 gap-2">
            <Field label="Prénom" htmlFor={`fn-${it.id}`}>
              <input id={`fn-${it.id}`} className="field py-1 text-[0.875rem]" value={form.first_name} onChange={set('first_name')} />
            </Field>
            <Field label="Nom" htmlFor={`ln-${it.id}`}>
              <input id={`ln-${it.id}`} className="field py-1 text-[0.875rem]" value={form.last_name} onChange={set('last_name')} />
            </Field>
          </div>
          <Field label="E-mail" htmlFor={`em-${it.id}`}>
            <input id={`em-${it.id}`} type="email" className="field py-1 text-[0.875rem]" value={form.email} onChange={set('email')} />
          </Field>
          <Field label="Téléphone" htmlFor={`ph-${it.id}`}>
            <input id={`ph-${it.id}`} type="tel" className="field py-1 text-[0.875rem]" value={form.phone} onChange={set('phone')} />
          </Field>
          <div className="flex flex-wrap items-center gap-1.5 sm:col-span-2">
            <Button type="submit" size="sm" variant="primary" icon={busy === 'import' ? <Spinner /> : <Check size={15} />} disabled={!!busy || !form.lot_id}>
              {pr && pr.lot_id === form.lot_id ? 'Créer l’offre' : 'Lire les prix et créer l’offre'}
            </Button>
            {it.status !== 'ignored' && (
              <Button size="sm" variant="ghost" disabled={!!busy} onClick={() => act('ignore', () => api.inboxAction(it.id, 'ignore'))}>
                Ignorer
              </Button>
            )}
            {!lots.length && <span className="text-[0.8125rem] text-ink-3">Créez d’abord un projet.</span>}
          </div>
        </form>
      )}

      {it.status === 'imported' && it.offer_id && found && (
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" variant="primary" onClick={() => nav(`/p/${found.project.id}/l/${found.lot.id}/offres/${it.offer_id}`)}>
            Ouvrir l’offre
          </Button>
          <span className="text-[0.8125rem] text-ink-2">
            Rangée dans {found.project.name} › {found.lot.label}
          </span>
        </div>
      )}

      {!!files.length && (
        <div className="flex flex-col gap-1">
          <p className="text-[0.75rem] text-ink-3">Pièces jointes</p>
          <ul className="flex flex-col">
            {files.map((f) => (
              <li key={f.path} className="flex items-center gap-2 rounded-[6px] px-1 py-1 hover:bg-paper">
                <FileText size={15} className="shrink-0 text-ink-3" />
                <span className="min-w-0 flex-1 truncate text-[0.8438rem]">{f.name}</span>
                <span className="shrink-0 text-[0.75rem] text-ink-3">{fmtSize(f.size)}</span>
                {viewable(f) && (
                  <IconButton label={`Ouvrir ${f.name}`} className="size-7" onClick={() => setViewing(f)}>
                    <Eye size={15} />
                  </IconButton>
                )}
                <IconButton
                  label={`Télécharger ${f.name}`}
                  className="size-7"
                  onClick={() => api.inboxFileUrl(f.path, f.name).then((u) => window.open(u, '_blank'), (e) => notice(errorMessage(e)))}
                >
                  <Download size={15} />
                </IconButton>
              </li>
            ))}
          </ul>
        </div>
      )}

      {it.original?.email && (
        <p className="text-[0.75rem] text-ink-3">
          Mail d’origine : {it.original.name ? `${it.original.name} <${it.original.email}>` : it.original.email}
          {it.from_email ? `, transféré par ${it.from_email}` : ''}
        </p>
      )}

      {it.status !== 'imported' && !WORKING.includes(it.status) && (
        <button
          type="button"
          className="inline-flex items-center gap-1 self-start text-[0.75rem] text-ink-3 hover:text-bad"
          disabled={!!busy}
          onClick={async () => (await ask('Supprimer ce mail et ses pièces jointes de Batimatch ?')) && act('delete', () => api.inboxAction(it.id, 'delete'))}
        >
          <Trash2 size={13} /> Supprimer ce mail
        </button>
      )}

      {viewing && (
        <Suspense fallback={null}>
          <FileViewer file={viewing} files={files.filter(viewable)} onClose={() => setViewing(null)} onOpen={setViewing} getUrl={(f) => api.inboxFileUrl(f.path)} />
        </Suspense>
      )}
    </div>
  )
}
