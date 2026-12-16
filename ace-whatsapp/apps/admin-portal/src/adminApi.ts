/**
 * Closed Admin API client (§1 #1).
 * Never queries product DB directly; authenticates only via opaque Admin Session token in memory.
 */

const ADMIN_API_BASE = (import.meta as any).env?.VITE_ADMIN_API_URL || "http://localhost:3004";

let inMemorySessionToken: string | null = null;

export function setAdminSessionToken(token: string | null) {
  inMemorySessionToken = token;
}

export function getAdminSessionToken(): string | null {
  return inMemorySessionToken;
}

async function adminFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...(init.headers as Record<string, string> | undefined),
  };
  if (inMemorySessionToken) {
    headers["x-admin-session"] = inMemorySessionToken;
  }
  const res = await fetch(`${ADMIN_API_BASE}${path}`, {
    ...init,
    credentials: "include",
    headers,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data?.error || `HTTP ${res.status}`) as Error & { code?: string; status?: number };
    err.code = data?.code;
    err.status = res.status;
    throw err;
  }
  return data as T;
}

export interface AdminProfile {
  id: string;
  email: string;
  name: string;
  role: "super_admin" | "admin";
  permissions: string[];
  mustChangePassword: boolean;
  twoFactorEnabled: boolean;
  requiresTwoFactorSetup?: boolean;
}

export const adminApi = {
  login: (payload: { email: string; password: string; totpCode?: string; recoveryCode?: string }) =>
    adminFetch<{ sessionToken: string; admin: AdminProfile }>("/admin-api/auth/login", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  me: () => adminFetch<{ admin: AdminProfile }>("/admin-api/auth/me"),
  changePassword: (newPassword: string) =>
    adminFetch<{ ok: boolean }>("/admin-api/auth/change-password", {
      method: "POST",
      body: JSON.stringify({ newPassword }),
    }),
  setupTotp: () =>
    adminFetch<{ otpauthUrl: string; manualSecret: string; devCurrentCode?: string }>("/admin-api/auth/totp/setup", {
      method: "POST",
      body: JSON.stringify({}),
    }),
  confirmTotp: (code: string) =>
    adminFetch<{ ok: boolean; recoveryCodes: string[] }>("/admin-api/auth/totp/confirm", {
      method: "POST",
      body: JSON.stringify({ code }),
    }),
  logout: () => adminFetch<{ ok: boolean }>("/admin-api/auth/logout", { method: "POST", body: JSON.stringify({}) }),

  connectionsHealth: () =>
    adminFetch<{ counts: Record<string, number>; sessions: any[] }>("/admin-api/connections/health"),
  controlConnection: (merchantId: string, action: "pause" | "resume" | "force_reconnect", reason: string) =>
    adminFetch<{ ok: boolean }>(`/admin-api/connections/${merchantId}/control`, {
      method: "POST",
      body: JSON.stringify({ action, reason }),
    }),
  alerts: () => adminFetch<{ incidents: any[]; emailRecipients: string[]; slackConfigured: boolean }>("/admin-api/alerts"),
  sendTestAlert: () => adminFetch<{ ok: boolean; incident: any }>("/admin-api/alerts/test", { method: "POST", body: JSON.stringify({}) }),

  merchants: () => adminFetch<{ merchants: any[] }>("/admin-api/merchants"),

  requestInteractionGrant: (merchantId: string, reasonCode: string, note: string) =>
    adminFetch<{ ok: boolean; grant: any }>("/admin-api/interactions/grant", {
      method: "POST",
      body: JSON.stringify({ merchantId, reasonCode, note }),
    }),
  fetchRedactedThreads: (merchantId: string, grantId: string) =>
    adminFetch<{ watermark: string; traces: any[]; leadMessages: any[] }>(
      `/admin-api/interactions/${merchantId}/threads?grantId=${encodeURIComponent(grantId)}`,
    ),

  pricingCatalogue: () =>
    adminFetch<{ plans: any[]; currencies: any[]; priceBook: any[]; allowances: any[]; creditPacks: any[] }>(
      "/admin-api/pricing/catalogue",
    ),
  publishPriceBookEntry: (payload: {
    planCode: string;
    currency: string;
    billingInterval: "monthly" | "annual";
    amountMinor: number;
  }) =>
    adminFetch<{ ok: boolean; entry: any }>("/admin-api/pricing/price-book", {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  revenueSummary: () => adminFetch<{ metrics: any; definitions: any[]; liveFxUsdNgn: number }>("/admin-api/revenue/summary"),
  costsSummary: () =>
    adminFetch<{ byModel: any[]; byFeature: any[]; byMerchant: any[]; freeTierWatch: any; modelPrices: any[] }>(
      "/admin-api/costs/summary",
    ),
  refunds: () => adminFetch<{ refunds: any[] }>("/admin-api/billing/refunds"),
  billingInvoices: () => adminFetch<{ invoices: any[]; creditNotes: any[]; dunningAttempts: any[] }>("/admin-api/billing/invoices"),
  runDunning: () => adminFetch<{ ok: boolean; result: any }>("/admin-api/billing/dunning/run", { method: "POST", body: JSON.stringify({}) }),
  reconciliation: () => adminFetch<{ totalInvoicesChecked: number; unpaidOpenInvoices: number; mismatches: any[] }>("/admin-api/billing/reconciliation"),
  issueCreditNote: (invoiceId: string, amountMinor: number, reason: string) =>
    adminFetch<{ ok: boolean; creditNote: any }>("/admin-api/billing/credit-notes", {
      method: "POST",
      body: JSON.stringify({ invoiceId, amountMinor, reason }),
    }),
  invoiceDocumentUrl: (id: string) => `${ADMIN_API_BASE}/admin-api/billing/invoices/${id}/document`,

  promotions: () => adminFetch<{ promotions: any[] }>("/admin-api/promotions"),
  campaigns: () => adminFetch<{ campaigns: any[] }>("/admin-api/campaigns"),
  createCampaign: (payload: { kind: "marketing" | "service"; subject: string; bodyText: string; recipientCount: number }) =>
    adminFetch<{ ok: boolean; campaign: any; requiresSecondApproval: boolean }>("/admin-api/campaigns", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  dispatchCampaign: (id: string) => adminFetch<{ ok: boolean; result: any }>(`/admin-api/campaigns/${id}/dispatch`, { method: "POST", body: JSON.stringify({}) }),
  controlCampaign: (id: string, action: "pause" | "resume" | "cancel") =>
    adminFetch<{ ok: boolean }>(`/admin-api/campaigns/${id}/${action}`, { method: "POST", body: JSON.stringify({}) }),
  senderHealth: (domain?: string) =>
    adminFetch<any>(`/admin-api/campaigns/sender-health${domain ? `?domain=${encodeURIComponent(domain)}` : ""}`),
  announcements: () => adminFetch<{ announcements: any[] }>("/admin-api/announcements"),
  createAnnouncement: (payload: { kind: string; titleEn: string; bodyEn: string; dismissible?: boolean }) =>
    adminFetch<{ ok: boolean; announcement: any }>("/admin-api/announcements", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  exportCsvUrl: (resource: "merchants" | "audit" | "campaigns") => `${ADMIN_API_BASE}/admin-api/exports/${resource}`,

  telemetrySummary: () => adminFetch<{ events: any[] }>("/admin-api/telemetry/summary"),
  settings: () => adminFetch<{ settings: any[]; history: any[] }>("/admin-api/settings"),
  updateSetting: (key: string, value: unknown, reason: string) =>
    adminFetch<{ ok: boolean }>(`/admin-api/settings/${encodeURIComponent(key)}`, {
      method: "PUT",
      body: JSON.stringify({ value, reason }),
    }),
  rollbackSetting: (key: string, version: number) =>
    adminFetch<{ ok: boolean }>(`/admin-api/settings/${encodeURIComponent(key)}/rollback`, {
      method: "POST",
      body: JSON.stringify({ version }),
    }),

  staff: () => adminFetch<{ staff: any[] }>("/admin-api/staff"),
  createStaff: (payload: { email: string; name: string; role: "super_admin" | "admin"; permissions: string[] }) =>
    adminFetch<{ ok: boolean; staff: any; oneTimeInitialPassword: string }>("/admin-api/staff", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  approvals: () => adminFetch<{ requests: any[] }>("/admin-api/approvals"),
  decideApproval: (id: string, decision: "approved" | "rejected", note: string) =>
    adminFetch<{ ok: boolean }>(`/admin-api/approvals/${id}/decide`, {
      method: "POST",
      body: JSON.stringify({ decision, note }),
    }),
  sessions: () => adminFetch<{ sessions: any[] }>("/admin-api/auth/sessions"),
  revokeSession: (prefix: string) => adminFetch<{ ok: boolean }>(`/admin-api/auth/sessions/${prefix}`, { method: "DELETE" }),
  accessReview: () => adminFetch<{ generatedAt: string; staff: any[] }>("/admin-api/auth/access-review"),
  auditLogs: () => adminFetch<{ logs: any[] }>("/admin-api/audit"),
};
