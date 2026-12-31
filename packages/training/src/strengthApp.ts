import type { LiftingExperience } from '@plansays/engine';
import { isRecord } from './read.js';

// Where the runner does strength, other than with the checklist
export type StrengthApp = { readonly app: 'openGym'; readonly experience: LiftingExperience };

const EXPERIENCES: Record<LiftingExperience, true> = { new: true, some: true, regular: true };

const isExperience = (v: unknown): v is LiftingExperience =>
  typeof v === 'string' && Object.hasOwn(EXPERIENCES, v);

// The choice without fields it doesn't know; undefined when it is none
export function readStrengthApp(v: unknown): StrengthApp | undefined {
  if (!isRecord(v) || v.app !== 'openGym' || !isExperience(v.experience)) return undefined;
  return { app: v.app, experience: v.experience };
}
