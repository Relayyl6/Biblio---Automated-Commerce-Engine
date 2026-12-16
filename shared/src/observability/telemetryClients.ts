import crypto from "node:crypto";
import { scrubTelemetryProperties } from "../billing/entitlementService.js";
import { logger } from "../logger.js";

const PHONE_REGEX = /\+?\d[\d\s\-()]{7,16}\d/g;
const EMAIL_REGEX = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;
const SECRET_REGEX = /(Bearer\s+[A-Za-z0-9._-]+|sk_[a-zA-Z0-9_]+|pk_[a-zA-Z0-9_]+|gQ[A-Za-z0-9_=_-]{16,})/gi;

export function scrubStringForExternalTelemetry(input: string): string {
  return String(input || "")
    .replace(SECRET_REGEX, "[REDACTED_TOKEN]")
    .replace(EMAIL_REGEX, "[REDACTED_EMAIL]")
    .replace(PHONE_REGEX, "[REDACTED_PHONE]");
}

/**
 * Recursive zero-PII sanitizer (Part 8B & §11):
 * Removes phone numbers, emails, message text, auth tokens, and OTPs before
 * dispatching events to PostHog EU Cloud or Sentry.
 */
export function scrubExternalObservabilityPayload(payload: Record<string, unknown>): Record<string, unknown> {
  const allowlisted = scrubTelemetryProperties(payload);
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(allowlisted)) {
    if (typeof v === "string") {
      out[k] = scrubStringForExternalTelemetry(v);
    } else {
      out[k] = v;
    }
  }
  return out;
}

export function hashTenantForTag(tenantId: string): string {
  return crypto.createHash("sha256").update(`biblo-tag:${tenantId}`).digest("hex").slice(0, 16);
}

/**
 * First-party + PostHog EU Cloud event forwarder (non-blocking, short timeout).
 */
export async function capturePostHogEvent(params: {
  distinctTenantId: string;
  event: string;
  properties?: Record<string, unknown>;
}): Promise<{ forwarded: boolean }> {
  const apiKey = process.env.POSTHOG_API_KEY?.trim();
  if (!apiKey) return { forwarded: false };
  const host = (process.env.POSTHOG_HOST || "https://eu.i.posthog.com").replace(/\/$/, "");

  try {
    const res = await fetch(`${host}/capture/`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        api_key: apiKey,
        event: params.event,
        distinct_id: hashTenantForTag(params.distinctTenantId),
        properties: scrubExternalObservabilityPayload(params.properties || {}),
        timestamp: new Date().toISOString(),
      }),
      signal: AbortSignal.timeout(2500),
    });
    return { forwarded: res.ok };
  } catch (err) {
    logger.warn("[PostHog] Non-blocking capture failed", { err });
    return { forwarded: false };
  }
}

/**
 * Minimal Sentry Envelope reporter with strict beforeSend PII scrubbing (Part 8B).
 * Never sends message bodies, phone numbers, emails, OTPs, or secrets.
 */
export async function captureSentryException(
  err: Error | string,
  context?: { tenantId?: string; correlationId?: string; service?: string; channelType?: string },
): Promise<{ sent: boolean }> {
  const dsn = process.env.SENTRY_DSN?.trim();
  if (!dsn) return { sent: false };

  try {
    const url = new URL(dsn);
    const publicKey = url.username;
    const projectId = url.pathname.replace(/\//g, "");
    const envelopeUrl = `${url.protocol}//${url.host}/api/${projectId}/envelope/`;

    const msg = scrubStringForExternalTelemetry(typeof err === "string" ? err : err.message || "Unknown error");
    const eventId = crypto.randomBytes(16).toString("hex");
    const eventBody = {
      event_id: eventId,
      timestamp: Date.now() / 1000,
      platform: "node",
      environment: process.env.NODE_ENV || "development",
      release: process.env.BIBLO_RELEASE || "biblo-1.0.0",
      tags: {
        service: context?.service || "merchant-api",
        tenant_hash: context?.tenantId ? hashTenantForTag(context.tenantId) : "none",
        correlation_id: context?.correlationId || "none",
        channel_type: context?.channelType || "none",
      },
      exception: {
        values: [
          {
            type: typeof err === "string" ? "Error" : err.name || "Error",
            value: msg,
          },
        ],
      },
    };

    const header = JSON.stringify({ event_id: eventId, sent_at: new Date().toISOString() });
    const itemHeader = JSON.stringify({ type: "event" });
    const body = `${header}\n${itemHeader}\n${JSON.stringify(eventBody)}`;

    const res = await fetch(envelopeUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-sentry-envelope",
        "X-Sentry-Auth": `Sentry sentry_version=7, sentry_key=${publicKey}, sentry_client=biblo-scrubbed/1.0`,
      },
      body,
      signal: AbortSignal.timeout(2500),
    });
    return { sent: res.ok };
  } catch {
    return { sent: false };
  }
}
