import crypto from "node:crypto";
import { sql, jsonb } from "../clients.js";
import { encryptTenantSecret, decryptTenantSecret } from "../crypto/tenantEncryption.js";

export const ALL_ADMIN_PERMISSIONS = [
  "health.view",
  "health.control",
  "merchants.view",
  "merchants.manage",
  "interactions.view",
  "interactions.export",
  "revenue.view",
  "billing.view",
  "billing.manage",
  "billing.refund",
  "pricing.manage",
  "telemetry.view",
  "costs.view",
  "costs.manage",
  "email.draft",
  "email.send",
  "promotions.manage",
  "announcements.manage",
  "settings.view",
  "settings.write",
  "audit.view",
  "admins.manage",
] as const;

export const TWO_FACTOR_REQUIRED_PERMISSIONS = new Set([
  "interactions.view",
  "email.send",
  "costs.manage",
  "billing.manage",
  "billing.refund",
  "pricing.manage",
]);

const COMMON_WEAK_PASSWORDS = new Set([
  "password1234",
  "123456789012",
  "admin1234567",
  "biblio123456",
  "qwerty123456",
]);

export function validateAdminPasswordPolicy(password: string): string | null {
  if (!password || password.length < 12) {
    return "Admin password must be at least 12 characters.";
  }
  if (COMMON_WEAK_PASSWORDS.has(password.toLowerCase())) {
    return "This password is too common or known breached.";
  }
  return null;
}

export function hashAdminPassword(password: string): string {
  const argon2Sync = (crypto as any).argon2Sync as
    | ((algo: string, opts: { message: string; nonce: Buffer; parallelism: number; tagLength: number; memory: number; passes: number }) => Buffer)
    | undefined;
  if (typeof argon2Sync === "function") {
    const salt = crypto.randomBytes(16);
    const derived = argon2Sync("argon2id", {
      message: password,
      nonce: salt,
      parallelism: 1,
      tagLength: 32,
      memory: 16384,
      passes: 2,
    });
    return `argon2id:${salt.toString("hex")}:${derived.toString("hex")}`;
  }
  const salt = crypto.randomBytes(16).toString("hex");
  const derived = crypto.scryptSync(password, salt, 64).toString("hex");
  return `scrypt:${salt}:${derived}`;
}

export function verifyAdminPassword(password: string, storedHash: string): boolean {
  const parts = String(storedHash || "").split(":");
  if (parts.length !== 3) return false;
  const [algo, saltHex, hexDigest] = parts;
  const expected = Buffer.from(hexDigest, "hex");
  const argon2Sync = (crypto as any).argon2Sync as
    | ((algo: string, opts: { message: string; nonce: Buffer; parallelism: number; tagLength: number; memory: number; passes: number }) => Buffer)
    | undefined;
  if (algo === "argon2id" && typeof argon2Sync === "function") {
    const derived = argon2Sync("argon2id", {
      message: password,
      nonce: Buffer.from(saltHex, "hex"),
      parallelism: 1,
      tagLength: expected.length || 32,
      memory: 16384,
      passes: 2,
    });
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  }
  if (algo === "scrypt") {
    const derived = crypto.scryptSync(password, saltHex, 64);
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  }
  return false;
}

export async function consumeAdminRecoveryCode(adminId: string, candidateCode: string): Promise<boolean> {
  const clean = String(candidateCode || "").trim().toUpperCase();
  if (!clean) return false;
  const candidateHash = hashSessionToken(clean);
  const [row] = await sql<{ recovery_codes_hash: string[] }[]>`
    SELECT recovery_codes_hash FROM admin_users WHERE id = ${adminId}::uuid LIMIT 1
  `.catch(() => []);
  const hashes = Array.isArray(row?.recovery_codes_hash) ? row.recovery_codes_hash : [];
  const idx = hashes.findIndex((h) => h === candidateHash);
  if (idx === -1) return false;
  const remaining = hashes.filter((_, i) => i !== idx);
  await sql`
    UPDATE admin_users SET recovery_codes_hash = ${jsonb(remaining)}, updated_at = NOW() WHERE id = ${adminId}::uuid
  `;
  return true;
}

export async function checkAndRecordAdminDevice(params: {
  adminId: string;
  ip?: string | null;
  userAgent?: string | null;
}): Promise<{ isNewDevice: boolean; fingerprint: string }> {
  const raw = `${params.ip || "unknown"}::${params.userAgent || "unknown"}`;
  const fingerprint = crypto.createHash("sha256").update(raw).digest("hex").slice(0, 32);
  const existing = await sql<{ id: string }[]>`
    SELECT id FROM admin_known_devices
    WHERE admin_id = ${params.adminId}::uuid AND device_fingerprint = ${fingerprint}
    LIMIT 1
  `.catch(() => []);

  if (existing.length > 0) {
    await sql`
      UPDATE admin_known_devices
      SET last_seen_at = NOW(), last_ip = ${params.ip ?? null}, user_agent = ${params.userAgent ?? null}
      WHERE id = ${existing[0].id}::uuid
    `.catch(() => {});
    return { isNewDevice: false, fingerprint };
  }

  const countRows = await sql<{ c: number }[]>`
    SELECT COUNT(*)::int AS c FROM admin_known_devices WHERE admin_id = ${params.adminId}::uuid
  `.catch(() => [{ c: 0 }]);

  await sql`
    INSERT INTO admin_known_devices (admin_id, device_fingerprint, last_ip, user_agent)
    VALUES (${params.adminId}::uuid, ${fingerprint}, ${params.ip ?? null}, ${params.userAgent ?? null})
    ON CONFLICT (admin_id, device_fingerprint) DO NOTHING
  `.catch(() => {});

  return { isNewDevice: (countRows[0]?.c ?? 0) > 0, fingerprint };
}

// ─── RFC 6238 TOTP (30-second step, base32 secret) ───────────────────────────

const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

export function generateTotpSecretBase32(): string {
  const bytes = crypto.randomBytes(20);
  let bits = 0;
  let value = 0;
  let output = "";
  for (const b of bytes) {
    value = (value << 8) | b;
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  return output;
}

function decodeBase32(base32: string): Buffer {
  const clean = base32.toUpperCase().replace(/[^A-Z2-7]/g, "");
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const ch of clean) {
    const idx = BASE32_ALPHABET.indexOf(ch);
    if (idx === -1) continue;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

export function computeTotpCode(secretBase32: string, stepOffset = 0, timestampMs = Date.now()): string {
  const counter = Math.floor(timestampMs / 1000 / 30) + stepOffset;
  const buf = Buffer.alloc(8);
  buf.writeBigInt64BE(BigInt(counter));
  const hmac = crypto.createHmac("sha1", decodeBase32(secretBase32)).update(buf).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const codeInt = ((hmac[offset] & 0x7f) << 24) | ((hmac[offset + 1] & 0xff) << 16) | ((hmac[offset + 2] & 0xff) << 8) | (hmac[offset + 3] & 0xff);
  return String(codeInt % 1_000_000).padStart(6, "0");
}

export function verifyTotpCode(secretBase32: string, candidate: string): boolean {
  const clean = String(candidate || "").trim();
  if (!/^\d{6}$/.test(clean)) return false;
  for (const offset of [-1, 0, 1]) {
    const expected = computeTotpCode(secretBase32, offset);
    if (crypto.timingSafeEqual(Buffer.from(clean), Buffer.from(expected))) {
      return true;
    }
  }
  return false;
}

export function hashSessionToken(rawToken: string): string {
  return crypto.createHash("sha256").update(rawToken).digest("hex");
}

export function hasAdminPermission(admin: { role: string; permissions: string[] }, perm: string): boolean {
  if (admin.role === "super_admin") return true;
  return Array.isArray(admin.permissions) && admin.permissions.includes(perm);
}

export function requiresTwoFactor(admin: { role: string; permissions: string[] }): boolean {
  if (admin.role === "super_admin") return true;
  return (admin.permissions || []).some((p) => TWO_FACTOR_REQUIRED_PERMISSIONS.has(p));
}

export async function ensureSeedSuperAdmin(): Promise<{ seeded: boolean; email?: string }> {
  const [existing] = await sql<{ count: number }[]>`SELECT COUNT(*)::int AS count FROM admin_users`.catch(() => [{ count: 0 }]);
  if ((existing?.count ?? 0) > 0) return { seeded: false };

  const seedEmail = (process.env.ADMIN_SEED_EMAIL || "oseghaleleonard39@gmail.com").trim().toLowerCase();
  const seedPassword = process.env.ADMIN_SEED_PASSWORD?.trim();
  if (!seedPassword || seedPassword.length < 12) return { seeded: false };

  const hash = hashAdminPassword(seedPassword);
  await sql`
    INSERT INTO admin_users (email, name, password_hash, role, permissions, must_change_password, status)
    VALUES (${seedEmail}, 'Biblo Super Admin', ${hash}, 'super_admin', ${jsonb([...ALL_ADMIN_PERMISSIONS])}, true, 'active')
    ON CONFLICT (email) DO NOTHING
  `;
  return { seeded: true, email: seedEmail };
}

export async function writeAdminAuditLog(params: {
  adminId?: string | null;
  adminEmail?: string | null;
  action: string;
  target?: string | null;
  oldValue?: unknown;
  newValue?: unknown;
  reason?: string | null;
  sourceIp?: string | null;
}): Promise<string | null> {
  const rows = await sql<{ id: string }[]>`
    INSERT INTO admin_audit_log (admin_id, admin_email, action, target, old_value, new_value, reason, source_ip, outcome)
    VALUES (
      ${params.adminId ?? null}::uuid,
      ${params.adminEmail ?? null},
      ${params.action},
      ${params.target ?? null},
      ${params.oldValue !== undefined ? jsonb(params.oldValue) : null},
      ${params.newValue !== undefined ? jsonb(params.newValue) : null},
      ${params.reason ?? null},
      ${params.sourceIp ?? null},
      'pending'
    )
    RETURNING id
  `.catch(() => []);
  return rows[0]?.id ?? null;
}

export async function finalizeAdminAuditLog(id: string | null, outcome: "success" | "failed", newValue?: unknown) {
  if (!id) return;
  await sql`
    UPDATE admin_audit_log
    SET outcome = ${outcome},
        new_value = COALESCE(${newValue !== undefined ? jsonb(newValue) : null}, new_value)
    WHERE id = ${id}::uuid
  `.catch(() => {});
}

export function encryptAdminTotpSecret(adminId: string, secretBase32: string): string {
  return encryptTenantSecret(`admin:${adminId}`, secretBase32);
}

export function decryptAdminTotpSecret(adminId: string, payload: string): string {
  return decryptTenantSecret(`admin:${adminId}`, payload);
}
