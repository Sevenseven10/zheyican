import { appConfig } from '../config/appConfig';
import type { AppConfig } from '../config/appConfig';
import type { Meal } from '../domain/meal';
import { formatMealContent, formatShortDate } from './monthlyReceiptLogic';

export type PolaroidBackdropMode = 'pure' | 'bokeh' | 'mount';

export const POLAROID_BACKDROP_OPTIONS: ReadonlyArray<{ id: PolaroidBackdropMode; label: string }> = [
  { id: 'pure', label: '纯相纸' },
  { id: 'bokeh', label: '同图散景' },
  { id: 'mount', label: '素白装裱' },
];

export const POLAROID_MOUNT_LAYOUT = {
  canvasWidth: 420,
  canvasHeight: 560, // 3:4 (3x = 1260 x 1680)
  cardWidthRatio: 0.78, // ~984 x 1200 at 3x
  verticalLiftRatio: 0.015, // 1.5% upward lift to avoid visual drop
  mountBg: '#EFEFED',
} as const;

export type PolaroidFrameLayout = {
  canvasWidth: number;
  canvasHeight: number;
  cardX: number;
  cardY: number;
  cardWidth: number;
  cardHeight: number;
};

export function computePolaroidFrameLayout(
  backdrop: PolaroidBackdropMode,
  baseWidth = 420,
  baseHeight = 512,
): PolaroidFrameLayout {
  if (backdrop === 'pure') {
    return {
      canvasWidth: baseWidth,
      canvasHeight: baseHeight,
      cardX: 0,
      cardY: 0,
      cardWidth: baseWidth,
      cardHeight: baseHeight,
    };
  }

  const canvasWidth = POLAROID_MOUNT_LAYOUT.canvasWidth;
  const canvasHeight = POLAROID_MOUNT_LAYOUT.canvasHeight;
  const cardWidth = Math.round(canvasWidth * POLAROID_MOUNT_LAYOUT.cardWidthRatio);
  const cardHeight = (cardWidth * baseHeight) / baseWidth;
  const cardX = (canvasWidth - cardWidth) / 2;
  const cardY = (canvasHeight - cardHeight) / 2 - canvasHeight * POLAROID_MOUNT_LAYOUT.verticalLiftRatio;

  return {
    canvasWidth,
    canvasHeight,
    cardX,
    cardY,
    cardWidth,
    cardHeight,
  };
}

export type PolaroidOptions = {
  photoIndex: number;
  filmTexture?: boolean;
  backdrop?: PolaroidBackdropMode;
  serialNumber?: number;
};

export function formatPolaroidHeadline(meal: Pick<Meal, 'mealDate' | 'mealType' | 'mealTime'>, showTime: boolean): string {
  const shortDate = formatShortDate(meal.mealDate);
  if (showTime && meal.mealTime.trim()) {
    return `${shortDate} · ${meal.mealType} ${meal.mealTime.trim()}`;
  }
  return `${shortDate} · ${meal.mealType}`;
}

export function formatPolaroidCaption(meal: Pick<Meal, 'foodText' | 'note'>): string {
  return formatMealContent(meal);
}

export function clampPolaroidPhotoIndex(meal: Pick<Meal, 'photos'>, index: number): number {
  if (!meal.photos.length) return 0;
  return Math.max(0, Math.min(meal.photos.length - 1, Math.floor(index)));
}

export type PolaroidEditorialMeta = {
  categoryTag: string;
  mealTypeLabel: string;
  foodTitle: string;
  noteText: string;
  badgeText: string;
  brandSignature: string;
  serialLabel: string;
};

export function formatPolaroidFullDate(mealDate: string): string {
  const parts = mealDate.split('-');
  if (parts.length !== 3) return mealDate;
  return `${parts[0]}.${parts[1]}.${parts[2]}`;
}

export function computeMealSerialNumber(
  meals: ReadonlyArray<Pick<Meal, 'id' | 'mealDate' | 'mealTime' | 'createdAt'>>,
  targetMealId: string,
): number {
  if (!meals.length) return 1;
  const sorted = meals.slice().sort((a, b) => {
    const dateCmp = a.mealDate.localeCompare(b.mealDate);
    if (dateCmp !== 0) return dateCmp;
    const timeCmp = a.mealTime.localeCompare(b.mealTime);
    if (timeCmp !== 0) return timeCmp;
    const createdCmp = a.createdAt.localeCompare(b.createdAt);
    if (createdCmp !== 0) return createdCmp;
    return a.id.localeCompare(b.id);
  });
  const index = sorted.findIndex((item) => item.id === targetMealId);
  return index >= 0 ? index + 1 : sorted.length;
}

export function formatMealSerialLabel(serialNumber: number): string {
  const safe = Number.isFinite(serialNumber) && serialNumber >= 1 ? Math.floor(serialNumber) : 1;
  return `NO. ${String(safe).padStart(3, '0')}`;
}

export function formatPolaroidEditorialMeta(
  meal: Pick<Meal, 'mealDate' | 'mealTime' | 'mealType' | 'foodText' | 'note'>,
  showTime: boolean,
  config: AppConfig = appConfig,
  serialNumber = 1,
): PolaroidEditorialMeta {
  const category = config.categories.find((item) => item.label === meal.mealType);
  const categoryTag = category?.en ?? meal.mealType;
  const fullDate = formatPolaroidFullDate(meal.mealDate);
  const trimmedTime = meal.mealTime.trim();
  const trimmedFood = meal.foodText.trim();
  const trimmedNote = meal.note?.trim() ?? '';

  const badgeText = showTime && trimmedTime ? `${fullDate} · ${trimmedTime}` : fullDate;

  return {
    categoryTag,
    mealTypeLabel: meal.mealType,
    foodTitle: trimmedFood || trimmedNote || meal.mealType,
    noteText: trimmedFood ? trimmedNote : '',
    badgeText,
    brandSignature: config.polaroid.signature,
    serialLabel: formatMealSerialLabel(serialNumber),
  };
}

export type PolaroidTitleRun = {
  text: string;
  muted?: boolean;
};

export type PolaroidTitleFormatResult = {
  isDishList: boolean;
  displayText: string;
  runs: PolaroidTitleRun[];
};

export type PolaroidTitleTypography = {
  fontSize: number;
  lineHeight: number;
  letterSpacing: number;
};

const SENTENCE_PUNCTUATION_RE = /[。！？；：]/;
const LIST_SEPARATOR_RE = /[\s,，、/]+/;

/**
 * Render-only formatting: turns short space/comma/slash/newline-separated dish lists
 * into tokens connected by a muted interpunct token ("·") with uniform 0.3em gaps,
 * without mutating stored user text or splitting full sentences.
 */
export function formatPolaroidTitleRuns(rawTitle: string): PolaroidTitleFormatResult {
  const trimmed = rawTitle.trim();
  if (!trimmed) {
    return { isDishList: false, displayText: '', runs: [] };
  }
  if (!SENTENCE_PUNCTUATION_RE.test(trimmed)) {
    const tokens = trimmed.split(LIST_SEPARATOR_RE).filter(Boolean);
    if (tokens.length >= 2 && tokens.every((token) => Array.from(token).length <= 6)) {
      const runs: PolaroidTitleRun[] = [];
      tokens.forEach((token, idx) => {
        if (idx > 0) runs.push({ text: '·', muted: true });
        runs.push({ text: token });
      });
      return {
        isDishList: true,
        displayText: tokens.join(' · '),
        runs,
      };
    }
  }
  return {
    isDishList: false,
    displayText: trimmed,
    runs: [{ text: trimmed }],
  };
}

/**
 * 4-tier compact print typography locked for the 266px left column (0px CJK tracking).
 */
export function selectPolaroidTitleTypography(displayText: string): PolaroidTitleTypography {
  const length = Array.from(displayText.replace(/\s+/g, '')).length;
  if (length <= 8) return { fontSize: 21, lineHeight: 27, letterSpacing: 0 };
  if (length <= 14) return { fontSize: 19.5, lineHeight: 25, letterSpacing: 0 };
  if (length <= 24) return { fontSize: 16.5, lineHeight: 22, letterSpacing: 0 };
  return { fontSize: 14.5, lineHeight: 20, letterSpacing: 0 };
}

export function buildPolaroidFilename(
  meal: Pick<Meal, 'mealDate' | 'mealTime'>,
  photoIndex: number,
  config: AppConfig = appConfig,
): string {
  const safeTime = meal.mealTime.replace(/[^0-9]/g, '') || '0000';
  const suffix = photoIndex > 0 ? `-${photoIndex + 1}` : '';
  return `${config.storageNamespace}-polaroid-${meal.mealDate}-${safeTime}${suffix}.png`;
}
