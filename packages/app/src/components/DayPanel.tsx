import { Fragment } from 'react';
import type { ReactNode } from 'react';
import type {
  ActivityRecord,
  ActivitySession,
  ActivityType,
  IsoDate,
  RunSummary,
  Session,
  StrengthSession,
} from '@plansays/engine';
import { unbroken, workoutName } from '@plansays/text';
import { nextRunAfter, sessionsOn } from '../lib/dates';
import {
  dayActivities,
  dayTitle,
  mainSession,
  planSays,
  restLine,
  sessionState,
  sizeText,
  startTimeText,
  strengthDoneIn,
} from '../lib/dayState';
import type { DayContext } from '../lib/dayState';
import { factLine } from '../lib/format';
import { sessionWorkout } from '../lib/openGym/workouts';
import { toHash } from '../lib/route';
import { dayEffort } from '../lib/session';
import { nameClass } from '../lib/ownWords';
import { useText } from '../lib/text';
import { useUnit } from '../lib/unit';
import { ActivityGlyph, ActivityRow } from './ActivityRow';
import { HeroBody, useSessionHero } from './SessionHero';
import { EffortPanel, fillProps } from './ui/EffortPanel';
import { Icon } from './ui/Icon';
import { Panel } from './ui/Panel';

// What the day's activities list of the plan: other sports, and strength once it is done
type Listed = ActivitySession | StrengthSession;

const workoutHref = (session: { id: string }, date: IsoDate) =>
  toHash({ name: 'workout', id: session.id }, date);

function SessionPanel({
  ctx,
  date,
  session,
  run,
}: {
  ctx: DayContext;
  date: IsoDate;
  session: Session;
  run: RunSummary | undefined;
}) {
  const text = useText();
  const { bars, figures, mark = 'chevron', kicker, ...head } = useSessionHero(session, ctx, run);
  return (
    <EffortPanel
      {...head}
      kicker={factLine(planSays(session, ctx, text) ?? kicker, startTimeText(session, ctx, text))}
      icon={mark}
      href={workoutHref(session, date)}
      session={session.id}
    >
      <HeroBody bars={bars} figures={figures} size="panel" />
    </EffortPanel>
  );
}

function NextRun({ ctx, date }: { ctx: DayContext; date: IsoDate }) {
  const unit = useUnit();
  const text = useText();
  const next = nextRunAfter(ctx.plan, date);
  if (!next) return null;
  return (
    <a {...fillProps('next-run', dayEffort(next, ctx.plan.profile))} href={workoutHref(next, date)}>
      <span className="next-run-text">
        <span className="next-run-day">
          {factLine(dayTitle(next.date, ctx.today, text), startTimeText(next, ctx, text))}
        </span>{' '}
        <span className={nameClass('next-run-name', next)}>
          {text.plan.session.nameAndSize(next, unit, { unbroken: true })}
        </span>
      </span>
      <Icon name="chevron" />
    </a>
  );
}

type Planned = {
  name: string;
  className: string;
  type: ActivityType;
  notes: (string | undefined)[];
};

// What a row shows of a planned activity, or of strength that is done
function usePlanned(session: Listed, ctx: DayContext): Planned {
  const unit = useUnit();
  const text = useText();
  const words = text.plan.session;
  const own = {
    name: text.sessionName(session, unit),
    className: nameClass('past-run-name', session),
  };
  if (session.kind === 'activity') {
    const said = words.activityNote(sessionState(session, ctx), session.effort);
    return {
      ...own,
      type: session.type,
      notes: [factLine(said, startTimeText(session, ctx, text))],
    };
  }
  const avgHr = strengthDoneIn(session, ctx)?.avgHr;
  const heartRate =
    avgHr === undefined ? undefined : text.format.unbroken.heartRate(Math.round(avgHr));
  const said = factLine(words.state.done, heartRate);
  const workout = sessionWorkout(ctx.plan, session, ctx.strengthApp, ctx.today);
  return workout
    ? { name: workoutName(workout.id), className: 'past-run-name', type: 'strength', notes: [said] }
    : { ...own, type: 'strength', notes: [words.note(session), said] };
}

// A planned activity under the day's run, or strength that is done, linking to its page
function PlannedRow({ ctx, session }: { ctx: DayContext; session: Listed }) {
  const unit = useUnit();
  const text = useText();
  const { name, className, type, notes } = usePlanned(session, ctx);
  const done = sessionState(session, ctx) === 'done';
  return (
    <li>
      <a
        className="past-run-row activity-row planned-row"
        href={workoutHref(session, session.date)}
      >
        <span className="activity-glyph">
          <ActivityGlyph type={type} />
        </span>
        <span className="past-run-main">
          <span className={className}>{name}</span>
          {notes.map(
            (note) =>
              note !== undefined && (
                <Fragment key={note}>
                  {' '}
                  <span className="past-run-date">{note}</span>
                </Fragment>
              ),
          )}
        </span>{' '}
        <span className="past-run-stats">
          <span className="past-run-distance">{unbroken(sizeText(session, ctx, unit, text))}</span>
        </span>
        <span className={done ? 'plan-day-mark plan-day-done' : 'plan-day-mark'}>
          <Icon name={done ? 'check' : 'chevron'} size={18} />
        </span>
      </a>
    </li>
  );
}

function Activities({
  ctx,
  planned,
  logged,
}: {
  ctx: DayContext;
  planned: readonly Listed[];
  logged: readonly ActivityRecord[];
}) {
  const { activities } = useText().plan.today;
  if (planned.length === 0 && logged.length === 0) return null;
  return (
    <Panel label={activities}>
      <ul className="past-run-list">
        {planned.map((s) => (
          <PlannedRow key={s.id} ctx={ctx} session={s} />
        ))}
        {logged.map((a) => (
          <ActivityRow key={a.id} activity={a} dated={false} />
        ))}
      </ul>
    </Panel>
  );
}

// run: the record behind the day's run, when its log has one; ask: what that run still needs from the
// runner, or how to do the day's strength in openGym; add: what lets the runner plan an activity on the
// day
export function DayPanel({
  ctx,
  date,
  run,
  ask,
  add,
}: {
  ctx: DayContext;
  date: IsoDate;
  run?: RunSummary | undefined;
  ask?: ReactNode;
  add?: ReactNode;
}) {
  const text = useText();
  const sessions = sessionsOn(ctx.plan, date);
  const main = mainSession(sessions);
  const own = (
    <Activities
      ctx={ctx}
      planned={sessions.filter(
        (s): s is Listed =>
          s !== main && (s.kind === 'activity' || strengthDoneIn(s, ctx) !== undefined),
      )}
      logged={dayActivities(date, ctx)}
    />
  );
  // A day of a planned activity alone is no running day either, so the next run shows under it
  const next = (!main || main.kind === 'activity') && <NextRun ctx={ctx} date={date} />;
  return (
    <>
      {main ? (
        <SessionPanel ctx={ctx} date={date} session={main} run={run} />
      ) : (
        <EffortPanel
          kicker={date === ctx.today ? text.plan.session.planSays.rest : undefined}
          icon="rest"
          title={text.plan.rest.title}
          ownWords
          sub={restLine(date, ctx, text)}
        />
      )}
      {ask}
      {own}
      {add}
      {next}
    </>
  );
}
