import { existsSync, readFileSync, readdirSync } from 'node:fs';

// Vitest runs in packages/app
const packages = `${process.cwd()}/..`;

it("the server's image has the package.json of every workspace, in both stages", () => {
  const lines = readFileSync(`${packages}/server/Dockerfile`, 'utf8').split('\n');
  const names = readdirSync(packages).filter((n) => existsSync(`${packages}/${n}/package.json`));
  expect(names).toContain('app');
  const copies = names.map((name) => ({
    name,
    count: lines.filter((l) => l === `COPY packages/${name}/package.json packages/${name}/`).length,
  }));
  expect(copies).toEqual(names.map((name) => ({ name, count: 2 })));
});

it("the server's image is built without the projects of the phones", () => {
  const ignored = readFileSync(`${packages}/server/Dockerfile.dockerignore`, 'utf8').split('\n');
  const projects = readdirSync(packages).flatMap((name) =>
    ['ios', 'android']
      .filter((phone) => existsSync(`${packages}/${name}/${phone}`))
      .map((phone) => `packages/${name}/${phone}`),
  );
  expect(projects).toHaveLength(4);
  expect(ignored).toEqual(expect.arrayContaining(projects));
});
