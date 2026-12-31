import { afterEach, expect, it, vi } from 'vitest';
import { STRENGTH_APP_KEY, loadStrengthApp, saveStrengthApp } from './strengthAppStore';

const memoryStorage = (entries: Record<string, string> = {}) => {
  const data = new Map(Object.entries(entries));
  return {
    data,
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => {
      data.set(k, v);
      return true;
    },
  };
};

afterEach(() => vi.restoreAllMocks());

it('is none when nothing is stored, which is the checklist', () => {
  expect(loadStrengthApp(memoryStorage())).toBeUndefined();
});

it('says when the stored value is not readable, without its text', () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  for (const value of ['nope SECRET', 'null', '{"app":"SECRET","experience":"some"}']) {
    expect(loadStrengthApp(memoryStorage({ [STRENGTH_APP_KEY]: value }))).toBe('unreadable');
  }
  expect(warn).toHaveBeenCalledTimes(3);
  expect(JSON.stringify(warn.mock.calls)).not.toContain('SECRET');
});

it('saves and loads the choice', () => {
  const storage = memoryStorage();
  const choice = { app: 'openGym', experience: 'new' } as const;
  expect(saveStrengthApp(storage, choice)).toBe(true);
  expect(loadStrengthApp(storage)).toEqual(choice);
});
