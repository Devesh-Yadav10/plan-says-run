import { isLongRun } from './adjust.js';
import { checkPlan, isTakenSteps } from './checks.js';
import { addDays, daysBetween, mondayOf, sameWeek, WEEKDAYS, weekdayOf } from './dates.js';
import { InvalidRequestError, PlanTooLongError } from './errors.js';
import { generateWithHorizon, raceDayRoles, withSessions } from './generate.js';
import { getTemplate, sessionPurpose } from './library.js';
import { byDate, withDismissals, withEntries } from './log.js';
import { carryAcross, plannedDate } from './acrossweeks.js';
import { easedBack } from './missed.js';
import { continued, isoDate, plannedId } from './operations.js';
import { nearestStandard } from './phases.js';
import { weekOfReason } from './reasons.js';
import { buildRunSession, easyStepS } from './steps.js';
import { strengthSession } from './strength.js';
import {
  LEVEL_LIMITS,
  LOADED_PHASES,
  LONG_RUN_SHARE_START,
  MAX_ACTIVITY_M,
  MAX_ACTIVITY_S,
  MAX_RUN_ID_LENGTH,
  MAX_TEXT_LENGTH,
  MAX_WEEKLY_VOLUME_KM,
  MIN_EASY_RUN_S,
  MIN_RACE_RUNS_PER_WEEK,
  MISSED_MIN_DAYS_OFF,
  PLAN_WEEKS,
  RACE_PLAN_CONTINUOUS_MIN,
  STRENGTH_DOWNGRADED_MINUTES,
  TAKEOVER_COMPARED_WEEKS,
  TAKEOVER_LIGHT_SHARE,
  TAKEOVER_LOADED_WEEKS,
  TAKEOVER_LONG_SHARE,
  TAKEOVER_MAX_WEEKS,
  TAKEOVER_MIN_RUN_WEEKS,
  TAKEOVER_PAUSE_DAYS,
  TAKEOVER_RESULT_DAYS,
  TAKEOVER_WEEKS,
} from './tables.js';
import { isTakenKind, isTakenOver, takenRun } from './takenover.js';
import { inFreeSlot, keptRuns, placedAgain, skipsFrom, takenSlots } from './takeoveragain.js';
import type { KeptRuns, PlanHere } from './takeoveragain.js';
import type {
  IsoDate,
  Plan,
  PlanRequest,
  Reason,
  RunSession,
  Session,
  StrengthSession,
  TakenWorkout,
  TakeoverResume,
  Week,
} from './types.js';
import { validateRequest } from './validate.js';

export type RaceRequest = Extract<PlanRequest, { kind: 'race' }>;
export type DoneRun = {
  readonly date: IsoDate;
  readonly distanceM: number; // 0 when none was recorded
  readonly movingS: number;
};
export type TakeoverInput = {
  readonly request: RaceRequest; // startDate: the Monday of the first week of the plan before
  readonly sourceId: string; // of the plan before
  readonly workouts: readonly TakenWorkout[];
  readonly done: readonly DoneRun[]; // every run, those of the workouts and those before the plan too, each once
  readonly doneStrength: readonly IsoDate[];
  readonly easeBack: boolean; // ramp back in after a pause up to today
  readonly fromKm?: number; // the weekly distance the runner says to go on from, instead of what was run
};
export type TakeoverResult = {
  readonly plan: Plan;
  readonly warnings: readonly Reason[];
  readonly startsFromKm: number; // the weekly distance the weeks ahead go on from
  readonly daysOff: number; // since the last run, up to yesterday
};

// Past the end of every plan: the weeks as they are without anything to go on from
const NOWHERE: TakeoverResume = {
  week: TAKEOVER_MAX_WEEKS + 1,
  volumeS: 1,
  longRunS: 1,
};

const sum = (values: readonly number[]): number => values.reduce((a, b) => a + b, 0);
const isRun = (s: Session): s is RunSession => s.kind === 'run';
const isHard = (s: RunSession): boolean => s.quality || isLongRun(s);
const isLowerStrength = (s: Session): s is StrengthSession =>
  s.kind === 'strength' && (s.type === 'lower' || s.type === 'full');
const isLoadedWeek = (w: Week): boolean => LOADED_PHASES.includes(w.phase) && !w.isCutback;
const secondsOf = (runs: readonly RunSession[]): number =>
  sum(runs.map((s) => s.estimatedDurationS));
const latestOf = (dated: readonly { readonly date: IsoDate }[]): IsoDate | undefined =>
  dated
    .map((x) => x.date)
    .sort()
    .at(-1);

function checkedRequest(input: RaceRequest, today: IsoDate): RaceRequest {
  const request = validateRequest(input);
  if (request.kind !== 'race')
    throw new InvalidRequestError('request.kind', 'only a race plan can be taken over');
  const { startDate, race } = request;
  if (weekdayOf(startDate) !== 'mon')
    throw new InvalidRequestError('request.startDate', 'must be a Monday', { code: 'not-monday' });
  if (startDate > today)
    throw new InvalidRequestError('request.startDate', 'must be today or earlier', {
      code: 'plan-not-begun',
    });
  if (race.date <= today)
    throw new InvalidRequestError('request.race.date', 'must be after today', {
      code: 'date-past',
      params: { date: 'race' },
    });
  const { canRunContinuouslyMinutes: minutes } = request.runner;
  if (minutes !== undefined && minutes < RACE_PLAN_CONTINUOUS_MIN)
    throw new InvalidRequestError(
      'request.runner.canRunContinuouslyMinutes',
      'a plan that starts with run/walk weeks cannot be taken over',
    );
  // The longest plan of ours is the limit for what is ahead
  const lastMonday = mondayOf(race.date);
  const { max } = PLAN_WEEKS[nearestStandard(race.distance)];
  const weeksFrom = (day: IsoDate): number => daysBetween(mondayOf(day), lastMonday) / 7 + 1;
  if (weeksFrom(today) > max) throw new PlanTooLongError(addDays(lastMonday, -7 * (max - 1)));
  if (weeksFrom(startDate) > TAKEOVER_MAX_WEEKS)
    throw new PlanTooLongError(addDays(lastMonday, -7 * (TAKEOVER_MAX_WEEKS - 1)));
  return request;
}

const isAmount = (v: number): boolean => Number.isFinite(v) && v >= 0;

function checkRuns(field: string, runs: readonly DoneRun[], today: IsoDate): void {
  runs.forEach(({ date, distanceM, movingS }, i) => {
    if (isoDate(date, `${field}[${i}].date`, 'run') > today)
      throw new InvalidRequestError(`${field}[${i}].date`, 'must be today or earlier');
    if (!isAmount(distanceM) || !isAmount(movingS))
      throw new InvalidRequestError(`${field}[${i}]`, 'needs a distance and a time');
  });
}

function checkWorkouts(workouts: readonly TakenWorkout[]): void {
  const ids = new Set<string>();
  workouts.forEach(({ runId, kind, steps, distanceM, movingS }, i) => {
    const refuse = (what: string): never => {
      throw new InvalidRequestError(`workouts[${i}]`, what);
    };
    if (typeof runId !== 'string' || runId === '' || runId.length > MAX_RUN_ID_LENGTH)
      refuse(`needs a run id of 1-${MAX_RUN_ID_LENGTH} characters`);
    if (ids.has(runId)) refuse('has the run of another workout');
    ids.add(runId);
    if (!isTakenKind(kind)) refuse('is of an unknown kind');
    if (movingS === 0 || movingS > MAX_ACTIVITY_S || distanceM > MAX_ACTIVITY_M)
      refuse('has a time or distance out of range');
    if (steps !== undefined && !isTakenSteps(steps)) refuse('has steps of the wrong shape');
  });
}

// What was run, week by week, in the seconds our weeks are planned in
interface History {
  // By how many weeks before this one; 0 is this week
  readonly weekS: (back: number) => number;
  readonly longestS: (back: number) => number;
  readonly runS: (run: DoneRun) => number;
  readonly paceS: number; // seconds per km
}

function historyOf(done: readonly DoneRun[], shape: Plan, monday: IsoDate): History {
  const { profile } = shape;
  const training = shape.weeks.filter((w) => !w.sessions.some((s) => s.kind === 'race'));
  const plannedS = sum(training.map((w) => w.plannedDurationS));
  const plannedKm = sum(training.map((w) => w.plannedDistanceM ?? 0)) / 1000;
  // A plan by time compares times, and one by distance distances, whatever the paces are
  const byTime = profile.planBy === 'time';
  const measured = byTime ? done.filter((r) => r.distanceM > 0 && r.movingS > 0) : [];
  let paceS = profile.conversionPace as number;
  if (measured.length > 0) {
    paceS = sum(measured.map((r) => r.movingS)) / (sum(measured.map((r) => r.distanceM)) / 1000);
  } else if (plannedKm > 0) {
    paceS = plannedS / plannedKm;
  }
  const runS = ({ distanceM, movingS }: DoneRun): number =>
    distanceM === 0 || (byTime && movingS > 0) ? movingS : (distanceM / 1000) * paceS;
  // Each week once: a runner can bring many years of runs
  const weeks = new Map<IsoDate, { sumS: number; longestS: number }>();
  for (const run of done) {
    const start = mondayOf(run.date);
    const { sumS, longestS } = weeks.get(start) ?? { sumS: 0, longestS: 0 };
    weeks.set(start, { sumS: sumS + runS(run), longestS: Math.max(longestS, runS(run)) });
  }
  const weekAt = (back: number) => weeks.get(addDays(monday, -7 * back));
  return {
    weekS: (back) => weekAt(back)?.sumS ?? 0,
    longestS: (back) => weekAt(back)?.longestS ?? 0,
    runS,
    paceS,
  };
}

// How many finished weeks in a row, up to the last one, were loaded: with a run, and with no less
// than TAKEOVER_LIGHT_SHARE of the largest of the ones before. More than are allowed don't matter
function loadedStreak({ weekS }: History): number {
  for (let back = 1; back <= TAKEOVER_LOADED_WEEKS; back++) {
    const before = Array.from({ length: TAKEOVER_COMPARED_WEEKS }, (_, i) => weekS(back + 1 + i));
    const own = weekS(back);
    if (own === 0 || own < TAKEOVER_LIGHT_SHARE * Math.max(...before)) return back - 1;
  }
  return TAKEOVER_LOADED_WEEKS;
}

// The week that would be one loaded week too many in a row, if one comes before a cutback of ours
function lighterWeek(shape: Plan, week: number, streak: number): number | undefined {
  let loaded = streak;
  for (const w of shape.weeks.filter((x) => x.index >= week)) {
    if (!isLoadedWeek(w)) return undefined;
    loaded++;
    if (loaded > TAKEOVER_LOADED_WEEKS) {
      // Right before a cutback or the taper there would be two light weeks in a row
      const next = shape.weeks.find((x) => x.index === w.index + 1);
      return next && isLoadedWeek(next) ? w.index : undefined;
    }
  }
  return undefined;
}

// The volume and longest run the runner is at. `skip`: finished weeks of a pause to look past
function currentLevel(
  input: TakeoverInput,
  request: RaceRequest,
  shape: Plan,
  history: History,
  week: number,
  skip: number,
): { volumeS: number; longRunS: number; fewRuns: boolean; stated: boolean } {
  const { weekS, longestS, paceS } = history;
  const { weeklyVolumeKm, longestRunKm } = request.fitness;
  const limits = LEVEL_LIMITS[request.runner.level];
  const window = Array.from({ length: TAKEOVER_WEEKS }, (_, i) => i + 1 + skip);
  const enoughRuns = window.filter((back) => weekS(back) > 0).length >= TAKEOVER_MIN_RUN_WEEKS;
  // The long run of this week was planned to grow, so next week goes on from what came before it
  const grownS = longestS(0) / (1 + limits.maxGrowth);
  const longestRunS = Math.max(grownS, ...window.map(longestS));
  const at = (volumeS: number, longRunS: number, stated = false) => ({
    volumeS,
    longRunS: Math.max(
      longRunS > 0 ? longRunS : LONG_RUN_SHARE_START * volumeS,
      MIN_EASY_RUN_S[request.runner.level],
    ),
    fewRuns: input.fromKm === undefined && !enoughRuns,
    stated,
  });

  if (input.fromKm !== undefined) return at(input.fromKm * paceS, longestRunS, true);
  if (!enoughRuns && weeklyVolumeKm !== undefined) {
    const statedS = longestRunKm === undefined ? longestRunS : longestRunKm * paceS;
    return at(weeklyVolumeKm * paceS, statedS, true);
  }
  // Weeks before the first run on record aren't empty weeks, they are unknown
  const known = window.filter((back) => window.some((b) => b >= back && weekS(b) > 0));
  if (known.length === 0) return at(limits.defaultStartKm * paceS, longestRunS);
  // Our own weeks say which of them would have been cutbacks. Before the plan its first week stands
  // for them
  const first = shape.weeks[0] as Week;
  const ours = (back: number): number =>
    (shape.weeks.find((w) => w.index === week - back) ?? first).plannedDurationS;
  const reached =
    shape.weeks.filter((w) => w.index < week && w.phase !== 'taper' && !w.isCutback).at(-1) ??
    first;
  const share = sum(known.map(weekS)) / sum(known.map(ours));
  const best = Math.max(...known.map(weekS));
  return at(Math.min(share * reached.plannedDurationS, best), longestRunS);
}

const holdsTrial = (w: Week): boolean =>
  w.sessions.some((s) => s.kind === 'run' && !isTakenOver(s) && s.templateId === 'time-trial-5k');

const isLeft = (s: Session, today: IsoDate, doneToday: boolean): boolean =>
  s.date > today || (s.date === today && !doneToday);

function asCore(s: StrengthSession, week: number): StrengthSession {
  const from = { type: s.type, intensity: s.intensity };
  const to = { type: 'core', intensity: 'light' } as const;
  return strengthSession(s.date, to.type, to.intensity, STRENGTH_DOWNGRADED_MINUTES, s.slot, [
    { code: 'STRENGTH_DOWNGRADED', params: { from, to, week } },
  ]);
}

// The strength of ours that is left of this week, light where a hard run was done the day before
function restOfStrength(
  planned: Week,
  doneStrength: readonly IsoDate[],
  hardDone: ReadonlySet<IsoDate>,
  today: IsoDate,
): StrengthSession[] {
  const ours = planned.sessions.filter((s) => s.kind === 'strength');
  const done = doneStrength.filter((d) => d >= planned.startDate && d <= today).length;
  return ours
    .filter((s) => isLeft(s, today, doneStrength.includes(today)))
    .slice(0, Math.max(0, ours.length - done))
    .map((s) =>
      isLowerStrength(s) && hardDone.has(addDays(s.date, -1)) ? asCore(s, planned.index) : s,
    );
}

// A later day of the week for a hard run, free and away from every other hard one
function freeDayFor(
  run: RunSession,
  others: readonly Session[],
  hardDone: ReadonlySet<IsoDate>,
  { race, runner }: RaceRequest,
): IsoDate | undefined {
  const monday = mondayOf(run.date);
  const fixed = raceDayRoles(race.date, runner.availableDays, monday);
  const running = others.filter((s) => s.kind !== 'strength');
  const hardDays = [
    ...hardDone,
    ...running.filter((s) => !isRun(s) || isHard(s)).map((s) => s.date),
  ];
  const legs = others.filter(isLowerStrength);
  return WEEKDAYS.filter((day) => runner.availableDays.includes(day) && fixed[day] === undefined)
    .map((day) => addDays(monday, WEEKDAYS.indexOf(day)))
    .find(
      (date) =>
        date > run.date &&
        !running.some((s) => s.date === date) &&
        !hardDays.some((d) => Math.abs(daysBetween(d, date)) <= 1) &&
        !legs.some(
          (s) =>
            (s.intensity !== 'light' && addDays(s.date, 1) === date) ||
            (isLongRun(run) && addDays(date, 1) === s.date),
        ),
    );
}

// The rest of this week: ours minus what is done, with our hard runs clear of the ones done
function restOfWeek(
  plan: Plan,
  planned: Week,
  behind: readonly RunSession[],
  { done, doneStrength }: Pick<TakeoverInput, 'done' | 'doneStrength'>,
  history: History,
  today: IsoDate,
): Session[] {
  const request = plan.request as RaceRequest;
  const monday = planned.startDate;
  const unit = request.unit ?? 'km';
  const floorS = MIN_EASY_RUN_S[request.runner.level];
  const doneRuns = done.filter((r) => r.date >= monday);
  const ranToday = doneRuns.some((r) => r.date === today);

  const ours = planned.sessions.filter(isRun);
  const races = planned.sessions.filter((s) => s.kind === 'race');
  const easyRuns = ours.filter((s) => !isHard(s));
  const easyS = easyRuns.length > 0 ? secondsOf(easyRuns) / easyRuns.length : floorS;
  const easyRun = (date: IsoDate, targetS: number): RunSession => {
    const template = getTemplate('easy');
    return buildRunSession({
      template,
      date,
      slot: 1,
      targetS,
      progress: 0,
      isCutback: planned.isCutback,
      profile: plan.profile,
      why: [
        sessionPurpose(template, unit),
        { code: 'PHASE_PURPOSE', params: { phase: planned.phase } },
      ],
      unit,
    });
  };

  const longRun = ours.find(isLongRun);
  const longDone = longRun
    ? doneRuns.filter((r) => history.runS(r) >= TAKEOVER_LONG_SHARE * longRun.estimatedDurationS)
    : [];
  let hardLeft =
    ours.filter((s) => s.quality).length -
    behind.filter((s) => s.date >= monday && s.quality).length;
  let runs = ours
    .filter((s) => isLeft(s, today, ranToday))
    .map((s) => {
      if (isLongRun(s)) return longDone.length > 0 ? easyRun(s.date, easyS) : s;
      if (!s.quality) return s;
      hardLeft--;
      return hardLeft >= 0 ? s : easyRun(s.date, easyS);
    });
  // What makes the week is kept longest: an easy run goes first, the long run last
  const worth = (s: RunSession): number => {
    if (isLongRun(s)) return 2;
    return s.quality ? 1 : 0;
  };
  const dropLeast = (): void => {
    const [least] = [...runs].reverse().sort((a, b) => worth(a) - worth(b));
    runs = runs.filter((s) => s !== least);
  };
  while (runs.length > Math.max(0, ours.length - doneRuns.length)) dropLeast();

  const hardDone = new Set([
    ...behind.filter(isHard).map((s) => s.date),
    ...longDone.map((r) => r.date),
  ]);
  const strength = restOfStrength(planned, doneStrength, hardDone, today);

  // Ours gives way: to a free day of the week away from every hard one, else it is run easy
  const clashing = runs.find((s) => isHard(s) && hardDone.has(addDays(s.date, -1)));
  if (clashing) {
    const others = runs.filter((s) => s !== clashing);
    const date = freeDayFor(clashing, [...others, ...strength, ...races], hardDone, request);
    const placed = date
      ? { ...clashing, date, id: clashing.id.replace(clashing.date, date) }
      : easyRun(clashing.date, easyS);
    runs = [...others, placed];
  }

  // The volume that is left goes to the hard runs first
  const stepS = easyStepS(plan.profile, unit);
  const leftS = secondsOf(ours) - sum(doneRuns.map(history.runS));
  while (runs.length > 0 && secondsOf(runs) > leftS + stepS / 2) {
    const easy = runs.filter((s) => !isHard(s));
    const eachS = (leftS - secondsOf(runs.filter(isHard))) / easy.length;
    if (easy.length > 0 && eachS >= floorS) {
      runs = runs.map((s) =>
        isHard(s) ? s : easyRun(s.date, Math.min(eachS, s.estimatedDurationS)),
      );
      break;
    }
    if (runs.length === 1 && leftS >= floorS) {
      runs = runs.map((s) => easyRun(s.date, leftS));
      break;
    }
    dropLeast();
  }
  return withoutSundayLegs(planned, [...runs, ...strength, ...races]);
}

// Leg strength on Sunday stands beside a hard run. Without it, the next Monday can be hard
function withoutSundayLegs(week: Week, sessions: readonly Session[]): Session[] {
  const sunday = addDays(week.startDate, 6);
  const isHardDay = sessions.some(
    (s) => s.date === sunday && (s.kind === 'race' || (isRun(s) && isHard(s))),
  );
  return sessions.map((s) =>
    s.date === sunday && isLowerStrength(s) && s.intensity !== 'light' && !isHardDay
      ? asCore(s, week.index)
      : s,
  );
}

// Runs logged in the plan by hand on a day without a recorded one
const loggedByHand = ({ runs, log }: KeptRuns, recorded: readonly DoneRun[]): DoneRun[] =>
  runs
    .filter((s) => log.some((l) => l.sessionId === s.id && l.runId === undefined))
    .filter((s) => !recorded.some((r) => r.date === s.date))
    .map((s) => ({
      date: s.date,
      distanceM: s.estimatedDistanceM ?? 0,
      movingS: s.estimatedDurationS,
    }));

// A plan that goes on from one made elsewhere: the finished workouts stay as they were run, and the
// weeks ahead are ours, from the volume the runner is at. here: the plan that took over the same one
// before; what is done in it stays, and what the runner planned ahead is placed again
export function takeOver(input: TakeoverInput, today: IsoDate, here?: PlanHere): TakeoverResult {
  isoDate(today, 'today');
  const request = checkedRequest(input.request, today);
  const { startDate } = request;
  const { doneStrength, easeBack, fromKm } = input;
  checkRuns('workouts', input.workouts, today);
  checkWorkouts(input.workouts);
  checkRuns('done', input.done, today);
  const { sourceId } = input;
  if (typeof sourceId !== 'string' || sourceId === '' || sourceId.length > MAX_TEXT_LENGTH)
    throw new InvalidRequestError('sourceId', `must be a text of 1-${MAX_TEXT_LENGTH} characters`);
  if (here && here.plan.takeover?.source !== sourceId)
    throw new InvalidRequestError('sourceId', 'is not the plan taken over before');
  doneStrength.forEach((d, i) => {
    if (isoDate(d, `doneStrength[${i}]`) > today)
      throw new InvalidRequestError(`doneStrength[${i}]`, 'must be today or earlier');
  });
  if (fromKm !== undefined && !(fromKm > 0 && fromKm <= MAX_WEEKLY_VOLUME_KM))
    throw new InvalidRequestError('fromKm', `must be over 0 and at most ${MAX_WEEKLY_VOLUME_KM}`, {
      code: 'weekly-volume-max',
      params: { maxKm: MAX_WEEKLY_VOLUME_KM },
    });

  // Those from before the plan are runs like any other
  const inPlan = input.workouts
    .filter((w) => w.date >= startDate)
    .sort((a, b) => a.date.localeCompare(b.date));
  const kept: KeptRuns = here
    ? keptRuns(here, inPlan, request, today)
    : { runs: [], log: [], workouts: inPlan };
  const done = [...input.done, ...loggedByHand(kept, input.done)];

  const monday = mondayOf(today);
  const week = daysBetween(startDate, monday) / 7 + 1;
  const lastRun = latestOf(done) ?? addDays(startDate, -1);
  const daysOff = Math.max(0, daysBetween(lastRun, today) - 1);
  const easing = easeBack && daysOff >= MISSED_MIN_DAYS_OFF;

  const shape = generateWithHorizon(request, undefined, { partial: true, resume: NOWHERE });
  const history = historyOf(done, shape, monday);
  // The ramp back in already reduces the weeks after the pause
  const skip = easing ? Math.max(0, daysBetween(mondayOf(lastRun), monday) / 7 - 1) : 0;
  const level = currentLevel(input, request, shape, history, week, skip);
  // The smallest week a race plan of ours can have
  const leastS = MIN_RACE_RUNS_PER_WEEK * MIN_EASY_RUN_S[request.runner.level];
  const volumeS = Math.min(Math.max(level.volumeS, leastS), MAX_WEEKLY_VOLUME_KM * history.paceS);
  const kmOf = (seconds: number): number => Math.round((seconds / history.paceS) * 10) / 10;
  const lighter = lighterWeek(shape, week, loadedStreak(history));
  const newest = latestOf(request.fitness.results);
  // The latest Sunday behind that the week after it has to follow with an easy day
  const longSunday = latestOf(
    done.filter(
      (r) =>
        weekdayOf(r.date) === 'sun' &&
        r.date >= addDays(monday, -1) &&
        history.runS(r) >= TAKEOVER_LONG_SHARE * level.longRunS,
    ),
  );
  const goesOn: TakeoverResume = {
    week,
    volumeS: Math.round(volumeS),
    longRunS: Math.round(Math.min(level.longRunS, volumeS)),
    ...(lighter !== undefined && { lighterWeek: lighter }),
    ...(longSunday !== undefined && { longSunday }),
  };
  const needsTrial = newest === undefined || daysBetween(newest, today) > TAKEOVER_RESULT_DAYS;

  const used = new Set(kept.runs.flatMap((s) => [s.id, plannedId(s)]));
  const log = [...kept.log];
  const slots = here ? takenSlots(here.plan) : new Map<string, number>();
  const [known, added] = [true, false].map((is) =>
    kept.workouts.filter((w) => slots.has(w.runId) === is),
  ) as [TakenWorkout[], TakenWorkout[]];
  const taken = [...known, ...added].map((w) => {
    const run = inFreeSlot(takenRun(w, slots.get(w.runId) ?? 1), used);
    used.add(run.id);
    log.push({
      sessionId: run.id,
      date: w.date,
      status: 'done',
      where: w.indoor ? 'treadmill' : 'outdoors',
      runId: w.runId,
    });
    return run;
  });
  const behind = [...taken, ...kept.runs];
  const isTodayBehind = behind.some((s) => s.date === today);
  const until = isTodayBehind ? today : addDays(today, -1);
  // A run kept here can have the planned id of the day it was moved from
  const inFreeSlots = (ours: readonly Session[]): Session[] => ours.map((s) => inFreeSlot(s, used));
  const holding = (w: Week, ours: readonly Session[]): Week =>
    withSessions({ ...w, adjustment: 'takenOver' }, [
      ...behind.filter((s) => sameWeek(s.date, w.startDate)),
      ...inFreeSlots(ours),
    ]);

  const begun =
    today > monday ||
    done.some((r) => r.date === today) ||
    doneStrength.includes(today) ||
    isTodayBehind ||
    kept.runs.some((r) => sameWeek(plannedDate(r), monday));
  const planFrom = (resume: TakeoverResume): Plan => {
    const base: Plan = {
      ...generateWithHorizon(request, undefined, { partial: true, resume }),
      takeover: { source: sourceId, until, resume },
      ...(log.length > 0 && { log: log.sort(byDate) }),
    };
    const finished = base.weeks
      .filter((w) => w.index < week)
      .map((w) => holding({ ...w, isCutback: false }, []));
    // Each part is told what the Sunday before it really holds, as when weeks are made again
    const ahead = (known: readonly Week[]): Plan => {
      const soFar = { ...base, weeks: [...known, ...base.weeks.slice(known.length)] };
      const next = continued(soFar, known, request, request.runner, undefined);
      const weeks = [...known, ...next.weeks.slice(known.length)];
      // A run kept from here can be one of a later week, which then has one less
      const from = addDays(startDate, known.length * 7);
      return { ...next, weeks: carryAcross({ ...base, weeks }, weeks, from) };
    };
    const planned = ahead(finished).weeks[finished.length] as Week;
    const current = begun
      ? holding(planned, restOfWeek(base, planned, behind, { done, doneStrength }, history, today))
      : withSessions(planned, inFreeSlots(withoutSundayLegs(planned, planned.sessions)));
    // This week has no room left for its time trial, so a later one gets it
    if (resume.timeTrialFrom === week && holdsTrial(planned) && !holdsTrial(current))
      return planFrom({ ...resume, timeTrialFrom: week + 1 });
    const last = ahead([...finished, current]);
    const madeFrom = begun ? week + 1 : week;
    return {
      ...base,
      ...last,
      warnings: last.warnings.filter((r) => (weekOfReason(r) ?? madeFrom) >= madeFrom),
    };
  };
  const plan = planFrom({ ...goesOn, ...(needsTrial && { timeTrialFrom: week }) });
  const eased = easing ? easedBack(plan, today, daysOff, here?.waiting) : undefined;
  const planned = eased?.proposed ?? plan;
  const again = here && placedAgain(planned, here, today);
  const result = again
    ? withDismissals(withEntries(again, skipsFrom(here.plan, again)), here.plan)
    : planned;
  checkPlan(result);
  const warnings: Reason[] = [];
  if (level.fewRuns) warnings.push({ code: 'TAKEOVER_FEW_RUNS' });
  if (volumeS > level.volumeS)
    warnings.push({
      code: 'START_VOLUME_RAISED',
      params: { fromKm: kmOf(level.volumeS), toKm: kmOf(volumeS), stated: level.stated },
    });
  if (daysOff >= TAKEOVER_PAUSE_DAYS)
    warnings.push({ code: 'TAKEOVER_PAUSE', params: { daysOff } });
  if (lighter !== undefined)
    warnings.push({ code: 'TAKEOVER_LIGHTER_WEEK', params: { week: lighter } });
  // Said here only when the weeks ahead stay under what the runner does
  if (
    Math.max(0, ...result.weeks.filter((w) => w.index > week).map((w) => w.plannedDurationS)) <
    volumeS
  )
    warnings.push(...result.warnings.filter((r) => r.code === 'VOLUME_LIMITED_BY_RUNS'));
  if (eased) warnings.push(...eased.warnings);
  return { plan: result, warnings, startsFromKm: kmOf(volumeS), daysOff };
}
