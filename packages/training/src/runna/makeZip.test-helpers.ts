/// <reference types="node" />
import { crc32, deflateRawSync } from 'node:zlib';

export type ZipFile = {
  name: string;
  data: Uint8Array | string;
  stored?: true;
  method?: number;
  encrypted?: true;
  // What the headers say instead of the truth
  crc?: number;
  size?: number;
};

const u16 = (v: number) => [v & 0xff, (v >> 8) & 0xff];
const u32 = (v: number) => [...u16(v & 0xffff), ...u16(v >>> 16)];

export function makeZip(files: readonly ZipFile[], comment = ''): Uint8Array<ArrayBuffer> {
  const parts: Uint8Array[] = [];
  const directory: Uint8Array[] = [];
  let at = 0;
  for (const file of files) {
    const data = Buffer.from(file.data as string);
    const packed = file.stored ? data : deflateRawSync(data);
    const name = Buffer.from(file.name);
    const shared = [
      ...u16(20),
      ...u16(file.encrypted ? 1 : 0x800),
      ...u16(file.method ?? (file.stored ? 0 : 8)),
      ...u32(0),
      ...u32(file.crc ?? crc32(data)),
      ...u32(packed.length),
      ...u32(file.size ?? data.length),
      ...u16(name.length),
    ];
    // The local header has an extra field the directory doesn't: its length can differ
    const extra = [1, 0, 2, 0, 9, 9];
    const local = Buffer.concat([
      Buffer.from([...u32(0x04034b50), ...shared, ...u16(extra.length)]),
      name,
      Buffer.from(extra),
      packed,
    ]);
    directory.push(
      Buffer.from([...u32(0x02014b50), ...u16(20), ...shared, ...Array(12).fill(0), ...u32(at)]),
      name,
    );
    parts.push(local);
    at += local.length;
  }
  const central = Buffer.concat(directory);
  const end = Buffer.from([
    ...u32(0x06054b50),
    ...u32(0),
    ...u16(files.length),
    ...u16(files.length),
    ...u32(central.length),
    ...u32(at),
    ...u16(Buffer.byteLength(comment)),
  ]);
  return new Uint8Array(Buffer.concat([...parts, central, end, Buffer.from(comment)]));
}
