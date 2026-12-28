// Éditeur de PDF repris de PaceApp (annotations au stylo, surligneur, texte, images ; pages tournées, ajoutées, réordonnées).
// Il sert aussi aux images : l'image est ouverte comme une page, puis réenregistrée en image (voir annotate.ts).
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type * as pdfjsLib from "pdfjs-dist";
import { isCanvasBlank, openPdfDocument, pageHasImages, safePageScale } from "../lib/pdfjs";
import { PDFDocument, degrees as pdfDegrees } from "pdf-lib";
import { Button, Sheet, SheetContent, SheetHeader, SheetTitle, cn, toast } from "./paceUi";
import {
  Pencil,
  Highlighter,
  Type,
  MousePointer2,
  X,
  Save,
  Loader2,
  Layers,
  RotateCw,
  Trash2,
  ArrowUp,
  ArrowDown,
  Undo2,
  Image as ImageIcon,
  FilePlus,
  ZoomIn,
  ZoomOut,
  Eraser,
  Redo2,
  Minimize2,
  Maximize2,
  Bold,
  Italic,
  Underline,
  Copy,
  Move,
  Hand,
} from "lucide-react";
import { getStroke } from "perfect-freehand";
import { useDocumentViewerGestures } from "../hooks/useDocumentViewerGestures";
import { registerPdfViewport } from '../lib/htmlFullscreen';

// pdf.js worker (Vite-friendly)
// pdf.js : configuration partagée (build legacy + modules de décodage wasm).

type Tool = "select" | "pen" | "highlight" | "eraser" | "text" | "image";
type FontKey = "sans" | "serif" | "mono";
type Rotation = 0 | 90 | 180 | 270;

interface NPoint { x: number; y: number; pressure?: number } // normalized 0..1 of displayed page
type Anno =
  | { id: string; kind: "stroke"; color: string; size: number; points: NPoint[]; fromPen?: boolean }
  | { id: string; kind: "highlight"; color: string; size: number; points: NPoint[] }
  | { id: string; kind: "text"; x: number; y: number; text: string; size: number; color: string; bold?: boolean; italic?: boolean; underline?: boolean; font?: FontKey }
  | { id: string; kind: "image"; x: number; y: number; w: number; h: number; dataUrl: string; mime: string };

interface PageState {
  id: string;
  /** -1 for blank pages inserted by the user */
  originalIndex: number;
  rotation: Rotation;
  annotations: Anno[];
  // displayed dimensions in CSS px (after rotation)
  displayWidth: number;
  displayHeight: number;
  // intrinsic page size from pdf.js viewport at scale 1 (no rotation)
  baseWidth: number;
  baseHeight: number;
}

interface Props {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  /** URL of the PDF to edit */
  url: string;
  /** Original file name */
  name: string;
  /** Called with the edited PDF blob to persist it */
  onSave: (blob: Blob) => Promise<void> | void;
  manageHistory?: boolean;
  /** Batimatch : une image ouverte comme une page (pas de gestion des pages : ajout, ordre, suppression) */
  single?: boolean;
}

const COLORS = [
  { name: "Noir", value: "#0f172a" },
  { name: "Rouge", value: "#dc2626" },
  { name: "Bleu", value: "#2563eb" },
  { name: "Vert", value: "#16a34a" },
];
const HIGHLIGHT_COLORS = [
  { name: "Jaune", value: "#fde047" },
  { name: "Vert", value: "#86efac" },
  { name: "Bleu", value: "#93c5fd" },
  { name: "Rose", value: "#f9a8d4" },
];

const FONT_STACKS: Record<FontKey, string> = {
  sans: "Helvetica, Arial, sans-serif",
  serif: 'Georgia, "Times New Roman", serif',
  mono: '"Courier New", monospace',
};
const FONT_LABELS: Record<FontKey, string> = { sans: "Sans", serif: "Serif", mono: "Mono" };
/** Brouillons conservés pendant la session : permet de réduire / fermer puis reprendre. */
const pdfDrafts = new Map<string, PageState[]>();

/** Pression adoucie : le trait reste quasi régulier, avec une très légère variation. */
const curvePressure = (p: number) => 0.5 + (Math.min(1, Math.max(0, p)) - 0.5) * 0.35;
const pressureOf = (e: { pressure: number; pointerType: string }) =>
  e.pointerType === "pen" ? curvePressure(e.pressure > 0 ? e.pressure : 0.5) : 0.5;

function strokeFor(a: Extract<Anno, { kind: "stroke" | "highlight" }>, w: number, h: number): number[][] {
  const pts = a.points.map((p) => [p.x * w, p.y * h, p.pressure ?? 0.5] as [number, number, number]);
  if (a.kind === "highlight") return getStroke(pts, { size: a.size, thinning: 0, smoothing: 0.5, streamline: 0.5 });
  if (a.fromPen) return getStroke(pts, { size: a.size * 1.3, thinning: 0.1, smoothing: 0.5, streamline: 0.45, simulatePressure: false });
  return getStroke(pts, { size: a.size * 1.2, thinning: 0.5, smoothing: 0.5, streamline: 0.5, simulatePressure: true });
}

const pageScale = (pg: PageState) =>
  pg.displayWidth / ((pg.rotation === 90 || pg.rotation === 270) ? pg.baseHeight : pg.baseWidth);

function svgPathFromStroke(points: number[][]): string {
  if (!points.length) return "";
  const d = points.reduce(
    (acc, [x0, y0], i, arr) => {
      const [x1, y1] = arr[(i + 1) % arr.length];
      acc.push(x0, y0, (x0 + x1) / 2, (y0 + y1) / 2);
      return acc;
    },
    ["M", ...points[0], "Q"] as (string | number)[],
  );
  d.push("Z");
  return d.join(" ");
}

async function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onload = () => resolve(String(fr.result || ""));
    fr.onerror = reject;
    fr.readAsDataURL(file);
  });
}

async function imageDimensions(dataUrl: string): Promise<{ w: number; h: number }> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve({ w: img.naturalWidth, h: img.naturalHeight });
    img.onerror = reject;
    img.src = dataUrl;
  });
}

// Batimatch : dernière couleur et taille du stylo, rouge par défaut (usage chantier)
const PEN_KEY = "batimatch:pen";
const penPref = (): { color: string; size: number } => {
  try {
    const v = JSON.parse(localStorage.getItem(PEN_KEY) || "null");
    if (v && typeof v.color === "string" && typeof v.size === "number") return v;
  } catch { /* stockage indisponible */ }
  return { color: "#dc2626", size: 5 };
};

export default function PdfEditorDialog({ open, onOpenChange, url, name, onSave,manageHistory=true, single = false }: Props) {
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [pages, setPages] = useState<PageState[]>([]);
  const [tool, setTool] = useState<Tool>("select");
  const [color, setColor] = useState(() => penPref().color);
  const [highlightColor, setHighlightColor] = useState(HIGHLIGHT_COLORS[0].value);
  const [size, setSize] = useState(() => penPref().size);
  useEffect(() => { try { localStorage.setItem(PEN_KEY, JSON.stringify({ color, size })); } catch { /* noop */ } }, [color, size]);
  const [pagesPanel, setPagesPanel] = useState(false);
  const [editingText, setEditingText] = useState<{ pageId: string; annoId: string } | null>(null);
  const [selectedImage, setSelectedImage] = useState<{ pageId: string; annoId: string } | null>(null);
  const [dropTargetPage, setDropTargetPage] = useState<string | null>(null);
  /** Image waiting to be placed on a page (after user picked a file via the Image tool) */
  const [pendingImage, setPendingImage] = useState<{ dataUrl: string; mime: string; ratio: number } | null>(null);
  const draftKey = `${name}|${url.split("?")[0]}`;
  const [minimized, setMinimized] = useState(false);
  const [confirmClose, setConfirmClose] = useState(false);
  const [allowFinger, setAllowFinger] = useState(false);
  const [selectedText, setSelectedText] = useState<{ pageId: string; annoId: string } | null>(null);
  const [textStyle, setTextStyle] = useState<{ bold: boolean; italic: boolean; underline: boolean; font: FontKey; size: number }>({ bold: false, italic: false, underline: false, font: "sans", size: 18 });
  const [, setHistVersion] = useState(0);
  const pagesRef = useRef<PageState[]>([]); pagesRef.current = pages;
  const undoStack = useRef<PageState[][]>([]);
  const redoStack = useRef<PageState[][]>([]);
  const pushHistory = useCallback(() => {
    undoStack.current.push(pagesRef.current);
    if (undoStack.current.length > 60) undoStack.current.shift();
    redoStack.current = [];
    setHistVersion((v) => v + 1);
  }, []);
  const pdfDocRef0 = useRef<number>(0);
  const dirty = useMemo(
    () => pages.length > 0 && (
      pages.some((p) => p.annotations.length > 0 || p.rotation !== 0 || p.originalIndex < 0)
      || pages.some((p, i) => p.originalIndex !== i)
      || pages.length !== pdfDocRef0.current
    ),
    [pages],
  );
  const dirtyRef = useRef(false); dirtyRef.current = dirty;
  const minimizedRef = useRef(false); minimizedRef.current = minimized;
  const savingRef = useRef(false); savingRef.current = saving;
  const requestClose = useCallback(() => {
    if (minimizedRef.current) return;
    if (dirtyRef.current && !savingRef.current) { setConfirmClose(true); return; }
    onOpenChange(false);
  }, [onOpenChange]);
  const requestCloseRef = useRef(requestClose); requestCloseRef.current = requestClose;
  useEffect(() => { if (!open || manageHistory) return; return registerPdfViewport(() => requestCloseRef.current(), true); }, [open, manageHistory]);
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || minimizedRef.current) return;
      event.preventDefault(); event.stopImmediatePropagation();
      if (confirmCloseRef.current) setConfirmClose(false); else requestCloseRef.current();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [open]);
  const confirmCloseRef = useRef(false); confirmCloseRef.current = confirmClose;
  useEffect(() => { if (open) setMinimized(false); }, [open]);
  useEffect(() => { if (tool !== "text" && tool !== "select") setSelectedText(null); }, [tool]);
  const pdfDocRef = useRef<pdfjsLib.PDFDocumentProxy | null>(null);
  const blankWarnedRef = useRef(false);
  const pdfBytesRef = useRef<ArrayBuffer | null>(null);
  const canvasRefs = useRef<Map<string, HTMLCanvasElement>>(new Map());
  const [visiblePageIds, setVisiblePageIds] = useState<Set<string>>(new Set());
  const drawingRef = useRef<{ pageId: string; pts: NPoint[]; annoId: string; pointerId: number } | null>(null);
  const renderVersions = useRef(new Map<string, number>());
  const imgFileInputRef = useRef<HTMLInputElement>(null);
  const imgDragRef = useRef<
    | { kind: "move"; pageId: string; annoId: string; startX: number; startY: number; origX: number; origY: number; rectW: number; rectH: number }
    | { kind: "resize"; pageId: string; annoId: string; startX: number; startY: number; origW: number; origH: number; rectW: number; rectH: number; ratio: number }
    | null
  >(null);

  const { viewport: scrollRef, content: documentRef, zoom, zoomLabel, resolution, zoomTo, fit: zoomReset } = useDocumentViewerGestures(open && !loading && !minimized, (tool === "pen" || tool === "highlight" || tool === "eraser") ? allowFinger : tool !== 'select', () => {
    const drag = drawingRef.current;
    if (drag) { removeAnnotation(drag.pageId, drag.annoId); drawingRef.current = null; }
    imgDragRef.current = null;
  });
  const MIN_ZOOM = 1, MAX_ZOOM = 6;
  const zoomIn = () => zoomTo(zoom + .25);
  const zoomOut = () => zoomTo(zoom - .25);

  // Load PDF
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setLoading(true);
    setPages([]);
    canvasRefs.current.clear();
    (async () => {
      try {
        const res = await fetch(url);
        const buf = await res.arrayBuffer();
        if (cancelled) return;
        pdfBytesRef.current = buf.slice(0);
        blankWarnedRef.current = false;
        const pdf = await openPdfDocument(buf);
        if (cancelled) return;
        pdfDocRef.current = pdf;
        const next: PageState[] = [];
        for (let i = 1; i <= pdf.numPages; i++) {
          const p = await pdf.getPage(i);
          const v = p.getViewport({ scale: 1, rotation: 0 });
          next.push({
            id: `p-${i}-${Date.now()}`,
            originalIndex: i - 1,
            rotation: 0,
            annotations: [],
            displayWidth: v.width,
            displayHeight: v.height,
            baseWidth: v.width,
            baseHeight: v.height,
          });
        }
        if (cancelled) return;
        pdfDocRef0.current = pdf.numPages;
        undoStack.current = []; redoStack.current = [];
        const draft = pdfDrafts.get(draftKey);
        if (draft && draft.every((pg) => pg.originalIndex < pdf.numPages)) {
          setPages(draft);
          toast.info("Brouillon repris");
        } else {
          setPages(next);
        }
        setLoading(false);
      } catch (e) {
        console.error(e);
        toast.error("Impossible de charger le PDF");
        setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [open, url]);

  // Conserve le brouillon tant qu'il y a des modifications non enregistrées
  useEffect(() => {
    if (!open || loading) return;
    if (dirty) pdfDrafts.set(draftKey, pages); else pdfDrafts.delete(draftKey);
  }, [open, loading, dirty, pages, draftKey]);

  // Render each page canvas at appropriate scale (× zoom)
  const renderPage = useCallback(async (page: PageState, zoomFactor: number) => {
    const canvas = canvasRefs.current.get(page.id);
    if (!canvas) return;

    // Blank page → fill with white
    if (page.originalIndex < 0) {
      const containerWidth = canvas.parentElement?.parentElement?.clientWidth || 800;
      const baseW = page.baseWidth;
      const baseH = page.baseHeight;
      const rotated = page.rotation === 90 || page.rotation === 270;
      const renderW = rotated ? baseH : baseW;
      const renderH = rotated ? baseW : baseH;
      const fitScale = Math.min((containerWidth - 24) / renderW, 2.0);
      const scale = fitScale;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.round(renderW * scale * dpr);
      canvas.height = Math.round(renderH * scale * dpr);
      canvas.style.width = `${Math.round(renderW * scale)}px`;
      canvas.style.height = `${Math.round(renderH * scale)}px`;
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      setPages((prev) => prev.map((pp) => pp.id === page.id ? { ...pp, displayWidth: renderW * scale, displayHeight: renderH * scale } : pp));
      return;
    }

    const pdf = pdfDocRef.current;
    if (!pdf) return;
    const p = await pdf.getPage(page.originalIndex + 1);
    const containerWidth = canvas.parentElement?.parentElement?.clientWidth || 800;
    const baseV = p.getViewport({ scale: 1, rotation: page.rotation });
    const fitScale = Math.min((containerWidth - 24) / baseV.width, 2.0);
    const scale = fitScale;
    const dpr = window.devicePixelRatio || 1;
    // Canevas plafonné (4096 px / 16 Mpx) : au-delà, les mobiles rendent du blanc.
    const renderScale = safePageScale(p, scale * zoomFactor * dpr, page.rotation);
    const viewport = p.getViewport({ scale: renderScale, rotation: page.rotation });
    const cssV = p.getViewport({ scale, rotation: page.rotation });
    const version = (renderVersions.current.get(page.id) ?? 0) + 1;
    renderVersions.current.set(page.id, version);
    const offscreen = document.createElement('canvas');
    offscreen.width = Math.floor(viewport.width); offscreen.height = Math.floor(viewport.height);
    const ctx = offscreen.getContext('2d'); if (!ctx) return;
    try { await p.render({ canvasContext: ctx, viewport, canvas: offscreen }).promise; } catch { return; }
    if (renderVersions.current.get(page.id) !== version) return;
    canvas.width = offscreen.width; canvas.height = offscreen.height;
    canvas.style.width = `${cssV.width}px`; canvas.style.height = `${cssV.height}px`;
    const destination = canvas.getContext('2d'); if (!destination) return;
    destination.drawImage(offscreen, 0, 0);
    if (!blankWarnedRef.current && isCanvasBlank(canvas) && (await pageHasImages(p).catch(() => false))) {
      blankWarnedRef.current = true;
      canvas.dataset.blank = "true";
      toast.error(`Page ${page.originalIndex + 1} : aperçu indisponible`, {
        description: "Ce scan n'a pas pu être affiché sur cet appareil. Le fichier d'origine reste intact.",
      });
    }
    setPages((prev) => prev.map((pp) => pp.id === page.id ? { ...pp, displayWidth: cssV.width, displayHeight: cssV.height } : pp));
  }, []);

  // Trigger render when pages change rotation/order/zoom
  useEffect(() => {
    if (loading || minimized) return;
    pages.forEach((pg) => {
      const canvas = canvasRefs.current.get(pg.id);
      if (canvas?.style.width && !visiblePageIds.has(pg.id)) { canvas.width = 1; canvas.height = 1; return; }
      void renderPage(pg, visiblePageIds.has(pg.id) ? resolution : 1);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loading, minimized, resolution, visiblePageIds, pages.map((p) => `${p.id}:${p.rotation}`).join("|")]);

  useEffect(() => {
    const el = scrollRef.current; if (!el || loading) return;
    const update = () => {
      const bounds = el.getBoundingClientRect(), next = new Set<string>();
      canvasRefs.current.forEach((canvas, id) => { const rect = canvas.getBoundingClientRect(); if (rect.bottom >= bounds.top - 100 && rect.top <= bounds.bottom + 100) next.add(id); });
      setVisiblePageIds(previous => previous.size === next.size && [...previous].every(id => next.has(id)) ? previous : next);
    };
    const observer = new ResizeObserver(update); if (documentRef.current) observer.observe(documentRef.current);
    update(); el.addEventListener('scroll', update, { passive: true });
    return () => { observer.disconnect(); el.removeEventListener('scroll', update); };
  }, [loading, scrollRef, documentRef, pages.map(p => p.id).join('|')]);

  // Re-render on resize
  useEffect(() => {
    if (loading) return;
    const onR = () => pages.forEach((pg) => renderPage(pg, visiblePageIds.has(pg.id) ? resolution : 1));
    window.addEventListener("resize", onR);
    return () => window.removeEventListener("resize", onR);
  }, [loading, resolution, pages, renderPage, visiblePageIds]);

  const updatePage = useCallback((pageId: string, fn: (p: PageState) => PageState) => {
    setPages((prev) => prev.map((p) => p.id === pageId ? fn(p) : p));
  }, []);

  const addAnnotation = useCallback((pageId: string, anno: Anno) => {
    pushHistory();
    updatePage(pageId, (p) => ({ ...p, annotations: [...p.annotations, anno] }));
  }, [updatePage, pushHistory]);

  const removeAnnotation = useCallback((pageId: string, annoId: string) => {
    updatePage(pageId, (p) => ({ ...p, annotations: p.annotations.filter((a) => a.id !== annoId) }));
  }, [updatePage]);

  const undoLast = useCallback(() => {
    const prev = undoStack.current.pop();
    if (!prev) return;
    redoStack.current.push(pagesRef.current);
    setPages(prev); setEditingText(null); setSelectedText(null); setSelectedImage(null);
    setHistVersion((v) => v + 1);
  }, []);
  const redoLast = useCallback(() => {
    const next = redoStack.current.pop();
    if (!next) return;
    undoStack.current.push(pagesRef.current);
    setPages(next); setEditingText(null); setSelectedText(null); setSelectedImage(null);
    setHistVersion((v) => v + 1);
  }, []);

  // Image tool: open file picker
  const handlePickImage = useCallback(() => {
    imgFileInputRef.current?.click();
  }, []);

  const onImageFileChosen = useCallback(async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      toast.error("Veuillez choisir une image");
      return;
    }
    try {
      const dataUrl = await fileToDataUrl(file);
      const dims = await imageDimensions(dataUrl);
      setPendingImage({ dataUrl, mime: file.type, ratio: dims.w / dims.h });
      setTool("image");
      toast.info("Cliquez sur la page pour placer l'image");
    } catch {
      toast.error("Impossible de lire l'image");
    }
  }, []);

  // Efface les traits proches du point donné
  const eraseAt = (pageId: string, nx: number, ny: number) => {
    const pg = pagesRef.current.find((p) => p.id === pageId);
    if (!pg) return;
    const r = 14;
    const hit = (a: Anno) => (a.kind === "stroke" || a.kind === "highlight") && a.points.some((pt) => {
      const dx = (pt.x - nx) * pg.displayWidth, dy = (pt.y - ny) * pg.displayHeight;
      return Math.hypot(dx, dy) < r + (a.kind === "highlight" ? a.size / 2 : a.size);
    });
    if (pg.annotations.some(hit)) updatePage(pageId, (p) => ({ ...p, annotations: p.annotations.filter((a) => !hit(a)) }));
  };

  // Pointer handlers for drawing / placing
  const onPagePointerDown = (pageId: string) => (e: React.PointerEvent<HTMLDivElement>) => {
    if (tool === "select") return;
    // Écriture au stylet uniquement (le doigt sert à défiler / zoomer), sauf si activé
    if (e.pointerType === "touch" && !allowFinger && (tool === "pen" || tool === "highlight" || tool === "eraser")) return;
    if (e.pointerType === "touch" && !e.isPrimary) return;
    if (drawingRef.current) return;
    const target = e.currentTarget;
    const rect = target.getBoundingClientRect();
    const nx = (e.clientX - rect.left) / rect.width;
    const ny = (e.clientY - rect.top) / rect.height;

    if (tool === "image") {
      if (!pendingImage) {
        handlePickImage();
        return;
      }
      // Place image at click position (centered), default width = 40% of page
      const w = 0.4;
      const h = w * (rect.width / rect.height) / pendingImage.ratio;
      const id = `a-${Date.now()}`;
      addAnnotation(pageId, {
        id,
        kind: "image",
        x: Math.max(0, Math.min(1 - w, nx - w / 2)),
        y: Math.max(0, Math.min(1 - h, ny - h / 2)),
        w,
        h,
        dataUrl: pendingImage.dataUrl,
        mime: pendingImage.mime,
      });
      setPendingImage(null);
      setTool("select");
      setSelectedImage({ pageId, annoId: id });
      return;
    }

    target.setPointerCapture(e.pointerId);
    if (tool === "text") {
      const id = `a-${Date.now()}`;
      addAnnotation(pageId, { id, kind: "text", x: Math.min(0.9, nx), y: Math.min(0.97, ny), text: "", size: textStyle.size, color, bold: textStyle.bold, italic: textStyle.italic, underline: textStyle.underline, font: textStyle.font });
      setEditingText({ pageId, annoId: id });
      setSelectedText({ pageId, annoId: id });
      return;
    }
    if (tool === "eraser") {
      pushHistory();
      drawingRef.current = { pageId, pts: [], annoId: "__erase", pointerId: e.pointerId };
      eraseAt(pageId, nx, ny);
      return;
    }
    const id = `a-${Date.now()}`;
    const isPen = e.pointerType === "pen";
    const pressure = pressureOf(e);
    drawingRef.current = { pageId, pts: [{ x: nx, y: ny, pressure }], annoId: id, pointerId: e.pointerId };
    addAnnotation(pageId, tool === "pen"
      ? { id, kind: "stroke", color, size, points: [{ x: nx, y: ny, pressure }], fromPen: isPen }
      : { id, kind: "highlight", color: highlightColor, size: Math.max(8, size * 4), points: [{ x: nx, y: ny }] });
  };

  const onPagePointerMove = (pageId: string) => (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = drawingRef.current;
    if (!drag || drag.pageId !== pageId || drag.pointerId !== e.pointerId) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const nx = (e.clientX - rect.left) / rect.width;
    const ny = (e.clientY - rect.top) / rect.height;
    if (drag.annoId === "__erase") { eraseAt(pageId, nx, ny); return; }
    drag.pts.push({ x: nx, y: ny, pressure: pressureOf(e) });
    updatePage(pageId, (p) => ({
      ...p,
      annotations: p.annotations.map((a) =>
        a.id === drag.annoId && (a.kind === "stroke" || a.kind === "highlight")
          ? { ...a, points: [...drag.pts] }
          : a,
      ),
    }));
  };

  const onPagePointerUp = () => {
    drawingRef.current = null;
  };

  // Déplacement des textes (glisser) ; un simple toucher ouvre l'édition
  const textDragRef = useRef<{ pageId: string; annoId: string; startX: number; startY: number; origX: number; origY: number; rectW: number; rectH: number; moved: boolean; tapToEdit: boolean } | null>(null);
  const startTextDrag = (pageId: string, a: { id: string; x: number; y: number }, tapToEdit: boolean) => (e: React.PointerEvent<HTMLElement>) => {
    e.stopPropagation();
    const overlay = (e.currentTarget as HTMLElement).closest("[data-page-overlay]") as HTMLElement | null;
    if (!overlay) return;
    const rect = overlay.getBoundingClientRect();
    textDragRef.current = { pageId, annoId: a.id, startX: e.clientX, startY: e.clientY, origX: a.x, origY: a.y, rectW: rect.width, rectH: rect.height, moved: false, tapToEdit };
    setSelectedText({ pageId, annoId: a.id });
  };
  useEffect(() => {
    const move = (e: PointerEvent) => {
      const d = textDragRef.current; if (!d) return;
      const px = e.clientX - d.startX, py = e.clientY - d.startY;
      if (!d.moved) { if (Math.hypot(px, py) < 5) return; d.moved = true; pushHistory(); }
      const x = Math.max(0, Math.min(0.97, d.origX + px / d.rectW)), y = Math.max(0, Math.min(0.97, d.origY + py / d.rectH));
      setPages((prev) => prev.map((p) => p.id !== d.pageId ? p : { ...p, annotations: p.annotations.map((a) => a.id === d.annoId && a.kind === "text" ? { ...a, x, y } : a) }));
    };
    const up = () => {
      const d = textDragRef.current; textDragRef.current = null;
      if (d && !d.moved && d.tapToEdit) setEditingText({ pageId: d.pageId, annoId: d.annoId });
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
    return () => { window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); window.removeEventListener("pointercancel", up); };
  }, [pushHistory]);

  // Image drag / resize handlers
  useEffect(() => {
    const move = (e: PointerEvent) => {
      const d = imgDragRef.current;
      if (!d) return;
      const dx = (e.clientX - d.startX) / d.rectW;
      const dy = (e.clientY - d.startY) / d.rectH;
      setPages((prev) => prev.map((p) => {
        if (p.id !== d.pageId) return p;
        return {
          ...p,
          annotations: p.annotations.map((a) => {
            if (a.id !== d.annoId || a.kind !== "image") return a;
            if (d.kind === "move") {
              return {
                ...a,
                x: Math.max(0, Math.min(1 - a.w, d.origX + dx)),
                y: Math.max(0, Math.min(1 - a.h, d.origY + dy)),
              };
            }
            // resize: keep aspect ratio
            const newW = Math.max(0.05, Math.min(1 - a.x, d.origW + dx));
            const newH = Math.max(0.05, Math.min(1 - a.y, newW * (d.rectW / d.rectH) / d.ratio));
            return { ...a, w: newW, h: newH };
          }),
        };
      }));
    };
    const up = () => { imgDragRef.current = null; };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
    return () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
    };
  }, []);

  // Helper: ingest an image (from paste or drop) and place on a target page (or arm as pending)
  const ingestImageBlob = useCallback(async (blob: Blob, target?: { pageId: string; nx: number; ny: number }) => {
    try {
      const file = blob instanceof File ? blob : new File([blob], "image", { type: blob.type });
      if (!file.type.startsWith("image/")) return;
      const dataUrl = await fileToDataUrl(file);
      const dims = await imageDimensions(dataUrl);
      const ratio = dims.w / dims.h;
      if (target) {
        // place directly on the target page at given normalized coords
        const pg = pages.find((p) => p.id === target.pageId);
        const rectRatio = pg ? pg.displayWidth / pg.displayHeight : 1;
        const w = 0.4;
        const h = w * rectRatio / ratio;
        const id = `a-${Date.now()}`;
        addAnnotation(target.pageId, {
          id,
          kind: "image",
          x: Math.max(0, Math.min(1 - w, target.nx - w / 2)),
          y: Math.max(0, Math.min(1 - h, target.ny - h / 2)),
          w,
          h,
          dataUrl,
          mime: file.type,
        });
        setSelectedImage({ pageId: target.pageId, annoId: id });
      } else {
        setPendingImage({ dataUrl, mime: file.type, ratio });
        setTool("image");
        toast.info("Cliquez sur une page pour placer l'image");
      }
    } catch {
      toast.error("Impossible de lire l'image");
    }
  }, [pages, addAnnotation]);

  // Paste image from clipboard (Ctrl/Cmd+V)
  useEffect(() => {
    if (!open) return;
    const onPaste = (e: ClipboardEvent) => {
      // Ignore paste in text inputs / textareas (text annotation editing)
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable)) return;
      const items = e.clipboardData?.items;
      if (!items) return;
      for (const it of Array.from(items)) {
        if (it.type.startsWith("image/")) {
          const blob = it.getAsFile();
          if (blob) {
            e.preventDefault();
            ingestImageBlob(blob);
            return;
          }
        }
      }
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, [open, ingestImageBlob]);


  // Save: build new PDF with pdf-lib
  const handleSave = useCallback(async () => {
    if (!pdfBytesRef.current) return;
    setSaving(true);
    try {
      const original = await PDFDocument.load(pdfBytesRef.current);
      const out = await PDFDocument.create();

      for (const page of pages) {
        let newW: number;
        let newH: number;
        let newPage;
        const rotated90 = page.rotation === 90 || page.rotation === 270;

        if (page.originalIndex < 0) {
          // Blank page
          newW = rotated90 ? page.baseHeight : page.baseWidth;
          newH = rotated90 ? page.baseWidth : page.baseHeight;
          newPage = out.addPage([newW, newH]);
        } else {
          const [embedded] = await out.embedPdf(original, [page.originalIndex]);
          const origW = embedded.width;
          const origH = embedded.height;
          newW = rotated90 ? origH : origW;
          newH = rotated90 ? origW : origH;
          newPage = out.addPage([newW, newH]);

          let drawX = 0, drawY = 0;
          switch (page.rotation) {
            case 0: drawX = 0; drawY = 0; break;
            case 90: drawX = newW; drawY = 0; break;
            case 180: drawX = newW; drawY = newH; break;
            case 270: drawX = 0; drawY = newH; break;
          }
          newPage.drawPage(embedded, {
            x: drawX,
            y: drawY,
            rotate: pdfDegrees(page.rotation),
          });
        }

        // Embed image annotations as native PDF images (sharpness preserved)
        for (const a of page.annotations) {
          if (a.kind !== "image") continue;
          try {
            const isJpeg = a.mime === "image/jpeg" || a.mime === "image/jpg";
            const bytes = Uint8Array.from(atob(a.dataUrl.split(",")[1]), (c) => c.charCodeAt(0));
            const img = isJpeg ? await out.embedJpg(bytes) : await out.embedPng(bytes);
            const pxW = a.w * newW;
            const pxH = a.h * newH;
            newPage.drawImage(img, {
              x: a.x * newW,
              y: newH - a.y * newH - pxH,
              width: pxW,
              height: pxH,
            });
          } catch (err) {
            console.warn("Image embed failed", err);
          }
        }

        // Render vector/text annotations on a transparent canvas, then embed as PNG
        const overlayAnnos = page.annotations.filter((a) => a.kind !== "image");
        if (overlayAnnos.length > 0) {
          const px = 2;
          const cw = Math.max(1, Math.round(newW * px));
          const ch = Math.max(1, Math.round(newH * px));
          const cnv = document.createElement("canvas");
          cnv.width = cw;
          cnv.height = ch;
          const ctx = cnv.getContext("2d");
          if (!ctx) throw new Error('CANVAS_UNAVAILABLE');
          ctx.scale(px, px);
          for (const a of overlayAnnos) {
            if (a.kind === "stroke" || a.kind === "highlight") {
              const path = new Path2D(svgPathFromStroke(strokeFor(a, newW, newH)));
              ctx.fillStyle = a.color;
              ctx.globalAlpha = a.kind === "highlight" ? 0.35 : 1;
              ctx.fill(path);
              ctx.globalAlpha = 1;
            } else if (a.kind === "text") {
              ctx.fillStyle = a.color;
              ctx.font = `${a.italic ? "italic " : ""}${a.bold ? "bold " : ""}${a.size}px ${FONT_STACKS[a.font || "sans"]}`;
              ctx.textBaseline = "top";
              const lines = a.text.split("\n");
              lines.forEach((ln, i) => {
                const lx = a.x * newW, ly = a.y * newH + i * a.size * 1.2;
                ctx.fillText(ln, lx, ly);
                if (a.underline && ln) ctx.fillRect(lx, ly + a.size * 1.05, ctx.measureText(ln).width, Math.max(1, a.size / 14));
              });
            }
          }
          const dataUrl = cnv.toDataURL("image/png");
          const png = await out.embedPng(dataUrl);
          newPage.drawImage(png, { x: 0, y: 0, width: newW, height: newH });
        }
      }

      const bytes = await out.save();
      const blob = new Blob([bytes as BlobPart], { type: "application/pdf" });
      await onSave(blob);
      // Batimatch : le message de confirmation est donné par l'appelant (avec « Annuler » pour une image)
      pdfDrafts.delete(draftKey);
      dirtyRef.current = false;
      setConfirmClose(false);
      setPages([]);
      onOpenChange(false);
    } catch (e) {
      console.error(e);
      toast.error("Échec de l'enregistrement du PDF");
    } finally {
      setSaving(false);
    }
  }, [pages, onSave, onOpenChange, draftKey]);

  // Pages panel actions
  const movePage = (idx: number, dir: -1 | 1) => {
    pushHistory();
    setPages((prev) => {
      const j = idx + dir;
      if (j < 0 || j >= prev.length) return prev;
      const copy = [...prev];
      [copy[idx], copy[j]] = [copy[j], copy[idx]];
      return copy;
    });
  };
  const rotatePage = (id: string) => { pushHistory(); updatePage(id, (p) => ({ ...p, rotation: ((p.rotation + 90) % 360) as Rotation })); };
  const deletePage = (id: string) => { pushHistory(); setPages((prev) => prev.length > 1 ? prev.filter((p) => p.id !== id) : (toast.error("Impossible de supprimer la dernière page"), prev)); };

  const addBlankPage = useCallback((afterIdx?: number) => {
    pushHistory();
    setPages((prev) => {
      const ref = prev[afterIdx ?? prev.length - 1] || prev[0];
      const baseW = ref?.baseWidth || 595; // A4 in PDF points
      const baseH = ref?.baseHeight || 842;
      const blank: PageState = {
        id: `blank-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        originalIndex: -1,
        rotation: 0,
        annotations: [],
        displayWidth: baseW,
        displayHeight: baseH,
        baseWidth: baseW,
        baseHeight: baseH,
      };
      if (typeof afterIdx === "number") {
        const copy = [...prev];
        copy.splice(afterIdx + 1, 0, blank);
        return copy;
      }
      return [...prev, blank];
    });
  }, [pushHistory]);

  // Intercept hardware back
  useEffect(() => {
    if (!open || !manageHistory) return;
    const token = `pdf-${Date.now()}`;
    window.history.pushState({...window.history.state, __pacePdfEditor: token }, "");
    const onPop = () => {
      if (minimizedRef.current) return;
      if (dirtyRef.current && !savingRef.current) {
        // Retour matériel avec des modifications : on reste et on demande confirmation
        window.history.pushState({ ...window.history.state, __pacePdfEditor: token }, "");
        setConfirmClose(true);
        return;
      }
      onOpenChange(false);
    };
    window.addEventListener("popstate", onPop);
    return () => {
      window.removeEventListener("popstate", onPop);
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      if ((window.history.state as any)?.__pacePdfEditor === token) {
        try { window.history.back(); } catch { /* noop */ }
      }
    };
  }, [open, onOpenChange,manageHistory]);

  // Deselect image when clicking outside any image
  useEffect(() => {
    if (!selectedImage) return;
    const onDown = (e: MouseEvent) => {
      const target = e.target as HTMLElement;
      if (!target.closest?.("[data-image-anno]")) setSelectedImage(null);
    };
    window.addEventListener("pointerdown", onDown);
    return () => window.removeEventListener("pointerdown", onDown);
  }, [selectedImage]);

  // Désélection du texte au toucher ailleurs
  useEffect(() => {
    if (!selectedText) return;
    const onDown = (e: MouseEvent) => {
      const el = e.target as HTMLElement;
      if (!el.closest?.("[data-text-anno],[data-text-bar]")) { setSelectedText(null); setEditingText(null); }
    };
    window.addEventListener("pointerdown", onDown);
    return () => window.removeEventListener("pointerdown", onDown);
  }, [selectedText]);

  if (!open) return null;

  const selAnno = selectedText ? pages.find((p) => p.id === selectedText.pageId)?.annotations.find((x) => x.id === selectedText.annoId) : undefined;
  const curText = selAnno && selAnno.kind === "text" ? selAnno : null;
  const tv = {
    bold: curText?.bold ?? textStyle.bold,
    italic: curText?.italic ?? textStyle.italic,
    underline: curText?.underline ?? textStyle.underline,
    font: curText?.font ?? textStyle.font,
    size: curText?.size ?? textStyle.size,
    color: curText?.color ?? color,
  };
  const patchText = (patch: Partial<{ bold: boolean; italic: boolean; underline: boolean; font: FontKey; size: number; color: string }>) => {
    if (patch.color) setColor(patch.color);
    const { color: _c, ...rest } = patch;
    setTextStyle((st) => ({ ...st, ...rest }));
    if (selectedText) {
      pushHistory();
      updatePage(selectedText.pageId, (p) => ({ ...p, annotations: p.annotations.map((x) => x.id === selectedText.annoId && x.kind === "text" ? { ...x, ...patch } : x) }));
    }
  };
  const duplicateText = () => {
    if (!curText || !selectedText) return;
    const id = `a-${Date.now()}`;
    addAnnotation(selectedText.pageId, { ...curText, id, x: Math.min(0.9, curText.x + 0.03), y: Math.min(0.95, curText.y + 0.03) });
    setSelectedText({ pageId: selectedText.pageId, annoId: id });
  };
  const deleteSelectedText = () => {
    if (!selectedText) return;
    pushHistory(); removeAnnotation(selectedText.pageId, selectedText.annoId); setSelectedText(null); setEditingText(null);
  };
  const discardAndClose = () => {
    pdfDrafts.delete(draftKey); dirtyRef.current = false; setConfirmClose(false); setPages([]); onOpenChange(false);
  };

  const colorSwatches = tool === "highlight" ? HIGHLIGHT_COLORS : COLORS;
  const currentColor = tool === "highlight" ? highlightColor : color;
  const setCurrentColor = tool === "highlight" ? setHighlightColor : setColor;

  return createPortal(
    <>
    <div data-layer-dialog className="fixed inset-0 layer-dialog bg-background flex flex-col" style={{ height: "100dvh", display: minimized ? "none" : undefined }}>
      {/* Barre du haut compacte */}
      <div
        className="flex items-center justify-between gap-1 px-1.5 pb-1 border-b border-border/60 bg-background/95 backdrop-blur"
        style={{ paddingTop: "max(0.25rem, env(safe-area-inset-top))" }}
      >
        <div className="flex items-center gap-1 min-w-0">
          <Button variant="ghost" size="icon" onClick={requestClose} className="h-9 w-9 shrink-0" aria-label="Fermer">
            <X className="h-5 w-5" />
          </Button>
          <span className="text-sm font-medium truncate">{name}</span>
          {dirty && <span className="h-2 w-2 shrink-0 rounded-full bg-amber-500" title="Modifications non enregistrées" />}
        </div>
        <div className="flex items-center gap-0.5 shrink-0">
          <div className="hidden sm:flex items-center gap-0.5 mr-1 rounded-md border border-border">
            <Button variant="ghost" size="icon" onClick={zoomOut} disabled={zoom <= MIN_ZOOM} className="h-8 w-8" title="Dézoomer">
              <ZoomOut className="h-4 w-4" />
            </Button>
            <button
              onClick={zoomReset}
              className="text-xs tabular-nums px-2 min-w-[3rem] text-muted-foreground hover:text-foreground"
              title="Réinitialiser le zoom"
            >
              <span ref={zoomLabel}>{Math.round(zoom * 100)}%</span>
            </button>
            <Button variant="ghost" size="icon" onClick={zoomIn} disabled={zoom >= MAX_ZOOM} className="h-8 w-8" title="Zoomer">
              <ZoomIn className="h-4 w-4" />
            </Button>
          </div>
          <Button variant="ghost" size="icon" onClick={() => { setSelectedText(null); setEditingText(null); setTool("select"); setMinimized(true); }} className="h-9 w-9" title="Réduire (reprendre plus tard)" aria-label="Réduire">
            <Minimize2 className="h-4 w-4" />
          </Button>
          <Button variant="ghost" size="icon" onClick={() => setPagesPanel(true)} className="h-9 w-9" style={single ? { display: "none" } : undefined} title="Pages" aria-label="Pages">
            <Layers className="h-4 w-4" />
          </Button>
          <Button size="sm" onClick={handleSave} disabled={saving || loading} className="h-9 gap-1.5 rounded-full px-3">
            {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
            <span className="text-xs">Enregistrer</span>
          </Button>
        </div>
      </div>

      {pendingImage && (
        <div className="bg-primary/10 border-b border-primary/30 px-3 py-2 text-xs text-foreground flex items-center justify-between">
          <span>Cliquez sur une page pour placer l'image</span>
          <Button variant="ghost" size="sm" className="h-7 px-2 text-xs" onClick={() => { setPendingImage(null); setTool("select"); }}>
            Annuler
          </Button>
        </div>
      )}

      {/* Content */}
      <div
        ref={scrollRef}
        className="pdf-gesture-viewport min-h-0 flex-1 overflow-auto bg-muted/30"
      >
        {loading ? (
          <div className="flex items-center justify-center h-full">
            <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
          </div>
        ) : (
          <div className="relative"><div ref={documentRef} className="pdf-gesture-document flex flex-col items-center gap-8 pt-8 pb-3 px-2">
            {pages.map((pg, idx) => (
              <div
                key={pg.id}
                className={cn(
                  "relative shadow-lg bg-white transition-shadow group/page",
                  dropTargetPage === pg.id && "ring-4 ring-primary ring-offset-2",
                )}
                style={{ touchAction: tool === "select" ? "inherit" : "none" }}
                onDragOver={(e) => {
                  if (Array.from(e.dataTransfer.types).includes("Files")) {
                    e.preventDefault();
                    e.dataTransfer.dropEffect = "copy";
                    if (dropTargetPage !== pg.id) setDropTargetPage(pg.id);
                  }
                }}
                onDragLeave={(e) => {
                  if (e.currentTarget === e.target) setDropTargetPage((cur) => cur === pg.id ? null : cur);
                }}
                onDrop={(e) => {
                  const files = Array.from(e.dataTransfer.files || []);
                  const img = files.find((f) => f.type.startsWith("image/"));
                  setDropTargetPage(null);
                  if (!img) return;
                  e.preventDefault();
                  const rect = e.currentTarget.getBoundingClientRect();
                  const nx = (e.clientX - rect.left) / rect.width;
                  const ny = (e.clientY - rect.top) / rect.height;
                  ingestImageBlob(img, { pageId: pg.id, nx, ny });
                }}
              >
                <div className="absolute -top-6 left-1 right-1 flex items-center justify-between text-xs text-muted-foreground select-none" style={single ? { display: "none" } : undefined}>
                  <span>Page {idx + 1}{pg.originalIndex < 0 && <span className="ml-1 text-primary">(nouvelle)</span>}</span>
                  <div className="flex items-center gap-0.5 opacity-0 group-hover/page:opacity-100 focus-within:opacity-100 transition-opacity">
                    <button onClick={() => movePage(idx, -1)} disabled={idx === 0} title="Monter" className="h-6 w-6 inline-flex items-center justify-center rounded hover:bg-accent disabled:opacity-40">
                      <ArrowUp className="h-3.5 w-3.5" />
                    </button>
                    <button onClick={() => movePage(idx, 1)} disabled={idx === pages.length - 1} title="Descendre" className="h-6 w-6 inline-flex items-center justify-center rounded hover:bg-accent disabled:opacity-40">
                      <ArrowDown className="h-3.5 w-3.5" />
                    </button>
                    <button onClick={() => rotatePage(pg.id)} title="Pivoter" className="h-6 w-6 inline-flex items-center justify-center rounded hover:bg-accent">
                      <RotateCw className="h-3.5 w-3.5" />
                    </button>
                    <button onClick={() => deletePage(pg.id)} title="Supprimer la page" className="h-6 w-6 inline-flex items-center justify-center rounded text-destructive hover:bg-destructive/10">
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
                <canvas
                  ref={(el) => {
                    if (el) canvasRefs.current.set(pg.id, el);
                    else canvasRefs.current.delete(pg.id);
                  }}
                  className="block"
                />

                {/* Annotation overlay */}
                <div
                  data-page-overlay
                  className={cn(
                    "absolute inset-0",
                    tool !== "select" && "cursor-crosshair",
                  )}
                  onPointerDown={onPagePointerDown(pg.id)}
                  onPointerMove={onPagePointerMove(pg.id)}
                  onPointerUp={onPagePointerUp}
                  onPointerCancel={onPagePointerUp}
                >
                  <svg
                    className="absolute inset-0 w-full h-full pointer-events-none"
                    viewBox={`0 0 ${pg.displayWidth} ${pg.displayHeight}`}
                    preserveAspectRatio="none"
                  >
                    {pg.annotations.map((a) => {
                      if (a.kind === "stroke" || a.kind === "highlight") {
                        const stroke = strokeFor(a, pg.displayWidth, pg.displayHeight);
                        return (
                          <path
                            key={a.id}
                            d={svgPathFromStroke(stroke)}
                            fill={a.color}
                            opacity={a.kind === "highlight" ? 0.35 : 1}
                          />
                        );
                      }
                      return null;
                    })}
                  </svg>

                  {/* Image annotations */}
                  {pg.annotations.filter((a) => a.kind === "image").map((a) => a.kind === "image" ? (
                    <div
                      key={a.id}
                      data-image-anno
                      className={cn(
                        "absolute group select-none",
                        selectedImage?.annoId === a.id ? "ring-2 ring-primary" : "ring-1 ring-transparent hover:ring-primary/40",
                      )}
                      style={{
                        left: `${a.x * 100}%`,
                        top: `${a.y * 100}%`,
                        width: `${a.w * 100}%`,
                        height: `${a.h * 100}%`,
                        cursor: "move",
                        touchAction: "none",
                      }}
                      onPointerDown={(e) => {
                        e.stopPropagation();
                        pushHistory();
                        setSelectedImage({ pageId: pg.id, annoId: a.id });
                        const rect = (e.currentTarget.parentElement as HTMLElement).getBoundingClientRect();
                        imgDragRef.current = {
                          kind: "move",
                          pageId: pg.id,
                          annoId: a.id,
                          startX: e.clientX,
                          startY: e.clientY,
                          origX: a.x,
                          origY: a.y,
                          rectW: rect.width,
                          rectH: rect.height,
                        };
                      }}
                    >
                      <img src={a.dataUrl} alt="" className="w-full h-full object-fill pointer-events-none" draggable={false} />
                      {selectedImage?.annoId === a.id && (
                        <>
                          <button
                            onPointerDown={(e) => { e.stopPropagation(); pushHistory(); removeAnnotation(pg.id, a.id); setSelectedImage(null); }}
                            className="absolute -top-3 -right-3 h-6 w-6 flex items-center justify-center rounded-full bg-destructive text-destructive-foreground text-xs shadow"
                            aria-label="Supprimer l'image"
                          >
                            ×
                          </button>
                          <div
                            onPointerDown={(e) => {
                              e.stopPropagation();
                              const rect = (e.currentTarget.parentElement!.parentElement as HTMLElement).getBoundingClientRect();
                              const ratio = a.w / a.h * (rect.width / rect.height);
                              imgDragRef.current = {
                                kind: "resize",
                                pageId: pg.id,
                                annoId: a.id,
                                startX: e.clientX,
                                startY: e.clientY,
                                origW: a.w,
                                origH: a.h,
                                rectW: rect.width,
                                rectH: rect.height,
                                ratio,
                              };
                            }}
                            className="absolute -bottom-1.5 -right-1.5 h-4 w-4 rounded-sm bg-primary border-2 border-background cursor-nwse-resize"
                          />
                        </>
                      )}
                    </div>
                  ) : null)}

                  {/* Text annotations */}
                  {pg.annotations.filter((a) => a.kind === "text").map((a) => {
                    if (a.kind !== "text") return null;
                    const sc = pageScale(pg);
                    const isSel = selectedText?.annoId === a.id;
                    const look: React.CSSProperties = {
                      color: a.color,
                      fontSize: a.size * sc,
                      lineHeight: 1.2,
                      fontFamily: FONT_STACKS[a.font || "sans"],
                      fontWeight: a.bold ? 700 : 400,
                      fontStyle: a.italic ? "italic" : "normal",
                      textDecoration: a.underline ? "underline" : "none",
                    };
                    return (
                      <div
                        key={a.id}
                        data-text-anno
                        className={cn("absolute group", isSel && "outline outline-1 outline-primary rounded-sm")}
                        style={{ left: `${a.x * 100}%`, top: `${a.y * 100}%`, touchAction: "none" }}
                      >
                        {isSel && (
                          <div
                            onPointerDown={startTextDrag(pg.id, a, false)}
                            className="absolute -top-7 -left-1 h-6 w-6 flex items-center justify-center rounded-full bg-primary text-primary-foreground shadow cursor-move"
                            style={{ touchAction: "none" }}
                            aria-label="Déplacer le texte"
                          >
                            <Move className="h-3.5 w-3.5" />
                          </div>
                        )}
                        {editingText?.annoId === a.id ? (
                          <textarea
                            autoFocus
                            value={a.text}
                            onChange={(e) => updatePage(pg.id, (p) => ({
                              ...p,
                              annotations: p.annotations.map((x) => x.id === a.id && x.kind === "text" ? { ...x, text: e.target.value } : x),
                            }))}
                            onBlur={() => {
                              if (!a.text.trim()) { removeAnnotation(pg.id, a.id); setSelectedText(null); }
                              setEditingText(null);
                            }}
                            rows={Math.max(1, a.text.split("\n").length)}
                            className="bg-white/80 border-0 outline-none resize-none px-1 py-0 min-w-[80px] overflow-hidden"
                            style={look}
                            onPointerDown={(e) => e.stopPropagation()}
                          />
                        ) : (
                          <div
                            className="whitespace-pre cursor-move hover:bg-primary/10 px-1 rounded"
                            style={look}
                            onPointerDown={startTextDrag(pg.id, a, true)}
                          >
                            {a.text || "…"}
                          </div>
                        )}
                        {isSel && (
                          <button
                            onPointerDown={(e) => { e.stopPropagation(); deleteSelectedText(); }}
                            className="absolute -top-3 -right-3 flex h-5 w-5 items-center justify-center rounded-full bg-destructive text-destructive-foreground text-xs shadow"
                            aria-label="Supprimer"
                          >
                            ×
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            ))}

            {/* Add page button at the bottom */}
            <Button
              variant="outline"
              size="sm"
              onClick={() => addBlankPage()}
              className="gap-1.5 mt-2"
              style={single ? { display: "none" } : undefined}
            >
              <FilePlus className="h-4 w-4" />
              Ajouter une page blanche
            </Button>
          </div></div>
        )}
      </div>

      <input
        ref={imgFileInputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={onImageFileChosen}
      />

      {/* Bottom toolbar */}
      <div
        className="border-t bg-background/95 backdrop-blur px-2 py-1.5 flex flex-col gap-1.5"
        style={{ paddingBottom: "max(0.375rem, env(safe-area-inset-bottom))" }}
      >
        {(tool === "text" || selectedText) && (
          <div data-text-bar className="flex flex-wrap items-center gap-x-2 gap-y-1.5 px-1" onPointerDown={(e) => { if ((e.target as HTMLElement).tagName !== "SELECT" && (e.target as HTMLElement).tagName !== "INPUT") e.preventDefault(); }}>
            <div className="flex items-center rounded-md border border-border">
              <button type="button" onClick={() => patchText({ bold: !tv.bold })} className={cn("h-8 w-8 flex items-center justify-center rounded-l-md", tv.bold ? "bg-primary text-primary-foreground" : "hover:bg-accent")} aria-label="Gras"><Bold className="h-4 w-4" /></button>
              <button type="button" onClick={() => patchText({ italic: !tv.italic })} className={cn("h-8 w-8 flex items-center justify-center", tv.italic ? "bg-primary text-primary-foreground" : "hover:bg-accent")} aria-label="Italique"><Italic className="h-4 w-4" /></button>
              <button type="button" onClick={() => patchText({ underline: !tv.underline })} className={cn("h-8 w-8 flex items-center justify-center rounded-r-md", tv.underline ? "bg-primary text-primary-foreground" : "hover:bg-accent")} aria-label="Souligné"><Underline className="h-4 w-4" /></button>
            </div>
            <select
              value={tv.font}
              onChange={(e) => patchText({ font: e.target.value as FontKey })}
              className="h-8 rounded-md border border-border bg-background px-1.5 text-xs"
              style={{ fontFamily: FONT_STACKS[tv.font] }}
              aria-label="Police"
            >
              {(Object.keys(FONT_STACKS) as FontKey[]).map((f) => <option key={f} value={f} style={{ fontFamily: FONT_STACKS[f] }}>{FONT_LABELS[f]}</option>)}
            </select>
            <div className="flex items-center rounded-md border border-border">
              <button type="button" onClick={() => patchText({ size: Math.max(8, tv.size - 2) })} className="h-8 w-7 text-sm hover:bg-accent rounded-l-md" aria-label="Réduire le texte">−</button>
              <span className="min-w-[2rem] text-center text-xs tabular-nums">{tv.size}</span>
              <button type="button" onClick={() => patchText({ size: Math.min(96, tv.size + 2) })} className="h-8 w-7 text-sm hover:bg-accent rounded-r-md" aria-label="Agrandir le texte">+</button>
            </div>
            <div className="flex items-center gap-1.5">
              {COLORS.map((c) => (
                <button key={c.value} type="button" onClick={() => patchText({ color: c.value })} className={cn("h-6 w-6 rounded-full border-2", tv.color === c.value ? "border-foreground scale-110" : "border-transparent")} style={{ backgroundColor: c.value }} aria-label={c.name} />
              ))}
              <input type="color" value={tv.color} onChange={(e) => patchText({ color: e.target.value })} className="h-6 w-6 cursor-pointer rounded-full border border-border bg-transparent p-0" aria-label="Couleur personnalisée" />
            </div>
            {curText && (
              <div className="ml-auto flex items-center gap-0.5">
                <button type="button" onClick={duplicateText} className="h-8 w-8 flex items-center justify-center rounded-md hover:bg-accent" aria-label="Dupliquer"><Copy className="h-4 w-4" /></button>
                <button type="button" onClick={deleteSelectedText} className="h-8 w-8 flex items-center justify-center rounded-md text-destructive hover:bg-destructive/10" aria-label="Supprimer"><Trash2 className="h-4 w-4" /></button>
              </div>
            )}
          </div>
        )}
        {(tool === "pen" || tool === "highlight") && (
          <div className="flex items-center justify-between gap-3 px-1">
            <div className="flex items-center gap-1.5">
              {colorSwatches.map((c) => (
                <button
                  key={c.value}
                  onClick={() => setCurrentColor(c.value)}
                  className={cn(
                    "h-6 w-6 sm:h-7 sm:w-7 rounded-full border-2 transition-transform",
                    currentColor === c.value ? "border-foreground scale-110" : "border-transparent",
                  )}
                  style={{ backgroundColor: c.value }}
                  aria-label={c.name}
                />
              ))}
              <input type="color" value={currentColor} onChange={(e) => setCurrentColor(e.target.value)} className="h-7 w-7 cursor-pointer rounded-full border border-border bg-transparent p-0" aria-label="Couleur personnalisée" />
            </div>
            <div className="flex items-center gap-2 flex-1 min-w-[60px] max-w-[180px]">
              <span className="hidden sm:inline text-xs text-muted-foreground">Taille</span>
              <input type="range" min={1} max={20} value={size} onChange={(e) => setSize(parseInt(e.target.value, 10))} className="flex-1 accent-primary" />
            </div>
            <button
              type="button"
              onClick={() => setAllowFinger((v) => !v)}
              className={cn("flex h-8 shrink-0 items-center gap-1 rounded-full border px-2 text-[11px] font-medium", allowFinger ? "border-primary bg-primary/10 text-primary" : "border-border text-muted-foreground")}
              title={allowFinger ? "Le doigt dessine aussi" : "Stylet uniquement : le doigt défile et zoome"}
            >
              <Hand className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">{allowFinger ? "Doigt + stylet" : "Stylet seul"}</span>
            </button>
          </div>
        )}
        <div className="flex items-center justify-between gap-2 overflow-x-auto">
          <div className="flex items-center gap-1">
            <ToolBtn active={tool === "select"} onClick={() => { setTool("select"); setPendingImage(null); }} icon={<MousePointer2 className="h-4 w-4" />} label="Naviguer" />
            <ToolBtn active={tool === "pen"} onClick={() => setTool("pen")} icon={<Pencil className="h-4 w-4" />} label="Stylo" />
            <ToolBtn active={tool === "highlight"} onClick={() => setTool("highlight")} icon={<Highlighter className="h-4 w-4" />} label="Surligneur" />
            <ToolBtn active={tool === "eraser"} onClick={() => setTool("eraser")} icon={<Eraser className="h-4 w-4" />} label="Gomme" />
            <ToolBtn active={tool === "text"} onClick={() => setTool("text")} icon={<Type className="h-4 w-4" />} label="Texte" />
            <ToolBtn active={tool === "image"} onClick={handlePickImage} icon={<ImageIcon className="h-4 w-4" />} label="Image" />
          </div>
          <div className="flex items-center shrink-0">
            <Button variant="ghost" size="icon" onClick={undoLast} disabled={undoStack.current.length === 0} className="h-9 w-9" title="Annuler">
              <Undo2 className="h-4 w-4" />
            </Button>
            <Button variant="ghost" size="icon" onClick={redoLast} disabled={redoStack.current.length === 0} className="h-9 w-9" title="Rétablir">
              <Redo2 className="h-4 w-4" />
            </Button>
          </div>
        </div>
      </div>

      {/* Pages panel */}
      <Sheet open={pagesPanel} onOpenChange={setPagesPanel}>
        <SheetContent side="right" className="w-[320px] sm:w-[380px] p-0 flex flex-col">
          <SheetHeader className="p-4 border-b">
            <SheetTitle>Pages ({pages.length})</SheetTitle>
          </SheetHeader>
          <div className="flex-1 overflow-y-auto p-3 space-y-2">
            {pages.map((pg, idx) => (
              <div key={pg.id} className="border rounded-lg p-2 flex items-center gap-2">
                <div className="text-sm font-medium w-6 text-center text-muted-foreground">{idx + 1}</div>
                <div className="flex-1 text-xs text-muted-foreground">
                  {pg.originalIndex < 0 ? <span className="text-primary">Page blanche</span> : <>Page d'origine {pg.originalIndex + 1}</>}
                  {pg.rotation !== 0 && <span className="ml-1">• {pg.rotation}°</span>}
                  {pg.annotations.length > 0 && <span className="ml-1">• {pg.annotations.length} annot.</span>}
                </div>
                <div className="flex items-center gap-0.5">
                  <Button variant="ghost" size="icon" className="h-7 w-7" onClick={() => addBlankPage(idx)} title="Insérer une page après">
                    <FilePlus className="h-3.5 w-3.5" />
                  </Button>
                  <Button variant="ghost" size="icon" className="h-7 w-7" disabled={idx === 0} onClick={() => movePage(idx, -1)} title="Monter">
                    <ArrowUp className="h-3.5 w-3.5" />
                  </Button>
                  <Button variant="ghost" size="icon" className="h-7 w-7" disabled={idx === pages.length - 1} onClick={() => movePage(idx, 1)} title="Descendre">
                    <ArrowDown className="h-3.5 w-3.5" />
                  </Button>
                  <Button variant="ghost" size="icon" className="h-7 w-7" onClick={() => rotatePage(pg.id)} title="Pivoter">
                    <RotateCw className="h-3.5 w-3.5" />
                  </Button>
                  <Button variant="ghost" size="icon" className="h-7 w-7 text-destructive" onClick={() => deletePage(pg.id)} title="Supprimer">
                    <Trash2 className="h-3.5 w-3.5" />
                  </Button>
                </div>
              </div>
            ))}
            <Button variant="outline" size="sm" onClick={() => addBlankPage()} className="w-full gap-1.5 mt-2">
              <FilePlus className="h-4 w-4" />
              Ajouter une page blanche
            </Button>
          </div>
        </SheetContent>
      </Sheet>

      {confirmClose && (
        <div className="absolute inset-0 z-50 flex items-end justify-center bg-black/50 p-3 sm:items-center" onPointerDown={(e) => e.stopPropagation()}>
          <div role="alertdialog" aria-modal="true" className="w-full max-w-sm rounded-2xl border bg-background p-4 shadow-2xl">
            <h2 className="text-base font-semibold">Modifications non enregistrées</h2>
            <p className="mt-1 text-sm text-muted-foreground">Que souhaitez-vous faire de vos modifications sur « {name} » ?</p>
            <div className="mt-4 flex flex-col gap-2">
              <Button onClick={() => { setConfirmClose(false); void handleSave(); }} disabled={saving} className="gap-2"><Save className="h-4 w-4" />Enregistrer</Button>
              <Button variant="secondary" onClick={() => { setConfirmClose(false); setSelectedText(null); setEditingText(null); setTool("select"); setMinimized(true); }} className="gap-2"><Minimize2 className="h-4 w-4" />Réduire et reprendre plus tard</Button>
              <Button variant="outline" onClick={() => setConfirmClose(false)}>Continuer l'édition</Button>
              <Button variant="ghost" onClick={discardAndClose} className="text-destructive hover:text-destructive">Abandonner les modifications</Button>
            </div>
          </div>
        </div>
      )}
    </div>
    {minimized && (
      <button
        type="button"
        onClick={() => setMinimized(false)}
        className="fixed right-3 flex h-12 max-w-[70vw] items-center gap-2 rounded-full bg-primary pl-3 pr-4 text-primary-foreground shadow-xl"
        style={{ bottom: "calc(env(safe-area-inset-bottom) + 5.5rem)", zIndex: 9999 }}
        aria-label="Reprendre l'édition du PDF"
      >
        <Maximize2 className="h-4 w-4 shrink-0" />
        <span className="truncate text-sm font-medium">{name}</span>
        {dirty && <span className="h-2 w-2 shrink-0 rounded-full bg-amber-300" />}
      </button>
    )}
    </>,
    document.body,
  );
}

function ToolBtn({ active, onClick, icon, label }: { active: boolean; onClick: () => void; icon: React.ReactNode; label: string }) {
  return (
    <button
      onClick={onClick}
      className={cn(
        "flex flex-col items-center gap-0.5 px-1.5 sm:px-2.5 py-1 rounded-md transition-colors min-w-[46px] sm:min-w-[52px]",
        active ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-accent",
      )}
    >
      {icon}
      <span className="text-[10px] font-medium leading-none">{label}</span>
    </button>
  );
}
