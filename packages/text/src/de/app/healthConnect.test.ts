import { textFor } from '../../text.js';

it('says what the app does with the data of Health Connect', () => {
  expect(textFor('de').healthConnect.privacy).toEqual({
    title: 'Deine Daten aus Health Connect',
    read: 'Plan Says Run liest deine Läufe und anderen Trainings aus Health Connect, mit Distanz, Geschwindigkeit, Herzfrequenz und Anstieg. Damit hakt die App deine geplanten Läufe ab und zeigt dir dein Training.',
    optional:
      'Nur wenn du es möchtest, liest sie auch deine früheren Läufe und sucht nach neuen, während sie geschlossen ist.',
    notRead: 'Die Route eines Laufs liest sie nie, und sie schreibt nichts in Health Connect.',
    kept: 'Was sie liest, bleibt auf diesem Telefon und in seinem verschlüsselten Backup. Nur wenn du deinen eigenen Server verbindest, kommt es auch dorthin.',
    never: 'Es wird nie für Werbung benutzt und nie verkauft.',
    link: 'Die ganze Datenschutzseite lesen',
  });
});

const { healthConnect } = textFor('de');

it('says since when runs come in, and what is missing', () => {
  expect(healthConnect.since('2026-12-28')).toBe('Läufe seit dem 28. Dez. 2026');
  expect(healthConnect.missing(['distance', 'heartRate', 'speed', 'elevation'])).toBe(
    'Nicht erlaubt: Strecke, Herzfrequenz, Geschwindigkeit, bewältigte Steigung. Tippe hier, um das in Health Connect zu erlauben.',
  );
  expect(healthConnect.waiting(1)).toBe('Bei 1 Lauf fehlt noch die Distanz');
  expect(healthConnect.waiting(2)).toBe('Bei 2 Läufen fehlt noch die Distanz');
});

it('promises no laps and no certain watch, and is called experimental', () => {
  const said = JSON.stringify({ ...healthConnect, privacy: undefined });
  expect(said).not.toMatch(/Garmin|COROS|Suunto|Fitbit|Samsung|Runden/i);
  expect(healthConnect.note).toMatch(/experimentell/);
  expect(healthConnect.welcome.offer).toMatch(/experimentell/);
});

it('names the button of the welcome in full for a screen reader, beginning with its words', () => {
  const { connect, connectSpoken } = healthConnect.welcome;
  expect(connectSpoken).toBe('Health Connect verbinden');
  expect(connectSpoken.startsWith(connect)).toBe(true);
});

it('says whether it also looks there while it is closed', () => {
  const title = 'Sucht nur, wenn du die App öffnest';
  expect(textFor('de').healthConnect.notice).toEqual({
    looks:
      'An Tagen mit einem harten Lauf sucht Plan Says Run auch in Health Connect, während die App geschlossen ist, ein paarmal am Tag. Das geschieht auf deinem Telefon, und dabei wird nichts verschickt.',
    allow: {
      title,
      sub: 'Tippe hier, damit Plan Says Run an Tagen mit einem harten Lauf ein paarmal am Tag auch in Health Connect sucht, während die App geschlossen ist. Dann kann sie dir sagen, wann dein Lauf da ist.',
    },
    refused: {
      title,
      sub: 'Für eine Benachrichtigung nach einem Lauf tippe hier, um Health Connect zu öffnen, und erlaube Plan Says Run dort „Im Hintergrund auf Daten zugreifen“.',
    },
    unavailable: {
      title,
      sub: 'Health Connect lässt Plan Says Run auf diesem Telefon nicht suchen, während die App geschlossen ist.',
    },
  });
});
