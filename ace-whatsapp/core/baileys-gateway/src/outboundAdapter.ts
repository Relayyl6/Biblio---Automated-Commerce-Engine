// core/baileys-gateway/src/outboundAdapter.ts
//
// Outbound send adapter using Baileys WhatsApp sockets.
//
// KEY RELIABILITY & ANTI-SPAM PROTECTIONS:
// 1. RATE LIMITING & PACING:
//    - Enforces a minimum 1000ms inter-message gap per session.
//    - Sliding window rate limit (max 25 messages per minute per session)
//      to prevent WhatsApp anti-spam bans (403 forbidden).
//    - Simulates human typing indicator before sending text messages.
// 2. RETRY STORM PREVENTION (Message ID Caching):
//    - Every sent message is cached in Redis keyed by its WAMessage ID (`msg_cache:<id>`)
//      using BufferJSON.replacer. This ensures when a customer device sends a retry
//      receipt, Baileys getMessage() can resolve and re-encrypt the original message.
// 3. MULTI-FORMAT MEDIA SUPPORT:
//    - Dispatches images, PDF/Word documents, and audio voice notes cleanly.

import { jidNormalizedUser, BufferJSON, type WASocket } from "@whiskeysockets/baileys";
import P from "pino";
import { redis, isRedisQuotaExceeded } from "@ace/shared/clients.js";
import { getSession, recordOutboundActivity } from "./sessionManager.js";
import type { OutboundMessage } from "@ace/shared/types";

const logger = P({ level: "info" });

// ─── AI Self-Echo Tracking (bounded TTL Map + Redis) ────────────────────────
// Records every message ID sent by Biblo (replies, status posts, welcome DMs,
// inventory confirmations) so Baileys' `fromMe` echo never pauses AI for 24h.
const AI_SENT_TTL_MS = 60 * 60 * 1000; // 1 hour
const AI_SENT_MAX_ENTRIES = 2_000;
const aiSentMessageIds = new Map<string, number>();

function pruneBoundedMap<V>(
  map: Map<string, { value: V; expiresAt: number }>,
  maxEntries: number
): void {
  const now = Date.now();
  for (const [key, entry] of map) {
    if (entry.expiresAt <= now) map.delete(key);
  }
  while (map.size >= maxEntries) {
    const oldestKey = map.keys().next().value;
    if (oldestKey === undefined) break;
    map.delete(oldestKey);
  }
}

export function markAiSentMessage(id?: string | null): void {
  if (!id) return;
  const now = Date.now();
  if (aiSentMessageIds.size >= AI_SENT_MAX_ENTRIES) {
    for (const [k, exp] of aiSentMessageIds) {
      if (exp <= now) aiSentMessageIds.delete(k);
    }
    while (aiSentMessageIds.size >= AI_SENT_MAX_ENTRIES) {
      const oldest = aiSentMessageIds.keys().next().value;
      if (oldest === undefined) break;
      aiSentMessageIds.delete(oldest);
    }
  }
  aiSentMessageIds.set(id, now + AI_SENT_TTL_MS);

  if (!isRedisQuotaExceeded()) {
    redis
      .setex(`ai_sent:${id}`, 3600, "1")
      .catch(err => logger.warn({ err, msgId: id }, "[OutboundAdapter] Failed to record ai_sent key in Redis"));
  }
}

export async function isAiSentMessage(id?: string | null): Promise<boolean> {
  if (!id) return false;
  const exp = aiSentMessageIds.get(id);
  if (exp !== undefined) {
    if (exp > Date.now()) return true;
    aiSentMessageIds.delete(id);
  }
  if (!isRedisQuotaExceeded()) {
    try {
      const hit = await redis.get(`ai_sent:${id}`);
      if (hit) {
        aiSentMessageIds.set(id, Date.now() + AI_SENT_TTL_MS);
        return true;
      }
    } catch (err) {
      logger.warn({ err, msgId: id }, "[OutboundAdapter] Failed to check ai_sent key in Redis");
    }
  }
  return false;
}

// ─── Bounded In-Memory LRU Message Cache + Redis (for getMessage retries) ────
const MSG_CACHE_TTL_MS = 60 * 60 * 1000; // 1 hour
const MSG_CACHE_MAX_ENTRIES = 500;
const localMsgCache = new Map<string, { value: string; expiresAt: number }>();

export function cacheMessageForRetry(id?: string | null, message?: unknown): void {
  if (!id || !message) return;
  let serialized: string;
  try {
    serialized = JSON.stringify(message, BufferJSON.replacer);
  } catch (err) {
    logger.warn({ err, msgId: id }, "[OutboundAdapter] Failed to serialize message for retry cache");
    return;
  }

  pruneBoundedMap(localMsgCache, MSG_CACHE_MAX_ENTRIES);
  if (localMsgCache.has(id)) localMsgCache.delete(id);
  localMsgCache.set(id, { value: serialized, expiresAt: Date.now() + MSG_CACHE_TTL_MS });

  if (!isRedisQuotaExceeded()) {
    redis
      .setex(`msg_cache:${id}`, 3600, serialized)
      .catch(err => logger.warn({ err, msgId: id }, "[OutboundAdapter] Failed to cache message in Redis"));
  }
}

export async function getCachedMessage(id?: string | null): Promise<any | undefined> {
  if (!id) return undefined;

  // 1. Fast local LRU hit (works even during Redis blips/quota backoff)
  const local = localMsgCache.get(id);
  if (local) {
    if (local.expiresAt > Date.now()) {
      // Refresh LRU position
      localMsgCache.delete(id);
      localMsgCache.set(id, local);
      try {
        return JSON.parse(local.value, BufferJSON.reviver);
      } catch {
        localMsgCache.delete(id);
      }
    } else {
      localMsgCache.delete(id);
    }
  }

  // 2. Fallback to Redis
  if (isRedisQuotaExceeded()) return undefined;
  try {
    const raw = await redis.get(`msg_cache:${id}`);
    if (!raw) return undefined;
    pruneBoundedMap(localMsgCache, MSG_CACHE_MAX_ENTRIES);
    localMsgCache.set(id, { value: raw, expiresAt: Date.now() + MSG_CACHE_TTL_MS });
    return JSON.parse(raw, BufferJSON.reviver);
  } catch (err) {
    logger.warn({ err, msgId: id }, "[OutboundAdapter] Redis getMessage lookup failed");
    return undefined;
  }
}

function isTransientSendError(err: unknown): boolean {
  const e = err as { message?: string; code?: string; output?: { statusCode?: number }; statusCode?: number } | undefined;
  const code = e?.output?.statusCode ?? e?.statusCode;
  if (code === 408 || code === 428 || code === 503 || code === 504) return true;
  const msg = String(e?.message || "").toLowerCase();
  const netCode = String(e?.code || "").toUpperCase();
  if (["ECONNRESET", "ETIMEDOUT", "EPIPE", "ENOTFOUND", "EAI_AGAIN"].includes(netCode)) return true;
  return (
    msg.includes("timed out") ||
    msg.includes("timeout") ||
    msg.includes("connection closed") ||
    msg.includes("connection reset") ||
    msg.includes("socket hang up") ||
    msg.includes("stream errored") ||
    msg.includes("not open")
  );
}

function isSocketLive(sock: WASocket | undefined): sock is WASocket {
  if (!sock) return false;
  if (!sock.user?.id) return false;
  const readyState = (sock as any)?.ws?.readyState;
  // ws readyState: 0 CONNECTING, 1 OPEN, 2 CLOSING, 3 CLOSED
  if (typeof readyState === "number" && readyState !== 1) return false;
  return true;
}

// ─── Anti-Spam Rate Limiter & Pacer ──────────────────────────────────────────
interface RateLimitState {
  lastSendTime: number;
  timestamps: number[];
}

const sessionRateLimits = new Map<string, RateLimitState>();
const MIN_INTER_MESSAGE_MS = 1000;
const MAX_MESSAGES_PER_WINDOW = 25;
const WINDOW_MS = 60_000;

export function resetSessionRateLimit(merchantId: string): void {
  sessionRateLimits.delete(merchantId);
}

async function paceOutboundSend(merchantId: string, recipientJid: string, textLength: number, sock: WASocket): Promise<void> {
  let state = sessionRateLimits.get(merchantId);
  const now = Date.now();
  if (!state) {
    state = { lastSendTime: 0, timestamps: [] };
    sessionRateLimits.set(merchantId, state);
  }

  // Prune timestamps older than 60s
  state.timestamps = state.timestamps.filter(t => now - t < WINDOW_MS);

  if (state.timestamps.length >= MAX_MESSAGES_PER_WINDOW) {
    const oldest = state.timestamps[0];
    const waitTime = WINDOW_MS - (now - oldest) + 500;
    logger.warn({ merchantId, waitTime }, "[OutboundAdapter] Rate limit approaching. Pacing send.");
    await new Promise(r => setTimeout(r, Math.min(waitTime, 10_000)));
  }

  // Enforce inter-message gap
  const elapsed = Date.now() - state.lastSendTime;
  if (elapsed < MIN_INTER_MESSAGE_MS) {
    await new Promise(r => setTimeout(r, MIN_INTER_MESSAGE_MS - elapsed));
  }

  // Natural typing simulation: show typing indicator briefly
  if (textLength > 0) {
    try {
      await sock.sendPresenceUpdate("composing", recipientJid);
      // Realistic brief typing delay: 200ms + ~5ms per character, capped at 1000ms
      const typingDelay = Math.min(200 + Math.floor(textLength * 5), 1000);
      await new Promise(r => setTimeout(r, typingDelay));
    } catch {}
  }

  state.lastSendTime = Date.now();
  state.timestamps.push(Date.now());
}

// ─── Public interface ─────────────────────────────────────────────────────────

/**
 * Returns true if this merchant has an active Baileys session that can
 * be used to send messages.
 */
export function canSendViaBaileys(merchantId: string): boolean {
  return isSocketLive(getSession(merchantId));
}

/**
 * Send an outbound message to a customer via the vendor's Baileys session.
 * Supports text, images, documents, audio, and interactive buttons with rate limiting,
 * self-echo tracking, retry caching (in-memory LRU + Redis), and one short retry
 * on transient socket send errors.
 */
export async function sendViaBaileys(
  msg: OutboundMessage,
  merchantId: string
): Promise<void> {
  const initialSock = getSession(merchantId);
  if (!isSocketLive(initialSock)) {
    throw new Error(
      `No live Baileys session for merchant ${merchantId} — cannot send`
    );
  }

  const toPhone = msg.toPhone ?? msg.toSenderId;
  if (!toPhone) {
    throw new Error("OutboundMessage has no recipient (toPhone/toSenderId)");
  }

  const recipientJid = toJid(toPhone);
  const textContent = (msg.text ?? "").trim();

  // Pre-build payload once so a transient retry never re-downloads external media
  let sendPayload: any;
  if (msg.mediaUrl) {
    const { validateAndFetchExternalMedia } = await import("@ace/shared/security/safeUrl.js");
    const mediaBuffer = await validateAndFetchExternalMedia(msg.mediaUrl);
    const lowerUrl = msg.mediaUrl.toLowerCase();

    if (lowerUrl.endsWith(".pdf") || lowerUrl.endsWith(".docx") || lowerUrl.endsWith(".doc")) {
      const fileName = lowerUrl.split("/").pop()?.split("?")[0] || "document.pdf";
      const mimeType = lowerUrl.endsWith(".pdf") ? "application/pdf" : "application/octet-stream";
      sendPayload = {
        document: mediaBuffer,
        fileName,
        mimetype: mimeType,
        caption: textContent || undefined,
      };
    } else if (lowerUrl.endsWith(".ogg") || lowerUrl.endsWith(".opus") || lowerUrl.endsWith(".mp3") || lowerUrl.endsWith(".m4a")) {
      sendPayload = {
        audio: mediaBuffer,
        mimetype: lowerUrl.endsWith(".mp3") ? "audio/mpeg" : "audio/ogg; codecs=opus",
        ptt: false,
      };
    } else {
      sendPayload = {
        image: mediaBuffer,
        caption: textContent || undefined,
      };
    }
  } else if (msg.buttons && msg.buttons.length > 0) {
    // Format buttons clearly
    const buttonList = msg.buttons
      .slice(0, 3)
      .map((b: { label: string }, i: number) => `[${i + 1}] ${b.label}`)
      .join("\n");
    const fullText = textContent ? `${textContent}\n\n${buttonList}` : buttonList;
    sendPayload = { text: fullText };
  } else {
    sendPayload = { text: textContent };
  }

  // Pace send & simulate presence to avoid spam flags
  await paceOutboundSend(merchantId, recipientJid, textContent.length, initialSock);

  const MAX_ATTEMPTS = 2;
  let lastErr: unknown;
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    const sock = attempt === 1 ? initialSock : getSession(merchantId);
    if (!isSocketLive(sock)) {
      lastErr = new Error(`No live Baileys session for merchant ${merchantId} on send attempt ${attempt}`);
      if (attempt < MAX_ATTEMPTS) {
        logger.warn({ merchantId, to: toPhone, attempt }, "[OutboundAdapter] Socket not live — waiting 1.5s for retry");
        await new Promise(r => setTimeout(r, 1500));
        continue;
      }
      break;
    }

    try {
      const sentMsg: any = await sock.sendMessage(recipientJid, sendPayload);

      // Immediately mark as AI-sent synchronously in memory BEFORE any awaits
      // so Baileys' `fromMe` echo can NEVER trigger manual-reply 24h pause.
      if (sentMsg?.key?.id) {
        markAiSentMessage(sentMsg.key.id);
      }

      // Cache sent message in local LRU + Redis for Baileys getMessage() retry handling
      if (sentMsg?.key?.id && sentMsg?.message) {
        cacheMessageForRetry(sentMsg.key.id, sentMsg.message);
      }

      recordOutboundActivity(merchantId);

      // Clear typing presence after sending
      sock.sendPresenceUpdate("paused", recipientJid).catch(() => {});

      logger.debug(
        { merchantId, to: toPhone, msgId: sentMsg?.key?.id, hasMedia: !!msg.mediaUrl, attempt },
        "Message sent via Baileys and cached for retry resilience"
      );
      return;
    } catch (err) {
      lastErr = err;
      if (attempt < MAX_ATTEMPTS && isTransientSendError(err)) {
        logger.warn(
          { err, merchantId, to: toPhone, attempt },
          "[OutboundAdapter] Transient Baileys send failure — retrying once in 1.5s"
        );
        await new Promise(r => setTimeout(r, 1500));
        continue;
      }
      break;
    }
  }

  logger.error({ err: lastErr, merchantId, to: toPhone }, "Baileys send failed");
  throw lastErr;
}

/**
 * Send a typing indicator to the customer.
 */
export async function sendTypingIndicator(
  merchantId: string,
  customerPhone: string,
  isTyping: boolean
): Promise<void> {
  const sock = getSession(merchantId);
  if (!sock) return;

  try {
    await sock.sendPresenceUpdate(
      isTyping ? "composing" : "paused",
      toJid(customerPhone)
    );
  } catch {}
}

/**
 * Mark a customer's message as read.
 */
export async function markMessageAsRead(
  merchantId: string,
  msg: { id: string; remoteJid: string }
): Promise<void> {
  const sock = getSession(merchantId);
  if (!sock) return;

  try {
    await sock.readMessages([
      { id: msg.id, remoteJid: msg.remoteJid, fromMe: false },
    ]);
  } catch {}
}

// ─── JID helper ───────────────────────────────────────────────────────────────

function toJid(phone: string): string {
  const trimmed = phone.trim();
  const normalized = trimmed.includes("@") ? jidNormalizedUser(trimmed) : trimmed;
  if (normalized.endsWith("@lid") || normalized.endsWith("@g.us")) {
    return normalized;
  }
  let bare = normalized.split("@")[0].replace(/\D/g, "");
  if (bare.startsWith("0") && bare.length === 11) {
    bare = `234${bare.slice(1)}`;
  }
  return `${bare}@s.whatsapp.net`;
}
