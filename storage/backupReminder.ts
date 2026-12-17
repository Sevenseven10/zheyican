import { appConfig } from '../config/appConfig';
import type { Meal } from '../domain/meal';
import { isValidIsoTimestamp } from './lastExportRecord';

export const FIRST_RECORD_STORAGE_KEY = `${appConfig.storageNamespace}:first-record-at`;
export const BACKUP_REMINDER_DISMISSED_STORAGE_KEY = `${appConfig.storageNamespace}:backup-reminder-dismissed-at`;
export const BACKUP_REMINDER_INTERVAL_DAYS = 15;
export const BACKUP_REMINDER_INTERVAL_MS = BACKUP_REMINDER_INTERVAL_DAYS * 24 * 60 * 60 * 1000;

type StorageLike = Pick<Storage, 'getItem' | 'setItem'>;

function resolveStorage(storage?: StorageLike | null): StorageLike | null {
  if (storage !== undefined) return storage;
  try {
    return typeof globalThis !== 'undefined' && 'localStorage' in globalThis
      ? (globalThis.localStorage ?? null)
      : null;
  } catch {
    return null;
  }
}

function readIsoValue(key: string, storage?: StorageLike | null): string | null {
  const store = resolveStorage(storage);
  if (!store) return null;
  try {
    const raw = store.getItem(key);
    return isValidIsoTimestamp(raw) ? raw : null;
  } catch {
    return null;
  }
}

function writeIsoValue(key: string, isoTimestamp: string, storage?: StorageLike | null): string | null {
  if (!isValidIsoTimestamp(isoTimestamp)) return null;
  const store = resolveStorage(storage);
  if (store) {
    try {
      store.setItem(key, isoTimestamp);
    } catch {
      // Storage quota or private mode failure must not interrupt core meal or backup flows.
    }
  }
  return isoTimestamp;
}

export function readFirstRecordAt(storage?: StorageLike | null): string | null {
  return readIsoValue(FIRST_RECORD_STORAGE_KEY, storage);
}

export function writeFirstRecordAt(isoTimestamp: string, storage?: StorageLike | null): string | null {
  return writeIsoValue(FIRST_RECORD_STORAGE_KEY, isoTimestamp, storage);
}

export function readReminderDismissedAt(storage?: StorageLike | null): string | null {
  return readIsoValue(BACKUP_REMINDER_DISMISSED_STORAGE_KEY, storage);
}

export function writeReminderDismissedAt(isoTimestamp: string, storage?: StorageLike | null): string | null {
  return writeIsoValue(BACKUP_REMINDER_DISMISSED_STORAGE_KEY, isoTimestamp, storage);
}

export function findEarliestMealCreatedAt(meals: ReadonlyArray<Pick<Meal, 'createdAt'>>): string | null {
  let earliestIso: string | null = null;
  let earliestMs = Number.POSITIVE_INFINITY;
  for (const meal of meals) {
    if (!isValidIsoTimestamp(meal.createdAt)) continue;
    const ms = new Date(meal.createdAt).getTime();
    if (ms < earliestMs) {
      earliestMs = ms;
      earliestIso = meal.createdAt;
    }
  }
  return earliestIso;
}

/**
 * Ensures first-record timestamp is persisted once at least one meal exists.
 * For existing users without a stored key, backfills from the earliest meal's createdAt.
 */
export function ensureFirstRecordAt(
  meals: ReadonlyArray<Pick<Meal, 'createdAt'>>,
  storage?: StorageLike | null,
): string | null {
  const existing = readFirstRecordAt(storage);
  if (existing) return existing;
  const earliest = findEarliestMealCreatedAt(meals);
  if (!earliest) return null;
  return writeFirstRecordAt(earliest, storage);
}

export type BackupReminderInput = {
  meals: ReadonlyArray<Pick<Meal, 'createdAt'>>;
  firstRecordAt: string | null;
  lastExportAt: string | null;
  dismissedAt: string | null;
  now?: Date | number;
  intervalDays?: number;
};

export function shouldShowBackupReminder({
  meals,
  firstRecordAt,
  lastExportAt,
  dismissedAt,
  now = Date.now(),
  intervalDays = BACKUP_REMINDER_INTERVAL_DAYS,
}: BackupReminderInput): boolean {
  if (!meals.length) return false;
  const nowMs = typeof now === 'number' ? now : now.getTime();
  if (!Number.isFinite(nowMs)) return false;

  const intervalMs = Math.max(1, intervalDays) * 24 * 60 * 60 * 1000;

  // Respect manual dismissal within the reminder interval.
  if (isValidIsoTimestamp(dismissedAt)) {
    const dismissedMs = new Date(dismissedAt).getTime();
    if (nowMs - dismissedMs < intervalMs) return false;
  }

  const lastExportMs = isValidIsoTimestamp(lastExportAt) ? new Date(lastExportAt).getTime() : null;
  const effectiveFirstIso = isValidIsoTimestamp(firstRecordAt)
    ? firstRecordAt
    : findEarliestMealCreatedAt(meals);
  const effectiveFirstMs = effectiveFirstIso ? new Date(effectiveFirstIso).getTime() : null;

  const baselineMs = lastExportMs ?? effectiveFirstMs;
  if (baselineMs === null) return false;
  if (nowMs - baselineMs < intervalMs) return false;

  // Require at least 1 new meal since the last backup (or at least 1 meal overall when never backed up).
  if (lastExportMs === null) {
    return meals.length >= 1;
  }
  return meals.some((meal) => isValidIsoTimestamp(meal.createdAt) && new Date(meal.createdAt).getTime() > lastExportMs);
}
