import { useState } from 'react';
import { linkableRuns, logFor } from '@plansays/engine';
import type {
  DistanceUnit,
  IsoDate,
  Plan,
  RunSession,
  RunSummary,
  Session,
  SessionLog,
  StrengthSession,
} from '@plansays/engine';
import { workoutName } from '@plansays/text';
import type { Text } from '@plansays/text';
import { hasAllSpeeds } from '@plansays/training';
import { sessionsOn } from '../lib/dates';
import { mainSession, sessionState, startTimeText, strengthDoneIn } from '../lib/dayState';
import type { DayContext } from '../lib/dayState';
import { factLine } from '../lib/format';
import type { PendingTreadmill } from '../lib/import/importState';
import { sessionWorkout } from '../lib/openGym/workouts';
import { toHash } from '../lib/route';
import { typedName } from '../lib/ownWords';
import { useText } from '../lib/text';
import { useUnit } from '../lib/unit';
import type { WatchState } from '../lib/watch/sync';
import { CalendarStopped } from './CalendarStopped';
import { GarminStopped } from './GarminStopped';
import { LinkSheet, runDetails, runLinkRows } from './LinkSheet';
import type { OnLink } from './LinkSheet';
import { LogSheet, logStart } from './LogSheet';
import { OpenGymActions } from './OpenGymActions';
import { ServerStopped } from './ServerStopped';
import { WatchStatus } from './WatchStatus';
import type { IconName } from './ui/Icon';
import { Panel } from './ui/Panel';
import { Row } from './ui/Row';

// What the log of a run still asks for
function logRow(
  run: RunSession,
  ctx: DayContext,
  { plan: { session: words } }: Text,
): { icon: IconName; title: string } | undefined {
  switch (sessionState(run, ctx)) {
    case 'today':
    case 'missed':
      return { icon: 'activity', title: words.logRun };
    case 'done':
      // Linking can log a run before its day, and the engine takes no edit of that log until then
      return ctx.today >= run.date && logFor(ctx.plan, run.id)?.effort === undefined
        ? { icon: 'feel', title: words.howDidItFeel }
        : undefined;
    default:
      return undefined;
  }
}

function SessionRow({
  ctx,
  session,
  date,
  unit,
}: {
  ctx: DayContext;
  session: Session;
  date: IsoDate;
  unit: DistanceUnit;
}) {
  const text = useText();
  const words = text.plan.session;
  const sub = factLine(words.note(session), startTimeText(session, ctx, text));
  return (
    <Row
      icon={session.kind === 'strength' ? 'strength' : 'activity'}
      title={words.nameAndSize(session, unit)}
      ownWords={!typedName(session)}
      {...(sub !== undefined && { sub })}
      href={toHash({ name: 'workout', id: session.id }, date)}
    />
  );
}

// Strength beside the day's run, as a workout in openGym
function OpenGymBlock({
  ctx,
  session,
  date,
  unit,
}: {
  ctx: DayContext;
  session: StrengthSession;
  date: IsoDate;
  unit: DistanceUnit;
}) {
  const text = useText();
  const workout = sessionWorkout(ctx.plan, session, ctx.strengthApp, ctx.today);
  if (!workout) return null;
  return (
    <Panel>
      <Row
        icon="strength"
        title={workoutName(workout.id)}
        sub={factLine(
          text.plan.session.nameAndSize(session, unit),
          startTimeText(session, ctx, text),
        )}
        href={toHash({ name: 'workout', id: session.id }, date)}
      />
      <OpenGymActions workout={workout} date={date} kind="quiet" oneSetLess={workout.oneSetLess} />
    </Panel>
  );
}

// What a waiting treadmill run still needs: only the effort when our watch app gave all its speeds
export const waitingRow = (
  run: RunSession,
  pending: PendingTreadmill | undefined,
  { plan: { session: words } }: Text,
): { icon: IconName; title: string } =>
  hasAllSpeeds(run, pending?.speeds)
    ? { icon: 'feel', title: words.howDidItFeel }
    : { icon: 'sliders', title: words.addSpeeds };

// Asks for what a waiting treadmill run still needs, right under the day's panel
export function SpeedsRow({
  plan,
  run,
  pending,
  runIds,
  onLog,
}: {
  plan: Plan;
  run: RunSession;
  pending: PendingTreadmill | undefined;
  runIds: readonly string[];
  onLog: (entry: SessionLog) => void;
}) {
  const text = useText();
  const [open, setOpen] = useState(false);
  return (
    <>
      <Panel>
        <Row {...waitingRow(run, pending, text)} onClick={() => setOpen(true)} />
      </Panel>
      {open && (
        <LogSheet
          plan={plan}
          run={run}
          {...logStart(true, pending, runIds)}
          onLog={onLog}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  );
}

// The rows under the day's panel, without the one for treadmill speeds. plan: the whole plan a log
// goes into, as ctx holds only the part before a follower takes over; indoor: the ids of the sessions
// run on a treadmill; runIds: the stored run records; counted: those records without their copies; takenRunIds: the ones that can't be
// linked; calendarStopped: the switch is on, but the calendar isn't updated; garminStopped: connected, but
// the runs don't reach the watch until the runner does something; serverStopped: this phone has no key
// for the server
export function DayRows({
  ctx,
  plan,
  date,
  indoor,
  runIds,
  onLog,
  counted,
  takenRunIds,
  onLink,
  watch,
  onTurnOn,
  calendarStopped,
  garminStopped,
  serverStopped,
}: {
  ctx: DayContext;
  plan: Plan;
  date: IsoDate;
  indoor: readonly string[];
  runIds: readonly string[];
  onLog: (entry: SessionLog) => void;
  counted: readonly RunSummary[];
  takenRunIds: ReadonlySet<string>;
  onLink: OnLink;
  watch: WatchState;
  onTurnOn: () => void;
  calendarStopped: boolean;
  garminStopped: boolean;
  serverStopped: boolean;
}) {
  const unit = useUnit();
  const text = useText();
  const [open, setOpen] = useState<'log' | 'link'>();
  const close = () => setOpen(undefined);
  const sessions = sessionsOn(ctx.plan, date);
  const main = mainSession(sessions);
  const run = main?.kind === 'run' ? main : undefined;
  const log = run && logRow(run, ctx, text);
  const waiting = run !== undefined && sessionState(run, ctx) === 'waiting';
  // A run of another day would move the session, so only the workout page offers it
  const linkable =
    run && !waiting
      ? linkableRuns(plan, run, counted, takenRunIds).filter((r) => r.date === date)
      : [];
  const [first] = linkable;
  // A planned activity is listed with the day's activities, and so is strength once it is done
  const others = sessions.filter(
    (s) => s !== main && s.kind !== 'activity' && !strengthDoneIn(s, ctx),
  );
  const usesOpenGym = ctx.strengthApp !== undefined && date >= ctx.today;
  const inOpenGym = usesOpenGym
    ? others.filter((s): s is StrengthSession => s.kind === 'strength')
    : [];
  return (
    <>
      <Panel>
        {log && <Row {...log} onClick={() => setOpen('log')} />}
        {first && (
          <Row
            icon="plus"
            title={text.plan.session.linkRun}
            ownWords
            sub={
              linkable.length > 1
                ? text.plan.session.runsOnDay(linkable.length)
                : `${text.format.runDistance(first.distanceM, unit)} · ${runDetails(first, text)}`
            }
            onClick={() => setOpen('link')}
          />
        )}
        {others
          .filter((s) => !usesOpenGym || s.kind !== 'strength')
          .map((s) => (
            <SessionRow key={s.id} ctx={ctx} session={s} date={date} unit={unit} />
          ))}
        {run && !waiting && !logFor(plan, run.id) && (
          <WatchStatus state={watch} session={run} today={ctx.today} onTurnOn={onTurnOn} />
        )}
        {calendarStopped && <CalendarStopped date={date} />}
        {garminStopped && <GarminStopped date={date} />}
        {serverStopped && <ServerStopped date={date} />}
      </Panel>
      {inOpenGym.map((s) => (
        <OpenGymBlock key={s.id} ctx={ctx} session={s} date={date} unit={unit} />
      ))}
      {run && open === 'log' && (
        <LogSheet
          plan={plan}
          run={run}
          {...logStart(indoor.includes(run.id), undefined, runIds)}
          onLog={onLog}
          onClose={close}
        />
      )}
      {run && open === 'link' && (
        <LinkSheet
          title={text.plan.session.linkRun}
          plan={plan}
          rows={runLinkRows(run, linkable, unit, text)}
          onLink={onLink}
          onClose={close}
        />
      )}
    </>
  );
}
