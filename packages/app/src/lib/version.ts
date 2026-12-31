import { VERSION } from '@plansays/training';

export { isAtLeast } from '@plansays/training';

// The x.y.z of a version, without what follows it; undefined for anything else
export const versionOf = (v: unknown): string | undefined =>
  typeof v === 'string' ? VERSION.exec(v)?.[0] : undefined;
