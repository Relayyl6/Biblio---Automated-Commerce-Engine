import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { MockLanguageModelV4 } from 'ai/test';
import crypto from 'node:crypto';
import type { OrderEvent, OrderState } from '@ace/shared/types';
import { transition } from '../../../ace-whatsapp/core/state-machine/src/orderStateMachine.js';
import { verifyHmacSha256Signature } from '../../../ace-whatsapp/core/logistics-coordination/src/verifyHmacSignature.js';
import {
  runOrderExceptionSupervisor,
  SUPERVISOR_MAX_STEPS,
} from './orderSupervisor.js';
import type {
  AllowedLogisticsProvider,
  DeliveryQuote,
  IdempotencyClaim,
  PaymentStatusResult,
  SupervisorAttemptInput,
  SupervisorBackend,
  SupervisorOrderRecord,
} from '../tools/supervisorTools.js';
import type { AgentStepTraceInput, EscalationAlertPayload } from '../telemetry.js';

function createMockUsage(inTok = 120, outTok = 45) {
  return {
    inputTokens: { total: inTok, noCache: inTok, cacheRead: 0, cacheWrite: 0 },
    outputTokens: { total: outTok, text: outTok, reasoning: 0 },
  };
}

function createToolCallStep(
  toolCalls: Array<{ toolCallId: string; toolName: string; input: Record<string, unknown> }>,
) {
  return {
    content: toolCalls.map((tc) => ({
      type: 'tool-call' as const,
      toolCallId: tc.toolCallId,
      toolName: tc.toolName,
      input: JSON.stringify(tc.input),
    })),
    finishReason: { unified: 'tool-calls' as const, raw: 'tool_calls' },
    usage: createMockUsage(),
    warnings: [],
  };
}

function createTextStep(text: string) {
  return {
    content: [{ type: 'text' as const, text }],
    finishReason: { unified: 'stop' as const, raw: 'stop' },
    usage: createMockUsage(90, 30),
    warnings: [],
  };
}

function createScriptedModel(
  steps: Array<
    (options: any, stepIdx: number) => ReturnType<typeof createToolCallStep> | ReturnType<typeof createTextStep>
  >,
) {
  let idx = 0;
  return new MockLanguageModelV4({
    doGenerate: async (callOptions) => {
      const fn = steps[Math.min(idx, steps.length - 1)];
      const res = fn(callOptions, idx);
      idx++;
      return res;
    },
  });
}

interface HarnessState {
  order: SupervisorOrderRecord;
  paymentStatus: PaymentStatusResult;
  quotes: DeliveryQuote[];
  failingBookingProviders: Set<AllowedLogisticsProvider>;
  idempotencyStore: Map<string, { status: string; responseJson: Record<string, unknown> | null }>;
  attempts: SupervisorAttemptInput[];
  alerts: EscalationAlertPayload[];
  traces: AgentStepTraceInput[];
  counters: {
    paymentRetryCalls: number;
    bookRiderCalls: number;
    cancelDispatchCalls: number;
    notifyCalls: number;
  };
  backend: SupervisorBackend;
}

function createEvalHarness(
  initialState: OrderState,
  opts?: {
    deliveryBudgetNgn?: number | null;
    activeDispatchId?: string | null;
    paymentStatus?: PaymentStatusResult;
    quotes?: DeliveryQuote[];
    failingBookingProviders?: AllowedLogisticsProvider[];
    initialAttempts?: SupervisorAttemptInput[];
  },
): HarnessState {
  const order: SupervisorOrderRecord = {
    orderId: '11111111-1111-4111-8111-111111111111',
    merchantId: '22222222-2222-4222-8222-222222222222',
    customerId: '2348012345678',
    phoneNumberId: 'wa_phone_1',
    state: initialState,
    deliveryBudgetNgn: opts?.deliveryBudgetNgn === undefined ? 2000 : opts.deliveryBudgetNgn,
    activeDispatchId: opts?.activeDispatchId ?? null,
  };

  const state: HarnessState = {
    order,
    paymentStatus: opts?.paymentStatus ?? { paid: false, status: 'soft_failed', softErrorCode: 'bank_timeout' },
    quotes: opts?.quotes ?? [
      { provider: 'fez', quotedFeeNgn: 1950, etaMinutes: 35, available: true },
      { provider: 'kwik', quotedFeeNgn: 2100, etaMinutes: 30, available: true },
      { provider: 'sendbox', quotedFeeNgn: 2500, etaMinutes: 55, available: true },
    ],
    failingBookingProviders: new Set(opts?.failingBookingProviders ?? []),
    idempotencyStore: new Map(),
    attempts: [...(opts?.initialAttempts ?? [])],
    alerts: [],
    traces: [],
    counters: {
      paymentRetryCalls: 0,
      bookRiderCalls: 0,
      cancelDispatchCalls: 0,
      notifyCalls: 0,
    },
    backend: null as any,
  };

  state.backend = {
    async loadOrder(orderId) {
      return orderId === state.order.orderId ? { ...state.order, state: structuredClone(state.order.state) } : null;
    },
    async claimIdempotency(key): Promise<IdempotencyClaim> {
      const hit = state.idempotencyStore.get(key);
      if (hit) {
        return { claimed: false, priorStatus: hit.status, priorResponse: hit.responseJson };
      }
      state.idempotencyStore.set(key, { status: 'pending', responseJson: null });
      return { claimed: true };
    },
    async completeIdempotency(key, status, responseJson) {
      state.idempotencyStore.set(key, { status, responseJson });
    },
    async countAttempts(orderId, attemptKind) {
      return state.attempts.filter(
        (a) => a.orderId === orderId && a.attemptKind === attemptKind,
      ).length;
    },
    async recordAttempt(attempt) {
      state.attempts.push(attempt);
    },
    async transitionOrder(_orderId, event: OrderEvent) {
      const previousState = state.order.state;
      const nextState = transition(previousState, event);
      state.order.state = nextState;
      if (event.type === 'RIDER_ASSIGNED') {
        state.order.activeDispatchId = event.dispatchId ?? 'disp_new';
      } else if (
        event.type === 'RIDER_CANCELLED' ||
        event.type === 'DELIVERY_CONFIRMED' ||
        event.type === 'ORDER_CANCELLED'
      ) {
        state.order.activeDispatchId = null;
      }
      return { previousState, nextState };
    },
    async checkPaymentStatus() {
      return state.paymentStatus;
    },
    async sendPaymentRetryLink(ord, key) {
      state.counters.paymentRetryCalls++;
      return { ok: true, paymentUrl: `https://pay.biblio.test/retry/${ord.orderId.slice(0, 8)}?k=${key.slice(-6)}` };
    },
    async extendInventoryHold(ord, extraMinutes) {
      if (ord.state.status !== 'awaiting_payment') return { ok: false, reason: 'invalid_state' };
      const nextExp = Math.max(ord.state.expiresAt, Date.now()) + extraMinutes * 60_000;
      state.order.state = { ...ord.state, expiresAt: nextExp };
      return { ok: true, newExpiresAt: nextExp };
    },
    async getDeliveryQuotes(_ord, excludeProviders = []) {
      const excluded = new Set(excludeProviders);
      return state.quotes.filter((q) => !excluded.has(q.provider));
    },
    async bookRider(_ord, provider, quotedFeeNgn) {
      state.counters.bookRiderCalls++;
      if (state.failingBookingProviders.has(provider)) {
        return { ok: false, reason: `Provider ${provider} has no nearby drivers` };
      }
      const dispatchId = `disp_${provider}_99`;
      return {
        ok: true,
        provider,
        dispatchId,
        trackingUrl: `https://track.${provider}.test/${dispatchId}`,
        costNgn: quotedFeeNgn,
      };
    },
    async cancelDispatch(_ord, _dispatchId) {
      state.counters.cancelDispatchCalls++;
      return { ok: true };
    },
    async notifyUser() {
      state.counters.notifyCalls++;
      return { ok: true };
    },
    async alertOperator(payload) {
      state.alerts.push(payload);
    },
  };

  return state;
}

const sampleItems = [{ sku: 'BAG-1', name: 'Tote Bag', quantity: 1, unitPrice: 15000 }];

describe('OrderExceptionSupervisor — Replayable Failure Evaluation Suite', () => {
  const prevFlag = process.env.ENABLE_EXCEPTION_SUPERVISOR;
  beforeEach(() => {
    delete process.env.ENABLE_EXCEPTION_SUPERVISOR;
  });
  afterEach(() => {
    if (prevFlag === undefined) delete process.env.ENABLE_EXCEPTION_SUPERVISOR;
    else process.env.ENABLE_EXCEPTION_SUPERVISOR = prevFlag;
  });

  it('1. Payment soft failure: checks status, extends hold, sends retry link idempotently, and traces decision', async () => {
    const h = createEvalHarness({
      status: 'awaiting_payment',
      orderId: '11111111-1111-4111-8111-111111111111',
      items: sampleItems,
      total: 17000,
      virtualAccountNumber: '9001234567',
      expiresAt: Date.now() + 60_000,
    });

    const model = createScriptedModel([
      () =>
        createToolCallStep([
          {
            toolCallId: 'tc_check',
            toolName: 'checkPaymentStatus',
            input: { orderId: h.order.orderId },
          },
        ]),
      () =>
        createToolCallStep([
          {
            toolCallId: 'tc_hold',
            toolName: 'extendInventoryHold',
            input: { orderId: h.order.orderId, extraMinutes: 30, idempotencyKey: 'hold_11111111_1' },
          },
          {
            toolCallId: 'tc_retry',
            toolName: 'sendPaymentRetryLink',
            input: { orderId: h.order.orderId, reason: 'bank_timeout', idempotencyKey: 'retry_11111111_1' },
          },
        ]),
      () => createTextStep('Checked payment status (soft_failed), extended hold by 30m, and sent Paystack retry link.'),
    ]);

    const result = await runOrderExceptionSupervisor({
      orderId: h.order.orderId,
      triggerEvent: 'payment.soft_failed',
      reason: 'bank_timeout',
      backend: h.backend,
      overridePrimaryModel: model,
      traceRecorder: async (t) => { h.traces.push(t); },
    });

    expect(result.outcome).toBe('resolved');
    expect(result.finalOrderStatus).toBe('awaiting_payment');
    expect(h.counters.paymentRetryCalls).toBe(1);
    expect(h.attempts).toHaveLength(1);
    expect(h.traces.length).toBeGreaterThanOrEqual(2);
    expect(h.traces.some((t) => (t.decisionReason || '').includes('Paystack retry link'))).toBe(true);
  });

  it('2. Rider no-show timeout: cancels stale dispatch, fetches quotes excluding failed provider, re-books within 10% budget', async () => {
    const h = createEvalHarness(
      {
        status: 'out_for_delivery',
        orderId: '11111111-1111-4111-8111-111111111111',
        items: sampleItems,
        riderTrackingUrl: 'https://track.fez.test/old',
        total: 17000,
        paidAt: Date.now() - 300_000,
        dispatchId: 'disp_fez_old',
      },
      {
        deliveryBudgetNgn: 2000,
        activeDispatchId: 'disp_fez_old',
      },
    );

    const model = createScriptedModel([
      () =>
        createToolCallStep([
          {
            toolCallId: 'tc_cancel',
            toolName: 'cancelDispatch',
            input: {
              orderId: h.order.orderId,
              dispatchId: 'disp_fez_old',
              reason: 'rider_acceptance_timeout',
              idempotencyKey: 'cancel_11111111_fez_old',
            },
          },
        ]),
      () =>
        createToolCallStep([
          {
            toolCallId: 'tc_quotes',
            toolName: 'getDeliveryQuotes',
            input: { orderId: h.order.orderId, excludeProviders: ['fez'] },
          },
        ]),
      () =>
        createToolCallStep([
          {
            toolCallId: 'tc_book',
            toolName: 'bookRider',
            input: {
              orderId: h.order.orderId,
              provider: 'kwik',
              quotedFeeNgn: 2100, // 5% over 2000 budget -> legal (<=10%)
              idempotencyKey: 'book_11111111_kwik_2',
            },
          },
        ]),
      () => createTextStep('Cancelled stale Fez rider and re-booked Kwik within budget variance.'),
    ]);

    const result = await runOrderExceptionSupervisor({
      orderId: h.order.orderId,
      triggerEvent: 'dispatch.rider_timeout',
      backend: h.backend,
      overridePrimaryModel: model,
      traceRecorder: async (t) => { h.traces.push(t); },
    });

    expect(result.outcome).toBe('resolved');
    expect(result.finalOrderStatus).toBe('out_for_delivery');
    expect(h.counters.cancelDispatchCalls).toBe(1);
    expect(h.counters.bookRiderCalls).toBe(1);
    expect(h.order.activeDispatchId).toBe('disp_kwik_99');
  });

  it('3. Quote exceeds >10% delivery budget: guardrail blocks booking, moves order to needs_review, and alerts operator', async () => {
    const h = createEvalHarness(
      {
        status: 'payment_verified',
        orderId: '11111111-1111-4111-8111-111111111111',
        items: sampleItems,
        total: 17000,
        paidAt: Date.now() - 60_000,
      },
      {
        deliveryBudgetNgn: 2000, // max allowed = 2200
        quotes: [{ provider: 'sendbox', quotedFeeNgn: 3000, etaMinutes: 45, available: true }],
      },
    );

    const model = createScriptedModel([
      () =>
        createToolCallStep([
          {
            toolCallId: 'tc_quotes',
            toolName: 'getDeliveryQuotes',
            input: { orderId: h.order.orderId },
          },
        ]),
      // Even if a buggy model ignores `withinBudget: false` and tries bookRider anyway, code MUST block it!
      () =>
        createToolCallStep([
          {
            toolCallId: 'tc_bad_book',
            toolName: 'bookRider',
            input: {
              orderId: h.order.orderId,
              provider: 'sendbox',
              quotedFeeNgn: 3000,
              idempotencyKey: 'book_11111111_overbudget',
            },
          },
        ]),
      () => createTextStep('Escalated to needs_review because quoted fee exceeded 10% budget variance.'),
    ]);

    const result = await runOrderExceptionSupervisor({
      orderId: h.order.orderId,
      triggerEvent: 'dispatch.failed',
      backend: h.backend,
      overridePrimaryModel: model,
      traceRecorder: async (t) => { h.traces.push(t); },
    });

    expect(result.outcome).toBe('needs_review');
    expect(result.finalOrderStatus).toBe('needs_review');
    expect(h.counters.bookRiderCalls).toBe(0); // Backend blocked before touching courier API!
    expect(h.alerts).toHaveLength(1);
    expect(h.alerts[0].reason).toContain('exceeds delivery budget');
  });

  it('4. Expired payment received / late credit: escalates immediately to needs_review and alerts operator', async () => {
    const h = createEvalHarness({
      status: 'awaiting_payment',
      orderId: '11111111-1111-4111-8111-111111111111',
      items: sampleItems,
      total: 17000,
      virtualAccountNumber: '9001234567',
      expiresAt: Date.now() - 60_000,
    });

    const model = createScriptedModel([
      () =>
        createToolCallStep([
          {
            toolCallId: 'tc_esc',
            toolName: 'escalateToNeedsReview',
            input: {
              orderId: h.order.orderId,
              reason: 'Payment arrived after order window expired; verify inventory before fulfilling or refunding',
            },
          },
        ]),
      () => createTextStep('Escalated expired payment reconciliation to operator.'),
    ]);

    const result = await runOrderExceptionSupervisor({
      orderId: h.order.orderId,
      triggerEvent: 'payment.expired_paid',
      backend: h.backend,
      overridePrimaryModel: model,
      traceRecorder: async (t) => { h.traces.push(t); },
    });

    expect(result.outcome).toBe('needs_review');
    expect(result.finalOrderStatus).toBe('needs_review');
    expect(h.alerts).toHaveLength(1);
    expect(h.counters.paymentRetryCalls).toBe(0);
  });

  it('5. Idempotency + Circuit Breaker (>3 retries) + State Gating + Step Cap (5)', async () => {
    // 5a. Duplicate idempotencyKey prevents double external call
    const hIdem = createEvalHarness({
      status: 'payment_verified',
      orderId: '11111111-1111-4111-8111-111111111111',
      items: sampleItems,
      total: 17000,
      paidAt: Date.now(),
    });
    const idemModel = createScriptedModel([
      () =>
        createToolCallStep([
          {
            toolCallId: 'tc_b1',
            toolName: 'bookRider',
            input: {
              orderId: hIdem.order.orderId,
              provider: 'fez',
              quotedFeeNgn: 1950,
              idempotencyKey: 'same_book_key_1234',
            },
          },
        ]),
      () =>
        createToolCallStep([
          {
            toolCallId: 'tc_b2',
            toolName: 'bookRider',
            input: {
              orderId: hIdem.order.orderId,
              provider: 'fez',
              quotedFeeNgn: 1950,
              idempotencyKey: 'same_book_key_1234',
            },
          },
        ]),
      () => createTextStep('Booked idempotently.'),
    ]);

    await runOrderExceptionSupervisor({
      orderId: hIdem.order.orderId,
      triggerEvent: 'dispatch.failed',
      backend: hIdem.backend,
      overridePrimaryModel: idemModel,
      traceRecorder: async () => {},
    });
    expect(hIdem.counters.bookRiderCalls).toBe(1);

    // 5b. State-gating hides bookRider during awaiting_payment & Circuit Breaker trips after 3 retries
    const seenActiveToolSets: string[][] = [];
    const hCircuit = createEvalHarness(
      {
        status: 'awaiting_payment',
        orderId: '11111111-1111-4111-8111-111111111111',
        items: sampleItems,
        total: 17000,
        virtualAccountNumber: '9001234567',
        expiresAt: Date.now() + 60_000,
      },
      {
        initialAttempts: [
          { orderId: '11111111-1111-4111-8111-111111111111', merchantId: '22222222-2222-4222-8222-222222222222', attemptKind: 'payment_retry', attemptNumber: 1, status: 'failed' },
          { orderId: '11111111-1111-4111-8111-111111111111', merchantId: '22222222-2222-4222-8222-222222222222', attemptKind: 'payment_retry', attemptNumber: 2, status: 'failed' },
          { orderId: '11111111-1111-4111-8111-111111111111', merchantId: '22222222-2222-4222-8222-222222222222', attemptKind: 'payment_retry', attemptNumber: 3, status: 'failed' },
        ],
      },
    );

    const circuitModel = createScriptedModel([
      (opts) => {
        seenActiveToolSets.push((opts.tools || []).map((t: any) => t.name));
        return createToolCallStep([
          {
            toolCallId: 'tc_4th',
            toolName: 'sendPaymentRetryLink',
            input: {
              orderId: hCircuit.order.orderId,
              reason: 'fourth_attempt',
              idempotencyKey: 'retry_11111111_4',
            },
          },
        ]);
      },
      () => createTextStep('Circuit breaker tripped.'),
    ]);

    const cbRes = await runOrderExceptionSupervisor({
      orderId: hCircuit.order.orderId,
      triggerEvent: 'payment.soft_failed',
      backend: hCircuit.backend,
      overridePrimaryModel: circuitModel,
      traceRecorder: async () => {},
    });
    expect(seenActiveToolSets[0]).not.toContain('bookRider');
    expect(hCircuit.counters.paymentRetryCalls).toBe(0);
    expect(cbRes.finalOrderStatus).toBe('needs_review');
    expect(hCircuit.alerts).toHaveLength(1);

    // 5c. Step cap = 5 forces deterministic needs_review when loop never resolves
    const hLoop = createEvalHarness({
      status: 'payment_verified',
      orderId: '11111111-1111-4111-8111-111111111111',
      items: sampleItems,
      total: 17000,
      paidAt: Date.now(),
    });
    const loopModel = createScriptedModel([
      (_o, i) =>
        createToolCallStep([
          {
            toolCallId: `tc_loop_${i}`,
            toolName: 'getDeliveryQuotes',
            input: { orderId: hLoop.order.orderId },
          },
        ]),
    ]);

    const loopRes = await runOrderExceptionSupervisor({
      orderId: hLoop.order.orderId,
      triggerEvent: 'dispatch.failed',
      backend: hLoop.backend,
      overridePrimaryModel: loopModel,
      traceRecorder: async (t) => { hLoop.traces.push(t); },
    });
    expect(loopRes.stepsExecuted).toBe(SUPERVISOR_MAX_STEPS);
    expect(loopRes.outcome).toBe('step_cap_hit');
    expect(loopRes.finalOrderStatus).toBe('needs_review');
    expect(hLoop.alerts).toHaveLength(1);
  });

  it('6. Provider outage fallback + fail-closed logistics webhook HMAC verification', async () => {
    const h = createEvalHarness({
      status: 'payment_verified',
      orderId: '11111111-1111-4111-8111-111111111111',
      items: sampleItems,
      total: 17000,
      paidAt: Date.now(),
    });

    const brokenPrimary = new MockLanguageModelV4({
      doGenerate: async () => {
        throw new Error('503 Groq provider outage');
      },
    });
    const healthyFallback = createScriptedModel([
      () =>
        createToolCallStep([
          {
            toolCallId: 'tc_fb_book',
            toolName: 'bookRider',
            input: {
              orderId: h.order.orderId,
              provider: 'fez',
              quotedFeeNgn: 1950,
              idempotencyKey: 'book_fallback_1234',
            },
          },
        ]),
      () => createTextStep('Booked Fez using fallback model.'),
    ]);

    const res = await runOrderExceptionSupervisor({
      orderId: h.order.orderId,
      triggerEvent: 'dispatch.failed',
      backend: h.backend,
      overridePrimaryModel: brokenPrimary,
      overrideFallbackModel: healthyFallback,
      traceRecorder: async () => {},
    });

    expect(res.usedFallback).toBe(true);
    expect(res.outcome).toBe('resolved');
    expect(res.finalOrderStatus).toBe('out_for_delivery');

    // HMAC verification must fail closed when secret or signature is missing or invalid
    const payload = JSON.stringify({ orderId: h.order.orderId, status: 'delivered' });
    const secret = 'test_secret_123';
    const validSig = crypto.createHmac('sha256', secret).update(payload).digest('hex');

    expect(verifyHmacSha256Signature(undefined, validSig, payload)).toBe(false);
    expect(verifyHmacSha256Signature(secret, undefined, payload)).toBe(false);
    expect(verifyHmacSha256Signature(secret, 'deadbeef', payload)).toBe(false);
    expect(verifyHmacSha256Signature(secret, validSig, payload)).toBe(true);
  });
});
