/**
 * Cost-Ordered Verification Code (OTP) Delivery Router (Part 5C).
 *
 * Strict delivery priority:
 *   1. whatsapp_user_initiated — Free inbound WhatsApp verify link to Biblo's official WABA line
 *   2. email                   — Free transactional email (Brevo / SMTP)
 *   3. sms_paid_failover       — Paid Nigerian SMS (Termii -> BulkSMSNigeria -> Africa's Talking) with daily spend cap
 *   4. textbee_emergency       — Dev / emergency Android SIM fallback ONLY (capped, never primary in prod)
 *
 * HARD RULE: Unofficial Baileys is NEVER permitted for OTP delivery.
 */

import { sendViaTextBee, isTextBeeConfigured, normalizePhoneE164 } from "../smsService.js";
import { logger } from "../logger.js";

export type OtpChannel =
  | "whatsapp_user_initiated"
  | "email"
  | "sms_paid_failover"
  | "textbee_emergency";

export interface OtpDispatchRequest {
  phone?: string;
  email?: string;
  code: string;
  preferredChannel?: OtpChannel | "baileys" | "sms";
  hasWhatsApp?: boolean;
  dailySmsSpendNgn?: number;
  dailySmsCapNgn?: number;
  sendEmailFn?: (email: string, code: string) => Promise<{ sent: boolean; provider: string }>;
}

export interface OtpDispatchResponse {
  sent: boolean;
  channel: OtpChannel | "blocked";
  provider: string;
  estimatedCostNgn: number;
  whatsappDeepLink?: string;
  error?: string;
}

const DEFAULT_DAILY_SMS_CAP_NGN = Number(process.env.OTP_DAILY_SMS_CAP_NGN || 10_000);
const ESTIMATED_NG_SMS_COST_NGN = 5;

export function buildWhatsAppVerificationLink(code: string): string | null {
  const officialNumber = (process.env.BIBLIO_OFFICIAL_VERIFY_WHATSAPP_NUMBER || "").replace(/\D/g, "");
  if (!officialNumber) return null;
  const text = encodeURIComponent(`Verify Biblo login: ${code}`);
  return `https://wa.me/${officialNumber}?text=${text}`;
}

async function sendViaTermii(phone: string, message: string): Promise<{ sent: boolean; error?: string }> {
  const apiKey = process.env.TERMII_API_KEY?.trim();
  if (!apiKey) return { sent: false, error: "TERMII_API_KEY not set" };
  try {
    const res = await fetch("https://v3.api.termii.com/api/sms/send", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        to: normalizePhoneE164(phone).replace(/^\+/, ""),
        from: process.env.TERMII_SENDER_ID || "Biblo",
        sms: message,
        type: "plain",
        channel: "dnd",
        api_key: apiKey,
      }),
      signal: AbortSignal.timeout(10_000),
    });
    return res.ok ? { sent: true } : { sent: false, error: `Termii HTTP ${res.status}` };
  } catch (err) {
    return { sent: false, error: err instanceof Error ? err.message : String(err) };
  }
}

export async function routeOtpDelivery(req: OtpDispatchRequest): Promise<OtpDispatchResponse> {
  // Hard block: NEVER deliver OTPs via unofficial Baileys
  if (req.preferredChannel === "baileys") {
    return {
      sent: false,
      channel: "blocked",
      provider: "none",
      estimatedCostNgn: 0,
      error: "Unofficial WhatsApp (Baileys) is forbidden for OTP delivery.",
    };
  }

  // 1. Primary: User-initiated WhatsApp verification (₦0 inbound cost on official WABA)
  if (req.preferredChannel === "whatsapp_user_initiated" || (req.hasWhatsApp !== false && !req.preferredChannel)) {
    const deepLink = buildWhatsAppVerificationLink(req.code);
    if (deepLink) {
      return {
        sent: true,
        channel: "whatsapp_user_initiated",
        provider: "meta_cloud_official",
        estimatedCostNgn: 0,
        whatsappDeepLink: deepLink,
      };
    }
  }

  // 2. Email OTP (₦0 within free tier) — prefer over paid SMS unless SMS explicitly requested
  if (req.email && req.sendEmailFn && req.preferredChannel !== "sms") {
    const emailRes = await req.sendEmailFn(req.email, req.code);
    if (emailRes.sent) {
      return {
        sent: true,
        channel: "email",
        provider: emailRes.provider,
        estimatedCostNgn: 0,
      };
    }
  }

  // 3. Paid Nigerian SMS failover (Termii -> AT), guarded by daily spend cap
  if (req.phone) {
    const spend = req.dailySmsSpendNgn ?? 0;
    const cap = req.dailySmsCapNgn ?? DEFAULT_DAILY_SMS_CAP_NGN;
    const message = `[Biblo] Your verification code is ${req.code}. Valid for 5 minutes. Never share this code.`;

    if (spend + ESTIMATED_NG_SMS_COST_NGN <= cap) {
      const termii = await sendViaTermii(req.phone, message);
      if (termii.sent) {
        return {
          sent: true,
          channel: "sms_paid_failover",
          provider: "termii",
          estimatedCostNgn: ESTIMATED_NG_SMS_COST_NGN,
        };
      }
    } else {
      logger.warn("[otpRouter] Daily SMS spend cap reached — blocking paid SMS dispatch", { spend, cap });
    }

    // 4. Dev / emergency fallback ONLY: TextBee Android SIM gateway
    if (process.env.NODE_ENV !== "production" || process.env.ALLOW_TEXTBEE_EMERGENCY_OTP === "true") {
      if (isTextBeeConfigured()) {
        const tb = await sendViaTextBee(req.phone, message);
        if (tb.sent) {
          return {
            sent: true,
            channel: "textbee_emergency",
            provider: "textbee",
            estimatedCostNgn: 0,
          };
        }
      }
    }
  }

  // Final fallback to email if phone paths failed
  if (req.email && req.sendEmailFn) {
    const emailRes = await req.sendEmailFn(req.email, req.code);
    if (emailRes.sent) {
      return {
        sent: true,
        channel: "email",
        provider: emailRes.provider,
        estimatedCostNgn: 0,
      };
    }
  }

  return {
    sent: false,
    channel: "sms_paid_failover",
    provider: "none",
    estimatedCostNgn: 0,
    error: "All eligible OTP channels unavailable or spend-capped",
  };
}
