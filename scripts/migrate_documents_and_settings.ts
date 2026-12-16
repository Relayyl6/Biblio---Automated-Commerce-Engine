import fs from 'node:fs/promises';
import path from 'node:path';
import postgres from 'postgres';

async function main() {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) throw new Error('DATABASE_URL is required');

  const migrationPath = path.resolve(
    'infra/migrations/011_documents_and_merchant_settings.sql',
  );
  const raw = await fs.readFile(migrationPath, 'utf8');

  const sql = postgres(databaseUrl, { max: 1, connect_timeout: 30 });
  try {
    await sql.unsafe(raw);
    const verified = await sql.unsafe(`
      SELECT table_name
      FROM information_schema.tables
      WHERE table_schema = 'public'
        AND table_name IN ('invoices', 'document_renders', 'merchant_staff')
      ORDER BY table_name
    `);
    console.log(
      'Migration 011 applied cleanly. Verified tables:',
      verified.map((r) => r.table_name),
    );
  } finally {
    await sql.end({ timeout: 5 }).catch(() => {});
  }
}

main().catch((err) => {
  console.error('Migration 011 failed:', err);
  process.exit(1);
});
