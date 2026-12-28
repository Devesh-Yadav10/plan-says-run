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

// Goes with the first Android release: see docs/RELEASING.md
it('says nowhere that the app can be downloaded already', () => {
  expect(read('docs/INSTALL_ANDROID.md')).toContain('**There is no download yet.**');
  const pages = [
    'README.md',
    'docs/FEATURES.md',
    'docs/SELF_HOSTING.md',
    'packages/site/index.html',
  ];
  for (const page of pages) expect(read(page), page).not.toMatch(/INSTALL_ANDROID|\.apk\b(?!`)/);
});
