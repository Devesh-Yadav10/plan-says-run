import { fixturePlans } from './plans.test-helpers.js';
import { applyOperation } from './apply.js';
import { InvalidDocumentError, checkDocument } from './check.js';
import { emptyDocument } from './document.js';
import type { TrainingDocument } from './document.js';
import { fingerprint } from './fingerprint.js';
import { makeOperation } from './operation.js';
import type { OperationBody } from './operation.js';
import { InvalidOperationError, needsExpect, parseOperation } from './parse.js';

const benchmarkRequest = fixturePlans.benchmark.request;
const TODAY = '2026-12-09';
const make = (body: OperationBody) =>
  makeOperation(body, { today: TODAY, at: `${TODAY}T10:00:00.000Z` }, []);
const apply = (doc: TrainingDocument, body: OperationBody) => applyOperation(doc, make(body)).doc;

const some = { app: 'openGym', experience: 'some' } as const;
const regular = { app: 'openGym', experience: 'regular' } as const;
const choose = (strengthApp: typeof some | typeof regular): OperationBody => ({
  op: 'setStrengthApp',
  args: { strengthApp },
});
const checklist: OperationBody = { op: 'setStrengthApp', args: {} };

const planned = apply(emptyDocument, {
  op: 'startPlan',
  args: { request: benchmarkRequest, id: 'p1', unit: 'km' },
});

describe('the app for strength', () => {
  it('is set, changed and removed, and leaves the rest as it is', () => {
    expect(apply(planned, choose(some))).toEqual({ ...planned, strengthApp: some });
    expect(apply(apply(planned, choose(some)), choose(regular)).strengthApp).toEqual(regular);
    const back = apply(apply(planned, choose(some)), checklist);
    expect(back).toEqual(planned);
    expect(back).not.toHaveProperty('strengthApp');
    expect(apply(planned, checklist)).toEqual(planned);
  });

  it('is kept without a plan, and by a new plan, a change of it and the undo of that', () => {
    const chosen = apply(emptyDocument, choose(some));
    expect(chosen).toEqual({ ...emptyDocument, strengthApp: some });
    const started = apply(chosen, {
      op: 'startPlan',
      args: { request: benchmarkRequest, id: 'p1', unit: 'km' },
    });
    const eased = apply(started, {
      op: 'easeOff',
      args: { window: { start: TODAY, days: 3 } },
      entry: { id: 'e1', note: { kind: 'easeOff', start: TODAY, days: 3 } },
    });
    const undone = apply(eased, { op: 'undo', args: { entryId: 'e1' } });
    const replaced = apply(undone, {
      op: 'startPlan',
      args: { request: benchmarkRequest, id: 'p2', unit: 'km' },
    });
    for (const doc of [started, eased, undone, replaced]) expect(doc.strengthApp).toEqual(some);
    // Chosen after the change, the undo keeps it too
    const later = apply(apply(eased, choose(regular)), { op: 'undo', args: { entryId: 'e1' } });
    expect(later.strengthApp).toEqual(regular);
  });

  it('changes no plan, so it needs no check against the plan', () => {
    const chosen = apply(planned, choose(some));
    expect(fingerprint(chosen)).toBe(fingerprint(planned));
    expect(needsExpect(make(choose(some)))).toBe(false);
  });
});

describe('a stored choice', () => {
  it('is read as it is, and a document without one is one for the checklist', () => {
    const chosen = apply(planned, choose(some));
    expect(checkDocument(JSON.parse(JSON.stringify(chosen)))).toEqual(chosen);
    expect(checkDocument(JSON.parse(JSON.stringify(planned)))).not.toHaveProperty('strengthApp');
  });

  it.each([
    [null],
    ['openGym'],
    [{}],
    [{ app: 'openGym' }],
    [{ app: 'other', experience: 'some' }],
    [{ app: 'openGym', experience: 'pro' }],
    [{ app: 'openGym', experience: ['some'] }],
  ])('is refused as %j', (strengthApp) => {
    expect(() => checkDocument({ ...emptyDocument, strengthApp })).toThrow(InvalidDocumentError);
    expect(() => checkDocument({ ...emptyDocument, strengthApp })).toThrow('strengthApp');
    const op = { ...make(checklist), args: { strengthApp } };
    expect(() => parseOperation(op, TODAY)).toThrow(InvalidOperationError);
    expect(() => parseOperation(op, TODAY)).toThrow('args.strengthApp');
  });
});

it('the operation is read as it was sent, without what it does not know', () => {
  for (const body of [choose(regular), checklist]) {
    const op = make(body);
    expect(parseOperation(JSON.parse(JSON.stringify(op)), TODAY)).toEqual(op);
  }
  const more = { ...make(checklist), args: { strengthApp: { ...some, other: 1 }, extra: 2 } };
  expect(parseOperation(more, TODAY)).toEqual(make(choose(some)));
});
