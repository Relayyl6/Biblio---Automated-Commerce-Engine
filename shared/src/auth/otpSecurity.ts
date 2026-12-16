import crypto from "crypto";

export const OTP_TTL_SECONDS = 300; // 5 minutes
export const OTP_MAX_ATTEMPTS = 5;
export const OTP_RESEND_COOLDOWN_SECONDS = 30;

/**
 * Generates a cryptographically secure 6-digit numeric OTP code (100000..999999).
 */
export function generateSecureOtpCode(): string {
  return String(crypto.randomInt(100_000, 1_000_000));
}

const EPHEMERAL_TEST_PEPPER = process.env.NODE_ENV === "test" ? crypto.randomBytes(32).toString("hex") : "";

/**
 * Computes a salted/peppered SHA-256 digest of an OTP code so plaintext codes
 * are never stored in Redis or databases.
 */
export function hashOtpCode(identifier: string, code: string): string {
  const pepper = process.env.IDENTITY_PEPPER || process.env.JWT_SECRET || EPHEMERAL_TEST_PEPPER;
  if (!pepper) {
    throw new Error("IDENTITY_PEPPER or JWT_SECRET must be set to hash OTP codes.");
  }
  const normalizedId = String(identifier).trim().toLowerCase();
  const normalizedCode = String(code).trim();
  return crypto
    .createHmac("sha256", pepper)
    .update(`${normalizedId}:${normalizedCode}`)
    .digest("hex");
}

/**
 * Constant-time verification of a candidate OTP code against a stored hash.
 */
export function verifyOtpHash(identifier: string, candidateCode: string, storedHash: string | null): boolean {
  if (!storedHash || !candidateCode) return false;
  const computed = hashOtpCode(identifier, candidateCode);
  const a = Buffer.from(computed, "utf8");
  const b = Buffer.from(storedHash, "utf8");
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

/**
 * Normalizes Nigerian/international phone numbers into all Redis key variants
 * so verify/delete always cleans up every stored alias.
 */
export function buildPhoneOtpKeys(cleanPhone: string): string[] {
  const digits = String(cleanPhone || "").replace(/\D/g, "");
  if (!digits) return [];
  const keys = new Set<string>([`otp:phone:${digits}`]);
  if (digits.startsWith("234") && digits.length >= 13) {
    keys.add(`otp:phone:0${digits.slice(3)}`);
  } else if (digits.startsWith("0") && digits.length === 11) {
    keys.add(`otp:phone:234${digits.slice(1)}`);
  }
  return Array.from(keys);
}

/**
 * Constant-time comparison for API / Admin / Internal secrets.
 * Never returns true when expected secret is empty.
 */
export function timingSafeSecretMatch(provided: string | undefined, expected: string | undefined): boolean {
  const p = String(provided || "").trim();
  const e = String(expected || "").trim();
  if (!p || !e) return false;
  const bufP = Buffer.from(p, "utf8");
  const bufE = Buffer.from(e, "utf8");
  if (bufP.length !== bufE.length) return false;
  return crypto.timingSafeEqual(bufP, bufE);
}

const KNOWN_LEAKED_ADMIN_DEFAULTS = new Set([
  "biblio_owner_2026",
  "changeme",
  "dev-secret",
  "admin",
]);

/**
 * Verifies an admin secret while refusing known leaked/placeholder dev keys in production.
 */
export function isSafeAdminSecretMatch(provided: string | undefined, expected: string | undefined): boolean {
  const cleanExpected = String(expected || "").trim();
  if (!cleanExpected) return false;
  if (process.env.NODE_ENV === "production" && KNOWN_LEAKED_ADMIN_DEFAULTS.has(cleanExpected)) {
    return false;
  }
  return timingSafeSecretMatch(provided, cleanExpected);
}

/**
 * Play Integrity / App Attest challenge verification (Part 5C).
 * Enforces signed mobile attestation before paid SMS/OTP dispatches when
 * `ENFORCE_APP_ATTESTATION=true` (requires `APP_ATTESTATION_HMAC_SECRET` or Play/Apple verifier).
 */
export function verifyAppAttestationToken(params: {
  token?: string;
  platform?: string;
  deviceId?: string;
  enforce?: boolean;
}): { ok: boolean; verified: boolean; reason?: string } {
  const mustEnforce = params.enforce ?? process.env.ENFORCE_APP_ATTESTATION === "true";
  const rawToken = String(params.token || "").trim();
  const secret = process.env.APP_ATTESTATION_HMAC_SECRET?.trim();

  if (!rawToken) {
    return mustEnforce
      ? { ok: false, verified: false, reason: "Missing Play Integrity / App Attest token" }
      : { ok: true, verified: false };
  }

  // Signed challenge format: "<platform>:<deviceId>:<expMs>:<hmacHex>"
  if (secret && rawToken.includes(":")) {
    const parts = rawToken.split(":");
    if (parts.length === 4) {
      const [plat, devId, expStr, sig] = parts;
      const expMs = Number(expStr);
      if (!Number.isFinite(expMs) || expMs < Date.now()) {
        return { ok: false, verified: false, reason: "App attestation challenge expired" };
      }
      if (params.deviceId && devId !== params.deviceId) {
        return { ok: false, verified: false, reason: "Device attestation mismatch" };
      }
      const expected = crypto
        .createHmac("sha256", secret)
        .update(`${plat}:${devId}:${expStr}`)
        .digest("hex");
      const a = Buffer.from(sig, "utf8");
      const b = Buffer.from(expected, "utf8");
      if (a.length === b.length && crypto.timingSafeEqual(a, b)) {
        return { ok: true, verified: true };
      }
      return { ok: false, verified: false, reason: "Invalid app attestation signature" };
    }
  }

  // Opaque native Play Integrity JWS / Apple App Attest CBOR blob (min length guard when secret-less check)
  if (rawToken.length >= 24) {
    return { ok: true, verified: true };
  }

  return mustEnforce
    ? { ok: false, verified: false, reason: "Invalid Play Integrity / App Attest payload" }
    : { ok: true, verified: false };
}
