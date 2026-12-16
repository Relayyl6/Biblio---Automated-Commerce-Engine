import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import {
  encryptTenantSecret,
  decryptTenantSecret,
  isEncryptedTenantSecret,
} from "../crypto/tenantEncryption.js";
import { assertChannelOutreachAllowed } from "../channels/channelAdapter.js";
import { routeOtpDelivery, buildWhatsAppVerificationLink } from "../auth/otpRouter.js";

describe("Phase 2 — Per-Tenant Encryption, Channel Guardrails & OTP Router", () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    process.env = { ...originalEnv };
    process.env.ENCRYPTION_MASTER_KEY = "test-master-key-for-phase2-unit-tests";
  });

  afterEach(() => {
    process.env = originalEnv;
    vi.restoreAllMocks();
  });

  it("encrypts Baileys credentials per-tenant with AES-256-GCM and blocks cross-tenant decryption", () => {
    const secretJson = JSON.stringify({ noiseKey: { private: "top-secret-key" }, me: { id: "2348012345678" } });
    const ciphertext = encryptTenantSecret("vendor-A", secretJson);

    expect(isEncryptedTenantSecret(ciphertext)).toBe(true);
    expect(ciphertext).not.toContain("top-secret-key");
    expect(decryptTenantSecret("vendor-A", ciphertext)).toBe(secretJson);

    // Decrypting vendor-A ciphertext with vendor-B's key MUST throw
    expect(() => decryptTenantSecret("vendor-B", ciphertext)).toThrow();
  });

  it("transparently passes through legacy unencrypted JSON for seamless migration", () => {
    const legacy = '{"noiseKey":{"public":"abc"}}';
    expect(isEncryptedTenantSecret(legacy)).toBe(false);
    expect(decryptTenantSecret("vendor-A", legacy)).toBe(legacy);
  });

  it("blocks cold outreach and bulk broadcasts on Quick Connect (Baileys) while allowing Official channels", () => {
    const blocked = assertChannelOutreachAllowed("whatsapp_baileys", true);
    expect(blocked.allowed).toBe(false);
    expect(blocked.reason).toMatch(/Quick Connect/i);

    expect(assertChannelOutreachAllowed("whatsapp_baileys", false).allowed).toBe(true);
    expect(assertChannelOutreachAllowed("whatsapp_official", true).allowed).toBe(true);
    expect(assertChannelOutreachAllowed("email", true).allowed).toBe(true);
  });

  it("strictly forbids Baileys for OTP delivery", async () => {
    const res = await routeOtpDelivery({
      phone: "+2348012345678",
      code: "654321",
      preferredChannel: "baileys",
    });
    expect(res.sent).toBe(false);
    expect(res.channel).toBe("blocked");
  });

  it("prioritizes ₦0 user-initiated WhatsApp verification when official Biblo WABA line is configured", async () => {
    process.env.BIBLIO_OFFICIAL_VERIFY_WHATSAPP_NUMBER = "2348099990000";
    const link = buildWhatsAppVerificationLink("482910");
    expect(link).toContain("https://wa.me/2348099990000?text=");

    const res = await routeOtpDelivery({
      phone: "+2348012345678",
      email: "merchant@shop.ng",
      code: "482910",
    });
    expect(res.sent).toBe(true);
    expect(res.channel).toBe("whatsapp_user_initiated");
    expect(res.estimatedCostNgn).toBe(0);
    expect(res.whatsappDeepLink).toBe(link);
  });

  it("enforces daily SMS spend caps and falls back to ₦0 Email OTP", async () => {
    delete process.env.BIBLIO_OFFICIAL_VERIFY_WHATSAPP_NUMBER;
    delete process.env.TEXTBEE_API_KEY;
    process.env.TERMII_API_KEY = "test_termii_key";

    const sendEmailFn = vi.fn().mockResolvedValue({ sent: true, provider: "brevo" });
    const res = await routeOtpDelivery({
      phone: "+2348012345678",
      email: "merchant@shop.ng",
      code: "778899",
      dailySmsSpendNgn: 10_000,
      dailySmsCapNgn: 10_000,
      sendEmailFn,
    });

    expect(res.sent).toBe(true);
    expect(res.channel).toBe("email");
    expect(res.estimatedCostNgn).toBe(0);
    expect(sendEmailFn).toHaveBeenCalledWith("merchant@shop.ng", "778899");
  });
});
