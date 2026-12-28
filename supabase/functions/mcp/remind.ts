// Connecteur Claude : relances des destinataires de FQR et des entreprises (CPRD), en deux temps.
// prepare_reminders montre à qui et quoi, sans rien envoyer ; send_reminders part après le « oui » de l'utilisateur.
// Les contrôles (droits, déjà répondu, une heure entre deux relances, 30 par jour) sont dans la base.
import { composeCprdMail, fqrLateDays, partyLabel, pendingParties, pointOf, type CprdSheet, type FqrItem } from './lib.ts'

type Args = Record<string, unknown>
type Item = { kind: 'fqr' | 'cprd'; id: string; to?: string[]; reason?: string | null; invite?: boolean; sent?: boolean }
export interface RemindDeps {
  APP: string
  rpc: (sb: never, fn: string, args?: Record<string, unknown>) => Promise<unknown>
  listFqr: (sb: never, projectId?: string | null, itemId?: string | null) => Promise<FqrItem[]>
  writable: (sb: never) => Promise<void>
  refuse: (message: string) => Error
  isUuid: (v: unknown) => v is string
  today: () => string
  fr: (iso: string | null | undefined) => string | null
}

const WHY: Record<string, string> = {
  forbidden: 'introuvable, ou pas dans vos projets',
  old: 'ancien indice remplacé',
  draft: 'encore en brouillon : elle se prépare avec prepare_fqr_send',
  answered: 'plus aucune réponse attendue',
  reopened: 'en cours de correction dans Batimatch : terminez d’abord la modification',
  recent: 'e-mail déjà parti il y a moins d’une heure',
  proposed: 'CPRD à valider de votre côté : rien à demander à l’entreprise',
  no_contact: 'aucune adresse qui reçoit ces e-mails',
  changed: 'modifiée depuis le récapitulatif : à préparer de nouveau',
  limit: 'limite d’envois du projet atteinte',
  error: 'l’envoi a échoué',
}

export function remindTools(d: RemindDeps) {
  const label = (i: Item, fqr: FqrItem[], cprd: CprdSheet[]) => {
    if (i.kind === 'fqr') {
      const f = fqr.find((x) => x.id === i.id)
      return f ? `FQR N°${String(f.number).padStart(2, '0')} ind. ${f.indice} · ${f.subject || 'sans objet'} (${f.project_name ?? ''})` : `FQR ${i.id}`
    }
    const s = cprd.find((x) => x.id === i.id)
    return s ? `CPRD ${s.company_name}${s.lot_name ? ` · ${s.lot_name}` : ''} (${s.project_name})` : `CPRD ${i.id}`
  }
  const load = async (sb: never, items: { kind: string }[]) => ({
    fqr: items.some((i) => i.kind === 'fqr') ? await d.listFqr(sb) : [],
    cprd: items.some((i) => i.kind === 'cprd') ? (((await d.rpc(sb, 'cprd_list', { p_sheet: null })) as CprdSheet[] | null) ?? []) : [],
  })
  const ids = (v: unknown) => (Array.isArray(v) ? [...new Set(v.filter(d.isUuid))] : [])

  return [
    {
      name: 'prepare_reminders',
      title: 'Préparer des relances',
      description:
        'N’ENVOIE RIEN. Prépare la relance de FQR sans réponse (fqr_ids) et/ou d’entreprises sur leur CPRD (cprd_sheet_ids), 20 au plus en tout, et renvoie pour chacune les destinataires et le contenu de l’e-mail, avec un jeton valable 15 minutes. Pour trouver qui relancer : fqr_overview (to_chase) et search_cprd (kpis.late). Seuls ceux qui n’ont pas répondu sont relancés. Afficher le récapitulatif en entier, puis attendre le « oui » de l’utilisateur. Annule la préparation de relances précédente.',
      write: true,
      schema: {
        properties: {
          fqr_ids: { type: 'array', items: { type: 'string', format: 'uuid' }, maxItems: 20, description: 'FQR envoyées à relancer.' },
          cprd_sheet_ids: { type: 'array', items: { type: 'string', format: 'uuid' }, maxItems: 20, description: 'CPRD (sheet_id) des entreprises à relancer.' },
          message: { type: 'string', description: 'Mot personnel ajouté à chaque e-mail (facultatif, 2 000 caractères). Le même pour tous : pour des mots différents, préparer séparément.' },
        },
      },
      run: async (a: Args, { sb, uid }: { sb: never; uid: string }) => {
        await d.writable(sb)
        const fqrIds = ids(a.fqr_ids)
        const cprdIds = ids(a.cprd_sheet_ids)
        const total = fqrIds.length + cprdIds.length
        if (!total) throw d.refuse('Indiquez au moins une FQR (fqr_ids) ou un CPRD (cprd_sheet_ids).')
        if (total > 20) throw d.refuse('20 relances au plus par récapitulatif : faites plusieurs lots.')
        const message = typeof a.message === 'string' ? a.message.trim() : ''
        if (message.length > 2000) throw d.refuse('Message trop long : 2 000 caractères au plus.')
        const r = (await d.rpc(sb, 'mcp_remind_prepare', { p_fqr: fqrIds, p_cprd: cprdIds, p_message: message })) as { token: string | null; items: Item[]; expires_in_s: number }
        const { fqr, cprd } = await load(sb, r.items)
        const db = sb as unknown as { from: (t: string) => { select: (c: string) => { eq: (k: string, v: string) => { maybeSingle: () => Promise<{ data: Record<string, string> | null }> } } } }
        const { data: me } = await db.from('profiles').select('first_name, last_name, company_name').eq('id', uid).maybeSingle()
        const today = d.today()
        const recap = r.items
          .filter((i) => !i.reason)
          .map((i) => {
            const base = { what: label(i, fqr, cprd), to: i.to ?? [] }
            if (i.kind === 'fqr') {
              const f = fqr.find((x) => x.id === i.id)
              if (!f) return base
              const late = fqrLateDays(f, today)
              return {
                ...base,
                waiting_for: pendingParties(f).map((p) => partyLabel(p)),
                due_on: d.fr(f.due_date),
                late_days: late,
                // Même objet et même contenu que l'e-mail de relance (fonction notify-email)
                email: {
                  subject: `Relance – FQR N°${String(f.number).padStart(2, '0')} : ${(f.subject || 'Fiche question réponse').slice(0, 90)}${f.due_date ? ` – réponse attendue le ${d.fr(f.due_date)}` : ''}`,
                  question: f.template.blocks
                    .filter((b) => b.type === 'text' && /question/i.test(b.label))
                    .map((b) => f.values[b.id]?.text ?? '')
                    .find((t) => t.trim())
                    ?.slice(0, 500),
                  also: 'Projet, code GED, lien pour répondre ; PDF de la fiche s’il a été joint à l’envoi.',
                },
                app_link: `${d.APP}/#/fqr/f/${f.id}`,
              }
            }
            const s = cprd.find((x) => x.id === i.id)
            if (!s) return base
            const mail = composeCprdMail({
              kind: i.invite ? 'invite' : 'point',
              project: s.project_name,
              lot: s.lot_name,
              company: s.company_name,
              eg: me?.company_name ?? '',
              lead: s.lead ? { name: s.lead.name, phone: s.lead.phone } : null,
              sender: [me?.first_name, me?.last_name].filter(Boolean).join(' '),
              message,
              due: s.due_date ?? null,
              today,
              point: pointOf(s.rows ?? [], s.parties ?? [], s.status, today),
            })
            return {
              ...base,
              ...(i.invite ? { note: 'L’entreprise n’a pas encore ouvert son CPRD : elle reçoit l’invitation avec son lien.' } : {}),
              ...(s.last_mail ? { last_mail_on: d.fr(s.last_mail.at) } : {}),
              email: mail ? { subject: mail.subject, text: mail.paragraphs, lists: mail.lists.map((l) => ({ label: l.label, items: l.items, more: l.more })) } : null,
              app_link: `${d.APP}/#/cprd/s/${s.id}`,
            }
          })
        const skipped = r.items.filter((i) => i.reason).map((i) => ({ what: label(i, fqr, cprd), why: WHY[i.reason!] ?? i.reason }))
        if (!r.token) return { ready: false, skipped, next: 'Aucune relance possible : expliquez pourquoi à l’utilisateur.' }
        return {
          ready: true,
          count: recap.length,
          reminders: recap,
          personal_message: message || '(aucun)',
          skipped,
          confirmation_token: r.token,
          token_expires_in_s: r.expires_in_s,
          next: 'Affichez toutes les relances (destinataires, contenu, mot personnel) et celles qui sont écartées, sans le jeton, puis demandez « J’envoie ces relances ? ». Appelez send_reminders seulement après un oui explicite.',
        }
      },
    },
    {
      name: 'send_reminders',
      title: 'Envoyer les relances',
      description:
        'ENVOI RÉEL des e-mails de relance préparés par prepare_reminders, irréversible. Uniquement après un « oui » explicite de l’utilisateur donné sur ce récapitulatif. Une fiche modifiée ou répondue entre-temps est sautée ; un second appel avec le même jeton n’envoie rien. Annoncer ce qui est parti et ce qui a été sauté.',
      write: true,
      destructive: true,
      idempotent: true,
      openWorld: true,
      schema: { properties: { confirmation_token: { type: 'string', description: 'Jeton de prepare_reminders (15 min).' } }, required: ['confirmation_token'] },
      run: async (a: Args, { sb }: { sb: never; uid: string }) => {
        await d.writable(sb)
        const r = (await d.rpc(sb, 'mcp_remind_send', { p_token: typeof a.confirmation_token === 'string' ? a.confirmation_token.trim() : '' })) as { already: boolean; sent: number; items: Item[] }
        if (r.already) return { already_sent_before: true, sent: 0, note: 'Ces relances étaient déjà parties : rien n’a été renvoyé.' }
        const { fqr, cprd } = await load(sb, r.items)
        return {
          queued: r.sent,
          reminders: r.items.filter((i) => i.sent).map((i) => ({ what: label(i, fqr, cprd), to: i.to ?? [] })),
          skipped: r.items.filter((i) => !i.sent).map((i) => ({ what: label(i, fqr, cprd), why: WHY[i.reason ?? 'error'] ?? i.reason })),
          note: 'E-mails mis en file : ils partent dans la minute et apparaissent dans l’historique de chaque fiche.',
        }
      },
    },
  ]
}
