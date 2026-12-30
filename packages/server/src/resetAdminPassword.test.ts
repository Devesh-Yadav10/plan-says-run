import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { databaseFile, openDatabase } from './db.js';
import { PasswordHasher } from './passwords.js';
import {
  ADMIN,
  Browser,
  count,
  fastDerive,
  setUpAdmin,
  signUpRunner,
  startTestServer,
  type TestServer,
} from './test-helpers.js';

/** Runs the command as `node resetAdminPassword.js` would; what it printed and its exit code. */
async function runCommand(dataDir: string, publicUrl: string) {
  vi.stubEnv('PUBLIC_URL', publicUrl);
  vi.stubEnv('DATA_DIR', dataDir);
  const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
  const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  const before = process.exitCode;
  process.exitCode = undefined;
  try {
    vi.resetModules();
    await import('./resetAdminPassword.js');
    return {
      out: log.mock.calls.flat().join('\n'),
      err: error.mock.calls.flat().join('\n'),
      exitCode: process.exitCode ?? 0,
    };
  } finally {
    process.exitCode = before;
    vi.unstubAllEnvs();
    log.mockRestore();
    error.mockRestore();
  }
}

const linkIn = (out: string) => /http\S+\/invite\?code=[A-Za-z0-9_-]{43}/.exec(out)?.[0] ?? '';

describe('the reset command beside a running server', () => {
  let server: TestServer;
  let dataDir: string;

  beforeEach(async () => {
    server = await startTestServer({
      hasher: new PasswordHasher({ derive: fastDerive }),
      seed: (file) => {
        dataDir = dirname(file);
      },
    });
  });

  afterEach(() => server.close());

  it('prints a link with which the admin sets a new password', async () => {
    const admin = await setUpAdmin(server);
    await signUpRunner(server, admin, { name: 'Runner', password: 'runner password 1' });

    const { out, err, exitCode } = await runCommand(dataDir, server.url);
    expect({ err, exitCode }).toEqual({ err: '', exitCode: 0 });
    expect(out).toContain(ADMIN.name);
    const link = linkIn(out);
    expect(link.startsWith(`${server.url}/invite?code=`)).toBe(true);

    const browser = new Browser(server);
    const path = link.slice(server.url.length);
    expect((await browser.get(path)).status).toBe(200);
    const code = new URL(link).searchParams.get('code') ?? '';
    const password = 'a new admin password';
    expect((await browser.post('/invite', { code, password })).status).toBe(303);

    const signIn = async (tried: string) =>
      (await new Browser(server).post('/signin', { name: ADMIN.name, password: tried })).status;
    expect(await signIn(ADMIN.password)).toBe(401);
    expect(await signIn(password)).toBe(303);
    expect((await browser.get('/admin')).status).toBe(200);
    expect((await admin.get('/admin')).status).not.toBe(200);
    expect((await browser.get(path)).status).toBe(404);
  });

  it('says when the link expires, 48 hours from now, and what using it does', async () => {
    await setUpAdmin(server);
    const { out } = await runCommand(dataDir, server.url);
    const { created_at, expires_at } = server.db
      .prepare("SELECT created_at, expires_at FROM invites WHERE kind = 'reset'")
      .get() as { created_at: string; expires_at: string };
    expect(Date.parse(expires_at) - Date.parse(created_at)).toBe(48 * 3_600_000);
    expect(out).toContain(`until ${expires_at.slice(0, 16).replace('T', ' ')} UTC`);
    expect(out).toContain('disconnects every device and assistant');
    expect(out).toContain('calendar link');
  });

  it('replaces the link of an earlier run', async () => {
    await setUpAdmin(server);
    const status = async (out: string) =>
      (await new Browser(server).get(linkIn(out).slice(server.url.length))).status;
    const first = await runCommand(dataDir, server.url);
    const second = await runCommand(dataDir, server.url);
    expect(await status(first.out)).toBe(404);
    expect(await status(second.out)).toBe(200);
  });

  it('points to the setup link while there is no account', async () => {
    const { out, err, exitCode } = await runCommand(dataDir, server.url);
    expect({ out, exitCode }).toEqual({ out: '', exitCode: 1 });
    expect(err).toContain('No account yet');
    expect(err).toContain('setup link');
    expect(count(server.db, 'invites', "kind = 'reset'")).toBe(0);
    expect(count(server.db, 'invites', "kind = 'setup'")).toBe(1);
  });
});

describe('the reset command without a server', () => {
  let dataDir: string;

  beforeEach(() => {
    dataDir = mkdtempSync(join(tmpdir(), 'plansays-reset-'));
  });

  afterEach(() => rmSync(dataDir, { recursive: true, force: true }));

  it('says that there is no database, and makes none', async () => {
    const { out, err, exitCode } = await runCommand(dataDir, 'https://run.example.com');
    expect({ out, exitCode }).toEqual({ out: '', exitCode: 1 });
    expect(err).toContain(`No database in ${dataDir}`);
    expect(readdirSync(dataDir)).toEqual([]);
  });

  it('says in one line what is wrong with the settings', async () => {
    const { err, exitCode } = await runCommand(dataDir, 'http://run.example.com');
    expect(exitCode).toBe(1);
    expect(err).toBe(
      'Configuration error: PUBLIC_URL must start with https:// unless its host is localhost',
    );
  });

  it('says in one line that the database is from a newer server', async () => {
    const db = openDatabase(databaseFile(dataDir));
    db.exec('PRAGMA user_version = 999');
    db.close();
    const { err, exitCode } = await runCommand(dataDir, 'https://run.example.com');
    expect(exitCode).toBe(1);
    expect(err).toMatch(/^The database is at version 999, newer than this server.*$/);
  });
});
