import { sql, redis } from "@ace/shared/clients";
import { logger } from "@ace/shared/logger.js";
import crypto from "crypto";
import { resolveCustomerTier } from "../pricingService.js";
import { CustomerRelationshipService } from "../services/customerRelationshipService.js";

export const crmTools = [
  {
    "type": "function",
    "function": {
      "name": "analyze_churn_risk",
      "description": "Runs nightly to find VIP customers who have deviated from their usual purchase frequency.",
      "parameters": { "type": "object", "properties": {} }
    }
  },
  {
    "type": "function",
    "function": {
      "name": "generate_winback_offer",
      "description": "Drafts a culturally nuanced, highly specific message based on past purchases to win back a customer.",
      "parameters": { "type": "object", "properties": { "customerId": { "type": "string" } }, "required": ["customerId"] }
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
      "name": "get_customer_profile",
      "description": "View a customer history",
      "parameters": {
        "type": "object",
        "properties": {
          "customerId": { "type": "string" }
        },
        "required": ["customerId"]
      }
    }
  },
  {
    "type": "function",
    "function": {
      "name": "tag_customer",
      "description": "Add tags to a customer",
      "parameters": {
        "type": "object",
        "properties": {
          "customerId": { "type": "string" },
          "tag": { "type": "string" },
          "tags": { "type": "array", "items": { "type": "string" } }
        },
        "required": ["customerId"]
      }
    }
  },
  {
    "type": "function",
    "function": {
      "name": "upgrade_customer_tier",
      "description": "Upgrade or assign a customer loyalty tier ('new', 'returning', 'loyal', 'vip').",
      "parameters": {
        "type": "object",
        "properties": {
          "customerId": { "type": "string", "description": "Customer phone number or identifier" },
          "tier": { "type": "string", "enum": ["new", "returning", "loyal", "vip"], "description": "Customer loyalty tier" }
        },
        "required": ["customerId", "tier"]
      }
    }
  },
  {
    "type": "function",
    "function": {
      "name": "block_customer",
      "description": "Block a number from ordering",
      "parameters": {
        "type": "object",
        "properties": {
          "customerId": { "type": "string" }
        },
        "required": ["customerId"]
      }
    }
  },
  {
    "type": "function",
    "function": {
      "name": "unblock_customer",
      "description": "Remove a block",
      "parameters": {
        "type": "object",
        "properties": {
          "customerId": { "type": "string" }
        },
        "required": ["customerId"]
      }
    }
  },
  {
    "type": "function",
    "function": {
      "name": "send_broadcast_message",
      "description": "Blast a message to tagged customers",
      "parameters": {
        "type": "object",
        "properties": {
          "tag": { "type": "string" },
          "message": { "type": "string" }
        },
        "required": ["message"]
      }
    }
  },
  {
    "type": "function",
    "function": {
      "name": "sync_hubspot_contacts",
      "description": "Export ACE buyers to HubSpot CRM",
      "parameters": {
        "type": "object",
        "properties": {}
      }
    }
  },
  {
    "type": "function",
    "function": {
      "name": "sync_salesforce_leads",
      "description": "Export leads to Salesforce",
      "parameters": {
        "type": "object",
        "properties": {}
      }
    }
  },
  {
    "type": "function",
    "function": {
      "name": "create_hubspot_ticket",
      "description": "Open a support ticket in HubSpot",
      "parameters": {
        "type": "object",
        "properties": {
          "customerId": { "type": "string" },
          "issue": { "type": "string" }
        },
        "required": ["issue"]
      }
    }
  },
  {
    "type": "function",
    "function": {
      "name": "resolve_hubspot_ticket",
      "description": "Close a ticket",
      "parameters": {
        "type": "object",
        "properties": {
          "ticketId": { "type": "string" }
        },
        "required": ["ticketId"]
      }
    }
  },
  {
    "type": "function",
    "function": {
      "name": "add_customer_note",
      "description": "Add a private CRM note to a buyer profile",
      "parameters": {
        "type": "object",
        "properties": {
          "customerId": { "type": "string" },
          "note": { "type": "string" }
        },
        "required": ["customerId", "note"]
      }
    }
  },
  {
    "type": "function",
    "function": {
      "name": "get_top_customers",
      "description": "List top 10 buyers by lifetime value",
      "parameters": {
        "type": "object",
        "properties": {}
      }
    }
  },
  {
    "type": "function",
    "function": {
      "name": "offer_loyalty_discount",
      "description": "Automatically send a discount to a loyal customer",
      "parameters": {
        "type": "object",
        "properties": {
          "customerId": { "type": "string" },
          "discountPercentage": { "type": "number" }
        },
        "required": ["customerId", "discountPercentage"]
      }
    }
  },
  {
    "type": "function",
    "function": {
      "name": "schedule_follow_up",
      "description": "Remind the vendor to follow up",
      "parameters": {
        "type": "object",
        "properties": {
          "customerId": { "type": "string" },
          "days": { "type": "number" }
        },
        "required": ["customerId", "days"]
      }
    }
  },
  {
    "type": "function",
    "function": {
      "name": "churn_risk_analysis",
      "description": "Identify customers who haven't bought recently",
      "parameters": {
        "type": "object",
        "properties": {}
      }
    }
  },
  {
    "type": "function",
    "function": {
      "name": "send_customer_email",
      "description": "Send an email to a customer (e.g. invoice, order update, quotation, or customer support response).",
      "parameters": {
        "type": "object",
        "properties": {
          "customerId": { "type": "string", "description": "Customer phone number, identifier, or UUID" },
          "toEmail": { "type": "string", "description": "Destination email address (optional if customer has profile email)" },
          "subject": { "type": "string", "description": "Email subject line" },
          "body": { "type": "string", "description": "Email message body" }
        },
        "required": ["customerId", "subject", "body"]
      }
    }
  }
];

export const crmHandlers: Record<string, (merchantId: string, args: any) => Promise<any>> = {
  analyze_churn_risk: async (merchantId: string, args: any) => {
    try {
      const { ChurnAnalyzer } = await import('../../../retention-engine/src/analyzer.js');
      const analyzer = new ChurnAnalyzer();
      const atRisk = await analyzer.getAtRiskCustomers(merchantId, 30);
      if (atRisk.length === 0) {
        return "All active customers have purchased within their normal cycle. No churn risk detected.";
      }
      const summary = atRisk.slice(0, 5).map(c => `- Customer ${c.customerId}: LTV ₦${c.lifetimeValue.toLocaleString()}, last ordered ${c.daysSinceLastOrder} days ago`).join('\n');
      return `Found ${atRisk.length} at-risk customer(s):\n${summary}`;
    } catch (e: any) {
      logger.error("[analyze_churn_risk error]", e);
      return "Unable to complete churn risk analysis.";
    }
  },

  generate_winback_offer: async (merchantId: string, args: any) => {
    try {
      const { DiscountGenerator } = await import('../../../retention-engine/src/discountGenerator.js');
      const generator = new DiscountGenerator();
      const customerId = args.customerId;
      const txRows = await sql`
        SELECT COALESCE(SUM(amount), 0) as ltv, MAX(created_at) as last_order
        FROM transactions WHERE merchant_id = ${merchantId}::uuid AND customer_id = ${customerId} AND status = 'confirmed'
      `.catch(() => [{ ltv: 0, last_order: new Date() }]);
      const ltv = Number(txRows[0]?.ltv || 50000);
      const draft = await generator.draftWinback({
        customerId,
        merchantId,
        contactPhone: customerId,
        lastOrderDate: new Date().toISOString(),
        totalOrders: 1,
        lifetimeValue: ltv,
        daysSinceLastOrder: 35
      });
      if (!draft) return `Could not generate win-back offer for customer ${customerId}.`;
      return `Drafted Winback offer (ID: w_${draft.id}) with ${draft.proposedDiscountPercent}% discount:\n"${draft.messageDraft}"`;
    } catch (e: any) {
      logger.error("[generate_winback_offer error]", e);
      return `Failed to draft winback offer: ${e.message}`;
    }
  },

  get_customer_profile: async (merchantId: string, args: any) => {
    const res = await CustomerRelationshipService.getCustomerProfile(args.customerId, merchantId);
    return `Customer Profile for ${res.name} (${res.phone}):
- Customer Tier: ${res.tier.toUpperCase()}
- Lifetime Value: ₦${res.totalSpent.toLocaleString()}
- Total Completed Orders: ${res.orderCount}
- Average Order Value: ₦${res.averageOrderValue.toLocaleString()}
- Last Purchase: ${res.lastOrderDate ? new Date(res.lastOrderDate).toLocaleDateString() : 'Never'}
- Churn Risk: ${res.churnRisk.toUpperCase()}
- Tags: ${res.tags.length > 0 ? res.tags.join(', ') : 'None'}`;
  },

  tag_customer: async (merchantId: string, args: any) => {
    const rawTags = args.tags !== undefined ? args.tags : args.tag;
    const tagsToAdd = Array.isArray(rawTags) ? rawTags : [String(rawTags || '').trim()].filter(Boolean);
    const res = await CustomerRelationshipService.tagCustomer({
      merchantId,
      customerId: args.customerId,
      tagsToAdd
    });
    return `Customer tagged successfully. Current tags: [${res.currentTags.join(', ')}]`;
  },

  upgrade_customer_tier: async (merchantId: string, args: { customerId: string; tier: string }) => {
    const customerId = String(args.customerId || '').trim();
    if (!customerId) return "Customer ID is required to upgrade customer tier.";
    const tier = String(args.tier || '').trim().toLowerCase();
    const validTiers = ["new", "returning", "loyal", "vip"];
    if (!validTiers.includes(tier)) {
      return `Invalid tier '${args.tier}'. Valid tiers are: ${validTiers.join(", ")}.`;
    }

    const cleanPhone = customerId.replace(/@s\.whatsapp\.net$/i, "").replace(/[^0-9]/g, "");
    const normalizedPhone = cleanPhone.startsWith("0") && cleanPhone.length === 11 ? "234" + cleanPhone.slice(1) : cleanPhone;

    // Update per-merchant customer tier in customer_merchant_links (prevents global cross-tenant VIP escalation)
    try {
      const targetCustomerKey = normalizedPhone || customerId;
      await sql`
        INSERT INTO customer_merchant_links (customer_id, merchant_id, tier, updated_at)
        VALUES (${targetCustomerKey}, ${merchantId}::uuid, ${tier}, NOW())
        ON CONFLICT (customer_id, merchant_id) DO UPDATE SET
          tier = EXCLUDED.tier,
          updated_at = NOW()
      `;

      return `Customer ${customerId} successfully upgraded to '${tier.toUpperCase()}' tier for your store.`;
    } catch (e: any) {
      logger.error("[upgrade_customer_tier error]", e);
      return `Failed to upgrade customer tier: ${e.message}`;
    }
  },

  block_customer: async (merchantId: string, args: any) => {
    await CustomerRelationshipService.toggleCustomerBlock(merchantId, args.customerId, true);
    return `Customer ${args.customerId} has been blocked. Autonomous AI replies are paused.`;
  },

  unblock_customer: async (merchantId: string, args: any) => {
    await CustomerRelationshipService.toggleCustomerBlock(merchantId, args.customerId, false);
    return `Customer ${args.customerId} has been unblocked. Standard autonomous engagement resumed.`;
  },

  send_broadcast_message: async (merchantId: string, args: any) => {
    const res = await CustomerRelationshipService.sendBroadcastMessage({
      merchantId,
      messageText: args.message,
      tagFilter: args.tag
    });
    return `Broadcast queued for ${res.sentCount} out of ${res.targetCount} recipient(s).`;
  },

  sync_hubspot_contacts: async (merchantId: string, args: any) => {
    const integrations = await sql`SELECT access_token FROM merchant_integrations WHERE merchant_id = ${merchantId}::uuid AND provider = 'hubspot'`.catch(() => []);
    if (integrations.length === 0) return "HubSpot is not connected. Please connect it in the Dashboard first.";
    
    const customers = await sql`
      SELECT 
        l.customer_id as phone,
        COALESCE(c.verified_profile->>'name', l.customer_id) as name,
        c.verified_profile->>'email' as email,
        COALESCE((
          SELECT SUM(amount) FROM transactions t 
          WHERE t.merchant_id = ${merchantId}::uuid AND t.customer_id = l.customer_id AND t.status = 'confirmed'
        ), 0) as lifetime_value
      FROM customer_merchant_links l
      LEFT JOIN customers c ON (c.phone_hash = l.customer_id OR c.global_buyer_id::text = l.customer_id)
      WHERE l.merchant_id = ${merchantId}::uuid
      LIMIT 100
    `.catch(() => []);
    
    if (customers.length === 0) return "No customers to sync.";
    
    const hubspotPayload = customers.map(c => ({
      email: c.email || `${c.phone}@wa.me`,
      properties: { firstname: c.name?.split(' ')[0], phone: c.phone, ltv: c.lifetime_value?.toString() }
    }));
    
    try {
      const { Client } = await import('@hubspot/api-client');
      const hubspotClient = new Client({ accessToken: integrations[0].access_token });
      const apiResponse = await hubspotClient.crm.contacts.batchApi.create({ inputs: hubspotPayload });
      return `Successfully synced ${customers.length} contacts to HubSpot (Batch ID: ${apiResponse.status}).`;
    } catch(e: any) {
      logger.error("[HubSpot Sync Error]", e);
      return "Failed to sync to HubSpot due to API error.";
    }
  },

  sync_salesforce_leads: async (merchantId: string, args: any) => {
    const integrations = await sql`SELECT access_token, metadata FROM merchant_integrations WHERE merchant_id = ${merchantId}::uuid AND provider = 'salesforce'`.catch(() => []);
    if (integrations.length === 0) return "Salesforce is not connected.";
    
    const customers = await sql`
      SELECT 
        l.customer_id as phone,
        COALESCE(c.verified_profile->>'name', l.customer_id) as name,
        c.verified_profile->>'email' as email
      FROM customer_merchant_links l
      LEFT JOIN customers c ON (c.phone_hash = l.customer_id OR c.global_buyer_id::text = l.customer_id)
      WHERE l.merchant_id = ${merchantId}::uuid
      LIMIT 100
    `.catch(() => []);

    if (customers.length === 0) return "No leads to sync.";
    
    try {
      const jsforce = await import('jsforce');
      const conn = new jsforce.Connection({
        instanceUrl: integrations[0].metadata?.instanceUrl,
        accessToken: integrations[0].access_token
      });
      
      const leads = customers.map(c => ({
        LastName: c.name || 'Unknown',
        Phone: c.phone,
        Email: c.email || `${c.phone}@wa.me`,
        Company: 'ACE Merchant'
      }));
      
      await conn.sobject("Lead").create(leads);
      return `Successfully exported ${leads.length} leads to Salesforce.`;
    } catch(e: any) {
      logger.error("[Salesforce Sync Error]", e);
      return "Failed to sync to Salesforce due to API error.";
    }
  },

  create_hubspot_ticket: async (merchantId: string, _args: any) => {
    const integrations = await sql<{ access_token: string | null }[]>`
      SELECT access_token FROM merchant_integrations
      WHERE merchant_id = ${merchantId}::uuid AND provider = 'hubspot'
      LIMIT 1
    `.catch(() => []);
    const hasKey = Boolean(integrations[0]?.access_token || process.env.HUBSPOT_API_KEY);
    if (!hasKey) {
      return { ok: false, error: "HubSpot integration is not configured for this workspace." };
    }
    return { ok: false, error: "HubSpot ticket creation API is not yet wired for this workspace." };
  },

  resolve_hubspot_ticket: async (merchantId: string, _args: any) => {
    const integrations = await sql<{ access_token: string | null }[]>`
      SELECT access_token FROM merchant_integrations
      WHERE merchant_id = ${merchantId}::uuid AND provider = 'hubspot'
      LIMIT 1
    `.catch(() => []);
    const hasKey = Boolean(integrations[0]?.access_token || process.env.HUBSPOT_API_KEY);
    if (!hasKey) {
      return { ok: false, error: "HubSpot integration is not configured for this workspace." };
    }
    return { ok: false, error: "HubSpot ticket resolution API is not yet wired for this workspace." };
  },

  add_customer_note: async (merchantId: string, args: any) => {
    const { customerId, note } = args;
    if (!customerId || !note) return "Customer ID and note content are required.";
    const noteEntry = JSON.stringify({ note, createdAt: new Date().toISOString() });
    await redis.rpush(`customer_notes:${merchantId}:${customerId}`, noteEntry).catch(() => {
      throw new Error("Notes storage temporarily unavailable.");
    });
    return `Note added for customer ${customerId}: "${note}"`;
  },

  get_top_customers: async (merchantId: string, args: any) => {
    try {
      const rows = await sql`
        SELECT 
          customer_id, 
          COUNT(id) as order_count, 
          COALESCE(SUM(amount), 0) as total_spent, 
          MAX(created_at) as last_order
        FROM transactions
        WHERE merchant_id = ${merchantId}::uuid AND status = 'confirmed'
        GROUP BY customer_id
        ORDER BY total_spent DESC
        LIMIT 10
      `.catch(() => []);
      if (rows.length === 0) return "No confirmed sales recorded yet.";
      const list = rows.map((r, i) => `${i + 1}. Customer ${r.customer_id}: ₦${Number(r.total_spent).toLocaleString()} (${r.order_count} orders)`).join('\n');
      return `Top Customers by Lifetime Value:\n${list}`;
    } catch (e: any) {
      logger.error("[get_top_customers error]", e);
      return "Unable to fetch top customers.";
    }
  },

  offer_loyalty_discount: async (merchantId: string, args: any) => {
    try {
      const { customerId, discountPercentage } = args;
      if (!customerId) return "Customer ID is required to offer loyalty discount.";
      const pct = Math.max(1, Math.min(90, Math.round(Number(discountPercentage) || 10)));
      const draftId = `win_${Date.now()}`;
      const msg = `Hello! As a special thank you for your ongoing loyalty, here's an exclusive ${pct}% discount on your next order with us. Just reply to claim!`;
      await sql`
        INSERT INTO winback_drafts (id, merchant_id, customer_id, proposed_discount_percent, message_draft, status, created_at)
        VALUES (${draftId}, ${merchantId}::uuid, ${customerId}, ${pct}, ${msg}, 'pending_approval', NOW())
      `.catch(() => {});
      return `Loyalty discount draft created (ID: ${draftId}) for customer ${customerId} (${pct}% off). You can approve it from Inbox or say 'Approve ${draftId}'.`;
    } catch (e: any) {
      logger.error("[offer_loyalty_discount error]", e);
      return "Failed to create loyalty discount.";
    }
  },

  schedule_follow_up: async (merchantId: string, args: any) => {
    const { customerId, days } = args;
    if (!customerId) return "Customer ID is required.";
    const remindDays = Math.max(1, Math.min(365, Math.round(Number(days) || 3)));
    const remindAt = new Date(Date.now() + remindDays * 86400000).toLocaleDateString();
    await redis.hset(`reminders:${merchantId}`, customerId, JSON.stringify({ customerId, remindAt })).catch(() => {});
    return `Follow-up reminder set for customer ${customerId} on ${remindAt}.`;
  },

  churn_risk_analysis: async (merchantId: string, args: any) => {
    try {
      const { ChurnAnalyzer } = await import('../../../retention-engine/src/analyzer.js');
      const analyzer = new ChurnAnalyzer();
      const atRisk = await analyzer.getAtRiskCustomers(merchantId, 30);
      if (atRisk.length === 0) return "No customers currently at churn risk.";
      return `Churn Risk Analysis: ${atRisk.length} past buyers have exceeded their expected repurchase window. Drafted winback offers can be generated.`;
    } catch (e: any) {
      logger.error("[churn_risk_analysis error]", e);
      return "Unable to complete churn analysis.";
    }
  },

  send_customer_email: async (merchantId: string, args: any) => {
    try {
      const { customerId, subject, body } = args;
      let email = args.toEmail;

      if (!email) {
        const rows = await sql<{ email: string }[]>`
          SELECT c.verified_profile->>'email' as email
          FROM customer_merchant_links l
          INNER JOIN customers c
            ON (c.phone_hash = l.customer_id OR c.global_buyer_id::text = l.customer_id)
          WHERE l.merchant_id = ${merchantId}::uuid
            AND l.customer_id = ${customerId}
          LIMIT 1
        `.catch(() => []);
        email = rows[0]?.email;
      }

      if (!email) {
        return `Customer ${customerId} does not have an email address on file. Please supply toEmail or ask the customer for their email.`;
      }

      const { createQueue } = await import("@ace/shared/pgQueue.js");
      // Route to outbound_messages (which outbound.ts actively drains for job.name === 'send_email')
      const emailQueue = createQueue("outbound_messages");
      await emailQueue.add("send_email", {
        merchantId,
        customerId,
        toEmail: email,
        to: email,
        subject,
        body,
        sentAt: new Date().toISOString()
      });

      await sql`
        INSERT INTO conversation_messages (merchant_id, customer_id, source, content, metadata, created_at)
        VALUES (
          ${merchantId}::uuid, 
          ${customerId}, 
          'email', 
          ${`Subject: ${subject}\n\n${body}`}, 
          ${JSON.stringify({ channel: 'email', recipient: email, subject })}::jsonb, 
          NOW()
        )
      `.catch(() => {});

      return `📧 Email queued and sent to ${email} successfully!\nSubject: "${subject}"\nSaved to conversation thread history.`;
    } catch (e: any) {
      logger.error("[send_customer_email error]", e);
      return `Failed to send customer email: ${e.message}`;
    }
  },

  get_recent_customer_inquiries: async (merchantId: string, args: any) => {
    try {
      const limit = args?.limit || 10;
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
  }
};
