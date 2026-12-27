/// <reference types="node" />
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { git } from './git.ts';

// commits is undefined without git
export type VersionText = (version: string, commits: number | undefined) => string;

const app = join(dirname(fileURLToPath(import.meta.url)), '..');

// Writes the product's version and the number of commits, in the words of one phone's project
export function writeVersion(file: string, text: VersionText): void {
  const { version } = JSON.parse(readFileSync(join(app, '../../package.json'), 'utf8')) as {
    version: string;
  };
  const commits = git(app, 'rev-list', '--count', 'HEAD');
  writeFileSync(
    join(app, file),
    text(version, commits === undefined ? undefined : Number(commits)),
  );
}
