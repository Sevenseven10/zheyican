import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  hasUnsavedMealChanges,
  isValidMealDate,
  isValidMealTime,
  MAX_MEAL_PHOTOS,
  remainingPhotoSlots,
  type MealFormSnapshot,
  type PhotoComposition,
} from './domain/meal';

// 1. Strict meal date validation
assert.equal(isValidMealDate('2026-10-17'), true);
assert.equal(isValidMealDate('2024-02-29'), true, 'Leap year Feb 29 must be valid');
assert.equal(isValidMealDate('2000-02-29'), true, 'Century leap year Feb 29 must be valid');
assert.equal(isValidMealDate('1900-01-01'), true);
assert.equal(isValidMealDate('2100-12-31'), true);
assert.equal(isValidMealDate('2026-02-29'), false, 'Non-leap year Feb 29 must be rejected');
assert.equal(isValidMealDate('2026-02-31'), false, 'Feb 31 must be rejected');
assert.equal(isValidMealDate('2026-04-31'), false, 'Apr 31 must be rejected');
assert.equal(isValidMealDate('2026-13-01'), false, 'Month 13 must be rejected');
assert.equal(isValidMealDate('2026-00-10'), false, 'Month 0 must be rejected');
assert.equal(isValidMealDate('2026-10-00'), false, 'Day 0 must be rejected');
assert.equal(isValidMealDate('1899-12-31'), false, 'Year below 1900 must be rejected');
assert.equal(isValidMealDate('2101-01-01'), false, 'Year above 2100 must be rejected');
assert.equal(isValidMealDate('2026/10/17'), false);
assert.equal(isValidMealDate(''), false);

// 2. Strict meal time validation
assert.equal(isValidMealTime('00:00'), true);
assert.equal(isValidMealTime('09:05'), true);
assert.equal(isValidMealTime('12:30'), true);
assert.equal(isValidMealTime('23:59'), true);
assert.equal(isValidMealTime('24:00'), false, '24:00 must be rejected');
assert.equal(isValidMealTime('25:99'), false, '25:99 must be rejected');
assert.equal(isValidMealTime('12:60'), false, 'Minute 60 must be rejected');
assert.equal(isValidMealTime('9:05'), false, 'Unpadded hour must be rejected');
assert.equal(isValidMealTime(''), false);

// 3. Remaining photo slot calculation
assert.equal(MAX_MEAL_PHOTOS, 6);
assert.equal(remainingPhotoSlots(0), 6);
assert.equal(remainingPhotoSlots(4), 2);
assert.equal(remainingPhotoSlots(6), 0);
assert.equal(remainingPhotoSlots(8), 0);
assert.equal(remainingPhotoSlots(-2), 6);

// 4. Unsaved changes detection
const photoA: PhotoComposition = { uri: 'zheyican-photo:a', originalWidth: 0, originalHeight: 0, scale: 1, offsetX: 0, offsetY: 0 };
const photoB: PhotoComposition = { uri: 'zheyican-photo:b', originalWidth: 100, originalHeight: 200, scale: 1, offsetX: 0, offsetY: 0 };
const base: MealFormSnapshot = {
  food: '牛肉面',
  note: '',
  type: '午餐',
  mealDate: '2026-10-17',
  mealTime: '12:30',
  photos: [photoA],
};

assert.equal(hasUnsavedMealChanges(base, { ...base, photos: [{ ...photoA }] }), false, 'Unchanged form must not be dirty');
assert.equal(
  hasUnsavedMealChanges(base, { ...base, photos: [{ ...photoA, originalWidth: 1200, originalHeight: 900 }] }),
  false,
  'Resolving intrinsic image dimensions on load must not mark form dirty',
);
assert.equal(
  hasUnsavedMealChanges(base, { ...base, photos: [{ ...photoA, rotation: 0 }] }),
  false,
  'Undefined and 0 rotation must compare equal',
);
assert.equal(hasUnsavedMealChanges(base, { ...base, food: '牛肉面 加蛋' }), true, 'Food text edit must mark form dirty');
assert.equal(hasUnsavedMealChanges(base, { ...base, note: '微辣' }), true, 'Note edit must mark form dirty');
assert.equal(hasUnsavedMealChanges(base, { ...base, type: '晚餐' }), true, 'Meal type edit must mark form dirty');
assert.equal(hasUnsavedMealChanges(base, { ...base, mealDate: '2026-10-18' }), true, 'Meal date edit must mark form dirty');
assert.equal(hasUnsavedMealChanges(base, { ...base, mealTime: '13:00' }), true, 'Meal time edit must mark form dirty');
assert.equal(hasUnsavedMealChanges(base, { ...base, photos: [photoA, photoB] }), true, 'Adding a photo must mark form dirty');
assert.equal(hasUnsavedMealChanges(base, { ...base, photos: [] }), true, 'Removing a photo must mark form dirty');
assert.equal(hasUnsavedMealChanges({ ...base, photos: [photoA, photoB] }, { ...base, photos: [photoB, photoA] }), true, 'Reordering photos must mark form dirty');
assert.equal(hasUnsavedMealChanges(base, { ...base, photos: [{ ...photoA, rotation: 1 }] }), true, 'Rotating photo must mark form dirty');
assert.equal(hasUnsavedMealChanges(base, { ...base, photos: [{ ...photoA, scale: 1.5 }] }), true, 'Scaling photo must mark form dirty');
assert.equal(hasUnsavedMealChanges(base, { ...base, photos: [{ ...photoA, offsetX: 0.2 }] }), true, 'Panning photo must mark form dirty');

// 5. App.tsx and platform adapters wiring checks
const app = readFileSync(resolve(process.cwd(), 'App.tsx'), 'utf8');
const webDiscard = readFileSync(resolve(process.cwd(), 'platform/confirmDiscard.web.ts'), 'utf8');
const nativeDiscard = readFileSync(resolve(process.cwd(), 'platform/confirmDiscard.ts'), 'utf8');
const webNotice = readFileSync(resolve(process.cwd(), 'platform/showNotice.web.ts'), 'utf8');
const nativeNotice = readFileSync(resolve(process.cwd(), 'platform/showNotice.ts'), 'utf8');

assert.match(app, /const withPhotoPickLock = async/, 'AddMeal must guard photo picking/camera with a shared concurrency lock');
assert.match(app, /const choose = async \(\) => \{\s*await withPhotoPickLock/, 'Photo chooser must acquire the shared pick lock');
assert.match(app, /const openCamera = async \(\) => \{\s*await withPhotoPickLock/, 'Camera entry must acquire the shared pick lock');
assert.match(app, /const persistWebPhotos = async[\s\S]*?remainingPhotoSlots\(photosRef\.current\.length\)[\s\S]*?const toPersist = assets\.slice\(0, slots\)[\s\S]*?for \(const asset of toPersist\)/, 'Web photo persistence must clamp to remaining slots before writing to IndexedDB');
assert.match(app, /const persistPhotos = async[\s\S]*?remainingPhotoSlots\(photosRef\.current\.length\)[\s\S]*?const toPersist = assets\.slice\(0, slots\)/, 'Native photo persistence must clamp to remaining slots before writing files');
assert.match(app, /if \(!isValidMealDate\(mealDate\) \|\| !isValidMealTime\(mealTime\)\) return showNotice/, 'Save must validate date/time strictly and surface a platform notice');
assert.match(app, /if \(hasUnsavedMealChanges\(initialSnapshot,[\s\S]*?&& !await confirmDiscard\(\)\) return;/, 'Cancel must prompt only when unsaved edits exist');
assert.match(webDiscard, /window\.confirm\(/, 'Web discard confirmation must use window.confirm');
assert.match(nativeDiscard, /Alert\.alert\(/, 'Native discard confirmation must use Alert.alert');
assert.match(webNotice, /window\.alert\(/, 'Web notice must use window.alert instead of silent RNW Alert.alert');
assert.match(nativeNotice, /Alert\.alert\(/, 'Native notice must use Alert.alert');

console.log('entry integrity tests passed');
