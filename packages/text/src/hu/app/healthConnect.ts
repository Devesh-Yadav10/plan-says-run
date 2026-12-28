import type { HealthConnectPart } from '../../codes.js';
import type { Format } from '../../format.js';
import type { Text } from '../../text.js';

// As Android names them where they are allowed
const PARTS: Record<HealthConnectPart, string> = {
  distance: 'távolság',
  heartRate: 'pulzusszám',
  speed: 'sebesség',
  elevation: 'szintemelkedés',
};

// Health Connect, where Android keeps what running and watch apps save
export const healthConnectText = (f: Format): Text['healthConnect'] => ({
  row: {
    on: 'Be',
    off: 'Ki',
    missing: 'Nincs minden engedélyezve',
    noAnswer: 'Nem válaszolt',
  },
  unavailable: 'Ezen a telefonon nem érhető el',
  install: {
    title: 'A Health Connect telepítése',
    sub: 'Ez a Google alkalmazása, a Play Áruházban találod. Ha telepítetted, gyere vissza ide.',
  },
  update: {
    title: 'A Health Connect frissítése',
    sub: 'A Plan Says Runnak újabb verzióra van szüksége. A Play Áruházban találod.',
  },
  offer: {
    title: 'Befejezett futásaid lekérése',
    sub: 'A futóappodból vagy az órád appjából',
  },
  connecting: 'Csatlakozás…',
  refused:
    'Nem engedélyezted a futásaid beolvasását. Próbáld újra. Ha az Android már nem kérdez rá, előbb nyisd meg a Health Connectet, és engedélyezd ott a Plan Says Runnak az „Edzés” adatait.',
  failed:
    'A Health Connecttel valami nem sikerült. Próbáld újra egy kicsit később. Ha továbbra sem sikerül, zárd be a Plan Says Runt, és nyisd meg újra.',
  open: 'A Health Connect megnyitása',
  noAnswer: {
    title: 'A Health Connect nem válaszolt',
    sub: 'A Plan Says Run a következő megnyitáskor újra megpróbálja.',
  },
  // The date ends with a full stop
  since: (day) => `Futások ettől a naptól: ${f.date(day, 'shortYear')}`,
  missing: (parts) =>
    `Nincs engedélyezve: ${parts.map((part) => PARTS[part]).join(', ')}. Koppints ide, és engedélyezd a Health Connectben.`,
  waiting: (runs) => `${runs} futásnak még hiányzik a távja`,
  note: 'Az új futásaid akkor érkeznek meg, amikor megnyitod a Plan Says Runt, és a hozzájuk tartozó tervezett edzés teljesítettként jelenik meg. Ehhez a futóappodnak vagy az órád appjának meg kell osztania őket a Health Connecttel. Ezt abban az appban kapcsolhatod be. Ha egy futás az intervals.icu oldalról is megérkezik, csak egyszer számít. Ez a funkció kísérleti.',
  notice: {
    looks:
      'Azokon a napokon, amikor kemény futásod van, a Plan Says Run akkor is keresi a Health Connectben, amikor be van zárva, naponta néhányszor. Ez a telefonodon történik, és közben semmit sem küld sehová.',
    allow: {
      title: 'Csak akkor keres, amikor megnyitod',
      sub: 'Koppints ide, hogy a Plan Says Run akkor is keressen a Health Connectben, amikor be van zárva: naponta néhányszor, azokon a napokon, amikor kemény futásod van. Így szólni tud, ha megérkezett a futásod.',
    },
    refused: {
      title: 'Csak akkor keres, amikor megnyitod',
      sub: 'Ha értesítést szeretnél futás után, koppints ide a Health Connect megnyitásához, és kapcsold be ott a Plan Says Runnak ezt: „Hozzáférés az adatokhoz a háttérben”.',
    },
    unavailable: {
      title: 'Csak akkor keres, amikor megnyitod',
      sub: 'A Health Connect ezen a telefonon nem engedi, hogy a Plan Says Run akkor is keressen, amikor be van zárva.',
    },
  },
  past: {
    // The date ends with a full stop
    offer: (since) => ({
      title: 'Korábbi futásaid hozzáadása',
      sub: `Futások e nap előttről: ${f.date(since, 'shortYear')} A 30 napnál régebbiekre az Android ezután rákérdezhet.`,
    }),
    reading: 'Korábbi futásaid hozzáadása…',
    looking: 'Futások keresése…',
    progress: (read, total, oldest) =>
      `${total} futásból ${read} beolvasva${oldest === undefined ? '.' : `, visszamenőleg eddig: ${f.date(oldest, 'shortYear')}`}`,
    failed: {
      title: 'Nem sikerült minden korábbi futásodat hozzáadni',
      sub: 'Koppints ide az újrapróbáláshoz. A Plan Says Run magától is folytatja, ha később megnyitod.',
    },
    done: (read) =>
      read === 0 ? 'Nem találtunk új korábbi futást' : `${read} korábbi futás beolvasva`,
    lookAgain: 'Koppints ide, ha újra keresnéd őket.',
    onlyRecent:
      'A csatlakoztatás előtti 30 napnál régebbi futások nincsenek engedélyezve. Koppints ide az újrapróbáláshoz. Ha az Android nem kérdez rá, előbb nyisd meg a Health Connectet, és kapcsold be ott a Plan Says Runnak ezt: „Hozzáférés korábbi adatokhoz”.',
    onlyMonth:
      'A Health Connect ezen a telefonon csak a csatlakoztatás előtti 30 nap futásait adja át. Koppints ide, ha újra keresnéd őket.',
  },
  history: {
    ask: 'A Plan Says Run beolvassa a Health Connect csatlakoztatása előtti futásaidat, bármelyik app mentette is őket oda, hogy megmutassa az összesítéseidet és a rekordjaidat. A tervedet nem módosítják. Amit beolvas, ezen a telefonon és a telefon titkosított biztonsági mentésében marad. Csak akkor kerül máshová, ha csatlakoztatod a saját szerveredet: akkor arra is. A 30 napnál régebbi futásokra az Android ezután rákérdezhet.',
    reading: 'Futásaid beolvasása a Health Connectből',
    failed:
      'Néhány korábbi futást nem sikerült beolvasni. A Plan Says Run magától újra megpróbálja, ha később megnyitod.',
    noneFound:
      'Nem találtunk korábbi futást a Health Connectben. Ehhez a futóappodnak vagy az órád appjának előbb meg kell osztania őket.',
  },
  ask: {
    title: 'Futásaid lekérése a Health Connectből',
    reads:
      'A Plan Says Run beolvassa onnan a futásaidat és a többi edzésedet, a távval, a tempóval, a pulzussal és a szintemelkedéssel együtt. A futás útvonalát soha nem olvassa be, és semmit sem ír a Health Connectbe.',
    next: 'Az Android ezután megkérdezi, mit engedélyezel. A futásaidhoz az „Edzés” kell. Ahhoz, hogy a tervezett edzéseid teljesítettként jelenjenek meg, a „Távolság” is kell. A többit kihagyhatod.',
  },
  disconnect: {
    action: 'Kapcsolat bontása',
    title: 'Bontod a kapcsolatot a Health Connecttel?',
    note: 'Onnan nem érkezik több új futás. Az ide már megérkezett futásaid megmaradnak. Ha később újra csatlakoztatod, az aznapi és a későbbi futásaid érkeznek meg.',
  },
  welcome: {
    offer:
      'A befejezett futásaid visszaérkezhetnek a Health Connectből, és az edzésük teljesítettként jelenik meg. Ez a funkció kísérleti.',
    connect: 'Csatlakoztatás',
    connectSpoken: 'Csatlakoztatás: Health Connect',
    connected: 'A Health Connect csatlakoztatva van. A befejezett futásaid onnan érkeznek vissza.',
    refused:
      'Nem engedélyezted a futásaid beolvasását. Később a Beállításokban is engedélyezheted.',
  },
  // Android's own permission screens link to this page. health_privacy.xml of the Android app has a copy
  privacy: {
    title: 'A Health Connectből olvasott adataid',
    read: 'A Plan Says Run beolvassa a futásaidat és a többi edzésedet a Health Connectből, a távval, a sebességgel, a pulzussal és a szintemelkedéssel együtt. Ezek alapján jelöli késznek a tervezett futásaidat, és mutatja az edzéseidet.',
    optional:
      'A korábbi futásaidat csak akkor olvassa be, és bezárva csak akkor keres új futásokat, ha ezt külön kéred.',
    notRead: 'A futás útvonalát soha nem olvassa be, és semmit sem ír a Health Connectbe.',
    kept: 'Amit beolvas, ezen a telefonon és a telefon titkosított biztonsági mentésében marad. Csak akkor kerül máshová, ha csatlakoztatod a saját szerveredet: akkor arra is.',
    never: 'Soha nem használjuk hirdetésekhez, és soha nem adjuk el.',
    link: 'A teljes adatvédelmi oldal elolvasása',
  },
});
