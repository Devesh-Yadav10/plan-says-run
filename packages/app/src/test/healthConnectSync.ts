import type { HealthConnectStatus } from '@plansays/capacitor-watch';
import { vi } from 'vitest';
import type { HealthConnectSync } from '../lib/health/useHealthConnect';

export const healthStatus = (over: Partial<HealthConnectStatus> = {}): HealthConnectStatus => ({
  phone: 'ready',
  connected: false,
  granted: [],
  waiting: 0,
  past: false,
  offersHistory: true,
  background: 'ask',
  ...over,
});
export const healthConnected = (over: Partial<HealthConnectStatus> = {}): HealthConnectStatus =>
  healthStatus({
    connected: true,
    granted: ['runs', 'distance', 'heartRate', 'speed', 'elevation'],
    since: '2026-12-28',
    ...over,
  });

export const healthConnectSync = (over: Partial<HealthConnectSync> = {}): HealthConnectSync => ({
  status: healthStatus(),
  busy: false,
  backgroundRefused: false,
  connect: vi.fn(async () => undefined),
  disconnect: vi.fn(async () => undefined),
  addPastRuns: vi.fn(async () => true),
  allowBackground: vi.fn(async () => undefined),
  openStore: vi.fn(),
  openSettings: vi.fn(),
  ...over,
});
