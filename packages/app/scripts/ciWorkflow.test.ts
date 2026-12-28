import { readFileSync } from 'node:fs';

// Vitest runs in packages/app
const workflow = readFileSync('../../.github/workflows/ci.yml', 'utf8');
const [head = '', body = ''] = workflow.split(/^jobs:\n/m);
const jobs = Object.fromEntries(
  body.split(/^(?= {2}[a-z][\w-]*:\n)/m).map((job) => {
    // A comment above the next job belongs to that one
    const text = job.replace(/(?:\n {2}#.*|\n)+$/, '\n');
    return [/^ {2}([\w-]+):/.exec(text)?.[1] ?? '', text];
  }),
);
const having = (part: string | RegExp) =>
  Object.keys(jobs).filter((name) => jobs[name]?.match(part));
const ANDROID = ['android-plan', 'android-build', 'android-release'];

it('has the jobs that these tests speak of', () => {
  expect(Object.keys(jobs)).toEqual(['checks', 'e2e', 'android', 'release', ...ANDROID]);
});

it('gives the signing key to one job only', () => {
  expect(head).not.toContain('secrets');
  expect(having(/secrets/)).toEqual(['android-release']);
  expect(having(/^ {4}environment:/m)).toEqual(['android-release']);
  expect(jobs['android-release']).toContain('    environment: android-release\n');
});

it('never runs with the rights of main for code from elsewhere', () => {
  expect(head).toMatch(/^on:\n {2}pull_request:\n {2}push:\n {4}branches: \[main\]\n/m);
  expect(workflow).not.toMatch(/pull_request_target|workflow_run\b|workflow_call/);
  expect(head).toContain('permissions:\n  contents: read\n');
  expect(having('contents: write')).toEqual(['release', 'android-release']);
});

it('releases without waiting for an Android job', () => {
  expect(jobs['release']).toContain('needs: [checks, e2e]\n');
  expect(jobs['release']).not.toMatch(/android/i);
});

it('makes an Android download only when it is switched on, or on main by hand', () => {
  const condition = / {4}if: >-\n((?: {6}.*\n)+)/.exec(jobs['android-plan'] ?? '')?.[1];
  expect(condition?.replace(/\s+/g, ' ').trim()).toBe(
    "!cancelled() && github.ref == 'refs/heads/main' && " +
      "needs.checks.result == 'success' && needs.e2e.result == 'success' && needs.android.result == 'success' && " +
      "((github.event_name == 'push' && vars.ANDROID_DOWNLOAD == 'on' && needs.release.result == 'success') || " +
      "github.event_name == 'workflow_dispatch')",
  );
  expect(jobs['android-build']).toContain(
    "if: ${{ !cancelled() && needs.android-plan.outputs.build == 'true' }}\n",
  );
  expect(jobs['android-release']).toContain(
    "if: ${{ !cancelled() && needs.android-build.result == 'success' }}\n",
  );
});

it.each(ANDROID)('uses only pinned actions and keeps nothing in a cache: %s', (name) => {
  const job = jobs[name] ?? '';
  const uses = [...job.matchAll(/uses: (.*)/g)].map(([, action]) => action);
  expect(uses).not.toEqual([]);
  for (const action of uses)
    expect(action).toMatch(/^actions\/[\w-]+@[0-9a-f]{40} # v\d+\.\d+\.\d+$/);
  expect(job).not.toMatch(/^ +cache:/m);
  const checkouts = uses.filter((action) => action?.startsWith('actions/checkout@'));
  expect(job.match(/persist-credentials: false/g)).toHaveLength(checkouts.length);
});

it('runs only its own script where the key is, and where the commit is chosen', () => {
  for (const name of ['android-plan', 'android-release']) {
    const commands = [...(jobs[name] ?? '').matchAll(/ run: (.*)/g)].map(([, command]) => command);
    expect(commands).not.toEqual([]);
    for (const command of commands)
      expect(command).toMatch(/^node packages\/app\/scripts\/androidRelease\.ts /);
  }
});

it('puts no value of an expression into a command', () => {
  for (const name of ANDROID) {
    const commands = [
      ...(jobs[name] ?? '').matchAll(/ run: (?:\|\n((?: {10}.*\n|\n)+)|(.*))/g),
    ].map(([, block, line]) => block ?? line);
    expect(commands).not.toEqual([]);
    for (const command of commands) expect(command).not.toContain('${{');
  }
});

it('gives the certificate to both steps that check an APK', () => {
  const steps = (jobs['android-release'] ?? '').split(/^ {6}- /m);
  const checking = steps.filter((step) => /androidRelease\.ts (check|upload) /.test(step));
  expect(checking).toHaveLength(2);
  for (const step of checking) {
    expect(step).toContain('ANDROID_CERT_SHA256: ${{ vars.ANDROID_CERT_SHA256 }}');
    expect(step).not.toContain('secrets.');
  }
});
