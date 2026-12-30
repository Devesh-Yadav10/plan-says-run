/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { applyOperation } from './apply.js';
import { checkDocument } from './check.js';
import { emptyDocument } from './document.js';
import type { Operation } from './operation.js';
import { parseOperation } from './parse.js';

// Files with only what export version 10 adds to format 9: treadmill runs of our watch app, with a
// distance worked out from the speed. As with those of format 5, every later version must keep reading
// them unchanged: never regenerate or edit them. The tests of the app and the connector read them too
const golden = (name: string): unknown =>
  JSON.parse(readFileSync(new URL(`./fixtures/format10/${name}`, import.meta.url), 'utf8'));

describe('data saved in format 10', () => {
  it('reads runs with a distance from the speed without a loss', () => {
    const document = golden('document.json');
    const read = checkDocument(document);
    expect(read).toEqual(document);
    expect(read.runs.map((r) => [r.distanceFrom, r.steps?.length])).toEqual([
      ['speed', 3],
      ['speed', undefined],
    ]);
  });

  it('reads the operations that bring them without a loss, and applies them', () => {
    const operations = golden('operations.json') as Operation[];
    expect(operations.map(({ op }) => op)).toEqual(['recordRuns', 'importRuns']);
    for (const op of operations) expect(parseOperation(op, op.today)).toEqual(op);
    const [record] = operations as [Operation];
    expect(applyOperation(emptyDocument, record).doc).toEqual(golden('document.json'));
  });
});
