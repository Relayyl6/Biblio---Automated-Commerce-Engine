import { describe, it, expect } from "vitest";
import {
  computeMrrMetrics,
  redactInteractionText,
  scrubTelemetryProperties,
} from "../billing/entitlementService.js";
import {
  computeTotpCode,
  generateTotpSecretBase32,
  hashAdminPassword,
  requiresTwoFactor,
  validateAdminPasswordPolicy,
  verifyAdminPassword,
  verifyTotpCode,
} from "../admin/adminService.js";

describe("Phase 5 — Multi-Currency Pricing, MRR Math, Admin 2FA & Privacy Controls", () => {
  it("computes MRR/ARR in integer minor units while excluding Starter, trials & paused accounts", () => {
    const summary = computeMrrMetrics({
      reportingCurrency: "USD",
      subscriptions: [
        { merchantId: "m1", planCode: "pro", status: "active", currency: "USD", amountMinor: 899, billingInterval: "monthly" },
        { merchantId: "m2", planCode: "pro", status: "active", currency: "USD", amountMinor: 10000, billingInterval: "annual" },
        { merchantId: "m3", planCode: "starter", status: "starter", currency: "USD", amountMinor: 0, billingInterval: "monthly" },
        { merchantId: "m4", planCode: "pro", status: "trialing", currency: "USD", amountMinor: 899, billingInterval: "monthly" },
        { merchantId: "m5", planCode: "pro", status: "paused", currency: "USD", amountMinor: 899, billingInterval: "monthly" },
      ],
      platformCostsMinorUsd: 200,
    });

    // 899 + Math.round(10000 / 12) = 899 + 833 = 1732 minor cents ($17.32 MRR)
    expect(summary.mrrMinor).toBe(1732);
    expect(summary.arrMinor).toBe(1732 * 12);
    expect(summary.payingMerchants).toBe(2);
    expect(summary.starterMerchants).toBe(1);
    expect(summary.trialingMerchants).toBe(1);
    expect(summary.arpaMinor).toBe(866);
    expect(summary.grossMarginPct).toBeCloseTo(((1732 - 200) / 1732) * 100, 1);
  });

  it("enforces scrypt password hashing, policy & RFC-6238 TOTP 2FA verification", () => {
    expect(validateAdminPasswordPolicy("short")).toBeTruthy();
    expect(validateAdminPasswordPolicy("password1234")).toBeTruthy();
    expect(validateAdminPasswordPolicy("Biblo!StrongPass2026")).toBeNull();

    const hash = hashAdminPassword("Biblo!StrongPass2026");
    expect(verifyAdminPassword("Biblo!StrongPass2026", hash)).toBe(true);
    expect(verifyAdminPassword("WrongPassword12345", hash)).toBe(false);

    const secret = generateTotpSecretBase32();
    const code = computeTotpCode(secret);
    expect(verifyTotpCode(secret, code)).toBe(true);
    expect(verifyTotpCode(secret, "000000")).toBe(false);

    expect(requiresTwoFactor({ role: "admin", permissions: ["interactions.view"] })).toBe(true);
    expect(requiresTwoFactor({ role: "admin", permissions: ["telemetry.view"] })).toBe(false);
  });

  it("redacts phones, emails & account numbers on controlled inspection and scrubs telemetry PII", () => {
    const dirty = "Call +2348012345678 or adaeze@shop.ng, account 0123456789 for ₦50k";
    const clean = redactInteractionText(dirty);
    expect(clean).not.toContain("2348012345678");
    expect(clean).not.toContain("adaeze@shop.ng");
    expect(clean).not.toContain("0123456789");

    const scrubbed = scrubTelemetryProperties({
      screen: "/hub",
      planCode: "pro",
      phone: "+2348012345678",
      messageText: "secret buyer text",
      otpCode: "999999",
    });
    expect(scrubbed).toEqual({ screen: "/hub", planCode: "pro" });
  });
});
