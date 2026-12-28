import type { HealthConnectStatus } from '@plansays/capacitor-watch';
import type { HealthConnectPart } from '@plansays/text';

const PARTS: readonly HealthConnectPart[] = ['distance', 'heartRate', 'speed', 'elevation'];

// What the runner didn't allow beside runs
export const missingParts = ({ granted }: HealthConnectStatus): HealthConnectPart[] =>
  PARTS.filter((part) => !granted.includes(part));
