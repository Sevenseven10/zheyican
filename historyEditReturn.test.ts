import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { mealTypeForHour, mealTypeForTime, resolveMealTypeOnTimeChange } from './domain/meal';

// 1. Hour-to-meal-type boundaries
assert.equal(mealTypeForHour(0), '早餐');
assert.equal(mealTypeForHour(9), '早餐');
assert.equal(mealTypeForHour(10), '午餐');
assert.equal(mealTypeForHour(13), '午餐');
assert.equal(mealTypeForHour(14), '晚餐');
assert.equal(mealTypeForHour(20), '晚餐');
assert.equal(mealTypeForHour(21), '加餐');
assert.equal(mealTypeForHour(23), '加餐');

// 2. Time-string parsing & invalid input safety
assert.equal(mealTypeForTime('08:15'), '早餐');
assert.equal(mealTypeForTime('12:30'), '午餐');
assert.equal(mealTypeForTime('18:45'), '晚餐');
assert.equal(mealTypeForTime('22:30'), '加餐');
assert.equal(mealTypeForTime(''), null);
assert.equal(mealTypeForTime('25:00'), null);
assert.equal(mealTypeForTime('12:60'), null);
assert.equal(mealTypeForTime('12:3'), null);

// 3. New meal auto-syncs meal type when user changes time before manual selection
assert.equal(
  resolveMealTypeOnTimeChange({
    isEditing: false,
    hasManualTypeSelection: false,
    currentType: '加餐',
    nextMealTime: '12:30',
  }),
  '午餐',
  'New meal opened at night should sync to 午餐 when time changes to 12:30',
);
assert.equal(
  resolveMealTypeOnTimeChange({
    isEditing: false,
    hasManualTypeSelection: false,
    currentType: '午餐',
    nextMealTime: '08:00',
  }),
  '早餐',
  'New meal should continue syncing to 早餐 before manual selection',
);
assert.equal(
  resolveMealTypeOnTimeChange({
    isEditing: false,
    hasManualTypeSelection: false,
    currentType: '早餐',
    nextMealTime: '22:30',
  }),
  '加餐',
  'New meal should sync to 加餐 when time changes to 22:30',
);

// 4. Manual meal type selection must never be overwritten by subsequent time edits
assert.equal(
  resolveMealTypeOnTimeChange({
    isEditing: false,
    hasManualTypeSelection: true,
    currentType: '加餐',
    nextMealTime: '12:30',
  }),
  '加餐',
  'Manual meal type selection must be preserved when time changes',
);

// 5. Editing an existing meal must not silently overwrite its stored meal type on time edit
assert.equal(
  resolveMealTypeOnTimeChange({
    isEditing: true,
    hasManualTypeSelection: false,
    currentType: '加餐',
    nextMealTime: '12:30',
  }),
  '加餐',
  'Editing an existing meal must not auto-overwrite its meal type',
);

// 6. Invalid partial time input keeps current meal type
assert.equal(
  resolveMealTypeOnTimeChange({
    isEditing: false,
    hasManualTypeSelection: false,
    currentType: '晚餐',
    nextMealTime: '',
  }),
  '晚餐',
  'Empty/invalid time must preserve current meal type',
);

// 7. Structural regression checks on App.tsx: History view/scroll preservation & time-type sync wiring
const app = readFileSync(resolve(process.cwd(), 'App.tsx'), 'utf8');
assert.match(app, /const \[historyView, setHistoryView\] = useState<HistoryViewState>/, 'App must own History view state across Add/Edit navigation');
assert.match(app, /const historyScrollYRef = useRef\(0\)/, 'App must persist History scrollY across unmount/remount');
assert.match(app, /pendingScrollRestoreRef/, 'History must restore saved scrollY on remount');
assert.match(app, /captureScrollPosition\(\);\s*onEdit\(meal\)/, 'History must capture live scroll position right before opening edit');
assert.match(app, /onTimeChange=\{handleTimeChange\}/, 'AddMeal must wire time edits through handleTimeChange');
assert.match(app, /handleTypeSelect\(item\)/, 'AddMeal must record manual meal type selection');

console.log('history edit return & meal-time type sync tests passed');
