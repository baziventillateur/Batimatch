// Accord donné à un connecteur (Claude) pour agir avec ce compte : écran ouvert par Supabase Auth
// (serveur OAuth) avec ?authorization_id=… ; on autorise ou on annule, puis on repart chez le client.
import { useEffect, useState } from 'react'
import { ShieldCheck } from 'lucide-react'
import { api, errorMessage } from '../data'
import { Button, Spinner } from '../components/ui'

export const oauthRequestId = () => new URLSearchParams(window.location.search).get('authorization_id') ?? ''

export default function OAuthConsent({ email }: { email: string }) {
  const id = oauthRequestId()
  const [client, setClient] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    let on = true
    api.oauthRequest(id).then(
      (d) => {
        if (!on) return
        // Déjà accordé à ce client : on repart tout de suite
        if (d.redirect) window.location.href = d.redirect
        else setClient(d.client || 'Claude')
      },
      (e) => on && setError(errorMessage(e) || 'Demande de connexion invalide ou expirée.'),
    )
    return () => {
      on = false
    }
  }, [id])
  const decide = async (approve: boolean) => {
    setBusy(true)
    try {
      window.location.href = await api.oauthDecide(id, approve)
    } catch (e) {
      setBusy(false)
      setError(errorMessage(e) || 'La connexion a échoué. Relancez-la depuis Claude.')
    }
  }
  return (
    <main className="grid min-h-dvh place-items-center p-4">
      <div className="panel grid w-full max-w-[420px] gap-3 p-5">
        <p className="font-title text-[1.5rem] leading-none font-bold">Batimatch</p>
        {error ? (
          <>
            <p className="text-[0.875rem] text-bad" role="alert">
              {error}
            </p>
            <a href="/" className="text-[0.875rem] font-semibold text-plan hover:underline">
              Ouvrir Batimatch
            </a>
          </>
        ) : !client ? (
          <p className="flex items-center gap-2 text-[0.875rem] text-ink-2">
            <Spinner /> Vérification de la demande…
          </p>
        ) : (
          <>
            <h1 className="text-[1.0625rem] font-semibold">Autoriser {client} à se connecter à Batimatch ?</h1>
            <p className="flex gap-2 text-[0.875rem] text-ink-2">
              <ShieldCheck size={18} className="mt-0.5 shrink-0 text-plan" />
              <span>
                {client} pourra lire vos FQR et vos CPRD avec vos droits. Il ne crée, n’envoie et ne relance que si vous désactivez la « lecture seule » dans votre profil, et jamais sans votre accord sur
                un récapitulatif.
              </span>
            </p>
            <p className="text-[0.75rem] text-ink-3">Aucune suppression. Pas d’accès aux consultations ni aux budgets. Vous pouvez couper l’accès à tout moment.</p>
            <p className="text-[0.75rem] text-ink-3">
              Compte : <b className="text-ink">{email}</b>
            </p>
            <div className="flex justify-end gap-2 pt-1">
              <Button variant="ghost" disabled={busy} onClick={() => void decide(false)}>
                Annuler
              </Button>
              <Button variant="primary" disabled={busy} icon={busy ? <Spinner /> : undefined} onClick={() => void decide(true)}>
                Autoriser
              </Button>
            </div>
          </>
        )}
      </div>
    </main>
  )
}
