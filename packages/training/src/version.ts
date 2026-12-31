// Goes up when what phone and server exchange changes, never for a release
export const SYNC_VERSION = '0.13.0';

// The x.y.z a version starts with
export const VERSION = /^(\d+)\.(\d+)\.(\d+)/;

// Whether v is an x.y.z version of at least minimum; anything else is not
export function isAtLeast(v: unknown, minimum: string): boolean {
  const a = typeof v === 'string' ? VERSION.exec(v) : null;
  const b = VERSION.exec(minimum);
  if (!a || !b) return false;
  for (let i = 1; i <= 3; i++) {
    const d = Number(a[i]) - Number(b[i]);
    if (d !== 0) return d > 0;
  }
  return true;
}

// The product version, with the commit of a build between releases
export function versionLabel(version: string, commit: string | undefined): string {
  return commit && /^[0-9a-f]{8,40}$/.test(commit) ? `${version}+${commit.slice(0, 8)}` : version;
}
