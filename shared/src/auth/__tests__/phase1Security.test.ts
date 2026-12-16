import { describe, it, expect, beforeEach, afterEach } from "vitest";
import {
  generateSecureOtpCode,
  hashOtpCode,
  verifyOtpHash,
  buildPhoneOtpKeys,
  timingSafeSecretMatch,
  isSafeAdminSecretMatch,
} from "../otpSecurity.js";
import { SharedAuthEngine } from "../index.js";

describe("Phase 1 Security Hardening — OTP, Secrets & Auth Engine", () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    process.env = { ...originalEnv };
  });

  afterEach(() => {
    process.env = originalEnv;
  });

  it("generates cryptographically random 6-digit OTPs and stores hashed digests only", () => {
    const code = generateSecureOtpCode();
    expect(code).toMatch(/^\d{6}$/);

    const digest = hashOtpCode("2348012345678", code);
    expect(digest).not.toContain(code);
    expect(digest).toMatch(/^[0-9a-f]{64}$/);
    expect(verifyOtpHash("2348012345678", code, digest)).toBe(true);
    // Universal '123456' backdoor must NEVER match a hashed OTP
    if (code !== "123456") {
      expect(verifyOtpHash("2348012345678", "123456", digest)).toBe(false);
    }
    expect(verifyOtpHash("2348099999999", code, digest)).toBe(false);
  });

  it("builds all Nigerian phone alias keys so verification wipes every copy", () => {
    expect(buildPhoneOtpKeys("2348012345678").sort()).toEqual([
      "otp:phone:08012345678",
      "otp:phone:2348012345678",
    ]);
    expect(buildPhoneOtpKeys("08012345678").sort()).toEqual([
      "otp:phone:08012345678",
      "otp:phone:2348012345678",
    ]);
  });

  it("uses constant-time secret comparison and fails closed on empty secrets", () => {
    expect(timingSafeSecretMatch("super-secret", "super-secret")).toBe(true);
    expect(timingSafeSecretMatch("super-secret", "wrong-secret")).toBe(false);
    expect(timingSafeSecretMatch("", "")).toBe(false);
    expect(timingSafeSecretMatch(undefined, "super-secret")).toBe(false);
    expect(timingSafeSecretMatch("biblio_owner_2026", undefined)).toBe(false);
    process.env.NODE_ENV = "production";
    expect(isSafeAdminSecretMatch("biblio_owner_2026", "biblio_owner_2026")).toBe(false);
    expect(isSafeAdminSecretMatch("custom-prod-key-999", "custom-prod-key-999")).toBe(true);
  });

  it("fails closed in production if JWT_SECRET is missing", async () => {
    process.env.NODE_ENV = "production";
    delete process.env.JWT_SECRET;
    const engine = new SharedAuthEngine();
    await expect(engine.issueToken("00000000-0000-0000-0000-000000000001")).rejects.toThrow(
      /JWT_SECRET must be set in production/i,
    );
  });

  it("protects /pair and /auth/merchant/finish-profile in production (no longer public)", async () => {
    process.env.NODE_ENV = "production";
    process.env.JWT_SECRET = "test-prod-secret-32-chars-minimum";
    const engine = new SharedAuthEngine();
    const hook = engine.getFastifyHook();

    for (const protectedPath of ["/pair", "/auth/merchant/finish-profile"]) {
      let statusCode = 200;
      const reply = {
        code: (c: number) => {
          statusCode = c;
          return { send: (body: any) => body };
        },
      };
      await hook({ url: protectedPath, headers: {} }, reply);
      expect(statusCode).toBe(401);
    }
  });
});
