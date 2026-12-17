import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  BACKUP_REMINDER_DISMISSED_STORAGE_KEY,
  BACKUP_REMINDER_INTERVAL_DAYS,
  ensureFirstRecordAt,
  FIRST_RECORD_STORAGE_KEY,
  readFirstRecordAt,
  readReminderDismissedAt,
  shouldShowBackupReminder,
  writeFirstRecordAt,
  writeReminderDismissedAt,
} from './storage/backupReminder';
import { writeLastExportAt } from './storage/lastExportRecord';

const DAY_MS = 24 * 60 * 60 * 1000;

function createMemoryStorage() {
  const data = new Map<string, string>();
  return {
    getItem(key: string) { return data.get(key) ?? null; },
    setItem(key: string, value: string) { data.set(key, value); },
  };
}

const nowMs = Date.UTC(2026, 11, 17, 9, 0, 0);
const daysAgo = (days: number) => new Date(nowMs - days * DAY_MS).toISOString();

// 1. No meals -> never show reminder
assert.equal(
  shouldShowBackupReminder({
    meals: [],
    firstRecordAt: daysAgo(30),
    lastExportAt: null,
    dismissedAt: null,
    now: nowMs,
  }),
  false,
  'Must not show reminder when there are no meals',
);

// 2. Never backed up: 14 days -> hidden, 15 days -> shown
assert.equal(
  shouldShowBackupReminder({
    meals: [{ createdAt: daysAgo(14) }],
    firstRecordAt: daysAgo(14),
    lastExportAt: null,
    dismissedAt: null,
    now: nowMs,
  }),
  false,
  'Must not show reminder before 15 days since first record',
);

assert.equal(
  shouldShowBackupReminder({
    meals: [{ createdAt: daysAgo(BACKUP_REMINDER_INTERVAL_DAYS) }],
    firstRecordAt: daysAgo(BACKUP_REMINDER_INTERVAL_DAYS),
    lastExportAt: null,
    dismissedAt: null,
    now: nowMs,
  }),
  true,
  'Must show reminder once 15 days have elapsed since first record with at least 1 meal',
);

// 3. Legacy users without stored firstRecordAt backfill from earliest meal
const storage = createMemoryStorage();
const backfilled = ensureFirstRecordAt(
  [{ createdAt: daysAgo(5) }, { createdAt: daysAgo(20) }, { createdAt: daysAgo(12) }],
  storage,
);
assert.equal(backfilled, daysAgo(20), 'Must backfill earliest meal createdAt');
assert.equal(storage.getItem(FIRST_RECORD_STORAGE_KEY), daysAgo(20), 'Backfilled firstRecordAt must persist');
assert.equal(
  shouldShowBackupReminder({
    meals: [{ createdAt: daysAgo(20) }],
    firstRecordAt: null,
    lastExportAt: null,
    dismissedAt: null,
    now: nowMs,
  }),
  true,
  'Must fall back to earliest meal createdAt even if firstRecordAt is null',
);

// Calling ensureFirstRecordAt again keeps existing stored firstRecordAt
writeFirstRecordAt(daysAgo(18), storage);
assert.equal(ensureFirstRecordAt([{ createdAt: daysAgo(30) }], storage), daysAgo(18));

// 4. Previously backed up: requires >= 15 days AND >= 1 new meal after lastExportAt
assert.equal(
  shouldShowBackupReminder({
    meals: [{ createdAt: daysAgo(20) }, { createdAt: daysAgo(10) }],
    firstRecordAt: daysAgo(40),
    lastExportAt: daysAgo(14),
    dismissedAt: null,
    now: nowMs,
  }),
  false,
  'Must not show reminder when last backup is less than 15 days ago',
);

assert.equal(
  shouldShowBackupReminder({
    meals: [{ createdAt: daysAgo(30) }, { createdAt: daysAgo(16) }],
    firstRecordAt: daysAgo(40),
    lastExportAt: daysAgo(16),
    dismissedAt: null,
    now: nowMs,
  }),
  false,
  'Must not show reminder when no new meal was added after last backup',
);

assert.equal(
  shouldShowBackupReminder({
    meals: [{ createdAt: daysAgo(30) }, { createdAt: daysAgo(3) }],
    firstRecordAt: daysAgo(40),
    lastExportAt: daysAgo(16),
    dismissedAt: null,
    now: nowMs,
  }),
  true,
  'Must show reminder when >= 15 days since last backup and at least 1 new meal was added',
);

// 5. Dismissing resets 15-day timer
const dismissed = writeReminderDismissedAt(daysAgo(14), storage);
assert.equal(dismissed, daysAgo(14));
assert.equal(storage.getItem(BACKUP_REMINDER_DISMISSED_STORAGE_KEY), daysAgo(14));
assert.equal(readReminderDismissedAt(storage), daysAgo(14));
assert.equal(
  shouldShowBackupReminder({
    meals: [{ createdAt: daysAgo(30) }, { createdAt: daysAgo(1) }],
    firstRecordAt: daysAgo(40),
    lastExportAt: daysAgo(20),
    dismissedAt: readReminderDismissedAt(storage),
    now: nowMs,
  }),
  false,
  'Must stay hidden within 15 days after manual dismiss',
);

assert.equal(
  shouldShowBackupReminder({
    meals: [{ createdAt: daysAgo(30) }, { createdAt: daysAgo(1) }],
    firstRecordAt: daysAgo(40),
    lastExportAt: daysAgo(20),
    dismissedAt: daysAgo(15),
    now: nowMs,
  }),
  true,
  'Must reappear once 15 days have passed since manual dismiss',
);

// 6. Completing a backup resets timer immediately
const exportedNow = writeLastExportAt(new Date(nowMs).toISOString(), storage);
assert.equal(
  shouldShowBackupReminder({
    meals: [{ createdAt: daysAgo(30) }, { createdAt: daysAgo(1) }],
    firstRecordAt: daysAgo(40),
    lastExportAt: exportedNow,
    dismissedAt: null,
    now: nowMs,
  }),
  false,
  'Completing backup must reset reminder timer immediately',
);

// 7. Resilient to corrupt or throwing storage
const throwingStorage = {
  getItem() { throw new Error('blocked'); },
  setItem() { throw new Error('quota'); },
};
assert.equal(readFirstRecordAt(throwingStorage), null);
assert.equal(readReminderDismissedAt(throwingStorage), null);
assert.equal(writeReminderDismissedAt(daysAgo(0), throwingStorage), daysAgo(0));
assert.equal(writeFirstRecordAt('invalid-date', storage), null);

// 8. App.tsx wiring verification
const app = readFileSync(resolve(process.cwd(), 'App.tsx'), 'utf8');
assert.ok(app.includes('shouldShowBackupReminder('), 'App.tsx must evaluate shouldShowBackupReminder');
assert.ok(app.includes('styles.backupReminderBar'), 'History must render backupReminderBar');
assert.ok(app.includes('writeReminderDismissedAt('), 'Dismiss action must persist dismissed timestamp');
assert.ok(app.includes('onBackupComplete={setLastExportAt}'), 'Completing backup must sync lastExportAt to App');

console.log('backup reminder tests passed');
