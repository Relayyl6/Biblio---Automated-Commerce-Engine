import { z } from 'zod';

export const CurrencyCodeSchema = z.enum(['NGN']);
export type CurrencyCode = z.infer<typeof CurrencyCodeSchema>;

export const MoneySchema = z.object({
  amountMinor: z.number().int(),
  currency: CurrencyCodeSchema,
});
export type Money = z.infer<typeof MoneySchema>;

export function createMoney(amountMinor: number, currency: CurrencyCode = 'NGN'): Money {
  if (!Number.isSafeInteger(amountMinor)) {
    throw new Error(`Money amountMinor must be an integer in minor units (kobo), got ${amountMinor}`);
  }
  return { amountMinor, currency };
}

export function assertPositiveKobo(amountKobo: number, label = 'amountKobo'): number {
  if (!Number.isSafeInteger(amountKobo) || amountKobo <= 0) {
    throw new Error(`${label} must be a positive integer kobo amount, got ${amountKobo}`);
  }
  return amountKobo;
}

/**
 * Safely converts an NGN numeric/string decimal (boundary input only) to exact integer kobo
 * without IEEE-754 float drift (e.g. "2850.10" -> 285010, never 285009).
 */
export function ngnBoundaryToKoboInt(ngn: number | string): number {
  const raw = typeof ngn === 'number' ? ngn.toFixed(2) : String(ngn).trim();
  if (!/^-?\d+(?:\.\d+)?$/.test(raw)) {
    throw new Error(`Invalid NGN amount at boundary: "${ngn}"`);
  }
  const negative = raw.startsWith('-');
  const unsigned = negative ? raw.slice(1) : raw;
  const [wholePart, fracPart = ''] = unsigned.split('.');
  const paddedFrac = (fracPart + '00').slice(0, 2);
  const thirdDigit = fracPart.length > 2 ? Number(fracPart[2]) : 0;
  let kobo = Number(wholePart) * 100 + Number(paddedFrac);
  if (thirdDigit >= 5) kobo += 1;
  if (!Number.isSafeInteger(kobo)) {
    throw new Error(`Kobo amount overflow for "${ngn}"`);
  }
  return negative ? -kobo : kobo;
}

export function koboIntToNgn(amountKobo: number): number {
  if (!Number.isSafeInteger(amountKobo)) {
    throw new Error(`Expected integer kobo amount, got ${amountKobo}`);
  }
  return amountKobo / 100;
}

export function formatMoneyNgn(amountKobo: number): string {
  const naira = koboIntToNgn(amountKobo);
  return `₦${naira.toLocaleString('en-NG', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;
}

export function addMoney(a: Money, b: Money): Money {
  if (a.currency !== b.currency) {
    throw new Error(`Currency mismatch: ${a.currency} vs ${b.currency}`);
  }
  return createMoney(a.amountMinor + b.amountMinor, a.currency);
}

export function subtractMoney(a: Money, b: Money): Money {
  if (a.currency !== b.currency) {
    throw new Error(`Currency mismatch: ${a.currency} vs ${b.currency}`);
  }
  return createMoney(a.amountMinor - b.amountMinor, a.currency);
}

/**
 * Computes price variance in integer basis points (1% = 100 bps, 10% = 1000 bps).
 */
export function computeOverBudgetBps(quotedKobo: number, budgetKobo: number): number {
  assertPositiveKobo(quotedKobo, 'quotedKobo');
  assertPositiveKobo(budgetKobo, 'budgetKobo');
  if (quotedKobo <= budgetKobo) return 0;
  return Math.ceil(((quotedKobo - budgetKobo) * 10_000) / budgetKobo);
}
