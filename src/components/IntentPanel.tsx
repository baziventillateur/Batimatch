import { useEffect, useState } from 'react'
import { Check, Send, ThumbsDown, ThumbsUp } from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import { api, errorMessage } from '../data'
import { Button, Spinner, cx } from './ui'

/**
 * Première chose attendue par l'acheteur : savoir si l'entreprise répondra au lot.
 * L'entreprise consulte le dossier, choisit, puis envoie ; le chiffrage vient ensuite.
 */
export function IntentPanel({ lotId, pid, hidden }: { lotId: string; pid: string; hidden: boolean }) {
  const nav = useNavigate()
  // undefined = lecture en cours ; null = rien à demander
  const [state, setState] = useState<'ask' | 'thanks' | null | undefined>(undefined)
  const [choice, setChoice] = useState<'yes' | 'no' | null>(null)
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let alive = true
    api
      .getMyLotAccess(lotId)
      .then((a) => alive && setState(a && a.status === 'approved' && !a.intent_at ? 'ask' : null))
      .catch(() => alive && setState(null))
    return () => {
      alive = false
    }
  }, [lotId])

  if (state === 'thanks') {
    return (
      <p className="anim-pop flex items-center gap-2 rounded-md border border-good/30 bg-good-soft px-4 py-3 text-[0.9375rem] text-good" role="status">
        <Check size={18} strokeWidth={3} /> L’acheteur est prévenu : vous répondez à ce lot. Chiffrez à votre rythme, jusqu’à la date de rendu.
      </p>
    )
  }
  if (state !== 'ask' || hidden) return null

  const send = async () => {
    setBusy(true)
    setError(null)
    try {
      if (choice === 'yes') {
        await api.confirmLotIntent(lotId)
        setState('thanks')
      } else {
        await api.declineLot(lotId, reason)
        nav(`/p/${pid}`)
      }
    } catch (e) {
      setError(errorMessage(e))
    }
    setBusy(false)
  }
  const ready = choice === 'yes' || (choice === 'no' && reason.trim().length >= 3)

  return (
    <section className="panel anim-pop border-plan/40 p-4 sm:p-5" aria-labelledby="intent-title">
      <h2 id="intent-title" className="font-title text-[1.5rem] leading-tight font-bold">
        Allez-vous répondre à ce lot ?
      </h2>
      <p className="mt-0.5 max-w-[60ch] text-[0.9062rem] text-ink-2">Parcourez le dossier ci-dessous, puis dites-le à l’acheteur : c’est la première chose qu’il attend de vous.</p>
      <div className="mt-3.5 grid gap-2.5 sm:grid-cols-2">
        {(
          [
            { v: 'yes', icon: <ThumbsUp size={20} />, t: 'Je vais répondre', d: 'Vous chiffrez ensuite à votre rythme.', on: 'border-good bg-good-soft text-good' },
            { v: 'no', icon: <ThumbsDown size={20} />, t: 'Je ne réponds pas', d: 'Un motif court est demandé.', on: 'border-ink bg-paper text-ink' },
          ] as const
        ).map((o) => (
          <button
            key={o.v}
            type="button"
            aria-pressed={choice === o.v}
            onClick={() => setChoice(o.v)}
            className={cx('flex items-center gap-3 rounded-lg border-2 p-3 text-left transition-all duration-150 active:scale-[0.98]', choice === o.v ? o.on : 'border-line hover:border-ink-3', choice === null && o.v === 'yes' && 'cta-pulse')}
          >
            <span className={cx('transition-transform', choice === o.v && 'scale-110')}>{o.icon}</span>
            <span>
              <span className="block font-semibold text-ink">{o.t}</span>
              <span className="block text-[0.8125rem] text-ink-2">{o.d}</span>
            </span>
          </button>
        ))}
      </div>
      {choice === 'no' && (
        <textarea
          autoFocus
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          rows={2}
          aria-label="Motif"
          placeholder="Motif : charge de travail, lot hors de notre périmètre, délai trop court…"
          className="anim-fade mt-2.5 w-full resize-none rounded-md border border-line bg-sheet px-3 py-2 text-[0.9375rem] focus:border-plan focus:outline-none"
        />
      )}
      {error && <p className="mt-2 text-[0.875rem] text-bad">{error}</p>}
      {choice && (
        <div className="anim-fade mt-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
          <p className="text-[0.8125rem] text-ink-3">
            {choice === 'yes' ? 'L’acheteur sera prévenu que vous répondez à ce lot.' : 'L’acheteur recevra votre décision et votre motif. Vous pourrez revenir dessus avant la date de rendu.'}
          </p>
          <Button variant="primary" className="h-11 px-5" disabled={!ready || busy} icon={busy ? <Spinner /> : <Send size={16} />} onClick={send}>
            Envoyer à l’acheteur
          </Button>
        </div>
      )}
    </section>
  )
}
