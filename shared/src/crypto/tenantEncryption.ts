import crypto from "crypto";

const ENC_PREFIX = "enc:v1:";
const IV_LENGTH = 12;
const AUTH_TAG_LENGTH = 16;

function getMasterKeyBuffer(): Buffer {
  const raw =
    process.env.ENCRYPTION_MASTER_KEY?.trim() ||
    process.env.JWT_SECRET?.trim() ||
    "";
  if (!raw) {
    if (process.env.NODE_ENV === "production") {
      throw new Error(
        "[tenantEncryption] FATAL: ENCRYPTION_MASTER_KEY (or JWT_SECRET) must be set in production",
      );
    }
    return crypto.createHash("sha256").update("biblio-dev-encryption-master-key").digest();
  }
  return crypto.createHash("sha256").update(raw).digest();
}

/**
 * Derives an isolated 32-byte AES-256 key per tenant via HKDF-SHA256.
 * Ciphertext encrypted for tenant A can never be decrypted under tenant B.
 */
function deriveTenantKey(tenantId: string): Buffer {
  const master = getMasterKeyBuffer();
  const info = Buffer.from(`biblio:tenant-dek:v1:${tenantId}`, "utf8");
  const salt = Buffer.from("biblio-hkdf-salt-v1", "utf8");
  return Buffer.from(crypto.hkdfSync("sha256", master, salt, info, 32));
}

export function encryptTenantSecret(tenantId: string, plaintext: string): string {
  const key = deriveTenantKey(tenantId);
  const iv = crypto.randomBytes(IV_LENGTH);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv, {
    authTagLength: AUTH_TAG_LENGTH,
  });
  const encrypted = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${ENC_PREFIX}${Buffer.concat([iv, tag, encrypted]).toString("base64")}`;
}

/**
 * Decrypts a tenant-scoped AES-256-GCM ciphertext.
 * Transparently passes through legacy unencrypted payloads (not prefixed with `enc:v1:`)
 * so existing sessions migrate seamlessly on next write.
 */
export function decryptTenantSecret(tenantId: string, stored: string): string {
  if (!stored || !stored.startsWith(ENC_PREFIX)) {
    return stored;
  }
  const key = deriveTenantKey(tenantId);
  const payload = Buffer.from(stored.slice(ENC_PREFIX.length), "base64");
  if (payload.length < IV_LENGTH + AUTH_TAG_LENGTH) {
    throw new Error("[tenantEncryption] Corrupted ciphertext payload");
  }
  const iv = payload.subarray(0, IV_LENGTH);
  const tag = payload.subarray(IV_LENGTH, IV_LENGTH + AUTH_TAG_LENGTH);
  const ciphertext = payload.subarray(IV_LENGTH + AUTH_TAG_LENGTH);

  const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv, {
    authTagLength: AUTH_TAG_LENGTH,
  });
  decipher.setAuthTag(tag);
  const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  return decrypted.toString("utf8");
}

export function isEncryptedTenantSecret(val: string | null | undefined): boolean {
  return Boolean(val && val.startsWith(ENC_PREFIX));
}
