import { appConfig } from '../config/appConfig';
import type { AppConfig } from '../config/appConfig';
import type { Meal } from '../domain/meal';
import {
  canvasToPngBlob,
  computeExportDpr,
  drawComposedPhotoToCanvas,
  loadComposedPhotoImage,
  loadHtmlImage,
  SERIF_FONT_STACK,
} from './canvasUtils';
import {
  clampPolaroidPhotoIndex,
  computePolaroidFrameLayout,
  formatPolaroidEditorialMeta,
  formatPolaroidTitleRuns,
  POLAROID_MOUNT_LAYOUT,
  selectPolaroidTitleTypography,
} from './polaroidLogic';
import type { PolaroidBackdropMode, PolaroidOptions, PolaroidTitleRun } from './polaroidLogic';
import { normalizeRotation } from '../photoLayout';
import type { RenderedImageResult } from './renderMonthlyReceipt';

export type PolaroidTheme = {
  paperFallbackBg: string;
  outerBorder: string;
  inkPrimary: string;
  inkInterpunct: string;
  badgeBg: string;
  brandInk: string;
  serialInk: string;
};

export const DEFAULT_POLAROID_THEME: PolaroidTheme = {
  paperFallbackBg: '#F4F1EA',
  outerBorder: 'rgba(32, 33, 31, 0.15)',
  inkPrimary: '#2B2723',
  inkInterpunct: '#9E9990',
  badgeBg: '#3E3A35',
  brandInk: '#6C675F',
  serialInk: '#5A554F',
};

export const POLAROID_LAYOUT = {
  width: 420,
  height: 512,       // Polaroid 600 classic (3x = 1260 x 1536; bottom area = 116px)
  borderSide: 24,
  photoSize: 372,    // 420 - 24 * 2 (x: 24..396, y: 24..396)
  leftColWidth: 266,
  blockCenterY: 456, // Centered in bottom white area y = 396..512
  rowGapSingle: 9,
  rowGapDouble: 7,
  badgeHeight: 20,
  badgePadX: 7,
  badgeRadius: 1.5,
  brandGap: 8,
  interpunctSidePad: 2,
} as const;

const PAPER_TEXTURE_URL = '/polaroid-paper.jpg';
const PAPER_ASSET_CACHE = 'zheyican-assets-v1';
const NOTO_SERIF_LINK_ID = 'zheyican-noto-serif-sc';
const NOTO_SERIF_CSS_URL = 'https://fonts.googleapis.com/css2?family=Noto+Serif+SC:wght@400;500;600&display=swap';

function ensureSerifStylesheetInjected(): void {
  if (typeof document === 'undefined' || !document.head) return;
  const existing = document.getElementById(NOTO_SERIF_LINK_ID) as HTMLLinkElement | null;
  if (existing) {
    if (existing.href !== NOTO_SERIF_CSS_URL) existing.href = NOTO_SERIF_CSS_URL;
    return;
  }
  const link = document.createElement('link');
  link.id = NOTO_SERIF_LINK_ID;
  link.rel = 'stylesheet';
  link.href = NOTO_SERIF_CSS_URL;
  document.head.appendChild(link);
}

async function waitForSerifFontReady(fullChineseText: string, timeoutMs = 800): Promise<void> {
  if (typeof document === 'undefined') return;
  ensureSerifStylesheetInjected();
  if (!('fonts' in document) || !document.fonts?.load) return;
  try {
    const sample = fullChineseText.trim() || '这一餐';
    await Promise.race([
      Promise.all([
        document.fonts.load('600 28px "Noto Serif SC"', sample),
        document.fonts.load('500 21px "Noto Serif SC"', sample),
        document.fonts.load('400 12px "Noto Serif SC"', sample),
      ]).then(() => undefined),
      new Promise<void>((resolve) => setTimeout(resolve, timeoutMs)),
    ]);
  } catch {
    // Offline or blocked font load falls back immediately to system Songti SC / STSong.
  }
}

let cachedPaperImage: HTMLImageElement | null = null;
let paperLoadPromise: Promise<HTMLImageElement | null> | null = null;

/**
 * Loads the real embossed cotton paper texture (/polaroid-paper.jpg) with Cache API
 * offline persistence (separate from SW shell cache) and in-memory reuse.
 */
async function loadRealPaperTexture(): Promise<HTMLImageElement | null> {
  if (cachedPaperImage) return cachedPaperImage;
  if (paperLoadPromise) return paperLoadPromise;

  paperLoadPromise = (async () => {
    let blobUrl: string | null = null;
    try {
      if (typeof caches !== 'undefined' && typeof fetch !== 'undefined') {
        const cache = await caches.open(PAPER_ASSET_CACHE);
        let response = await cache.match(PAPER_TEXTURE_URL);
        if (!response) {
          const fetched = await fetch(PAPER_TEXTURE_URL);
          if (fetched.ok) {
            await cache.put(PAPER_TEXTURE_URL, fetched.clone());
            response = fetched;
          }
        }
        if (response) {
          const blob = await response.blob();
          blobUrl = URL.createObjectURL(blob);
          const img = await loadHtmlImage(blobUrl);
          if (img) {
            cachedPaperImage = img;
            return img;
          }
        }
      }
    } catch {
      // Fall through to direct image load.
    } finally {
      if (blobUrl) URL.revokeObjectURL(blobUrl);
    }

    const direct = await loadHtmlImage(PAPER_TEXTURE_URL);
    if (direct) cachedPaperImage = direct;
    return direct;
  })();

  const result = await paperLoadPromise;
  if (!result) paperLoadPromise = null;
  return result;
}

function drawCoverImage(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  targetX: number,
  targetY: number,
  targetWidth: number,
  targetHeight: number,
): void {
  const srcW = img.naturalWidth || img.width || targetWidth;
  const srcH = img.naturalHeight || img.height || targetHeight;
  const srcRatio = srcW / srcH;
  const targetRatio = targetWidth / targetHeight;

  let drawW = targetWidth;
  let drawH = targetHeight;
  let drawX = targetX;
  let drawY = targetY;

  if (srcRatio > targetRatio) {
    drawH = targetHeight;
    drawW = targetHeight * srcRatio;
    drawX = targetX + (targetWidth - drawW) / 2;
  } else {
    drawW = targetWidth;
    drawH = targetWidth / srcRatio;
    drawY = targetY + (targetHeight - drawH) / 2;
  }

  ctx.save();
  ctx.beginPath();
  ctx.rect(targetX, targetY, targetWidth, targetHeight);
  ctx.clip();
  ctx.drawImage(img, drawX, drawY, drawW, drawH);
  ctx.restore();
}

function measureSpacedTextWidth(ctx: CanvasRenderingContext2D, text: string, letterSpacing: number): number {
  const chars = Array.from(text);
  if (!chars.length) return 0;
  return chars.reduce((sum, ch) => sum + ctx.measureText(ch).width, 0)
    + letterSpacing * Math.max(0, chars.length - 1);
}

function drawSpacedText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  letterSpacing: number,
  align: 'left' | 'right' | 'center' = 'left',
): number {
  const chars = Array.from(text);
  if (!chars.length) return 0;
  const totalWidth = measureSpacedTextWidth(ctx, text, letterSpacing);
  let cursorX = align === 'right'
    ? x - totalWidth
    : align === 'center'
      ? x - totalWidth / 2
      : x;

  ctx.textAlign = 'left';
  for (let i = 0; i < chars.length; i += 1) {
    ctx.fillText(chars[i], cursorX, y);
    cursorX += ctx.measureText(chars[i]).width + letterSpacing;
  }
  return totalWidth;
}

function drawRoundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

type StyledGlyph = {
  ch: string;
  muted: boolean;
  sidePad: number;
};

const LEADING_FORBIDDEN_RE = /^[·,，。！？；：、）】》」”\s]$/;

function measureGlyphLineWidth(ctx: CanvasRenderingContext2D, glyphs: StyledGlyph[], letterSpacing: number): number {
  if (!glyphs.length) return 0;
  let total = 0;
  for (let i = 0; i < glyphs.length; i += 1) {
    total += ctx.measureText(glyphs[i].ch).width + glyphs[i].sidePad * 2;
    if (i < glyphs.length - 1 && glyphs[i].sidePad === 0 && glyphs[i + 1].sidePad === 0) {
      total += letterSpacing;
    }
  }
  return total;
}

function trimEdgeInterpuncts(glyphs: StyledGlyph[]): StyledGlyph[] {
  let start = 0;
  let end = glyphs.length;
  while (start < end && (glyphs[start].ch === ' ' || glyphs[start].ch === '·')) start += 1;
  while (end > start && (glyphs[end - 1].ch === ' ' || glyphs[end - 1].ch === '·')) end -= 1;
  return glyphs.slice(start, end);
}

function wrapStyledTitleLines(
  ctx: CanvasRenderingContext2D,
  runs: PolaroidTitleRun[],
  maxWidth: number,
  letterSpacing: number,
  interpunctSidePad: number,
): StyledGlyph[][] {
  const allGlyphs: StyledGlyph[] = [];
  for (const run of runs) {
    for (const ch of Array.from(run.text)) {
      if (ch === '\r' || ch === '\n') continue;
      const isInterpunct = Boolean(run.muted) && ch === '·';
      allGlyphs.push({
        ch,
        muted: Boolean(run.muted),
        sidePad: isInterpunct ? interpunctSidePad : 0,
      });
    }
  }
  if (!allGlyphs.length) return [];

  const line1: StyledGlyph[] = [];
  let idx = 0;
  while (idx < allGlyphs.length) {
    const candidate = [...line1, allGlyphs[idx]];
    if (line1.length > 0 && measureGlyphLineWidth(ctx, candidate, letterSpacing) > maxWidth) {
      break;
    }
    line1.push(allGlyphs[idx]);
    idx += 1;
  }

  if (idx >= allGlyphs.length) {
    return [trimEdgeInterpuncts(line1)];
  }

  let rest = allGlyphs.slice(idx);
  while (rest.length > 0 && (rest[0].ch === ' ' || rest[0].ch === '·')) {
    rest = rest.slice(1);
  }
  if (rest.length > 0 && LEADING_FORBIDDEN_RE.test(rest[0].ch) && line1.length > 2) {
    const pulled = line1.pop()!;
    rest = [pulled, ...rest];
  }

  let finalLine1 = trimEdgeInterpuncts(line1);
  const line2: StyledGlyph[] = [];
  let overflowed = false;
  for (let i = 0; i < rest.length; i += 1) {
    const candidate = [...line2, rest[i]];
    if (line2.length > 0 && measureGlyphLineWidth(ctx, candidate, letterSpacing) > maxWidth) {
      overflowed = true;
      break;
    }
    line2.push(rest[i]);
  }

  let finalLine2 = trimEdgeInterpuncts(line2);
  if (overflowed) {
    const ellipsis: StyledGlyph = { ch: '…', muted: false, sidePad: 0 };
    while (
      finalLine2.length > 1
      && measureGlyphLineWidth(ctx, [...finalLine2, ellipsis], letterSpacing) > maxWidth
    ) {
      finalLine2.pop();
    }
    finalLine2 = [...trimEdgeInterpuncts(finalLine2), ellipsis];
  } else {
    const visibleLine2Count = finalLine2.filter((item) => item.ch.trim().length > 0 && item.ch !== '·').length;
    if (visibleLine2Count === 1 && finalLine1.length >= 4) {
      const candidatePulled = finalLine1[finalLine1.length - 1];
      if (!LEADING_FORBIDDEN_RE.test(candidatePulled.ch)) {
        const nextLine2 = [candidatePulled, ...finalLine2];
        if (measureGlyphLineWidth(ctx, nextLine2, letterSpacing) <= maxWidth) {
          finalLine1 = trimEdgeInterpuncts(finalLine1.slice(0, -1));
          finalLine2 = nextLine2;
        }
      }
    }
  }

  return finalLine2.length > 0 ? [finalLine1, finalLine2] : [finalLine1];
}

function drawGlyphLine(
  ctx: CanvasRenderingContext2D,
  glyphs: StyledGlyph[],
  x: number,
  baselineY: number,
  letterSpacing: number,
  primaryColor: string,
  mutedColor: string,
): void {
  let cursorX = x;
  ctx.textAlign = 'left';
  for (let i = 0; i < glyphs.length; i += 1) {
    const g = glyphs[i];
    cursorX += g.sidePad;
    ctx.fillStyle = g.muted ? mutedColor : primaryColor;
    ctx.fillText(g.ch, cursorX, baselineY);
    cursorX += ctx.measureText(g.ch).width + g.sidePad;
    if (i < glyphs.length - 1 && g.sidePad === 0 && glyphs[i + 1].sidePad === 0) {
      cursorX += letterSpacing;
    }
  }
}

function measureVisualMetrics(ctx: CanvasRenderingContext2D, sample: string, fallbackFontSize: number) {
  ctx.textBaseline = 'alphabetic';
  const m = ctx.measureText(sample || '这一餐');
  const ascent = typeof m.actualBoundingBoxAscent === 'number' && m.actualBoundingBoxAscent > 0
    ? m.actualBoundingBoxAscent
    : fallbackFontSize * 0.82;
  const descent = typeof m.actualBoundingBoxDescent === 'number' && m.actualBoundingBoxDescent >= 0
    ? m.actualBoundingBoxDescent
    : fallbackFontSize * 0.16;
  return { ascent, descent, height: ascent + descent };
}

/**
 * Pure-JS separable 3-pass box blur with edge clamping (no ctx.filter dependency,
 * guarantees identical creamy bokeh on Desktop, iOS Safari, and WeChat WebView with zero edge halo).
 */
function applyBoxBlurPassHorizontal(
  src: Uint8ClampedArray,
  dst: Uint8ClampedArray,
  width: number,
  height: number,
  radius: number,
): void {
  const windowSize = radius * 2 + 1;
  for (let y = 0; y < height; y += 1) {
    const rowOffset = y * width * 4;
    let rSum = 0;
    let gSum = 0;
    let bSum = 0;

    for (let i = -radius; i <= radius; i += 1) {
      const cx = Math.min(width - 1, Math.max(0, i));
      const idx = rowOffset + cx * 4;
      rSum += src[idx];
      gSum += src[idx + 1];
      bSum += src[idx + 2];
    }

    for (let x = 0; x < width; x += 1) {
      const dstIdx = rowOffset + x * 4;
      dst[dstIdx] = Math.round(rSum / windowSize);
      dst[dstIdx + 1] = Math.round(gSum / windowSize);
      dst[dstIdx + 2] = Math.round(bSum / windowSize);
      dst[dstIdx + 3] = 255;

      const removeX = Math.min(width - 1, Math.max(0, x - radius));
      const addX = Math.min(width - 1, Math.max(0, x + radius + 1));
      const removeIdx = rowOffset + removeX * 4;
      const addIdx = rowOffset + addX * 4;
      rSum += src[addIdx] - src[removeIdx];
      gSum += src[addIdx + 1] - src[removeIdx + 1];
      bSum += src[addIdx + 2] - src[removeIdx + 2];
    }
  }
}

function applyBoxBlurPassVertical(
  src: Uint8ClampedArray,
  dst: Uint8ClampedArray,
  width: number,
  height: number,
  radius: number,
): void {
  const windowSize = radius * 2 + 1;
  for (let x = 0; x < width; x += 1) {
    let rSum = 0;
    let gSum = 0;
    let bSum = 0;

    for (let i = -radius; i <= radius; i += 1) {
      const cy = Math.min(height - 1, Math.max(0, i));
      const idx = (cy * width + x) * 4;
      rSum += src[idx];
      gSum += src[idx + 1];
      bSum += src[idx + 2];
    }

    for (let y = 0; y < height; y += 1) {
      const dstIdx = (y * width + x) * 4;
      dst[dstIdx] = Math.round(rSum / windowSize);
      dst[dstIdx + 1] = Math.round(gSum / windowSize);
      dst[dstIdx + 2] = Math.round(bSum / windowSize);
      dst[dstIdx + 3] = 255;

      const removeY = Math.min(height - 1, Math.max(0, y - radius));
      const addY = Math.min(height - 1, Math.max(0, y + radius + 1));
      const removeIdx = (removeY * width + x) * 4;
      const addIdx = (addY * width + x) * 4;
      rSum += src[addIdx] - src[removeIdx];
      gSum += src[addIdx + 1] - src[removeIdx + 1];
      bSum += src[addIdx + 2] - src[removeIdx + 2];
    }
  }
}

/**
 * Precomputed 256-level RGB LUT for authentic Polaroid 600 chemical development:
 * - Lifted charcoal shadows with subtle cool cyan-green cast (R:17, G:21, B:24)
 * - Softened creamy warm highlights (R:247, G:244, B:237)
 * - Neutral-warm midtones keeping food colors natural and appetizing
 */
const POLAROID_FILM_LUT = (() => {
  const r = new Uint8ClampedArray(256);
  const g = new Uint8ClampedArray(256);
  const b = new Uint8ClampedArray(256);
  for (let i = 0; i < 256; i += 1) {
    const x = i / 255;
    // Gentle contrast softening (~0.94 slope)
    const soft = Math.min(1, Math.max(0, 0.5 + (x - 0.5) * 0.94));
    const midLift = Math.sin(Math.PI * x);
    r[i] = Math.round(17 + soft * (247 - 17) + midLift * 2.5);
    g[i] = Math.round(21 + soft * (244 - 21) + midLift * 1.0);
    b[i] = Math.round(24 + soft * (237 - 24) - midLift * 1.0);
  }
  return { r, g, b };
})();

/**
 * Applies Polaroid 600 RGB LUT, slight desaturation (~0.92), subtle monochrome film grain (~3.5%),
 * and restrained corner optical vignette (<= 0.09) onto a photo canvas region (100% iOS Safari safe).
 */
function applyPolaroidFilmToRegion(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  dpr: number,
): void {
  const px = Math.round(x * dpr);
  const py = Math.round(y * dpr);
  const pw = Math.round(w * dpr);
  const ph = Math.round(h * dpr);
  if (pw <= 0 || ph <= 0) return;

  const imageData = ctx.getImageData(px, py, pw, ph);
  const data = imageData.data;
  const { r: rLut, g: gLut, b: bLut } = POLAROID_FILM_LUT;
  const sat = 0.92;
  // Deterministic lightweight monochrome grain (~3.5% opacity amplitude)
  let seed = 0x5f3759df;

  for (let i = 0; i < data.length; i += 4) {
    const lr = rLut[data[i]];
    const lg = gLut[data[i + 1]];
    const lb = bLut[data[i + 2]];

    const luma = 0.2126 * lr + 0.7152 * lg + 0.0722 * lb;
    // xorshift32 fast deterministic PRNG in [-1, 1]
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    const grain = (((seed >>> 0) / 0xffffffff) * 2 - 1) * 8.5;

    data[i] = Math.min(255, Math.max(0, Math.round(luma + (lr - luma) * sat + grain)));
    data[i + 1] = Math.min(255, Math.max(0, Math.round(luma + (lg - luma) * sat + grain)));
    data[i + 2] = Math.min(255, Math.max(0, Math.round(luma + (lb - luma) * sat + grain)));
  }
  ctx.putImageData(imageData, px, py);

  // Restrained optical lens vignette (corners <= 0.09, zero artificial scratches/light leaks)
  ctx.save();
  const cx = x + w / 2;
  const cy = y + h / 2;
  const innerR = Math.min(w, h) * 0.36;
  const outerR = Math.hypot(w / 2, h / 2) * 1.04;
  const vignette = ctx.createRadialGradient(cx, cy, innerR, cx, cy, outerR);
  vignette.addColorStop(0, 'rgba(22, 24, 22, 0)');
  vignette.addColorStop(0.68, 'rgba(22, 24, 22, 0.015)');
  vignette.addColorStop(1, 'rgba(22, 24, 22, 0.085)');
  ctx.fillStyle = vignette;
  ctx.fillRect(x, y, w, h);
  ctx.restore();
}

function drawBokehBackdrop(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement | null,
  rotationSteps: number,
  targetWidth: number,
  targetHeight: number,
  filmTexture: boolean,
): void {
  if (!img) {
    ctx.fillStyle = '#D8D4CC';
    ctx.fillRect(0, 0, targetWidth, targetHeight);
    return;
  }

  // Offscreen 3:4 canvas -> light-medium 3-pass separable box blur -> smooth high-quality upscale
  // Keeps soft recognizable silhouettes of plates/cups/table edges (1x equivalent ~12-14px Gaussian)
  const thumbW = 240;
  const thumbH = 320;
  const offscreen = document.createElement('canvas');
  offscreen.width = thumbW;
  offscreen.height = thumbH;
  const octx = offscreen.getContext('2d');
  if (!octx) {
    ctx.fillStyle = '#D8D4CC';
    ctx.fillRect(0, 0, targetWidth, targetHeight);
    return;
  }

  const rot = normalizeRotation(rotationSteps);
  const swapped = rot === 1 || rot === 3;
  const naturalW = img.naturalWidth || img.width || thumbW;
  const naturalH = img.naturalHeight || img.height || thumbH;
  const orientedW = swapped ? naturalH : naturalW;
  const orientedH = swapped ? naturalW : naturalH;

  // Cover 3:4 canvas and overscan by 1.10x to eliminate any edge bleed after blur
  const coverScale = Math.max(thumbW / orientedW, thumbH / orientedH) * 1.10;
  const drawW = naturalW * coverScale;
  const drawH = naturalH * coverScale;

  octx.save();
  octx.translate(thumbW / 2, thumbH / 2);
  if (rot !== 0) octx.rotate((rot * Math.PI) / 2);
  octx.drawImage(img, -drawW / 2, -drawH / 2, drawW, drawH);
  octx.restore();

  const imageData = octx.getImageData(0, 0, thumbW, thumbH);
  const src = imageData.data;
  const tmp = new Uint8ClampedArray(src.length);
  const radius = 7; // 3-pass r=7 on 240px width ~ equivalent to 12-14px Gaussian blur at 1x (36-42px at 3x)

  for (let pass = 0; pass < 3; pass += 1) {
    applyBoxBlurPassHorizontal(src, tmp, thumbW, thumbH, radius);
    applyBoxBlurPassVertical(tmp, src, thumbW, thumbH, radius);
  }

  const { r: rLut, g: gLut, b: bLut } = POLAROID_FILM_LUT;
  const sat = filmTexture ? 0.90 : 0.90;
  const lumScale = filmTexture ? 0.96 : 0.95;
  for (let i = 0; i < src.length; i += 4) {
    const r = filmTexture ? rLut[src[i]] : src[i];
    const g = filmTexture ? gLut[src[i + 1]] : src[i + 1];
    const b = filmTexture ? bLut[src[i + 2]] : src[i + 2];
    const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    src[i] = Math.min(255, Math.max(0, Math.round((luma + (r - luma) * sat) * lumScale)));
    src[i + 1] = Math.min(255, Math.max(0, Math.round((luma + (g - luma) * sat) * lumScale)));
    src[i + 2] = Math.min(255, Math.max(0, Math.round((luma + (b - luma) * sat) * lumScale)));
    src[i + 3] = 255;
  }
  octx.putImageData(imageData, 0, 0);

  ctx.save();
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(offscreen, 0, 0, targetWidth, targetHeight);
  // Light veil (0.07) so silhouettes stay airy while white polaroid pops cleanly via dual shadows
  ctx.fillStyle = 'rgba(0, 0, 0, 0.07)';
  ctx.fillRect(0, 0, targetWidth, targetHeight);
  ctx.restore();
}

function compositePolaroidOnBackdrop(
  cardCanvas: HTMLCanvasElement,
  backdrop: Exclude<PolaroidBackdropMode, 'pure'>,
  photoImg: HTMLImageElement | null,
  photoRotation: number,
  filmTexture: boolean,
): { canvas: HTMLCanvasElement; dpr: number } {
  const frame = computePolaroidFrameLayout(backdrop, POLAROID_LAYOUT.width, POLAROID_LAYOUT.height);
  const dpr = computeExportDpr(frame.canvasWidth, frame.canvasHeight);
  const outCanvas = document.createElement('canvas');
  outCanvas.width = Math.round(frame.canvasWidth * dpr);
  outCanvas.height = Math.round(frame.canvasHeight * dpr);
  const ctx = outCanvas.getContext('2d');
  if (!ctx) throw new Error('无法初始化 3:4 合成画布。');

  ctx.scale(dpr, dpr);

  if (backdrop === 'mount') {
    ctx.fillStyle = POLAROID_MOUNT_LAYOUT.mountBg;
    ctx.fillRect(0, 0, frame.canvasWidth, frame.canvasHeight);
  } else {
    drawBokehBackdrop(ctx, photoImg, photoRotation, frame.canvasWidth, frame.canvasHeight, filmTexture);
  }

  // Dual-layer soft drop shadows (3x reference: Ambient offsetY=48/blur=110, Contact offsetY=12/blur=28)
  const inset = 0.5;
  ctx.save();
  ctx.shadowColor = backdrop === 'mount' ? 'rgba(0, 0, 0, 0.08)' : 'rgba(0, 0, 0, 0.12)';
  ctx.shadowOffsetX = 0;
  ctx.shadowOffsetY = 48 / 3;
  ctx.shadowBlur = 110 / 3;
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(
    frame.cardX + inset,
    frame.cardY + inset,
    frame.cardWidth - inset * 2,
    frame.cardHeight - inset * 2,
  );
  ctx.restore();

  ctx.save();
  ctx.shadowColor = 'rgba(0, 0, 0, 0.10)';
  ctx.shadowOffsetX = 0;
  ctx.shadowOffsetY = 12 / 3;
  ctx.shadowBlur = 28 / 3;
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(
    frame.cardX + inset,
    frame.cardY + inset,
    frame.cardWidth - inset * 2,
    frame.cardHeight - inset * 2,
  );
  ctx.restore();

  // Draw crisp 3x Polaroid body cleanly over shadows
  ctx.save();
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(cardCanvas, frame.cardX, frame.cardY, frame.cardWidth, frame.cardHeight);
  ctx.restore();

  return { canvas: outCanvas, dpr };
}

export async function renderPolaroidToImage(
  meal: Meal,
  options: PolaroidOptions,
  config: AppConfig = appConfig,
  theme: PolaroidTheme = DEFAULT_POLAROID_THEME,
): Promise<RenderedImageResult> {
  if (typeof document === 'undefined') {
    throw new Error('当前环境不支持生成拍立得相纸。');
  }

  const {
    width,
    height,
    borderSide,
    photoSize,
    leftColWidth,
    blockCenterY,
    rowGapSingle,
    rowGapDouble,
    badgeHeight,
    badgePadX,
    badgeRadius,
    brandGap,
    interpunctSidePad,
  } = POLAROID_LAYOUT;

  const safeIndex = clampPolaroidPhotoIndex(meal, options.photoIndex);
  const photo = meal.photos[safeIndex] ?? null;
  const filmTexture = Boolean(options.filmTexture);
  const meta = formatPolaroidEditorialMeta(meal, false, config, options.serialNumber ?? 1);
  const formattedTitle = formatPolaroidTitleRuns(meta.foodTitle);
  const titleTypo = selectPolaroidTitleTypography(formattedTitle.displayText);

  const fullRenderChars = `${formattedTitle.displayText}${meta.mealTypeLabel}${meta.badgeText}${meta.brandSignature}${meta.serialLabel}`;
  const [img, paperImg] = await Promise.all([
    photo ? loadComposedPhotoImage(photo) : Promise.resolve(null),
    loadRealPaperTexture(),
    waitForSerifFontReady(fullRenderChars, 800),
  ]);

  const dpr = computeExportDpr(width, height);
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(width * dpr);
  canvas.height = Math.round(height * dpr);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('无法初始化绘制画布。');

  ctx.scale(dpr, dpr);

  // 1. Real embossed cotton paper texture (cover full 420x512, fallback to #F4F1EA)
  ctx.fillStyle = theme.paperFallbackBg;
  ctx.fillRect(0, 0, width, height);
  if (paperImg) {
    drawCoverImage(ctx, paperImg, 0, 0, width, height);
  }

  // Directional lit paperboard outer edges
  ctx.save();
  ctx.lineWidth = 1;
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.75)';
  ctx.beginPath();
  ctx.moveTo(0.5, height - 0.5);
  ctx.lineTo(0.5, 0.5);
  ctx.lineTo(width - 0.5, 0.5);
  ctx.stroke();

  ctx.strokeStyle = theme.outerBorder;
  ctx.beginPath();
  ctx.moveTo(width - 0.5, 0.5);
  ctx.lineTo(width - 0.5, height - 0.5);
  ctx.lineTo(0.5, height - 0.5);
  ctx.stroke();
  ctx.restore();

  // 2. Photo window (x=24, y=24, 372x372, clean photo + optional Polaroid 600 LUT + single top-left directional inner shadows)
  if (photo && img) {
    drawComposedPhotoToCanvas(
      ctx,
      img,
      photo,
      borderSide,
      borderSide,
      photoSize,
      photoSize,
      { warmFilm: false },
    );
    if (filmTexture) {
      applyPolaroidFilmToRegion(ctx, borderSide, borderSide, photoSize, photoSize, dpr);
    }
  } else {
    ctx.fillStyle = '#EAE7E0';
    ctx.fillRect(borderSide, borderSide, photoSize, photoSize);
  }

  const photoRight = borderSide + photoSize;
  const photoBottom = borderSide + photoSize;

  ctx.save();
  const topContact = ctx.createLinearGradient(0, borderSide, 0, borderSide + 2.5);
  topContact.addColorStop(0, 'rgba(20, 21, 19, 0.24)');
  topContact.addColorStop(1, 'rgba(20, 21, 19, 0)');
  ctx.fillStyle = topContact;
  ctx.fillRect(borderSide, borderSide, photoSize, 2.5);

  const leftContact = ctx.createLinearGradient(borderSide, 0, borderSide + 2, 0);
  leftContact.addColorStop(0, 'rgba(20, 21, 19, 0.18)');
  leftContact.addColorStop(1, 'rgba(20, 21, 19, 0)');
  ctx.fillStyle = leftContact;
  ctx.fillRect(borderSide, borderSide, 2, photoSize);

  const topSoft = ctx.createLinearGradient(0, borderSide, 0, borderSide + 12);
  topSoft.addColorStop(0, 'rgba(20, 21, 19, 0.13)');
  topSoft.addColorStop(1, 'rgba(20, 21, 19, 0)');
  ctx.fillStyle = topSoft;
  ctx.fillRect(borderSide, borderSide, photoSize, 12);

  const leftSoft = ctx.createLinearGradient(borderSide, 0, borderSide + 9, 0);
  leftSoft.addColorStop(0, 'rgba(20, 21, 19, 0.09)');
  leftSoft.addColorStop(1, 'rgba(20, 21, 19, 0)');
  ctx.fillStyle = leftSoft;
  ctx.fillRect(borderSide, borderSide, 9, photoSize);

  // Outer die-cut bevel: top/left dark lip, bottom/right lit white lip
  ctx.lineWidth = 1;
  ctx.strokeStyle = 'rgba(24, 25, 22, 0.20)';
  ctx.beginPath();
  ctx.moveTo(borderSide - 0.5, photoBottom + 0.5);
  ctx.lineTo(borderSide - 0.5, borderSide - 0.5);
  ctx.lineTo(photoRight + 0.5, borderSide - 0.5);
  ctx.stroke();

  ctx.strokeStyle = 'rgba(255, 255, 255, 0.88)';
  ctx.beginPath();
  ctx.moveTo(photoRight + 0.5, borderSide - 0.5);
  ctx.lineTo(photoRight + 0.5, photoBottom + 0.5);
  ctx.lineTo(borderSide - 0.5, photoBottom + 0.5);
  ctx.stroke();
  ctx.restore();

  // 3. Compact 2x2 Print Layout measured cleanly, then composited via offscreen inkCanvas (multiply 0.90)
  const contentLeft = borderSide;
  const contentRight = width - borderSide;

  const inkCanvas = document.createElement('canvas');
  inkCanvas.width = canvas.width;
  inkCanvas.height = canvas.height;
  const ictx = inkCanvas.getContext('2d');
  if (!ictx) throw new Error('无法初始化油墨画布。');
  ictx.scale(dpr, dpr);

  // Measure right meal type (28px, 600, +0.5px tracking)
  ictx.font = `600 28px ${SERIF_FONT_STACK}`;
  const mealTypeWidth = measureSpacedTextWidth(ictx, meta.mealTypeLabel, 0.5);
  const mealTypeMetrics = measureVisualMetrics(ictx, meta.mealTypeLabel, 28);
  const rightColCenterX = contentRight - mealTypeWidth / 2;

  // Measure left dish title (500, 0px CJK tracking, 2px around interpuncts)
  ictx.font = `500 ${titleTypo.fontSize}px ${SERIF_FONT_STACK}`;
  const titleLines = wrapStyledTitleLines(
    ictx,
    formattedTitle.runs,
    leftColWidth,
    titleTypo.letterSpacing,
    interpunctSidePad,
  );
  const titleMetrics = measureVisualMetrics(ictx, formattedTitle.displayText, titleTypo.fontSize);
  const isTwoLine = titleLines.length >= 2;
  const rowGap = isTwoLine ? rowGapDouble : rowGapSingle;

  const row1VisualHeight = isTwoLine
    ? titleTypo.lineHeight + titleMetrics.height
    : Math.max(titleMetrics.height, mealTypeMetrics.height);
  const blockVisualHeight = row1VisualHeight + rowGap + badgeHeight;
  const blockTopY = Math.round(blockCenterY - blockVisualHeight / 2);

  // Shared horizontal baseline for single-line dish title and right 28px meal type
  const firstLineBaselineY = isTwoLine
    ? blockTopY + titleMetrics.ascent
    : blockTopY + mealTypeMetrics.ascent;
  const mealTypeBaselineY = isTwoLine
    ? Math.round(blockTopY + (row1VisualHeight - mealTypeMetrics.height) / 2) + mealTypeMetrics.ascent
    : firstLineBaselineY;

  const badgeY = blockTopY + row1VisualHeight + rowGap;
  const badgeMidY = badgeY + badgeHeight / 2;

  // 3a. Draw all dark ink onto offscreen inkCanvas (crisp, zero blur/erosion)
  // Left Row 1: Dish title
  ictx.save();
  ictx.font = `500 ${titleTypo.fontSize}px ${SERIF_FONT_STACK}`;
  ictx.textBaseline = 'alphabetic';
  titleLines.forEach((glyphs, idx) => {
    drawGlyphLine(
      ictx,
      glyphs,
      contentLeft,
      firstLineBaselineY + idx * titleTypo.lineHeight,
      titleTypo.letterSpacing,
      theme.inkPrimary,
      theme.inkInterpunct,
    );
  });
  ictx.restore();

  // Left Row 2: Flat date badge with destination-out knockout text so real cotton paper shows through!
  ictx.font = `400 11px ${SERIF_FONT_STACK}`;
  const badgeTextWidth = measureSpacedTextWidth(ictx, meta.badgeText, 0.3);
  const badgeWidth = Math.ceil(badgeTextWidth + badgePadX * 2);

  ictx.save();
  drawRoundedRectPath(ictx, contentLeft, badgeY, badgeWidth, badgeHeight, badgeRadius);
  ictx.fillStyle = theme.badgeBg;
  ictx.fill();

  ictx.globalCompositeOperation = 'destination-out';
  ictx.fillStyle = '#000000';
  ictx.textBaseline = 'middle';
  drawSpacedText(ictx, meta.badgeText, contentLeft + badgePadX, badgeMidY + 0.5, 0.3, 'left');
  ictx.restore();

  // Left Row 2 brand signature "这一餐"
  ictx.save();
  ictx.font = `400 11.5px ${SERIF_FONT_STACK}`;
  ictx.fillStyle = theme.brandInk;
  ictx.textBaseline = 'middle';
  drawSpacedText(ictx, meta.brandSignature, contentLeft + badgeWidth + brandGap, badgeMidY + 0.5, 0.3, 'left');
  ictx.restore();

  // Right Row 1: Meal type "午餐" (28px, 600, +0.5px tracking)
  ictx.save();
  ictx.font = `600 28px ${SERIF_FONT_STACK}`;
  ictx.fillStyle = theme.inkPrimary;
  ictx.textBaseline = 'alphabetic';
  drawSpacedText(ictx, meta.mealTypeLabel, contentRight, mealTypeBaselineY, 0.5, 'right');
  ictx.restore();

  // Right Row 2: Serial "NO. 0XX" centered under meal type, midline aligned with left date badge
  ictx.save();
  ictx.font = `400 11.5px ${SERIF_FONT_STACK}`;
  ictx.fillStyle = theme.serialInk;
  ictx.textBaseline = 'middle';
  drawSpacedText(ictx, meta.serialLabel, rightColCenterX, badgeMidY + 0.5, 0.4, 'center');
  ictx.restore();

  // 3b. Composite onto real cotton paper texture on main canvas:
  // Subtle lit deboss highlight ONLY for right meal type (+0.6px, +0.6px)
  ctx.save();
  ctx.font = `600 28px ${SERIF_FONT_STACK}`;
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = 'rgba(255, 255, 255, 0.75)';
  drawSpacedText(ctx, meta.mealTypeLabel, contentRight + 0.6, mealTypeBaselineY + 0.6, 0.5, 'right');
  ctx.restore();

  // Overprint inkCanvas with multiply @ 0.90 so real paper texture shines naturally through all ink
  ctx.save();
  ctx.globalCompositeOperation = 'multiply';
  ctx.globalAlpha = 0.90;
  ctx.drawImage(inkCanvas, 0, 0, width, height);
  ctx.restore();

  const backdrop: PolaroidBackdropMode = options.backdrop ?? 'pure';
  let exportCanvas = canvas;
  let exportDpr = dpr;

  if (backdrop !== 'pure') {
    const composited = compositePolaroidOnBackdrop(canvas, backdrop, img, photo?.rotation ?? 0, filmTexture);
    exportCanvas = composited.canvas;
    exportDpr = composited.dpr;
  }

  const blob = await canvasToPngBlob(exportCanvas);
  const dataUrl = exportCanvas.toDataURL('image/png');
  return {
    dataUrl,
    blob,
    width: exportCanvas.width,
    height: exportCanvas.height,
    dpr: exportDpr,
  };
}
