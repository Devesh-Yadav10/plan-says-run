import { useEffect, useState, useSyncExternalStore } from 'react';
import type { CSSProperties, ReactNode } from 'react';
import type { LivePress } from '@plansays/capacitor-watch';
import type { DistanceUnit, Effort, IsoDate, TreadmillStep } from '@plansays/engine';
import { unbroken } from '@plansays/text';
import type { Text } from '@plansays/text';
import { BackLink } from '../components/BackLink';
import { RichText } from '../components/RichText';
import { WorkoutShape } from '../components/WorkoutShape';
import { Figures } from '../components/ui/Figures';
import { Icon } from '../components/ui/Icon';
import type { LiveRunSource } from '../lib/live/liveRun';
import { liveView } from '../lib/live/liveView';
import type { LiveLeft, LiveSpeed, LiveView } from '../lib/live/liveView';
import { toHash } from '../lib/route';
import { useText } from '../lib/text';

// Often enough that the numbers run smoothly between two messages
const TICK_MS = 250;
// All gaps between the steps of the workout together, at most
const GAPS_PERCENT = 12;

function useNow(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), TICK_MS);
    return () => clearInterval(timer);
  }, []);
  return now;
}

const fill = (effort: Effort): CSSProperties => ({ background: `var(--fill-${effort})` });

// Without a speed it is walked, whatever the step is called
const codeOf = ({ step, kph }: TreadmillStep) => (kph === undefined ? 'walk' : step);

function goalText({ goal }: TreadmillStep, unit: DistanceUnit, { format }: Text) {
  switch (goal.type) {
    case 'distance':
      return format.unbroken.stepGoal(goal, unit);
    case 'time':
      return format.raceTime(goal.seconds);
    case 'open':
      return undefined;
  }
}

function titleOf({ phase, step, left, unit }: LiveView, text: Text): string {
  const { live } = text;
  if (phase === 'planDone') return live.planDone;
  if (phase === 'paused') return live.paused;
  if (left.kind === 'more') return live.extra;
  const code = codeOf(step);
  const name =
    code !== 'run'
      ? text.watchStep({ step: code })
      : step.rep
        ? live.rep(step.rep.n, step.rep.of)
        : text.effortName[step.effort];
  const goal = goalText(step, unit, text);
  return goal === undefined ? name : `${name} · ${goal}`;
}

function Left({ left, unit }: { left: LiveLeft; unit: DistanceUnit }) {
  const { format, live } = useText();
  const value =
    'seconds' in left
      ? format.raceTime(left.seconds)
      : left.inMetres
        ? format.unbroken.measure(String(left.metres), 'm')
        : format.unbroken.runDistance(left.metres, unit);
  return (
    <p className="live-left">
      <RichText value={live[left.kind](value)} marks={{ strong: (t) => <strong>{t}</strong> }} />
    </p>
  );
}

// The whole workout at the top: runs at full height, walks low, what is done in full ink
function WorkoutSteps({ workout }: { workout: LiveView['workout'] }) {
  const { live } = useText();
  return (
    <div
      className="live-workout"
      role="img"
      aria-label={live.workoutDone(Math.floor(workout.done * 100))}
      style={{ gap: `min(calc(3 * var(--d)), ${GAPS_PERCENT / workout.steps.length}%)` }}
    >
      {workout.steps.map(({ width, isWalk, done }, i) => (
        <span key={i} data-walk={isWalk || undefined} style={{ flexGrow: width }}>
          <span style={{ width: `${done * 100}%` }} />
        </span>
      ))}
    </div>
  );
}

// What a screen reader is told when it happens, as the numbers change all the time
function said({ isLost, phase, soonS, next, unit }: LiveView, { live, format }: Text): string {
  if (isLost) return live.lost.join(' ');
  if (phase === 'planDone') return `${live.planDone}. ${live.finish}`;
  if (soonS === undefined || !next) return '';
  const speed = format.unbroken.measure(
    format.speedNumber(next.speed.kph, unit),
    format.speedUnit(unit),
  );
  return `${live.next[codeOf(next.step)]}, ${speed}`;
}

// A run on the watch, large enough to read from the shelf of a treadmill. The watch is in charge: a button
// changes nothing here until the watch has answered
export function LiveRun({ live, date }: { live: LiveRunSource; date: IsoDate }) {
  const state = useSyncExternalStore(live.subscribe, live.state);
  const now = useNow();
  useEffect(() => {
    live.setPage(true);
    return () => live.setPage(false);
  }, [live]);
  if (!state.message) return null;
  const { message, at, presses } = state;
  return (
    <LivePage
      view={liveView(message, Math.max(0, now - at), presses)}
      date={date}
      onPress={(kind) => live.press(kind, message)}
    />
  );
}

export function LivePage({
  view,
  date,
  onPress,
}: {
  view: LiveView;
  date: IsoDate;
  onPress: (kind: LivePress) => void;
}) {
  const text = useText();
  const { format, live, plan } = text;
  const { phase, isLost, unit, step, speed, next, soonS, waiting } = view;
  const isDone = phase === 'planDone';
  const soon = soonS === undefined ? undefined : next;
  const isSame = next?.step.effort === step.effort || undefined;
  const { figure } = plan.session;

  const head = (
    <header className="live-head">
      <h1>{unbroken(titleOf(view, text))}</h1>
      <BackLink className="icon-button" href={toHash({ name: 'today' }, date)}>
        <Icon name="close" />
      </BackLink>
    </header>
  );
  const number = ({ kph }: LiveSpeed) => format.speedNumber(kph, unit);
  const unitOf = ({ isLimit }: LiveSpeed) =>
    isLimit ? live.limit(format.speedUnit(unit)) : format.speedUnit(unit);
  const lost = isLost && (
    // Told by the status below
    <p className="live-next live-lost" aria-hidden="true">
      {live.lost[0]}
      <br />
      {live.lost[1]}
    </p>
  );
  const button = (kind: LivePress, className: string, content: ReactNode, label?: string) => {
    const isWaiting = waiting.includes(kind);
    // Each press on the speed is a step of its own. The others wait for their answer
    const isOnce = kind !== 'faster' && kind !== 'slower';
    return (
      <button
        type="button"
        className={className}
        aria-label={label}
        aria-busy={isWaiting || undefined}
        aria-disabled={(isWaiting && isOnce) || undefined}
        disabled={isLost}
        onClick={() => {
          if (!isWaiting || !isOnce) onPress(kind);
        }}
      >
        {content}
      </button>
    );
  };

  return (
    <div
      className={isDone ? 'live live-dark' : 'live on-fill'}
      data-lost={isLost || undefined}
      style={isDone ? undefined : fill(step.effort)}
    >
      <p className="visually-hidden" role="status">
        {said(view, text)}
      </p>
      {isDone ? (
        <div className="live-page live-done">
          <div className="live-now">
            {head}
            <p className="live-total">{format.unbroken.runDistance(view.metres, unit)}</p>
            <p className="live-time">{format.raceTime(view.movingS)}</p>
          </div>
          <WorkoutShape bars={view.bars} size="panel" />
          {lost || <p className="live-finish">{live.finish}</p>}
        </div>
      ) : (
        <div
          className="live-page"
          data-soon={soon !== undefined || undefined}
          data-comma={number(speed).includes(',') || undefined}
        >
          <WorkoutSteps workout={view.workout} />
          <div className="live-now">
            {head}
            {soon ? (
              <p className="live-speed-now">
                <strong>{number(speed)}</strong> {live.now(format.speedUnit(unit))}
              </p>
            ) : (
              <>
                <p className="live-speed">{number(speed)}</p>
                <div className="live-unit">
                  <p>{unitOf(speed)}</p>
                  {view.backTo !== undefined &&
                    !isLost &&
                    button(
                      'backToPlanned',
                      'live-back',
                      live.backTo(format.speedNumber(view.backTo, unit)),
                    )}
                </div>
              </>
            )}
          </div>
          <div className="live-step">
            <Left left={view.left} unit={unit} />
            {view.progress !== undefined && (
              <div className="live-track" aria-hidden="true">
                <span style={{ width: `${view.progress * 100}%` }} />
              </div>
            )}
          </div>
          {soon && (
            <div className="live-soon-fill" data-same={isSame} style={fill(soon.step.effort)} />
          )}
          {soon ? (
            <NextNow next={soon} seconds={soonS ?? 0} unit={unit} unitLine={unitOf(soon.speed)} />
          ) : (
            lost ||
            (next && (
              <div className="live-next" data-same={isSame} style={fill(next.step.effort)}>
                <p>
                  {live.next[codeOf(next.step)]}
                  <br />
                  {goalText(next.step, unit, text)}
                </p>
                <strong>{number(next.speed)}</strong>
              </div>
            ))
          )}
          <Figures
            figures={[
              { label: figure.distance, value: format.runDistanceParts(view.metres, unit) },
              { label: figure.time, value: format.raceTimeParts(view.movingS) },
              ...(view.heartRate === undefined
                ? []
                : [
                    {
                      label: figure.heartRate,
                      value: [{ text: String(view.heartRate), num: true }],
                    },
                  ]),
            ]}
          />
          <div className="live-buttons">
            {button('slower', 'live-button live-sign', '−', live.slower)}
            {button(view.pause, 'live-button', live[view.pause])}
            {button('faster', 'live-button live-sign', '+', live.faster)}
            {view.canSkip && button('nextStep', 'live-button live-skip', live.nextStep)}
          </div>
        </div>
      )}
    </div>
  );
}

// The last ten seconds before another step: its speed takes over, in its own colour
function NextNow({
  next,
  seconds,
  unit,
  unitLine,
}: {
  next: NonNullable<LiveView['next']>;
  seconds: number;
  unit: DistanceUnit;
  unitLine: string;
}) {
  const text = useText();
  const goal = goalText(next.step, unit, text);
  return (
    <div className="live-soon">
      <p className="live-countdown">
        {text.live.soon[codeOf(next.step)]} <strong>{seconds}</strong>
      </p>
      <p className="live-speed">{text.format.speedNumber(next.speed.kph, unit)}</p>
      <p className="live-unit">
        {goal === undefined ? unitLine : text.live.during(unitLine, goal)}
      </p>
    </div>
  );
}
