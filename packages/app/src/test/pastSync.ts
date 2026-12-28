import { vi } from 'vitest';
import type { PastSync } from '../lib/intervals/usePastRuns';

export const pastSync = (overrides: Partial<PastSync> = {}): PastSync => ({
  state: { kind: 'off' },
  start: vi.fn(),
  stop: vi.fn(),
  check: vi.fn(),
  ...overrides,
});
