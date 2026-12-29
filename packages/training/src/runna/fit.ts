import { HR_SAMPLE_RANGE } from '@plansays/engine';
import type { FoundTrackPoint } from '../runImport.js';

// The FIT format: developer.garmin.com/fit/protocol
const SIGNATURE = 0x5449462e; // ".FIT"
const RECORD = 20;
const EVENT = 21;
const TIMESTAMP = 253;
const FIELDS = { record: { hr: 3, distance: 5 }, event: { event: 0, type: 1 } } as const;
const TIMER = 0;
const TIMER_START = 0;
const TIMER_STOPS = [1, 4, 8, 9];
const INVALID_U8 = 0xff;
const INVALID_U32 = 0xffffffff;
const POINT_S = 5;
// More than two days with a point every second
const MAX_SAMPLES = 200_000;

type Definition = {
  readonly little: boolean;
  readonly global: number;
  readonly fields: readonly { readonly id: number; readonly size: number }[];
  readonly developerBytes: number;
};
type Sample = { readonly at: number; readonly m?: number; readonly hr?: number };
type TimerEvent = { readonly at: number; readonly starts: boolean };

function readFile(view: DataView): { samples: Sample[]; events: TimerEvent[] } {
  const samples: Sample[] = [];
  const definitions = new Map<number, Definition>();
  const events: TimerEvent[] = [];
  let time: number | undefined;
  let at = view.getUint8(0);
  const end = Math.min(view.byteLength, at + view.getUint32(4, true));

  const define = (header: number) => {
    const little = view.getUint8(at + 1) === 0;
    const count = view.getUint8(at + 4);
    const fields = Array.from({ length: count }, (_, i) => ({
      id: view.getUint8(at + 5 + 3 * i),
      size: view.getUint8(at + 6 + 3 * i),
    }));
    const global = view.getUint16(at + 2, little);
    at += 5 + 3 * count;
    let developerBytes = 0;
    if ((header & 0x20) !== 0) {
      const extra = view.getUint8(at);
      for (let i = 0; i < extra; i++) developerBytes += view.getUint8(at + 2 + 3 * i);
      at += 1 + 3 * extra;
    }
    definitions.set(header & 0x0f, { little, global, fields, developerBytes });
  };

  const read = ({ little, global, fields, developerBytes }: Definition, packedTime?: number) => {
    // Only the fields needed, so a position is never read
    const wanted: readonly number[] =
      global === RECORD
        ? Object.values(FIELDS.record)
        : global === EVENT
          ? Object.values(FIELDS.event)
          : [];
    const values = new Map<number, number>();
    for (const { id, size } of fields) {
      if (id === TIMESTAMP || wanted.includes(id)) {
        if (size === 4) values.set(id, view.getUint32(at, little));
        if (size === 1) values.set(id, view.getUint8(at));
      }
      at += size;
    }
    at += developerBytes;
    const stamp = values.get(TIMESTAMP);
    if (packedTime !== undefined && time !== undefined) {
      time += (packedTime - (time & 0x1f)) & 0x1f;
    } else if (stamp !== undefined && stamp !== INVALID_U32) {
      time = stamp;
    }
    if (time === undefined) return;
    if (global === EVENT && values.get(FIELDS.event.event) === TIMER) {
      const type = values.get(FIELDS.event.type);
      if (type === TIMER_START) events.push({ at: time, starts: true });
      else if (type !== undefined && TIMER_STOPS.includes(type)) {
        events.push({ at: time, starts: false });
      }
    }
    if (global === RECORD) {
      const m = values.get(FIELDS.record.distance);
      const hr = values.get(FIELDS.record.hr);
      samples.push({
        at: time,
        ...(m !== undefined && m !== INVALID_U32 && { m: m / 100 }),
        ...(hr !== undefined &&
          hr !== INVALID_U8 &&
          hr >= HR_SAMPLE_RANGE.min &&
          hr <= HR_SAMPLE_RANGE.max && { hr }),
      });
    }
  };

  try {
    while (at < end && samples.length < MAX_SAMPLES) {
      const header = view.getUint8(at++);
      const packed = (header & 0x80) !== 0;
      if (!packed && (header & 0x40) !== 0) {
        define(header);
        continue;
      }
      const definition = definitions.get(packed ? (header >> 5) & 3 : header & 0x0f);
      // Without it the length of the message is unknown
      if (definition === undefined) break;
      // No recording has empty fields, and they would make a tiny file slow to read
      if (definition.fields.some((f) => f.size === 0)) break;
      read(definition, packed ? header & 0x1f : undefined);
    }
  } catch (e) {
    // The file is cut off here: what came before still counts
    if (!(e instanceof RangeError)) throw e;
  }
  return { samples, events };
}

// The track of a recorded run, a point about every 5 s of moving time. Empty when the file has no
// distances or is no recording; positions are never read
export function fitTrack(bytes: Uint8Array): readonly FoundTrackPoint[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.byteLength < 12 || view.getUint32(8, true) !== SIGNATURE) return [];
  const { samples, events } = readFile(view);
  const [first] = samples;
  if (first === undefined || !samples.some((s) => (s.m ?? 0) > 0)) return [];
  // The file can have the timer before, between or after the points
  events.sort((a, b) => a.at - b.at);
  const start = Math.min(first.at, events.find((e) => e.starts)?.at ?? first.at);

  const track: FoundTrackPoint[] = [];
  let next = 0;
  let stopped: number | undefined;
  let paused = 0;
  let bucket: number | undefined;
  let beats = { sum: 0, count: 0 };
  let d = 0;
  let last = start;
  for (const { at, m, hr } of samples) {
    if (at < last) continue;
    last = at;
    for (let e = events[next]; e && (e.at < at || (e.at === at && e.starts)); e = events[++next]) {
      if (!e.starts) stopped ??= e.at;
      else if (stopped !== undefined) {
        paused += e.at - stopped;
        stopped = undefined;
      }
    }
    if (stopped !== undefined) continue;
    const t = at - start - paused;
    d = Math.max(d, m ?? 0);
    const into = Math.ceil(t / POINT_S);
    if (into === bucket) track.pop();
    else beats = { sum: 0, count: 0 };
    bucket = into;
    if (hr !== undefined) beats = { sum: beats.sum + hr, count: beats.count + 1 };
    track.push({ t, d, ...(beats.count > 0 && { hr: Math.round(beats.sum / beats.count) }) });
  }
  return track;
}
