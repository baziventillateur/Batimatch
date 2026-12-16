// Lien d'invitation d'une entreprise : …/#/cprd/rejoindre/<lien>. Sans compte : aperçu et inscription.
import { useEffect, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { Check, FolderKanban } from 'lucide-react'
import { api, errorMessage } from '../../data'
import { useAuth } from '../../data/auth'
import { pendingCprd } from '../../lib/cprd'
import { Button, EmptyState, Loading } from '../../components/ui'
import AuthPage from '../AuthPage'

function CprdInviteCard({ preview }: { preview: { company_name: string; project_name: string } | null | undefined }) {
  if (preview === null) {
    return (
      <p className="mb-5 rounded-md border border-warn/30 bg-warn-soft px-4 py-3 text-[0.9062rem] text-warn" role="status">
        Ce lien CPRD n’est plus valable. Demandez-en un nouveau à l’entreprise générale ; vous pouvez tout de même créer votre compte.
      </p>
    )
  }
  return (
    <div className="invite mb-5 p-3.5" role="status" aria-live="polite">
      <div className="relative z-[1] flex items-center gap-3">
        <span className="invite-logo">
          <FolderKanban size={20} />
        </span>
        <div className="min-w-0 flex-1">
          {preview ? (
            <>
              <p className="flex items-center gap-1.5 text-[0.75rem] font-semibold text-marker">
                <span className="invite-check">
                  <Check size={12} strokeWidth={3.5} />
                </span>
                CPRD à remplir
              </p>
              <p className="truncate font-title text-[1.3125rem] leading-tight font-bold">{preview.project_name}</p>
              <p className="truncate text-[0.8438rem] text-white/75">Pour {preview.company_name} : la liste de vos documents et leurs dates de diffusion</p>
            </>
          ) : (
            <>
              <p className="text-[0.75rem] text-white/70">Recherche du CPRD…</p>
              <span className="invite-skel mt-1.5 block h-4 w-40" />
            </>
          )}
        </div>
      </div>
    </div>
  )
}

export default function CprdJoin() {
  const { token = '' } = useParams()
  const { userId, profile } = useAuth()
  const nav = useNavigate()
  const [preview, setPreview] = useState<{ company_name: string; project_name: string } | null | undefined>(undefined)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let alive = true
    api.cprdPreview(token).then(
      (p) => alive && setPreview(p),
      () => alive && setPreview(null),
    )
    return () => {
      alive = false
    }
  }, [token])

  useEffect(() => {
    if (!userId || !profile) {
      pendingCprd.set(token)
      return
    }
    let alive = true
    api.joinCprd(token).then(
      (id) => {
        pendingCprd.clear()
        if (alive) nav(`/cprd/s/${id}`, { replace: true })
      },
      (e) => {
        pendingCprd.clear()
        if (alive) setError(errorMessage(e))
      },
    )
    return () => {
      alive = false
    }
  }, [userId, profile, token, nav])

  if (!userId) return <AuthPage invite={<CprdInviteCard preview={preview} />} />
  if (error) {
    return (
      <EmptyState title="Impossible d’ouvrir ce CPRD" action={<Button onClick={() => nav('/cprd')}>Voir mes CPRD</Button>}>
        {error}
      </EmptyState>
    )
  }
  return <Loading label="Ouverture du CPRD" />
}
