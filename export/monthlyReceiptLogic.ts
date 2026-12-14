import { appConfig } from '../config/appConfig';
import type { AppConfig } from '../config/appConfig';
import type { Meal, MealType, PhotoComposition } from '../domain/meal';

export type ReceiptMonthOption = {
  yearMonth: string; // YYYY-MM
  year: number;
  month: number;
  label: string; // e.g. "2026年 8月"
  mealCount: number;
};

export type ReceiptMealLine = {
  mealId: string;
  mealDate: string;
  dateShort: string; // MM.DD
  mealType: MealType;
  mealTime: string;
  contentText: string;
};

export type ReceiptFeaturedCandidate = {
  mealId: string;
  dateShort: string;
  mealType: MealType;
  mealTime: string;
  caption: string;
  photo: PhotoComposition;
};

export type ReceiptMealCounts = {
  total: number;
  breakfast: number;
  lunch: number;
  dinner: number;
  snack: number;
};

export type ReceiptCategorySummary = {
  id: string;
  label: string;
  en: string;
  count: number;
};

export type MonthlyReceiptData = {
  yearMonth: string;
  year: number;
  month: number;
  title: string;
  recordId: string;
  barcodeCode: string;
  dateRangeLabel: string;
  counts: ReceiptMealCounts;
  categorySummary: ReceiptCategorySummary[];
  lines: ReceiptMealLine[];
  featuredCandidates: ReceiptFeaturedCandidate[];
  featured: ReceiptFeaturedCandidate | null;
};

export type BarcodeBar = {
  width: number;
  dark: boolean;
};

const pad2 = (value: number) => String(value).padStart(2, '0');

export function formatShortDate(mealDate: string): string {
  const parts = mealDate.split('-');
  if (parts.length !== 3) return mealDate;
  return `${parts[1]}.${parts[2]}`;
}

export function formatMealContent(meal: Pick<Meal, 'foodText' | 'note'>): string {
  const food = meal.foodText.trim();
  const note = meal.note?.trim() ?? '';
  if (food && note) return `${food} · ${note}`;
  return food || note;
}

export function currentYearMonth(now = new Date()): string {
  return `${now.getFullYear()}-${pad2(now.getMonth() + 1)}`;
}

export function parseYearMonth(yearMonth: string): { year: number; month: number } {
  const match = /^(\d{4})-(\d{2})$/.exec(yearMonth);
  if (!match) {
    const now = new Date();
    return { year: now.getFullYear(), month: now.getMonth() + 1 };
  }
  return { year: Number(match[1]), month: Number(match[2]) };
}

export function listReceiptMonths(meals: Meal[], now = new Date()): ReceiptMonthOption[] {
  const countsByMonth = new Map<string, number>();
  for (const meal of meals) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(meal.mealDate)) continue;
    const ym = meal.mealDate.slice(0, 7);
    countsByMonth.set(ym, (countsByMonth.get(ym) ?? 0) + 1);
  }
  if (countsByMonth.size === 0) {
    const fallback = currentYearMonth(now);
    const { year, month } = parseYearMonth(fallback);
    return [{ yearMonth: fallback, year, month, label: `${year}年 ${month}月`, mealCount: 0 }];
  }
  return Array.from(countsByMonth.entries())
    .sort((a, b) => b[0].localeCompare(a[0]))
    .map(([yearMonth, mealCount]) => {
      const { year, month } = parseYearMonth(yearMonth);
      return {
        yearMonth,
        year,
        month,
        label: `${year}年 ${month}月`,
        mealCount,
      };
    });
}

export function buildMonthlyReceiptData(
  meals: Meal[],
  yearMonth: string,
  selectedFeaturedMealId?: string | null,
  config: AppConfig = appConfig,
): MonthlyReceiptData {
  const { year, month } = parseYearMonth(yearMonth);
  const ymCompact = `${year}${pad2(month)}`;
  const prefix = `${year}-${pad2(month)}-`;

  const monthMeals = meals
    .filter((meal) => meal.mealDate.startsWith(prefix))
    .slice()
    .sort((a, b) => {
      const dateCmp = b.mealDate.localeCompare(a.mealDate);
      if (dateCmp !== 0) return dateCmp;
      const timeCmp = b.mealTime.localeCompare(a.mealTime);
      if (timeCmp !== 0) return timeCmp;
      return b.createdAt.localeCompare(a.createdAt);
    });

  const countsByLabel = new Map<string, number>();
  for (const meal of monthMeals) {
    countsByLabel.set(meal.mealType, (countsByLabel.get(meal.mealType) ?? 0) + 1);
  }

  const counts: ReceiptMealCounts = {
    total: monthMeals.length,
    breakfast: countsByLabel.get('早餐') ?? 0,
    lunch: countsByLabel.get('午餐') ?? 0,
    dinner: countsByLabel.get('晚餐') ?? 0,
    snack: countsByLabel.get('加餐') ?? 0,
  };

  const categorySummary: ReceiptCategorySummary[] = config.categories
    .map((category) => ({
      id: category.id,
      label: category.label,
      en: category.en,
      count: countsByLabel.get(category.label) ?? 0,
      alwaysShow: category.alwaysShowInReceipt,
    }))
    .filter((item) => item.alwaysShow || item.count > 0)
    .map(({ id, label, en, count }) => ({ id, label, en, count }));

  let dateRangeLabel = '--.-- – --.--';
  if (monthMeals.length > 0) {
    const latestDate = monthMeals[0].mealDate;
    const earliestDate = monthMeals[monthMeals.length - 1].mealDate;
    dateRangeLabel = `${formatShortDate(earliestDate)} – ${formatShortDate(latestDate)}`;
  }

  const lines: ReceiptMealLine[] = monthMeals.map((meal) => ({
    mealId: meal.id,
    mealDate: meal.mealDate,
    dateShort: formatShortDate(meal.mealDate),
    mealType: meal.mealType,
    mealTime: meal.mealTime,
    contentText: formatMealContent(meal),
  }));

  const featuredCandidates: ReceiptFeaturedCandidate[] = monthMeals
    .filter((meal) => meal.photos.length > 0)
    .map((meal) => {
      const dateShort = formatShortDate(meal.mealDate);
      const content = formatMealContent(meal);
      return {
        mealId: meal.id,
        dateShort,
        mealType: meal.mealType,
        mealTime: meal.mealTime,
        caption: content ? `${dateShort} ${meal.mealType} · ${content}` : `${dateShort} ${meal.mealType}`,
        photo: meal.photos[0],
      };
    });

  let featured: ReceiptFeaturedCandidate | null = null;
  if (selectedFeaturedMealId === null) {
    featured = null;
  } else if (selectedFeaturedMealId) {
    featured = featuredCandidates.find((item) => item.mealId === selectedFeaturedMealId)
      ?? featuredCandidates[0]
      ?? null;
  } else {
    featured = featuredCandidates[0] ?? null;
  }

  return {
    yearMonth: `${year}-${pad2(month)}`,
    year,
    month,
    title: `${month}月 · ${config.receipt.titleSuffix}`,
    recordId: `#${ymCompact}`,
    barcodeCode: `${config.receipt.barcodePrefix}-${ymCompact}`,
    dateRangeLabel,
    counts,
    categorySummary,
    lines,
    featuredCandidates,
    featured,
  };
}

export function buildReceiptFilename(yearMonth: string, config: AppConfig = appConfig): string {
  return `${config.storageNamespace}-receipt-${yearMonth}.png`;
}

const MAX_SAFE_CANVAS_PIXELS = 15_000_000;

export function computeExportDpr(logicalWidth: number, logicalHeight: number): number {
  const area = Math.max(1, logicalWidth * logicalHeight);
  const maxAllowed = Math.sqrt(MAX_SAFE_CANVAS_PIXELS / area);
  const target = Math.min(3, Math.floor(maxAllowed * 10) / 10);
  if (target >= 3) return 3;
  if (target >= 2) return 2;
  return Math.max(1.5, target);
}

/**
 * Deterministic visual barcode bar generator (start guard + encoded payload + stop guard).
 * Produces crisp, balanced dark/light bars suitable for Canvas rendering at 2x-3x DPR.
 */
export function generateBarcodeBars(code: string): BarcodeBar[] {
  const bars: BarcodeBar[] = [
    // Start guard
    { width: 2, dark: true },
    { width: 1, dark: false },
    { width: 1, dark: true },
    { width: 2, dark: false },
  ];

  let checksum = 17;
  for (let i = 0; i < code.length; i += 1) {
    const ch = code.charCodeAt(i);
    checksum = (checksum * 31 + ch) % 997;
    const b1 = ((ch >> 4) % 3) + 1;
    const s1 = ((ch >> 2) % 2) + 1;
    const b2 = (ch % 3) + 1;
    const s2 = ((ch + i) % 2) + 1;
    bars.push(
      { width: b1, dark: true },
      { width: s1, dark: false },
      { width: b2, dark: true },
      { width: s2, dark: false },
    );
  }

  // Checksum + Stop guard
  bars.push(
    { width: (checksum % 3) + 1, dark: true },
    { width: 1, dark: false },
    { width: 2, dark: true },
    { width: 1, dark: false },
    { width: 1, dark: true },
    { width: 1, dark: false },
    { width: 2, dark: true },
  );
  return bars;
}
