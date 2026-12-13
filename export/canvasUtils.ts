import type { PhotoComposition } from '../domain/meal';
import { getComposedImageLayout, hasIntrinsicDimensions, normalizePhoto, normalizeRotation } from '../photoLayout';
import { photoRepository } from '../storage';

export const PAPER_BG = '#F5F4EE';
export const INK_PRIMARY = '#20211F';
export const INK_SECONDARY = '#5C5D57';
export const INK_MUTED = '#8A8B85';
export const HAIRLINE_COLOR = '#C6C6BE';
export const SANS_FONT_STACK = '-apple-system, BlinkMacSystemFont, "PingFang SC", "Hiragino Sans GB", "Helvetica Neue", Arial, sans-serif';
export const MONO_FONT_STACK = 'ui-monospace, "SF Mono", Menlo, Monaco, Consolas, "Courier New", monospace';

const MAX_SAFE_CANVAS_PIXELS = 15_000_000;

export function computeExportDpr(logicalWidth: number, logicalHeight: number): number {
  const area = Math.max(1, logicalWidth * logicalHeight);
  const maxAllowed = Math.sqrt(MAX_SAFE_CANVAS_PIXELS / area);
  const target = Math.min(3, Math.floor(maxAllowed * 10) / 10);
  if (target >= 3) return 3;
  if (target >= 2) return 2;
  return Math.max(1.5, target);
}

export function isIosSafari(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  const isIos = /iP(hone|ad|od)/i.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const isWebkit = /WebKit/i.test(ua);
  const isOtherIosBrowser = /CriOS|FxiOS|EdgiOS/i.test(ua);
  return isIos && isWebkit && !isOtherIosBrowser;
}

export async function loadHtmlImage(uri: string): Promise<HTMLImageElement | null> {
  if (typeof Image === 'undefined') return null;
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = uri;
  });
}

export async function loadComposedPhotoImage(photo: PhotoComposition): Promise<HTMLImageElement | null> {
  const safePhoto = normalizePhoto(photo);
  if (!safePhoto.uri) return null;
  if (!photoRepository.resolvePhoto) {
    return loadHtmlImage(safePhoto.uri);
  }
  let retained = false;
  try {
    const resolved = await photoRepository.resolvePhoto(safePhoto.uri);
    if (!resolved) return null;
    photoRepository.retainPhoto?.(safePhoto.uri);
    retained = true;
    const img = await loadHtmlImage(resolved);
    return img;
  } finally {
    if (retained) {
      photoRepository.releasePhoto?.(safePhoto.uri);
    }
  }
}

export function drawComposedPhotoToCanvas(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  photo: PhotoComposition,
  frameX: number,
  frameY: number,
  frameWidth: number,
  frameHeight: number,
  options?: { warmFilm?: boolean },
): void {
  const safePhoto = normalizePhoto(photo);
  const resolvedPhoto: PhotoComposition = hasIntrinsicDimensions(safePhoto)
    ? safePhoto
    : {
        ...safePhoto,
        originalWidth: img.naturalWidth || img.width || frameWidth,
        originalHeight: img.naturalHeight || img.height || frameHeight,
      };
  const layout = getComposedImageLayout(resolvedPhoto, frameWidth, frameHeight);
  const rotation = normalizeRotation(resolvedPhoto.rotation);
  const swapped = rotation === 1 || rotation === 3;

  ctx.save();
  ctx.beginPath();
  ctx.rect(frameX, frameY, frameWidth, frameHeight);
  ctx.clip();

  // Warm paper fallback under photo
  ctx.fillStyle = '#E5E4DD';
  ctx.fillRect(frameX, frameY, frameWidth, frameHeight);

  const drawX = frameX + layout.left;
  const drawY = frameY + layout.top;

  ctx.save();
  if (rotation === 0) {
    ctx.drawImage(img, drawX, drawY, layout.width, layout.height);
  } else {
    ctx.translate(drawX + layout.width / 2, drawY + layout.height / 2);
    ctx.rotate((rotation * Math.PI) / 2);
    const w = swapped ? layout.height : layout.width;
    const h = swapped ? layout.width : layout.height;
    ctx.drawImage(img, -w / 2, -h / 2, w, h);
  }
  ctx.restore();

  if (options?.warmFilm) {
    // Subtle iOS-Safari-safe warm low-contrast film toning (works without ctx.filter)
    ctx.save();
    // 1) Gentle warm paper tint
    ctx.globalCompositeOperation = 'multiply';
    ctx.fillStyle = 'rgba(255, 241, 219, 0.16)';
    ctx.fillRect(frameX, frameY, frameWidth, frameHeight);

    // 2) Lift deep shadows slightly for soft film contrast
    ctx.globalCompositeOperation = 'screen';
    ctx.fillStyle = 'rgba(44, 34, 24, 0.11)';
    ctx.fillRect(frameX, frameY, frameWidth, frameHeight);

    // 3) Subtle warm golden haze
    ctx.globalCompositeOperation = 'source-over';
    ctx.fillStyle = 'rgba(246, 220, 180, 0.07)';
    ctx.fillRect(frameX, frameY, frameWidth, frameHeight);
    ctx.restore();
  }

  ctx.restore();
}

export function wrapCanvasText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxLines?: number,
): string[] {
  const cleaned = text.replace(/\r\n/g, '\n').trim();
  if (!cleaned) return [];
  const paragraphs = cleaned.split('\n');
  const lines: string[] = [];

  for (const paragraph of paragraphs) {
    if (!paragraph) {
      lines.push('');
      continue;
    }
    let current = '';
    for (const char of Array.from(paragraph)) {
      const candidate = current + char;
      if (current && ctx.measureText(candidate).width > maxWidth) {
        lines.push(current);
        current = char;
        if (maxLines && lines.length >= maxLines) {
          return applyEllipsis(ctx, lines, maxWidth);
        }
      } else {
        current = candidate;
      }
    }
    if (current) {
      lines.push(current);
      if (maxLines && lines.length >= maxLines) {
        return applyEllipsis(ctx, lines, maxWidth);
      }
    }
  }
  return lines;
}

function applyEllipsis(ctx: CanvasRenderingContext2D, lines: string[], maxWidth: number): string[] {
  if (!lines.length) return lines;
  const copy = lines.slice();
  let last = copy[copy.length - 1];
  while (last.length > 1 && ctx.measureText(`${last}…`).width > maxWidth) {
    last = last.slice(0, -1);
  }
  copy[copy.length - 1] = `${last}…`;
  return copy;
}

export function canvasToPngBlob(canvas: HTMLCanvasElement): Promise<Blob | null> {
  return new Promise((resolve) => {
    if (typeof canvas.toBlob === 'function') {
      canvas.toBlob((blob) => resolve(blob), 'image/png');
    } else {
      resolve(null);
    }
  });
}

export type SaveImageOutcome = 'shared' | 'downloaded' | 'long-press';

export async function saveRenderedPng(
  dataUrl: string,
  filename: string,
  blob?: Blob | null,
): Promise<SaveImageOutcome> {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return 'long-press';
  }

  let resolvedBlob = blob ?? null;
  if (!resolvedBlob && dataUrl) {
    try {
      const response = await fetch(dataUrl);
      resolvedBlob = await response.blob();
    } catch {
      resolvedBlob = null;
    }
  }

  // On iOS Safari, prefer native Web Share sheet with file ("存储图像"), fallback to long-press hint
  if (isIosSafari()) {
    if (resolvedBlob && typeof File !== 'undefined' && typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      try {
        const file = new File([resolvedBlob], filename, { type: 'image/png' });
        if (!navigator.canShare || navigator.canShare({ files: [file] })) {
          await navigator.share({ files: [file], title: filename });
          return 'shared';
        }
      } catch (error) {
        if (error instanceof DOMException && error.name === 'AbortError') {
          return 'long-press';
        }
      }
    }
    return 'long-press';
  }

  // Desktop & Android browsers: mount anchor, trigger download, delayed revoke
  const objectUrl = resolvedBlob && typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function'
    ? URL.createObjectURL(resolvedBlob)
    : null;
  const href = objectUrl ?? dataUrl;
  const link = document.createElement('a');
  link.href = href;
  link.download = filename;
  link.rel = 'noopener';
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  if (objectUrl) {
    setTimeout(() => URL.revokeObjectURL(objectUrl), 5000);
  }
  return 'downloaded';
}
