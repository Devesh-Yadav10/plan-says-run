import { typedDistance as typedDistanceIn } from '../../answers.js';
import type { Format } from '../../format.js';
import type { Text } from '../../text.js';
import { capitalArticle, onDay } from '../grammar.js';

// Going on here from a plan made in Runna. Its name says only where the data comes from
export function takeoverText(f: Format): Text['takeover'] {
  const typedDistance = typedDistanceIn(f, 1);
  return {
    row: {
      title: 'A Runnából jössz?',
      sub: 'Hozd át a futásaidat, és itt folytasd a tervedet.',
    },
    dataRow: 'Adatok áthozása a Runnából',

    eyebrow: 'Áthozás a Runnából',
    import: {
      title: 'Hozd magaddal az edzéseidet',
      why: 'Ott folytatod, ahol most tartasz, és minden eddigi futásod megmarad.',
      steps: [
        'A Runna appban koppints a profilképedre, görgess le, és válaszd ezt: „Download your data”.',
        'A Runna küld egy e-mailt egy linkkel. Ez néhány órába is telhet. Mentsd a zipet erre az eszközre.',
        'Válaszd ki itt a zipet. Nem kell kicsomagolnod.',
      ],
      privacy: (goes) =>
        goes === 'nowhere'
          ? 'A fájlt ezen az eszközön olvassuk be, és nem küldjük sehova.'
          : 'A fájlt ezen az eszközön olvassuk be. Amit áthozol, az a saját szerveredre is felkerül.',
      choose: 'Zip kiválasztása',
      again: 'Válaszd ki újra a zipet. Az eddigi válaszaid megvannak.',
      reading: 'Beolvasás…',
      progress: (done, of) => `Beolvasás: ${done}/${of}…`,
      problem: {
        notRunna:
          'Ez nem a Runna exportja. Azt a zipet válaszd, amelyet a Runna e-mailjéből töltöttél le, ne egy fájlt belőle.',
        damaged: 'Ez a zip sérült. Töltsd le újra a Runna e-mailjéből.',
        tooLarge: 'Ez a fájl túl nagy ahhoz, hogy itt be lehessen olvasni.',
        unsupported:
          'Ezt a zipet itt nem lehet megnyitni. Frissítsd a telefonodat vagy a böngésződet, aztán válaszd ki újra.',
        failed:
          'Nem sikerült beolvasni a fájlt. Töltsd le újra a Runna e-mailjéből, aztán válaszd ki újra.',
        noRoom:
          'Nincs elég hely a futásaidnak, ezért semmit nem adtunk hozzá. Szabadíts fel egy kis helyet, aztán próbáld újra.',
        notSaved:
          'Nem sikerült mindent elmenteni. Szabadíts fel egy kis helyet, aztán próbáld újra. Ami már bekerült, az nem kerül be még egyszer.',
      },
    },

    review: {
      noPlanTitle: 'Ami bekerül',
      goesOn: (week, weeks, race) =>
        `${capitalArticle(weeks)} ${weeks} hetes terv ${week}. hetében folytatod, a versenyed ${onDay(f.date(race, 'short'))} lesz.`,
      noPlanWhy: {
        over: 'A Runnában véget ért a terved, így nincs mit folytatni. A futásaidat így is áthozhatod.',
        ahead:
          'A terved a Runnában még nem kezdődött el. Hozd át a futásaidat, aztán állítsd be itt a tervet az ottani válaszaiddal.',
        none: 'A Runnában lévő terved nem versenyre készül. A futásaidat így is áthozhatod.',
      },
      bringsIn: 'Ami bekerül',
      workouts: (n) => `${n} teljesített edzés ebből a tervből`,
      runs: (n, since) => `${n} futás, az első: ${f.date(since, 'dayMonthYear')}`,
      activities: (n) => `${n} egyéb tevékenység`,
      alreadyHere: (n) => `${n} futás már itt van`,
      nothing: 'Nincs futás',
      staysOut: 'Ami kimarad',
      left: {
        strava: (n) => `${n} tevékenység, amely a Stravából jött`,
        unreadable: (n) => `${n} tevékenység, amelyet nem sikerült beolvasni`,
        tracks: (n) => `${n} futás tempó- és pulzusgörbéje, amelyet nem sikerült beolvasni`,
        textNotUnderstood: (n) => `${n} edzés lépései, amelyeket nem sikerült beolvasni`,
      },
      toAnswer: 'Erre még válaszolj',
      comingWeeks: 'A következő hetek',
      startsFrom: (km, unit) => `Innen folytatódik: heti ${typedDistance(km, unit)}`,
      fromRuns: 'Az elmúlt hetek futásai alapján',
      fromYou: 'A saját válaszod',
      easeBack: {
        title: 'Fokozatos visszatérés',
        sub: 'Rövidebb és könnyebb futásokkal kezdesz.',
      },
      source: {
        file: 'A Runnából',
        suggestion: 'A mi ajánlásunk',
        planHere: 'Az itteni tervedből',
      },

      replace: 'Tervem lecserélése',
      update: 'Tervem frissítése',
      onlyRuns: 'Csak a futásaim hozzáadása',
      setUp: 'Futások hozzáadása és új terv',
      saving: 'Futások hozzáadása…',
      savingProgress: (done, of) => `Futások hozzáadása: ${done}/${of}…`,
    },

    distance: {
      title: 'Mennyit futsz egy héten?',
      why: 'A terv erről a távról folytatódik, és innen épül tovább.',
      field: { km: 'Heti táv, km', mi: 'Heti táv, mérföld' },
      useRuns: 'Inkább a futásaim alapján',
    },

    results: { label: 'Az eredményeid', other: 'Másik eredmény' },

    replaceSheet: {
      replaceTitle: 'Lecseréled a tervedet?',
      updateTitle: 'Frissíted a tervedet?',
      removeTitle: 'Törlöd a következő tervedet?',
      toPastPlans:
        'Átkerül a korábbi tervek közé, mindennel együtt, amit teljesítettél. Ott megnézheted, de folytatni már nem tudod.',
      linedUp: 'A beállított következő terved törlődik. Később újra beállíthatod.',
      plan: 'Az itteni terved',
      next: 'A következő terved',
    },

    brought: {
      runs: (n) => `${n} futás került be a Runnából.`,
      runsAndMore: (n, activities) =>
        `${n} futás és ${activities} egyéb tevékenység került be a Runnából.`,
      nothingNew: 'A Runna-fájlban nem volt semmi, ami ne lett volna már itt.',
      withoutTracks: (n) => `${n} régebbi futás tempó- és pulzusgörbéjének már nem jutott hely.`,
    },
  };
}
