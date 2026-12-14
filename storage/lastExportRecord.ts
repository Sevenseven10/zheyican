import { appConfig } from '../config/appConfig';

export const LAST_EXPORT_STORAGE_KEY = `${appConfig.storageNamespace}:last-export-at`;

type StorageLike = Pick<Storage, 'getItem' | 'setItem'>;

const pad = (value: number) => String(value).padStart(2, '0');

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

export function isValidIsoTimestamp(value: unknown): value is string {
  if (typeof value !== 'string' || !value.trim()) return false;
  return !Number.isNaN(new Date(value).getTime());
}

export function readLastExportAt(storage?: StorageLike | null): string | null {
  const store = resolveStorage(storage);
  if (!store) return null;
  try {
    const raw = store.getItem(LAST_EXPORT_STORAGE_KEY);
    return isValidIsoTimestamp(raw) ? raw : null;
  } catch {
    return null;
  }
}

export function writeLastExportAt(isoTimestamp: string, storage?: StorageLike | null): string | null {
  if (!isValidIsoTimestamp(isoTimestamp)) return null;
  const store = resolveStorage(storage);
  if (store) {
    try {
      store.setItem(LAST_EXPORT_STORAGE_KEY, isoTimestamp);
    } catch {
      // Storage quota or private mode failure must not break export completion.
    }
  }
  return isoTimestamp;
}

export function formatLastExportLabel(isoTimestamp: string | null): string {
  if (!isValidIsoTimestamp(isoTimestamp)) return '最近导出：从未导出';
  const date = new Date(isoTimestamp);
  return `最近导出：${date.getFullYear()}年${date.getMonth() + 1}月${date.getDate()}日 ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}
