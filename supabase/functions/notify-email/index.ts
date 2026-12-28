// Envoi des e-mails Batimatch :
//   • alertes (demande d'accès reçue, accès accepté, relance d'une entreprise, demande de connexion SSO pour l'administrateur) ;
//   • messages aux entreprises qui demandent le SSO (accusé de réception, réponses de l'administrateur) ;
//   • code à usage unique quand l'acheteur a oublié le code de verrouillage d'un projet ;
//   • invitation d'une entreprise à répondre à des lots, et avis de mise en ligne d'une DPGF.
// Appelée par la base (déclencheurs sur public.notifications et public.sso_messages) avec le seul
// identifiant de la ligne : la fonction la relit, la marque « envoyée » de façon atomique, puis expédie
// via Resend. Un appel extérieur ne peut donc ni choisir le destinataire, ni le contenu, ni renvoyer deux fois.
import { createClient } from 'jsr:@supabase/supabase-js@2'
// Contenu des e-mails du CPRD : le même générateur que l'aperçu dans l'appli (src/lib/cprdMail.ts,
// embarqué par « node scripts/sync-mail-lib.mjs »)
import { composeCprdMail, handOf, normalizeRows, pointOf } from './cprd-mail.js'
type CprdParty = { key: string; label: string }
type CprdStatus = 'draft' | 'proposed' | 'validated'
/** Voir MailContent dans src/lib/cprdMail.ts */
interface MailContent {
  subject: string
  preheader: string
  title: string
  subtitle: string
  quote: { who: string; text: string } | null
  paragraphs: string[]
  lists: { icon: string; label: string; tone: 'bad' | 'warn' | 'plan'; items: string[]; more: number }[]
  cta: string
  reason: string
}

const SITE = 'https://batimatch.paceapp.fr'
const FROM = 'Batimatch <batimatch@paceapp.fr>'
const REPLY_TO = 'contact@paceapp.fr'
const SANS = 'Arial,Helvetica,sans-serif'

const esc = (s: unknown) =>
  String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

interface Mail {
  subject: string
  preheader: string
  title: string
  subtitle: string
  bodyHtml: string
  cta: { label: string; url: string }
  reason: string
  text: string
  /** Adresse de réponse, si ce n'est pas le contact Batimatch */
  replyTo?: string
  /** Illustration animée (GIF) en tête de l'e-mail ; la première image du GIF est l'état final */
  hero?: { src: string; alt: string }
}

/** Même charte que les e-mails de connexion (supabase/emails/code.html) */
function layout(m: Mail): string {
  const pad = '&#847;&zwnj;&nbsp;'.repeat(20)
  return `<!DOCTYPE html>
<html lang="fr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="x-apple-disable-message-reformatting">
<meta name="color-scheme" content="light">
<meta name="supported-color-schemes" content="light">
<title>${esc(m.subject)}</title>
<!--[if mso]><style>td,a,span,h1,p{font-family:Arial,sans-serif!important}</style><![endif]-->
<style>@media (max-width:620px){.bm-pad{padding:28px 22px!important}}</style>
</head>
<body style="margin:0;padding:0;background:#F3F5F8;">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;mso-hide:all;">${esc(m.preheader)}${pad}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="#F3F5F8" style="background:#F3F5F8;"><tr><td align="center" style="padding:28px 12px 40px;">
<!--[if mso]><table role="presentation" width="560" cellpadding="0" cellspacing="0"><tr><td><![endif]-->
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;">
 <tr><td class="bm-pad" bgcolor="#1B2A3A" style="background:#1B2A3A;border-radius:14px 14px 0 0;padding:30px 40px 28px;">
  <table role="presentation" cellpadding="0" cellspacing="0"><tr>
   <td valign="bottom" style="padding-right:10px;">
    <table role="presentation" cellpadding="0" cellspacing="0" bgcolor="#F3F5F8" style="background:#F3F5F8;border-radius:6px;"><tr>
     <td valign="bottom" style="padding:6px 0 6px 6px;"><div style="width:5px;height:8px;background:#1B2A3A;font-size:0;line-height:0;">&nbsp;</div></td>
     <td valign="bottom" style="padding:6px 0 6px 3px;"><div style="width:5px;height:14px;background:#1B2A3A;font-size:0;line-height:0;">&nbsp;</div></td>
     <td valign="bottom" style="padding:6px 6px 6px 3px;"><div style="width:5px;height:19px;background:#F8E04E;font-size:0;line-height:0;">&nbsp;</div></td>
    </tr></table>
   </td>
   <td valign="middle" style="font:700 22px/24px 'Barlow Condensed','Arial Narrow',${SANS};color:#ffffff;">Batimatch<br><span style="font:400 11px/14px ${SANS};color:#AEBBC8;">by PaceApp</span></td>
  </tr></table>
  <h1 style="margin:26px 0 0;font:700 26px/32px ${SANS};color:#ffffff;">${esc(m.title)}</h1>
  <p style="margin:8px 0 0;font:400 15px/23px ${SANS};color:#C9D3DD;">${esc(m.subtitle)}</p>
 </td></tr>
 <tr><td class="bm-pad" bgcolor="#ffffff" style="background:#ffffff;border-radius:0 0 14px 14px;padding:32px 40px 34px;border:1px solid #D3DBE3;border-top:0;">
  ${m.hero ? `<img src="${esc(m.hero.src)}" width="480" alt="${esc(m.hero.alt)}" style="display:block;width:100%;max-width:480px;height:auto;border-radius:12px;margin:0 0 6px;border:0;">` : ''}
  ${m.bodyHtml}
  <div style="height:24px;line-height:24px;font-size:0;">&nbsp;</div>
  <!--[if mso]><v:roundrect xmlns:v="urn:schemas-microsoft-com:vml" href="${esc(m.cta.url)}" style="height:48px;v-text-anchor:middle;width:260px;" arcsize="12%" stroke="f" fillcolor="#2A5C8F"><center style="color:#ffffff;font-family:Arial,sans-serif;font-size:16px;font-weight:bold;">${esc(m.cta.label)}</center></v:roundrect><![endif]-->
  <!--[if !mso]><!--><table role="presentation" cellpadding="0" cellspacing="0"><tr><td bgcolor="#2A5C8F" style="background:#2A5C8F;border-radius:8px;">
   <a href="${esc(m.cta.url)}" style="display:inline-block;padding:14px 28px;font:700 16px/20px ${SANS};color:#ffffff;text-decoration:none;border-radius:8px;">${esc(m.cta.label)}</a>
  </td></tr></table><!--<![endif]-->
 </td></tr>
 <tr><td style="padding:22px 16px 0;text-align:center;font:400 12px/19px ${SANS};color:#75838F;">
  Batimatch, consultations d'entreprises du BTP &nbsp;|&nbsp; <a href="${SITE}" style="color:#75838F;text-decoration:underline;">batimatch.paceapp.fr</a> &nbsp;|&nbsp; <a href="mailto:${REPLY_TO}" style="color:#75838F;text-decoration:underline;">Nous contacter</a><br>
  ${esc(m.reason)}
 </td></tr>
</table>
<!--[if mso]></td></tr></table><![endif]-->
</td></tr></table>
</body>
</html>`
}

const row = (label: string, value: string) =>
  `<tr><td style="padding:7px 0;font:400 13px/20px ${SANS};color:#75838F;width:110px;vertical-align:top;">${esc(label)}</td><td style="padding:7px 0;font:700 15px/22px ${SANS};color:#1B2A3A;">${esc(value)}</td></tr>`
const facts = (rows: [string, string][]) =>
  `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="#F3F5F8" style="background:#F3F5F8;border:1px solid #D3DBE3;border-radius:10px;"><tr><td style="padding:10px 18px;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0">${rows.filter((r) => r[1]).map((r) => row(r[0], r[1])).join('')}</table></td></tr></table>`
const p = (html: string) => `<p style="margin:18px 0 0;font:400 15px/24px ${SANS};color:#46586A;">${html}</p>`

interface Notification {
  id: string
  user_id: string
  kind: string
  project_id: string | null
  lot_id: string | null
  data: { project?: string; lot?: string; company?: string; contact?: string; email?: string; phone?: string; users?: string; provider?: string; message?: string; buyer?: string; due?: string; comment?: string; answer?: string; public?: boolean; dossier?: Dossier | null }
}

/** Pièces du dossier de consultation jointes à la DPGF */
interface Dossier { n: number; size: number }
const fmtSize = (b: number) => (b < 1024 ** 2 ? `${Math.max(1, Math.round(b / 1024))} Ko` : b < 1024 ** 3 ? `${Math.round(b / 1024 ** 2)} Mo` : `${(b / 1024 ** 3).toFixed(1).replace('.', ',')} Go`)
const dossierText = (d: Dossier) => `${d.n} pièce${d.n > 1 ? 's' : ''}, ${fmtSize(d.size)}`
const dossierP = (d: Dossier | null | undefined) =>
  d ? p(`Le dossier de consultation (${esc(dossierText(d))}) accompagne la DPGF : ouvrez les plans et pièces écrites en ligne, ou téléchargez tout en .zip.`) : ''

const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]{2,}$/
/** Citation d'une question ou d'une réponse */
const quote = (label: string, text: string, color = '#2A5C8F') =>
  `<div style="margin:18px 0 0;padding:12px 16px;border-left:3px solid ${color};background:#F3F5F8;border-radius:0 8px 8px 0;"><p style="margin:0 0 4px;font:700 12px/16px ${SANS};color:#75838F;">${esc(label)}</p><p style="margin:0;font:400 15px/23px ${SANS};color:#1B2A3A;">${esc(text).replace(/\n/g, '<br>')}</p></div>`
/** Texte libre → paragraphes HTML échappés */
const paragraphs = (text: string) =>
  text.trim().split(/\n{2,}/).map((b) => p(esc(b).replace(/\n/g, '<br>'))).join('')

function compose(n: Notification): Mail | null {
  const project = n.data.project || 'votre projet'
  const lot = n.data.lot || 'un lot'
  const company = n.data.company || 'Une entreprise'
  if (n.kind === 'access_requested') {
    const url = `${SITE}/#/p/${n.project_id}`
    return {
      subject: `${company} demande l'accès au lot ${lot}`,
      preheader: `Projet ${project} : acceptez ou refusez la demande dans Batimatch.`,
      title: 'Nouvelle demande d’accès',
      subtitle: 'Une entreprise souhaite répondre à l’un de vos lots.',
      bodyHtml: facts([['Entreprise', company], ['Contact', n.data.contact ?? ''], ['Lot', lot], ['Projet', project]]) +
        p('Tant que vous n’avez pas accepté, l’entreprise ne voit ni la DPGF ni les autres offres.'),
      hero: { src: `${SITE}/mail/consultation.gif`, alt: 'Le comparatif de vos offres se construit à mesure qu’elles arrivent' },
      cta: { label: 'Voir la demande', url },
      reason: 'Vous recevez cet e-mail parce que vous êtes l’acheteur de ce projet sur Batimatch.',
      text: `${company} demande l'accès au lot ${lot} (projet ${project}).\nContact : ${n.data.contact ?? ''}\n\nAccepter ou refuser : ${url}`,
    }
  }
  if (n.kind === 'access_approved') {
    const url = `${SITE}/#/p/${n.project_id}/l/${n.lot_id}`
    return {
      subject: `Accès accepté : lot ${lot}, ${project}`,
      preheader: 'Vous pouvez maintenant consulter la DPGF et saisir votre offre.',
      title: 'Votre accès est accepté',
      subtitle: 'Vous pouvez consulter la DPGF et saisir votre offre.',
      bodyHtml: facts([['Lot', lot], ['Projet', project], ['Dossier', n.data.dossier ? dossierText(n.data.dossier) : '']]) +
        dossierP(n.data.dossier) +
        p('Votre offre reste modifiable jusqu’à la date de rendu indiquée sur le lot.'),
      cta: { label: 'Répondre au lot', url },
      reason: 'Vous recevez cet e-mail parce que vous avez demandé l’accès à ce lot sur Batimatch.',
      text: `Votre accès au lot ${lot} (projet ${project}) est accepté.\n\nRépondre au lot : ${url}`,
    }
  }
  if (n.kind === 'offer_reminder') {
    const url = `${SITE}/#/p/${n.project_id}/l/${n.lot_id}`
    const buyer = n.data.buyer || 'L’acheteur'
    const who = n.data.contact ? `${n.data.contact} (${buyer})` : buyer
    return {
      subject: `Relance : votre offre pour le lot ${lot}, ${project}`,
      preheader: `${who} attend votre offre${n.data.due ? ` avant le ${n.data.due}` : ''}.`,
      title: 'Votre offre est attendue',
      subtitle: `${who} vous relance sur Batimatch.`,
      bodyHtml: facts([['Projet', project], ['Lot', lot], ['Date de remise', n.data.due ?? ''], ['Demandé par', who]]) +
        p('Pour rappel, vous avez accès à ce lot et nous n’avons pas encore reçu votre offre. Le bouton ci-dessous vous amène directement à la DPGF à compléter.') +
        p('Si vous ne souhaitez pas répondre, vous pouvez l’indiquer sur la page du lot : l’acheteur en sera informé.'),
      cta: { label: 'Répondre à la DPGF', url },
      reason: 'Vous recevez cet e-mail parce que vous êtes accepté sur ce lot dans Batimatch et que l’acheteur vous a relancé.',
      text: `${who} vous relance : votre offre est attendue pour le lot ${lot} (projet ${project})${n.data.due ? `, avant le ${n.data.due}` : ''}.

Répondre à la DPGF : ${url}`,
      replyTo: n.data.email && EMAIL_RE.test(n.data.email) ? n.data.email : undefined,
    }
  }
  if (n.kind === 'lot_published') {
    const url = `${SITE}/#/p/${n.project_id}/l/${n.lot_id}`
    const buyer = n.data.buyer || 'L’acheteur'
    const who = n.data.contact ? `${n.data.contact} (${buyer})` : buyer
    return {
      subject: `La DPGF est en ligne : lot ${lot}, ${project}`,
      preheader: `Vous pouvez saisir votre offre${n.data.due ? ` avant le ${n.data.due}` : ''}.`,
      title: 'La DPGF est en ligne',
      subtitle: 'Le lot sur lequel vous êtes invité est ouvert aux réponses.',
      bodyHtml: facts([['Projet', project], ['Lot', lot], ['Date de remise', n.data.due ?? ''], ['Demandé par', who], ['Dossier', n.data.dossier ? dossierText(n.data.dossier) : '']]) +
        dossierP(n.data.dossier) +
        p('Saisissez vos prix unitaires dans la DPGF et joignez votre notice technique avant la date de remise. Votre offre reste modifiable jusqu’à cette date.'),
      cta: { label: 'Répondre à la DPGF', url },
      reason: 'Vous recevez cet e-mail parce que vous êtes invité sur ce lot dans Batimatch.',
      text: `La DPGF du lot ${lot} (projet ${project}) est en ligne${n.data.due ? `, à remettre avant le ${n.data.due}` : ''}.\n\nRépondre à la DPGF : ${url}`,
      replyTo: n.data.email && EMAIL_RE.test(n.data.email) ? n.data.email : undefined,
    }
  }
  if (n.kind === 'question_asked') {
    const url = `${SITE}/#/p/${n.project_id}/l/${n.lot_id}/questions`
    const q = n.data.comment ?? ''
    return {
      subject: `Question de ${company} : lot ${lot}`,
      preheader: q.slice(0, 110),
      title: 'Nouvelle question',
      subtitle: `${company} vous pose une question sur le lot ${lot}.`,
      bodyHtml: facts([['Entreprise', company], ['Contact', n.data.contact ?? ''], ['Lot', lot], ['Projet', project]]) +
        quote('Question', q) +
        p('Répondez depuis Batimatch : en privé, ou en publiant l’échange pour toutes les entreprises du lot, sans le nom de l’auteur.'),
      cta: { label: 'Répondre', url },
      reason: 'Vous recevez cet e-mail parce que vous êtes l’acheteur de ce projet sur Batimatch.',
      text: `${company} vous pose une question sur le lot ${lot} (projet ${project}) :\n\n${q}\n\nRépondre : ${url}`,
    }
  }
  if (n.kind === 'question_answered' || n.kind === 'question_published') {
    const url = `${SITE}/#/p/${n.project_id}/l/${n.lot_id}#questions`
    const buyer = n.data.buyer || 'L’acheteur'
    const mine = n.kind === 'question_answered'
    const q = n.data.comment ?? ''
    const a = n.data.answer ?? ''
    return {
      subject: mine ? `Réponse à votre question : lot ${lot}` : `Nouvelle réponse publiée : lot ${lot}`,
      preheader: a.slice(0, 110),
      title: mine ? 'Réponse à votre question' : 'Nouvelle réponse publiée',
      subtitle: mine ? `${buyer} a répondu à votre question.` : `${buyer} a publié une réponse pour toutes les entreprises du lot.`,
      bodyHtml: facts([['Projet', project], ['Lot', lot]]) +
        quote(mine ? 'Votre question' : 'Question d’une entreprise', q, '#75838F') +
        quote(`Réponse de ${buyer}`, a) +
        (mine && n.data.public ? p('L’acheteur a publié cet échange pour toutes les entreprises du lot, sans votre nom.') : ''),
      cta: { label: 'Voir dans Batimatch', url },
      reason: mine ? 'Vous recevez cet e-mail parce que vous avez posé cette question sur Batimatch.' : 'Vous recevez cet e-mail parce que vous êtes accepté sur ce lot dans Batimatch.',
      text: `${mine ? 'Votre question' : 'Question'} : ${q}\n\nRéponse de ${buyer} : ${a}\n\nVoir dans Batimatch : ${url}`,
    }
  }
  if (n.kind === 'sso_requested') {
    const url = `${SITE}/#/admin`
    const d = n.data
    const provider = d.provider === 'other' ? 'Autre fournisseur' : 'Microsoft Entra ID'
    return {
      subject: `Demande SSO : ${company}`,
      preheader: `${d.contact || company} demande la connexion SSO. Traitez la demande depuis le panneau admin.`,
      title: 'Nouvelle demande SSO',
      subtitle: 'Une entreprise souhaite se connecter à Batimatch avec ses comptes professionnels.',
      bodyHtml: facts([['Entreprise', company], ['Contact', d.contact ?? ''], ['E-mail', d.email ?? ''], ['Téléphone', d.phone ?? ''], ['Utilisateurs', d.users ?? ''], ['Annuaire', provider]]) +
        (d.message ? p(`<strong style="color:#1B2A3A;">Message :</strong><br>${esc(d.message).replace(/\n/g, '<br>')}`) : '') +
        p('Répondez, appelez et suivez l’activation depuis le panneau admin. Un accusé de réception est déjà parti vers l’entreprise.'),
      cta: { label: 'Traiter la demande', url },
      reason: 'Vous recevez cet e-mail parce que vous administrez Batimatch.',
      text: `${company} demande la connexion SSO.\nContact : ${d.contact ?? ''}\nE-mail : ${d.email ?? ''}\nTéléphone : ${d.phone ?? ''}\nUtilisateurs : ${d.users ?? ''}\nAnnuaire : ${provider}\n${d.message ? `Message : ${d.message}\n` : ''}\nTraiter la demande : ${url}`,
      replyTo: d.email && EMAIL_RE.test(d.email) ? d.email : undefined,
    }
  }
  return null
}

interface SsoMessage {
  id: string
  request_id: string
  kind: 'ack' | 'reply'
  subject: string
  body: string
}

/** E-mail destiné à l'entreprise qui a demandé le SSO */
function composeSso(m: SsoMessage): Mail {
  const reason = 'Vous recevez cet e-mail parce qu’une demande de connexion SSO a été déposée avec cette adresse sur Batimatch.'
  if (m.kind === 'ack') {
    // Texte fixe, sans aucune donnée saisie dans le formulaire
    return {
      subject: 'Votre demande de connexion SSO Batimatch est bien reçue',
      preheader: 'Nous revenons vers vous pour préparer l’activation avec votre service informatique.',
      title: 'Demande bien reçue',
      subtitle: 'Connexion SSO à Batimatch avec vos comptes professionnels.',
      bodyHtml:
        p('Bonjour,').replace('margin:18px 0 0', 'margin:0') +
        p('Nous avons bien reçu votre demande de connexion SSO (authentification unique). Nous revenons vers vous rapidement pour préparer l’activation avec votre service informatique.') +
        p('Avec le SSO, vos collaborateurs se connectent à Batimatch avec leur compte professionnel : aucun mot de passe supplémentaire, et un compte désactivé dans votre annuaire ne peut plus se connecter.') +
        p('Si vous n’êtes pas à l’origine de cette demande, vous pouvez ignorer ce message.'),
      cta: { label: 'Découvrir Batimatch', url: SITE },
      reason,
      text: `Bonjour,\n\nNous avons bien reçu votre demande de connexion SSO à Batimatch. Nous revenons vers vous rapidement pour préparer l'activation avec votre service informatique.\n\nSi vous n'êtes pas à l'origine de cette demande, vous pouvez ignorer ce message.\n\n${SITE}`,
    }
  }
  return {
    subject: m.subject.trim(),
    preheader: m.body.trim().replace(/\s+/g, ' ').slice(0, 110),
    title: 'Votre connexion SSO Batimatch',
    subtitle: 'Suite de votre demande de connexion avec vos comptes professionnels.',
    bodyHtml: paragraphs(m.body).replace('margin:18px 0 0', 'margin:0'),
    cta: { label: 'Ouvrir Batimatch', url: SITE },
    reason,
    text: `${m.body.trim()}\n\n${SITE}`,
  }
}

// ─── CPRD ──────────────────────────────────────────────────────────────────────
const parisToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris' }).format(new Date())
const fullName = (pr: { first_name?: string | null; last_name?: string | null } | null | undefined) => `${pr?.first_name ?? ''} ${pr?.last_name ?? ''}`.trim()
const lotLabel = (l: { code?: string | null; name?: string | null } | null) => {
  if (!l) return null
  const code = (l.code ?? '').trim()
  const name = (l.name ?? '').trim()
  return (!name || code.toLowerCase().includes(name.toLowerCase()) ? code : !code ? name : `${code} – ${name}`) || null
}
const TONE = { bad: '#B42318', warn: '#995C00', plan: '#2A5C8F' }

function cprdHtml(c: MailContent, facts_: [string, string][]): string {
  return (
    (c.quote ? quote(c.quote.who, c.quote.text).replace('margin:18px 0 0', 'margin:0 0 18px') : '') +
    facts(facts_) +
    c.paragraphs.map((x) => p(esc(x))).join('') +
    c.lists
      .map(
        (l) =>
          `<div style="height:18px;line-height:18px;font-size:0;">&nbsp;</div><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td style="padding:0 0 6px;font:700 13px/20px ${SANS};color:${TONE[l.tone]};">${esc(`${l.icon} ${l.label}`)}</td></tr>` +
          l.items.map((i) => `<tr><td style="padding:7px 0;border-top:1px solid #D3DBE3;font:400 14px/21px ${SANS};color:#1B2A3A;">${esc(i)}</td></tr>`).join('') +
          (l.more ? `<tr><td style="padding:7px 0;border-top:1px solid #D3DBE3;font:400 13px/20px ${SANS};color:#75838F;">et ${l.more} autre${l.more > 1 ? 's' : ''} dans Batimatch</td></tr>` : '') +
          `</table>`,
      )
      .join('')
  )
}
const cprdText = (c: MailContent, url: string) =>
  [c.quote ? `${c.quote.who} : « ${c.quote.text} »` : '', c.title, c.subtitle, ...c.paragraphs, ...c.lists.map((l) => `${l.icon} ${l.label}\n${l.items.map((i) => `- ${i}`).join('\n')}${l.more ? `\n- et ${l.more} autres` : ''}`), url]
    .filter(Boolean)
    .join('\n\n')

// deno-lint-ignore no-explicit-any
async function sendCprdMail(sb: any, key: string, id: string) {
  const now = new Date().toISOString()
  const { data: m } = await sb.from('cprd_mails').update({ status: 'sending' }).eq('id', id).eq('status', 'queued').lte('send_after', now).select('*').maybeSingle()
  if (!m) return { sent: false }
  const done = (patch: Record<string, unknown>, count = true) => sb.from('cprd_mails').update({ attempts: m.attempts + (count ? 1 : 0), ...patch }).eq('id', id)
  const skip = async (why: string) => (await done({ status: 'skipped', error: why }), { sent: false, skipped: why })
  const today = parisToday()

  const { data: pr } = await sb.from('projects').select('id, name, owner_id, is_example, deleted_at').eq('id', m.project_id).maybeSingle()
  if (!pr || pr.is_example || pr.deleted_at) return skip('projet')
  const profile = async (uid: string | null) => (uid ? (await sb.from('profiles').select('first_name, last_name, company_name, phone, email').eq('id', uid).maybeSingle()).data : null)
  const emailOf = async (uid: string) => (await sb.auth.admin.getUserById(uid)).data?.user?.email ?? null
  // « Lien ouvert » et « à valider » viennent d'une action de l'entreprise : ils partent au nom de Batimatch
  const fromTeam = !m.to_member || m.kind === 'team' || m.kind === 'assigned'
  const sender = fromTeam ? await profile(m.sent_by) : null
  const owner = await profile(pr.owner_id)

  const sheetInfo = async (sid: string) => {
    const { data: s } = await sb.from('cprd_sheets').select('id, project_id, company_name, lot_id, lot_code, status, rows, parties, token, contacts, people, lead_id, helpers, due_date').eq('id', sid).maybeSingle()
    if (!s) return null
    const { data: cons } = s.lot_id ? await sb.from('lots').select('code, name').eq('id', s.lot_id).maybeSingle() : { data: null }
    // Lot choisi dans la liste des lots du projet : « L04 – Gros œuvre »
    let lot: { code?: string | null; name?: string | null } | null = cons
    if (s.lot_code) {
      const { data: st } = await sb.from('cprd_settings').select('codes').eq('project_id', s.project_id).maybeSingle()
      const entry = ((st?.codes?.lots ?? []) as { code: string; label?: string }[]).find((c) => c.code === s.lot_code)
      lot = { code: s.lot_code, name: entry?.label || cons?.name || '' }
    }
    const { data: mem } = await sb.from('cprd_members').select('user_id').eq('sheet_id', sid)
    return { ...s, lot: lotLabel(lot), members: (mem ?? []).map((x: { user_id: string }) => x.user_id), rows: normalizeRows(s.rows), parties: (s.parties ?? []) as CprdParty[], status: s.status as CprdStatus }
  }
  const leadOf = async (leadId: string | null) => {
    if (!leadId) return null
    const { data: t } = await sb.from('cprd_team').select('email, user_id').eq('id', leadId).maybeSingle()
    if (!t) return null
    const lp = await profile(t.user_id)
    return { name: fullName(lp) || t.email, phone: lp?.phone || null, email: (t.user_id ? await emailOf(t.user_id) : null) ?? t.email, company: lp?.company_name || '' }
  }

  let to: string[] = []
  let content: MailContent | null = null
  let url = SITE
  let facts_: [string, string][] = [['Projet', pr.name]]
  let replyTo: string | null = null
  let fromName = 'Batimatch'
  const who = fullName(sender)
  const eg = sender?.company_name || owner?.company_name || ''

  if (m.to_member) {
    // Équipe de l'entreprise générale
    const { data: t } = await sb.from('cprd_team').select('email, user_id, role, token').eq('id', m.to_member).maybeSingle()
    if (!t) return skip('destinataire')
    to = [(t.user_id ? await emailOf(t.user_id) : null) ?? t.email]
    const ids: string[] = m.kind === 'to_validate' ? [m.sheet_id] : (m.data?.sheets ?? [])
    let infos = (await Promise.all(ids.slice(0, 30).map((x) => sheetInfo(x)))).filter(Boolean)
    // Attribution : seulement les entreprises dont il est encore responsable (une case décochée entre-temps n'écrit pas)
    if (m.kind === 'assigned') {
      infos = infos.filter((s) => s!.lead_id === m.to_member || ((s!.helpers ?? []) as string[]).includes(m.to_member))
      if (!infos.length) return skip('plus attribué')
    }
    const first = infos[0]
    content = (composeCprdMail as (c: unknown) => MailContent | null)({
      kind: m.kind, project: pr.name, lot: first?.lot ?? null, company: first?.company_name ?? '', eg, lead: null, sender: who, message: m.message ?? '',
      due: null, today, role: t.role,
      sheets: infos.map((s) => ({ company: s!.company_name, lot: s!.lot, state: handOf(s!, today).label, lead: s!.lead_id === m.to_member })),
      docs: first ? pointOf(first.rows, first.parties, first.status, today).total : 0,
    })
    url = m.kind === 'team' ? `${SITE}/#/cprd/equipe/${t.token}` : m.kind === 'to_validate' && first ? `${SITE}/#/cprd/s/${first.id}` : `${SITE}/#/cprd/p/${pr.id}`
    if (m.kind === 'to_validate' && first) facts_ = [['Projet', pr.name], ['Entreprise', first.company_name], ['Lot', first.lot ?? '']]
    replyTo = sender?.email ?? owner?.email ?? null
    if (who) fromName = `${who}${eg ? ` (${eg})` : ''} via Batimatch`
  } else {
    // Entreprise : ses contacts et les comptes qui ont rejoint son CPRD
    const s = await sheetInfo(m.sheet_id)
    if (!s) return skip('feuille')
    const memberEmails = (await Promise.all(s.members.map((u: string) => emailOf(u)))).filter(Boolean) as string[]
    // Chaque contact choisit ses e-mails : tout, l'essentiel (invitation, validation, à reprendre, refus de visa) ou aucun
    const essential = ['invite', 'validated', 'rework', 'refused'].includes(m.kind)
    const muted = new Set(
      ((s.people ?? []) as { email?: string; notify?: string }[])
        .filter((p) => p.notify === 'none' || (p.notify === 'key' && !essential))
        .map((p) => String(p.email ?? '').toLowerCase()),
    )
    to = [...new Set([...(s.contacts ?? []), ...memberEmails].map((e) => e.trim().toLowerCase()).filter((e) => EMAIL_RE.test(e) && !muted.has(e)))].slice(0, 20)
    if (!to.length) return skip('aucune adresse')
    const lead = await leadOf(s.lead_id)
    const egName = lead?.company || eg
    content = (composeCprdMail as (c: unknown) => MailContent | null)({
      kind: m.kind, project: pr.name, lot: s.lot, company: s.company_name, eg: egName, lead, sender: who, message: m.message ?? '',
      due: s.due_date, today, point: pointOf(s.rows, s.parties, s.status, today), refs: m.data?.refs ?? [],
    })
    url = `${SITE}/#/cprd/rejoindre/${s.token}`
    facts_ = [['Projet', pr.name], ['Lot', s.lot ?? ''], ['Entreprise', s.company_name]]
    replyTo = lead?.email ?? sender?.email ?? null
    const signer = who || lead?.name || ''
    fromName = `${signer ? `${signer}${egName ? ` (${egName})` : ''}` : egName || 'Batimatch'}${signer || egName ? ' via Batimatch' : ''}`
  }
  if (!content) return skip('rien à faire')

  const mail = {
    subject: content.subject,
    preheader: content.preheader,
    title: content.title,
    subtitle: content.subtitle,
    bodyHtml: cprdHtml(content, facts_).replace('margin:18px 0 0', 'margin:0'),
    cta: { label: content.cta, url },
    reason: content.reason,
    text: cprdText(content, url),
  }
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', 'Idempotency-Key': `cprd-${id}` },
    body: JSON.stringify({
      from: `"${fromName.replace(/["<>\\]/g, '')}" <batimatch@paceapp.fr>`,
      to,
      reply_to: replyTo && EMAIL_RE.test(replyTo) ? replyTo : REPLY_TO,
      subject: mail.subject,
      html: layout(mail),
      text: mail.text,
    }),
  })
  if (res.ok) {
    await done({ status: 'sent', emailed_at: new Date().toISOString(), to_emails: to, error: null })
    return { sent: true }
  }
  const detail = (await res.text()).slice(0, 300)
  // Trop d'envois d'un coup (429) : nouvel essai dans une minute, sans compter d'échec ;
  // panne passagère : nouvel essai dans 2 minutes (5 essais au plus)
  if (res.status === 429) {
    await done({ status: 'queued', send_after: new Date(Date.now() + 60_000 + Math.random() * 30_000).toISOString(), error: `${res.status} ${detail}` }, false)
  } else if (res.status >= 500 && m.attempts + 1 < 5) {
    await done({ status: 'queued', send_after: new Date(Date.now() + 120_000).toISOString(), error: `${res.status} ${detail}` })
  } else {
    await done({ status: 'failed', error: `${res.status} ${detail}` })
  }
  return { error: 'resend', status: res.status }
}

// ─── FQR : envoi et relance aux destinataires, réponse reçue à l'auteur ───
async function sendFqrMail(sb: any, key: string, id: string) {
  const now = new Date().toISOString()
  const { data: m } = await sb.from('fqr_mails').update({ status: 'sending' }).eq('id', id).eq('status', 'queued').lte('send_after', now).select('*').maybeSingle()
  if (!m) return { sent: false }
  const done = (patch: Record<string, unknown>, count = true) => sb.from('fqr_mails').update({ attempts: m.attempts + (count ? 1 : 0), ...patch }).eq('id', id)
  const skip = async (why: string) => (await done({ status: 'skipped', error: why }), { sent: false, skipped: why })
  if (!EMAIL_RE.test(m.to_email ?? '')) return skip('adresse')
  const { data: f } = await sb.from('fqr_items').select('id, project_id, number, indice, ref, subject, due_date, recipients, template, data, created_by, status, replaced_by, pdf').eq('id', m.fqr_id).maybeSingle()
  if (!f || f.replaced_by) return skip('fqr')
  const { data: pr } = await sb.from('projects').select('name, is_example, deleted_at').eq('id', f.project_id).maybeSingle()
  if (!pr || pr.is_example || pr.deleted_at) return skip('projet')
  const { data: author } = f.created_by ? await sb.from('profiles').select('first_name, last_name, company_name, email').eq('id', f.created_by).maybeSingle() : { data: null }
  const authorName = fullName(author) || author?.email || 'L’entreprise générale'
  const company = author?.company_name || ''
  const who = company ? `${authorName} (${company})` : authorName
  const no = `N°${String(f.number).padStart(2, '0')}`
  const day = (iso: string | null) => (iso ? iso.slice(0, 10).split('-').reverse().join('/') : '')
  const url = `${SITE}/#/fqr/f/${f.id}`
  const subject = (f.subject || 'Fiche question réponse').slice(0, 90)
  const blocks = ((f.template?.blocks ?? []) as { id: string; type: string; label: string; party?: string }[])
  const partyNames: Record<string, string> = { MOE: 'la maîtrise d’œuvre', MOA: 'le maître d’ouvrage', AMO: 'l’assistant au maître d’ouvrage', BC: 'le bureau de contrôle', BET: 'le bureau d’études', ARC: 'l’architecte', OPC: 'l’OPC' }
  let mail: Mail
  if (m.kind === 'answered') {
    const block = blocks.find((b) => b.id === m.data?.block)
    const by = String(m.data?.by ?? 'Un destinataire')
    const text = String(f.data?.[m.data?.block]?.text ?? '').slice(0, 600)
    mail = {
      subject: `Réponse reçue : FQR ${no} – ${subject}`,
      preheader: `${by} a répondu à la FQR ${no}.`,
      title: 'Réponse reçue',
      subtitle: `${by} a répondu à votre FQR.`,
      bodyHtml:
        facts([['Projet', pr.name], ['FQR', `${no}${f.ref ? ` · ${f.ref}` : ''}`], ['Objet', subject], ['Bloc', block?.label ?? 'Réponse']]) +
        (text ? quote(by, text) : '') +
        p(f.status === 'answered' ? 'Toutes les réponses attendues sont arrivées : la FQR est répondue.' : 'D’autres réponses sont encore attendues.'),
      cta: { label: 'Voir la réponse', url },
      reason: 'Vous recevez cet e-mail parce que vous avez rédigé cette FQR sur Batimatch.',
      text: `${by} a répondu à la FQR ${no} (${subject}).\nProjet : ${pr.name}\n\n${text}\n\n${url}`,
    }
  } else if (m.kind === 'closed') {
    const answers = blocks
      .filter((b) => b.type === 'answer' && String(f.data?.[b.id]?.text ?? '').trim())
      .map((b) => quote(`${b.label}${f.data?.[b.id]?.by ? ` – ${String(f.data[b.id].by)}` : ''}`, String(f.data[b.id].text).slice(0, 400)))
      .join('')
    mail = {
      subject: `FQR ${no} clôturée : ${subject}`,
      preheader: `La FQR ${no} de ${pr.name} est clôturée.`,
      title: 'FQR clôturée',
      subtitle: `${who} a clôturé la FQR ${no}. Voici la fiche finale.`,
      bodyHtml: facts([['Projet', pr.name], ['FQR', `${no}${f.ref ? ` · ${f.ref}` : ''}`], ['Objet', subject]]) + answers + p(`Les réponses ne sont plus modifiables.${f.pdf ? ' La fiche finale est jointe en PDF.' : ''}`),
      cta: { label: 'Voir la fiche finale', url },
      reason: `Vous recevez cet e-mail parce que vous êtes destinataire ou en copie de cette FQR sur Batimatch.`,
      text: `${who} a clôturé la FQR ${no} (${subject}).\nProjet : ${pr.name}\n\n${url}`,
      replyTo: author?.email && EMAIL_RE.test(author.email) ? author.email : undefined,
    }
  } else {
    const rs = ((f.recipients ?? []) as { email: string; name?: string; party?: string }[]).filter((r) => r.email === m.to_email)
    const roles = [...new Set(rs.map((r) => r.party ?? ''))].filter((x) => blocks.some((b) => b.type === 'answer' && b.party === x))
    const copy = !roles.length && rs.some((r) => r.party === 'COPIE')
    const opinion = m.kind === 'reminder' && m.data?.opinion === true
    const modified = m.kind === 'reminder' && m.data?.modified === true
    const fields = modified && Array.isArray(m.data?.fields) ? (m.data.fields as unknown[]).map(String).filter(Boolean).slice(0, 12) : []
    const remind = m.kind === 'reminder' && !opinion && !modified
    const late = remind && f.due_date && f.due_date < parisToday()
    const question = blocks.filter((b) => b.type === 'text' && /question/i.test(b.label)).map((b) => String(f.data?.[b.id]?.text ?? '')).find((t) => t.trim()) ?? ''
    const fromParty = partyNames[String(m.data?.from_party ?? '')] ?? 'la maîtrise d’œuvre'
    mail = {
      subject: modified
        ? `Modifiée – FQR ${no} : ${subject}`
        : opinion
        ? `Avis sollicité – FQR ${no} : ${subject}`
        : `${remind ? 'Relance – ' : ''}${copy ? 'Pour information – ' : ''}FQR ${no} : ${subject}${f.due_date && !copy ? ` – réponse attendue le ${day(f.due_date)}` : ''}`,
      preheader: copy ? `${who} vous met en copie d’une FQR sur ${pr.name}.` : `${who} vous pose une question sur ${pr.name}.`,
      title: modified ? 'FQR modifiée' : opinion ? 'Votre avis est sollicité' : copy ? 'FQR pour information' : remind ? (late ? 'Réponse attendue (en retard)' : 'Petit rappel') : 'Une question vous est posée',
      subtitle: modified
        ? `${who} a corrigé la FQR ${no} (même indice)${fields.length ? ` : ${fields.join(', ')}` : ''}. La fiche jointe remplace la précédente.`
        : opinion
        ? `${fromParty.charAt(0).toUpperCase()}${fromParty.slice(1)} sollicite votre avis sur la FQR ${no}.`
        : copy
          ? `${who} vous met en copie de la FQR ${no}. Aucune réponse n’est attendue de vous.`
          : `${who} vous adresse la FQR ${no}${roles.length ? `, pour ${roles.map((r) => partyNames[r] ?? r).join(' et ')}` : ''}.`,
      bodyHtml:
        facts([['Projet', pr.name], ['FQR', `${no}${f.ref ? ` · ${f.ref}` : ''}`], ['Objet', subject], ...(f.due_date ? ([['Retour demandé le', day(f.due_date)]] as [string, string][]) : [])]) +
        (question ? quote('Question posée', question.slice(0, 500)) : '') +
        (m.message ? quote(authorName, m.message, '#75838F') : '') +
        (f.pdf ? p('📄 La fiche est jointe en PDF.') : '') +
        p(roles.length ? 'Ouvrez la fiche et répondez directement dans votre bloc : texte, images ou plans, et la case à cocher s’il y en a une.' : 'Ouvrez la fiche pour la consulter.') +
        p('Connectez-vous avec cette adresse e-mail (un code vous est envoyé si vous n’avez pas de mot de passe).'),
      cta: { label: roles.length ? 'Ouvrir la FQR et répondre' : 'Ouvrir la FQR', url },
      reason: `Vous recevez cet e-mail parce que ${company || authorName} vous a adressé une FQR sur Batimatch.`,
      text: `${who} vous adresse la FQR ${no} : ${subject}\nProjet : ${pr.name}${f.due_date ? `\nRetour demandé le ${day(f.due_date)}` : ''}\n${question ? `\nQuestion : ${question.slice(0, 500)}\n` : ''}${m.message ? `\n${m.message}\n` : ''}\n${url}`,
      replyTo: author?.email && EMAIL_RE.test(author.email) ? author.email : undefined,
    }
  }
  // La fiche en PDF jointe (envoi, relance, clôture), si l'équipe l'a déposée et qu'elle reste légère
  let attachments: { filename: string; content: string }[] | undefined
  if (m.kind !== 'answered' && typeof f.pdf === 'string' && f.pdf.startsWith(`${f.project_id}/${f.id}/`)) {
    const { data: blob } = await sb.storage.from('fqr-files').download(f.pdf)
    if (blob && blob.size <= 10 * 1024 * 1024) {
      const bytes = new Uint8Array(await blob.arrayBuffer())
      let bin = ''
      for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
      attachments = [{ filename: `${(f.ref || `FQR ${no}`).replace(/[\\/:*?"<>|]+/g, '-')}.pdf`, content: btoa(bin) }]
    }
  }
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', 'Idempotency-Key': `fqr-${id}` },
    body: JSON.stringify({
      from: m.kind === 'answered' ? FROM : `"${(company || authorName).replace(/["<>\\]/g, '').slice(0, 60)} via Batimatch" <batimatch@paceapp.fr>`,
      to: [m.to_email],
      reply_to: mail.replyTo ?? REPLY_TO,
      subject: mail.subject,
      html: layout(mail),
      text: mail.text,
      ...(attachments ? { attachments } : {}),
    }),
  })
  if (res.ok) {
    await done({ status: 'sent', emailed_at: new Date().toISOString(), error: null })
    return { sent: true }
  }
  const detail = (await res.text()).slice(0, 300)
  if (res.status === 429) await done({ status: 'queued', send_after: new Date(Date.now() + 60_000 + Math.random() * 30_000).toISOString(), error: `${res.status} ${detail}` }, false)
  else if (res.status >= 500 && m.attempts + 1 < 5) await done({ status: 'queued', send_after: new Date(Date.now() + 120_000).toISOString(), error: `${res.status} ${detail}` })
  else await done({ status: 'failed', error: `${res.status} ${detail}` })
  return { error: 'resend', status: res.status }
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

Deno.serve(async (req) => {
  if (req.method !== 'POST') return json({ error: 'method' }, 405)
  const payload = await req.json().catch(() => ({}))
  const ssoId = payload?.sso_message
  const lockId = payload?.lock_reset
  const invId = payload?.invitation
  const cprdId = payload?.cprd_mail
  const fqrId = payload?.fqr_mail
  const id = ssoId ?? lockId ?? invId ?? cprdId ?? fqrId ?? payload?.id
  if (typeof id !== 'string' || !/^[0-9a-f-]{36}$/i.test(id)) return json({ error: 'id' }, 400)

  const key = Deno.env.get('RESEND_API_KEY')
  if (!key) return json({ error: 'RESEND_API_KEY manquante' }, 500)
  const sb = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)
  const since = new Date(Date.now() - 15 * 60 * 1000).toISOString()
  const send = (to: string, mail: Mail) =>
    fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: FROM, to: [to], reply_to: mail.replyTo ?? REPLY_TO, subject: mail.subject, html: layout(mail), text: mail.text }),
    })

  // E-mail du CPRD : file d'envoi relue et verrouillée ; contenu calculé maintenant (même générateur que l'aperçu)
  if (cprdId) return json(await sendCprdMail(sb, key, id))
  if (fqrId) return json(await sendFqrMail(sb, key, id))

  /** Taille du dossier : pièces communes du projet et pièces des lots donnés */
  const dossierOf = async (projectId: string | null, lotIds: string[]): Promise<Dossier | null> => {
    if (!projectId) return null
    const ids = lotIds.filter((x) => /^[0-9a-f-]{36}$/i.test(x))
    const { data } = await sb.from('consultation_files').select('size').eq('project_id', projectId).or(ids.length ? `lot_id.is.null,lot_id.in.(${ids.join(',')})` : 'lot_id.is.null')
    return data?.length ? { n: data.length, size: data.reduce((s, f) => s + Number(f.size), 0) } : null
  }

  // Invitation d'une entreprise : le destinataire, le projet et les lots sont relus dans la base
  if (invId) {
    const { data: inv } = await sb
      .from('project_invitations')
      .update({ emailed_at: new Date().toISOString() })
      .eq('id', id)
      .is('emailed_at', null)
      .gte('updated_at', since)
      .select('id, project_id, email, lot_ids, user_id')
      .maybeSingle()
    if (!inv || !EMAIL_RE.test(inv.email)) return json({ sent: false })
    const { data: pr } = await sb.from('projects').select('name, access_code, owner_id, is_example').eq('id', inv.project_id).maybeSingle()
    if (!pr || pr.is_example) return json({ sent: false })
    const { data: lots } = await sb.from('lots').select('name, due_date, status, position').eq('project_id', inv.project_id).in('id', inv.lot_ids?.length ? inv.lot_ids : ['00000000-0000-0000-0000-000000000000']).order('position')
    if (!lots?.length) return json({ sent: false })
    const { data: buyer } = await sb.from('profiles').select('company_name, first_name, last_name, email').eq('id', pr.owner_id).maybeSingle()
    const company = buyer?.company_name || 'L’acheteur'
    const contact = `${buyer?.first_name ?? ''} ${buyer?.last_name ?? ''}`.trim()
    const who = contact ? `${contact} (${company})` : company
    const day = (iso: string | null) => (iso ? iso.split('-').reverse().join('/') : '')
    const online = lots.filter((l) => l.status !== 'draft')
    const drafts = lots.length - online.length
    const many = lots.length > 1
    const url = `${SITE}/#/rejoindre/${pr.access_code}`
    const invDossier = await dossierOf(inv.project_id, inv.lot_ids ?? [])
    const lotRows = lots
      .map((l) => `<tr><td style="padding:8px 0;border-top:1px solid #D3DBE3;font:700 15px/21px ${SANS};color:#1B2A3A;">${esc(l.name || 'Lot')}</td><td align="right" style="padding:8px 0 8px 12px;border-top:1px solid #D3DBE3;font:400 13px/21px ${SANS};color:#46586A;white-space:nowrap;">${l.status === 'draft' ? 'DPGF bientôt en ligne' : l.due_date ? `à remettre le ${esc(day(l.due_date))}` : 'DPGF en ligne'}</td></tr>`)
      .join('')
    const steps = inv.user_id
      ? `Connectez-vous à Batimatch : ${many ? 'ces lots vous sont déjà ouverts' : 'ce lot vous est déjà ouvert'}, sans demande d’accès.`
      : `Créez votre compte entreprise avec cette adresse e-mail (deux minutes) : ${many ? 'ces lots vous seront ouverts' : 'ce lot vous sera ouvert'} directement, sans demande d’accès.`
    const res = await send(inv.email, {
      subject: `${company} vous invite à répondre : ${pr.name}`,
      preheader: `${many ? `${lots.length} lots` : `Lot ${lots[0].name}`} à chiffrer sur Batimatch.`,
      title: 'Vous êtes invité à répondre',
      subtitle: `${who} vous consulte sur Batimatch.`,
      bodyHtml:
        facts([['Projet', pr.name], ['Demandé par', who]]) +
        `<div style="height:14px;line-height:14px;font-size:0;">&nbsp;</div><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td colspan="2" style="padding:0 0 6px;font:400 13px/20px ${SANS};color:#75838F;">${many ? 'Lots à chiffrer' : 'Lot à chiffrer'}</td></tr>${lotRows}</table>` +
        p(esc(steps)) +
        dossierP(invDossier) +
        (online.length ? p('Vous y saisissez vos prix unitaires dans la DPGF et joignez votre notice technique, avant la date de remise.') : '') +
        (drafts ? p(`${drafts === lots.length ? 'La DPGF n’est pas encore en ligne' : 'Une partie des DPGF n’est pas encore en ligne'} : vous recevrez un e-mail dès sa publication. D’ici là, vous pouvez déjà vous connecter.`) : '') +
        p('Si vous ne souhaitez pas répondre, indiquez-le sur la page du lot : l’acheteur en sera informé.'),
      hero: { src: `${SITE}/mail/chiffrage.gif`, alt: 'Une DPGF chiffrée ligne après ligne, puis l’offre envoyée' },
      cta: { label: inv.user_id ? 'Ouvrir le projet' : 'Créer mon compte et répondre', url },
      reason: `Vous recevez cet e-mail parce que ${company} vous a invité à répondre à une consultation sur Batimatch.`,
      text: `${who} vous invite à répondre sur Batimatch.\nProjet : ${pr.name}\n${lots.map((l) => `- ${l.name}${l.status === 'draft' ? ' (DPGF bientôt en ligne)' : l.due_date ? ` (à remettre le ${day(l.due_date)})` : ''}`).join('\n')}\n\n${steps}\n\n${url}`,
      replyTo: buyer?.email && EMAIL_RE.test(buyer.email) ? buyer.email : undefined,
    })
    if (!res.ok) {
      await sb.from('project_invitations').update({ emailed_at: null }).eq('id', id)
      return json({ error: 'resend', status: res.status, detail: await res.text() }, 502)
    }
    return json({ sent: true })
  }

  // Code oublié : le code à usage unique part vers l'acheteur du projet, puis il est effacé de la base
  if (lockId) {
    const { data: k } = await sb
      .from('project_locks')
      .update({ reset_emailed_at: new Date().toISOString() })
      .eq('project_id', id)
      .is('reset_emailed_at', null)
      .not('reset_code', 'is', null)
      .gte('reset_at', since)
      .select('project_id, reset_code')
      .maybeSingle()
    if (!k?.reset_code) return json({ sent: false })
    const { data: pr } = await sb.from('projects').select('name, owner_id').eq('id', id).maybeSingle()
    const { data: owner } = pr ? await sb.auth.admin.getUserById(pr.owner_id) : { data: null }
    const to = owner?.user?.email
    if (!pr || !to) return json({ sent: false })
    const url = `${SITE}/#/p/${id}`
    const res = await send(to, {
      subject: `Votre code pour déverrouiller « ${pr.name} »`,
      preheader: 'Code à usage unique, valable 30 minutes.',
      title: 'Code de déverrouillage',
      subtitle: 'Vous avez indiqué avoir oublié le code de verrouillage d’un projet.',
      bodyHtml:
        `<p style="margin:0;font:400 15px/24px ${SANS};color:#46586A;">Saisissez ce code dans Batimatch, puis choisissez un nouveau code de verrouillage :</p>` +
        `<p style="margin:18px 0 0;padding:16px;background:#F3F5F8;border:1px solid #D3DBE3;border-radius:10px;text-align:center;font:700 34px/40px 'Courier New',monospace;letter-spacing:8px;color:#1B2A3A;">${esc(k.reset_code)}</p>` +
        facts([['Projet', pr.name]]).replace('<table', '<div style="height:18px;line-height:18px;font-size:0;">&nbsp;</div><table') +
        p('Ce code est valable 30 minutes et ne sert qu’une fois. Si vous n’êtes pas à l’origine de cette demande, ignorez ce message : le projet reste verrouillé.'),
      cta: { label: 'Ouvrir le projet', url },
      reason: 'Vous recevez cet e-mail parce que vous êtes l’acheteur de ce projet sur Batimatch.',
      text: `Code de déverrouillage du projet « ${pr.name} » : ${k.reset_code}\nValable 30 minutes, à usage unique.\n\nOuvrir le projet : ${url}`,
    })
    if (!res.ok) {
      await sb.from('project_locks').update({ reset_emailed_at: null }).eq('project_id', id)
      return json({ error: 'resend', status: res.status, detail: await res.text() }, 502)
    }
    await sb.from('project_locks').update({ reset_code: null }).eq('project_id', id)
    return json({ sent: true })
  }

  // Message à une entreprise qui a demandé le SSO : même verrou, le destinataire est celui de la demande
  if (ssoId) {
    const { data: m } = await sb
      .from('sso_messages')
      .update({ emailed_at: new Date().toISOString() })
      .eq('id', id)
      .is('emailed_at', null)
      .gte('created_at', since)
      .select('id, request_id, kind, subject, body')
      .maybeSingle()
    if (!m) return json({ sent: false })
    const { data: r } = await sb.from('sso_requests').select('email').eq('id', m.request_id).maybeSingle()
    if (!r?.email || !EMAIL_RE.test(r.email)) return json({ sent: false })
    const res = await send(r.email, composeSso(m as SsoMessage))
    if (!res.ok) {
      await sb.from('sso_messages').update({ emailed_at: null }).eq('id', id)
      return json({ error: 'resend', status: res.status, detail: await res.text() }, 502)
    }
    return json({ sent: true })
  }

  // Verrou : une alerte récente, d'un type envoyé par e-mail, pas encore expédiée
  const { data: n } = await sb
    .from('notifications')
    .update({ emailed_at: new Date().toISOString() })
    .eq('id', id)
    .is('emailed_at', null)
    .in('kind', ['access_requested', 'access_approved', 'sso_requested', 'offer_reminder', 'lot_published', 'question_asked', 'question_answered', 'question_published'])
    .gte('created_at', since)
    .select('id, user_id, kind, project_id, lot_id, data')
    .maybeSingle()
  if (!n) return json({ sent: false })

  const release = () => sb.from('notifications').update({ emailed_at: null }).eq('id', id)
  if ((n.kind === 'lot_published' || n.kind === 'access_approved') && n.lot_id) n.data = { ...n.data, dossier: await dossierOf(n.project_id, [n.lot_id]) }
  const mail = compose(n as Notification)
  const { data: u } = await sb.auth.admin.getUserById(n.user_id)
  const to = u?.user?.email
  if (!mail || !to) return json({ sent: false })

  const res = await send(to, mail)
  if (!res.ok) {
    await release()
    return json({ error: 'resend', status: res.status, detail: await res.text() }, 502)
  }
  return json({ sent: true })
})
