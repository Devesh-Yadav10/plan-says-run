import { vi } from 'vitest';
import type { RunChecksState } from '../lib/intervals/useRunChecks';

export const runChecks = (overrides: Partial<RunChecksState> = {}): RunChecksState => ({
  notifications: undefined,
  asking: false,
  phoneAsks: true,
  shown: vi.fn(),
  explain: vi.fn(),
  allow: vi.fn(async () => undefined),
  notNow: vi.fn(),
  openSettings: vi.fn(),
  stop: vi.fn(),
  ...overrides,
});
