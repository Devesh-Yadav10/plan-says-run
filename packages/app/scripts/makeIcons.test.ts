import { readFileSync, readdirSync } from 'node:fs';
import { androidIcons, iconSvg, iconVector } from './makeIcons';

// Vitest runs in packages/app
const appDir = `${process.cwd()}/`;
const iconSet = `${appDir}ios/App/App/Assets.xcassets/AppIcon.appiconset`;

function pngHeader(path: string) {
  const bytes = readFileSync(path);
  return {
    width: bytes.readUInt32BE(16),
    height: bytes.readUInt32BE(20),
    colourType: bytes[25],
  };
}

function contentsFilenames(): string[] {
  const contents = JSON.parse(readFileSync(`${iconSet}/Contents.json`, 'utf8')) as {
    images: { filename: string }[];
  };
  return contents.images.map((image) => image.filename);
}

function pngFilesInSet(): string[] {
  return readdirSync(iconSet).filter((name) => name.endsWith('.png'));
}

it('draws the master logo in the given colours', () => {
  const svg = iconSvg({ background: '#141416', track: '#FFFFFF', straight: '#EC8350' });
  expect(svg).toContain('#141416');
  expect(svg).toContain('M66.1 24.75H90A6.25 6.25 0 0 1 90 37.25H61.7Z');
  expect(svg).toContain('M53 24.75H62.3L57.9 37.25H53ZM52 24.8H54V37.2H52Z');
});

it('gives the complication of the watch app the logo without a background', () => {
  const logo = `${appDir}ios/App/WatchComplication/Assets.xcassets/Logo.imageset/Logo.svg`;
  expect(readFileSync(logo, 'utf8')).toBe(
    iconSvg({ track: '#FFFFFF', straight: '#EC8350', size: 24, isTight: true }),
  );
});

it('leaves out the margin beside a tight logo, and keeps it square', () => {
  const svg = iconSvg({ track: '#FFFFFF', straight: '#EC8350', size: 24, isTight: true });
  expect(svg).toContain('viewBox="11.9 11.9 76.2 76.2" width="24" height="24"');
});

it('leaves the background out when none is given', () => {
  const svg = iconSvg({ track: '#FFFFFF', straight: '#EC8350' });
  expect(svg).not.toContain('<rect');
});

it('rounds the background corners by the given radius', () => {
  const svg = iconSvg({ background: '#141416', track: '#FFF', straight: '#EC8350', radius: 22.5 });
  expect(svg).toContain('rx="22.5"');
});

it.each(['AppIcon.png', 'AppIcon-dark.png', 'AppIcon-tinted.png'])('%s is 1024 by 1024', (name) => {
  expect(pngHeader(`${iconSet}/${name}`)).toMatchObject({ width: 1024, height: 1024 });
});

it('has no transparency in the standard icon', () => {
  expect(pngHeader(`${iconSet}/AppIcon.png`).colourType).toBe(2);
});

it('gives the watch app an icon without transparency', () => {
  expect(
    pngHeader(`${appDir}ios/App/WatchApp/Assets.xcassets/AppIcon.appiconset/AppIcon.png`),
  ).toMatchObject({ width: 1024, height: 1024, colourType: 2 });
});

it('has a transparent background in the dark icon', () => {
  expect(pngHeader(`${iconSet}/AppIcon-dark.png`).colourType).toBe(6);
});

it('makes the touch icon 180 by 180 without transparency', () => {
  expect(pngHeader(`${appDir}public/apple-touch-icon.png`)).toMatchObject({
    width: 180,
    height: 180,
    colourType: 2,
  });
});

it('names every file of the icon set that exists, and only those', () => {
  expect(contentsFilenames().sort()).toEqual(pngFilesInSet().sort());
});

it.each([
  ['LaunchLogo.svg', '#141416'],
  ['LaunchLogo-dark.svg', '#FFFFFF'],
])('%s is the logo in one colour, 200 wide', (name, ink) => {
  const svg = readFileSync(
    `${appDir}ios/App/App/Assets.xcassets/LaunchLogo.imageset/${name}`,
    'utf8',
  );
  expect(svg).toBe(iconSvg({ track: ink, straight: ink, size: 200 }));
  expect(svg).toContain('width="200" height="200"');
});

it.each([
  ['brand/logo.svg', {}],
  ['public/favicon.svg', { background: '#141416', radius: 22.5, straightShift: 2 }],
])('%s is the logo that the script draws', (path, options) => {
  expect(readFileSync(appDir + path, 'utf8')).toBe(
    iconSvg({ track: '#FFFFFF', straight: '#EC8350', ...options }),
  );
});

it('has the same drawing in index.html as in the logo', () => {
  const parse = (text: string) => new DOMParser().parseFromString(text, 'text/html');
  const page = parse(readFileSync(`${appDir}index.html`, 'utf8'));
  const logo = parse(iconSvg({ track: '#FFFFFF', straight: '#EC8350' }));
  const shapes = (root: Document, selector: string) =>
    [...root.querySelectorAll(selector)].map((el) =>
      ['d', 'cx', 'cy', 'r', 'stroke-width'].map((name) => el.getAttribute(name)),
    );
  const drawing = shapes(logo, 'g > *');
  expect(drawing).toHaveLength(4);
  expect([
    ...shapes(page, '#splash-logo [data-part="track"] > *'),
    ...shapes(page, '#splash-logo [data-part="straight"]'),
  ]).toEqual(drawing);
  const place = (root: Document) => root.querySelector('svg > g')?.getAttribute('transform');
  expect(place(page)).toBe(place(logo));
});

const res = `${appDir}android/app/src/main/res/`;

it.each(Object.keys(androidIcons))('%s of the Android app is what the script draws', (path) => {
  expect(readFileSync(res + path, 'utf8')).toBe(androidIcons[path]);
});

it('keeps the Android icon inside the circle that every launcher shows', () => {
  const vector = new DOMParser().parseFromString(
    androidIcons['drawable/ic_launcher_foreground.xml'] ?? '',
    'text/xml',
  );
  expect(vector.documentElement.getAttribute('android:viewportWidth')).toBe('108');
  const group = vector.querySelector('group');
  const at = (name: string) => Number(group?.getAttribute(`android:${name}`));
  // The corners of the box around the logo
  for (const [x, y] of [
    [96.25, 24.75],
    [11.75, 24.75],
    [11.75, 75.25],
    [96.25, 75.25],
  ] as const) {
    const fromMiddle = [x * at('scaleX') + at('translateX'), y * at('scaleY') + at('translateY')];
    expect(Math.hypot(...fromMiddle.map((v) => v - 54))).toBeLessThanOrEqual(33);
  }
});

it('draws the Android icon with the paths of the logo', () => {
  const vector = iconVector({ track: '#FFFFFF', straight: '#EC8350', size: 108, logo: 72 });
  const paths = [...vector.matchAll(/android:pathData="([^"]*)"/g)].map(([, d]) => d);
  const logo = iconSvg({ track: '#FFFFFF', straight: '#EC8350' });
  expect(paths).toHaveLength(4);
  // The circle is an attribute in SVG and a path in Android
  expect(paths.filter((d) => logo.includes(`d="${d}"`))).toHaveLength(3);
  expect(vector).toContain('M75.19 54.6a6.25 6.25 0 1 0 12.5 0a6.25 6.25 0 1 0 -12.5 0Z');
});

it('has an icon in one colour for themed icons', () => {
  const icon = readFileSync(`${res}mipmap-anydpi/ic_launcher.xml`, 'utf8');
  expect(icon).toContain('<background android:drawable="@color/ic_launcher_background" />');
  expect(icon).toContain('<foreground android:drawable="@drawable/ic_launcher_foreground" />');
  expect(icon).toContain('<monochrome android:drawable="@drawable/ic_launcher_monochrome" />');
  const inks = androidIcons['drawable/ic_launcher_monochrome.xml']?.match(/#\w{6}/g);
  expect(new Set(inks).size).toBe(1);
  expect(readFileSync(`${res}values/colors.xml`, 'utf8')).toContain(
    '<color name="ic_launcher_background">#141416</color>',
  );
});

it.each([
  ['drawable', '#141416'],
  ['drawable-night', '#FFFFFF'],
])('launches Android with the logo as large as on the loading screen: %s', (folder, ink) => {
  expect(androidIcons[`${folder}/launch_logo.xml`]).toBe(
    // 288 dp is the size Android gives this drawing, and 200 the logo's in index.html
    iconVector({ track: ink, straight: ink, size: 288, logo: 200 }),
  );
});
