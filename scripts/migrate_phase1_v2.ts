import fs from 'node:fs/promises';
import path from 'node:path';
import postgres from 'postgres';

async function main() {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) throw new Error('DATABASE_URL is required');

  const migrationPath = path.resolve('infra/migrations/010_deterministic_ledger_and_outbox.sql');
  const raw = await fs.readFile(migrationPath, 'utf8');

  let sql: postgres.Sql | null = null;
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      sql = postgres(databaseUrl, { max: 1, connect_timeout: 30 });
      await sql.unsafe(raw);
      const verified = await sql.unsafe(`
        SELECT table_name
        FROM information_schema.tables
        WHERE table_schema = 'public'
          AND table_name IN ('order_events', 'ledger_postings', 'webhook_inbox', 'reconciliation_runs', 'reconciliation_mismatches')
        ORDER BY table_name
      `);
      console.log(
        'Migration 010 applied cleanly. Verified tables:',
        verified.map((r) => r.table_name),
      );
      return;
    } catch (err) {
      if (sql) await sql.end({ timeout: 2 }).catch(() => {});
      sql = null;
      if (attempt === 2) throw err;
      await new Promise((r) => setTimeout(r, 1200));
    } finally {
      if (sql) await sql.end({ timeout: 5 }).catch(() => {});
    }
  }
}

main().catch((err) => {
  console.error('Migration 010 failed:', err);
  process.exit(1);
});
