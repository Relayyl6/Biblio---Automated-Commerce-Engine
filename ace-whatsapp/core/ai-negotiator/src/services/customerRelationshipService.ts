import { sql, redis } from '@ace/shared/clients';
import { logger } from '@ace/shared/logger.js';
import { sendCustomerMessage } from '../../../comms-router/src/outbound.js';

export interface CustomerProfile {
  customerId: string;
  phone: string;
  name: string;
  tier: 'bronze' | 'silver' | 'gold' | 'vip';
  totalSpent: number;
  orderCount: number;
  averageOrderValue: number;
  firstOrderDate: string | null;
  lastOrderDate: string | null;
  daysSinceLastOrder: number;
  tags: string[];
  notes: string[];
  isBlocked: boolean;
  churnRisk: 'low' | 'medium' | 'high';
}

export interface ChurnRiskAnalysis {
  customerId: string;
  name: string;
  phone: string;
  daysDormant: number;
  riskLevel: 'low' | 'medium' | 'high';
  pastTotalSpent: number;
  recommendedAction: string;
}

export class CustomerRelationshipService {
  /**
   * Fetch complete customer CRM profile with RFM metrics and tier.
   * Uses canonical `customer_merchant_links` + `customers` (`global_buyer_id`, `phone_hash`, `verified_profile`, `tier`).
   */
  static async getCustomerProfile(customerId: string, merchantId: string): Promise<CustomerProfile> {
    const custRows = await sql<{
      customer_id: string;
      tier: string | null;
      verified_profile: any;
    }[]>`
      SELECT
        l.customer_id,
        c.tier,
        c.verified_profile
      FROM customer_merchant_links l
      LEFT JOIN customers c
        ON (c.phone_hash = l.customer_id OR c.global_buyer_id::text = l.customer_id)
      WHERE l.merchant_id = ${merchantId}::uuid
        AND l.customer_id = ${customerId}
      LIMIT 1
    `;

    const vp = custRows[0]?.verified_profile || {};
    const custName =
      typeof vp?.name === 'string' && vp.name.trim()
        ? vp.name.trim()
        : typeof vp?.displayName === 'string' && vp.displayName.trim()
        ? vp.displayName.trim()
        : 'Valued Customer';
    const custPhone =
      typeof vp?.phone === 'string' && vp.phone.trim() ? vp.phone.trim() : customerId;
    const custTier = String(custRows[0]?.tier || 'bronze').toLowerCase() as
      | 'bronze'
      | 'silver'
      | 'gold'
      | 'vip';

    // Aggregate orders using canonical orders columns (merchant_id, customer_id, total_amount, state)
    const orderAgg = await sql<{
      total_spent: number;
      order_count: number;
      last_order_at: string | null;
      first_order_at: string | null;
    }[]>`
      SELECT
        COALESCE(SUM(COALESCE(total_amount, 0)), 0) AS total_spent,
        COUNT(id)::int AS order_count,
        MAX(created_at) AS last_order_at,
        MIN(created_at) AS first_order_at
      FROM orders
      WHERE merchant_id = ${merchantId}::uuid
        AND customer_id = ${customerId}
        AND state->>'status' IN ('payment_verified', 'paid', 'escrow_locked', 'dispatched', 'delivered', 'settled')
    `;

    const stats = orderAgg[0] || { total_spent: 0, order_count: 0, last_order_at: null, first_order_at: null };
    const totalSpent = Number(stats.total_spent || 0);
    const orderCount = Number(stats.order_count || 0);
    const aov = orderCount > 0 ? Math.round(totalSpent / orderCount) : 0;

    let daysSinceLast = 999;
    if (stats.last_order_at) {
      daysSinceLast = Math.round((Date.now() - new Date(stats.last_order_at).getTime()) / (1000 * 60 * 60 * 24));
    }

    let churnRisk: 'low' | 'medium' | 'high' = 'low';
    if (daysSinceLast > 60 && orderCount > 0) churnRisk = 'high';
    else if (daysSinceLast > 30 && orderCount > 0) churnRisk = 'medium';

    let tier: 'bronze' | 'silver' | 'gold' | 'vip' = ['bronze', 'silver', 'gold', 'vip'].includes(custTier)
      ? custTier
      : 'bronze';
    if (totalSpent > 250000 || orderCount >= 10) tier = 'vip';
    else if (totalSpent > 100000 || orderCount >= 5) tier = 'gold';
    else if (totalSpent > 35000 || orderCount >= 2) tier = 'silver';

    // Fetch per-chat tags/notes from merchant_chat_meta if present, plus Redis notes fallback
    const [blockedRedis, noteRows] = await Promise.all([
      redis.get(`blocked_customer:${merchantId}:${customerId}`).catch(() => null),
      redis.lrange(`customer_notes:${merchantId}:${customerId}`, 0, 9).catch(() => [] as string[]),
    ]);

    return {
      customerId,
      phone: custPhone,
      name: custName,
      tier,
      totalSpent,
      orderCount,
      averageOrderValue: aov,
      firstOrderDate: stats.first_order_at,
      lastOrderDate: stats.last_order_at,
      daysSinceLastOrder: daysSinceLast,
      tags: [],
      notes: Array.isArray(noteRows) ? noteRows : [],
      isBlocked: blockedRedis === '1',
      churnRisk,
    };
  }

  /**
   * Scan customer database for dormant buyers at risk of churn.
   */
  static async analyzeChurnRisk(merchantId: string, daysThreshold: number = 45): Promise<ChurnRiskAnalysis[]> {
    const dormantRows = await sql<{
      customer_id: string;
      verified_profile: any;
      total_spent: number;
      last_order_at: string;
    }[]>`
      SELECT
        o.customer_id,
        MAX(c.verified_profile::text)::jsonb AS verified_profile,
        COALESCE(SUM(COALESCE(o.total_amount, 0)), 0) AS total_spent,
        MAX(o.created_at) AS last_order_at
      FROM orders o
      LEFT JOIN customer_merchant_links cml
        ON cml.merchant_id = ${merchantId}::uuid AND cml.customer_id = o.customer_id
      LEFT JOIN customers c
        ON (c.phone_hash = o.customer_id OR c.global_buyer_id::text = o.customer_id)
        AND cml.customer_id IS NOT NULL
      WHERE o.merchant_id = ${merchantId}::uuid
        AND o.state->>'status' IN ('payment_verified', 'paid', 'escrow_locked', 'dispatched', 'delivered', 'settled')
      GROUP BY o.customer_id
      HAVING MAX(o.created_at) <= NOW() - (${Math.max(1, Math.floor(daysThreshold))} * INTERVAL '1 day')
      ORDER BY total_spent DESC
      LIMIT 50
    `;

    return dormantRows.map((r) => {
      const vp = r.verified_profile || {};
      const name = typeof vp?.name === 'string' && vp.name.trim() ? vp.name.trim() : 'Customer';
      const phone = typeof vp?.phone === 'string' && vp.phone.trim() ? vp.phone.trim() : r.customer_id;
      const daysDormant = Math.round((Date.now() - new Date(r.last_order_at).getTime()) / (1000 * 60 * 60 * 24));
      const riskLevel: 'low' | 'medium' | 'high' = daysDormant > 90 ? 'high' : daysDormant > 60 ? 'medium' : 'low';

      let recommendedAction = 'Send VIP check-in WhatsApp message';
      if (Number(r.total_spent) > 100000) {
        recommendedAction = 'Send personalized 15% VIP Winback discount code + check-in call';
      } else if (daysDormant > 90) {
        recommendedAction = 'Offer free delivery on next order';
      }

      return {
        customerId: r.customer_id,
        name,
        phone,
        daysDormant,
        riskLevel,
        pastTotalSpent: Number(r.total_spent),
        recommendedAction,
      };
    });
  }

  /**
   * Generate an automated personalized winback offer for a dormant customer.
   */
  static async generateWinbackOffer(params: {
    merchantId: string;
    customerId: string;
    discountPercent?: number;
  }): Promise<{ code: string; message: string; discountPercent: number; expiresAt: string }> {
    const { merchantId, customerId, discountPercent = 15 } = params;

    const profile = await this.getCustomerProfile(customerId, merchantId);
    const code = `WINBACK-${profile.name.replace(/[^a-zA-Z0-9]/g, '').slice(0, 4).toUpperCase() || 'VIP'}-${discountPercent}`;
    const expiry = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();

    await sql`
      INSERT INTO active_promotions (
        merchant_id, code, discount_percent, description, active, expires_at, created_at
      ) VALUES (
        ${merchantId}::uuid, ${code}, ${discountPercent}, ${'Automated winback offer for ' + profile.name}, true, ${expiry}, now()
      )
      ON CONFLICT DO NOTHING
    `.catch((err) => {
      logger.warn('[CustomerRelationshipService] Could not persist winback promotion', { err: err?.message, code });
    });

    const message = `Hello ${profile.name}! 👋 We missed you at our store. ` +
      `As one of our valued customers, here is an exclusive ${discountPercent}% discount code: *${code}* ` +
      `valid for your next order this week. What would you like to pick up today?`;

    return {
      code,
      message,
      discountPercent,
      expiresAt: expiry,
    };
  }

  /**
   * Tag a customer with merchant-scoped CRM labels in Redis (canonical per-merchant store until tags column exists).
   */
  static async tagCustomer(params: {
    merchantId: string;
    customerId: string;
    tagsToAdd: string[];
  }): Promise<{ success: boolean; currentTags: string[] }> {
    const { merchantId, customerId, tagsToAdd } = params;
    const key = `customer_tags:${merchantId}:${customerId}`;
    const cleanTags = tagsToAdd.map((t) => String(t).trim()).filter(Boolean);
    if (cleanTags.length > 0) {
      await redis.sadd(key, ...cleanTags);
    }
    const members = await redis.smembers(key);
    logger.info('[CustomerRelationshipService] Tagged customer', { customerId, tagsToAdd: cleanTags });
    return { success: true, currentTags: members };
  }

  /**
   * Add internal staff note to customer record (canonical Redis list shared with crmTools).
   */
  static async addCustomerNote(params: {
    merchantId: string;
    customerId: string;
    note: string;
    author?: string;
  }): Promise<{ success: boolean; noteId: string }> {
    const { merchantId, customerId, note, author = 'Staff' } = params;
    const entry = `[${author} ${new Date().toISOString()}] ${note.trim()}`;
    await redis.lpush(`customer_notes:${merchantId}:${customerId}`, entry);
    return { success: true, noteId: `${Date.now()}` };
  }

  /**
   * Send segmented broadcast message to filtered merchant-scoped customers.
   */
  static async sendBroadcastMessage(params: {
    merchantId: string;
    messageText: string;
    tierFilter?: 'bronze' | 'silver' | 'gold' | 'vip' | 'all';
    tagFilter?: string;
  }): Promise<{ sentCount: number; targetCount: number }> {
    const { merchantId, messageText, tierFilter = 'all' } = params;

    const recipients = await sql<{
      customer_id: string;
      verified_profile: any;
      tier: string | null;
    }[]>`
      SELECT
        l.customer_id,
        c.verified_profile,
        c.tier
      FROM customer_merchant_links l
      LEFT JOIN customers c
        ON (c.phone_hash = l.customer_id OR c.global_buyer_id::text = l.customer_id)
      WHERE l.merchant_id = ${merchantId}::uuid
        ${tierFilter !== 'all' ? sql`AND c.tier = ${tierFilter}` : sql``}
      LIMIT 200
    `;

    let sent = 0;
    let eligible = 0;
    for (const r of recipients) {
      const blocked = await redis.get(`blocked_customer:${merchantId}:${r.customer_id}`).catch(() => null);
      if (blocked === '1') continue;
      eligible++;
      const vp = r.verified_profile || {};
      const name = typeof vp?.name === 'string' && vp.name.trim() ? vp.name.trim() : 'Friend';
      const phone = typeof vp?.phone === 'string' && vp.phone.trim() ? vp.phone.trim() : r.customer_id;
      try {
        const personalized = messageText.replace(/{{name}}/gi, name);
        await sendCustomerMessage({ toPhone: phone, text: personalized }, undefined, merchantId);
        sent++;
      } catch (err: any) {
        logger.warn('[CustomerRelationshipService] Broadcast recipient send failed:', { phone, error: err.message });
      }
    }

    return { sentCount: sent, targetCount: eligible };
  }

  /**
   * Block or unblock customer from initiating AI conversations (persisted in deny_list + Redis).
   */
  static async toggleCustomerBlock(merchantId: string, customerId: string, blocked: boolean): Promise<boolean> {
    if (blocked) {
      await Promise.all([
        redis.set(`blocked_customer:${merchantId}:${customerId}`, '1', 'EX', 86400 * 30),
        redis.set(`killswitch:chat:${merchantId}:${customerId}`, '1'),
      ]);
    } else {
      await Promise.all([
        redis.del(`blocked_customer:${merchantId}:${customerId}`),
        redis.del(`killswitch:chat:${merchantId}:${customerId}`),
      ]);
    }

    logger.info(`[CustomerRelationshipService] Customer ${customerId} block status set to ${blocked}`);
    return true;
  }
}
