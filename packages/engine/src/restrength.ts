import { crossings, madeRoomBy, plannedDate } from './acrossweeks.js';
import { applyEasing, applyRealign, applyTrip, realignReach, slotOf, tripReach } from './adjust.js';
import { addDays, WEEKDAYS, weekdayOf, windowEnd } from './dates.js';
import { InvalidRequestError } from './errors.js';
import { recoveryRestRoles, sortSessions } from './generate.js';
import { getTemplate } from './library.js';
import { changeStart, checkedInput, checkedProposal, plannedId } from './operations.js';
import { inWeek } from './reasons.js';
import { sameStrength, strengthOn } from './records.js';
import { isHardRole } from './skeleton.js';
import type { Role } from './skeleton.js';
import { sessionId } from './steps.js';
import { placeStrength, strengthOnSunday } from './strength.js';
import { inFreeSlot } from './takeoveragain.js';
import { placeTuneUp } from './tuneup.js';
import type {
  IsoDate,
  Plan,
  Proposal,
  Reason,
  Session,
  StrengthPrefs,
  StrengthSession,
  TuneUpSession,
  Week,
  Weekday,
} from './types.js';
import { object, strength as checkStrength } from './validate.js';

export type StrengthChange = { readonly from: IsoDate; readonly strength: StrengthPrefs };

const isStrength = (s: Session): s is StrengthSession => s.kind === 'strength';
const strengthOf = (w: Week): StrengthSession[] => w.sessions.filter(isStrength);

// Only the strength sessions differ, and those don't count in the week's totals
const withStrength = (w: Week, strength: readonly StrengthSession[]): Week => ({
  ...w,
  sessions: sortSessions([...w.sessions.filter((s) => !isStrength(s)), ...strength]),
});

// A lasting change: the weeks from `from` get strength by the new choices, placed around the runs
// they hold now. No other session changes
export function changeStrength(
  plan: Plan,
  change: StrengthChange,
  today: IsoDate,
  waiting: readonly string[] = [],
): Proposal {
  checkedInput(plan);
  const fields = object(change, 'change', ['from', 'strength']);
  const from = changeStart(plan, fields.from, today, waiting);
  const prefs = checkStrength(fields.strength, 'change.strength');
  const isChanged = (w: Week): boolean => w.startDate >= from;
  if (plan.weeks.filter(isChanged).every((w) => sameStrength(prefs, strengthOn(plan, w.startDate))))
    throw new InvalidRequestError('change', 'changes nothing', { code: 'changes-nothing' });

  const reasons: Reason[] = [];
  const weeks: Week[] = [];
  for (const w of plan.weeks) {
    if (isChanged(w)) {
      const week = placedIn(plan, w, prefs, strengthOnSunday(weeks.at(-1)));
      reasons.push(...week.reasons);
      weeks.push(withStrength(w, roomForMovedOut(plan, w, from, week.sessions)));
    } else weeks.push(w);
  }
  const placed: Plan = { ...plan, weeks };
  const isReplaced = (r: Reason): boolean =>
    (r.code === 'STRENGTH_DOWNGRADED' || r.code === 'STRENGTH_DROPPED') &&
    plan.weeks.some((w) => w.index === r.params.week && isChanged(w));
  return checkedProposal(plan, {
    ...plan,
    weeks: easedAsRuns(placed, from).weeks,
    warnings: [...plan.warnings.filter((r) => !isReplaced(r)), ...reasons],
    adjustments: [
      ...(plan.adjustments ?? []).filter((r) => r.kind !== 'strength' || r.from < from),
      { kind: 'strength', from, strength: prefs },
    ],
    ...(plan.nextPlan && { nextPlan: { ...plan.nextPlan, strength: prefs } }),
  });
}

// What each day of the week holds now
function rolesOf(w: Week): Record<Weekday, Role> {
  const runWalkS = w.sessions.map((s) =>
    s.kind === 'run' && s.nameId === 'run-walk' ? s.estimatedDurationS : 0,
  );
  const roleOf = (s: Session): Role => {
    if (s.kind === 'race' || s.kind === 'tuneUp') return 'race';
    if (s.kind !== 'run' || s.nameId === 'easy-walk') return 'rest';
    // The longest run/walk session stands for the long run of its week
    if (s.nameId === 'run-walk') {
      return s.estimatedDurationS === Math.max(...runWalkS) ? 'long' : 'easy';
    }
    return getTemplate(s.templateId).role;
  };
  const roleOn = (day: Weekday): Role => {
    const roles = w.sessions.filter((s) => weekdayOf(s.date) === day).map(roleOf);
    return roles.find(isHardRole) ?? roles.find((r) => r !== 'rest') ?? 'rest';
  };
  return Object.fromEntries(WEEKDAYS.map((d) => [d, roleOn(d)])) as Record<Weekday, Role>;
}

// The strength sessions of a week, on days that no trip and no race of the next day takes
function placedIn(
  plan: Plan,
  w: Week,
  prefs: StrengthPrefs,
  prevSundayStrength: StrengthSession['type'] | undefined,
): { sessions: StrengthSession[]; reasons: Reason[] } {
  const at = plan.weeks.indexOf(w);
  const [before, after] = [plan.weeks[at - 1], plan.weeks[at + 1]];
  const next = after && rolesOf(after);
  const { request } = plan;
  const rest = request.kind === 'recovery' ? recoveryRestRoles(request, w.startDate) : {};
  const trips = (plan.adjustments ?? []).flatMap((r) => (r.kind === 'away' ? [r.trip] : []));
  const beforeTuneUps = plan.weeks
    .flatMap((x) => x.sessions)
    .filter((s) => s.kind === 'tuneUp')
    .map((s) => addDays(s.date, -1));
  const isTaken = (day: Weekday): boolean => {
    const date = addDays(w.startDate, WEEKDAYS.indexOf(day));
    return trips.some((t) => t.start <= date && date <= t.end) || beforeTuneUps.includes(date);
  };
  const days = prefs.availableDays.filter((d) => rest[d] === undefined);
  const { sessions, reasons } = placeStrength({
    roles: rolesOf(w),
    prevWeekLastRole: before && rolesOf(before).sun,
    nextWeekFirstHard: next && WEEKDAYS.find((d) => isHardRole(next[d])),
    prevSundayStrength,
    prefs: { ...prefs, availableDays: days.filter((d) => !isTaken(d)) },
    phase: w.phase,
    isCutback: w.isCutback,
    raceDate: request.kind === 'race' ? request.race.date : undefined,
    weekStart: w.startDate,
  });
  // The runner knows why a trip or a tune-up race leaves no day
  const said = days.some(isTaken) ? reasons.filter((r) => r.code !== 'STRENGTH_DROPPED') : reasons;
  return { sessions, reasons: said.map((r) => inWeek(r, w.index)) };
}

// `placed` without those that stand for a session of the week that an earlier week holds, and with ids
// that are free. A plan that was lined up keeps its later slots
function roomForMovedOut(
  plan: Plan,
  w: Week,
  from: IsoDate,
  placed: readonly StrengthSession[],
): StrengthSession[] {
  const movedOut = crossings(plan)
    .filter(({ session, home }) => home === w && session.date < from)
    .map((c) => c.session)
    .filter(isStrength);
  const left = movedOut.reduce<readonly StrengthSession[]>((rest, s) => {
    const own = madeRoomBy(s, rest);
    return rest.filter((x) => x !== own);
  }, placed);
  const slots = new Map(strengthOf(w).map((s) => [plannedDate(s), slotOf(s.id)]));
  const used = new Set(movedOut.map(plannedId));
  return left.map((s) =>
    inFreeSlot({ ...s, id: sessionId(s.date, 'strength', slots.get(s.date) ?? 1) }, used),
  );
}

// Trips, easings, returns and tune-up races do to the new strength what they did to the old. The runs
// have been through them, so only strength is taken from each
function easedAsRuns(plan: Plan, from: IsoDate): Plan {
  const fromMonday = (date: IsoDate): boolean => date >= from;
  const steps: ((p: Plan) => Plan)[] = [
    ...plan.weeks
      .flatMap((w) => w.sessions)
      .filter((s): s is TuneUpSession => s.kind === 'tuneUp' && s.date >= addDays(from, -7))
      .map(
        ({ date, distanceM, targetTimeS }) =>
          (p: Plan) =>
            placeTuneUp(p, { date, distanceM, goalTimeS: targetTimeS }, fromMonday),
      ),
    ...(plan.adjustments ?? []).flatMap((r): ((p: Plan) => Plan)[] => {
      if (r.kind === 'away' && tripReach(plan, r.trip) >= from)
        return [(p) => applyTrip(p, r.trip, fromMonday)];
      if (r.kind === 'easing' && windowEnd(r.window) >= from)
        return [(p) => applyEasing(p, r.window, fromMonday)];
      if (r.kind === 'realign' && realignReach(plan, r) >= from)
        return [(p) => applyRealign(p, r, fromMonday)];
      return [];
    }),
  ];
  return steps.reduce((p, step) => {
    const { weeks } = step(p);
    return {
      ...p,
      weeks: p.weeks.map((w, i) =>
        fromMonday(w.startDate) ? withStrength(w, strengthOf(weeks[i] as Week)) : w,
      ),
    };
  }, plan);
}
