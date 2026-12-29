import { sql } from "../clients.js";

/**
 * Durable PostgreSQL-backed OTP store (0 Redis commands).
 * Ensures merchant login, email OTP fallback, and OTP lockout work cleanly
 * even when Upstash Redis Free Tier quota is exhausted.
 */

let ensureTablePromise: Promise<void> | null = null;

export function ensureAuthOtpsTable(): Promise<void> {
  if (!ensureTablePromise) {
    ensureTablePromise = (async () => {
      await sql`
        CREATE TABLE IF NOT EXISTS auth_otps (
          otp_key TEXT PRIMARY KEY,
          code_hash TEXT NOT NULL,
          attempts INT NOT NULL DEFAULT 0,
          expires_at TIMESTAMPTZ NOT NULL,
          cooldown_until TIMESTAMPTZ,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `;
      await sql`
        CREATE INDEX IF NOT EXISTS idx_auth_otps_expires
        ON auth_otps (expires_at)
      `;
    })().catch((err) => {
      ensureTablePromise = null;
      throw err;
    });
  }
  return ensureTablePromise;
}

export async function isOtpInCooldown(cooldownKey: string): Promise<boolean> {
  await ensureAuthOtpsTable();
  const rows = await sql<{ in_cooldown: boolean }[]>`
    SELECT (cooldown_until IS NOT NULL AND cooldown_until > NOW()) AS in_cooldown
    FROM auth_otps
    WHERE otp_key = ${cooldownKey}
    LIMIT 1
  `;
  return Boolean(rows[0]?.in_cooldown);
}

export async function saveOtpWithCooldown(params: {
  otpKeys: string[];
  codeHashes: string[];
  cooldownKey: string;
  ttlSeconds: number;
  cooldownSeconds: number;
}): Promise<void> {
  await ensureAuthOtpsTable();
  const { otpKeys, codeHashes, cooldownKey, ttlSeconds, cooldownSeconds } = params;

  // Opportunistic prune of expired OTP rows
  await sql`DELETE FROM auth_otps WHERE expires_at <= NOW() AND (cooldown_until IS NULL OR cooldown_until <= NOW())`.catch(() => {});

  // Set cooldown row
  await sql`
    INSERT INTO auth_otps (otp_key, code_hash, attempts, expires_at, cooldown_until, updated_at)
    VALUES (
      ${cooldownKey},
      'cooldown',
      0,
      NOW() + (${Math.max(cooldownSeconds, ttlSeconds)} * INTERVAL '1 second'),
      NOW() + (${cooldownSeconds} * INTERVAL '1 second'),
      NOW()
    )
    ON CONFLICT (otp_key) DO UPDATE SET
      cooldown_until = NOW() + (${cooldownSeconds} * INTERVAL '1 second'),
      expires_at = NOW() + (${Math.max(cooldownSeconds, ttlSeconds)} * INTERVAL '1 second'),
      updated_at = NOW()
  `;

  // Store hashed OTP entries (reset attempts to 0)
  for (let i = 0; i < otpKeys.length; i++) {
    await sql`
      INSERT INTO auth_otps (otp_key, code_hash, attempts, expires_at, updated_at)
      VALUES (
        ${otpKeys[i]},
        ${codeHashes[i]},
        0,
        NOW() + (${ttlSeconds} * INTERVAL '1 second'),
        NOW()
      )
      ON CONFLICT (otp_key) DO UPDATE SET
        code_hash = EXCLUDED.code_hash,
        attempts = 0,
        expires_at = EXCLUDED.expires_at,
        updated_at = NOW()
    `;
  }
}

export async function getOtpEntries(keys: string[]): Promise<Map<string, { codeHash: string; attempts: number }>> {
  const result = new Map<string, { codeHash: string; attempts: number }>();
  if (keys.length === 0) return result;
  await ensureAuthOtpsTable();

  const rows = await sql<{ otp_key: string; code_hash: string; attempts: number }[]>`
    SELECT otp_key, code_hash, attempts
    FROM auth_otps
    WHERE otp_key = ANY(${keys})
      AND expires_at > NOW()
  `;
  for (const r of rows) {
    result.set(r.otp_key, { codeHash: r.code_hash, attempts: Number(r.attempts) || 0 });
  }
  return result;
}

export async function recordOtpFailure(attemptKey: string, ttlSeconds: number): Promise<number> {
  await ensureAuthOtpsTable();
  const rows = await sql<{ attempts: number }[]>`
    INSERT INTO auth_otps (otp_key, code_hash, attempts, expires_at, updated_at)
    VALUES (
      ${attemptKey},
      'attempts',
      1,
      NOW() + (${ttlSeconds} * INTERVAL '1 second'),
      NOW()
    )
    ON CONFLICT (otp_key) DO UPDATE SET
      attempts = auth_otps.attempts + 1,
      expires_at = GREATEST(auth_otps.expires_at, NOW() + (${ttlSeconds} * INTERVAL '1 second')),
      updated_at = NOW()
    RETURNING attempts
  `;
  return Number(rows[0]?.attempts ?? 1);
}

export async function consumeOtpEntries(keys: string[]): Promise<void> {
  if (keys.length === 0) return;
  await ensureAuthOtpsTable();
  await sql`DELETE FROM auth_otps WHERE otp_key = ANY(${keys})`;
}
