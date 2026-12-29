export type ZipProblem = 'notZip' | 'damaged' | 'tooLarge' | 'unsupported';

export class ZipError extends Error {
  override readonly name = 'ZipError';
  constructor(
    readonly reason: ZipProblem,
    message: string,
  ) {
    super(message);
  }
}

export type ZipEntry = { readonly name: string; readonly size: number };
export interface Zip {
  readonly entries: readonly ZipEntry[];
  // maxBytes counts unpacked bytes, whatever the zip says about its sizes
  read(name: string, maxBytes: number): Promise<Uint8Array<ArrayBuffer>>;
}
export type ZipFileSource = Pick<Blob, 'slice' | 'size'>;

export const MAX_ZIP_BYTES = 500_000_000;
export const MAX_ZIP_ENTRIES = 20_000;
const MAX_DIRECTORY_BYTES = 16_000_000;

const LOCAL = 0x04034b50;
const DIRECTORY = 0x02014b50;
const END = 0x06054b50;
const LOCAL_BYTES = 30;
const DIRECTORY_BYTES = 46;
const END_BYTES = 22;
const MAX_COMMENT_BYTES = 0xffff;
// A field that holds this has its value in a zip64 record
const ELSEWHERE_16 = 0xffff;
const ELSEWHERE_32 = 0xffffffff;

type Listed = ZipEntry & {
  readonly encrypted: boolean;
  readonly method: number;
  readonly crc: number;
  readonly packed: number;
  readonly at: number;
};

const damaged = (what: string) => new ZipError('damaged', `The zip is damaged: ${what}`);
const zip64 = () => new ZipError('unsupported', 'Zip64 is not supported');

const CRC_TABLE = Uint32Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c;
});

function crcOf(crc: number, bytes: Uint8Array): number {
  let c = ~crc;
  for (const byte of bytes) c = (CRC_TABLE[(c ^ byte) & 0xff] as number) ^ (c >>> 8);
  return ~c >>> 0;
}

async function viewOf(file: ZipFileSource, from: number, to: number): Promise<DataView> {
  return new DataView(await file.slice(from, to).arrayBuffer());
}

async function findEnd(file: ZipFileSource): Promise<{ view: DataView; at: number }> {
  const from = Math.max(0, file.size - END_BYTES - MAX_COMMENT_BYTES);
  const view = await viewOf(file, from, file.size);
  for (let i = view.byteLength - END_BYTES; i >= 0; i--) {
    // The comment can hold the signature too, but then its length doesn't fit
    const ends = () => i + END_BYTES + view.getUint16(i + 20, true) === view.byteLength;
    if (view.getUint32(i, true) === END && ends()) return { view, at: i };
  }
  const head = await viewOf(file, 0, 4);
  if (head.byteLength === 4 && head.getUint32(0, true) === LOCAL) throw damaged('it has no end');
  throw new ZipError('notZip', 'The file is not a zip');
}

function listed(view: DataView, count: number): Listed[] {
  const names = new TextDecoder();
  const entries: Listed[] = [];
  let at = 0;
  for (let i = 0; i < count; i++) {
    if (at + DIRECTORY_BYTES > view.byteLength || view.getUint32(at, true) !== DIRECTORY) {
      throw damaged('its list of files is broken');
    }
    const nameAt = at + DIRECTORY_BYTES;
    const nameBytes = view.getUint16(at + 28, true);
    if (nameAt + nameBytes > view.byteLength) throw damaged('its list of files is cut off');
    entries.push({
      name: names.decode(new Uint8Array(view.buffer, nameAt, nameBytes)),
      size: view.getUint32(at + 24, true),
      encrypted: (view.getUint16(at + 8, true) & 1) === 1,
      method: view.getUint16(at + 10, true),
      crc: view.getUint32(at + 16, true),
      packed: view.getUint32(at + 20, true),
      at: view.getUint32(at + 42, true),
    });
    at = nameAt + nameBytes + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
  }
  return entries;
}

// An old browser has none, or none for the packing of zips
function inflater(): DecompressionStream {
  try {
    return new DecompressionStream('deflate-raw');
  } catch {
    throw new ZipError('unsupported', 'This browser cannot unpack a zip');
  }
}

async function unpack(
  file: ZipFileSource,
  entry: Listed,
  maxBytes: number,
): Promise<Uint8Array<ArrayBuffer>> {
  const { name, method, packed, size } = entry;
  const tooLarge = () => new ZipError('tooLarge', `${name} is larger than ${maxBytes} bytes`);
  if (entry.encrypted) throw new ZipError('unsupported', `${name} is encrypted`);
  if (method !== 0 && method !== 8) {
    throw new ZipError('unsupported', `${name} is packed with method ${method}`);
  }
  if ([size, packed, entry.at].includes(ELSEWHERE_32)) throw zip64();
  if (size > maxBytes) throw tooLarge();
  const head = await viewOf(file, entry.at, entry.at + LOCAL_BYTES);
  if (head.byteLength < LOCAL_BYTES || head.getUint32(0, true) !== LOCAL) {
    throw damaged(`${name} is not where it should be`);
  }
  // Its extra field can differ from the one in the list
  const from = entry.at + LOCAL_BYTES + head.getUint16(26, true) + head.getUint16(28, true);
  const data = file.slice(from, from + packed).stream();
  const reader = (method === 0 ? data : data.pipeThrough(inflater())).getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  let crc = 0;
  for (;;) {
    const next = await reader.read().catch((e: unknown) => {
      // A file that can't be read any more is not a damaged one
      if (e instanceof DOMException) throw e;
      throw damaged(`${name} does not unpack`);
    });
    if (next.done) break;
    length += next.value.length;
    if (length > maxBytes) {
      await reader.cancel();
      throw tooLarge();
    }
    crc = crcOf(crc, next.value);
    chunks.push(next.value);
  }
  if (length !== size || crc !== entry.crc) throw damaged(`${name} is not what was packed`);
  const bytes = new Uint8Array(length);
  let at = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, at);
    at += chunk.length;
  }
  return bytes;
}

// Reads the list of files, and later only the files asked for
export async function openZip(file: ZipFileSource): Promise<Zip> {
  if (file.size > MAX_ZIP_BYTES) throw new ZipError('tooLarge', 'The zip is too large');
  const { view, at } = await findEnd(file);
  const count = view.getUint16(at + 10, true);
  const bytes = view.getUint32(at + 12, true);
  const from = view.getUint32(at + 16, true);
  if (count === ELSEWHERE_16 || bytes === ELSEWHERE_32 || from === ELSEWHERE_32) throw zip64();
  if (count > MAX_ZIP_ENTRIES || bytes > MAX_DIRECTORY_BYTES) {
    throw new ZipError('tooLarge', 'The zip holds too many files');
  }
  const entries = listed(await viewOf(file, from, from + bytes), count);
  const byName = new Map(entries.map((e) => [e.name, e]));
  return {
    entries: entries.map(({ name, size }) => ({ name, size })),
    read: async (name, maxBytes) => {
      const entry = byName.get(name);
      if (entry === undefined) throw new Error(`The zip has no file ${name}`);
      return unpack(file, entry, maxBytes);
    },
  };
}
