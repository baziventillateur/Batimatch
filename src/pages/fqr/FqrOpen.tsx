// Lien d'une FQR reçue par e-mail, sans être connecté : aperçu (projet, n°), puis connexion ou inscription
// avec l'adresse qui a reçu l'e-mail ; ensuite, la fiche s'ouvre.
import { useEffect, useState } from 'react'
import { useParams } from 'react-router-dom'
import { Check, FileQuestion } from 'lucide-react'
import { pendingFqr } from '../../lib/fqr'
import { api } from '../../data'
import AuthPage from '../AuthPage'

export default function FqrOpen() {
  const { id = '' } = useParams()
  const [preview, setPreview] = useState<{ project_name: string; number: number } | null | undefined>(undefined)
  useEffect(() => {
    pendingFqr.set(id)
    api.fqrPreview(id).then(setPreview, () => setPreview(null))
  }, [id])
  return (
    <AuthPage
      invite={
        preview === null ? (
          <p className="mb-5 rounded-md border border-warn/30 bg-warn-soft px-4 py-3 text-[0.9062rem] text-warn" role="status">
            Ce lien de FQR n’est plus valable. Connectez-vous pour voir les FQR qui vous sont adressées.
          </p>
        ) : (
          <div className="invite mb-5 p-3.5" role="status" aria-live="polite">
            <div className="relative z-[1] flex items-center gap-3">
              <span className="invite-logo">
                <FileQuestion size={20} />
              </span>
              <div className="min-w-0 flex-1">
                {preview ? (
                  <>
                    <p className="flex items-center gap-1.5 text-[0.75rem] font-semibold text-marker">
                      <span className="invite-check">
                        <Check size={12} strokeWidth={3.5} />
                      </span>
                      FQR N°{String(preview.number).padStart(2, '0')} à consulter
                    </p>
                    <p className="truncate font-title text-[1.3125rem] leading-tight font-bold">{preview.project_name}</p>
                    <p className="truncate text-[0.8438rem] text-white/75">Connectez-vous avec l’adresse qui a reçu l’e-mail</p>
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
}
