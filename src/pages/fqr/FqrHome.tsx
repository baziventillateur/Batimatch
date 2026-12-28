// Accueil des FQR : les FQR à répondre (destinataire) et les projets où l'on suit des FQR (équipe du projet)
import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { ChevronRight } from 'lucide-react'
import { api, errorMessage } from '../../data'
import type { FqrProjectInfo } from '../../data/backend'
import { todayIso, fmtFr } from '../../lib/cprd'
import { useAuth } from '../../data/auth'
import { fqrKpis, myFqrState, partyLabel, type FqrItem } from '../../lib/fqr'
import { ErrorBox, Loading, cx } from '../../components/ui'
import { StateMark } from '../cprd/parts'
import { FqrMark, FqrStatePill } from './parts'

export default function FqrHome() {
  const today = todayIso()
  const [projects, setProjects] = useState<FqrProjectInfo[] | null>(null)
  const [items, setItems] = useState<FqrItem[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [allDone, setAllDone] = useState(false)
  const { mode } = useAuth()
  const load = () => {
    api.fqrProjects().then(setProjects, (e) => setError(errorMessage(e)))
    api.listFqr().then(setItems, (e) => setError(errorMessage(e)))
  }
  useEffect(load, [])
  const toAnswer = useMemo(
    () =>
      // Sa propre réponse à donner (pas l'état d'ensemble : une maîtrise d'œuvre qui a répondu n'a plus rien à faire)
      (items ?? []).filter((f) => {
        if (f.role !== 'recipient' || f.replaced_by) return false
        const s = myFqrState(f, today)
        return s === 'todo' || s === 'late'
      }),
    [items, today],
  )
  const answered = (items ?? []).filter((f) => f.role === 'recipient' && !toAnswer.includes(f) && !f.replaced_by)

  if (error && !items) return <ErrorBox message={error} onRetry={load} />
  if (!projects || !items) return <Loading label="Chargement des FQR" />

  return (
    <div className="mx-auto flex max-w-[960px] flex-col gap-4">
      <div>
        <h1 className="font-title text-[1.75rem] leading-none font-bold sm:text-[2rem]">FQR</h1>
        <p className="mt-1.5 max-w-[64ch] text-[0.875rem] text-ink-2">
          {projects.length
            ? 'Fiches question réponse : posez vos questions à la maîtrise d’œuvre et au maître d’ouvrage, ils répondent dans la fiche, vous suivez les retards.'
            : 'Répondez ici aux FQR qui vous sont adressées : texte, images ou plans, directement dans la fiche.'}
        </p>
      </div>

      {toAnswer.length > 0 && (
        <section className="grid gap-2">
          <h2 className="text-[0.9375rem] font-bold">💬 À répondre ({toAnswer.length})</h2>
          <ul className="grid gap-1.5">
            {toAnswer.map((f) => (
              <li key={f.id}>
                <Link
                  to={`/fqr/f/${f.id}`}
                  className={cx('flex items-center gap-2.5 rounded-md border bg-sheet px-3 py-2.5 hover:border-plan', myFqrState(f, today) === 'late' ? 'border-bad/40' : 'border-line-2')}
                >
                  <FqrMark f={f} today={today} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[0.75rem] text-ink-3">
                      {f.project_name} · N°{String(f.number).padStart(2, '0')} · pour {f.my_parties?.map(partyLabel).join(', ')}
                    </span>
                    <span className="block truncate text-[0.9062rem] font-semibold">{f.subject || 'FQR'}</span>
                  </span>
                  <span className="hidden text-right text-[0.75rem] text-ink-3 sm:block">{f.due_date ? `Retour le ${fmtFr(f.due_date)}` : ''}</span>
                  <FqrStatePill f={f} today={today} />
                  <ChevronRight size={15} className="text-ink-3" />
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      {!projects.length && !items.length && (
        <p className="rounded-md border border-dashed border-line bg-sheet px-4 py-5 text-[0.875rem] text-ink-2">
          Aucune FQR pour le moment. Si une FQR vous a été adressée, ouvrez le lien reçu par e-mail.
          {mode === 'buyer' && (
            <>
              {' '}
              Pour en rédiger, créez d’abord votre projet dans{' '}
              <Link to="/" className="font-semibold text-plan hover:underline">
                Consultation
              </Link>
              .
            </>
          )}
        </p>
      )}

      {projects.length > 0 && (
        <section className="grid gap-2">
          <h2 className="text-[0.9375rem] font-bold">📁 Mes projets</h2>
          {projects.length ? (
            <ul className="grid gap-1.5 sm:grid-cols-2">
              {projects.map((p) => {
                const k = fqrKpis(
                  items.filter((f) => f.project_id === p.id),
                  today,
                )
                return (
                  <li key={p.id}>
                    <Link to={`/fqr/p/${p.id}`} className="flex items-center gap-2 rounded-md border border-line-2 bg-sheet px-3 py-2.5 hover:border-plan">
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[0.9375rem] font-semibold">{p.name}</span>
                        <span className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[0.75rem] text-ink-3">
                          {k.total === 0 ? (
                            'Pas encore de FQR'
                          ) : (
                            <>
                              <span>{k.total} FQR</span>
                              {k.late > 0 && (
                                <span className="inline-flex items-center gap-1 font-semibold text-bad">
                                  <StateMark kind="late" /> {k.late} en retard
                                </span>
                              )}
                              {k.waiting > 0 && (
                                <span className="inline-flex items-center gap-1">
                                  <StateMark kind="review" /> {k.waiting} en attente
                                </span>
                              )}
                              {k.answered > 0 && (
                                <span className="inline-flex items-center gap-1">
                                  <StateMark kind="ok" /> {k.answered} répondue{k.answered > 1 ? 's' : ''}
                                </span>
                              )}
                            </>
                          )}
                        </span>
                      </span>
                      <ChevronRight size={15} className="text-ink-3" />
                    </Link>
                  </li>
                )
              })}
            </ul>
          ) : null}
        </section>
      )}

      {answered.length > 0 && (
        <details className="rounded-md border border-line-2 bg-sheet px-3 py-2">
          <summary className="cursor-pointer text-[0.875rem] font-semibold text-ink-2">FQR déjà répondues ou clôturées ({answered.length})</summary>
          <ul className="mt-2 grid gap-1">
            {(allDone ? answered.slice(0, 100) : answered.slice(0, 5)).map((f) => (
              <li key={f.id}>
                <Link to={`/fqr/f/${f.id}`} className="flex items-center gap-2 py-1 text-[0.8438rem] hover:text-plan">
                  <FqrMark f={f} today={today} />
                  <span className="min-w-0 flex-1 truncate">
                    {f.project_name} · N°{String(f.number).padStart(2, '0')} · {f.subject}
                  </span>
                  <FqrStatePill f={f} today={today} />
                </Link>
              </li>
            ))}
          </ul>
          {answered.length > 5 && !allDone && (
            <button type="button" className="mt-1 text-[0.8125rem] font-semibold text-plan hover:underline" onClick={() => setAllDone(true)}>
              Tout voir ({answered.length})
            </button>
          )}
        </details>
      )}
    </div>
  )
}
