import { z } from "zod";
import { sql } from "@ace/shared/clients.js";
import { logger } from "@ace/shared/logger.js";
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
      ALTER TABLE merchant_agent_transcripts
      ADD COLUMN IF NOT EXISTS session_id UUID
    `;
    await sql`
      CREATE INDEX IF NOT EXISTS idx_agent_transcripts_merchant_session
      ON merchant_agent_transcripts (merchant_id, session_id, created_at DESC)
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

// Strict JSON schema with NO optional keys (required by Groq strict response_format)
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
      fact: z.string().min(6).max(200),
      confidence: z.number().min(0.5).max(1),
    })
  ).max(3),
});

const TRIVIAL_MESSAGE_RE = /^(hi|hello|hey|ok|okay|thanks|thank you|cool|yes|no|yo|good morning|good afternoon|good evening|how far|wetin dey)[\s!.?]*$/i;

/**
 * Asynchronously inspects a chat turn and extracts ONLY durable facts, habits,
 * restock patterns, pricing preferences, or personal tastes into the central
 * merchant_memories table shared across every session.
 */
export async function extractAndPersistMemories(params: {
  merchantId: string;
  sessionId?: string | null;
  userText: string;
  assistantReply: string;
}): Promise<number> {
  const { merchantId, sessionId, userText, assistantReply } = params;
  const cleanUser = (userText || "").trim();
  if (cleanUser.length < 10 || TRIVIAL_MESSAGE_RE.test(cleanUser)) {
    return 0;
  }

  await ensureSessionsAndMemorySchema();
  const existing = await getMerchantMemories(merchantId, 30);
  const existingList = existing.map((e) => `- [${e.category}] ${e.fact}`).join("\n");

  try {
    const res = await generateStructuredObject({
      role: "fast",
      schemaName: "MerchantMemoryExtraction",
      schemaDescription: "Extract durable merchant preferences, recurring patterns, and business facts across sessions",
      schema: MemoryExtractionSchema,
      metering: { merchantId, feature: "merchant_memory_extraction" },
      system: [
        "You are Biblio's long-term memory curator for a merchant.",
        "Decide whether the merchant's latest message contains ANY durable, reusable knowledge worth remembering across future chat sessions.",
        "STORE ONLY lasting items such as:",
        "- Personal/merchant preferences (e.g., 'Merchant likes mango', 'Prefers concise English replies')",
        "- Recurring restock/order rhythms (e.g., 'Usually restocks iPhone 13 around the 12th of every month')",
        "- Pricing/negotiation habits (e.g., 'Never discounts flagship phones below ₦500k')",
        "- Schedule, delivery, or customer patterns (e.g., 'Avoids deliveries on Sundays')",
        "- Core store facts not yet captured in existing memory",
        "DO NOT store one-off greetings, status checks ('show my stock'), ephemeral questions, or facts already listed in Existing Memories.",
        "Write each fact as one crisp third-person sentence (max 180 chars). Return shouldStore=false and items=[] if nothing durable was revealed.",
      ].join("\n"),
      prompt: [
        `Existing Memories:\n${existingList || "(none)"}`,
        `Merchant Message:\n${cleanUser}`,
        `Assistant Reply (context only):\n${(assistantReply || "").slice(0, 600)}`,
      ].join("\n\n"),
    });

    if (!res.object.shouldStore || !res.object.items.length) return 0;

    let saved = 0;
    for (const item of res.object.items) {
      const fact = item.fact.trim();
      if (fact.length < 6) continue;
      // Basic case-insensitive deduplication against existing facts
      const dup = existing.some(
        (e) => e.fact.toLowerCase() === fact.toLowerCase()
      );
      if (dup) continue;

      await sql`
        INSERT INTO merchant_memories (merchant_id, category, fact, confidence, source_session_id)
        VALUES (${merchantId}::uuid, ${item.category}, ${fact}, ${item.confidence}, ${sessionId || null})
      `;
      saved += 1;
    }

    if (saved > 0) {
      logger.info("[MerchantMemory] Learned new durable facts", { merchantId, saved });
    }
    return saved;
  } catch (err: any) {
    logger.warn("[MerchantMemory] Extraction skipped:", err?.message || err);
    return 0;
  }
}
