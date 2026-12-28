import { logger } from "@ace/shared/logger.js";
import dns from "node:dns";
import net from "node:net";

if (typeof dns.setDefaultResultOrder === "function") {
  dns.setDefaultResultOrder("ipv4first");
}
if (typeof net.setDefaultAutoSelectFamily === "function") {
  net.setDefaultAutoSelectFamily(false);
}
// Override DNS servers to use public DNS by default on Windows (where the WSL
// bridge resolver intermittently fails on external hosts like Neon pooler),
// unless FORCE_PUBLIC_DNS=false. On Linux/containers, require FORCE_PUBLIC_DNS=true
// so Docker/K8s private DNS continues to work.
const shouldForcePublicDns =
  process.env.FORCE_PUBLIC_DNS === "true" ||
  (process.platform === "win32" && process.env.FORCE_PUBLIC_DNS !== "false");
if (shouldForcePublicDns && typeof dns.setServers === "function") {
  try { dns.setServers(['8.8.8.8', '1.1.1.1', '8.8.4.4']); } catch {}
}

import postgres from "postgres";
import { Redis } from "ioredis";

const connectionString = process.env.DATABASE_URL;
if (!connectionString) {
  throw new Error("DATABASE_URL is not set");
}

export const sql = postgres(connectionString, {
  // Neon's pooled connection string already handles pooling at the proxy
  // level, so keep this client-side pool small and disable prepared statements
  // for PgBouncer transaction mode compatibility.
  max: 10,
  idle_timeout: 20,
  connect_timeout: 25,
  max_lifetime: 60 * 15,
  prepare: false, // Required for PgBouncer / Neon transaction pooler
});

/**
 * Wrap a typed value bound for a JSONB column. postgres.js types `sql.json`'s
 * parameter as `JSONValue`, which requires a string index signature that plain
 * domain interfaces (OrderState, NegotiationArc, …) deliberately don't carry.
 * Centralising the one unavoidable cast here keeps every insert site clean and
 * fully type-checked instead of sprinkling `as any` across services.
 */
/**
 * Low-churn BullMQ Worker options tailored for metered Redis providers (e.g. Upstash).
 * Cuts idle Lua stalled-check & drain polling by ~10x with zero loss of durability.
 */
export const BULLMQ_LOW_CHURN_OPTS = {
  stalledInterval: Number(process.env.BULLMQ_STALLED_INTERVAL_MS || 300_000), // 5 min (default 30s)
  lockDuration: Number(process.env.BULLMQ_LOCK_DURATION_MS || 60_000),       // 60s (default 30s)
  drainDelay: Number(process.env.BULLMQ_DRAIN_DELAY_SEC || 30),              // 30s (default 5s)
  maxStalledCount: 1,
};

export function jsonb(value: unknown): ReturnType<typeof sql.json> {
  return sql.json(value as Parameters<typeof sql.json>[0]);
}

const redisUrl = process.env.REDIS_URL ?? "redis://127.0.0.1:6381";

let redisQuotaExceededUntil = 0;
const QUOTA_BACKOFF_MS = 5 * 60 * 1000; // 5 min cooldown when Upstash quota is exhausted
const QUOTA_ERROR_RE = /max requests limit exceeded|ERR max requests|limit exceeded/i;

export function isRedisQuotaExceeded(): boolean {
  return Date.now() < redisQuotaExceededUntil;
}

export const redis = new Redis(redisUrl, {
  maxRetriesPerRequest: 1,
  enableReadyCheck: false,
  keepAlive: 10000,
  connectTimeout: 5000,
  commandTimeout: 3000, // Never let hung/quota-backed-off Redis commands stall HTTP requests for 5m
  lazyConnect: false,
  retryStrategy(times) {
    // When Upstash Free Tier quota is exhausted, back off hard so retries don't burn requests
    if (Date.now() < redisQuotaExceededUntil) {
      return QUOTA_BACKOFF_MS;
    }
    // Capped exponential backoff: 1s up to 30s
    return Math.min(times * 1000, 30_000);
  },
});

let lastRedisErrorLog = 0;
let lastRedisErrorMessage = "";

// Throttle errors to at most once every 60s (5 min for quota errors) to avoid terminal spam
redis.on("error", (err) => {
  const now = Date.now();
  const isQuota = QUOTA_ERROR_RE.test(err.message);
  if (isQuota) {
    redisQuotaExceededUntil = now + QUOTA_BACKOFF_MS;
  }
  const throttleMs = isQuota ? QUOTA_BACKOFF_MS : 60_000;
  if (err.message !== lastRedisErrorMessage || now - lastRedisErrorLog > throttleMs) {
    lastRedisErrorMessage = err.message;
    lastRedisErrorLog = now;
    if (isQuota) {
      logger.warn(
        `[redis] quota limit exceeded (${err.message}). Backing off retries for 5m; Postgres queues remain unaffected.`,
      );
    } else {
      logger.warn(`[redis] connection notice: ${err.message}. Retrying in background...`);
    }
  }
});

redis.on("connect", () => {
  lastRedisErrorMessage = "";
  logger.info("[redis] connected successfully");
});
