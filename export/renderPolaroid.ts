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
  formatPolaroidEditorialMeta,
  formatPolaroidTitleRuns,
  selectPolaroidTitleTypography,
} from './polaroidLogic';
import type { PolaroidOptions, PolaroidTitleRun } from './polaroidLogic';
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
  const meta = formatPolaroidEditorialMeta(meal, options.showTime, config, options.serialNumber ?? 1);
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

  // 2. Photo window (x=24, y=24, 372x372, clean photo + single top-left directional inner shadows)
  if (photo && img) {
    drawComposedPhotoToCanvas(
      ctx,
      img,
      photo,
      borderSide,
      borderSide,
      photoSize,
      photoSize,
      { warmFilm: options.warmFilm },
    );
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

  const blob = await canvasToPngBlob(canvas);
  const dataUrl = canvas.toDataURL('image/png');
  return {
    dataUrl,
    blob,
    width: canvas.width,
    height: canvas.height,
    dpr,
  };
}
