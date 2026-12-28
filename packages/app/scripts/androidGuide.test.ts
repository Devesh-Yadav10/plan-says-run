import { existsSync, readFileSync } from 'node:fs';
import { anchorsIn } from './markdown';

// Vitest runs in packages/app
const root = `${process.cwd()}/../../`;
const read = (path: string) => readFileSync(root + path, 'utf8');

it.each(['RELEASING.md', 'INSTALL_ANDROID.md'])(
  '%s links only to files and headings that exist',
  (guide) => {
    const links = [...read(`docs/${guide}`).matchAll(/\]\(([^)\s]+)\)/g)]
      .map(([, target = '']) => target)
      .filter((target) => !target.startsWith('https://'));
    expect(links).not.toEqual([]);
    for (const link of links) {
      const [file, anchor] = link.split('#');
      const path = `docs/${file || guide}`;
      expect(existsSync(root + path), link).toBe(true);
      if (anchor !== undefined) expect(anchorsIn(read(path)), link).toContain(anchor);
    }
  },
);

it('tells the owner every name that the workflow reads', () => {
  const names = [
    ...read('.github/workflows/ci.yml').matchAll(/\b(?:secrets|vars)\.([A-Z0-9_]+)/g),
  ].map(([, name = '']) => name);
  expect(new Set(names).size).toBe(6);
  for (const name of names) expect(read('docs/RELEASING.md')).toContain(`set ${name} `);
});

it.each(['README.md', 'docs/FEATURES.md', 'docs/SELF_HOSTING.md', 'packages/site/index.html'])(
  '%s leads to the guide for the Android app',
  (page) => {
    expect(read(page)).toContain('INSTALL_ANDROID.md');
  },
);

it('has one address for the newest APK everywhere, with the name that CI gives it', () => {
  const [, name] =
    /^const LATEST = '(.+)';$/m.exec(read('packages/app/scripts/androidRelease.ts')) ?? [];
  const address = `https://github.com/akosbeke/plan-says-run/releases/latest/download/${name}`;
  for (const page of [
    'README.md',
    'docs/INSTALL_ANDROID.md',
    'docs/RELEASING.md',
    'packages/site/index.html',
  ])
    expect(read(page), page).toContain(address);
});

it('gives the certificate as apksigner prints it', () => {
  expect(read('docs/INSTALL_ANDROID.md')).toMatch(/^[0-9a-f]{64}$/m);
});
