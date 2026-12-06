import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  formatLastExportLabel,
  LAST_EXPORT_STORAGE_KEY,
  readLastExportAt,
  writeLastExportAt,
} from './storage/lastExportRecord';

function createMemoryStorage() {
  const data = new Map<string, string>();
  return {
    getItem(key: string) { return data.get(key) ?? null; },
    setItem(key: string, value: string) { data.set(key, value); },
  };
}

// 1. Default state when never exported
const storage = createMemoryStorage();
assert.equal(readLastExportAt(storage), null, 'Empty storage must return null');
assert.equal(formatLastExportLabel(null), '最近导出：从未导出', 'Default label must say 从未导出');

// 2. Writing and reading a valid export timestamp
const sampleDate = new Date(2026, 9, 17, 9, 5, 0);
const sampleIso = sampleDate.toISOString();
const persisted = writeLastExportAt(sampleIso, storage);
assert.equal(persisted, sampleIso, 'Valid timestamp should be returned');
assert.equal(storage.getItem(LAST_EXPORT_STORAGE_KEY), sampleIso, 'Timestamp should be saved under expected key');
assert.equal(readLastExportAt(storage), sampleIso, 'Persisted timestamp should be read back');
assert.equal(formatLastExportLabel(sampleIso), '最近导出：2026年10月17日 09:05', 'Formatted export label must use local date and padded time');

// 3. Invalid or corrupt stored values fall back cleanly
storage.setItem(LAST_EXPORT_STORAGE_KEY, 'not-a-date');
assert.equal(readLastExportAt(storage), null, 'Corrupt stored value must be treated as null');
assert.equal(formatLastExportLabel('not-a-date'), '最近导出：从未导出', 'Invalid timestamp must fall back to 从未导出');
assert.equal(writeLastExportAt('invalid', storage), null, 'Invalid timestamp must not be written');

// 4. Storage unavailable or throwing must not crash backup completion
const throwingStorage = {
  getItem() { throw new Error('blocked'); },
  setItem() { throw new Error('quota'); },
};
assert.equal(readLastExportAt(throwingStorage), null, 'Throwing getItem must return null');
assert.equal(writeLastExportAt(sampleIso, throwingStorage), sampleIso, 'Throwing setItem must not throw');
assert.equal(readLastExportAt(null), null, 'Null storage must return null');
assert.equal(writeLastExportAt(sampleIso, null), sampleIso, 'Null storage write must still return timestamp');

// 5. App.tsx wiring checks: uses 最近导出, resets backupPlan on completion and exit
const app = readFileSync(resolve(process.cwd(), 'App.tsx'), 'utf8');
assert.ok(!app.includes('最近备份：从未备份'), 'Hardcoded 最近备份：从未备份 must be removed');
assert.ok(app.includes('formatLastExportLabel(lastExportAt)'), 'DataBackup must render formatted last export label');
assert.match(app, /writeLastExportAt\(new Date\(\)\.toISOString\(\)\)[\s\S]*?resetBackupPlan\(\)/, 'Final export part must persist timestamp and reset backup plan');
assert.match(app, /const closeDetail = \(\) => \{[\s\S]*?resetBackupPlan\(\);[\s\S]*?setDetail\(null\)/, 'Exiting backup detail must clear incomplete backup plan');
assert.match(app, /const openDetail = [\s\S]*?resetBackupPlan\(\);/, 'Opening backup detail must start from a clean backup plan');

console.log('last export status tests passed');
