import {
  inventoryTools,
  orderTools,
  crmTools,
  negotiationTools,
  financeTools,
  marketingTools,
  analyticsTools,
  settingsTools,
  integrationTools,
  bookingTools,
  adminTools,
  autonomousTaskToolDefinitions,
} from "./tools/index.js";

// The primary Router Agent tools
export const routerTools = [
  {
    type: "function" as const,
    function: {
      name: "route_to_autonomous_tasks",
      description: "Route to the Autonomous Tasks & Research Suite for continuous background web monitoring, noise filtering, fact-checking (FilmOne releases, movie showtimes, Benin City commercial spots), commercial writing, visual staging, math/margins/landed costs, and planning itineraries.",
    }
  },
  {
    type: "function" as const,
    function: {
      name: "route_to_inventory",
      description: "Route to the Inventory Manager for tasks like adding products, updating stock, categorizing, or syncing catalogs.",
    }
  },
  {
    type: "function" as const,
    function: {
      name: "route_to_orders",
      description: "Route to the Order Manager for tasks like shipping, canceling, splitting, or tracking orders.",
    }
  },
  {
    type: "function" as const,
    function: {
      name: "route_to_crm",
      description: "Route to the CRM Manager for tasks like customer inquiries, WhatsApp messages and chat history, customer profiles, tags, blocking, or CRM sync (HubSpot/Salesforce).",
    }
  },
  {
    type: "function" as const,
    function: {
      name: "route_to_negotiation",
      description: "Route to the Sales & Negotiation Manager for tasks like customer inquiries, active escalations, floor prices, discount codes, and quotes.",
    }
  },
  {
    type: "function" as const,
    function: {
      name: "route_to_finance",
      description: "Route to the Finance Manager for Providus VAN settlement accounts, destination bank accounts, revenue, escrow, payouts, invoicing, and refunds.",
    }
  },
  {
    type: "function" as const,
    function: {
      name: "route_to_marketing",
      description: "Route to the Marketing Manager for WhatsApp Status automation, marketing copy, flash sales, and abandoned carts.",
    }
  },
  {
    type: "function" as const,
    function: {
      name: "route_to_analytics",
      description: "Route to the Analytics Engine for sales forecasting, peak hours, popular products, and sentiment analysis.",
    }
  },
  {
    type: "function" as const,
    function: {
      name: "route_to_settings",
      description: "Route to the Store Configurator for store profile updates, store name, owner name, business address, bank/settlement details, language/dialect preferences (English vs Pidgin), store policies, operating hours, staff permissions, and vacation mode.",
    }
  },
  {
    type: "function" as const,
    function: {
      name: "route_to_integrations",
      description: "Route to the Webhooks & Integrations Manager for third-party sync like Mailchimp, Slack, Zapier, and Google Sheets.",
    }
  },
  {
    type: "function" as const,
    function: {
      name: "route_to_admin",
      description: "Route to the Admin Manager for viewing and approving automated system drafts (like Restock POs, Win-back discounts, Tone guides)."
    }
  },
  {
    type: "function" as const,
    function: {
      name: "route_to_booking",
      description: "Route to the Booking Manager for adding/configuring services, service appointments, calendar availability, deposits, and Fresha/Calendly sync.",
    }
  },
  {
    type: "function" as const,
    function: {
      name: "direct_reply",
      description: "If the user is just saying hello, asking a general question, or saying thanks, reply directly without routing.",
      parameters: {
        type: "object",
        properties: {
          reply: { type: "string", description: "Your direct response to the vendor" }
        },
        required: ["reply"]
      }
    }
  }
];

const BLOCKED_LLM_TOOLS = new Set([
  "verify_payment_receipt",
  "refund_customer",
  "cancel_order",
  "resolve_dispute",
  "create_subaccount",
  "generate_api_key",
  "request_payout",
  "log_cash_payment",
  "flag_fraudulent_order",
  "dispatch_rider",
  "mark_order_shipped",
]);

function filterSafeTools(tools: any[]): any[] {
  return tools.filter((t) => !BLOCKED_LLM_TOOLS.has(t?.function?.name));
}

// Map router tool names to the actual sub-agent toolsets
export const subAgentToolsets: Record<string, any[]> = {
  route_to_autonomous_tasks: filterSafeTools(autonomousTaskToolDefinitions),
  route_to_inventory: filterSafeTools(inventoryTools),
  route_to_orders: filterSafeTools(orderTools),
  route_to_crm: filterSafeTools(crmTools),
  route_to_negotiation: filterSafeTools(negotiationTools),
  route_to_finance: filterSafeTools(financeTools),
  route_to_marketing: filterSafeTools(marketingTools),
  route_to_analytics: filterSafeTools(analyticsTools),
  route_to_settings: filterSafeTools(settingsTools),
  route_to_integrations: filterSafeTools(integrationTools),
  route_to_admin: filterSafeTools(adminTools),
  route_to_booking: filterSafeTools(bookingTools),
};

// Map router tool names to specific system prompts for the sub-agents
export const subAgentPrompts: Record<string, string> = {
  route_to_autonomous_tasks: "You are the ACE Autonomous Tasks & Research Sub-Agent. Your job is to schedule continuous web monitoring tasks, filter out noise, trigger direct notifications, perform real-time research and fact-checking, draft commercial copy, calculate stepped margins and landed costs, and plan business itineraries.",
  route_to_inventory: "You are the ACE Inventory Manager Sub-Agent. Your job is to manage the vendor's catalog, stock, and pricing.",
  route_to_orders: "You are the ACE Order Manager Sub-Agent. Your job is to handle fulfillment, logistics, shipping, and cancellations.",
  route_to_crm: "You are the ACE CRM Sub-Agent. Your job is to manage customer inquiries, WhatsApp messages and chat history, customer relationships, tags, segmentation, and CRM synchronization. You have direct access to store message logs.",
  route_to_negotiation: "You are the ACE Sales & Negotiation Sub-Agent. Your job is to review customer inquiries, step into active customer negotiations, set floor prices, and handle quotes. You have direct access to customer message history.",
  route_to_finance: "You are the ACE Finance Sub-Agent. Your job is to handle Providus VAN settlement accounts, destination bank linking, revenue analytics, payouts, invoices, refunds, and accounting integrations.",
  route_to_marketing: "You are the ACE Marketing Sub-Agent. Your job is to blast items to WhatsApp status, write copy, and manage flash sales.",
  route_to_analytics: "You are the ACE Data Intelligence Sub-Agent. Your job is to forecast sales, analyze peak hours, and provide strategic business insights.",
  route_to_settings: "You are the ACE Store Configurator Sub-Agent. Your job is to update complete store profile (store name, owner name, phone, address, bank/settlement account, language/dialect preferences), store policies, operating hours, staff permissions, and general configurations.",
  route_to_integrations: "You are the ACE Integrations Sub-Agent. Your job is to manage custom webhooks, API keys, and third-party platform connections.",
  route_to_admin: "You are the ACE Admin Manager Sub-Agent. Your job is to fetch pending system drafts (restocks, discounts, tone changes) and approve/reject them on the merchant's behalf.",
  route_to_booking: "You are the ACE Booking Sub-Agent. Your job is to create and manage the vendor's catalog of services, handle service appointments, calendar availability, and integrations with scheduling tools like Fresha."
};
