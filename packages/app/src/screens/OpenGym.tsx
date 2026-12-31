import { useEffect, useRef, useState } from 'react';
import type { FC } from 'react';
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
import { ChecklistSheet, ExperienceSheet, SendAgainSheet } from '../components/OpenGymSheets';
import { Button } from '../components/ui/Button';
import { Icon } from '../components/ui/Icon';
import { PageHeader } from '../components/ui/PageHeader';
import { Panel } from '../components/ui/Panel';
import { Row } from '../components/ui/Row';
import { onFirstClick, scrollToTop, showBack } from '../lib/navigation';
import { sendWorkout } from '../lib/openGym/open';
import { loadSent, markOf, saveSent } from '../lib/openGym/sent';
import type { Mark } from '../lib/openGym/sent';
import { useOpening } from '../lib/openGym/useOpening';
import { workoutsLeft } from '../lib/openGym/workouts';
import { focusTitle } from '../lib/pageFocus';
import { phone } from '../lib/phone';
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

type Choices = {
  // openGym with this experience
  onUse: (experience: LiftingExperience) => void;
  onChecklist: () => void;
};

const Offer: FC<Pick<Choices, 'onUse'>> = ({ onUse }) => {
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

const Workouts: FC<
  Choices & {
    workouts: readonly StrengthWorkout[];
    today: IsoDate;
    experience: LiftingExperience;
    onLater: (() => void) | undefined;
  }
> = ({ workouts, today, experience, onUse, onChecklist, onLater }) => {
  const { openGym: words, setup, shared } = useText();
  const [sent, setSent] = useState(() => loadSent(readStorage));
  const [sheet, setSheet] = useState<'experience' | 'checklist' | { again: WorkoutId }>();
  const { problem, open } = useOpening();
  const canOpen = phone().openGym;
  const marked = workouts.map((workout) => ({ workout, mark: markOf(workout, sent) }));
  // Nothing is left to do on the page, in a browser never
  const isDone = canOpen && marked.every(({ mark }) => mark === 'sent');
  const close = () => setSheet(undefined);
  const again =
    typeof sheet === 'object'
      ? marked.find(({ workout }) => workout.id === sheet.again)
      : undefined;
  // A sync can take the workout out of the plan while the sheet asks about it
  if (typeof sheet === 'object' && again?.mark === undefined) close();

  const send = async (workout: StrengthWorkout) => {
    if (await open(() => sendWorkout(workout, words))) {
      setSent(saveSent(readWriteStorage, workout, workoutName(workout.id), today, sent));
    }
  };

  return (
    <>
      {workouts.length === 0 ? (
        <p className="body">{words.none}</p>
      ) : canOpen ? (
        <>
          <p className="body">{words.intro}</p>
          <ul className="open-gym-workouts">
            {marked.map(({ workout, mark }) => (
              <li key={workout.id}>
                <WorkoutButton
                  workout={workout}
                  mark={mark}
                  onClick={() => (mark ? setSheet({ again: workout.id }) : void send(workout))}
                />
              </li>
            ))}
          </ul>
          {problem && <OpenGymProblem problem={problem} />}
          {marked.some(({ mark }) => mark === 'changed') && (
            <p className="body">{words.changedNote}</p>
          )}
        </>
      ) : (
        <>
          <p className="body">{words.inBrowser}</p>
          <Panel>
            <ul className="rows">
              {workouts.map(({ id, exercises }) => (
                <li key={id}>
                  <Row title={workoutName(id)} value={words.exercises(exercises.length)} />
                </li>
              ))}
            </ul>
          </Panel>
        </>
      )}
      <Panel>
        <Row
          title={words.experience.title}
          ownWords
          sub={setup.strength.experienceOption[experience].label}
          onClick={() => setSheet('experience')}
        />
        <Row title={words.toChecklist.row} ownWords onClick={() => setSheet('checklist')} />
      </Panel>
      {onLater && (
        <div className="column">
          <Button kind={isDone ? 'primary' : 'quiet'} onClick={onFirstClick(onLater)}>
            {isDone ? shared.done : words.later}
          </Button>
        </div>
      )}
      {sheet === 'experience' && (
        <ExperienceSheet
          experience={experience}
          onSave={(next) => {
            close();
            onUse(next);
          }}
          onClose={close}
        />
      )}
      {sheet === 'checklist' && (
        <ChecklistSheet
          onConfirm={() => {
            close();
            onChecklist();
          }}
          onClose={close}
        />
      )}
      {again?.mark && (
        <SendAgainSheet
          name={workoutName(again.workout.id)}
          mark={again.mark}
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

// The strength workouts to add to openGym, or on a plan with the checklist the offer to use it.
// onLater: right after setup, in place of the way back
export const OpenGym: FC<
  Choices & {
    plan: Plan;
    next?: Plan | undefined;
    date: IsoDate;
    today: IsoDate;
    strengthApp: StrengthApp | undefined;
    onLater?: (() => void) | undefined;
  }
> = ({ plan, next, date, today, strengthApp, onUse, onChecklist, onLater }) => {
  const { openGym: words } = useText();
  const experience = strengthApp?.experience ?? START_EXPERIENCE;
  const workouts = workoutsLeft(plan, next, experience, today);

  const leave = useRef(onLater);
  leave.current = onLater;
  // Without openGym, which a sync can take back, the page is as any other
  const isAfterSetup = onLater !== undefined && strengthApp !== undefined;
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
      {strengthApp ? (
        <Workouts
          workouts={workouts}
          today={today}
          experience={strengthApp.experience}
          onUse={onUse}
          onChecklist={onChecklist}
          onLater={onLater}
        />
      ) : workouts.length === 0 ? (
        <p className="body">{words.none}</p>
      ) : (
        <Offer onUse={onUse} />
      )}
    </div>
  );
};
