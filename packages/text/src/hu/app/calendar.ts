import type { Text } from '../../text.js';

// The way iOS names it
const CALENDAR_ACCESS = 'iOS Beállítások › Appok › Plan Says Run › Naptárak';

export const CALENDAR: Text['calendar'] = {
  purpose:
    'A Plan Says Run a saját naptárába írja az edzéseidet, és naprakészen tartja őket. Ehhez teljes hozzáférés kell, mert az iOS enélkül nem engedi, hogy egy app módosítsa a saját bejegyzéseit.',
  row: {
    on: 'Be',
    off: 'Ki',
    notUpdated: 'Most nem frissül',
    notRemoved: 'Nem sikerült törölni az edzéseket',
    notSaved: 'Nem sikerült menteni a választásodat',
  },
  switch: 'Edzések a naptárban',
  off: {
    iPhone:
      'A Plan Says Run saját naptárat hoz létre az edzéseidnek, a többi naptáradhoz nem nyúl. A naptár egy naptárfiókba kerül, például az iCloudba, és a befejezett futásaid is benne lesznek, idővel és távval.',
    android:
      'A Plan Says Run saját naptárat hoz létre az edzéseidnek, a többi naptáradhoz nem nyúl. Az új naptár ezen a telefonon marad: azokban a naptárappokban látod, amelyek a telefonon tárolt naptárakat is megjelenítik, a többi eszközödön viszont nem. A befejezett futásaid is benne lesznek, idővel és távval.',
  },
  orServerLink: {
    iPhone:
      'Ezt vagy a szervered naptárlinkjét használd, ne mindkettőt, különben minden edzést kétszer látsz.',
    android:
      'A többi eszközödön a szervered naptárlinkjét használd. Ezen a telefonon csak az egyik naptárat jelenítsd meg, különben minden edzést kétszer látsz.',
  },
  on: {
    iPhone:
      'A Plan Says Run a saját naptárában tartja naprakészen az edzéseidet. Ha kikapcsolod, törli őket, és a naptárat is, ha nincs benne saját eseményed.',
    android:
      'A Plan Says Run ezen a telefonon, a saját naptárában tartja naprakészen az edzéseidet. Ha kikapcsolod, törli őket, és a naptárat is, ha nincs benne saját eseményed. Kapcsold ki, mielőtt eltávolítod az appot, különben a naptár a telefonon marad.',
  },
  denied: {
    iPhone: `A Plan Says Run teljes hozzáférés nélkül nem tudja frissíteni a naptárat. Itt engedélyezheted: ${CALENDAR_ACCESS}.`,
    android:
      'A Plan Says Run hozzáférés nélkül nem tudja frissíteni a naptárat. Add meg az appnak a „Naptár” engedélyt az Android beállításaiban.',
  },
  restricted:
    'A Plan Says Run nem tudja frissíteni a naptárat, mert ezen az iPhone-on le van tiltva a naptárak elérése. Ezt a Képernyőidő vagy az iPhone kezelője is beállíthatta.',
  noAccount:
    'Ezen az iPhone-on egyik fiókban sem lehet új naptárat létrehozni. Nézd meg az iOS Beállításokban, hogy be van-e kapcsolva az iCloud-naptár.',
  failed:
    'Nem sikerült frissíteni a naptárat. A Plan Says Run a következő megnyitáskor újra megpróbálja.',
  unreadable: {
    plan: 'A mentett tervedet nem sikerült beolvasni, ezért a naptár most nem frissül. Ha új tervet indítasz, újra frissülni fog.',
    startTimes:
      'A mentett kezdési időket nem sikerült beolvasni, ezért a naptár most nem frissül. Ha a tervedben újra beállítod őket, ismét frissülni fog.',
    records:
      'Néhány mentett edzésadatodat nem sikerült beolvasni, ezért a naptár most nem frissül. Zárd be a Plan Says Runt, és nyisd meg újra. Ha ez nem segít, egy exportált fájl visszaállítása még segíthet.',
  },
  gone: 'A Plan Says Run nem találja a naptárát, ezért az edzéseid most nem frissülnek benne. Ha törölted, és újra szeretnéd, kapcsold ki ezt, majd újra be.',
  notUpdated: 'A naptár most nem frissül. Koppints ide, és megtudod, miért.',
  removeFailed: {
    denied: {
      iPhone: `Nem sikerült törölni az edzéseidet a naptárból. A Plan Says Run újra megpróbálja. Ellenőrizd, hogy van-e teljes hozzáférése: ${CALENDAR_ACCESS}.`,
      android:
        'Nem sikerült törölni az edzéseidet a naptárból. A Plan Says Run újra megpróbálja. Nézd meg az Android beállításaiban, hogy az app megkapta-e a „Naptár” engedélyt.',
    },
    restricted:
      'Nem sikerült törölni az edzéseidet a naptárból, mert ezen az iPhone-on le van tiltva a naptárak elérése. Ezt a Képernyőidő vagy az iPhone kezelője is beállíthatta. A Plan Says Run újra megpróbálja.',
    failed:
      'Nem sikerült törölni az edzéseidet a naptárból. A Plan Says Run a következő megnyitáskor újra megpróbálja.',
  },
  notKept: {
    on: 'Nem sikerült menteni a választásodat, ezért ez kikapcsolva marad. Próbáld meg később újra bekapcsolni.',
    off: 'Nem sikerült menteni a választásodat. Lehet, hogy a naptár visszakerül, amikor újra megnyitod a Plan Says Runt. Ha így lesz, kapcsold ki újra.',
  },
};
