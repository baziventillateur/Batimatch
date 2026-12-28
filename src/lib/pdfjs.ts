/**
 * Point de configuration UNIQUE de pdf.js pour toute l'application.
 *
 * - Build « legacy » : il embarque les polyfills (ex. `Map.prototype.getOrInsertComputed`,
 *   `Promise.withResolvers`) dans le thread principal ET dans le worker, pour les
 *   navigateurs Android/iOS un peu anciens. Un polyfill chargé uniquement dans la page
 *   ne suffirait pas : le worker a son propre contexte.
 * - `wasmUrl` : modules de décodage (JBIG2/CCITT, JPEG 2000, profils couleur) servis
 *   depuis /pdfjs/wasm/. Sans eux, les scans CCITT sont ignorés et la page sort blanche.
 * - Garde-fous de rendu : canevas plafonné et détection de page blanche.
 */
import type { PDFDocumentProxy, PDFPageProxy } from "pdfjs-dist";
import { cappedRenderScale, isBlankSample } from "./pdfRender";

export const PDFJS_WASM_PATH = "/pdfjs/wasm/";

type PdfjsLib = typeof import("pdfjs-dist");
let libPromise: Promise<PdfjsLib> | null = null;

export function loadPdfjs(): Promise<PdfjsLib> {
  libPromise ??= (async () => {
    const lib = (await import("pdfjs-dist/legacy/build/pdf.mjs")) as unknown as PdfjsLib;
    lib.GlobalWorkerOptions.workerSrc = new URL(
      "pdfjs-dist/legacy/build/pdf.worker.min.mjs",
      import.meta.url,
    ).toString();
    return lib;
  })();
  return libPromise;
}

export function pdfjsWasmUrl(): string {
  // Adresse absolue depuis la page (l'appli peut être servie dans un sous-dossier)
  return new URL("pdfjs/wasm/", typeof document !== "undefined" ? document.baseURI : "http://localhost/").toString();
}

export async function openPdfDocument(data: ArrayBuffer | Uint8Array): Promise<PDFDocumentProxy> {
  const lib = await loadPdfjs();
  const bytes = data instanceof Uint8Array ? data.slice(0) : new Uint8Array(data.slice(0));
  return lib.getDocument({ data: bytes, wasmUrl: pdfjsWasmUrl() }).promise;
}

/** La page contient-elle au moins une image (scan) ? */
export async function pageHasImages(page: PDFPageProxy): Promise<boolean> {
  const lib = await loadPdfjs();
  const ops = await page.getOperatorList();
  const imageOps = new Set([
    lib.OPS.paintImageXObject,
    lib.OPS.paintInlineImageXObject,
    lib.OPS.paintImageMaskXObject,
    lib.OPS.paintImageXObjectRepeat,
  ]);
  return ops.fnArray.some((fn) => imageOps.has(fn));
}

/** Échantillonne un canevas rendu et indique s'il est (quasi) blanc. */
export function isCanvasBlank(canvas: HTMLCanvasElement): boolean {
  const probe = document.createElement("canvas");
  probe.width = 96;
  probe.height = 128;
  const ctx = probe.getContext("2d");
  if (!ctx) return false;
  ctx.drawImage(canvas, 0, 0, probe.width, probe.height);
  return isBlankSample(ctx.getImageData(0, 0, probe.width, probe.height).data);
}

/** Échelle plafonnée (4096 px de côté, 16 Mpx) pour une page à rendre. */
export function safePageScale(page: PDFPageProxy, desiredScale: number, rotation?: number): number {
  const base = page.getViewport({ scale: 1, rotation: rotation ?? page.rotate });
  return cappedRenderScale(base.width, base.height, desiredScale);
}

/** Zoom minimal du lecteur PDF (25 % de la largeur d'écran) et seuil de vue d'ensemble. */
export const PDF_MIN_ZOOM = 0.25;
export const PDF_OVERVIEW_BELOW = 0.5;

/** Colonnes de la vue d'ensemble : à 50 % ou moins, plusieurs pages par ligne. */
export const pdfOverviewColumns = (zoom: number): number =>
  (zoom <= PDF_OVERVIEW_BELOW ? Math.max(2, Math.round(1 / zoom)) : 1);
