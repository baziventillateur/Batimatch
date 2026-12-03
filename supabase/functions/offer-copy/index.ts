// Après l'envoi d'une offre par une entreprise :
//   • avis à l'acheteur (« nouvelle offre reçue »), avec le PDF de l'offre et la notice technique ;
//   • copie à l'entreprise (« voici ce que vous avez envoyé »), avec les mêmes pièces jointes.
// Appelée par l'application avec la session de l'entreprise. La fonction relit l'offre avec la clé
// de service, vérifie qu'elle appartient à l'appelant et qu'elle est envoyée, et ne part qu'une fois
// par version de l'offre (un repère est déposé dans le stockage avant l'envoi).
import { createClient } from 'jsr:@supabase/supabase-js@2'
import { encodeBase64 } from 'jsr:@std/encoding@1/base64'

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } })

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

const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]{2,}$/
const fmtDate = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' }) : '')
const safeName = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-zA-Z0-9._-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'offre'

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  if (req.method !== 'POST') return json({ error: 'method' }, 405)
  const key = Deno.env.get('RESEND_API_KEY')
  if (!key) return json({ error: 'RESEND_API_KEY manquante' }, 500)

  const sb = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)
  const token = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '')
  const { data: auth } = await sb.auth.getUser(token)
  const user = auth?.user
  if (!user) return json({ error: 'auth' }, 401)

  const body = await req.json().catch(() => null)
  const offerId = body?.offer_id
  const pdfPath = body?.pdf_path
  if (typeof offerId !== 'string' || !/^[0-9a-f-]{36}$/i.test(offerId) || typeof pdfPath !== 'string') return json({ error: 'request' }, 400)

  const { data: offer } = await sb.from('offers').select('id, lot_id, company_id, status, version, company_name, tech_note, contact_email').eq('id', offerId).maybeSingle()
  if (!offer || offer.company_id !== user.id) return json({ error: 'forbidden' }, 403)
  if (offer.status !== 'submitted') return json({ error: 'not_submitted' }, 409)
  const version = offer.version ?? 1
  if (!new RegExp(`^${offer.lot_id}/${user.id}/offre-envoyee-v\\d+\\.pdf$`).test(pdfPath)) return json({ error: 'path' }, 400)

  // Une seule fois par version : le repère échoue s'il existe déjà
  const marker = await sb.storage.from('offer-files').upload(`${offer.lot_id}/${user.id}/envoi-v${version}.ok`, new Blob(['ok']), { upsert: false, contentType: 'text/plain' })
  if (marker.error) return json({ buyer: false, company: false, already: true })

  const { data: lot } = await sb.from('lots').select('id, project_id, name, code, due_date').eq('id', offer.lot_id).maybeSingle()
  const { data: project } = lot ? await sb.from('projects').select('id, name, owner_id').eq('id', lot.project_id).maybeSingle() : { data: null }
  if (!lot || !project) return json({ error: 'lot' }, 404)
  const [{ data: buyerProfile }, { data: companyProfile }, buyerUser] = await Promise.all([
    sb.from('profiles').select('email, company_name, first_name, last_name').eq('id', project.owner_id).maybeSingle(),
    sb.from('profiles').select('email, company_name, logo_url').eq('id', user.id).maybeSingle(),
    sb.auth.admin.getUserById(project.owner_id),
  ])

  // Pièces jointes : le PDF de l'offre et, s'il y en a une, la notice technique
  const attachments: { filename: string; content: string }[] = []
  const pdf = await sb.storage.from('offer-files').download(pdfPath)
  if (pdf.data) attachments.push({ filename: `offre-${safeName(offer.company_name || 'entreprise')}-${safeName(lot.name)}.pdf`, content: encodeBase64(new Uint8Array(await pdf.data.arrayBuffer())) })
  const note = offer.tech_note as { path?: string; name?: string } | null
  if (note?.path && note.path.startsWith(`${offer.lot_id}/${user.id}/`)) {
    const f = await sb.storage.from('offer-files').download(note.path)
    if (f.data) attachments.push({ filename: note.name || 'notice-technique.pdf', content: encodeBase64(new Uint8Array(await f.data.arrayBuffer())) })
  }

  const company = offer.company_name || companyProfile?.company_name || 'Une entreprise'
  const buyer = buyerProfile?.company_name?.trim() || [buyerProfile?.first_name, buyerProfile?.last_name].filter(Boolean).join(' ') || 'l’acheteur'
  const lotName = [lot.code, lot.name].filter(Boolean).join(' ')
  const sentOn = fmtDate(new Date().toISOString())
  const joined = attachments.length > 1 ? 'L’offre détaillée en PDF et la notice technique sont jointes.' : 'L’offre détaillée est jointe en PDF.'
  const companyEmail = user.email ?? companyProfile?.email ?? ''
  const buyerEmail = buyerUser.data.user?.email ?? buyerProfile?.email ?? ''

  const send = async (to: string, mail: Mail) => {
    if (!EMAIL_RE.test(to)) return false
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: FROM, to: [to], reply_to: mail.replyTo ?? REPLY_TO, subject: mail.subject, html: layout(mail), text: mail.text, attachments }),
    })
    return res.ok
  }

  const offersUrl = `${SITE}/#/p/${project.id}/l/${lot.id}/offres`
  const responseUrl = `${SITE}/#/p/${project.id}/l/${lot.id}`
  const [toBuyer, toCompany] = await Promise.all([
    send(buyerEmail, {
      subject: `Nouvelle offre reçue : ${company}, lot ${lotName}`,
      preheader: `${company} vient d'envoyer son offre pour le projet ${project.name}.`,
      title: 'Nouvelle offre reçue',
      subtitle: `${company} a envoyé son offre${version > 1 ? ` (version ${version})` : ''}.`,
      bodyHtml: facts([['Entreprise', company], ['Lot', lotName], ['Projet', project.name], ['Reçue le', sentOn]]) +
        p(`${esc(joined)} Le comparatif de Batimatch l’intègre déjà avec les autres offres.`),
      cta: { label: 'Voir les offres', url: offersUrl },
      reason: 'Vous recevez cet e-mail parce que vous êtes l’acheteur de ce projet sur Batimatch.',
      replyTo: EMAIL_RE.test(offer.contact_email ?? '') ? offer.contact_email : EMAIL_RE.test(companyEmail) ? companyEmail : undefined,
      text: `${company} a envoyé son offre pour le lot ${lotName} (projet ${project.name}).\n${joined}\n\nVoir les offres : ${offersUrl}`,
    }),
    send(companyEmail, {
      subject: `Copie de votre offre : lot ${lotName}, ${project.name}`,
      preheader: `Voici ce que vous avez envoyé à ${buyer}.`,
      title: 'Votre offre est envoyée',
      subtitle: `Voici la copie de ce que ${buyer} a reçu.`,
      bodyHtml: facts([['Acheteur', buyer], ['Lot', lotName], ['Projet', project.name], ['Envoyée le', sentOn], ['Remise des offres', fmtDate(lot.due_date)]]) +
        p(`${esc(joined)} Vous pouvez encore modifier votre offre jusqu’à la date de remise ; l’acheteur verra alors la nouvelle version.`),
      cta: { label: 'Revoir mon offre', url: responseUrl },
      reason: 'Vous recevez cet e-mail parce que vous venez d’envoyer une offre sur Batimatch.',
      text: `Votre offre pour le lot ${lotName} (projet ${project.name}) a été envoyée à ${buyer} le ${sentOn}.\n${joined}\n\nRevoir mon offre : ${responseUrl}`,
    }),
  ])
  return json({ buyer: toBuyer, company: toCompany })
})
