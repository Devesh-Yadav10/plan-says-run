import type { IsoDate } from '@plansays/engine';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import exportText from '../../../training/src/fixtures/format11/export.json?raw';
import savedPhone from '../../../training/src/fixtures/format11/phone.json';
import { mergeRestore } from './restore/merge';
import { readRestoreFile } from './restore/read';
import { checkStoredFormat } from './storedFormat';
import { STRENGTH_APP_KEY } from './strengthAppStore';
import { loadTrainingDocument } from './trainingStore';

// Files with what the first app after 1.5.0 added to format 10 (see packages/training/src/format11.test.ts)
const today = '2026-12-31' as IsoDate;
const phone: Record<string, string> = savedPhone;
const chosen = { app: 'openGym', experience: 'regular' };

const storageOf = (values: Record<string, string>) => ({
  getItem: (key: string) => values[key] ?? null,
  setItem: () => true,
  removeItem: () => true,
  loaded: () => true,
});

beforeEach(() => void vi.spyOn(console, 'warn'));
afterEach(() => {
  // A reader says so when it drops something
  expect(console.warn).not.toHaveBeenCalled();
  vi.restoreAllMocks();
});

it('the app for strength is read as it is', () => {
  const storage = storageOf(phone);
  expect(checkStoredFormat(storage)).toBe('ok');
  expect(loadTrainingDocument(storage, today).doc.strengthApp).toEqual(chosen);
});

it('an export of version 11 restores with it', () => {
  const file = readRestoreFile(exportText, today);
  if (typeof file === 'string') throw new Error(`refused: ${file}`);
  expect(file).toMatchObject({ unreadable: [], incomplete: false });
  expect(file.snapshot.settings.strengthApp).toEqual(chosen);
  const here = { storage: storageOf({}), trackIds: [] };
  const { set } = mergeRestore(file, here, new Date(2026, 11, 31, 12)).changes;
  expect(JSON.parse(set.get(STRENGTH_APP_KEY) ?? '')).toEqual(chosen);
});
