// core/baileys-gateway/src/sessionManager.ts
//
// WHAT THIS FILE DOES:
// Manages one persistent Baileys WebSocket session per vendor. Each vendor
// runs their OWN dedicated WhatsApp number (the "business line"). This module
// spins up the socket, persists auth state to Redis (L1) and PostgreSQL (L2 durable),
// handles reconnects with exponential backoff and disconnect code specialization,
// manages message deduplication and retry-counter storms, and routes every
// inbound message to the classifier.
//
// DISCONNECT CODE SPECIFICATION:
// - 401 (loggedOut): Session invalidated on phone. Clean creds, mark logged_out, do not reconnect.
// - 403 (forbidden): Account banned or unauthorized. Mark logged_out/banned, do not thrash reconnects.
// - 408 (timedOut): Transient network timeout. Exponential backoff reconnect.
// - 411 (multideviceMismatch): Multi-device state mismatch. Invalidate in-memory cache and re-sync.
// - 428 (connectionClosed): Precondition required / normal socket close. Exponential backoff reconnect.
// - 440 (connectionReplaced): Session opened elsewhere. Paced 30s delay; halts after 3 consecutive conflicts.
// - 500 (badSession): Often transient on flaky networks — preserve creds, retry up to 5x with backoff before pausing for manual relink.
// - 515 (restartRequired): Pairing / handshake step. Reconnect quickly (250ms) to finalize.
//
// CRYPTOGRAPHIC STORAGE INTEGRITY:
// - All creds/keys mutations pass through a per-vendor serializeVendorWrite queue (FIFO lock).
// - Redis and PostgreSQL key deserialization guarantees no null/undefined Signal keys.
// - getMessage() returns undefined on cache miss (never empty conversation), preventing retry loops.
// - msgRetryCounterCache prevents retry storms on failed message delivery.

import makeWASocketDefault, {
  makeWASocket as makeWASocketNamed,
  DisconnectReason,
  makeCacheableSignalKeyStore,
  BufferJSON,
  initAuthCreds,
  fetchLatestBaileysVersion,
  jidNormalizedUser,
  type WASocket,
  type AuthenticationCreds,
  type CacheStore,
} from "@whiskeysockets/baileys";

const resolveMakeWASocket = (): typeof makeWASocketNamed => {
  if (typeof makeWASocketNamed === "function") return makeWASocketNamed;
  if (typeof makeWASocketDefault === "function") return makeWASocketDefault;
  const nested = (makeWASocketDefault as any)?.makeWASocket ?? (makeWASocketDefault as any)?.default;
  if (typeof nested === "function") return nested;
  throw new Error("Could not resolve makeWASocket function from @whiskeysockets/baileys");
};
import { encryptTenantSecret, decryptTenantSecret } from "@ace/shared/crypto/tenantEncryption.js";
import os from "os";

const WORKER_ID = `${os.hostname()}-${process.pid}`;
const SESSION_LEASE_TTL_SEC = 60;
const HEARTBEAT_TTL_SEC = 90;
const HEARTBEAT_INTERVAL_MS = 20_000;
const MAX_SESSIONS_PER_WORKER = Number(process.env.BAILEYS_MAX_SESSIONS_PER_WORKER || 50);
const heartbeatTimers = new Map<string, NodeJS.Timeout>();

async function acquireSessionLease(vendorId: string): Promise<boolean> {
  if (isRedisQuotaExceeded()) return true;
  const leaseKey = `lease:wa_session:${vendorId}`;
  try {
    const acquired = await redis.set(leaseKey, WORKER_ID, "EX", SESSION_LEASE_TTL_SEC, "NX");
    if (acquired) return true;
    const holder = await redis.get(leaseKey);
    if (holder === WORKER_ID) {
      await redis.expire(leaseKey, SESSION_LEASE_TTL_SEC);
      return true;
    }
    return false;
  } catch {
    return true;
  }
}

const localDedupeMap = new Map<string, number>();

function startSessionHeartbeat(vendorId: string, merchantId?: string) {
  stopSessionHeartbeat(vendorId);
  const pulse = async () => {
    const leaseKey = `lease:wa_session:${vendorId}`;
    const hbKey = `heartbeat:wa_session:${vendorId}`;
    const payload = JSON.stringify({
      workerId: WORKER_ID,
      vendorId,
      merchantId: merchantId || null,
      state: sessions.has(vendorId) ? "connected" : "reconnecting",
      ts: Date.now(),
    });
    if (!isRedisQuotaExceeded()) {
      await redis.set(leaseKey, WORKER_ID, "EX", SESSION_LEASE_TTL_SEC).catch(() => {});
      await redis.set(hbKey, payload, "EX", HEARTBEAT_TTL_SEC).catch(() => {});
    }
    await sql`
      UPDATE whatsapp_sessions
      SET state = ${sessions.has(vendorId) ? "connected" : "reconnecting"}, owner_worker_id = ${WORKER_ID},
          lease_expires_at = NOW() + INTERVAL '60 seconds',
          last_heartbeat_at = NOW(), updated_at = NOW()
      WHERE vendor_id = ${vendorId}::uuid
    `.catch(() => {});
  };
  void pulse();
  const timer = setInterval(() => void pulse(), HEARTBEAT_INTERVAL_MS);
  timer.unref?.();
  heartbeatTimers.set(vendorId, timer);
}

function stopSessionHeartbeat(vendorId: string) {
  const existing = heartbeatTimers.get(vendorId);
  if (existing) {
    clearInterval(existing);
    heartbeatTimers.delete(vendorId);
  }
}

import { formatWelcomeMessage } from "@ace/shared/channels/channelAdapter.js";
export { formatWelcomeMessage };
import { Boom } from "@hapi/boom";
import P from "pino";
import { redis, sql, isRedisQuotaExceeded } from "@ace/shared/clients";
import { classifyAndRoute } from "./messageClassifier.js";

const logger = P({ level: "info" });

// ─── In-memory CacheStore for Baileys Retry Counters ────────────────────────
class MemoryCacheStore implements CacheStore {
  private map = new Map<string, { value: any; expiresAt: number }>();
  private cleanupInterval: NodeJS.Timeout | null = null;

  constructor() {
    // Periodically clean up expired retry counter records every 5 minutes to prevent memory leaks
    this.cleanupInterval = setInterval(() => this.purgeExpired(), 300_000);
    if (this.cleanupInterval.unref) this.cleanupInterval.unref();
  }

  private purgeExpired(): void {
    const now = Date.now();
    for (const [key, item] of this.map.entries()) {
      if (now > item.expiresAt) {
        this.map.delete(key);
      }
    }
  }

  get<T>(key: string): T | undefined {
    const item = this.map.get(key);
    if (!item) return undefined;
    if (Date.now() > item.expiresAt) {
      this.map.delete(key);
      return undefined;
    }
    return item.value as T;
  }

  set<T>(key: string, value: T): void {
    // 5-minute TTL for retry counter records
    this.map.set(key, { value, expiresAt: Date.now() + 300_000 });
  }

  del(key: string): void {
    this.map.delete(key);
  }

  flushAll(): void {
    this.map.clear();
  }
}

const globalRetryCounterCache = new MemoryCacheStore();

// ─── In-process session registry ─────────────────────────────────────────────
const sessions = new Map<string, WASocket>();
const merchantToVendor = new Map<string, string>();
const reconnectAttempts = new Map<string, number>();
const reconnectTimers = new Map<string, NodeJS.Timeout>();
const consecutiveConflictCount = new Map<string, number>();
const consecutiveBadSessionCount = new Map<string, number>();

/**
 * Quota-safe Redis SCAN deletion helper (never calls blocking O(N) KEYS).
 */
async function deleteRedisKeysByPrefix(prefix: string): Promise<void> {
  if (isRedisQuotaExceeded()) return;
  try {
    let cursor = "0";
    do {
      const [nextCursor, keys] = await redis.scan(cursor, "MATCH", `${prefix}*`, "COUNT", 100);
      cursor = nextCursor;
      if (Array.isArray(keys) && keys.length > 0) {
        await redis.del(...keys).catch(() => {});
      }
    } while (cursor !== "0");
  } catch {}
}

// Track vendors that need a post-515 reconnect to finalise pairing
const pendingPairingRestart = new Set<string>();
// Track active pairing window (120s TTL) so multi-step handshakes survive restarts
const pairingActiveUntil = new Map<string, number>();
// Track latest QR code (data string) during active pairing
const lastQrCode = new Map<string, string>();
// Track human-readable live connection status ("Handshake accepted (step 2/2)...", etc.)
const statusMessages = new Map<string, string>();
// Track the latest human-actionable connection error
const lastSessionError = new Map<string, string>();
// In-memory creds mirror
const credsCache = new Map<string, AuthenticationCreds>();
// Stage fresh pairing creds & Signal keys in memory until the new session reaches 'open'
// so a transient pairing failure/timeout never destroys an existing working session.
const pendingFreshKeyWipe = new Set<string>();
const stagedPairingKeys = new Map<string, Record<string, Record<string, unknown>>>();

// Per-vendor FIFO write serializer to prevent race conditions on simultaneous session updates.
// Automatically pruned on completion to prevent Promise closure memory leaks.
const writeQueues = new Map<string, Promise<unknown>>();

function serializeVendorWrite<T>(vendorId: string, task: () => Promise<T>): Promise<T> {
  const current = writeQueues.get(vendorId) ?? Promise.resolve();
  const next = current.then(task, task).finally(() => {
    if (writeQueues.get(vendorId) === next) {
      writeQueues.delete(vendorId);
    }
  });
  writeQueues.set(vendorId, next);
  return next as Promise<T>;
}

async function flushCreds(vendorId: string): Promise<void> {
  const pending = writeQueues.get(vendorId);
  if (pending) {
    await pending.catch(() => {});
  }
}

function clearReconnectTimer(vendorId: string): void {
  const existing = reconnectTimers.get(vendorId);
  if (existing) {
    clearTimeout(existing);
    reconnectTimers.delete(vendorId);
  }
}

function scheduleReconnect(vendorId: string, delayMs: number, isPairing = false): void {
  clearReconnectTimer(vendorId);
  const timer = setTimeout(async () => {
    reconnectTimers.delete(vendorId);
    try {
      await createSession(vendorId, isPairing);
    } catch (err) {
      logger.error({ err, vendorId }, "[SessionManager] Scheduled reconnection failed");
    }
  }, delayMs);
  reconnectTimers.set(vendorId, timer);
}

// ─── Dual-Tier Redis + PostgreSQL Durable Auth State ─────────────────────────

async function loadCredsFromRedis(vendorId: string): Promise<AuthenticationCreds | undefined> {
  // 1. Try Redis fast cache first (skip immediately when Upstash quota is exhausted)
  if (!isRedisQuotaExceeded()) {
    try {
      const raw = await redis.get(`baileys:creds:${vendorId}`);
      if (raw) {
        try {
          const plain = decryptTenantSecret(vendorId, raw);
          const parsed = JSON.parse(plain, BufferJSON.reviver) as AuthenticationCreds;
          if (parsed && parsed.noiseKey) {
            return parsed;
          }
        } catch {
          // Corrupted in Redis, fall through to PostgreSQL
        }
      }
    } catch (err) {
      logger.warn({ err, vendorId }, "[SessionManager] Redis read failed, falling back to PostgreSQL");
    }
  }

  // 2. Fallback to durable PostgreSQL storage
  try {
    const rows = await sql<{ auth_creds: string | null }[]>`
      SELECT auth_creds FROM vendors WHERE id = ${vendorId}::uuid LIMIT 1
    `;
    if (rows[0]?.auth_creds) {
      const plain = decryptTenantSecret(vendorId, rows[0].auth_creds);
      const parsed = JSON.parse(plain, BufferJSON.reviver) as AuthenticationCreds;
      if (parsed && parsed.noiseKey) {
        const encrypted = encryptTenantSecret(vendorId, plain);
        if (!isRedisQuotaExceeded()) {
          await redis.setex(
            `baileys:creds:${vendorId}`,
            60 * 60 * 24 * 30,
            encrypted
          ).catch(() => {});
        }
        logger.info({ vendorId }, "[SessionManager] Successfully re-hydrated WhatsApp creds from PostgreSQL");
        return parsed;
      }
    }
  } catch (err) {
    logger.warn({ err, vendorId }, "[SessionManager] Failed to load WhatsApp creds from PostgreSQL");
  }

  return undefined;
}

async function saveCredsToRedis(vendorId: string, creds: AuthenticationCreds): Promise<void> {
  if (pendingFreshKeyWipe.has(vendorId)) {
    // Keep new pairing creds staged in memory until connection reaches 'open'
    return;
  }
  return serializeVendorWrite(vendorId, async () => {
    const serialized = JSON.stringify(creds, BufferJSON.replacer);
    const encrypted = encryptTenantSecret(vendorId, serialized);

    if (!isRedisQuotaExceeded()) {
      await redis.setex(
        `baileys:creds:${vendorId}`,
        60 * 60 * 24 * 30,
        encrypted
      ).catch(err => logger.warn({ err, vendorId }, "[SessionManager] Redis creds write failed"));
    }

    await sql`
      UPDATE vendors
      SET auth_creds = ${encrypted}, updated_at = now()
      WHERE id = ${vendorId}::uuid
    `.catch(err => logger.warn({ err, vendorId }, "[SessionManager] PostgreSQL creds write failed"));
  });
}

function buildKeyStore(vendorId: string) {
  return {
    async get(type: string, ids: string[]): Promise<Record<string, unknown>> {
      const results: Record<string, unknown> = {};
      if (pendingFreshKeyWipe.has(vendorId)) {
        const bucket = stagedPairingKeys.get(vendorId)?.[type];
        if (bucket) {
          for (const id of ids) {
            if (bucket[id] !== undefined && bucket[id] !== null) {
              results[id] = bucket[id];
            }
          }
        }
        return results;
      }
      const missingIds: string[] = [];

      // 1. Batch fetch from Redis using a pipeline (skip immediately when quota is exhausted)
      if (isRedisQuotaExceeded()) {
        missingIds.push(...ids);
      } else try {
        const pipe = redis.pipeline();
        for (const id of ids) {
          pipe.get(`baileys:keys:${vendorId}:${type}:${id}`);
        }
        const responses = await pipe.exec();
        for (let i = 0; i < ids.length; i++) {
          const raw = responses?.[i]?.[1] as string | null;
          if (raw) {
            try {
              const parsed = JSON.parse(raw, BufferJSON.reviver);
              if (parsed !== null && parsed !== undefined) {
                results[ids[i]] = parsed;
              } else {
                missingIds.push(ids[i]);
              }
            } catch {
              missingIds.push(ids[i]);
            }
          } else {
            missingIds.push(ids[i]);
          }
        }
      } catch {
        missingIds.push(...ids);
      }

      // 2. Fallback to PostgreSQL for any missing keys
      if (missingIds.length > 0) {
        try {
          const dbRows = await sql<{ key_id: string; key_data: string }[]>`
            SELECT key_id, key_data FROM vendor_baileys_keys
            WHERE vendor_id = ${vendorId}::uuid AND key_type = ${type} AND key_id = ANY(${missingIds})
          `;
          for (const row of dbRows) {
            try {
              const val = JSON.parse(row.key_data, BufferJSON.reviver);
              if (val !== null && val !== undefined) {
                results[row.key_id] = val;
                // Re-hydrate Redis cache when quota allows
                if (!isRedisQuotaExceeded()) {
                  redis.setex(
                    `baileys:keys:${vendorId}:${type}:${row.key_id}`,
                    60 * 60 * 24 * 30,
                    row.key_data
                  ).catch(() => {});
                }
              }
            } catch {}
          }
        } catch (err) {
          logger.warn({ err, vendorId, type }, "[SessionManager] PostgreSQL key fetch failed");
        }
      }

      return results;
    },

    async set(data: Record<string, Record<string, unknown>>): Promise<void> {
      if (pendingFreshKeyWipe.has(vendorId)) {
        let vendorBucket = stagedPairingKeys.get(vendorId);
        if (!vendorBucket) {
          vendorBucket = {};
          stagedPairingKeys.set(vendorId, vendorBucket);
        }
        for (const [type, entries] of Object.entries(data)) {
          if (!vendorBucket[type]) vendorBucket[type] = {};
          for (const [id, value] of Object.entries(entries)) {
            if (value == null) {
              delete vendorBucket[type][id];
            } else {
              vendorBucket[type][id] = value;
            }
          }
        }
        return;
      }
      return serializeVendorWrite(vendorId, async () => {
        // 1. Write to Redis (skip when quota is exhausted)
        if (!isRedisQuotaExceeded()) try {
          const pipe = redis.pipeline();
          for (const [type, entries] of Object.entries(data)) {
            for (const [id, value] of Object.entries(entries)) {
              const key = `baileys:keys:${vendorId}:${type}:${id}`;
              if (value == null) {
                pipe.del(key);
              } else {
                pipe.setex(key, 60 * 60 * 24 * 30, JSON.stringify(value, BufferJSON.replacer));
              }
            }
          }
          await pipe.exec();
        } catch (err) {
          logger.warn({ err, vendorId }, "[SessionManager] Redis key pipeline failed");
        }

        // 2. Persist to PostgreSQL durable storage in UNNEST chunks of 200
        try {
          const toUpsert: Array<{ type: string; id: string; data: string }> = [];
          const toDelete: Array<{ type: string; id: string }> = [];

          for (const [type, entries] of Object.entries(data)) {
            for (const [id, value] of Object.entries(entries)) {
              if (value == null) {
                toDelete.push({ type, id });
              } else {
                toUpsert.push({
                  type,
                  id,
                  data: JSON.stringify(value, BufferJSON.replacer),
                });
              }
            }
          }

          const CHUNK_SIZE = 200;
          for (let i = 0; i < toDelete.length; i += CHUNK_SIZE) {
            const chunk = toDelete.slice(i, i + CHUNK_SIZE);
            const types = chunk.map((c) => c.type);
            const ids = chunk.map((c) => c.id);
            await sql`
              DELETE FROM vendor_baileys_keys k
              USING UNNEST(${types}::text[], ${ids}::text[]) AS d(k_type, k_id)
              WHERE k.vendor_id = ${vendorId}::uuid
                AND k.key_type = d.k_type
                AND k.key_id = d.k_id
            `.catch(err => logger.warn({ err, vendorId, count: chunk.length }, "[SessionManager] PostgreSQL key delete failed"));
          }

          for (let i = 0; i < toUpsert.length; i += CHUNK_SIZE) {
            const chunk = toUpsert.slice(i, i + CHUNK_SIZE);
            const types = chunk.map((c) => c.type);
            const ids = chunk.map((c) => c.id);
            const datas = chunk.map((c) => c.data);
            await sql`
              INSERT INTO vendor_baileys_keys (vendor_id, key_type, key_id, key_data, updated_at)
              SELECT ${vendorId}::uuid, u.k_type, u.k_id, u.k_data, now()
              FROM UNNEST(${types}::text[], ${ids}::text[], ${datas}::text[]) AS u(k_type, k_id, k_data)
              ON CONFLICT (vendor_id, key_type, key_id)
              DO UPDATE SET key_data = EXCLUDED.key_data, updated_at = now()
            `.catch(err => logger.warn({ err, vendorId, count: chunk.length }, "[SessionManager] PostgreSQL key upsert failed"));
          }
        } catch (err) {
          logger.warn({ err, vendorId }, "[SessionManager] PostgreSQL key write failed");
        }
      });
    },
  };
}

// ─── Retry helper ────────────────────────────────────────────────────────────
async function withRetry<T>(
  fn: () => Promise<T>,
  label: string,
  maxAttempts = 4,
  baseDelayMs = 2000
): Promise<T> {
  let lastErr: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      if (attempt === maxAttempts) break;
      const delay = baseDelayMs * attempt;
      logger.warn({ label, attempt, delay, err }, `Retrying after failure (attempt ${attempt}/${maxAttempts})`);
      await new Promise((r) => setTimeout(r, delay));
    }
  }
  throw lastErr;
}

// ─── Vendor Config ────────────────────────────────────────────────────────────

export interface VendorConfig {
  id: string;
  merchant_id: string;
  business_line_number: string;
  personal_number: string;
  auto_status_enabled: boolean;
  posting_frequency_hours: number;
  approve_before_post: boolean;
}

export async function loadVendorConfig(vendorId: string): Promise<VendorConfig> {
  const rows = await sql<VendorConfig[]>`
    SELECT v.id, v.merchant_id, v.business_line_number,
           COALESCE(v.personal_number, m.contact_phone) as personal_number,
           v.auto_status_enabled, v.posting_frequency_hours,
           v.approve_before_post
    FROM vendors v
    LEFT JOIN merchants m ON m.id = v.merchant_id
    WHERE v.id = ${vendorId}::uuid OR v.merchant_id = ${vendorId}::uuid
    LIMIT 1
  `;
  if (!rows[0]) throw new Error(`Vendor ${vendorId} not found`);
  return rows[0];
}

export async function getOrCreateVendorByPhone(phoneNumber: string, merchantId?: string): Promise<VendorConfig> {
  const cleanPhone = phoneNumber.replace(/^\+/, "").replace(/\s/g, "");

  // When an authenticated merchantId is supplied, strictly scope lookup to THAT merchant
  // so pairing can NEVER hijack another merchant's vendor row via matching phone number.
  const existing = merchantId
    ? await sql<VendorConfig[]>`
        SELECT id, merchant_id, business_line_number, personal_number,
               auto_status_enabled, posting_frequency_hours,
               approve_before_post
        FROM vendors
        WHERE merchant_id = ${merchantId}::uuid
        LIMIT 1
      `
    : await sql<VendorConfig[]>`
        SELECT id, merchant_id, business_line_number, personal_number,
               auto_status_enabled, posting_frequency_hours,
               approve_before_post
        FROM vendors
        WHERE business_line_number = ${cleanPhone}
           OR personal_number = ${cleanPhone}
        LIMIT 1
      `;
  if (existing[0]) {
    return existing[0];
  }

  let targetMerchantId = merchantId;
  if (!targetMerchantId) {
    const existingMerchant = await sql<{ id: string }[]>`
      SELECT id FROM merchants 
      WHERE phone_number_id = ${cleanPhone} 
         OR contact_phone = ${cleanPhone} 
         OR support_phone = ${cleanPhone} 
      LIMIT 1
    `;
    targetMerchantId = existingMerchant[0]?.id;
  }

  if (!targetMerchantId) {
    const merchantRows = await sql<{ id: string }[]>`
      INSERT INTO merchants (
        name, phone_number_id, contact_phone, dialect, tone_guide
      ) VALUES (
        ${`Store +${cleanPhone}`}, ${cleanPhone}, ${cleanPhone}, 'pidgin',
        'Warm, respectful Nigerian merchant. Fast, polite, no-nonsense.'
      )
      RETURNING id
    `;
    targetMerchantId = merchantRows[0].id;

    await sql`
      INSERT INTO merchant_pricing_rules (
        merchant_id, max_discount_by_tier, max_bundle_value_add_by_tier, future_credit_cap_by_tier, updated_at
      ) VALUES (
        ${targetMerchantId}::uuid,
        '{"new":0.05,"returning":0.15,"loyal":0.22,"vip":0.30}'::jsonb,
        '{"new":0,"returning":0.10,"loyal":0.20,"vip":0.30}'::jsonb,
        '{"new":0,"returning":1000,"loyal":2500,"vip":5000}'::jsonb,
        NOW()
      )
      ON CONFLICT (merchant_id) DO NOTHING
    `;
  }

  const vendorRows = await sql<VendorConfig[]>`
    INSERT INTO vendors (
      merchant_id, business_line_number, personal_number,
      session_status, auto_status_enabled, posting_frequency_hours, approve_before_post
    ) VALUES (
      ${targetMerchantId}, ${cleanPhone}, ${cleanPhone},
      'pending', false, 24, false
    )
    RETURNING id, merchant_id, business_line_number, personal_number,
              auto_status_enabled, posting_frequency_hours,
              approve_before_post
  `;

  logger.info({ phone: cleanPhone, vendorId: vendorRows[0].id, merchantId: targetMerchantId }, "Auto-provisioned new merchant and vendor");
  return vendorRows[0];
}

// ─── Session Lifecycle ────────────────────────────────────────────────────────

// Cached Baileys version (refreshed every 24h) to avoid hitting GitHub/npm on every socket restart
let cachedBaileysVersion: { version: [number, number, number]; isLatest: boolean; fetchedAt: number } | null = null;

async function getCachedBaileysVersion(): Promise<{ version: [number, number, number]; isLatest: boolean }> {
  const now = Date.now();
  if (cachedBaileysVersion && now - cachedBaileysVersion.fetchedAt < 24 * 60 * 60 * 1000) {
    return { version: cachedBaileysVersion.version, isLatest: cachedBaileysVersion.isLatest };
  }
  try {
    const result = await fetchLatestBaileysVersion();
    cachedBaileysVersion = { ...result, fetchedAt: now };
    logger.info({ version: result.version, isLatest: result.isLatest }, "[SessionManager] Fetched latest Baileys version");
    return result;
  } catch (err) {
    logger.warn({ err }, "[SessionManager] fetchLatestBaileysVersion failed — using fallback/cached version");
    if (cachedBaileysVersion) {
      return { version: cachedBaileysVersion.version, isLatest: cachedBaileysVersion.isLatest };
    }
    // Hardcoded fallback stable WhatsApp Web version if registry unreachable
    return { version: [2, 3000, 1015901307], isLatest: false };
  }
}

export async function createSession(vendorId: string, isPairing = false, forceFreshCreds = false): Promise<WASocket | null> {
  if (sessions.has(vendorId)) {
    return sessions.get(vendorId)!;
  }

  if (sessions.size >= MAX_SESSIONS_PER_WORKER && !isPairing) {
    logger.warn({ vendorId, active: sessions.size, cap: MAX_SESSIONS_PER_WORKER }, "[SessionManager] Worker session cap reached");
    return null;
  }

  const leaseOk = await acquireSessionLease(vendorId);
  if (!leaseOk) {
    logger.warn({ vendorId, workerId: WORKER_ID }, "[SessionManager] Session lease held by another worker — skipping duplicate start");
    return null;
  }

  clearReconnectTimer(vendorId);

  const isPairingWindow = (pairingActiveUntil.get(vendorId) ?? 0) > Date.now();
  const effectiveIsPairing = isPairing || isPairingWindow || pendingPairingRestart.has(vendorId);

  let existingCreds: AuthenticationCreds | undefined;
  if (!forceFreshCreds) {
    existingCreds = credsCache.get(vendorId);
    if (!existingCreds && !pendingFreshKeyWipe.has(vendorId)) {
      existingCreds = await loadCredsFromRedis(vendorId);
    }
    if (existingCreds && !existingCreds.noiseKey) {
      existingCreds = undefined;
    }
  }
  const creds = existingCreds || initAuthCreds();
  credsCache.set(vendorId, creds);

  if (!creds.registered && !effectiveIsPairing) {
    logger.info({ vendorId }, "Unregistered vendor, skipping boot to prevent zombie socket.");
    return null;
  }

  const keyStore = buildKeyStore(vendorId);

  const { version } = await getCachedBaileysVersion();

  const createSocket = resolveMakeWASocket();
  const sock = createSocket({
    version,
    auth: {
      creds,
      keys: makeCacheableSignalKeyStore(keyStore as any, logger),
    },
    logger: P({ level: "warn" }) as any,
    printQRInTerminal: false,
    browser: ["Ubuntu", "Chrome", "22.04.4"],
    connectTimeoutMs: 60_000,
    keepAliveIntervalMs: 25_000,
    markOnlineOnConnect: false,
    syncFullHistory: false,
    msgRetryCounterCache: globalRetryCounterCache,
    maxMsgRetryCount: 5,
    retryRequestDelayMs: 500,
    getMessage: async (key) => {
      // Baileys needs this to decrypt retries and polls.
      // Must return undefined on cache miss (never empty object) to avoid retry loops.
      if (!key?.id || isRedisQuotaExceeded()) return undefined;
      try {
        const raw = await redis.get(`msg_cache:${key.id}`);
        if (!raw) return undefined;
        return JSON.parse(raw, BufferJSON.reviver);
      } catch {
        return undefined;
      }
    },
  });

  const vendor = await loadVendorConfig(vendorId).catch(() => null);

  // Key strictly by vendorId in the sessions registry
  sessions.set(vendorId, sock);
  if (vendor?.merchant_id) {
    merchantToVendor.set(vendor.merchant_id, vendorId);
  }

  // ── Always persist creds updates ───────────────────────────────────────────
  sock.ev.on("creds.update", async (update) => {
    const full = credsCache.get(vendorId) ?? creds;
    const merged = { ...full, ...update } as AuthenticationCreds;
    credsCache.set(vendorId, merged);
    await saveCredsToRedis(vendorId, merged);
  });

  // ── Connection lifecycle ──────────────────────────────────────────────────
  statusMessages.set(vendorId, effectiveIsPairing ? "Connecting to WhatsApp..." : "Resuming WhatsApp link...");

  sock.ev.on("connection.update", async (update) => {
    const { connection, lastDisconnect, qr } = update;

    if (qr) {
      lastQrCode.set(vendorId, qr);
      statusMessages.set(vendorId, "Scan the QR code or enter your pairing code");
    }

    if (connection === "close") {
      const boomError = lastDisconnect?.error as Boom | undefined;
      const statusCode =
        boomError?.output?.statusCode ??
        (lastDisconnect?.error as any)?.statusCode ??
        (lastDisconnect?.error as any)?.code;

      const isLoggedOut = statusCode === DisconnectReason.loggedOut || statusCode === 401;
      const isForbidden = statusCode === (DisconnectReason as any).forbidden || statusCode === 403;
      const isBadSession = statusCode === DisconnectReason.badSession || statusCode === 500;
      const isRestartRequired = statusCode === DisconnectReason.restartRequired || statusCode === 515;
      const isConnectionReplaced = statusCode === DisconnectReason.connectionReplaced || statusCode === 440;
      const isMultideviceMismatch = statusCode === DisconnectReason.multideviceMismatch || statusCode === 411;

      let failureMessage = "";
      if (isLoggedOut) {
        failureMessage = "WhatsApp session logged out or unlinked from phone (401).";
      } else if (isForbidden) {
        failureMessage = "WhatsApp account banned or forbidden by Meta (403).";
      } else if (isBadSession) {
        failureMessage = "Corrupt or invalid session detected (500). Please generate a fresh pairing code.";
      } else if (isConnectionReplaced) {
        failureMessage = "WhatsApp connection replaced (440) — session opened elsewhere.";
      } else if (isMultideviceMismatch) {
        failureMessage = "WhatsApp multi-device mismatch (411). Re-syncing session...";
      } else if (statusCode === 405) {
        failureMessage = "WhatsApp pairing rejected (405). The pairing code may have expired.";
      } else if (statusCode === 408) {
        failureMessage = "WhatsApp connection timed out (408). Retrying...";
      } else if (statusCode === 428) {
        failureMessage = "WhatsApp connection closed by server (428). Reconnecting...";
      } else if (lastDisconnect?.error) {
        failureMessage = (lastDisconnect.error as Error).message || `Connection closed with code ${statusCode}`;
      }

      logger.warn({ vendorId, statusCode, failureMessage }, "[SessionManager] Connection closed");

      if (failureMessage) {
        lastSessionError.set(vendorId, failureMessage);
        if (!isRedisQuotaExceeded()) {
          await redis.setex(`baileys:last_error:${vendorId}`, 3600, failureMessage).catch(() => {});
        }
        await sql`
          UPDATE vendors
          SET last_error = ${failureMessage}, updated_at = now()
          WHERE id = ${vendorId}::uuid
        `.catch(() => {});
      }

      // Clean up socket instance and registry.
      // Remove all listeners first so end() does not trigger recursive close events.
      clearReconnectTimer(vendorId);
      sessions.delete(vendorId);
      if (vendor?.merchant_id) {
        merchantToVendor.delete(vendor.merchant_id);
      }
      try {
        sock.ev.removeAllListeners("connection.update");
        sock.ev.removeAllListeners("creds.update");
        sock.ev.removeAllListeners("messages.upsert");
        sock.ev.removeAllListeners("presence.update");
        sock.end(undefined);
      } catch {}

      // 1. CONFIRMED FATAL STATES: 401 (logged out on phone), 403 (banned/forbidden),
      //    or 405 pairing failure while unregistered.
      //    NOTE: Never wipe auth_creds/Signal keys on a single transient 500 (badSession).
      const isUnregistered405 =
        statusCode === 405 &&
        (creds.registered === false || sock.authState?.creds?.registered === false);
      if (isLoggedOut || isForbidden || isUnregistered405) {
        const wasFreshRepair = pendingFreshKeyWipe.has(vendorId);
        stopSessionHeartbeat(vendorId);
        pairingActiveUntil.delete(vendorId);
        pendingPairingRestart.delete(vendorId);
        pendingFreshKeyWipe.delete(vendorId);
        stagedPairingKeys.delete(vendorId);
        lastQrCode.delete(vendorId);
        credsCache.delete(vendorId);
        reconnectAttempts.delete(vendorId);
        consecutiveConflictCount.delete(vendorId);
        consecutiveBadSessionCount.delete(vendorId);
        statusMessages.set(
          vendorId,
          isUnregistered405 ? "Pairing expired. Request a new code to try again." : "WhatsApp unlinked."
        );

        // If a re-pair attempt failed with 405 before reaching 'open', preserve any existing working DB creds
        const preserveExistingCreds = isUnregistered405 && wasFreshRepair;
        if (preserveExistingCreds) {
          const existingRows = await sql<{ auth_creds: string | null }[]>`
            SELECT auth_creds FROM vendors WHERE id = ${vendorId}::uuid LIMIT 1
          `.catch(() => []);
          if (existingRows[0]?.auth_creds) {
            logger.warn({ vendorId }, "[SessionManager] Re-pair timed out (405) — preserving existing linked credentials");
            await sql`
              UPDATE vendors
              SET session_status = 'reconnecting', updated_at = now()
              WHERE id = ${vendorId}::uuid
            `.catch(() => {});
            await sql`
              UPDATE whatsapp_sessions
              SET state = 'reconnecting', owner_worker_id = NULL, lease_expires_at = NULL, updated_at = now()
              WHERE vendor_id = ${vendorId}::uuid
            `.catch(() => {});
            scheduleReconnect(vendorId, 2_000);
            return;
          }
        }

        if (!isRedisQuotaExceeded()) {
          await redis.del(`baileys:creds:${vendorId}`).catch(() => {});
          await deleteRedisKeysByPrefix(`baileys:keys:${vendorId}:`);
        }

        await sql`
          DELETE FROM vendor_baileys_keys WHERE vendor_id = ${vendorId}::uuid
        `.catch(() => {});

        const fatalDbStatus = isUnregistered405 ? "disconnected" : "logged_out";
        await sql`
          UPDATE vendors
          SET session_status = ${fatalDbStatus}, auth_creds = NULL, updated_at = now()
          WHERE id = ${vendorId}::uuid
        `.catch(() => {});
        await sql`
          UPDATE whatsapp_sessions
          SET state = ${fatalDbStatus}, owner_worker_id = NULL, lease_expires_at = NULL, updated_at = now()
          WHERE vendor_id = ${vendorId}::uuid
        `.catch(() => {});

        if (!isUnregistered405) {
          await alertVendorReprovision(vendorId).catch(err =>
            logger.warn({ err, vendorId }, "[SessionManager] alertVendorReprovision failed")
          );
        }
        return;
      }

      // 1b. 500 BAD SESSION: often transient on flaky DNS/network — keep creds/keys and retry
      //     with backoff up to 5 consecutive times before pausing for manual relink.
      if (isBadSession) {
        stopSessionHeartbeat(vendorId);
        const badCount = (consecutiveBadSessionCount.get(vendorId) ?? 0) + 1;
        consecutiveBadSessionCount.set(vendorId, badCount);
        credsCache.delete(vendorId); // Force clean re-hydration from PostgreSQL/Redis

        if (badCount > 5) {
          const haltMsg = "WhatsApp repeatedly returned session error (500). Please re-link your device (credentials preserved until you re-pair).";
          logger.error({ vendorId, badCount }, `[SessionManager] ${haltMsg}`);
          lastSessionError.set(vendorId, haltMsg);
          statusMessages.set(vendorId, "Needs re-link (500)");
          if (!isRedisQuotaExceeded()) {
            await redis.setex(`baileys:last_error:${vendorId}`, 3600, haltMsg).catch(() => {});
          }
          await sql`
            UPDATE vendors
            SET session_status = 'disconnected', last_error = ${haltMsg}, updated_at = now()
            WHERE id = ${vendorId}::uuid
          `.catch(() => {});
          await sql`
            UPDATE whatsapp_sessions
            SET state = 'disconnected', owner_worker_id = NULL, lease_expires_at = NULL, updated_at = now()
            WHERE vendor_id = ${vendorId}::uuid
          `.catch(() => {});
          return;
        }

        const delayMs = Math.min(5_000 * 2 ** (badCount - 1), 60_000);
        statusMessages.set(vendorId, `Reconnecting after session hiccup (${badCount}/5)...`);
        await sql`
          UPDATE vendors
          SET session_status = 'reconnecting', updated_at = now()
          WHERE id = ${vendorId}::uuid
        `.catch(() => {});
        await sql`
          UPDATE whatsapp_sessions
          SET state = 'reconnecting', owner_worker_id = NULL, lease_expires_at = NULL, updated_at = now()
          WHERE vendor_id = ${vendorId}::uuid
        `.catch(() => {});
        logger.warn({ vendorId, badCount, delayMs }, "[SessionManager] Preserving creds and retrying after 500 badSession");
        scheduleReconnect(vendorId, delayMs);
        return;
      }

      // 2. 440 CONFLICT (connectionReplaced): Anti-Thrashing Guard
      if (isConnectionReplaced) {
        stopSessionHeartbeat(vendorId);
        const conflicts = (consecutiveConflictCount.get(vendorId) ?? 0) + 1;
        consecutiveConflictCount.set(vendorId, conflicts);
        lastQrCode.delete(vendorId);
        statusMessages.set(vendorId, "WhatsApp opened on another linked slot (440).");

        await sql`
          UPDATE vendors
          SET session_status = 'conflict', updated_at = now()
          WHERE id = ${vendorId}::uuid
        `.catch(() => {});
        await sql`
          UPDATE whatsapp_sessions
          SET state = 'conflict', owner_worker_id = NULL, lease_expires_at = NULL, updated_at = now()
          WHERE vendor_id = ${vendorId}::uuid
        `.catch(() => {});

        if (conflicts > 3) {
          const conflictMsg = "Halting auto-reconnect: 3 consecutive 440 conflicts detected. Session opened elsewhere.";
          logger.error({ vendorId, conflicts }, `[SessionManager] ${conflictMsg}`);
          lastSessionError.set(vendorId, conflictMsg);
          if (!isRedisQuotaExceeded()) {
            await redis.setex(`baileys:last_error:${vendorId}`, 3600, conflictMsg).catch(() => {});
          }
          await sql`
            UPDATE vendors
            SET session_status = 'conflict', last_error = ${conflictMsg}, updated_at = now()
            WHERE id = ${vendorId}::uuid
          `.catch(() => {});
          await sql`
            UPDATE whatsapp_sessions
            SET state = 'conflict', owner_worker_id = NULL, lease_expires_at = NULL, updated_at = now()
            WHERE vendor_id = ${vendorId}::uuid
          `.catch(() => {});
          return;
        }

        // Backoff heavily (30s * conflict count) to allow external session to stabilize
        const delayMs = 30_000 * conflicts;
        logger.info({ vendorId, conflicts, delayMs }, "[SessionManager] Pacing 440 reconnect delay");
        scheduleReconnect(vendorId, delayMs);
        return;
      }

      // 3. 411 MULTIDEVICE MISMATCH: Invalidate local cache and re-sync
      if (isMultideviceMismatch) {
        credsCache.delete(vendorId);
      }

      // Update DB to reflect reconnecting state
      await sql`
        UPDATE vendors
        SET session_status = 'reconnecting', updated_at = now()
        WHERE id = ${vendorId}::uuid
      `.catch(() => {});
      await sql`
        UPDATE whatsapp_sessions
        SET state = 'reconnecting', owner_worker_id = NULL, lease_expires_at = NULL, updated_at = now()
        WHERE vendor_id = ${vendorId}::uuid
      `.catch(() => {});

      // 4. 515 (restartRequired) or Active Pairing Window: Flush creds & reconnect cleanly
      const isPairingActive = (pairingActiveUntil.get(vendorId) ?? 0) > Date.now();
      if (isRestartRequired || isPairingActive) {
        if (!isPairingActive) {
          pendingPairingRestart.delete(vendorId);
        }
        statusMessages.set(vendorId, "Handshake accepted (step 2/2)...");
        await flushCreds(vendorId);
        logger.info({ vendorId, isRestartRequired, isPairingActive }, "Restart required or pairing active — creds flushed, reconnecting immediately");
        scheduleReconnect(vendorId, 400, true);
        return;
      }

      // 5. TRANSIENT DISCONNECT (408, 428, network drop): Jittered Exponential Backoff
      stopSessionHeartbeat(vendorId);
      const attempts = reconnectAttempts.get(vendorId) ?? 0;
      const baseDelay = Math.min(1000 * 2 ** attempts, 60_000);
      const delayMs = Math.round(baseDelay * (0.5 + Math.random() * 0.5));
      reconnectAttempts.set(vendorId, attempts + 1);

      if (attempts >= 10) {
        await sql`
          UPDATE vendors
          SET session_status = 'disconnected', last_error = 'Connection failed repeatedly. Reconnecting gently...', updated_at = now()
          WHERE id = ${vendorId}::uuid
        `.catch(() => {});
        await sql`
          UPDATE whatsapp_sessions
          SET state = 'disconnected', owner_worker_id = NULL, lease_expires_at = NULL, updated_at = now()
          WHERE vendor_id = ${vendorId}::uuid
        `.catch(() => {});
      }

      logger.info({ vendorId, attempt: attempts + 1, delayMs }, "Reconnecting Baileys session");
      scheduleReconnect(vendorId, delayMs);
    }

    if (connection === "open") {
      clearReconnectTimer(vendorId);
      consecutiveConflictCount.delete(vendorId);
      consecutiveBadSessionCount.delete(vendorId);
      pairingActiveUntil.delete(vendorId);
      pendingPairingRestart.delete(vendorId);
      lastQrCode.delete(vendorId);
      lastSessionError.delete(vendorId);
      statusMessages.set(vendorId, "Connected");
      if (!isRedisQuotaExceeded()) {
        await redis.del(`baileys:last_error:${vendorId}`).catch(() => {});
      }
      reconnectAttempts.set(vendorId, 0);

      // Commit staged pairing credentials & Signal keys now that the new session reached 'open'
      if (pendingFreshKeyWipe.has(vendorId)) {
        if (!isRedisQuotaExceeded()) {
          await redis.del(`baileys:creds:${vendorId}`).catch(() => {});
          await deleteRedisKeysByPrefix(`baileys:keys:${vendorId}:`);
        }
        await sql`
          DELETE FROM vendor_baileys_keys WHERE vendor_id = ${vendorId}::uuid
        `.catch(err => logger.warn({ err, vendorId }, "[SessionManager] Failed to clear old DB Signal keys on open"));

        pendingFreshKeyWipe.delete(vendorId);
        const committedCreds = credsCache.get(vendorId) ?? creds;
        await saveCredsToRedis(vendorId, committedCreds);
        const stagedKeys = stagedPairingKeys.get(vendorId);
        stagedPairingKeys.delete(vendorId);
        if (stagedKeys && Object.keys(stagedKeys).length > 0) {
          await buildKeyStore(vendorId).set(stagedKeys);
        }
      }

      sessions.set(vendorId, sock);
      const vendorCfg = await loadVendorConfig(vendorId).catch(() => null);
      if (vendorCfg?.merchant_id) {
        merchantToVendor.set(vendorCfg.merchant_id, vendorId);
        logger.info({ vendorId, merchantId: vendorCfg.merchant_id }, "Mapped merchantId to vendor session");
      }

      startSessionHeartbeat(vendorId, vendorCfg?.merchant_id);

      await sql`
        UPDATE vendors SET session_status = 'connected', last_error = NULL, updated_at = now()
        WHERE id = ${vendorId}::uuid
      `.catch(err => logger.warn({ err }, "[SessionManager] Non-critical DB update failed"));
      if (vendorCfg?.merchant_id) {
        await sql`
          INSERT INTO whatsapp_sessions (vendor_id, merchant_id, channel_type, state, owner_worker_id, connected_at, last_heartbeat_at)
          VALUES (${vendorId}::uuid, ${vendorCfg.merchant_id}::uuid, 'baileys', 'connected', ${WORKER_ID}, NOW(), NOW())
          ON CONFLICT (vendor_id) DO UPDATE SET
            state = 'connected', owner_worker_id = ${WORKER_ID}, last_heartbeat_at = NOW(), updated_at = NOW()
        `.catch(() => {});
      }
      logger.info({ vendorId }, "Baileys session connected successfully");

      // Durable one-time welcome notification (Part 4: sent ONCE ever, never repeated on reconnect)
      const welcomeRedisKey = `vendor:${vendorId}:welcome_sent_v1`;
      let shouldSendWelcome = false;
      try {
        const claimed = await sql<{ vendor_id: string }[]>`
          UPDATE whatsapp_sessions
          SET welcome_sent_at = NOW()
          WHERE vendor_id = ${vendorId}::uuid AND welcome_sent_at IS NULL
          RETURNING vendor_id
        `;
        shouldSendWelcome = claimed.length > 0;
      } catch {
        if (!isRedisQuotaExceeded()) {
          const nx = await redis.set(welcomeRedisKey, "1", "NX").catch(() => null);
          shouldSendWelcome = Boolean(nx);
        }
      }

      if (shouldSendWelcome) {
        let targetPhone = vendorCfg?.personal_number || "";
        let ownerName = "";
        let businessName = "your store";

        if (vendorCfg?.merchant_id) {
          try {
            const mRows = await sql<{ name: string; owner_first_name: string; contact_phone: string; phone_number_id: string }[]>`
              SELECT name, owner_first_name, contact_phone, phone_number_id
              FROM merchants
              WHERE id = ${vendorCfg.merchant_id}
              LIMIT 1
            `;
            if (mRows[0]) {
              businessName = mRows[0].name || businessName;
              ownerName = mRows[0].owner_first_name || "";
              if (!targetPhone) {
                targetPhone = mRows[0].contact_phone || mRows[0].phone_number_id || "";
              }
            }
          } catch {}
        }
        const greetingName = ownerName || businessName;
        const welcomeText = formatWelcomeMessage(greetingName);

        let targetJid = "";
        if (targetPhone) {
          let bare = targetPhone.replace(/\D/g, "");
          if (bare.startsWith("0") && bare.length === 11) {
            bare = `234${bare.slice(1)}`;
          }
          targetJid = `${bare}@s.whatsapp.net`;
        } else if (sock.user?.id) {
          targetJid = jidNormalizedUser(sock.user.id);
        }

        if (targetJid) {
          try {
            await sock.sendMessage(targetJid, { text: welcomeText });
            if (!isRedisQuotaExceeded()) {
              await redis.set(welcomeRedisKey, "1").catch(() => {});
            }
            logger.info({ vendorId, targetJid }, "Sent one-time Biblo WhatsApp welcome message to vendor");

            const merchantId = vendorCfg?.merchant_id;
            if (merchantId) {
              await sql`
                INSERT INTO merchant_agent_transcripts (merchant_id, channel, sender_role, content, metadata)
                VALUES (${merchantId}, 'whatsapp', 'agent', ${welcomeText}, ${JSON.stringify({ type: 'onboarding_welcome', timestamp: Date.now() })}::jsonb)
              `.catch(() => {});

              if (!isRedisQuotaExceeded()) {
                await redis.publish(`agent:stream:${merchantId}`, JSON.stringify({
                  channel: 'whatsapp',
                  sender_role: 'agent',
                  content: welcomeText,
                  created_at: new Date().toISOString()
                })).catch(() => {});
              }
            }
          } catch (err) {
            logger.error({ err, vendorId, targetJid }, "Failed to send onboarding message");
          }
        }
      }
    }
  });

  // ── Presence & Typing Interception (Vendor Outranking Biblio) ──────────────
  sock.ev.on("presence.update", async ({ id, presences }) => {
    try {
      const myJid = sock.user?.id ? jidNormalizedUser(sock.user.id) : null;
      const myLid = sock.user?.lid ? jidNormalizedUser(sock.user.lid) : null;
      if (!myJid && !myLid) return;

      const vendorPresence =
        (myJid ? presences[myJid] : undefined) ??
        (myLid ? presences[myLid] : undefined);
      if (
        vendorPresence &&
        (vendorPresence.lastKnownPresence === "composing" ||
          vendorPresence.lastKnownPresence === "recording")
      ) {
        const rawChatJid = id || "";
        const normalizedChat = rawChatJid ? jidNormalizedUser(rawChatJid) : "";
        const customerKey = normalizedChat.endsWith("@lid")
          ? normalizedChat
          : normalizedChat.split("@")[0];
        let scopeKey = vendor?.merchant_id;
        if (!scopeKey) {
          const loaded = await loadVendorConfig(vendorId).catch(() => null);
          scopeKey = loaded?.merchant_id || vendorId;
        }
        if (!isRedisQuotaExceeded()) {
          await redis.set(`presence:vendor:${scopeKey}:chat:${customerKey}`, "typing", "EX", 35).catch(() => {});
          await redis.set(`presence:vendor:${scopeKey}:global`, "active", "EX", 300).catch(() => {});
        }

        logger.info(
          { vendorId, scopeKey, customerKey, presence: vendorPresence.lastKnownPresence },
          "[SessionManager] Vendor typing presence detected! Setting presence lock."
        );
      }
    } catch (presenceErr) {
      logger.warn({ presenceErr, vendorId }, "[SessionManager] Error handling presence.update");
    }
  });

  // ── Inbound Message Handling & Deduplication ───────────────────────────────
  sock.ev.on("messages.upsert", async ({ messages, type }) => {
    logger.info({ vendorId, type, count: messages.length }, "[SessionManager] messages.upsert received");
    if (type !== "notify" && type !== "append") return;

    const MAX_APPEND_AGE_MS = 30 * 60 * 1000;

    for (const msg of messages) {
      if (!msg.message) continue;

      const remoteJid = msg.key.remoteJid || "";
      if (
        !remoteJid ||
        remoteJid.endsWith("@g.us") ||
        remoteJid === "status@broadcast" ||
        remoteJid.endsWith("@newsletter") ||
        remoteJid.endsWith("@broadcast")
      ) {
        continue;
      }

      // On history 'append' bursts during reconnects, only process messages from the last 30 mins
      if (type === "append") {
        const tsMs = Number(msg.messageTimestamp || 0) * 1000;
        if (!tsMs || Date.now() - tsMs > MAX_APPEND_AGE_MS) {
          continue;
        }
      }

      // Cache message content for getMessage() retry handling
      if (msg.key.id && msg.message && !isRedisQuotaExceeded()) {
        await redis
          .setex(`msg_cache:${msg.key.id}`, 3600, JSON.stringify(msg.message, BufferJSON.replacer))
          .catch(err => logger.warn({ err }, "[SessionManager] Failed to cache inbound message"));
      }

      // Deduplicate — Baileys can re-deliver the same message ID on reconnect (in-memory fallback if Redis quota exhausted)
      const dedupeKey = `idempotency:baileys:${msg.key.id}`;
      let isNew: unknown = null;
      if (!isRedisQuotaExceeded()) {
        try {
          isNew = await redis.set(dedupeKey, "1", "EX", 60 * 60 * 24, "NX");
        } catch {
          isNew = undefined;
        }
      }
      if (isNew === undefined || isRedisQuotaExceeded()) {
        // Fall back to bounded in-memory dedupe set so inbound messages are never dropped when Upstash is at 500k
        const memKey = msg.key.id || "";
        const now = Date.now();
        if (localDedupeMap.size > 5000) {
          for (const [k, exp] of localDedupeMap) if (exp < now) localDedupeMap.delete(k);
        }
        const prevExp = localDedupeMap.get(memKey);
        if (!prevExp || prevExp < now) {
          localDedupeMap.set(memKey, now + 60 * 60 * 1000);
          isNew = "OK";
        } else {
          isNew = null;
        }
      }
      if (!isNew) {
        logger.debug({ msgId: msg.key.id }, "Duplicate Baileys message — skipping");
        continue;
      }

      try {
        const vendor = await withRetry(
          () => loadVendorConfig(vendorId),
          `loadVendorConfig:${vendorId}`
        );
        await classifyAndRoute(msg, vendor, sock);
      } catch (err) {
        logger.error({ err, vendorId, msgId: msg.key.id }, "Error routing message after retries");
      }
    }
  });

  return sock;
}

// ─── Pairing Code Provisioning ────────────────────────────────────────────────

export interface PairResult {
  code: string;
  qr?: string | null;
  statusMessage?: string | null;
  vendorId: string;
  merchantId: string;
}

export async function pairVendorNumber(phoneNumber: string, vendorId?: string, merchantId?: string): Promise<PairResult> {
  const normalised = phoneNumber.replace(/^\+/, "").replace(/\s/g, "");
  logger.info({ vendorId, merchantId, normalised }, "pairVendorNumber called");

  let vendor: VendorConfig;
  const lookupId = vendorId || merchantId;
  if (lookupId) {
    try {
      const candidate = await loadVendorConfig(lookupId);
      // Never reuse another merchant's vendor row
      if (merchantId && candidate.merchant_id !== merchantId) {
        vendor = await getOrCreateVendorByPhone(normalised, merchantId);
      } else {
        vendor = candidate;
      }
    } catch {
      vendor = await getOrCreateVendorByPhone(normalised, merchantId || vendorId);
    }
  } else {
    vendor = await getOrCreateVendorByPhone(normalised);
  }

  const effectiveVendorId = vendor.id;

  clearReconnectTimer(effectiveVendorId);
  consecutiveConflictCount.delete(effectiveVendorId);

  // Snapshot whether durable creds exist so a transient pairing failure/timeout never destroys a working session
  const existingCredRows = await sql<{ auth_creds: string | null }[]>`
    SELECT auth_creds FROM vendors WHERE id = ${effectiveVendorId}::uuid LIMIT 1
  `.catch(() => []);
  const hadExistingCreds = Boolean(existingCredRows[0]?.auth_creds);

  credsCache.delete(effectiveVendorId);
  lastSessionError.delete(effectiveVendorId);
  stagedPairingKeys.delete(effectiveVendorId);
  if (sessions.has(effectiveVendorId)) {
    const oldSock = sessions.get(effectiveVendorId)!;
    try {
      oldSock.ev.removeAllListeners("connection.update");
      oldSock.ev.removeAllListeners("creds.update");
      oldSock.ev.removeAllListeners("messages.upsert");
      oldSock.ev.removeAllListeners("presence.update");
      oldSock.end(undefined);
    } catch {}
    sessions.delete(effectiveVendorId);
  }
  if (vendor?.merchant_id) {
    merchantToVendor.delete(vendor.merchant_id);
  }

  // Stage fresh pairing in memory — old durable auth_creds / vendor_baileys_keys / Redis keys are only
  // wiped once the new session actually reaches 'open' (or on explicit disconnect).
  pendingFreshKeyWipe.add(effectiveVendorId);
  pairingActiveUntil.set(effectiveVendorId, Date.now() + 120_000);
  pendingPairingRestart.add(effectiveVendorId);

  const cleanupFailedPair = () => {
    pendingFreshKeyWipe.delete(effectiveVendorId);
    stagedPairingKeys.delete(effectiveVendorId);
    pairingActiveUntil.delete(effectiveVendorId);
    pendingPairingRestart.delete(effectiveVendorId);
    credsCache.delete(effectiveVendorId);
    const failedSock = sessions.get(effectiveVendorId);
    if (failedSock) {
      try {
        failedSock.ev.removeAllListeners("connection.update");
        failedSock.ev.removeAllListeners("creds.update");
        failedSock.ev.removeAllListeners("messages.upsert");
        failedSock.ev.removeAllListeners("presence.update");
        failedSock.end(undefined);
      } catch {}
      sessions.delete(effectiveVendorId);
    }
    if (vendor?.merchant_id) {
      merchantToVendor.delete(vendor.merchant_id);
    }
    if (hadExistingCreds) {
      scheduleReconnect(effectiveVendorId, 2_000);
    }
  };

  let sock: WASocket | null;
  try {
    sock = await createSession(effectiveVendorId, true, true);
    if (!sock) throw new Error("Failed to create session");
    logger.info({ vendorId: effectiveVendorId }, "Socket created, waiting for connection handshake...");

    await new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(() => {
        sock!.ev.off("connection.update", handler);
        logger.error({ vendorId: effectiveVendorId }, "Timeout waiting for socket to reach pairing state");
        reject(new Error("Socket did not reach pairing state in time"));
      }, 15_000);

      const handler = (update: any) => {
        logger.debug({ vendorId: effectiveVendorId, update }, "Pairing connection update");
        if (update.qr || update.connection === "open") {
          sock!.ev.off("connection.update", handler);
          clearTimeout(timeout);
          logger.info({ vendorId: effectiveVendorId }, "Socket ready, proceeding to request pairing code");
          resolve();
        }
      };

      sock!.ev.on("connection.update", handler);
    });

    if (!sock.authState.creds.registered) {
      pendingPairingRestart.add(effectiveVendorId);
      logger.info({ vendorId: effectiveVendorId, phone: normalised }, "Requesting pairing code from WhatsApp servers");
      const code = await sock.requestPairingCode(normalised);
      if (!isRedisQuotaExceeded()) {
        await redis.del(`baileys:last_error:${effectiveVendorId}`).catch(() => {});
      }
      await sql`
        UPDATE vendors
        SET business_line_number = ${normalised},
            session_status = 'pairing',
            last_error = NULL,
            updated_at = now()
        WHERE id = ${effectiveVendorId}::uuid
      `.catch(err => logger.warn({ err }, "[SessionManager] DB update failed"));
      statusMessages.set(effectiveVendorId, "Code ready — enter it on WhatsApp Linked Devices");
      logger.info({ vendorId: effectiveVendorId, codeIssued: true }, "Pairing code issued successfully");
      return {
        code,
        qr: lastQrCode.get(effectiveVendorId) ?? null,
        statusMessage: statusMessages.get(effectiveVendorId) ?? null,
        vendorId: effectiveVendorId,
        merchantId: vendor.merchant_id,
      };
    }

    pendingFreshKeyWipe.delete(effectiveVendorId);
    stagedPairingKeys.delete(effectiveVendorId);
    return {
      code: "already_registered",
      qr: null,
      statusMessage: "Connected",
      vendorId: effectiveVendorId,
      merchantId: vendor.merchant_id,
    };
  } catch (err) {
    cleanupFailedPair();
    throw err;
  }
}

/**
 * Cleanly disconnect and clear WhatsApp auth session for a vendor or merchant.
 */
export async function disconnectVendorSession(idOrMerchantId: string): Promise<void> {
  const vendor = await loadVendorConfig(idOrMerchantId).catch(() => null);
  const vendorId = vendor?.id || idOrMerchantId;

  clearReconnectTimer(vendorId);
  stopSessionHeartbeat(vendorId);
  pairingActiveUntil.delete(vendorId);
  pendingPairingRestart.delete(vendorId);
  pendingFreshKeyWipe.delete(vendorId);
  stagedPairingKeys.delete(vendorId);
  lastQrCode.delete(vendorId);
  lastSessionError.delete(vendorId);
  consecutiveConflictCount.delete(vendorId);
  consecutiveBadSessionCount.delete(vendorId);
  credsCache.delete(vendorId);
  statusMessages.set(vendorId, "Disconnected");

  const sock = sessions.get(vendorId);
  if (sock) {
    try {
      await sock.logout().catch(() => {});
      sock.ev.removeAllListeners("connection.update");
      sock.ev.removeAllListeners("creds.update");
      sock.ev.removeAllListeners("messages.upsert");
      sock.ev.removeAllListeners("presence.update");
      sock.end(undefined);
    } catch {}
    sessions.delete(vendorId);
  }
  if (vendor?.merchant_id) {
    merchantToVendor.delete(vendor.merchant_id);
  }

  if (!isRedisQuotaExceeded()) {
    await Promise.allSettled([
      redis.del(`baileys:creds:${vendorId}`),
      redis.del(`baileys:last_error:${vendorId}`),
      deleteRedisKeysByPrefix(`baileys:keys:${vendorId}:`),
    ]);
  }

  await sql`DELETE FROM vendor_baileys_keys WHERE vendor_id = ${vendorId}::uuid`.catch(() => {});
  await sql`
    UPDATE vendors
    SET session_status = 'logged_out', auth_creds = NULL, last_error = NULL, updated_at = now()
    WHERE id = ${vendorId}::uuid OR merchant_id = ${idOrMerchantId}::uuid
  `.catch(() => {});
  await sql`
    UPDATE whatsapp_sessions
    SET state = 'logged_out', owner_worker_id = NULL, lease_expires_at = NULL, updated_at = now()
    WHERE vendor_id = ${vendorId}::uuid OR merchant_id = ${idOrMerchantId}::uuid
  `.catch(() => {});
}

// ─── Public accessors ─────────────────────────────────────────────────────────

export function getSession(id: string): WASocket | undefined {
  if (sessions.has(id)) return sessions.get(id);
  const mappedVendorId = merchantToVendor.get(id);
  if (mappedVendorId && sessions.has(mappedVendorId)) return sessions.get(mappedVendorId);
  return undefined;
}

export function getAllActiveSessions(): string[] {
  return [...sessions.keys()];
}

export async function getSessionStatus(vendorId: string) {
  const resolvedId = merchantToVendor.get(vendorId) ?? vendorId;
  const active = sessions.has(resolvedId);
  const isPairing = (pairingActiveUntil.get(resolvedId) ?? 0) > Date.now();
  let lastError = lastSessionError.get(resolvedId);
  if (!lastError && !isRedisQuotaExceeded()) {
    lastError = (await redis.get(`baileys:last_error:${resolvedId}`).catch(() => null)) ?? undefined;
  }
  const rows = await sql<{ session_status: string; last_error: string | null }[]>`
    SELECT session_status, last_error FROM vendors WHERE id = ${vendorId}::uuid OR merchant_id = ${vendorId}::uuid LIMIT 1
  `.catch(() => []);

  const dbStatus = rows[0]?.session_status ?? (active ? "connected" : "unknown");
  // Report real live socket state — never lie with a stale DB 'connected' row when no socket is open.
  const isConnected = active && !isPairing && dbStatus !== "logged_out" && dbStatus !== "conflict";

  return {
    vendorId: resolvedId,
    connected: isConnected,
    inMemory: active,
    dbStatus,
    isPairing,
    qr: isPairing ? (lastQrCode.get(resolvedId) ?? null) : null,
    statusMessage:
      statusMessages.get(resolvedId) ??
      (isConnected
        ? "Connected"
        : isPairing
        ? "Waiting for link..."
        : dbStatus === "logged_out"
        ? "Unlinked — generate a pairing code to reconnect"
        : dbStatus === "reconnecting"
        ? "Reconnecting to WhatsApp..."
        : "Disconnected"),
    lastError: lastError || rows[0]?.last_error || null,
  };
}

// ─── Reprovision Alert ────────────────────────────────────────────────────────

async function alertVendorReprovision(vendorId: string): Promise<void> {
  const vendor = await loadVendorConfig(vendorId).catch(() => null);
  logger.error(
    { vendorId, phone: vendor?.personal_number },
    "VENDOR SESSION LOGGED OUT OR BANNED — reprovision required"
  );
}
