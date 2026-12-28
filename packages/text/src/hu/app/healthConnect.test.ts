import { textFor } from '../../text.js';

it('says what the app does with the data of Health Connect', () => {
  expect(textFor('hu').healthConnect.privacy).toEqual({
    title: 'A Health Connectből olvasott adataid',
    read: 'A Plan Says Run beolvassa a futásaidat és a többi edzésedet a Health Connectből, a távval, a sebességgel, a pulzussal és a szintemelkedéssel együtt. Ezek alapján jelöli késznek a tervezett futásaidat, és mutatja az edzéseidet.',
    notRead: 'A futás útvonalát soha nem olvassa be, és semmit sem ír a Health Connectbe.',
    kept: 'Amit beolvas, ezen a telefonon és a telefon titkosított biztonsági mentésében marad. Csak akkor kerül máshová, ha csatlakoztatod a saját szerveredet: akkor arra is.',
    never: 'Soha nem használjuk hirdetésekhez, és soha nem adjuk el.',
    link: 'A teljes adatvédelmi oldal elolvasása',
  });
});

const { healthConnect } = textFor('hu');

it('says since when runs come in, and what is missing', () => {
  expect(healthConnect.since('2026-12-28')).toBe('Futások ettől a naptól: 2026. dec. 28.');
  expect(healthConnect.missing(['distance', 'heartRate', 'speed', 'elevation'])).toBe(
    'Nincs engedélyezve: távolság, pulzusszám, sebesség, szintemelkedés. Koppints ide, és engedélyezd a Health Connectben.',
  );
  expect(healthConnect.waiting(1)).toBe('1 futásnak még hiányzik a távja');
});

it('promises no laps and no certain watch, and is called experimental', () => {
  const said = JSON.stringify({ ...healthConnect, privacy: undefined });
  expect(said).not.toMatch(/Garmin|COROS|Suunto|Fitbit|Samsung|\bkör/i);
  expect(healthConnect.note).toMatch(/kísérleti/);
  expect(healthConnect.welcome.offer).toMatch(/kísérleti/);
});

it('names the button of the welcome in full for a screen reader, beginning with its words', () => {
  const { connect, connectSpoken } = healthConnect.welcome;
  expect(connectSpoken).toBe('Csatlakoztatás: Health Connect');
  expect(connectSpoken.startsWith(connect)).toBe(true);
});
