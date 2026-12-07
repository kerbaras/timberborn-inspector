import type { GameClock } from './types';

/**
 * Finds the in-game clock in a save's singletons. Maps have none. Field names
 * vary by version, so this accepts the shapes seen so far and returns null otherwise.
 */
export function readClock(singletons: Record<string, unknown>): GameClock | null {
  for (const [name, value] of Object.entries(singletons)) {
    if (!/DayNight|GameCycle|TimeService|Calendar/i.test(name) || !value || typeof value !== 'object') continue;
    const o = value as Record<string, number>;
    const num = (k: string) => (typeof o[k] === 'number' ? o[k] : undefined);
    const day = num('DayNumber') ?? num('Day') ?? num('CycleDay');
    const partial = num('PartialDayNumber') ?? num('PartialDayNumberTotal');
    if (partial !== undefined) return { days: partial, source: name };
    if (day !== undefined) {
      const hours = num('HoursPassedToday') ?? num('Hours') ?? 0;
      const progress = num('DayProgress') ?? hours / 24;
      return { days: day + progress, source: name };
    }
  }
  return null;
}

/** Formats a value in fractional game days as `day N, HH:MM`. */
export function formatGameDays(days: number): string {
  const d = Math.floor(days);
  const minutes = Math.round((days - d) * 24 * 60);
  const hh = String(Math.floor(minutes / 60) % 24).padStart(2, '0');
  const mm = String(minutes % 60).padStart(2, '0');
  return `day ${d}, ${hh}:${mm}`;
}

export function formatRelative(days: number, now: number): string {
  const delta = days - now;
  const hours = Math.abs(delta) * 24;
  const text = hours < 24 ? `${hours.toFixed(1)} h` : `${(hours / 24).toFixed(2)} days`;
  return delta >= 0 ? `in ${text}` : `${text} ago`;
}
