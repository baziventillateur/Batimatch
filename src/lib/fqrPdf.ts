/**
 * PDF d'une FQR, mis en page comme la fiche papier : en-tête (logo, n°, affaire), émetteur / destinataire,
 * formulation de la demande, réponses côte à côte, copies, cartouche GED, puis les annexes en grand format.
 * Fabriqué dans le navigateur (jsPDF, chargé à la demande) : téléchargé, ou joint aux e-mails d'envoi et de clôture.
 */
import type { jsPDF as JsPdf } from 'jspdf'
import {
  COPY_PARTY,
  answerSkipped,
  fqrAnnexes,
  fqrRef,
  fqrSegments,
  isAnswered,
  partyLabel,
  prefillKey,
  recipientLabel,
  recipientsText,
  type FqrBlock,
  type FqrCodes,
  type FqrItem,
  type FqrValue,
} from './fqr'

type Rgb = [number, number, number]
const INK: Rgb = [20, 24, 30]
const INK2: Rgb = [80, 90, 102]
const INK3: Rgb = [130, 140, 150]
const GREY: Rgb = [236, 238, 241]
const RED: Rgb = [190, 30, 30]
const PAGE_W = 210
const PAGE_H = 297
const M = 12
const CW = PAGE_W - 2 * M
const BOTTOM = PAGE_H - 14

/** La police standard ne connaît que le latin-1 : on remplace les signes typographiques courants */
const latin = (s: string) =>
  s
    .replace(/[‘’]/g, "'")
    .replace(/[“”«»]/g, '"')
    .replace(/[–—−]/g, '-')
    .replace(/…/g, '...')
    .replace(/[  ]/g, ' ')
    .replace(/œ/g, 'oe')
    .replace(/Œ/g, 'OE')
    .replace(/[^\u0000-ÿ\n]/g, '')
const day = (iso: string | null | undefined) => (iso ? iso.slice(0, 10).split('-').reverse().join('/') : '')
const initials = (name: string) =>
  name
    .replace(/\(.*\)/, '')
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => w[0]?.toUpperCase())
    .join('')
    .slice(0, 3)

interface Img {
  data: string
  w: number
  h: number
}
/** Image en JPEG réduite (les photos et captures pèsent vite lourd dans un PDF joint à un e-mail) */
async function loadImage(url: string | null, max: number): Promise<Img | null> {
  if (!url) return null
  try {
    const img = new Image()
    img.crossOrigin = 'anonymous'
    img.src = url
    await img.decode()
    const k = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight))
    const c = document.createElement('canvas')
    c.width = Math.max(1, Math.round(img.naturalWidth * k))
    c.height = Math.max(1, Math.round(img.naturalHeight * k))
    const g = c.getContext('2d')!
    g.fillStyle = '#fff'
    g.fillRect(0, 0, c.width, c.height)
    g.drawImage(img, 0, 0, c.width, c.height)
    return { data: c.toDataURL('image/jpeg', 0.82), w: c.width, h: c.height }
  } catch {
    return null
  }
}

export interface FqrPdfInput {
  f: FqrItem
  codes: FqrCodes
  authorName: string
  /** Adresse lisible d'un fichier du stockage (lien signé) */
  url: (path: string) => Promise<string | null>
}

export async function buildFqrPdf({ f, codes, authorName, url }: FqrPdfInput): Promise<Blob> {
  const { jsPDF } = await import('jspdf')
  const doc: JsPdf = new jsPDF({ unit: 'mm', format: 'a4' })
  doc.setLineWidth(0.3)
  doc.setDrawColor(...INK)
  const annexes = fqrAnnexes(f)
  const annexNo = (p: string) => annexes.find((a) => a.path === p)?.n
  const cache = new Map<string, Promise<Img | null>>()
  const image = (path: string, max: number) => {
    const k = `${max}|${path}`
    if (!cache.has(k))
      cache.set(
        k,
        url(path).then((u) => loadImage(u, max)),
      )
    return cache.get(k)!
  }
  let y = 12

  const font = (size: number, style: 'normal' | 'bold' | 'italic' | 'bolditalic' = 'normal', color: Rgb = INK) =>
    doc
      .setFont('helvetica', style)
      .setFontSize(size)
      .setTextColor(...color)
  const lines = (text: string, width: number, size: number) => {
    doc.setFontSize(size)
    return doc.splitTextToSize(latin(text), width) as string[]
  }
  const lh = (size: number) => size * 0.42
  const newPage = () => {
    doc.addPage()
    y = 12
  }
  const ensure = (h: number) => {
    if (y + h > BOTTOM) newPage()
  }
  const band = (text: string, x: number, w: number, h = 6.5, align: 'left' | 'center' = 'left') => {
    doc.setFillColor(...GREY)
    doc.rect(x, y, w, h, 'FD')
    font(8.5, 'bold')
    doc.text(latin(text.toUpperCase()), align === 'center' ? x + w / 2 : x + 3, y + h / 2 + 1.2, { align })
  }
  /** Vignettes sur plusieurs rangées ; renvoie la hauteur utilisée */
  const thumbs = async (paths: string[], x: number, top: number, w: number, perRow: number, draw: boolean) => {
    if (!paths.length) return 0
    const gap = 2
    const tw = (w - gap * (perRow - 1)) / perRow
    const th = tw * 0.72
    const rows = Math.ceil(paths.length / perRow)
    if (draw) {
      for (let i = 0; i < paths.length; i++) {
        const cx = x + (i % perRow) * (tw + gap)
        const cy = top + Math.floor(i / perRow) * (th + 5 + gap)
        doc.setDrawColor(...INK3)
        doc.rect(cx, cy, tw, th)
        doc.setDrawColor(...INK)
        const img = await image(paths[i], 700)
        if (img) {
          const k = Math.min((tw - 1) / img.w, (th - 1) / img.h)
          doc.addImage(img.data, 'JPEG', cx + (tw - img.w * k) / 2, cy + (th - img.h * k) / 2, img.w * k, img.h * k)
        }
        const n = annexNo(paths[i])
        if (n) {
          font(7, 'bold', INK2)
          doc.text(`Voir annexe ${n}`, cx, cy + th + 3.2)
        }
      }
    }
    return rows * (th + 5 + gap)
  }

  // ─── En-tête ───
  const logoW = 48
  doc.rect(M, y, CW, 24)
  doc.line(M + logoW, y, M + logoW, y + 24)
  const logo = f.template.logo ? await image(f.template.logo, 500) : null
  if (logo) {
    const k = Math.min((logoW - 6) / logo.w, 18 / logo.h)
    doc.addImage(logo.data, 'JPEG', M + (logoW - logo.w * k) / 2, y + (24 - logo.h * k) / 2, logo.w * k, logo.h * k)
  } else if (f.created_by_company) {
    font(11, 'bold')
    doc.text(lines(f.created_by_company, logoW - 6, 11).slice(0, 2), M + logoW / 2, y + 11, { align: 'center' })
  }
  const no = `N°${String(f.number).padStart(2, '0')}`
  doc.line(M + logoW, y + 10, M + CW, y + 10)
  doc.line(M + logoW + 22, y, M + logoW + 22, y + 10)
  font(11, 'bold', RED)
  doc.text(no, M + logoW + 11, y + 6.6, { align: 'center' })
  font(10, 'bold', RED)
  doc.text(lines(`AFFAIRE : ${f.project_name ?? ''}`, CW - logoW - 28, 10)[0] ?? '', M + logoW + 25, y + 6.6)
  font(11, 'bold')
  doc.text(lines(f.template.title.toUpperCase(), CW - logoW - 6, 11).slice(0, 2), M + logoW + (CW - logoW) / 2, y + 18, { align: 'center' })
  y += 24

  const blockOf = (b: FqrBlock) => f.values[b.id] ?? ({} as FqrValue)

  // ─── Blocs dans l'ordre ; les réponses qui se suivent côte à côte ───
  const groups: (FqrBlock | FqrBlock[])[] = []
  for (const b of f.template.blocks) {
    const last = groups[groups.length - 1]
    if (b.type === 'answer' && Array.isArray(last)) last.push(b)
    else groups.push(b.type === 'answer' ? [b] : b)
  }
  const LABEL_W = 46
  const VAL_X = M + LABEL_W + 2
  const VAL_W = CW - LABEL_W - 5

  for (const g of groups) {
    if (Array.isArray(g)) {
      await answers(g)
      continue
    }
    const b = g
    const v = blockOf(b)
    if (b.type === 'heading') {
      ensure(8)
      band(b.label, M, CW, 7)
      y += 7
    } else if (b.type === 'parties') {
      ensure(15)
      const [emet, dest] = b.label.split('/').map((x) => x.trim())
      band(emet || 'Émetteur', M, CW / 2, 6, 'center')
      band(dest || 'Destinataire', M + CW / 2, CW / 2, 6, 'center')
      y += 6
      font(9, 'bold')
      const left = lines([authorName, f.created_by_company].filter(Boolean).join(' - ') || '-', CW / 2 - 6, 9)
      const right = lines(recipientsText(f.recipients) || '-', CW / 2 - 6, 9)
      const h = Math.max(left.length, right.length) * lh(9) + 4
      doc.rect(M, y, CW / 2, h)
      doc.rect(M + CW / 2, y, CW / 2, h)
      doc.text(left, M + CW / 4, y + 4.5, { align: 'center' })
      doc.text(right, M + (CW * 3) / 4, y + 4.5, { align: 'center' })
      y += h
    } else if (b.type === 'field' || b.type === 'text' || b.type === 'due' || b.type === 'files' || b.type === 'copies') {
      let text = ''
      if (b.type === 'field' || b.type === 'text') text = v.text ?? ''
      if (b.type === 'due') text = day(f.due_date)
      if (b.type === 'files') text = (v.files ?? []).map((x) => `- ${x.name}`).join('\n')
      if (b.type === 'copies')
        text = [
          f.recipients
            .filter((r) => r.party === COPY_PARTY)
            .map(recipientLabel)
            .join(' / '),
          f.copies,
        ]
          .filter(Boolean)
          .join(' / ')
      const val = lines(text || ' ', VAL_W, 9.5)
      const lab = lines(`${b.label} :`, LABEL_W - 4, 8.5)
      const imgs = b.type === 'field' || b.type === 'text' ? (v.images ?? []) : []
      const imgH = await thumbs(imgs, VAL_X, 0, VAL_W, 4, false)
      const com = v.comment?.trim() ? lines(v.comment, VAL_W, 8.5) : []
      const h = Math.max(lab.length * lh(8.5) + (v.edited ? 3 : 0), val.length * lh(9.5)) + (imgH ? imgH + 2 : 0) + (com.length ? com.length * lh(8.5) + 1.5 : 0) + 4.5
      ensure(Math.min(h, 60))
      const top = y
      font(8.5, 'bold', INK2)
      doc.text(lab, M + 3, y + 4.2)
      if (v.edited) {
        // Case modifiée après l'envoi (fiche rouverte)
        font(7, 'italic', INK2)
        doc.text(latin(`modifié le ${day(v.edited)}`), M + 3, y + 4.2 + lab.length * lh(8.5))
      }
      font(9.5, b.type === 'due' ? 'bold' : 'normal')
      // Texte long : coupé sur plusieurs pages si besoin
      let ty = y + 4.2
      for (const l of val) {
        if (ty > BOTTOM) {
          doc.line(M, top, M, BOTTOM)
          doc.line(M + CW, top, M + CW, BOTTOM)
          newPage()
          ty = y + 4.2
        }
        doc.text(l, VAL_X, ty)
        ty += lh(9.5)
      }
      y = ty - 2
      if (imgH) {
        ensure(imgH)
        await thumbs(imgs, VAL_X, y + 1, VAL_W, 4, true)
        y += imgH + 1
      }
      if (com.length) {
        font(8.5, 'italic', INK2)
        doc.text(com, VAL_X, y + 3)
        y += com.length * lh(8.5) + 1.5
      }
      y += 2.5
      const start = y - h < 12 ? 12 : top
      doc.rect(M, start, CW, y - start)
    } else if (b.type === 'images') {
      const imgs = v.images ?? []
      if (!imgs.length) continue
      // Peu d'images : plus grandes (une seule = la moitié de la largeur)
      const per = imgs.length === 1 ? 2 : imgs.length <= 3 ? 3 : 4
      const h = (await thumbs(imgs, M + 3, 0, CW - 6, per, false)) + 9
      ensure(Math.min(h, 80))
      const top = y
      font(8.5, 'bold', INK2)
      doc.text(latin(b.label), M + 3, y + 4.2)
      await thumbs(imgs, M + 3, y + 6.5, CW - 6, per, true)
      y += h
      doc.rect(M, top, CW, y - top)
    } else if (b.type === 'sign') {
      ensure(7)
      doc.rect(M, y, CW, 6.5)
      font(8.5, 'bold')
      const d = v.at ? day(v.at) : day(f.sent_at)
      doc.text(latin(`Date : ${d || '...'}`), M + 3, y + 4.3)
      doc.text(latin(`Nom : ${authorName || '-'}`), M + 40, y + 4.3)
      // Visa : les initiales, en italique bleu, comme un paraphe
      const vis = authorName ? initials(authorName) : ''
      font(11, 'bolditalic', [42, 92, 143])
      doc.text(latin(vis), M + CW - 3, y + 4.6, { align: 'right' })
      const vw = doc.getTextWidth(latin(vis))
      font(8.5, 'bold')
      doc.text('Visa :', M + CW - 5 - vw, y + 4.3, { align: 'right' })
      if (v.edited) {
        font(6.5, 'italic', INK3)
        doc.text(latin(`modifié le ${day(v.edited)}`), M + CW / 2 + 20, y + 4.3)
      }
      y += 6.5
    }
  }

  async function answers(g: FqrBlock[]) {
    const cols = Math.min(g.length, 2)
    const gap = 3
    const pad = 3
    for (let i = 0; i < g.length; i += cols) {
      const row = g.slice(i, i + cols)
      const w = (CW - 2 * pad - gap * (cols - 1)) / cols
      // Contenu de chaque bloc, mesuré avant d'être dessiné
      const parts = await Promise.all(
        row.map(async (b) => {
          const v = blockOf(b)
          const answered = isAnswered(v)
          const pre = f.values[prefillKey(b.id)]
          const skipped = !answered && answerSkipped(f, b.id)
          let text = ''
          let note = ''
          if (answered) text = v.text ?? ''
          else if (skipped) note = 'Sans objet : avis du client non sollicité.'
          else if (f.status === 'draft' && pre?.text?.trim()) {
            note = `Réponse proposée par ${f.created_by_company || "l'entreprise"} :`
            text = pre.text
          }
          const body = text ? lines(text, w - 6, 9) : []
          const imgs = answered ? (v.images ?? []) : []
          const imgH = await thumbs(imgs, 0, 0, w - 6, 2, false)
          const files = answered ? (v.files ?? []).map((x) => `- ${x.name}`) : []
          const h = 7 + (note ? lh(8.5) + 2 : 0) + body.length * lh(9) + (imgH ? imgH + 2 : 0) + files.length * lh(8) + (b.ask ? 7 : 0) + (v.entered_by ? 4 : 0) + 4
          return { b, v, answered, text: body, note, imgs, imgH, files, h }
        }),
      )
      const inner = Math.max(32, ...parts.map((p) => p.h)) + 7
      ensure(inner + 2 * pad)
      const top = y
      for (let c = 0; c < parts.length; c++) {
        const p = parts[c]
        const x = M + pad + c * (w + gap)
        let yy = top + pad
        doc.setFillColor(...GREY)
        doc.rect(x, yy, w, 6, 'FD')
        font(8, 'bold')
        doc.text(lines(p.b.label.toUpperCase(), w - 4, 8)[0] ?? '', x + w / 2, yy + 4, { align: 'center' })
        doc.rect(x, yy, w, inner)
        yy += 10
        if (p.note) {
          font(8.5, 'italic', INK2)
          doc.text(lines(p.note, w - 6, 8.5)[0] ?? '', x + 3, yy)
          yy += lh(8.5) + 2
        }
        if (p.text.length) {
          font(9, p.answered ? 'normal' : 'italic', p.answered ? INK : INK2)
          doc.text(p.text, x + 3, yy)
          yy += p.text.length * lh(9)
        }
        if (p.imgH) {
          await thumbs(p.imgs, x + 3, yy, w - 6, 2, true)
          yy += p.imgH + 2
        }
        if (p.files.length) {
          font(8, 'normal', INK2)
          doc.text(lines(p.files.join('\n'), w - 6, 8), x + 3, yy)
          yy += p.files.length * lh(8)
        }
        if (p.b.ask) {
          yy += 2
          font(8, 'normal', INK2)
          const ask = lines(p.b.ask, w - 30, 8)[0] ?? ''
          doc.text(ask, x + 3, yy + 2.5)
          const bx = x + w - 25
          for (const [k, label] of [
            [true, 'oui'],
            [false, 'non'],
          ] as const) {
            const ox = bx + (k ? 0 : 12)
            doc.rect(ox, yy, 3, 3)
            if (p.v.check === k) {
              font(8, 'bold')
              doc.text('X', ox + 0.6, yy + 2.5)
            }
            font(8, 'normal', INK2)
            doc.text(label, ox + 4, yy + 2.5)
          }
          yy += 5
        }
        if (p.v.entered_by) {
          font(7, 'italic', INK3)
          doc.text(latin(`Saisie par ${p.v.entered_by} d'après la réponse reçue`), x + 3, yy + 2.5)
        }
        // Pied : date, nom, visa
        const fy = top + pad + inner - 6
        doc.line(x, fy, x + w, fy)
        font(7.5, 'bold')
        doc.text(`Date : ${day(p.v.at)}`, x + 2, fy + 4)
        doc.text(lines(`Nom : ${p.v.by ?? ''}`, w - 40, 7.5)[0] ?? '', x + 24, fy + 4)
        doc.text(`Visa : ${p.answered && p.v.by ? initials(p.v.by) : ''}`, x + w - 2, fy + 4, { align: 'right' })
      }
      y = top + inner + 2 * pad
      doc.rect(M, top, CW, y - top)
    }
  }

  // ─── Cartouche GED ───
  ensure(22)
  y += 3
  const segs = fqrSegments(codes, f.number, f.indice, f.values)
  let cx = M
  for (const s of segs) {
    const chars = (s.text || ' ').split('')
    const w = Math.max(chars.length * 5, 10)
    if (cx + w > M + CW) {
      cx = M
      y += 13
    }
    chars.forEach((ch, i) => {
      const bx = cx + (w - chars.length * 5) / 2 + i * 5
      doc.rect(bx, y, 5, 6)
      font(9, 'bold')
      doc.text(ch.trim(), bx + 2.5, y + 4.4, { align: 'center' })
    })
    font(6.5, 'normal', INK2)
    doc.text(latin(s.label), cx + w / 2, y + 9, { align: 'center' })
    cx += w + 3
  }
  y += 13
  const code = f.ref && f.status !== 'draft' ? f.ref : fqrRef(codes, f.number, f.indice, f.values)
  font(8, 'normal', INK2)
  doc.text(latin(`Code GED : ${code}`), M, y)
  y += 4

  // ─── Annexes : une image par page, en grand sur toute la page (page à l'italienne pour une image en largeur) ───
  for (const a of annexes) {
    const img = await image(a.path, 2600)
    if (!img) continue
    const wide = img.w > img.h * 1.05
    doc.addPage('a4', wide ? 'landscape' : 'portrait')
    const pw = doc.internal.pageSize.getWidth()
    const ph = doc.internal.pageSize.getHeight()
    y = 10
    band(`Annexe ${a.n} - ${a.label}`, M, pw - 2 * M, 7)
    const top = 20
    const boxW = pw - 2 * M
    const boxH = ph - top - 12
    const k = Math.min(boxW / img.w, boxH / img.h)
    const w = img.w * k
    const h = img.h * k
    const x = M + (boxW - w) / 2
    doc.addImage(img.data, 'JPEG', x, top, w, h)
    doc.setDrawColor(...INK3)
    doc.rect(x, top, w, h)
    doc.setDrawColor(...INK)
  }

  // ─── Pied de page ───
  // Fiche corrigée après l'envoi (même indice) : date de la dernière correction au pied de page
  const corrected = Object.values(f.values)
    .map((x) => x?.edited ?? '')
    .sort()
    .pop()
  const pages = doc.getNumberOfPages()
  for (let i = 1; i <= pages; i++) {
    doc.setPage(i)
    const pw = doc.internal.pageSize.getWidth()
    const ph = doc.internal.pageSize.getHeight()
    font(7, 'normal', INK3)
    doc.text(latin(`FQR ${no} - ind. ${f.indice}${code ? ` - ${code}` : ''}${corrected ? ` - corrigée le ${day(corrected)}` : ''}`), M, ph - 7)
    doc.text(`${i}/${pages}`, pw - M, ph - 7, { align: 'right' })
  }
  return doc.output('blob')
}

/** Nom du fichier : le code GED de la FQR */
export const fqrPdfName = (f: Pick<FqrItem, 'ref' | 'number'>) => `${(f.ref || `FQR ${String(f.number).padStart(2, '0')}`).replace(/[\\/:*?"<>|]+/g, '-')}.pdf`

export const _test = { latin, partyLabel }
