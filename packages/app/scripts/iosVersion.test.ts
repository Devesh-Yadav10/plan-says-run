import { readFileSync } from 'node:fs';
import { iosVersionConfig } from './iosVersion';

it.each([
  ['the number of commits', 231, 231],
  ['build 1 without git', undefined, 1],
])('gives the iPhone app the product version and %s', (_, commits, build) => {
  expect(iosVersionConfig('1.0.0', commits)).toBe(
    `MARKETING_VERSION = 1.0.0\nCURRENT_PROJECT_VERSION = ${build}\n`,
  );
});

it('leaves the version of the app and the watch app to the xcconfig files', () => {
  // Vitest runs in packages/app. A value in the project file would win over them
  const project = readFileSync('ios/App/App.xcodeproj/project.pbxproj', 'utf8');
  // Debug and Release of the three test targets and the seeder
  expect(project.match(/MARKETING_VERSION =/g)).toHaveLength(8);
  expect(project.match(/CURRENT_PROJECT_VERSION =/g)).toHaveLength(8);
});

it('has a version to fall back on, before the file that ios:sync writes', () => {
  // The last value counts
  expect(readFileSync('ios/App/Signing.xcconfig', 'utf8')).toContain(
    'MARKETING_VERSION = 0.0.0\nCURRENT_PROJECT_VERSION = 1\n#include? "Version.local.xcconfig"\n',
  );
});

it('gives the watch app the id of the app with an ending, also with an id of your own', () => {
  const project = readFileSync('ios/App/App.xcodeproj/project.pbxproj', 'utf8');
  // Debug and Release
  expect(
    project.match(/PRODUCT_BUNDLE_IDENTIFIER = "\$\(inherited\)\.watchkitapp";/g),
  ).toHaveLength(2);
  expect(readFileSync('ios/App/WatchApp/Info.plist', 'utf8')).toMatch(
    /<key>WKCompanionAppBundleIdentifier<\/key>\s*<string>\$\(PRODUCT_BUNDLE_IDENTIFIER:base\)<\/string>/,
  );
});

it('gives the complication the id of the watch app with an ending', () => {
  const project = readFileSync('ios/App/App.xcodeproj/project.pbxproj', 'utf8');
  // Debug and Release. Apple refuses an id that ends in .complication
  expect(
    project.match(/PRODUCT_BUNDLE_IDENTIFIER = "\$\(inherited\)\.watchkitapp\.widget";/g),
  ).toHaveLength(2);
});
