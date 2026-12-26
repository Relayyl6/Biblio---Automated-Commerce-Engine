import crypto from "node:crypto";
import { sql } from "@ace/shared/clients";

function hashPhone(raw: string): string {
  return crypto.createHash("sha256").update(raw.trim().toLowerCase()).digest("hex");
}

export type ChatClass = 'business' | 'personal' | 'uncertain';

export interface ClassificationResult {
  classification: ChatClass;
  confidence: number;
  reasons: string[];
  vendorOverride?: 'business' | 'personal' | 'ignore';
  isSoftMode: boolean;
  canAutoReply: boolean;
}

const isUuid = (val: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(val);

export class ChatClassifier {
  private static COMMERCIAL_KEYWORDS = [
    'price', 'how much', 'cost', 'available', 'order', 'stock', 'in stock', 'pay', 'paid',
    'account', 'bank', 'transfer', 'receipt', 'delivery', 'deliver', 'dispatch', 'pickup',
    'size', 'colour', 'color', 'ankara', 'buy', 'invoice', 'discount', 'last price',
    'sef', 'catalog', 'catalogue', 'amount', 'wholesale', 'send account', 'delivery fee'
  ];

  private static PERSONAL_KEYWORDS = [
    'mom', 'dad', 'babe', 'bro', 'sis', 'dinner', 'lunch', 'family', 'church',
    'school', 'house', 'weekend', 'love you', 'sweetheart', 'darling', 'honey'
  ];

  /**
   * Classify an inbound message or thread
   */
  static async classifyChat(
    merchantId: string,
    chatId: string,
    messageText: string,
    senderPhone?: string,
    senderName?: string
  ): Promise<ClassificationResult> {
    if (!merchantId || !isUuid(merchantId)) {
      throw new Error(`Invalid merchantId format: "${merchantId}" is not a valid UUID`);
    }

    if (!chatId || typeof chatId !== 'string' || !chatId.trim()) {
      throw new Error(`Invalid chatId format: chatId is required`);
    }

    const safeMessageText = typeof messageText === 'string' ? messageText : String(messageText || '');

    // 1. Check existing classification record / vendor override
    const existing = await sql<any[]>`
      SELECT classification, confidence, reasons, vendor_override
      FROM chat_classifications
      WHERE merchant_id = ${merchantId}::uuid AND chat_id = ${chatId}
    `;

    if (existing.length > 0 && existing[0].vendor_override) {
      const override = existing[0].vendor_override;
      if (override === 'personal' || override === 'ignore') {
        return {
          classification: 'personal',
          confidence: 1.0,
          reasons: [`Vendor explicit override: ${override}`],
          vendorOverride: override,
          isSoftMode: false,
          canAutoReply: false
        };
      }
      if (override === 'business') {
        return {
          classification: 'business',
          confidence: 1.0,
          reasons: ['Vendor explicit override: marked as business'],
          vendorOverride: 'business',
          isSoftMode: false,
          canAutoReply: true
        };
      }
    }

    // 2. Perform heuristic & intent scoring
    const textLower = safeMessageText.toLowerCase();
    const commercialHits = this.COMMERCIAL_KEYWORDS.filter(kw => textLower.includes(kw));
    const personalHits = this.PERSONAL_KEYWORDS.filter(kw => textLower.includes(kw));

    let classification: ChatClass = 'uncertain';
    let confidence = 0.5;
    let preserveExisting = false;
    const reasons: string[] = [];

    if (commercialHits.length > 0 && personalHits.length === 0) {
      classification = 'business';
      confidence = Math.min(0.95, 0.65 + commercialHits.length * 0.1);
      reasons.push(`Commercial vocabulary detected: ${commercialHits.join(', ')}`);
    } else if (personalHits.length > 0 && commercialHits.length === 0) {
      classification = 'personal';
      confidence = Math.min(0.95, 0.65 + personalHits.length * 0.1);
      reasons.push(`Personal/familial markers detected: ${personalHits.join(', ')}`);
    } else if (commercialHits.length > 0 && personalHits.length > 0) {
      classification = 'uncertain';
      confidence = 0.5;
      reasons.push(`Mixed commercial and personal markers detected.`);
    } else if (
      existing.length > 0 &&
      (existing[0].classification === 'business' || existing[0].classification === 'personal')
    ) {
      // Neutral follow-ups (e.g. "ok", "yes", "thanks") must not downgrade an already-classified thread.
      classification = existing[0].classification as ChatClass;
      confidence = Number(existing[0].confidence ?? 0.65);
      preserveExisting = true;
      reasons.push(`Retained previous ${classification} classification on neutral follow-up.`);
    } else {
      classification = 'uncertain';
      confidence = 0.4;
      reasons.push('Insufficient signals for definitive classification.');
    }

    // 3. Upsert classification record (skip overwriting existing non-uncertain row on neutral follow-up)
    if (!preserveExisting) {
      await sql`
        INSERT INTO chat_classifications (merchant_id, chat_id, customer_id, classification, confidence, reasons, updated_at)
        VALUES (${merchantId}::uuid, ${chatId}, ${senderPhone || chatId}, ${classification}, ${confidence}, ${JSON.stringify(reasons)}::jsonb, NOW())
        ON CONFLICT (merchant_id, chat_id) DO UPDATE SET
          classification = EXCLUDED.classification,
          confidence = EXCLUDED.confidence,
          reasons = EXCLUDED.reasons,
          updated_at = NOW()
      `;
    }

    // 4. If uncertain, add/refresh message in canonical short-TTL quarantine_chats table (24h, deduped per contact)
    if (classification === 'uncertain') {
      const rawPhone = senderPhone || chatId;
      const phoneHash = hashPhone(rawPhone);
      const cleanName = typeof senderName === 'string' && senderName.trim() ? senderName.trim() : null;
      const existingQ = await sql<{ id: string }[]>`
        SELECT id FROM quarantine_chats
        WHERE merchant_id = ${merchantId}::uuid
          AND contact_phone_hash = ${phoneHash}
          AND status = 'quarantined'
          AND expires_at > NOW()
        LIMIT 1
      `;
      if (existingQ[0]) {
        await sql`
          UPDATE quarantine_chats
          SET trigger_message = ${safeMessageText},
              sender_name = COALESCE(${cleanName}, sender_name),
              confidence_score = ${confidence},
              expires_at = NOW() + INTERVAL '24 hours',
              updated_at = NOW()
          WHERE id = ${existingQ[0].id}::uuid
        `;
      } else {
        await sql`
          INSERT INTO quarantine_chats (
            id, merchant_id, contact_phone_hash, contact_raw_phone, sender_name, trigger_message, confidence_score, intent_detected, status, expires_at, created_at, updated_at
          ) VALUES (
            gen_random_uuid(),
            ${merchantId}::uuid,
            ${phoneHash},
            ${rawPhone},
            ${cleanName},
            ${safeMessageText},
            ${confidence},
            ${classification},
            'quarantined',
            NOW() + INTERVAL '24 hours',
            NOW(),
            NOW()
          )
        `;
      }
    }

    const isSoftMode = classification === 'uncertain';
    const canAutoReply = classification === 'business';

    return {
      classification,
      confidence,
      reasons,
      vendorOverride: existing[0]?.vendor_override,
      isSoftMode,
      canAutoReply
    };
  }

  /**
   * Set vendor resolution (Business / Personal / Ignore)
   */
  static async resolveChat(
    merchantId: string,
    chatId: string,
    resolution: 'business' | 'personal' | 'ignore'
  ): Promise<void> {
    if (!merchantId || !isUuid(merchantId)) {
      throw new Error(`Invalid merchantId format: "${merchantId}" is not a valid UUID`);
    }

    if (!chatId || typeof chatId !== 'string' || !chatId.trim()) {
      throw new Error(`Invalid chatId format: chatId is required`);
    }

    if (!resolution || !['business', 'personal', 'ignore'].includes(resolution)) {
      throw new Error(`Invalid resolution: must be 'business', 'personal', or 'ignore'`);
    }

    const classification: ChatClass = resolution === 'business' ? 'business' : 'personal';

    await sql`
      INSERT INTO chat_classifications (merchant_id, chat_id, classification, confidence, vendor_override, reasons, updated_at)
      VALUES (
        ${merchantId}::uuid,
        ${chatId},
        ${classification},
        1.0,
        ${resolution},
        ${JSON.stringify([`Vendor manual resolution: ${resolution}`])}::jsonb,
        NOW()
      )
      ON CONFLICT (merchant_id, chat_id) DO UPDATE SET
        classification = EXCLUDED.classification,
        confidence = 1.0,
        vendor_override = ${resolution},
        updated_at = NOW()
    `;

    // Canonical quarantine_chats update (+ best-effort cleanup of any legacy chat_quarantine rows)
    const phoneHash = hashPhone(chatId);
    if (resolution === 'personal' || resolution === 'ignore') {
      await sql`
        UPDATE quarantine_chats
        SET status = 'confirmed_personal', trigger_message = '[PURGED_PERSONAL]', updated_at = NOW()
        WHERE merchant_id = ${merchantId}::uuid
          AND (contact_raw_phone = ${chatId} OR contact_phone_hash = ${phoneHash})
      `;
      await sql`
        DELETE FROM chat_quarantine
        WHERE merchant_id = ${merchantId}::uuid AND chat_id = ${chatId}
      `.catch(() => {});
    } else {
      await sql`
        UPDATE quarantine_chats
        SET status = 'promoted_business', updated_at = NOW()
        WHERE merchant_id = ${merchantId}::uuid
          AND (contact_raw_phone = ${chatId} OR contact_phone_hash = ${phoneHash})
      `;
      await sql`
        UPDATE chat_quarantine
        SET status = 'approved'
        WHERE merchant_id = ${merchantId}::uuid AND chat_id = ${chatId}
      `.catch(() => {});
    }
  }

  /**
   * List pending quarantined chats awaiting vendor prompt (from canonical quarantine_chats)
   */
  static async getQuarantinedChats(merchantId: string): Promise<any[]> {
    if (!merchantId || !isUuid(merchantId)) {
      throw new Error(`Invalid merchantId format: "${merchantId}" is not a valid UUID`);
    }

    return sql`
      SELECT q.id,
             q.contact_raw_phone AS chat_id,
             q.contact_raw_phone AS sender_phone,
             q.sender_name,
             q.trigger_message AS content,
             q.confidence_score AS confidence,
             q.intent_detected,
             q.status,
             q.expires_at,
             q.created_at,
             c.reasons
      FROM quarantine_chats q
      LEFT JOIN chat_classifications c
        ON c.merchant_id = q.merchant_id AND c.chat_id = q.contact_raw_phone
      WHERE q.merchant_id = ${merchantId}::uuid
        AND q.status = 'quarantined'
        AND q.expires_at > NOW()
      ORDER BY q.created_at DESC
      LIMIT 20
    `;
  }
}
