import { MAX_REPEAT, MILE_M, PACE_WINDOW_S, distanceMetres } from '@plansays/engine';

// Paces are seconds per km, fast below slow
export type TextStep = {
  readonly kind: 'run' | 'walk';
  readonly metres?: number;
  readonly seconds?: number;
  readonly pace?: { readonly fast: number; readonly slow: number };
  readonly ceiling?: number;
  readonly easy?: true;
};
export type TextBlock = { readonly repeat: number; readonly steps: readonly TextStep[] };
export type TextWorkout = {
  readonly warmup?: TextStep;
  readonly blocks: readonly TextBlock[];
  readonly cooldown?: TextStep;
};

const MAX_TEXT = 10_000;
const MAX_STEPS = 200;
const MAX_METRES = 100_000;
const MAX_SECONDS = 86_400;
const PACE_LIMITS = { fast: 100, slow: 1800 };

const NUMBER = String.raw`\d{1,5}(?:\.\d{1,3})?`;
const DISTANCE = String.raw`${NUMBER}\s?(?:km|m|mi|miles?)\b(?!/h)`;
const CLOCK = String.raw`\d{1,2}:\d{2}`;
const TIME = String.raw`(?:${NUMBER}[\s-]?(?:s|secs?|seconds?|mins?|minutes?|hrs?|hours?)\b|${CLOCK}(?![\d:]|\s?[/-]))`;
// A speed or a pace, or a band of them
const SPEED = String.raw`(${NUMBER}|${CLOCK})(?:\s?-\s?(${NUMBER}|${CLOCK}))?\s?(kph|km/h|mph|/\s?km|/\s?mi(?:le)?)(?![a-z])`;
const EASY_PACE = String.raw`(?:a |an )?(?:conversational|easy) pace\b`;

const re = (source: string) => new RegExp(source, 'i');
const AMOUNT_FIRST = re(`^(${DISTANCE}|${TIME})\\s*`);
const AT_SPEED = re(`^at ${SPEED}`);
const AT_EASY = re(`^at ${EASY_PACE}`);
const LABEL_BEFORE_AT = /^([a-z][a-z -]{0,40}?)\s+(?=at\b)/i;
const LABEL =
  /^(?:(?:easy|steady|long|recovery|warm[ -]?up|cool[ -]?down) )?(?:run|jog|strides?|race|time trial|warm[ -]?up|cool[ -]?down)\b/i;
const REST = /^(?:walking |standing )?(?:rest|recovery|walk)\b(?! (?:run|jog))/i;
const EASY_LABEL = /\b(?:easy|recovery|jog|warm|cool)\b/i;
const CEILING = re(`^no faster than ${SPEED}`);
const BAND = re(`^${SPEED}$`);
const CONNECTOR = /^(?:then|followed by|and|plus|with|including)\s+/i;
const HAS_DISTANCE = re(`(?:^|[^\\d.])${DISTANCE}`);
const HAS_SPEED = re(`(?:^|[^\\d.:])${SPEED}`);
const HAS_TIME = re(`(?:^|[^\\d.:])${TIME}`);
const DISTANCE_AT_SPEED = re(`${DISTANCE}[^,]{0,60}? at ${SPEED}`);
// A comparison names a pace or a race that is no part of the workout
const COMPARISON = /\bthan your\b/i;
const STRIDES = /\bstrides?\b/i;
const RACE_BY_NAME = /^(half[ -])?marathon(?= race\b)/i;

const REPS = /^(\d{1,4}) reps? of:?$/i;
const REPEAT = /^repeat the following (\d{1,4})\s?x:?$/i;
const LIKE_REPEAT = /\d\s?(?:x|reps?|sets?|rounds?|times)\b/i;
const LINE = /^-{3,}$/;
const BULLET = /^[•*]\s*/;

// Not understood: thrown inside this file only, as a workout is taken whole or not at all
class NotUnderstood extends Error {}
function give(): never {
  throw new NotUnderstood();
}

function clock(value: string): number {
  const [minutes, seconds] = value.split(':');
  if (seconds === undefined || Number(seconds) > 59) return give();
  return Number(minutes) * 60 + Number(seconds);
}

function secondsPerKm(value: string, unit: string): number {
  const perUnit = unit.startsWith('/') ? clock(value) : 3600 / Number(value);
  const pace = /^mph|mi/.test(unit) ? (perUnit * 1000) / MILE_M : perUnit;
  return pace >= PACE_LIMITS.fast && pace <= PACE_LIMITS.slow ? pace : give();
}

// The groups of SPEED as a band; one value gives a band as wide as our own workouts have
function bandOf(match: RegExpExecArray): { fast: number; slow: number } {
  const [, first = '', second, unit = ''] = match;
  const a = secondsPerKm(first, unit.toLowerCase());
  if (second === undefined) return { fast: a - PACE_WINDOW_S, slow: a + PACE_WINDOW_S };
  const b = secondsPerKm(second, unit.toLowerCase());
  return { fast: Math.min(a, b), slow: Math.max(a, b) };
}

function ceilingOf(text: string): number | undefined {
  const match = CEILING.exec(text);
  return match ? secondsPerKm(match[1] ?? '', (match[3] ?? '').toLowerCase()) : undefined;
}

const namesPart = (text: string): boolean =>
  HAS_DISTANCE.test(text) || HAS_SPEED.test(text) || HAS_TIME.test(text);

function amountOf(text: string): Pick<TextStep, 'metres' | 'seconds'> {
  if (text.includes(':')) return { seconds: clock(text.trim()) };
  const value = Number.parseFloat(text);
  const unit = text.replace(/[\d.\s-]/g, '').toLowerCase();
  if (/^(?:km|m|mi|miles?)$/.test(unit)) {
    const perUnit = unit === 'km' ? 1000 : unit === 'm' ? 1 : MILE_M;
    const metres = Math.round(value * perUnit * 1000) / 1000;
    return metres > 0 && metres <= MAX_METRES ? { metres } : give();
  }
  const seconds = value * (unit.startsWith('h') ? 3600 : unit.startsWith('m') ? 60 : 1);
  return seconds > 0 && seconds <= MAX_SECONDS ? { seconds } : give();
}

type Named = { readonly step: TextStep; readonly role?: 'warmup' | 'cooldown' };

// One amount with what to do: `400m at 12kph`, `2km warm up at a conversational pace`, `90s rest`.
// notes: what stood in brackets
function stepOf(text: string, notes: readonly string[]): Named {
  const amountText = AMOUNT_FIRST.exec(text)?.[0] ?? give();
  const amount = amountOf(amountText);
  const after = text.slice(amountText.length);
  const rest = REST.exec(after);
  if (rest) return checkTail(after.slice(rest[0].length), { step: { kind: 'walk', ...amount } });

  const label = (LABEL_BEFORE_AT.exec(after) ?? LABEL.exec(after))?.[0] ?? '';
  const target = after.slice(label.length).trim();
  const speed = AT_SPEED.exec(target);
  const easy = speed ? null : AT_EASY.exec(target);
  if (!speed && !easy && label === '' && target !== '') give();
  const band = speed && notes.map((note) => BAND.exec(note)).find((m) => m?.[2] !== undefined);
  const isEasy = !speed && (easy !== null || EASY_LABEL.test(label));
  const ceiling = notes.map(ceilingOf).find((c) => c !== undefined);
  const role = /^warm/i.test(label) ? 'warmup' : /^cool/i.test(label) ? 'cooldown' : undefined;
  return checkTail(target.slice((speed ?? easy)?.[0].length ?? 0), {
    step: {
      kind: 'run',
      ...amount,
      ...(speed && { pace: bandOf(band ?? speed) }),
      ...(ceiling !== undefined && { ceiling }),
      ...(isEasy && { easy: true }),
    },
    ...(role !== undefined && { role }),
  });
}

// Words after a step are a remark, but not when they name another part or a pace in words
function checkTail(tail: string, named: Named): Named {
  return namesPart(tail) || /^\s*at\b/i.test(tail) ? give() : named;
}

// The steps of one line. Empty for a remark; not understood when it names a distance, a time or a
// pace that is no step, or a repeat
function lineSteps(raw: string): Named[] {
  const line = raw.replace(
    RACE_BY_NAME,
    (_, half?: string) => `${distanceMetres(half ? 'half' : 'marathon')}m`,
  );
  if (!AMOUNT_FIRST.test(line)) {
    return namesPart(line) || LIKE_REPEAT.test(line) ? give() : [];
  }
  const steps: Named[] = [];
  // Brackets stay with their part, and nothing inside them splits it
  const parts = line
    .replace(/\([^()]*\)/g, (note) => note.replace(/[,;.!](?=\s)/g, ' '))
    .split(/[,;.!](?:\s+|$)/);
  for (const part of parts) {
    const notes = [...part.matchAll(/\(([^()]*)\)/g)].map((m) => (m[1] ?? '').trim());
    const text = part
      .replace(/\([^()]*\)/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .replace(CONNECTOR, '');
    if (notes.some((note) => HAS_DISTANCE.test(note) || HAS_TIME.test(note))) give();
    const ceiling = ceilingOf(text);
    const last = steps.at(-1);
    if (AMOUNT_FIRST.test(text)) steps.push(stepOf(text, notes));
    else if (ceiling !== undefined && last !== undefined) {
      steps[steps.length - 1] = { ...last, step: { ...last.step, ceiling } };
    } else if (last?.role === 'warmup' && STRIDES.test(text) && !HAS_DISTANCE.test(text)) {
      // They are inside the distance of the warm-up
    } else if (last?.role === 'cooldown' && !HAS_DISTANCE.test(text) && !HAS_SPEED.test(text)) {
      // Advice about the time after the workout
    } else if (COMPARISON.test(text) ? DISTANCE_AT_SPEED.test(text) : namesPart(text)) give();
  }
  return steps;
}

const repeatOf = (count: string | undefined): number => {
  const repeat = Number(count);
  return repeat >= 1 && repeat <= MAX_REPEAT ? repeat : give();
};

type OpenBlock = { readonly repeat: number; readonly steps: TextStep[] };

// A part with repeats of its own is written out, as a block can't hold another
function unrolled(repeat: number, blocks: readonly OpenBlock[]): readonly OpenBlock[] {
  const [only] = blocks;
  if (only === undefined || blocks.length * repeat > MAX_STEPS) return give();
  if (blocks.length === 1 && only.repeat === 1) return [{ repeat, steps: only.steps }];
  return Array.from({ length: repeat }, () => blocks).flat();
}

function read(text: string): TextWorkout {
  const blocks: OpenBlock[] = [];
  let warmup: TextStep | undefined;
  let cooldown: TextStep | undefined;
  // The repeated part being read: one with bullets ends at the first line without, one between
  // lines at the second line
  let bullets: TextStep[] | undefined;
  let part: { isOpen: boolean; repeat: number; blocks: OpenBlock[] } | undefined;
  let single: TextStep[] | undefined;

  const begin = (repeat: number): TextStep[] => {
    if (cooldown !== undefined) give();
    const steps: TextStep[] = [];
    (part?.blocks ?? blocks).push({ repeat, steps });
    single = undefined;
    return steps;
  };
  const add = ({ step, role }: Named) => {
    if (cooldown !== undefined) give();
    if (role !== undefined && (bullets ?? part) !== undefined) give();
    if (role === 'cooldown') cooldown = step;
    else if (role === 'warmup') {
      if (warmup !== undefined || blocks.length > 0) give();
      warmup = step;
    } else (bullets ?? (single ??= begin(1))).push(step);
  };

  for (const raw of text.split(/\r?\n/)) {
    const line = raw
      .replace(/[\u00a0\u202f]/g, ' ')
      .replace(/[–—]/g, '-')
      .trim();
    if (line === '') continue;
    const isBullet = BULLET.test(line);
    if (!isBullet) bullets = undefined;
    else if (bullets === undefined && part === undefined) give();
    if (part?.isOpen === false) {
      if (!LINE.test(line)) give();
      part.isOpen = true;
      continue;
    }
    if (LINE.test(line)) {
      if (part) blocks.push(...unrolled(part.repeat, part.blocks));
      part = undefined;
      single = undefined;
      continue;
    }
    const reps = REPS.exec(line);
    const repeated = REPEAT.exec(line);
    if (repeated && (part || cooldown)) give();
    if (reps) bullets = begin(repeatOf(reps[1]));
    else if (repeated) {
      single = undefined;
      part = { isOpen: false, repeat: repeatOf(repeated[1]), blocks: [] };
    } else lineSteps(line.replace(BULLET, '')).forEach(add);
  }
  if (part !== undefined || blocks.some((b) => b.steps.length === 0)) give();
  const count = blocks.reduce((sum, b) => sum + b.steps.length, 0);
  if (count === 0 || count > MAX_STEPS) give();
  return { ...(warmup && { warmup }), blocks, ...(cooldown && { cooldown }) };
}

// A workout as its steps, or undefined when a line with a distance or a pace isn't understood:
// half a workout would be a wrong one. English, metric or miles
export function workoutText(text: string): TextWorkout | undefined {
  if (text.length > MAX_TEXT) return undefined;
  try {
    return read(text);
  } catch (e) {
    if (e instanceof NotUnderstood) return undefined;
    throw e;
  }
}
