import { fitTrack } from './fit.js';
import { compressed, makeFit, record, timer } from './makeFit.test-helpers.js';

const seconds = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, i) => from + i);

describe('fitTrack', () => {
  it('gives a point every 5 seconds with the distance and the average heart rate', () => {
    const run = seconds(0, 12).map((s) => record(s, { m: s * 3, hr: 100 + s, place: true }));
    expect(fitTrack(makeFit([timer(0, 'start'), ...run, timer(12, 'stopAll')]))).toEqual([
      { t: 0, d: 0, hr: 100 },
      { t: 5, d: 15, hr: 103 },
      { t: 10, d: 30, hr: 108 },
      { t: 12, d: 36, hr: 112 },
    ]);
  });

  it('keeps every point of a recording with fewer of them', () => {
    const run = [0, 8, 21].map((s) => record(s, { m: s * 3 }));
    expect(fitTrack(makeFit(run))).toEqual([
      { t: 0, d: 0 },
      { t: 8, d: 24 },
      { t: 21, d: 63 },
    ]);
  });

  it('counts from the start of the timer', () => {
    const run = [record(3, { m: 9 }), record(8, { m: 24 })];
    expect(fitTrack(makeFit([timer(0, 'start'), ...run])).map((p) => p.t)).toEqual([3, 8]);
  });

  it('takes pauses out of the time', () => {
    const file = makeFit([
      timer(0, 'start'),
      record(0, { m: 0 }),
      record(5, { m: 15 }),
      timer(5, 'stop'),
      record(30, { m: 15, hr: 90 }),
      timer(65, 'start'),
      record(70, { m: 30 }),
      timer(70, 'stopAll'),
      record(90, { m: 31 }),
    ]);
    expect(fitTrack(file)).toEqual([
      { t: 0, d: 0 },
      { t: 5, d: 15 },
      { t: 10, d: 30 },
    ]);
  });

  it('takes pauses out wherever the file has them', () => {
    const events = [timer(0, 'start'), timer(10, 'stop'), timer(40, 'start')];
    const run = [0, 5, 10, 25, 45].map((s) => record(s, { m: s }));
    const expected = [0, 5, 10, 15];
    expect(fitTrack(makeFit([...events, ...run])).map((p) => p.t)).toEqual(expected);
    expect(fitTrack(makeFit([...run, ...events])).map((p) => p.t)).toEqual(expected);
  });

  it('is quick with very many points at one time', () => {
    const file = makeFit(Array.from({ length: 80_000 }, () => record(1, { m: 1, hr: 120 })));
    const start = performance.now();
    expect(fitTrack(file)).toHaveLength(1);
    expect(performance.now() - start).toBeLessThan(300);
  });

  it('stops at a message that says its fields are empty', () => {
    const empty = { global: 20, values: [{ field: 3, size: 0, value: 0 }] } as const;
    const file = makeFit([record(0, { m: 0 }), record(5, { m: 15 }), empty, record(10, { m: 30 })]);
    expect(fitTrack(file)).toHaveLength(2);
  });

  it('reads no more points than days of running have', () => {
    const file = makeFit(Array.from({ length: 200_100 }, (_, i) => record(i, { m: i })));
    expect(fitTrack(file).at(-1)?.t).toBe(199_999);
  });

  it('leaves out values that say they are missing', () => {
    const file = makeFit([
      record(0, { m: 0, hr: 255 }),
      record(5, { m: 0xffffffff / 100, hr: 0 }),
      record(10, { m: 30, hr: 140 }),
    ]);
    expect(fitTrack(file)).toEqual([
      { t: 0, d: 0 },
      { t: 5, d: 0 },
      { t: 10, d: 30, hr: 140 },
    ]);
  });

  it('never goes back in time or distance', () => {
    const file = makeFit([
      record(0, { m: 0 }),
      record(10, { m: 30 }),
      record(5, { m: 31 }),
      record(15, { m: 29 }),
    ]);
    expect(fitTrack(file)).toEqual([
      { t: 0, d: 0 },
      { t: 10, d: 30 },
      { t: 15, d: 30 },
    ]);
  });

  it('gives nothing for a run without distance', () => {
    expect(fitTrack(makeFit([0, 5, 10].map((s) => record(s, { hr: 120 }))))).toEqual([]);
    expect(fitTrack(makeFit([0, 5, 10].map((s) => record(s, { m: 0 }))))).toEqual([]);
  });

  it('reads both byte orders', () => {
    const run = [0, 5, 10].map((s) => record(s, { m: s * 3, hr: 120 }));
    expect(fitTrack(makeFit(run, true))).toEqual(fitTrack(makeFit(run)));
    expect(fitTrack(makeFit(run, true))).toHaveLength(3);
  });

  it('reads times packed into the header, also past their 32 seconds', () => {
    const run = [
      record(0, { m: 0 }),
      ...[25, 50, 75].map((s) => compressed(s, { m: s * 3, hr: 120 })),
    ];
    expect(fitTrack(makeFit(run))).toEqual([
      { t: 0, d: 0 },
      { t: 25, d: 75, hr: 120 },
      { t: 50, d: 150, hr: 120 },
      { t: 75, d: 225, hr: 120 },
    ]);
  });

  it('skips developer fields and other messages', () => {
    const file = makeFit([
      { global: 0, values: [{ field: 4, size: 4, value: 7 }] },
      { ...record(0, { m: 0 }), developer: [1, 2, 3] },
      { ...record(5, { m: 15 }), developer: [4, 5, 6, 7] },
      { global: 9999, values: [{ field: 253, size: 2, value: 7 }] },
      record(10, { m: 30 }),
    ]);
    expect(fitTrack(file).map((p) => p.d)).toEqual([0, 15, 30]);
  });

  it('keeps the points before the place where a file is cut off', () => {
    const file = makeFit([0, 5, 10, 15].map((s) => record(s, { m: s * 3 })));
    expect(fitTrack(file.slice(0, file.length - 8))).toEqual(fitTrack(file).slice(0, 3));
  });

  it('reads a file that starts inside a larger buffer', () => {
    const file = makeFit([0, 5].map((s) => record(s, { m: s * 3 })));
    const buffer = new Uint8Array(file.length + 7);
    buffer.set(file, 7);
    expect(fitTrack(buffer.subarray(7))).toHaveLength(2);
  });

  it('gives nothing for bytes that are no recording, and never throws', () => {
    let seed = 1;
    const random = () => (seed = (seed * 48271) % 2147483647);
    for (let i = 0; i < 100; i++) {
      const bytes = Uint8Array.from({ length: random() % 2000 }, () => random() % 256);
      expect(fitTrack(bytes)).toEqual([]);
    }
    expect(fitTrack(new Uint8Array())).toEqual([]);
  });

  it('never throws on a recording with broken bytes', () => {
    let seed = 7;
    const random = () => (seed = (seed * 48271) % 2147483647);
    const file = makeFit(seconds(0, 60).map((s) => record(s, { m: s * 3, hr: 120 })));
    for (let i = 0; i < 300; i++) {
      const bytes = file.slice();
      for (let k = 0; k < 5; k++) bytes[14 + (random() % (bytes.length - 14))] = random() % 256;
      const track = fitTrack(bytes);
      track.slice(1).forEach((p, at) => {
        expect(p.t).toBeGreaterThanOrEqual(track[at]?.t ?? 0);
        expect(p.d).toBeGreaterThanOrEqual(track[at]?.d ?? 0);
      });
    }
  });
});
