// Annotation d'une image ou d'un PDF avec l'éditeur repris de PaceApp (qui travaille sur des PDF) :
// une image est ouverte comme une page de PDF, puis réenregistrée en image (JPEG) une fois annotée.
import { imageToPdf } from './embedPdf'
import { openPdfDocument, safePageScale } from './pdfjs'

/** Adresse locale d'un PDF à éditer : le PDF lui-même, ou une image mise en page PDF */
export async function editableUrl(url: string, kind: 'pdf' | 'image'): Promise<string> {
  const res = await fetch(url)
  if (!res.ok) throw new Error('FILE_UNAVAILABLE')
  const blob = await res.blob()
  if (kind === 'pdf') return URL.createObjectURL(new Blob([blob], { type: 'application/pdf' }))
  const pdf = await imageToPdf(blob, new Uint8Array(await blob.arrayBuffer()))
  return URL.createObjectURL(new Blob([pdf], { type: 'application/pdf' }))
}

/** Première page d'un PDF rendue en image (environ 2 000 px de large), pour redevenir une image annotée */
export async function pdfPageToImage(pdf: Blob, width = 2000): Promise<Blob> {
  const doc = await openPdfDocument(await pdf.arrayBuffer())
  try {
    const page = await doc.getPage(1)
    const base = page.getViewport({ scale: 1 })
    const scale = safePageScale(page, width / base.width)
    const view = page.getViewport({ scale })
    const canvas = document.createElement('canvas')
    canvas.width = Math.round(view.width)
    canvas.height = Math.round(view.height)
    const ctx = canvas.getContext('2d')!
    ctx.fillStyle = '#fff'
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    await page.render({ canvasContext: ctx, viewport: view, canvas }).promise
    const out = await new Promise<Blob | null>((res) => canvas.toBlob(res, 'image/jpeg', 0.9))
    if (!out) throw new Error('RENDER')
    return out
  } finally {
    void doc.destroy()
  }
}
