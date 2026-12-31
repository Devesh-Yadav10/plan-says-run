import { InvalidDocumentError, checkStrengthApp, describeError } from '@plansays/training';
import type { StrengthApp } from '@plansays/training';
import type { PlanStorage } from './planStore';

export const STRENGTH_APP_KEY = 'plansays.strengthApp';

// undefined: none is chosen, so strength is the checklist
export function loadStrengthApp(
  storage: Pick<PlanStorage, 'getItem'>,
): StrengthApp | undefined | 'unreadable' {
  const stored = storage.getItem(STRENGTH_APP_KEY);
  if (stored === null) return undefined;
  try {
    return checkStrengthApp(JSON.parse(stored));
  } catch (e) {
    if (e instanceof InvalidDocumentError || e instanceof SyntaxError) {
      console.warn(`Ignoring the saved app for strength: ${describeError(e)}`);
      return 'unreadable';
    }
    throw e;
  }
}

export function saveStrengthApp(
  storage: Pick<PlanStorage, 'setItem'>,
  strengthApp: StrengthApp,
): boolean {
  return storage.setItem(STRENGTH_APP_KEY, JSON.stringify(strengthApp));
}
