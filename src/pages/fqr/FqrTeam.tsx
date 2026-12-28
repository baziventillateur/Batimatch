// Équipe des FQR d'un projet : les collaborateurs (rédigent, envoient, suivent les FQR — même équipe que le CPRD)
// et l'annuaire des intervenants (maîtrise d'œuvre, maître d'ouvrage, bureau de contrôle…), qui répondent seulement :
// ils sont proposés d'un geste dans les destinataires d'une FQR.
import { useCallback, useEffect, useState } from 'react'
import { Trash2, UserPlus } from 'lucide-react'
import { api, errorMessage } from '../../data'
import { useAuth } from '../../data/auth'
import type { FqrProjectInfo } from '../../data/backend'
import type { CprdMember } from '../../lib/cprd'
import { COPY_PARTY, FQR_PARTIES, normalizeFqrCodes, partyLabel, recipientLabel, type FqrRecipient } from '../../lib/fqr'
import { Button, Spinner } from '../../components/ui'
import { TeamTab } from '../cprd/CprdTeam'
import { InfoTip } from '../cprd/IndiceDialog'

export default function FqrTeam({ info, onChange }: { info: FqrProjectInfo; onChange: () => void }) {
  const { userId } = useAuth()
  const [team, setTeam] = useState<CprdMember[] | null>(null)
  const [toast, setToast] = useState<string | null>(null)
  const loadTeam = useCallback(() => {
    api.listCprdTeam(info.id).then(setTeam, () => setTeam([]))
  }, [info.id])
  useEffect(loadTeam, [loadTeam])
  useEffect(() => {
    if (!toast) return
    const t = window.setTimeout(() => setToast(null), 3000)
    return () => window.clearTimeout(t)
  }, [toast])
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
      {team ? (
        <TeamTab
          title="Collaborateurs"
          memberHint="Rédige et suit les FQR"
          help="Ils rédigent, envoient et suivent les FQR du projet (sans accès aux DPGF, offres ni budgets). C’est la même équipe que pour le CPRD : une invitation vaut pour les deux. Administrateur : réglages et équipe en plus."
          projectId={info.id}
          team={team}
          sheets={[]}
          admin={info.admin}
          meId={userId ?? ''}
          onChanged={loadTeam}
          onToast={setToast}
        />
      ) : (
        <Spinner />
      )}
      {toast && (
        <p className="text-[0.8125rem] text-good" role="status">
          {toast}
        </p>
      )}
      <PeopleCard info={info} onChange={onChange} />
    </div>
  )
}

/** Intervenants : répondent aux FQR (ou les reçoivent en copie), sans accès au reste du projet */
function PeopleCard({ info, onChange }: { info: FqrProjectInfo; onChange: () => void }) {
  const people = info.codes.people ?? []
  const [row, setRow] = useState<FqrRecipient>({ email: '', name: '', company: '', party: 'MOE' })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [adding, setAdding] = useState(false)
  const [all, setAll] = useState(false)
  // Retrait annulable quelques secondes
  const [removed, setRemoved] = useState<{ p: FqrRecipient; list: FqrRecipient[] } | null>(null)
  useEffect(() => {
    if (!removed) return
    const t = window.setTimeout(() => setRemoved(null), 6000)
    return () => window.clearTimeout(t)
  }, [removed])
  const valid = /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(row.email.trim())
  const save = async (list: FqrRecipient[]) => {
    setBusy(true)
    setError(null)
    try {
      await api.setFqrCodes(info.id, normalizeFqrCodes({ ...info.codes, people: list }))
      onChange()
      return true
    } catch (e) {
      setError(errorMessage(e))
      return false
    } finally {
      setBusy(false)
    }
  }
  const add = async () => {
    if (!valid) return
    const email = row.email.trim().toLowerCase()
    const next = [...people.filter((p) => p.email !== email), { ...row, email, name: row.name.trim(), company: row.company?.trim() || undefined }]
    if (await save(next)) {
      setRow({ email: '', name: '', company: '', party: row.party })
      setAdding(false)
    }
  }
  return (
    <section className="grid min-w-0 grid-cols-1 gap-2.5 rounded-lg border border-line-2 bg-sheet p-3 sm:p-4">
      <div className="flex items-start gap-1">
        <h2 className="font-title text-[1.125rem] font-bold">
          🏛️ Intervenants <span className="text-[0.8125rem] font-normal text-ink-3">· répondent seulement</span>
        </h2>
        <InfoTip>
          Ils répondent seulement : ils ouvrent la FQR depuis le lien reçu par e-mail et répondent dans le bloc de leur rôle. Ajoutez-les une fois ici, puis choisissez-les d’un geste dans les
          destinataires de chaque FQR.
        </InfoTip>
        {info.admin && !adding && (
          <Button size="sm" className="ml-auto" icon={<UserPlus size={14} />} onClick={() => setAdding(true)}>
            Intervenant
          </Button>
        )}
      </div>
      {people.length ? (
        <ul className="grid gap-1">
          {(all ? people : people.slice(0, 5)).map((p) => (
            <li key={p.email} className="flex min-w-0 items-center gap-2 rounded-md border border-line-2 px-2.5 py-1.5">
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[0.875rem] font-semibold">{recipientLabel(p)}</span>
                <span className="block truncate text-[0.75rem] text-ink-3">{p.email}</span>
              </span>
              <span className="shrink-0 rounded-full bg-paper px-1.5 text-[0.75rem] text-ink-2">{p.party === COPY_PARTY ? '📨 Copie' : p.party}</span>
              {info.admin && (
                <button
                  type="button"
                  className="grid size-7 shrink-0 place-items-center rounded text-ink-3 hover:text-bad"
                  aria-label={`Retirer ${recipientLabel(p)}`}
                  disabled={busy}
                  onClick={() => void save(people.filter((x) => x.email !== p.email)).then((ok) => ok && setRemoved({ p, list: people }))}
                >
                  <Trash2 size={13} />
                </button>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p className="rounded-md bg-paper px-3 py-2 text-[0.8125rem] text-ink-2">Aucun intervenant pour l’instant : la maîtrise d’œuvre, le maître d’ouvrage, le bureau de contrôle…</p>
      )}
      {people.length > 5 && !all && (
        <button type="button" className="justify-self-start text-[0.75rem] font-semibold text-plan hover:underline" onClick={() => setAll(true)}>
          Tout voir ({people.length})
        </button>
      )}
      {removed && (
        <p className="flex items-center gap-2 rounded-md bg-paper px-3 py-1.5 text-[0.8125rem] text-ink-2" role="status">
          {recipientLabel(removed.p)} retiré.
          <button type="button" className="font-semibold text-plan hover:underline" onClick={() => void save(removed.list).then(() => setRemoved(null))}>
            Annuler
          </button>
        </p>
      )}
      {info.admin && adding ? (
        <form
          className="grid gap-1.5 rounded-md border border-dashed border-line p-2 sm:grid-cols-[1.3fr_1fr_0.8fr_0.9fr_auto] sm:items-center"
          onSubmit={(e) => {
            e.preventDefault()
            void add()
          }}
        >
          <input className="field py-1.5" type="email" placeholder="adresse@moe.fr" value={row.email} onChange={(e) => setRow({ ...row, email: e.target.value })} aria-label="Adresse e-mail" />
          <input className="field py-1.5" placeholder="Prénom Nom" value={row.name} onChange={(e) => setRow({ ...row, name: e.target.value })} aria-label="Nom" />
          <input className="field py-1.5" placeholder="Société" value={row.company ?? ''} onChange={(e) => setRow({ ...row, company: e.target.value })} aria-label="Société" />
          <select className="field py-1.5" value={row.party} onChange={(e) => setRow({ ...row, party: e.target.value })} aria-label="Rôle">
            {FQR_PARTIES.map((p) => (
              <option key={p.key} value={p.key}>
                {p.label}
              </option>
            ))}
            <option value={COPY_PARTY}>📨 {partyLabel(COPY_PARTY)}</option>
          </select>
          <span className="flex items-center gap-1">
            <Button type="submit" size="sm" variant="primary" icon={busy ? <Spinner /> : <UserPlus size={14} />} disabled={!valid || busy}>
              Ajouter
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setAdding(false)}>
              Annuler
            </Button>
          </span>
        </form>
      ) : (
        !info.admin && <p className="text-[0.75rem] text-ink-3">Seul un administrateur du projet modifie la liste des intervenants.</p>
      )}
      {error && <p className="text-[0.8125rem] text-bad">{error}</p>}
    </section>
  )
}
