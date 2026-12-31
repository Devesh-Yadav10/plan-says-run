import { useEffect, useRef, useState } from 'react';
import type { FC } from 'react';
import { strengthOn } from '@plansays/engine';
import type {
  IsoDate,
  LiftingExperience,
  Plan,
  StrengthWorkout,
  WorkoutId,
} from '@plansays/engine';
import { workoutName } from '@plansays/text';
import type { StrengthApp } from '@plansays/training';
import { BackToPlan } from '../components/BackToPlan';
import { OpenGymProblem } from '../components/OpenGymProblem';
import { SendAgainSheet } from '../components/SendAgainSheet';
import { Button } from '../components/ui/Button';
import { Icon } from '../components/ui/Icon';
import { PageHeader } from '../components/ui/PageHeader';
import { Panel } from '../components/ui/Panel';
import { Row } from '../components/ui/Row';
import { changeMondays, planPart } from '../lib/dates';
import { onFirstClick, scrollToTop, showBack } from '../lib/navigation';
import { sendWorkout } from '../lib/openGym/open';
import { loadSent, markOf, saveSent } from '../lib/openGym/sent';
import type { Mark } from '../lib/openGym/sent';
import { useOpening } from '../lib/openGym/useOpening';
import { workoutsFrom, workoutsLeft } from '../lib/openGym/workouts';
import { focusTitle } from '../lib/pageFocus';
import { phone } from '../lib/phone';
import { toHash } from '../lib/route';
import { readStorage, readWriteStorage } from '../lib/storage';
import { useText } from '../lib/text';
import { ExperienceChoice, START_EXPERIENCE } from './setup/ExperienceChoice';

type Marked = { workout: StrengthWorkout; mark: Mark | undefined };

const WorkoutButton: FC<Marked & { onClick: () => void }> = ({ workout, mark, onClick }) => {
  const { openGym } = useText();
  return (
    <Button kind={mark === 'sent' ? 'quiet' : 'primary'} onClick={onFirstClick(onClick)}>
      <span>{workoutName(workout.id)}</span>{' '}
      <span className="open-gym-state">
        {mark === 'sent' && <Icon name="check" size={20} />}
        {mark ? openGym.mark[mark] : openGym.exercises(workout.exercises.length)}
      </span>
    </Button>
  );
};

// onUse: openGym with this experience
const Offer: FC<{ onUse: (experience: LiftingExperience) => void }> = ({ onUse }) => {
  const { offer } = useText().openGym;
  const [experience, setExperience] = useState(START_EXPERIENCE);
  return (
    <>
      <p className="body">{offer.what}</p>
      <p className="body">{offer.keeps}</p>
      <div className="setup-fields">
        <ExperienceChoice value={experience} onChange={setExperience} />
      </div>
      <Button
        onClick={onFirstClick(() => {
          onUse(experience);
          // The button leaves with the press, and the workouts start at the top
          focusTitle();
          scrollToTop();
        })}
      >
        {offer.use}
      </Button>
    </>
  );
};

// from: the day the workouts are for, when others are left before it
const Workouts: FC<{
  workouts: readonly StrengthWorkout[];
  from: IsoDate | undefined;
  today: IsoDate;
  onLater: (() => void) | undefined;
}> = ({ workouts, from, today, onLater }) => {
  const { openGym: words, shared } = useText();
  const [sent, setSent] = useState(() => loadSent(readStorage));
  const [asked, setAsked] = useState<WorkoutId>();
  const { problem, open } = useOpening();
  const canOpen = phone().openGym;
  const marked = workouts.map((workout) => ({ workout, mark: markOf(workout, sent) }));
  // Nothing is left to do on the page, in a browser never
  const isDone = canOpen && marked.every(({ mark }) => mark === 'sent');
  const close = () => setAsked(undefined);
  const again = marked.find(({ workout }) => workout.id === asked);
  // A sync can take the workout out of the plan while the sheet asks about it
  if (asked !== undefined && again?.mark === undefined) close();

  const send = async (workout: StrengthWorkout) => {
    if (await open(() => sendWorkout(workout, words))) {
      setSent(saveSent(readWriteStorage, workout, workoutName(workout.id), today, sent));
    }
  };

  return (
    <>
      <p className="body">{canOpen ? words.intro : words.inBrowser}</p>
      {from !== undefined && <p className="body">{words.newFrom(from)}</p>}
      {canOpen ? (
        <>
          <ul className="open-gym-workouts">
            {marked.map(({ workout, mark }) => (
              <li key={workout.id}>
                <WorkoutButton
                  workout={workout}
                  mark={mark}
                  onClick={() => (mark ? setAsked(workout.id) : void send(workout))}
                />
              </li>
            ))}
          </ul>
          {problem && <OpenGymProblem problem={problem} />}
          {marked.some(({ mark }) => mark === 'changed') && (
            <p className="body">{words.changedNote(from)}</p>
          )}
        </>
      ) : (
        <Panel>
          <ul className="rows">
            {workouts.map(({ id, exercises }) => (
              <li key={id}>
                <Row title={workoutName(id)} value={words.exercises(exercises.length)} />
              </li>
            ))}
          </ul>
        </Panel>
      )}
      {onLater && (
        <div className="column">
          <Button kind={isDone ? 'primary' : 'quiet'} onClick={onFirstClick(onLater)}>
            {isDone ? shared.done : words.later}
          </Button>
        </div>
      )}
      {again?.mark && (
        <SendAgainSheet
          name={workoutName(again.workout.id)}
          mark={again.mark}
          from={from}
          onSend={() => {
            close();
            void send(again.workout);
          }}
          onClose={close}
        />
      )}
    </>
  );
};

// The page about the strength sessions of the plan: the workouts to add to openGym, or with the
// checklist the offer to use it, and the way to change them. onLater: right after setup, in place of
// the way back
export const OpenGym: FC<{
  plan: Plan;
  next?: Plan | undefined;
  date: IsoDate;
  today: IsoDate;
  pendingIds: readonly string[];
  strengthApp: StrengthApp | undefined;
  onUse: (experience: LiftingExperience) => void;
  onLater?: (() => void) | undefined;
}> = ({ plan, next, date, today, pendingIds, strengthApp, onUse, onLater }) => {
  const { openGym: words, setup } = useText();
  const experience = strengthApp?.experience ?? START_EXPERIENCE;
  const workouts = workoutsLeft(plan, next, experience, today);
  const hasWorkouts = workouts.length > 0;
  // The first week that the settings can change
  const monday = changeMondays(plan, today, pendingIds)[0];
  const canAdd = monday !== undefined && monday <= planPart(plan, next).end;
  const settings = toHash({ name: 'strengthSettings' }, date);

  const leave = useRef(onLater);
  leave.current = onLater;
  // Without openGym or its workouts, which a sync can take back, the page is as any other
  const isAfterSetup = onLater !== undefined && strengthApp !== undefined && hasWorkouts;
  useEffect(() => {
    if (!isAfterSetup) return;
    return showBack(() => {
      leave.current?.();
      return true;
    });
  }, [isAfterSetup]);

  return (
    <div className="plan">
      <PageHeader back={isAfterSetup ? null : <BackToPlan date={date} />} title={words.title} />
      {!hasWorkouts ? (
        <>
          <p className="body">{words.none}</p>
          {canAdd && <Button href={settings}>{words.add}</Button>}
        </>
      ) : strengthApp ? (
        <Workouts
          workouts={workouts}
          from={workoutsFrom(plan, next, experience, today)}
          today={today}
          onLater={onLater}
        />
      ) : (
        <Offer onUse={onUse} />
      )}
      {hasWorkouts && !isAfterSetup && (
        <Panel>
          <Row
            title={words.settings}
            ownWords
            sub={setup.builtFrom.strengthShort(strengthOn(plan, monday ?? today))}
            href={settings}
          />
        </Panel>
      )}
    </div>
  );
};
