import { z } from "zod";
import { sql } from "@ace/shared/clients.js";
import { logger } from "@ace/shared/logger.js";
import { dataIntelligence } from "@ace/shared/data-intelligence/engine.js";
import { generateStructuredObject } from "../../../../../shared/ai-sdk/structured.js";

export type MemoryCategory =
  | "preference"
  | "restock_pattern"
  | "pricing_rule"
  | "customer_habit"
  | "schedule"
  | "store_fact";

export interface MerchantMemory {
  id: string;
  merchant_id: string;
  category: MemoryCategory;
  fact: string;
  confidence: number;
  source_session_id: string | null;
  created_at: string;
  updated_at: string;
}

let memorySchemaReady = false;
export async function ensureSessionsAndMemorySchema(): Promise<void> {
  if (memorySchemaReady) return;
  try {
    await sql`
      CREATE TABLE IF NOT EXISTS merchant_agent_sessions (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        merchant_id UUID NOT NULL,
        title TEXT NOT NULL DEFAULT 'New Chat',
        summary TEXT,
        is_pinned BOOLEAN NOT NULL DEFAULT false,
        message_count INT NOT NULL DEFAULT 0,
        last_message_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `;
    await sql`
      CREATE INDEX IF NOT EXISTS idx_agent_sessions_merchant
      ON merchant_agent_sessions (merchant_id, is_pinned DESC, last_message_at DESC)
    `;
    await sql`
      CREATE TABLE IF NOT EXISTS merchant_memories (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        merchant_id UUID NOT NULL,
        category TEXT NOT NULL DEFAULT 'store_fact',
        fact TEXT NOT NULL,
        confidence NUMERIC(3,2) NOT NULL DEFAULT 0.80,
        source_session_id UUID,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `;
    await sql`
      CREATE INDEX IF NOT EXISTS idx_merchant_memories_merchant
      ON merchant_memories (merchant_id, confidence DESC, updated_at DESC)
    `;
    try {
      await sql`
        ALTER TABLE merchant_agent_transcripts
        ADD COLUMN IF NOT EXISTS session_id UUID
      `;
      await sql`
        CREATE INDEX IF NOT EXISTS idx_agent_transcripts_merchant_session
        ON merchant_agent_transcripts (merchant_id, session_id, created_at DESC)
      `;
    } catch (altErr: any) {
      logger.warn("[MerchantMemory] Transcript session_id alter skipped:", altErr?.message || altErr);
    }
    memorySchemaReady = true;
  } catch (err: any) {
    logger.warn("[MerchantMemory] Schema bootstrap warning:", err?.message || err);
  }
}

export async function getMerchantMemories(merchantId: string, limit = 25): Promise<MerchantMemory[]> {
  await ensureSessionsAndMemorySchema();
  try {
    const rows = await sql<MerchantMemory[]>`
      SELECT id, merchant_id, category, fact, confidence::float AS confidence, source_session_id, created_at, updated_at
      FROM merchant_memories
      WHERE merchant_id = ${merchantId}::uuid
      ORDER BY confidence DESC, updated_at DESC
      LIMIT ${limit}
    `;
    return rows;
  } catch (err: any) {
    logger.warn("[MerchantMemory] Fetch failed:", err?.message || err);
    return [];
  }
}

export function formatMemoriesForPrompt(memories: MerchantMemory[]): string {
  if (!memories.length) {
    return "LONG-TERM SHARED MEMORY (learned across all chats): None recorded yet.";
  }
  const lines = memories.map(
    (mem, idx) => `  ${idx + 1}. [${mem.category}] ${mem.fact}`
  );
  return `LONG-TERM SHARED MEMORY (central knowledge learned across all chat sessions — apply naturally when relevant, never recite robotically):\n${lines.join("\n")}`;
}

// Strict JSON schema with NO optional keys or min/max keywords (Groq strict response_format compatibility; bounds enforced in JS)
const MemoryExtractionSchema = z.object({
  shouldStore: z.boolean(),
  items: z.array(
    z.object({
      category: z.enum([
        "preference",
        "restock_pattern",
        "pricing_rule",
        "customer_habit",
        "schedule",
        "store_fact",
      ]),
      fact: z.string(),
      confidence: z.number(),
    })
  ),
});

const TRIVIAL_MESSAGE_RE = /^(hi|hello|hey|ok|okay|thanks|thank you|cool|yes|no|yo|good morning|good afternoon|good evening|how far|wetin dey|test|testing)[\s!.?]*$/i;
const TRANSIENT_QUERY_RE = /^(show|list|check|what is|what's|how much|send|draft|book|fetch|get|tell me my|did i)\b/i;
const DURABLE_SIGNAL_RE = /\b(always|never|every\s+(day|week|month|monday|tuesday|wednesday|thursday|friday|saturday|sunday|\d+(st|nd|rd|th))|usually|normally|prefer|prefers|favorite|favourite|i\s+like|don'?t\s+like|hate|love|remember|rule|policy|habit|routine|restock\s+.*\b(on|around|every|by)\b|no\s+deliver|only\s+deliver|minimum|floor|max\s+discount|margin)\b/i;
const MAX_MEMORIES_PER_MERCHANT = 30;

function tokenSet(str: string): Set<string> {
  return new Set(
    str
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, " ")
      .split(/\s+/)
      .filter((w) => w.length >= 3)
  );
}

function isNearDuplicate(a: string, b: string): boolean {
  if (a.trim().toLowerCase() === b.trim().toLowerCase()) return true;
  const setA = tokenSet(a);
  const setB = tokenSet(b);
  if (setA.size === 0 || setB.size === 0) return false;
  let overlap = 0;
  for (const w of setA) {
    if (setB.has(w)) overlap += 1;
  }
  const union = setA.size + setB.size - overlap;
  return union > 0 && overlap / union >= 0.65;
}

/**
 * Asynchronously inspects a chat turn and promotes ONLY high-value, durable
 * facts, behavioral patterns, restock rhythms, pricing rules, or personal
 * preferences into the central merchant_memories table shared across sessions.
 * Mundane chatter, one-off queries, and low-confidence notes are strictly rejected.
 */
export async function extractAndPersistMemories(params: {
  merchantId: string;
  sessionId?: string | null;
  userText: string;
  assistantReply: string;
}): Promise<number> {
  const { merchantId, sessionId, userText, assistantReply } = params;
  const cleanUser = (userText || "").trim();
  if (cleanUser.length < 16 || TRIVIAL_MESSAGE_RE.test(cleanUser)) {
    return 0;
  }
  // Reject mundane one-off lookup queries unless they explicitly state a lasting rule/pattern
  if (TRANSIENT_QUERY_RE.test(cleanUser) && !DURABLE_SIGNAL_RE.test(cleanUser)) {
    return 0;
  }

  await ensureSessionsAndMemorySchema();
  const existing = await getMerchantMemories(merchantId, MAX_MEMORIES_PER_MERCHANT + 10);
  const existingList = existing.map((e) => `- [${e.category}] ${e.fact}`).join("\n");

  try {
    const res = await generateStructuredObject({
      role: "fast",
      schemaName: "MerchantMemoryExtraction",
      schemaDescription: "Curate ONLY high-value durable facts worthy of cross-session shared memory",
      schema: MemoryExtractionSchema,
      metering: { merchantId, feature: "merchant_memory_extraction" },
      system: [
        "You are Biblio's strict long-term memory gatekeeper.",
        "Almost ALL messages are ephemeral and must NOT be stored.",
        "Only set shouldStore=true if the merchant clearly reveals a LASTING, CROSS-SESSION fact worthy of permanent shared memory, such as:",
        "- Personal/brand preference ('Merchant likes mango', 'Always reply in concise English')",
        "- Recurring restock/order cadence ('Restocks iPhone 13 around the 12th of every month')",
        "- Standing pricing or negotiation rule ('Never discounts flagship phones below ₦500k')",
        "- Standing schedule/delivery constraint ('No deliveries on Sundays')",
        "- Core customer or supplier habit that applies repeatedly over time",
        "STRICTLY REJECT: greetings, one-off questions, single orders, temporary stock checks, jokes, or anything already covered by Existing Memories.",
        "Every stored item MUST have confidence >= 0.82. Return shouldStore=false and items=[] when in doubt.",
      ].join("\n"),
      prompt: [
        `Existing Shared Memories:\n${existingList || "(none)"}`,
        `Merchant Message:\n${cleanUser}`,
        `Assistant Reply (context only):\n${(assistantReply || "").slice(0, 500)}`,
      ].join("\n\n"),
    });

    if (!res.object.shouldStore || !res.object.items.length) return 0;

    let saved = 0;
    const seenFacts = existing.map((e) => e.fact);
    for (const item of res.object.items) {
      if (!Number.isFinite(item.confidence) || item.confidence < 0.82 || item.confidence > 1) continue;
      const fact = item.fact.trim();
      if (fact.length < 10) continue;
      if (seenFacts.some((prev) => isNearDuplicate(prev, fact))) continue;

      await sql`
        INSERT INTO merchant_memories (merchant_id, category, fact, confidence, source_session_id)
        VALUES (${merchantId}::uuid, ${item.category}, ${fact}, ${item.confidence}, ${sessionId || null})
      `;
      void dataIntelligence.logAgentTrainingSignal({
        service: "merchant-memory",
        merchantId,
        signalType: "memory_promoted",
        metadata: {
          category: item.category,
          confidence: item.confidence,
          factLength: fact.length,
        },
      });
      seenFacts.push(fact);
      saved += 1;
    }

    if (saved > 0) {
      // Keep shared memory sharp: prune oldest lowest-confidence items beyond MAX_MEMORIES_PER_MERCHANT
      await sql`
        DELETE FROM merchant_memories
        WHERE id IN (
          SELECT id FROM merchant_memories
          WHERE merchant_id = ${merchantId}::uuid
          ORDER BY confidence DESC, updated_at DESC
          OFFSET ${MAX_MEMORIES_PER_MERCHANT}
        )
      `.catch(() => {});
      logger.info("[MerchantMemory] Promoted worthy durable facts", { merchantId, saved });
    }
    return saved;
  } catch (err: any) {
    logger.warn("[MerchantMemory] Extraction skipped:", err?.message || err);
    return 0;
  }
}
