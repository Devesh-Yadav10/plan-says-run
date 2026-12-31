/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { checkPlan, strengthOn } from '@plansays/engine';
import type { Plan } from '@plansays/engine';
import { applyOperation } from './apply.js';
import { checkDocument } from './check.js';
import { emptyDocument } from './document.js';
import type { Operation } from './operation.js';
import { parseOperation } from './parse.js';

// Files with only what export version 12 adds to format 11: other strength from a Monday of the plan on.
// As with those of format 5, every later version must keep reading them unchanged: never regenerate or
// edit them. The tests of the app and the connector read them too
const golden = (name: string): unknown =>
  JSON.parse(readFileSync(new URL(`./fixtures/format12/${name}`, import.meta.url), 'utf8'));

describe('data saved in format 12', () => {
  it('reads a plan whose strength changed twice without a loss', () => {
    const document = golden('document.json');
    const read = checkDocument(document);
    expect(read).toEqual(document);
    const { plan, history } = read.chain?.current ?? {};
    expect(() => checkPlan(plan as Plan)).not.toThrow();
    const choices = ['2026-12-28', '2027-01-04', '2027-01-18'].map((day) =>
      strengthOn(plan as Plan, day),
    );
    expect(choices.map(({ enabled, minutes }) => [enabled, minutes])).toEqual([
      [true, 45],
      [true, 75],
      [false, 75],
    ]);
    expect(history?.map((e) => e.note)).toEqual([
      { kind: 'strength', from: '2027-01-18' },
      { kind: 'strength', from: '2027-01-04' },
    ]);
  });

  it('reads the operations that change it without a loss, and applies them', () => {
    const operations = golden('operations.json') as Operation[];
    expect(operations.map(({ op }) => op)).toEqual([
      'startPlan',
      'changeStrength',
      'changeStrength',
    ]);
    for (const op of operations) expect(parseOperation(op, op.today)).toEqual(op);
    const doc = operations.reduce((d, op) => applyOperation(d, op).doc, emptyDocument);
    expect(checkDocument(doc)).toEqual(doc);
    expect(doc.chain?.current.history).toHaveLength(2);
  });
});
