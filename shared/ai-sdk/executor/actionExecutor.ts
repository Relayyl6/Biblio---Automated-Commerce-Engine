import crypto from 'node:crypto';
import {
  evaluateWriteIntentPolicy,
  type PolicyConfig,
  type PolicyOrderSnapshot,
  type PolicyVerdict,
  type WriteActionIntent,
} from '../policy/policyEngine.js';
import { withAgentSpan } from '../observability/otel.js';

export interface DurableActionExecutorPort {
  loadPolicySnapshot(orderId: string): Promise<PolicyOrderSnapshot | null>;
  claimAttemptIdempotency(params: {
    orderId: string;
    scope: string;
    attemptKey: string;
  }): Promise<{ claimed: boolean; priorResponse?: Record<string, unknown> | null }>;
  completeAttemptIdempotency(params: {
    orderId: string;
    scope: string;
    attemptKey: string;
    status: 'completed' | 'failed';
    response: Record<string, unknown>;
  }): Promise<void>;
  executeRetryPaymentLink(orderId: string, attemptKey: string, reasonCode: string): Promise<{ ok: boolean; paymentUrl?: string; reason?: string }>;
  executeExtendReservation(orderId: string, extraMinutes: number, attemptKey: string): Promise<{ ok: boolean; newExpiresAt?: number; reason?: string }>;
  executeBookRider(orderId: string, provider: string, quotedFeeKobo: number, attemptKey: string): Promise<{ ok: boolean; dispatchId?: string; trackingUrl?: string; reason?: string }>;
  executeCancelDispatch(orderId: string, dispatchId: string, reason: string, attemptKey: string): Promise<{ ok: boolean; reason?: string }>;
  executeRefundOrAdjust(orderId: string, refundKobo: number, reason: string, attemptKey: string): Promise<{ ok: boolean; refundRef?: string; reason?: string }>;
  executeNotifyCustomer(orderId: string, templateId: string, attemptKey: string): Promise<{ ok: boolean; reason?: string }>;
  executeEscalateNeedsReview(orderId: string, reason: string, traceId: string): Promise<{ ok: boolean }>;
}

export interface ActionExecutionResult {
  executed: boolean;
  idempotentReplay?: boolean;
  policyVerdict: PolicyVerdict;
  attemptKey: string;
  output?: Record<string, unknown>;
  error?: string;
}

/**
 * Separate deterministic execution stage for the propose -> validate -> execute pattern.
 * Re-validates the policy snapshot right before execution, claims a DB-unique (orderId, action, attemptKey) lock,
 * and never runs inside the LLM tool-calling loop.
 */
export async function executeValidatedIntent(params: {
  intent: WriteActionIntent;
  traceId: string;
  attemptKey?: string;
  port: DurableActionExecutorPort;
  policyConfig?: PolicyConfig;
}): Promise<ActionExecutionResult> {
  const { intent, traceId, port, policyConfig } = params;
  const attemptKey =
    params.attemptKey ||
    crypto
      .createHash('sha256')
      .update(`${intent.orderId}:${intent.action}:${traceId}:${JSON.stringify(intent.params)}`)
      .digest('hex')
      .slice(0, 32);

  return withAgentSpan(
    `executor.${intent.action}`,
    {
      'order.id': intent.orderId,
      'trace.id': traceId,
      'action.name': intent.action,
      'action.reason_code': intent.reasonCode,
    },
    async () => {
      const snapshot = await port.loadPolicySnapshot(intent.orderId);
      if (!snapshot) {
        const verdict: PolicyVerdict = {
          allowed: false,
          violationCode: 'ILLEGAL_STATE',
          reason: `Order ${intent.orderId} not found at execution step`,
          shouldEscalate: false,
        };
        return { executed: false, policyVerdict: verdict, attemptKey, error: verdict.reason };
      }

      const verdict = evaluateWriteIntentPolicy(snapshot, intent, policyConfig);
      if (!verdict.allowed) {
        if (verdict.shouldEscalate) {
          await port.executeEscalateNeedsReview(intent.orderId, verdict.reason, traceId);
        }
        return {
          executed: false,
          policyVerdict: verdict,
          attemptKey,
          error: verdict.reason,
        };
      }

      const claim = await port.claimAttemptIdempotency({
        orderId: intent.orderId,
        scope: intent.action,
        attemptKey,
      });

      if (!claim.claimed) {
        return {
          executed: true,
          idempotentReplay: true,
          policyVerdict: verdict,
          attemptKey,
          output: claim.priorResponse ?? { ok: true, idempotentReplay: true },
        };
      }

      try {
        let output: Record<string, unknown>;
        switch (intent.action) {
          case 'RETRY_PAYMENT_LINK':
            output = await port.executeRetryPaymentLink(
              intent.orderId,
              attemptKey,
              intent.reasonCode,
            );
            break;
          case 'EXTEND_RESERVATION':
            output = await port.executeExtendReservation(
              intent.orderId,
              intent.params.extraMinutes ?? 30,
              attemptKey,
            );
            break;
          case 'BOOK_RIDER':
            output = await port.executeBookRider(
              intent.orderId,
              intent.params.provider!,
              intent.params.quotedFeeKobo!,
              attemptKey,
            );
            break;
          case 'CANCEL_DISPATCH':
            output = await port.executeCancelDispatch(
              intent.orderId,
              intent.params.dispatchId || snapshot.activeDispatchId || '',
              intent.shortRationale,
              attemptKey,
            );
            break;
          case 'RECOMPUTE_FEE_OR_PARTIAL_REFUND':
            output = await port.executeRefundOrAdjust(
              intent.orderId,
              intent.params.refundKobo!,
              intent.shortRationale,
              attemptKey,
            );
            break;
          case 'NOTIFY_CUSTOMER_TEMPLATE':
            output = await port.executeNotifyCustomer(
              intent.orderId,
              intent.params.templateId!,
              attemptKey,
            );
            break;
          case 'ESCALATE_NEEDS_REVIEW':
            output = await port.executeEscalateNeedsReview(
              intent.orderId,
              intent.params.escalationReason || intent.shortRationale,
              traceId,
            );
            break;
        }

        await port.completeAttemptIdempotency({
          orderId: intent.orderId,
          scope: intent.action,
          attemptKey,
          status: output.ok === false ? 'failed' : 'completed',
          response: output,
        });

        return {
          executed: output.ok !== false,
          policyVerdict: verdict,
          attemptKey,
          output,
          error: typeof output.reason === 'string' ? output.reason : undefined,
        };
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        await port.completeAttemptIdempotency({
          orderId: intent.orderId,
          scope: intent.action,
          attemptKey,
          status: 'failed',
          response: { ok: false, reason: msg },
        });
        return {
          executed: false,
          policyVerdict: verdict,
          attemptKey,
          error: msg,
        };
      }
    },
  );
}
