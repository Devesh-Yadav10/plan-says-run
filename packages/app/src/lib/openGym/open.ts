import { OpenLink } from '@plansays/capacitor-watch';
import type { StrengthWorkout, WorkoutId } from '@plansays/engine';
import { workoutName } from '@plansays/text';
import type { Text } from '@plansays/text';
import { openGymLink } from './link';

const openLink = async (url: string): Promise<boolean> => (await OpenLink.open({ url })).opened;

function noteOf(id: WorkoutId, { note }: Text['openGym']): string {
  switch (id) {
    case 'legsLight':
    case 'fullLight':
      return note.light;
    case 'raceWeek':
      return note.raceWeek;
    case 'legs':
    case 'legsB':
    case 'upper':
    case 'upperB':
    case 'full':
    case 'core':
    case 'shortCore':
      return '';
  }
}

// Each resolves with false when openGym isn't installed

// Shows the workout in openGym, where the runner adds it
export async function sendWorkout(
  workout: StrengthWorkout,
  words: Text['openGym'],
): Promise<boolean> {
  const { id } = workout;
  return openLink(await openGymLink(workout, { name: workoutName(id), note: noteOf(id, words) }));
}

// On the screen it was on
export const openOpenGym = (): Promise<boolean> => openLink('opengym://home');
