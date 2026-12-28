import { namesIPhone } from './iPhoneWords.test-helpers.js';

it.each([
  ['en', 'Your data is deleted from this iPhone.'],
  ['en', 'Allow it in iOS Settings.'],
  ['en', 'Runs from Health'],
  ['en', 'Sent to your Watch'],
  ['en', 'Watch settings stay on this phone.'],
  ['en', 'Watch and Health'],
  ['en', 'Each run waits in the Workout app.'],
  ['en', 'Kept in the Keychain'],
  ['de', 'Backups deines iPhones'],
  ['de', 'Läufe aus Apple Health'],
  ['de', 'Watch-Einstellungen'],
  ['de', 'Im Schlüsselbund gespeichert'],
  ['de', 'Über das Teilen-Menü'],
  ['de', 'Die Bildschirmzeit blockiert es'],
  ['de', 'In der Trainings-App'],
  ['de', 'In der App „Training“'],
  ['hu', 'Törlődnek erről az iPhone-ról'],
  ['hu', 'Az Egészségből olvassuk be'],
  ['hu', 'A Healthből olvassuk be'],
  ['hu', 'Az Apple Watchról'],
  ['hu', 'A Watchodra küldjük'],
  ['hu', 'A Kulcskarikában tároljuk'],
  ['hu', 'a kulcskarika tárolja'],
  ['hu', 'a képernyőidő beállításai'],
  ['hu', 'A Képernyőidőben állíthatod be'],
  ['hu', 'a megosztási menün keresztül'],
  ['hu', 'Az Edzés appban vár'],
] as const)('finds what only an iPhone has, in %s: %s', (language, text) => {
  expect(namesIPhone(language, text)).toBe(true);
});

it.each([
  ['en', 'Watch'], // the group in Settings, for the watches of other makers
  ['en', 'Your runs go to your watch.'],
  ['en', 'Connect your watch'],
  ['en', 'A healthy week'],
  ['en', 'Runs from Health Connect'],
  ['en', 'Workout'],
  ['de', 'Auf deine Uhr'],
  ['de', 'Deine Uhr verbinden'],
  ['de', 'Training'],
  ['de', 'In der Telefon-App'],
  ['hu', 'Az órádra küldjük'],
  ['hu', 'Edzés'],
  ['hu', 'Az edzésed'],
  ['hu', 'egészséges tempó'],
  ['hu', 'A telefonos appban'],
] as const)('leaves alone what any phone has, in %s: %s', (language, text) => {
  expect(namesIPhone(language, text)).toBe(false);
});
