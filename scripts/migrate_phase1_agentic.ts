import fs from 'node:fs/promises';
import path from 'node:path';
import postgres from 'postgres';

async function main() {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) {
    throw new Error('DATABASE_URL is required');
  }

  const sql = postgres(databaseUrl, { max: 1, connect_timeout: 25 });
  try {
    const migrationPath = path.resolve('infra/migrations/009_agentic_layer_phase1.sql');
    const raw = await fs.readFile(migrationPath, 'utf8');

    // Split statements cleanly; run ALTER TYPE outside any explicit transaction block.
    const statements = raw
      .split(/;\s*(?:\r?\n|$)/)
      .map((s) =>
        s
          .split(/\r?\n/)
          .filter((line) => !line.trim().startsWith('--'))
          .join('\n')
          .trim(),
      )
      .filter(Boolean);

    for (const stmt of statements) {
      await sql.unsafe(stmt);
    }

    const check = await sql.unsafe(`
      SELECT table_name
      FROM information_schema.tables
      WHERE table_schema = 'public'
        AND table_name IN ('idempotency_keys', 'order_attempts', 'order_agent_traces')
      ORDER BY table_name
    `);
    console.log(
      `Applied migration ${path.basename(migrationPath)} (${statements.length} statements). Verified tables:`,
      check.map((r) => r.table_name),
    );
  } finally {
    await sql.end({ timeout: 5 });
  }
}

main().catch((err) => {
  console.error('Migration failed:', err);
  process.exit(1);
});
