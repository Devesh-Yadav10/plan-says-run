import type { Format } from '../../format.js';
import type { Text } from '../../text.js';

const AGAIN = 'A Plan Says Run a következő megnyitáskor újra megpróbálja.';

export const garminText = (f: Format): Text['garmin'] => ({
  row: {
    on: 'Be',
    off: 'Ki',
    notUpdated: 'Most nem frissül',
    notOnWatch: 'A futások nem jutnak el az órádra',
    notSaved: 'Nem sikerült menteni a választásodat',
    notRemoved: 'Nem sikerült törölni a futásokat',
  },
  service: 'intervals.icu',
  connecting: 'Csatlakozás…',
  steps: {
    link: {
      title: '1. Kapcsold össze az órádat az intervals.icu oldallal',
      sub: 'Hozz létre ott egy ingyenes fiókot. A „Settings”, „Connections” oldalon a Garminnál, a COROS-nál vagy a Suuntónál jelöld be az „Upload planned workouts” lehetőséget, és engedélyezd a hozzáférést.',
    },
    connect: {
      title: '2. Csatlakoztasd az intervals.icu oldalt',
      sub: 'Jelentkezz be ott, és engedélyezd, hogy a Plan Says Run elküldje a tervezett futásaidat, és beolvassa a befejezetteket.',
    },
  },
  offer:
    'A tervezett futásaid az intervals.icu ingyenes edzésoldalra kerülnek, az pedig továbbítja őket a Garminnak, a COROS-nak vagy a Suuntónak. Ha ott még nincs küszöbtempód a futáshoz, a Plan Says Run megadja a tervedben szereplőt. Ha engedélyezed, a befejezett futásaid onnan érkeznek vissza, és a hozzájuk tartozó tervezett edzés teljesítettként jelenik meg. Ez a rész és a Suunto támogatása kísérleti.',
  note: 'A tervezett futásaid az intervals.icu oldalra kerülnek, az pedig továbbítja őket a Garminnak, a COROS-nak vagy a Suuntónak. Akkor frissülnek, amikor a Plan Says Run meg van nyitva. A Garmin a következő 7 nap futásait kapja meg, a mait is beleértve. Az újak néhány perc alatt érnek oda. A Suunto támogatása kísérleti.',
  connectedAs: (name) => `Csatlakoztatva, fiók: ${name}`,
  connected: 'Csatlakoztatva',
  problem: {
    noCalendar:
      'A Plan Says Run csak akkor tudja elküldeni a futásaidat, ha hozzáfér a naptáradhoz az intervals.icu oldalon. Csatlakozz újra, és engedélyezd.',
    noSignIn: 'A bejelentkezés nem fejeződött be. Próbáld újra.',
    notSaved: 'Nem sikerült menteni a kapcsolatot ezen a telefonon. Próbáld újra.',
    offline: 'Az intervals.icu nem érhető el. Ellenőrizd az internetkapcsolatot, és próbáld újra.',
  },
  updating: 'Frissítés…',
  upToDate: 'Naprakész',
  sent: (runs) => (runs === 0 ? 'Nincs futás a következő 14 napban' : `${runs} futás elküldve`),
  checking: 'Annak ellenőrzése, hogy eljutnak-e az órádra…',
  unknown: 'A Plan Says Run nem tudja ellenőrizni, hogy eljutnak-e az órádra.',
  offline: { title: 'Az intervals.icu nem érhető el', sub: AGAIN },
  failed: { title: 'Nem sikerült frissíteni a futásokat', sub: AGAIN },
  ended: {
    title: 'Megszűnt a hozzáférés',
    sub: 'A futásaid most nem frissülnek. Csatlakozz újra a folytatáshoz.',
  },
  unreadable: {
    title: 'Most nem frissül',
    sub: 'Néhány mentett edzésadatodat nem sikerült beolvasni. Zárd be a Plan Says Runt, és nyisd meg újra, vagy indíts új tervet.',
  },
  noWatch: {
    title: 'Nincs csatlakoztatott óra',
    sub: 'Az intervals.icu „Settings”, „Connections” oldalán a Garminnál, a COROS-nál vagy a Suuntónál jelöld be az „Upload planned workouts” lehetőséget, és engedélyezd a hozzáférést.',
  },
  uploadOff: {
    title: 'A feltöltés ki van kapcsolva',
    sub: 'Az intervals.icu „Settings”, „Connections” oldalán jelöld be az órádnál az „Upload planned workouts” lehetőséget.',
  },
  refused: (runs) => ({
    title: `${runs} futás nem jutott el az órádra`,
    sub: 'A Garmin, a COROS vagy a Suunto nem fogadta el. A többi futás naprakész.',
  }),
  unsent: (runs) => ({
    title: `${runs} futást nem sikerült elküldeni`,
    sub: `A többi futás naprakész. ${AGAIN}`,
  }),
  noThreshold: {
    title: 'Nincs küszöbtempó',
    sub: 'Ha az intervals.icu oldalon nincs megadva a futáshoz, az órád lehet, hogy nem mutatja a tempókat. Az ottani beállításokban megadhatod.',
  },
  openSettings: 'Az intervals.icu beállításai',
  connectAgain: 'Csatlakozás újra',
  disconnect: {
    action: 'Kapcsolat bontása',
    title: 'Bontod a kapcsolatot az intervals.icu oldallal?',
    note: 'A Plan Says Run törli a következő futásaidat az intervals.icu oldalról, így a Garminból, a COROS-ból vagy a Suuntóból is. A többi edzéshez nem nyúl. Az ide már megérkezett futásaid megmaradnak.',
    ended:
      'A hozzáférés megszűnt, ezért a Plan Says Run nem tudja törölni a következő futásaidat az intervals.icu oldalról. Ha szeretnéd, hogy törölje őket, előbb csatlakozz újra. Ha most bontod a kapcsolatot, ott te is törölheted őket.',
    anyway: 'Kapcsolat bontása így is',
  },
  removal: {
    pending: 'A futásaid törlése az intervals.icu oldalról…',
    left: 'A következő 14 nap futásai még ott lehetnek az intervals.icu oldalon. Ott törölheted őket.',
    notKept:
      'Nem sikerült menteni a választásodat. Lehet, hogy az intervals.icu újra csatlakozik, amikor megnyitod a Plan Says Runt. Ha így lesz, bontsd újra a kapcsolatot.',
    failed: `Nem sikerült törölni a futásaidat az intervals.icu oldalról. ${AGAIN}`,
  },
  runs: {
    label: 'Befejezett futások',
    offer: {
      title: 'Befejezett futásaid lekérése',
      sub: 'Jelentkezz be újra az intervals.icu oldalon, és engedélyezd, hogy a Plan Says Run beolvassa a tevékenységeidet.',
    },
    offerNote:
      'A Garmintól, a COROS-tól vagy a Suuntótól érkező befejezett futásaid alapján a Plan Says Run teljesítettként jelölheti a tervezett edzést, az ismétléseid tempóival együtt. Térképet és útvonalat nem olvas be. Ez a funkció kísérleti.',
    note: 'Az órád új futásai akkor érkeznek meg, amikor megnyitod a Plan Says Runt, és a hozzájuk tartozó tervezett edzés teljesítettként jelenik meg. Ez a funkció kísérleti.',
    checking: 'Új futások keresése…',
    on: 'Be',
    lastChecked: (day, hours, minutes) =>
      `Utolsó ellenőrzés: ${day === 'today' ? 'ma' : `${f.date(day, 'short')},`} ${f.timeOfDay(hours, minutes)}`,
    unread: (runs) =>
      `${runs} futást még nem sikerült beolvasni. A Plan Says Run újra megpróbálja.`,
    failed: { title: 'Nem sikerült lekérni a futásaidat', sub: AGAIN },
    ended: {
      title: 'Megszűnt a hozzáférés',
      sub: 'Csatlakozz újra, hogy megkapd az új futásaidat.',
    },
    closed: (device, healthConnect) => ({
      title: 'A Garmin így már nem adja tovább a futásaidat',
      sub:
        device === 'iPhone'
          ? 'Kapcsold be a Garmin Connect appban az Egészség appba való mentést, és a Plan Says Run onnan kapja meg őket.'
          : healthConnect === 'on'
            ? 'A Health Connect csatlakoztatva van: ha a Garmin Connect app megosztja vele a futásaidat, onnan megérkezhetnek. Addig te jelöld őket teljesítettként.'
            : healthConnect === 'off'
              ? 'Csatlakoztasd a Beállításokban a Health Connectet: ha a Garmin Connect app megosztja vele a futásaidat, onnan megérkezhetnek. Addig te jelöld őket teljesítettként.'
              : 'Egyelőre te jelöld teljesítettként a futásaidat.',
    }),
    notice: {
      explain: {
        title: 'Tudd meg, ha megérkezett a futásod',
        body: ({ intervals, health }) => {
          const looks = !health
            ? 'Azokon a napokon, amikor kemény futásod van, a Plan Says Run akkor is keresheti az intervals.icu oldalon, amikor az app be van zárva, naponta legfeljebb kétszer.'
            : !intervals
              ? 'Azokon a napokon, amikor kemény futásod van, a Plan Says Run akkor is keresheti a Health Connectben, amikor az app be van zárva, naponta néhányszor. Ez a telefonodon történik, és közben semmit sem küld sehová.'
              : 'Azokon a napokon, amikor kemény futásod van, a Plan Says Run akkor is keresheti, amikor az app be van zárva: az intervals.icu oldalon naponta legfeljebb kétszer, a Health Connectben naponta néhányszor. A keresés a Health Connectben a telefonodon történik, és közben semmit sem küld sehová.';
          return `${looks} Ha megérkezett, értesítést kapsz, és megadhatod, milyen volt.`;
        },
        next: ({ notifications, background }) => {
          if (notifications && background)
            return 'Az Android ezután két dolgot kérdez: kérsz-e értesítéseket, és olvashatja-e a Plan Says Run a Health Connectet a háttérben. Értesítések nélkül a Plan Says Run csak akkor keresi, amikor megnyitod. A második nélkül a Health Connectben csak akkor keresi, amikor megnyitod.';
          if (notifications)
            return 'A telefonod ezután engedélyt kér tőled. Enélkül a Plan Says Run csak akkor keresi, amikor megnyitod.';
          if (background)
            return 'Az Android ezután megkérdezi, hogy a Plan Says Run olvashatja-e a Health Connectet a háttérben. Enélkül ott csak akkor keresi, amikor megnyitod. Ha később le szeretnéd állítani a keresést, kapcsold ki az értesítéseket az Android beállításaiban.';
          return 'A keresés akkor indul, amikor a „Tovább” gombra koppintasz. Ha le szeretnéd állítani, kapcsold ki az értesítéseket az Android beállításaiban.';
        },
      },
      arrived: 'Megérkezett a futásod',
      on: 'Értesítés futás után',
      ask: 'Értesítés kérése futás után',
      off: {
        title: 'Az értesítések ki vannak kapcsolva',
        sub: 'A Plan Says Run csak akkor keres új futásokat, amikor megnyitod. Koppints ide, és engedélyezd az értesítéseket az Android beállításaiban.',
      },
      looks:
        'Azokon a napokon, amikor kemény futásod van, a Plan Says Run akkor is keresi az intervals.icu oldalon, amikor be van zárva, naponta legfeljebb kétszer.',
    },
    past: {
      offer: (before) => ({
        title: 'Korábbi futásaid hozzáadása',
        sub: `A ${f.date(before, 'shortYear')} előtti futásaid, körök és pulzusgörbe nélkül. Azok akkor érkeznek meg, amikor megnyitsz egy futást.`,
      }),
      reading: 'Korábbi futásaid hozzáadása…',
      looking: 'Futások keresése…',
      stop: 'Leállítás',
      stopped: 'Korábbi futásaid hozzáadásának folytatása',
      progress: (added, oldest) => {
        const runs =
          added === 0 ? 'Eddig nincs hozzáadott futás' : `Eddig ${added} futás hozzáadva`;
        // The date ends with a full stop
        return oldest === undefined
          ? `${runs}.`
          : `${runs}, visszamenőleg eddig: ${f.date(oldest, 'shortYear')}`;
      },
      failed: 'Nem sikerült minden korábbi futásodat hozzáadni',
      tryAgain: 'Koppints ide az újrapróbáláshoz.',
      again:
        'Koppints ide az újrapróbáláshoz. A Plan Says Run a következő megnyitáskor is folytatja.',
      ended: {
        title: 'Megszűnt a hozzáférés',
        sub: 'Csatlakozz újra, hogy a többi korábbi futásod is megérkezzen.',
      },
      done: (added) =>
        added === 0 ? 'Nem találtunk korábbi futást' : `${added} korábbi futás hozzáadva`,
      lookAgain: 'Koppints ide, ha újra keresnéd őket.',
      leftOut: 'Néhány Garmin-tevékenység kimaradt, mert a Garmin már nem adja tovább őket.',
    },
  },
  stopped: 'A futásaid nem jutnak el az órádra. Koppints ide, és megtudod, miért.',
});
