import crypto from "node:crypto";
import dns from "node:dns/promises";
import nodemailer from "nodemailer";
import { sql, redis } from "../clients.js";
import { logger } from "../logger.js";
import { getPlatformSetting } from "../billing/entitlementService.js";

export type MassEmailProvider = "brevo" | "mailjet" | "smtp";

export interface EmailDispatchPayload {
  to: string;
  subject: string;
  html: string;
  text: string;
  kind: "marketing" | "service";
  unsubscribeUrl?: string;
}

export interface EmailSendResult {
  sent: boolean;
  provider: MassEmailProvider | "none";
  messageId?: string;
  error?: string;
}

function escapeHtml(raw: string): string {
  return String(raw)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function getUnsubscribeSecret(): string {
  const secret = process.env.IDENTITY_PEPPER || process.env.JWT_SECRET;
  if (secret && secret.trim()) return secret.trim();
  if (process.env.NODE_ENV === "production") {
    throw new Error("IDENTITY_PEPPER or JWT_SECRET is required for email unsubscribe signing in production");
  }
  return "biblio-unsub-dev-only-key";
}

export function buildUnsubscribeToken(email: string): string {
  const clean = email.trim().toLowerCase();
  return crypto.createHmac("sha256", getUnsubscribeSecret()).update(clean).digest("hex").slice(0, 32);
}

export function verifyUnsubscribeToken(email: string, sig: string): boolean {
  const clean = email.trim().toLowerCase();
  const expected = buildUnsubscribeToken(clean);
  const a = Buffer.from(String(sig || "").trim(), "utf8");
  const b = Buffer.from(expected, "utf8");
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export function buildOneClickUnsubscribeUrl(email: string, apiBaseUrl?: string): string {
  const base = (apiBaseUrl || process.env.PUBLIC_API_URL || "https://api.biblio.africa").replace(/\/$/, "");
  const clean = email.trim().toLowerCase();
  return `${base}/public/unsubscribe?email=${encodeURIComponent(clean)}&sig=${buildUnsubscribeToken(clean)}`;
}

async function sendViaBrevo(payload: EmailDispatchPayload): Promise<EmailSendResult> {
  const apiKey = process.env.BREVO_API_KEY?.trim();
  if (!apiKey) return { sent: false, provider: "brevo", error: "BREVO_API_KEY not configured" };

  const senderEmail =
    payload.kind === "marketing"
      ? process.env.BREVO_MARKETING_FROM_EMAIL || process.env.SMTP_FROM_EMAIL || "updates@mail.biblio.africa"
      : process.env.BREVO_SERVICE_FROM_EMAIL || process.env.SMTP_FROM_EMAIL || "security@biblio.africa";

  const headers: Record<string, string> = {};
  if (payload.unsubscribeUrl) {
    headers["List-Unsubscribe"] = `<${payload.unsubscribeUrl}>`;
    headers["List-Unsubscribe-Post"] = "List-Unsubscribe=One-Click";
  }

  const res = await fetch("https://api.brevo.com/v3/smtp/email", {
    method: "POST",
    headers: {
      "api-key": apiKey,
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: JSON.stringify({
      sender: { name: "Biblio", email: senderEmail },
      to: [{ email: payload.to }],
      subject: payload.subject,
      htmlContent: payload.html,
      textContent: payload.text,
      headers: Object.keys(headers).length ? headers : undefined,
      tags: [payload.kind],
    }),
    signal: AbortSignal.timeout(12_000),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    return { sent: false, provider: "brevo", error: `Brevo HTTP ${res.status}: ${errText.slice(0, 180)}` };
  }
  const data = (await res.json().catch(() => ({}))) as { messageId?: string };
  return { sent: true, provider: "brevo", messageId: data.messageId };
}

async function sendViaMailjet(payload: EmailDispatchPayload): Promise<EmailSendResult> {
  const pub = process.env.MAILJET_API_KEY?.trim();
  const priv = process.env.MAILJET_API_SECRET?.trim();
  if (!pub || !priv) return { sent: false, provider: "mailjet", error: "MAILJET_API_KEY/SECRET not configured" };

  const fromEmail = process.env.SMTP_FROM_EMAIL || "updates@biblio.africa";
  const auth = Buffer.from(`${pub}:${priv}`).toString("base64");
  const res = await fetch("https://api.mailjet.com/v3.1/send", {
    method: "POST",
    headers: {
      Authorization: `Basic ${auth}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      Messages: [
        {
          From: { Email: fromEmail, Name: "Biblio" },
          To: [{ Email: payload.to }],
          Subject: payload.subject,
          TextPart: payload.text,
          HTMLPart: payload.html,
        },
      ],
    }),
    signal: AbortSignal.timeout(12_000),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    return { sent: false, provider: "mailjet", error: `Mailjet HTTP ${res.status}: ${errText.slice(0, 180)}` };
  }
  const data = (await res.json().catch(() => ({}))) as any;
  const msgId = String(data?.Messages?.[0]?.To?.[0]?.MessageID || "");
  return { sent: true, provider: "mailjet", messageId: msgId || undefined };
}

async function sendViaSmtp(payload: EmailDispatchPayload): Promise<EmailSendResult> {
  const host = process.env.SMTP_HOST?.trim();
  const user = process.env.SMTP_USER?.trim();
  const pass = process.env.SMTP_PASS?.trim();
  if (!host || !user || !pass) {
    return { sent: false, provider: "smtp", error: "SMTP_HOST/USER/PASS not configured" };
  }
  const port = Number(process.env.SMTP_PORT || 587);
  const transporter = nodemailer.createTransport({
    host,
    port,
    secure: port === 465 || process.env.SMTP_SECURE === "true",
    auth: { user, pass },
  });
  const info = await transporter.sendMail({
    from: process.env.SMTP_FROM || user,
    to: payload.to,
    subject: payload.subject,
    text: payload.text,
    html: payload.html,
    headers: payload.unsubscribeUrl
      ? { "List-Unsubscribe": `<${payload.unsubscribeUrl}>` }
      : undefined,
  });
  return { sent: true, provider: "smtp", messageId: info?.messageId };
}

export async function dispatchTransactionalOrCampaignEmail(payload: EmailDispatchPayload): Promise<EmailSendResult> {
  if (process.env.BREVO_API_KEY?.trim()) {
    const r = await sendViaBrevo(payload);
    if (r.sent) return r;
  }
  if (process.env.MAILJET_API_KEY?.trim() && process.env.MAILJET_API_SECRET?.trim()) {
    const r = await sendViaMailjet(payload);
    if (r.sent) return r;
  }
  if (process.env.SMTP_HOST?.trim()) {
    return sendViaSmtp(payload);
  }
  return { sent: false, provider: "none", error: "No live email provider configured (set BREVO_API_KEY, MAILJET_API_KEY, or SMTP_HOST)" };
}

export async function sendAdminNewDeviceAlertEmail(params: {
  adminEmail: string;
  ip?: string | null;
  userAgent?: string | null;
}): Promise<EmailSendResult> {
  const text = [
    `Security notice: a Biblo Admin Portal sign-in occurred from a new device.`,
    `IP: ${params.ip || "unknown"}`,
    `User-Agent: ${params.userAgent || "unknown"}`,
    `Time: ${new Date().toISOString()}`,
    `If this was not you, revoke active admin sessions and reset your password immediately.`,
  ].join("\n");

  const html = `<p><strong>Biblo Admin Security Notice</strong></p>
    <p>A sign-in occurred from a previously unseen device/IP:</p>
    <ul>
      <li>IP: <code>${escapeHtml(params.ip || "unknown")}</code></li>
      <li>User-Agent: <code>${escapeHtml(params.userAgent || "unknown")}</code></li>
      <li>Timestamp: ${new Date().toISOString()}</li>
    </ul>
    <p>If this wasn't you, revoke active admin sessions immediately.</p>`;

  return dispatchTransactionalOrCampaignEmail({
    to: params.adminEmail,
    subject: "[Biblo Admin] Sign-in from new device detected",
    text,
    html,
    kind: "service",
  });
}

export interface DomainSenderHealth {
  domain: string;
  spfConfigured: boolean;
  spfRecord?: string;
  dmarcConfigured: boolean;
  dmarcRecord?: string;
  dkimConfigured: boolean;
  dkimRecord?: string;
  checkedAt: string;
}

export async function checkSenderDomainHealth(domainInput?: string, dkimSelector = "mail"): Promise<DomainSenderHealth> {
  const domain = (domainInput || process.env.EMAIL_SENDER_DOMAIN || "biblio.africa").trim().toLowerCase();
  let spfRecord: string | undefined;
  let dmarcRecord: string | undefined;
  let dkimRecord: string | undefined;

  try {
    const txt = await dns.resolveTxt(domain);
    const flat = txt.map((parts) => parts.join(""));
    spfRecord = flat.find((r) => r.toLowerCase().includes("v=spf1"));
  } catch {}

  try {
    const dmarcTxt = await dns.resolveTxt(`_dmarc.${domain}`);
    const flat = dmarcTxt.map((parts) => parts.join(""));
    dmarcRecord = flat.find((r) => r.toLowerCase().includes("v=dmarc1"));
  } catch {}

  try {
    const dkimTxt = await dns.resolveTxt(`${dkimSelector}._domainkey.${domain}`);
    const flat = dkimTxt.map((parts) => parts.join(""));
    dkimRecord = flat.find((r) => r.toLowerCase().includes("v=dkim1") || r.toLowerCase().includes("p="));
  } catch {}

  return {
    domain,
    spfConfigured: Boolean(spfRecord),
    spfRecord,
    dmarcConfigured: Boolean(dmarcRecord),
    dmarcRecord,
    dkimConfigured: Boolean(dkimRecord),
    dkimRecord,
    checkedAt: new Date().toISOString(),
  };
}

/**
 * Throttled, idempotent campaign batch dispatcher (§14.3):
 * - Enforces maker-checker approval if >200 recipients
 * - Honours Redis daily provider cap (email.daily_provider_cap, default 300/day for Brevo free)
 * - Strips suppressed emails (`lead_unsubscribes`) and requires marketing consent for `marketing` campaigns
 * - Inserts unique `(campaign_id, merchant_id)` rows so a merchant never receives the same campaign twice
 */
export async function dispatchEmailCampaignBatch(campaignId: string, maxBatch = 50): Promise<{
  campaignId: string;
  status: string;
  attempted: number;
  sent: number;
  skippedSuppressedOrNoConsent: number;
  deferredByDailyCap: number;
  errors: string[];
}> {
  const [campaign] = await sql<any[]>`SELECT * FROM email_campaigns WHERE id = ${campaignId}::uuid LIMIT 1`;
  if (!campaign) throw new Error("Campaign not found");
  if (campaign.status === "pending_approval") throw new Error("Campaign awaiting second super-admin approval");
  if (campaign.status === "paused" || campaign.status === "cancelled" || campaign.status === "completed") {
    return { campaignId, status: campaign.status, attempted: 0, sent: 0, skippedSuppressedOrNoConsent: 0, deferredByDailyCap: 0, errors: [] };
  }

  const dailyCap = await getPlatformSetting<number>("email.daily_provider_cap", 300);
  const dateKey = `email:daily_sent:${new Date().toISOString().slice(0, 10)}`;
  let sentToday = Number((await redis.get(dateKey).catch(() => "0")) || 0);

  await sql`UPDATE email_campaigns SET status = 'sending' WHERE id = ${campaignId}::uuid`.catch(() => {});

  const recipients = await sql<any[]>`
    SELECT m.id, m.support_email AS email, m.name, m.preferred_language,
           EXISTS (SELECT 1 FROM lead_unsubscribes u WHERE LOWER(u.email) = LOWER(m.support_email)) AS is_unsubscribed,
           EXISTS (
             SELECT 1 FROM consent_records c
             WHERE c.merchant_id = m.id AND c.consent_type IN ('marketing_email', 'email_marketing') AND c.granted = true
           ) AS has_marketing_consent
    FROM merchants m
    WHERE m.support_email IS NOT NULL AND m.support_email <> ''
      AND NOT EXISTS (
        SELECT 1 FROM email_campaign_deliveries d WHERE d.campaign_id = ${campaignId}::uuid AND d.merchant_id = m.id
      )
    ORDER BY m.created_at ASC
    LIMIT ${maxBatch}
  `;

  let attempted = 0;
  let sent = 0;
  let skippedSuppressedOrNoConsent = 0;
  let deferredByDailyCap = 0;
  const errors: string[] = [];

  for (const r of recipients) {
    if (sentToday >= dailyCap) {
      deferredByDailyCap++;
      continue;
    }

    if (r.is_unsubscribed || (campaign.kind === "marketing" && !r.has_marketing_consent)) {
      skippedSuppressedOrNoConsent++;
      await sql`
        INSERT INTO email_campaign_deliveries (campaign_id, merchant_id, recipient_email, provider, status, error_text)
        VALUES (${campaignId}::uuid, ${r.id}::uuid, ${r.email}, 'none', 'unsubscribed', 'Filtered by suppression or missing marketing consent')
        ON CONFLICT (campaign_id, merchant_id) DO NOTHING
      `.catch(() => {});
      continue;
    }

    attempted++;
    const unsubUrl = buildOneClickUnsubscribeUrl(r.email);
    const bodyWithFooter =
      campaign.kind === "marketing"
        ? `${campaign.body_text}\n\n---\nUnsubscribe: ${unsubUrl}\nBiblio Technologies • Lagos, Nigeria`
        : campaign.body_text;
    const html = `<div style="font-family:sans-serif;line-height:1.5">${escapeHtml(bodyWithFooter).replace(/\n/g, "<br/>")}</div>`;

    const res = await dispatchTransactionalOrCampaignEmail({
      to: r.email,
      subject: campaign.subject,
      text: bodyWithFooter,
      html,
      kind: campaign.kind,
      unsubscribeUrl: campaign.kind === "marketing" ? unsubUrl : undefined,
    });

    if (res.sent) {
      sent++;
      sentToday++;
      await redis.incr(dateKey).catch(() => {});
      await redis.expire(dateKey, 172_800).catch(() => {});
      await sql`
        INSERT INTO email_campaign_deliveries (campaign_id, merchant_id, recipient_email, provider, provider_message_id, status)
        VALUES (${campaignId}::uuid, ${r.id}::uuid, ${r.email}, ${res.provider}, ${res.messageId ?? null}, 'sent')
        ON CONFLICT (campaign_id, merchant_id) DO NOTHING
      `.catch(() => {});
    } else {
      errors.push(res.error || "Send failed");
      await sql`
        INSERT INTO email_campaign_deliveries (campaign_id, merchant_id, recipient_email, provider, status, error_text)
        VALUES (${campaignId}::uuid, ${r.id}::uuid, ${r.email}, ${res.provider}, 'failed', ${res.error ?? 'Send error'})
        ON CONFLICT (campaign_id, merchant_id) DO NOTHING
      `.catch(() => {});
    }
  }

  const nextStatus = deferredByDailyCap > 0 ? "scheduled" : recipients.length < maxBatch ? "completed" : "scheduled";
  await sql`
    UPDATE email_campaigns SET sent_count = sent_count + ${sent}, status = ${nextStatus} WHERE id = ${campaignId}::uuid
  `.catch(() => {});

  logger.info("[MassEmail] Batch complete", { campaignId, attempted, sent, skippedSuppressedOrNoConsent, deferredByDailyCap });
  return { campaignId, status: nextStatus, attempted, sent, skippedSuppressedOrNoConsent, deferredByDailyCap, errors };
}
