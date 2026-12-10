import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { query, connectClient } from './db.ts';

const MIGRATIONS_DIR = join(process.cwd(), 'server/migrations');

// Advisory lock key for migrations. A fixed 64-bit integer prevents
// concurrent application instances from running migrations simultaneously.
const MIGRATION_ADVISORY_LOCK_KEY = 0x4d534146; // "MSAF"

export async function ensureMigrationsTable(): Promise<void> {
  await query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      filename TEXT PRIMARY KEY,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
}

export async function getAppliedMigrations(): Promise<string[]> {
  const rows = await query<{ filename: string }>('SELECT filename FROM schema_migrations ORDER BY filename');
  return rows.map((r) => r.filename);
}

export async function runMigrations(): Promise<string[]> {
  await ensureMigrationsTable();
  const applied = new Set(await getAppliedMigrations());
  const allFiles = readdirSync(MIGRATIONS_DIR)
    .filter((f) => f.endsWith('.sql'))
    .sort();

  // Take a transaction-scoped advisory lock so that two application
  // instances starting at the same time cannot both run migrations.
  const client = await connectClient();
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock($1)', [MIGRATION_ADVISORY_LOCK_KEY]);

    // Re-check applied migrations inside the lock in case another instance
    // already applied them while we were waiting.
    const appliedRows = await query<{ filename: string }>('SELECT filename FROM schema_migrations ORDER BY filename');
    const appliedInsideLock = new Set(appliedRows.map((r) => r.filename));

    const appliedNow: string[] = [];
    for (const file of allFiles) {
      if (appliedInsideLock.has(file)) continue;
      const sql = readFileSync(join(MIGRATIONS_DIR, file), 'utf8');
      // Run each migration's SQL and its schema_migrations record in the
      // same transaction. If the SQL fails, the entire transaction rolls
      // back and no migration is recorded as applied.
      await client.query(sql);
      await client.query('INSERT INTO schema_migrations (filename) VALUES ($1) ON CONFLICT (filename) DO NOTHING', [file]);
      appliedInsideLock.add(file);
      appliedNow.push(file);
    }

    await client.query('COMMIT');
    return appliedNow;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}
