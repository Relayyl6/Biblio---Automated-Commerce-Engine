import { logger } from "@ace/shared/logger.js";
// core/ai-negotiator/src/tools.ts  (v2 — negotiation-aware)
//
// ─── HOW THIS FILE CHANGED FROM V1 ───────────────────────────────────────────
//
// V1 had 4 tools: check_inventory, get_customer_history, create_quote,
// issue_payment_link.
//
// V2 adds:
//   - `propose_price`        → runs pricingService.validateProposedPrice()
//                              BEFORE touching state. Below-floor returns a
//                              circuit-breaker signal, not an error.
//
//   - `deploy_tactic`        → model MUST call this to formally deploy a
//                              tactic. Writes to NegotiationArc so guards
//                              work correctly hours later on the next turn.
//
//   - `close_deal`           → commits the agreed price. Proposal ≠ commit.
//                              Model must see explicit customer acceptance first.
//
//   - `escalate_to_merchant` → Vendor Communiqué. Hard-gated: bundle AND
//                              credit must both have been tried, enforced in
//                              code, not just the prompt.

import { sql, jsonb } from "@ace/shared/clients";
import { meterGroqChatCompletion } from "../../../../shared/ai-sdk/metering.js";
import { dataIntelligence } from "@ace/shared/data-intelligence/engine";
import { getMerchantApiKey } from "@ace/shared/integrations/credentials.js";
import type { OrderFulfillmentType } from "@ace/shared/types";
import { transition, TransitionError } from "../../state-machine/src/orderStateMachine";
import { vendorCommunique } from "../../comms-router/src/vendorCommunique.js";
import { sendCustomerMessage } from "../../comms-router/src/outbound.js";
import { renderServiceRequestImage } from "@ace/shared/media/documentImageRenderer.js";
import {
  createDynamicAccountNumber,
  isProvidusConfigured,
} from "../../payment-verification/src/providusService.js";
import Groq from "groq-sdk";
import { AutonomousTaskService } from "./services/autonomousTaskService.js";
import { watchTaskToolDefinitions, handleWatchTaskTool } from "./tools/watchTaskTools.js";


import {
  computeAuthorizedRange,
  validateProposedPrice,
  validateBundlePivot,
  resolveCustomerTier,
  type AuthorizedPriceRange,
  type CustomerTier,
  type MerchantPricingRules,
} from "./pricingService";
import {
  advanceArc,
  availableTactics,
  discountLocked,
  negotiationAttempts,
  MAX_NEGOTIATION_ATTEMPTS,
  type NegotiationArc,
  type NegotiationTactic,
} from "./negotiationArc";
import type { OrderState, OrderItem, Product, Source } from "@ace/shared/types";


// ─── Tool Schema Definitions ──────────────────────────────────────────────────

export const toolDefinitions = [
  {
    name: "check_services",
    description:
      "Look up services offered by the merchant. Call this when a customer asks to book a service or appointment.",
    input_schema: {
      type: "object",
      properties: {
        query: { type: "string", description: "Service name or description" },
      },
      required: ["query"],
    },
  },
  {
    name: "check_availability",
    description:
      "Check available appointment slots for a specific date and service duration. Call this before booking.",
    input_schema: {
      type: "object",
      properties: {
        date: { type: "string", description: "YYYY-MM-DD" },
        durationMinutes: { type: "number", description: "Duration of the service in minutes" },
        serviceId: { type: "string", description: "Optional service ID to auto-derive duration" },
      },
      required: ["date"],
    },
  },
  {
    name: "book_appointment",
    description:
      "Book an appointment for a specific service and time slot.",
    input_schema: {
      type: "object",
      properties: {
        serviceId: { type: "string", description: "The ID of the service to book" },
        startTime: { type: "string", description: "ISO 8601 start time (e.g. 2026-08-26T10:00:00Z)" },
        title: { type: "string", description: "Brief title for the appointment (e.g. 'Massage for John')" },
      },
      required: ["serviceId", "startTime", "title"],
    },
  },

  {
    name: "check_inventory",
    description:
      "Look up products by name, description, or SKU. Returns full product context: " +
      "price, stock, description, category, tags, and attributes (sizes, colour, " +
      "material, etc.). Call this FIRST before any price discussion. Use the rich " +
      "context to describe and sell on value, and to find genuine bundle items. " +
      "Stock level also determines whether scarcity_signal is available.",
    input_schema: {
      type: "object",
      properties: {
        query: { type: "string", description: "Product name, description, or SKU" },
      },
      required: ["query"],
    },
  },
  {
    name: "get_customer_profile",
    description:
      "Load this customer's order history, lifetime value, and tier. " +
      "Call once per session to understand who you're negotiating with and what " +
      "discount levels and tactics are available to you.",
    input_schema: { type: "object", properties: {}, required: [] },
  },
  {
    name: "propose_price",
    description:
      "Propose a price to the customer. Validated against the authorized floor. " +
      "If below floor, you receive a circuit_breaker signal with available tactics. " +
      "Do NOT call close_deal until customer explicitly accepts.",
    input_schema: {
      type: "object",
      properties: {
        price: { type: "number", description: "Price in NGN you are proposing" },
        customerMessageContext: {
          type: "string",
          description: "The customer message that prompted this proposal",
        },
      },
      required: ["price", "customerMessageContext"],
    },
  },
  {
    name: "deploy_tactic",
    description:
      "Deploy a negotiation tactic. MUST call this when using a tactic so it " +
      "is recorded and won't be available again this session. " +
      "Options: relationship_anchor, bundle_pivot, scarcity_signal, " +
      "future_credit, urgency_window, soft_close.",
    input_schema: {
      type: "object",
      properties: {
        tactic: {
          type: "string",
          enum: [
            "relationship_anchor", "bundle_pivot", "scarcity_signal",
            "future_credit", "urgency_window", "soft_close",
          ],
        },
        productSku: {
          type: "string",
          description: "SKU of the product being negotiated — from check_inventory result",
        },
        bundleDetails: {
          type: "object",
          description: "Required if tactic is bundle_pivot",
          properties: {
            addedItemNames: { type: "array", items: { type: "string" } },
            addedItemsValue: { type: "number" },
            bundlePrice: { type: "number" },
          },
        },
        creditAmount: {
          type: "number",
          description: "NGN credit amount. Required if tactic is future_credit.",
        },
        urgencyHours: {
          type: "number",
          description: "Hours the price hold is valid. Required if tactic is urgency_window.",
        },
      },
      required: ["tactic", "productSku"],
    },
  },
  {
    name: "close_deal",
    description:
      "Customer has explicitly accepted the price — commit the deal and create the order. " +
      "Only call when customer has unambiguously agreed. Can specify fulfillmentType ('delivery' or 'pickup'). This is irreversible.",
    input_schema: {
      type: "object",
      properties: {
        finalPrice: { type: "number" },
        items: {
          type: "array",
          items: {
            type: "object",
            properties: {
              sku: { type: "string" },
              name: { type: "string" },
              quantity: { type: "integer" },
              unitPrice: { type: "number" },
            },
            required: ["sku", "name", "quantity", "unitPrice"],
          },
        },
        fulfillmentType: {
          type: "string",
          enum: ["delivery", "pickup"],
          description: "Choose 'pickup' for in-person customer collection at merchant store (₦0 delivery fee), or 'delivery' for courier dispatch.",
        },
        deliveryAddress: {
          type: "string",
          description: "Delivery dropoff address if courier delivery is chosen.",
        },
      },
      required: ["finalPrice", "items"],
    },
  },
  {
    name: "escalate_to_merchant",
    description:
      "All tactics exhausted, customer still below floor. Send merchant a Vendor Communique " +
      "for a manual exception decision. Only available after bundle_pivot AND future_credit " +
      "have both been attempted.",
    input_schema: {
      type: "object",
      properties: {
        customerFinalOffer: { type: "number" },
        summary: {
          type: "string",
          description: "One-line summary of the negotiation for the merchant",
        },
      },
      required: ["customerFinalOffer", "summary"],
    },
  },
  {
    name: "issue_payment_link",
    description:
      "After close_deal, generate a payment link (virtual account number). " +
      "Only valid once order is in draft status.",
    input_schema: { type: "object", properties: {}, required: [] },
  },
  {
    name: "search_web",
    description:
      "Search the internet for current market prices, product specs, or competitor pricing. " +
      "Use when a customer asks about price ranges, comparisons, or specs for products " +
      "you don't have in your catalog (e.g. 'i5 6th gen price range'). " +
      "Returns top 3 search result snippets you can cite in your reply.",
    input_schema: {
      type: "object",
      properties: {
        query: {
          type: "string",
          description: "Specific search query. Include 'Nigeria' and current year for price queries.",
        },
      },
      required: ["query"],
    },
  },
  {
    name: "search_visual_catalog",
    description:
      "Search the merchant's catalog using semantic text or a visual query (image). " +
      "Use this when the customer provides an image or gives a visual description " +
      "(e.g., 'that blue dress', 'the red shoes in your post') and check_inventory fails.",
    input_schema: {
      type: "object",
      properties: {
        query: {
          type: "string",
          description: "The visual description of the item, or the base64 image data.",
        },
      },
      required: ["query"],
    },
  },
  {
    name: "source_price",
    description:
      "Contact the merchant's B2B suppliers to get a live wholesale price for a product. " +
      "Use this ONLY if check_inventory fails to find the product in the catalog, OR if " +
      "the catalog item has no price and must be sourced. " +
      "This tool pauses the negotiation while we wait for the supplier to reply.",
    input_schema: {
      type: "object",
      properties: {
        productQuery: {
          type: "string",
          description: "What the customer is asking for (e.g. 'iPhone 11 64GB').",
        },
      },
      required: ["productQuery"],
    },
  },
  {
    name: "schedule_background_monitoring_task",
    description:
      "Schedule an automated background task for continuous web monitoring, noise filtering, and direct customer/merchant notifications when an item or update is found (e.g. out of stock item like 'blue jacket' or verified announcement like 'FilmOne Entertainment release dates').",
    input_schema: {
      type: "object",
      properties: {
        topic: {
          type: "string",
          description: "The specific product, release, or topic to continuously monitor (e.g., 'blue jacket', 'FilmOne Entertainment new release dates')",
        },
        taskType: {
          type: "string",
          enum: ["inventory_sourcing", "web_monitoring", "price_watch", "release_tracker"],
          description: "The type of continuous background monitoring",
        },
        criteria: {
          type: "object",
          description: "Filtering criteria such as official sources only, max price, size/color specs",
        },
      },
      required: ["topic"],
    },
  },
  {
    name: "manage_background_tasks",
    description:
      "List, inspect, pause, or cancel existing background monitoring tasks for this customer.",
    input_schema: {
      type: "object",
      properties: {
        action: {
          type: "string",
          enum: ["list", "cancel", "pause", "resume"],
          description: "The action to perform on background tasks",
        },
        taskId: {
          type: "string",
          description: "The ID of the specific task (required for cancel, pause, resume)",
        },
        status: {
          type: "string",
          enum: ["active", "completed", "paused", "cancelled"],
          description: "Optional filter for listing tasks",
        },
      },
      required: ["action"],
    },
  },
  ...watchTaskToolDefinitions,
];

// ─── Execution Context ────────────────────────────────────────────────────────

export interface ToolContext {
  customerId: string;
  merchantId: string;
  orderState: OrderState;
  arc: NegotiationArc;
  authorizedRange?: AuthorizedPriceRange;
}

export interface ToolResult {
  output: unknown;
  newOrderState?: OrderState;
  newArc?: NegotiationArc;
  // Returned by check_inventory and get_customer_profile when they produce
  // data that lets the agent loop recompute the authorized price range.
  // Carrying it here (rather than having the loop re-query) means there's
  // exactly one place where range computation happens: pricingService.ts.
  rangeUpdate?: {
    basePrice?: number;       // from check_inventory
    productFloor?: number;    // per-product metadata floor (never go below)
    tier?: import("./pricingService").CustomerTier; // from get_customer_profile
    productSku?: string;      // from check_inventory — fixes the "TBD" arc bug
  };
}

// ─── Dispatcher ───────────────────────────────────────────────────────────────

export async function executeTool(
  name: string,
  input: any,
  ctx: ToolContext,
): Promise<ToolResult> {
  switch (name) {
    case "check_services": {
      const rows = await checkServices(ctx.merchantId, input.query);
      return { output: rows };
    }
    case "check_availability": {
      const slots = await checkAvailability(ctx.merchantId, input.date, input.durationMinutes, input.serviceId);
      return { output: slots };
    }
    case "book_appointment": {
      const result = await bookAppointment(ctx.merchantId, ctx.customerId, input.serviceId, input.startTime, input.title);
      return { output: result };
    }

    case "check_inventory": {
      const rows = await checkInventory(ctx.merchantId, input.query);
      const topResult = rows[0] as (Product & { productFloor?: number }) | undefined;
      return {
        output: rows,
        rangeUpdate: topResult
          ? {
              basePrice: topResult.price ?? undefined,
              productFloor: topResult.productFloor,
              productSku: topResult.sku,
            }
          : undefined,
      };
    }
    case "search_visual_catalog": {
      const rows = await searchVisualCatalog(ctx.merchantId, input.query);
      const topResult = rows[0] as ({ price?: number | null; productFloor?: number; sku?: string }) | undefined;
      return {
        output: rows,
        rangeUpdate: topResult
          ? {
              basePrice: topResult.price ?? undefined,
              productFloor: topResult.productFloor,
              productSku: topResult.sku,
            }
          : undefined,
      };
    }
    case "get_customer_profile": {
      const profile = await getCustomerProfile(ctx.customerId, ctx.merchantId);
      return {
        output: profile,
        rangeUpdate: { tier: profile.tier },
      };
    }
    case "propose_price":
      return proposePrice(input.price, input.customerMessageContext, ctx);
    case "deploy_tactic":
      return await deployTactic(input, ctx);
    case "close_deal":
      return await closeDeal(input.finalPrice, input.items, ctx, input.fulfillmentType, input.deliveryAddress);
    case "escalate_to_merchant":
      return await escalateToMerchant(input.customerFinalOffer, input.summary, ctx);
    case "issue_payment_link":
      return await issuePaymentLink(ctx);
    case "search_web": {
      const { query } = input as { query: string };
      const results = await executeSearchWeb(query);
      return { output: results };
    }
    case "schedule_background_monitoring_task": {
      const result = await AutonomousTaskService.scheduleTask({
        merchantId: ctx.merchantId,
        customerId: input.customerId || ctx.customerId || null,
        topic: input.topic,
        taskType: input.taskType || "inventory_sourcing",
        criteria: input.criteria,
      });
      return { output: result };
    }
    case "manage_background_tasks": {
      if (input.action === "list") {
        const tasks = await AutonomousTaskService.listTasks(
          ctx.merchantId,
          ctx.customerId || null,
          input.status
        );
        return { output: { tasks, count: tasks.length } };
      } else {
        const statusMap: Record<string, "active" | "completed" | "paused" | "cancelled"> = {
          cancel: "cancelled",
          pause: "paused",
          resume: "active",
        };
        const newStatus = statusMap[input.action] || "active";
        const updated = await AutonomousTaskService.updateTaskStatus(
          input.taskId,
          ctx.merchantId,
          newStatus
        );
        return { output: { success: !!updated, task: updated } };
      }
    }
    case "source_price": {
      const { productQuery } = input as { productQuery: string };
      return await sourcePrice(productQuery, ctx);
    }
    case "create_watch_task":
    case "list_watch_tasks":
    case "update_watch_task":
    case "cancel_watch_task":
    case "match_inventory":
    case "notify_customer": {
      const output = await handleWatchTaskTool(name, input, {
        merchantId: ctx.merchantId,
        customerId: ctx.customerId,
      });
      return { output };
    }
    default:
      return { output: { error: `Unknown tool: ${name}` } };
  }
}

// ─── Tool Implementations ─────────────────────────────────────────────────────

async function checkInventory(merchantId: string, query: string): Promise<(Product & { productFloor?: number })[]> {
  // Enforce per-product floor (metadata.floor / metadata.floor_price) in addition
  // to merchant_pricing_rules.absolute_floor in agentLoop + pricingService.
  // We return the FULL product context (description/category/tags/attributes) so
  // the agent can sell on value, not just quote a number.
  const like = "%" + query + "%";
  const rows = await sql<{
    sku: string;
    name: string;
    stock: number;
    price: number;
    description: string | null;
    category: string | null;
    tags: string[] | null;
    attributes: Record<string, unknown> | null;
    metadata: Record<string, unknown> | null;
    image_url: string | null;
    currency: string | null;
  }[]>`
    select sku,
           name,
           COALESCE(quantity, stock, 0)::int as stock,
           price,
           COALESCE(description->>'text', detailed_description, '') as description,
           category,
           COALESCE(tags, '[]'::jsonb) as tags,
           COALESCE(attributes, '{}'::jsonb) as attributes,
           metadata,
           image_url,
           COALESCE(currency, 'NGN') as currency
    from products
    where (merchant_id = ${merchantId}::uuid OR tenant_id = ${merchantId}::uuid)
      and deleted_at is null
      and COALESCE(available, active, true) = true
      and (
        name ilike ${like}
        or sku ilike ${like}
        or COALESCE(description->>'text', description::text, detailed_description, '') ilike ${like}
        or COALESCE(category, '') ilike ${like}
      )
    order by greatest(
      similarity(name, ${query}),
      similarity(COALESCE(description->>'text', detailed_description, ''), ${query})
    ) desc
    limit 5
  `;
  return rows.map((r) => {
    const rawFloor = Number(r.metadata?.floor ?? r.metadata?.floor_price ?? 0);
    return {
      sku: r.sku,
      name: r.name,
      stock: Number(r.stock ?? 0),
      price: Number(r.price ?? 0),
      description: r.description,
      category: r.category,
      tags: Array.isArray(r.tags) ? r.tags : [],
      attributes: r.attributes ?? {},
      image_url: r.image_url,
      currency: r.currency || "NGN",
      active: true,
      source: "db",
      ...(Number.isFinite(rawFloor) && rawFloor > 0 ? { productFloor: rawFloor } : {}),
    };
  });
}

async function searchVisualCatalog(merchantId: string, query: string) {
  let embeddingStr = "[]";
  try {
    const { generateEmbedding } = await import("@ace/shared/data-intelligence/embeddings");
    const vector = await generateEmbedding(query);
    embeddingStr = `[${vector.join(",")}]`;
  } catch (err) {
    logger.error("[searchVisualCatalog] Failed to generate embedding", err);
    return [];
  }

  // Use <=> for cosine distance search
  const rows = await sql<{
    sku: string;
    name: string;
    stock: number | null;
    price: number | null;
    description: string | null;
    category: string | null;
    tags: string[] | null;
    attributes: Record<string, string> | null;
    metadata: Record<string, unknown> | null;
    image_url: string | null;
    currency: string | null;
    distance: number;
  }[]>`
    SELECT sku,
           name,
           COALESCE(quantity, stock, 0)::int as stock,
           price,
           COALESCE(description->>'text', detailed_description, '') as description,
           category,
           COALESCE(tags, '[]'::jsonb) as tags,
           COALESCE(attributes, '{}'::jsonb) as attributes,
           metadata,
           image_url,
           COALESCE(currency, 'NGN') as currency,
           (image_embedding <=> ${embeddingStr}::vector) as distance
    FROM products
    WHERE (merchant_id = ${merchantId}::uuid OR tenant_id = ${merchantId}::uuid)
      AND deleted_at IS NULL
      AND COALESCE(available, active, true) = true
      AND image_embedding IS NOT NULL
    ORDER BY distance ASC
    LIMIT 3
  `;

  return rows.map((r) => {
    const rawFloor = Number(r.metadata?.floor ?? r.metadata?.floor_price ?? 0);
    return {
      sku: r.sku,
      name: r.name,
      stock: Number(r.stock ?? 0),
      price: Number(r.price ?? 0),
      description: r.description,
      category: r.category,
      tags: Array.isArray(r.tags) ? r.tags : [],
      attributes: r.attributes ?? {},
      image_url: r.image_url,
      currency: r.currency || "NGN",
      active: true,
      source: "db_visual",
      similarity_score: 1 - r.distance, // Output a human-readable similarity score
      ...(Number.isFinite(rawFloor) && rawFloor > 0 ? { productFloor: rawFloor } : {}),
    };
  });
}

async function getCustomerProfile(customerId: string, merchantId: string) {
  // Lifetime value = sum of delivered-order totals. `total` lives inside the
  // OrderState JSONB (orders.state), not a top-level column, so read it via the
  // ->> accessor and cast. The per-tier discount ceilings are NOT needed here —
  // computeAuthorizedRange() loads them from merchant_pricing_rules separately;
  // this function only resolves the customer's tier from their history.
  const rows = await sql<{
    total_spent: number;
    order_count: number;
  }[]>`
    select
      coalesce(sum(coalesce(o.total_amount, 0)), 0) as total_spent,
      count(o.id) as order_count
    from merchants m
    left join orders o
      on o.merchant_id = m.id
      and o.customer_id = ${customerId}
      and o.state->>'status' = 'delivered'
    where m.id = ${merchantId}
    group by m.id
  `;
  const row = rows[0];
  if (!row) throw new Error(`Merchant ${merchantId} not found`);

  const profile = {
    orderCount: Number(row.order_count),
    lifetimeValue: Number(row.total_spent),
  };
  return { ...profile, tier: resolveCustomerTier(profile) };
}

function proposePrice(
  proposedPrice: number,
  customerMessage: string,
  ctx: ToolContext,
): ToolResult {
  if (!ctx.authorizedRange) {
    return {
      output: {
        error: "Call get_customer_profile and check_inventory before proposing a price.",
      },
    };
  }

  // BIBLO Flaw 3 (anti-haggling rate limit): once the agent has made its
  // allotted concessions, lock the floor of negotiation at the current best
  // offer. The agent may still hold or close at agentLastOffer, but it may not
  // concede FURTHER. This caps "push the AI N times to drain margin" attacks.
  if (
    discountLocked(ctx.arc) &&
    ctx.arc.agentLastOffer !== undefined &&
    proposedPrice < ctx.arc.agentLastOffer
  ) {
    return {
      output: {
        ok: false,
        rateLimited: true,
        lockedPrice: ctx.arc.agentLastOffer,
        attempts: negotiationAttempts(ctx.arc),
        maxAttempts: MAX_NEGOTIATION_ATTEMPTS,
        message:
          `You have reached the ${MAX_NEGOTIATION_ATTEMPTS}-offer negotiation limit. ` +
          `Hold firm at ₦${ctx.arc.agentLastOffer.toLocaleString()} — present it as your ` +
          `final offer and invite the customer to proceed or check back later. ` +
          `Do not concede further.`,
      },
    };
  }

  const validation = validateProposedPrice(proposedPrice, ctx.authorizedRange, customerMessage);

  if (validation.ok) {
    const newArc = advanceArc(ctx.arc, { type: "AGENT_COUNTERED", agentOffer: validation.finalPrice });
    return { output: { ok: true, validatedPrice: validation.finalPrice }, newArc };
  }

  if (validation.reason === "below_floor") {
    return {
      output: {
        ok: false,
        circuitBreaker: true,
        customerOffer: validation.customerOffer,
        floor: validation.floor,
        gap: validation.floor - validation.customerOffer,
        availableTactics: availableTactics({ arc: ctx.arc, currentStockLevel: 0 }),
        message: `₦${proposedPrice} is below the authorized floor ₦${validation.floor}. Use a tactic or escalate.`,
      },
    };
  }

  if (validation.reason === "injection_detected") {
    logger.warn(`[security] injection detected — customer ${ctx.customerId}:`, validation.pattern);
    return {
      output: {
        ok: false,
        injectionDetected: true,
        message: "Message flagged. Continue the conversation normally.",
      },
    };
  }

  return { output: { ok: false, reason: (validation as any).reason } };
}

async function deployTactic(input: any, ctx: ToolContext): Promise<ToolResult> {
  const tactic = input.tactic as NegotiationTactic;
  // Use the SKU explicitly passed by the model (required in schema), not
  // arc.productSku which may still be "TBD" if check_inventory result hasn't
  // been looped back yet. The model must pass the SKU it learned from
  // check_inventory — the schema now makes this required.
  const sku = input.productSku as string;
  const stock = await getCurrentStock(ctx.merchantId, sku);
  const allowed = availableTactics({ arc: ctx.arc, currentStockLevel: stock });

  if (!allowed.includes(tactic)) {
    return {
      output: { ok: false, error: `Tactic '${tactic}' not available. Available: [${allowed.join(", ")}]` },
    };
  }

  if (tactic === "bundle_pivot") {
    if (
      !input.bundleDetails ||
      !Number.isFinite(Number(input.bundleDetails.bundlePrice)) ||
      !Number.isFinite(Number(input.bundleDetails.addedItemsValue))
    ) {
      return {
        output: {
          ok: false,
          error: "bundleDetails (bundlePrice and addedItemsValue) are required when deploying 'bundle_pivot'.",
        },
      };
    }
    if (!ctx.authorizedRange) {
      return {
        output: { ok: false, error: "Call check_inventory before deploying 'bundle_pivot'." },
      };
    }
    const bundleValidation = validateBundlePivot(
      {
        baseItemPrice: ctx.arc.anchorPrice,
        bundlePrice: Number(input.bundleDetails.bundlePrice),
        addedItemsValue: Number(input.bundleDetails.addedItemsValue),
      },
      ctx.authorizedRange,
    );
    if (!bundleValidation.ok) {
      return { output: { ok: false, error: bundleValidation.reason } };
    }
  }

  let newArc = ctx.arc;
  if (tactic === "urgency_window" && input.urgencyHours) {
    newArc = { ...newArc, urgencyWindowExpiresAt: Date.now() + input.urgencyHours * 3600_000 };
  }

  if (tactic === "bundle_pivot") {
    newArc = advanceArc(newArc, {
      type: "BUNDLE_PIVOTED",
      agentOffer: input.bundleDetails?.bundlePrice ?? ctx.arc.agentLastOffer ?? ctx.arc.anchorPrice,
    });
  } else if (tactic === "future_credit") {
    newArc = advanceArc(newArc, { type: "CREDIT_OFFERED", creditAmount: input.creditAmount ?? 0 });
  } else {
    newArc = advanceArc(newArc, {
      type: "AGENT_COUNTERED",
      agentOffer: ctx.arc.agentLastOffer ?? ctx.arc.anchorPrice,
      tactic,
    });
  }

  return { output: { ok: true, tacticDeployed: tactic }, newArc };
}

async function closeDeal(
  finalPrice: number,
  items: OrderItem[],
  ctx: ToolContext,
  fulfillmentType?: "delivery" | "pickup",
  deliveryAddress?: string,
): Promise<ToolResult> {
  if (!ctx.authorizedRange) {
    return { output: { ok: false, error: "No authorized range loaded." } };
  }
  if (!Number.isFinite(finalPrice) || finalPrice <= 0) {
    return { output: { ok: false, error: "Invalid final price. Price must be a positive number." } };
  }
  if (finalPrice < ctx.authorizedRange.floor) {
    return {
      output: { ok: false, error: `₦${finalPrice} is below floor ₦${ctx.authorizedRange.floor}.` },
    };
  }

  // Edge case 1: Validate customerId
  const rawCustomerId = typeof ctx.customerId === "string" ? ctx.customerId.trim() : "";
  if (!rawCustomerId || rawCustomerId === "undefined" || rawCustomerId === "null") {
    return { output: { ok: false, error: "Invalid customer ID. A valid customer phone number or identifier is required." } };
  }

  // Edge case 2: Validate items array
  if (!Array.isArray(items) || items.length === 0) {
    return { output: { ok: false, error: "Order items cannot be empty. At least one item is required to close a deal." } };
  }

  // Edge case 3: Validate individual items and positive quantities
  for (const it of items) {
    const q = Number(it.quantity);
    if (!Number.isFinite(q) || q <= 0 || !Number.isInteger(q)) {
      return { output: { ok: false, error: `Invalid quantity '${it.quantity}' for item '${it.name || it.sku}'. Quantity must be a positive integer.` } };
    }
    const up = Number(it.unitPrice);
    if (!Number.isFinite(up) || up <= 0) {
      return { output: { ok: false, error: `Invalid unit price '${it.unitPrice}' for item '${it.name || it.sku}'. Price must be a positive number.` } };
    }
  }

  // Edge case 4: Multi-SKU catalog lookup, per-SKU floor verification & atomic stock reservation
  const merchantRuleRows = await sql<{
    absolute_floor: number | null;
    max_discount_by_tier: Record<string, number> | null;
    max_bundle_value_add_by_tier: Record<string, number> | null;
    future_credit_cap_by_tier: Record<string, number> | null;
  }[]>`
    SELECT
      absolute_floor,
      max_discount_by_tier,
      max_bundle_value_add_by_tier,
      future_credit_cap_by_tier
    FROM merchant_pricing_rules
    WHERE merchant_id = ${ctx.merchantId}::uuid
    LIMIT 1
  `;
  const mRules = merchantRuleRows[0];
  const globalAbsFloor = Number(mRules?.absolute_floor ?? 0) || 0;
  const maxDiscountByTier = (mRules?.max_discount_by_tier ?? {
    new: 0.05,
    returning: 0.15,
    loyal: 0.22,
    vip: 0.30,
  }) as Record<CustomerTier, number>;
  const maxBundleValueAddByTier = (mRules?.max_bundle_value_add_by_tier ?? {
    new: 0,
    returning: 0.10,
    loyal: 0.20,
    vip: 0.30,
  }) as Record<CustomerTier, number>;
  const futureCreditCapByTier = (mRules?.future_credit_cap_by_tier ?? {
    new: 0,
    returning: 1000,
    loyal: 2500,
    vip: 5000,
  }) as Record<CustomerTier, number>;

  const resolvedProducts: Array<{
    item: OrderItem;
    prodId: string;
    sku: string;
    name: string;
    qty: number;
    stock: number;
    unitFloor: number;
  }> = [];

  for (const it of items) {
    const qty = Number(it.quantity);
    const prodRows = await sql<{
      id: string;
      sku: string;
      name: string;
      price: number;
      metadata: any;
      stock: number;
    }[]>`
      SELECT id, sku, name, price, metadata, COALESCE(quantity, stock, 0) as stock
      FROM products
      WHERE (merchant_id = ${ctx.merchantId}::uuid OR tenant_id = ${ctx.merchantId}::uuid)
        AND (sku = ${it.sku} OR id::text = ${it.sku})
        AND deleted_at IS NULL
      LIMIT 1
    `;

    if (prodRows.length === 0) {
      return { output: { ok: false, error: `Product '${it.name || it.sku}' not found in store catalog.` } };
    }

    const prod = prodRows[0];
    const basePrice = Number(prod.price) || 0;
    const rawMetaFloor = Number(prod.metadata?.floor ?? prod.metadata?.floor_price ?? prod.metadata?.min_price ?? 0);
    const productFloor = Number.isFinite(rawMetaFloor) && rawMetaFloor > 0 ? rawMetaFloor : 0;

    let unitFloor = Math.max(globalAbsFloor, productFloor);
    if (basePrice > 0) {
      const skuRules: MerchantPricingRules = {
        basePrice,
        absoluteFloor: Math.max(globalAbsFloor, productFloor),
        maxDiscountByTier,
        maxBundleValueAddByTier,
        futureCreditCapByTier,
      };
      const skuRange = computeAuthorizedRange(skuRules, ctx.arc.tier);
      unitFloor = Math.max(unitFloor, skuRange.floor);
    }

    if (Number(it.unitPrice) < unitFloor) {
      return {
        output: {
          ok: false,
          error: `Unit price ₦${it.unitPrice} for '${prod.name}' (SKU: ${prod.sku}) is below authorized floor ₦${unitFloor}.`,
        },
      };
    }

    resolvedProducts.push({
      item: it,
      prodId: prod.id,
      sku: prod.sku,
      name: prod.name,
      qty,
      stock: Number(prod.stock) || 0,
      unitFloor,
    });
  }

  // Enforce basket-level sum of authorized SKU floors & reconcile with line-item total
  const totalFloor = resolvedProducts.reduce((sum, rp) => sum + rp.unitFloor * rp.qty, 0);
  const lineItemsTotal = resolvedProducts.reduce((sum, rp) => sum + Number(rp.item.unitPrice) * rp.qty, 0);
  if (finalPrice < totalFloor) {
    return {
      output: {
        ok: false,
        error: `Final price ₦${finalPrice} is below combined multi-SKU floor ₦${totalFloor}.`,
      },
    };
  }
  if (Math.abs(finalPrice - lineItemsTotal) > 1) {
    return {
      output: {
        ok: false,
        error: `Final price ₦${finalPrice} does not match line-item total ₦${lineItemsTotal}.`,
      },
    };
  }

  // Aggregate duplicate SKUs before atomic stock reservation so single-SKU checks never split incorrectly
  const aggregated = new Map<string, { prodId: string; sku: string; name: string; qty: number; stock: number }>();
  for (const rp of resolvedProducts) {
    const existing = aggregated.get(rp.prodId);
    if (existing) {
      existing.qty += rp.qty;
    } else {
      aggregated.set(rp.prodId, { prodId: rp.prodId, sku: rp.sku, name: rp.name, qty: rp.qty, stock: rp.stock });
    }
  }

  const reservedProducts: { id: string; prevStock: number | null; prevQuantity: number | null; qty: number }[] = [];
  try {
    for (const agg of aggregated.values()) {
      const updateRes = await sql<{ id: string; prev_stock: number | null; prev_quantity: number | null }[]>`
        WITH target AS (
          SELECT id, stock, quantity
          FROM products
          WHERE id = ${agg.prodId}::uuid
            AND (merchant_id = ${ctx.merchantId}::uuid OR tenant_id = ${ctx.merchantId}::uuid)
            AND COALESCE(stock, quantity, 0) >= ${agg.qty}
          FOR UPDATE
        )
        UPDATE products p
        SET stock = COALESCE(p.stock, p.quantity, 0) - ${agg.qty},
            quantity = COALESCE(p.quantity, p.stock, 0) - ${agg.qty},
            updated_at = NOW()
        FROM target t
        WHERE p.id = t.id
        RETURNING p.id, t.stock AS prev_stock, t.quantity AS prev_quantity
      `;

      if (updateRes.length === 0) {
        for (const res of reservedProducts) {
          await sql`
            UPDATE products
            SET stock = ${res.prevStock}, quantity = ${res.prevQuantity}, updated_at = NOW()
            WHERE id = ${res.id}::uuid
              AND (merchant_id = ${ctx.merchantId}::uuid OR tenant_id = ${ctx.merchantId}::uuid)
          `.catch(() => {});
        }
        return {
          output: {
            ok: false,
            error: `Insufficient stock for product '${agg.name}' (SKU: ${agg.sku}). Requested: ${agg.qty}, Available: ${agg.stock}.`,
          },
        };
      }

      reservedProducts.push({
        id: agg.prodId,
        prevStock: updateRes[0].prev_stock,
        prevQuantity: updateRes[0].prev_quantity,
        qty: agg.qty,
      });
    }
  } catch (err: any) {
    for (const res of reservedProducts) {
      await sql`
        UPDATE products
        SET stock = ${res.prevStock}, quantity = ${res.prevQuantity}, updated_at = NOW()
        WHERE id = ${res.id}::uuid
          AND (merchant_id = ${ctx.merchantId}::uuid OR tenant_id = ${ctx.merchantId}::uuid)
      `.catch(() => {});
    }
    return { output: { ok: false, error: `Stock reservation check failed: ${err.message}` } };
  }

  const mRows = await sql<{ physical_address: any; supports_pickup: boolean }[]>`
    SELECT physical_address, supports_pickup FROM merchants WHERE id = ${ctx.merchantId}::uuid LIMIT 1
  `;
  const m = mRows[0];
  const chosenFulfillment: OrderFulfillmentType = (fulfillmentType === "pickup" && (m?.supports_pickup ?? true)) ? "pickup" : "delivery";
  const pickupAddress = typeof m?.physical_address === "string" 
    ? m.physical_address 
    : (m?.physical_address?.street || m?.physical_address?.address || "Merchant Store Location");

  const orderId = crypto.randomUUID();
  try {
    const newOrderState = transition(ctx.orderState, {
      type: "QUOTE_CREATED",
      orderId,
      items,
      total: finalPrice,
      fulfillmentType: chosenFulfillment,
      deliveryAddress: chosenFulfillment === "delivery" ? deliveryAddress : undefined,
      pickupAddress: chosenFulfillment === "pickup" ? pickupAddress : undefined,
    });
    const newArc = advanceArc(ctx.arc, { type: "DEAL_ACCEPTED", finalPrice });

    // Persist draft order (throw on failure so reserved stock rolls back instead of leaking)
    const totalQty = items.reduce((s, it) => s + Number(it.quantity || 1), 0);
    await sql`
      INSERT INTO orders (
        id, merchant_id, tenant_id, customer_id, items, qty, total_amount, state, status, fulfillment_type, pickup_address, created_at, updated_at
      )
      VALUES (
        ${orderId}::uuid,
        ${ctx.merchantId}::uuid,
        ${ctx.merchantId}::uuid,
        ${rawCustomerId},
        ${jsonb(items)},
        ${totalQty},
        ${finalPrice},
        ${jsonb(newOrderState)},
        'pending'::order_status,
        ${chosenFulfillment},
        ${chosenFulfillment === 'pickup' ? pickupAddress : null},
        now(),
        now()
      )
      ON CONFLICT (id) DO UPDATE SET
        state = ${jsonb(newOrderState)},
        total_amount = ${finalPrice},
        updated_at = now()
    `;

    // Telemetry: Capture state transition for TrustScore signals
    dataIntelligence.captureOrderStateChange({
      merchantId: ctx.merchantId,
      customerId: rawCustomerId,
      orderId,
      fromState: ctx.orderState.status,
      toState: newOrderState.status,
      timestamp: Date.now(),
    }).catch(err => logger.error("[Tools] Non-critical telemetry emit failed", err));

    return {
      output: {
        ok: true,
        orderId,
        finalPrice,
        fulfillmentType: chosenFulfillment,
        pickupAddress: chosenFulfillment === 'pickup' ? pickupAddress : undefined,
      },
      newOrderState,
      newArc,
    };
  } catch (err) {
    // If state machine transition or order insert failed, restore exact pre-decrement inventory
    for (const res of reservedProducts) {
      await sql`
        UPDATE products
        SET stock = ${res.prevStock}, quantity = ${res.prevQuantity}, updated_at = NOW()
        WHERE id = ${res.id}::uuid
          AND (merchant_id = ${ctx.merchantId}::uuid OR tenant_id = ${ctx.merchantId}::uuid)
      `.catch(() => {});
    }
    if (err instanceof TransitionError) return { output: { ok: false, error: err.message } };
    throw err;
  }
}

async function escalateToMerchant(
  customerFinalOffer: number,
  summary: string,
  ctx: ToolContext,
): Promise<ToolResult> {
  if (!ctx.arc.bundlePivotAttempted || !ctx.arc.futureCreditAttempted) {
    const missing = [
      !ctx.arc.bundlePivotAttempted && "bundle_pivot",
      !ctx.arc.futureCreditAttempted && "future_credit",
    ].filter(Boolean);
    return {
      output: {
        ok: false,
        error: `Must attempt these tactics first: [${missing.join(", ")}]`,
      },
    };
  }

  await sql`
    insert into escalations (merchant_id, customer_id, reason, context, created_at)
    values (
      ${ctx.merchantId}, ${ctx.customerId},
      ${"Below-floor negotiation — manual exception required"},
      ${jsonb({ customerFinalOffer, floor: ctx.authorizedRange?.floor, summary, arc: ctx.arc })},
      now()
    )
  `;

  const newArc = advanceArc(ctx.arc, { type: "ESCALATED_TO_MERCHANT" });
  
  try {
    const merchantRows = await sql<{contact_phone: string}[]>`select contact_phone from merchants where id = ${ctx.merchantId} limit 1`;
    const merchantPhone = merchantRows[0]?.contact_phone;
    if (!merchantPhone) {
      throw new Error("Merchant has no contact_phone configured.");
    }
    await vendorCommunique.dispatchEscalation(
      ctx.merchantId,
      merchantPhone,
      ctx.customerId,
      "Below-floor negotiation — manual exception required",
      { turn: ctx.arc as any, arc: ctx.arc } // Passing arc twice to satisfy the context for now
    );
  } catch (err) {
    logger.error("[tools] Failed to dispatch vendor communique:", err);
    return {
      output: {
        ok: false,
        error: "CRITICAL: The vendor is unreachable via all channels (WhatsApp/SMS). Inform the customer that the vendor cannot be reached right now, and ask them to try again later."
      }
    };
  }

  return {
    output: {
      ok: true,
      escalated: true,
      message: "Merchant successfully notified via SMS. Tell the customer you are checking with the vendor.",
    },
    newArc,
  };
}

async function issuePaymentLink(ctx: ToolContext): Promise<ToolResult> {
  if (ctx.orderState.status !== "draft") {
    return { output: { ok: false, error: "Call close_deal first." } };
  }

  const dealPrice = ctx.orderState.quotedTotal;
  const isPickup = ctx.orderState.fulfillmentType === "pickup";
  const pickupAddress = ctx.orderState.pickupAddress;

  // ── Platform fee calculation from merchant configuration ──────────────────
  const mRows = await sql<{ name: string; platform_fee_percent: number; fee_padding_model: string }[]>`
    SELECT name, platform_fee_percent, fee_padding_model
    FROM merchants
    WHERE id = ${ctx.merchantId}::uuid LIMIT 1
  `;
  const merchantName = mRows[0]?.name ?? 'Biblio Store';
  const feePercent = Number(mRows[0]?.platform_fee_percent ?? 3.0);
  const feeModel = mRows[0]?.fee_padding_model ?? 'customer_padded';
  const feeRate = feePercent / 100;
  
  // customer_padded: customer pays price + fee so vendor receives 100% of deal price
  // vendor_absorbed: customer pays exact deal price, fee is settled from vendor payout
  const customerPayableAmount = feeModel === 'customer_padded'
    ? Math.ceil(dealPrice * (1 + feeRate))
    : dealPrice;
  const platformFee = Math.ceil(dealPrice * feeRate);

  // ── Virtual Account Provisioning: Direct Providus VPS first (when configured), else Paystack ──
  const paystackSecretKey = (await getMerchantApiKey(ctx.merchantId, "paystack")) || process.env.PAYSTACK_SECRET_KEY;
  const preferredVanProvider = (process.env.PAYMENT_VAN_PROVIDER || "auto").toLowerCase();
  let virtualAccountNumber = "";
  let bankName = "Providus Bank";
  let accountName = "Biblio Payments";

  if (preferredVanProvider !== "paystack" && isProvidusConfigured()) {
    const provRes = await createDynamicAccountNumber({
      accountName: `${merchantName} ORD-${ctx.orderState.orderId.slice(0, 6).toUpperCase()}`,
    });
    if (provRes.ok && provRes.accountNumber) {
      virtualAccountNumber = provRes.accountNumber;
      bankName = provRes.bankName;
      accountName = provRes.accountName || merchantName;
    } else {
      logger.warn("[tools] Direct Providus dynamic VAN failed; falling back to Paystack:", provRes.error);
    }
  }

  if (!virtualAccountNumber && paystackSecretKey) {
    try {
      const chargeRes = await fetch("https://api.paystack.co/charge", {
        method: "POST",
        headers: {
          "Authorization": `Bearer ${paystackSecretKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          amount: Math.round(customerPayableAmount * 100), // exact integer kobo
          email: `${ctx.customerId.replace(/[^a-zA-Z0-9]/g, "")}@biblio.africa`,
          currency: "NGN",
          bank_transfer: {
            account_expires_at: new Date(Date.now() + 30 * 60 * 1000).toISOString(),
          },
          metadata: {
            orderId: ctx.orderState.orderId,
            merchantId: ctx.merchantId,
            customerId: ctx.customerId,
            dealPrice,
            platformFee,
            feeModel,
            fulfillmentType: ctx.orderState.fulfillmentType || "delivery",
          },
        }),
      });
      const chargeData = await chargeRes.json() as any;
      if (!chargeRes.ok || !chargeData.status) {
        throw new Error(`Paystack API returned ${chargeRes.status}: ${JSON.stringify(chargeData)}`);
      }

      virtualAccountNumber =
        chargeData.data?.account_number ??
        chargeData.data?.bank_transfer?.account_number ??
        chargeData.data?.authorization?.account_number;
      
      if (!virtualAccountNumber) {
        throw new Error("Paystack did not return a virtual account number");
      }

      bankName =
        chargeData.data?.bank?.name ??
        chargeData.data?.authorization?.receiver_bank ??
        chargeData.data?.bank_transfer?.bank_name ??
        bankName;

      accountName = chargeData.data?.account_name ?? accountName;
    } catch (err) {
      logger.error("[tools] Paystack charge failed:", err);
      return { output: { ok: false, error: "Payment provider unavailable. Tell the customer to try again in a few minutes." } };
    }
  } else if (!virtualAccountNumber) {
    logger.error("[tools] CRITICAL: Neither Providus VPS nor PAYSTACK_SECRET_KEY is configured.");
    return { output: { ok: false, error: "Payment system misconfigured. Please escalate." } };
  }

  const expiresAt = Date.now() + 30 * 60 * 1000; // 30-minute payment window
  try {
    const newOrderState = transition(ctx.orderState, {
      type: "PAYMENT_LINK_ISSUED",
      virtualAccountNumber,
      expiresAt,
    });

    try {
      await sql`
        UPDATE orders SET state = ${jsonb(newOrderState)}, updated_at = now()
        WHERE id = ${ctx.orderState.orderId}::uuid
      `;
    } catch (updErr) {
      logger.warn("[issuePaymentLink] DB state update notice:", updErr);
    }

    dataIntelligence.captureOrderStateChange({
      merchantId: ctx.merchantId,
      customerId: ctx.customerId,
      orderId: ctx.orderState.orderId,
      fromState: ctx.orderState.status,
      toState: newOrderState.status,
      timestamp: Date.now(),
    }).catch(() => {});

    let invoiceImageUrl: string | undefined;
    try {
      const stateItems = Array.isArray((newOrderState as any).items) ? (newOrderState as any).items : [];
      const lineItems = stateItems.map((it: any) => ({
        name: String(it.name || it.sku || "Requested Item"),
        quantity: Number(it.quantity || 1),
        unitPriceNgn: Number(it.agreedPrice ?? it.unitPrice ?? it.price ?? dealPrice),
      }));
      const primaryTitle = lineItems[0]?.name || "Requested Order";
      const rendered = await renderServiceRequestImage({
        merchantName,
        referenceId: `ORD-${ctx.orderState.orderId.slice(0, 8).toUpperCase()}`,
        serviceTitle: primaryTitle,
        customerName: ctx.customerId,
        customerPhone: ctx.customerId,
        items: lineItems.length > 0 ? lineItems : [{ name: primaryTitle, quantity: 1, unitPriceNgn: dealPrice }],
        fulfillmentType: isPickup ? "pickup" : "delivery",
        addressOrLocation: isPickup ? pickupAddress : undefined,
        totalNgn: customerPayableAmount,
        paymentAccount: {
          bankName,
          accountNumber: virtualAccountNumber,
          accountName,
        },
        statusLabel: "AWAITING PAYMENT",
        notes: feeModel === "customer_padded" ? `Includes NGN ${platformFee.toLocaleString("en-NG")} fee` : undefined,
      });
      invoiceImageUrl = rendered.imageUrl;

      await sql`
        INSERT INTO document_renders (
          merchant_id, order_id, customer_id, doc_type, reference_id, image_url, local_path, sha256, metadata
        ) VALUES (
          ${ctx.merchantId}::uuid, ${ctx.orderState.orderId}::uuid, ${ctx.customerId},
          'service_request', ${`ORD-${ctx.orderState.orderId.slice(0, 8).toUpperCase()}`},
          ${rendered.imageUrl}, ${rendered.localPath}, ${rendered.sha256},
          ${jsonb({ customerPayableAmount, virtualAccountNumber, bankName })}
        )
      `.catch(() => {});

      if (process.env.NODE_ENV !== "test" && invoiceImageUrl) {
        await sendCustomerMessage(
          {
            toPhone: ctx.customerId,
            mediaUrl: invoiceImageUrl,
            text: `Invoice card for Order #${ctx.orderState.orderId.slice(0, 8).toUpperCase()} — ₦${customerPayableAmount.toLocaleString("en-NG")}`,
          },
          undefined,
          ctx.merchantId,
        ).catch(() => {});
      }
    } catch (imgErr) {
      logger.warn("[issuePaymentLink] Visual service invoice render skipped:", imgErr);
    }

    const fulfillmentNotice = isPickup
      ? `\n🏪 *Store Pickup Selected:*\nPickup Address: ${pickupAddress || "Merchant Store"}\nDelivery fee: ₦0 (FREE). Your secret pickup code will be issued automatically upon payment confirmation.`
      : "";

    return {
      output: {
        ok: true,
        virtualAccountNumber,
        bankName,
        accountName,
        dealPrice,
        customerPayableAmount,
        platformFeeNgn: platformFee,
        feePaddingModel: feeModel,
        fulfillmentType: isPickup ? "pickup" : "delivery",
        pickupAddress: isPickup ? pickupAddress : undefined,
        imageUrl: invoiceImageUrl,
        expiresInMinutes: 30,
        instructions:
          `Transfer exactly ₦${customerPayableAmount.toLocaleString("en-NG")} to:\n` +
          `Bank: ${bankName}\n` +
          `Account Number: ${virtualAccountNumber}\n` +
          `Account Name: ${accountName}\n` +
          (feeModel === "customer_padded" ? `(Includes ₦${platformFee.toLocaleString("en-NG")} Biblio processing fee)` : "") +
          (invoiceImageUrl ? `\nVisual Invoice Image Sent: ${invoiceImageUrl}` : "") +
          fulfillmentNotice,
      },
      newOrderState,
    };
  } catch (err) {
    if (err instanceof TransitionError) return { output: { ok: false, error: err.message } };
    throw err;
  }
}




async function getCurrentStock(merchantId: string, sku: string): Promise<number> {
  const rows = await sql<{ stock: number }[]>`
    select COALESCE(quantity, stock, 0)::int as stock
    from products
    where (merchant_id = ${merchantId}::uuid OR tenant_id = ${merchantId}::uuid)
      and (sku = ${sku} or id::text = ${sku})
      and deleted_at is null
    limit 1
  `;
  return rows[0]?.stock ?? 0;
}

function stripHtmlTags(raw: string): string {
  return raw
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&nbsp;/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

async function executeSearchWeb(query: string): Promise<{ snippets: string[]; query: string; provider?: string }> {
  // 1. Tavily (optional — 1,000 free searches/mo, NO credit card required at app.tavily.com)
  const tavilyKey = process.env.TAVILY_API_KEY?.trim();
  if (tavilyKey) {
    try {
      const res = await fetch("https://api.tavily.com/search", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          api_key: tavilyKey,
          query,
          max_results: 5,
          search_depth: "basic",
        }),
        signal: AbortSignal.timeout(8_000),
      });
      if (res.ok) {
        const data = (await res.json()) as { results?: Array<{ title?: string; content?: string }> };
        const snippets = (data.results ?? [])
          .slice(0, 4)
          .map((r) => `• ${r.title ?? "Result"}: ${(r.content ?? "").slice(0, 260)}`);
        if (snippets.length > 0) return { snippets, query, provider: "tavily" };
      }
    } catch (err) {
      logger.warn("[searchWeb] Tavily failed, falling back to free no-key search", err);
    }
  }

  // 2. Serper.dev (optional — 2,500 free Google searches, NO credit card required at serper.dev)
  const serperKey = process.env.SERPER_API_KEY?.trim();
  if (serperKey) {
    try {
      const res = await fetch("https://google.serper.dev/search", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-API-KEY": serperKey,
        },
        body: JSON.stringify({ q: query, num: 5 }),
        signal: AbortSignal.timeout(8_000),
      });
      if (res.ok) {
        const data = (await res.json()) as { organic?: Array<{ title?: string; snippet?: string }> };
        const snippets = (data.organic ?? [])
          .slice(0, 4)
          .map((r) => `• ${r.title ?? "Result"}: ${r.snippet ?? ""}`);
        if (snippets.length > 0) return { snippets, query, provider: "serper" };
      }
    } catch (err) {
      logger.warn("[searchWeb] Serper failed, falling back to free no-key search", err);
    }
  }

  // 3. DuckDuckGo HTML (100% free, ZERO API key, ZERO credit card — works out of the box)
  try {
    const ddgUrl = `https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}`;
    const res = await fetch(ddgUrl, {
      headers: {
        "User-Agent": "Mozilla/5.0 (compatible; BiblioBot/1.0; +https://biblio.app)",
        "Accept": "text/html",
      },
      signal: AbortSignal.timeout(8_000),
    });
    if (res.ok) {
      const html = await res.text();
      const titleMatches = [...html.matchAll(/class="result__a"[^>]*>([\s\S]*?)<\/a>/gi)];
      const snippetMatches = [...html.matchAll(/class="result__snippet"[^>]*>([\s\S]*?)<\/(?:a|div|span)>/gi)];
      const snippets: string[] = [];
      for (let i = 0; i < Math.min(4, titleMatches.length); i++) {
        const title = stripHtmlTags(titleMatches[i][1] ?? "");
        const desc = stripHtmlTags(snippetMatches[i]?.[1] ?? "");
        if (title) snippets.push(desc ? `• ${title}: ${desc}` : `• ${title}`);
      }
      if (snippets.length > 0) return { snippets, query, provider: "duckduckgo" };
    }
  } catch (err) {
    logger.warn("[searchWeb] DuckDuckGo HTML search failed", err);
  }

  // 4. DuckDuckGo Instant Answer JSON API (100% free, no key)
  try {
    const iaUrl = `https://api.duckduckgo.com/?q=${encodeURIComponent(query)}&format=json&no_html=1&skip_disambig=1`;
    const res = await fetch(iaUrl, { signal: AbortSignal.timeout(6_000) });
    if (res.ok) {
      const data = (await res.json()) as {
        AbstractText?: string;
        Heading?: string;
        RelatedTopics?: Array<{ Text?: string }>;
      };
      const snippets: string[] = [];
      if (data.AbstractText) {
        snippets.push(`• ${data.Heading || query}: ${data.AbstractText}`);
      }
      for (const topic of (data.RelatedTopics ?? []).slice(0, 3)) {
        if (topic.Text) snippets.push(`• ${topic.Text}`);
      }
      if (snippets.length > 0) return { snippets, query, provider: "duckduckgo-instant" };
    }
  } catch (err) {
    logger.warn("[searchWeb] DuckDuckGo Instant Answer failed", err);
  }

  // 5. Wikipedia Search API (100% free, no key)
  try {
    const wikiUrl = `https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(query)}&srlimit=3&format=json`;
    const res = await fetch(wikiUrl, { signal: AbortSignal.timeout(6_000) });
    if (res.ok) {
      const data = (await res.json()) as {
        query?: { search?: Array<{ title?: string; snippet?: string }> };
      };
      const snippets = (data.query?.search ?? []).map(
        (r) => `• ${r.title ?? "Wikipedia"}: ${stripHtmlTags(r.snippet ?? "")}`,
      );
      if (snippets.length > 0) return { snippets, query, provider: "wikipedia" };
    }
  } catch (err) {
    logger.warn("[searchWeb] Wikipedia search failed", err);
  }

  return {
    snippets: ["Live web search is temporarily unreachable. Tell the customer you cannot check external market prices right now."],
    query,
  };
}

async function sourcePrice(productQuery: string, ctx: ToolContext): Promise<ToolResult> {
  const sources = await sql<Source[]>`
    SELECT * FROM sources WHERE merchant_id = ${ctx.merchantId} AND active = true
  `;
  
  if (sources.length === 0) {
    return { output: { ok: false, error: "No sources configured for this merchant. Cannot source price." } };
  }

  // ── Semantic Routing via LLM ────────────────────────────────────────────────
  // In a full production system at massive scale, we might use pgvector + CLIP
  // embeddings here. But for routing between a few suppliers, an LLM provides
  // superior semantic matching (e.g. understanding "macbook" goes to "laptops")
  // with no infra overhead.
  let matchedSources: Source[] = [];
  const groqApiKey = (await getMerchantApiKey(ctx.merchantId, "groq")) || process.env.GROQ_API_KEY || "";
  const groq = new Groq({ apiKey: groqApiKey });
  
  try {
    const sourceList = sources.map(s => `- ID: ${s.id}\n  Name: ${s.name}\n  Category/Description: ${s.description || "General items"}`).join("\n\n");
    
    const prompt = `You are a B2B supplier routing engine. A customer wants: "${productQuery}".
Below are the available suppliers for this merchant:

${sourceList}

Select the suppliers that are most likely to carry this product based on their description.
Return a JSON array of the supplier IDs that match. If none match, return [].
Output ONLY valid JSON in the format: { "matches": ["id1", "id2"] }`;

    const completion = await meterGroqChatCompletion(
      { merchantId: ctx.merchantId, feature: "b2b_source_routing" },
      () => groq.chat.completions.create({
        messages: [{ role: "user", content: prompt }],
        model: process.env.GROQ_MODEL || "llama-3.3-70b-versatile",
        response_format: { type: "json_object" },
        max_tokens: 2048,
        temperature: 0,
      }),
    );

    const resultText = completion.choices[0]?.message?.content?.trim();
    if (resultText) {
      const parsed = JSON.parse(resultText) as { matches: string[] };
      if (parsed.matches && Array.isArray(parsed.matches)) {
        matchedSources = sources.filter(s => parsed.matches.includes(s.id));
      }
    } else {
      logger.warn("[sourcePrice] Empty LLM routing response; falling back to default sources.");
    }
  } catch (err) {
    logger.error("[sourcePrice] Semantic routing failed, falling back to default sources.", err);
  }
  // ────────────────────────────────────────────────────────────────────────────

  if (matchedSources.length === 0) {
    matchedSources = sources.filter(s => s.is_default);
  }
  if (matchedSources.length === 0) {
    matchedSources = sources; // Broadcast to all if no default
  }

  const quoteIds: string[] = [];
  const contactedIds: string[] = [];
  const timeoutAt = Date.now() + ((matchedSources[0]?.reply_timeout_minutes ?? 10) * 60 * 1000);
  const orderId = ctx.orderState.status !== "no_order" ? (ctx.orderState as any).orderId : null;

  // Send message to each matched source
  for (const source of matchedSources) {
    if (!source.contact && source.type !== "self") continue;
    
    let querySent = "";
    if (source.type === "whatsapp_individual" || source.type === "whatsapp_group") {
      querySent = `Customer is asking for: *${productQuery}*\n\nHow much is the current wholesale price? (Reply with price to update customer)`;
      await sendCustomerMessage({ toPhone: source.contact!, text: querySent }, undefined, ctx.merchantId);
    } else if (source.type === "self") {
       // Escalation route
       querySent = `A customer is asking for *${productQuery}* but we don't have a catalog price. What should we quote them?`;
       // Send to the merchant's personal number
       const merchantRows = await sql<{contact_phone: string}[]>`select contact_phone from merchants where id = ${ctx.merchantId} limit 1`;
       const merchantPhone = merchantRows[0]?.contact_phone;
       if (merchantPhone) {
         await sendCustomerMessage({ toPhone: merchantPhone, text: querySent }, undefined, ctx.merchantId);
       }
    } else if (source.type === "warehouse_api" || source.type === "api") {
      querySent = `POST ${source.contact} - productQuery: "${productQuery}"`;
      try {
        const resp = await fetch(source.contact!, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            productQuery,
            merchantId: ctx.merchantId,
            customerId: ctx.customerId,
            orderId,
          }),
          signal: AbortSignal.timeout(6000),
        });
        if (resp.ok) {
          const apiData = await resp.json() as any;
          if (apiData?.price) {
            querySent += ` => wholesale price: ₦${apiData.price}`;
          }
        }
      } catch (apiErr) {
        logger.warn(`[sourcePrice] External warehouse API call to ${source.contact} failed:`, apiErr);
      }
    } else {
      querySent = `Automated query logged for supplier ${source.name}`;
    }

    const rows = await sql<{id: string}[]>`
      INSERT INTO source_quotes (order_id, source_id, merchant_id, customer_id, product_query, query_sent)
      VALUES (
        ${orderId}, 
        ${source.id}, ${ctx.merchantId}, ${ctx.customerId}, ${productQuery}, ${querySent}
      )
      RETURNING id
    `;
    
    quoteIds.push(rows[0].id);
    contactedIds.push(source.id);
  }

  const newArc = advanceArc(ctx.arc, { 
    type: "SOURCE_QUERIED", 
    productQuery, 
    quoteIds, 
    timeoutAt 
  });

  return {
    output: {
      ok: true,
      message: `Message sent to ${contactedIds.length} sources. Tell the customer you are confirming the warehouse price and they should hold on a minute.`,
    },
    newArc
  };
}

async function checkServices(merchantId: string, query: string) {
  const like = "%" + query + "%";
  const rows = await sql`
    SELECT id, name, description, duration_minutes, price
    FROM services
    WHERE merchant_id = ${merchantId} AND active = true
      AND (name ILIKE ${like} OR description ILIKE ${like})
    LIMIT 5
  `;
  return rows;
}

async function checkAvailability(merchantId: string, dateStr: string, durationMinutes?: number, serviceId?: string) {
  try {
    const { checkFreeBusy } = await import("@ace/shared/integrations/googleCalendar");
    let durMins = durationMinutes || 30;

    if (!durationMinutes && serviceId) {
      const srv = await sql<{duration_minutes: number}[]>`SELECT duration_minutes FROM services WHERE id = ${serviceId} AND merchant_id = ${merchantId} LIMIT 1`;
      if (srv.length) durMins = srv[0].duration_minutes;
    }

    // 1. Query existing appointments
    const dateStart = `${dateStr}T00:00:00Z`;
    const dateEnd = `${dateStr}T23:59:59Z`;
    const appointments = await sql<{ start_time: Date; end_time: Date }[]>`
      SELECT start_time, end_time
      FROM appointments
      WHERE merchant_id = ${merchantId}
        AND status IN ('confirmed', 'pending')
        AND start_time >= ${dateStart}
        AND start_time <= ${dateEnd}
    `;

    // 2. Query Google Calendar freebusy
    let gcBusy: Array<{ start: string; end: string }> = [];
    try {
       gcBusy = await checkFreeBusy(merchantId, dateStart, dateEnd);
    } catch (err) {
       logger.error(`[checkAvailability] Error checking Google Calendar:`, err);
    }

    // 3. Merge conflicts
    const conflicts = [
      ...appointments.map(a => ({ start: new Date(a.start_time).getTime(), end: new Date(a.end_time).getTime() })),
      ...gcBusy.map(b => ({ start: new Date(b.start).getTime(), end: new Date(b.end).getTime() }))
    ];

    // 4. Generate slots 9am to 5pm WAT (UTC+1) -> 08:00 to 16:00 UTC
    const slots: Array<{ start: string; end: string }> = [];
    let currentSlotStart = new Date(`${dateStr}T08:00:00Z`).getTime();
    const endOfDay = new Date(`${dateStr}T16:00:00Z`).getTime();
    const durationMs = durMins * 60000;

    while (currentSlotStart + durationMs <= endOfDay && slots.length < 6) {
      const currentSlotEnd = currentSlotStart + durationMs;
      
      const hasConflict = conflicts.some(c => 
        (currentSlotStart >= c.start && currentSlotStart < c.end) || 
        (currentSlotEnd > c.start && currentSlotEnd <= c.end) ||
        (currentSlotStart <= c.start && currentSlotEnd >= c.end)
      );

      if (!hasConflict) {
        slots.push({
          start: new Date(currentSlotStart).toISOString(),
          end: new Date(currentSlotEnd).toISOString()
        });
      }
      
      currentSlotStart += 30 * 60000;
    }
    
    return slots;
  } catch (error) {
    logger.error(`[checkAvailability] Error generating slots for ${merchantId}:`, error);
    return [];
  }
}

async function bookAppointment(merchantId: string, customerId: string, serviceId: string, startTime: string, title: string) {
  try {
    const { createCalendarEvent } = await import("@ace/shared/integrations/googleCalendar");
    const { createQueue } = await import("@ace/shared/pgQueue.js");
    const crypto = await import("crypto");
    
    // 1. Fetch service details (strictly scoped to merchant)
    const srv = await sql<{name: string; duration_minutes: number; price: number}[]>`
      SELECT name, duration_minutes, price FROM services WHERE id = ${serviceId} AND merchant_id = ${merchantId} LIMIT 1
    `;
    if (!srv.length) return { ok: false, error: "Service not found." };
    const serviceName = srv[0].name;
    
    // 2. Compute endTime
    const endTime = new Date(new Date(startTime).getTime() + srv[0].duration_minutes * 60000).toISOString();
    
    // 3. INSERT into appointments table
    const appointmentId = crypto.randomUUID();
    await sql`
      INSERT INTO appointments (id, merchant_id, customer_id, service_id, title, start_time, end_time, status)
      VALUES (${appointmentId}, ${merchantId}, ${customerId}, ${serviceId}, ${title}, ${startTime}, ${endTime}, 'confirmed')
    `;
    
    // 4. Call createCalendarEvent
    let calEventId: string | null = null;
    let calLink: string | null = null;
    try {
      const calRes = await createCalendarEvent(merchantId, {
        title,
        startTime,
        endTime,
      });
      calEventId = calRes.calEventId;
      calLink = calRes.calLink;
    } catch (err) {
      logger.error(`[bookAppointment] Failed to create calendar event:`, err);
    }
    
    // 5. Send WhatsApp confirmation
    const shortId = appointmentId.split("-")[0];
    const formattedDateTime = new Date(startTime).toLocaleString("en-GB", { timeZone: "Africa/Lagos", dateStyle: "medium", timeStyle: "short" });
    const msgText = `✅ *Appointment Confirmed!*\n\n📅 *${serviceName}*\n🕐 ${formattedDateTime}\n🔖 Ref: ${shortId}\n\nWe'll send you a reminder 30 minutes before. See you then! 🙌`;
    
    if (customerId) {
      try {
        await sendCustomerMessage({ toPhone: customerId, text: msgText }, undefined, merchantId);
      } catch (sendErr) {
        logger.warn(`[bookAppointment] Failed to send WhatsApp confirmation to ${customerId}:`, sendErr);
      }
    }

    // 6. BullMQ delayed job
    const delay = new Date(startTime).getTime() - Date.now() - 30 * 60000;
    if (delay > 0) {
      const q = createQueue("appointment-reminders");
      await q.add("remind", {
        merchantId, customerId, serviceId, appointmentId, startTime, serviceName
      }, { delay });
    }
    
    // 7. Return with OAuth fallback check if needed
    if (!calEventId) {
      try {
        const vendor = await sql<{contact_phone: string}[]>`SELECT contact_phone FROM merchants WHERE id = ${merchantId} LIMIT 1`;
        if (vendor.length && vendor[0].contact_phone) {
           const apiBase = (process.env.MERCHANT_API_PUBLIC_URL || process.env.API_PUBLIC_URL || `http://localhost:${process.env.MERCHANT_API_PORT || 3004}`).replace(/\/+$/, "");
           const oauthLink = `${apiBase}/oauth/google?merchantId=${encodeURIComponent(merchantId)}`;
           const alertText = `⚠️ *Biblio Alert:* A customer just booked an appointment (*${serviceName}* on *${formattedDateTime}*), but your Google Calendar isn't connected!\n\nPlease link your calendar to sync this and future bookings automatically: ${oauthLink}`;
           await sendCustomerMessage({ toPhone: vendor[0].contact_phone, text: alertText }, undefined, merchantId);
        }
      } catch (alertErr) {
         logger.error(`[bookAppointment] Failed to alert vendor about missing OAuth:`, alertErr);
      }
      return { ok: true, appointmentId, calEventId, calLink, message: 'Appointment confirmed, calendar sync pending.' };
    }

    return { ok: true, appointmentId, calEventId, calLink, message: 'Appointment confirmed and synced to calendar.' };
  } catch (error) {
    logger.error(`[bookAppointment] Error:`, error);
    return { ok: false, error: "An error occurred while booking the appointment." };
  }
}
