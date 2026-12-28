import { lockDragAxis, type DragAxis } from "./viewerSlide";
/** Shared photo/PDF input engine. Adapters own centered-image or scroll-document coordinates. */
export type ViewerPoint = { x: number; y: number };
export type ViewerTransform = ViewerPoint & { scale: number };
export const clampViewerZoom = (value: number, min = 1, max = 6) => Math.max(min, Math.min(max, value));
export function anchoredViewerTransform(state: ViewerTransform, from: ViewerPoint, to: ViewerPoint, scale: number): ViewerTransform {
  const ratio = scale / state.scale;
  return { scale, x: to.x - (from.x - state.x) * ratio, y: to.y - (from.y - state.y) * ratio };
}
export function wheelViewerZoom(scale: number, delta: number, mode: number, min = 1, max = 6) {
  return clampViewerZoom(scale * Math.exp(-delta * (mode === 1 ? 16 : mode === 2 ? 100 : 1) * .0015), min, max);
}
type Options = {
  element: HTMLElement;
  read: () => ViewerTransform;
  write: (value: ViewerTransform) => void;
  origin: () => ViewerPoint;
  constrain: (value: ViewerTransform) => ViewerTransform;
  min?: number; max?: number; doubleZoom?: number;
  pan: () => 'always' | 'zoom' | 'two';
  wheelWithoutCtrl?: boolean;
  onStart?: () => void;
  onPinch?: () => void;
  onEnd?: () => void;
  onTap?: () => void;
  onDoubleTap?: () => void;
  onSwipe?: (direction: 'left' | 'right') => void;
  /** Vertical swipe: 'up' = finger moved up. Return false when unhandled. */
  onVerticalSwipe?: (direction: 'up' | 'down') => void;
  /** Glisser interactif à un doigt, image non zoomée : l'axe se verrouille après la tolérance. */
  onDrag?: {
    start: (axis: DragAxis) => boolean;
    move: (axis: DragAxis, raw: number) => void;
    end: (axis: DragAxis, raw: number, velocityPxMs: number) => void;
    cancel: () => void;
  };
};

/** Pure swipe classification: ≥60 px, dominant axis ≥1.5× the other, <700 ms. */
export function classifyViewerSwipe(dx: number, dy: number, ms: number): 'left' | 'right' | 'up' | 'down' | null {
  if (ms >= 700) return null;
  if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.5) return dx < 0 ? 'left' : 'right';
  if (Math.abs(dy) >= 60 && Math.abs(dy) >= Math.abs(dx) * 1.5) return dy < 0 ? 'up' : 'down';
  return null;
}

export function bindViewerGestures(o: Options) {
  const el = o.element, min = o.min ?? 1, max = o.max ?? 6;
  let frame = 0, inertia = 0, timer: ReturnType<typeof setTimeout> | undefined;
  let pending: ViewerTransform | undefined;
  let last: ViewerPoint | undefined, center: ViewerPoint | undefined, distance = 0;
  let moved = false, pinched = false, mouse = false, active = false, at = 0;
  let velocity = { x: 0, y: 0 }, tap: (ViewerPoint & { time: number }) | undefined;
  let swipeStart: (ViewerPoint & {time:number}) | undefined;
  let multiTouch = false;
  let dragOn = false, dragAxis: DragAxis | null = null, dragV = 0, dragPrev = { d: 0, t: 0 };
  const dragCancel = () => { if (dragAxis) o.onDrag?.cancel(); dragAxis = null; dragOn = false; };
  const point = (x: number, y: number) => { const origin = o.origin(); return { x: x - origin.x, y: y - origin.y }; };
  const read = () => pending ?? o.read();
  const flush = () => { frame = 0; if (pending) { o.write(o.constrain(pending)); pending = undefined; } };
  const write = (value: ViewerTransform) => { pending = o.constrain(value); if (!frame) frame = requestAnimationFrame(flush); };
  const stop = () => { if (inertia) cancelAnimationFrame(inertia); inertia = 0; };
  const start = () => { stop(); if (timer) clearTimeout(timer); o.onStart?.(); };
  const end = () => { if (frame) { cancelAnimationFrame(frame); flush(); } o.onEnd?.(); };
  const block = (e: Event) => { if (e.cancelable) e.preventDefault(); e.stopPropagation(); };
  const canPan = () => o.pan() === 'always' || (o.pan() === 'zoom' && read().scale > 1.001);
  const glide = () => {
    stop();
    if (Math.hypot(velocity.x, velocity.y) < 18 || matchMedia('(prefers-reduced-motion: reduce)').matches) { end(); return; }
    let previous = performance.now(), started = previous;
    const step = (now: number) => {
      const dt = Math.min(.032, (now - previous) / 1000); previous = now;
      const state = read(), candidate = { ...state, x: state.x + velocity.x * dt, y: state.y + velocity.y * dt };
      const bounded = o.constrain(candidate);
      if (bounded.x !== candidate.x) velocity.x = 0;
      if (bounded.y !== candidate.y) velocity.y = 0;
      velocity.x *= Math.pow(.02, dt / 2); velocity.y *= Math.pow(.02, dt / 2);
      o.write(bounded);
      if (now - started < 2000 && Math.hypot(velocity.x, velocity.y) > 4) inertia = requestAnimationFrame(step);
      else { inertia = 0; end(); }
    };
    inertia = requestAnimationFrame(step);
  };
  const double = (x: number, y: number) => {
    start(); o.onDoubleTap?.(); const state = read(), p = point(x, y);
    write(anchoredViewerTransform(state, p, p, state.scale < 1.75 ? (o.doubleZoom ?? 2.5) : 1)); end();
  };
  const onStart = (e: TouchEvent) => {
    if (!el.contains(e.target as Node)) return;
    start(); active = true; moved = false; velocity = { x: 0, y: 0 }; at = performance.now();
    if (e.touches.length === 1) { const t = e.touches[0]; swipeStart = {x:t.clientX,y:t.clientY,time:at}; multiTouch = false; dragAxis = null; dragOn = !!o.onDrag && read().scale <= 1.001; dragV = 0; dragPrev = { d: 0, t: at }; }
    if (e.touches.length >= 2) {
      dragCancel();
      o.onPinch?.();
      block(e); pinched = true; moved = true; multiTouch = true;
      const a = e.touches[0], b = e.touches[1];
      distance = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
      center = point((a.clientX + b.clientX) / 2, (a.clientY + b.clientY) / 2); last = undefined;
    } else { pinched = false; const t = e.touches[0]; last = { x: t.clientX, y: t.clientY }; if (canPan()) block(e); }
  };
  const onMove = (e: TouchEvent) => {
    if (!active) return;
    if (e.touches.length >= 2) {
      dragCancel();
      o.onPinch?.();
      block(e); moved = true; pinched = true; multiTouch = true;
      const a = e.touches[0], b = e.touches[1], d = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
      const nextCenter = point((a.clientX + b.clientX) / 2, (a.clientY + b.clientY) / 2), state = read();
      if (distance > 0 && center) write(anchoredViewerTransform(state, center, nextCenter, clampViewerZoom(state.scale * d / distance, min, max)));
      distance = d; center = nextCenter; last = undefined;
    } else if (e.touches.length === 1) {
      const t = e.touches[0], next = { x: t.clientX, y: t.clientY }, now = performance.now();
      if (dragOn && swipeStart && !multiTouch) {
        const dx = t.clientX - swipeStart.x, dy = t.clientY - swipeStart.y;
        if (!dragAxis) { const ax = lockDragAxis(dx, dy); if (ax) { if (o.onDrag!.start(ax)) { dragAxis = ax; dragPrev = { d: 0, t: now }; } else dragOn = false; } }
        if (dragAxis) {
          block(e); moved = true;
          const d = dragAxis === 'x' ? dx : dy, v = (d - dragPrev.d) / Math.max(1, now - dragPrev.t);
          dragV = dragV * 0.3 + v * 0.7; dragPrev = { d, t: now };
          o.onDrag!.move(dragAxis, d); last = next; at = now; return;
        }
      }
      if (last) {
        const dx = next.x - last.x, dy = next.y - last.y;
        if (Math.hypot(dx, dy) > 2) moved = true;
        if (canPan() && !pinched) { block(e); const state = read(); write({ ...state, x: state.x + dx, y: state.y + dy });
          const dt = Math.max(1, now - at); velocity = { x: dx / dt * 1000, y: dy / dt * 1000 }; }
      }
      last = next; at = now; distance = 0; center = undefined;
      if (pinched) { pinched = false; moved = true; }
    }
  };
  const onEnd = (e: TouchEvent) => {
    if (!active) return;
    if (e.touches.length) { distance = 0; center = undefined; last = undefined; return; }
    active = false;
    const released = e.changedTouches[0];
    if (dragAxis) {
      const axis = dragAxis; dragAxis = null; dragOn = false; block(e);
      if (e.type === 'touchcancel' || !released || !swipeStart) o.onDrag!.cancel();
      else {
        const d = axis === 'x' ? released.clientX - swipeStart.x : released.clientY - swipeStart.y;
        o.onDrag!.end(axis, d, performance.now() - dragPrev.t > 80 ? 0 : dragV);
      }
      swipeStart = undefined; last = undefined; velocity = { x: 0, y: 0 }; end(); return;
    }
    if ((o.onSwipe || o.onVerticalSwipe) && swipeStart && released && !multiTouch && !pinched && read().scale <= 1.001 && e.type !== 'touchcancel') {
      const kind = classifyViewerSwipe(released.clientX-swipeStart.x, released.clientY-swipeStart.y, performance.now()-swipeStart.time);
      const h = (kind === 'left' || kind === 'right') && o.onSwipe, v = (kind === 'up' || kind === 'down') && o.onVerticalSwipe;
      if (h || v) {
        block(e); velocity = {x:0,y:0}; swipeStart = undefined; last = undefined;
        if (h) o.onSwipe!(kind as 'left'|'right'); else o.onVerticalSwipe!(kind as 'up'|'down');
        end(); return;
      }
    }
    swipeStart = undefined;
    if (!moved && e.type !== 'touchcancel' && o.pan() !== 'two') {
      const t = e.changedTouches[0], now = Date.now();
      if (tap && now - tap.time < 320 && Math.hypot(t.clientX - tap.x, t.clientY - tap.y) < 36) { block(e); double(t.clientX, t.clientY); tap = undefined; }
      else { tap = { x: t.clientX, y: t.clientY, time: now }; o.onTap?.(); end(); }
    } else { if (performance.now() - at > 120) velocity = { x: 0, y: 0 }; if (canPan() && e.type !== 'touchcancel') glide(); else end(); }
    last = undefined;
  };
  const onWheel = (e: WheelEvent) => {
    if (!e.ctrlKey && !e.metaKey && !o.wheelWithoutCtrl) return;
    block(e); start(); const state = read(), p = point(e.clientX, e.clientY);
    write(anchoredViewerTransform(state, p, p, wheelViewerZoom(state.scale, e.deltaY, e.deltaMode, min, max)));
    timer = setTimeout(end, 160);
  };
  const onMouseDown = (e: MouseEvent) => {
    if (e.button !== 0 || !canPan() || (e.target as HTMLElement).closest('button,input,textarea')) return;
    block(e); start(); mouse = true; moved = false; last = { x: e.clientX, y: e.clientY }; at = performance.now(); velocity = { x: 0, y: 0 };
  };
  const onMouseMove = (e: MouseEvent) => {
    if (!mouse || !last) return;
    block(e); const dx = e.clientX - last.x, dy = e.clientY - last.y, now = performance.now();
    moved ||= Math.hypot(dx, dy) > 2; const state = read(); write({ ...state, x: state.x + dx, y: state.y + dy });
    velocity = { x: dx / Math.max(1, now - at) * 1000, y: dy / Math.max(1, now - at) * 1000 }; last = { x: e.clientX, y: e.clientY }; at = now;
  };
  const onMouseUp = () => { if (!mouse) return; mouse = false; if (!moved) o.onTap?.(); if (performance.now() - at > 120) velocity = { x: 0, y: 0 }; glide(); };
  const onDouble = (e: MouseEvent) => { if (o.pan() === 'two') return; block(e); double(e.clientX, e.clientY); };
  const onGesture = (e: Event) => block(e);
  el.addEventListener('touchstart', onStart, { passive: false, capture: true });
  el.addEventListener('touchmove', onMove, { passive: false, capture: true });
  el.addEventListener('touchend', onEnd, { passive: false, capture: true });
  el.addEventListener('touchcancel', onEnd, { passive: false, capture: true });
  el.addEventListener('wheel', onWheel, { passive: false });
  el.addEventListener('mousedown', onMouseDown); window.addEventListener('mousemove', onMouseMove); window.addEventListener('mouseup', onMouseUp);
  el.addEventListener('dblclick', onDouble); el.addEventListener('gesturestart', onGesture, { passive: false }); el.addEventListener('gesturechange', onGesture, { passive: false });
  return () => {
    stop(); if (frame) cancelAnimationFrame(frame); if (timer) clearTimeout(timer);
    el.removeEventListener('touchstart', onStart, true); el.removeEventListener('touchmove', onMove, true); el.removeEventListener('touchend', onEnd, true); el.removeEventListener('touchcancel', onEnd, true);
    el.removeEventListener('wheel', onWheel); el.removeEventListener('mousedown', onMouseDown); window.removeEventListener('mousemove', onMouseMove); window.removeEventListener('mouseup', onMouseUp);
    el.removeEventListener('dblclick', onDouble); el.removeEventListener('gesturestart', onGesture); el.removeEventListener('gesturechange', onGesture);
  };
}