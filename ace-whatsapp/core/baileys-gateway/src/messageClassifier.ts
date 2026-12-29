import crypto from "crypto";
import { logger } from "@ace/shared/logger.js";
import { jidNormalizedUser, type WAMessage, type WASocket } from "@whiskeysockets/baileys";
import { redis, sql, jsonb, isRedisQuotaExceeded } from "@ace/shared/clients";
import { enqueueInboundMessage } from "../../comms-router/src/debounce.js";
import type { InboundMessage } from "@ace/shared/types";
import type { VendorConfig } from "./sessionManager.js";
import { parseVendorSubmission, flushVendorBuffer, isVendorBuffering } from "./inventoryParser.js";
import { resolveMessageContent, unwrapWAMessage } from "./mediaProcessor.js";
import { isSourceCommand, handleSourceCommand } from "./sourceCommandHandler.js";
import { ChatClassifier } from "../../merchant-api/src/services/ChatClassifier.js";
import { isAiSentMessage } from "./outboundAdapter.js";

export type RouteDecision =
  | "customer"
  | "vendor_inventory"
  | "vendor_agent"
  | "manual_reply"
  | "ai_echo"
  | "ignored";

export interface ClassifyOptions {
  skipAutoReply?: boolean;
}

// ─── Bounded In-Memory LRU for Idempotent conversation_messages Logging ──────
const LOGGED_MSG_MAX_ENTRIES = 1000;
const LOGGED_MSG_TTL_MS = 2 * 60 * 60 * 1000; // 2 hours
const loggedMessageIds = new Map<string, number>();

function loggedCacheKey(merchantId: string, waMessageId: string): string {
  return `${merchantId}:${waMessageId}`;
}

function markMessageLogged(merchantId: string, waMessageId?: string | null): void {
  if (!waMessageId) return;
  const now = Date.now();
  const key = loggedCacheKey(merchantId, waMessageId);
  if (loggedMessageIds.size >= LOGGED_MSG_MAX_ENTRIES) {
    for (const [k, exp] of loggedMessageIds) {
      if (exp <= now) loggedMessageIds.delete(k);
    }
    while (loggedMessageIds.size >= LOGGED_MSG_MAX_ENTRIES) {
      const oldest = loggedMessageIds.keys().next().value;
      if (oldest === undefined) break;
      loggedMessageIds.delete(oldest);
    }
  }
  if (loggedMessageIds.has(key)) loggedMessageIds.delete(key);
  loggedMessageIds.set(key, now + LOGGED_MSG_TTL_MS);
}

async function isMessageAlreadyLogged(merchantId: string, waMessageId?: string | null): Promise<boolean> {
  if (!waMessageId) return false;
  const key = loggedCacheKey(merchantId, waMessageId);
  const exp = loggedMessageIds.get(key);
  if (exp !== undefined) {
    if (exp > Date.now()) {
      // Refresh LRU order
      loggedMessageIds.delete(key);
      loggedMessageIds.set(key, exp);
      return true;
    }
    loggedMessageIds.delete(key);
  }
  try {
    const existing = await sql<{ exists: number }[]>`
      SELECT 1 AS exists
      FROM conversation_messages
      WHERE merchant_id = ${merchantId}::uuid
        AND metadata->>'waMessageId' = ${waMessageId}
      LIMIT 1
    `;
    if (existing.length > 0) {
      markMessageLogged(merchantId, waMessageId);
      return true;
    }
  } catch (err) {
    logger.warn("[MessageClassifier] Idempotency DB check failed — proceeding with insert", { err, merchantId, waMessageId });
  }
  return false;
}

function detectMessageType(msg: WAMessage): string {
  const m = unwrapWAMessage(msg.message);
  if (!m) return "unknown";
  if (m.conversation || m.extendedTextMessage) return "text";
  if (m.imageMessage) return "image";
  if (m.audioMessage) return "audio";
  if (m.videoMessage) return "video";
  if (m.documentMessage) return "document";
  if (m.buttonsResponseMessage || m.templateButtonReplyMessage || m.listResponseMessage || m.interactiveResponseMessage) return "interactive";
  if (m.locationMessage) return "location";
  if (m.contactMessage) return "contact";
  if (m.stickerMessage) return "sticker";
  if (m.reactionMessage) return "reaction";
  return "other";
}

function extractRawText(msg: WAMessage): string {
  const m = unwrapWAMessage(msg.message);
  if (!m) return "";
  return (
    m.conversation ||
    m.extendedTextMessage?.text ||
    m.imageMessage?.caption ||
    m.videoMessage?.caption ||
    m.documentMessage?.caption ||
    m.buttonsResponseMessage?.selectedDisplayText ||
    m.buttonsResponseMessage?.selectedButtonId ||
    m.templateButtonReplyMessage?.selectedDisplayText ||
    m.templateButtonReplyMessage?.selectedId ||
    m.listResponseMessage?.title ||
    m.listResponseMessage?.singleSelectReply?.selectedRowId ||
    m.interactiveResponseMessage?.body?.text ||
    m.interactiveResponseMessage?.nativeFlowResponseMessage?.name ||
    (m.locationMessage ? (m.locationMessage.name || m.locationMessage.address || "Location Pin") : "") ||
    (m.contactMessage ? (m.contactMessage.displayName || "Contact Card") : "") ||
    ""
  ).trim();
}

// ─── Classify and route ───────────────────────────────────────────────────────

export async function classifyAndRoute(
  msg: WAMessage,
  vendor: VendorConfig,
  sock: WASocket,
  options?: ClassifyOptions
): Promise<RouteDecision> {
  const skipAutoReply = Boolean(options?.skipAutoReply);
  const msgId = msg.key.id || null;
  const messageType = detectMessageType(msg);
  const rawText = extractRawText(msg);
  const isFromMe = !!msg.key.fromMe;
  const sockSelfPhone = sock.user?.id ? jidToPhone(sock.user.id) : "";
  const sockSelfLid = sock.user?.lid ? jidToPhone(sock.user.lid) : "";

  const vendorPersonalPhone = normalisePhone(vendor.personal_number || "");
  const vendorBusinessPhone = normalisePhone(vendor.business_line_number || "");

  const inner = unwrapWAMessage(msg.message);
  const hasImage = !!inner?.imageMessage;
  const hasAudio = !!inner?.audioMessage;
  const isStatusCommand = /^status\s+(on|off)$/i.test(rawText.trim());
  const isInventoryPostInstruction = /\bpost(?:\s+(?:this|it))?\s+(?:now|in\s+\d+|to\s+[+\d])/i.test(rawText);
  // Check if vendor already has an active inventory debounce window collecting photos/audio
  const isBuffering = isVendorBuffering(vendor.id);
  const isInventorySubmission = hasImage || hasAudio || isStatusCommand || isInventoryPostInstruction || isBuffering;

  if (isFromMe) {
    // CRITICAL: Check AI self-echo FIRST so Biblo's own replies, status posts,
    // welcome DMs, and inventory confirmations NEVER pause the AI arc for 24h.
    if (await isAiSentMessage(msgId)) {
      logger.info("[MessageClassifier] Ignoring AI self-echo", {
        vendorId: vendor.id,
        merchantId: vendor.merchant_id,
        msgId,
        senderType: "ai_echo",
        messageType,
        route: "ai_echo",
      });
      return "ai_echo";
    }

    const receiverJid = msg.key.remoteJid;
    if (!receiverJid || receiverJid.endsWith('@g.us') || receiverJid === 'status@broadcast' || receiverJid.endsWith('@newsletter') || receiverJid.endsWith('@broadcast')) {
      logger.debug("[MessageClassifier] Ignoring fromMe non-DM message", {
        vendorId: vendor.id,
        merchantId: vendor.merchant_id,
        msgId,
        senderType: "from_me",
        messageType,
        route: "ignored",
        remoteJid: receiverJid,
      });
      return "ignored";
    }

    const resolvedReceiverJid = (await resolveSenderJid(msg, sock, vendor.id)) || receiverJid;
    const customerId = jidToPhone(resolvedReceiverJid);
    const isSelfNote =
      isPhoneMatch(customerId, vendorBusinessPhone) ||
      (sockSelfPhone ? isPhoneMatch(customerId, sockSelfPhone) : false) ||
      (sockSelfLid ? isPhoneMatch(customerId, sockSelfLid) : false);

    if (isSelfNote) {
      // Merchant's Note-to-Self ("Message yourself") is explicitly excluded from the agent loop.
      logger.debug("[MessageClassifier] Ignoring merchant note-to-self", {
        vendorId: vendor.id,
        merchantId: vendor.merchant_id,
        msgId,
        senderType: "self_note",
        messageType,
        route: "ignored",
      });
      return "ignored";
    }

    // Human operator (vendor) replied via their linked WhatsApp device to a customer.
    // Log message idempotently, mark vendor recently replied using the exact keys debounce.ts reads,
    // clear last_inbound_time so the SLA timer resets, and pause the AI arc for 24h (live replies only).
    const merchantId = vendor.merchant_id;
    const content = rawText || (hasImage ? '[Image]' : hasAudio ? '[Audio]' : '[Media]');

    const alreadyLogged = await isMessageAlreadyLogged(merchantId, msgId);
    if (!alreadyLogged) {
      markMessageLogged(merchantId, msgId);
      await sql`
        INSERT INTO conversation_messages (merchant_id, customer_id, source, content, metadata)
        VALUES (
          ${merchantId}::uuid,
          ${customerId},
          'human_operator',
          ${content},
          ${JSON.stringify({ sourceJid: receiverJid, waMessageId: msgId || undefined })}::jsonb
        )
      `.catch(e => logger.error("[MessageClassifier] Log failed", e));
    } else {
      logger.debug("[MessageClassifier] Skipping duplicate manual vendor reply insert", {
        vendorId: vendor.id,
        merchantId,
        customerId,
        msgId,
      });
    }

    if (!skipAutoReply) {
      if (!isRedisQuotaExceeded()) {
        await Promise.all([
          redis.set(`presence:vendor:${merchantId}:chat:${customerId}`, "replied", "EX", 600).catch(() => {}),
          redis.set(`presence:vendor:${merchantId}:last_manual_reply`, Date.now().toString(), "EX", 3600).catch(() => {}),
          redis.del(`last_inbound_time:${merchantId}:${customerId}`).catch(() => {}),
        ]);
      }

      (async () => {
        let arc: any = null;
        if (!isRedisQuotaExceeded()) {
          const rawArc = await redis.get(`arc:${merchantId}:${customerId}`).catch(() => null);
          if (rawArc) {
            try { arc = JSON.parse(rawArc); } catch {}
          }
        }
        if (!arc) {
          const pgRows = await sql<{ arc: any }[]>`
            SELECT arc FROM negotiation_arcs
            WHERE merchant_id = ${merchantId} AND customer_id = ${customerId}
            ORDER BY updated_at DESC LIMIT 1
          `.catch(e => {
            logger.warn("[MessageClassifier] Arc Postgres fetch failed", e);
            return [];
          });
          if (pgRows[0]?.arc) {
            arc = typeof pgRows[0].arc === "string" ? JSON.parse(pgRows[0].arc) : pgRows[0].arc;
          }
        }
        if (arc && arc.stage !== "paused") {
          arc.stage = "paused";
          arc.updatedAt = Date.now();
          if (!isRedisQuotaExceeded()) {
            await redis.setex(`arc:${merchantId}:${customerId}`, 60 * 60 * 24, JSON.stringify(arc)).catch(() => {});
          }
          if (arc.sessionId) {
            await sql`
              INSERT INTO negotiation_arcs (session_id, merchant_id, customer_id, arc, updated_at)
              VALUES (${arc.sessionId}, ${merchantId}, ${customerId}, ${jsonb(arc)}, now())
              ON CONFLICT (session_id) DO UPDATE
              SET arc = EXCLUDED.arc, updated_at = now()
            `.catch(e => logger.error("[MessageClassifier] Arc Postgres pause failed", e));
          }
          logger.log(`[MessageClassifier] Paused AI for customer ${customerId} due to manual vendor reply.`);
        }
      })().catch(e => logger.error("[MessageClassifier] Arc pause failed", e));
    }

    logger.info("[MessageClassifier] Routed manual vendor reply", {
      vendorId: vendor.id,
      merchantId,
      customerId,
      msgId,
      senderType: "vendor_manual",
      messageType,
      route: "manual_reply",
      duplicate: alreadyLogged,
      staleHistory: skipAutoReply,
    });
    return "manual_reply";
  }

  const senderJid = await resolveSenderJid(msg, sock, vendor.id);
  logger.log(`[MessageClassifier] Received message from JID: ${senderJid}, fromMe: ${isFromMe}`);
  if (!senderJid) {
    logger.log(`[MessageClassifier] NULL JID MESSAGE:`, JSON.stringify(msg, null, 2));
    logger.warn("[MessageClassifier] Ignoring message with null sender JID", {
      vendorId: vendor.id,
      merchantId: vendor.merchant_id,
      msgId,
      senderType: "unknown",
      messageType,
      route: "ignored",
    });
    return "ignored"; // Cannot determine sender — skip
  }

  // Ignore group messages, newsletters, and status broadcasts entirely
  const rawJid = msg.key.remoteJid || "";
  if (rawJid.endsWith("@g.us") || rawJid === "status@broadcast" || rawJid.endsWith("@newsletter") || rawJid.endsWith("@broadcast")) {
    logger.log(`[MessageClassifier] Ignoring group/status/newsletter message from ${rawJid}`);
    return "ignored";
  }

  const senderPhone = jidToPhone(senderJid);

  // If sender matches personal number, business line, or socket identity (including LID)
  const isFromVendor =
    (isPhoneMatch(senderPhone, vendorPersonalPhone) ||
      isPhoneMatch(senderPhone, vendorBusinessPhone) ||
      (sockSelfPhone ? isPhoneMatch(senderPhone, sockSelfPhone) : false) ||
      (sockSelfLid ? isPhoneMatch(senderPhone, sockSelfLid) : false)) &&
    !isFromMe;

  if (isFromVendor) {
    if (skipAutoReply) {
      logger.info("[MessageClassifier] Skipping stale history vendor message", {
        vendorId: vendor.id,
        merchantId: vendor.merchant_id,
        senderPhone,
        msgId,
        senderType: "vendor",
        messageType,
        route: "ignored",
        skipAutoReply: true,
      });
      return "ignored";
    }
    if (isInventorySubmission) {
      // ── Vendor Inventory Ingestion ─────────────────────────────────────────
      // Media or catalog push: parse with Whisper / Groq Vision / CLIP and upsert
      logger.info("[MessageClassifier] Routing vendor media to parseVendorSubmission", {
        vendorId: vendor.id,
        merchantId: vendor.merchant_id,
        senderPhone,
        msgId,
        senderType: "vendor",
        messageType,
        route: "vendor_inventory",
      });
      await parseVendorSubmission(msg, vendor, sock);
      return "vendor_inventory";
    } else {
      // ── Biblio Agent Command Center ────────────────────────────────────────
      // If the vendor's personal number messages conversational text, they chat
      // with the Biblio Agent to manage the store and escalations.
      logger.info("[MessageClassifier] Routing vendor message to Biblio Agent", {
        vendorId: vendor.id,
        merchantId: vendor.merchant_id,
        senderPhone,
        msgId,
        senderType: "vendor",
        messageType,
        route: "vendor_agent",
      });
      await routeToBiblioAgent(msg, vendor, sock);
      return "vendor_agent";
    }
  } else {
    // ── Customer query path ────────────────────────────────────────────────
    logger.info("[MessageClassifier] Routing customer message", {
      vendorId: vendor.id,
      merchantId: vendor.merchant_id,
      senderPhone,
      msgId,
      senderType: "customer",
      messageType,
      route: "customer",
      skipAutoReply,
    });
    const handled = await routeToNegotiator(msg, vendor, sock, skipAutoReply);
    return handled ? "customer" : "ignored";
  }
}

// ─── Biblio Agent ─────────────────────────────────────────────────────────────

async function routeToBiblioAgent(
  msg: WAMessage,
  vendor: VendorConfig,
  sock: WASocket
): Promise<void> {
  const senderJid = await resolveSenderJid(msg, sock, vendor.id);
  if (!senderJid) return;

  const fromPhone = jidToPhone(senderJid);
  const timestamp = (Number(msg.messageTimestamp) * 1000) || Date.now();

  const content = await resolveMessageContent(msg, sock);
  if (!content) return;

  const inbound: InboundMessage = {
    waMessageId: msg.key.id!,
    fromPhone,
    toPhoneNumberId: vendor.merchant_id, // The business number
    timestamp,
    content,
    isMerchantCommand: true, // Custom flag or just rely on a new queue/function
  };

  // We need to enqueue this to a dedicated biblio-agent queue, 
  // or we can reuse `enqueueInboundMessage` but handle it differently in the router.
  // Actually, we can import `enqueueBiblioAgentMessage` from debounce!
  const { enqueueBiblioAgentMessage } = await import("../../comms-router/src/debounce.js");
  await enqueueBiblioAgentMessage(inbound);
}

// ─── Customer → Negotiator ────────────────────────────────────────────────────

async function routeToNegotiator(
  msg: WAMessage,
  vendor: VendorConfig,
  sock: WASocket,
  skipAutoReply = false
): Promise<boolean> {
  const senderJid = await resolveSenderJid(msg, sock, vendor.id);
  if (!senderJid) return false;

  const fromPhone = jidToPhone(senderJid);
  const timestamp = (Number(msg.messageTimestamp) * 1000) || Date.now();
  const msgId = msg.key.id || undefined;
  const pushName = typeof msg.pushName === "string" && msg.pushName.trim() ? msg.pushName.trim() : undefined;
  const displayContent = extractRawText(msg) || '[Media]';

  // For stale history 'append' messages (20m–2h old): log idempotently to Chats tab,
  // but do NOT download media, do NOT reset SLA timers, and do NOT enqueue AI replies.
  if (skipAutoReply) {
    const alreadyLogged = await isMessageAlreadyLogged(vendor.merchant_id, msgId);
    if (!alreadyLogged) {
      const msgMeta = {
        ...(pushName ? { pushName, customerName: pushName } : {}),
        sourceJid: msg.key.remoteJid || undefined,
        waMessageId: msgId,
        historyAppend: true,
      };
      markMessageLogged(vendor.merchant_id, msgId);
      await sql`
        INSERT INTO conversation_messages (merchant_id, customer_id, source, content, metadata)
        VALUES (${vendor.merchant_id}::uuid, ${fromPhone}, 'customer', ${displayContent}, ${JSON.stringify(msgMeta)}::jsonb)
      `.catch(e => logger.error("[MessageClassifier] History log failed", e));
    }
    return true;
  }

  // resolveMessageContent downloads media, transcribes audio via Groq Whisper,
  // encodes images as base64 for Claude Vision, and reads reply-thread context.
  // Returns null for message types we should silently ignore (stickers, reactions, etc.)
  const content = await resolveMessageContent(msg, sock);
  if (!content) return false;

  const inbound: InboundMessage = {
    waMessageId: msg.key.id!,
    fromPhone,
    // The comms-router and negotiator use this merchant_id for DB constraints and catalog
    toPhoneNumberId: vendor.merchant_id,
    timestamp,
    content,
  };

  // Refresh the 24h service window key and record the first unanswered inbound timestamp (NX)
  // so VendorPresence 'present' SLA fallback measures wait time from the customer's first unanswered msg.
  const windowKey = `conv:${fromPhone}:window`;
  const merchantWindowKey = `conv:${vendor.merchant_id}:${fromPhone}:window`;
  const lastInboundKey = `last_inbound_time:${vendor.merchant_id}:${fromPhone}`;
  const windowExpiresAt = timestamp + 24 * 60 * 60 * 1000;
  if (!isRedisQuotaExceeded()) {
    await Promise.all([
      redis.set(windowKey, String(windowExpiresAt), "EX", 60 * 60 * 25),
      redis.set(merchantWindowKey, String(windowExpiresAt), "EX", 60 * 60 * 25),
      redis.set(lastInboundKey, String(timestamp), "EX", 60 * 60 * 24, "NX"),
    ]).catch(err => logger.error("[MessageClassifier] Non-critical Redis window update failed", err));
  }

  // Always log customer DM idempotently to Expo Hub DB first so every message appears in the app regardless of classification
  const alreadyLogged = await isMessageAlreadyLogged(vendor.merchant_id, msgId);
  if (!alreadyLogged) {
    const msgMeta = {
      ...(pushName ? { pushName, customerName: pushName } : {}),
      sourceJid: msg.key.remoteJid || undefined,
      waMessageId: msgId,
    };
    markMessageLogged(vendor.merchant_id, msgId);
    await sql`
      INSERT INTO conversation_messages (merchant_id, customer_id, source, content, metadata)
      VALUES (${vendor.merchant_id}::uuid, ${fromPhone}, 'customer', ${displayContent}, ${JSON.stringify(msgMeta)}::jsonb)
    `.catch(e => logger.error("[MessageClassifier] Log failed", e));
  } else {
    logger.debug("[MessageClassifier] Skipping duplicate customer message insert", {
      vendorId: vendor.id,
      merchantId: vendor.merchant_id,
      fromPhone,
      msgId,
    });
  }

  // Classify business vs personal vs uncertain (quarantines uncertain threads for vendor review in-app)
  // Fail closed on classifier error — message is already logged to conversation_messages for the vendor.
  let classification: Awaited<ReturnType<typeof ChatClassifier.classifyChat>>;
  try {
    classification = await ChatClassifier.classifyChat(
      vendor.merchant_id,
      fromPhone,
      displayContent,
      fromPhone,
      pushName
    );
  } catch (err: any) {
    logger.warn("[MessageClassifier] ChatClassifier error — failing closed (skipping auto-reply)", { err: err?.message, fromPhone });
    return true;
  }

  if (!classification.canAutoReply) {
    logger.info("[MessageClassifier] Chat logged in app; holding auto-reply per classification", {
      merchantId: vendor.merchant_id,
      fromPhone,
      classification: classification.classification,
      vendorOverride: classification.vendorOverride,
      isSoftMode: classification.isSoftMode,
    });
    return true;
  }

  await enqueueInboundMessage(inbound);
  return true;
}


// ─── JID helpers ─────────────────────────────────────────────────────────────

/**
 * Resolve the effective sender JID from a WAMessage, handling v7.0.0 LIDs and senderPn.
 * For DMs: remoteJid is the sender.
 * If remoteJid is a LID, extract senderPn, participantPn, remoteJidAlt, lidMapping, or DB reverse map.
 */
async function resolveSenderJid(msg: WAMessage, sock?: WASocket, vendorId?: string): Promise<string | null> {
  const key = msg.key as Record<string, unknown>;
  const jid = msg.key.remoteJid;
  if (!jid) return null;

  // LID check: @lid suffix means it's an anonymous/privacy identifier
  if (jid.endsWith("@lid")) {
    // 1. Check senderPn on key (e.g. "2348142462789@s.whatsapp.net")
    if (typeof key.senderPn === "string" && !key.senderPn.endsWith("@lid")) {
      return key.senderPn;
    }
    // 2. Check participantPn on key
    if (typeof key.participantPn === "string" && !key.participantPn.endsWith("@lid")) {
      return key.participantPn;
    }
    // 3. remoteJidAlt is the phone number JID equivalent (v7.0.0 feature)
    const alt = key.remoteJidAlt as string | undefined;
    if (alt && !alt.endsWith("@lid")) return alt;

    // 4. Check participant if present and not a LID
    if (msg.key.participant && !msg.key.participant.endsWith("@lid")) {
      return msg.key.participant;
    }

    // 5. Check Baileys signalRepository lidMapping if available
    try {
      const lidMapper = (sock as any)?.signalRepository?.lidMapping;
      if (lidMapper && typeof lidMapper.getPNForLID === "function") {
        const resolvedPn = await lidMapper.getPNForLID(jid);
        if (typeof resolvedPn === "string" && resolvedPn && !resolvedPn.endsWith("@lid")) {
          return resolvedPn.includes("@") ? resolvedPn : `${resolvedPn}@s.whatsapp.net`;
        }
      }
    } catch {}

    // 6. Check persisted reverse LID mapping in vendor_baileys_keys
    if (vendorId) {
      try {
        const lidBare = jid.split("@")[0].split(":")[0];
        const rows = await sql<{ key_data: string }[]>`
          SELECT key_data FROM vendor_baileys_keys
          WHERE vendor_id = ${vendorId}::uuid
            AND key_type = 'lid-mapping'
            AND key_id = ${`${lidBare}_reverse`}
          LIMIT 1
        `.catch(() => []);
        if (rows[0]?.key_data) {
          const parsed = JSON.parse(rows[0].key_data);
          const phoneDigits = String(typeof parsed === "string" ? parsed : parsed?.pn || "").replace(/\D/g, "");
          if (phoneDigits) return `${phoneDigits}@s.whatsapp.net`;
        }
      } catch {}
    }

    // 7. Fallback to the LID JID itself rather than dropping the message
    return jid;
  }

  // If group or broadcast, sender is participant or participantPn
  if (jid.endsWith("@g.us") || jid === "status@broadcast") {
    if (typeof key.participantPn === "string" && !key.participantPn.endsWith("@lid")) {
      return key.participantPn;
    }
    if (msg.key.participant && !msg.key.participant.endsWith("@lid")) {
      return msg.key.participant;
    }
    return msg.key.participant || null;
  }

  return jid;
}

/**
 * Strip the JID suffix (@s.whatsapp.net, @g.us, etc.) to get bare phone number.
 * Preserves @lid if the identifier is an anonymous privacy LID.
 * "2348012345678:1@s.whatsapp.net" → "2348012345678"
 * "123456789@lid" → "123456789@lid"
 */
function jidToPhone(jid: string): string {
  const normalized = jidNormalizedUser(jid);
  if (normalized.endsWith("@lid")) {
    return normalized;
  }
  return normalized.split("@")[0];
}

/**
 * Normalise a phone number to bare digits for comparison.
 * Handles: "+2348012345678", "2348012345678", "+234 801 234 5678"
 */
function normalisePhone(phone: string): string {
  return phone.replace(/^\+/, "").replace(/[\s\-()]/g, "");
}

/**
 * Robust phone match that handles national prefixes (0801..., 234801..., +234...)
 * and anonymous privacy LIDs.
 */
function isPhoneMatch(phoneA: string, phoneB: string): boolean {
  if (!phoneA || !phoneB) return false;
  if (phoneA.endsWith("@lid") || phoneB.endsWith("@lid")) {
    return phoneA === phoneB;
  }
  const a = phoneA.replace(/\D/g, "");
  const b = phoneB.replace(/\D/g, "");
  if (a === b) return true;
  const aTail = a.startsWith("234") ? a.slice(3) : a.startsWith("0") ? a.slice(1) : a;
  const bTail = b.startsWith("234") ? b.slice(3) : b.startsWith("0") ? b.slice(1) : b;
  return aTail.length >= 7 && aTail === bTail;
}
