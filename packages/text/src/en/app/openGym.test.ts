import { textFor } from '../../text.js';

const { openGym } = textFor('en');

describe('the page that adds the strength workouts to openGym', () => {
  it('says what to tap there, with the words of openGym in this language', () => {
    expect(openGym.title).toBe('Strength in openGym');
    expect(openGym.intro).toBe(
      'Add these workouts one after the other. In openGym, tap "Add to my routines", then come back here.',
    );
  });

  it('counts the exercises of a workout', () => {
    expect(openGym.exercises(1)).toBe('1 exercise');
    expect(openGym.exercises(6)).toBe('6 exercises');
  });

  it('names the workout it asks about', () => {
    expect(openGym.again.title('PSR Legs')).toBe('Add PSR Legs again?');
    expect(openGym.changed.title('PSR Legs')).toBe('PSR Legs has changed');
  });

  it('counts the workouts on Plan, and those still to add', () => {
    expect(openGym.row.workouts(4, 0)).toBe('4 workouts');
    expect(openGym.row.workouts(4, 2)).toBe('4 workouts, 2 to add');
    expect(openGym.row.workouts(1, 1)).toBe('1 workout, 1 to add');
  });

  it('says how a light week differs', () => {
    expect(openGym.oneSetLess).toBe('Light week: one set less of each exercise.');
  });
});
