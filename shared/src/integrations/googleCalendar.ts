import crypto from "node:crypto";
import { sql } from "@ace/shared/clients";
import { logger } from "@ace/shared/logger.js";

export interface CalendarEvent {
  title: string;
  startTime: string; // ISO 8601
  endTime: string;   // ISO 8601
  description?: string;
  attendeeEmail?: string;
  timezone?: string;
}

let oauthNoncesEnsured: Promise<void> | null = null;
function ensureOAuthStateNoncesTable(): Promise<void> {
  if (!oauthNoncesEnsured) {
    oauthNoncesEnsured = (async () => {
      await sql`
        CREATE TABLE IF NOT EXISTS oauth_state_nonces (
          nonce TEXT PRIMARY KEY,
          merchant_id TEXT NOT NULL,
          provider TEXT NOT NULL DEFAULT 'google_calendar',
          expires_at TIMESTAMPTZ NOT NULL,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `;
      await sql`
        CREATE INDEX IF NOT EXISTS idx_oauth_state_nonces_expires
        ON oauth_state_nonces (expires_at)
      `;
    })().catch((err) => {
      oauthNoncesEnsured = null;
      throw err;
    });
  }
  return oauthNoncesEnsured;
}

function getOAuthStateSecret(): string {
  const secret =
    process.env.OAUTH_STATE_SECRET ||
    process.env.JWT_SECRET ||
    process.env.INTERNAL_SERVICE_SECRET ||
    process.env.GOOGLE_CLIENT_SECRET ||
    "";
  if (!secret) {
    throw new Error("Missing OAuth state signing secret (set OAUTH_STATE_SECRET, JWT_SECRET, or GOOGLE_CLIENT_SECRET)");
  }
  return secret;
}

/**
 * Generates an HMAC-SHA256 signed, single-use OAuth CSRF state token backed by Postgres `oauth_state_nonces`.
 * Works with zero Redis dependency.
 */
export async function createSignedGoogleOAuthState(
  merchantId: string,
  ttlMs: number = 10 * 60 * 1000,
): Promise<string> {
  await ensureOAuthStateNoncesTable();
  const nonce = crypto.randomBytes(24).toString("base64url");
  const exp = Date.now() + ttlMs;
  const expiresAt = new Date(exp);

  // Best-effort prune expired nonces
  await sql`DELETE FROM oauth_state_nonces WHERE expires_at <= NOW()`.catch(() => {});

  await sql`
    INSERT INTO oauth_state_nonces (nonce, merchant_id, provider, expires_at)
    VALUES (${nonce}, ${merchantId}, 'google_calendar', ${expiresAt.toISOString()}::timestamptz)
  `;

  const payloadB64 = Buffer.from(JSON.stringify({ merchantId, nonce, exp }), "utf-8").toString("base64url");
  const sig = crypto
    .createHmac("sha256", getOAuthStateSecret())
    .update(payloadB64)
    .digest("base64url");

  return `${payloadB64}.${sig}`;
}

/**
 * Verifies HMAC signature, expiry, and atomically consumes the one-time nonce to prevent CSRF and replay attacks.
 */
export async function verifyAndConsumeGoogleOAuthState(state: string): Promise<string | null> {
  try {
    if (!state || typeof state !== "string") return null;
    const dotIdx = state.lastIndexOf(".");
    if (dotIdx <= 0) return null;

    const payloadB64 = state.slice(0, dotIdx);
    const sig = state.slice(dotIdx + 1);
    if (!payloadB64 || !sig) return null;

    const expectedSig = crypto
      .createHmac("sha256", getOAuthStateSecret())
      .update(payloadB64)
      .digest("base64url");

    const sigBuf = Buffer.from(sig, "utf-8");
    const expectedBuf = Buffer.from(expectedSig, "utf-8");
    if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
      return null;
    }

    const parsed = JSON.parse(Buffer.from(payloadB64, "base64url").toString("utf-8")) as {
      merchantId?: string;
      nonce?: string;
      exp?: number;
    };
    if (!parsed?.merchantId || !parsed?.nonce || !parsed?.exp || Date.now() > parsed.exp) {
      return null;
    }

    await ensureOAuthStateNoncesTable();
    const consumed = await sql<{ merchant_id: string }[]>`
      DELETE FROM oauth_state_nonces
      WHERE nonce = ${parsed.nonce}
        AND merchant_id = ${parsed.merchantId}
        AND expires_at > NOW()
      RETURNING merchant_id
    `;
    return consumed[0]?.merchant_id ?? null;
  } catch (err) {
    logger.warn("[googleCalendar] Invalid OAuth state verification attempt", err);
    return null;
  }
}

// Load tokens from merchant_integrations table (supports both 'google_calendar' and legacy 'google' provider key)
async function loadGoogleTokens(merchantId: string) {
  const rows = await sql<{
    provider: string;
    access_token: string;
    refresh_token: string | null;
    token_expires_at: Date | null;
  }[]>`
    SELECT provider, access_token, refresh_token, token_expires_at
    FROM merchant_integrations
    WHERE merchant_id = ${merchantId}
      AND provider IN ('google_calendar', 'google')
    ORDER BY (provider = 'google_calendar') DESC, updated_at DESC
    LIMIT 1
  `;
  return rows[0] || null;
}

export async function refreshGoogleTokens(merchantId: string): Promise<string | null> {
  try {
    const tokens = await loadGoogleTokens(merchantId);
    if (!tokens || !tokens.refresh_token) {
      logger.error(`[googleCalendar] No refresh token for merchant ${merchantId}`);
      return null;
    }

    const clientId = process.env.GOOGLE_CLIENT_ID;
    const clientSecret = process.env.GOOGLE_CLIENT_SECRET;

    if (!clientId || !clientSecret) {
      logger.error(`[googleCalendar] Missing GOOGLE_CLIENT_ID or GOOGLE_CLIENT_SECRET`);
      return null;
    }

    const response = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: clientId,
        client_secret: clientSecret,
        refresh_token: tokens.refresh_token,
        grant_type: 'refresh_token',
      }),
    });

    if (!response.ok) {
      const errorText = await response.text();
      logger.error(`[googleCalendar] Failed to refresh token: ${response.status} ${errorText}`);
      return null;
    }

    const data = await response.json() as any;
    const newAccessToken = data.access_token;
    const parsedExpiresIn = Number(data.expires_in);
    const expiresIn = Number.isFinite(parsedExpiresIn) && parsedExpiresIn > 0 ? parsedExpiresIn : 3600;
    const expiresAt = new Date(Date.now() + expiresIn * 1000);

    await sql`
      UPDATE merchant_integrations
      SET access_token = ${newAccessToken},
          token_expires_at = ${expiresAt.toISOString()}::timestamptz,
          updated_at = NOW()
      WHERE merchant_id = ${merchantId}
        AND provider = ${tokens.provider}
    `;

    return newAccessToken;
  } catch (error) {
    logger.error(`[googleCalendar] Error refreshing token for ${merchantId}:`, error);
    return null;
  }
}

export async function createCalendarEvent(merchantId: string, event: CalendarEvent): Promise<{ calEventId: string | null; calLink: string | null }> {
  try {
    let tokens = await loadGoogleTokens(merchantId);
    if (!tokens || !tokens.access_token) {
      return { calEventId: null, calLink: null };
    }

    let accessToken = tokens.access_token;
    
    // Check expiry (driver may return Date or ISO string)
    if (tokens.token_expires_at && new Date() >= new Date(new Date(tokens.token_expires_at).getTime() - 60000)) {
       const newToken = await refreshGoogleTokens(merchantId);
       if (!newToken) return { calEventId: null, calLink: null };
       accessToken = newToken;
    }

    const body: any = {
      summary: event.title,
      start: { dateTime: event.startTime, timeZone: event.timezone || 'UTC' },
      end: { dateTime: event.endTime, timeZone: event.timezone || 'UTC' },
    };
    if (event.description) body.description = event.description;
    if (event.attendeeEmail) body.attendees = [{ email: event.attendeeEmail }];

    let res = await fetch('https://www.googleapis.com/calendar/v3/calendars/primary/events', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    });

    if (res.status === 401) {
      const newToken = await refreshGoogleTokens(merchantId);
      if (!newToken) return { calEventId: null, calLink: null };
      accessToken = newToken;

      res = await fetch('https://www.googleapis.com/calendar/v3/calendars/primary/events', {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(body),
      });
    }

    if (!res.ok) {
      const errorText = await res.text();
      logger.error(`[googleCalendar] Failed to create event: ${res.status} ${errorText}`);
      return { calEventId: null, calLink: null };
    }

    const data = await res.json() as any;
    return { calEventId: data.id, calLink: data.htmlLink };
  } catch (error) {
    logger.error(`[googleCalendar] Error creating event for ${merchantId}:`, error);
    return { calEventId: null, calLink: null };
  }
}

export async function deleteCalendarEvent(merchantId: string, googleEventId: string): Promise<boolean> {
  try {
    let tokens = await loadGoogleTokens(merchantId);
    if (!tokens || !tokens.access_token) return false;

    let accessToken = tokens.access_token;

    if (tokens.token_expires_at && new Date() >= new Date(new Date(tokens.token_expires_at).getTime() - 60000)) {
       const newToken = await refreshGoogleTokens(merchantId);
       if (!newToken) return false;
       accessToken = newToken;
    }

    const encodedEventId = encodeURIComponent(googleEventId);
    let res = await fetch(`https://www.googleapis.com/calendar/v3/calendars/primary/events/${encodedEventId}`, {
      method: 'DELETE',
      headers: { 'Authorization': `Bearer ${accessToken}` },
    });

    if (res.status === 401) {
      const newToken = await refreshGoogleTokens(merchantId);
      if (!newToken) return false;
      accessToken = newToken;

      res = await fetch(`https://www.googleapis.com/calendar/v3/calendars/primary/events/${encodedEventId}`, {
        method: 'DELETE',
        headers: { 'Authorization': `Bearer ${accessToken}` },
      });
    }

    if (!res.ok) {
      const errorText = await res.text();
      logger.error(`[googleCalendar] Failed to delete event: ${res.status} ${errorText}`);
      return false;
    }

    return true;
  } catch (error) {
    logger.error(`[googleCalendar] Error deleting event for ${merchantId}:`, error);
    return false;
  }
}

export async function checkFreeBusy(merchantId: string, timeMin: string, timeMax: string): Promise<Array<{start: string; end: string}>> {
  try {
    let tokens = await loadGoogleTokens(merchantId);
    if (!tokens || !tokens.access_token) return [];

    let accessToken = tokens.access_token;

    if (tokens.token_expires_at && new Date() >= new Date(new Date(tokens.token_expires_at).getTime() - 60000)) {
       const newToken = await refreshGoogleTokens(merchantId);
       if (!newToken) return [];
       accessToken = newToken;
    }

    const body = {
      timeMin,
      timeMax,
      items: [{ id: 'primary' }],
    };

    let res = await fetch('https://www.googleapis.com/calendar/v3/freeBusy', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    });

    if (res.status === 401) {
      const newToken = await refreshGoogleTokens(merchantId);
      if (!newToken) return [];
      accessToken = newToken;

      res = await fetch('https://www.googleapis.com/calendar/v3/freeBusy', {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(body),
      });
    }

    if (!res.ok) {
      const errorText = await res.text();
      logger.error(`[googleCalendar] Failed to check free/busy: ${res.status} ${errorText}`);
      return [];
    }

    const data = await res.json() as any;
    const busy = data.calendars?.primary?.busy || [];
    return busy;
  } catch (error) {
    logger.error(`[googleCalendar] Error checking free/busy for ${merchantId}:`, error);
    return [];
  }
}
