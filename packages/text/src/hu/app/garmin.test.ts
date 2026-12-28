import { textFor } from '../../text.js';

const { garmin } = textFor('hu');

it('says before connecting what is sent, where, and that Suunto is experimental', () => {
  expect(garmin.offer).toBe(
    'A tervezett futásaid az intervals.icu ingyenes edzésoldalra kerülnek, az pedig továbbítja őket a Garminnak, a COROS-nak vagy a Suuntónak. Ha ott még nincs küszöbtempód a futáshoz, a Plan Says Run megadja a tervedben szereplőt. Ha engedélyezed, a befejezett futásaid onnan érkeznek vissza, és a hozzájuk tartozó tervezett edzés teljesítettként jelenik meg. Ez a rész és a Suunto támogatása kísérleti.',
  );
});

it('counts the runs sent and the ones that did not arrive', () => {
  expect([0, 1, 6].map(garmin.sent)).toEqual([
    'Nincs futás a következő 14 napban',
    '1 futás elküldve',
    '6 futás elküldve',
  ]);
  expect(garmin.refused(2).title).toBe('2 futás nem jutott el az órádra');
});

it('says what is wrong, and what may be left after disconnecting', () => {
  expect(garmin).toMatchObject({
    ended: {
      title: 'Megszűnt a hozzáférés',
      sub: 'A futásaid most nem frissülnek. Csatlakozz újra a folytatáshoz.',
    },
    noWatch: {
      title: 'Nincs csatlakoztatott óra',
      sub: 'Az intervals.icu „Settings”, „Connections” oldalán a Garminnál, a COROS-nál vagy a Suuntónál jelöld be az „Upload planned workouts” lehetőséget, és engedélyezd a hozzáférést.',
    },
    stopped: 'A futásaid nem jutnak el az órádra. Koppints ide, és megtudod, miért.',
    removal: {
      left: 'A következő 14 nap futásai még ott lehetnek az intervals.icu oldalon. Ott törölheted őket.',
      failed:
        'Nem sikerült törölni a futásaidat az intervals.icu oldalról. A Plan Says Run a következő megnyitáskor újra megpróbálja.',
    },
  });
});

it('says how the finished runs come in', () => {
  const { runs } = garmin;
  expect(runs.offer.title).toBe('Befejezett futásaid lekérése');
  expect(runs.lastChecked('today', 14, 5)).toBe('Utolsó ellenőrzés: ma 14:05');
  expect(runs.lastChecked('2026-12-14', 9, 30)).toBe('Utolsó ellenőrzés: dec. 14., 9:30');
  expect([1, 2].map(runs.unread)).toEqual([
    '1 futást még nem sikerült beolvasni. A Plan Says Run újra megpróbálja.',
    '2 futást még nem sikerült beolvasni. A Plan Says Run újra megpróbálja.',
  ]);
  expect(runs.closed('iPhone').sub).toBe(
    'Kapcsold be a Garmin Connect appban az Egészség appba való mentést, és a Plan Says Run onnan kapja meg őket.',
  );
  expect(runs.closed('android', 'on').sub).toBe(
    'A Health Connect csatlakoztatva van: ha a Garmin Connect app megosztja vele a futásaidat, onnan megérkezhetnek. Addig te jelöld őket teljesítettként.',
  );
  expect(runs.closed('android').sub).toBe('Egyelőre te jelöld teljesítettként a futásaidat.');
  expect(runs.closed('android', 'off').sub).toBe(
    'Csatlakoztasd a Beállításokban a Health Connectet: ha a Garmin Connect app megosztja vele a futásaidat, onnan megérkezhetnek. Addig te jelöld őket teljesítettként.',
  );
});

it('says how adding the past runs goes', () => {
  const { past } = garmin.runs;
  expect(past.offer('2026-12-01').sub).toBe(
    'A 2026. dec. 1. előtti futásaid, körök és pulzusgörbe nélkül. Azok akkor érkeznek meg, amikor megnyitsz egy futást.',
  );
  expect([past.progress(0), past.progress(1), past.progress(500, '2025-03-04')]).toEqual([
    'Eddig nincs hozzáadott futás.',
    'Eddig 1 futás hozzáadva.',
    'Eddig 500 futás hozzáadva, visszamenőleg eddig: 2025. márc. 4.',
  ]);
  expect([0, 700].map(past.done)).toEqual([
    'Nem találtunk korábbi futást',
    '700 korábbi futás hozzáadva',
  ]);
});

it('explains before it looks for runs where it looks, how often and what is asked', () => {
  const { explain } = garmin.runs.notice;
  expect(explain.title).toBe('Tudd meg, ha megérkezett a futásod');
  expect(explain.body({ intervals: true, health: false })).toBe(
    'Azokon a napokon, amikor kemény futásod van, a Plan Says Run akkor is keresheti az intervals.icu oldalon, amikor az app be van zárva, naponta legfeljebb kétszer. Ha megérkezett, értesítést kapsz, és megadhatod, milyen volt.',
  );
  expect(explain.body({ intervals: false, health: true })).toBe(
    'Azokon a napokon, amikor kemény futásod van, a Plan Says Run akkor is keresheti a Health Connectben, amikor az app be van zárva, naponta néhányszor. Ez a telefonodon történik, és közben semmit sem küld sehová. Ha megérkezett, értesítést kapsz, és megadhatod, milyen volt.',
  );
  expect(explain.body({ intervals: true, health: true })).toBe(
    'Azokon a napokon, amikor kemény futásod van, a Plan Says Run akkor is keresheti, amikor az app be van zárva: az intervals.icu oldalon naponta legfeljebb kétszer, a Health Connectben naponta néhányszor. A keresés a Health Connectben a telefonodon történik, és közben semmit sem küld sehová. Ha megérkezett, értesítést kapsz, és megadhatod, milyen volt.',
  );
  expect(explain.next({ notifications: true, background: false })).toBe(
    'A telefonod ezután engedélyt kér tőled. Enélkül a Plan Says Run csak akkor keresi, amikor megnyitod.',
  );
  expect(explain.next({ notifications: false, background: true })).toBe(
    'Az Android ezután megkérdezi, hogy a Plan Says Run olvashatja-e a Health Connectet a háttérben. Enélkül ott csak akkor keresi, amikor megnyitod. Ha később le szeretnéd állítani a keresést, kapcsold ki az értesítéseket az Android beállításaiban.',
  );
  expect(explain.next({ notifications: true, background: true })).toBe(
    'Az Android ezután két dolgot kérdez: kérsz-e értesítéseket, és olvashatja-e a Plan Says Run a Health Connectet a háttérben. Értesítések nélkül a Plan Says Run csak akkor keresi, amikor megnyitod. A második nélkül a Health Connectben csak akkor keresi, amikor megnyitod.',
  );
  expect(explain.next({ notifications: false, background: false })).toBe(
    'A keresés akkor indul, amikor a „Tovább” gombra koppintasz. Ha le szeretnéd állítani, kapcsold ki az értesítéseket az Android beállításaiban.',
  );
});

it('says that it can tell when a run is in, and how that stands', () => {
  const { notice } = garmin.runs;
  expect(notice.arrived).toBe('Megérkezett a futásod');
  expect(notice.on).toBe('Értesítés futás után');
  expect(notice.ask).toBe('Értesítés kérése futás után');
  expect(notice.looks).toBe(
    'Azokon a napokon, amikor kemény futásod van, a Plan Says Run akkor is keresi az intervals.icu oldalon, amikor be van zárva, naponta legfeljebb kétszer.',
  );
  expect(notice.off).toEqual({
    title: 'Az értesítések ki vannak kapcsolva',
    sub: 'A Plan Says Run csak akkor keres új futásokat, amikor megnyitod. Koppints ide, és engedélyezd az értesítéseket az Android beállításaiban.',
  });
});
