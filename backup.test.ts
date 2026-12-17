import type { StoredWebMeal, StoredWebPhoto } from './storage/web/indexedDbRepositories';
import {
  areStoredMealContentsEquivalent,
  areStoredMealsSemanticallyEqual,
} from './storage/web/indexedDbRepositories';
import {
  createBackupPart,
  DOWNLOAD_REVOKE_DELAY_MS,
  isAbortError,
  planBackup,
  restoreValidatedParts,
  saveBackupPart,
  validateRestore,
} from './storage/web/backup';

function assert(value: unknown, message: string): asserts value { if (!value) throw new Error(message); }
const meal = (id: string, photoId: string): StoredWebMeal => ({ id, createdAt: '2025-12-31T23:59:00.000Z', mealDate: '2025-12-31', mealTime: '23:59', mealType: '晚餐', foodText: id, note: '保留备注', photos: [{ photoId, originalWidth: 12, originalHeight: 34, scale: 1.2, offsetX: 0.1, offsetY: -0.2 }] });

function source(meals: StoredWebMeal[], photos: StoredWebPhoto[]) {
  return {
    async listStoredMeals() { return meals.map((item) => structuredClone(item)); },
    async getStoredPhoto(id: string) { return photos.find((item) => item.photoId === id) ?? null; },
    async importBackupPart(incomingMeals: StoredWebMeal[], incomingPhotos: StoredWebPhoto[]) {
      let added = 0; let skipped = 0; let conflicts = 0; let photosAdded = 0;
      for (const photo of incomingPhotos) if (!photos.some((item) => item.photoId === photo.photoId)) { photos.push(photo); photosAdded++; }
      for (const item of incomingMeals) {
        const existing = meals.find((value) => value.id === item.id);
        if (existing) {
          if (areStoredMealsSemanticallyEqual(existing, item)) skipped++;
          else conflicts++;
        } else if (meals.some((candidate) => areStoredMealContentsEquivalent(candidate, item))) {
          skipped++;
        } else {
          meals.push(item);
          added++;
        }
      }
      return { added, skipped, conflicts, photosAdded };
    },
  };
}

async function run() {
  const photos: StoredWebPhoto[] = [{ photoId: 'p1', blob: new Blob(['photo'], { type: 'image/jpeg' }), mimeType: 'image/jpeg', originalWidth: 12, originalHeight: 34, size: 5, createdAt: '2026-01-01T00:00:00.000Z' }];
  const originalMeals = [meal('m1', 'p1')]; const original = source(originalMeals, photos);
  const emptyPlan = await planBackup(source([], [])); assert(emptyPlan.parts.length === 1, '0 Meal backup must create one valid part');
  const plan = await planBackup(original, 1); assert(plan.parts.length === 1, 'A single oversized Meal must remain unsplit');
  const part = await createBackupPart(original, plan, 0); const file = new File([part.blob], part.filename, { type: 'application/zip' });
  const valid = await validateRestore([file]); assert(valid.length === 1, 'Valid backup failed prevalidation');
  const targetMeals: StoredWebMeal[] = []; const targetPhotos: StoredWebPhoto[] = []; const target = source(targetMeals, targetPhotos);
  const first = await restoreValidatedParts(target, valid); assert(first.added === 1 && targetMeals[0].note === '保留备注' && targetMeals[0].photos[0].scale === 1.2 && targetPhotos[0].mimeType === 'image/jpeg', 'Restore did not preserve Meal/photo data');
  const repeat = await restoreValidatedParts(target, valid); assert(repeat.skipped === 1 && targetMeals.length === 1, 'Duplicate restore was not idempotent');
  targetMeals[0] = { ...targetMeals[0], foodText: 'local conflict' }; const conflict = await restoreValidatedParts(target, valid); assert(conflict.conflicts === 1 && targetMeals[0].foodText === 'local conflict', 'Conflict overwrote local Meal');
  let failed = false; try { await validateRestore([new File([new Blob(['bad'])], 'bad.zip')]); } catch { failed = true; } assert(failed, 'Corrupt ZIP passed validation');
  const multiPhotos: StoredWebPhoto[] = [
    { ...photos[0], photoId: 'p2', blob: new Blob(['two'], { type: 'image/png' }), mimeType: 'image/png', size: 3 },
  ];
  const multi = source([meal('m1', 'p1'), meal('m2', 'p2')], [...photos, ...multiPhotos]);
  const multiPlan = await planBackup(multi, 8); assert(multiPlan.parts.length === 2, 'Small target did not create multiple parts');
  const files = await Promise.all(multiPlan.parts.map(async (_, index) => { const output = await createBackupPart(multi, multiPlan, index); return new File([output.blob], output.filename); }));
  assert((await validateRestore(files)).length === 2, 'Multiple backup parts did not validate');
  for (const invalid of [files.slice(0, 1), [files[0], files[0]]]) { let rejected = false; try { await validateRestore(invalid); } catch { rejected = true; } assert(rejected, 'Missing or duplicate part passed validation'); }

  // Semantic conflict comparison: key order & normalized defaults must be skipped, not flagged as conflict
  const baseMeal = meal('m-sem', 'p1');
  const reorderedSameMeal: StoredWebMeal = {
    photos: [{ offsetY: -0.2, offsetX: 0.1, scale: 1.2, rotation: 0, originalHeight: 34, originalWidth: 12, photoId: 'p1' }],
    note: '保留备注',
    foodText: 'm-sem',
    mealType: '晚餐',
    mealTime: '23:59',
    mealDate: '2025-12-31',
    createdAt: '2025-12-31T23:59:00.000Z',
    id: 'm-sem',
  };
  assert(areStoredMealsSemanticallyEqual(baseMeal, reorderedSameMeal), 'Reordered keys and rotation=0 vs undefined must be semantically equal');
  assert(
    areStoredMealsSemanticallyEqual({ ...baseMeal, note: null }, { ...baseMeal, note: '' }),
    'Empty note and null note must be semantically equal',
  );
  assert(
    !areStoredMealsSemanticallyEqual(baseMeal, { ...baseMeal, foodText: '已编辑菜名' }),
    'Edited foodText must be treated as conflict',
  );

  // Duplicate content under a different ID must be deduplicated cleanly without creating duplicate entries
  const dedupTargetMeals = [baseMeal];
  const dedupTargetPhotos = [...photos];
  const dedupSource = source(dedupTargetMeals, dedupTargetPhotos);
  const dupContentMeal: StoredWebMeal = { ...baseMeal, id: 'm-sem-different-id', createdAt: '2026-01-02T00:00:00.000Z' };
  const dedupResult = await dedupSource.importBackupPart([dupContentMeal], photos);
  assert(dedupResult.skipped === 1 && dedupResult.added === 0 && dedupTargetMeals.length === 1, 'Duplicate content with different ID must be skipped');

  // AbortError detection & propagation during file read
  const abortErr = Object.assign(new Error('The user aborted a request.'), { name: 'AbortError' });
  assert(isAbortError(abortErr), 'AbortError must be recognized');
  assert(!isAbortError(new Error('other')), 'Non-AbortError must not match isAbortError');
  const abortingFile = {
    name: 'aborted.zip',
    async arrayBuffer() { throw abortErr; },
  } as unknown as File;
  let caughtRestoreError: unknown = null;
  try { await validateRestore([abortingFile]); } catch (err) { caughtRestoreError = err; }
  assert(isAbortError(caughtRestoreError), 'validateRestore must propagate AbortError without wrapping as corrupt file');

  // saveBackupPart: AbortError on navigator.share returns 'cancelled'
  assert(DOWNLOAD_REVOKE_DELAY_MS === 5000, 'Download revoke delay must default to 5000ms for iOS Safari');
  const originalNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  const originalDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
  const originalCreateObjectURL = URL.createObjectURL;
  const originalRevokeObjectURL = URL.revokeObjectURL;
  try {
    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      value: {
        canShare: () => true,
        share: async () => { throw abortErr; },
      },
    });
    const shareOutcome = await saveBackupPart(file);
    assert(shareOutcome === 'cancelled', 'User-cancelled navigator.share must return cancelled');

    // saveBackupPart: fallback <a> must append to DOM, click, then remove & revoke after delay
    Object.defineProperty(globalThis, 'navigator', { configurable: true, value: {} });
    let appended = false;
    let clicked = false;
    let removed = false;
    let revokedUrl: string | null = null;
    const fakeLink = {
      href: '',
      download: '',
      rel: '',
      style: { display: '' },
      click() { assert(appended, 'Download anchor must be mounted to DOM before click()'); clicked = true; },
      remove() { removed = true; },
    };
    Object.defineProperty(globalThis, 'document', {
      configurable: true,
      value: {
        createElement(tag: string) { assert(tag === 'a', 'Must create anchor element'); return fakeLink; },
        body: { appendChild(node: unknown) { assert(node === fakeLink, 'Must append anchor to body'); appended = true; } },
      },
    });
    URL.createObjectURL = () => 'blob:mock-backup';
    URL.revokeObjectURL = (url: string) => { revokedUrl = url; };

    const downloadOutcome = await saveBackupPart(file, { revokeDelayMs: 25 });
    assert(downloadOutcome === 'saved' && appended && clicked, 'Fallback download must mount and click anchor');
    assert(revokedUrl === null && !removed, 'Object URL and anchor must NOT be revoked synchronously');
    await new Promise((resolve) => setTimeout(resolve, 50));
    assert(revokedUrl === 'blob:mock-backup' && removed, 'Object URL and anchor must be cleaned up after delay');
  } finally {
    if (originalNavigator) Object.defineProperty(globalThis, 'navigator', originalNavigator);
    else delete (globalThis as { navigator?: unknown }).navigator;
    if (originalDocument) Object.defineProperty(globalThis, 'document', originalDocument);
    else delete (globalThis as { document?: unknown }).document;
    URL.createObjectURL = originalCreateObjectURL;
    URL.revokeObjectURL = originalRevokeObjectURL;
  }

  console.log('backup core tests passed');
}
run().catch((error) => { throw error; });
