import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  formatDisplayDate,
  formatTimeParts,
  HOURS,
  MINUTES,
  parseDateToMonth,
  parseTimeParts,
  wheelIndexFromOffset,
} from './platform/mealDateTimePickerLogic';

// 1. Date parsing and display formatting
const oct = parseDateToMonth('2026-10-17');
assert.equal(oct.getFullYear(), 2026);
assert.equal(oct.getMonth(), 9);
assert.equal(oct.getDate(), 1);
const fallback = parseDateToMonth('invalid-date', new Date(2026, 11, 6, 12));
assert.equal(fallback.getFullYear(), 2026);
assert.equal(fallback.getMonth(), 11);
assert.equal(formatDisplayDate('2026-12-06'), '2026/12/06');

// 2. Time parsing, formatting, and wheel scroll offset clamping
assert.equal(HOURS.length, 24);
assert.equal(MINUTES.length, 60);
assert.deepEqual(parseTimeParts('17:04'), { hour: 17, minute: 4 });
assert.deepEqual(parseTimeParts('bad', new Date(2026, 11, 6, 8, 15)), { hour: 8, minute: 15 });
assert.equal(formatTimeParts(7, 5), '07:05');
assert.equal(formatTimeParts(23, 59), '23:59');
assert.equal(wheelIndexFromOffset(0, 44, 24), 0);
assert.equal(wheelIndexFromOffset(44 * 17, 44, 24), 17);
assert.equal(wheelIndexFromOffset(44 * 17 + 18, 44, 24), 17);
assert.equal(wheelIndexFromOffset(44 * 17 + 25, 44, 24), 18);
assert.equal(wheelIndexFromOffset(-100, 44, 24), 0);
assert.equal(wheelIndexFromOffset(99999, 44, 24), 23);
assert.equal(wheelIndexFromOffset(99999, 44, 60), 59);

// 3. Uses floating darkroom Modal (not inline space-consuming layout or native white/blue HTML inputs)
const webEntry = readFileSync(resolve(process.cwd(), 'platform/mealDateTimeFields.web.tsx'), 'utf8');
const pickerSource = readFileSync(resolve(process.cwd(), 'platform/MealDateTimePicker.tsx'), 'utf8');
assert.ok(!webEntry.includes('type="date"') && !webEntry.includes('type="time"'), 'Web date/time fields must not use native HTML date/time popovers');
assert.ok(!pickerSource.includes('<input'), 'Custom darkroom picker must not use raw HTML input controls');
assert.ok(pickerSource.includes('<Modal'), 'Date and time pickers must open in a floating Modal popover without pushing form layout');
assert.ok(pickerSource.includes('buildCalendarMonth'), 'Date modal must share the History calendar grid algorithm');
assert.ok(pickerSource.includes('WheelColumn'), 'Time modal must use the dual-column wheel interaction');

console.log('meal date-time picker tests passed');
