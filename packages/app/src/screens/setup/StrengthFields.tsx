import type { FC, ReactNode } from 'react';
import { STRENGTH_MINUTES } from '@plansays/engine';
import type { LiftingExperience, StrengthPrefs, Weekday } from '@plansays/engine';
import { Hint } from '../../components/ui/Hint';
import type { SetupDraft } from '../../lib/setup/draft';
import { useText } from '../../lib/text';
import { ChoiceGroup, ChoiceRow } from './ChoiceRow';
import { DayPicker, toggleDay } from './DayPicker';
import { ExperienceChoice, START_EXPERIENCE } from './ExperienceChoice';
import { Stepper } from './Stepper';

export type StrengthAnswer = NonNullable<SetupDraft['strength']>;

// Chosen with strength until the runner answers
export const START_STRENGTH = {
  sessionsPerWeek: 2,
  availableDays: [],
  legDay: 'withHardRuns',
  focus: 'running',
  minutes: 30,
} as const satisfies StrengthAnswer;

// What a plan can hold about strength, in setup and for a plan that runs. start: what strength is
// filled in with once it is on, with openGym also the experience. appOnly: only how the runner does
// it, which no plan holds. children: under the first choice
export const StrengthFields: FC<{
  answer: StrengthAnswer | undefined;
  start: StrengthAnswer;
  experience?: LiftingExperience | undefined;
  hideLabel?: boolean;
  appOnly?: boolean;
  onChange: (answer: StrengthAnswer) => void;
  children?: ReactNode;
}> = ({
  answer,
  start,
  experience = START_EXPERIENCE,
  hideLabel = false,
  appOnly = false,
  onChange,
  children,
}) => {
  const { format, setup } = useText();
  const words = setup.strength;
  const mode = answer?.mode;
  const isPlanned = !appOnly && (mode === 'checklist' || mode === 'openGym');
  const days = answer?.availableDays ?? [];
  const legDay = answer?.legDay ?? START_STRENGTH.legDay;
  const sessions = answer?.sessionsPerWeek ?? START_STRENGTH.sessionsPerWeek;
  const set = (patch: StrengthAnswer) => onChange({ ...answer, ...patch });
  return (
    <>
      <ChoiceGroup label={words.mode} hideLabel={hideLabel}>
        {!appOnly && (
          <ChoiceRow
            {...words.modeOption.off}
            selected={mode === 'off'}
            onSelect={() => onChange({ mode: 'off' })}
          />
        )}
        {(['checklist', 'openGym'] as const).map((on) => (
          <ChoiceRow
            key={on}
            {...words.modeOption[on]}
            selected={mode === on}
            onSelect={() =>
              set({ ...start, ...(on === 'openGym' && { experience }), ...answer, mode: on })
            }
          />
        ))}
      </ChoiceGroup>
      {children}
      {mode === 'openGym' && (
        <ExperienceChoice
          value={answer?.experience}
          onChange={(picked) => set({ experience: picked })}
        />
      )}
      {isPlanned && (
        <>
          <ChoiceGroup label={words.focus}>
            <ChoiceRow
              {...words.focusOption.running}
              tag={setup.recommended}
              selected={answer?.focus === 'running'}
              onSelect={() => set({ focus: 'running' })}
            />
            <ChoiceRow
              {...words.focusOption.overall}
              selected={answer?.focus === 'overall'}
              onSelect={() => set({ focus: 'overall' })}
            />
          </ChoiceGroup>
          <ChoiceGroup label={words.equipment}>
            <ChoiceRow
              {...words.equipmentOption.gym}
              selected={answer?.equipment === 'gym'}
              onSelect={() => set({ equipment: 'gym' })}
            />
            <ChoiceRow
              {...words.equipmentOption.dumbbells}
              selected={answer?.equipment === 'dumbbells'}
              onSelect={() => set({ equipment: 'dumbbells' })}
            />
            <ChoiceRow
              {...words.equipmentOption.none}
              selected={answer?.equipment === 'none'}
              onSelect={() => set({ equipment: 'none' })}
            />
          </ChoiceGroup>
          <ChoiceGroup label={words.sessionLength} chips>
            {STRENGTH_MINUTES.map((m) => (
              <ChoiceRow
                key={m}
                variant="chip"
                label={format.minutes(m)}
                selected={answer?.minutes === m}
                onSelect={() => set({ minutes: m })}
              />
            ))}
          </ChoiceGroup>
          <Stepper
            label={words.sessionsPerWeek}
            value={sessions}
            min={1}
            max={4}
            decreaseLabel={words.fewerSessions}
            increaseLabel={words.moreSessions}
            onChange={(n) => set({ sessionsPerWeek: n as StrengthPrefs['sessionsPerWeek'] })}
          />
          <DayPicker
            label={words.days}
            selected={days}
            onToggle={(day: Weekday) => set({ availableDays: toggleDay(days, day) })}
          />
          <Hint>
            {days.length > 0 && sessions > days.length && words.tooFewDays(sessions, days.length)}
          </Hint>
          <ChoiceGroup label={words.legDay}>
            <ChoiceRow
              {...words.legDayOption.withHardRuns}
              tag={setup.recommended}
              selected={legDay === 'withHardRuns'}
              onSelect={() => set({ legDay: 'withHardRuns' })}
            />
            <ChoiceRow
              {...words.legDayOption.separate}
              selected={legDay === 'separate'}
              onSelect={() => set({ legDay: 'separate' })}
            />
          </ChoiceGroup>
        </>
      )}
    </>
  );
};
