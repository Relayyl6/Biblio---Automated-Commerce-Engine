import { describe, expect, it } from "vitest";
import {
  blacklistProvidusAccount,
  buildProvidusSettlementAck,
  computeProvidusAuthSignature,
  createDynamicAccountNumber,
  createReservedAccountNumber,
  updateProvidusAccountName,
  verifyProvidusTransaction,
  verifyProvidusWebhookSignature,
} from "./providusService";
import { normalizePaymentEvent, verifyWebhookSignature } from "./paymentService";

const CREDS = {
  clientId: "BIBLIO_TEST_CLIENT",
  clientSecret: "super-secret-providus-key-123",
  baseUrl: "https://vps.providusbank.com/vps/api",
};

describe("Providus Bank VPS integration", () => {
  it("computes and verifies SHA-512 X-Auth-Signature in constant time", () => {
    const sig = computeProvidusAuthSignature(CREDS.clientId, CREDS.clientSecret);
    expect(sig).toHaveLength(128);
    expect(verifyProvidusWebhookSignature(sig, CREDS)).toBe(true);
    expect(verifyProvidusWebhookSignature(sig.toUpperCase(), CREDS)).toBe(true);
    expect(verifyProvidusWebhookSignature("0".repeat(128), CREDS)).toBe(false);
    expect(verifyProvidusWebhookSignature("short", CREDS)).toBe(false);
    expect(verifyProvidusWebhookSignature(undefined, CREDS)).toBe(false);

    // Also verifies through paymentService.verifyWebhookSignature
    expect(
      verifyWebhookSignature(
        Buffer.from('{"sessionId":"s1"}'),
        sig,
        `${CREDS.clientId}:${CREDS.clientSecret}`,
        "providus",
      ),
    ).toBe(true);
  });

  it("normalizes official Providus VPS settlement notification payloads", () => {
    const payload = {
      sessionId: "000014261207190011223344556677",
      accountNumber: "9978123456",
      tranRemarks: "Biblio Order ORD-1042",
      transactionAmount: "28500.00",
      settledAmount: "28500.00",
      feeAmount: "0.00",
      vatAmount: "0.00",
      currency: "NGN",
      initiationTranRef: "INIT-991",
      settlementId: "20261207000111222",
      sourceAccountNumber: "0123456789",
      sourceAccountName: "CHINEDU OKAFOR",
      sourceBankName: "GTBANK",
      channelId: "1",
      tranDateTime: "2026-12-07 19:00:00",
    };

    const normalized = normalizePaymentEvent(payload);
    expect(normalized).toEqual({
      providerRef: "000014261207190011223344556677",
      virtualAccount: "9978123456",
      amountNgn: 28500,
      provider: "providus",
    });
  });

  it("provisions dynamic & reserved VANs with required Client-Id and X-Auth-Signature headers", async () => {
    const calls: Array<{ url: string; headers: Record<string, string>; body: any }> = [];
    const mockFetch = (async (url: string | URL | Request, init?: RequestInit) => {
      const u = String(url);
      calls.push({
        url: u,
        headers: (init?.headers || {}) as Record<string, string>,
        body: init?.body ? JSON.parse(String(init.body)) : undefined,
      });

      if (u.endsWith("/PiPCreateDynamicAccountNumber")) {
        return new Response(
          JSON.stringify({
            account_number: "9978123456",
            account_name: "Amaka Hub ORD-1042",
            requestSuccessful: true,
            responseMessage: "Operation successful",
            responseCode: "00",
            initiationTranRef: "REF-DYN-1",
          }),
          { status: 200 },
        );
      }
      if (u.endsWith("/PiPCreateReservedAccountNumber")) {
        return new Response(
          JSON.stringify({
            account_number: "9978654321",
            account_name: "Amaka Hub Reserved",
            requestSuccessful: true,
            responseMessage: "Operation successful",
            responseCode: "00",
          }),
          { status: 200 },
        );
      }
      if (u.includes("/PiPVerifyTransaction_sessionid")) {
        return new Response(
          JSON.stringify({
            sessionId: "SESS-777",
            settlementId: "SETT-777",
            accountNumber: "9978123456",
            transactionAmount: "28500",
            settledAmount: "28500",
            currency: "NGN",
          }),
          { status: 200 },
        );
      }
      return new Response(
        JSON.stringify({ requestSuccessful: true, responseMessage: "ok", responseCode: "00" }),
        { status: 200 },
      );
    }) as unknown as typeof fetch;

    const dyn = await createDynamicAccountNumber({
      accountName: "Amaka Hub ORD-1042",
      credentials: CREDS,
      fetchImpl: mockFetch,
    });
    expect(dyn.ok).toBe(true);
    expect(dyn.accountNumber).toBe("9978123456");
    expect(dyn.bankName).toBe("Providus Bank");
    expect(calls[0]?.headers["Client-Id"]).toBe(CREDS.clientId);
    expect(calls[0]?.headers["X-Auth-Signature"]).toBe(
      computeProvidusAuthSignature(CREDS.clientId, CREDS.clientSecret),
    );

    const resv = await createReservedAccountNumber({
      accountName: "Amaka Hub Reserved",
      bvn: "22112233445",
      credentials: CREDS,
      fetchImpl: mockFetch,
    });
    expect(resv.ok).toBe(true);
    expect(resv.accountNumber).toBe("9978654321");

    const upd = await updateProvidusAccountName({
      accountNumber: "9978123456",
      accountName: "Amaka Updated",
      credentials: CREDS,
      fetchImpl: mockFetch,
    });
    expect(upd.ok).toBe(true);

    const bl = await blacklistProvidusAccount({
      accountNumber: "9978123456",
      flag: 1,
      credentials: CREDS,
      fetchImpl: mockFetch,
    });
    expect(bl.ok).toBe(true);

    const ver = await verifyProvidusTransaction({
      sessionId: "SESS-777",
      credentials: CREDS,
      fetchImpl: mockFetch,
    });
    expect(ver.ok).toBe(true);
    expect(ver.settledAmountNgn).toBe(28500);
  });

  it("builds spec-compliant Providus settlement webhook ack codes (00/01/02/03)", () => {
    expect(buildProvidusSettlementAck("S1", "00")).toEqual({
      requestSuccessful: true,
      sessionId: "S1",
      responseMessage: "success",
      responseCode: "00",
    });
    expect(buildProvidusSettlementAck("S1", "01").responseCode).toBe("01");
    expect(buildProvidusSettlementAck("S1", "02").responseCode).toBe("02");
    expect(buildProvidusSettlementAck("S1", "03").requestSuccessful).toBe(false);
  });
});
