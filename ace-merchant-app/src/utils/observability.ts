import { Platform } from 'react-native';

const PHONE_RE = /\+?\d[\d\s\-()]{7,16}\d/g;
const EMAIL_RE = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;
const SECRET_RE = /(Bearer\s+[A-Za-z0-9._-]+|sk_[a-zA-Z0-9_]+|pk_[a-zA-Z0-9_]+)/gi;

export function scrubMobileTelemetryString(text: string): string {
  return String(text || '')
    .replace(SECRET_RE, '[REDACTED_TOKEN]')
    .replace(EMAIL_RE, '[REDACTED_EMAIL]')
    .replace(PHONE_RE, '[REDACTED_PHONE]');
}

export function scrubMobileProperties(props: Record<string, unknown>): Record<string, unknown> {
  const blockedKeys = new Set([
    'phone',
    'email',
    'message',
    'messageText',
    'body',
    'bodyText',
    'token',
    'otp',
    'code',
    'password',
    'authState',
  ]);
  const clean: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(props || {})) {
    if (blockedKeys.has(k)) continue;
    clean[k] = typeof v === 'string' ? scrubMobileTelemetryString(v) : v;
  }
  return clean;
}

export async function trackMobilePostHogEvent(
  merchantId: string | null,
  event: string,
  properties?: Record<string, unknown>,
): Promise<void> {
  const apiKey = process.env.EXPO_PUBLIC_POSTHOG_KEY;
  if (!apiKey) return;
  const host = (process.env.EXPO_PUBLIC_POSTHOG_HOST || 'https://eu.i.posthog.com').replace(/\/$/, '');
  try {
    await fetch(`${host}/capture/`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        api_key: apiKey,
        event,
        distinct_id: merchantId ? `m_${merchantId.slice(0, 12)}` : 'anonymous',
        properties: {
          platform: Platform.OS,
          ...scrubMobileProperties(properties || {}),
        },
        timestamp: new Date().toISOString(),
      }),
    });
  } catch {
    // Non-blocking per Part 8B: third-party telemetry outage must never disrupt app UX
  }
}

export async function reportMobileSentryError(
  error: Error | string,
  context?: { merchantId?: string | null; screen?: string; channelType?: string },
): Promise<void> {
  const dsn = process.env.EXPO_PUBLIC_SENTRY_DSN;
  if (!dsn) return;
  try {
    const parsed = new URL(dsn);
    const key = parsed.username;
    const projectId = parsed.pathname.replace(/\//g, '');
    const envelopeUrl = `${parsed.protocol}//${parsed.host}/api/${projectId}/envelope/`;
    const eventId = `${Date.now().toString(16)}${Math.random().toString(16).slice(2, 18)}`.padEnd(32, '0').slice(0, 32);
    const msg = scrubMobileTelemetryString(typeof error === 'string' ? error : error.message || 'Unknown error');
    const body = `${JSON.stringify({ event_id: eventId, sent_at: new Date().toISOString() })}\n${JSON.stringify({ type: 'event' })}\n${JSON.stringify({
      event_id: eventId,
      timestamp: Date.now() / 1000,
      platform: 'javascript',
      tags: {
        os: Platform.OS,
        screen: context?.screen || 'unknown',
        channel_type: context?.channelType || 'none',
        tenant_prefix: context?.merchantId ? context.merchantId.slice(0, 8) : 'none',
      },
      exception: { values: [{ type: typeof error === 'string' ? 'Error' : error.name, value: msg }] },
    })}`;
    await fetch(envelopeUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-sentry-envelope',
        'X-Sentry-Auth': `Sentry sentry_version=7, sentry_key=${key}, sentry_client=biblo-mobile/1.0`,
      },
      body,
    });
  } catch {
    // Never throw inside error reporting
  }
}
