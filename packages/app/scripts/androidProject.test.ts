import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { OFFERED, textFor } from '@plansays/text';
import config from '../capacitor.config';
import { DATA_FOLDER, fileName } from '../src/lib/fileStorage';
import { RUNS_KEY } from '../src/lib/intervals/runs';
import { TRACKS_FOLDER } from '../src/lib/trackStore';

// Vitest runs in packages/app
const read = (path: string) => readFileSync(`android/${path}`, 'utf8');
const xml = (path: string) =>
  new DOMParser().parseFromString(read(`app/src/main/${path}`), 'text/xml');
const attributes = (el: Element) =>
  Object.fromEntries([...el.attributes].map((a) => [a.name, a.value]));
const manifest = xml('AndroidManifest.xml');
const application = manifest.querySelector('application');
const activity = manifest.querySelector('activity');
const permissions = [...manifest.querySelectorAll('uses-permission')].map((el) =>
  el.getAttribute('android:name'),
);
const PLUGIN = '../capacitor-watch/android/src/main';
const manifestOf = (path: string) =>
  new DOMParser().parseFromString(readFileSync(path, 'utf8'), 'text/xml');
const askedIn = (el: Document) =>
  [...el.querySelectorAll('uses-permission, uses-permission-sdk-23')].map((p) => [
    p.tagName,
    p.getAttribute('android:name'),
  ]);

it('is the app that the servers and intervals.icu know', () => {
  expect(config.appId).toBe('run.plansays.app');
  expect(read('app/build.gradle')).toContain('applicationId "run.plansays.app"');
});

it('runs on Android 9 and newer, its libraries too', () => {
  expect(read('variables.gradle')).toContain('minSdkVersion = 28');
  expect(read('app/build.gradle')).toContain('minSdkVersion rootProject.ext.minSdkVersion');
});

it('is built for the Android version of the Capacitor template', () => {
  expect(read('variables.gradle')).toContain('compileSdkVersion = 37');
  expect(read('variables.gradle')).toContain('targetSdkVersion = 37');
  expect(read('app/build.gradle')).toContain('compileSdk = rootProject.ext.compileSdkVersion');
  expect(read('app/build.gradle')).toContain('targetSdkVersion rootProject.ext.targetSdkVersion');
});

it('stays upright, as on the iPhone', () => {
  expect(activity?.getAttribute('android:name')).toBe('.MainActivity');
  expect(activity?.getAttribute('android:screenOrientation')).toBe('portrait');
});

it('keeps the page open when a setting of the phone changes', () => {
  const handled = activity?.getAttribute('android:configChanges')?.split('|');
  expect(handled).toEqual(
    expect.arrayContaining(['uiMode', 'fontScale', 'density', 'locale', 'layoutDirection']),
  );
  // A new wallpaper, or another way to navigate
  expect(handled).toContain('assetsPaths');
});

it('makes room for the keyboard', () => {
  expect(activity?.getAttribute('android:windowSoftInputMode')).toBe('adjustResize');
});

it('asks in its own manifest only for the internet and vibration', () => {
  expect(permissions).toContain('android.permission.INTERNET');
  expect(['android.permission.INTERNET', 'android.permission.VIBRATE']).toEqual(
    expect.arrayContaining(permissions),
  );
});

it("asks in the plugin's manifest only for the home network, the checks for a run, reading runs and the calendar", () => {
  expect(askedIn(manifestOf(`${PLUGIN}/AndroidManifest.xml`))).toEqual([
    // Where a server can be
    ['uses-permission', 'android.permission.ACCESS_LOCAL_NETWORK'],
    // The notification, the job that stays over a restart, and its need of a network
    ['uses-permission', 'android.permission.POST_NOTIFICATIONS'],
    ['uses-permission', 'android.permission.RECEIVE_BOOT_COMPLETED'],
    ['uses-permission', 'android.permission.ACCESS_NETWORK_STATE'],
    // From Health Connect: to read only, and without the route
    ['uses-permission', 'android.permission.health.READ_EXERCISE'],
    ['uses-permission', 'android.permission.health.READ_DISTANCE'],
    ['uses-permission', 'android.permission.health.READ_HEART_RATE'],
    ['uses-permission', 'android.permission.health.READ_SPEED'],
    ['uses-permission', 'android.permission.health.READ_ELEVATION_GAINED'],
    // Past runs older than 30 days
    ['uses-permission', 'android.permission.health.READ_HEALTH_DATA_HISTORY'],
    // New runs while the app is closed
    ['uses-permission', 'android.permission.health.READ_HEALTH_DATA_IN_BACKGROUND'],
    // The app's own calendar with the sessions
    ['uses-permission', 'android.permission.READ_CALENDAR'],
    ['uses-permission', 'android.permission.WRITE_CALENDAR'],
  ]);
});

it('shows its privacy text from the permission screens of Android, on 13 and older and on newer', () => {
  const screens = [
    ...manifestOf(`${PLUGIN}/AndroidManifest.xml`).querySelectorAll('activity, activity-alias'),
  ].map((el) => ({
    name: el.getAttribute('android:name'),
    opens: el.getAttribute('android:targetActivity'),
    permission: el.getAttribute('android:permission'),
    exported: el.getAttribute('android:exported'),
    filter: [...el.querySelectorAll('action, category')].map((f) => f.getAttribute('android:name')),
  }));
  expect(screens).toEqual([
    {
      name: '.HealthPrivacyActivity',
      opens: null,
      permission: null,
      exported: 'true',
      filter: ['androidx.health.ACTION_SHOW_PERMISSIONS_RATIONALE'],
    },
    {
      name: '.HealthPermissionUsage',
      opens: '.HealthPrivacyActivity',
      permission: 'android.permission.START_VIEW_PERMISSION_USAGE',
      exported: 'true',
      filter: [
        'android.intent.action.VIEW_PERMISSION_USAGE',
        'android.intent.category.HEALTH_PERMISSIONS',
      ],
    },
  ]);
});

const privacyTexts = (folder: string) =>
  Object.fromEntries(
    [...manifestOf(`${PLUGIN}/res/${folder}/health_privacy.xml`).querySelectorAll('string')].map(
      (el) => [el.getAttribute('name')?.replace('health_privacy_', ''), el.textContent],
    ),
  );

it.each(OFFERED)('has the privacy text of the text package: %s', (language) => {
  const { title, read, optional, notRead, kept, never, link } =
    textFor(language).healthConnect.privacy;
  const { address, ...texts } = privacyTexts(language === 'en' ? 'values' : `values-${language}`);
  expect(texts).toEqual({ title, read, optional, not_read: notRead, kept, never, link });
  expect(address).toBe(language === 'en' ? 'https://plansays.run/privacy' : undefined);
});

it('links to the privacy page of the website', () => {
  const page = readFileSync('../site/privacy.html', 'utf8');
  expect(page).toContain(`<link rel="canonical" href="${privacyTexts('values').address}" />`);
});

it('shows the privacy text in the colours of the app', () => {
  const css = readFileSync('src/styles/tokens.css', 'utf8');
  // The dark ones are there twice
  const token = (name: string) => [
    ...new Set([...css.matchAll(new RegExp(`--${name}: (#\\w+);`, 'g'))].map(([, c]) => c)),
  ];
  const colours = (name: string) =>
    ['values', 'values-night'].map((folder) =>
      manifestOf(`${PLUGIN}/res/${folder}/health_privacy.xml`)
        .querySelector(`[name="health_privacy_${name}"]`)
        ?.textContent?.toLowerCase(),
    );
  expect(colours('background')).toEqual(token('bg'));
  expect(colours('ink')).toEqual(token('ink'));
});

it('gets no permission from the packages of Capacitor', () => {
  const folder = '../../node_modules/@capacitor';
  const paths = readdirSync(folder, { recursive: true, encoding: 'utf8' }).filter((path) =>
    path.endsWith('src/main/AndroidManifest.xml'),
  );
  expect(paths.length).toBeGreaterThanOrEqual(2);
  expect(paths.flatMap((path) => askedIn(manifestOf(`${folder}/${path}`)))).toEqual([]);
});

it('lets only Android start the check for a run', () => {
  const services = [...manifestOf(`${PLUGIN}/AndroidManifest.xml`).querySelectorAll('service')];
  expect(services.map(attributes)).toEqual([
    {
      'android:name': '.RunCheckJob',
      'android:exported': 'false',
      'android:permission': 'android.permission.BIND_JOB_SERVICE',
    },
  ]);
});

it("reads the app's note of handled runs where the app writes it", () => {
  const source = readFileSync(`${PLUGIN}/kotlin/run/plansays/watch/RunCheckStore.kt`, 'utf8');
  expect(source).toContain(`"${DATA_FOLDER}/${fileName(RUNS_KEY)}"`);
});

it('shows the logo of the app in the notification', () => {
  const paths = (text: string) => [...text.matchAll(/<path .*/g)].map(([path]) => path);
  const logo = paths(read('app/src/main/res/drawable/ic_launcher_monochrome.xml'));
  expect(logo).not.toEqual([]);
  expect(paths(readFileSync(`${PLUGIN}/res/drawable/ic_run_notice.xml`, 'utf8'))).toEqual(logo);
});

it('allows no connection without encryption', () => {
  expect(read('app/src/main/AndroidManifest.xml')).not.toContain('usesCleartextTraffic');
  expect(read('app/src/main/res/xml/network_security_config.xml')).not.toContain('cleartext');
  expect(config.server?.cleartext).toBeUndefined();
});

it("trusts a runner's own certificates only in a debug build", () => {
  expect(application?.getAttribute('android:networkSecurityConfig')).toBe(
    '@xml/network_security_config',
  );
  const trusted = [...xml('res/xml/network_security_config.xml').querySelectorAll('certificates')];
  expect(trusted.map((el) => el.getAttribute('src'))).toEqual(['user']);
  expect(trusted[0]?.closest('debug-overrides')).not.toBeNull();
});

it('lets no other app put a screen into its task', () => {
  // On Android 9 and 10 any app can name another one's task as its own
  expect(activity?.getAttribute('android:taskAffinity')).toBe('');
});

it('is built only with the Gradle that Gradle published', () => {
  const properties = read('gradle/wrapper/gradle-wrapper.properties');
  expect(properties).toContain('gradle-9.8.2-all.zip');
  expect(properties).toContain(
    'distributionSha256Sum=a1bb7e9651ef09e4cd9a62d471564e0ee23b5757e5f21fd7358d7cfc21018fdf',
  );
});

it('comes back from a sign-in to the addresses the servers and intervals.icu know', () => {
  // Another launch mode would open a second app beside the one that waits
  expect(activity?.getAttribute('android:launchMode')).toBe('singleTask');
  const filter = manifest.querySelector('data')?.closest('intent-filter');
  const names = (tag: string) =>
    [...(filter?.querySelectorAll(tag) ?? [])].map((el) => el.getAttribute('android:name'));
  expect(names('action')).toEqual(['android.intent.action.VIEW']);
  expect(names('category')).toEqual([
    'android.intent.category.DEFAULT',
    'android.intent.category.BROWSABLE',
  ]);
  const data = [...manifest.querySelectorAll('data')].map(attributes);
  expect(data).toEqual([
    { 'android:scheme': 'run.plansays.app', 'android:host': 'connected' },
    { 'android:scheme': 'run.plansays.app', 'android:host': 'intervals' },
  ]);
});

// Without a rule of its own, a kind of backup takes everything, the keys too
describe('a backup', () => {
  const rules = (parent: Element | null) => [...(parent?.children ?? [])].map(attributes);
  const training = { domain: 'file', path: DATA_FOLDER };
  const tracks = { domain: 'file', path: TRACKS_FOLDER };

  it('is made by the rules, and never put into an older version of the app', () => {
    expect(application?.getAttribute('android:allowBackup')).toBe('true');
    expect(application?.getAttribute('android:dataExtractionRules')).toBe(
      '@xml/data_extraction_rules',
    );
    expect(application?.getAttribute('android:fullBackupContent')).toBe('@xml/backup_rules');
    expect(application?.hasAttribute('android:restoreAnyVersion')).toBe(false);
  });

  it('in the cloud holds only the training, and only when it is encrypted', () => {
    const cloud = xml('res/xml/data_extraction_rules.xml').querySelector('cloud-backup');
    expect(cloud?.getAttribute('disableIfNoEncryptionCapabilities')).toBe('true');
    expect(rules(cloud)).toEqual([training]);
  });

  it('from phone to phone holds the training and the tracks', () => {
    const transfer = xml('res/xml/data_extraction_rules.xml').querySelector('device-transfer');
    expect(rules(transfer)).toEqual([training, tracks]);
  });

  it('holds the same on Android 11 and older', () => {
    const all = rules(xml('res/xml/backup_rules.xml').documentElement);
    expect(all).toEqual([
      { ...training, requireFlags: 'clientSideEncryption' },
      { ...training, requireFlags: 'deviceToDeviceTransfer' },
      { ...tracks, requireFlags: 'deviceToDeviceTransfer' },
    ]);
  });
});

it('launches in the colours of the loading screen in index.html', () => {
  const page = readFileSync('index.html', 'utf8');
  const colours = (name: string) => [...page.matchAll(new RegExp(`${name}: (#\\w+);`, 'g'))];
  const [light, dark] = colours('--splash-bg').map(([, colour]) => colour?.toUpperCase());
  const launch = (folder: string) =>
    xml(`res/${folder}/colors.xml`).querySelector('[name="launch_background"]')?.textContent;
  expect(launch('values')).toBe(light);
  expect(launch('values-night')).toBe(dark);
});

it('has no signing key in the repository, and none beside Gradle', () => {
  // Gradle runs the code of packages. The signature comes later, in androidRelease.ts
  expect(read('build.gradle') + read('app/build.gradle')).not.toMatch(/signing|storeFile/);
  const files = execFileSync('git', ['ls-files'], { cwd: '../..', encoding: 'utf8' }).split('\n');
  expect(files).toContain('packages/app/android/app/build.gradle');
  expect(files.filter((file) => /\.(jks|keystore|p12|pfx)$/i.test(file))).toEqual([]);
  const ignored = read('.gitignore').split('\n');
  expect(ignored).toEqual(expect.arrayContaining(['*.jks', '*.keystore', '*.p12', '*.pfx']));
});

it('has nothing of the template that the app does not use', () => {
  expect(read('build.gradle') + read('app/build.gradle')).not.toContain('google-services');
  expect(manifest.querySelector('provider')).toBeNull();
  expect(existsSync('android/app/src/main/res/drawable/splash.png')).toBe(false);
});

it.each(OFFERED)('says without any web view what the page for an old one says: %s', (language) => {
  const folder = language === 'en' ? 'values' : `values-${language}`;
  // Capacitor shows this text of its own when Android has no web view to give
  const text = xml(`res/${folder}/strings.xml`).querySelector('[name="no_webview_text"]');
  expect(text?.textContent).toBe(textFor(language).shell.oldWebView);
});
