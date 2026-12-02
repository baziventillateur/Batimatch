import { useEffect, useState } from 'react'
import { api, errorMessage } from '../data'
import type { AdminAudience as Data } from '../data/backend'
import { ErrorBox, Loading } from '../components/ui'

function Kpi({ label, value, note }: { label: string; value: number; note?: string }) {
  return (
    <div className="rounded-md border border-line bg-sheet px-3 py-2.5">
      <p className="text-[0.75rem] text-ink-3">{label}</p>
      <p className="num text-[1.5rem] leading-tight font-bold">{value.toLocaleString('fr-FR')}</p>
      {note && <p className="text-[0.75rem] text-ink-3">{note}</p>}
    </div>
  )
}

/** Chiffres d'usage et d'audience (comptage maison, sans cookie) */
export default function AdminAudience() {
  const [d, setD] = useState<Data | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [all, setAll] = useState(false)
  const load = () => {
    setError(null)
    api.adminAudience().then(setD, (e) => setError(errorMessage(e)))
  }
  useEffect(load, [])
  if (error) return <ErrorBox message={error} onRetry={load} />
  if (!d) return <Loading />
  const max = Math.max(1, ...d.days.map((x) => x.n))
  const sources = all ? d.sources : d.sources.slice(0, 5)
  return (
    <div className="grid gap-4">
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <Kpi label="Comptes" value={d.accounts} note={`dont ${d.buyers} en Consultation`} />
        <Kpi label="Projets" value={d.projects} note="hors exemples" />
        <Kpi label="Abonnés Pro" value={d.pro} />
        <Kpi label="Inscriptions" value={d.signups30} note="30 derniers jours" />
        <Kpi label="Visites" value={d.d7} note="7 derniers jours" />
        <Kpi label="Visites" value={d.d30} note="30 derniers jours" />
        <Kpi label="Sur mobile" value={d.mobile30} note="30 derniers jours" />
        <Kpi label="Liens d’invitation ouverts" value={d.invites30} note="30 derniers jours" />
      </div>
      <section className="rounded-md border border-line bg-sheet p-3">
        <h2 className="mb-2 text-[0.875rem] font-semibold">Visites par jour, 14 derniers jours</h2>
        <div className="flex h-24 items-end gap-[2px]" role="img" aria-label={`Visites par jour, maximum ${max}`}>
          {d.days.map((x) => (
            <span key={x.day} title={`${new Date(x.day).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' })} : ${x.n}`} className="flex-1 rounded-t-[3px] bg-plan" style={{ height: `${Math.max(3, (x.n / max) * 100)}%`, opacity: x.n ? 1 : 0.25 }} />
          ))}
        </div>
      </section>
      <section className="rounded-md border border-line bg-sheet">
        <h2 className="border-b border-line px-3 py-2 text-[0.875rem] font-semibold">Provenance, 30 derniers jours</h2>
        {sources.length === 0 && <p className="px-3 py-3 text-[0.875rem] text-ink-3">Aucune visite comptée pour l’instant. Vos propres visites ne sont pas comptées.</p>}
        <ul>
          {sources.map((s) => (
            <li key={s.source} className="flex justify-between gap-3 border-t border-line-2 px-3 py-1.5 text-[0.875rem] first:border-0">
              <span className="truncate">{s.source}</span>
              <span className="num font-semibold">{s.n}</span>
            </li>
          ))}
        </ul>
        {d.sources.length > 5 && (
          <button type="button" className="w-full border-t border-line-2 py-2 text-[0.8125rem] font-medium text-plan" onClick={() => setAll(!all)}>
            {all ? 'Réduire' : 'Tout voir'}
          </button>
        )}
      </section>
    </div>
  )
}
