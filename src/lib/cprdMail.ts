// E-mails du CPRD : un seul générateur pour l'aperçu dans l'appli, le bouton « Envoyer » et la relance du lundi.
// Fichier pur (sans navigateur) : la fonction d'envoi (supabase/functions/notify-email) en embarque une copie.
import { addDays, docState, fmtFr, isBlank, lotText, versionIndex, type CprdMailKind, type CprdParty, type CprdRow, type CprdStatus } from './cprd'

export interface PointItem {
  ref: string
  title: string
  indice: string
  date: string | null
}

/** Ce que l'entreprise a à faire : retards, diffusions de la semaine, refus à reprendre */
export interface Point {
  status: CprdStatus
  total: number
  late: PointItem[]
  soon: PointItem[]
  refused: PointItem[]
}

const item = (r: CprdRow, date: string | null): PointItem => ({ ref: r.ref, title: r.title, indice: r.indice, date })
const byDate = (a: PointItem, b: PointItem) => (a.date ?? '').localeCompare(b.date ?? '')

export function pointOf(rows: CprdRow[], parties: CprdParty[], status: CprdStatus, today: string): Point {
  const replaced = versionIndex(rows).next
  const docs = rows.filter((r) => !isBlank(r) && !replaced.has(r.id))
  const p: Point = { status, total: docs.length, late: [], soon: [], refused: [] }
  const week = addDays(today, 7)
  for (const r of docs) {
    const st = docState(r, parties, today).state
    if (st === 'late') p.late.push(item(r, r.planned))
    else if (!r.sent && r.planned && r.planned <= week) p.soon.push(item(r, r.planned))
    if (st === 'refused') p.refused.push(item(r, r.sent))
  }
  p.late.sort(byDate)
  p.soon.sort(byDate)
  return p
}

/** « La main » : qui doit agir maintenant. Sert au tri, au bouton d'action et à la relance. */
export type Hand = 'company' | 'us' | 'visas' | 'calm' | 'done'

export interface HandInfo {
  hand: Hand
  /** Libellé court (liste, tableau de bord) */
  label: string
  /** Retard ou refus : en rouge ; sinon l'entreprise a la main sans urgence */
  urgent: boolean
  /** Documents à diffuser sous 7 jours */
  soon: number
}

export function handOf(s: { status: CprdStatus; members: number; rows: CprdRow[]; parties: CprdParty[] }, today: string): HandInfo {
  const p = pointOf(s.rows, s.parties, s.status, today)
  const soon = p.soon.length
  if (s.status === 'proposed') return { hand: 'us', label: 'À valider', urgent: false, soon }
  if (s.status === 'draft') return { hand: 'company', label: s.members ? (p.total ? 'CPRD en cours' : 'CPRD à remplir') : 'Lien pas ouvert', urgent: false, soon }
  if (p.late.length || p.refused.length)
    return { hand: 'company', urgent: true, soon, label: [p.late.length && `${p.late.length} en retard`, p.refused.length && `${p.refused.length} refusé${p.refused.length > 1 ? 's' : ''}`].filter(Boolean).join(' · ') }
  const replaced = versionIndex(s.rows).next
  const docs = s.rows.filter((r) => !isBlank(r) && !replaced.has(r.id))
  if (docs.length && docs.every((r) => docState(r, s.parties, today).state === 'ok')) return { hand: 'done', label: 'Tout visé', urgent: false, soon }
  if (docs.some((r) => docState(r, s.parties, today).state === 'review')) return { hand: 'visas', label: 'Visas en cours', urgent: false, soon }
  return { hand: 'calm', label: soon ? `${soon} à diffuser sous 7 j` : 'Rien d’urgent', urgent: false, soon }
}

/** À relancer : l'entreprise a quelque chose à faire, n'a pas reçu d'e-mail ces 3 derniers jours et ne relève pas d'un appel */
export function toNudge(s: { status: CprdStatus; members: number; rows: CprdRow[]; parties: CprdParty[]; nudges?: number | null }, today: string): boolean {
  const h = handOf(s, today)
  return (h.hand === 'company' || (h.hand === 'calm' && h.soon > 0)) && (s.nudges ?? 0) < 3
}

export const HAND_ORDER: Record<Hand, number> = { us: 0, company: 1, visas: 2, calm: 3, done: 4 }

// ─── Contenu des e-mails ───────────────────────────────────────────────────────
export interface MailCtx {
  kind: CprdMailKind
  project: string
  lot: string | null
  company: string
  /** Entreprise générale (raison sociale du responsable ou de l'expéditeur) */
  eg: string
  /** Interlocuteur nommé dans l'e-mail */
  lead: { name: string; phone?: string | null; email?: string | null } | null
  /** Qui envoie (prénom nom) : manuel ; vide pour la relance automatique */
  sender: string
  /** Message personnel (envoi) ou motif (à reprendre) */
  message: string
  due: string | null
  today: string
  point?: Point
  /** Documents refusés regroupés (« GO-021 B ») */
  refs?: string[]
  role?: 'admin' | 'member'
  /** Entreprises concernées (attribution, liens ouverts) */
  /** Entreprises concernées ; lead : le destinataire en est l'interlocuteur (et pas seulement co-responsable) */
  sheets?: { company: string; lot: string | null; state: string; lead?: boolean }[]
  docs?: number
}

export interface MailList {
  icon: string
  label: string
  tone: 'bad' | 'warn' | 'plan'
  items: string[]
  more: number
}

export interface MailContent {
  subject: string
  preheader: string
  title: string
  subtitle: string
  /** Message personnel ou motif, affiché en encadré */
  quote: { who: string; text: string } | null
  paragraphs: string[]
  lists: MailList[]
  cta: string
  /** Pourquoi on reçoit cet e-mail */
  reason: string
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n > 1 ? many : one}`
const doc = (i: PointItem, withDate = true) => `${[i.ref, i.indice].filter(Boolean).join(' ')}${i.title ? ` · ${i.title}` : ''}${withDate && i.date ? ` (${fmtFr(i.date).slice(0, 5)})` : ''}`

function list(icon: string, label: string, tone: MailList['tone'], items: PointItem[], withDate = true): MailList[] {
  if (!items.length) return []
  return [{ icon, label: `${label} (${items.length})`, tone, items: items.slice(0, 5).map((i) => doc(i, withDate)), more: Math.max(0, items.length - 5) }]
}

/** Contenu d'un e-mail du CPRD ; null : rien à envoyer (relance du lundi sans rien à faire) */
export function composeCprdMail(c: MailCtx): MailContent | null {
  const where = [c.project, c.lot && lotText(c.lot)].filter(Boolean).join(' · ')
  const prefix = `CPRD · ${where} : `
  const contact = c.lead ? `Votre interlocuteur : ${c.lead.name}${c.lead.phone ? `, ${c.lead.phone}` : ''}.` : ''
  const companyReason = `Vous recevez cet e-mail parce que ${c.eg || 'l’entreprise générale'} vous a invité à tenir votre CPRD sur Batimatch.`
  const quote = c.message.trim() ? { who: c.sender || c.lead?.name || c.eg, text: c.message.trim() } : null
  const due = c.due && c.due >= c.today ? ` avant le ${fmtFr(c.due)}` : ''

  if (c.kind === 'invite' || c.kind === 'point' || c.kind === 'weekly') {
    const p = c.point ?? { status: 'draft' as CprdStatus, total: 0, late: [], soon: [], refused: [] }
    const toFill = p.status === 'draft'
    if (c.kind === 'invite' || (toFill && !p.total)) {
      return {
        subject: `${prefix}vos documents à planifier`,
        preheader: `${c.eg || 'L’entreprise générale'} attend votre calendrier de remise des documents${due}.`,
        title: 'Votre CPRD est à remplir',
        subtitle: `${c.eg || 'L’entreprise générale'} vous demande votre calendrier de remise des documents.`,
        quote,
        paragraphs: [
          `Listez vos documents d’exécution (plans, notes de calcul, fiches techniques…) et leur date de diffusion prévue${due}.`,
          'Vous pouvez coller votre liste depuis Excel, puis cliquez « Envoyer pour validation ».',
          contact,
        ].filter(Boolean),
        lists: [],
        cta: 'Ouvrir mon CPRD',
        reason: companyReason,
      }
    }
    if (toFill) {
      if (c.kind === 'weekly' && c.due && c.due >= c.today) return null
      return {
        subject: `${prefix}votre CPRD est attendu`,
        preheader: `${plural(p.total, 'document')} saisis : envoyez votre CPRD pour validation.`,
        title: 'Votre CPRD est attendu',
        subtitle: c.due && c.due < c.today ? `Il était à remettre le ${fmtFr(c.due)}.` : `${plural(p.total, 'document')} déjà saisis.`,
        quote,
        paragraphs: ['Terminez votre liste puis cliquez « Envoyer pour validation » : l’entreprise générale la validera ou vous dira quoi reprendre.', contact].filter(Boolean),
        lists: [],
        cta: 'Ouvrir mon CPRD',
        reason: companyReason,
      }
    }
    if (p.status === 'proposed') {
      if (c.kind === 'weekly') return null
      return {
        subject: `${prefix}votre CPRD est en cours de validation`,
        preheader: 'Nous avons bien reçu votre CPRD.',
        title: 'CPRD reçu',
        subtitle: 'Votre CPRD est en cours de validation par l’entreprise générale.',
        quote,
        paragraphs: [contact].filter(Boolean),
        lists: [],
        cta: 'Ouvrir mon CPRD',
        reason: companyReason,
      }
    }
    const lists = [
      ...list('⏰', 'En retard', 'bad', p.late),
      ...list('📅', 'À diffuser sous 7 jours', 'plan', p.soon),
      ...list('✗', 'Refusés : diffusez l’indice suivant', 'warn', p.refused, false),
    ]
    if (!lists.length && c.kind === 'weekly') return null
    const head = [p.late.length && `${p.late.length} en retard`, p.soon.length && `${p.soon.length} à diffuser cette semaine`, p.refused.length && plural(p.refused.length, 'refusé')].filter(Boolean).join(', ')
    return {
      subject: `${prefix}${head || 'point sur vos documents'}`,
      preheader: head ? `${head}.` : 'Rien d’urgent cette semaine.',
      title: head ? 'Vos documents à diffuser' : 'Point sur votre CPRD',
      subtitle: c.kind === 'weekly' ? 'Votre point du lundi.' : `${c.sender || c.eg} fait le point avec vous.`,
      quote,
      paragraphs: [
        lists.length ? 'Diffusez chaque document dans la GED, puis cliquez « Diffusé » sur sa ligne dans Batimatch.' : 'Rien n’est en retard : merci de tenir vos dates à jour dans Batimatch.',
        contact,
      ].filter(Boolean),
      lists,
      cta: 'Ouvrir mon CPRD',
      reason: c.kind === 'weekly' ? `${companyReason} La relance du lundi ne part que s’il y a quelque chose à faire.` : companyReason,
    }
  }

  if (c.kind === 'validated') {
    const next = (c.point?.soon[0] ?? null) as PointItem | null
    return {
      subject: `${prefix}votre CPRD est validé`,
      preheader: 'Il devient la référence du suivi.',
      title: 'CPRD validé',
      subtitle: 'Votre calendrier devient la référence du suivi.',
      quote,
      paragraphs: [
        'Diffusez chaque document dans la GED, puis cliquez « Diffusé » sur sa ligne dans Batimatch. Vous suivez ensuite les visas au même endroit.',
        next ? `Prochaine échéance : ${doc(next)}.` : '',
        contact,
      ].filter(Boolean),
      lists: [],
      cta: 'Ouvrir mon CPRD',
      reason: companyReason,
    }
  }

  if (c.kind === 'rework') {
    return {
      subject: `${prefix}votre CPRD est à reprendre`,
      preheader: c.message.trim().slice(0, 90),
      title: 'CPRD à reprendre',
      subtitle: 'L’entreprise générale vous demande des modifications.',
      quote: c.message.trim() ? { who: c.sender || c.lead?.name || c.eg, text: c.message.trim() } : null,
      paragraphs: [`Corrigez votre CPRD puis renvoyez-le pour validation${due}.`, contact].filter(Boolean),
      lists: [],
      cta: 'Ouvrir mon CPRD',
      reason: companyReason,
    }
  }

  if (c.kind === 'refused') {
    const refs = c.refs ?? []
    const shown = refs.slice(0, 3).join(', ') + (refs.length > 3 ? '…' : '')
    return {
      subject: `${prefix}${refs.length > 1 ? `${refs.length} documents refusés` : 'document refusé'} : ${shown}`,
      preheader: 'Les observations sont dans la fiche de chaque document.',
      title: refs.length > 1 ? `${refs.length} documents refusés` : 'Document refusé',
      subtitle: 'Un visa « refusé » vient d’être reporté.',
      quote: null,
      paragraphs: ['Les observations sont dans la fiche de chaque document. Reprenez-le et diffusez l’indice suivant dès que possible.', contact].filter(Boolean),
      lists: [{ icon: '✗', label: 'Refusés', tone: 'warn', items: refs.slice(0, 8), more: Math.max(0, refs.length - 8) }],
      cta: 'Ouvrir mon CPRD',
      reason: companyReason,
    }
  }

  // ─── Équipe de l'entreprise générale ───
  const teamReason = `Vous recevez cet e-mail parce que vous faites partie de l’équipe CPRD du projet ${c.project} sur Batimatch.`
  if (c.kind === 'team') {
    return {
      subject: `${c.sender || c.eg} vous ajoute à l’équipe CPRD : ${c.project}`,
      preheader: c.role === 'admin' ? 'Administrateur : tous les CPRD du projet.' : 'Collaborateur : les CPRD qui vous sont attribués.',
      title: 'Vous rejoignez l’équipe CPRD',
      subtitle: `Projet ${c.project}`,
      quote,
      paragraphs: [
        c.role === 'admin'
          ? 'En tant qu’administrateur, vous voyez tous les CPRD du projet, vous gérez l’équipe, les envois et les relances.'
          : 'En tant que collaborateur, vous suivez les CPRD des entreprises qui vous sont attribuées : validation, visas et relances.',
        'Connectez-vous (ou créez votre compte) avec cette adresse e-mail pour y accéder.',
      ],
      lists: [],
      cta: 'Rejoindre l’équipe',
      reason: `Vous recevez cet e-mail parce que ${c.sender || c.eg} vous a ajouté à l’équipe CPRD du projet ${c.project} sur Batimatch.`,
    }
  }
  const sheetItems = (c.sheets ?? []).map((s) => [s.company, s.lot && lotText(s.lot), s.state].filter(Boolean).join(' · '))
  if (c.kind === 'assigned') {
    const n = sheetItems.length || 1
    const leads = (c.sheets ?? []).some((s) => s.lead)
    return {
      subject: `${n > 1 ? `${n} CPRD vous sont attribués` : 'Un CPRD vous est attribué'} : ${c.project}`,
      preheader: sheetItems.slice(0, 3).join(', '),
      title: n > 1 ? `${n} CPRD vous sont attribués` : 'Un CPRD vous est attribué',
      subtitle: 'Vous en êtes responsable : vous recevez leurs alertes.',
      quote: null,
      paragraphs: [
        'CPRD à valider, lien ouvert par l’entreprise, documents diffusés : vous êtes prévenu, avec les autres responsables éventuels.',
        ...(leads ? ['⭐ : vous en êtes l’interlocuteur, nommé dans les e-mails à l’entreprise.'] : []),
      ],
      lists: [{ icon: '🏢', label: 'Entreprises', tone: 'plan', items: (c.sheets ?? []).map((x, i) => `${x.lead ? '⭐ ' : ''}${sheetItems[i]}`).slice(0, 10), more: Math.max(0, sheetItems.length - 10) }],
      cta: 'Voir mes CPRD',
      reason: teamReason,
    }
  }
  if (c.kind === 'to_validate') {
    return {
      subject: `À valider : CPRD de ${c.company}${c.docs ? ` (${plural(c.docs, 'document')})` : ''}`,
      preheader: `${c.company} vous envoie son CPRD pour validation.`,
      title: 'CPRD à valider',
      subtitle: `${c.company}${c.lot ? ` · ${lotText(c.lot)}` : ''}`,
      quote: null,
      paragraphs: ['Validez-le s’il convient : ses dates deviennent la référence du suivi. Sinon, renvoyez-le « à reprendre » avec un motif.'],
      lists: [],
      cta: 'Ouvrir le CPRD',
      reason: teamReason,
    }
  }
  // joined
  const n = sheetItems.length || 1
  return {
    subject: `${n > 1 ? `${n} entreprises ont ouvert leur CPRD` : `${sheetItems[0]?.split(' · ')[0] ?? 'Une entreprise'} a ouvert son CPRD`} : ${c.project}`,
    preheader: sheetItems.slice(0, 3).join(', '),
    title: n > 1 ? `${n} entreprises ont ouvert leur CPRD` : 'Une entreprise a ouvert son CPRD',
    subtitle: 'Elles peuvent maintenant le remplir.',
    quote: null,
    paragraphs: ['Vous serez prévenu quand elles l’enverront pour validation.'],
    lists: [{ icon: '🔗', label: 'Aujourd’hui', tone: 'plan', items: sheetItems.slice(0, 10), more: Math.max(0, sheetItems.length - 10) }],
    cta: 'Voir les CPRD',
    reason: teamReason,
  }
}
