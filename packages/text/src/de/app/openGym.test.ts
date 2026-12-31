import { textFor } from '../../text.js';

const { openGym } = textFor('de');

describe('the page that adds the strength workouts to openGym', () => {
  it('says what to tap there, with the words of openGym in this language', () => {
    expect(openGym.title).toBe('Krafttraining');
    expect(openGym.intro).toBe(
      'Füge diese Einheiten nacheinander hinzu. Tippe in openGym auf „Zu meinen Routinen hinzufügen“ und komm dann hierher zurück.',
    );
  });

  it('counts the exercises of a workout', () => {
    expect(openGym.exercises(1)).toBe('1 Übung');
    expect(openGym.exercises(6)).toBe('6 Übungen');
  });

  it('names the workout it asks about', () => {
    expect(openGym.again.title('PSR Legs')).toBe('PSR Legs noch einmal senden?');
    expect(openGym.changed.title('PSR Legs')).toBe('PSR Legs hat sich geändert');
  });

  it('counts the workouts on Plan, and those still to add', () => {
    expect(openGym.row.workouts(4, 0)).toBe('4 Einheiten');
    expect(openGym.row.workouts(4, 2)).toBe('4 Einheiten, 2 noch zu senden');
    expect(openGym.row.workouts(1, 1)).toBe('1 Einheit, 1 noch zu senden');
  });

  it('says from which day the workouts are when a change is ahead', () => {
    expect(openGym.newFrom('2026-12-14')).toBe('Ab Mo, 14. Dez. gelten diese Einheiten.');
  });

  it('says how a light week differs', () => {
    expect(openGym.oneSetLess).toBe('Entlastungswoche: von jeder Übung ein Satz weniger.');
  });
});
