import {
  canvasToPngBlob,
  computeExportDpr,
  drawComposedPhotoToCanvas,
  HAIRLINE_COLOR,
  INK_MUTED,
  INK_PRIMARY,
  INK_SECONDARY,
  loadComposedPhotoImage,
  MONO_FONT_STACK,
  PAPER_BG,
  SANS_FONT_STACK,
  wrapCanvasText,
} from './canvasUtils';
import { generateBarcodeBars } from './monthlyReceiptLogic';
import type { MonthlyReceiptData } from './monthlyReceiptLogic';

export type RenderedImageResult = {
  dataUrl: string;
  blob: Blob | null;
  width: number;
  height: number;
  dpr: number;
};

const RECEIPT_WIDTH = 420;
const PAD_X = 28;
const CONTENT_WIDTH = RECEIPT_WIDTH - PAD_X * 2;
const PHOTO_HEIGHT = 224;
const ZIGZAG_DEPTH = 7;
const ZIGZAG_STEP = 12;

function drawDashedRule(ctx: CanvasRenderingContext2D, y: number): void {
  ctx.save();
  ctx.strokeStyle = HAIRLINE_COLOR;
  ctx.lineWidth = 1;
  ctx.setLineDash([4, 4]);
  ctx.beginPath();
  ctx.moveTo(PAD_X, y + 0.5);
  ctx.lineTo(RECEIPT_WIDTH - PAD_X, y + 0.5);
  ctx.stroke();
  ctx.restore();
}

function drawReceiptPaperPath(ctx: CanvasRenderingContext2D, width: number, bodyHeight: number): void {
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.lineTo(width, 0);
  ctx.lineTo(width, bodyHeight);

  const steps = Math.floor(width / ZIGZAG_STEP);
  const actualStep = width / steps;
  for (let i = steps; i > 0; i -= 1) {
    const xRight = i * actualStep;
    const xMid = xRight - actualStep / 2;
    const xLeft = xRight - actualStep;
    ctx.lineTo(xMid, bodyHeight + ZIGZAG_DEPTH);
    ctx.lineTo(xLeft, bodyHeight);
  }

  ctx.closePath();
}

export async function renderMonthlyReceiptToImage(data: MonthlyReceiptData): Promise<RenderedImageResult> {
  if (typeof document === 'undefined') {
    throw new Error('当前环境不支持生成小票图片。');
  }

  const featuredImage = data.featured ? await loadComposedPhotoImage(data.featured.photo) : null;

  // Measure layout using a scratch canvas context
  const measureCanvas = document.createElement('canvas');
  const mctx = measureCanvas.getContext('2d');
  if (!mctx) throw new Error('无法初始化画布上下文。');

  const dateColWidth = 46;
  const metaColWidth = 86;
  const colGap = 8;
  const contentColX = PAD_X + dateColWidth + colGap + metaColWidth + colGap;
  const contentColWidth = RECEIPT_WIDTH - PAD_X - contentColX;

  mctx.font = `400 12.5px ${SANS_FONT_STACK}`;
  const measuredRows = data.lines.map((line) => {
    const wrapped = line.contentText
      ? wrapCanvasText(mctx, line.contentText, contentColWidth)
      : [];
    const lineCount = Math.max(1, wrapped.length);
    return {
      line,
      wrapped,
      height: lineCount * 18 + 10,
    };
  });

  mctx.font = `400 11.5px ${SANS_FONT_STACK}`;
  const featuredCaptionLines = data.featured && featuredImage
    ? wrapCanvasText(mctx, data.featured.caption, CONTENT_WIDTH, 2)
    : [];

  mctx.font = `400 12px ${SANS_FONT_STACK}`;
  const quoteLines = wrapCanvasText(
    mctx,
    '过一段时间再往前翻，记住的不只是那顿饭，还有当时的那一天。',
    CONTENT_WIDTH - 12,
  );

  // Calculate total logical height
  let y = 34; // top padding
  y += 16; // "这一餐"
  y += 38; // Title
  y += 18; // STORE | RECORD ID
  y += 18; // DATE | TOTAL
  y += 16; // gap before first dashed rule
  y += 1;  // dashed rule

  if (data.featured && featuredImage) {
    y += 18; // spacing
    y += 20; // ★ 本月精选
    y += PHOTO_HEIGHT;
    y += 10;
    y += Math.max(1, featuredCaptionLines.length) * 17;
    y += 16;
    y += 1; // dashed rule
  }

  y += 18; // top gap before list
  if (measuredRows.length === 0) {
    y += 42;
  } else {
    for (const row of measuredRows) {
      y += row.height;
    }
  }
  y += 10; // bottom gap after list

  // Summary block
  y += 1; // top dashed rule
  y += 18;
  const summaryRows = data.counts.snack > 0 ? 5 : 4;
  y += summaryRows * 24 + 6;
  y += 10;
  y += 1; // bottom dashed rule

  // Barcode + quote + signature
  y += 24;
  y += 44; // barcode height
  y += 18; // barcode code text
  y += 20; // gap before quote
  y += quoteLines.length * 19;
  y += 24; // gap before signature
  y += 16; // signature line
  y += 22; // bottom padding before zigzag

  const bodyHeight = Math.ceil(y);
  const totalLogicalHeight = bodyHeight + ZIGZAG_DEPTH + 4;
  const dpr = computeExportDpr(RECEIPT_WIDTH, totalLogicalHeight);

  const canvas = document.createElement('canvas');
  canvas.width = Math.round(RECEIPT_WIDTH * dpr);
  canvas.height = Math.round(totalLogicalHeight * dpr);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('无法初始化绘制画布。');

  ctx.scale(dpr, dpr);
  ctx.clearRect(0, 0, RECEIPT_WIDTH, totalLogicalHeight);

  // Paper body with zigzag tear-off edge
  ctx.save();
  drawReceiptPaperPath(ctx, RECEIPT_WIDTH, bodyHeight);
  ctx.fillStyle = PAPER_BG;
  ctx.fill();
  ctx.strokeStyle = '#DFDED7';
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.restore();

  // Subtle top paper accent hairline
  ctx.fillStyle = '#20211F';
  ctx.fillRect(PAD_X, 0, 28, 2);

  // 1. Header
  let cursorY = 34;
  ctx.textBaseline = 'top';
  ctx.textAlign = 'left';

  ctx.fillStyle = INK_SECONDARY;
  ctx.font = `400 11.5px ${SANS_FONT_STACK}`;
  ctx.fillText('这一餐', PAD_X, cursorY);
  cursorY += 18;

  ctx.fillStyle = INK_PRIMARY;
  ctx.font = `600 24px ${SANS_FONT_STACK}`;
  ctx.fillText(data.title, PAD_X, cursorY);
  cursorY += 36;

  ctx.fillStyle = INK_SECONDARY;
  ctx.font = `400 10.5px ${MONO_FONT_STACK}`;
  ctx.fillText(`STORE: 这一餐 | RECORD ID: ${data.recordId}`, PAD_X, cursorY);
  cursorY += 18;
  ctx.fillText(`DATE: ${data.dateRangeLabel} | TOTAL: ${data.counts.total} MEALS`, PAD_X, cursorY);
  cursorY += 18 + 14;

  drawDashedRule(ctx, cursorY);
  cursorY += 1;

  // 2. Featured Photo
  if (data.featured && featuredImage) {
    cursorY += 18;
    ctx.fillStyle = INK_SECONDARY;
    ctx.font = `500 11.5px ${SANS_FONT_STACK}`;
    ctx.fillText('★ 本月精选', PAD_X, cursorY);
    cursorY += 20;

    drawComposedPhotoToCanvas(ctx, featuredImage, data.featured.photo, PAD_X, cursorY, CONTENT_WIDTH, PHOTO_HEIGHT, { warmFilm: false });
    ctx.strokeStyle = 'rgba(32, 33, 31, 0.08)';
    ctx.lineWidth = 1;
    ctx.strokeRect(PAD_X + 0.5, cursorY + 0.5, CONTENT_WIDTH - 1, PHOTO_HEIGHT - 1);
    cursorY += PHOTO_HEIGHT + 10;

    ctx.fillStyle = INK_SECONDARY;
    ctx.font = `400 11.5px ${SANS_FONT_STACK}`;
    for (const captionLine of featuredCaptionLines) {
      ctx.fillText(captionLine, PAD_X, cursorY);
      cursorY += 17;
    }
    cursorY += 16;
    drawDashedRule(ctx, cursorY);
    cursorY += 1;
  }

  // 3. Daily Meal List
  cursorY += 18;
  if (measuredRows.length === 0) {
    ctx.fillStyle = INK_MUTED;
    ctx.font = `400 13px ${SANS_FONT_STACK}`;
    ctx.textAlign = 'center';
    ctx.fillText('本月还没有留下用餐记录', RECEIPT_WIDTH / 2, cursorY + 8);
    ctx.textAlign = 'left';
    cursorY += 42;
  } else {
    for (const row of measuredRows) {
      ctx.fillStyle = INK_PRIMARY;
      ctx.font = `500 12px ${MONO_FONT_STACK}`;
      ctx.fillText(row.line.dateShort, PAD_X, cursorY + 1);

      ctx.fillStyle = INK_SECONDARY;
      ctx.font = `400 12px ${SANS_FONT_STACK}`;
      ctx.fillText(`${row.line.mealType} · ${row.line.mealTime}`, PAD_X + dateColWidth + colGap, cursorY + 0.5);

      if (row.wrapped.length > 0) {
        ctx.fillStyle = INK_PRIMARY;
        ctx.font = `400 12.5px ${SANS_FONT_STACK}`;
        row.wrapped.forEach((lineText, idx) => {
          ctx.fillText(lineText, contentColX, cursorY + idx * 18);
        });
      }
      cursorY += row.height;
    }
  }
  cursorY += 10;

  // 4. Summary Section
  drawDashedRule(ctx, cursorY);
  cursorY += 19;

  const summaryItems: Array<{ label: string; value: string; bold?: boolean }> = [
    { label: '总计餐数 / TOTAL', value: `${data.counts.total} 餐`, bold: true },
    { label: '早餐 / BREAKFAST', value: `${data.counts.breakfast} 餐` },
    { label: '午餐 / LUNCH', value: `${data.counts.lunch} 餐` },
    { label: '晚餐 / DINNER', value: `${data.counts.dinner} 餐` },
  ];
  if (data.counts.snack > 0) {
    summaryItems.push({ label: '加餐 / SNACK', value: `${data.counts.snack} 餐` });
  }

  for (const item of summaryItems) {
    ctx.textAlign = 'left';
    ctx.fillStyle = item.bold ? INK_PRIMARY : INK_SECONDARY;
    ctx.font = `${item.bold ? '600 13px' : '400 12px'} ${SANS_FONT_STACK}`;
    ctx.fillText(item.label, PAD_X, cursorY);

    ctx.textAlign = 'right';
    ctx.fillStyle = INK_PRIMARY;
    ctx.font = `${item.bold ? '600 13px' : '400 12px'} ${MONO_FONT_STACK}`;
    ctx.fillText(item.value, RECEIPT_WIDTH - PAD_X, cursorY);
    cursorY += item.bold ? 28 : 23;
  }

  cursorY += 8;
  drawDashedRule(ctx, cursorY);
  cursorY += 25;

  // 5. Barcode
  const bars = generateBarcodeBars(data.barcodeCode);
  const totalUnits = bars.reduce((sum, bar) => sum + bar.width, 0);
  const maxBarcodeWidth = 236;
  const unitWidth = Math.min(2.2, maxBarcodeWidth / totalUnits);
  const barcodeWidth = totalUnits * unitWidth;
  let barX = (RECEIPT_WIDTH - barcodeWidth) / 2;
  const barcodeHeight = 40;

  ctx.fillStyle = INK_PRIMARY;
  for (const bar of bars) {
    const w = bar.width * unitWidth;
    if (bar.dark) {
      ctx.fillRect(barX, cursorY, Math.max(1, w), barcodeHeight);
    }
    barX += w;
  }
  cursorY += barcodeHeight + 8;

  ctx.textAlign = 'center';
  ctx.fillStyle = INK_SECONDARY;
  ctx.font = `400 10.5px ${MONO_FONT_STACK}`;
  ctx.fillText(data.barcodeCode.split('').join(' '), RECEIPT_WIDTH / 2, cursorY);
  cursorY += 28;

  // Emotional quote
  ctx.fillStyle = INK_SECONDARY;
  ctx.font = `400 12px ${SANS_FONT_STACK}`;
  for (const qLine of quoteLines) {
    ctx.fillText(qLine, RECEIPT_WIDTH / 2, cursorY);
    cursorY += 19;
  }
  cursorY += 22;

  // Bottom-right signature
  ctx.textAlign = 'right';
  ctx.fillStyle = INK_MUTED;
  ctx.font = `400 11px ${SANS_FONT_STACK}`;
  ctx.fillText('这一餐 · 认真吃好每一顿饭', RECEIPT_WIDTH - PAD_X, cursorY);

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
