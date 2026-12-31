// Export du CPRD en fichier Excel (exceljs, déjà utilisé par la visionneuse), chargé à la demande
import type { Grid } from './cprdStats'
import { STATE_LABEL, STATUS_LABEL, currentVisa, docState, fullRef, isBlank, limitDate, safeHref, versionIndex, type CprdSheet } from './cprd'

// Excel lit les dates en temps universel : on y range le jour (et l'heure) tels qu'affichés ici, sans décalage de fuseau
const toDate = (iso: string | null) => (iso ? new Date(Date.UTC(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1, Number(iso.slice(8, 10)))) : null)
const toStamp = (iso: string | null | undefined) => {
  if (!iso || Number.isNaN(Date.parse(iso))) return null
  const d = new Date(iso)
  return new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate(), d.getHours(), d.getMinutes()))
}

function save(buf: ArrayBuffer | ArrayBufferView, name: string) {
  const blob = new Blob([buf as BlobPart], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = name.replace(/[\\/:*?"<>|]+/g, '-')
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(a.href), 4000)
}

export async function exportCprd(sheet: CprdSheet) {
  const { default: ExcelJS } = await import('exceljs')
  const wb = new ExcelJS.Workbook()
  wb.creator = 'Batimatch'
  const ws = wb.addWorksheet('CPRD', { views: [{ state: 'frozen', ySplit: 4 }] })
  const parties = sheet.parties
  // Lot et niveau de la codification, en fin de tableau, dès qu'un document en porte un
  const withLot = sheet.rows.some((r) => r.lot)
  const withLevel = sheet.rows.some((r) => r.level)
  // Champs « liste » ajoutés à la codification (Bat, Zone…), dès qu'un document en porte un
  const extras = (sheet.codes?.fields ?? []).filter((f) => f.mode === 'list' && !['kind', 'lot', 'level'].includes(f.key) && sheet.rows.some((r) => r.extra?.[f.key]))
  const head = ['N°', 'Désignation', 'Type', 'Émetteur', 'Indice', 'Diffusion prévue', 'Diffusé le', ...parties.map((p) => p.key), 'État', 'Besoin chantier', 'Appro (sem.)', 'Date limite', 'Lien', 'Observations', 'Modifié le', 'Modifié par', ...(withLot ? ['Lot'] : []), ...(withLevel ? ['Niveau'] : []), ...extras.map((f) => f.label)]
  const stampCol = head.indexOf('Modifié le')

  ws.mergeCells(1, 1, 1, head.length)
  ws.getCell(1, 1).value = `CPRD : ${sheet.project_name}`
  ws.getCell(1, 1).font = { bold: true, size: 14 }
  ws.mergeCells(2, 1, 2, head.length)
  ws.getCell(2, 1).value = `${sheet.company_name}${sheet.lot_name ? `, lot ${sheet.lot_name}` : ''} · ${STATUS_LABEL[sheet.status]} · visa ${sheet.visa_weeks} semaines · exporté le ${new Date().toLocaleDateString('fr-FR')}`
  ws.getCell(2, 1).font = { color: { argb: 'FF46586A' } }

  const hr = ws.getRow(4)
  head.forEach((h, i) => {
    const c = hr.getCell(i + 1)
    c.value = h
    c.font = { bold: true, color: { argb: 'FFFFFFFF' } }
    c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1B2A3A' } }
    c.alignment = { vertical: 'middle', horizontal: i >= 7 && i < 7 + parties.length ? 'center' : 'left', wrapText: true }
  })
  hr.height = 30

  const docs = sheet.rows.filter((r) => !isBlank(r))
  const versions = versionIndex(sheet.rows)
  docs.forEach((r, n) => {
    const row = ws.getRow(5 + n)
    // Ligne de titre : une bande sur toute la largeur du tableau
    if (r.heading) {
      ws.mergeCells(5 + n, 1, 5 + n, head.length)
      const c = row.getCell(1)
      c.value = r.title
      c.font = { bold: true, size: 12, color: { argb: 'FF1B2A3A' } }
      c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE7EEF6' } }
      c.alignment = { vertical: 'middle' }
      row.height = 22
      return
    }
    const values = [
      sheet.codes ? fullRef(r, sheet.codes) : r.ref,
      r.title,
      r.kind,
      r.trigram,
      r.indice,
      toDate(r.planned),
      toDate(r.sent),
      ...parties.map((p) => r.visas[p.key]?.s ?? ''),
      versions.next.has(r.id) ? `Remplacé par l’indice ${versions.byId.get(versions.next.get(r.id)!)?.indice ?? ''}` : STATE_LABEL[docState(r, parties).state],
      toDate(r.need),
      r.supply,
      toDate(limitDate(r, sheet.visa_weeks)),
      safeHref(r.link) ? { text: r.link, hyperlink: safeHref(r.link)! } : r.link,
      r.note,
      toStamp(r.mod),
      r.mod_by ?? '',
      ...(withLot ? [r.lot ?? ''] : []),
      ...(withLevel ? [r.level ?? ''] : []),
      ...extras.map((f) => r.extra?.[f.key] ?? ''),
    ]
    values.forEach((v, i) => {
      const c = row.getCell(i + 1)
      c.value = v as never
      if (v instanceof Date) c.numFmt = i === stampCol ? 'dd/mm/yyyy hh:mm' : 'dd/mm/yyyy'
      if (v && typeof v === 'object' && 'hyperlink' in v) c.font = { color: { argb: 'FF0B63CE' }, underline: true }
      if (i >= 7 && i < 7 + parties.length) {
        c.alignment = { horizontal: 'center' }
        const cur = currentVisa(r, parties[i - 7].key)
        if (cur === 'REF') c.font = { bold: true, color: { argb: 'FFB42318' } }
        else if (cur === 'VSO' || cur === 'VAO') c.font = { bold: true, color: { argb: 'FF1D7344' } }
      }
    })
  })

  const widths = [10, 46, 16, 10, 7, 12, 12, ...parties.map(() => 7), 12, 12, 8, 12, 28, 40, 15, 18, ...(withLot ? [10] : []), ...(withLevel ? [9] : []), ...extras.map(() => 9)]
  widths.forEach((w, i) => (ws.getColumn(i + 1).width = w))
  ws.autoFilter = { from: { row: 4, column: 1 }, to: { row: 4 + docs.length, column: head.length } }

  const buf = await wb.xlsx.writeBuffer()
  save(buf, `CPRD ${sheet.project_name} - ${sheet.company_name}.xlsx`)
}

/** Liste de documents du suivi avancé, telle qu'affichée */
export async function exportGrid(g: Grid, title: string, sub: string, fileName: string) {
  const { default: ExcelJS } = await import('exceljs')
  const wb = new ExcelJS.Workbook()
  wb.creator = 'Batimatch'
  const ws = wb.addWorksheet('Documents', { views: [{ state: 'frozen', ySplit: 4 }] })
  ws.getCell(1, 1).value = title
  ws.getCell(1, 1).font = { bold: true, size: 14 }
  ws.getCell(2, 1).value = sub
  ws.getCell(2, 1).font = { color: { argb: 'FF46586A' } }
  g.head.forEach((h, i) => {
    const c = ws.getRow(4).getCell(i + 1)
    c.value = h
    c.font = { bold: true, color: { argb: 'FFFFFFFF' } }
    c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1B2A3A' } }
  })
  g.rows.forEach((r, n) =>
    r.forEach((v, i) => {
      const c = ws.getRow(5 + n).getCell(i + 1)
      c.value = (v && typeof v === 'object' ? toDate(v.date) : v) as never
      if (v && typeof v === 'object') c.numFmt = 'dd/mm/yyyy'
    }),
  )
  g.head.forEach((h, i) => (ws.getColumn(i + 1).width = Math.min(60, Math.max(h.length + 3, ...g.rows.map((r) => (typeof r[i] === 'string' ? (r[i] as string).length + 2 : 11))))))
  ws.autoFilter = { from: { row: 4, column: 1 }, to: { row: 4 + g.rows.length, column: g.head.length } }
  save(await wb.xlsx.writeBuffer(), fileName)
}
