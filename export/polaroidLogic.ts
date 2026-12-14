import { appConfig } from '../config/appConfig';
import type { AppConfig } from '../config/appConfig';
import type { Meal } from '../domain/meal';
import { formatMealContent, formatShortDate } from './monthlyReceiptLogic';

export type PolaroidOptions = {
  photoIndex: number;
  showTime: boolean;
  warmFilm: boolean;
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

export function buildPolaroidFilename(
  meal: Pick<Meal, 'mealDate' | 'mealTime'>,
  photoIndex: number,
  config: AppConfig = appConfig,
): string {
  const safeTime = meal.mealTime.replace(/[^0-9]/g, '') || '0000';
  const suffix = photoIndex > 0 ? `-${photoIndex + 1}` : '';
  return `${config.storageNamespace}-polaroid-${meal.mealDate}-${safeTime}${suffix}.png`;
}
