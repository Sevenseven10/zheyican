import { appConfig } from '../config/appConfig';
import type { AppConfig } from '../config/appConfig';
import type { Meal } from '../domain/meal';
import {
  canvasToPngBlob,
  computeExportDpr,
  drawComposedPhotoToCanvas,
  INK_MUTED,
  INK_PRIMARY,
  INK_SECONDARY,
  loadComposedPhotoImage,
  PAPER_BG,
  SANS_FONT_STACK,
  wrapCanvasText,
} from './canvasUtils';
import {
  clampPolaroidPhotoIndex,
  formatPolaroidCaption,
  formatPolaroidHeadline,
} from './polaroidLogic';
import type { PolaroidOptions } from './polaroidLogic';
import type { RenderedImageResult } from './renderMonthlyReceipt';

const POLAROID_WIDTH = 420;
const POLAROID_HEIGHT = 540;
const BORDER_SIDE = 24;
const PHOTO_SIZE = POLAROID_WIDTH - BORDER_SIDE * 2; // 372 x 372 (1:1 classic polaroid frame)

export async function renderPolaroidToImage(
  meal: Meal,
  options: PolaroidOptions,
  config: AppConfig = appConfig,
): Promise<RenderedImageResult> {
  if (typeof document === 'undefined') {
    throw new Error('当前环境不支持生成拍立得相纸。');
  }

  const safeIndex = clampPolaroidPhotoIndex(meal, options.photoIndex);
  const photo = meal.photos[safeIndex] ?? null;
  const img = photo ? await loadComposedPhotoImage(photo) : null;

  const dpr = computeExportDpr(POLAROID_WIDTH, POLAROID_HEIGHT);
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(POLAROID_WIDTH * dpr);
  canvas.height = Math.round(POLAROID_HEIGHT * dpr);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('无法初始化绘制画布。');

  ctx.scale(dpr, dpr);

  // Warm paper background + ultra-subtle outer hairline frame
  ctx.fillStyle = PAPER_BG;
  ctx.fillRect(0, 0, POLAROID_WIDTH, POLAROID_HEIGHT);

  ctx.strokeStyle = '#D7D6CE';
  ctx.lineWidth = 1;
  ctx.strokeRect(0.5, 0.5, POLAROID_WIDTH - 1, POLAROID_HEIGHT - 1);

  // Photo frame (1:1 centered crop)
  if (photo && img) {
    drawComposedPhotoToCanvas(
      ctx,
      img,
      photo,
      BORDER_SIDE,
      BORDER_SIDE,
      PHOTO_SIZE,
      PHOTO_SIZE,
      { warmFilm: options.warmFilm },
    );
  } else {
    ctx.fillStyle = '#E5E4DD';
    ctx.fillRect(BORDER_SIDE, BORDER_SIDE, PHOTO_SIZE, PHOTO_SIZE);
  }

  // Ultra-subtle inner photo border
  ctx.strokeStyle = 'rgba(32, 33, 31, 0.08)';
  ctx.lineWidth = 1;
  ctx.strokeRect(BORDER_SIDE + 0.5, BORDER_SIDE + 0.5, PHOTO_SIZE - 1, PHOTO_SIZE - 1);

  // Bottom generous whitespace typography
  const textLeft = BORDER_SIDE + 2;
  const textStartY = BORDER_SIDE + PHOTO_SIZE + 26;
  ctx.textBaseline = 'top';
  ctx.textAlign = 'left';

  const headline = formatPolaroidHeadline(meal, options.showTime);
  ctx.fillStyle = INK_PRIMARY;
  ctx.font = `600 18px ${SANS_FONT_STACK}`;
  ctx.fillText(headline, textLeft, textStartY);

  const caption = formatPolaroidCaption(meal);
  if (caption) {
    ctx.fillStyle = INK_SECONDARY;
    ctx.font = `400 13.5px ${SANS_FONT_STACK}`;
    const captionLines = wrapCanvasText(ctx, caption, PHOTO_SIZE - 56, 2);
    captionLines.forEach((line, idx) => {
      ctx.fillText(line, textLeft, textStartY + 30 + idx * 20);
    });
  }

  // Bottom-right subtle brand mark
  ctx.textAlign = 'right';
  ctx.fillStyle = INK_MUTED;
  ctx.font = `400 11px ${SANS_FONT_STACK}`;
  ctx.fillText(config.polaroid.signature, POLAROID_WIDTH - BORDER_SIDE - 2, POLAROID_HEIGHT - 28);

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
