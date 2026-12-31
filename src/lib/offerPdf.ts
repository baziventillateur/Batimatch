/**
 * PDF de l'offre envoyée : ce que l'acheteur a reçu, mis en page avec le logo de l'entreprise.
 * Joint à l'e-mail de copie envoyé à l'entreprise (et à l'avis envoyé à l'acheteur).
 */
import { jsPDF } from 'jspdf'
import { filesOfKind } from './offerFiles'
import autoTable, { type RowInput } from 'jspdf-autotable'
import type { Consultation, Offer } from './types'
import { discountOf, noPriceOf, offerQtyOf } from './calc'

const INK: [number, number, number] = [27, 42, 58]
const INK2: [number, number, number] = [70, 88, 106]
const LINE: [number, number, number] = [211, 219, 227]
const PAPER: [number, number, number] = [243, 245, 248]
const PLAN: [number, number, number] = [42, 92, 143]

// Montants : espace fine insécable remplacée par une espace simple (la police standard du PDF ne l'a pas)
const eur = (v: number) => new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR', minimumFractionDigits: 2 }).format(v).replace(/[  ]/g, ' ')
const num = (v: number) => new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 3 }).format(v).replace(/[  ]/g, ' ')
const date = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleDateString('fr-FR') : '')
/** La police standard ne connaît que le latin-1 : on remplace les signes typographiques courants */
const latin = (s: string) =>
  s
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[–—−]/g, '-')
    .replace(/…/g, '...')
    .replace(/[  ]/g, ' ')
    .replace(/œ/g, 'oe')
    .replace(/Œ/g, 'OE')
    .replace(/²/g, '2')
    .replace(/³/g, '3')
    .replace(/[^\u0000-ÿ\n]/g, '')

/** Logo en PNG (les logos sont stockés en WebP, que le PDF ne lit pas) */
async function logoPng(url: string | null): Promise<{ data: string; w: number; h: number } | null> {
  if (!url) return null
  try {
    const img = new Image()
    img.crossOrigin = 'anonymous'
    img.src = url
    await img.decode()
    const max = 240
    const k = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight))
    const canvas = document.createElement('canvas')
    canvas.width = Math.round(img.naturalWidth * k)
    canvas.height = Math.round(img.naturalHeight * k)
    canvas.getContext('2d')!.drawImage(img, 0, 0, canvas.width, canvas.height)
    return { data: canvas.toDataURL('image/png'), w: canvas.width, h: canvas.height }
  } catch {
    return null
  }
}

export interface OfferPdfInput {
  c: Consultation
  offer: Offer
  buyer: string
  email: string
}

export async function buildOfferPdf({ c, offer, buyer, email }: OfferPdfInput): Promise<Blob> {
  const doc = new jsPDF({ unit: 'mm', format: 'a4' })
  const W = doc.internal.pageSize.getWidth()
  const M = 14
  const logo = await logoPng(offer.logoUrl)

  // ——— En-tête ———
  let x = M
  if (logo) {
    // Le logo tient dans un cadre de 36 × 16 mm, proportions conservées
    const k = Math.min(36 / logo.w, 16 / logo.h)
    const w = logo.w * k
    doc.addImage(logo.data, 'PNG', M, 11 + (16 - logo.h * k) / 2, w, logo.h * k)
    x = M + w + 5
  }
  doc.setTextColor(...INK)
  doc.setFont('helvetica', 'bold').setFontSize(15).text(latin(offer.company || 'Entreprise'), x, 17)
  doc.setFont('helvetica', 'normal').setFontSize(9).setTextColor(...INK2)
  const who = [[offer.contact.firstName, offer.contact.lastName].filter(Boolean).join(' '), offer.contact.phone, offer.contact.email || email].filter(Boolean).join('  |  ')
  doc.text(latin(who), x, 22.5)

  doc.setFont('helvetica', 'bold').setFontSize(20).setTextColor(...INK).text('Offre de prix', W - M, 17, { align: 'right' })
  doc.setFont('helvetica', 'normal').setFontSize(9).setTextColor(...INK2)
  doc.text(latin(`Envoyée le ${date(offer.submittedAt ?? new Date().toISOString())}${offer.version > 1 ? `, version ${offer.version}` : ''}`), W - M, 22.5, { align: 'right' })

  doc.setDrawColor(...LINE).setLineWidth(0.3).line(M, 31, W - M, 31)

  // ——— Destinataire et objet ———
  const facts: [string, string][] = [
    ['Acheteur', buyer],
    ['Projet', c.affaire],
    ['Lot', [c.lot, c.name].filter(Boolean).join(', ')],
    ['Remise des offres', date(c.dueDate)],
  ]
  let y = 38
  doc.setFontSize(9.5)
  for (const [k, v] of facts.filter((f) => f[1])) {
    doc.setTextColor(...INK2).setFont('helvetica', 'normal').text(latin(k), M, y)
    doc.setTextColor(...INK).setFont('helvetica', 'bold').text(latin(v), M + 34, y)
    y += 5.5
  }

  // ——— Détail du chiffrage ———
  const body: RowInput[] = []
  let base = 0
  let pse = 0
  for (const it of c.items) {
    if (it.kind === 'chapter') {
      const level = it.level ?? 1
      body.push([
        {
          content: latin(`${'   '.repeat(level - 1)}${it.ref ? `${it.ref}  ` : ''}${level === 1 ? it.label.toUpperCase() : it.label}`),
          colSpan: 6,
          styles: { fontStyle: 'bold', fillColor: level === 1 ? PAPER : [255, 255, 255], textColor: INK, fontSize: level === 3 ? 8.5 : 9 },
        },
      ])
      continue
    }
    const p = offer.prices[it.id]
    const qty = offerQtyOf(offer, it)
    const amount = typeof p === 'number' ? p * qty : 0
    if (it.scope === 'option') pse += amount
    else base += amount
    const label = latin(`${it.label}${it.scope === 'option' ? '  (PSE)' : ''}`)
    body.push([
      latin(it.ref),
      it.description ? { content: `${label}\n${latin(it.description)}`, styles: { fontSize: 8 } } : label,
      latin(it.unit),
      qty ? num(qty) : '',
      typeof p !== 'number' && noPriceOf(it) ? latin(it.unit) : p === undefined ? '-' : p === 'inclus' ? 'Inclus' : eur(p),
      typeof p !== 'number' && noPriceOf(it) ? '' : p === undefined ? 'Non chiffré' : p === 'inclus' ? 'Inclus' : eur(amount),
    ])
  }
  autoTable(doc, {
    startY: y + 3,
    head: [['N°', 'Désignation', 'Unité', 'Qté', 'PU HT', 'Montant HT']],
    body,
    margin: { left: M, right: M },
    styles: { font: 'helvetica', fontSize: 8.5, textColor: INK, cellPadding: 1.6, lineColor: LINE, lineWidth: 0.1 },
    headStyles: { fillColor: INK, textColor: [255, 255, 255], fontStyle: 'bold' },
    columnStyles: { 0: { cellWidth: 16 }, 2: { cellWidth: 13 }, 3: { cellWidth: 16, halign: 'right' }, 4: { cellWidth: 24, halign: 'right' }, 5: { cellWidth: 28, halign: 'right' } },
  })

  // ——— Totaux ———
  const discount = discountOf(offer, base)
  const totals: [string, string, boolean][] = [
    ['Base déclarée HT', eur(base), false],
    ...(discount > 0 ? ([[`Remise commerciale${offer.discountAmount ? '' : ` (${num(offer.discountPct)} %)`}`, `- ${eur(discount)}`, false]] as [string, string, boolean][]) : []),
    ['Base nette HT', eur(base - discount), true],
    ...(pse > 0 ? ([['PSE chiffrées HT', eur(pse), false]] as [string, string, boolean][]) : []),
  ]
  autoTable(doc, {
    body: totals.map(([k, v, strong]) => [
      { content: latin(k), styles: { fontStyle: strong ? 'bold' : 'normal' } },
      { content: v, styles: { halign: 'right', fontStyle: strong ? 'bold' : 'normal', fontSize: strong ? 11 : 9 } },
    ]),
    margin: { left: W - M - 90, right: M },
    styles: { font: 'helvetica', fontSize: 9, textColor: INK, cellPadding: 1.8 },
    theme: 'plain',
    didParseCell: (d) => {
      if (d.row.index === totals.findIndex((t) => t[2])) d.cell.styles.fillColor = PAPER
    },
  })

  // ——— Variantes et options ———
  if (offer.extras.length) {
    autoTable(doc, {
      head: [['Type', 'Désignation', 'Unité', 'Qté', 'PU HT', 'Montant HT']],
      body: offer.extras.map((e) => {
        const qty = e.qty === undefined ? 1 : e.qty
        const pu = e.pu === undefined ? e.amount : e.pu
        return [
          e.kind === 'variante' ? 'Variante' : 'Option',
          e.description ? { content: `${latin(e.label)}\n${latin(e.description)}`, styles: { fontSize: 8 } } : latin(e.label),
          latin(e.unit ?? 'ft'),
          qty == null ? '' : num(qty),
          pu == null ? '-' : eur(pu),
          eur(e.amount),
        ]
      }),
      margin: { left: M, right: M },
      styles: { font: 'helvetica', fontSize: 8.5, textColor: INK, cellPadding: 1.6, lineColor: LINE, lineWidth: 0.1 },
      headStyles: { fillColor: PLAN, textColor: [255, 255, 255], fontStyle: 'bold' },
      columnStyles: { 0: { cellWidth: 18 }, 2: { cellWidth: 13 }, 3: { cellWidth: 14, halign: 'right' }, 4: { cellWidth: 24, halign: 'right' }, 5: { cellWidth: 28, halign: 'right' } },
    })
  }

  // ——— Conditions et remarques ———
  const cond: [string, string][] = [
    ['Délai d’exécution', offer.durationWeeks ? `${num(offer.durationWeeks)} semaines` : ''],
    ['Offre valable jusqu’au', date(offer.validUntil)],
    ['Réserves et exclusions', offer.reserves.trim()],
    ['Message à l’acheteur', offer.message.trim()],
    ['Devis joints', filesOfKind(offer, 'devis').map((f) => f.name).join('\n')],
    ['Notices techniques', filesOfKind(offer, 'notice').map((f) => f.name).join('\n')],
  ]
  const rows = cond.filter((r) => r[1])
  if (rows.length) {
    autoTable(doc, {
      head: [[{ content: latin('Conditions de l’offre'), colSpan: 2 }]],
      body: rows.map(([k, v]) => [{ content: latin(k), styles: { textColor: INK2 } }, latin(v)]),
      margin: { left: M, right: M },
      styles: { font: 'helvetica', fontSize: 9, textColor: INK, cellPadding: 1.8, lineColor: LINE, lineWidth: 0.1 },
      headStyles: { fillColor: PAPER, textColor: INK, fontStyle: 'bold' },
      columnStyles: { 0: { cellWidth: 45 } },
    })
  }

  // ——— Pied de page ———
  const pages = doc.getNumberOfPages()
  for (let i = 1; i <= pages; i++) {
    doc.setPage(i)
    const H = doc.internal.pageSize.getHeight()
    doc.setFont('helvetica', 'normal').setFontSize(7.5).setTextColor(...INK2)
    doc.text(latin(`${offer.company} - offre envoyée via Batimatch (batimatch.paceapp.fr)`), M, H - 8)
    doc.text(`${i} / ${pages}`, W - M, H - 8, { align: 'right' })
  }
  return doc.output('blob')
}
