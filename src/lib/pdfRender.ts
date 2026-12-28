/**
 * Garde-fous de rendu pdf.js, repris de PaceApp : canevas plafonné et détection de page blanche.
 */
export const MAX_CANVAS_SIDE = 4096;
export const MAX_CANVAS_AREA = 16_000_000;

/**
 * Échelle de rendu plafonnée : jamais plus de `maxSide` px de côté ni
 * `maxArea` px de surface (au-delà, les navigateurs mobiles rendent un
 * canevas blanc sans erreur).
 */
export function cappedRenderScale(
  pageW: number,
  pageH: number,
  desiredScale: number,
  maxSide = MAX_CANVAS_SIDE,
  maxArea = MAX_CANVAS_AREA,
): number {
  const w = Math.max(pageW, 1);
  const h = Math.max(pageH, 1);
  let scale = desiredScale;
  scale = Math.min(scale, maxSide / w, maxSide / h);
  scale = Math.min(scale, Math.sqrt(maxArea / (w * h)));
  return Math.max(scale, 0.01);
}

/**
 * Page « blanche » : quasiment aucun pixel non blanc et opaque dans un
 * échantillon RGBA. Un pixel transparent compte comme vide.
 */
export function isBlankSample(
  rgba: ArrayLike<number>,
  { whiteLevel = 245, minInkRatio = 0.0005 }: { whiteLevel?: number; minInkRatio?: number } = {},
): boolean {
  const pixels = Math.floor(rgba.length / 4);
  if (pixels === 0) return true;
  let ink = 0;
  for (let i = 0; i < pixels * 4; i += 4) {
    if (rgba[i + 3] < 16) continue;
    if (rgba[i] < whiteLevel || rgba[i + 1] < whiteLevel || rgba[i + 2] < whiteLevel) ink++;
  }
  return ink / pixels < minInkRatio;
}

/** Libellé d'annexe : « Annexe - Pièce 2 (page 3/19) ». */
