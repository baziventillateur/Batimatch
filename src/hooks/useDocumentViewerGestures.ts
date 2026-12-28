import { useCallback, useEffect, useRef, useState } from 'react';
import { anchoredViewerTransform, bindViewerGestures, clampViewerZoom, type ViewerTransform } from '../lib/viewerGestures';

/**
 * A scroll document adapter: CSS-only zoom during input, resolution updates after settling.
 * minZoom < 1 autorise le dézoom (pages plus petites que l'écran, centrées) ;
 * overviewBelow > 0 bascule en vue d'ensemble : la grille React porte la taille,
 * le geste ne fait que la mettre à l'échelle jusqu'à la fin du pincement.
 */
export function useDocumentViewerGestures(enabled: boolean, drawing = false, cancelDrawing?: () => void, minZoom = 1, overviewBelow = 0) {
  const viewport = useRef<HTMLDivElement>(null), content = useRef<HTMLDivElement>(null);
  const state = useRef<ViewerTransform>({ scale: 1, x: 0, y: 0 });
  const zoomLabel = useRef<HTMLSpanElement>(null);
  const [zoom, setZoom] = useState(1), [resolution, setResolution] = useState(1);
  const cancelRef = useRef(cancelDrawing); cancelRef.current = cancelDrawing;
  const drawRef = useRef(drawing); drawRef.current = drawing;
  // Dernière échelle stabilisée : pilote le mode d'affichage pendant les gestes.
  const committed = useRef(1);
  const overviewMode = (scale: number) => overviewBelow > 0 && scale <= overviewBelow + 1e-9;
  const constrain = useCallback((value: ViewerTransform) => {
    const el = viewport.current, doc = content.current;
    if (!el || !doc) return value;
    const ratio = overviewMode(committed.current) ? value.scale / committed.current : value.scale;
    const w = doc.offsetWidth * ratio, h = doc.offsetHeight * ratio;
    return { scale: value.scale,
      x: w > el.clientWidth ? Math.max(-(w - el.clientWidth), Math.min(0, value.x)) : 0,
      y: h > el.clientHeight ? Math.max(-(h - el.clientHeight), Math.min(0, value.y)) : 0 };
  }, []);
  const write = useCallback((value: ViewerTransform) => {
    const el = viewport.current, doc = content.current, spacer = doc?.parentElement;
    if (!el || !doc || !spacer) return;
    const next = constrain(value); state.current = next;
    if (overviewMode(committed.current)) {
      const ratio = next.scale / committed.current;
      doc.style.transformOrigin = 'top center';
      doc.style.transform = Math.abs(ratio - 1) < 1e-3 ? 'none' : `scale(${ratio})`;
      spacer.style.width = `${doc.offsetWidth * ratio}px`;
      spacer.style.height = `${doc.offsetHeight * ratio}px`;
      spacer.style.margin = '0 auto';
    } else {
      doc.style.transformOrigin = '';
      doc.style.transform = `scale(${next.scale})`;
      spacer.style.width = `${doc.offsetWidth * next.scale}px`;
      spacer.style.height = `${doc.offsetHeight * next.scale}px`;
      // Sous 100 %, les pages plus étroites que l'écran restent centrées.
      spacer.style.margin = doc.offsetWidth * next.scale < el.clientWidth ? '0 auto' : '';
    }
    el.scrollLeft = -next.x; el.scrollTop = -next.y;
    el.style.touchAction = drawRef.current || next.scale > 1.001 ? 'none' : 'pan-y';
    // Gesture frames never rerender React or canvases; only transform and percentage text change.
    if (zoomLabel.current) zoomLabel.current.textContent = `${Math.round(next.scale * 100)}%`;
  }, [constrain]);
  const read = useCallback(() => {
    const el = viewport.current;
    return { scale: state.current.scale, x: -(el?.scrollLeft ?? 0), y: -(el?.scrollTop ?? 0) };
  }, []);
  const zoomTo = useCallback((scale: number) => {
    const el = viewport.current; if (!el) return;
    const p = { x: el.clientWidth / 2, y: el.clientHeight / 2 }, next = clampViewerZoom(scale, minZoom);
    committed.current = next;
    write(anchoredViewerTransform(read(), p, p, next)); setZoom(next); setResolution(next);
  }, [write, read, minZoom]);
  const fit = useCallback(() => { zoomTo(1); }, [zoomTo]);
  useEffect(() => {
    const el = viewport.current, doc = content.current; if (!enabled || !el || !doc) return;
    doc.style.width = `${el.clientWidth}px`;
    write(read());
    const unbind = bindViewerGestures({ element: el, read, write, constrain,
      origin: () => { const rect = el.getBoundingClientRect(); return { x: rect.left, y: rect.top }; },
      min: minZoom,
      pan: () => drawRef.current ? 'two' : 'zoom',
      onPinch: () => cancelRef.current?.(),
      onEnd: () => { committed.current = state.current.scale; setZoom(state.current.scale); setResolution(state.current.scale); } });
    const observer = new ResizeObserver(() => { doc.style.width = `${el.clientWidth}px`; write(read()); }); observer.observe(doc); observer.observe(el);
    return () => { unbind(); observer.disconnect(); };
  }, [enabled, write, read, constrain, minZoom]);
  // Après une échelle stabilisée (boutons, fin de pincement), la mise en page React a pu
  // changer de mode : réécrit la transformation sur la nouvelle géométrie.
  useEffect(() => { if (enabled) write(read()); }, [enabled, zoom, write, read]);
  useEffect(() => { const el = viewport.current; if (el) el.style.touchAction = drawing || zoom > 1.001 ? 'none' : 'pan-y'; }, [drawing, zoom]);
  return { viewport, content, zoom, zoomLabel, resolution, zoomTo, fit };
}
