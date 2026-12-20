// Invitation dans l'équipe CPRD d'un projet : …/#/cprd/equipe/<lien>. Sans compte : aperçu, connexion ou inscription
// avec l'adresse invitée ; ensuite, l'équipe du projet.
import { useEffect, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { Check, UsersRound } from 'lucide-react'
import { api, errorMessage } from '../../data'
import { useAuth } from '../../data/auth'
import { Button, EmptyState, Loading } from '../../components/ui'
import AuthPage from '../AuthPage'

const PENDING = 'batimatch:cprd-team'
export const pendingTeam = {
  get: () => {
    try {
      return sessionStorage.getItem(PENDING)
    } catch {
      return null
    }
  },
  set: (t: string) => {
    try {
      sessionStorage.setItem(PENDING, t)
    } catch {
      /* ignoré */
    }
  },
  clear: () => {
    try {
      sessionStorage.removeItem(PENDING)
    } catch {
      /* ignoré */
    }
  },
}

type Preview = { project_name: string; email: string; role: 'admin' | 'member'; taken: boolean } | null

export default function CprdTeamJoin() {
  const { token = '' } = useParams()
  const { userId, profile } = useAuth()
  const nav = useNavigate()
  const [preview, setPreview] = useState<Preview | undefined>(undefined)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    api.cprdTeamPreview(token).then(setPreview, () => setPreview(null))
  }, [token])

  useEffect(() => {
    if (!userId || !profile) {
      pendingTeam.set(token)
      return
    }
    let alive = true
    api.joinCprdTeam(token).then(
      (pid) => {
        pendingTeam.clear()
        if (alive) nav(`/cprd/p/${pid}`, { replace: true })
      },
      (e) => {
        pendingTeam.clear()
        if (alive) setError(errorMessage(e))
      },
    )
    return () => {
      alive = false
    }
  }, [userId, profile, token, nav])

  if (!userId)
    return (
      <AuthPage
        invite={
          preview === null ? (
            <p className="mb-5 rounded-md border border-warn/30 bg-warn-soft px-4 py-3 text-[0.9062rem] text-warn" role="status">
              Cette invitation n’est plus valable. Demandez-en une nouvelle à l’administrateur du projet.
            </p>
          ) : (
            <div className="invite mb-5 p-3.5" role="status" aria-live="polite">
              <div className="relative z-[1] flex items-center gap-3">
                <span className="invite-logo">
                  <UsersRound size={20} />
                </span>
                <div className="min-w-0 flex-1">
                  {preview ? (
                    <>
                      <p className="flex items-center gap-1.5 text-[0.75rem] font-semibold text-marker">
                        <span className="invite-check">
                          <Check size={12} strokeWidth={3.5} />
                        </span>
                        Équipe CPRD · {preview.role === 'admin' ? 'administrateur' : 'collaborateur'}
                      </p>
                      <p className="truncate font-title text-[1.3125rem] leading-tight font-bold">{preview.project_name}</p>
                      <p className="truncate text-[0.8438rem] text-white/75">Connectez-vous avec {preview.email}</p>
                    </>
                  ) : (
                    <span className="invite-skel mt-1.5 block h-4 w-40" />
                  )}
                </div>
              </div>
            </div>
          )
        }
      />
    )
  if (error)
    return (
      <EmptyState title="Impossible de rejoindre l’équipe" action={<Button onClick={() => nav('/cprd')}>Voir mes CPRD</Button>}>
        {error}
      </EmptyState>
    )
  return <Loading label="Ouverture de l’équipe" />
}
