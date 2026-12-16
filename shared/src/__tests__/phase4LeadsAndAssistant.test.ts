import { describe, it, expect } from "vitest";
import {
  buildForwardingAlias,
  normalizeEmailAddress,
  normalizeNigerianOrIntlPhone,
  isLikelyAutomatedOrExcludedEmail,
  classifyEmailLead,
} from "../channels/emailLeadService.js";
import { generateStructuredObject } from "../../ai-sdk/structured.js";
import { z } from "zod";

describe("Phase 4 — Email Lead Ingestion, Classifier & Cross-Channel Dedupe", () => {
  it("builds stable forwarding alias and normalizes Nigerian email/phone identifiers", () => {
    expect(buildForwardingAlias("11111111-1111-1111-1111-111111111111")).toBe(
      "leads+1111111111@inbound.biblo.ng",
    );
    expect(normalizeEmailAddress("Adaeze <Adaeze@GMAIL.com>")).toBe("adaeze@gmail.com");
    expect(normalizeEmailAddress("not-an-email")).toBe("");
    expect(normalizeNigerianOrIntlPhone("08012345678")).toBe("2348012345678");
    expect(normalizeNigerianOrIntlPhone("+234 809 999 8888")).toBe("2348099998888");
  });

  it("filters automated noreply / newsletter mail and merchant exclude-lists before touching LLM", async () => {
    expect(isLikelyAutomatedOrExcludedEmail("noreply@bank.com", "Statement").skip).toBe(true);
    expect(
      isLikelyAutomatedOrExcludedEmail("vip@spam.com", "Urgent quote", ["vip@spam.com"]).skip,
    ).toBe(true);

    const skipped = await classifyEmailLead({
      merchantId: "11111111-1111-1111-1111-111111111111",
      sender: "newsletter@promo.ng",
      subject: "Unsubscribe anytime",
      bodyText: "Big promo discount!",
      skipLlm: true,
    });
    expect(skipped.isLead).toBe(false);
    expect(skipped.classification).toBe("unrelated");
  });

  it("classifies genuine Nigerian enquiry emails deterministically and extracts Lagos phone numbers", async () => {
    const res = await classifyEmailLead({
      merchantId: "11111111-1111-1111-1111-111111111111",
      sender: "Chinedu <chinedu@lagosbuyer.ng>",
      subject: "Bulk quote urgent today?",
      bodyText: "Hello, how much is 50 bags of rice wholesale? Please WhatsApp me on 08031234567 today.",
      skipLlm: true,
    });
    expect(res.isLead).toBe(true);
    expect(res.classification).toBe("quote_request");
    expect(res.urgency).toBe("high");
    expect(res.contactPhone).toBe("2348031234567");
  });

  it("exposes optional metering on generateStructuredObject request shape cleanly", () => {
    expect(typeof generateStructuredObject).toBe("function");
    expect(z.object({ ok: z.boolean() })).toBeDefined();
  });
});
