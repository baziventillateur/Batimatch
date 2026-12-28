// FQR d'un projet : le registre (n°, code, objet, destinataires, dates, état) avec ses indicateurs et filtres,
// et les réglages (codification GED, modèles de fiche).
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { ChevronRight, FileQuestion, Plus, Settings2, Users } from 'lucide-react'
import { api, errorMessage } from '../../data'
import type { FqrProjectInfo } from '../../data/backend'
import { todayIso, fmtFr } from '../../lib/cprd'
import { BASE_TEMPLATE, DEFAULT_FQR_CODES, fqrRef, fqrState, matchesFqrFilter, partyLabel, partyStates, type FqrFilter, type FqrItem, type FqrTemplate } from '../../lib/fqr'
import { useProjectContext } from '../../lib/projectContext'
import { Button, EmptyState, ErrorBox, Loading, Menu, MenuItem, cx } from '../../components/ui'
import { FqrMark, FqrStatePill } from './parts'
import FqrSettings from './FqrSettings'
import FqrTeam from './FqrTeam'
import FqrDashboard, { FILTER_LABEL } from './FqrDashboard'

export default function FqrProject() {
  const { pid = '' } = useParams()
  const nav = useNavigate()
  const [search, setSearch] = useSearchParams()
  const tab = search.get('tab') === 'reglages' ? 'reglages' : search.get('tab') === 'equipe' ? 'equipe' : 'registre'
  const today = todayIso()
  const [info, setInfo] = useState<FqrProjectInfo | null | undefined>(undefined)
  const [items, setItems] = useState<FqrItem[] | null>(null)
  const [templates, setTemplates] = useState<FqrTemplate[]>([])
  const [error, setError] = useState<string | null>(null)
  const [filter, setFilter] = useState<FqrFilter | null>(null)
  const [showOld, setShowOld] = useState(false)
  const [creating, setCreating] = useState(false)

  const load = useCallback(() => {
    api.fqrProjects().then(
      (ps) => setInfo(ps.find((p) => p.id === pid) ?? null),
      (e) => setError(errorMessage(e)),
    )
    api.listFqr(pid).then(setItems, (e) => setError(errorMessage(e)))
    api.listFqrTemplates().then(setTemplates, () => {})
  }, [pid])
  useEffect(load, [load])

  const setCtx = useProjectContext((x) => x.set)
  useEffect(() => {
    if (info) setCtx({ pid: info.id, name: info.name, consult: false, cprd: true })
  }, [info, setCtx])

  const rows = useMemo(() => (items ?? []).filter((f) => (showOld || !f.replaced_by) && matchesFqrFilter(f, filter, today)), [items, showOld, filter, today])
  const olds = (items ?? []).filter((f) => f.replaced_by).length

  const create = async (t: FqrTemplate) => {
    if (!info) return
    setCreating(true)
    try {
      const next = Math.max(0, ...(items ?? []).map((f) => f.number)) + 1
      const codes = info.codes ?? DEFAULT_FQR_CODES
      // Premier indice et logo du projet ; la date de retour se calcule à l'envoi (date d'envoi + délai)
      const id = await api.createFqr(info.id, t, fqrRef(codes, next, codes.indiceStart), { indice: codes.indiceStart, logo: codes.logo })
      nav(`/fqr/f/${id}`)
    } catch (e) {
      setError(errorMessage(e))
      setCreating(false)
    }
  }

  if (error && !items) return <ErrorBox message={error} onRetry={load} />
  if (info === undefined || !items) return <Loading label="Ouverture des FQR" />
  if (info === null)
    return (
      <EmptyState title="Projet introuvable" action={<Button onClick={() => nav('/fqr')}>Voir mes FQR</Button>}>
        Ce projet n’existe plus, ou vous ne faites pas partie de son équipe.
      </EmptyState>
    )

  const choices = [BASE_TEMPLATE, ...templates]
  return (
    <div className="mx-auto flex max-w-[1100px] flex-col gap-3">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <Link to="/" className="text-[0.8125rem] text-ink-3 hover:text-ink">
            ‹ Mes projets
          </Link>
          <h1 className="truncate font-title text-[1.625rem] leading-tight font-bold sm:text-[1.875rem]">{info.name}</h1>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <div className="seg-tabs flex rounded-full border border-line-2 bg-paper p-0.5 text-[0.8125rem]" role="tablist">
            {(['registre', 'equipe', 'reglages'] as const).map((t) => (
              <button
                key={t}
                type="button"
                role="tab"
                aria-selected={tab === t}
                className={cx('inline-flex items-center gap-1 rounded-full px-2.5 py-1 font-semibold', tab === t ? 'bg-sheet text-ink shadow-sm' : 'text-ink-3 hover:text-ink')}
                onClick={() => setSearch(t === 'registre' ? {} : { tab: t }, { replace: true })}
              >
                {t === 'registre' ? (
                  <>
                    <FileQuestion size={13} /> Registre
                  </>
                ) : t === 'equipe' ? (
                  <>
                    <Users size={13} /> Équipe
                  </>
                ) : (
                  <>
                    <Settings2 size={13} /> Réglages
                  </>
                )}
              </button>
            ))}
          </div>
          {tab === 'registre' &&
            items.length > 0 &&
            (choices.length > 1 ? (
              <Menu
                label="Nouvelle FQR"
                wide
                icon={
                  <span className="btn-primary inline-flex h-10 items-center gap-1.5 rounded-[5px] border border-plan-dark/50 bg-plan px-3.5 text-[0.9375rem] font-medium text-sheet">
                    <Plus size={16} /> Nouvelle FQR
                  </span>
                }
              >
                {(close) => (
                  <>
                    <p className="px-3 pt-1 pb-1.5 text-[0.75rem] text-ink-3">Choisir le modèle</p>
                    {choices.map((t) => (
                      <MenuItem key={t.id} onClick={() => (close(), void create(t))}>
                        {t.name}
                      </MenuItem>
                    ))}
                  </>
                )}
              </Menu>
            ) : (
              <Button variant="primary" icon={<Plus size={16} />} disabled={creating} onClick={() => void create(BASE_TEMPLATE)}>
                Nouvelle FQR
              </Button>
            ))}
        </div>
      </div>

      {tab === 'reglages' ? (
        <FqrSettings info={info} templates={templates} onChange={load} />
      ) : tab === 'equipe' ? (
        <FqrTeam info={info} onChange={load} />
      ) : (
        <>
          {items.length > 0 && (
            <FqrDashboard
              items={items}
              today={today}
              filter={filter}
              onFilter={(x) => {
                setFilter(x)
                // Le registre filtré est juste en dessous : on y descend (utile sur téléphone)
                if (x) window.setTimeout(() => document.getElementById('fqr-register')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 50)
              }}
            />
          )}
          {items.length > 0 && (
            <div id="fqr-register" className="flex scroll-mt-20 flex-wrap items-center gap-2">
              <h2 className="text-[0.9375rem] font-bold">Registre</h2>
              {filter && (
                <button
                  type="button"
                  className="inline-flex items-center gap-1 rounded-full border border-plan/50 bg-plan-soft px-2 py-0.5 text-[0.75rem] font-semibold text-plan"
                  onClick={() => setFilter(null)}
                  aria-label="Retirer le filtre"
                >
                  {FILTER_LABEL[filter]} ✕
                </button>
              )}
              <button
                type="button"
                className="ml-auto inline-flex items-center gap-1 text-[0.75rem] text-ink-2 hover:text-plan"
                onClick={() => void import('../../lib/fqrExport').then((m) => m.exportFqrRegister(info.name, items, today))}
                title="Exporter le registre (à joindre au compte rendu de chantier)"
              >
                📥 Excel
              </button>
            </div>
          )}
          {!items.length ? (
            <div className="rounded-lg border border-dashed border-line bg-sheet px-5 py-8 text-center">
              <p className="font-title text-[1.25rem] font-bold">Première FQR</p>
              <p className="mx-auto mt-1 max-w-[52ch] text-[0.875rem] text-ink-2">
                Rédigez la question (constat, documents de référence, images), choisissez les destinataires (maîtrise d’œuvre, maître d’ouvrage…) et envoyez : ils répondent directement dans la fiche.
              </p>
              <Button className="mt-4" variant="primary" icon={<Plus size={16} />} disabled={creating} onClick={() => void create(BASE_TEMPLATE)}>
                Rédiger la FQR N°01
              </Button>
            </div>
          ) : !rows.length ? (
            <p className="rounded-md border border-line-2 bg-sheet px-4 py-6 text-center text-[0.875rem] text-ink-2">
              Aucune FQR dans ce filtre.{' '}
              <button type="button" className="font-semibold text-plan hover:underline" onClick={() => setFilter(null)}>
                Tout afficher
              </button>
            </p>
          ) : (
            <Register rows={rows} today={today} />
          )}
          {olds > 0 && (
            <button type="button" className="justify-self-start text-[0.8125rem] text-ink-3 hover:text-ink" onClick={() => setShowOld((v) => !v)}>
              {showOld ? 'Masquer' : 'Afficher'} les anciens indices ({olds})
            </button>
          )}
        </>
      )}
    </div>
  )
}

/** Réponses rôle par rôle : « NOVE ✓ · DTA ⏳ » (en retard en rouge) */
function PartyStates({ f, today }: { f: FqrItem; today: string }) {
  const ps = partyStates(f, today)
  if (!ps.length) return <span className="text-ink-3">{f.status === 'draft' ? 'Brouillon' : '—'}</span>
  return (
    <span className="inline-flex min-w-0 flex-wrap gap-x-1.5">
      {ps.map((p, i) => (
        <span
          key={i}
          className={cx('whitespace-nowrap', p.state === 'late' && 'font-semibold text-bad', p.state === 'skipped' && 'text-ink-3')}
          title={`${partyLabel(p.party)} : ${{ done: 'répondu', waiting: 'en attente', late: 'en retard', skipped: 'sans objet' }[p.state]}`}
        >
          {p.who} {p.state === 'done' ? '✓' : p.state === 'skipped' ? '–' : '⏳'}
          {i < ps.length - 1 && <span className="text-ink-3"> ·</span>}
        </span>
      ))}
    </span>
  )
}

function CopyCode({ code }: { code: string }) {
  const [ok, setOk] = useState(false)
  if (!code) return null
  return (
    <button
      type="button"
      className="ml-1 rounded px-0.5 text-ink-3 opacity-60 hover:text-plan hover:opacity-100"
      aria-label={`Copier le code ${code}`}
      title="Copier le code (pour la GED)"
      onClick={() => void navigator.clipboard?.writeText(code).then(() => (setOk(true), window.setTimeout(() => setOk(false), 1500)))}
    >
      {ok ? '✓' : '📋'}
    </button>
  )
}

function Register({ rows, today }: { rows: FqrItem[]; today: string }) {
  return (
    <>
      {/* Ordinateur : tableau */}
      <div className="hidden overflow-hidden rounded-lg border border-line-2 bg-sheet md:block">
        <table className="w-full text-[0.8438rem]">
          <thead className="bg-paper text-left text-[0.75rem] text-ink-2">
            <tr>
              <th className="w-8 py-2 pl-3" aria-label="État" />
              <th className="py-2 pr-2 font-semibold">N°</th>
              <th className="py-2 pr-2 font-semibold">Code</th>
              <th className="py-2 pr-2 font-semibold">Objet</th>
              <th className="py-2 pr-2 font-semibold">Réponses</th>
              <th className="py-2 pr-2 font-semibold">Émise le</th>
              <th className="py-2 pr-2 font-semibold">Retour pour</th>
              <th className="py-2 pr-3 font-semibold">État</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((f) => {
              const { state } = fqrState(f, today)
              return (
                <tr key={f.id} className={cx('fqr-reg-row border-t border-line-2 hover:bg-paper/60', state === 'late' && 'is-late', state === 'old' && 'opacity-55')}>
                  <td className="py-2 pl-3">
                    <FqrMark f={f} today={today} />
                  </td>
                  <td className="py-2 pr-2 font-semibold whitespace-nowrap">
                    <Link to={`/fqr/f/${f.id}`} className="hover:text-plan">
                      {String(f.number).padStart(2, '0')} <span className="text-[0.75rem] font-normal text-ink-3">ind. {f.indice}</span>
                    </Link>
                  </td>
                  <td className="max-w-[15rem] py-2 pr-2 text-[0.75rem] text-ink-2" title={f.ref}>
                    <span className="flex items-center">
                      <span className="truncate">{f.ref}</span>
                      <CopyCode code={f.ref} />
                    </span>
                  </td>
                  <td className="max-w-[20rem] py-2 pr-2">
                    <Link to={`/fqr/f/${f.id}`} className="line-clamp-1 font-medium hover:text-plan">
                      {f.subject || <i className="text-ink-3">Sans objet</i>}
                    </Link>
                  </td>
                  <td className="max-w-[14rem] py-2 pr-2 text-[0.8125rem] text-ink-2">
                    <PartyStates f={f} today={today} />
                  </td>
                  <td className="py-2 pr-2 whitespace-nowrap text-ink-3 tabular-nums">{f.sent_at ? fmtFr(f.sent_at.slice(0, 10)) : '—'}</td>
                  <td className={cx('py-2 pr-2 whitespace-nowrap tabular-nums', state === 'late' ? 'font-semibold text-bad' : 'text-ink-2')}>{f.due_date ? fmtFr(f.due_date) : '—'}</td>
                  <td className="py-2 pr-3">
                    <FqrStatePill f={f} today={today} />
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      {/* Téléphone : cartes */}
      <ul className="grid gap-1.5 md:hidden">
        {rows.map((f) => {
          const { state } = fqrState(f, today)
          return (
            <li key={f.id}>
              <Link
                to={`/fqr/f/${f.id}`}
                className={cx('fqr-card flex items-center gap-2 rounded-md border border-line-2 bg-sheet px-3 py-2', state === 'late' && 'is-late', state === 'old' && 'opacity-55')}
              >
                <FqrMark f={f} today={today} />
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-1.5 text-[0.75rem] text-ink-3">
                    <b className="text-ink">N°{String(f.number).padStart(2, '0')}</b> ind. {f.indice}
                    {f.due_date && <span className={cx('ml-auto tabular-nums', state === 'late' && 'font-semibold text-bad')}>📅 {fmtFr(f.due_date).slice(0, 5)}</span>}
                  </span>
                  <span className="block truncate text-[0.875rem] font-medium">{f.subject || 'Sans objet'}</span>
                  <span className="flex items-center gap-1.5 text-[0.75rem] text-ink-3">
                    <span className="min-w-0 truncate">{f.recipients.length ? <PartyStates f={f} today={today} /> : 'Pas encore de destinataire'}</span>
                    <span className="ml-auto">
                      <FqrStatePill f={f} today={today} />
                    </span>
                  </span>
                </span>
                <ChevronRight size={15} className="shrink-0 text-ink-3" />
              </Link>
            </li>
          )
        })}
      </ul>
    </>
  )
}
