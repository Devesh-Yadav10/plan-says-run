import { makeZip } from './makeZip.test-helpers.js';
import type { ZipFile } from './makeZip.test-helpers.js';
import { MAX_ZIP_BYTES, MAX_ZIP_ENTRIES, openZip, ZipError } from './zip.js';

const open = (files: readonly ZipFile[], comment?: string) =>
  openZip(new Blob([makeZip(files, comment)]));
const text = (bytes: Uint8Array) => new TextDecoder().decode(bytes);
const failure = async (work: Promise<unknown>): Promise<string> => {
  const e = await work.then(
    () => undefined,
    (x: unknown) => x,
  );
  if (!(e instanceof ZipError)) throw new Error(`Expected a ZipError, got ${String(e)}`);
  return e.reason;
};
const NOTE = 'one two three '.repeat(200);
const END_BYTES = 22;

describe('openZip', () => {
  it('lists the files with their unpacked sizes', async () => {
    const zip = await open([
      { name: 'a.json', data: '{}' },
      { name: 'folder/b.fit', data: NOTE },
    ]);
    expect(zip.entries).toEqual([
      { name: 'a.json', size: 2 },
      { name: 'folder/b.fit', size: NOTE.length },
    ]);
  });

  it.each([
    ['packed', {}],
    ['stored', { stored: true as const }],
  ])('reads a %s file', async (_, how) => {
    const zip = await open([
      { name: 'other', data: 'x' },
      { name: 'dir/näme.txt', data: NOTE, ...how },
    ]);
    expect(text(await zip.read('dir/näme.txt', 10_000))).toBe(NOTE);
  });

  it('reads an empty file', async () => {
    const zip = await open([{ name: 'empty', data: '' }]);
    expect(await zip.read('empty', 10)).toHaveLength(0);
  });

  it('finds the end of a zip with a comment', async () => {
    const zip = await open([{ name: 'a', data: 'hi' }], 'a comment PK\x05\x06 with a signature');
    expect(text(await zip.read('a', 10))).toBe('hi');
  });

  it('reads only what it is asked for', async () => {
    const bytes = makeZip([
      { name: 'big', data: new Uint8Array(300_000).map((_, i) => (i * 7919) >> 3), stored: true },
      { name: 'small', data: 'hi' },
    ]);
    let read = 0;
    const zip = await openZip({
      size: bytes.length,
      slice: (from, to) => {
        const part = new Blob([bytes.slice(from, to)]);
        read += part.size;
        return part;
      },
    });
    await zip.read('small', 10);
    expect(read).toBeLessThan(150_000);
  });

  it.each([
    ['text', 'this is not a zip at all, only some text'],
    ['nothing', ''],
  ])('says that %s is no zip', async (_, data) => {
    expect(await failure(openZip(new Blob([data])))).toBe('notZip');
  });

  it('says that a zip cut off in the middle is no whole zip', async () => {
    const bytes = makeZip([{ name: 'a', data: NOTE }]);
    expect(await failure(openZip(new Blob([bytes.slice(0, bytes.length / 2)])))).toBe('damaged');
  });

  it('says that a zip whose list of files is broken is damaged', async () => {
    const bytes = makeZip([{ name: 'a', data: NOTE }]);
    bytes[bytes.length - END_BYTES - 20] = 0xff;
    bytes.fill(0, bytes.length - END_BYTES - 47, bytes.length - END_BYTES - 40);
    expect(await failure(openZip(new Blob([bytes])))).toBe('damaged');
  });

  it('notices a file that changed on the way', async () => {
    for (const stored of [{}, { stored: true as const }]) {
      const zip = await open([{ name: 'a', data: NOTE, crc: 1, ...stored }]);
      expect(await failure(zip.read('a', 10_000))).toBe('damaged');
    }
  });

  it('notices packed data that is broken', async () => {
    const bytes = makeZip([{ name: 'a', data: NOTE }]);
    bytes.fill(0xff, 40, 50);
    const zip = await openZip(new Blob([bytes]));
    expect(await failure(zip.read('a', 10_000))).toBe('damaged');
  });

  it('stops unpacking a file that is larger than allowed, whatever its header says', async () => {
    const zip = await open([{ name: 'bomb', data: new Uint8Array(1_000_000), size: 10 }]);
    const spy = vi.spyOn(globalThis, 'DecompressionStream');
    expect(await failure(zip.read('bomb', 100))).toBe('tooLarge');
    expect(spy).toHaveBeenCalled();
    spy.mockRestore();
  });

  it('refuses a file whose header already says it is too large', async () => {
    const zip = await open([{ name: 'a', data: NOTE, stored: true }]);
    expect(await failure(zip.read('a', 100))).toBe('tooLarge');
  });

  it('takes a file of exactly the size allowed', async () => {
    const zip = await open([{ name: 'a', data: NOTE }]);
    expect(await zip.read('a', NOTE.length)).toHaveLength(NOTE.length);
  });

  it('rejects a name it does not hold', async () => {
    const zip = await open([{ name: 'a', data: 'hi' }]);
    await expect(zip.read('b', 10)).rejects.toThrow('b');
  });

  it('understands no other packing and no encryption', async () => {
    const other = await open([{ name: 'a', data: 'hi', method: 14 }]);
    expect(await failure(other.read('a', 10))).toBe('unsupported');
    const secret = await open([{ name: 'a', data: 'hi', encrypted: true }]);
    expect(await failure(secret.read('a', 10))).toBe('unsupported');
  });

  it('says so when the browser can not unpack', async () => {
    vi.stubGlobal('DecompressionStream', undefined);
    const zip = await open([{ name: 'a', data: NOTE }]);
    expect(await failure(zip.read('a', 10_000))).toBe('unsupported');
    vi.unstubAllGlobals();
  });

  it('understands no zip64', async () => {
    const bytes = makeZip([{ name: 'a', data: 'hi' }]);
    bytes.fill(0xff, bytes.length - 6, bytes.length - 2);
    expect(await failure(openZip(new Blob([bytes])))).toBe('unsupported');
  });

  it('refuses a zip that is too large or holds too many files', async () => {
    const huge = { size: MAX_ZIP_BYTES + 1, slice: () => new Blob([]) };
    expect(await failure(openZip(huge))).toBe('tooLarge');
    const many = Array.from({ length: MAX_ZIP_ENTRIES + 1 }, (_, i) => ({
      name: String(i),
      data: '',
      stored: true as const,
    }));
    expect(await failure(open(many))).toBe('tooLarge');
  });
});
