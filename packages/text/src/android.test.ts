import { entriesOf } from './entries.js';
import { EXAMPLES } from './examples.js';
import { namesIPhone } from './iPhoneWords.test-helpers.js';
import { LANGUAGES, textFor } from './text.js';

type Known = keyof typeof LANGUAGES;
const languages = Object.keys(LANGUAGES) as Known[];

// The entries that no page on Android shows, or that are right there. One ending in a dot is a group
const LISTED: readonly [why: string, ...string[]][] = [
  ['the Apple Watch and Apple Health', 'watch.', 'health.'],
  [
    'the calendar on an iPhone, and what only iOS says about one',
    'calendar.purpose',
    'calendar.off.iPhone',
    'calendar.denied.iPhone',
    'calendar.restricted',
    'calendar.noAccount',
    'calendar.removeFailed.denied.iPhone',
    'calendar.removeFailed.restricted',
  ],
  ["the iPhone's welcome", 'welcome.how.', 'welcome.without.'],
  ["the iPhone's group in Settings", 'settings.group.watchAndHealth'],
  ['what was read from Health on this phone', 'progress.since', 'settings.zones.maxHr.fromAge'],
  [
    'a delete on an iPhone, or one that left something on the Apple Watch',
    'data.remove.from.iPhone',
    'data.remove.keptWhat.iPhone',
    'data.remove.fromWatch',
    'data.notice.deleted',
  ],
  ['the demo, which is in a browser', 'demo.group.needsPhone'],
  ['a treadmill run on the Apple Watch', 'live.lost', 'live.finish'],
  ['where an iPhone gets openGym', 'openGym.install.iPhone'],
];

const isListed = (entry: string, listed: string) =>
  listed.endsWith('.') ? entry.startsWith(listed) : entry === listed;

// The examples as the Android app would ask for them
const onAndroid = (example: unknown): unknown => {
  if (example === 'iPhone') return 'android';
  if (Array.isArray(example)) return example.map(onAndroid);
  if (typeof example !== 'object' || example === null) return example;
  return Object.fromEntries(Object.entries(example).map(([key, v]) => [key, onAndroid(v)]));
};

const found = (language: Known): [entry: string, line: string][] =>
  [...entriesOf(textFor(language), onAndroid(EXAMPLES))].flatMap(([entry, lines]) =>
    lines
      .filter((line) => namesIPhone(language, line))
      .map((line): [string, string] => [entry, line]),
  );
const listed = LISTED.flatMap(([, ...entries]) => entries);

it.each(languages)('names nothing of an iPhone on Android, unless it is listed: %s', (language) => {
  expect(found(language).filter(([entry]) => !listed.some((l) => isListed(entry, l)))).toEqual([]);
});

it('lists no entry that names nothing of an iPhone', () => {
  const entries = languages.flatMap(found).map(([entry]) => entry);
  expect(listed.filter((l) => !entries.some((entry) => isListed(entry, l)))).toEqual([]);
});
