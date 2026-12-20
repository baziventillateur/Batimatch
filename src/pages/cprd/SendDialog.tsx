// Envoi du CPRD par e-mail à une ou plusieurs entreprises : invitation si le lien n'est pas encore ouvert,
// sinon point d'avancement. L'aperçu vient du même générateur que l'e-mail envoyé.
import { useMemo, useState } from 'react'
import { Eye, Mail, Send } from 'lucide-react'
import { api, errorMessage } from '../../data'
import { useAuth } from '../../data/auth'
import { fmtFr, todayIso, type CprdSheet } from '../../lib/cprd'
import { composeCprdMail, handOf, pointOf, toNudge, type MailContent } from '../../lib/cprdMail'
import { Button, Dialog, Spinner, cx } from '../../components/ui'
import { notice } from '../../components/confirm'
import { ago } from './CprdProject'

const DAY = 86_400_000
/** Un e-mail d'action parti il y a moins de 3 jours : la relance du lundi saute, et on prévient avant d'en renvoyer un */
export const recentMail = (s: CprdSheet) => !!s.last_mail && Date.now() - new Date(s.last_mail.at).getTime() < 3 * DAY
/** Peut recevoir un e-mail : une adresse ou un compte, et pas un CPRD qui attend notre validation */
const reachable = (s: CprdSheet) => s.status !== 'proposed' && ((s.contacts?.length ?? 0) > 0 || s.members > 0)

export function mailFor(s: CprdSheet, opts: { eg: string; sender: string; message: string; today: string }): MailContent | null {
  return composeCprdMail({
    kind: s.members ? 'point' : 'invite',
    project: s.project_name,
    lot: s.lot_name,
    company: s.company_name,
    eg: opts.eg,
    lead: s.lead ? { name: s.lead.name, phone: s.lead.phone } : null,
    sender: opts.sender,
    message: opts.message,
    due: s.due_date ?? null,
    today: opts.today,
    point: pointOf(s.rows, s.parties, s.status, opts.today),
  })
}

export function SendDialog({
  sheets,
  initial,
  example,
  onClose,
  onSent,
}: {
  /** Entreprises proposées */
  sheets: CprdSheet[]
  /** Entreprises cochées d'avance */
  initial: string[]
  example?: boolean
  onClose: () => void
  onSent: (text: string) => void
}) {
  const { profile } = useAuth()
  const today = todayIso()
  const sender = [profile?.firstName, profile?.lastName].filter(Boolean).join(' ')
  const eg = profile?.companyName ?? ''
  const [picked, setPicked] = useState<Set<string>>(() => new Set(initial.filter((id) => sheets.some((s) => s.id === id && reachable(s)))))
  const [message, setMessage] = useState('')
  const [preview, setPreview] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const multi = sheets.length > 1
  const chosen = sheets.filter((s) => picked.has(s.id))
  const shown = sheets.find((s) => s.id === preview) ?? chosen[0] ?? sheets[0]
  const content = useMemo(() => (shown ? mailFor(shown, { eg, sender, message, today }) : null), [shown, eg, sender, message, today])
  const recentPicked = chosen.filter(recentMail)

  const toggle = (id: string) => setPicked((cur) => {
    const n = new Set(cur)
    if (n.has(id)) n.delete(id)
    else n.add(id)
    return n
  })

  const send = async () => {
    setBusy(true)
    try {
      const r = await api.sendCprd(chosen.map((s) => s.id), message.trim())
      const why = { recent: 'déjà envoyé il y a moins de 30 min', no_contact: 'sans adresse', limit: 'limite d’envois atteinte', forbidden: 'pas de droits', proposed: 'CPRD à valider' }
      const skipped = r.skipped.map((x) => `${sheets.find((s) => s.id === x.id)?.company_name ?? ''} (${why[x.reason]})`)
      onSent(
        (r.sent ? `✉️ ${r.sent} e-mail${r.sent > 1 ? 's' : ''} ${example ? 'notés (projet exemple : rien ne part)' : 'envoyé' + (r.sent > 1 ? 's' : '')}.` : 'Aucun e-mail envoyé.') +
          (skipped.length ? ` Sauté : ${skipped.join(', ')}.` : ''),
      )
    } catch (e) {
      notice(errorMessage(e))
      setBusy(false)
    }
  }

  return (
    <Dialog
      open
      wide
      sheet
      onClose={busy ? () => {} : onClose}
      title={multi ? '✉️ Relancer les entreprises' : `✉️ Envoyer à ${sheets[0]?.company_name ?? ''}`}
      footer={
        <div className="flex flex-wrap items-center justify-end gap-2">
          {recentPicked.length > 0 && <span className="mr-auto text-[0.75rem] text-warn">⚠️ {recentPicked.length > 1 ? `${recentPicked.length} entreprises ont` : `${recentPicked[0].company_name} a`} déjà reçu un e-mail il y a moins de 3 jours</span>}
          <Button variant="ghost" disabled={busy} onClick={onClose}>
            Annuler
          </Button>
          {!multi && sheets[0]?.status === 'proposed' && <span className="mr-auto text-[0.75rem] text-ink-2">⏳ À vous de valider : rien à lui demander</span>}
          <Button variant="primary" disabled={busy || !chosen.length} icon={busy ? <Spinner /> : <Send size={15} />} onClick={send}>
            {chosen.length > 1 ? `Envoyer à ${chosen.length} entreprises` : 'Envoyer'}
          </Button>
        </div>
      }
    >
      <div className="grid gap-3 md:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)] md:items-start">
        <div className="grid min-w-0 gap-3">
          {multi && (
            <div className="grid gap-1">
              <div className="flex flex-wrap items-center gap-1.5 text-[0.75rem]">
                <span className="font-semibold text-ink-2">{chosen.length} / {sheets.length}</span>
                <button type="button" className="cprd-chip" onClick={() => setPicked(new Set(sheets.filter((s) => reachable(s) && toNudge(s, today) && !recentMail(s)).map((s) => s.id)))}>
                  🏢 À relancer
                </button>
                <button type="button" className="cprd-chip" onClick={() => setPicked(new Set(sheets.filter(reachable).map((s) => s.id)))}>
                  Toutes
                </button>
                <button type="button" className="cprd-chip" onClick={() => setPicked(new Set())}>
                  Aucune
                </button>
              </div>
              <ul className="max-h-[min(40vh,320px)] divide-y divide-line-2 overflow-y-auto rounded-[8px] border border-line-2">
                {sheets.map((s) => {
                  const h = handOf(s, today)
                  const ok = reachable(s)
                  return (
                    <li key={s.id} className={cx('flex items-center gap-2 px-2.5 py-1.5 text-[0.8125rem]', !ok && 'opacity-55')}>
                      <input type="checkbox" className="size-4 shrink-0 accent-[var(--color-plan)]" disabled={!ok} checked={picked.has(s.id)} onChange={() => toggle(s.id)} aria-label={`Envoyer à ${s.company_name}`} />
                      <button type="button" className="min-w-0 flex-1 text-left" onClick={() => setPreview(s.id)} title="Voir l’aperçu">
                        <span className={cx('block truncate font-semibold', shown?.id === s.id && 'text-plan')}>{s.company_name}</span>
                        <span className="block truncate text-[0.7188rem] text-ink-3">
                          {s.status === 'proposed' ? '👉 À vous de valider' : ok ? (s.members ? h.label : '🔗 Invitation') : 'Pas d’adresse : ajoutez-en une'}
                          {s.last_mail ? ` · ✉️ ${ago(s.last_mail.at)}${s.last_mail.by === 'auto' ? ' (auto)' : s.last_mail.by ? ` par ${s.last_mail.by.split(' ')[0]}` : ''}` : ''}
                        </span>
                      </button>
                      {recentMail(s) && <span className="shrink-0 text-[0.7188rem] text-warn" title="E-mail reçu il y a moins de 3 jours">⚠️</span>}
                    </li>
                  )
                })}
              </ul>
            </div>
          )}
          {!multi && sheets[0] && (
            <p className="text-[0.8125rem] text-ink-2">
              À : <b>{[...(sheets[0].contacts ?? [])].join(', ') || 'les comptes de l’entreprise'}</b>
              {sheets[0].members ? '' : ' · lien pas encore ouvert : c’est une invitation'}
            </p>
          )}
          <label className="grid gap-1 text-[0.75rem] text-ink-3">
            💬 Message (facultatif, en tête de l’e-mail)
            <textarea className="field min-h-[4.5rem] py-1.5 text-[0.875rem]" maxLength={2000} value={message} onChange={(e) => setMessage(e.target.value)} placeholder="Ex. Merci de diffuser les plans de coffrage du RDC cette semaine." />
          </label>
          <p className="text-[0.7188rem] text-ink-3">
            {example ? 'Projet exemple : rien ne part, l’envoi est seulement noté. ' : ''}Chaque entreprise reçoit son propre contenu (retards, diffusions de la semaine, refus), avec son lien et votre nom. Les réponses vous arrivent directement.
          </p>
        </div>
        {content && shown && (
          <section aria-label="Aperçu de l’e-mail" className="grid min-w-0 gap-1">
            <p className="flex items-center gap-1 text-[0.75rem] font-semibold text-ink-3">
              <Eye size={13} /> Aperçu · {shown.company_name}
            </p>
            <MailPreview c={content} lead={shown.lead?.name ?? null} />
          </section>
        )}
      </div>
    </Dialog>
  )
}

/** Rendu de l'e-mail tel que l'entreprise le reçoit (même charte, en plus compact) */
export function MailPreview({ c, lead }: { c: MailContent; lead: string | null }) {
  return (
    <div className="min-w-0 overflow-hidden rounded-[10px] border border-line-2 bg-paper text-[0.8125rem]">
      <p className="truncate border-b border-line-2 bg-sheet px-3 py-1.5 text-[0.75rem]">
        <Mail size={12} className="mr-1 inline text-ink-3" />
        <b>{c.subject}</b>
      </p>
      <div className="bg-[#1b2a3a] px-3.5 py-3 text-white">
        <p className="font-title text-[1.0625rem] leading-tight font-bold">{c.title}</p>
        <p className="mt-0.5 text-[0.75rem] text-[#c9d3dd]">{c.subtitle}</p>
      </div>
      <div className="grid min-w-0 gap-2 bg-sheet px-3.5 py-3 break-words text-ink-2">
        {c.quote && (
          <blockquote className="rounded-r-[6px] border-l-[3px] border-plan bg-paper px-2.5 py-1.5">
            <span className="block text-[0.6875rem] font-bold text-ink-3">{c.quote.who}</span>
            <span className="whitespace-pre-line text-ink">{c.quote.text}</span>
          </blockquote>
        )}
        {c.paragraphs.map((p, i) => (
          <p key={i}>{p}</p>
        ))}
        {c.lists.map((l) => (
          <div key={l.label} className="min-w-0">
            <p className={cx('text-[0.75rem] font-bold', l.tone === 'bad' ? 'text-bad' : l.tone === 'warn' ? 'text-warn' : 'text-plan')}>
              {l.icon} {l.label}
            </p>
            <ul className="divide-y divide-line-2 border-t border-line-2">
              {l.items.map((x) => (
                <li key={x} className="py-1 break-words text-ink">
                  {x}
                </li>
              ))}
              {l.more > 0 && <li className="py-1 text-ink-3">et {l.more} autre{l.more > 1 ? 's' : ''} dans Batimatch</li>}
            </ul>
          </div>
        ))}
        <span className="mt-1 inline-flex self-start rounded-[6px] bg-plan px-3 py-1.5 text-[0.8125rem] font-bold text-white">{c.cta}</span>
        {lead && <p className="text-[0.6875rem] text-ink-3">Réponse à : {lead}</p>}
      </div>
    </div>
  )
}

export const fmtDue = (s: CprdSheet) => (s.due_date ? fmtFr(s.due_date) : '')
