/// <reference types="node" />
type Value = { field: number; size: 0 | 1 | 2 | 4; value: number };
export type FitMessage = {
  global: number;
  values: readonly Value[];
  // Bytes of a developer field after the others
  developer?: readonly number[];
  // Written as the last five bits of the time in the header of the message
  compressedTime?: number;
};

const FIT_EPOCH_S = 1_000_000_000;

export const record = (
  at: number,
  { m, hr, place }: { m?: number; hr?: number; place?: true } = {},
): FitMessage => ({
  global: 20,
  values: [
    { field: 253, size: 4, value: FIT_EPOCH_S + at },
    ...(place ? [{ field: 0, size: 4, value: 123_456_789 } as const] : []),
    ...(m === undefined ? [] : [{ field: 5, size: 4, value: Math.round(m * 100) } as const]),
    ...(hr === undefined ? [] : [{ field: 3, size: 1, value: hr } as const]),
  ],
});

export const compressed = (at: number, { m, hr }: { m?: number; hr?: number }): FitMessage => ({
  ...record(at, { ...(m !== undefined && { m }), ...(hr !== undefined && { hr }) }),
  compressedTime: FIT_EPOCH_S + at,
});

export const timer = (at: number, what: 'start' | 'stop' | 'stopAll'): FitMessage => ({
  global: 21,
  values: [
    { field: 253, size: 4, value: FIT_EPOCH_S + at },
    { field: 0, size: 1, value: 0 },
    { field: 1, size: 1, value: { start: 0, stop: 1, stopAll: 4 }[what] },
  ],
});

// Every message with a definition of its own, as the format allows
export function makeFit(messages: readonly FitMessage[], bigEndian = false): Uint8Array {
  const number = (value: number, size: number, big: boolean): number[] => {
    const bytes = Array.from({ length: size }, (_, i) => Math.floor(value / 256 ** i) % 256);
    return big ? bytes.reverse() : bytes;
  };
  const data = messages.flatMap(({ global, values, developer, compressedTime }) => {
    const kept = values.filter((v) => compressedTime === undefined || v.field !== 253);
    const definition = [
      0x40 | (developer ? 0x20 : 0) | 1,
      0,
      bigEndian ? 1 : 0,
      ...number(global, 2, bigEndian),
      kept.length,
      ...kept.flatMap((v) => [v.field, v.size, 0]),
      ...(developer ? [1, 0, developer.length, 0] : []),
    ];
    const header = compressedTime === undefined ? 1 : 0x80 | (1 << 5) | (compressedTime & 31);
    return [
      ...definition,
      header,
      ...kept.flatMap((v) => number(v.value, v.size, bigEndian)),
      ...(developer ?? []),
    ];
  });
  return Uint8Array.from([
    ...[14, 0x20, 0, 0],
    ...number(data.length, 4, false),
    ...Buffer.from('.FIT'),
    ...[0, 0],
    ...data,
    ...[0, 0],
  ]);
}
