/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { applyOperation } from './apply.js';
import { checkDocument } from './check.js';
import { emptyDocument } from './document.js';
import type { Operation } from './operation.js';
import { parseOperation } from './parse.js';

// Files with only what export version 8 adds to format 7: the average heart rate of a run, and the
// details a stored run gets later. As with those of format 5, every later version must keep reading
// them unchanged: never regenerate or edit them. The tests of the app and the connector read them too
const golden = (name: string): unknown =>
  JSON.parse(readFileSync(new URL(`./fixtures/format8/${name}`, import.meta.url), 'utf8'));

describe('data saved in format 8', () => {
  it('reads runs with an average heart rate and with details without a loss', () => {
    const document = golden('document.json');
    const read = checkDocument(document);
    expect(read).toEqual(document);
    expect(read.runs.map((r) => [r.avgHr, r.hasTrack, r.steps?.length])).toEqual([
      [148.5, false, undefined],
      [141, true, 2],
      [139, false, undefined],
    ]);
  });

  it('reads the operations that add runs and their details without a loss, and applies them', () => {
    const operations = golden('operations.json') as Operation[];
    expect(operations.map(({ op }) => op)).toEqual([
      'recordRuns',
      'addRunDetails',
      'addRunDetails',
      'addRunDetails',
    ]);
    for (const op of operations) expect(parseOperation(op, '2026-12-28')).toEqual(op);
    const [record, details, , completing] = operations as [
      Operation,
      Operation,
      Operation,
      Operation,
    ];
    const recorded = applyOperation(emptyDocument, record).doc;
    const detailed = applyOperation(recorded, details).doc;
    expect(detailed).toEqual(golden('document.json'));
    // A climb and a curve that came late; the average the run has stays
    const { runs } = applyOperation(detailed, completing).doc;
    expect(runs[1]).toMatchObject({ ascentM: 25, avgHr: 141, bests: [{ timeS: 290 }, {}] });
  });
});
