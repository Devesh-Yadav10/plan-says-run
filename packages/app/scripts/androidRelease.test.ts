import { createHash } from 'node:crypto';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { version } from '../../../package.json';
import {
  apkName,
  fingerprint,
  missingFrom,
  permissionsIn,
  planFor,
  problems,
  readBuilt,
  sign,
  upload,
  type Built,
  type Situation,
} from './androidRelease';

const CERTIFICATE = '5def307c6aac2a36693bc9f4752ed3e0df3d2ed9d84879770710e515930370d3';
const APK = 'plan-says-run-1.2.0.apk';
const CHECKSUM = `${APK}.sha256`;
const LATEST = 'plan-says-run.apk';
const uploaded = (name: string) => ({ name, state: 'uploaded' });

describe('planFor', () => {
  // The first push to main after the release of 1.2.0
  const push: Situation = {
    event: 'push',
    version: '1.2.0',
    commit: 'C',
    certificate: CERTIFICATE,
    environment: { branches: [{ name: 'main', type: 'branch' }] },
    released: true,
    assets: [],
    tag: { commit: 'T', onMain: true, hasScript: true },
  };
  const attempt: Situation = { ...push, event: 'try' };
  const ofTheTag = { build: true, ref: 'T', name: APK };

  it('builds the tag of a release without an APK', () => {
    expect(planFor(push)).toEqual(ofTheTag);
  });

  it.each<[string, Partial<Situation>]>([
    ['without a release', { released: false }],
    ['with all its files', { assets: [CHECKSUM, APK, LATEST].map(uploaded) }],
    ['from before this script', { tag: { commit: 'T', onMain: true, hasScript: false } }],
  ])('has nothing to do for a version %s, whatever is set up', (_, change) => {
    const notSetUp = { certificate: undefined, environment: undefined };
    expect(planFor({ ...push, ...change })).toMatchObject({ build: false });
    expect(planFor({ ...push, ...notSetUp, ...change })).toMatchObject({ build: false });
  });

  it('refuses a tag on a commit that is not on main', () => {
    const tag = { commit: 'T', onMain: false, hasScript: true };
    expect(() => planFor({ ...push, tag })).toThrow('v1.2.0 is not on main');
  });

  it('builds again after an upload that broke halfway', () => {
    expect(planFor({ ...push, assets: [uploaded(CHECKSUM)] })).toEqual(ofTheTag);
    const unfinished = { name: APK, state: 'starter' };
    expect(planFor({ ...push, assets: [uploaded(CHECKSUM), unfinished] })).toEqual(ofTheTag);
  });

  it.each([CHECKSUM, APK, LATEST])('builds again while %s is missing or unfinished', (name) => {
    const others = [CHECKSUM, APK, LATEST].filter((other) => other !== name).map(uploaded);
    expect(planFor({ ...push, assets: others })).toEqual(ofTheTag);
    const unfinished = { name, state: 'starter' };
    expect(planFor({ ...push, assets: [...others, unfinished] })).toEqual(ofTheTag);
  });

  it.each<[string, Partial<Situation>]>([
    ['no release', { released: false, tag: undefined }],
    ['a release with an APK', { assets: [uploaded(APK)] }],
  ])('tries the commit itself with %s', (_, change) => {
    expect(planFor({ ...attempt, ...change })).toEqual({
      build: true,
      ref: 'C',
      name: 'plan-says-run-1.2.0-try.apk',
    });
  });

  describe.each([push, attempt])('on a $event', (situation) => {
    it.each([undefined, '', 'AB:CD'])('stops with the certificate %j', (certificate) => {
      const plan = () => planFor({ ...situation, certificate });
      expect(plan).toThrow('ANDROID_CERT_SHA256');
      expect(plan).toThrow('docs/RELEASING.md');
    });

    it.each<[string, Situation['environment']]>([
      ['is not there', undefined],
      ['any branch may use', { branches: [] }],
      ['another branch may use', { branches: [{ name: 'dev', type: 'branch' }] }],
      ['a tag may use', { branches: [{ name: 'main', type: 'tag' }] }],
      [
        'one more branch may use',
        {
          branches: [
            { name: 'main', type: 'branch' },
            { name: '*', type: 'branch' },
          ],
        },
      ],
    ])('stops when the environment %s', (_, environment) => {
      const plan = () => planFor({ ...situation, environment });
      expect(plan).toThrow('android-release');
      expect(plan).toThrow('docs/RELEASING.md');
    });
  });
});

describe('fingerprint', () => {
  const printed = CERTIFICATE.toUpperCase().replace(/..(?=.)/g, '$&:');

  it.each([CERTIFICATE, printed, ` ${printed}\n`])('reads %j', (text) => {
    expect(fingerprint(text)).toBe(CERTIFICATE);
  });

  it.each(['', CERTIFICATE.slice(1), `${CERTIFICATE}0`, CERTIFICATE.replace('5', 'g')])(
    'refuses %j',
    (text) => {
      expect(() => fingerprint(text)).toThrow('SHA-256');
    },
  );
});

// Printed by the build tools 37.0.0, shortened
const BADGING = `package: name='run.plansays.app' versionCode='366' versionName='1.1.0' platformBuildVersionName='17' platformBuildVersionCode='37' compileSdkVersion='37' compileSdkVersionCodename='17'
minSdkVersion:'28'
targetSdkVersion:'37'
uses-permission: name='android.permission.INTERNET'
application-label:'Plan Says Run'
application: label='Plan Says Run' icon='res/E4.xml'
launchable-activity: name='run.plansays.app.MainActivity'  label='' icon=''
`;
const SIGNATURES = `Verifies
Verified using v1 scheme (JAR signing): false
Verified using v2 scheme (APK Signature Scheme v2): true
Verified using v3 scheme (APK Signature Scheme v3): false
Number of signers: 1
V2 Signer: certificate DN: CN=Throwaway
V2 Signer: certificate SHA-256 digest: 5def307c6aac2a36693bc9f4752ed3e0df3d2ed9d84879770710e515930370d3
V2 Signer: certificate SHA-1 digest: ff179facc7cd87faa7285b2cf1e6c26f34d477d3
V2 Signer: key algorithm: RSA
V2 Signer: public key SHA-256 digest: fe1aba4e9ee5ba0726342780ca8d10b12f7b87572c3756707b5e362c23bbbb16
`;
const OTHER = '50ee81e8b7857cd1856d26d68de19f681b93eeb88ebd0e3f556ee17d3b2435ee';

describe('readBuilt', () => {
  const built: Built = {
    appId: 'run.plansays.app',
    versionName: '1.1.0',
    versionCode: 366,
    debuggable: false,
    permissions: ['android.permission.INTERNET'],
    certificates: [CERTIFICATE],
  };

  it('reads what the build tools print', () => {
    expect(readBuilt(BADGING, SIGNATURES)).toEqual(built);
  });

  it('sees a debug build', () => {
    const badging = BADGING.replace('application: ', 'application-debuggable\n$&');
    expect(readBuilt(badging, SIGNATURES)).toEqual({ ...built, debuggable: true });
  });

  it('reads the permissions, also those for some Android versions only', () => {
    const asked = [
      "uses-permission: name='a.B'",
      "uses-permission-sdk-23: name='c.D' max='30'",
      '',
    ];
    expect(readBuilt(BADGING + asked.join('\n'), SIGNATURES).permissions.slice(1)).toEqual([
      'a.B',
      'c.D',
    ]);
  });

  it('finds every certificate, and one of two signature schemes once', () => {
    const more = (certificate: string) =>
      `${SIGNATURES}V3 Signer: certificate SHA-256 digest: ${certificate}\n`;
    expect(readBuilt(BADGING, more(CERTIFICATE)).certificates).toEqual([CERTIFICATE]);
    expect(readBuilt(BADGING, more(OTHER)).certificates).toEqual([CERTIFICATE, OTHER]);
  });

  it('refuses text it does not know', () => {
    expect(() => readBuilt('', SIGNATURES)).toThrow('aapt2');
  });
});

describe('problems', () => {
  const permissions = permissionsIn(
    '<uses-permission android:name="a.B" />\n<uses-permission-sdk-23\n android:name="c.D" />',
  );
  const expected = { version: '1.2.0', versionCode: 400, permissions, certificate: CERTIFICATE };
  const right: Built = {
    appId: 'run.plansays.app',
    versionName: '1.2.0',
    versionCode: 400,
    debuggable: false,
    permissions: ['c.D', 'run.plansays.app.DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION'],
    certificates: [CERTIFICATE],
  };

  it('finds none in the right APK', () => {
    expect(problems(right, expected)).toEqual([]);
  });

  it.each<[string, Partial<Built>, string]>([
    ['app id', { appId: 'com.example' }, 'com.example'],
    ['permission', { permissions: ['a.B', 'x.Y'] }, 'manifests: x.Y'],
    ['version name', { versionName: '1.1.0' }, '1.1.0'],
    ['version code', { versionCode: 1 }, '1, not 400'],
    ['debug build', { debuggable: true }, 'debug'],
    ['certificate', { certificates: [OTHER] }, OTHER],
    ['missing certificate', { certificates: [] }, 'certificate'],
    ['second certificate', { certificates: [CERTIFICATE, OTHER] }, OTHER],
  ])('names a wrong %s', (_, change, named) => {
    const found = problems({ ...right, ...change }, expected);
    expect(found).toHaveLength(1);
    expect(found[0]).toContain(named);
  });

  it('names all of them at once', () => {
    expect(problems({ ...right, versionCode: 1, debuggable: true }, expected)).toHaveLength(2);
  });
});

describe('missingFrom', () => {
  const other = [uploaded('notes.txt'), uploaded(apkName('1.1.0'))];
  const ALL = [CHECKSUM, APK, LATEST];

  it('names all files on a new release, the one of the fixed link last', () => {
    expect(missingFrom('1.2.0', other)).toEqual({ published: undefined, missing: ALL });
  });

  it('has nothing left when all files are there', () => {
    expect(missingFrom('1.2.0', ALL.map(uploaded)).missing).toEqual([]);
  });

  it('makes the checksum again without a finished APK, as the next one can differ', () => {
    const assets = [uploaded(CHECKSUM), { name: APK, state: 'starter' }];
    expect(missingFrom('1.2.0', assets)).toEqual({ published: undefined, missing: ALL });
  });

  it.each([
    [APK, LATEST],
    [LATEST, APK],
  ])('keeps a finished %s and makes %s from it', (published, missing) => {
    const assets = [uploaded(CHECKSUM), uploaded(published)];
    expect(missingFrom('1.2.0', assets)).toEqual({ published, missing: [missing] });
    expect(missingFrom('1.2.0', [...assets, { name: missing, state: 'starter' }])).toEqual({
      published,
      missing: [missing],
    });
  });
});

describe('with a stand-in for the tools', () => {
  let folder = '';
  const at = (name: string) => join(folder, name);
  const read = (name: string) => readFileSync(at(name), 'utf8');
  const tool = (path: string, script: string) => {
    writeFileSync(at(path), `#!/bin/sh\n${script}\n`);
    chmodSync(at(path), 0o755);
  };

  beforeEach(() => {
    folder = mkdtempSync(join(tmpdir(), 'android-release-'));
    for (const name of ['temp', 'bin', 'build-tools/36.0.0'])
      mkdirSync(at(name), { recursive: true });
    vi.stubEnv('ANDROID_HOME', folder);
    vi.stubEnv('RUNNER_TEMP', at('temp'));
    vi.stubEnv('PATH', `${at('bin')}:${process.env.PATH}`);
    vi.spyOn(console, 'log').mockImplementation(() => {});
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    rmSync(folder, { recursive: true });
  });

  describe('sign', () => {
    const APKSIGNER = 'build-tools/36.0.0/apksigner';
    const secrets = {
      ANDROID_KEYSTORE_BASE64: `${Buffer.from('the key').toString('base64')}\n`,
      ANDROID_KEYSTORE_PASSWORD: 'password-1',
      ANDROID_KEY_ALIAS: 'alias',
      ANDROID_KEY_PASSWORD: 'password-2',
    };
    beforeEach(() => {
      for (const [name, value] of Object.entries(secrets)) vi.stubEnv(name, value);
    });

    it('hands the key to apksigner and leaves none of it behind', () => {
      tool(APKSIGNER, `echo "$@" > ${at('args')}; env > ${at('env')}; cat "$3" > ${at('key')}`);
      sign('in.apk', 'out.apk');
      expect(read('key')).toBe('the key');
      expect(read('args')).toMatch(
        /^sign --ks \S+ --ks-key-alias alias .* --out out\.apk in\.apk\n$/,
      );
      expect(read('args')).not.toContain('password-');
      expect(read('env')).toContain('ANDROID_KEYSTORE_PASSWORD=password-1\n');
      expect(read('env')).not.toContain('ANDROID_KEYSTORE_BASE64');
      expect(readdirSync(at('temp'))).toEqual([]);
    });

    it('removes the key also when apksigner fails', () => {
      tool(APKSIGNER, 'exit 2');
      expect(() => sign('in.apk', 'out.apk')).toThrow('apksigner');
      expect(readdirSync(at('temp'))).toEqual([]);
    });

    it.each(Object.keys(secrets))('names a missing %s, and no value', (name) => {
      vi.stubEnv(name, '');
      expect(() => sign('in.apk', 'out.apk')).toThrow(
        `The environment android-release has no ${name}. See docs/RELEASING.md`,
      );
    });

    it('refuses a key that is not base64', () => {
      vi.stubEnv('ANDROID_KEYSTORE_BASE64', 'the key!');
      expect(() => sign('in.apk', 'out.apk')).toThrow('ANDROID_KEYSTORE_BASE64 is not base64');
    });
  });

  describe('upload', () => {
    const name = apkName(version);
    const checksum = `${name}.sha256`;
    const hash = (text: string) => createHash('sha256').update(text).digest('hex');
    // A GitHub release in a folder: a file there is uploaded, one that ends in .starter broke halfway
    const release = (files: Record<string, string>) => {
      mkdirSync(at('release'));
      for (const [file, text] of Object.entries(files)) writeFileSync(at(`release/${file}`), text);
      tool(
        'bin/gh',
        `cd ${at('release')}
echo "$2 $4" >> ${at('calls')}
case $2 in
view) node -e 'console.log(JSON.stringify({ assets: fs.readdirSync(".").map((file) => ({
  name: file.replace(".starter", ""), state: file.endsWith(".starter") ? "starter" : "uploaded" })) }))' ;;
upload) name=$(basename "$4"); [ "$name" != "$(cat ${at('broken')} 2>/dev/null)" ] || exit 1
  [ ! -e "$name" ] && [ ! -e "$name.starter" ] && cp "$4" "$name" ;;
delete-asset) rm "$4" 2>/dev/null || rm "$4.starter" ;;
download) cp "$5" "$7/$5" ;;
esac`,
      );
    };
    const published = () =>
      Object.fromEntries(readdirSync(at('release')).map((file) => [file, read(`release/${file}`)]));
    const changes = () =>
      read('calls')
        .split('\n')
        .filter((call) => /^(upload|delete)/.test(call))
        .map((call) => call.replace(/ .*\//, ' '));
    const all = (app: string) => ({
      [name]: app,
      [checksum]: `${hash(app)}  ${name}\n`,
      [LATEST]: app,
    });
    // What the build tools say about every APK here, unless a test changes it
    beforeEach(() => {
      writeFileSync(at(name), 'app');
      vi.stubEnv('ANDROID_CERT_SHA256', CERTIFICATE);
      const badging = BADGING.replace("'1.1.0'", `'${version}'`);
      // CI's own copy of the repository has no history
      tool('bin/git', '[ "$1" = rev-list ] && echo 366 || echo false');
      tool('build-tools/36.0.0/aapt2', `cat <<'END'\n${badging}END`);
      tool('build-tools/36.0.0/apksigner', `cat <<'END'\n${SIGNATURES}END`);
    });

    it('adds the checksum, the APK and last the same APK under its fixed name', () => {
      release({});
      upload(at(name));
      expect(changes()).toEqual([`upload ${checksum}`, `upload ${name}`, `upload ${LATEST}`]);
      expect(published()).toEqual(all('app'));
    });

    it('changes nothing when all files are there', () => {
      release(all('earlier build'));
      upload(at(name));
      expect(changes()).toEqual([]);
    });

    it.each([checksum, name, LATEST])('is finished by a rerun after %s broke', (broken) => {
      release({});
      writeFileSync(at('broken'), broken);
      expect(() => upload(at(name))).toThrow();
      const before = published();
      rmSync(at('broken'));
      // The rerun can have built other bytes
      writeFileSync(at(name), 'other build');
      upload(at(name));
      expect(published()).toEqual(all(name in before ? 'app' : 'other build'));
    });

    it('replaces the half of an APK, and the checksum that belonged to it', () => {
      release({ [checksum]: 'old', [`${name}.starter`]: 'ap' });
      upload(at(name));
      expect(published()).toEqual(all('app'));
    });

    it.each([name, LATEST])('never replaces a finished %s, and makes the rest from it', (kept) => {
      release({ [kept]: 'earlier build' });
      upload(at(name));
      expect(published()).toEqual(all('earlier build'));
      expect(changes()).not.toContain(`delete-asset ${kept}`);
      expect(changes()).not.toContain(`upload ${kept}`);
    });

    it('adds nothing to an APK that differs from its checksum', () => {
      release({ [name]: 'cut off', [checksum]: `${hash('app')}  ${name}\n` });
      expect(() => upload(at(name))).toThrow('checksum');
      expect(changes()).toEqual([]);
    });

    it('adds nothing to an APK on the release that someone else signed', () => {
      release({ [name]: 'earlier build', [checksum]: `${hash('earlier build')}  ${name}\n` });
      const signatures = SIGNATURES.replace(CERTIFICATE, OTHER);
      tool('build-tools/36.0.0/apksigner', `cat <<'END'\n${signatures}END`);
      expect(() => upload(at(name))).toThrow(OTHER);
      expect(changes()).toEqual([]);
    });

    it("keeps GitHub's token from the tools that read the APK", () => {
      release({ [name]: 'earlier build' });
      vi.stubEnv('GH_TOKEN', 'token-1');
      tool('build-tools/36.0.0/apksigner', `env > ${at('env')}; cat <<'END'\n${SIGNATURES}END`);
      upload(at(name));
      expect(read('env')).not.toContain('token-1');
    });

    it('leaves no file behind', () => {
      release({ [name]: 'earlier build' });
      upload(at(name));
      expect(readdirSync(at('temp'))).toEqual([]);
    });

    it('never publishes a try build', () => {
      expect(() => upload(at('plan-says-run-try.apk'))).toThrow(name);
      expect(existsSync(at('calls'))).toBe(false);
    });
  });
});
