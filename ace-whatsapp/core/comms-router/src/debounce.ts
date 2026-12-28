import { logger } from "@ace/shared/logger.js";
// core/comms-router/src/debounce.ts
//
// THE PROBLEM THIS SOLVES (from our earlier discussion): a customer sends
// "hey", then 2 seconds later "I need that black gown", then 3 seconds
// later "the one from your IG post". Naively, that's 3 separate triggers
// to the LLM, 3 separate replies, and a confusing customer experience.
//
// THE PATTERN: "debounce with a sliding window via job replacement."
//   - Every inbound message gets pushed onto a per-customer Redis list
//     (the "scratch buffer").
//   - We also try to schedule a delayed BullMQ job, keyed by customerId,
//     to fire DEBOUNCE_MS from now.
//   - If a delayed job for this customerId ALREADY exists, we remove it
//     and re-add it — resetting the timer. This is the "sliding window":
//     as long as messages keep arriving faster than DEBOUNCE_MS apart,
//     the job never fires.
//   - When the customer finally goes quiet for DEBOUNCE_MS, the job
//     fires, the worker drains the scratch buffer, and THAT'S the
//     ConversationTurn handed to ai-negotiator.
//
// WHY BULLMQ over a raw `setTimeout`: setTimeout lives in process memory.
// If ingestion-service restarts (deploy, crash) mid-debounce, you lose the
// timer and that customer's turn never fires. BullMQ persists the delayed
// job in Redis — survives restarts, and lets you run multiple
// comms-router instances without double-processing (BullMQ's locking
// ensures one worker picks up each job).
//
// TRADE-OFF WORTH KNOWING: this means a "turn" can wait up to DEBOUNCE_MS
// even for a single, complete message (worst case: customer sends one
// message and goes silent — they wait the full window for a reply). 30s
// is what the BIBLO doc proposes; for an MVP I'd start at 8-12s. Tune
// based on real usage — this is a UX knob, not an architecture one.

import { createQueue, createWorker, type PgJob } from "@ace/shared/pgQueue.js";
import { redis, sql, isRedisQuotaExceeded } from "@ace/shared/clients";
import type { InboundMessage, ConversationTurn, OrderState } from "@ace/shared/types";
import { runNegotiatorTurn } from "../../ai-negotiator/src/agentLoop";
import { runBiblioAgentTurn } from "../../ai-negotiator/src/biblioAgentLoop";
import { handleSourceReply } from "./sourceReplyHandler.js";
import { identityEngine } from "@ace/shared/identity-resolution/index.js";

const DEBOUNCE_MS = Number(process.env.DEBOUNCE_MS ?? 5_000); // 5s default — tune per merchant

export const turnQueue = createQueue<{ customerId: string; merchantId: string }>(
  "conversation-turns"
);

export const biblioAgentQueue = createQueue<{ customerId: string; merchantId: string }>(
  "biblio-agent-turns"
);

function scratchKey(merchantId: string, customerId: string) {
  return `scratch:${merchantId}:${customerId}`;
}

function biblioScratchKey(merchantId: string, customerId: string) {
  return `scratch:biblio:${merchantId}:${customerId}`;
}

async function resolveToUuid(merchantId: string): Promise<string | null> {
  if (!merchantId) return null;
  const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(merchantId);
  if (isUuid) return merchantId;
  const rows = await sql<{ id: string }[]>`
    SELECT id FROM merchants 
    WHERE phone_number_id = ${merchantId} OR contact_phone = ${merchantId}
    LIMIT 1
  `.catch(() => []);
  return rows[0]?.id ?? null;
}

// Bounded in-memory scratch fallback (last resort when both Redis AND Postgres are unavailable)
const localScratchFallback = new Map<string, string[]>();

let ensureScratchTablePromise: Promise<void> | null = null;

function ensureScratchMessagesTable(): Promise<void> {
  if (!ensureScratchTablePromise) {
    ensureScratchTablePromise = (async () => {
      await sql`
        CREATE TABLE IF NOT EXISTS scratch_messages (
          id BIGSERIAL PRIMARY KEY,
          scratch_key TEXT NOT NULL,
          payload TEXT NOT NULL,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `;
      await sql`
        CREATE INDEX IF NOT EXISTS idx_scratch_messages_key
        ON scratch_messages (scratch_key, id)
      `;
    })().catch((err) => {
      ensureScratchTablePromise = null;
      throw err;
    });
  }
  return ensureScratchTablePromise;
}

async function pushScratchMessage(key: string, serialized: string): Promise<void> {
  if (!isRedisQuotaExceeded()) {
    try {
      await redis.rpush(key, serialized);
      return;
    } catch (err: any) {
      logger.warn("[Debounce] Redis rpush unavailable — falling back to Postgres scratch_messages", { key, err: err?.message });
    }
  }
  try {
    await ensureScratchMessagesTable();
    await sql`
      INSERT INTO scratch_messages (scratch_key, payload)
      VALUES (${key}, ${serialized})
    `;
  } catch (pgErr: any) {
    logger.warn("[Debounce] Postgres scratch_messages insert failed — buffering turn in local memory", { key, err: pgErr?.message });
    const list = localScratchFallback.get(key) ?? [];
    list.push(serialized);
    localScratchFallback.set(key, list);
  }
}

async function repushScratchMessages(key: string, rawMessages: string[]): Promise<void> {
  for (const raw of rawMessages) {
    await pushScratchMessage(key, raw);
  }
}

async function drainScratchMessages(key: string): Promise<string[]> {
  const local = localScratchFallback.get(key) ?? [];
  if (local.length > 0) localScratchFallback.delete(key);

  let redisMsgs: string[] = [];
  if (!isRedisQuotaExceeded()) {
    try {
      const tx = redis.multi();
      tx.lrange(key, 0, -1);
      tx.del(key);
      const results = await tx.exec();
      const lrangeErr = results?.[0]?.[0];
      redisMsgs = !lrangeErr && Array.isArray(results?.[0]?.[1]) ? (results![0][1] as string[]) : [];
    } catch (err: any) {
      logger.warn("[Debounce] Redis multi drain unavailable — draining Postgres/local buffers", { key, err: err?.message });
    }
  }

  let pgMsgs: string[] = [];
  try {
    await ensureScratchMessagesTable();
    const pgRows = await sql<{ id: string; payload: string }[]>`
      WITH deleted AS (
        DELETE FROM scratch_messages
        WHERE scratch_key = ${key}
        RETURNING id, payload
      )
      SELECT id, payload FROM deleted ORDER BY id ASC
    `;
    pgMsgs = pgRows.map((r) => r.payload);
  } catch (pgErr: any) {
    logger.warn("[Debounce] Postgres scratch_messages drain unavailable", { key, err: pgErr?.message });
  }

  return [...redisMsgs, ...pgMsgs, ...local];
}

async function countScratchRemaining(key: string): Promise<number> {
  const localLen = localScratchFallback.get(key)?.length ?? 0;
  let redisLen = 0;
  if (!isRedisQuotaExceeded()) {
    try {
      redisLen = Number(await redis.llen(key)) || 0;
    } catch {}
  }
  let pgLen = 0;
  try {
    await ensureScratchMessagesTable();
    const rows = await sql<{ count: string }[]>`
      SELECT COUNT(*)::text AS count FROM scratch_messages WHERE scratch_key = ${key}
    `;
    pgLen = Number(rows[0]?.count ?? 0);
  } catch {}
  return redisLen + pgLen + localLen;
}

function safeParseInbound(raw: string): InboundMessage | null {
  try {
    return JSON.parse(raw) as InboundMessage;
  } catch {
    return null;
  }
}

export async function enqueueBiblioAgentMessage(msg: InboundMessage): Promise<void> {
  const customerId = msg.fromPhone;
  const rawMerchantId = msg.merchantId || msg.toPhoneNumberId;

  if (!rawMerchantId) throw new Error("No merchantId");
  const resolvedUuid = await resolveToUuid(rawMerchantId);
  const merchantId = resolvedUuid || rawMerchantId;

  const key = biblioScratchKey(merchantId, customerId);
  await pushScratchMessage(key, JSON.stringify(msg));

  const bullJobId = `biblio_turn_${merchantId}_${customerId}`;
  const existing = await biblioAgentQueue.getJob(bullJobId);
  if (existing) {
    const state = await existing.getState();
    if (state !== "active") {
      try {
        await existing.remove();
      } catch (err) {
        logger.debug("[Debounce] Could not remove existing biblio job", { jobId: bullJobId, err });
      }
    }
  }

  await biblioAgentQueue.add(
    "process-biblio-turn",
    { customerId, merchantId },
    {
      jobId: bullJobId,
      delay: DEBOUNCE_MS,
      removeOnComplete: true,
      removeOnFail: true,
    }
  );
}

function parsePhoneList(raw: any): string[] {
  if (typeof raw === "string") {
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === "string") : [];
    } catch {
      return [];
    }
  }
  return Array.isArray(raw) ? raw.filter((v): v is string => typeof v === "string") : [];
}

function buildPhoneVariants(phone: string): string[] {
  const trimmed = phone.trim();
  if (!trimmed) return [];
  const variants = new Set<string>([trimmed]);
  if (!trimmed.endsWith("@lid") && !trimmed.endsWith("@g.us")) {
    const digits = trimmed.replace(/\D/g, "");
    if (digits) {
      variants.add(digits);
      if (digits.startsWith("234") && digits.length >= 13) {
        variants.add(`0${digits.slice(3)}`);
        variants.add(`+${digits}`);
      } else if (digits.startsWith("0") && digits.length === 11) {
        variants.add(`234${digits.slice(1)}`);
        variants.add(`+234${digits.slice(1)}`);
      }
    }
  }
  return Array.from(variants);
}

function matchesPhoneEntry(customerId: string, entry: string): boolean {
  const clean = entry.trim();
  if (clean.length < 4) return false;
  if (customerId.endsWith("@lid") || clean.endsWith("@lid")) return customerId === clean;
  if (customerId.includes(clean) || clean.includes(customerId)) return true;
  const custDigits = customerId.replace(/\D/g, "");
  const entryDigits = clean.replace(/\D/g, "");
  if (custDigits.length < 7 || entryDigits.length < 7) return false;
  const custTail = custDigits.startsWith("234") ? custDigits.slice(3) : custDigits.startsWith("0") ? custDigits.slice(1) : custDigits;
  const entryTail = entryDigits.startsWith("234") ? entryDigits.slice(3) : entryDigits.startsWith("0") ? entryDigits.slice(1) : entryDigits;
  return custTail.length >= 7 && custTail === entryTail;
}

/**
 * Evaluates whether Biblio should take a conversation turn or yield to vendor presence / killswitches / settings.
 * Single source of truth evaluation: presence schedule, SLA, grace windows, Cover Me, Hands Off,
 * allow/deny lists, personal contact pre-authorizations, and the 6 veto layers.
 */
export async function shouldBiblioTakeTurn(
  merchantId: string,
  customerId: string
): Promise<{ proceed: boolean; reason?: string }> {
  try {
    const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(merchantId);
    let resolvedId = isUuid ? merchantId : await resolveToUuid(merchantId);
    if (!resolvedId) return { proceed: false, reason: "unresolved_merchant" };

    const redisAvailable = !isRedisQuotaExceeded();

    // 1. Hands-off (per-chat silence / Layer 5 Veto) — catch Redis errors so DB killswitches always execute
    const cachedHandsOff = redisAvailable
      ? await redis.get(`killswitch:chat:${resolvedId}:${customerId}`).catch(() => null)
      : null;
    if (cachedHandsOff) return { proceed: false, reason: "chat_killswitch_active" };

    const overrideRows = await sql<{ hands_off: boolean }[]>`
      SELECT hands_off FROM chat_overrides
      WHERE merchant_id = ${resolvedId}::uuid AND chat_id = ${customerId}
      LIMIT 1
    `;
    if (overrideRows[0]?.hands_off) {
      if (redisAvailable) {
        await redis.set(`killswitch:chat:${resolvedId}:${customerId}`, "1").catch(() => {});
      }
      return { proceed: false, reason: "chat_killswitch_active" };
    }

    // 2. Global pause / killswitch (Layer 6 Veto)
    const globalPause = redisAvailable
      ? await redis.get(`killswitch:global:${resolvedId}`).catch(() => null)
      : null;
    if (globalPause) return { proceed: false, reason: "global_killswitch_active" };

    // 3. Personal-Contact Pre-Authorizations & Chat Classification
    const classRows = await sql<{ vendor_override: string | null; classification: string }[]>`
      SELECT vendor_override, classification FROM chat_classifications
      WHERE merchant_id = ${resolvedId}::uuid AND chat_id = ${customerId}
      LIMIT 1
    `;

    if (classRows.length > 0) {
      const { vendor_override, classification } = classRows[0];
      if (vendor_override === 'personal' || vendor_override === 'ignore' || (!vendor_override && classification === 'personal')) {
        return { proceed: false, reason: "personal_contact_pre_authorized" };
      }
      if (!vendor_override && classification === 'uncertain') {
        return { proceed: false, reason: "awaiting_business_classification" };
      }
    }

    // 4. Deny List & Allow List
    const merchantRows = await sql<{
      deny_list: any;
      allow_list: any;
      operating_hours: any;
    }[]>`
      SELECT deny_list, allow_list, operating_hours
      FROM merchants
      WHERE id = ${resolvedId}::uuid
      LIMIT 1
    `;

    const m = merchantRows[0];
    if (m) {
      const denyList = parsePhoneList(m.deny_list);
      if (denyList.some((entry) => matchesPhoneEntry(customerId, entry))) {
        return { proceed: false, reason: "sender_in_deny_list" };
      }

      const allowList = parsePhoneList(m.allow_list).filter((entry) => entry.trim().length >= 4);
      if (allowList.length > 0 && !allowList.some((entry) => matchesPhoneEntry(customerId, entry))) {
        return { proceed: false, reason: "sender_not_in_allow_list" };
      }
    }

    // 5. Vendor Presence & Cover Me
    const presenceRows = await sql<{
      state: string;
      cover_me: boolean;
      sla_minutes: number;
      read_grace_minutes: number;
      last_active_at: string;
    }[]>`
      SELECT state, cover_me, sla_minutes, read_grace_minutes, last_active_at
      FROM vendor_presence
      WHERE merchant_id = ${resolvedId}::uuid
      LIMIT 1
    `;

    const presence = presenceRows[0];

    // Cover Me overrides everything else (Instant Biblio duty)
    const cachedCoverMe = redisAvailable
      ? await redis.get(`vendor:cover_me:${resolvedId}`).catch(() => null)
      : null;
    if (cachedCoverMe === "1" || presence?.cover_me) {
      return { proceed: true, reason: "cover_me_active" };
    }

    if (presence?.state === 'off') {
      return { proceed: false, reason: "global_killswitch_active" };
    }

    // 6. Live Barge-In (Layer 2 Veto: Vendor Typing or Recent Manual Reply — 5m window)
    const [humanOverride, vendorPresence, globalVendorPresence] = redisAvailable
      ? await Promise.all([
          redis.get(`human_override:${resolvedId}:${customerId}`).catch(() => null),
          redis.get(`presence:vendor:${resolvedId}:chat:${customerId}`).catch(() => null),
          redis.get(`presence:vendor:${resolvedId}:global`).catch(() => null),
        ])
      : [null, null, null];
    if (humanOverride) {
      return { proceed: false, reason: "human_override_active" };
    }
    if (vendorPresence === "typing" || vendorPresence === "recording") {
      return { proceed: false, reason: "vendor_typing_in_chat" };
    }
    if (vendorPresence === "replied") {
      return { proceed: false, reason: "vendor_recently_replied" };
    }
    if (globalVendorPresence === "active") {
      return { proceed: false, reason: "vendor_chat_active_5m_window" };
    }

    // 7. Read Grace Window Check
    const readGraceMinutes = presence?.read_grace_minutes ?? 5;
    const readReceiptTimestamp = redisAvailable
      ? await redis.get(`presence:read:${resolvedId}:${customerId}`).catch(() => null)
      : null;
    if (readReceiptTimestamp) {
      const readElapsedMs = Date.now() - Number(readReceiptTimestamp);
      if (readElapsedMs < readGraceMinutes * 60 * 1000) {
        return { proceed: false, reason: "vendor_in_read_grace_window" };
      }
    }

    // 8. Presence Schedule & SLA Window (Redis with Postgres fallback for unanswered customer msg)
    if (presence?.state === 'present') {
      const slaMinutes = presence?.sla_minutes ?? 10;
      let lastInboundMs = redisAvailable
        ? Number((await redis.get(`last_inbound_time:${resolvedId}:${customerId}`).catch(() => null)) || 0)
        : 0;
      if (!lastInboundMs || Number.isNaN(lastInboundMs)) {
        const fallbackRows = await sql<{ first_unanswered: string | null }[]>`
          SELECT MIN(created_at) AS first_unanswered
          FROM conversation_messages
          WHERE merchant_id = ${resolvedId}::uuid
            AND customer_id = ${customerId}
            AND source = 'customer'
            AND created_at > COALESCE((
              SELECT MAX(created_at) FROM conversation_messages
              WHERE merchant_id = ${resolvedId}::uuid
                AND customer_id = ${customerId}
                AND source IN ('human_operator', 'ai_agent', 'ai', 'human')
            ), '1970-01-01'::timestamptz)
        `;
        const rawTs = fallbackRows[0]?.first_unanswered;
        if (rawTs) {
          const parsed = Date.parse(rawTs);
          if (!Number.isNaN(parsed)) lastInboundMs = parsed;
        }
      }

      if (lastInboundMs > 0) {
        const elapsedMinutes = (Date.now() - lastInboundMs) / (60 * 1000);
        if (elapsedMinutes < slaMinutes) {
          return { proceed: false, reason: "vendor_within_sla_window" };
        }
      } else {
        return { proceed: false, reason: "vendor_presence_mode_present" };
      }
    }

    return { proceed: true };
  } catch (err) {
    logger.warn("[Debounce] Presence check error — failing closed to protect killswitches", { err, merchantId, customerId });
    return { proceed: false, reason: "presence_check_error" };
  }
}

import { pathToFileURL } from "node:url";

// Only spawn turn/biblio/sms-fallback workers when debounce.ts is run as its own entrypoint
// (prevents 3x–4x duplicate polling workers when imported by baileys-gateway or event-orchestrator).
const isDebounceMain =
  Boolean(process.argv[1]) && import.meta.url === pathToFileURL(process.argv[1]).href;

export let biblioWorker: ReturnType<typeof createWorker<{ customerId: string; merchantId: string }>> | null = null;
export let turnWorker: ReturnType<typeof createWorker<{ customerId: string; merchantId: string }>> | null = null;

function createBiblioWorkerInstance() {
  return createWorker<{ customerId: string; merchantId: string }>(
  "biblio-agent-turns",
  async (job: PgJob<{ customerId: string; merchantId: string }>) => {
    const { customerId, merchantId } = job.data;

    // Presence Gate: Yield if vendor is actively typing, replied, or present
    const gate = await shouldBiblioTakeTurn(merchantId, customerId);
    if (!gate.proceed) {
      logger.info("[BiblioWorker] Yielding turn — Vendor presence outranks Biblio", { customerId, merchantId, reason: gate.reason });
      return;
    }

    const key = biblioScratchKey(merchantId, customerId);

    const rawMessages = await drainScratchMessages(key);
    if (rawMessages.length === 0) return;

    const messages: InboundMessage[] = rawMessages
      .map(safeParseInbound)
      .filter((m): m is InboundMessage => m !== null);
    if (messages.length === 0) return;
    const turn: ConversationTurn = { customerId, merchantId, messages, orderState: { status: "no_order" } };
    try {
      await runBiblioAgentTurn(turn);
    } catch (turnErr) {
      logger.error("[BiblioWorker] Error processing biblio agent turn — re-buffering messages for retry:", turnErr);
      await repushScratchMessages(key, rawMessages);
      throw turnErr;
    }

    // Check if new burst messages arrived while worker was executing
    const remaining = await countScratchRemaining(key);
    if (remaining > 0) {
      const bullJobId = `biblio_turn_${merchantId}_${customerId}`;
      await biblioAgentQueue.add(
        "process-biblio-turn",
        { customerId, merchantId },
        {
          jobId: bullJobId,
          delay: DEBOUNCE_MS,
          removeOnComplete: true,
          removeOnFail: true,
        }
      );
    }
  }
);
}

/**
 * Called for every deduped inbound message.
 * Scoped strictly per (merchantId, customerId) for multi-vendor isolation.
 */
export async function enqueueInboundMessage(msg: InboundMessage): Promise<void> {
  const customerId = msg.fromPhone;
  const rawMerchantId = msg.merchantId || msg.toPhoneNumberId;

  if (!rawMerchantId) {
    throw new Error(
      `Inbound message ${msg.waMessageId} has no toPhoneNumberId (merchant/vendor ID)`
    );
  }

  const resolvedUuid = await resolveToUuid(rawMerchantId);
  const merchantId = resolvedUuid || rawMerchantId;

  // ── Source Reply Detection ──────────────────────────────────────────────────
  // If the message is from a known source, it routes differently (no debounce,
  // directly unpauses the customer arc).
  const contactVariants = buildPhoneVariants(customerId);
  const sourceRows = resolvedUuid && contactVariants.length > 0 ? await sql<{id: string, name: string, pricing_rules: any}[]>`
    SELECT id, name, pricing_rules FROM sources 
    WHERE contact = ANY(${contactVariants}) AND merchant_id = ${resolvedUuid}::uuid AND active = true 
    LIMIT 1
  `.catch(() => []) : [];
  if (sourceRows.length > 0) {
    const handled = await handleSourceReply(msg, sourceRows[0], resolvedUuid);
    if (handled) return;
  }
  // ────────────────────────────────────────────────────────────────────────────

  // Push raw message onto this merchant-customer conversation buffer
  const key = scratchKey(merchantId, customerId);
  await pushScratchMessage(key, JSON.stringify(msg));

  // Upsert customer-merchant link asynchronously
  if (resolvedUuid) {
    sql`
      INSERT INTO customer_merchant_links (customer_id, merchant_id)
      VALUES (${customerId}, ${resolvedUuid}::uuid)
      ON CONFLICT DO NOTHING
    `.catch(err => logger.error("[Debounce] Non-critical telemetry emit failed", err));
  }
  identityEngine.resolveBuyerIdentity(customerId, merchantId).catch(() => {});

  // Sliding debounce: unique per (merchantId, customerId)
  const bullJobId = `turn_${merchantId}_${customerId}`;
  const existing = await turnQueue.getJob(bullJobId);
  if (existing) {
    const state = await existing.getState();
    if (state !== "active") {
      try {
        await existing.remove();
      } catch (err) {
        logger.debug("[Debounce] Could not remove existing turn job", { jobId: bullJobId, err });
      }
    }
  }

  await turnQueue.add(
    "process-turn",
    { customerId, merchantId },
    {
      jobId: bullJobId,
      delay: DEBOUNCE_MS,
      removeOnComplete: true,
      removeOnFail: true,
    }
  );
}

/**
 * Worker factory: fires once the debounce window closes for a specific (merchant, customer) pair.
 */
function createTurnWorkerInstance() {
  return createWorker<{ customerId: string; merchantId: string }>(
  "conversation-turns",
  async (job: PgJob<{ customerId: string; merchantId: string }>) => {
    const { customerId, merchantId } = job.data;

    // Presence Gate: Yield if vendor is actively typing, replied, or present
    const gate = await shouldBiblioTakeTurn(merchantId, customerId);
    if (!gate.proceed) {
      logger.info("[TurnWorker] Yielding turn — Vendor presence outranks Biblio", { customerId, merchantId, reason: gate.reason });
      return;
    }
    const key = scratchKey(merchantId, customerId);

    // Atomically read-and-clear the buffer (with local fallback when Redis quota is exhausted)
    const rawMessages = await drainScratchMessages(key);
    if (rawMessages.length === 0) {
      return;
    }

    const messages: InboundMessage[] = rawMessages
      .map(safeParseInbound)
      .filter((m): m is InboundMessage => m !== null);
    if (messages.length === 0) {
      return;
    }
    const orderState = await loadOrderState(customerId, merchantId);

    const { downloadWhatsAppMedia } = await import('./whatsapp.js');
    
    for (const msg of messages) {
      if (msg.content.type === 'image' && msg.content.mediaId && !msg.content.base64) {
        const media = await downloadWhatsAppMedia(msg.content.mediaId, merchantId);
        if (media) {
          msg.content.base64 = media.base64;
          msg.content.mimeType = media.mimeType;
        }
      } else if (msg.content.type === 'audio' && msg.content.mediaId && !msg.content.transcript) {
        const media = await downloadWhatsAppMedia(msg.content.mediaId, merchantId);
        if (media?.base64) {
          try {
            const audioBuf = Buffer.from(media.base64, 'base64');
            const { transcribeBuffer } = await import('../../baileys-gateway/src/mediaProcessor.js');
            const transcript = await transcribeBuffer(audioBuf);
            if (transcript) {
              msg.content.transcript = transcript;
              logger.info('[debounce] Meta Cloud voice note transcribed via Whisper', { mediaId: msg.content.mediaId });
            }
          } catch (transcribeErr) {
            logger.warn('[debounce] Failed to transcribe Meta audio note', { transcribeErr, mediaId: msg.content.mediaId });
          }
        }
      }
    }

    const turn: ConversationTurn = { customerId, merchantId, messages, orderState };
    try {
      await runNegotiatorTurn(turn);
    } catch (turnErr) {
      logger.error("[TurnWorker] Error running negotiator turn — re-buffering messages for retry:", turnErr);
      await repushScratchMessages(key, rawMessages);
      throw turnErr;
    }

    // Check if new burst messages arrived while negotiator was thinking
    const remaining = await countScratchRemaining(key);
    if (remaining > 0) {
      const bullJobId = `turn_${merchantId}_${customerId}`;
      await turnQueue.add(
        "process-turn",
        { customerId, merchantId },
        {
          jobId: bullJobId,
          delay: DEBOUNCE_MS,
          removeOnComplete: true,
          removeOnFail: true,
        }
      );
    }
  }
);
}

async function loadOrderState(customerId: string, merchantId: string): Promise<OrderState> {
  const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(merchantId);
  if (!isUuid) return { status: "no_order" };
  const rows = await sql<{ state: OrderState }[]>`
    select state from orders
    where customer_id = ${customerId} and merchant_id = ${merchantId}::uuid
      and state->>'status' not in ('delivered', 'cancelled')
    order by updated_at desc
    limit 1
  `.catch(() => []);
  return rows[0]?.state ?? { status: "no_order" };
}
let lastWorkerErr = 0;
function logWorkerError(label: string, err: Error) {
  const now = Date.now();
  if (now - lastWorkerErr > 60_000) {
    lastWorkerErr = now;
    logger.warn(`[${label}] Worker notice: ${err.message}`);
  }
}
export function setupDebounceWorkers() {
  if (!biblioWorker) {
    biblioWorker = createBiblioWorkerInstance();
    biblioWorker.on("error", (err) => logWorkerError("BiblioWorker", err));
    biblioWorker.on("failed", (job, err) => logger.error(`[BiblioWorker] Job ${job?.id} failed:`, err));
  }
  if (!turnWorker) {
    turnWorker = createTurnWorkerInstance();
    turnWorker.on("error", (err) => logWorkerError("TurnWorker", err));
    turnWorker.on("failed", (job, err) => logger.error(`[TurnWorker] Job ${job?.id} failed:`, err));
  }
  void import("./vendorCommunique.js")
    .then((m) => m.setupSmsFallbackWorker?.())
    .catch((err) => logger.warn("[Debounce] Could not start smsFallbackWorker:", err));
  return [biblioWorker, turnWorker];
}

if (isDebounceMain) {
  setupDebounceWorkers();
}

