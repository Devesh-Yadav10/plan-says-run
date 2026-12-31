import { describe, expect, it } from 'vitest';
import { strengthChange } from './strengthChange';

const some = { app: 'openGym', experience: 'some' } as const;

describe('strengthChange', () => {
  it('chooses openGym, or another experience', () => {
    const answer = { mode: 'openGym', experience: 'some' } as const;
    const change = { op: 'setStrengthApp', args: { strengthApp: some } };
    expect(strengthChange(answer, undefined)).toEqual(change);
    expect(strengthChange(answer, { ...some, experience: 'new' })).toEqual(change);
    expect(strengthChange(answer, some)).toBeUndefined();
  });

  it('goes back to the checklist only from openGym', () => {
    const answer = { mode: 'checklist', experience: 'some' } as const;
    expect(strengthChange(answer, some)).toEqual({ op: 'setStrengthApp', args: {} });
    expect(strengthChange(answer, undefined)).toBeUndefined();
  });

  it.each([undefined, {}, { mode: 'off' }, { mode: 'openGym' }] as const)(
    'changes nothing for %j',
    (answer) => {
      expect(strengthChange(answer, some)).toBeUndefined();
    },
  );
});
