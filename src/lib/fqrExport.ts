// Registre des FQR d'un projet en fichier Excel (exceljs, chargé à la demande) : à joindre au compte rendu de chantier
import { FQR_STATE, fqrLateDays, fqrState, partyLabel, partyStates, recipientsText, type FqrItem } from './fqr'

// Excel lit les dates en temps universel : on y range le jour tel qu'affiché ici
const toDate = (iso: string | null | undefined) => (iso ? new Date(Date.UTC(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1, Number(iso.slice(8, 10)))) : null)
const PARTY_STATE = { done: '✓ répondu', waiting: '⏳ en attente', late: '⚠ en retard', skipped: 'sans objet' } as const

export async function exportFqrRegister(projectName: string, items: FqrItem[], today: string) {
  const { default: ExcelJS } = await import('exceljs')
  const wb = new ExcelJS.Workbook()
  wb.creator = 'Batimatch'
  const ws = wb.addWorksheet('FQR', { views: [{ state: 'frozen', ySplit: 4 }] })
  const head = ['N°', 'Indice', 'Code GED', 'Objet', 'Destinataires', 'Réponses', 'Émise le', 'Retour pour', 'Répondue le', 'Clôturée le', 'État', 'Retard (j)']

  ws.mergeCells(1, 1, 1, head.length)
  ws.getCell(1, 1).value = `Registre des FQR : ${projectName}`
  ws.getCell(1, 1).font = { bold: true, size: 14 }
  ws.mergeCells(2, 1, 2, head.length)
  ws.getCell(2, 1).value = `${items.length} FQR · exporté le ${new Date().toLocaleDateString('fr-FR')}`
  ws.getCell(2, 1).font = { color: { argb: 'FF46586A' } }

  const hr = ws.getRow(4)
  head.forEach((h, i) => {
    const c = hr.getCell(i + 1)
    c.value = h
    c.font = { bold: true, color: { argb: 'FFFFFFFF' } }
    c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1B2A3A' } }
    c.alignment = { vertical: 'middle', wrapText: true }
  })
  hr.height = 24

  const rows = [...items].sort((a, b) => a.number - b.number || a.indice.localeCompare(b.indice))
  rows.forEach((f, n) => {
    const { state } = fqrState(f, today)
    const late = state === 'late' ? fqrLateDays(f, today) : null
    const values = [
      f.number,
      f.indice,
      f.ref,
      f.subject,
      recipientsText(f.recipients),
      partyStates(f, today)
        .map((p) => `${p.who} (${partyLabel(p.party)}) : ${PARTY_STATE[p.state]}`)
        .join('\n'),
      toDate(f.sent_at),
      toDate(f.due_date),
      toDate(f.answered_at),
      toDate(f.closed_at),
      FQR_STATE[state].label,
      late,
    ]
    const row = ws.getRow(5 + n)
    values.forEach((v, i) => {
      const c = row.getCell(i + 1)
      c.value = v as never
      c.alignment = { vertical: 'top', wrapText: i === 3 || i === 5 }
      if (v instanceof Date) c.numFmt = 'dd/mm/yyyy'
    })
    if (state === 'late') row.getCell(11).font = { bold: true, color: { argb: 'FFB42318' } }
  })

  ;[6, 7, 26, 46, 22, 40, 12, 12, 12, 12, 16, 10].forEach((w, i) => (ws.getColumn(i + 1).width = w))
  ws.autoFilter = { from: { row: 4, column: 1 }, to: { row: 4 + rows.length, column: head.length } }

  const buf = await wb.xlsx.writeBuffer()
  const blob = new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = `FQR ${projectName}.xlsx`.replace(/[\\/:*?"<>|]+/g, '-')
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(a.href), 4000)
}
