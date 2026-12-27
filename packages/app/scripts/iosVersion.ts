/// <reference types="node" />
// Writes the version and build number of the iPhone app. Runs with Node 24 in npm run ios:sync
import { pathToFileURL } from 'node:url';
import { writeVersion } from './versionFile.ts';

export function iosVersionConfig(version: string, commits: number | undefined): string {
  // Apple allows no label in the version
  return `MARKETING_VERSION = ${version}\nCURRENT_PROJECT_VERSION = ${commits ?? 1}\n`;
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  writeVersion('ios/App/Version.local.xcconfig', iosVersionConfig);
}
