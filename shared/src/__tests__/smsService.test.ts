import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

vi.mock("@ace/shared/logger.js", () => ({
  logger: {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    log: vi.fn(),
  },
}));

import { normalizePhoneE164, sendViaTextBee } from "../smsService.js";

describe("smsService — TextBee Android SMS gateway", () => {
  const originalFetch = global.fetch;
  const originalEnv = { ...process.env };

  beforeEach(() => {
    vi.clearAllMocks();
    process.env = { ...originalEnv };
  });

  afterEach(() => {
    global.fetch = originalFetch;
    process.env = originalEnv;
  });

  it("normalizes Nigerian phone formats to E.164", () => {
    expect(normalizePhoneE164("08012345678")).toBe("+2348012345678");
    expect(normalizePhoneE164("2348012345678")).toBe("+2348012345678");
    expect(normalizePhoneE164("+2348012345678")).toBe("+2348012345678");
  });

  it("returns sent=false cleanly when TextBee env vars are missing", async () => {
    delete process.env.TEXTBEE_API_KEY;
    delete process.env.TEXTBEE_DEVICE_ID;
    const res = await sendViaTextBee("08012345678", "Hello from Biblio");
    expect(res.sent).toBe(false);
    expect(res.provider).toBe("none");
  });

  it("dispatches POST to TextBee gateway with x-api-key and E.164 recipient", async () => {
    process.env.TEXTBEE_API_KEY = "tb_test_key";
    process.env.TEXTBEE_DEVICE_ID = "dev_12345";
    delete process.env.TEXTBEE_BASE_URL;

    let capturedUrl = "";
    let capturedHeaders: Record<string, string> = {};
    let capturedBody = "";

    global.fetch = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      capturedUrl = String(input);
      capturedHeaders = (init?.headers || {}) as Record<string, string>;
      capturedBody = String(init?.body || "");
      return new Response(JSON.stringify({ success: true, data: { smsBatchId: "batch_1" } }), {
        status: 201,
      });
    }) as typeof fetch;

    const res = await sendViaTextBee("08012345678", "Your Biblio code is 123456");
    expect(res.sent).toBe(true);
    expect(res.provider).toBe("textbee");
    expect(capturedUrl).toBe("https://api.textbee.dev/api/v1/gateway/devices/dev_12345/send-sms");
    expect(capturedHeaders["x-api-key"]).toBe("tb_test_key");
    expect(JSON.parse(capturedBody)).toEqual({
      recipients: ["+2348012345678"],
      message: "Your Biblio code is 123456",
    });
  });
});
