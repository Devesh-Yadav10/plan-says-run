import { pacedReps } from '@plansays/engine';
import type { RunSession, WatchWorkout } from '@plansays/engine';

// Steps as the watch records them: paced reps at the planned speed plus `offsetKph`,
// everything else at 6 km/h
export function recorded(session: RunSession, workout: WatchWorkout, offsetKph = 0) {
  const reps = pacedReps(session, 'km');
  let rep = 0;
  const steps = [
    ...(workout.warmup ? [workout.warmup] : []),
    ...workout.blocks.flatMap((b) => Array.from({ length: b.repeat }, () => b.steps).flat()),
    ...(workout.cooldown ? [workout.cooldown] : []),
  ];
  return steps.map((step) => {
    const kph = step.speedAlert ? (reps[rep++]?.plannedKph ?? 0) + offsetKph : 6;
    const mps = kph / 3.6;
    if (step.goal.type === 'time') {
      return { durationS: step.goal.seconds, distanceM: mps * step.goal.seconds };
    }
    if (step.goal.type === 'distance') {
      return { durationS: step.goal.metres / mps, distanceM: step.goal.metres };
    }
    return { durationS: 300, distanceM: mps * 300 };
  });
}
