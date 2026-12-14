import { useCallback, useEffect, useState } from 'react'
import { EyeOff, Globe2, Lock, MessageCircleQuestionMark, Pencil, Send, Trash2 } from 'lucide-react'
import { api, errorMessage } from '../data'
import type { QuestionRow } from '../data/rows'
import { REFRESH_EVENT } from './Bell'
import { Button, CompanyLogo, IconButton, Spinner, Toggle, cx } from './ui'
import { ask, notice } from './confirm'

const when = (iso: string) => new Date(iso).toLocaleString('fr-FR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })

/** Questions du lot, rechargées à chaque alerte reçue et toutes les 30 secondes tant que la page est ouverte */
export function useQuestions(lotId: string) {
  const [items, setItems] = useState<QuestionRow[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const load = useCallback(() => {
    api.listQuestions(lotId).then(
      (r) => {
        setItems(r)
        setError(null)
      },
      (e) => setError(errorMessage(e)),
    )
  }, [lotId])
  useEffect(() => {
    load()
    const t = setInterval(() => document.visibilityState === 'visible' && load(), 30_000)
    window.addEventListener(REFRESH_EVENT, load)
    return () => {
      clearInterval(t)
      window.removeEventListener(REFRESH_EVENT, load)
    }
  }, [load])
  return { items, error, load }
}

/**
 * Questions-réponses d'un lot.
 * Entreprise : pose ses questions pendant le chiffrage ; voit ses échanges et ceux que l'acheteur a publiés (anonymes).
 * Acheteur : répond, et choisit de publier ou non chaque échange pour toutes les entreprises du lot.
 */
export function Questions({ lotId, buyer, open = true }: { lotId: string; buyer: boolean; open?: boolean }) {
  const { items, error, load } = useQuestions(lotId)
  const mine = items?.filter((q) => q.mine) ?? []
  const shared = items?.filter((q) => !q.mine) ?? []
  const pending = items?.filter((q) => !q.answer) ?? []
  // Arrivée depuis une alerte (…#questions) : on amène le bloc à l'écran
  const loaded = items !== null
  useEffect(() => {
    if (loaded && window.location.hash.endsWith('#questions')) document.getElementById('questions')?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }, [loaded])

  return (
    <section id="questions" className="panel scroll-mt-20" aria-labelledby={`qa-${lotId}`}>
      <header className="flex flex-wrap items-start justify-between gap-2 border-b border-line-2 px-4 py-3">
        <div className="min-w-0">
          <h2 id={`qa-${lotId}`} className="font-title text-[1.25rem] leading-tight font-semibold">
            {buyer ? 'Questions des entreprises' : 'Questions à l’acheteur'}
          </h2>
          <p className="text-[0.8125rem] text-ink-2">
            {buyer
              ? pending.length
                ? `${pending.length} question${pending.length > 1 ? 's' : ''} en attente de réponse`
                : 'Répondez en privé, ou publiez l’échange pour toutes les entreprises du lot (sans le nom de l’auteur).'
              : 'Seul l’acheteur lit votre question. S’il juge l’échange utile à tous, il peut le publier sans votre nom.'}
          </p>
        </div>
      </header>
      {error && <p className="px-4 py-3 text-[0.875rem] text-bad">{error}</p>}
      {!items && !error && (
        <p className="flex items-center gap-2 px-4 py-4 text-[0.875rem] text-ink-2">
          <Spinner /> Chargement…
        </p>
      )}

      {!buyer && open && <AskBox lotId={lotId} onSent={load} />}

      {items && items.length === 0 && (
        <p className="px-4 py-4 text-[0.875rem] text-ink-3">{buyer ? 'Aucune question pour l’instant. Les entreprises acceptées sur le lot peuvent vous en poser pendant leur chiffrage.' : 'Aucune question posée sur ce lot.'}</p>
      )}

      {buyer ? (
        <ul>
          {[...pending, ...(items ?? []).filter((q) => q.answer)].map((q) => (
            <BuyerItem key={q.id} q={q} onChange={load} />
          ))}
        </ul>
      ) : (
        <>
          {mine.length > 0 && (
            <ul>
              {mine.map((q) => (
                <CompanyItem key={q.id} q={q} onChange={load} />
              ))}
            </ul>
          )}
          {shared.length > 0 && (
            <>
              <p className="flex items-center gap-1.5 border-t border-line-2 bg-paper/60 px-4 py-1.5 text-[0.8125rem] font-semibold text-ink-2">
                <Globe2 size={14} /> Réponses publiées pour toutes les entreprises
              </p>
              <ul>
                {shared.map((q) => (
                  <CompanyItem key={q.id} q={q} onChange={load} />
                ))}
              </ul>
            </>
          )}
        </>
      )}
    </section>
  )
}

function AskBox({ lotId, onSent }: { lotId: string; onSent: () => void }) {
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const send = async () => {
    if (text.trim().length < 3) return
    setBusy(true)
    setError(null)
    try {
      await api.askQuestion(lotId, text)
      setText('')
      onSent()
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="border-b border-line-2 p-3">
      <label htmlFor={`ask-${lotId}`} className="sr-only">
        Votre question
      </label>
      <textarea
        id={`ask-${lotId}`}
        rows={2}
        className="field w-full resize-y text-[0.9062rem]"
        placeholder="Ex. Le forage est-il prévu en Ø 64 ou Ø 76 ? L’accès des engins se fait-il par la rue ?"
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => (e.metaKey || e.ctrlKey) && e.key === 'Enter' && send()}
        maxLength={4000}
      />
      {error && <p className="mt-1 text-[0.8125rem] text-bad">{error}</p>}
      <div className="mt-2 flex items-center justify-between gap-2">
        <span className="text-[0.75rem] text-ink-3">L’acheteur est prévenu par e-mail.</span>
        <Button size="sm" variant="primary" icon={busy ? <Spinner /> : <Send size={15} />} disabled={busy || text.trim().length < 3} onClick={send}>
          Envoyer la question
        </Button>
      </div>
    </div>
  )
}

function Bubble({ who, at, children, tone }: { who: React.ReactNode; at: string | null; children: React.ReactNode; tone: 'question' | 'answer' }) {
  return (
    <div className={cx('max-w-[44rem] rounded-lg px-3 py-2', tone === 'question' ? 'bg-paper' : 'ml-4 border border-plan/20 bg-plan-soft/60 sm:ml-10')}>
      <p className="mb-0.5 flex flex-wrap items-center gap-x-2 text-[0.75rem] text-ink-3">
        <span className="font-semibold text-ink-2">{who}</span>
        {at && <span>{when(at)}</span>}
      </p>
      <p className="text-[0.9062rem] whitespace-pre-line">{children}</p>
    </div>
  )
}

function CompanyItem({ q, onChange }: { q: QuestionRow; onChange: () => void }) {
  return (
    <li className="flex flex-col gap-1.5 border-b border-line-2 px-4 py-3 last:border-0">
      <Bubble who={q.mine ? 'Votre question' : 'Question d’une entreprise'} at={q.created_at} tone="question">
        {q.question}
      </Bubble>
      {q.answer ? (
        <Bubble
          who={
            <>
              Réponse de l’acheteur
              {q.mine && (q.is_public ? <span className="ml-1.5 inline-flex items-center gap-1 font-normal text-plan"><Globe2 size={12} /> publiée pour tous, sans votre nom</span> : <span className="ml-1.5 inline-flex items-center gap-1 font-normal"><Lock size={12} /> privée</span>)}
            </>
          }
          at={q.answered_at}
          tone="answer"
        >
          {q.answer}
        </Bubble>
      ) : (
        <p className="flex items-center gap-2 text-[0.8125rem] text-ink-3">
          <MessageCircleQuestionMark size={14} /> En attente de réponse
          {q.mine && (
            <button
              type="button"
              className="ml-auto inline-flex items-center gap-1 text-ink-3 hover:text-bad"
              onClick={async () => {
                if (!(await ask('Retirer cette question ?'))) return
                await api.deleteQuestion(q.id).catch((e) => notice(errorMessage(e)))
                onChange()
              }}
            >
              <Trash2 size={13} /> Retirer
            </button>
          )}
        </p>
      )}
    </li>
  )
}

function BuyerItem({ q, onChange }: { q: QuestionRow; onChange: () => void }) {
  const [editing, setEditing] = useState(!q.answer)
  const [text, setText] = useState(q.answer ?? '')
  const [pub, setPub] = useState(q.is_public)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const save = async () => {
    if (!text.trim()) return
    setBusy(true)
    setError(null)
    try {
      await api.answerQuestion(q.id, text, pub)
      setEditing(false)
      onChange()
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <li className={cx('flex flex-col gap-2 border-b border-line-2 px-4 py-3 last:border-0', !q.answer && 'bg-warn-soft/30')}>
      <div className="flex items-start gap-2.5">
        <CompanyLogo name={q.company_name || 'Entreprise'} url={q.company_logo} size={30} />
        <div className="min-w-0 flex-1">
          <Bubble who={q.company_name || 'Entreprise'} at={q.created_at} tone="question">
            {q.question}
          </Bubble>
        </div>
        <IconButton
          label="Supprimer la question"
          className="size-8 hover:text-bad"
          onClick={async () => {
            if (!(await ask('Supprimer cette question et sa réponse ?'))) return
            await api.deleteQuestion(q.id).catch((e) => notice(errorMessage(e)))
            onChange()
          }}
        >
          <Trash2 size={15} />
        </IconButton>
      </div>

      {editing ? (
        <div className="ml-0 flex flex-col gap-2 sm:ml-10">
          <textarea rows={3} className="field w-full resize-y text-[0.9062rem]" placeholder="Votre réponse" value={text} onChange={(e) => setText(e.target.value)} maxLength={8000} autoFocus={!!q.answer} />
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Toggle checked={pub} onChange={setPub} label="Publier pour toutes les entreprises du lot (sans le nom de l’auteur)" />
            <div className="flex gap-2">
              {q.answer && (
                <Button size="sm" variant="ghost" onClick={() => (setEditing(false), setText(q.answer ?? ''), setPub(q.is_public))}>
                  Annuler
                </Button>
              )}
              <Button size="sm" variant="primary" icon={busy ? <Spinner /> : <Send size={15} />} disabled={busy || !text.trim()} onClick={save}>
                {q.answer ? 'Enregistrer' : pub ? 'Répondre et publier' : 'Répondre en privé'}
              </Button>
            </div>
          </div>
          {error && <p className="text-[0.8125rem] text-bad">{error}</p>}
        </div>
      ) : (
        <div className="flex flex-col gap-1.5 sm:ml-10">
          <Bubble who="Votre réponse" at={q.answered_at} tone="answer">
            {q.answer}
          </Bubble>
          <div className="ml-4 flex flex-wrap items-center gap-x-3 gap-y-1 sm:ml-10">
            <button
              type="button"
              className={cx('inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[0.8125rem] font-medium', q.is_public ? 'bg-plan-soft text-plan-dark' : 'bg-paper text-ink-2')}
              title={q.is_public ? 'Rendre privée' : 'Publier pour toutes les entreprises'}
              onClick={async () => {
                await api.setQuestionPublic(q.id, !q.is_public).catch((e) => notice(errorMessage(e)))
                onChange()
              }}
            >
              {q.is_public ? <Globe2 size={13} /> : <EyeOff size={13} />}
              {q.is_public ? 'Publiée pour toutes les entreprises' : 'Privée : seule l’entreprise la voit'}
            </button>
            <button type="button" className="inline-flex items-center gap-1 text-[0.8125rem] text-ink-2 hover:text-ink" onClick={() => setEditing(true)}>
              <Pencil size={13} /> Modifier
            </button>
          </div>
        </div>
      )}
    </li>
  )
}
