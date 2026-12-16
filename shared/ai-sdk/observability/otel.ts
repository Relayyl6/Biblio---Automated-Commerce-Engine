import { trace, SpanStatusCode, type Span } from '@opentelemetry/api';
import { BasicTracerProvider, SimpleSpanProcessor, ConsoleSpanExporter } from '@opentelemetry/sdk-trace-base';
import { sql } from '@ace/shared/clients';
import { logger } from '@ace/shared/logger.js';

const TRACER_NAME = 'ace-agentic-layer';

let tracerProviderInitialized = false;

export function initAgentTelemetry(): void {
  if (tracerProviderInitialized) return;
  tracerProviderInitialized = true;
  try {
    const processors =
      process.env.OTEL_CONSOLE_EXPORT === 'true'
        ? [new SimpleSpanProcessor(new ConsoleSpanExporter())]
        : [];
    const provider = new BasicTracerProvider({ spanProcessors: processors });
    trace.setGlobalTracerProvider(provider);
  } catch (err) {
    logger.warn('[ai-sdk/otel] Failed to register BasicTracerProvider', {
      err: err instanceof Error ? err.message : String(err),
    });
  }
}

export function getAgentTracer() {
  initAgentTelemetry();
  return trace.getTracer(TRACER_NAME, '2.0.0');
}

export async function withAgentSpan<T>(
  name: string,
  attributes: Record<string, string | number | boolean>,
  fn: (span: Span) => Promise<T>,
): Promise<T> {
  const tracer = getAgentTracer();
  return tracer.startActiveSpan(name, { attributes }, async (span) => {
    try {
      const result = await fn(span);
      span.setStatus({ code: SpanStatusCode.OK });
      return result;
    } catch (err) {
      span.recordException(err as Error);
      span.setStatus({
        code: SpanStatusCode.ERROR,
        message: err instanceof Error ? err.message : String(err),
      });
      throw err;
    } finally {
      span.end();
    }
  });
}

export interface CostBudgetCheck {
  allowed: boolean;
  orderCostUsd: number;
  dailyGlobalCostUsd: number;
  reason?: string;
}

/**
 * Checks per-order and global daily USD spend caps against `order_agent_traces`.
 * Fires an operational warning when budgets are breached so runaway loops halt cleanly.
 */
export async function checkSupervisorCostBudgets(orderId: string): Promise<CostBudgetCheck> {
  const perOrderCapUsd = Number(process.env.SUPERVISOR_ORDER_COST_CAP_USD || 0.25);
  const dailyGlobalCapUsd = Number(process.env.SUPERVISOR_DAILY_COST_CAP_USD || 25.0);

  try {
    const [orderRow, globalRow] = await Promise.all([
      sql<{ sum_usd: string | number }[]>`
        SELECT COALESCE(SUM(estimated_cost_usd), 0) AS sum_usd
        FROM order_agent_traces
        WHERE order_id = ${orderId}::uuid
      `,
      sql<{ sum_usd: string | number }[]>`
        SELECT COALESCE(SUM(estimated_cost_usd), 0) AS sum_usd
        FROM order_agent_traces
        WHERE created_at >= date_trunc('day', NOW())
      `,
    ]);

    const orderCostUsd = Number(orderRow[0]?.sum_usd ?? 0);
    const dailyGlobalCostUsd = Number(globalRow[0]?.sum_usd ?? 0);

    if (orderCostUsd >= perOrderCapUsd) {
      logger.warn('[CostBudget] Per-order LLM cap exceeded', { orderId, orderCostUsd, perOrderCapUsd });
      return {
        allowed: false,
        orderCostUsd,
        dailyGlobalCostUsd,
        reason: `Per-order AI budget cap ($${perOrderCapUsd}) reached ($${orderCostUsd.toFixed(4)})`,
      };
    }

    if (dailyGlobalCostUsd >= dailyGlobalCapUsd) {
      logger.warn('[CostBudget] Global daily LLM cap exceeded', { dailyGlobalCostUsd, dailyGlobalCapUsd });
      return {
        allowed: false,
        orderCostUsd,
        dailyGlobalCostUsd,
        reason: `Global daily AI budget cap ($${dailyGlobalCapUsd}) reached ($${dailyGlobalCostUsd.toFixed(4)})`,
      };
    }

    return { allowed: true, orderCostUsd, dailyGlobalCostUsd };
  } catch {
    return { allowed: true, orderCostUsd: 0, dailyGlobalCostUsd: 0 };
  }
}
