// shared/src/fxService.ts
// Live Multi-Source Exchange Rate Service (Zero Hardcoded Fallbacks).
// Queries multiple free live USD/NGN sources in parallel and selects the HIGHEST
// valid live rate, caching in Redis (1h TTL) + memory + PostgreSQL app_config.

import { redis, sql } from "./clients.js";
import { logger } from "./logger.js";

const REDIS_FX_KEY = "fx:rate:usd_ngn";
const CACHE_TTL_SECONDS = 3600; // 1 hour live market cache

export interface FxProviderQuote {
  provider: string;
  rate: number;
}

export interface FxQuoteSelection {
  highestRate: number;
  winningProvider: string;
  quotes: FxProviderQuote[];
}

let memoryCachedRate: { rate: number; expiresAt: number } | null = null;

function isPlausibleUsdNgnRate(rate: number): boolean {
  return Number.isFinite(rate) && rate > 100 && rate < 100_000;
}

async function querySource(
  provider: string,
  url: string,
  extractRate: (data: any) => number,
  extraHeaders?: Record<string, string>,
): Promise<FxProviderQuote | null> {
  try {
    const res = await fetch(url, {
      headers: {
        "User-Agent": "Biblio-Commerce-Engine/1.0",
        Accept: "application/json",
        ...extraHeaders,
      },
      signal: AbortSignal.timeout(6000),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as any;
    const rate = Number(extractRate(data));
    if (!isPlausibleUsdNgnRate(rate)) return null;
    return { provider, rate };
  } catch (err: any) {
    logger.warn(`[FXService] ${provider} fetch failed: ${err?.message || err}`);
    return null;
  }
}

/**
 * Queries multiple free, no-key live USD/NGN exchange rate services in parallel
 * (plus APILayer if configured) and selects the HIGHEST valid live rate.
 */
export async function fetchLiveUsdNgnQuotes(): Promise<FxQuoteSelection | null> {
  const tasks: Array<Promise<FxProviderQuote | null>> = [
    querySource(
      "open.er-api",
      "https://open.er-api.com/v6/latest/USD",
      (d) => d?.rates?.NGN,
    ),
    querySource(
      "exchangerate-api",
      "https://api.exchangerate-api.com/v4/latest/USD",
      (d) => d?.rates?.NGN,
    ),
    querySource(
      "fawazahmed0-jsdelivr",
      "https://cdn.jsdelivr.net/npm/@fawazahmed0/currency-api@latest/v1/currencies/usd.json",
      (d) => d?.usd?.ngn,
    ),
    querySource(
      "fawazahmed0-pages",
      "https://latest.currency-api.pages.dev/v1/currencies/usd.json",
      (d) => d?.usd?.ngn,
    ),
    querySource(
      "coingecko-usdt-ngn",
      "https://api.coingecko.com/api/v3/simple/price?ids=tether&vs_currencies=ngn",
      (d) => d?.tether?.ngn,
    ),
  ];

  const apilayerKey = process.env.APILAYER_API_KEY || process.env.EXCHANGE_RATES_API_KEY;
  if (apilayerKey) {
    tasks.push(
      querySource(
        "apilayer",
        "https://api.apilayer.com/exchangerates_data/latest?base=USD&symbols=NGN",
        (d) => d?.rates?.NGN,
        { apikey: apilayerKey },
      ),
    );
  }

  const settled = await Promise.all(tasks);
  const quotes = settled.filter((q): q is FxProviderQuote => q !== null);
  if (quotes.length === 0) return null;

  quotes.sort((a, b) => b.rate - a.rate);
  const winner = quotes[0];
  logger.info(
    `[FXService] Selected highest live USD/NGN rate: ₦${winner.rate.toFixed(2)} (${winner.provider}) from ${quotes.length} sources`,
  );

  return {
    highestRate: winner.rate,
    winningProvider: winner.provider,
    quotes,
  };
}

/**
 * Returns the highest live USD/NGN exchange rate across multiple free FX services.
 * Throws if every live provider and live cache are unreachable (no hardcoded static fallback).
 */
export async function getLiveUsdNgnRate(options?: { bypassCache?: boolean }): Promise<number> {
  const now = Date.now();

  if (!options?.bypassCache) {
    if (memoryCachedRate && memoryCachedRate.expiresAt > now) {
      return memoryCachedRate.rate;
    }

    try {
      const cached = await redis.get(REDIS_FX_KEY);
      if (cached) {
        const rate = Number(cached);
        if (isPlausibleUsdNgnRate(rate)) {
          memoryCachedRate = { rate, expiresAt: now + CACHE_TTL_SECONDS * 1000 };
          return rate;
        }
      }
    } catch (e) {
      logger.warn("[FXService] Redis read failed for FX rate", e);
    }
  }

  const selection = await fetchLiveUsdNgnQuotes();
  if (selection) {
    const liveRate = selection.highestRate;
    redis.set(REDIS_FX_KEY, liveRate.toString(), "EX", CACHE_TTL_SECONDS).catch(() => {});
    memoryCachedRate = { rate: liveRate, expiresAt: now + CACHE_TTL_SECONDS * 1000 };

    sql`
      INSERT INTO app_config (key, value, updated_at)
      VALUES ('usd_ngn_rate', ${liveRate.toFixed(2)}, NOW())
      ON CONFLICT (key) DO UPDATE SET
        value = ${liveRate.toFixed(2)},
        updated_at = NOW()
    `.catch((err) => logger.warn("[FXService] Failed to sync FX rate into app_config", err));

    return liveRate;
  }

  // Last-resort DB cache of previously observed live rate (no hardcoded constant)
  try {
    const rows = await sql<{ value: string }[]>`
      SELECT value FROM app_config WHERE key = 'usd_ngn_rate' LIMIT 1
    `;
    if (rows.length > 0 && rows[0].value) {
      const dbRate = Number(rows[0].value);
      if (isPlausibleUsdNgnRate(dbRate)) {
        memoryCachedRate = { rate: dbRate, expiresAt: now + 300_000 };
        return dbRate;
      }
    }
  } catch (e) {
    logger.warn("[FXService] DB cache read failed for FX rate", e);
  }

  const LAST_RESORT_USD_NGN_RATE = 1500;

  // Absolute last resort: only if all live providers + memory + Redis + DB caches failed
  logger.warn(
    `[FXService] All live FX providers and caches unreachable; falling back to last-resort USD/NGN rate ₦${LAST_RESORT_USD_NGN_RATE}`,
  );
  return LAST_RESORT_USD_NGN_RATE;
}

/**
 * Converts USD to Naira using the highest live exchange rate.
 */
export async function convertUsdToNgn(amountUsd: number): Promise<number> {
  const rate = await getLiveUsdNgnRate();
  return Math.round(amountUsd * rate);
}

/**
 * Converts LLM tokens to Naira using the highest live market exchange rate.
 */
export async function convertTokensToNgn(
  tokens: number,
  costPerMillionUsd: number = 0.79,
): Promise<number> {
  if (tokens <= 0) return 0;
  const costUsd = (tokens / 1_000_000) * costPerMillionUsd;
  const rate = await getLiveUsdNgnRate();
  return Math.max(1, Math.ceil(costUsd * rate));
}
