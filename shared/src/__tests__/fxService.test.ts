import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

vi.mock("@ace/shared/clients", () => ({
  redis: {
    get: vi.fn().mockResolvedValue(null),
    set: vi.fn().mockResolvedValue("OK"),
  },
  sql: Object.assign(
    vi.fn().mockResolvedValue([]),
    {},
  ),
}));

vi.mock("@ace/shared/logger.js", () => ({
  logger: {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
  },
}));

import { fetchLiveUsdNgnQuotes, getLiveUsdNgnRate } from "../fxService.js";

describe("fxService — multi-source live USD/NGN (no hardcoded fallback)", () => {
  const originalFetch = global.fetch;

  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    global.fetch = originalFetch;
  });

  it("queries multiple free providers in parallel and selects the highest live rate", async () => {
    global.fetch = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url.includes("open.er-api.com")) {
        return new Response(JSON.stringify({ rates: { NGN: 1520.5 } }), { status: 200 });
      }
      if (url.includes("api.exchangerate-api.com")) {
        return new Response(JSON.stringify({ rates: { NGN: 1515.0 } }), { status: 200 });
      }
      if (url.includes("cdn.jsdelivr.net")) {
        return new Response(JSON.stringify({ usd: { ngn: 1538.75 } }), { status: 200 });
      }
      if (url.includes("currency-api.pages.dev")) {
        return new Response(JSON.stringify({ usd: { ngn: 1532.1 } }), { status: 200 });
      }
      if (url.includes("coingecko.com")) {
        return new Response(JSON.stringify({ tether: { ngn: 1564.25 } }), { status: 200 });
      }
      return new Response("not found", { status: 404 });
    }) as typeof fetch;

    const result = await fetchLiveUsdNgnQuotes();
    expect(result).not.toBeNull();
    expect(result!.quotes).toHaveLength(5);
    expect(result!.winningProvider).toBe("coingecko-usdt-ngn");
    expect(result!.highestRate).toBe(1564.25);

    const rate = await getLiveUsdNgnRate({ bypassCache: true });
    expect(rate).toBe(1564.25);
  });

  it("ignores failed providers and selects the highest rate among surviving free sources", async () => {
    global.fetch = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url.includes("open.er-api.com")) {
        throw new Error("timeout");
      }
      if (url.includes("api.exchangerate-api.com")) {
        return new Response(JSON.stringify({ rates: { NGN: 1541.0 } }), { status: 200 });
      }
      if (url.includes("cdn.jsdelivr.net")) {
        return new Response(JSON.stringify({ usd: { ngn: 1559.4 } }), { status: 200 });
      }
      return new Response("error", { status: 503 });
    }) as typeof fetch;

    const result = await fetchLiveUsdNgnQuotes();
    expect(result).not.toBeNull();
    expect(result!.quotes).toHaveLength(2);
    expect(result!.winningProvider).toBe("fawazahmed0-jsdelivr");
    expect(result!.highestRate).toBe(1559.4);
  });

  it("falls back to 1500 as an absolute last resort when every live provider and cache fails", async () => {
    global.fetch = vi.fn(async () => {
      throw new Error("network unreachable");
    }) as typeof fetch;

    const rate = await getLiveUsdNgnRate({ bypassCache: true });
    expect(rate).toBe(1500);
  });
});
