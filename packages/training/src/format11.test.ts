/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { applyOperation } from './apply.js';
import { checkDocument } from './check.js';
import { emptyDocument } from './document.js';
import type { Operation } from './operation.js';
import { parseOperation } from './parse.js';

// Files with only what export version 11 adds to format 10: the app for strength. As with those of
// format 5, every later version must keep reading them unchanged: never regenerate or edit them. The
// tests of the app and the connector read them too
const golden = (name: string): unknown =>
  JSON.parse(readFileSync(new URL(`./fixtures/format11/${name}`, import.meta.url), 'utf8'));

describe('data saved in format 11', () => {
  it('reads the app for strength without a loss', () => {
    const document = golden('document.json');
    expect(checkDocument(document)).toEqual(document);
    expect(checkDocument(document).strengthApp).toEqual({ app: 'openGym', experience: 'regular' });
  });

  it('reads the operations that choose it without a loss, and applies them', () => {
    const operations = golden('operations.json') as Operation[];
    for (const op of operations) expect(parseOperation(op, op.today)).toEqual(op);
    const chosen = operations.reduce((docs: (typeof emptyDocument)[], op) => {
      return [...docs, applyOperation(docs.at(-1) ?? emptyDocument, op).doc];
    }, []);
    expect(chosen.map((doc) => doc.strengthApp?.experience)).toEqual([
      'new',
      undefined,
      'some',
      'regular',
    ]);
    expect(chosen.at(-1)).toEqual(golden('document.json'));
  });
});
