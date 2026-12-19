// CPRD d'un projet, côté entreprise générale : les sous-traitants, leur avancement, leur lien d'invitation
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { Check, ChevronLeft, ChevronRight, Copy, Mail, MoreHorizontal, Pencil, Plus, Trash2 } from 'lucide-react'
import { api, errorMessage } from '../../data'
import type { ProjectListItem } from '../../data/backend'
import { fmtShort, inviteUrl, kpis, type CprdSheet, lotText } from '../../lib/cprd'
import { Button, Dialog, EmptyState, ErrorBox, Field, IconButton, Loading, Menu, MenuItem, Spinner } from '../../components/ui'
import { ask, notice } from '../../components/confirm'
import { DocBar, KpiStrip, StatusChip, sumKpis } from './parts'

export async function copyText(text: string) {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    window.prompt('Copiez le lien :', text)
    return false
  }
}

export const inviteMail = (s: Pick<CprdSheet, 'company_email' | 'project_name' | 'token'>) =>
  `mailto:${encodeURIComponent(s.company_email)}?subject=${encodeURIComponent(`CPRD ${s.project_name} : vos documents à diffuser`)}&body=${encodeURIComponent(
    `Bonjour,\n\nMerci de remplir votre CPRD (calendrier prévisionnel de remise des documents) pour le projet ${s.project_name} : la liste de vos documents, leur trigramme et leur date de diffusion prévue.\n\nVotre lien : ${inviteUrl(s.token ?? '')}\n\nVous pouvez coller votre liste depuis Excel. Une fois prête, cliquez sur « Envoyer pour validation ».\n\nCordialement`,
  )}`

export default function CprdProject() {
  const { pid = '' } = useParams()
  const nav = useNavigate()
  const [sheets, setSheets] = useState<CprdSheet[] | null>(null)
  const [project, setProject] = useState<ProjectListItem | null | undefined>(undefined)
  const [error, setError] = useState<string | null>(null)
  const [editing, setEditing] = useState<CprdSheet | 'new' | null>(null)
  const [copied, setCopied] = useState<string | null>(null)

  const load = useCallback(() => {
    api.listCprd().then((xs) => setSheets(xs.filter((s) => s.project_id === pid)), (e) => setError(errorMessage(e)))
    api.listProjects().then((ps) => setProject(ps.find((p) => p.project.id === pid) ?? null), (e) => setError(errorMessage(e)))
  }, [pid])
  useEffect(load, [load])

  const k = useMemo(() => sumKpis((sheets ?? []).map((s) => kpis(s.rows, s.parties, s.visa_weeks))), [sheets])

  if (error) return <ErrorBox message={error} onRetry={load} />
  if (!sheets || project === undefined) return <Loading label="Chargement du CPRD" />
  if (!project || project.owner) {
    return (
      <EmptyState title="Projet introuvable" action={<Button onClick={() => nav('/cprd')}>Revenir au CPRD</Button>}>
        Ce projet n’existe plus, ou il ne vous appartient pas.
      </EmptyState>
    )
  }

  const copy = async (s: CprdSheet) => {
    if (!s.token) return
    if (await copyText(inviteUrl(s.token))) {
      setCopied(s.id)
      setTimeout(() => setCopied(null), 1800)
    }
  }
  const remove = async (s: CprdSheet) => {
    if (!(await ask(`Supprimer le CPRD de ${s.company_name} ? Ses ${s.rows.length} lignes et ses remarques seront effacées, et son lien ne marchera plus.`, { ok: 'Supprimer' }))) return
    try {
      await api.deleteCprdSheet(s.id)
      load()
    } catch (e) {
      notice(errorMessage(e))
    }
  }

  return (
    <div className="mx-auto flex max-w-[1100px] flex-col gap-4">
      <Link to="/cprd" className="inline-flex items-center gap-1 self-start text-[0.8438rem] text-ink-2 hover:text-ink">
        <ChevronLeft size={15} /> CPRD
      </Link>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <p className="text-[0.75rem] font-semibold text-ink-3">CPRD du projet</p>
          <h1 className="truncate font-title text-[1.75rem] leading-none font-bold sm:text-[2rem]">{project.project.name}</h1>
        </div>
        {sheets.length > 0 && (
          <Button variant="primary" icon={<Plus size={16} />} onClick={() => setEditing('new')}>
            Ajouter une entreprise
          </Button>
        )}
      </div>

      {sheets.length > 0 && <KpiStrip k={k} companies={sheets.length} />}

      {!sheets.length ? (
        <EmptyState
          title="Ajoutez votre premier sous-traitant"
          action={
            <Button variant="primary" icon={<Plus size={16} />} onClick={() => setEditing('new')}>
              Ajouter une entreprise
            </Button>
          }
        >
          Chaque entreprise reçoit un lien vers son propre CPRD. Elle y liste ses documents et leurs dates de diffusion, vous le validez puis suivez les visas.
        </EmptyState>
      ) : (
        <ul className="flex flex-col gap-1.5">
          {sheets.map((s) => {
            const sk = kpis(s.rows, s.parties, s.visa_weeks)
            return (
              <li key={s.id} className="panel flex items-center gap-2 py-2 pr-1.5 pl-3">
                <Link to={`/cprd/s/${s.id}`} className="flex min-w-0 flex-1 items-center gap-3">
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-2">
                      <span className="truncate font-semibold">{s.company_name}</span>
                      <StatusChip status={s.status} />
                    </span>
                    <span className="block truncate text-[0.7812rem] text-ink-3">
                      {[s.lot_name && lotText(s.lot_name), `${sk.total} document${sk.total > 1 ? 's' : ''}`, `${sk.sent} diffusé${sk.sent > 1 ? 's' : ''}`, `${sk.ok} visé${sk.ok > 1 ? 's' : ''}`, sk.next && `prochaine diffusion le ${fmtShort(sk.next)}`, !s.members && 'lien pas encore ouvert']
                        .filter(Boolean)
                        .join(', ')}
                    </span>
                    <DocBar k={sk} className="mt-1.5 max-w-[360px]" />
                  </span>
                  {sk.late > 0 && <span className="hidden shrink-0 rounded-full bg-bad-soft px-2 py-0.5 text-[0.75rem] font-semibold text-bad sm:inline">{sk.late} en retard</span>}
                  {sk.beyond > 0 && <span className="hidden shrink-0 rounded-full bg-warn-soft px-2 py-0.5 text-[0.75rem] font-semibold text-warn sm:inline">{sk.beyond} hors délai</span>}
                  <ChevronRight size={16} className="shrink-0 text-ink-3" />
                </Link>
                <IconButton label={copied === s.id ? 'Lien copié' : `Copier le lien de ${s.company_name}`} onClick={() => copy(s)}>
                  {copied === s.id ? <Check size={16} className="text-good" /> : <Copy size={16} />}
                </IconButton>
                <Menu label={`Plus d’actions pour ${s.company_name}`} icon={<MoreHorizontal size={18} />}>
                  {(close) => (
                    <>
                      {s.company_email && (
                        <MenuItem icon={<Mail />} onClick={() => (close(), (window.location.href = inviteMail(s)))}>
                          Envoyer le lien par e-mail
                        </MenuItem>
                      )}
                      <MenuItem icon={<Pencil />} onClick={() => (close(), setEditing(s))}>
                        Modifier l’entreprise
                      </MenuItem>
                      <MenuItem icon={<Trash2 />} onClick={() => (close(), remove(s))}>
                        Supprimer ce CPRD
                      </MenuItem>
                    </>
                  )}
                </Menu>
              </li>
            )
          })}
        </ul>
      )}

      {editing && (
        <CompanyDialog
          sheet={editing === 'new' ? null : editing}
          project={project}
          onClose={() => setEditing(null)}
          onDone={() => {
            load()
          }}
        />
      )}
    </div>
  )
}

/** Ajout ou modification d'une entreprise ; après l'ajout, le lien d'invitation à envoyer */
function CompanyDialog({ sheet, project, onClose, onDone }: { sheet: CprdSheet | null; project: ProjectListItem; onClose: () => void; onDone: () => void }) {
  const nav = useNavigate()
  const [form, setForm] = useState({ company_name: sheet?.company_name ?? '', lot_id: sheet?.lot_id ?? '', company_email: sheet?.company_email ?? '', trigram: sheet?.trigram ?? '' })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [created, setCreated] = useState<CprdSheet | null>(null)
  const [copied, setCopied] = useState(false)
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [k]: k === 'trigram' ? e.target.value.toUpperCase() : e.target.value }))

  const submit = async () => {
    setBusy(true)
    setError(null)
    try {
      const data = { company_name: form.company_name.trim(), lot_id: form.lot_id || null, company_email: form.company_email.trim(), trigram: form.trigram.trim() }
      if (sheet) {
        await api.updateCprdSheet(sheet.id, data)
        onDone()
        onClose()
      } else {
        // Même GED et mêmes intervenants que les autres entreprises du projet
        const [model] = (await api.listCprd()).filter((x) => x.project_id === project.project.id)
        const id = await api.createCprdSheet({ project_id: project.project.id, ...data, ...(model ? { ged_url: model.ged_url, parties: model.parties, visa_weeks: model.visa_weeks } : {}) })
        onDone()
        const [s] = await api.listCprd(id)
        setCreated(s ?? null)
      }
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }

  if (created) {
    const url = inviteUrl(created.token ?? '')
    return (
      <Dialog
        open
        onClose={onClose}
        title={`Lien de ${created.company_name}`}
        footer={
          <>
            <Button variant="ghost" onClick={() => nav(`/cprd/s/${created.id}`)}>
              Remplir moi-même
            </Button>
            <Button variant="primary" onClick={onClose}>
              Terminé
            </Button>
          </>
        }
      >
        <div className="grid gap-3">
          <p className="text-[0.875rem] text-ink-2">Envoyez ce lien à l’entreprise : elle crée son compte en une minute et arrive directement sur son CPRD.</p>
          <div className="flex items-center gap-2 rounded-[8px] border border-line bg-paper px-2.5 py-2">
            <span className="min-w-0 flex-1 text-[0.8125rem] break-all select-all">{url}</span>
          </div>
          <div className="flex flex-wrap gap-1.5">
            <Button
              size="sm"
              variant="primary"
              icon={copied ? <Check size={15} /> : <Copy size={15} />}
              onClick={async () => {
                if (await copyText(url)) {
                  setCopied(true)
                  setTimeout(() => setCopied(false), 1800)
                }
              }}
            >
              {copied ? 'Lien copié' : 'Copier le lien'}
            </Button>
            {created.company_email && (
              <Button size="sm" icon={<Mail size={15} />} onClick={() => (window.location.href = inviteMail(created))}>
                Envoyer par e-mail
              </Button>
            )}
          </div>
        </div>
      </Dialog>
    )
  }

  return (
    <Dialog
      open
      onClose={onClose}
      title={sheet ? 'Modifier l’entreprise' : 'Ajouter une entreprise'}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Annuler
          </Button>
          <Button variant="primary" disabled={busy || !form.company_name.trim()} icon={busy ? <Spinner /> : undefined} onClick={submit}>
            {sheet ? 'Enregistrer' : 'Créer son CPRD'}
          </Button>
        </>
      }
    >
      <form
        className="grid gap-3 sm:grid-cols-2"
        onSubmit={(e) => {
          e.preventDefault()
          if (form.company_name.trim()) submit()
        }}
      >
        <Field label="Entreprise" htmlFor="cc-name" className="sm:col-span-2">
          <input id="cc-name" className="field py-1.5" value={form.company_name} onChange={set('company_name')} autoFocus required placeholder="Ex. Plomberie Durand" />
        </Field>
        <Field label="Lot (facultatif)" htmlFor="cc-lot">
          <select id="cc-lot" className="field py-1.5" value={form.lot_id} onChange={set('lot_id')}>
            <option value="">Aucun</option>
            {project.lots.map((l) => (
              <option key={l.id} value={l.id}>
                {[l.code, l.name].filter(Boolean).join(' ')}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Trigramme (code émetteur)" htmlFor="cc-tri">
          <input id="cc-tri" className="field py-1.5 uppercase" maxLength={12} value={form.trigram} onChange={set('trigram')} placeholder="Ex. PLD" />
        </Field>
        <Field label="E-mail du contact (facultatif)" htmlFor="cc-mail" className="sm:col-span-2">
          <input id="cc-mail" type="email" className="field py-1.5" value={form.company_email} onChange={set('company_email')} placeholder="Pour lui envoyer le lien" />
        </Field>
        {error && <p className="text-[0.875rem] text-bad sm:col-span-2">{error}</p>}
        <button type="submit" hidden />
      </form>
    </Dialog>
  )
}
