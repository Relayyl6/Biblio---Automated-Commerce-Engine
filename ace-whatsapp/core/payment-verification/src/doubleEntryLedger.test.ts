import { describe, expect, it } from 'vitest';
import {
  addMoney,
  assertPositiveKobo,
  computeOverBudgetBps,
  koboIntToNgn,
  ngnBoundaryToKoboInt,
  subtractMoney,
} from '@ace/shared/money.js';
import {
  buildEscrowHoldLegs,
  buildEscrowRefundLegs,
  buildEscrowReleaseLegs,
  deriveAccountBalances,
  validateBalancedJournal,
} from './doubleEntryLedger';

describe('Money invariants (integer kobo minor units)', () => {
  it('converts NGN floats at ingestion boundary to integer kobo without float drift', () => {
    expect(ngnBoundaryToKoboInt(28500)).toBe(2_850_000);
    expect(ngnBoundaryToKoboInt(19.99)).toBe(1999);
    expect(ngnBoundaryToKoboInt(0.1 + 0.2)).toBe(30);
    expect(koboIntToNgn(1999)).toBe(19.99);
  });

  it('enforces same-currency arithmetic and rejects negative/fractional amounts', () => {
    const a = { amountMinor: 150_000, currency: 'NGN' as const };
    const b = { amountMinor: 50_000, currency: 'NGN' as const };
    expect(addMoney(a, b)).toEqual({ amountMinor: 200_000, currency: 'NGN' });
    expect(subtractMoney(a, b)).toEqual({ amountMinor: 100_000, currency: 'NGN' });
    expect(subtractMoney(b, a)).toEqual({ amountMinor: -100_000, currency: 'NGN' });
    expect(() => assertPositiveKobo(-1)).toThrow();
    expect(() => assertPositiveKobo(12.5)).toThrow();
    expect(computeOverBudgetBps(110_000, 100_000)).toBe(1000); // 10%
  });
});

describe('Double-entry ledger & conservation property tests', () => {
  it('rejects single-leg or unbalanced journals', () => {
    expect(() =>
      validateBalancedJournal([
        {
          merchantId: 'm1',
          accountType: 'CASH_CLEARING',
          entryType: 'DEBIT',
          amountKobo: 100_000,
        },
      ]),
    ).toThrow();

    expect(() =>
      validateBalancedJournal([
        {
          merchantId: null,
          accountType: 'CASH_CLEARING',
          entryType: 'DEBIT',
          amountKobo: 100_000,
        },
        {
          merchantId: 'm1',
          accountType: 'CUSTOMER_ESCROW',
          entryType: 'CREDIT',
          amountKobo: 99_900,
        },
      ]),
    ).toThrow(/Unbalanced ledger journal/);
  });

  it('property test: randomized N=100 hold -> release/refund journals preserve global DEBIT === CREDIT and zero escrow leak', () => {
    let seed = 42;
    const nextInt = (min: number, max: number) => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return min + (seed % (max - min + 1));
    };

    for (let i = 0; i < 100; i++) {
      const grossKobo = nextInt(50_000, 10_000_000);
      const platformFeeKobo = Math.floor((grossKobo * 3) / 100);
      const logisticsFeeKobo = nextInt(5_000, Math.floor(grossKobo * 0.2));

      const holdLegs = buildEscrowHoldLegs({
        merchantId: 'merchant-prop',
        grossPaidKobo: grossKobo,
      });
      const holdTotals = validateBalancedJournal(holdLegs);
      expect(holdTotals.totalDebitsKobo).toBe(grossKobo);
      expect(holdTotals.totalCreditsKobo).toBe(grossKobo);

      if (i % 2 === 0) {
        const releaseLegs = buildEscrowReleaseLegs({
          merchantId: 'merchant-prop',
          grossHeldKobo: grossKobo,
          platformFeeKobo,
          logisticsFeeKobo,
        });
        const releaseTotals = validateBalancedJournal(releaseLegs);
        expect(releaseTotals.totalDebitsKobo).toBe(releaseTotals.totalCreditsKobo);

        const balances = deriveAccountBalances([...holdLegs, ...releaseLegs]);
        // Escrow returns to exactly 0 once released!
        expect(balances.CUSTOMER_ESCROW).toBe(0);
        // Clearing debit (-gross) + merchant + fee + logistics credits sum to 0 globally
        const systemNet = Object.values(balances).reduce((acc, v) => acc + v, 0);
        expect(systemNet).toBe(0);
      } else {
        const refundLegs = buildEscrowRefundLegs({
          merchantId: 'merchant-prop',
          refundKobo: grossKobo,
        });
        validateBalancedJournal(refundLegs);

        const balances = deriveAccountBalances([...holdLegs, ...refundLegs]);
        expect(balances.CUSTOMER_ESCROW).toBe(0);
        const systemNet = Object.values(balances).reduce((acc, v) => acc + v, 0);
        expect(systemNet).toBe(0);
      }
    }
  });
});
