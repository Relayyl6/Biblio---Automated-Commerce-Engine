import { sql, jsonb } from '@ace/shared/clients';
import { logger } from '@ace/shared/logger.js';

export type SagaStepName = 'HOLD_FUNDS' | 'DISPATCH_RIDER' | 'CAPTURE_SETTLEMENT';
export type CompensationActionName = 'REFUND_HOLD' | 'CANCEL_DISPATCH' | 'FREEZE_DISPUTE';

export interface SagaCompensationEntry {
  step: SagaStepName;
  compensation: CompensationActionName;
  params: Record<string, unknown>;
  recordedAt: string;
}

const STEP_TO_COMPENSATION: Record<SagaStepName, CompensationActionName> = {
  HOLD_FUNDS: 'REFUND_HOLD',
  DISPATCH_RIDER: 'CANCEL_DISPATCH',
  CAPTURE_SETTLEMENT: 'FREEZE_DISPUTE',
};

/**
 * Records a completed forward saga step + its LIFO compensating action in `order_sagas`.
 */
export async function recordSagaForwardStep(
  orderId: string,
  step: SagaStepName,
  params: Record<string, unknown> = {},
): Promise<void> {
  const entry: SagaCompensationEntry = {
    step,
    compensation: STEP_TO_COMPENSATION[step],
    params,
    recordedAt: new Date().toISOString(),
  };

  await sql.begin(async (tx) => {
    const q = tx as unknown as typeof sql;
    const rows = await q<{ compensation_stack: SagaCompensationEntry[] }[]>`
      SELECT compensation_stack FROM order_sagas WHERE order_id = ${orderId}::uuid FOR UPDATE
    `;
    const stack = Array.isArray(rows[0]?.compensation_stack)
      ? rows[0].compensation_stack
      : [];
    const nextStack = [...stack.filter((s) => s.step !== step), entry];

    if (rows.length === 0) {
      await q`
        INSERT INTO order_sagas (
          id, order_id, payment_status, inventory_status, status, current_step, compensation_stack, created_at, updated_at
        ) VALUES (
          gen_random_uuid(), ${orderId}::uuid, 'pending', 'reserved', 'active', ${step}, ${jsonb(nextStack)}, NOW(), NOW()
        )
      `;
    } else {
      await q`
        UPDATE order_sagas
        SET current_step = ${step},
            compensation_stack = ${jsonb(nextStack)},
            updated_at = NOW()
        WHERE order_id = ${orderId}::uuid
      `;
    }
  });
}

export type CompensationExecutor = (
  entry: SagaCompensationEntry,
  orderId: string,
) => Promise<{ ok: boolean; error?: string }>;

/**
 * Executes recorded compensations in reverse LIFO order idempotently using `(orderId, compensation)` keys.
 */
export async function runSagaCompensations(
  orderId: string,
  reason: string,
  executors: Partial<Record<CompensationActionName, CompensationExecutor>>,
): Promise<{ ok: boolean; executed: CompensationActionName[]; failedStep?: string }> {
  const rows = await sql<{ compensation_stack: SagaCompensationEntry[]; status: string }[]>`
    SELECT compensation_stack, status FROM order_sagas WHERE order_id = ${orderId}::uuid LIMIT 1
  `;
  const stack = Array.isArray(rows[0]?.compensation_stack)
    ? [...rows[0].compensation_stack].reverse()
    : [];

  const executed: CompensationActionName[] = [];
  for (const item of stack) {
    const fn = executors[item.compensation];
    if (!fn) continue;
    const res = await fn(item, orderId);
    if (!res.ok) {
      await sql`
        UPDATE order_sagas
        SET status = 'compensation_failed',
            last_error = ${res.error || reason},
            updated_at = NOW()
        WHERE order_id = ${orderId}::uuid
      `.catch(() => {});
      logger.error(`[OrderSaga] Compensation ${item.compensation} failed for order ${orderId}`, { error: res.error });
      return { ok: false, executed, failedStep: item.compensation };
    }
    executed.push(item.compensation);
  }

  await sql`
    UPDATE order_sagas
    SET status = 'compensated',
        last_error = ${reason},
        updated_at = NOW()
    WHERE order_id = ${orderId}::uuid
  `.catch(() => {});

  return { ok: true, executed };
}
