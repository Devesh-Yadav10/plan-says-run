/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { checkPlan, isTakenOver, logFor, readProblem } from '@plansays/engine';
import type { Plan, Problem, RunSession } from '@plansays/engine';
import { applyOperation } from './apply.js';
import { checkDocument } from './check.js';
import { emptyDocument } from './document.js';
import type { Operation } from './operation.js';
import { parseOperation } from './parse.js';

// Files with only what export version 9 adds to format 8: a plan taken over from elsewhere, and taken
// over again. As with those of format 5, every later version must keep reading them unchanged: never
// regenerate or edit them. The tests of the app and the connector read them too
const golden = (name: string): unknown =>
  JSON.parse(readFileSync(new URL(`./fixtures/format9/${name}`, import.meta.url), 'utf8'));

const takenRuns = ({ weeks }: Plan): RunSession[] =>
  weeks
    .flatMap((w) => w.sessions)
    .filter((s): s is RunSession => s.kind === 'run' && isTakenOver(s));

describe('data saved in format 9', () => {
  it('reads a plan taken over from elsewhere without a loss', () => {
    const document = golden('document.json');
    const read = checkDocument(document);
    expect(read).toEqual(document);
    const { plan, history } = read.chain?.current ?? {};
    if (plan === undefined) throw new Error('expected a plan');
    expect(plan.takeover).toMatchObject({ source: 'plan-w', until: '2026-12-28' });
    expect(plan.weeks[0]?.adjustment).toBe('takenOver');
    const taken = takenRuns(plan);
    expect(new Set(taken.map((s) => s.nameId))).toEqual(
      new Set([
        'long-easy',
        'easy',
        'taken-race',
        'taken-intervals',
        'taken-tempo',
        'taken-run',
        'sharpener',
      ]),
    );
    expect(taken.map((s) => logFor(plan, s.id)?.runId)).toEqual(
      read.runs.map((r) => r.id).reverse(),
    );
    expect(history?.map((e) => e.note)).toEqual([{ kind: 'takeOver' }]);
    expect(() => checkPlan(plan)).not.toThrow();
  });

  it('reads the operations that bring the plan without a loss, and applies them', () => {
    const operations = golden('operations.json') as Operation[];
    expect(operations.map(({ op }) => op)).toEqual([
      'recordRuns',
      'recordActivities',
      'takeOver',
      'recordRuns',
      'recordActivities',
      'takeOver',
    ]);
    for (const op of operations) expect(parseOperation(op, op.today)).toEqual(op);
    const doc = operations.reduce((d, op) => applyOperation(d, op).doc, emptyDocument);
    expect(checkDocument(doc)).toEqual(doc);
    expect(doc.chain?.currentId).toBe('taken-1');
    expect(doc.chain?.current.history).toHaveLength(1);
  });

  // Shown with an import and never stored, so put in the warnings of a small plan by hand
  it('reads the reasons that come with it without a loss', () => {
    const document = golden('document-warnings.json');
    const read = checkDocument(document);
    expect(read).toEqual(document);
    expect(read.chain?.current.plan.warnings.map((r) => r.code)).toEqual([
      'TAKEOVER_FEW_RUNS',
      'TAKEOVER_PAUSE',
      'TAKEOVER_LIGHTER_WEEK',
    ]);
  });

  it('reads the refusals that came with it without a loss', () => {
    const problems = golden('problems.json') as Problem[];
    expect(problems.map(({ code }) => code)).toEqual(['plan-not-begun', 'taken-over']);
    for (const problem of problems) expect(readProblem(problem)).toEqual(problem);
  });
});
