import { logger } from "@ace/shared/logger.js";

export interface SmsDispatchResult {
  sent: boolean;
  provider: "textbee" | "none";
  response?: unknown;
  error?: string;
}

/**
 * Normalizes Nigerian and international phone numbers to E.164 format (+234...).
 */
export function normalizePhoneE164(raw: string): string {
  const trimmed = String(raw || "").trim();
  if (trimmed.startsWith("+")) {
    return `+${trimmed.slice(1).replace(/\D/g, "")}`;
  }
  const digits = trimmed.replace(/\D/g, "");
  if (digits.startsWith("234") && digits.length >= 13) {
    return `+${digits}`;
  }
  if (digits.startsWith("0") && digits.length === 11) {
    return `+234${digits.slice(1)}`;
  }
  return `+${digits}`;
}

export function isTextBeeConfigured(): boolean {
  return Boolean(process.env.TEXTBEE_API_KEY?.trim() && process.env.TEXTBEE_DEVICE_ID?.trim());
}

/**
 * Dispatches an SMS via TextBee (free Android SIM gateway — https://textbee.dev).
 * Requires TEXTBEE_API_KEY and TEXTBEE_DEVICE_ID in .env.
 */
export async function sendViaTextBee(
  toPhone: string,
  message: string,
): Promise<SmsDispatchResult> {
  const apiKey = process.env.TEXTBEE_API_KEY?.trim();
  const deviceId = process.env.TEXTBEE_DEVICE_ID?.trim();
  if (!apiKey || !deviceId) {
    return { sent: false, provider: "none", error: "TextBee not configured" };
  }

  const baseUrl = (process.env.TEXTBEE_BASE_URL || "https://api.textbee.dev/api/v1").replace(/\/+$/, "");
  const recipient = normalizePhoneE164(toPhone);
  const url = `${baseUrl}/gateway/devices/${encodeURIComponent(deviceId)}/send-sms`;

  try {
    const res = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": apiKey,
      },
      body: JSON.stringify({
        recipients: [recipient],
        message,
      }),
      signal: AbortSignal.timeout(12_000),
    });

    const text = await res.text();
    let parsed: unknown = text;
    try {
      parsed = JSON.parse(text);
    } catch {
      // keep raw text
    }

    if (!res.ok) {
      const errMsg = `TextBee HTTP ${res.status}: ${typeof parsed === "string" ? parsed : JSON.stringify(parsed)}`;
      logger.warn(`[TextBee] Failed to send SMS to ${recipient}: ${errMsg}`);
      return { sent: false, provider: "textbee", response: parsed, error: errMsg };
    }

    logger.info(`[TextBee] SMS queued via Android gateway to ${recipient}`);
    return { sent: true, provider: "textbee", response: parsed };
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : String(err);
    logger.warn(`[TextBee] Request failed for ${recipient}: ${errMsg}`);
    return { sent: false, provider: "textbee", error: errMsg };
  }
}
