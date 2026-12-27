/// <reference types="node" />
// Writes the version and build number of the Android app. Runs with Node 24 in npm run android:sync
import { pathToFileURL } from 'node:url';
import { writeVersion } from './versionFile.ts';

export function androidVersionProperties(version: string, commits: number | undefined): string {
  return `versionName=${version}\nversionCode=${commits ?? 1}\n`;
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  writeVersion('android/version.properties', androidVersionProperties);
}
