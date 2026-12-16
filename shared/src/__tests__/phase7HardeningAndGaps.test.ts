import crypto from "node:crypto";
import { describe, it, expect } from "vitest";
import { hashAdminPassword, verifyAdminPassword } from "../admin/adminService.js";
import { verifyAppAttestationToken } from "../auth/otpSecurity.js";
import { buildUnsubscribeToken, verifyUnsubscribeToken } from "../channels/massEmailService.js";
import { scrubExternalObservabilityPayload, scrubStringForExternalTelemetry } from "../observability/telemetryClients.js";

describe("Gap Closure Hardening — Argon2id, Attestation, Unsubscribe & Zero-PII Telemetry", () => {
  it("hashes and verifies admin passwords with native argon2id while preserving legacy scrypt verify", () => {
    const hash = hashAdminPassword("BiblioStrongPassphrase#2026");
    expect(hash.startsWith("argon2id:")).toBe(true);
    expect(verifyAdminPassword("BiblioStrongPassphrase#2026", hash)).toBe(true);
    expect(verifyAdminPassword("WrongPassphrase#2026", hash)).toBe(false);

    // Legacy scrypt format verification
    const salt = crypto.randomBytes(16).toString("hex");
    const derived = crypto.scryptSync("LegacyPassphrase#2026", salt, 64).toString("hex");
    const legacyHash = `scrypt:${salt}:${derived}`;
    expect(verifyAdminPassword("LegacyPassphrase#2026", legacyHash)).toBe(true);
  });

  it("enforces Play Integrity / App Attest challenge validation on OTP requests", () => {
    process.env.APP_ATTESTATION_HMAC_SECRET = "attest-test-secret-32-chars-minimum";
    const missing = verifyAppAttestationToken({ enforce: true });
    expect(missing.ok).toBe(false);

    const expMs = Date.now() + 60_000;
    const sig = crypto
      .createHmac("sha256", process.env.APP_ATTESTATION_HMAC_SECRET)
      .update(`android:dev123:${expMs}`)
      .digest("hex");
    const validToken = `android:dev123:${expMs}:${sig}`;

    expect(verifyAppAttestationToken({ token: validToken, deviceId: "dev123", enforce: true }).ok).toBe(true);
    expect(verifyAppAttestationToken({ token: validToken, deviceId: "other-device", enforce: true }).ok).toBe(false);

    const expiredSig = crypto
      .createHmac("sha256", process.env.APP_ATTESTATION_HMAC_SECRET)
      .update(`android:dev123:1000`)
      .digest("hex");
    expect(verifyAppAttestationToken({ token: `android:dev123:1000:${expiredSig}`, enforce: true }).ok).toBe(false);
  });

  it("verifies HMAC-signed one-click unsubscribe links tamper-proof", () => {
    const tok = buildUnsubscribeToken("merchant@example.ng");
    expect(verifyUnsubscribeToken("merchant@example.ng", tok)).toBe(true);
    expect(verifyUnsubscribeToken("other@example.ng", tok)).toBe(false);
    expect(verifyUnsubscribeToken("merchant@example.ng", "tampered")).toBe(false);
  });

  it("strips fake PII (phones, emails, tokens, message bodies) from Sentry and PostHog payloads", () => {
    const scrubbedStr = scrubStringForExternalTelemetry(
      "Contact +2348031234567 or jane@shop.ng with Bearer eyJhbGciOiJIUzI1NiJ9.abc.def",
    );
    expect(scrubbedStr).not.toContain("8031234567");
    expect(scrubbedStr).not.toContain("jane@shop.ng");
    expect(scrubbedStr).not.toContain("eyJhbGciOiJIUzI1NiJ9");

    const eventProps = scrubExternalObservabilityPayload({
      screen: "inbox",
      planCode: "pro",
      phone: "08031234567",
      email: "owner@shop.ng",
      messageText: "Customer secret chat",
      otp: "654321",
      token: "Bearer super_secret_jwt",
    });
    expect(eventProps.screen).toBe("inbox");
    expect(eventProps.planCode).toBe("pro");
    expect(eventProps.phone).toBeUndefined();
    expect(eventProps.email).toBeUndefined();
    expect(eventProps.messageText).toBeUndefined();
    expect(eventProps.otp).toBeUndefined();
    expect(eventProps.token).toBeUndefined();
  });
});
