import { logger } from "@ace/shared/logger.js";
import { sql } from "@ace/shared/clients";

function isPrivateOrDisallowedHost(hostname: string): boolean {
  let host = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (!host) return true;
  if (host === "localhost" || host.endsWith(".localhost")) return true;
  if (host === "::" || host === "::1") return true;

  // Unwrap IPv4-mapped IPv6 addresses (e.g. ::ffff:127.0.0.1)
  if (host.startsWith("::ffff:")) {
    host = host.slice("::ffff:".length);
  }

  // Block IPv6 link-local (fe80::/10) and unique-local (fc00::/7)
  if (/^fe[89ab][0-9a-f]:/.test(host) || /^f[cd][0-9a-f]{2}:/.test(host)) {
    return true;
  }

  // Check dotted-quad IPv4 private/loopback/link-local/unspecified ranges
  const ipv4Match = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4Match) {
    const octets = ipv4Match.slice(1).map(Number);
    if (octets.some((o) => !Number.isInteger(o) || o < 0 || o > 255)) {
      return true;
    }
    const [a, b] = octets;
    if (a === 0) return true;
    if (a === 10) return true;
    if (a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
  }

  return false;
}

export function validateWebhookUrl(rawUrl: string): { ok: true; url: string } | { ok: false; reason: string } {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return { ok: false, reason: "invalid URL" };
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return { ok: false, reason: `disallowed protocol "${parsed.protocol}"` };
  }
  if (isPrivateOrDisallowedHost(parsed.hostname)) {
    return { ok: false, reason: `disallowed host "${parsed.hostname}"` };
  }
  return { ok: true, url: parsed.toString() };
}

export async function handleWebhookFanning(eventName: string, payload: any) {
  try {
    const merchantId = payload?.merchantId;
    if (!merchantId) {
      logger.warn(`[WebhookDispatcher] No merchantId in payload for event ${eventName}`);
      return;
    }

    // Query real DB for merchant webhook registrations
    const matchingWebhooks = await sql`
      SELECT url, headers
      FROM merchant_webhooks
      WHERE merchant_id = ${merchantId}
        AND (event = ${eventName} OR event = '*')
        AND active = true
    `;

    if (matchingWebhooks.length === 0) {
      logger.log(`[WebhookDispatcher] No webhooks registered for ${merchantId} / ${eventName}`);
      return;
    }

    // Fan out to all matching endpoints in parallel
    await Promise.allSettled(
      matchingWebhooks.map(async (webhook: any) => {
        const check = validateWebhookUrl(String(webhook.url ?? ""));
        if (!check.ok) {
          logger.warn(`[WebhookDispatcher] Blocked webhook URL (${check.reason}): ${webhook.url}`);
          return;
        }
        logger.log(`[WebhookDispatcher] Fanning out ${eventName} to ${check.url}`);
        try {
          const res = await fetch(check.url, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              ...(webhook.headers as Record<string, string>)
            },
            body: JSON.stringify({ event: eventName, ...payload }),
            signal: AbortSignal.timeout(10_000),
          });
          if (!res.ok) {
            logger.warn(`[WebhookDispatcher] Non-200 from ${check.url}: ${res.status}`);
          } else {
            logger.log(`[WebhookDispatcher] Successfully dispatched to ${check.url}`);
          }
        } catch (err: any) {
          logger.error(`[WebhookDispatcher] Failed to dispatch to ${check.url}: ${err.message}`);
        }
      })
    );
  } catch (err) {
    logger.error(`[WebhookDispatcher] Error processing webhooks for ${eventName}:`, err);
  }
}

