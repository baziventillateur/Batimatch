let activeClose: (() => void) | null = null;
let viewportClose: (() => void) | null = null;
export const HTML_FULLSCREEN_STATE = 'paceHtmlFullscreen';

/** Consume the temporary overlay visit, not a note visit. Shared pages use the same handler. */
export function consumeHtmlFullscreenPop(event: PopStateEvent) {
  if (viewportClose) { event.stopImmediatePropagation(); viewportClose(); return true; }
  if (!activeClose) return false;
  event.stopImmediatePropagation();
  activeClose();
  return true;
}

/** PDF layers share Notes' early overlay arbitration, before native note visits. */
export function registerPdfViewport(close: () => void, addVisit: boolean) {
  viewportClose = close;
  const token = `pdf-view-${Date.now()}-${Math.random()}`;
  const previous = history.state;
  if (addVisit) history.pushState({ ...previous, pacePdfViewport: token }, '', location.href);
  window.addEventListener('popstate', consumeHtmlFullscreenPop, true);
  return () => {
    if (viewportClose === close) viewportClose = null;
    window.removeEventListener('popstate', consumeHtmlFullscreenPop, true);
    if (addVisit && history.state?.pacePdfViewport === token) history.replaceState(previous, '', location.href);
  };
}

export function openHtmlFullscreen(close: () => void) {
  activeClose?.();
  activeClose = close;
  history.pushState({ ...history.state, [HTML_FULLSCREEN_STATE]: true }, '', location.href);
  window.addEventListener('popstate', consumeHtmlFullscreenPop, true);
  return () => {
    if (activeClose === close) activeClose = null;
    window.removeEventListener('popstate', consumeHtmlFullscreenPop, true);
  };
}