import crypto from 'node:crypto';
import { sql, jsonb } from '@ace/shared/clients';
import { assertPositiveKobo, type CurrencyCode } from '@ace/shared/money.js';

export type LedgerAccountType =
  | 'CASH_CLEARING'
  | 'CUSTOMER_ESCROW'
  | 'MERCHANT_PAYABLE'
  | 'LOGISTICS_PAYABLE'
  | 'PLATFORM_FEE'
  | 'REFUND_CLEARING';

export type LedgerEntryDirection = 'DEBIT' | 'CREDIT';

export interface LedgerPostingLeg {
  merchantId?: string | null;
  accountType: LedgerAccountType;
  entryType: LedgerEntryDirection;
  amountKobo: number;
  description?: string;
}

export interface PostJournalInput {
  orderId: string;
  currency?: CurrencyCode;
  idempotencyKey: string;
  description: string;
  legs: LedgerPostingLeg[];
  metadata?: Record<string, unknown>;
}

/**
 * Pure double-entry invariant checker:
 *   - >= 2 legs
 *   - Every leg amountKobo is a positive safe integer (kobo)
 *   - SUM(DEBIT) === SUM(CREDIT)
 */
export function validateBalancedJournal(legs: readonly LedgerPostingLeg[]): {
  totalDebitsKobo: number;
  totalCreditsKobo: number;
} {
  if (legs.length < 2) {
    throw new Error('Double-entry journal requires at least 2 posting legs');
  }
  let debits = 0;
  let credits = 0;
  for (const leg of legs) {
    const amt = assertPositiveKobo(leg.amountKobo, `leg(${leg.accountType}).amountKobo`);
    if (leg.entryType === 'DEBIT') debits += amt;
    else credits += amt;
  }
  if (debits !== credits) {
    throw new Error(
      `Unbalanced ledger journal rejected: debits (${debits} kobo) !== credits (${credits} kobo)`,
    );
  }
  return { totalDebitsKobo: debits, totalCreditsKobo: credits };
}

/** Pure balance aggregator from append-only postings (CREDIT - DEBIT convention per account). */
export function deriveAccountBalances(
  postings: ReadonlyArray<{ accountType: string; entryType: LedgerEntryDirection; amountKobo: number }>,
): Record<string, number> {
  const balances: Record<string, number> = {};
  for (const p of postings) {
    const amt = assertPositiveKobo(p.amountKobo, 'posting.amountKobo');
    const sign = p.entryType === 'CREDIT' ? 1 : -1;
    balances[p.accountType] = (balances[p.accountType] ?? 0) + sign * amt;
  }
  return balances;
}

const ZERO_UUID = '00000000-0000-0000-0000-000000000000';

async function resolveOrCreateAccountId(
  q: typeof sql,
  merchantId: string | null | undefined,
  accountType: LedgerAccountType,
  currency: CurrencyCode,
): Promise<string> {
  const normalizedMerchant = merchantId || null;
  const keyMerchant = normalizedMerchant || ZERO_UUID;
  const accountName = `${accountType}:${currency}:${normalizedMerchant ?? 'PLATFORM'}`;

  const existing = await q<{ id: string }[]>`
    SELECT id FROM ledger_accounts
    WHERE COALESCE(merchant_id, ${ZERO_UUID}::uuid) = ${keyMerchant}::uuid
      AND account_type = ${accountType}
      AND currency = ${currency}
    LIMIT 1
  `;
  if (existing[0]) return existing[0].id;

  const inserted = await q<{ id: string }[]>`
    INSERT INTO ledger_accounts (id, name, balance, merchant_id, account_type, currency)
    VALUES (gen_random_uuid(), ${accountName}, 0, ${normalizedMerchant}::uuid, ${accountType}, ${currency})
    ON CONFLICT (COALESCE(merchant_id, '00000000-0000-0000-0000-000000000000'::uuid), account_type, currency)
    WHERE account_type IS NOT NULL
    DO UPDATE SET name = EXCLUDED.name
    RETURNING id
  `;
  return inserted[0].id;
}

/**
 * Posts a balanced, idempotent, append-only journal entry in integer kobo.
 * Never mutates existing postings. Replays with the same idempotencyKey are no-ops.
 */
export async function postLedgerJournal(
  input: PostJournalInput,
  txClient?: typeof sql,
): Promise<{ journalId: string; alreadyPosted: boolean; totalKobo: number }> {
  const currency = input.currency ?? 'NGN';
  const { totalDebitsKobo } = validateBalancedJournal(input.legs);

  const run = async (q: typeof sql) => {
    const prior = await q<{ journal_id: string }[]>`
      SELECT journal_id FROM ledger_postings
      WHERE idempotency_key = ${input.idempotencyKey}
      LIMIT 1
    `;
    if (prior[0]) {
      return { journalId: prior[0].journal_id, alreadyPosted: true, totalKobo: totalDebitsKobo };
    }

    const journalId = crypto.randomUUID();
    for (const leg of input.legs) {
      const accountId = await resolveOrCreateAccountId(
        q,
        leg.merchantId,
        leg.accountType,
        currency,
      );
      await q`
        INSERT INTO ledger_postings (
          journal_id, order_id, account_id, entry_type, amount_kobo, currency,
          idempotency_key, description, metadata
        ) VALUES (
          ${journalId}::uuid,
          ${input.orderId}::uuid,
          ${accountId}::uuid,
          ${leg.entryType},
          ${leg.amountKobo},
          ${currency},
          ${input.idempotencyKey},
          ${leg.description ?? input.description},
          ${jsonb(input.metadata ?? {})}
        )
        ON CONFLICT (idempotency_key, account_id, entry_type) DO NOTHING
      `;
    }

    return { journalId, alreadyPosted: false, totalKobo: totalDebitsKobo };
  };

  if (txClient) {
    return run(txClient);
  }
  return sql.begin(async (tx) => run(tx as unknown as typeof sql));
}

/** Convenience balanced journal builder for verified customer payment escrow hold (in integer kobo). */
export function buildEscrowHoldLegs(params: {
  merchantId: string;
  grossPaidKobo: number;
}): LedgerPostingLeg[] {
  const gross = assertPositiveKobo(params.grossPaidKobo, 'grossPaidKobo');
  return [
    {
      merchantId: null,
      accountType: 'CASH_CLEARING',
      entryType: 'DEBIT',
      amountKobo: gross,
      description: 'Verified gateway collection into clearing account',
    },
    {
      merchantId: params.merchantId,
      accountType: 'CUSTOMER_ESCROW',
      entryType: 'CREDIT',
      amountKobo: gross,
      description: 'Customer funds held in order escrow',
    },
  ];
}

/** Convenience balanced journal builder for post-delivery escrow settlement capture (in integer kobo). */
export function buildEscrowReleaseLegs(params: {
  merchantId: string;
  grossHeldKobo: number;
  platformFeeKobo: number;
  logisticsFeeKobo: number;
}): LedgerPostingLeg[] {
  const gross = assertPositiveKobo(params.grossHeldKobo, 'grossHeldKobo');
  const fee = Math.max(0, Math.floor(params.platformFeeKobo));
  const logistics = Math.max(0, Math.floor(params.logisticsFeeKobo));
  const merchantNet = gross - fee - logistics;
  if (merchantNet <= 0) {
    throw new Error(`Invalid fee split: merchantNetKobo=${merchantNet} <= 0`);
  }

  const legs: LedgerPostingLeg[] = [
    {
      merchantId: params.merchantId,
      accountType: 'CUSTOMER_ESCROW',
      entryType: 'DEBIT',
      amountKobo: gross,
      description: 'Release held customer escrow post-delivery',
    },
    {
      merchantId: params.merchantId,
      accountType: 'MERCHANT_PAYABLE',
      entryType: 'CREDIT',
      amountKobo: merchantNet,
      description: 'Net merchant payout payable',
    },
  ];

  if (fee > 0) {
    legs.push({
      merchantId: null,
      accountType: 'PLATFORM_FEE',
      entryType: 'CREDIT',
      amountKobo: fee,
      description: 'Platform commission capture',
    });
  }
  if (logistics > 0) {
    legs.push({
      merchantId: null,
      accountType: 'LOGISTICS_PAYABLE',
      entryType: 'CREDIT',
      amountKobo: logistics,
      description: 'Courier partner payable allocation',
    });
  }
  return legs;
}

/** Convenience balanced journal builder for customer refund (in integer kobo). */
export function buildEscrowRefundLegs(params: {
  merchantId: string;
  refundKobo: number;
}): LedgerPostingLeg[] {
  const refund = assertPositiveKobo(params.refundKobo, 'refundKobo');
  return [
    {
      merchantId: params.merchantId,
      accountType: 'CUSTOMER_ESCROW',
      entryType: 'DEBIT',
      amountKobo: refund,
      description: 'Debit escrow for customer refund',
    },
    {
      merchantId: null,
      accountType: 'REFUND_CLEARING',
      entryType: 'CREDIT',
      amountKobo: refund,
      description: 'Allocate refund clearing payout to customer',
    },
  ];
}
