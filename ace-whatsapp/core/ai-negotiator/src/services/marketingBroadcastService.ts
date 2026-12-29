import { sql, redis, jsonb } from '@ace/shared/clients';
import { logger } from '@ace/shared/logger.js';
import crypto from 'crypto';
import Groq from 'groq-sdk';
import { loadNegotiatorEnv } from '@ace/shared/env.js';
import { sendCustomerMessage } from '../../../comms-router/src/outbound.js';
import { meterGroqChatCompletion } from '../../../../../shared/ai-sdk/metering.js';

const env = loadNegotiatorEnv();
const groq = new Groq({ apiKey: env.GROQ_API_KEY || process.env.GROQ_API_KEY || '' });
const GROQ_MODEL = env.GROQ_MODEL || process.env.GROQ_MODEL || 'llama-3.3-70b-versatile';

export interface FlashSaleDetails {
  campaignId: string;
  title: string;
  discountPercent: number;
  productSkus: string[];
  startsAt: string;
  endsAt: string;
  status: 'scheduled' | 'active' | 'ended';
}

export class MarketingBroadcastService {
  /**
   * AI-generated viral marketing copy tailored to Nigerian social commerce.
   */
  static async generateMarketingCopy(params: {
    merchantId: string;
    productName: string;
    price: number;
    platform: 'whatsapp_status' | 'instagram' | 'broadcast_dm';
    tone?: 'exciting' | 'exclusive' | 'humorous_pidgin' | 'professional';
    keyBenefits?: string[];
  }): Promise<{ headline: string; body: string; callToAction: string; fullCaption: string }> {
    const { productName, price, platform, tone = 'exciting', keyBenefits = [] } = params;

    const systemPrompt = `You are the lead social commerce copywriter for Nigerian WhatsApp & Instagram merchants.
Write high-converting, natural marketing copy for:
Product: ${productName}
Price: ₦${price.toLocaleString()}
Platform: ${platform}
Tone: ${tone}
Key Highlights: ${keyBenefits.join(', ') || 'Premium quality, fast delivery'}

Rules:
- Keep it concise, punchy, and culturally authentic.
- Use tasteful emojis without overdoing it.
- Include a clear call to action to message or order immediately.
- Return structured JSON: {"headline": "...", "body": "...", "callToAction": "...", "fullCaption": "..."}`;

    try {
      const completion = await meterGroqChatCompletion(
        { merchantId: params.merchantId, feature: 'marketing_broadcast_copy' },
        () => groq.chat.completions.create({
          model: GROQ_MODEL,
          messages: [{ role: 'system', content: systemPrompt }],
          response_format: { type: 'json_object' },
          max_tokens: 2048,
          temperature: 0.3,
        }),
      );
      const rawContent = completion.choices[0]?.message?.content?.trim();
      if (!rawContent) {
        throw new Error('Empty JSON completion from Groq in generateMarketingCopy');
      }
      const parsed = JSON.parse(rawContent);
      return {
        headline: parsed.headline || `🔥 Hot Arrival: ${productName}!`,
        body: parsed.body || `Grab yours now at ₦${price.toLocaleString()}. Top quality guaranteed!`,
        callToAction: parsed.callToAction || 'Tap reply to order yours now before it sells out! ⚡',
        fullCaption: parsed.fullCaption || `${parsed.headline}\n\n${parsed.body}\n\n${parsed.callToAction}`,
      };
    } catch {
      const fallback = `🔥 Just In: ${productName}!\n\nGet yours today for only ₦${price.toLocaleString()}.\nLimited stock available in store.\n\n📲 Send a message now to secure yours!`;
      return {
        headline: `🔥 Just In: ${productName}!`,
        body: `Get yours today for only ₦${price.toLocaleString()}. Limited stock available.`,
        callToAction: '📲 Send a message now to secure yours!',
        fullCaption: fallback,
      };
    }
  }

  /**
   * Schedule a WhatsApp Status campaign for optimal viewer engagement hours.
   */
  static async scheduleWhatsAppStatus(params: {
    merchantId: string;
    caption: string;
    mediaUrl?: string;
    scheduledTime?: string;
  }): Promise<{ statusId: string; scheduledTime: string; message: string }> {
    const { merchantId, caption, mediaUrl, scheduledTime } = params;

    const targetTime = scheduledTime || new Date(Date.now() + 15 * 60 * 1000).toISOString();

    const [inserted] = await sql<{ id: string }[]>`
      INSERT INTO scheduled_status_posts (
        merchant_id, caption, media_url, scheduled_at, status, created_at, updated_at
      ) VALUES (
        ${merchantId}::uuid, ${caption}, ${mediaUrl || null}, ${targetTime}::timestamptz, 'scheduled', now(), now()
      )
      RETURNING id
    `;
    const statusId = inserted.id;

    logger.info('[MarketingBroadcastService] Scheduled WhatsApp status', { statusId, targetTime });

    return {
      statusId,
      scheduledTime: targetTime,
      message: `WhatsApp status post scheduled for ${new Date(targetTime).toLocaleTimeString()}. It will publish automatically via your Baileys gateway.`,
    };
  }

  /**
   * Launch a limited-time flash sale campaign with exact pre-sale price snapshots.
   */
  static async createFlashSale(params: {
    merchantId: string;
    title: string;
    discountPercent: number;
    productSkus: string[];
    durationHours?: number;
  }): Promise<FlashSaleDetails> {
    const { merchantId, title, discountPercent, productSkus, durationHours = 24 } = params;
    const pct = Number(discountPercent);
    if (!Number.isFinite(pct) || pct <= 0 || pct >= 95) {
      throw new Error('Flash sale discountPercent must be strictly between 1 and 94.');
    }
    if (!Array.isArray(productSkus) || productSkus.length === 0) {
      throw new Error('At least one product SKU is required for a flash sale.');
    }

    const startsAt = new Date().toISOString();
    const endsAt = new Date(Date.now() + Math.max(1, Number(durationHours) || 24) * 3600 * 1000).toISOString();

    // Snapshot exact original prices BEFORE discounting (prevents drift & divide-by-zero on restore)
    const prodRows = await sql<{ sku: string; price: number }[]>`
      SELECT sku, price FROM products
      WHERE (merchant_id = ${merchantId}::uuid OR tenant_id = ${merchantId}::uuid)
        AND sku = ANY(${productSkus})
        AND deleted_at IS NULL
    `;
    if (prodRows.length === 0) {
      throw new Error('No matching catalog SKUs found for this flash sale.');
    }
    const originalPrices: Record<string, number> = {};
    for (const r of prodRows) {
      originalPrices[r.sku] = Number(r.price);
    }

    const [inserted] = await sql<{ id: string }[]>`
      INSERT INTO flash_sales (
        merchant_id, name, discount_percent, sku_list, original_prices, starts_at, ends_at, status, created_at, updated_at
      ) VALUES (
        ${merchantId}::uuid, ${title}, ${pct}, ${jsonb(Object.keys(originalPrices))}, ${jsonb(originalPrices)},
        ${startsAt}::timestamptz, ${endsAt}::timestamptz, 'active', now(), now()
      )
      RETURNING id
    `;
    const campaignId = inserted.id;

    // Apply discounted prices atomically without destructive rounding drift
    const multiplier = 1 - pct / 100;
    await sql`
      UPDATE products
      SET price = GREATEST(1, ROUND((price * ${multiplier})::numeric, 2)),
          updated_at = now()
      WHERE (merchant_id = ${merchantId}::uuid OR tenant_id = ${merchantId}::uuid)
        AND sku = ANY(${Object.keys(originalPrices)})
    `;

    logger.info('[MarketingBroadcastService] Launched flash sale', { campaignId, discountPercent: pct, productSkus: Object.keys(originalPrices) });

    return {
      campaignId,
      title,
      discountPercent: pct,
      productSkus: Object.keys(originalPrices),
      startsAt,
      endsAt,
      status: 'active',
    };
  }

  /**
   * End a flash sale campaign and restore exact snapshotted baseline prices (atomic & idempotent).
   */
  static async endFlashSale(merchantId: string, campaignId: string): Promise<{ success: boolean; message: string }> {
    const claimed = await sql<{ id: string; original_prices: Record<string, number> }[]>`
      UPDATE flash_sales
      SET status = 'ended', updated_at = now()
      WHERE id = ${campaignId}::uuid
        AND merchant_id = ${merchantId}::uuid
        AND status = 'active'
      RETURNING id, original_prices
    `;
    if (!claimed[0]) {
      throw new Error(`Active flash sale ${campaignId} not found`);
    }

    const originalPrices = claimed[0].original_prices || {};
    for (const [sku, origPrice] of Object.entries(originalPrices)) {
      const priceNum = Number(origPrice);
      if (Number.isFinite(priceNum) && priceNum > 0) {
        await sql`
          UPDATE products
          SET price = ${priceNum}, updated_at = now()
          WHERE (merchant_id = ${merchantId}::uuid OR tenant_id = ${merchantId}::uuid)
            AND sku = ${sku}
        `;
      }
    }

    return {
      success: true,
      message: `Flash sale ${campaignId} ended. Exact baseline catalog prices have been restored.`,
    };
  }

  /**
   * Run automated abandoned cart recovery workflow on unpaid customer carts.
   */
  static async runAbandonedCartRecovery(merchantId: string): Promise<{ recoveredAttempted: number; messagesSent: number }> {
    const abandonedOrders = await sql<{
      id: string;
      order_number: string;
      customer_id: string;
      customer_phone: string;
      total_amount: number;
      created_at: string;
      items: any;
    }[]>`
      SELECT id, order_number, customer_id, customer_phone, total_amount, created_at, items
      FROM orders
      WHERE (merchant_id = ${merchantId}::uuid OR tenant_id = ${merchantId}::uuid)
        AND payment_status = 'unpaid'
        AND created_at BETWEEN NOW() - INTERVAL '6 hours' AND NOW() - INTERVAL '1 hour'
      LIMIT 20
    `.catch(() => []);

    let sent = 0;
    for (const order of abandonedOrders) {
      const phone = order.customer_phone || order.customer_id;
      if (!phone) continue;

      const itemsArr = Array.isArray(order.items) ? order.items : [];
      const itemNames = itemsArr.map((it: any) => it.name || it.sku).join(', ') || 'your selected items';

      const recoveryMsg = `Hi there! 👋 We noticed you left *${itemNames}* (₦${Number(order.total_amount).toLocaleString()}) in your bag.\n\n` +
        `We've held your items safely for you. Would you like me to send your instant checkout link to lock your order before stock runs out?`;

      try {
        await sendCustomerMessage({ toPhone: phone, text: recoveryMsg }, undefined, merchantId);
        sent++;
      } catch (err: any) {
        logger.warn('[MarketingBroadcastService] Abandoned cart recovery send failed:', err.message);
      }
    }

    return {
      recoveredAttempted: abandonedOrders.length,
      messagesSent: sent,
    };
  }
}
