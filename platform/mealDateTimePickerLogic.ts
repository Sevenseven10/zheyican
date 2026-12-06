import { isValidMealDate, isValidMealTime } from '../domain/meal';

export const HOURS = Array.from({ length: 24 }, (_, hour) => hour);
export const MINUTES = Array.from({ length: 60 }, (_, minute) => minute);

const pad = (value: number) => String(value).padStart(2, '0');

export function parseDateToMonth(dateStr: string, fallback = new Date()): Date {
  if (!isValidMealDate(dateStr)) return new Date(fallback.getFullYear(), fallback.getMonth(), 1, 12);
  const [year, month] = dateStr.trim().split('-').map(Number);
  return new Date(year, month - 1, 1, 12);
}

export function parseTimeParts(timeStr: string, fallback = new Date()): { hour: number; minute: number } {
  if (!isValidMealTime(timeStr)) return { hour: fallback.getHours(), minute: fallback.getMinutes() };
  const [hour, minute] = timeStr.trim().split(':').map(Number);
  return { hour, minute };
}

export function formatTimeParts(hour: number, minute: number): string {
  const safeHour = ((Math.floor(hour) % 24) + 24) % 24;
  const safeMinute = ((Math.floor(minute) % 60) + 60) % 60;
  return `${pad(safeHour)}:${pad(safeMinute)}`;
}

export function wheelIndexFromOffset(offsetY: number, itemHeight: number, itemCount: number): number {
  if (!(itemHeight > 0) || itemCount <= 0 || !Number.isFinite(offsetY)) return 0;
  const raw = Math.round(offsetY / itemHeight);
  return Math.min(itemCount - 1, Math.max(0, raw));
}

export function formatDisplayDate(dateStr: string): string {
  return isValidMealDate(dateStr) ? dateStr.trim().replace(/-/g, '/') : dateStr;
}
