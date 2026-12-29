import { EventEmitter } from "node:events";
import { createRequire } from "node:module";
import { randomUUID } from "node:crypto";
import { sql, jsonb, BULLMQ_LOW_CHURN_OPTS } from "./clients.js";
import { logger } from "./logger.js";

const require = createRequire(import.meta.url);

/**
 * Backend selector:
 * - Default (`QUEUE_BACKEND` unset or anything other than `'redis'`): PostgreSQL (`pg_jobs`).
 *   Consumes 0 Redis commands for background queues, workers, and streams.
 * - Rollback (`QUEUE_BACKEND=redis`): delegates to BullMQ using the existing Redis client.
 */
export function isRedisQueueBackend(): boolean {
  return process.env.QUEUE_BACKEND === "redis";
}

export interface BackoffOptions {
  type?: "fixed" | "exponential" | string;
  delay?: number;
}

export interface RepeatOptions {
  pattern?: string;
  every?: number;
}

export interface JobCompatOpts {
  delay?: number;
  jobId?: string;
  attempts?: number;
  backoff?: number | BackoffOptions;
  repeat?: RepeatOptions;
  removeOnComplete?: boolean | number | Record<string, unknown>;
  removeOnFail?: boolean | number | Record<string, unknown>;
  priority?: number;
  [key: string]: unknown;
}

export interface QueueCompatOpts {
  connection?: unknown;
  defaultJobOptions?: JobCompatOpts;
  [key: string]: unknown;
}

export interface WorkerCompatOpts {
  connection?: unknown;
  concurrency?: number;
  lockDuration?: number;
  stalledInterval?: number;
  drainDelay?: number;
  maxStalledCount?: number;
  pollMs?: number;
  [key: string]: unknown;
}

export type PgJobState =
  | "waiting"
  | "delayed"
  | "active"
  | "completed"
  | "failed"
  | "unknown";

interface PgJobRow {
  id: string;
  queue_name: string;
  job_name: string;
  payload: any;
  status: string;
  attempts: number;
  max_attempts: number;
  backoff_ms: number;
  backoff_type: string;
  run_at: Date | string;
  locked_at: Date | string | null;
  last_error: string | null;
  dedupe_key: string | null;
  repeat_pattern: string | null;
  repeat_every_ms: number | null;
  remove_on_complete: boolean;
  remove_on_fail: boolean;
  created_at: Date | string;
  updated_at: Date | string;
}

export interface PgJob<T = any> {
  id: string;
  name: string;
  data: T;
  attemptsMade: number;
  opts: JobCompatOpts;
  updateProgress(progress: unknown): Promise<void>;
}

export interface PgJobHandle<T = any> extends PgJob<T> {
  getState(): Promise<PgJobState>;
  remove(): Promise<void>;
}

export interface QueueLike<T = any> extends EventEmitter {
  readonly name: string;
  add(jobName: string, data: T, opts?: JobCompatOpts): Promise<PgJobHandle<T>>;
  addBulk(
    jobs: Array<{ name: string; data: T; opts?: JobCompatOpts }>,
  ): Promise<PgJobHandle<T>[]>;
  getJob(jobId: string): Promise<PgJobHandle<T> | undefined>;
  getWaitingCount(): Promise<number>;
  getJobCounts(): Promise<{
    waiting: number;
    active: number;
    completed: number;
    failed: number;
    delayed: number;
  }>;
  getRepeatableJobs(): Promise<
    Array<{
      key: string;
      name: string;
      pattern: string | null;
      every: number | null;
      next: number;
    }>
  >;
  removeRepeatableByKey(key: string): Promise<void>;
  waitUntilReady(): Promise<void>;
  close(): Promise<void>;
}

export interface WorkerLike<T = any> extends EventEmitter {
  readonly name: string;
  close(): Promise<void>;
}

// ─── Lazy schema bootstrap (runs once per process) ──────────────────────────

const PG_JOBS_DDL_LOCK_KEY = 88442211;
let ensureTablePromise: Promise<void> | null = null;

export function ensurePgJobsTable(): Promise<void> {
  if (!ensureTablePromise) {
    ensureTablePromise = (async () => {
      // Use a transaction-scoped advisory lock (PgBouncer/Neon transaction-mode safe)
      // so concurrent service boots never deadlock on ALTER TABLE / CREATE INDEX.
      await sql.begin(async (tx) => {
        await tx`SELECT pg_advisory_xact_lock(${PG_JOBS_DDL_LOCK_KEY})`;
        await tx`
          CREATE TABLE IF NOT EXISTS pg_jobs (
            id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
            queue_name TEXT NOT NULL,
            job_name TEXT NOT NULL,
            payload JSONB NOT NULL DEFAULT '{}'::jsonb,
            status TEXT NOT NULL DEFAULT 'waiting',
            attempts INT NOT NULL DEFAULT 0,
            max_attempts INT NOT NULL DEFAULT 3,
            backoff_ms INT NOT NULL DEFAULT 2000,
            backoff_type TEXT NOT NULL DEFAULT 'exponential',
            run_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            locked_at TIMESTAMPTZ,
            last_error TEXT,
            dedupe_key TEXT,
            repeat_pattern TEXT,
            repeat_every_ms INT,
            remove_on_complete BOOLEAN NOT NULL DEFAULT true,
            remove_on_fail BOOLEAN NOT NULL DEFAULT false,
            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            UNIQUE (queue_name, dedupe_key)
          )
        `;
        await tx`
          ALTER TABLE pg_jobs
          ADD COLUMN IF NOT EXISTS repeat_every_ms INT
        `;
        await tx`
          ALTER TABLE pg_jobs
          ADD COLUMN IF NOT EXISTS remove_on_fail BOOLEAN NOT NULL DEFAULT false
        `;
        // Migrate legacy global UNIQUE(dedupe_key) to per-queue UNIQUE(queue_name, dedupe_key)
        await tx`
          DO $$
          BEGIN
            IF EXISTS (
              SELECT 1 FROM pg_constraint
              WHERE conrelid = 'pg_jobs'::regclass
                AND conname = 'pg_jobs_dedupe_key_key'
            ) THEN
              ALTER TABLE pg_jobs DROP CONSTRAINT pg_jobs_dedupe_key_key;
            END IF;
            IF NOT EXISTS (
              SELECT 1 FROM pg_constraint
              WHERE conrelid = 'pg_jobs'::regclass
                AND conname = 'pg_jobs_queue_dedupe_key'
            ) THEN
              ALTER TABLE pg_jobs ADD CONSTRAINT pg_jobs_queue_dedupe_key UNIQUE (queue_name, dedupe_key);
            END IF;
          END $$;
        `;
        await tx`
          CREATE INDEX IF NOT EXISTS idx_pg_jobs_waiting
          ON pg_jobs (queue_name, run_at)
          WHERE status = 'waiting'
        `;
        await tx`
          CREATE INDEX IF NOT EXISTS idx_pg_jobs_active
          ON pg_jobs (queue_name, locked_at)
          WHERE status = 'active'
        `;
      });
    })().catch((err) => {
      // Allow retry on transient DB connectivity errors
      ensureTablePromise = null;
      throw err;
    });
  }
  return ensureTablePromise;
}

// ─── Minimal 5-field cron parser (UTC, zero dependencies) ───────────────────

function parseCronField(field: string, min: number, max: number): Set<number> | null {
  const result = new Set<number>();
  const parts = field.split(",");
  for (const rawPart of parts) {
    const part = rawPart.trim();
    if (!part) return null;
    const [rangePart, stepPart] = part.split("/");
    const step = stepPart !== undefined ? Number(stepPart) : 1;
    if (!Number.isInteger(step) || step <= 0) return null;

    let start = min;
    let end = max;
    if (rangePart === "*") {
      start = min;
      end = max;
    } else if (rangePart.includes("-")) {
      const [a, b] = rangePart.split("-").map(Number);
      if (!Number.isInteger(a) || !Number.isInteger(b) || a < min || b > max || a > b) {
        return null;
      }
      start = a;
      end = b;
    } else {
      const val = Number(rangePart);
      if (!Number.isInteger(val) || val < min || val > max) return null;
      start = val;
      end = stepPart !== undefined ? max : val;
    }

    for (let v = start; v <= end; v += step) {
      result.add(v);
    }
  }
  return result.size > 0 ? result : null;
}

export function computeNextCronRun(pattern: string, from: Date = new Date()): Date {
  const fields = pattern.trim().split(/\s+/);
  if (fields.length !== 5) {
    // Fallback: 24h from now if pattern is malformed
    return new Date(from.getTime() + 24 * 60 * 60 * 1000);
  }
  const minutes = parseCronField(fields[0], 0, 59);
  const hours = parseCronField(fields[1], 0, 23);
  const daysOfMonth = parseCronField(fields[2], 1, 31);
  const months = parseCronField(fields[3], 1, 12);
  const daysOfWeek = parseCronField(fields[4], 0, 7);

  if (!minutes || !hours || !daysOfMonth || !months || !daysOfWeek) {
    return new Date(from.getTime() + 24 * 60 * 60 * 1000);
  }
  if (daysOfWeek.has(7)) daysOfWeek.add(0);

  const domWildcard = fields[2].trim() === "*";
  const dowWildcard = fields[4].trim() === "*";

  const candidate = new Date(from.getTime());
  candidate.setUTCSeconds(0, 0);
  candidate.setUTCMinutes(candidate.getUTCMinutes() + 1);

  const limitMs = from.getTime() + 366 * 24 * 60 * 60 * 1000;
  while (candidate.getTime() <= limitMs) {
    const mon = candidate.getUTCMonth() + 1;
    if (!months.has(mon)) {
      candidate.setUTCMonth(candidate.getUTCMonth() + 1, 1);
      candidate.setUTCHours(0, 0, 0, 0);
      continue;
    }

    const domMatch = daysOfMonth.has(candidate.getUTCDate());
    const dowMatch = daysOfWeek.has(candidate.getUTCDay());
    const dayMatches =
      domWildcard || dowWildcard ? domMatch && dowMatch : domMatch || dowMatch;
    if (!dayMatches) {
      candidate.setUTCDate(candidate.getUTCDate() + 1);
      candidate.setUTCHours(0, 0, 0, 0);
      continue;
    }

    if (!hours.has(candidate.getUTCHours())) {
      candidate.setUTCHours(candidate.getUTCHours() + 1, 0, 0, 0);
      continue;
    }

    if (!minutes.has(candidate.getUTCMinutes())) {
      candidate.setUTCMinutes(candidate.getUTCMinutes() + 1, 0, 0);
      continue;
    }

    return candidate;
  }

  return new Date(from.getTime() + 24 * 60 * 60 * 1000);
}

function computeNextRepeatDate(
  pattern: string | null,
  everyMs: number | null,
  from: Date = new Date(),
): Date | null {
  if (pattern) return computeNextCronRun(pattern, from);
  if (everyMs && everyMs > 0) return new Date(from.getTime() + everyMs);
  return null;
}

function parseBackoff(backoff?: number | BackoffOptions): {
  type: "fixed" | "exponential";
  delay: number;
} {
  if (typeof backoff === "number" && Number.isFinite(backoff)) {
    return { type: "fixed", delay: Math.max(0, Math.round(backoff)) };
  }
  if (backoff && typeof backoff === "object") {
    const type = backoff.type === "fixed" ? "fixed" : "exponential";
    const delay = Number.isFinite(backoff.delay)
      ? Math.max(0, Math.round(Number(backoff.delay)))
      : 2000;
    return { type, delay };
  }
  return { type: "exponential", delay: 2000 };
}

function normalizeRemoveOnComplete(val: JobCompatOpts["removeOnComplete"]): boolean {
  if (val === undefined) return true;
  if (typeof val === "boolean") return val;
  return true;
}

function normalizeRemoveOnFail(val: JobCompatOpts["removeOnFail"]): boolean {
  if (typeof val === "boolean") return val;
  return false;
}

function mapRowToState(row: PgJobRow): PgJobState {
  if (row.status === "waiting") {
    const runAtMs = new Date(row.run_at).getTime();
    return runAtMs > Date.now() ? "delayed" : "waiting";
  }
  if (row.status === "active") return "active";
  if (row.status === "completed") return "completed";
  if (row.status === "failed") return "failed";
  return "unknown";
}

function buildHandleFromRow<T>(row: PgJobRow): PgJobHandle<T> {
  const opts: JobCompatOpts = {
    jobId: row.dedupe_key ?? undefined,
    attempts: row.max_attempts,
    backoff: {
      type: row.backoff_type === "fixed" ? "fixed" : "exponential",
      delay: row.backoff_ms,
    },
    repeat:
      row.repeat_pattern || row.repeat_every_ms
        ? {
            pattern: row.repeat_pattern ?? undefined,
            every: row.repeat_every_ms ?? undefined,
          }
        : undefined,
    removeOnComplete: row.remove_on_complete,
    removeOnFail: row.remove_on_fail,
  };

  return {
    id: row.dedupe_key ?? row.id,
    name: row.job_name,
    data: row.payload as T,
    attemptsMade: row.attempts,
    opts,
    async updateProgress(_progress: unknown): Promise<void> {
      // No-op in pg_jobs minimal schema; preserves BullMQ job API compatibility.
    },
    async getState(): Promise<PgJobState> {
      return mapRowToState(row);
    },
    async remove(): Promise<void> {
      await ensurePgJobsTable();
      await sql`
        DELETE FROM pg_jobs
        WHERE id = ${row.id}::uuid
          AND status <> 'active'
      `;
    },
  };
}

function buildNoopHandle<T>(
  id: string,
  jobName: string,
  data: T,
  opts: JobCompatOpts,
): PgJobHandle<T> {
  return {
    id,
    name: jobName,
    data,
    attemptsMade: 0,
    opts,
    async updateProgress(): Promise<void> {},
    async getState(): Promise<PgJobState> {
      return "unknown";
    },
    async remove(): Promise<void> {},
  };
}

// ─── PgQueue ────────────────────────────────────────────────────────────────

export class PgQueue<T = any> extends EventEmitter implements QueueLike<T> {
  public readonly name: string;
  private readonly defaultJobOptions: JobCompatOpts;

  constructor(name: string, opts?: QueueCompatOpts) {
    super();
    this.name = name;
    this.defaultJobOptions = opts?.defaultJobOptions ?? {};
  }

  public async add(
    jobName: string,
    data: T,
    opts?: JobCompatOpts,
  ): Promise<PgJobHandle<T>> {
    await ensurePgJobsTable();

    const merged: JobCompatOpts = { ...this.defaultJobOptions, ...(opts ?? {}) };
    const rawAttempts = Number(merged.attempts ?? 3);
    const maxAttempts = Number.isFinite(rawAttempts) ? Math.max(1, Math.round(rawAttempts)) : 3;
    const { type: backoffType, delay: backoffMs } = parseBackoff(merged.backoff);
    const repeatPattern = merged.repeat?.pattern ?? null;
    const repeatEveryMs =
      merged.repeat?.every && merged.repeat.every > 0
        ? Math.round(merged.repeat.every)
        : null;
    const removeOnComplete = normalizeRemoveOnComplete(merged.removeOnComplete);
    const removeOnFail = normalizeRemoveOnFail(merged.removeOnFail);

    const delayMs =
      typeof merged.delay === "number" && Number.isFinite(merged.delay) && merged.delay > 0
        ? Math.round(merged.delay)
        : 0;

    let runAt: Date;
    if (delayMs > 0) {
      runAt = new Date(Date.now() + delayMs);
    } else if (repeatPattern || repeatEveryMs) {
      runAt = computeNextRepeatDate(repeatPattern, repeatEveryMs, new Date()) ?? new Date();
    } else {
      runAt = new Date();
    }

    const dedupeKey =
      merged.jobId !== undefined && merged.jobId !== null && String(merged.jobId).length > 0
        ? String(merged.jobId)
        : repeatPattern || repeatEveryMs
          ? `repeat:${this.name}:${jobName}:${repeatPattern ?? `every:${repeatEveryMs}`}`
          : null;

    const payloadJson = jsonb(data ?? {});

    const tryInsert = () =>
      delayMs > 0
        ? sql<PgJobRow[]>`
            INSERT INTO pg_jobs (
              queue_name,
              job_name,
              payload,
              status,
              attempts,
              max_attempts,
              backoff_ms,
              backoff_type,
              run_at,
              dedupe_key,
              repeat_pattern,
              repeat_every_ms,
              remove_on_complete,
              remove_on_fail
            )
            VALUES (
              ${this.name},
              ${jobName},
              ${payloadJson},
              'waiting',
              0,
              ${maxAttempts},
              ${backoffMs},
              ${backoffType},
              NOW() + (${delayMs} * INTERVAL '1 millisecond'),
              ${dedupeKey},
              ${repeatPattern},
              ${repeatEveryMs},
              ${removeOnComplete},
              ${removeOnFail}
            )
            ON CONFLICT (queue_name, dedupe_key) DO NOTHING
            RETURNING *
          `
        : sql<PgJobRow[]>`
            INSERT INTO pg_jobs (
              queue_name,
              job_name,
              payload,
              status,
              attempts,
              max_attempts,
              backoff_ms,
              backoff_type,
              run_at,
              dedupe_key,
              repeat_pattern,
              repeat_every_ms,
              remove_on_complete,
              remove_on_fail
            )
            VALUES (
              ${this.name},
              ${jobName},
              ${payloadJson},
              'waiting',
              0,
              ${maxAttempts},
              ${backoffMs},
              ${backoffType},
              ${runAt.toISOString()}::timestamptz,
              ${dedupeKey},
              ${repeatPattern},
              ${repeatEveryMs},
              ${removeOnComplete},
              ${removeOnFail}
            )
            ON CONFLICT (queue_name, dedupe_key) DO NOTHING
            RETURNING *
          `;

    try {
      const inserted = await tryInsert();
      if (inserted.length > 0) {
        return buildHandleFromRow<T>(inserted[0]);
      }

      // Dedupe conflict (scoped to this queue): return existing job handle cleanly without throwing.
      if (dedupeKey) {
        const existing = await sql<PgJobRow[]>`
          SELECT * FROM pg_jobs
          WHERE queue_name = ${this.name}
            AND dedupe_key = ${dedupeKey}
          LIMIT 1
        `;
        if (existing.length > 0) {
          return buildHandleFromRow<T>(existing[0]);
        }

        // Guard against concurrent delete between INSERT ... ON CONFLICT DO NOTHING and SELECT.
        const retried = await tryInsert();
        if (retried.length > 0) {
          return buildHandleFromRow<T>(retried[0]);
        }
        const existingAfterRetry = await sql<PgJobRow[]>`
          SELECT * FROM pg_jobs
          WHERE queue_name = ${this.name}
            AND dedupe_key = ${dedupeKey}
          LIMIT 1
        `;
        if (existingAfterRetry.length > 0) {
          return buildHandleFromRow<T>(existingAfterRetry[0]);
        }
      }

      return buildNoopHandle<T>(dedupeKey ?? randomUUID(), jobName, data, merged);
    } catch (err) {
      this.emit("error", err instanceof Error ? err : new Error(String(err)));
      throw err;
    }
  }

  public async addBulk(
    jobs: Array<{ name: string; data: T; opts?: JobCompatOpts }>,
  ): Promise<PgJobHandle<T>[]> {
    const handles: PgJobHandle<T>[] = [];
    for (const j of jobs) {
      handles.push(await this.add(j.name, j.data, j.opts));
    }
    return handles;
  }

  public async getJob(jobId: string): Promise<PgJobHandle<T> | undefined> {
    await ensurePgJobsTable();
    const isUuid =
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(jobId);

    const rows = isUuid
      ? await sql<PgJobRow[]>`
          SELECT * FROM pg_jobs
          WHERE queue_name = ${this.name}
            AND (dedupe_key = ${jobId} OR id = ${jobId}::uuid)
          LIMIT 1
        `
      : await sql<PgJobRow[]>`
          SELECT * FROM pg_jobs
          WHERE queue_name = ${this.name}
            AND dedupe_key = ${jobId}
          LIMIT 1
        `;

    if (rows.length === 0) return undefined;
    return buildHandleFromRow<T>(rows[0]);
  }

  public async getWaitingCount(): Promise<number> {
    await ensurePgJobsTable();
    const rows = await sql<{ count: string }[]>`
      SELECT COUNT(*)::text AS count
      FROM pg_jobs
      WHERE queue_name = ${this.name}
        AND status = 'waiting'
    `;
    return Number(rows[0]?.count ?? 0);
  }

  public async getJobCounts(): Promise<{
    waiting: number;
    active: number;
    completed: number;
    failed: number;
    delayed: number;
  }> {
    await ensurePgJobsTable();
    const rows = await sql<{
      waiting: string;
      delayed: string;
      active: string;
      completed: string;
      failed: string;
    }[]>`
      SELECT
        COUNT(*) FILTER (WHERE status = 'waiting' AND run_at <= NOW())::text AS waiting,
        COUNT(*) FILTER (WHERE status = 'waiting' AND run_at > NOW())::text AS delayed,
        COUNT(*) FILTER (WHERE status = 'active')::text AS active,
        COUNT(*) FILTER (WHERE status = 'completed')::text AS completed,
        COUNT(*) FILTER (WHERE status = 'failed')::text AS failed
      FROM pg_jobs
      WHERE queue_name = ${this.name}
    `;
    const r = rows[0];
    return {
      waiting: Number(r?.waiting ?? 0),
      delayed: Number(r?.delayed ?? 0),
      active: Number(r?.active ?? 0),
      completed: Number(r?.completed ?? 0),
      failed: Number(r?.failed ?? 0),
    };
  }

  public async getRepeatableJobs(): Promise<
    Array<{
      key: string;
      name: string;
      pattern: string | null;
      every: number | null;
      next: number;
    }>
  > {
    await ensurePgJobsTable();
    const rows = await sql<PgJobRow[]>`
      SELECT *
      FROM pg_jobs
      WHERE queue_name = ${this.name}
        AND (repeat_pattern IS NOT NULL OR repeat_every_ms IS NOT NULL)
        AND status IN ('waiting', 'active', 'delayed')
      ORDER BY run_at ASC
    `;
    return rows.map((r) => ({
      key: r.dedupe_key ?? r.id,
      name: r.job_name,
      pattern: r.repeat_pattern,
      every: r.repeat_every_ms,
      next: new Date(r.run_at).getTime(),
    }));
  }

  public async removeRepeatableByKey(key: string): Promise<void> {
    await ensurePgJobsTable();
    const isUuid =
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(key);
    if (isUuid) {
      await sql`
        DELETE FROM pg_jobs
        WHERE queue_name = ${this.name}
          AND (dedupe_key = ${key} OR id = ${key}::uuid)
          AND status <> 'active'
      `;
    } else {
      await sql`
        DELETE FROM pg_jobs
        WHERE queue_name = ${this.name}
          AND dedupe_key = ${key}
          AND status <> 'active'
      `;
    }
  }

  public async waitUntilReady(): Promise<void> {
    await ensurePgJobsTable();
  }

  public async close(): Promise<void> {
    this.removeAllListeners();
  }
}

// ─── PgWorker ───────────────────────────────────────────────────────────────

export class PgWorker<T = any> extends EventEmitter implements WorkerLike<T> {
  public readonly name: string;
  private readonly processor: (job: PgJob<T>) => Promise<any>;
  private readonly pollMs: number;
  private readonly concurrency: number;
  private readonly lockDurationMs: number;

  private timer: NodeJS.Timeout | null = null;
  private closed = false;
  private isPolling = false;
  private activeTickPromise: Promise<void> | null = null;
  private inFlight = new Set<Promise<void>>();
  private lastRecoveryAt = 0;
  private lastErrorLogAt = 0;
  private lastErrorMessage = "";

  constructor(
    name: string,
    processor: (job: PgJob<T>) => Promise<any>,
    opts?: WorkerCompatOpts,
  ) {
    super();
    this.name = name;
    this.processor = processor;
    this.pollMs = Math.max(
      250,
      Number(opts?.pollMs ?? process.env.PG_QUEUE_POLL_MS ?? 3000),
    );
    this.concurrency = Math.max(1, Math.min(Number(opts?.concurrency ?? 1), 20));
    this.lockDurationMs = Math.max(10_000, Number(opts?.lockDuration ?? 120_000));

    this.scheduleNext(this.pollMs);
  }

  private scheduleNext(delayMs: number): void {
    if (this.closed) return;
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      const p = this.tick().finally(() => {
        if (this.activeTickPromise === p) this.activeTickPromise = null;
      });
      this.activeTickPromise = p;
    }, delayMs);
  }

  private emitThrottledError(err: unknown): void {
    const error = err instanceof Error ? err : new Error(String(err));
    const now = Date.now();
    if (error.message !== this.lastErrorMessage || now - this.lastErrorLogAt > 60_000) {
      this.lastErrorMessage = error.message;
      this.lastErrorLogAt = now;
      if (this.listenerCount("error") > 0) {
        this.emit("error", error);
      } else {
        logger.warn(`[PgWorker:${this.name}] Poll notice: ${error.message}`);
      }
    }
  }

  private async recoverStaleLocks(): Promise<void> {
    const now = Date.now();
    if (now - this.lastRecoveryAt < 30_000) return;
    this.lastRecoveryAt = now;

    // Recover active jobs whose lock expired (strictly using locked_at, never created_at).
    // 1. Reschedule exhausted repeatable jobs using their real repeat schedule.
    const staleRepeatables = await sql<{
      id: string;
      repeat_pattern: string | null;
      repeat_every_ms: number | null;
      locked_at: Date | string;
    }[]>`
      SELECT id, repeat_pattern, repeat_every_ms, locked_at
      FROM pg_jobs
      WHERE queue_name = ${this.name}
        AND status = 'active'
        AND locked_at IS NOT NULL
        AND locked_at < NOW() - (${this.lockDurationMs} * INTERVAL '1 millisecond')
        AND attempts >= max_attempts
        AND (repeat_pattern IS NOT NULL OR repeat_every_ms IS NOT NULL)
    `;
    for (const r of staleRepeatables) {
      const nextRunAt =
        computeNextRepeatDate(r.repeat_pattern, r.repeat_every_ms, new Date()) ??
        new Date(Date.now() + 24 * 60 * 60 * 1000);
      const lockedAtIso = new Date(r.locked_at).toISOString();
      await sql`
        UPDATE pg_jobs
        SET status = 'waiting',
            attempts = 0,
            run_at = ${nextRunAt.toISOString()}::timestamptz,
            locked_at = NULL,
            last_error = COALESCE(last_error, 'Recovered stale active lock'),
            updated_at = NOW()
        WHERE id = ${r.id}::uuid
          AND status = 'active'
          AND locked_at = ${lockedAtIso}::timestamptz
      `;
    }

    // 2. Delete exhausted non-repeatable jobs configured with remove_on_fail = true
    await sql`
      DELETE FROM pg_jobs
      WHERE queue_name = ${this.name}
        AND status = 'active'
        AND locked_at IS NOT NULL
        AND locked_at < NOW() - (${this.lockDurationMs} * INTERVAL '1 millisecond')
        AND attempts >= max_attempts
        AND repeat_pattern IS NULL
        AND repeat_every_ms IS NULL
        AND remove_on_fail = true
    `;

    // 3. Recover remaining stale active locks
    await sql`
      UPDATE pg_jobs
      SET status = CASE
            WHEN attempts >= max_attempts AND repeat_pattern IS NULL AND repeat_every_ms IS NULL
              THEN 'failed'
            ELSE 'waiting'
          END,
          run_at = NOW(),
          locked_at = NULL,
          last_error = COALESCE(last_error, 'Recovered stale active lock'),
          updated_at = NOW()
      WHERE queue_name = ${this.name}
        AND status = 'active'
        AND locked_at IS NOT NULL
        AND locked_at < NOW() - (${this.lockDurationMs} * INTERVAL '1 millisecond')
        AND NOT (attempts >= max_attempts AND (repeat_pattern IS NOT NULL OR repeat_every_ms IS NOT NULL))
    `;
  }

  private async tick(): Promise<void> {
    if (this.closed || this.isPolling) return;
    const availableSlots = this.concurrency - this.inFlight.size;
    if (availableSlots <= 0) {
      this.scheduleNext(Math.min(this.pollMs, 500));
      return;
    }

    this.isPolling = true;
    let claimedCount = 0;

    try {
      await ensurePgJobsTable();
      await this.recoverStaleLocks();

      const rows = await sql<PgJobRow[]>`
        WITH claimed AS (
          SELECT id
          FROM pg_jobs
          WHERE queue_name = ${this.name}
            AND status = 'waiting'
            AND run_at <= NOW()
          ORDER BY run_at ASC, created_at ASC
          LIMIT ${availableSlots}
          FOR UPDATE SKIP LOCKED
        )
        UPDATE pg_jobs j
        SET status = 'active',
            locked_at = date_trunc('milliseconds', NOW()),
            attempts = j.attempts + 1,
            updated_at = NOW()
        FROM claimed
        WHERE j.id = claimed.id
        RETURNING j.*
      `;

      claimedCount = rows.length;
      this.lastErrorMessage = "";

      if (this.closed && rows.length > 0) {
        // Release rows claimed during shutdown back to waiting instead of running mid-close
        for (const row of rows) {
          await sql`
            UPDATE pg_jobs
            SET status = 'waiting', locked_at = NULL, attempts = GREATEST(attempts - 1, 0), updated_at = NOW()
            WHERE id = ${row.id}::uuid AND status = 'active' AND locked_at = ${row.locked_at ? new Date(row.locked_at).toISOString() : null}::timestamptz
          `.catch(() => {});
        }
        return;
      }

      for (const row of rows) {
        const p = this.processRow(row).finally(() => {
          this.inFlight.delete(p);
        });
        this.inFlight.add(p);
      }
    } catch (err) {
      this.emitThrottledError(err);
    } finally {
      this.isPolling = false;
      if (!this.closed) {
        // Drain quickly if batch was full; otherwise wait pollMs.
        const nextDelay = claimedCount >= availableSlots ? 100 : this.pollMs;
        this.scheduleNext(nextDelay);
      }
    }
  }

  private async processRow(row: PgJobRow): Promise<void> {
    const job: PgJob<T> = {
      id: row.dedupe_key ?? row.id,
      name: row.job_name,
      data: row.payload as T,
      attemptsMade: Math.max(0, row.attempts - 1),
      opts: {
        jobId: row.dedupe_key ?? undefined,
        attempts: row.max_attempts,
        backoff: {
          type: row.backoff_type === "fixed" ? "fixed" : "exponential",
          delay: row.backoff_ms,
        },
        repeat:
          row.repeat_pattern || row.repeat_every_ms
            ? {
                pattern: row.repeat_pattern ?? undefined,
                every: row.repeat_every_ms ?? undefined,
              }
            : undefined,
        removeOnComplete: row.remove_on_complete,
        removeOnFail: row.remove_on_fail,
      },
      async updateProgress(): Promise<void> {},
    };

    const isRepeatable = Boolean(row.repeat_pattern || row.repeat_every_ms);
    let currentLockAt = row.locked_at ? new Date(row.locked_at).toISOString() : null;
    const renewIntervalMs = Math.max(10_000, Math.floor(this.lockDurationMs / 3));
    let activeRenewPromise: Promise<void> | null = null;
    let lockLost = false;

    const renewTimer = setInterval(() => {
      if (this.closed || !currentLockAt || activeRenewPromise || lockLost) return;
      const lockSnapshot = currentLockAt;
      activeRenewPromise = (async () => {
        try {
          const renewed = await sql<{ locked_at: Date | string }[]>`
            UPDATE pg_jobs
            SET locked_at = date_trunc('milliseconds', NOW()),
                updated_at = NOW()
            WHERE id = ${row.id}::uuid
              AND status = 'active'
              AND locked_at = ${lockSnapshot}::timestamptz
            RETURNING locked_at
          `;
          if (renewed.length > 0 && renewed[0].locked_at) {
            currentLockAt = new Date(renewed[0].locked_at).toISOString();
          } else {
            lockLost = true;
          }
        } catch (renewErr) {
          this.emitThrottledError(renewErr);
        } finally {
          activeRenewPromise = null;
        }
      })();
    }, renewIntervalMs);
    renewTimer.unref?.();

    const stopRenew = async () => {
      clearInterval(renewTimer);
      if (activeRenewPromise) {
        await activeRenewPromise.catch(() => {});
      }
    };

    try {
      const result = await this.processor(job);
      await stopRenew();

      // Fence completion/deletion by (status = 'active' AND locked_at = currentLockAt)
      // so a slow worker whose lock expired can never delete or overwrite a newer claimant's row.
      if (isRepeatable) {
        const nextRunAt =
          computeNextRepeatDate(row.repeat_pattern, row.repeat_every_ms, new Date()) ??
          new Date(Date.now() + 24 * 60 * 60 * 1000);
        await sql`
          UPDATE pg_jobs
          SET status = 'waiting',
              attempts = 0,
              run_at = ${nextRunAt.toISOString()}::timestamptz,
              locked_at = NULL,
              last_error = NULL,
              updated_at = NOW()
          WHERE id = ${row.id}::uuid
            AND status = 'active'
            AND locked_at = ${currentLockAt}::timestamptz
        `;
      } else if (row.remove_on_complete) {
        await sql`
          DELETE FROM pg_jobs
          WHERE id = ${row.id}::uuid
            AND status = 'active'
            AND locked_at = ${currentLockAt}::timestamptz
        `;
      } else {
        await sql`
          UPDATE pg_jobs
          SET status = 'completed',
              locked_at = NULL,
              last_error = NULL,
              updated_at = NOW()
          WHERE id = ${row.id}::uuid
            AND status = 'active'
            AND locked_at = ${currentLockAt}::timestamptz
        `;
      }

      this.emit("completed", job, result);
    } catch (err) {
      await stopRenew();
      const error = err instanceof Error ? err : new Error(String(err));
      const errMsg = error.message.slice(0, 2000);
      job.attemptsMade = row.attempts;

      try {
        if (row.attempts >= row.max_attempts) {
          if (isRepeatable) {
            // Keep recurring cron jobs alive after a transient failure
            const nextRunAt =
              computeNextRepeatDate(row.repeat_pattern, row.repeat_every_ms, new Date()) ??
              new Date(Date.now() + 24 * 60 * 60 * 1000);
            await sql`
              UPDATE pg_jobs
              SET status = 'waiting',
                  attempts = 0,
                  run_at = ${nextRunAt.toISOString()}::timestamptz,
                  locked_at = NULL,
                  last_error = ${errMsg},
                  updated_at = NOW()
              WHERE id = ${row.id}::uuid
                AND status = 'active'
                AND locked_at = ${currentLockAt}::timestamptz
            `;
          } else if (row.remove_on_fail) {
            await sql`
              DELETE FROM pg_jobs
              WHERE id = ${row.id}::uuid
                AND status = 'active'
                AND locked_at = ${currentLockAt}::timestamptz
            `;
          } else {
            await sql`
              UPDATE pg_jobs
              SET status = 'failed',
                  locked_at = NULL,
                  last_error = ${errMsg},
                  updated_at = NOW()
              WHERE id = ${row.id}::uuid
                AND status = 'active'
                AND locked_at = ${currentLockAt}::timestamptz
            `;
          }
        } else {
          const delayMs =
            row.backoff_type === "fixed"
              ? Math.min(row.backoff_ms, 3_600_000)
              : Math.min(
                  row.backoff_ms * Math.pow(2, Math.max(0, row.attempts - 1)),
                  3_600_000,
                );
          await sql`
            UPDATE pg_jobs
            SET status = 'waiting',
                locked_at = NULL,
                run_at = NOW() + (${Math.round(delayMs)} * INTERVAL '1 millisecond'),
                last_error = ${errMsg},
                updated_at = NOW()
            WHERE id = ${row.id}::uuid
              AND status = 'active'
              AND locked_at = ${currentLockAt}::timestamptz
          `;
        }
      } catch (updateErr) {
        this.emitThrottledError(updateErr);
      }

      this.emit("failed", job, error);
    } finally {
      clearInterval(renewTimer);
    }
  }

  public async close(): Promise<void> {
    this.closed = true;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    if (this.activeTickPromise) {
      await Promise.allSettled([this.activeTickPromise]);
    }
    if (this.inFlight.size > 0) {
      await Promise.allSettled(Array.from(this.inFlight));
    }
    this.removeAllListeners();
  }
}

// ─── Queue & Worker Factories (default: Postgres, rollback: QUEUE_BACKEND=redis)

function loadBullMqAndRedis(): {
  BullQueue: any;
  BullWorker: any;
  redisConnection: Record<string, unknown>;
} {
  const bullmq = require("bullmq");
  const { redis } = require("./clients.js");
  return {
    BullQueue: bullmq.Queue,
    BullWorker: bullmq.Worker,
    redisConnection: { ...redis.options, maxRetriesPerRequest: null },
  };
}

export function createQueue<T = any>(
  name: string,
  opts?: QueueCompatOpts,
): QueueLike<T> {
  if (isRedisQueueBackend()) {
    const { BullQueue, redisConnection } = loadBullMqAndRedis();
    return new BullQueue(name, {
      ...opts,
      connection: opts?.connection ?? redisConnection,
    }) as QueueLike<T>;
  }
  return new PgQueue<T>(name, opts);
}

export function createWorker<T = any>(
  name: string,
  processor: (job: PgJob<T>) => Promise<any>,
  opts?: WorkerCompatOpts,
): WorkerLike<T> {
  if (isRedisQueueBackend()) {
    const { BullWorker, redisConnection } = loadBullMqAndRedis();
    return new BullWorker(name, processor, {
      ...BULLMQ_LOW_CHURN_OPTS,
      ...opts,
      connection: opts?.connection ?? redisConnection,
    }) as WorkerLike<T>;
  }
  return new PgWorker<T>(name, processor, opts);
}
