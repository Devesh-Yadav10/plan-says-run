import type { LANGUAGES } from './text.js';

type Known = keyof typeof LANGUAGES;

// What only an iPhone has, also with an ending ("iPhone-on", "Kulcskarikában"). Last, the Workout app
const IPHONE_ONLY =
  /iPhone|iPad|\biOS\b|Apple|iCloud|\bHealth(?!y| Connect)|Egészség|Keychain|Schlüsselbund|[Kk]ulcskarik[aá]|[Ss]hare sheet|Teilen-Menü|[Mm]egosztási men|App Store|Screen Time|Bildschirmzeit|[Kk]épernyőid[őe]|Workout app|Trainings-App|App „Training“|Edzés app/;
// The Apple Watch by its short name. "Watch" alone is the title of a group for other watches
const WATCH: Record<Known, RegExp> = {
  en: /^(?!Watch$).*\bWatch\b/s,
  de: /\bWatch\b/,
  hu: /\bWatch/,
};

// Whether a text names something that only an iPhone has
export const namesIPhone = (language: Known, text: string): boolean =>
  IPHONE_ONLY.test(text) || WATCH[language].test(text);
