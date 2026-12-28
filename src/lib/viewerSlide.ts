/** Transition directionnelle ultra-courte de la visionneuse (transform + opacity uniquement). */
export type ViewerSlideDir = 'next' | 'prev' | 'older' | 'newer';
export const VIEWER_SLIDE_MS = 380;
export const VIEWER_SLIDE_EASING = 'cubic-bezier(0.22, 1, 0.36, 1)';
/** Élastique : s'étire au départ, ralentit en fin de course, dépasse très légèrement puis se pose. */
export const VIEWER_STRETCH = 0.05;
export const VIEWER_OVERSHOOT = 0.022;

/** Glissement élastique : entre en s'étirant dans le sens du mouvement, ralentit, rebondit un peu (~2 %), se pose. */
export function viewerSlideKeyframes(dir: ViewerSlideDir, width: number, height: number): Keyframe[] {
  const horizontal = dir === 'next' || dir === 'prev';
  const dist = Math.round(horizontal ? width : height);
  const sign = dir === 'next' || dir === 'older' ? 1 : -1;
  const t = (v: number) => (horizontal ? `translate3d(${Math.round(v)}px,0,0)` : `translate3d(0,${Math.round(v)}px,0)`);
  const sc = (k: number) => (horizontal ? `scale(${k},1)` : `scale(1,${k})`);
  const over = Math.round(dist * VIEWER_OVERSHOOT);
  return [
    { transform: t(sign * dist), offset: 0, easing: 'cubic-bezier(0.16, 1, 0.3, 1)' },
    { transform: `${t(-sign * over)} ${sc(0.992)}`, offset: 0.72, easing: 'cubic-bezier(0.45, 0, 0.35, 1)' },
    { transform: 'translate3d(0,0,0)', offset: 1 },
  ];
}

/** Indication discrète quand aucune note n'existe dans la direction demandée. */
export function viewerNoteEdgeHint(historyLength: number, dir: 'older' | 'newer'): 'none' | 'first' | 'last' {
  if (historyLength <= 1) return 'none';
  return dir === 'older' ? 'last' : 'first';
}

/** Couche sortante : s'étire légèrement puis quitte l'écran, en ralentissant. */
export function viewerSlideOutKeyframes(dir: ViewerSlideDir, width: number, height: number): Keyframe[] {
  const horizontal = dir === 'next' || dir === 'prev';
  const dist = Math.round(horizontal ? width : height);
  const sign = dir === 'next' || dir === 'older' ? -1 : 1;
  const to = horizontal ? `translate3d(${sign * dist}px,0,0)` : `translate3d(0,${sign * dist}px,0)`;
  const stretch = horizontal ? `scale(${1 + VIEWER_STRETCH},1)` : `scale(1,${1 + VIEWER_STRETCH})`;
  return [
    { transform: 'translate3d(0,0,0)', offset: 0, easing: 'cubic-bezier(0.3, 0, 0.2, 1)' },
    { transform: `${to} ${stretch}`, offset: 1 },
  ];
}

/* ---- Glisser interactif (doigt) ---- */
export type DragAxis = 'x' | 'y';
export const DRAG_SLOP_PX = 9;
/** Verrouille l'axe dominant après la tolérance ; null tant qu'elle n'est pas franchie. */
export function lockDragAxis(dx: number, dy: number, slop = DRAG_SLOP_PX): DragAxis | null {
  if (Math.hypot(dx, dy) < slop) return null;
  return Math.abs(dx) >= Math.abs(dy) ? 'x' : 'y';
}
/** Suivi amorti (×0,9) ; sans cible, élastique fort (×0,25, plafond 60 px). */
export function dragVisualOffset(raw: number, hasTarget: boolean): number {
  if (hasTarget) return raw * 0.9;
  return Math.sign(raw) * Math.min(60, Math.abs(raw) * 0.25);
}
/** Inverse de dragVisualOffset (reprise d'un geste pendant le retour). */
export function dragRawFromOffset(offset: number, hasTarget: boolean): number {
  return hasTarget ? offset / 0.9 : offset / 0.25;
}
export const DRAG_COMMIT_RATIO = 0.18;
export const DRAG_FLING_PX_MS = 0.35;
/** Valider si ≥18 % de la dimension ou lancer net dans ce sens ; sinon retour. */
export function dragReleaseDecision(offset: number, velocity: number, dim: number, hasTarget: boolean): 'commit' | 'cancel' {
  if (!hasTarget || offset === 0) return 'cancel';
  const s = Math.sign(offset);
  if (Math.abs(velocity) > DRAG_FLING_PX_MS) return Math.sign(velocity) === s ? 'commit' : 'cancel';
  return Math.abs(offset) >= dim * DRAG_COMMIT_RATIO ? 'commit' : 'cancel';
}
/** Durée proportionnelle à la distance restante : 240–340 ms (validation), 260–380 ms (retour avec rebond). */
export function dragSettleMs(remaining: number, dim: number, kind: 'commit' | 'cancel'): number {
  const r = dim > 0 ? Math.max(0, Math.min(1, Math.abs(remaining) / dim)) : 0;
  return Math.round(kind === 'commit' ? 240 + 100 * r : 260 + 120 * r);
}
/** Décélération marquée (validation du geste). */
export const easeOutQuint = (t: number) => 1 - Math.pow(1 - Math.max(0, Math.min(1, t)), 5);
/** Retour avec léger rebond (dépasse ~6 % puis se pose). */
export const easeOutBack = (t: number) => { const c1 = 1.2, c3 = c1 + 1, x = Math.max(0, Math.min(1, t)) - 1; return 1 + c3 * x * x * x + c1 * x * x; };
export const easeOutCubic = (t: number) => 1 - Math.pow(1 - Math.max(0, Math.min(1, t)), 3);

export const VIEWER_SWAP_WAIT_MS = 250;
/** Décision d'échange : prête → immédiat ; sinon attendre ≤250 ms puis doublure (miniature ou fond sombre). */
export function viewerSwapDecision(ready: boolean, elapsedMs: number): 'swap' | 'wait' | 'stand-in' {
  if (ready) return 'swap';
  return elapsedMs >= VIEWER_SWAP_WAIT_MS ? 'stand-in' : 'wait';
}

/** Jeton « dernier gagne » : seul le dernier changement demandé peut s'appliquer. */
export function createLatestWins() {
  let seq = 0;
  return { next: () => ++seq, isLatest: (token: number) => token === seq };
}

/** Images déjà décodées dans cette session (LRU borné, URL seule, aucune donnée gardée). */
const decoded = new Map<string, true>();
export const isViewerImageDecoded = (src: string) => !!src && decoded.has(src);
export function markViewerImageDecoded(src: string, cap = 80) {
  if (!src) return; decoded.delete(src); decoded.set(src, true);
  while (decoded.size > cap) decoded.delete(decoded.keys().next().value as string);
}
/** Préchargement hors DOM ; `abort` libère la requête. */
export function preloadViewerImage(src: string): { done: Promise<boolean>; abort: () => void } {
  if (!src || typeof Image === 'undefined') return { done: Promise.resolve(false), abort: () => {} };
  if (decoded.has(src)) return { done: Promise.resolve(true), abort: () => {} };
  const img = new Image(); img.decoding = 'async';
  let aborted = false;
  const done = new Promise<boolean>(resolve => {
    img.onload = () => {
      const ok = () => { if (!aborted) markViewerImageDecoded(src); resolve(!aborted); };
      if (typeof img.decode === 'function') img.decode().then(ok, ok); else ok();
    };
    img.onerror = () => resolve(false);
  });
  img.src = src;
  return { done, abort: () => { aborted = true; img.onload = img.onerror = null; img.src = ''; } };
}
