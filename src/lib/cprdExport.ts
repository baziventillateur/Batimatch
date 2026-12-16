// Export du CPRD en fichier Excel (exceljs, déjà utilisé par la visionneuse), chargé à la demande
import { STATE_LABEL, STATUS_LABEL, currentVisa, docState, isBlank, limitDate, type CprdSheet } from './cprd'

const toDate = (iso: string | null) => (iso ? new Date(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1, Number(iso.slice(8, 10))) : null)

export async function exportCprd(sheet: CprdSheet) {
  const { default: ExcelJS } = await import('exceljs')
  const wb = new ExcelJS.Workbook()
  wb.creator = 'Batimatch'
  const ws = wb.addWorksheet('CPRD', { views: [{ state: 'frozen', ySplit: 4 }] })
  const parties = sheet.parties
  const head = ['N°', 'Désignation', 'Type', 'Émetteur', 'Indice', 'Diffusion prévue', 'Diffusé le', ...parties.map((p) => p.key), 'État', 'Besoin chantier', 'Appro (sem.)', 'Date limite', 'Observations']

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
  docs.forEach((r, n) => {
    const row = ws.getRow(5 + n)
    const values = [
      r.ref,
      r.title,
      r.kind,
      r.trigram,
      r.indice,
      toDate(r.planned),
      toDate(r.sent),
      ...parties.map((p) => r.visas[p.key]?.s ?? ''),
      STATE_LABEL[docState(r, parties).state],
      toDate(r.need),
      r.supply,
      toDate(limitDate(r, sheet.visa_weeks)),
      r.note,
    ]
    values.forEach((v, i) => {
      const c = row.getCell(i + 1)
      c.value = v as never
      if (v instanceof Date) c.numFmt = 'dd/mm/yyyy'
      if (i >= 7 && i < 7 + parties.length) {
        c.alignment = { horizontal: 'center' }
        const cur = currentVisa(r, parties[i - 7].key)
        if (cur === 'REF') c.font = { bold: true, color: { argb: 'FFB42318' } }
        else if (cur === 'VSO' || cur === 'VAO') c.font = { bold: true, color: { argb: 'FF1D7344' } }
      }
    })
  })

  const widths = [10, 46, 16, 10, 7, 12, 12, ...parties.map(() => 7), 12, 12, 8, 12, 40]
  widths.forEach((w, i) => (ws.getColumn(i + 1).width = w))
  ws.autoFilter = { from: { row: 4, column: 1 }, to: { row: 4 + docs.length, column: head.length } }

  const buf = await wb.xlsx.writeBuffer()
  const blob = new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = `CPRD ${sheet.project_name} - ${sheet.company_name}.xlsx`.replace(/[\\/:*?"<>|]+/g, '-')
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(a.href), 4000)
}
