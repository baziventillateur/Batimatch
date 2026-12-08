// Lecture d'un e-mail reçu (fichier .eml brut) : expéditeur, texte, pièces jointes, et l'expéditeur
// d'origine quand c'est un transfert. Deux briques éprouvées :
//   • postal-mime (Postal Systems, utilisé par Cloudflare Email Workers) pour le format MIME ;
//   • email-forward-parser (Crisp, environ un million de mails par jour) pour les transferts
//     Outlook, Gmail, Apple Mail, Thunderbird… y compris en français (« De : … Envoyé : … »).
// Un mail « transféré en pièce jointe » (Outlook) arrive en message/rfc822 : il est lu à son tour.
import PostalMime from 'postal-mime'
import EmailForwardParser from 'email-forward-parser'

export interface Attachment {
  name: string
  type: string
  bytes: Uint8Array
}

export interface Person {
  email: string
  name: string
}

export interface ParsedMail {
  from: Person
  subject: string
  date: string | null
  messageId: string | null
  /** Texte lisible du mail, avec les messages joints à la suite */
  text: string
  /** Expéditeur d'origine d'un mail transféré */
  original: (Person & { subject: string; date: string }) | null
  attachments: Attachment[]
  /** En-têtes Authentication-Results (SPF, DKIM, DMARC) posés par le serveur qui a reçu le mail */
  auth: string
}

const MAX_DEPTH = 3
const MAX_TEXT = 40_000

export function htmlToText(html: string): string {
  return html
    .replace(/<(style|script|head)[\s\S]*?<\/\1>/gi, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|tr|li|h[1-6]|table|blockquote)>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&amp;/gi, '&')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

const lower = (s: unknown) => String(s ?? '').trim().toLowerCase()

/** Adresse seule, sans le nom affiché : « Jean <j@x.fr> » → « j@x.fr » */
export function addressOf(from: string): string {
  const m = from.match(/<([^<>\s]+@[^<>\s]+)>\s*$/)
  return lower(m ? m[1] : from)
}

// Repli si le transfert n'est pas reconnu : première ligne « De : Nom <adresse> » du corps
const FROM_LINE = /^\s*\**(?:De|From|Von|Da)\s*\**\s*:\s*\**\s*(?:"?([^"<\n]*?)"?\s*)?<?([^\s<>@]+@[^\s<>]+?)>?\s*$/im

export function forwardedFrom(text: string, subject: string): ParsedMail['original'] {
  try {
    const r = new EmailForwardParser().read(text, subject)
    const a = r?.email?.from
    if (r?.forwarded && a?.address) {
      return { email: lower(a.address), name: String(a.name ?? '').trim(), subject: String(r.email.subject ?? ''), date: String(r.email.date ?? '') }
    }
  } catch {
    /* repli ci-dessous */
  }
  const m = text.match(FROM_LINE)
  return m ? { email: lower(m[2]), name: (m[1] ?? '').trim(), subject: '', date: '' } : null
}

type PostalAttachment = { filename?: string | null; mimeType?: string; content: ArrayBuffer | string; related?: boolean; disposition?: string | null }

async function collect(list: PostalAttachment[], out: ParsedMail, depth: number) {
  for (const a of list) {
    const bytes = typeof a.content === 'string' ? new TextEncoder().encode(a.content) : new Uint8Array(a.content)
    const type = (a.mimeType ?? 'application/octet-stream').toLowerCase()
    if (type === 'message/rfc822' && depth < MAX_DEPTH) {
      try {
        const inner = await PostalMime.parse(bytes)
        if (!out.original && inner.from?.address) {
          out.original = { email: lower(inner.from.address), name: String(inner.from.name ?? '').trim(), subject: inner.subject ?? '', date: inner.date ?? '' }
        }
        const body = inner.text?.trim() || htmlToText(inner.html ?? '')
        out.text += `\n\n--- Message joint : ${inner.subject ?? ''} (de ${inner.from?.name ?? ''} <${inner.from?.address ?? ''}>) ---\n${body}`
        await collect((inner.attachments ?? []) as PostalAttachment[], out, depth + 1)
        continue
      } catch {
        /* gardé comme pièce jointe ordinaire */
      }
    }
    // Logos et images de signature insérés dans le corps du mail : sans intérêt
    if (a.related && type.startsWith('image/')) continue
    if (type.startsWith('image/') && bytes.length < 25_000) continue
    out.attachments.push({ name: (a.filename || 'piece-jointe').slice(0, 180), type, bytes })
  }
}

export async function parseMail(raw: ArrayBuffer | Uint8Array | string): Promise<ParsedMail> {
  const m = await PostalMime.parse(raw)
  const out: ParsedMail = {
    from: { email: lower(m.from?.address), name: String(m.from?.name ?? '').trim() },
    subject: m.subject ?? '',
    date: m.date ?? null,
    messageId: m.messageId ?? null,
    text: m.text?.trim() || htmlToText(m.html ?? ''),
    original: null,
    attachments: [],
    auth: (m.headers ?? [])
      .filter((h: { key: string }) => h.key === 'authentication-results')
      .map((h: { value: string }) => h.value.toLowerCase())
      .join(' ; '),
  }
  await collect((m.attachments ?? []) as PostalAttachment[], out, 0)
  // Transfert « dans le corps » : l'expéditeur d'origine est écrit dans le texte
  const inline = forwardedFrom(out.text, out.subject)
  if (inline && (!out.original || out.original.email === out.from.email)) out.original = inline
  if (out.original && out.original.email === out.from.email) out.original = null
  out.text = out.text.slice(0, MAX_TEXT)
  return out
}

/** Nom de fichier sûr pour le stockage */
export const safeName = (name: string) =>
  name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\w.\- ]+/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120) || 'fichier'

/** Adresse usurpée ? Le transfert part du serveur de messagerie de l'acheteur, où DMARC passe normalement : un échec net est suspect */
export const spoofed = (auth: string) => /\bdmarc=fail\b/.test(auth)
