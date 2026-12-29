import { typedDistance as typedDistanceIn } from '../../answers.js';
import type { Format } from '../../format.js';
import { pluralIn } from '../../plural.js';
import type { Text } from '../../text.js';

const plural = pluralIn('de');

// Going on here from a plan made in Runna. Its name says only where the data comes from
export function takeoverText(f: Format): Text['takeover'] {
  const typedDistance = typedDistanceIn(f, 1);
  const runs = (n: number) => plural(n, { one: `${n} Lauf`, other: `${n} Läufe` });
  const activities = (n: number) =>
    plural(n, { one: `${n} andere Aktivität`, other: `${n} andere Aktivitäten` });
  return {
    row: {
      title: 'Kommst du von Runna?',
      sub: 'Bring deine Läufe mit und mach hier mit deinem Plan weiter.',
    },
    dataRow: 'Daten aus Runna übernehmen',

    eyebrow: 'Umzug von Runna',
    import: {
      title: 'Nimm dein Training mit',
      why: 'Du machst in der Woche weiter, in der du gerade bist, mit allem, was du bisher gelaufen bist.',
      steps: [
        'Tippe in der Runna-App auf dein Profilbild, scrolle nach unten und wähle „Download your data“.',
        'Runna schickt dir eine E-Mail mit einem Link. Das kann ein paar Stunden dauern. Speichere die ZIP-Datei auf diesem Gerät.',
        'Wähle die ZIP-Datei hier aus. Du musst sie nicht entpacken.',
      ],
      privacy: (goes) =>
        goes === 'nowhere'
          ? 'Die Datei wird auf diesem Gerät gelesen und nirgendwohin gesendet.'
          : 'Die Datei wird auf diesem Gerät gelesen. Was du übernimmst, kommt auch auf deinen eigenen Server.',
      choose: 'ZIP-Datei wählen',
      again: 'Wähle die ZIP-Datei noch einmal aus. Deine Angaben sind noch da.',
      reading: 'Wird gelesen …',
      progress: (done, of) => `${done} von ${of} gelesen …`,
      problem: {
        notRunna:
          'Das ist kein Export von Runna. Wähle die ZIP-Datei aus der E-Mail von Runna, so wie sie ist, und keine Datei daraus.',
        damaged: 'Diese ZIP-Datei ist beschädigt. Lade sie noch einmal aus der E-Mail von Runna.',
        tooLarge: 'Diese Datei ist zu groß, um sie hier zu lesen.',
        unsupported:
          'Diese ZIP-Datei lässt sich hier nicht öffnen. Aktualisiere dein Telefon oder deinen Browser und wähle sie dann noch einmal aus.',
        failed:
          'Die Datei ließ sich nicht lesen. Lade sie noch einmal aus der E-Mail von Runna und wähle sie dann erneut aus.',
        noRoom:
          'Für deine Läufe ist nicht genug Platz, deshalb wurde nichts hinzugefügt. Gib etwas Speicherplatz frei und versuche es dann noch einmal.',
        notSaved:
          'Es ließ sich nicht alles speichern. Gib etwas Speicherplatz frei und versuche es dann noch einmal. Was schon da ist, kommt nicht doppelt hinzu.',
      },
    },

    review: {
      noPlanTitle: 'Was hinzukommt',
      goesOn: (week, weeks, race) =>
        `Du machst in Woche ${week} von ${weeks} weiter, bis zu deinem Wettkampf am ${f.date(race, 'dayMonth')}.`,
      noPlanWhy: {
        over: 'Dein Plan bei Runna ist vorbei, es gibt also nichts weiterzuführen. Deine Läufe kannst du trotzdem übernehmen.',
        ahead:
          'Dein Plan bei Runna hat noch nicht angefangen. Übernimm deine Läufe und richte den Plan dann hier mit deinen Angaben von dort ein.',
        none: 'Dein Plan in Runna führt zu keinem Wettkampf. Deine Läufe kannst du trotzdem übernehmen.',
      },
      bringsIn: 'Was hinzukommt',
      workouts: (n) =>
        plural(n, {
          one: `${n} erledigte Einheit aus diesem Plan`,
          other: `${n} erledigte Einheiten aus diesem Plan`,
        }),
      runs: (n, since) => `${runs(n)} seit dem ${f.date(since, 'dayMonthYear')}`,
      activities,
      alreadyHere: (n) =>
        plural(n, { one: `${n} Lauf ist schon hier`, other: `${n} Läufe sind schon hier` }),
      nothing: 'Keine Läufe',
      staysOut: 'Was wegbleibt',
      left: {
        strava: (n) =>
          plural(n, {
            one: `${n} Aktivität, die von Strava kam`,
            other: `${n} Aktivitäten, die von Strava kamen`,
          }),
        unreadable: (n) =>
          plural(n, {
            one: `${n} Aktivität, die sich nicht lesen ließ`,
            other: `${n} Aktivitäten, die sich nicht lesen ließen`,
          }),
        tracks: (n) =>
          plural(n, {
            one: `Der Verlauf von Tempo und Puls bei ${n} Lauf, der sich nicht lesen ließ`,
            other: `Der Verlauf von Tempo und Puls bei ${n} Läufen, der sich nicht lesen ließ`,
          }),
        textNotUnderstood: (n) =>
          plural(n, {
            one: `Die Schritte von ${n} Einheit, die sich nicht lesen ließen`,
            other: `Die Schritte von ${n} Einheiten, die sich nicht lesen ließen`,
          }),
      },
      toAnswer: 'Noch offen',
      comingWeeks: 'Die nächsten Wochen',
      startsFrom: (km, unit) => `Weiter ab ${typedDistance(km, unit)} pro Woche`,
      fromRuns: 'Nach deinen Läufen der letzten Wochen',
      fromYou: 'Deine eigene Angabe',
      easeBack: {
        title: 'Sanft wieder einsteigen',
        sub: 'Du fängst mit kürzeren und lockereren Läufen an.',
      },
      source: {
        file: 'Aus Runna',
        suggestion: 'Unsere Empfehlung',
        planHere: 'Aus deinem Plan hier',
      },

      replace: 'Meinen Plan ersetzen',
      update: 'Meinen Plan aktualisieren',
      onlyRuns: 'Nur meine Läufe hinzufügen',
      setUp: 'Läufe hinzufügen und Plan einrichten',
      saving: 'Läufe werden hinzugefügt …',
      savingProgress: (done, of) => `${done} von ${of} Läufen hinzugefügt …`,
    },

    distance: {
      title: 'Wie viel läufst du pro Woche?',
      why: 'Der Plan macht mit diesem Umfang weiter und baut darauf auf.',
      field: { km: 'Umfang pro Woche, km', mi: 'Umfang pro Woche, Meilen' },
      useRuns: 'Nach meinen Läufen richten',
    },

    results: { label: 'Deine Ergebnisse', other: 'Anderes Ergebnis' },

    replaceSheet: {
      replaceTitle: 'Deinen Plan ersetzen?',
      updateTitle: 'Deinen Plan aktualisieren?',
      removeTitle: 'Deinen nächsten Plan entfernen?',
      toPastPlans:
        'Er kommt mit allem, was du gemacht hast, zu den früheren Plänen. Dort kannst du ihn ansehen, aber nicht mehr weiterführen.',
      linedUp:
        'Der Plan, den du als nächsten vorgemerkt hast, wird entfernt. Du kannst ihn später neu einrichten.',
      plan: 'Dein Plan hier',
      next: 'Dein nächster Plan',
    },

    brought: {
      runs: (n) =>
        plural(n, {
          one: `${n} Lauf aus Runna ist hinzugekommen.`,
          other: `${n} Läufe aus Runna sind hinzugekommen.`,
        }),
      runsAndMore: (n, more) => `Aus Runna hinzugekommen: ${runs(n)} und ${activities(more)}.`,
      nothingNew: 'Alles aus der Runna-Datei war schon hier.',
      withoutTracks: (n) =>
        plural(n, {
          one: `Für den Verlauf von Tempo und Puls von ${n} älteren Lauf war kein Platz mehr.`,
          other: `Für den Verlauf von Tempo und Puls von ${n} älteren Läufen war kein Platz mehr.`,
        }),
    },
  };
}
