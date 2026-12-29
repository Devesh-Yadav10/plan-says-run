import type { FC } from 'react';
import { unbroken } from '@plansays/text';
import type { RunSummary } from '@plansays/engine';
import type { Takeover } from '@plansays/training';
import { Panel } from '../../../components/ui/Panel';
import { useText } from '../../../lib/text';

const Lines: FC<{ title: string; lines: readonly string[] }> = ({ title, lines }) => (
  <Panel title={title}>
    <ul className="takeover-lines" aria-label={title}>
      {lines.map((line) => (
        <li key={line}>{unbroken(line)}</li>
      ))}
    </ul>
  </Panel>
);

const LEFT = ['strava', 'unreadable', 'tracks', 'textNotUnderstood'] as const;

// What a file holds, and what of it stays out. runs: those stored here
export const BringsIn: FC<{ takeover: Takeover; runs: readonly RunSummary[] }> = ({
  takeover: { plan, runs, activities, left },
  runs: stored,
}) => {
  const words = useText().takeover.review;
  const here = new Set(stored.map((r) => r.id));
  const alreadyHere = runs.filter((r) => here.has(r.id)).length;
  const since = runs.reduce((day, r) => (r.date < day ? r.date : day), runs[0]?.date ?? '');
  const workouts = plan?.workouts.length ?? 0;
  const comesIn = [
    ...(workouts > 0 ? [words.workouts(workouts)] : []),
    runs.length > 0 ? words.runs(runs.length, since) : words.nothing,
    ...(activities.length > 0 ? [words.activities(activities.length)] : []),
    ...(alreadyHere > 0 ? [words.alreadyHere(alreadyHere)] : []),
  ];
  const staysOut = LEFT.flatMap((what) => (left[what] > 0 ? [words.left[what](left[what])] : []));
  return (
    <>
      <Lines title={words.bringsIn} lines={comesIn} />
      {staysOut.length > 0 && <Lines title={words.staysOut} lines={staysOut} />}
    </>
  );
};
