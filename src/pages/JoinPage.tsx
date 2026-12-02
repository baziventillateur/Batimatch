import { useEffect, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { api, errorMessage } from '../data'
import { pendingCode, useAuth } from '../data/auth'
import { Button, EmptyState, Loading } from '../components/ui'
import AuthPage from './AuthPage'

/** Lien d'invitation : …/#/rejoindre/K7M4QX */
export default function JoinPage() {
  const { code = '' } = useParams()
  const { userId, profile, mode, setMode } = useAuth()
  const nav = useNavigate()
  const [error, setError] = useState<string | null>(null)

  if (!userId) pendingCode.set(code)

  useEffect(() => {
    if (!userId || !profile || mode !== 'company') return
    let alive = true
    api
      .joinProject(code)
      .then((pid) => {
        pendingCode.clear()
        if (alive) nav(`/p/${pid}`, { replace: true })
      })
      .catch((e) => alive && setError(errorMessage(e)))
    return () => {
      alive = false
    }
  }, [userId, profile, mode, code, nav])

  if (!userId) return <AuthPage />
  if (profile && mode === 'buyer') {
    return (
      <EmptyState
        title="Ce lien est une invitation à chiffrer"
        action={
          <span className="flex flex-wrap justify-center gap-2">
            <Button variant="ghost" onClick={() => nav('/')}>
              Revenir à mes projets
            </Button>
            <Button variant="primary" className="cta-pulse" onClick={() => setMode('company')}>
              Passer en mode Chiffrage et rejoindre
            </Button>
          </span>
        }
      >
        Vous êtes en mode Consultation. Pour répondre à ce projet, passez en mode Chiffrage : vos propres projets restent intacts.
      </EmptyState>
    )
  }
  if (error) {
    return (
      <EmptyState title="Impossible de rejoindre ce projet" action={<Button onClick={() => nav('/')}>Saisir un autre code</Button>}>
        {error}
      </EmptyState>
    )
  }
  return <Loading label="Accès au projet" />
}
