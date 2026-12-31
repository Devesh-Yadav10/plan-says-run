import { textFor } from '../../text.js';

const { openGym } = textFor('hu');

describe('the page that adds the strength workouts to openGym', () => {
  it('says what to tap there, with the words of openGym in this language', () => {
    expect(openGym.title).toBe('Erősítés');
    expect(openGym.intro).toBe(
      'Küldd át egymás után ezeket az edzéseket. Az openGymben koppints a „Hozzáadás az edzésterveimhez” gombra, majd gyere vissza ide.',
    );
  });

  it('counts the exercises of a workout', () => {
    expect(openGym.exercises(1)).toBe('1 gyakorlat');
    expect(openGym.exercises(6)).toBe('6 gyakorlat');
  });

  it('names the workout it asks about', () => {
    expect(openGym.again.title('PSR Legs')).toBe('Újra elküldöd ezt: PSR Legs?');
    expect(openGym.changed.title('PSR Legs')).toBe('Ez megváltozott: PSR Legs');
  });

  it('counts the workouts on Plan, and those still to add', () => {
    expect(openGym.row.workouts(4, 0)).toBe('4 edzés');
    expect(openGym.row.workouts(4, 2)).toBe('4 edzés, 2 átküldésre vár');
    expect(openGym.row.workouts(1, 1)).toBe('1 edzés, 1 átküldésre vár');
  });

  it('says from which day the workouts are when a change is ahead', () => {
    expect(openGym.newFrom('2026-12-14')).toBe(
      'Ezek az edzések ettől a naptól érvényesek: dec. 14., hétfő.',
    );
  });

  it('says how a light week differs', () => {
    expect(openGym.oneSetLess).toBe('Könnyített hét: minden gyakorlatból egy sorozattal kevesebb.');
  });
});
