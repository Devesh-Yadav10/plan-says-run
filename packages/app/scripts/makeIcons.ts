/// <reference types="node" />
// Writes brand/logo.svg and the icons from the master drawing in iconSvg() and iconVector(), the PNGs with
// Playwright's Chromium.
// Run with Node 24: npm run icons -w @plansays/app
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { Page } from '@playwright/test';

const GRID = 100;
const BACKGROUND = '#141416';
const WHITE = '#FFFFFF';
const ORANGE = '#EC8350';
// --ink of the light theme in tokens.css; the dark theme's is WHITE
const INK = '#141416';

export interface IconOptions {
  background?: string;
  track: string;
  straight: string;
  radius?: number;
  // Moves the straight right, to widen the gap where it would close at 16 px
  straightShift?: number;
  // Width and height in the file, for a reader that needs them
  size?: number;
  // Without the empty space beside the logo. Still square, as a line of text on a watch face shows no other image
  isTight?: boolean;
}

const TRACK = 'M53 31H37A19 19 0 0 0 37 69H63A19 19 0 0 0 81.44 54.6';
const TRACK_WIDTH = 12.5;
const TRACK_END = { x: 81.44, y: 54.6, r: TRACK_WIDTH / 2 };
const TRACK_CORNER = 'M53 24.75H62.3L57.9 37.25H53ZM52 24.8H54V37.2H52Z';
const STRAIGHT = 'M66.1 24.75H90A6.25 6.25 0 0 1 90 37.25H61.7Z';
// The empty space on the left and right of the logo
const MARGIN = 11.9;

const round = (n: number) => Number(n.toFixed(4));

// The master drawing, on a 100 by 100 grid. index.html has a copy of its paths
export function iconSvg({
  background,
  track,
  straight,
  radius = 0,
  straightShift = 0,
  size,
  isTight = false,
}: IconOptions): string {
  const margin = isTight ? MARGIN : 0;
  const side = round(GRID - 2 * margin);
  const rect =
    background === undefined
      ? ''
      : `<rect width="${GRID}" height="${GRID}" rx="${radius}" fill="${background}"/>`;
  const shift = straightShift === 0 ? '' : ` transform="translate(${straightShift} 0)"`;
  const box = size === undefined ? '' : ` width="${size}" height="${size}"`;
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${margin} ${margin} ${side} ${side}"${box}>${rect}` +
    '<g transform="translate(50 50) scale(0.9) translate(-54 -50)">' +
    `<path d="${TRACK}" fill="none" stroke="${track}" stroke-width="${TRACK_WIDTH}"/>` +
    `<circle cx="${TRACK_END.x}" cy="${TRACK_END.y}" r="${TRACK_END.r}" fill="${track}"/>` +
    `<path d="${TRACK_CORNER}" fill="${track}"/>` +
    `<path d="${STRAIGHT}" fill="${straight}"${shift}/>` +
    '</g></svg>'
  );
}

// The same drawing for Android, which has no SVG. In dp: size of the whole, with the grid of the logo
// in its middle
export function iconVector({
  track,
  straight,
  size,
  logo,
}: Pick<IconOptions, 'track' | 'straight'> & { size: number; logo: number }): string {
  const unit = logo / GRID;
  const margin = (size - logo) / 2;
  // translate(50 50) scale(0.9) translate(-54 -50) of iconSvg, as Android scales first and then moves
  const place = [
    `android:scaleX="${round(0.9 * unit)}"`,
    `android:scaleY="${round(0.9 * unit)}"`,
    `android:translateX="${round(1.4 * unit + margin)}"`,
    `android:translateY="${round(5 * unit + margin)}"`,
  ].join(' ');
  const { x, y, r } = TRACK_END;
  const circle = `M${x - r} ${y}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0Z`;
  const fill = (path: string, colour: string) =>
    `    <path android:pathData="${path}" android:fillColor="${colour}" />\n`;
  return (
    '<vector xmlns:android="http://schemas.android.com/apk/res/android"\n' +
    `    android:width="${size}dp" android:height="${size}dp"\n` +
    `    android:viewportWidth="${size}" android:viewportHeight="${size}">\n` +
    `  <group ${place}>\n` +
    `    <path android:pathData="${TRACK}" android:strokeColor="${track}" android:strokeWidth="${TRACK_WIDTH}" />\n` +
    fill(circle, track) +
    fill(TRACK_CORNER, track) +
    fill(STRAIGHT, straight) +
    '  </group>\n</vector>\n'
  );
}

const plain = { track: WHITE, straight: ORANGE };
const standard = { ...plain, background: BACKGROUND };

// Of the 108 dp of an adaptive icon a launcher shows the middle 72, and surely a circle of 66
const adaptive = { size: 108, logo: 72 };
// Android gives the drawing of its launch screen 288 dp. The logo is as large as in index.html
const launch = (ink: string) => iconVector({ track: ink, straight: ink, size: 288, logo: 200 });

// By path in the res folder of the Android app
export const androidIcons: Record<string, string> = {
  'drawable/ic_launcher_foreground.xml': iconVector({ ...plain, ...adaptive }),
  // Android gives it its own colour
  'drawable/ic_launcher_monochrome.xml': iconVector({
    track: WHITE,
    straight: WHITE,
    ...adaptive,
  }),
  'drawable/launch_logo.xml': launch(INK),
  'drawable-night/launch_logo.xml': launch(WHITE),
};

async function render(
  page: Page,
  svg: string,
  size: number,
  transparent: boolean,
): Promise<Buffer> {
  await page.setViewportSize({ width: size, height: size });
  await page.setContent(
    `<style>html,body{margin:0;background:transparent}svg{display:block;width:${size}px;height:${size}px}</style>${svg}`,
  );
  return page.screenshot({ type: 'png', omitBackground: transparent });
}

async function main(): Promise<void> {
  // Imported here: Playwright's import fails inside a unit test
  const { chromium } = await import('@playwright/test');
  const APP = join(dirname(fileURLToPath(import.meta.url)), '..');
  const ASSETS = join(APP, 'ios/App/App/Assets.xcassets');
  const ICON_SET = join(ASSETS, 'AppIcon.appiconset');
  const WATCH_ICON = join(APP, 'ios/App/WatchApp/Assets.xcassets/AppIcon.appiconset/AppIcon.png');
  const LAUNCH_LOGO = join(ASSETS, 'LaunchLogo.imageset');
  const COMPLICATION_LOGO = join(
    APP,
    'ios/App/WatchComplication/Assets.xcassets/Logo.imageset/Logo.svg',
  );
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    // Chromium writes an RGB PNG, with no alpha, when the whole page is opaque
    const opaque = (svg: string, size: number) => render(page, svg, size, false);
    const appIcon = await opaque(iconSvg(standard), 1024);
    writeFileSync(join(ICON_SET, 'AppIcon.png'), appIcon);
    writeFileSync(WATCH_ICON, appIcon);
    writeFileSync(
      join(ICON_SET, 'AppIcon-dark.png'),
      await render(page, iconSvg(plain), 1024, true),
    );
    writeFileSync(
      join(ICON_SET, 'AppIcon-tinted.png'),
      await opaque(iconSvg({ background: '#000000', track: WHITE, straight: '#B0B0B0' }), 1024),
    );
    writeFileSync(join(APP, 'public/apple-touch-icon.png'), await opaque(iconSvg(standard), 180));
    writeFileSync(
      join(APP, 'public/favicon.svg'),
      iconSvg({ ...standard, radius: 22.5, straightShift: 2 }),
    );
    for (const [name, ink] of [
      ['LaunchLogo.svg', INK],
      ['LaunchLogo-dark.svg', WHITE],
    ] as const)
      writeFileSync(join(LAUNCH_LOGO, name), iconSvg({ track: ink, straight: ink, size: 200 }));
    writeFileSync(COMPLICATION_LOGO, iconSvg({ ...plain, size: 24, isTight: true }));
    writeFileSync(join(APP, 'brand/logo.svg'), iconSvg(plain));
    for (const [path, vector] of Object.entries(androidIcons))
      writeFileSync(join(APP, 'android/app/src/main/res', path), vector);
  } finally {
    await browser.close();
  }
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main();
}
