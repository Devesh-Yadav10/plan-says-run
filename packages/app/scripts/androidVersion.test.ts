import { readFileSync } from 'node:fs';
import { androidVersionProperties } from './androidVersion';

it.each([
  ['the number of commits', 300, 300],
  ['code 1 without git', undefined, 1],
])('gives the Android app the product version and %s', (_, commits, code) => {
  expect(androidVersionProperties('1.1.0', commits)).toBe(
    `versionName=1.1.0\nversionCode=${code}\n`,
  );
});

it('has a version to fall back on, before the file that android:sync writes', () => {
  // Vitest runs in packages/app
  const gradle = readFileSync('android/app/build.gradle', 'utf8');
  expect(gradle).toContain("rootProject.file('version.properties')");
  expect(gradle).toContain("getProperty('versionCode', '1')");
  expect(gradle).toContain("getProperty('versionName', '0.0.0')");
});
