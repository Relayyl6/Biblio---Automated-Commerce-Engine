import { sql, redis, jsonb } from "@ace/shared/clients";
import { logger } from "@ace/shared/logger.js";
import crypto from "crypto";
import { NegotiationStrategyService } from "../services/negotiationStrategyService.js";

export const negotiationTools = [
  {
    "type": "function",
    "function": {
      "name": "resolve_escalation",
      "description": "Step into a live AI negotiation",
      "parameters": {
        "type": "object",
        "properties": {
          "customerId": {
            "type": "string"
          },
          "decision": {
            "type": "string",
            "enum": [
              "approve",
              "reject",
              "counter_offer"
            ]
          },
          "amount": {
            "type": "number"
          }
        },
        "required": [
          "customerId",
          "decision"
        ]
      }
    }
  },
  {
    "type": "function",
    "function": {
      "name": "get_recent_customer_inquiries",
      "description": "Fetch the most recent customer inquiries, messages, and chats received on WhatsApp or other channels.",
      "parameters": {
        "type": "object",
        "properties": {
          "limit": { "type": "number", "description": "Number of recent messages to fetch (default 10)" }
        }
      }
    }
  },
  {
    "type": "function",
    "function": {
      "name": "set_floor_price",
      "description": "Set the absolute minimum price for an item",
      "parameters": {
        "type": "object",
        "properties": {
          "sku": {
            "type": "string"
          },
          "floorPrice": {
            "type": "number"
          }
        },
        "required": [
          "sku",
          "floorPrice"
        ]
      }
    }
  },
  {
    "type": "function",
    "function": {
      "name": "override_ai_offer",
      "description": "Manually push a specific price to a buyer",
      "parameters": {
        "type": "object",
        "properties": {
          "customerId": {
            "type": "string"
          },
          "amount": {
            "type": "number"
          }
        },
        "required": [
          "customerId",
          "amount"
        ]
      }
    }
  },
  {
    "type": "function",
    "function": {
      "name": "create_discount_code",
      "description": "Generate a promo code",
      "parameters": {
        "type": "object",
        "properties": {
          "code": {
            "type": "string"
          },
          "percentage": {
            "type": "number"
          }
        },
        "required": [
          "code",
          "percentage"
        ]
      }
    }
  },
  {
    "type": "function",
    "function": {
      "name": "disable_discount_code",
      "description": "Revoke a promo code",
      "parameters": {
        "type": "object",
        "properties": {
          "code": {
            "type": "string"
          }
        },
        "required": [
          "code"
        ]
      }
    }
  },
  {
    "type": "function",
    "function": {
      "name": "configure_negotiation_aggressiveness",
      "description": "Set AI to firm vs flexible",
      "parameters": {
        "type": "object",
        "properties": {
          "mode": {
            "type": "string",
            "enum": [
              "firm",
              "balanced",
              "flexible"
            ]
          }
        },
        "required": [
          "mode"
        ]
      }
    }
  },
  {
    "type": "function",
    "function": {
      "name": "enable_bundle_deals",
      "description": "Allow AI to offer buy 2 get 1",
      "parameters": {
        "type": "object",
        "properties": {
          "enabled": {
            "type": "boolean"
          }
        },
        "required": [
          "enabled"
        ]
      }
    }
  },
  {
    "type": "function",
    "function": {
      "name": "review_negotiation_transcripts",
      "description": "Read exactly what the AI said",
      "parameters": {
        "type": "object",
        "properties": {
          "customerId": {
            "type": "string"
          }
        },
        "required": [
          "customerId"
        ]
      }
    }
  },
  {
    "type": "function",
    "function": {
      "name": "approve_custom_quote",
      "description": "Approve a B2B quote request",
      "parameters": {
        "type": "object",
        "properties": {
          "quoteId": {
            "type": "string"
          }
        },
        "required": [
          "quoteId"
        ]
      }
    }
  },
  {
    "type": "function",
    "function": {
      "name": "reject_custom_quote",
      "description": "Decline a B2B quote",
      "parameters": {
        "type": "object",
        "properties": {
          "quoteId": {
            "type": "string"
          }
        },
        "required": [
          "quoteId"
        ]
      }
    }
  }
];

export const negotiationHandlers: Record<string, (merchantId: string, args: any) => Promise<any>> = {
  get_recent_customer_inquiries: async (merchantId: string, args: any) => {
    try {
      const limit = Number(args?.limit) || 10;
      const rows = await sql<{
        customer_id: string;
        source: string;
        content: string;
        author_type: string;
        created_at: string;
      }[]>`
        SELECT customer_id, source, content, author_type, created_at
        FROM conversation_messages
        WHERE merchant_id = ${merchantId}::uuid
        ORDER BY created_at DESC
        LIMIT ${limit}
      `.catch(() => []);

      if (rows.length === 0) {
        return "No customer inquiries or WhatsApp messages found yet in your store history. When customers message your WhatsApp number, their questions and orders will appear here automatically.";
      }

      const formatted = rows.map((r, i) => {
        const time = new Date(r.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
        const sender = r.author_type === 'vendor' ? 'Store' : r.customer_id;
        const preview = (r.content || '').replace(/\n/g, ' ').slice(0, 100);
        return `${i + 1}. [${r.source || 'WhatsApp'}] ${sender} (${time}): "${preview}"`;
      }).join("\n");

      return `Recent Customer Inquiries (${rows.length}):\n${formatted}`;
    } catch (e: any) {
      logger.error("[get_recent_customer_inquiries error]", e);
      return "Unable to fetch customer inquiries at the moment.";
    }
  },
  resolve_escalation: async (merchantId: string, args: any) => {
    const customerId = String(args.customerId || '').trim();
    if (!customerId) return "Customer ID is required to resolve an escalation.";
    const decision = String(args.decision || 'approve');
    // Match live vendor_decisions schema (choice column, no decision/updated_at columns)
    const latestRows = await sql<{ id: string }[]>`
      SELECT id FROM vendor_decisions
      WHERE merchant_id = ${merchantId}::uuid
        AND channel = 'whatsapp'
        AND customer_id = ${customerId}
      ORDER BY created_at DESC
      LIMIT 1
    `;
    let updated: any[] = [];
    if (latestRows[0]) {
      updated = await sql`
        UPDATE vendor_decisions
        SET choice = ${decision}
        WHERE id = ${latestRows[0].id}::uuid AND merchant_id = ${merchantId}::uuid
        RETURNING id
      `;
    }
    await redis.del(`communique:${merchantId}:active`).catch(() => {});

    // Auto-apply negotiated discount promotion using real active_promotions schema
    if ((decision === 'approve' || decision === 'counter_offer') && Number(args.amount || 0) > 0) {
      const amount = Math.max(0, Number(args.amount || 0));
      const promoCode = `NEG-${Date.now().toString(36).toUpperCase()}`;
      await sql`
        INSERT INTO active_promotions (merchant_id, code, discount_flat, max_uses, uses, active, expires_at)
        VALUES (${merchantId}::uuid, ${promoCode}, ${amount}, 1, 0, true, NOW() + INTERVAL '24 hours')
      `;
    }
    return updated.length > 0 ? "Escalation resolved, and logic applied." : "No active escalation found.";
  },
  set_floor_price: async (merchantId: string, args: any) => {
    try {
      const skuOrName = String(args.sku || args.productName || args.name || '').trim();
      if (!skuOrName) return "SKU or product name is required to set floor price.";
      const numFloor = Number(args.floorPrice);
      if (!Number.isFinite(numFloor) || numFloor <= 0) {
        return "Invalid floor price. Please provide a positive number.";
      }
      const updated = await sql<{ sku: string; name: string }[]>`
        UPDATE products 
        SET metadata = jsonb_set(
              jsonb_set(COALESCE(metadata, '{}'::jsonb), '{floor_price}', ${jsonb(numFloor)}),
              '{floor}', ${jsonb(numFloor)}
            ),
            updated_at = NOW()
        WHERE (sku = ${skuOrName} OR name ILIKE ${skuOrName} OR id::text = ${skuOrName})
          AND (merchant_id = ${merchantId}::uuid OR tenant_id = ${merchantId}::uuid)
        RETURNING sku, name
      `;
      if (updated.length === 0) {
        return `No product found matching '${skuOrName}'. Please check the SKU or product name.`;
      }
      const target = updated[0];
      return `Floor price for ${target.name} (${target.sku || skuOrName}) locked at ₦${numFloor.toLocaleString()}. Biblio will never discount below this floor.`;
    } catch (e: any) {
      logger.error("[set_floor_price error]", e);
      return "Failed to set floor price.";
    }
  },
  override_ai_offer: async (merchantId: string, args: any) => {
    try {
      const customerId = String(args.customerId || '').trim();
      if (!customerId) return "Customer ID is required.";
      const offerPrice = Number(args.amount !== undefined ? args.amount : args.offerPrice);
      if (!Number.isFinite(offerPrice) || offerPrice <= 0) {
        return "Invalid offer price. Please specify a positive number.";
      }
      const arcKey = `arc:${merchantId}:${customerId}`;
      let arc: any = null;
      const arcRaw = await redis.get(arcKey).catch(() => null);
      if (arcRaw) {
        try { arc = JSON.parse(arcRaw); } catch { arc = null; }
      }
      if (!arc) {
        const pgRows = await sql<{ arc: any }[]>`
          SELECT arc FROM negotiation_arcs
          WHERE merchant_id = ${merchantId}::uuid AND customer_id = ${customerId}
          ORDER BY updated_at DESC
          LIMIT 1
        `.catch(() => []);
        if (pgRows[0]?.arc) {
          arc = typeof pgRows[0].arc === 'string' ? JSON.parse(pgRows[0].arc) : pgRows[0].arc;
        }
      }

      // Floor validation against arc floor, product metadata floor, and merchant absolute_floor
      let floor = Number(arc?.floor || 0);
      if (!Number.isFinite(floor) || floor < 0) floor = 0;

      const merchantRuleRows = await sql<{ absolute_floor: number | null }[]>`
        SELECT absolute_floor FROM merchant_pricing_rules WHERE merchant_id = ${merchantId}::uuid LIMIT 1
      `.catch(() => []);
      const globalFloor = Number(merchantRuleRows[0]?.absolute_floor || 0);
      if (Number.isFinite(globalFloor) && globalFloor > floor) {
        floor = globalFloor;
      }

      if (arc?.productSku && arc.productSku !== 'TBD') {
        const prodRows = await sql<{ metadata: any }[]>`
          SELECT metadata FROM products
          WHERE (merchant_id = ${merchantId}::uuid OR tenant_id = ${merchantId}::uuid)
            AND sku = ${arc.productSku}
            AND deleted_at IS NULL
          LIMIT 1
        `.catch(() => []);
        const rawProdFloor = Number(
          prodRows[0]?.metadata?.floor ??
          prodRows[0]?.metadata?.floor_price ??
          prodRows[0]?.metadata?.min_price ??
          0
        );
        if (Number.isFinite(rawProdFloor) && rawProdFloor > floor) {
          floor = rawProdFloor;
        }
      }

      if (floor > 0 && offerPrice < floor) {
        return `Override rejected: ₦${offerPrice.toLocaleString()} is below authorized floor ₦${floor.toLocaleString()}. Update the floor price first if you want to authorize a lower offer.`;
      }

      const now = Date.now();
      const updatedArc = arc
        ? {
            ...arc,
            agentLastOffer: offerPrice,
            stage: 'counter', // valid ArcStage; keeps arc active on next turn
            updatedAt: now,
          }
        : {
            sessionId: crypto.randomUUID(),
            merchantId,
            customerId,
            productSku: 'TBD',
            anchorPrice: offerPrice,
            floor,
            tier: 'new',
            stage: 'counter', // valid ArcStage
            agentLastOffer: offerPrice,
            tacticsDeployed: [],
            bundlePivotAttempted: false,
            futureCreditAttempted: false,
            scarcitySignalDeployed: false,
            turns: [],
            createdAt: now,
            updatedAt: now,
          };

      await redis.setex(arcKey, 86400, JSON.stringify(updatedArc)).catch(() => {});
      await sql`
        INSERT INTO negotiation_arcs (session_id, merchant_id, customer_id, arc, updated_at)
        VALUES (${updatedArc.sessionId}, ${merchantId}::uuid, ${customerId}, ${jsonb(updatedArc)}, now())
        ON CONFLICT (session_id) DO UPDATE
        SET arc = EXCLUDED.arc, updated_at = now()
      `;

      return `Offer price for customer ${customerId} overridden to ₦${offerPrice.toLocaleString()}.`;
    } catch (e: any) {
      logger.error("[override_ai_offer error]", e);
      return "Failed to override offer.";
    }
  },
  create_discount_code: async (merchantId: string, args: any) => {
    const pct = Number(args.percentage !== undefined ? args.percentage : args.discountPercent || 10);
    const res = await NegotiationStrategyService.createDiscountCode({
      merchantId,
      code: args.code,
      discountType: 'percentage',
      value: pct,
    });
    return `Promo code '${res.code}' created successfully (${res.value}% off). Valid until ${new Date(res.expiresAt).toLocaleDateString()}.`;
  },
  disable_discount_code: async (merchantId: string, args: any) => {
    try {
      if (!args.code) return "Promo code name is required.";
      const code = String(args.code).toUpperCase().trim();
      const updated = await sql<{ id: string }[]>`
        UPDATE discount_codes
        SET active = false, updated_at = now()
        WHERE merchant_id = ${merchantId}::uuid AND UPPER(code) = ${code}
        RETURNING id
      `.catch(() => []);
      if (updated.length === 0) {
        return `Promo code '${code}' not found for your store.`;
      }
      return `Promo code '${code}' disabled.`;
    } catch (e) {
      return "Failed to disable discount code.";
    }
  },
  configure_negotiation_aggressiveness: async (merchantId: string, args: any) => {
    try {
      const mode = String(args.mode || args.level || 'balanced').toLowerCase();
      const validMode = (['firm', 'balanced', 'flexible'].includes(mode) ? mode : 'balanced') as
        | 'firm'
        | 'balanced'
        | 'flexible';
      const strategyModeMap: Record<'firm' | 'balanced' | 'flexible', 'conservative' | 'balanced' | 'aggressive'> = {
        firm: 'conservative',
        balanced: 'balanced',
        flexible: 'aggressive',
      };
      const res = await NegotiationStrategyService.configureAggressiveness(
        merchantId,
        strategyModeMap[validMode],
      );
      return `Negotiation aggressiveness set to '${validMode}' (default discount ceiling: ${res.maxDiscountPercent}%).`;
    } catch (e) {
      return "Failed to configure negotiation style.";
    }
  },
  enable_bundle_deals: async (_merchantId: string, _args: any) => {
    return {
      ok: false,
      error: "Not yet wired to persistent store: global bundle-deal toggling is not implemented yet.",
    };
  },
  review_negotiation_transcripts: async (merchantId: string, args: any) => {
    try {
      const customerId = String(args.customerId || '').trim();
      if (!customerId) return "Customer ID is required to review negotiation transcripts.";
      const rows = await sql<{ customer_id: string; content: string; created_at: string }[]>`
        SELECT customer_id, content, created_at
        FROM conversation_messages
        WHERE merchant_id = ${merchantId}::uuid
          AND customer_id = ${customerId}
        ORDER BY created_at DESC
        LIMIT 5
      `.catch(() => []);
      if (rows.length === 0) return `No negotiation transcripts recorded yet for customer ${customerId}.`;
      const list = rows.map(r => `- [${r.customer_id}]: "${r.content || ''}"`).join('\n');
      return `Recent Negotiation Transcripts for ${customerId}:\n${list}`;
    } catch (e) {
      return "Transcripts unavailable.";
    }
  },
  approve_custom_quote: async (_merchantId: string, _args: any) => {
    return {
      ok: false,
      error: "Not yet wired to persistent store: B2B custom quote approval is not implemented yet.",
    };
  },
  reject_custom_quote: async (_merchantId: string, _args: any) => {
    return {
      ok: false,
      error: "Not yet wired to persistent store: B2B custom quote rejection is not implemented yet.",
    };
  },
};
