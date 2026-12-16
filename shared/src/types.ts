// shared/src/types.ts
//
// These types are the "contract" between services. 
// 
// ingestion-service produces InboundMessage, 
// comms-router coalesces them into ConversationTurn,
// ai-negotiator consumes ConversationTurn + OrderState and proposes Events,
// state-machine validates Events and produces new OrderState.
//
// WHY a shared package at all: in a monorepo, the temptation is to redefine
// "Order" slightly differently in three services because each team is moving
// fast. That's how you get a production bug where comms-router thinks
// `status` is a string but state-machine emits an enum. One source of truth
// for these shapes removes an entire category of integration bugs.

export type MessageContent =
  | {
      type: "text";
      text: string;
      /** Text of the message being replied to, if this is a reply (contextInfo.quotedMessage) */
      quotedText?: string;
    }
  | {
      type: "audio";
      mediaId?: string;
      mediaUrl?: string;
      /**
       * Whisper transcript resolved by mediaProcessor.ts before enqueuing.
       * When present, the agent loop uses this instead of a "[voice note]" placeholder.
       */
      transcript?: string;
    }
  | {
      type: "image";
      mediaId?: string;
      mediaUrl?: string;
      caption?: string;
      /**
       * Base64-encoded image bytes resolved by mediaProcessor.ts before enqueuing.
       * When present, passed directly to Claude/Groq Vision as an image content block.
       */
      base64?: string;
      /** MIME type of the image, e.g. "image/jpeg". Required when base64 is present. */
      mimeType?: string;
    }
  | { type: "interactive"; payload: unknown }
  | {
      type: "document";
      mediaId?: string;
      mediaUrl?: string;
      filename?: string;
      caption?: string;
      mimeType?: string;
      base64?: string;
    }
  | {
      type: "location";
      latitude: number;
      longitude: number;
      name?: string;
      address?: string;
      url?: string;
    }
  | {
      type: "contact";
      contacts: Array<{
        displayName: string;
        vcard?: string;
        phone?: string;
      }>;
    };

/** Raw webhook payload, normalized from WhatsApp's verbose Graph API shape. (Legacy Phase 1) */
export interface InboundMessage {
  /** WhatsApp message ID — used for idempotency dedup */
  waMessageId: string;
  /** Customer's WhatsApp phone number (E.164), e.g. "2348012345678" */
  fromPhone: string;
  /** Your business phone number ID this came in on */
  toPhoneNumberId: string;
  /** Merchant ID mapped to this phone number */
  merchantId?: string;
  /** Unix ms timestamp from WhatsApp */
  timestamp: number;
  content: MessageContent;
  isMerchantCommand?: boolean;
}

export type PlatformChannel = "whatsapp" | "instagram" | "facebook" | "telegram" | "tiktok" | "email";

/** Normalized message format spanning all supported channels (Phase 2) */
export interface UnifiedMessage {
  messageId: string;
  channel: PlatformChannel;
  /** The customer's identifier on that platform (Phone, IG Handle, Email, Telegram ID) */
  senderId: string;
  /** The merchant's identifier on that platform */
  recipientId: string;
  timestamp: number;
  content: MessageContent;
  isMerchantCommand?: boolean;
}

/**
 * A "turn" is one or more InboundMessages that arrived within the debounce
 * window and are treated as a single semantic unit by the negotiator.
 * This is the unit the ai-negotiator actually reasons over.
 */
export interface ConversationTurn {
  customerId: string; // Phase 1: == fromPhone. Phase 2: Global Buyer ID
  merchantId: string;
  messages: Array<InboundMessage | UnifiedMessage>;
  /** The order state at the moment this turn is being processed */
  orderState: OrderState;
}

/**
 * The order state machine. Each variant carries exactly the data that's
 * valid for that state — you cannot construct a "PaymentVerified" order
 * with no orderId, the type system won't let you. This is the core
 * "make illegal states unrepresentable" pattern.
 */
export type OrderFulfillmentType = "delivery" | "pickup";

export type OrderState =
  | { status: "no_order" }
  | {
      status: "draft";
      orderId: string;
      items: OrderItem[];
      quotedTotal: number;
      fulfillmentType?: OrderFulfillmentType;
      deliveryAddress?: string;
      pickupAddress?: string;
    }
  | {
      status: "awaiting_payment";
      orderId: string;
      items: OrderItem[];
      total: number;
      virtualAccountNumber: string;
      expiresAt: number;
      fulfillmentType?: OrderFulfillmentType;
      deliveryAddress?: string;
      pickupAddress?: string;
    }
  | {
      status: "payment_verified";
      orderId: string;
      items: OrderItem[];
      total: number;
      paidAt: number;
      fulfillmentType?: OrderFulfillmentType;
      deliveryAddress?: string;
      pickupAddress?: string;
      pickupCode?: string;
    }
  | {
      status: "ready_for_pickup";
      orderId: string;
      items: OrderItem[];
      total: number;
      paidAt: number;
      pickupCode: string;
      pickupAddress: string;
    }
  | {
      status: "out_for_delivery";
      orderId: string;
      items: OrderItem[];
      riderTrackingUrl: string;
      total?: number;
      paidAt?: number;
      fulfillmentType?: OrderFulfillmentType;
      deliveryAddress?: string;
      pickupAddress?: string;
      dispatchId?: string;
    }
  | { status: "delivered"; orderId: string }
  | { status: "cancelled"; orderId: string; reason: string }
  | {
      status: "needs_review";
      orderId: string;
      previousStatus: Exclude<OrderState["status"], "needs_review" | "no_order">;
      reason: string;
      flaggedAt: number;
      items?: OrderItem[];
      total?: number;
      paidAt?: number;
      fulfillmentType?: OrderFulfillmentType;
      deliveryAddress?: string;
      pickupAddress?: string;
      virtualAccountNumber?: string;
      expiresAt?: number;
      riderTrackingUrl?: string;
      dispatchId?: string;
    };

export interface OrderItem {
  sku: string;
  name: string;
  quantity: number;
  unitPrice: number;
}

/**
 * Events are the ONLY way OrderState changes. The ai-negotiator proposes
 * events; state-machine.transition() is the sole authority on whether
 * the proposed event is legal from the current state.
 */
export type OrderEvent =
  | { type: "QUOTE_CREATED"; orderId: string; items: OrderItem[]; total: number; fulfillmentType?: OrderFulfillmentType; deliveryAddress?: string; pickupAddress?: string }
  | { type: "PAYMENT_LINK_ISSUED"; virtualAccountNumber: string; expiresAt: number }
  | { type: "PAYMENT_CONFIRMED"; paidAt: number; amount: number }
  | { type: "ORDER_READY_FOR_PICKUP"; pickupCode: string; pickupAddress: string }
  | { type: "PICKUP_CONFIRMED"; pickupCode?: string }
  | { type: "PAYMENT_TIMEOUT" }
  | { type: "RIDER_ASSIGNED"; trackingUrl: string; dispatchId?: string; provider?: string }
  | { type: "RIDER_CANCELLED"; reason: string; dispatchId?: string }
  | { type: "DELIVERY_CONFIRMED" }
  | { type: "DELIVERY_FAILED"; reason?: string }
  | { type: "ORDER_CANCELLED"; reason: string }
  | { type: "FLAGGED_FOR_REVIEW"; reason: string; flaggedAt?: number }
  | {
      type: "REVIEW_RESOLVED";
      targetStatus: "awaiting_payment" | "payment_verified" | "ready_for_pickup" | "out_for_delivery" | "delivered" | "cancelled";
      resolutionNote: string;
      trackingUrl?: string;
      dispatchId?: string;
    };

/** A message the agent wants to send back to the customer. */
export interface OutboundMessage {
  toPhone?: string; // Legacy Phase 1
  toSenderId?: string; // Phase 2: Global Buyer ID or Platform ID
  channel?: PlatformChannel;
  text?: string; // Optional — may be absent if sending media-only
  /** Optional buttons/links for interactive messages */
  buttons?: OutboundButton[];
  /** URL to an image or media file to send */
  mediaUrl?: string;
  /** WhatsApp approved template name (for out-of-window sends via Meta Graph API) */
  templateName?: string;
  /** BCP-47 language code for the template, e.g. "en", "en_GB" */
  templateLanguage?: string;
  /** Positional parameters to inject into the template body component */
  templateParams?: string[];
}

export interface OutboundButton {
  id: string;
  label: string;
}

export type OrderStatus = OrderState["status"];
export type OrderEventType = OrderEvent["type"];

export type Dialect = "pidgin" | "yoruba" | "igbo" | "hausa" | "english";

export interface Product {
  sku: string;
  name: string;
  stock: number;
  price: number;
  description: string | null;
  category: string | null;
  tags: string[];
  attributes: Record<string, unknown>;
  image_url: string | null;
  currency: string;
  active: boolean;
  source: string;
}

export interface MerchantContext {
  id: string;
  name: string;
  toneGuide: string | null;
  businessPolicies: string | null;
  deliveryInfo: string | null;
  dialect: Dialect;
  operatingHours?: any;
  softMode?: boolean;
  friendPricing?: any;
  cancelWindowMinutes?: number;
  allowList?: string[];
  denyList?: string[];
}

/**
 * Represents one vendor's Baileys business-line configuration.
 * This is the canonical type used across baileys-gateway and comms-router.
 * The DB table is `vendors` — see infra/schema.sql.
 */
export interface VendorSession {
  /** UUID primary key of the vendors table row */
  id: string;
  /** FK to merchants.id */
  merchant_id: string;
  /** WhatsApp business line number (E.164, no +): '2348012345678'. Null until paired. */
  business_line_number: string | null;
  /** Vendor's personal WhatsApp — used to detect product submission vs. customer query */
  personal_number: string;
  /** Optional contact number for re-provision SMS alerts */
  notification_phone: string | null;
  /** Lifecycle state of the Baileys WebSocket session */
  session_status: 'disconnected' | 'connecting' | 'connected' | 'reconnecting' | 'logged_out';
  /** Whether to automatically post new products to WhatsApp Status */
  auto_status_enabled: boolean;
  /** Minimum hours between posting the same product to Status */
  posting_frequency_hours: number;
  /** If true, Status posts are held in status_post_queue for merchant approval */
  approve_before_post: boolean;
}

// ─── Supplier Sourcing (B2B Procurement) ──────────────────────────────────────

/**
 * A single pricing condition in a source's pricing_rules array.
 * Rules are evaluated top-to-bottom; the first matching rule is applied.
 *
 * Examples:
 *   { if_cost_gte: 500000, markup_type: "flat", markup: 30000 }
 *   { if_cost_gte: 0,      markup_type: "percent", markup: 20 }
 *   { if_cost_gte: 0,      markup_type: "ask_merchant" }
 */
export type PricingExpression =
  | { if_cost_gte: number; markup_type: "flat"; markup: number }
  | { if_cost_gte: number; markup_type: "percent"; markup: number }
  | { if_cost_gte: number; markup_type: "ask_merchant" };

/**
 * A Source is anything Biblio can query for a wholesale price:
 * a WhatsApp contact, a group, a warehouse API, or the merchant themselves.
 */
export interface Source {
  id: string;
  merchant_id: string;
  name: string;
  type: "whatsapp_individual" | "whatsapp_group" | "warehouse_api" | "self";
  contact: string | null;          // Phone, group JID, or API URL
  description: string | null;      // Free-text for semantic routing
  known_skus: string[];            // Explicit SKUs for exact-match routing
  is_default: boolean;
  reply_timeout_minutes: number;
  pricing_rules: PricingExpression[];
  avg_response_time_s: number | null;
  active: boolean;
}

/**
 * Result of evaluating pricing rules against a cost price.
 */
export type PricingResult =
  | { action: "quote"; customerPrice: number; markup: number }
  | { action: "ask_merchant"; costPrice: number };

export type CustomerTier = "new" | "returning" | "loyal" | "vip";

export type MerchantTier = "starter" | "growth" | "enterprise";
export type PlatformFeature =
  | "store_pickup"
  | "basic_catalog"
  | "managed_ai_negotiation"
  | "basic_escrow"
  | "status_automation"
  | "advanced_tone_calibration"
  | "export_ledger"
  | "dispute_management"
  | "custom_api_keys"
  | "cross_channel_instagram"
  | "unlimited_catalog"
  | "custom_fee_padding";

// ─── Automated Customer Watch Task Types ─────────────────────────────────────

export type WatchTaskStatus = 'active' | 'fulfilled' | 'cancelled' | 'expired';
export type WatchTaskChannel = 'whatsapp' | 'in_app' | 'sms';

export interface WatchTaskCriteria {
  item: string;
  color?: string;
  size?: string;
  brand?: string;
  max_price?: number;
  min_price?: number;
  attributes?: Record<string, unknown>;
  raw_query?: string;
  ongoing?: boolean;
}

export interface CustomerWatchTask {
  id: string;
  customer_id: string;
  merchant_id: string;
  criteria: WatchTaskCriteria;
  status: WatchTaskStatus;
  expiry: string;
  notify_channel: WatchTaskChannel;
  last_checked_at: string | null;
  matched_items: Array<{
    sku: string;
    name: string;
    price: number;
    stock: number;
    description?: string | null;
    image_url?: string | null;
    match_score: number;
    is_exact_match: boolean;
  }> | null;
  notification_sent: boolean;
  notification_sent_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface InventoryMatchResult {
  sku: string;
  name: string;
  price: number;
  stock: number;
  description: string | null;
  image_url: string | null;
  match_score: number;
  is_exact_match: boolean;
  matched_attributes: Record<string, string>;
}

