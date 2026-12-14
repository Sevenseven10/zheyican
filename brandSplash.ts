import { appConfig } from './config/appConfig';

export const BRAND_TITLE = appConfig.appName;
export const BRAND_SUBTITLE = appConfig.splashSubtitle;
export const SPLASH_MINIMUM_MS = 1200;
export const SPLASH_FADE_MS = 320;

export const remainingSplashTime = (startedAt: number, now: number) => Math.max(0, SPLASH_MINIMUM_MS - (now - startedAt));

export type InitializationResult<T> = { ok: true; data: T } | { ok: false; error: unknown };

export async function initializeWithMinimum<T>(
  initialize: () => Promise<void>,
  load: () => Promise<T>,
  startedAt = Date.now(),
  now: () => number = Date.now,
  wait: (milliseconds: number) => Promise<void> = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds)),
): Promise<InitializationResult<T>> {
  let result: InitializationResult<T>;
  try {
    await initialize();
    result = { ok: true, data: await load() };
  } catch (error) {
    result = { ok: false, error };
  }
  const remaining = remainingSplashTime(startedAt, now());
  if (remaining > 0) await wait(remaining);
  return result;
}
