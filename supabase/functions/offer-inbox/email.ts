// E-mails de suivi de l'import par e-mail, à la charte des autres e-mails Batimatch (notify-email).
export const SITE = 'https://batimatch.paceapp.fr'
const FROM = 'Batimatch <batimatch@paceapp.fr>'
const REPLY_TO = 'contact@paceapp.fr'
const SANS = 'Arial,Helvetica,sans-serif'

export const esc = (s: unknown) =>
  String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

export interface Mail {
  subject: string
  preheader: string
  title: string
  subtitle: string
  bodyHtml: string
  cta: { label: string; url: string }
  reason: string
  text: string
  hero?: { src: string; alt: string }
}

/** Même charte que les e-mails de connexion (supabase/emails/code.html) */
export function layout(m: Mail): string {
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

export const row = (label: string, value: string) =>
  `<tr><td style="padding:7px 0;font:400 13px/20px ${SANS};color:#75838F;width:110px;vertical-align:top;">${esc(label)}</td><td style="padding:7px 0;font:700 15px/22px ${SANS};color:#1B2A3A;">${esc(value)}</td></tr>`
export const facts = (rows: [string, string][]) =>
  `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="#F3F5F8" style="background:#F3F5F8;border:1px solid #D3DBE3;border-radius:10px;"><tr><td style="padding:10px 18px;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0">${rows.filter((r) => r[1]).map((r) => row(r[0], r[1])).join('')}</table></td></tr></table>`
export const p = (html: string) => `<p style="margin:18px 0 0;font:400 15px/24px ${SANS};color:#46586A;">${html}</p>`

/** Envoie l'e-mail ; en réponse au mail transféré quand on connaît son identifiant (même fil dans la messagerie) */
export async function send(to: string, mail: Mail, inReplyTo?: string | null): Promise<boolean> {
  const key = Deno.env.get('RESEND_API_KEY')
  if (!key) return false
  const headers: Record<string, string> = {}
  if (inReplyTo) {
    headers['In-Reply-To'] = inReplyTo
    headers['References'] = inReplyTo
  }
  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: FROM, to: [to], reply_to: REPLY_TO, subject: mail.subject, html: layout(mail), text: mail.text, headers }),
    })
    if (!res.ok) console.error('resend', res.status, (await res.text()).slice(0, 300))
    return res.ok
  } catch (e) {
    console.error('resend', e)
    return false
  }
}
