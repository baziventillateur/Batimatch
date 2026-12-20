import { useEffect, useState } from 'react'
import { Button, Dialog } from './ui'

/**
 * Confirmations et messages de l'appli, à la place des boîtes grises du navigateur :
 * même charte, bouton rouge pour ce qui supprime, « Annuler » toujours à gauche.
 */
interface Request {
  kind: 'ask' | 'notice' | 'text'
  title: string
  body: string
  ok: string
  danger: boolean
  /** Saisie demandée (kind « text ») : réponse renvoyée, ou null si annulé */
  input?: { placeholder: string; min: number; suggestions: string[] }
  resolve: (v: boolean | string | null) => void
}

let push: ((r: Request) => void) | null = null

/** « Supprimer « X » ? Détail. » : la question fait le titre, le reste le texte. */
function split(message: string): { title: string; body: string } {
  const i = message.indexOf('?')
  if (i < 0 || i === message.length - 1) return { title: message, body: '' }
  return { title: message.slice(0, i + 1).trim(), body: message.slice(i + 1).trim() }
}

/** Libellé du bouton d'action, tiré du verbe de la question. */
function verb(title: string): string {
  if (/corbeille/i.test(title)) return 'Mettre à la corbeille'
  if (/définitivement/i.test(title)) return 'Supprimer définitivement'
  const first = title.split(/\s/)[0] ?? ''
  if (/^(Supprimer|Retirer|Dépublier)$/i.test(first)) return first
  if (/^Repartir/i.test(first)) return 'Repartir à neuf'
  return 'Confirmer'
}

/** Demande une confirmation. Sans hôte monté (tests), se rabat sur la boîte du navigateur. */
export function ask(message: string, opts: { ok?: string; danger?: boolean } = {}): Promise<boolean> {
  if (!push) return Promise.resolve(typeof window !== 'undefined' && typeof window.confirm === 'function' ? window.confirm(message) : true)
  const { title, body } = split(message)
  return new Promise((resolve) => push!({ kind: 'ask', title, body, ok: opts.ok ?? verb(title), danger: opts.danger ?? true, resolve: (v) => resolve(v === true) }))
}

/** Demande un court texte (motif…). Renvoie null si annulé. */
export function askText(message: string, opts: { ok: string; placeholder?: string; min?: number; suggestions?: string[] }): Promise<string | null> {
  if (!push) return Promise.resolve(typeof window !== 'undefined' && typeof window.prompt === 'function' ? window.prompt(message) : null)
  const { title, body } = split(message)
  return new Promise((resolve) =>
    push!({ kind: 'text', title, body, ok: opts.ok, danger: false, input: { placeholder: opts.placeholder ?? '', min: opts.min ?? 1, suggestions: opts.suggestions ?? [] }, resolve: (v) => resolve(typeof v === 'string' ? v : null) }),
  )
}

/** Affiche un message (erreur le plus souvent) avec un seul bouton. */
export function notice(message: string): void {
  if (!push) {
    if (typeof window !== 'undefined' && typeof window.alert === 'function') window.alert(message)
    return
  }
  push({ kind: 'notice', title: 'Action impossible', body: message, ok: 'J’ai compris', danger: false, resolve: () => {} })
}

export function ConfirmHost() {
  const [queue, setQueue] = useState<Request[]>([])
  useEffect(() => {
    push = (r) => setQueue((q) => [...q, r])
    return () => {
      push = null
    }
  }, [])
  const cur = queue[0]
  const [text, setText] = useState('')
  const done = (v: boolean) => {
    if (!cur) return
    cur.resolve(cur.kind === 'text' ? (v ? text.trim() : null) : v)
    setText('')
    setQueue((q) => q.slice(1))
  }
  const short = cur?.kind === 'text' && text.trim().length < (cur.input?.min ?? 1)
  return (
    <Dialog
      open={!!cur}
      onClose={() => done(false)}
      title={cur?.title ?? ''}
      footer={
        cur && (
          <>
            {cur.kind !== 'notice' && (
              <Button variant="ghost" onClick={() => done(false)}>
                Annuler
              </Button>
            )}
            <Button variant={cur.danger ? 'danger' : 'primary'} autoFocus={cur.kind === 'notice'} disabled={short} onClick={() => done(true)}>
              {cur.ok}
            </Button>
          </>
        )
      }
    >
      {cur?.body ? <p className="text-[0.9375rem] leading-relaxed text-ink-2">{cur.body}</p> : <p className="text-[0.875rem] text-ink-3">{cur?.kind === 'ask' ? 'Cette action demande votre confirmation.' : ''}</p>}
      {cur?.kind === 'text' && (
        <div className="mt-2.5 grid gap-1.5">
          <textarea className="field min-h-[4.5rem] py-1.5 text-[0.9375rem]" autoFocus maxLength={2000} value={text} placeholder={cur.input?.placeholder} onChange={(e) => setText(e.target.value)} />
          {!!cur.input?.suggestions.length && (
            <div className="flex flex-wrap gap-1">
              {cur.input.suggestions.map((x) => (
                <button key={x} type="button" className="cprd-chip" onClick={() => setText((t) => (t.trim() ? `${t.trim()} ${x}` : x))}>
                  {x}
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </Dialog>
  )
}
