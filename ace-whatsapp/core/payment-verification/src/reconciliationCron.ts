import crypto from "node:crypto";
import { logger } from "@ace/shared/logger.js";
import { sql, jsonb } from "@ace/shared/clients";
import { applyOrderTransition } from "../../state-machine/src/applyOrderTransition";

export interface ReconciliationSummary {
  runId: string;
  ordersChecked: number;
  mismatchesFound: number;
  flaggedNeedsReview: number;
}

/**
 * Scheduled deterministic reconciliation job comparing:
 *  1) Double-entry ledger journal invariants (SUM(DEBIT) === SUM(CREDIT) per order)
 *  2) Confirmed payment transactions vs ledger escrow_hold postings
 *  3) Stalled DISPATCHING orders (> 20m old with no active_dispatch_id)
 */
export async function reconcilePaymentsAndDispatches(
  lookbackHours: number = 48,
): Promise<ReconciliationSummary> {
  const runId = crypto.randomUUID();
  const cutoffIso = new Date(Date.now() - lookbackHours * 60 * 60 * 1000).toISOString();

  await sql`
    INSERT INTO reconciliation_runs (id, kind, status, started_at)
    VALUES (${runId}::uuid, 'payments_and_dispatches', 'running', now())
  `.catch((err: any) => logger.warn("[ReconciliationCron] Failed to insert reconciliation_runs:", err?.message));

  let ordersChecked = 0;
  let mismatchesFound = 0;
  let flaggedNeedsReview = 0;

  try {
    // 1. Check recent non-draft orders
    const recentOrders = await sql<{
      id: string;
      merchant_id: string;
      status: string;
      state_v2: string | null;
      active_dispatch_id: string | null;
      updated_at: string;
    }[]>`
      SELECT id, merchant_id, status, state_v2, active_dispatch_id, updated_at
      FROM orders
      WHERE updated_at >= ${cutoffIso}::timestamptz
        AND status IN ('confirmed', 'processing', 'shipped', 'delivered')
      LIMIT 500
    `.catch(() => []);

    ordersChecked = recentOrders.length;

    // 2. Detect ledger debit != credit imbalance per order
    const imbalancedLedgers = await sql<{
      order_id: string;
      debits: string | number;
      credits: string | number;
    }[]>`
      SELECT
        order_id,
        COALESCE(SUM(CASE WHEN entry_type = 'DEBIT' THEN amount_kobo ELSE 0 END), 0) AS debits,
        COALESCE(SUM(CASE WHEN entry_type = 'CREDIT' THEN amount_kobo ELSE 0 END), 0) AS credits
      FROM ledger_postings
      WHERE order_id IS NOT NULL
        AND created_at >= ${cutoffIso}::timestamptz
      GROUP BY order_id
      HAVING COALESCE(SUM(CASE WHEN entry_type = 'DEBIT' THEN amount_kobo ELSE 0 END), 0)
          <> COALESCE(SUM(CASE WHEN entry_type = 'CREDIT' THEN amount_kobo ELSE 0 END), 0)
    `.catch(() => []);

    for (const imb of imbalancedLedgers) {
      mismatchesFound++;
      const expectedKobo = Number(imb.debits || 0);
      const actualKobo = Number(imb.credits || 0);
      await sql`
        INSERT INTO reconciliation_mismatches (
          run_id, order_id, mismatch_type, expected_kobo, actual_kobo, details
        ) VALUES (
          ${runId}::uuid, ${imb.order_id}::uuid, 'LEDGER_IMBALANCE',
          ${expectedKobo}, ${actualKobo},
          ${jsonb({ debits: expectedKobo, credits: actualKobo })}
        )
      `.catch(() => {});

      const moved = await applyOrderTransition({
        orderId: imb.order_id,
        actor: "system_reconciler",
        event: {
          type: "FLAGGED_FOR_REVIEW",
          reason: `Reconciliation detected ledger debit (${expectedKobo} kobo) != credit (${actualKobo} kobo)`,
        },
        metadata: { reconciliationRunId: runId, mismatchType: "LEDGER_IMBALANCE" },
      }).catch(() => null);
      if (moved) flaggedNeedsReview++;
    }

    // 3. Detect confirmed transactions missing an escrow_liability posting
    const confirmedWithoutLedger = await sql<{
      order_id: string;
      paid_kobo: string | number;
    }[]>`
      SELECT t.order_id, SUM(ROUND(t.amount * 100)) AS paid_kobo
      FROM transactions t
      WHERE t.status IN ('confirmed', 'overpaid')
        AND t.order_id IS NOT NULL
        AND t.created_at >= ${cutoffIso}::timestamptz
        AND NOT EXISTS (
          SELECT 1 FROM ledger_postings lp
          JOIN ledger_accounts la ON la.id = lp.account_id
          WHERE lp.order_id = t.order_id
            AND la.account_type = 'CUSTOMER_ESCROW'
        )
      GROUP BY t.order_id
    `.catch((err: any) => {
      logger.warn("[ReconciliationCron] confirmedWithoutLedger query failed:", err?.message);
      return [];
    });

    for (const row of confirmedWithoutLedger) {
      mismatchesFound++;
      await sql`
        INSERT INTO reconciliation_mismatches (
          run_id, order_id, mismatch_type, expected_kobo, actual_kobo, details
        ) VALUES (
          ${runId}::uuid, ${row.order_id}::uuid, 'MISSING_ESCROW_LEDGER_HOLD',
          ${Number(row.paid_kobo || 0)}, 0,
          ${jsonb({ paidKobo: Number(row.paid_kobo || 0) })}
        )
      `.catch(() => {});
    }

    // 4. Detect stalled DISPATCHING orders older than 20 minutes without an active dispatch ID
    const twentyMinsAgo = new Date(Date.now() - 20 * 60 * 1000).toISOString();
    for (const ord of recentOrders) {
      if (
        (ord.state_v2 === "DISPATCHING" || ord.status === "processing") &&
        !ord.active_dispatch_id &&
        new Date(ord.updated_at).getTime() <= new Date(twentyMinsAgo).getTime()
      ) {
        mismatchesFound++;
        await sql`
          INSERT INTO reconciliation_mismatches (
            run_id, order_id, mismatch_type, expected_kobo, actual_kobo, details
          ) VALUES (
            ${runId}::uuid, ${ord.id}::uuid, 'ORPHANED_DISPATCHING',
            0, 0,
            ${jsonb({ status: ord.status, stateV2: ord.state_v2, updatedAt: ord.updated_at })}
          )
        `.catch(() => {});
      }
    }

    await sql`
      UPDATE reconciliation_runs
      SET status = 'completed',
          checked_count = ${ordersChecked},
          mismatch_count = ${mismatchesFound},
          completed_at = now(),
          details = ${jsonb({ ordersChecked, mismatchesFound, flaggedNeedsReview })}
      WHERE id = ${runId}::uuid
    `.catch((err: any) => logger.warn("[ReconciliationCron] Failed to complete reconciliation_runs:", err?.message));

    logger.info(
      `[ReconciliationCron] Run ${runId} finished: checked=${ordersChecked}, mismatches=${mismatchesFound}, flagged=${flaggedNeedsReview}`,
    );

    return { runId, ordersChecked, mismatchesFound, flaggedNeedsReview };
  } catch (err: any) {
    await sql`
      UPDATE reconciliation_runs
      SET status = 'failed',
          details = ${jsonb({ error: err?.message || String(err) })},
          completed_at = now()
      WHERE id = ${runId}::uuid
    `.catch(() => {});
    throw err;
  }
}
