/// <reference types="node" />
// Decides whether a signed Android app has to be built, signs and checks the APK and puts it on the
// GitHub release. Never replaces a finished APK that is there. How it is set up: docs/RELEASING.md
// CI runs it without npm ci, so it imports nothing that has to be installed.
// Runs with Node 24: node packages/app/scripts/androidRelease.ts plan | sign <unsigned> <apk> | check <apk> | upload <apk>
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  appendFileSync,
  copyFileSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { compareVersions, isAncestor, root, run } from './release.ts';

export type Asset = { name: string; state: string };

// Undefined when it is not there. Without branches it has no rule of its own
export type Environment = { branches: { name: string; type: string }[] } | undefined;

export type Situation = {
  // A try is a manual run, which publishes nothing
  event: 'push' | 'try';
  version: string;
  commit: string;
  certificate: string | undefined;
  environment: Environment;
  // The GitHub release of v<version> exists
  released: boolean;
  // The files of that release
  assets: Asset[];
  // The tag v<version>
  tag: { commit: string; onMain: boolean; hasScript: boolean } | undefined;
};

export type Plan = { build: false; why: string } | { build: true; ref: string; name: string };

export type Built = {
  appId: string;
  versionName: string;
  versionCode: number;
  debuggable: boolean;
  permissions: string[];
  certificates: string[];
};

// permissions are those the app may have
export type Expected = Pick<Built, 'versionCode' | 'permissions'> & {
  version: string;
  certificate: string;
};

const APP_ID = 'run.plansays.app';
const ENVIRONMENT = 'android-release';
const MANIFESTS = [
  'packages/app/android/app/src/main/AndroidManifest.xml',
  'packages/capacitor-watch/android/src/main/AndroidManifest.xml',
];
const SECRETS = [
  'ANDROID_KEYSTORE_BASE64',
  'ANDROID_KEYSTORE_PASSWORD',
  'ANDROID_KEY_ALIAS',
  'ANDROID_KEY_PASSWORD',
];
const SCRIPT = 'packages/app/scripts/androidRelease.ts';

export const apkName = (version: string) => `plan-says-run-${version}.apk`;
const checksumName = (version: string) => `${apkName(version)}.sha256`;
// The same file under a name that never changes, for the link to the newest release's APK
const LATEST = 'plan-says-run.apk';

// The files that the release still needs, in the order of their upload. Once one APK is finished, the
// rest is made from it, as another build can have other bytes
export function missingFrom(
  version: string,
  assets: Asset[],
): { published: string | undefined; missing: string[] } {
  const isThere = (name: string) =>
    assets.some((asset) => asset.name === name && asset.state === 'uploaded');
  const names = [checksumName(version), apkName(version), LATEST];
  const published = [apkName(version), LATEST].find(isThere);
  return { published, missing: published ? names.filter((name) => !isThere(name)) : names };
}

const notSetUp = (problem: string) => new Error(`${problem}. See docs/RELEASING.md`);

// Reads a SHA-256 as keytool or apksigner prints it, into 64 lowercase hex digits
export function fingerprint(text: string): string {
  const digits = text.trim().replaceAll(':', '').toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(digits)) {
    throw notSetUp("ANDROID_CERT_SHA256 is not a certificate's SHA-256, which has 64 hex digits");
  }
  return digits;
}

function nothingToDo(situation: Omit<Situation, 'environment'>): string | undefined {
  const { event, version, released, assets, tag } = situation;
  if (event === 'try') return undefined;
  if (!released) return `${version} has no GitHub release`;
  if (missingFrom(version, assets).missing.length === 0) return `${version} already has its APK`;
  if (!tag?.hasScript) return `${version} is from before the Android download`;
  return undefined;
}

export function planFor(situation: Situation): Plan {
  const { event, version, commit, certificate, environment, tag } = situation;
  const why = nothingToDo(situation);
  if (why !== undefined) return { build: false, why };
  if (!certificate) throw notSetUp('The variable ANDROID_CERT_SHA256 is not set');
  fingerprint(certificate);
  // GitHub would create a missing environment on first use, open to every branch
  if (!environment) throw notSetUp(`The environment ${ENVIRONMENT} is not there`);
  const [branch, ...others] = environment.branches;
  if (branch?.name !== 'main' || branch.type !== 'branch' || others.length > 0) {
    throw notSetUp(`The environment ${ENVIRONMENT} must be for the branch main alone`);
  }
  if (event === 'try') return { build: true, ref: commit, name: apkName(`${version}-try`) };
  // The rule of the environment, for the code that is signed
  if (!tag?.onMain) throw new Error(`The tag v${version} is not on main`);
  // The commit, as a branch could have the name of the tag
  return { build: true, ref: tag.commit, name: apkName(version) };
}

// From the output of aapt2 dump badging and apksigner verify --print-certs
export function readBuilt(badging: string, signatures: string): Built {
  const [, appId, versionCode, versionName] =
    /^package: name='([^']*)' versionCode='(\d+)' versionName='([^']*)'/m.exec(badging) ?? [];
  if (appId === undefined || versionCode === undefined || versionName === undefined) {
    throw new Error('aapt2 printed no app id and version');
  }
  const certificates = signatures.matchAll(/certificate SHA-256 digest: ([0-9a-f]{64})$/gm);
  return {
    appId,
    versionName,
    versionCode: Number(versionCode),
    debuggable: /^application-debuggable/m.test(badging),
    permissions: [...badging.matchAll(/^uses-permission[\w-]*: name='([^']*)'/gm)].map(
      ([, name = '']) => name,
    ),
    // Each signature scheme prints its own
    certificates: [...new Set([...certificates].map(([, digest = '']) => digest))],
  };
}

// Asked for in the manifests of the app and its plugin, beside the one AndroidX gives an app of its own
export const permissionsIn = (...manifests: string[]): string[] => [
  ...[...manifests.join('\n').matchAll(/<uses-permission[^>]*?android:name="([^"]+)"/g)].map(
    ([, name = '']) => name,
  ),
  `${APP_ID}.DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION`,
];

export function problems(built: Built, expected: Expected): string[] {
  const { appId, versionName, versionCode, debuggable, permissions, certificates } = built;
  const found: string[] = [];
  if (appId !== APP_ID) found.push(`The app id is ${appId}, not ${APP_ID}`);
  if (versionName !== expected.version) {
    found.push(`The version is ${versionName}, not ${expected.version}`);
  }
  if (versionCode !== expected.versionCode) {
    found.push(`The version code is ${versionCode}, not ${expected.versionCode}`);
  }
  if (debuggable) found.push('It is a debug build');
  const added = permissions.filter((name) => !expected.permissions.includes(name));
  if (added.length > 0) found.push(`It asks for more than its manifests: ${added.join(', ')}`);
  if (certificates.length !== 1 || certificates[0] !== expected.certificate) {
    const signers = certificates.join(' and ') || 'no certificate';
    found.push(`It is signed with ${signers}, not ${expected.certificate}`);
  }
  return found;
}

const productVersion = () =>
  (JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as { version: string }).version;

const gh = <T>(...args: string[]) => JSON.parse(run('gh', args)) as T;

const readAssets = (version: string) =>
  gh<{ assets: Asset[] }>('release', 'view', `v${version}`, '--json', 'assets').assets;

function readEnvironment(repository: string): Environment {
  const path = `repos/${repository}/environments/${ENVIRONMENT}`;
  let text: string;
  try {
    text = run('gh', ['api', path]);
  } catch (error) {
    if (String((error as { stderr?: unknown }).stderr).includes('(HTTP 404)')) return undefined;
    throw error;
  }
  const { deployment_branch_policy: policy } = JSON.parse(text) as {
    deployment_branch_policy: { custom_branch_policies: boolean } | null;
  };
  // GitHub has a list only for this kind of rule
  if (!policy?.custom_branch_policies) return { branches: [] };
  const list = gh<{ branch_policies: { name: string; type: string }[] }>(
    'api',
    `${path}/deployment-branch-policies`,
  );
  return { branches: list.branch_policies };
}

function setting(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set`);
  return value;
}

function readEvent(): Situation['event'] {
  const name = setting('GITHUB_EVENT_NAME');
  if (name === 'push') return 'push';
  if (name === 'workflow_dispatch') return 'try';
  throw new Error(`No Android release on the event ${name}`);
}

function readTag(version: string): Situation['tag'] {
  const commit = run('git', ['rev-parse', `refs/tags/v${version}^{commit}`]);
  return {
    commit,
    onMain: isAncestor(commit, 'refs/remotes/origin/main'),
    hasScript: run('git', ['ls-tree', '--name-only', commit, SCRIPT]) !== '',
  };
}

function plan(): void {
  const event = readEvent();
  const version = productVersion();
  const releases = gh<{ tagName: string }[]>(
    ...['release', 'list', '--exclude-drafts', '--json', 'tagName', '--limit', '1000'],
  );
  const released = releases.some(({ tagName }) => tagName === `v${version}`);
  const known = {
    event,
    version,
    commit: run('git', ['rev-parse', 'HEAD']),
    certificate: process.env.ANDROID_CERT_SHA256,
    released,
    assets: released ? readAssets(version) : [],
    tag: released ? readTag(version) : undefined,
  };
  const environment =
    nothingToDo(known) === undefined ? readEnvironment(setting('GITHUB_REPOSITORY')) : undefined;
  const result = planFor({ ...known, environment });
  let output = 'build=false\n';
  if (result.build) {
    console.log(`Building ${result.name} from ${result.ref}`);
    output = `build=true\nref=${result.ref}\nname=${result.name}\n`;
  } else {
    console.log(`Nothing to do: ${result.why}`);
  }
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, output);
  else console.log(output);
}

function buildTool(name: string, args: string[], env = process.env): string {
  const folder = join(setting('ANDROID_HOME'), 'build-tools');
  const newest = readdirSync(folder)
    .filter((version) => /^\d+\.\d+\.\d+$/.test(version))
    .sort(compareVersions)
    .at(-1);
  if (newest === undefined) throw new Error(`No build tools in ${folder}`);
  // They read a file, so they don't get the token that may write to the release
  const withoutToken = { ...env, GH_TOKEN: undefined };
  return execFileSync(join(folder, newest, name), args, { encoding: 'utf8', env: withoutToken });
}

export function sign(unsigned: string, apk: string): void {
  const missing = SECRETS.filter((name) => !process.env[name]);
  if (missing.length > 0) {
    throw notSetUp(`The environment ${ENVIRONMENT} has no ${missing.join(', ')}`);
  }
  const { ANDROID_KEYSTORE_BASE64 = '', ANDROID_KEY_ALIAS = '', ...env } = process.env;
  const base64 = ANDROID_KEYSTORE_BASE64.replaceAll(/\s/g, '');
  // Node would leave out what is not base64
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(base64)) {
    throw notSetUp('ANDROID_KEYSTORE_BASE64 is not base64');
  }
  // A folder that only this user can open
  const folder = mkdtempSync(join(process.env.RUNNER_TEMP ?? tmpdir(), 'android-'));
  try {
    const keystore = join(folder, 'keystore');
    writeFileSync(keystore, Buffer.from(base64, 'base64'), { mode: 0o600 });
    const key = ['--ks', keystore, '--ks-key-alias', ANDROID_KEY_ALIAS];
    // By name, as every process of the machine can read the arguments of another
    const passwords = ['--ks-pass', 'env:ANDROID_KEYSTORE_PASSWORD'];
    passwords.push('--key-pass', 'env:ANDROID_KEY_PASSWORD');
    buildTool('apksigner', ['sign', ...key, ...passwords, '--out', apk, unsigned], env);
  } finally {
    rmSync(folder, { recursive: true });
  }
  console.log(`Signed ${basename(apk)}`);
}

function check(apk: string): void {
  const certificate = fingerprint(process.env.ANDROID_CERT_SHA256 ?? '');
  if (run('git', ['rev-parse', '--is-shallow-repository']) !== 'false') {
    throw new Error('The version code is the number of commits, so it needs the whole history');
  }
  const versionCode = Number(run('git', ['rev-list', '--count', 'HEAD']));
  const built = readBuilt(
    buildTool('aapt2', ['dump', 'badging', apk]),
    buildTool('apksigner', ['verify', '--verbose', '--print-certs', apk]),
  );
  console.log(built);
  const permissions = permissionsIn(
    ...MANIFESTS.map((path) => readFileSync(join(root, path), 'utf8')),
  );
  const version = productVersion();
  const found = problems(built, { version, versionCode, permissions, certificate });
  if (found.length > 0) throw new Error(`${basename(apk)} is not right:\n${found.join('\n')}`);
}

export function upload(apk: string): void {
  const version = productVersion();
  const name = apkName(version);
  if (basename(apk) !== name) throw new Error(`${basename(apk)} is not ${name}`);
  const assets = readAssets(version);
  const { published, missing } = missingFrom(version, assets);
  // Another run was faster, or this one is run again after its upload
  if (missing.length === 0) {
    console.log(`${version} already has its APK`);
    return;
  }
  const tag = `v${version}`;
  const folder = mkdtempSync(join(process.env.RUNNER_TEMP ?? tmpdir(), 'upload-'));
  try {
    const download = (asset: string) => {
      run('gh', ['release', 'download', tag, '--pattern', asset, '--dir', folder]);
      return join(folder, asset);
    };
    let source = apk;
    if (published) {
      console.log(`Finishing with the ${published} that is on the release`);
      source = download(published);
      check(source);
    }
    const hash = createHash('sha256').update(readFileSync(source)).digest('hex');
    const line = `${hash}  ${name}\n`;
    const checksum = checksumName(version);
    if (!missing.includes(checksum) && readFileSync(download(checksum), 'utf8') !== line) {
      throw new Error(`${published} on the release does not fit its checksum`);
    }
    for (const file of missing) {
      if (assets.some((asset) => asset.name === file)) {
        console.log(`Deleting ${file} of an unfinished upload`);
        run('gh', ['release', 'delete-asset', tag, file, '--yes']);
      }
    }
    for (const file of missing) {
      const path = join(folder, file);
      if (file === checksum) writeFileSync(path, line);
      else copyFileSync(source, path);
      console.log(`Uploading ${file}`);
      run('gh', ['release', 'upload', tag, path]);
    }
  } finally {
    rmSync(folder, { recursive: true });
  }
}

function main([command, ...files]: string[]): void {
  const [first, second] = files.map((file) => resolve(file));
  if (command === 'plan' && files.length === 0) plan();
  else if (command === 'sign' && first && second && files.length === 2) sign(first, second);
  else if (command === 'check' && first && files.length === 1) check(first);
  else if (command === 'upload' && first && files.length === 1) upload(first);
  else {
    throw new Error(
      'Usage: androidRelease.ts plan | sign <unsigned> <apk> | check <apk> | upload <apk>',
    );
  }
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2));
}
