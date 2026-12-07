/**
 * Moteur de la visionneuse de documents, repris de PaceApp : EmbedPDF 3.5.0 (PDFium en WebAssembly,
 * licence Apache-2.0), hébergé tel quel dans public/vendor/embedpdf/3.5.0 et chargé seulement
 * à l'ouverture d'un document.
 */
import { detectFileFormat } from "./fileFormat";

export const EMBEDPDF_VERSION = "3.5.0";
// Adresse absolue : un import relatif partirait du dossier des scripts compilés
export const EMBEDPDF_ENTRY = new URL(`vendor/embedpdf/${EMBEDPDF_VERSION}/embedpdf.js`, document.baseURI).href;

interface EmbedPdfModule {
  initViewer: (options: Record<string, unknown> & { target: HTMLElement }) => HTMLElement;
  EmbedPdfViewerElement?: { defaultEngineProvider?: ((options: object) => { engine: unknown }) | null };
}

interface SharedEngine { open: unknown; destroyed?: boolean }

export interface EmbedPdfRuntime {
  /** Ouvre une visionneuse sur le moteur partagé (créé une fois, gardé entre les ouvertures). */
  initViewer: (options: Record<string, unknown> & { target: HTMLElement }) => HTMLElement;
}

let runtimePromise: Promise<EmbedPdfRuntime> | null = null;

/**
 * Charge le moteur une seule fois ; un échec (réseau) permet de réessayer plus tard.
 * Un seul moteur PDFium (WebAssembly + worker) sert toutes les ouvertures : sans lui, chaque
 * visionneuse en recréait un (réouverture ~3 fois plus lente).
 */
export function loadEmbedPdf(): Promise<EmbedPdfRuntime> {
  runtimePromise ??= (import(/* @vite-ignore */ EMBEDPDF_ENTRY) as Promise<EmbedPdfModule>).then((mod) => {
    let engine: SharedEngine | null = null;
    const shared = (): SharedEngine | null => {
      if (engine && !engine.destroyed) return engine;
      try {
        const made = mod.EmbedPdfViewerElement?.defaultEngineProvider?.({})?.engine;
        const value = typeof made === "function" ? (made as () => unknown)() : made;
        engine = value && typeof (value as SharedEngine).open === "function" ? (value as SharedEngine) : null;
      } catch {
        engine = null; // le moteur propre à chaque visionneuse reste le repli
      }
      return engine;
    };
    shared();
    return {
      initViewer: (options) => {
        const current = shared();
        return mod.initViewer(current ? { ...options, engine: current } : options);
      },
    };
  }).catch((error) => {
    runtimePromise = null;
    throw error;
  });
  return runtimePromise;
}

/** Consultation seule : pas d'annotation, de signature, de formulaire ni de modification des pages. */
export const VIEW_ONLY_FEATURES = {
  annotations: false,
  shapes: false,
  comments: false,
  stamps: false,
  signatures: false,
  forms: false,
  pages: false,
  attachments: false,
} as const;

export type ViewerLocale = "fr" | "en" | "es";

export function embedPdfConfig(src: ArrayBuffer, locale: ViewerLocale, dark: boolean) {
  return {
    src,
    locale,
    readOnly: true,
    features: VIEW_ONLY_FEATURES,
    // Bleu Batimatch (plan)
    theme: { preference: dark ? "dark" : "light", accent: dark ? "#5b8cc4" : "#2a5c8f" },
  };
}

export type ViewableKind = "pdf" | "image" | "other";

/** Nature du fichier d'après ses premiers octets (le type annoncé par le stockage peut être faux). */
export function viewableKind(bytes: Uint8Array, name = ""): ViewableKind {
  const format = detectFileFormat(bytes, name);
  if (format.ext === "pdf") return "pdf";
  if (format.image && format.ext !== "svg") return "image";
  return "other";
}

/** Image (scan d'accusé de réception…) mise sur une page PDF à sa taille, pour profiter du même zoom. */
export async function imageToPdf(blob: Blob, bytes: Uint8Array): Promise<ArrayBuffer> {
  const { PDFDocument } = await import("pdf-lib");
  const doc = await PDFDocument.create();
  const format = detectFileFormat(bytes);
  let image;
  if (format.ext === "jpg" || format.ext === "jpeg") image = await doc.embedJpg(bytes);
  else if (format.ext === "png") image = await doc.embedPng(bytes);
  else image = await doc.embedPng(await rasterToPng(blob));
  const page = doc.addPage([image.width, image.height]);
  page.drawImage(image, { x: 0, y: 0, width: image.width, height: image.height });
  const out = await doc.save();
  return out.buffer.slice(out.byteOffset, out.byteOffset + out.byteLength) as ArrayBuffer;
}

/** WebP, GIF, HEIC décodé par le navigateur… : redessiné en PNG. */
async function rasterToPng(blob: Blob): Promise<Uint8Array> {
  const bitmap = await createImageBitmap(blob);
  const canvas = document.createElement("canvas");
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  canvas.getContext("2d")?.drawImage(bitmap, 0, 0);
  bitmap.close();
  const png = await new Promise<Blob>((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("PNG"))), "image/png"));
  return new Uint8Array(await png.arrayBuffer());
}
