import { existsSync } from 'node:fs';
import { ConfigError, loadConfig } from './config.js';
import {
  DatabaseTooNewError,
  OldTrainingDataError,
  UnclearDatabaseError,
  databaseFile,
  openDatabase,
} from './db.js';
import { createResetLink, linkAddress } from './invites.js';

// Run by hand in the server's container, also while the server runs. What it prints goes to the
// terminal and not to the server's log.

class NoAdminError extends Error {
  override name = 'NoAdminError';
}

function main(): void {
  const { publicUrl, dataDir } = loadConfig(process.env);
  const file = databaseFile(dataDir);
  if (!existsSync(file)) {
    throw new NoAdminError(
      `No database in ${dataDir}. Run this in the server's container, after the server's first start.`,
    );
  }
  const db = openDatabase(file);
  try {
    const admin = db.prepare('SELECT id, name FROM accounts WHERE is_admin = 1').get() as
      { id: number; name: string } | undefined;
    if (!admin) {
      throw new NoAdminError(
        "No account yet. Create the admin with the setup link in the server's log.",
      );
    }
    const link = createResetLink(db, admin.id, admin.id, new Date());
    const expires = link.expiresAt.toISOString().slice(0, 16).replace('T', ' ');
    console.log(`Open this link to choose a new password for ${admin.name}, the admin:

${linkAddress(publicUrl, link)}

It works once, until ${expires} UTC, and replaces any earlier reset link. Keep it to yourself.
Setting the new password signs ${admin.name} out everywhere, disconnects every device and assistant
connected to the account, and removes its calendar link.`);
  } finally {
    db.close();
  }
}

try {
  main();
} catch (e) {
  if (e instanceof ConfigError) console.error(`Configuration error: ${e.message}`);
  else if (
    e instanceof NoAdminError ||
    e instanceof DatabaseTooNewError ||
    e instanceof OldTrainingDataError ||
    e instanceof UnclearDatabaseError
  ) {
    console.error(e.message);
  } else throw e;
  process.exitCode = 1;
}
