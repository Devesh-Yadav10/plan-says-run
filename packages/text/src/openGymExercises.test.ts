import type { OpenGymExerciseId } from '@plansays/engine';
import { OPEN_GYM_EXERCISES } from '../../engine/src/openGymLibrary.js';
import { LANGUAGES, textFor } from './text.js';

const IDS = Object.keys(OPEN_GYM_EXERCISES) as OpenGymExerciseId[];
const languages = Object.keys(LANGUAGES) as (keyof typeof LANGUAGES)[];

describe.each(languages)('names of the exercises in openGym: %s', (language) => {
  const { openGymExercise } = textFor(language);
  const names = IDS.map((id) => openGymExercise(id));

  it('has another one for every exercise', () => {
    expect(names).not.toContain(undefined);
    expect(names).not.toContain('');
    expect(new Set(names).size).toBe(IDS.length);
  });

  it("are our own, without the words of openGym's catalogue", () => {
    expect(names.filter((name) => /\blever\b|[()[\]]/i.test(name))).toEqual([]);
  });
});
