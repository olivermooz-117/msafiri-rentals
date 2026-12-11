import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createServer } from 'node:http';
import { app } from '../server.ts';
import { runMigrations, getAppliedMigrations } from '../server/migrate.ts';
import { getDbPool } from '../server/store.ts';
import { bootstrapTestDb, teardownTestDb, truncateTables } from './setup.ts';

let server: ReturnType<typeof createServer>;

beforeAll(async () => {
  process.env.DATABASE_URL = 'postgresql://msafiri:msafiri_dev_password@localhost:5432/msafiri_test';
  server = createServer(app);
  await bootstrapTestDb();
});

afterAll(async () => {
  server.close();
  await teardownTestDb();
});

describe('Database Migrations', () => {
  it('runs migrations successfully and records them', async () => {
    await truncateTables();
    // Clear schema_migrations to test from scratch
    await getDbPool().query('DELETE FROM schema_migrations');

    const applied = await runMigrations();
    expect(applied.length).toBeGreaterThan(0);

    const recorded = await getAppliedMigrations();
    expect(recorded.length).toBe(applied.length);
    for (const filename of applied) {
      expect(recorded).toContain(filename);
    }
  });

  it('does not re-apply already applied migrations (idempotent)', async () => {
    const before = await getAppliedMigrations();
    const applied = await runMigrations();
    expect(applied.length).toBe(0);
    const after = await getAppliedMigrations();
    expect(after).toEqual(before);
  });

  it('rolls back a failed migration completely', async () => {
    const pool = getDbPool();
    const beforeCount = (await getAppliedMigrations()).length;

    // Create a bad migration file that will fail
    const fs = await import('node:fs');
    const path = await import('node:path');
    const badFile = path.join(process.cwd(), 'server/migrations', 'zzz_bad_migration.sql');
    fs.writeFileSync(
      badFile,
      `CREATE TABLE nonexistent_ref (id INTEGER REFERENCES does_not_exist(id));`
    );

    let threw = false;
    try {
      await runMigrations();
    } catch {
      threw = true;
    }
    expect(threw).toBe(true);

    // The bad migration should NOT be recorded
    const afterCount = (await getAppliedMigrations()).length;
    expect(afterCount).toBe(beforeCount);

    // Clean up the bad migration file
    fs.unlinkSync(badFile);
  });

  it('validates dropoff_city independently from city', async () => {
    const result = await getDbPool().query<{ definition: string }>(
      `SELECT pg_get_constraintdef(oid) AS definition
       FROM pg_constraint
       WHERE conrelid = 'bookings'::regclass
         AND conname = 'bookings_dropoff_city_valid'`
    );

    expect(result.rows).toHaveLength(1);
    expect(result.rows[0].definition).toContain('dropoff_city');
    expect(result.rows[0].definition).toContain('Nairobi');
  });

  it('schema_migrations table exists and is queryable', async () => {
    const pool = getDbPool();
    const result = await pool.query(
      "SELECT count(*) FROM information_schema.tables WHERE table_name = 'schema_migrations'"
    );
    expect(Number(result.rows[0].count)).toBe(1);
  });

  it('migration 004 adds structured damage columns to inspection_checklists', async () => {
    const pool = getDbPool();
    const columns = await pool.query<{ column_name: string }>(
      `SELECT column_name FROM information_schema.columns
       WHERE table_name = 'inspection_checklists'
       AND column_name IN ('damage_reported', 'damage_category', 'damage_severity')
       ORDER BY column_name`
    );
    const names = columns.rows.map((r) => r.column_name);
    expect(names).toContain('damage_reported');
    expect(names).toContain('damage_category');
    expect(names).toContain('damage_severity');
  });

  it('migration 004 is idempotent (re-apply does not fail)', async () => {
    const applied = await runMigrations();
    expect(applied.length).toBe(0); // all already applied
  });
});
