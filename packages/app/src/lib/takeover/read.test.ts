import { describe, expect, it, vi } from 'vitest';
import {
  TODAY,
  activity,
  makeExport,
} from '../../../../training/src/runna/makeExport.test-helpers';
import { makeZip } from '../../../../training/src/runna/makeZip.test-helpers';
import { readTakeover } from './read';

const file = (...parts: BlobPart[]) => new File(parts, 'export.zip');
const days = Array.from({ length: 30 }, (_, i) => `2025-03-${String(i + 1).padStart(2, '0')}`);
const activities = days.map((d) => activity({ id: `run-${d}`, start: `${d}T07:00:00Z` }));

describe('readTakeover', () => {
  it('reads an export and says how far it is', async () => {
    const onProgress = vi.fn();
    const read = await readTakeover(file(makeExport({ activities })), TODAY, onProgress);
    if (read.kind !== 'read') throw new Error(read.kind);
    expect(read.takeover.plan?.race?.name).toBe('Harbour Loop');
    expect(read.takeover.runs).toHaveLength(30);
    expect(onProgress).toHaveBeenLastCalledWith(30, 30);
  });

  it('gives way to the screen while it reads', async () => {
    let time = 0;
    vi.spyOn(performance, 'now').mockImplementation(() => (time += 10));
    let turns = 0;
    const timer = setInterval(() => turns++, 0);
    await readTakeover(file(makeExport({ activities })), TODAY, () => undefined);
    clearInterval(timer);
    vi.restoreAllMocks();
    expect(turns).toBeGreaterThan(3);
  });

  it('tells another file and another zip from an export', async () => {
    const other = makeZip([{ name: 'other.json', data: '{}' }]);
    for (const picked of [file('no zip at all'), file(), file(other)]) {
      expect((await readTakeover(picked, TODAY, () => undefined)).kind).toBe('notRunna');
    }
  });

  it('says that a zip is damaged', async () => {
    const bytes = new Uint8Array(await makeExport({ activities }).arrayBuffer());
    const at = 200;
    bytes.fill(0xff, at, at + 40);
    expect((await readTakeover(file(bytes), TODAY, () => undefined)).kind).toBe('damaged');
  });

  it('says that a file which can no longer be opened failed, without its contents in the log', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const gone = file('x');
    const refuse = () => Promise.reject(new DOMException('secret', 'NotReadableError'));
    Object.defineProperty(gone, 'slice', {
      value: () => ({ arrayBuffer: refuse, stream: refuse, size: 1 }),
    });
    expect((await readTakeover(gone, TODAY, () => undefined)).kind).toBe('failed');
    expect(JSON.stringify(error.mock.calls)).not.toContain('secret');
    error.mockRestore();
  });
});
