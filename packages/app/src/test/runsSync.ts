import { vi } from 'vitest';
import type { RunsSync } from '../lib/intervals/useIntervalsRuns';

export const runsSync = (overrides: Partial<RunsSync> = {}): RunsSync => ({
  state: { kind: 'off' },
  settled: true,
  isChecking: () => false,
  check: vi.fn(),
  ...overrides,
});
