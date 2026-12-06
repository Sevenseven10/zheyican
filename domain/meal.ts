export type MealType = '早餐' | '午餐' | '晚餐' | '加餐';

export type PhotoDimensions = { width: number; height: number };

export type PhotoComposition = {
  uri: string;
  originalWidth: number;
  originalHeight: number;
  rotation?: number;
  scale: number;
  offsetX: number;
  offsetY: number;
};

export type Meal = {
  id: string;
  createdAt: string;
  mealDate: string;
  mealTime: string;
  mealType: MealType;
  photos: PhotoComposition[];
  foodText: string;
  note: string | null;
};

export const MAX_MEAL_PHOTOS = 6;

export type MealFormSnapshot = {
  food: string;
  note: string;
  type: MealType;
  mealDate: string;
  mealTime: string;
  photos: PhotoComposition[];
};

export function mealTypeForHour(hour: number): MealType {
  if (hour < 10) return '早餐';
  if (hour < 14) return '午餐';
  if (hour < 21) return '晚餐';
  return '加餐';
}

export function isValidMealDate(mealDate: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(mealDate.trim());
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (year < 1900 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) return false;
  const date = new Date(year, month - 1, day, 12);
  return date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day;
}

export function isValidMealTime(mealTime: string): boolean {
  const match = /^(\d{2}):(\d{2})$/.exec(mealTime.trim());
  if (!match) return false;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  return hour >= 0 && hour <= 23 && minute >= 0 && minute <= 59;
}

export function remainingPhotoSlots(currentCount: number, maxCount = MAX_MEAL_PHOTOS): number {
  const safeCurrent = Number.isFinite(currentCount) ? Math.max(0, Math.floor(currentCount)) : 0;
  const safeMax = Number.isFinite(maxCount) ? Math.max(0, Math.floor(maxCount)) : MAX_MEAL_PHOTOS;
  return Math.max(0, safeMax - safeCurrent);
}

const canonicalRotation = (rotation?: number) => {
  const next = typeof rotation === 'number' && Number.isFinite(rotation) ? Math.round(rotation) : 0;
  return ((next % 4) + 4) % 4;
};

export function hasUnsavedMealChanges(initial: MealFormSnapshot, current: MealFormSnapshot): boolean {
  if (
    initial.food !== current.food
    || initial.note !== current.note
    || initial.type !== current.type
    || initial.mealDate !== current.mealDate
    || initial.mealTime !== current.mealTime
    || initial.photos.length !== current.photos.length
  ) {
    return true;
  }
  return initial.photos.some((photo, index) => {
    const next = current.photos[index];
    return photo.uri !== next.uri
      || canonicalRotation(photo.rotation) !== canonicalRotation(next.rotation)
      || photo.scale !== next.scale
      || photo.offsetX !== next.offsetX
      || photo.offsetY !== next.offsetY;
  });
}

export function mealTypeForTime(mealTime: string): MealType | null {
  if (!isValidMealTime(mealTime)) return null;
  return mealTypeForHour(Number(mealTime.trim().slice(0, 2)));
}

export function resolveMealTypeOnTimeChange(options: {
  isEditing: boolean;
  hasManualTypeSelection: boolean;
  currentType: MealType;
  nextMealTime: string;
}): MealType {
  if (options.isEditing || options.hasManualTypeSelection) return options.currentType;
  return mealTypeForTime(options.nextMealTime) ?? options.currentType;
}
