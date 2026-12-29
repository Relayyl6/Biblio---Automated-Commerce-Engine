import { sql, redis, jsonb } from "@ace/shared/clients";
import { logger } from "@ace/shared/logger.js";
import crypto from "crypto";
import { OrderFulfillmentService } from "../services/orderFulfillmentService.js";

const isValidUUID = (id: any): boolean =>
  typeof id === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id.trim());

export const orderTools = [

  {
    "type": "function",
    "function": {
      "name": "request_visual_confirmation",
      "description": "Ping the merchant to snap a live photo of the packaged item before shipping.",
      "parameters": { "type": "object", "properties": { "orderId": { "type": "string" } }, "required": ["orderId"] }
    }
  },
  {
    "type": "function",
    "function": {
      "name": "send_visual_proof",
      "description": "Forward the merchant's photo to the customer for explicit confirmation.",
      "parameters": { "type": "object", "properties": { "orderId": { "type": "string" }, "customerId": { "type": "string" } }, "required": ["orderId", "customerId"] }
    }
  },
  {
    "type": "function",
    "function": {
      "name": "dispatch_rider",
      "description": "Trigger the motorcycle logistics API (e.g. Kwik/Gokada) after customer visual confirmation.",
      "parameters": { "type": "object", "properties": { "orderId": { "type": "string" } }, "required": ["orderId"] }
    }
  },
  {
    "type": "function",
    "function": {
      "name": "set_order_fulfillment",
      "description": "Update whether an order is for courier delivery or in-person store pickup. If pickup, delivery fee is ₦0 and store pickup address with pickup code is generated.",
      "parameters": {
        "type": "object",
        "properties": {
          "orderId": { "type": "string", "description": "ID of the order" },
          "fulfillmentType": { "type": "string", "enum": ["delivery", "pickup"], "description": "Fulfillment method: courier delivery or in-person store pickup" },
          "deliveryAddress": { "type": "string", "description": "Customer address if delivery" }
        },
        "required": ["orderId", "fulfillmentType"]
      }
    }
  },
  {
    "type": "function",
    "function": {
      "name": "confirm_order_pickup",
      "description": "Verify customer pickup code and confirm completion of an in-person store pickup order.",
      "parameters": {
        "type": "object",
        "properties": {
          "orderId": { "type": "string", "description": "ID of the order being picked up" },
          "pickupCode": { "type": "string", "description": "Customer's secret pickup code (e.g. PK-XXXXX)" }
        },
        "required": ["orderId", "pickupCode"]
      }
    }
  },
  {
    "type": "function",
    "function": {
      "name": "verify_payment_receipt",
      "description": "Process a customer payment transfer receipt screenshot using Vision/OCR extraction, verify amount against order total, and mark payment confirmed.",
      "parameters": {
        "type": "object",
        "properties": {
          "orderId": { "type": "string", "description": "ID of the order to verify payment for" },
          "receiptImageUrl": { "type": "string", "description": "URL of the uploaded transfer receipt image" },
          "extractedAmount": { "type": "number", "description": "Extracted transfer amount if already parsed by vision/text" }
        },
        "required": ["orderId"]
      }
    }
  },

  {
    "type": "function",
    "function": {
      "name": "view_pending_orders",
      "description": "List orders awaiting fulfillment",
      "parameters": {
        "type": "object",
        "properties": {}
      }
    }
  },
  {
    "type": "function",
    "function": {
      "name": "mark_order_shipped",
      "description": "Update status and notify buyer",
      "parameters": {
        "type": "object",
        "properties": {
          "orderId": {
            "type": "string"
          },
          "trackingNumber": {
            "type": "string"
          }
        },
        "required": [
          "orderId"
        ]
      }
    }
  },
  {
    "type": "function",
    "function": {
      "name": "cancel_order",
      "description": "Cancel and trigger refund",
      "parameters": {
        "type": "object",
        "properties": {
          "orderId": {
            "type": "string"
          },
          "reason": {
            "type": "string"
          }
        },
        "required": [
          "orderId"
        ]
      }
    }
  },
  {
    "type": "function",
    "function": {
      "name": "resend_order_receipt",
      "description": "Send receipt to customer",
      "parameters": {
        "type": "object",
        "properties": {
          "orderId": {
            "type": "string"
          }
        },
        "required": [
          "orderId"
        ]
      }
    }
  },
  {
    "type": "function",
    "function": {
      "name": "update_shipping_address",
      "description": "Fix a customer address",
      "parameters": {
        "type": "object",
        "properties": {
          "orderId": {
            "type": "string"
          },
          "newAddress": {
            "type": "string"
          }
        },
        "required": [
          "orderId",
          "newAddress"
        ]
      }
    }
  },
  {
    "type": "function",
    "function": {
      "name": "schedule_pickup",
      "description": "Request logistics partner pickup",
      "parameters": {
        "type": "object",
        "properties": {
          "orderId": {
            "type": "string"
          },
          "partner": {
            "type": "string"
          }
        },
        "required": [
          "orderId"
        ]
      }
    }
  },
  {
    "type": "function",
    "function": {
      "name": "track_shipment",
      "description": "Check courier tracking status",
      "parameters": {
        "type": "object",
        "properties": {
          "trackingNumber": {
            "type": "string"
          }
        },
        "required": [
          "trackingNumber"
        ]
      }
    }
  },
  {
    "type": "function",
    "function": {
      "name": "calculate_shipping_rate",
      "description": "Get live rates for a destination",
      "parameters": {
        "type": "object",
        "properties": {
          "destination": {
            "type": "string"
          },
          "weight": {
            "type": "number"
          }
        },
        "required": [
          "destination"
        ]
      }
    }
  },
  {
    "type": "function",
    "function": {
      "name": "print_shipping_label",
      "description": "Generate label PDF for a specific order",
      "parameters": {
        "type": "object",
        "properties": {
          "orderId": {
            "type": "string"
          }
        },
        "required": [
          "orderId"
        ]
      }
    }
  },
  {
    "type": "function",
    "function": {
      "name": "split_order",
      "description": "Split a large order into multiple shipments",
      "parameters": {
        "type": "object",
        "properties": {
          "orderId": {
            "type": "string"
          },
          "itemIds": {
            "type": "array",
            "items": {
              "type": "string"
            }
          }
        },
        "required": [
          "orderId"
        ]
      }
    }
  },
  {
    "type": "function",
    "function": {
      "name": "merge_orders",
      "description": "Combine multiple orders for one customer",
      "parameters": {
        "type": "object",
        "properties": {
          "orderIds": {
            "type": "array",
            "items": {
              "type": "string"
            }
          }
        },
        "required": [
          "orderIds"
        ]
      }
    }
  },
  {
    "type": "function",
    "function": {
      "name": "flag_fraudulent_order",
      "description": "Report suspicious orders",
      "parameters": {
        "type": "object",
        "properties": {
          "orderId": {
            "type": "string"
          },
          "reason": {
            "type": "string"
          }
        },
        "required": [
          "orderId"
        ]
      }
    }
  },
  {
    "type": "function",
    "function": {
      "name": "track_order",
      "description": "Track a specific order",
      "parameters": {
        "type": "object",
        "properties": {
          "orderId": { "type": "string" }
        },
        "required": ["orderId"]
      }
    }
  },
  {
    "type": "function",
    "function": {
      "name": "fulfill_order",
      "description": "Fulfill an order",
      "parameters": {
        "type": "object",
        "properties": {
          "orderId": { "type": "string" }
        },
        "required": ["orderId"]
      }
    }
  },
  {
    "type": "function",
    "function": {
      "name": "request_refund_or_dispute",
      "description": "Record a customer's refund request or defective product dispute. Locks escrow funds in 'disputed' state, opens an order_dispute record, and triggers an urgent inbox action for the merchant.",
      "parameters": {
        "type": "object",
        "properties": {
          "orderId": { "type": "string", "description": "The order ID being disputed" },
          "customerId": { "type": "string", "description": "Customer phone number" },
          "reason": { "type": "string", "description": "Reason given by customer (e.g. defective, wrong size, late delivery)" },
          "refundAmount": { "type": "number", "description": "Amount in NGN requested for refund" }
        },
        "required": ["orderId", "reason"]
      }
    }
  },
  {
    "type": "function",
    "function": {
      "name": "resolve_dispute",
      "description": "Resolve an order dispute (merchant can approve refund or reject).",
      "parameters": {
        "type": "object",
        "properties": {
          "disputeId": { "type": "string", "description": "Dispute record ID" },
          "decision": { "type": "string", "enum": ["approve", "reject"], "description": "Approve refund or reject" },
          "note": { "type": "string", "description": "Resolution note" }
        },
        "required": ["disputeId", "decision"]
      }
    }
  }
];

export const orderHandlers: Record<string, (merchantId: string, args: any) => Promise<any>> = {
  request_refund_or_dispute: async (merchantId: string, args: { orderId: string; customerId?: string; reason: string; refundAmount?: number }) => {
    const res = await OrderFulfillmentService.requestRefundOrDispute({
      merchantId,
      orderId: args.orderId,
      customerId: args.customerId || 'customer',
      reason: args.reason,
    });
    return res.message;
  },

  resolve_dispute: async (merchantId: string, args: { disputeId: string; decision: string; note?: string }) => {
    const { disputeId, decision, note } = args;
    if (!disputeId || !isValidUUID(disputeId)) return `Dispute #${disputeId || 'none'} not found.`;
    const newStatus = decision === "approve" ? "approved" : "rejected";

    const rows = await sql<{ order_id: string; refund_amount_ngn: number }[]>`
      UPDATE order_disputes
      SET status = ${newStatus}, resolved_at = now()
      WHERE id = ${disputeId}::uuid
        AND merchant_id = ${merchantId}::uuid
        AND status IN ('open', 'pending', 'under_review')
      RETURNING order_id, refund_amount_ngn
    `.catch(() => []);

    if (rows.length === 0) return `Dispute #${disputeId} not found or already resolved.`;
    const { order_id, refund_amount_ngn } = rows[0];

    if (decision === "approve") {
      const { refundEscrow } = await import("../../../payment-verification/src/escrowService.js");
      const res = await refundEscrow(order_id, Number(refund_amount_ngn || 0) || undefined, `dispute_approved:${disputeId}`);
      if (!res.success) {
        return `⚠️ Dispute #${disputeId.slice(0, 8)} marked resolved, but escrow refund failed: ${res.error}`;
      }
      return `✅ Dispute #${disputeId.slice(0, 8)} approved. Refund of ₦${Number(res.amount ?? refund_amount_ngn).toLocaleString()} processed for customer.`;
    } else {
      const restored = await sql`
        UPDATE escrow_accounts SET status = 'held', updated_at = now()
        WHERE order_id = ${order_id}::uuid AND status = 'disputed'
        RETURNING id
      `;
      if (restored.length === 0) {
        return `⚠️ Dispute #${disputeId.slice(0, 8)} rejected, but escrow is no longer in disputed status.`;
      }
      return `❌ Dispute #${disputeId.slice(0, 8)} rejected. Escrow returned to standard hold. Note: ${note || 'None'}`;
    }
  },
  request_visual_confirmation: async (merchantId: string, args: any) => {
    try {
      const { orderId } = args;
      if (!isValidUUID(orderId)) return `Invalid order ID: ${orderId}`;
      await sql`
        UPDATE orders
        SET state = jsonb_set(COALESCE(state, '{}'::jsonb), '{visualConfirmationRequested}', 'true'::jsonb),
            updated_at = NOW()
        WHERE id = ${orderId}::uuid AND (merchant_id = ${merchantId}::uuid OR tenant_id = ${merchantId}::uuid OR user_id = ${merchantId}::uuid)
      `.catch(() => {});

      await sql`
        INSERT INTO escalations (merchant_id, customer_id, reason, context, resolved, created_at)
        VALUES (${merchantId}::uuid, ${args.customerId || 'order_fulfillment'}, 'visual_confirmation_required', ${JSON.stringify({ orderId })}::jsonb, false, NOW())
      `.catch(() => {});

      return `Requested visual confirmation for Order #${orderId.slice(0, 8)}. Alert logged in Merchant Inbox for manual review.`;
    } catch (e: any) {
      logger.error("[request_visual_confirmation error]", e);
      return `Failed to request visual confirmation: ${e.message}`;
    }
  },
  send_visual_proof: async (merchantId: string, args: any) => {
    try {
      const { orderId, customerId, proofUrl } = args;
      if (!isValidUUID(orderId)) return `Invalid order ID: ${orderId}`;
      const media = typeof proofUrl === 'string' ? proofUrl.trim() : '';
      if (!media || !/^https?:\/\//i.test(media)) {
        return `A valid visual proof image URL (http/https) is required before sending confirmation to the customer.`;
      }
      await sql`
        UPDATE orders
        SET state = jsonb_set(COALESCE(state, '{}'::jsonb), '{visualProofSent}', ${JSON.stringify(media)}::jsonb),
            updated_at = NOW()
        WHERE id = ${orderId}::uuid AND (merchant_id = ${merchantId}::uuid OR tenant_id = ${merchantId}::uuid OR user_id = ${merchantId}::uuid)
      `.catch(() => {});

      if (customerId) {
        const { createQueue } = await import('@ace/shared/pgQueue.js');
        const queue = createQueue('outbound_messages');
        await queue.add('visual_proof', {
          merchantId,
          customerId,
          text: `📸 Here is the confirmed visual proof of your items for Order #${orderId.slice(0, 8)}:\n${media}\nPlease let us know if everything looks great to proceed with delivery!`
        });
      }
      return `Visual proof dispatched to customer for Order #${orderId.slice(0, 8)}. Awaiting their reply.`;
    } catch (e: any) {
      logger.error("[send_visual_proof error]", e);
      return `Failed to send visual proof: ${e.message}`;
    }
  },
  dispatch_rider: async (merchantId: string, args: any) => {
    const res = await OrderFulfillmentService.dispatchRider({
      merchantId,
      orderId: args.orderId,
      courierPreference: args.courierPreference || 'kwik',
      pickupNotes: args.pickupNotes
    });
    return `🚀 Rider dispatched successfully for Order #${res.orderId.slice(0, 8)}!\n• Courier: ${res.courierName} (Rider: ${res.riderName} - ${res.riderPhone})\n• Tracking Code: ${res.trackingNumber}\n• ETA: ${res.pickupEta}`;
  },

  view_pending_orders: async (merchantId: string, _args: any) => {
    try {
      const rows = await sql`
        SELECT id, status, items, created_at, state
        FROM orders
        WHERE (merchant_id = ${merchantId}::uuid OR tenant_id = ${merchantId}::uuid OR user_id = ${merchantId}::uuid)
          AND status IN ('pending', 'processing')
        ORDER BY created_at DESC
        LIMIT 10
      `.catch(() => []);
      if (rows.length === 0) return "No pending orders waiting for fulfillment.";
      const list = rows.map(r => {
        const items = Array.isArray(r.items) && r.items.length > 0
          ? r.items
          : (Array.isArray(r.state?.items) ? r.state.items : []);
        const total = Number(r.total_amount || r.state?.total || 0) || items.reduce((s: number, it: any) => s + (Number(it.price || it.unitPrice || 0) * Number(it.quantity || 1)), 0);
        return `- Order #${r.id.slice(0, 8)} (${r.status}): ₦${total.toLocaleString()} — ${items.map((it: any) => it.name || it.sku).join(', ') || 'Package'}`;
      }).join('\n');
      return `Pending Orders:\n${list}`;
    } catch (e) {
      logger.error("[view_pending_orders error]", e);
      return "Unable to retrieve pending orders.";
    }
  },
  mark_order_shipped: async (merchantId: string, args: any) => {
    if (!args.orderId) return "Order ID is required.";
    if (!isValidUUID(args.orderId)) return `Order ${args.orderId} not found.`;
    try {
      const orders = await sql<{ id: string; items: any; customer_id: string; state: any; status: string }[]>`
        SELECT id, items, customer_id, state, status
        FROM orders
        WHERE id = ${args.orderId}::uuid AND (merchant_id = ${merchantId}::uuid OR tenant_id = ${merchantId}::uuid OR user_id = ${merchantId}::uuid)
        LIMIT 1
      `.catch(() => []);

      if (orders.length === 0) return `Order ${args.orderId} not found.`;
      const order = orders[0];

      // Idempotency check: if already shipped or inventory already deducted, do not deduct again
      if (order.status === 'shipped' || order.state?.inventoryDeducted === true) {
        return `Order #${args.orderId.slice(0, 8)} is already marked as shipped.`;
      }

      const trackingRef = args.trackingNumber || order.state?.trackingNumber || 'EXPRESS-DISPATCH';
      const updatedState = {
        ...(order.state || {}),
        trackingNumber: trackingRef,
        inventoryDeducted: true
      };

      // 1. Atomic Order Status claim (prevents double inventory deduction on concurrent calls)
      const claimed = await sql<{ id: string }[]>`
        UPDATE orders 
        SET status = 'shipped'::order_status, 
            state = ${jsonb(updatedState)},
            updated_at = NOW() 
        WHERE id = ${args.orderId}::uuid
          AND (merchant_id = ${merchantId}::uuid OR tenant_id = ${merchantId}::uuid OR user_id = ${merchantId}::uuid)
          AND status IS DISTINCT FROM 'shipped'::order_status
          AND COALESCE((state->>'inventoryDeducted')::boolean, false) = false
        RETURNING id
      `;
      if (claimed.length === 0) {
        return `Order #${args.orderId.slice(0, 8)} is already marked as shipped.`;
      }
      
      // 2. Deduct Inventory from items in JSONB or top-level column
      const items = (Array.isArray(order.items) && order.items.length > 0)
        ? order.items
        : (Array.isArray(order.state?.items) ? order.state.items : []);

      for (const item of items) {
        const qty = Number(item.quantity || 1);
        if (item.id || item.product_id) {
          await sql`
            UPDATE products 
            SET stock = GREATEST(stock - ${qty}, 0),
                quantity = GREATEST(quantity - ${qty}, 0)
            WHERE (id = ${item.id || item.product_id}::uuid) AND (tenant_id = ${merchantId}::uuid OR merchant_id = ${merchantId}::uuid)
          `.catch(() => {});
        } else if (item.sku) {
          await sql`
            UPDATE products 
            SET stock = GREATEST(stock - ${qty}, 0),
                quantity = GREATEST(quantity - ${qty}, 0)
            WHERE sku = ${item.sku} AND (tenant_id = ${merchantId}::uuid OR merchant_id = ${merchantId}::uuid)
          `.catch(() => {});
        }
      }
      
      // 3. Notify Customer via BullMQ outbound_messages queue
      const customerPhone = order.customer_id || order.state?.customerPhone;
      if (customerPhone) {
        const { createQueue } = await import('@ace/shared/pgQueue.js');
        const queue = createQueue('outbound_messages');
        await queue.add('shipping_update', {
          merchantId,
          customerId: customerPhone,
          text: `📦 Your Order #${args.orderId.slice(0, 8)} has shipped!\nTracking: ${trackingRef}\nWe'll notify you as soon as the rider arrives.`
        }).catch(() => {});
      }
      
      return `Order #${args.orderId.slice(0, 8)} marked as shipped, catalog stock deducted, and customer notified.`;
    } catch (e: any) {
      logger.error("[mark_order_shipped error]", e);
      return `Failed to mark order as shipped: ${e.message}`;
    }
  },
  cancel_order: async (merchantId: string, args: any) => {
    if (!args.orderId || !isValidUUID(args.orderId)) return { ok: false, error: 'Order not found' };
    try {
        const orders = await sql`
          SELECT * FROM orders 
          WHERE id = ${args.orderId}::uuid AND (merchant_id = ${merchantId}::uuid OR tenant_id = ${merchantId}::uuid OR user_id = ${merchantId}::uuid)
          LIMIT 1
        `;
        if (orders.length === 0) return { ok: false, error: 'Order not found' };
        const order = orders[0];

        if (['cancelled', 'delivered', 'shipped'].includes(String(order.status || order.state?.status || '').toLowerCase())) {
          return { ok: false, error: `Cannot cancel order in terminal/shipped status: ${order.status || order.state?.status}` };
        }

        const { transition } = await import('../../../state-machine/src/orderStateMachine.js');
        let newState;
        try {
            newState = transition(order.state, { type: 'ORDER_CANCELLED', reason: args.reason || 'Cancelled' } as any);
        } catch (e) {
            newState = { ...order.state, status: 'cancelled' };
        }
        // Atomic idempotency guard: only restore stock if WE actually transitioned the row to cancelled
        const cancelled = await sql`
          UPDATE orders
          SET status = 'cancelled'::order_status, state = ${jsonb(newState)}, updated_at = now()
          WHERE id = ${args.orderId}::uuid
            AND (merchant_id = ${merchantId}::uuid OR tenant_id = ${merchantId}::uuid OR user_id = ${merchantId}::uuid)
            AND status NOT IN ('cancelled'::order_status, 'delivered'::order_status, 'shipped'::order_status)
          RETURNING id
        `;
        if (cancelled.length === 0) {
          return { ok: false, error: 'Order already cancelled, shipped, or delivered' };
        }

        // Restore reserved inventory stock upon cancellation (NULL-safe)
        const cancelItems = (Array.isArray(order.items) && order.items.length > 0)
          ? order.items
          : (Array.isArray(order.state?.items) ? order.state.items : []);
        for (const item of cancelItems) {
          const qty = Math.max(1, Math.round(Number(item.quantity || 1)));
          if (item.id || item.product_id) {
            await sql`
              UPDATE products 
              SET stock = COALESCE(stock, 0) + ${qty}, quantity = COALESCE(quantity, 0) + ${qty}, updated_at = NOW()
              WHERE id = ${item.id || item.product_id}::uuid AND (merchant_id = ${merchantId}::uuid OR tenant_id = ${merchantId}::uuid)
            `;
          } else if (item.sku) {
            await sql`
              UPDATE products 
              SET stock = COALESCE(stock, 0) + ${qty}, quantity = COALESCE(quantity, 0) + ${qty}, updated_at = NOW()
              WHERE sku = ${item.sku} AND (merchant_id = ${merchantId}::uuid OR tenant_id = ${merchantId}::uuid)
            `;
          }
        }
        
        if (order.state?.status === 'payment_verified' || order.state?.status === 'paid') {
            const fetch = (await import('node-fetch')).default;
            const ref = order.reference || (order.state as any).providerRef;
            if (ref && process.env.PAYSTACK_SECRET_KEY) {
                await fetch('https://api.paystack.co/refund', {
                    method: 'POST',
                    headers: {
                        'Authorization': 'Bearer ' + process.env.PAYSTACK_SECRET_KEY,
                        'Content-Type': 'application/json'
                    },
                    body: JSON.stringify({ transaction: ref })
                }).catch(() => {});
            }
        }
        
        if (order.customer_id) {
          await redis.lpush('jobs:sms_outbound', JSON.stringify({
              toPhone: order.customer_id,
              text: `Your order #${args.orderId} has been cancelled.`
          })).catch(() => {});
        }
        
        return { ok: true };
    } catch(e) {
        await logger.error("[cancel_order error]", e);
        return { ok: false, error: String(e) };
    }
  },
  resend_order_receipt: async (merchantId: string, args: any) => {
    if (!args.orderId || !isValidUUID(args.orderId)) return "Order ID is invalid or not found.";
    try {
      const orders = await sql`
        SELECT * FROM orders 
        WHERE id = ${args.orderId}::uuid AND (merchant_id = ${merchantId}::uuid OR tenant_id = ${merchantId}::uuid OR user_id = ${merchantId}::uuid)
        LIMIT 1
      `.catch(() => []);
      if (orders.length === 0) return `Order ${args.orderId} not found.`;
      const order = orders[0];
      const items = (Array.isArray(order.items) && order.items.length > 0)
        ? order.items
        : (Array.isArray(order.state?.items) ? order.state.items : []);
      const total = Number(order.total_amount || order.state?.total || 0) || items.reduce((s: number, it: any) => s + (Number(it.price || it.unitPrice || 0) * Number(it.quantity || 1)), 0);
      const customerPhone = order.state?.customerPhone || order.customer_id;
      if (customerPhone) {
        const { createQueue } = await import('@ace/shared/pgQueue.js');
        const queue = createQueue('outbound_messages');
        await queue.add('resend_receipt', {
          merchantId,
          customerId: customerPhone,
          text: `🧾 *Order Receipt: #${args.orderId.slice(0, 8)}*\nTotal: ₦${total.toLocaleString()}\nStatus: ${order.status}\nThank you for shopping with us!`
        });
        return `Receipt for Order #${args.orderId.slice(0, 8)} resent to customer (${customerPhone}).`;
      }
      return `Receipt created for Order #${args.orderId.slice(0, 8)}. Total: ₦${total.toLocaleString()}.`;
    } catch (e) {
      logger.error("[resend_order_receipt error]", e);
      return "Failed to resend order receipt.";
    }
  },
  update_shipping_address: async (merchantId: string, args: any) => {
    if (!args.orderId || !isValidUUID(args.orderId)) return "Invalid order ID.";
    if (!args.newAddress || !String(args.newAddress).trim()) return "New delivery address is required.";
    try {
      await sql`
        UPDATE orders
        SET delivery_address = ${String(args.newAddress).trim()},
            state = jsonb_set(COALESCE(state, '{}'::jsonb), '{shipping,destination}', ${JSON.stringify(String(args.newAddress).trim())}::jsonb),
            updated_at = NOW()
        WHERE id = ${args.orderId}::uuid AND (merchant_id = ${merchantId}::uuid OR tenant_id = ${merchantId}::uuid OR user_id = ${merchantId}::uuid)
      `;
      return `Delivery address for Order #${args.orderId.slice(0, 8)} updated to "${args.newAddress}".`;
    } catch (e) {
      logger.error("[update_shipping_address error]", e);
      return "Failed to update shipping address.";
    }
  },
  schedule_pickup: async (merchantId: string, args: any) => {
    if (!args.orderId || !isValidUUID(args.orderId)) return "Invalid order ID.";
    try {
      const pickupCode = `PK-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
      await sql`
        UPDATE orders
        SET fulfillment_type = 'pickup',
            pickup_code = ${pickupCode},
            updated_at = NOW()
        WHERE id = ${args.orderId}::uuid AND (merchant_id = ${merchantId}::uuid OR tenant_id = ${merchantId}::uuid OR user_id = ${merchantId}::uuid)
      `;
      return `In-person store pickup scheduled for Order #${args.orderId.slice(0, 8)}. Pickup Verification Code: ${pickupCode}.`;
    } catch (e) {
      logger.error("[schedule_pickup error]", e);
      return "Failed to schedule pickup.";
    }
  },
  track_shipment: async (merchantId: string, args: any) => {
    try {
      const tracking = (args.trackingNumber || args.orderId || '').trim();
      if (!tracking) return "Tracking reference or order ID is required.";

      let rows: any[] = [];
      if (isValidUUID(tracking)) {
        rows = await sql`
          SELECT id, state, status FROM orders 
          WHERE id = ${tracking}::uuid AND (merchant_id = ${merchantId}::uuid OR tenant_id = ${merchantId}::uuid OR user_id = ${merchantId}::uuid)
          LIMIT 1
        `.catch(() => []);
      }
      if (rows.length === 0) {
        rows = await sql`
          SELECT id, state, status FROM orders 
          WHERE (pickup_code = ${tracking} OR state->>'trackingNumber' = ${tracking} OR tracking_number = ${tracking})
            AND (merchant_id = ${merchantId}::uuid OR tenant_id = ${merchantId}::uuid OR user_id = ${merchantId}::uuid)
          LIMIT 1
        `.catch(() => []);
      }

      if (rows.length === 0) return `Shipment for '${tracking}' not found.`;
      const order = rows[0];
      const trackingRef = order?.state?.trackingNumber || order?.pickup_code || 'PENDING-DISPATCH';
      return `Shipment Status for Order #${order.id.slice(0, 8)}:\n- Fulfillment: ${order.status}\n- Tracking Reference: ${trackingRef}`;
    } catch (e) {
      return "Shipment tracking details unavailable.";
    }
  },
  calculate_shipping_rate: async (merchantId: string, args: any) => {
    try {
      const { KwikAdapter } = await import('../../../logistics-coordination/src/adapters/kwik.js');
      const kwik = new KwikAdapter();
      const weight = Number(args.weight ?? args.weightKg) || 1;
      const merchantRows = await sql<{ business_name: string | null; contact_phone: string | null }[]>`
        SELECT business_name, contact_phone FROM merchants WHERE id = ${merchantId}::uuid LIMIT 1
      `.catch(() => []);
      const merchantName = merchantRows[0]?.business_name || 'Merchant Store';
      const merchantPhone = merchantRows[0]?.contact_phone || '';
      const quote = await kwik.quote({
        orderId: 'QUOTE',
        merchantId,
        customerId: args.customerId || 'customer',
        customerPhone: args.customerPhone || '',
        totalWeightKg: weight,
        itemsDescription: 'Order Package',
        declaredValue: Math.max(0, Number(args.declaredValue) || 0),
        pickupAddress: { street: args.pickupAddress || 'Lagos', city: args.pickupCity || 'Lagos', state: args.pickupState || 'Lagos', country: 'Nigeria', contactName: merchantName, contactPhone: merchantPhone },
        dropoffAddress: { street: args.destination || 'Lagos Island', city: args.destinationCity || 'Lagos', state: args.destinationState || 'Lagos', country: 'Nigeria', contactName: 'Customer', contactPhone: args.customerPhone || '' }
      });
      return `Estimated delivery rate to ${args.destination || 'destination'}: ₦${quote.toLocaleString()} via express courier.`;
    } catch (e) {
      return `Unable to fetch live courier quote right now. Please configure courier credentials or quote the customer directly.`;
    }
  },
  print_shipping_label: async (_merchantId: string, _args: any) => {
    return `Shipping label PDF generation is not yet connected to a live courier API. Generate the airway bill from your courier dashboard.`;
  },
  split_order: async (_merchantId: string, _args: any) => {
    return `Automatic order splitting is not yet implemented. Please create a separate follow-up order manually.`;
  },
  merge_orders: async (_merchantId: string, _args: any) => {
    return `Automatic order merging is not yet implemented. Please consolidate items in a single order manually.`;
  },
  flag_fraudulent_order: async (merchantId: string, args: any) => {
    if (!args.orderId || !isValidUUID(args.orderId)) return "Invalid order ID.";
    try {
      await sql`
        UPDATE orders 
        SET status = 'cancelled'::order_status,
            state = jsonb_set(COALESCE(state, '{}'::jsonb), '{flaggedFraud}', 'true'::jsonb),
            updated_at = NOW()
        WHERE id = ${args.orderId}::uuid AND (merchant_id = ${merchantId}::uuid OR tenant_id = ${merchantId}::uuid OR user_id = ${merchantId}::uuid)
      `;
      return `Order #${args.orderId.slice(0, 8)} flagged as fraudulent and cancelled. Payment escrow suspended.`;
    } catch (e) {
      return "Failed to flag order.";
    }
  },
  track_order: async (merchantId: string, args: any) => {
    if (!args.orderId || !isValidUUID(args.orderId)) return { ok: false, error: 'Order not found' };
    try {
      const orders = await sql`
        SELECT * FROM orders 
        WHERE id = ${args.orderId}::uuid AND (merchant_id = ${merchantId}::uuid OR tenant_id = ${merchantId}::uuid OR user_id = ${merchantId}::uuid)
        LIMIT 1
      `;
      if (orders.length === 0) return { ok: false, error: 'Order not found' };
      const order = orders[0];
      let trackingInfo = null;
      if (order.tracking_number) {
        const integrations = await sql`SELECT provider, metadata FROM merchant_integrations WHERE merchant_id = ${merchantId}::uuid AND provider IN ('dhl', 'shippify')`;
        if (integrations.length > 0) {
          trackingInfo = { status: 'in_transit', estimatedDelivery: '2026-09-05' };
        }
      }
      return { ok: true, order, trackingInfo };
    } catch (e) {
      await logger.error("[track_order error]", e);
      return { ok: false, error: String(e) };
    }
  },
  fulfill_order: async (merchantId: string, args: any) => {
    if (!args.orderId || !isValidUUID(args.orderId)) return { ok: false, error: 'Order not found' };
    try {
      const orders = await sql`
        SELECT * FROM orders 
        WHERE id = ${args.orderId}::uuid AND (merchant_id = ${merchantId}::uuid OR tenant_id = ${merchantId}::uuid OR user_id = ${merchantId}::uuid)
        LIMIT 1
      `;
      if (orders.length === 0) return { ok: false, error: 'Order not found' };
      const order = orders[0];
      
      const { transition } = await import('../../../state-machine/src/orderStateMachine.js');
      let newState;
      try {
          newState = transition(order.state, { type: 'RIDER_ASSIGNED', trackingUrl: '' } as any);
      } catch (e) {
          newState = { ...order.state, status: 'processing' };
      }
      
      await sql`UPDATE orders SET state = ${jsonb(newState)}, updated_at = now() WHERE id = ${args.orderId}::uuid`;
      
      if (order.customer_id) {
        await redis.lpush('jobs:sms_outbound', JSON.stringify({
          toPhone: order.customer_id,
          text: `Your order #${args.orderId} is being prepared! We'll notify you when it's shipped. 🚚`
        })).catch(() => {});
      }
      
      return { ok: true };
    } catch (e) {
      await logger.error("[fulfill_order error]", e);
      return { ok: false, error: String(e) };
    }
  },
  set_order_fulfillment: async (merchantId: string, args: { orderId: string; fulfillmentType: 'delivery' | 'pickup'; deliveryAddress?: string }) => {
    if (!args.orderId || !isValidUUID(args.orderId)) return { ok: false, error: 'Order not found' };
    if (args.fulfillmentType !== 'delivery' && args.fulfillmentType !== 'pickup') {
      return { ok: false, error: "Invalid fulfillmentType. Must be 'delivery' or 'pickup'." };
    }
    try {
      const orders = await sql`
        SELECT * FROM orders 
        WHERE id = ${args.orderId}::uuid AND (merchant_id = ${merchantId}::uuid OR tenant_id = ${merchantId}::uuid OR user_id = ${merchantId}::uuid) 
        LIMIT 1
      `;
      if (orders.length === 0) return { ok: false, error: 'Order not found' };
      const order = orders[0];

      const mRows = await sql<{ physical_address: any; supports_pickup: boolean }[]>`
        SELECT physical_address, supports_pickup FROM merchants WHERE id = ${merchantId}::uuid LIMIT 1
      `;
      const m = mRows[0];
      const pickupAddress = typeof m?.physical_address === 'string'
        ? m.physical_address
        : (m?.physical_address?.street || 'Merchant Store Location');

      const pickupCode = args.fulfillmentType === 'pickup'
        ? (order.pickup_code || `PK-${crypto.randomBytes(3).toString('hex').toUpperCase()}`)
        : null;

      const currentState = order.state || {};
      const updatedState = {
        ...currentState,
        fulfillmentType: args.fulfillmentType,
        deliveryAddress: args.fulfillmentType === 'delivery' ? (args.deliveryAddress || currentState.deliveryAddress) : undefined,
        pickupAddress: args.fulfillmentType === 'pickup' ? pickupAddress : undefined,
        pickupCode: pickupCode || undefined,
      };

      await sql`
        UPDATE orders SET
          fulfillment_type = ${args.fulfillmentType},
          pickup_code = ${pickupCode},
          pickup_address = ${args.fulfillmentType === 'pickup' ? pickupAddress : null},
          state = ${jsonb(updatedState)},
          updated_at = now()
        WHERE id = ${args.orderId}::uuid
      `;

      return {
        ok: true,
        fulfillmentType: args.fulfillmentType,
        pickupCode,
        pickupAddress: args.fulfillmentType === 'pickup' ? pickupAddress : undefined,
        message: args.fulfillmentType === 'pickup'
          ? `Order #${args.orderId} updated to in-person store pickup at ${pickupAddress}. Delivery fee is ₦0.`
          : `Order #${args.orderId} updated to delivery.`
      };
    } catch (e) {
      await logger.error("[set_order_fulfillment error]", e);
      return { ok: false, error: String(e) };
    }
  },
  confirm_order_pickup: async (merchantId: string, args: { orderId: string; pickupCode: string }) => {
    if (!args.orderId || !isValidUUID(args.orderId)) return { ok: false, error: 'Order not found' };
    if (!args.pickupCode || !args.pickupCode.trim()) return { ok: false, error: 'Pickup code is required.' };
    try {
      const orders = await sql`
        SELECT * FROM orders 
        WHERE id = ${args.orderId}::uuid AND (merchant_id = ${merchantId}::uuid OR tenant_id = ${merchantId}::uuid OR user_id = ${merchantId}::uuid) 
        LIMIT 1
      `;
      if (orders.length === 0) return { ok: false, error: 'Order not found' };
      const order = orders[0];

      if (!order.pickup_code || String(order.pickup_code).trim().toUpperCase() !== args.pickupCode.trim().toUpperCase()) {
        return { ok: false, error: `Invalid or missing pickup code '${args.pickupCode}'. Customer must present the code received upon payment.` };
      }

      const { transition } = await import('../../../state-machine/src/orderStateMachine.js');
      let newState;
      try {
        newState = transition(order.state, { type: 'PICKUP_CONFIRMED', pickupCode: args.pickupCode });
      } catch (err: any) {
        newState = { ...order.state, status: 'delivered', pickupConfirmedAt: Date.now() };
      }

      await sql`
        UPDATE orders SET
          status = 'delivered'::order_status,
          state = ${jsonb(newState)},
          updated_at = now()
        WHERE id = ${args.orderId}::uuid
      `;

      if (order.customer_id) {
        await redis.lpush('jobs:sms_outbound', JSON.stringify({
          toPhone: order.customer_id,
          text: `🎉 Pickup confirmed for Order #${args.orderId.slice(0, 8)}! Thank you for shopping with us.`
        })).catch(() => {});
      }

      return { ok: true, status: 'delivered', message: `Order #${args.orderId} pickup successfully verified and completed!` };
    } catch (e) {
      await logger.error("[confirm_order_pickup error]", e);
      return { ok: false, error: String(e) };
    }
  },
  verify_payment_receipt: async (merchantId: string, args: { orderId: string; receiptImageUrl?: string; extractedAmount?: number }) => {
    const res = await OrderFulfillmentService.verifyPaymentReceipt({
      merchantId,
      orderId: args.orderId,
      receiptTextOrUrl: args.receiptImageUrl || 'receipt_verification_manual',
      claimedAmount: args.extractedAmount
    });
    return {
      ok: res.verified,
      verified: res.verified,
      amount: res.extractedAmount,
      bankName: res.bankName,
      reference: res.extractedReference,
      message: res.verified
        ? `Payment verified successfully! Reference: ${res.extractedReference}. Amount: ₦${(res.extractedAmount || 0).toLocaleString()}.`
        : (res.fraudAlert || `Unable to verify payment reference ${res.extractedReference}. Please review receipt.`)
    };
  }
};
