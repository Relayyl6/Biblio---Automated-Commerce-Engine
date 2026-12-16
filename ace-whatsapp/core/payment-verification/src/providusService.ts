// core/payment-verification/src/providusService.ts
//
// Direct Providus Bank Virtual Payment Services (VPS) API Client & Webhook Auth.
//
// Official Providus VPS specification:
//   - Headers:
//       Client-Id:        PROVIDUS_CLIENT_ID
//       X-Auth-Signature: SHA-512("${PROVIDUS_CLIENT_ID}:${PROVIDUS_CLIENT_SECRET}") hex
//   - Dynamic VAN creation:   POST /PiPCreateDynamicAccountNumber
//   - Reserved VAN creation:  POST /PiPCreateReservedAccountNumber
//   - Update account name:    POST /PiPUpdateAccountName
//   - Blacklist account:      POST /PiPBlacklistAccount
//   - Verify transaction:     GET  /PiPVerifyTransaction_sessionid?session_id=...
//                             GET  /PiPVerifyTransaction_settlementid?settlement_id=...
//   - Settlement webhook ack: { requestSuccessful, sessionId, responseMessage, responseCode }
//       "00" = success, "01" = duplicate transaction, "02" = rejected transaction, "03" = system failure

import crypto from "node:crypto";

export const DEFAULT_PROVIDUS_BASE_URL = "https://vps.providusbank.com/vps/api";

export interface ProvidusCredentials {
  clientId: string;
  clientSecret: string;
  baseUrl?: string;
}

export interface ProvidusAccountResult {
  ok: boolean;
  accountNumber?: string;
  accountName?: string;
  bankName: "Providus Bank";
  initiationTranRef?: string;
  responseCode?: string;
  responseMessage?: string;
  error?: string;
}

export interface ProvidusTransactionVerification {
  ok: boolean;
  sessionId?: string;
  settlementId?: string;
  accountNumber?: string;
  transactionAmountNgn?: number;
  settledAmountNgn?: number;
  feeAmountNgn?: number;
  vatAmountNgn?: number;
  currency?: string;
  sourceAccountName?: string;
  sourceBankName?: string;
  tranDateTime?: string;
  raw?: Record<string, unknown>;
  error?: string;
}

export type ProvidusAckCode = "00" | "01" | "02" | "03";

export interface ProvidusSettlementAck {
  requestSuccessful: boolean;
  sessionId: string;
  responseMessage: string;
  responseCode: ProvidusAckCode;
}

export function resolveProvidusCredentials(
  override?: Partial<ProvidusCredentials>,
): ProvidusCredentials | null {
  const clientId = (override?.clientId ?? process.env.PROVIDUS_CLIENT_ID ?? "").trim();
  const clientSecret = (override?.clientSecret ?? process.env.PROVIDUS_CLIENT_SECRET ?? "").trim();
  if (!clientId || !clientSecret) return null;
  const baseUrl = (
    override?.baseUrl ??
    process.env.PROVIDUS_BASE_URL ??
    DEFAULT_PROVIDUS_BASE_URL
  )
    .trim()
    .replace(/\/+$/, "");
  return { clientId, clientSecret, baseUrl };
}

export function isProvidusConfigured(override?: Partial<ProvidusCredentials>): boolean {
  return resolveProvidusCredentials(override) !== null;
}

/**
 * Computes Providus Bank VPS `X-Auth-Signature`: SHA-512 hex of `${clientId}:${clientSecret}`.
 */
export function computeProvidusAuthSignature(
  clientId: string,
  clientSecret: string,
): string {
  return crypto
    .createHash("sha512")
    .update(`${clientId.trim()}:${clientSecret.trim()}`, "utf8")
    .digest("hex");
}

/**
 * Constant-time verification of incoming Providus `X-Auth-Signature` header.
 */
export function verifyProvidusWebhookSignature(
  signatureHeader: string | undefined,
  override?: Partial<ProvidusCredentials>,
): boolean {
  if (!signatureHeader || !signatureHeader.trim()) return false;
  const creds = resolveProvidusCredentials(override);
  if (!creds) return false;

  const provided = signatureHeader.trim().toLowerCase();
  const expected = computeProvidusAuthSignature(
    creds.clientId,
    creds.clientSecret,
  ).toLowerCase();

  const a = Buffer.from(provided, "utf8");
  const b = Buffer.from(expected, "utf8");
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

/**
 * Builds the exact JSON payload Providus Bank VPS expects in response to settlement notifications.
 */
export function buildProvidusSettlementAck(
  sessionId: string,
  responseCode: ProvidusAckCode,
): ProvidusSettlementAck {
  const safeSession = sessionId || "";
  switch (responseCode) {
    case "00":
      return {
        requestSuccessful: true,
        sessionId: safeSession,
        responseMessage: "success",
        responseCode: "00",
      };
    case "01":
      return {
        requestSuccessful: true,
        sessionId: safeSession,
        responseMessage: "duplicate transaction",
        responseCode: "01",
      };
    case "02":
      return {
        requestSuccessful: true,
        sessionId: safeSession,
        responseMessage: "rejected transaction",
        responseCode: "02",
      };
    default:
      return {
        requestSuccessful: false,
        sessionId: safeSession,
        responseMessage: "system failure, retry",
        responseCode: "03",
      };
  }
}

function buildProvidusHeaders(creds: ProvidusCredentials): Record<string, string> {
  return {
    "Content-Type": "application/json",
    "Client-Id": creds.clientId,
    "X-Auth-Signature": computeProvidusAuthSignature(creds.clientId, creds.clientSecret),
  };
}

/**
 * Provisions a one-time dynamic Providus Bank virtual account number for an order checkout.
 */
export async function createDynamicAccountNumber(params: {
  accountName: string;
  credentials?: Partial<ProvidusCredentials>;
  fetchImpl?: typeof fetch;
}): Promise<ProvidusAccountResult> {
  const creds = resolveProvidusCredentials(params.credentials);
  if (!creds) {
    return {
      ok: false,
      bankName: "Providus Bank",
      error: "Providus VPS credentials (PROVIDUS_CLIENT_ID / PROVIDUS_CLIENT_SECRET) not configured",
    };
  }

  const doFetch = params.fetchImpl ?? fetch;
  const cleanName = params.accountName.replace(/[^\w\s-]/g, "").trim().slice(0, 60) || "Biblio Checkout";

  try {
    const res = await doFetch(`${creds.baseUrl}/PiPCreateDynamicAccountNumber`, {
      method: "POST",
      headers: buildProvidusHeaders(creds),
      body: JSON.stringify({ account_name: cleanName }),
      signal: AbortSignal.timeout(10_000),
    });

    const data = (await res.json().catch(() => ({}))) as Record<string, any>;
    const acct = String(data.account_number || "").trim();
    if (!res.ok || !data.requestSuccessful || !/^\d{10}$/.test(acct)) {
      return {
        ok: false,
        bankName: "Providus Bank",
        responseCode: String(data.responseCode || res.status),
        responseMessage: String(data.responseMessage || "Failed to provision Providus dynamic VAN"),
        error: `Providus HTTP ${res.status}: ${JSON.stringify(data)}`,
      };
    }

    return {
      ok: true,
      accountNumber: acct,
      accountName: String(data.account_name || cleanName),
      bankName: "Providus Bank",
      initiationTranRef: data.initiationTranRef ? String(data.initiationTranRef) : undefined,
      responseCode: String(data.responseCode || "00"),
      responseMessage: String(data.responseMessage || "Operation successful"),
    };
  } catch (err: any) {
    return {
      ok: false,
      bankName: "Providus Bank",
      error: err?.message || "Providus network error",
    };
  }
}

/**
 * Provisions a persistent reserved Providus Bank virtual account number (e.g. merchant/VIP buyer).
 */
export async function createReservedAccountNumber(params: {
  accountName: string;
  bvn?: string;
  credentials?: Partial<ProvidusCredentials>;
  fetchImpl?: typeof fetch;
}): Promise<ProvidusAccountResult> {
  const creds = resolveProvidusCredentials(params.credentials);
  if (!creds) {
    return {
      ok: false,
      bankName: "Providus Bank",
      error: "Providus VPS credentials not configured",
    };
  }

  const doFetch = params.fetchImpl ?? fetch;
  const cleanName = params.accountName.replace(/[^\w\s-]/g, "").trim().slice(0, 60) || "Biblio Merchant";

  try {
    const res = await doFetch(`${creds.baseUrl}/PiPCreateReservedAccountNumber`, {
      method: "POST",
      headers: buildProvidusHeaders(creds),
      body: JSON.stringify({
        account_name: cleanName,
        bvn: params.bvn ? String(params.bvn).trim() : "",
      }),
      signal: AbortSignal.timeout(10_000),
    });

    const data = (await res.json().catch(() => ({}))) as Record<string, any>;
    const acct = String(data.account_number || "").trim();
    if (!res.ok || !data.requestSuccessful || !/^\d{10}$/.test(acct)) {
      return {
        ok: false,
        bankName: "Providus Bank",
        responseCode: String(data.responseCode || res.status),
        responseMessage: String(data.responseMessage || "Failed to provision reserved VAN"),
        error: `Providus HTTP ${res.status}: ${JSON.stringify(data)}`,
      };
    }

    return {
      ok: true,
      accountNumber: acct,
      accountName: String(data.account_name || cleanName),
      bankName: "Providus Bank",
      initiationTranRef: data.initiationTranRef ? String(data.initiationTranRef) : undefined,
      responseCode: String(data.responseCode || "00"),
      responseMessage: String(data.responseMessage || "Operation successful"),
    };
  } catch (err: any) {
    return {
      ok: false,
      bankName: "Providus Bank",
      error: err?.message || "Providus network error",
    };
  }
}

/**
 * Updates the display name on an existing Providus virtual account.
 */
export async function updateProvidusAccountName(params: {
  accountNumber: string;
  accountName: string;
  credentials?: Partial<ProvidusCredentials>;
  fetchImpl?: typeof fetch;
}): Promise<{ ok: boolean; responseMessage?: string; error?: string }> {
  const creds = resolveProvidusCredentials(params.credentials);
  if (!creds) return { ok: false, error: "Providus VPS credentials not configured" };
  const doFetch = params.fetchImpl ?? fetch;

  try {
    const res = await doFetch(`${creds.baseUrl}/PiPUpdateAccountName`, {
      method: "POST",
      headers: buildProvidusHeaders(creds),
      body: JSON.stringify({
        account_number: params.accountNumber.trim(),
        account_name: params.accountName.trim().slice(0, 60),
      }),
      signal: AbortSignal.timeout(10_000),
    });
    const data = (await res.json().catch(() => ({}))) as Record<string, any>;
    return {
      ok: res.ok && Boolean(data.requestSuccessful),
      responseMessage: String(data.responseMessage || ""),
      error: res.ok && data.requestSuccessful ? undefined : `Providus HTTP ${res.status}`,
    };
  } catch (err: any) {
    return { ok: false, error: err?.message || "Providus network error" };
  }
}

/**
 * Blacklists (flag = 1) or unblacklists (flag = 0) a Providus virtual account.
 */
export async function blacklistProvidusAccount(params: {
  accountNumber: string;
  flag: 0 | 1;
  credentials?: Partial<ProvidusCredentials>;
  fetchImpl?: typeof fetch;
}): Promise<{ ok: boolean; responseMessage?: string; error?: string }> {
  const creds = resolveProvidusCredentials(params.credentials);
  if (!creds) return { ok: false, error: "Providus VPS credentials not configured" };
  const doFetch = params.fetchImpl ?? fetch;

  try {
    const res = await doFetch(`${creds.baseUrl}/PiPBlacklistAccount`, {
      method: "POST",
      headers: buildProvidusHeaders(creds),
      body: JSON.stringify({
        account_number: params.accountNumber.trim(),
        blacklist_flg: params.flag,
      }),
      signal: AbortSignal.timeout(10_000),
    });
    const data = (await res.json().catch(() => ({}))) as Record<string, any>;
    return {
      ok: res.ok && Boolean(data.requestSuccessful),
      responseMessage: String(data.responseMessage || ""),
      error: res.ok && data.requestSuccessful ? undefined : `Providus HTTP ${res.status}`,
    };
  } catch (err: any) {
    return { ok: false, error: err?.message || "Providus network error" };
  }
}

/**
 * Verifies a settlement transaction directly with Providus Bank VPS by sessionId or settlementId.
 */
export async function verifyProvidusTransaction(params: {
  sessionId?: string;
  settlementId?: string;
  credentials?: Partial<ProvidusCredentials>;
  fetchImpl?: typeof fetch;
}): Promise<ProvidusTransactionVerification> {
  const creds = resolveProvidusCredentials(params.credentials);
  if (!creds) {
    return { ok: false, error: "Providus VPS credentials not configured" };
  }
  if (!params.sessionId && !params.settlementId) {
    return { ok: false, error: "sessionId or settlementId is required" };
  }

  const doFetch = params.fetchImpl ?? fetch;
  const endpoint = params.sessionId
    ? `${creds.baseUrl}/PiPVerifyTransaction_sessionid?session_id=${encodeURIComponent(params.sessionId)}`
    : `${creds.baseUrl}/PiPVerifyTransaction_settlementid?settlement_id=${encodeURIComponent(params.settlementId!)}`;

  try {
    const res = await doFetch(endpoint, {
      method: "GET",
      headers: buildProvidusHeaders(creds),
      signal: AbortSignal.timeout(10_000),
    });
    const data = (await res.json().catch(() => ({}))) as Record<string, any>;
    if (!res.ok || (!data.sessionId && !data.settlementId && !data.accountNumber)) {
      return {
        ok: false,
        raw: data,
        error: `Providus verify failed (${res.status}): ${JSON.stringify(data)}`,
      };
    }

    return {
      ok: true,
      sessionId: data.sessionId ? String(data.sessionId) : undefined,
      settlementId: data.settlementId ? String(data.settlementId) : undefined,
      accountNumber: data.accountNumber ? String(data.accountNumber) : undefined,
      transactionAmountNgn:
        data.transactionAmount !== undefined ? Number(data.transactionAmount) : undefined,
      settledAmountNgn:
        data.settledAmount !== undefined ? Number(data.settledAmount) : undefined,
      feeAmountNgn: data.feeAmount !== undefined ? Number(data.feeAmount) : undefined,
      vatAmountNgn: data.vatAmount !== undefined ? Number(data.vatAmount) : undefined,
      currency: data.currency ? String(data.currency) : "NGN",
      sourceAccountName: data.sourceAccountName ? String(data.sourceAccountName) : undefined,
      sourceBankName: data.sourceBankName ? String(data.sourceBankName) : undefined,
      tranDateTime: data.tranDateTime ? String(data.tranDateTime) : undefined,
      raw: data,
    };
  } catch (err: any) {
    return { ok: false, error: err?.message || "Providus verify network error" };
  }
}
