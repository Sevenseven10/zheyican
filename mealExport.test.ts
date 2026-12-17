import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { appConfig } from './config/appConfig';
import type { Meal } from './domain/meal';
import {
  buildMonthlyReceiptData,
  buildReceiptFilename,
  computeExportDpr,
  generateBarcodeBars,
  listReceiptMonths,
} from './export/monthlyReceiptLogic';
import {
  buildPolaroidFilename,
  clampPolaroidPhotoIndex,
  computeMealSerialNumber,
  computePolaroidFrameLayout,
  formatMealSerialLabel,
  formatPolaroidCaption,
  formatPolaroidEditorialMeta,
  formatPolaroidHeadline,
  formatPolaroidTitleRuns,
  POLAROID_BACKDROP_OPTIONS,
  selectPolaroidTitleTypography,
} from './export/polaroidLogic';
import { LAST_EXPORT_STORAGE_KEY } from './storage/lastExportRecord';
import { WEB_DATABASE_NAME, WEB_PHOTO_REFERENCE_PREFIX } from './storage/web/indexedDbRepositories';

const samplePhoto = (id: string) => ({
  uri: `zheyican-photo:${id}`,
  originalWidth: 1200,
  originalHeight: 900,
  scale: 1,
  offsetX: 0,
  offsetY: 0,
});

const meals: Meal[] = [
  {
    id: 'm1',
    createdAt: '2026-08-05T08:10:00.000Z',
    mealDate: '2026-08-05',
    mealTime: '08:10',
    mealType: '早餐',
    photos: [samplePhoto('p1')],
    foodText: '燕麦拿铁与牛角包',
    note: null,
  },
  {
    id: 'm2',
    createdAt: '2026-08-18T13:16:00.000Z',
    mealDate: '2026-08-18',
    mealTime: '13:16',
    mealType: '午餐',
    photos: [samplePhoto('p2'), samplePhoto('p3')],
    foodText: '轻食，沙拉，甜品',
    note: '靠窗晒太阳',
  },
  {
    id: 'm3',
    createdAt: '2026-08-18T19:05:00.000Z',
    mealDate: '2026-08-18',
    mealTime: '19:05',
    mealType: '晚餐',
    photos: [],
    foodText: '番茄牛肉面',
    note: null,
  },
  {
    id: 'm4',
    createdAt: '2026-07-29T12:30:00.000Z',
    mealDate: '2026-07-29',
    mealTime: '12:30',
    mealType: '午餐',
    photos: [samplePhoto('p4')],
    foodText: '冷荞麦面',
    note: null,
  },
];

// 1. Month discovery & ordering
const months = listReceiptMonths(meals);
assert.deepEqual(months.map((m) => m.yearMonth), ['2026-08', '2026-07']);
assert.equal(months[0].mealCount, 3);
assert.equal(months[1].mealCount, 1);

const emptyMonths = listReceiptMonths([], new Date(2026, 7, 18, 12));
assert.equal(emptyMonths.length, 1);
assert.equal(emptyMonths[0].yearMonth, '2026-08');
assert.equal(emptyMonths[0].mealCount, 0);

// 2. Monthly receipt aggregation, reverse chronological order & featured selection
const augReceipt = buildMonthlyReceiptData(meals, '2026-08');
assert.equal(augReceipt.title, '8月 · 食事清单');
assert.equal(augReceipt.recordId, '#202608');
assert.equal(augReceipt.barcodeCode, 'ZHEYICAN-202608');
assert.equal(augReceipt.dateRangeLabel, '08.05 – 08.18');
assert.deepEqual(augReceipt.counts, { total: 3, breakfast: 1, lunch: 1, dinner: 1, snack: 0 });
assert.deepEqual(augReceipt.lines.map((line) => line.mealId), ['m3', 'm2', 'm1']);
assert.equal(augReceipt.featured?.mealId, 'm2', 'Default featured photo must be the latest meal with a photo');
assert.equal(augReceipt.featured?.caption, '08.18 午餐 · 轻食，沙拉，甜品 · 靠窗晒太阳');

const augNoPhoto = buildMonthlyReceiptData(meals, '2026-08', null);
assert.equal(augNoPhoto.featured, null, 'Passing null must hide the featured photo section');

const augExplicitPhoto = buildMonthlyReceiptData(meals, '2026-08', 'm1');
assert.equal(augExplicitPhoto.featured?.mealId, 'm1');
assert.equal(buildReceiptFilename('2026-08'), 'zheyican-receipt-2026-08.png');

// 3. Deterministic barcode generator
const barsA = generateBarcodeBars('ZHEYICAN-202608');
const barsB = generateBarcodeBars('ZHEYICAN-202608');
assert.deepEqual(barsA, barsB);
assert.ok(barsA.length > 40, 'Barcode must have rich alternating bars');
assert.ok(barsA.some((b) => b.dark) && barsA.some((b) => !b.dark));

// 4. Polaroid formatting & filename
assert.equal(formatPolaroidHeadline(meals[1], true), '08.18 · 午餐 13:16');
assert.equal(formatPolaroidHeadline(meals[1], false), '08.18 · 午餐');
assert.equal(formatPolaroidCaption(meals[1]), '轻食，沙拉，甜品 · 靠窗晒太阳');
assert.equal(formatPolaroidCaption(meals[0]), '燕麦拿铁与牛角包');
assert.equal(clampPolaroidPhotoIndex(meals[1], 5), 1);
assert.equal(clampPolaroidPhotoIndex(meals[1], -2), 0);
assert.equal(buildPolaroidFilename(meals[1], 0), 'zheyican-polaroid-2026-08-18-1316.png');
assert.equal(buildPolaroidFilename(meals[1], 1), 'zheyican-polaroid-2026-08-18-1316-2.png');

// Polaroid 600 2x2 print block formatting, cumulative serial number & default showTime=false
assert.equal(computeMealSerialNumber(meals, 'm4'), 1, 'Earliest meal must be NO. 001');
assert.equal(computeMealSerialNumber(meals, 'm1'), 2);
assert.equal(computeMealSerialNumber(meals, 'm2'), 3);
assert.equal(computeMealSerialNumber(meals, 'm3'), 4);
assert.equal(formatMealSerialLabel(1), 'NO. 001');
assert.equal(formatMealSerialLabel(16), 'NO. 016');
assert.equal(formatMealSerialLabel(1000), 'NO. 1000');

const editorialDefault = formatPolaroidEditorialMeta(meals[1], false, appConfig, 16);
assert.equal(editorialDefault.mealTypeLabel, '午餐');
assert.equal(editorialDefault.badgeText, '2026.08.18');
assert.equal(editorialDefault.brandSignature, '这一餐');
assert.equal(editorialDefault.serialLabel, 'NO. 016');

const editorialWithTime = formatPolaroidEditorialMeta(meals[1], true, appConfig, 16);
assert.equal(editorialWithTime.badgeText, '2026.08.18 · 13:16');

// Smart dish-list interpunct formatting & 4-tier dynamic typography (262px left column)
const testAList = formatPolaroidTitleRuns('意面 沙拉 咖啡 面包');
assert.equal(testAList.isDishList, true);
assert.equal(testAList.displayText, '意面 · 沙拉 · 咖啡 · 面包');
assert.equal(testAList.runs.filter((run) => run.muted).length, 3);

const testBList = formatPolaroidTitleRuns('青酱大虾意面、牛油果鸡胸沙拉、冰美式、海盐可颂、巴斯克芝士蛋糕、无花果酸奶碗');
assert.equal(testBList.isDishList, false, 'Tokens > 6 chars must stay unsplit or fall back cleanly');

const testCSentence = formatPolaroidTitleRuns('平安夜和朋友在窗边吃了烤鸡和热红酒，聊到店里打烊才慢悠悠走回家');
assert.equal(testCSentence.isDishList, false);

assert.equal(selectPolaroidTitleTypography('开心').fontSize, 21);
assert.equal(selectPolaroidTitleTypography('意面 · 沙拉 · 咖啡 · 面包').fontSize, 19.5);
assert.equal(selectPolaroidTitleTypography('平安夜的烤鸡与热红酒').fontSize, 19.5);
assert.equal(selectPolaroidTitleTypography('平安夜和朋友在窗边吃了烤鸡和热红酒，聊到店里打烊才慢悠悠走回家').fontSize, 14.5);
assert.equal(selectPolaroidTitleTypography('意面 · 沙拉 · 咖啡 · 面包').letterSpacing, 0);

// 5. High-DPR Canvas scaling & iOS Safari canvas pixel safety
assert.equal(computeExportDpr(420, 540), 3, 'Polaroid should render at 3x DPR');
assert.equal(computeExportDpr(420, 2200), 3, 'Standard monthly receipt should render at 3x DPR');
const veryLongDpr = computeExportDpr(420, 8000);
assert.ok(veryLongDpr >= 2, 'Long monthly receipt should still render at >= 2x DPR');
assert.ok(420 * veryLongDpr * 8000 * veryLongDpr <= 16_777_216, 'Canvas pixel area must stay within iOS Safari limits');

// 6. appConfig dynamic theming & storage compatibility
assert.equal(appConfig.storageNamespace, 'zheyican');
assert.equal(WEB_DATABASE_NAME, 'zheyican-web-storage', 'Default IndexedDB name must remain compatible with existing data');
assert.equal(WEB_PHOTO_REFERENCE_PREFIX, 'zheyican-photo:', 'Default photo URI prefix must remain compatible with existing data');
assert.equal(LAST_EXPORT_STORAGE_KEY, 'zheyican:last-export-at', 'Default last-export key must remain compatible with existing data');
assert.deepEqual(
  augReceipt.categorySummary.map((item) => `${item.id}:${item.count}`),
  ['breakfast:1', 'lunch:1', 'dinner:1'],
  'Default receipt summary must reflect configured categories (hiding 0-count optional snack)',
);

const customTheme = {
  ...appConfig,
  storageNamespace: 'zheyibei',
  appName: '这一杯',
  unitName: '杯',
  unitEn: 'CUPS',
  receipt: {
    ...appConfig.receipt,
    titleSuffix: '私人饮品小票',
    storeName: '这一杯',
    barcodePrefix: 'ZHEYIBEI',
  },
};
const customReceipt = buildMonthlyReceiptData(meals, '2026-08', undefined, customTheme);
assert.equal(customReceipt.title, '8月 · 私人饮品小票');
assert.equal(customReceipt.barcodeCode, 'ZHEYIBEI-202608');
assert.equal(buildReceiptFilename('2026-08', customTheme), 'zheyibei-receipt-2026-08.png');
assert.equal(buildPolaroidFilename(meals[1], 0, customTheme), 'zheyibei-polaroid-2026-08-18-1316.png');

// 7. UI contracts
const appSource = readFileSync(resolve(process.cwd(), 'App.tsx'), 'utf8');
const receiptRendererSource = readFileSync(resolve(process.cwd(), 'export/renderMonthlyReceipt.ts'), 'utf8');
const receiptModalSource = readFileSync(resolve(process.cwd(), 'export/MonthlyReceiptModal.tsx'), 'utf8');
const polaroidModalSource = readFileSync(resolve(process.cwd(), 'export/PolaroidModal.tsx'), 'utf8');

assert.ok(appSource.includes("from './config/appConfig'"), 'App.tsx must read theme copy and categories from appConfig');
assert.ok(appSource.includes('appConfig.categories.map'), 'Editor must render categories dynamically from appConfig');
assert.ok(appSource.includes('navDotActive'), 'Bottom nav must include active indicator dot');
assert.ok(appSource.includes('appConfig.copy.backup.exportArrow') && appSource.includes('appConfig.copy.backup.restoreArrow'), 'Backup screen must show clickable arrow hints from appConfig');
assert.ok(appSource.includes('appConfig.splashIndex'), 'Splash screen must read version mark from appConfig');
assert.ok(appSource.includes('searchIconRing') && appSource.includes('searchIconHandle'), 'History search bar must include magnifying glass icon');
assert.ok(appSource.includes('appConfig.copy.history.receiptEntry'), 'History screen must expose Monthly Receipt trigger from appConfig');
assert.ok(appSource.includes('appConfig.copy.history.polaroidEntry'), 'Meal cards must expose Polaroid trigger from appConfig');
assert.ok(!receiptRendererSource.includes('fillRect(PAD_X, 0,'), 'Receipt must not render a stray black rectangle at the top-left edge');
assert.ok(receiptModalSource.includes("WebkitTouchCallout: 'default'"), 'Receipt preview must support iOS Safari long-press save');
assert.ok(polaroidModalSource.includes("WebkitTouchCallout: 'default'"), 'Polaroid preview must support iOS Safari long-press save');
assert.ok(receiptModalSource.includes('env(safe-area-inset-top)') && receiptModalSource.includes('env(safe-area-inset-bottom)'), 'Receipt overlay must clear iOS PWA top status bar and bottom home indicator');
assert.ok(polaroidModalSource.includes('env(safe-area-inset-top)') && polaroidModalSource.includes('env(safe-area-inset-bottom)'), 'Polaroid overlay must clear iOS PWA top status bar and bottom home indicator');
assert.ok(!receiptModalSource.includes('<Modal') && !polaroidModalSource.includes('<Modal'), 'Export overlays must render in-tree instead of RNW Modal portal so iOS share return never locks back navigation');
assert.ok(!polaroidModalSource.includes('暖光胶片感'), 'Warm film toggle must be removed from PolaroidModal');
assert.ok(!polaroidModalSource.includes('显示具体时间'), 'Show-time toggle must be removed from PolaroidModal');
assert.ok(polaroidModalSource.includes('胶片质感'), 'PolaroidModal must expose 胶片质感 switch');
assert.deepEqual(
  POLAROID_BACKDROP_OPTIONS.map((item) => item.label),
  ['纯相纸', '同图散景', '素白装裱'],
  'Polaroid backdrop segmented control must expose the exact 3 single-layer options',
);
const pureFrame = computePolaroidFrameLayout('pure');
assert.equal(pureFrame.canvasWidth, 420);
assert.equal(pureFrame.canvasHeight, 512);
const bokehFrame = computePolaroidFrameLayout('bokeh');
assert.equal(bokehFrame.canvasWidth, 420);
assert.equal(bokehFrame.canvasHeight, 560, '3:4 backdrop canvas must be 420x560 (1260x1680 at 3x)');
assert.equal(Math.round(bokehFrame.cardWidth * 3), 984, 'Polaroid card width must occupy ~78% (984px at 3x)');
assert.ok(
  bokehFrame.cardY < (bokehFrame.canvasHeight - bokehFrame.cardHeight) / 2,
  'Polaroid card on 3:4 backdrop must sit slightly above geometric center',
);

console.log('meal export, appConfig theming and UI polish tests passed');
