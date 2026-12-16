import { logger } from "@ace/shared/logger.js";
import crypto from "crypto";
import { analyticsHandlers } from "./tools/analyticsTools.js";
import { bookingHandlers } from "./tools/bookingTools.js";
import { crmHandlers } from "./tools/crmTools.js";
import { financeHandlers } from "./tools/financeTools.js";
import { integrationHandlers } from "./tools/integrationTools.js";
import { inventoryHandlers } from "./tools/inventoryTools.js";
import { marketingHandlers } from "./tools/marketingTools.js";
import { negotiationHandlers } from "./tools/negotiationTools.js";
import { orderHandlers } from "./tools/orderTools.js";
import { settingsHandlers } from "./tools/settingsTools.js";
import { adminHandlers } from "./tools/adminTools.js";
import { executeAutonomousTaskTool } from "./tools/autonomousTaskTools.js";
import { handleWatchTaskTool } from "./tools/watchTaskTools.js";

const watchTaskHandlers: Record<string, (merchantId: string, args: any) => Promise<any>> = {
  create_watch_task: async (merchantId, args) => handleWatchTaskTool('create_watch_task', args, { merchantId, customerId: args.customer_id || 'merchant_inquiry' }),
  list_watch_tasks: async (merchantId, args) => handleWatchTaskTool('list_watch_tasks', args, { merchantId, customerId: args.customer_id || '' }),
  update_watch_task: async (merchantId, args) => handleWatchTaskTool('update_watch_task', args, { merchantId, customerId: args.customer_id || '' }),
  cancel_watch_task: async (merchantId, args) => handleWatchTaskTool('cancel_watch_task', args, { merchantId, customerId: args.customer_id || '' }),
  match_inventory: async (merchantId, args) => handleWatchTaskTool('match_inventory', args, { merchantId, customerId: '' }),
  notify_customer: async (merchantId, args) => handleWatchTaskTool('notify_customer', args, { merchantId, customerId: args.customer_id || '' }),
};

const autonomousTaskHandlers: Record<string, (merchantId: string, args: any) => Promise<any>> = {
  schedule_background_monitoring_task: async (merchantId, args) => {
    return await executeAutonomousTaskTool('schedule_background_monitoring_task', args, { merchantId });
  },
  manage_background_tasks: async (merchantId, args) => {
    return await executeAutonomousTaskTool('manage_background_tasks', args, { merchantId });
  },
  real_time_research_and_facts: async (merchantId, args) => {
    return await executeAutonomousTaskTool('real_time_research_and_facts', args, { merchantId });
  },
  commercial_writing_and_editing: async (merchantId, args) => {
    return await executeAutonomousTaskTool('commercial_writing_and_editing', args, { merchantId });
  },
  catalog_visuals_and_staging: async (merchantId, args) => {
    return await executeAutonomousTaskTool('catalog_visuals_and_staging', args, { merchantId });
  },
  merchant_math_margins_and_code: async (merchantId, args) => {
    return await executeAutonomousTaskTool('merchant_math_margins_and_code', args, { merchantId });
  },
  planning_and_brainstorming: async (merchantId, args) => {
    return await executeAutonomousTaskTool('planning_and_brainstorming', args, { merchantId });
  },
};

const rawToolHandlers: Record<string, (merchantId: string, args: any) => Promise<any>> = {
  ...analyticsHandlers,
  ...bookingHandlers,
  ...crmHandlers,
  ...financeHandlers,
  ...integrationHandlers,
  ...inventoryHandlers,
  ...marketingHandlers,
  ...negotiationHandlers,
  ...orderHandlers,
  ...settingsHandlers,
  ...adminHandlers,
  ...autonomousTaskHandlers,
  ...watchTaskHandlers,
};

export const BLOCKED_AGENT_FINANCIAL_TOOLS = new Set([
  'verify_payment_receipt',
  'refund_customer',
  'cancel_order',
  'resolve_dispute',
  'create_subaccount',
  'generate_api_key',
  'request_payout',
  'log_cash_payment',
  'flag_fraudulent_order',
  'dispatch_rider',
  'mark_order_shipped',
]);

export const toolHandlers: Record<string, (merchantId: string, args: any) => Promise<any>> = Object.fromEntries(
  Object.entries(rawToolHandlers).map(([name, fn]) => {
    if (BLOCKED_AGENT_FINANCIAL_TOOLS.has(name)) {
      return [
        name,
        async (merchantId: string) => {
          logger.warn(`[SecurityGate] Blocked unsafe AI tool call '${name}' for merchant ${merchantId}`);
          return {
            ok: false,
            success: false,
            error: `Tool '${name}' is blocked for autonomous AI execution. Use the authenticated dashboard or webhook flow.`,
          };
        },
      ];
    }
    return [name, fn];
  }),
);
