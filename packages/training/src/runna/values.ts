import { InvalidRequestError, isoDate } from '@plansays/engine';
import type { IsoDate } from '@plansays/engine';

// Values of a file made elsewhere: what isn't as expected is undefined, never an error

export type Json = Readonly<Record<string, unknown>>;

export const isObject = (v: unknown): v is Json =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

export const objectOf = (v: unknown): Json => (isObject(v) ? v : {});

// Numbers come as text too
export function numberOf(v: unknown): number | undefined {
  const n = typeof v === 'string' && v.trim() !== '' ? Number(v) : v;
  return typeof n === 'number' && Number.isFinite(n) ? n : undefined;
}

export function numberIn(v: unknown, min: number, max: number): number | undefined {
  const n = numberOf(v);
  return n !== undefined && n >= min && n <= max ? n : undefined;
}

export const positive = (v: unknown): number | undefined => numberIn(v, Number.MIN_VALUE, Infinity);

export function textOf(v: unknown): string | undefined {
  if (typeof v === 'number') return String(v);
  return typeof v === 'string' && v.trim() !== '' ? v.trim() : undefined;
}

export function dayOf(v: unknown): IsoDate | undefined {
  if (typeof v !== 'string') return undefined;
  return checked(() => isoDate(v.slice(0, 10), 'date'));
}

// What the engine makes of a value, or undefined when it rejects it
export function checked<T>(check: () => T): T | undefined {
  try {
    return check();
  } catch (e) {
    if (e instanceof InvalidRequestError) return undefined;
    throw e;
  }
}

export const lookUp = <T>(table: Readonly<Record<string, T>>, key: unknown): T | undefined =>
  typeof key === 'string' && Object.hasOwn(table, key) ? table[key] : undefined;
