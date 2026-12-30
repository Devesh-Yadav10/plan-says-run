// @vitest-environment node
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { OFFERED, textFor } from '@plansays/text';
import { expect, it } from 'vitest';
import { FORMATS } from '../src/lib/nativeLanguage';

const ios = fileURLToPath(new URL('../ios/App/', import.meta.url));
const read = (path: string) => readFileSync(ios + path, 'utf8');
const infoPlist = read('App/Info.plist');
const project = read('App.xcodeproj/project.pbxproj');

it.each(OFFERED)('asks for access in the words of the text package: %s', (language) => {
  const path = `App/${language}.lproj/InfoPlist.strings`;
  expect(existsSync(ios + path)).toBe(true);
  const texts = [...read(path).matchAll(/^(\w+) = "(.*)";$/gm)].map(([, key, text]) => [key, text]);
  expect(texts).toEqual([
    ['NSCalendarsFullAccessUsageDescription', textFor(language).calendar.purpose],
    ['NSHealthShareUsageDescription', textFor(language).health.purpose],
    ['NSHealthUpdateUsageDescription', textFor(language).health.writePurpose],
  ]);
});

it('has no other permission text, and falls back to English', () => {
  const texts = infoPlist.matchAll(/<key>(\w+UsageDescription)<\/key>\s*<string>(.*)<\/string>/g);
  expect([...texts].map(([, key, text]) => [key, text])).toEqual([
    ['NSCalendarsFullAccessUsageDescription', textFor('en').calendar.purpose],
    ['NSHealthShareUsageDescription', textFor('en').health.purpose],
    ['NSHealthUpdateUsageDescription', textFor('en').health.writePurpose],
  ]);
  expect(infoPlist).toMatch(/<key>CFBundleDevelopmentRegion<\/key>\s*<string>en<\/string>/);
});

it('lists every language in the Xcode project, and puts the texts in the app', () => {
  const regions = /knownRegions = \(([^)]*)\)/.exec(project)?.[1]?.match(/\w+/g);
  expect(regions?.filter((region) => region !== 'Base').sort()).toEqual([...OFFERED].sort());
  // The file of each language, by its id in the project
  const files = [
    ...project.matchAll(/(\w+) \/\* .* \*\/ = {.*path = (\w+)\.lproj\/InfoPlist\.strings;/g),
  ];
  const inApp = /InfoPlist\.strings \*\/ = {\s*isa = PBXVariantGroup;\s*children = \(([^)]*)\)/
    .exec(project)?.[1]
    ?.match(/\w+(?= \/\*)/g)
    ?.map((id) => files.find(([, file]) => file === id)?.[2]);
  expect(inApp?.sort()).toEqual([...OFFERED].sort());
  expect(project).toContain('/* InfoPlist.strings in Resources */,');
});

it('has the English notification in iOS until the app has handed over its words', () => {
  const swift = readFileSync(
    `${ios}../../../capacitor-watch/ios/Sources/PlansaysCapacitorWatch/LanguageStore.swift`,
    'utf8',
  );
  const { title, body } = textFor('en').health.notification.missedRuns;
  expect(swift).toContain(`title: "${title}"`);
  expect(swift).toContain(`body: "${body('{time}', '{day}')}"`);
  const { dayFormat, timeFormat } = FORMATS.en;
  expect(swift).toContain(`dayFormat: "${dayFormat}", timeFormat: "${timeFormat}"`);
});

interface Catalog {
  sourceLanguage: string;
  strings: Record<
    string,
    { localizations?: Record<string, { stringUnit: { state: string; value: string } }> }
  >;
}
const catalog = (name: string) => JSON.parse(read(`WatchApp/${name}.xcstrings`)) as Catalog;

it.each(['Localizable', 'InfoPlist'])(
  'has every text of the watch app in every language: %s',
  (name) => {
    const { sourceLanguage, strings } = catalog(name);
    expect(sourceLanguage).toBe('en');
    expect(Object.keys(strings)).not.toHaveLength(0);
    for (const [key, { localizations = {} }] of Object.entries(strings)) {
      expect([key, Object.keys(localizations).sort()]).toEqual([key, [...OFFERED].sort()]);
      const units = Object.values(localizations).map(({ stringUnit }) => stringUnit);
      expect(units.filter(({ state, value }) => state !== 'translated' || value === '')).toEqual(
        [],
      );
      // The same places for numbers and names in every language
      const places = units.map(({ value }) => (value.match(/%(\d\$)?@/g) ?? []).sort().join());
      expect([key, new Set(places).size]).toEqual([key, 1]);
    }
  },
);

it.each(OFFERED)(
  'asks for Health on the watch in the same words as on the phone: %s',
  (language) => {
    const { strings } = catalog('InfoPlist');
    expect(
      strings.NSHealthUpdateUsageDescription?.localizations?.[language]?.stringUnit.value,
    ).toBe(textFor(language).health.writePurpose);
  },
);

it('names steps and efforts on the watch as in the app', () => {
  const { strings } = catalog('Localizable');
  for (const language of OFFERED) {
    const said = (key: string) => strings[key]?.localizations?.[language]?.stringUnit.value;
    const t = textFor(language);
    expect([1, 2, 3, 4, 5].map((effort) => said(`effort.${effort}`))).toEqual(
      ([1, 2, 3, 4, 5] as const).map((effort) => t.effortName[effort]),
    );
    expect(['warmup', 'cooldown', 'walk', 'recover'].map(said)).toEqual(
      (['warmup', 'cooldown', 'walk', 'recover'] as const).map((step) => t.watchStep({ step })),
    );
  }
});

it('has the colours of the effort scale on the watch', () => {
  const tokens = readFileSync(new URL('../src/styles/tokens.css', import.meta.url), 'utf8');
  const colour = (name: string) => new RegExp(`--${name}: #(\\w{6});`).exec(tokens)?.[1];
  const names = ['fill-1', 'fill-2', 'fill-3', 'fill-4', 'fill-5', 'on-fill'];
  const watch = [...read('WatchApp/Look.swift').matchAll(/0x(\w{6})/g)].map(([, hex]) =>
    hex?.toLowerCase(),
  );
  expect(watch.slice(0, 6)).toEqual(names.map(colour));
});
