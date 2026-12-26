import crypto from "node:crypto";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { sql, jsonb } from "@ace/shared/clients";
import { isSafeAdminSecretMatch } from "@ace/shared/auth/otpSecurity.js";
import {
  ALL_ADMIN_PERMISSIONS,
  checkAndRecordAdminDevice,
  computeTotpCode,
  consumeAdminRecoveryCode,
  decryptAdminTotpSecret,
  encryptAdminTotpSecret,
  ensureSeedSuperAdmin,
  finalizeAdminAuditLog,
  generateTotpSecretBase32,
  hasAdminPermission,
  hashAdminPassword,
  hashSessionToken,
  requiresTwoFactor,
  validateAdminPasswordPolicy,
  verifyAdminPassword,
  verifyTotpCode,
  writeAdminAuditLog,
} from "@ace/shared/admin/adminService.js";
import {
  checkAndConsumeAllowance,
  computeMrrMetrics,
  getPlatformSetting,
  invalidatePlatformSettingCache,
  redactInteractionText,
  scrubTelemetryProperties,
} from "@ace/shared/billing/entitlementService.js";
import {
  checkSenderDomainHealth,
  dispatchEmailCampaignBatch,
  sendAdminNewDeviceAlertEmail,
} from "@ace/shared/channels/massEmailService.js";
import {
  issueBillingInvoice,
  issueCreditNote,
  reconcileBillingPayments,
  renderBillingInvoiceDocumentPng,
  runSubscriptionDunningSweep,
} from "@ace/shared/billing/subscriptionLifecycleService.js";
import { capturePostHogEvent } from "@ace/shared/observability/telemetryClients.js";
import { getLiveUsdNgnRate } from "@ace/shared/fxService.js";

function parseCookieValue(cookieHeader: string | undefined, name: string): string {
  if (!cookieHeader) return "";
  for (const part of cookieHeader.split(";")) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    if (part.slice(0, idx).trim() === name) {
      return decodeURIComponent(part.slice(idx + 1).trim());
    }
  }
  return "";
}

function buildAdminSessionCookieHeader(token: string, maxAgeSeconds = 43200): string {
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  return `biblo_admin_session=${encodeURIComponent(token)}; HttpOnly; SameSite=Strict; Path=/admin-api; Max-Age=${maxAgeSeconds}${secure}`;
}

function isOriginAllowedForCsrf(req: FastifyRequest): boolean {
  const origin = (req.headers.origin as string | undefined)?.trim();
  const host = (req.headers.host as string | undefined)?.trim();
  if (!origin) return true; // Non-browser CLI/service calls have no Origin header
  try {
    const parsedOrigin = new URL(origin);
    const allowedHosts = new Set(
      [host, "localhost:5173", "localhost:5174", "localhost:3004", "127.0.0.1:5173", process.env.ADMIN_PORTAL_HOST]
        .filter(Boolean)
        .map((h) => String(h).toLowerCase()),
    );
    return allowedHosts.has(parsedOrigin.host.toLowerCase()) || parsedOrigin.hostname.endsWith(".biblio.africa");
  } catch {
    return false;
  }
}

const uuidLike = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i, "Valid UUID required");

export interface AuthenticatedAdmin {
  id: string;
  email: string;
  name: string;
  role: "super_admin" | "admin";
  permissions: string[];
  mustChangePassword: boolean;
  twoFactorEnabled: boolean;
  viaServiceKey?: boolean;
}

async function resolveAdminSession(req: FastifyRequest): Promise<AuthenticatedAdmin | null> {
  const adminKey = (req.headers["x-admin-key"] || req.headers["x-api-key"]) as string | undefined;
  if (
    isSafeAdminSecretMatch(adminKey, process.env.ADMIN_API_KEY) ||
    isSafeAdminSecretMatch(adminKey, process.env.ADMIN_SECRET)
  ) {
    return {
      id: crypto.randomUUID(),
      email: "service-admin@biblo.internal",
      name: "System Service Admin",
      role: "super_admin",
      permissions: [...ALL_ADMIN_PERMISSIONS],
      mustChangePassword: false,
      twoFactorEnabled: true,
      viaServiceKey: true,
    };
  }

  const rawSession =
    (req.headers["x-admin-session"] as string | undefined)?.trim() ||
    (req.headers.authorization?.startsWith("AdminSession ")
      ? req.headers.authorization.replace("AdminSession ", "").trim()
      : "") ||
    parseCookieValue(req.headers.cookie, "biblo_admin_session");
  if (!rawSession) return null;

  const tokenHash = hashSessionToken(rawSession);
  const [row] = await sql<any[]>`
    SELECT s.token_hash, s.idle_expires_at, s.expires_at,
           u.id, u.email, u.name, u.role, u.permissions,
           u.must_change_password, u.two_factor_enabled, u.status
    FROM admin_sessions s
    JOIN admin_users u ON u.id = s.admin_id
    WHERE s.token_hash = ${tokenHash}
      AND s.expires_at > NOW()
      AND s.idle_expires_at > NOW()
    LIMIT 1
  `.catch(() => []);

  if (!row || row.status !== "active") return null;

  // Slide 30-minute idle timeout cleanly on activity
  await sql`
    UPDATE admin_sessions SET idle_expires_at = NOW() + INTERVAL '30 minutes' WHERE token_hash = ${tokenHash}
  `.catch(() => {});

  return {
    id: row.id,
    email: row.email,
    name: row.name,
    role: row.role,
    permissions: Array.isArray(row.permissions) ? row.permissions : [],
    mustChangePassword: Boolean(row.must_change_password),
    twoFactorEnabled: Boolean(row.two_factor_enabled),
  };
}

async function requireAdmin(
  req: FastifyRequest,
  reply: FastifyReply,
  requiredPermission?: string,
  allowPasswordChangeOnly = false,
): Promise<AuthenticatedAdmin | null> {
  if (["POST", "PUT", "PATCH", "DELETE"].includes(req.method.toUpperCase()) && !isOriginAllowedForCsrf(req)) {
    reply.code(403).send({ error: "CSRF origin validation failed", code: "CSRF_FORBIDDEN" });
    return null;
  }
  const admin = await resolveAdminSession(req);
  if (!admin) {
    reply.code(401).send({ error: "Admin session required", code: "ADMIN_UNAUTHORIZED" });
    return null;
  }
  if (admin.mustChangePassword && !allowPasswordChangeOnly) {
    reply.code(403).send({ error: "Password change required before accessing portal", code: "PASSWORD_CHANGE_REQUIRED" });
    return null;
  }
  if (!admin.viaServiceKey && requiresTwoFactor(admin) && !admin.twoFactorEnabled && !allowPasswordChangeOnly) {
    reply.code(403).send({ error: "Authenticator 2FA must be configured for this role", code: "TWO_FACTOR_SETUP_REQUIRED" });
    return null;
  }
  if (requiredPermission && !hasAdminPermission(admin, requiredPermission)) {
    reply.code(403).send({ error: `Missing permission: ${requiredPermission}`, code: "FORBIDDEN" });
    return null;
  }
  return admin;
}

export function registerAdminPortalRoutes(app: FastifyInstance) {
  // Seed first super admin cleanly once on startup if ADMIN_SEED_PASSWORD is set
  ensureSeedSuperAdmin().catch(() => {});

  // ─── 1. Admin Auth, Passwords, TOTP 2FA & Sessions (§5) ───────────────────

  app.post("/admin-api/auth/login", { config: { rateLimit: { max: 8, timeWindow: "15 minutes" } } }, async (req, reply) => {
    const schema = z.object({
      email: z.string().email(),
      password: z.string().min(1),
      totpCode: z.string().optional(),
      recoveryCode: z.string().optional(),
    });
    const parsed = schema.safeParse(req.body || {});
    if (!parsed.success) return reply.code(400).send({ error: "Invalid email or password format" });

    const email = parsed.data.email.trim().toLowerCase();
    const [admin] = await sql<any[]>`
      SELECT * FROM admin_users WHERE LOWER(email) = ${email} LIMIT 1
    `.catch(() => []);

    if (!admin || admin.status !== "active") {
      return reply.code(401).send({ error: "Invalid credentials" });
    }
    if (admin.locked_until && new Date(admin.locked_until) > new Date()) {
      return reply.code(429).send({ error: "Account temporarily locked after repeated failures. Try again later." });
    }

    const pwOk = verifyAdminPassword(parsed.data.password, admin.password_hash);
    if (!pwOk) {
      const fails = Number(admin.failed_attempts || 0) + 1;
      await sql`
        UPDATE admin_users
        SET failed_attempts = ${fails},
            locked_until = CASE WHEN ${fails} >= 5 THEN NOW() + INTERVAL '15 minutes' ELSE locked_until END
        WHERE id = ${admin.id}::uuid
      `.catch(() => {});
      await writeAdminAuditLog({
        adminId: admin.id,
        adminEmail: email,
        action: "admin.login_failed",
        sourceIp: req.ip,
      });
      return reply.code(401).send({ error: "Invalid credentials" });
    }

    if (admin.two_factor_enabled && admin.totp_secret_enc) {
      const secretBase32 = decryptAdminTotpSecret(admin.id, admin.totp_secret_enc);
      const totpOk = parsed.data.totpCode ? verifyTotpCode(secretBase32, parsed.data.totpCode) : false;
      const recoveryOk = !totpOk && parsed.data.recoveryCode
        ? await consumeAdminRecoveryCode(admin.id, parsed.data.recoveryCode)
        : false;
      if (!totpOk && !recoveryOk) {
        const nextFails = Number(admin.failed_attempts || 0) + 1;
        const lockMinutes = nextFails >= 5 ? 15 : 0;
        await sql`
          UPDATE admin_users
          SET failed_attempts = ${nextFails},
              locked_until = ${lockMinutes > 0 ? sql`NOW() + (${lockMinutes} * INTERVAL '1 minute')` : admin.locked_until}
          WHERE id = ${admin.id}::uuid
        `;
        await writeAdminAuditLog({
          adminId: admin.id,
          adminEmail: email,
          action: "admin.login_2fa_failed",
          sourceIp: req.ip,
        });
        return reply.code(401).send({
          error: "Authenticator 2FA or single-use recovery code required",
          code: "TOTP_REQUIRED",
        });
      }
    }

    const rawToken = crypto.randomBytes(32).toString("hex");
    const tokenHash = hashSessionToken(rawToken);
    const ua = String(req.headers["user-agent"] || "");
    await sql`
      UPDATE admin_users SET failed_attempts = 0, locked_until = NULL, last_login_at = NOW() WHERE id = ${admin.id}::uuid
    `;
    await sql`
      INSERT INTO admin_sessions (token_hash, admin_id, ip_address, user_agent, idle_expires_at, expires_at)
      VALUES (
        ${tokenHash}, ${admin.id}::uuid, ${req.ip}, ${ua},
        NOW() + INTERVAL '30 minutes', NOW() + INTERVAL '12 hours'
      )
    `;
    const deviceCheck = await checkAndRecordAdminDevice({ adminId: admin.id, ip: req.ip, userAgent: ua });
    if (deviceCheck.isNewDevice) {
      void sendAdminNewDeviceAlertEmail({ adminEmail: admin.email, ip: req.ip, userAgent: ua }).catch(() => {});
      await writeAdminAuditLog({
        adminId: admin.id,
        adminEmail: admin.email,
        action: "admin.new_device_login",
        target: deviceCheck.fingerprint,
        sourceIp: req.ip,
      });
    }
    const auditId = await writeAdminAuditLog({
      adminId: admin.id,
      adminEmail: admin.email,
      action: "admin.login",
      sourceIp: req.ip,
    });
    await finalizeAdminAuditLog(auditId, "success");

    reply.header("Set-Cookie", buildAdminSessionCookieHeader(rawToken));
    return reply.send({
      sessionToken: rawToken,
      admin: {
        id: admin.id,
        email: admin.email,
        name: admin.name,
        role: admin.role,
        permissions: admin.permissions,
        mustChangePassword: Boolean(admin.must_change_password),
        twoFactorEnabled: Boolean(admin.two_factor_enabled),
        requiresTwoFactorSetup: requiresTwoFactor(admin) && !admin.two_factor_enabled,
      },
    });
  });

  app.post("/admin-api/auth/change-password", async (req, reply) => {
    const admin = await requireAdmin(req, reply, undefined, true);
    if (!admin || admin.viaServiceKey) return;
    const schema = z.object({ newPassword: z.string().min(12) });
    const parsed = schema.safeParse(req.body || {});
    if (!parsed.success) return reply.code(400).send({ error: "Password must be at least 12 characters" });

    const policyErr = validateAdminPasswordPolicy(parsed.data.newPassword);
    if (policyErr) return reply.code(400).send({ error: policyErr });

    const hash = hashAdminPassword(parsed.data.newPassword);
    await sql`
      UPDATE admin_users SET password_hash = ${hash}, must_change_password = false, updated_at = NOW()
      WHERE id = ${admin.id}::uuid
    `;
    // Password change revokes other active sessions
    const rawSession = (req.headers["x-admin-session"] as string | undefined)?.trim() || "";
    const curHash = rawSession ? hashSessionToken(rawSession) : "";
    await sql`
      DELETE FROM admin_sessions WHERE admin_id = ${admin.id}::uuid AND token_hash <> ${curHash}
    `;
    const auditId = await writeAdminAuditLog({ adminId: admin.id, adminEmail: admin.email, action: "admin.password_changed", sourceIp: req.ip });
    await finalizeAdminAuditLog(auditId, "success");
    return reply.send({ ok: true });
  });

  app.post("/admin-api/auth/totp/setup", async (req, reply) => {
    const admin = await requireAdmin(req, reply, undefined, true);
    if (!admin || admin.viaServiceKey) return;
    const secret = generateTotpSecretBase32();
    const enc = encryptAdminTotpSecret(admin.id, secret);
    await sql`UPDATE admin_users SET totp_secret_enc = ${enc} WHERE id = ${admin.id}::uuid`;
    const otpauthUrl = `otpauth://totp/Biblo%20Admin:${encodeURIComponent(admin.email)}?secret=${secret}&issuer=Biblo%20Admin`;
    return reply.send({
      otpauthUrl,
      manualSecret: secret,
      devCurrentCode: process.env.NODE_ENV !== "production" ? computeTotpCode(secret) : undefined,
    });
  });

  app.post("/admin-api/auth/totp/confirm", async (req, reply) => {
    const admin = await requireAdmin(req, reply, undefined, true);
    if (!admin || admin.viaServiceKey) return;
    const { code } = (req.body || {}) as { code?: string };
    const [u] = await sql<{ totp_secret_enc: string | null }[]>`
      SELECT totp_secret_enc FROM admin_users WHERE id = ${admin.id}::uuid LIMIT 1
    `;
    if (!u?.totp_secret_enc) return reply.code(400).send({ error: "Initialize TOTP setup first" });
    const secret = decryptAdminTotpSecret(admin.id, u.totp_secret_enc);
    if (!verifyTotpCode(secret, String(code || ""))) {
      return reply.code(400).send({ error: "Invalid authenticator code" });
    }
    const recoveryCodes = Array.from({ length: 6 }, () => crypto.randomBytes(4).toString("hex").toUpperCase());
    const recoveryHashes = recoveryCodes.map((c) => hashSessionToken(c));
    await sql`
      UPDATE admin_users SET two_factor_enabled = true, recovery_codes_hash = ${jsonb(recoveryHashes)} WHERE id = ${admin.id}::uuid
    `;
    return reply.send({ ok: true, recoveryCodes });
  });

  app.post("/admin-api/auth/logout", async (req, reply) => {
    const raw =
      (req.headers["x-admin-session"] as string | undefined)?.trim() ||
      parseCookieValue(req.headers.cookie, "biblo_admin_session");
    if (raw) await sql`DELETE FROM admin_sessions WHERE token_hash = ${hashSessionToken(raw)}`.catch(() => {});
    reply.header("Set-Cookie", buildAdminSessionCookieHeader("", 0));
    return reply.send({ ok: true });
  });

  app.get("/admin-api/auth/sessions", async (req, reply) => {
    const admin = await requireAdmin(req, reply);
    if (!admin) return;
    const sessions = await sql<any[]>`
      SELECT LEFT(s.token_hash, 12) AS session_prefix, s.admin_id, u.email, s.ip_address, s.user_agent, s.idle_expires_at, s.expires_at, s.created_at
      FROM admin_sessions s
      JOIN admin_users u ON u.id = s.admin_id
      WHERE (${admin.role === "super_admin"} OR s.admin_id = ${admin.viaServiceKey ? null : admin.id}::uuid)
        AND s.expires_at > NOW()
      ORDER BY s.created_at DESC LIMIT 50
    `;
    return reply.send({ sessions });
  });

  app.delete("/admin-api/auth/sessions/:prefix", async (req, reply) => {
    const admin = await requireAdmin(req, reply);
    if (!admin) return;
    const { prefix } = req.params as { prefix: string };
    await sql`
      DELETE FROM admin_sessions
      WHERE LEFT(token_hash, 12) = ${prefix}
        AND (${admin.role === "super_admin"} OR admin_id = ${admin.viaServiceKey ? null : admin.id}::uuid)
    `;
    return reply.send({ ok: true });
  });

  app.get("/admin-api/auth/access-review", async (req, reply) => {
    const admin = await requireAdmin(req, reply, "audit.view");
    if (!admin) return;
    const staff = await sql<any[]>`
      SELECT id, email, name, role, permissions, two_factor_enabled, status, last_login_at
      FROM admin_users ORDER BY created_at ASC
    `;
    return reply.send({
      generatedAt: new Date().toISOString(),
      staff: staff.map((s) => ({
        ...s,
        permissionCount: Array.isArray(s.permissions) ? s.permissions.length : 0,
        compliant2fa: s.two_factor_enabled || !requiresTwoFactor({ role: s.role, permissions: s.permissions || [] }),
      })),
    });
  });

  app.get("/admin-api/auth/me", async (req, reply) => {
    const admin = await requireAdmin(req, reply, undefined, true);
    if (!admin) return;
    return reply.send({ admin });
  });

  // ─── 2. Staff Accounts & Maker-Checker Approvals (§5.2 & §5.5) ─────────────

  app.get("/admin-api/staff", async (req, reply) => {
    const admin = await requireAdmin(req, reply, "admins.manage");
    if (!admin) return;
    const staff = await sql<any[]>`
      SELECT id, email, name, role, permissions, must_change_password, two_factor_enabled, status, last_login_at, created_at
      FROM admin_users ORDER BY created_at ASC
    `;
    return reply.send({ staff });
  });

  app.post("/admin-api/staff", async (req, reply) => {
    const admin = await requireAdmin(req, reply, "admins.manage");
    if (!admin) return;
    const schema = z.object({
      email: z.string().email(),
      name: z.string().min(2).max(120),
      role: z.enum(["super_admin", "admin"]).default("admin"),
      permissions: z.array(z.string()).default(["health.view", "merchants.view", "telemetry.view", "audit.view"]),
      initialPassword: z.string().min(12).optional(),
    });
    const parsed = schema.safeParse(req.body || {});
    if (!parsed.success) return reply.code(400).send({ error: "Invalid staff payload" });

    const initialPassword = parsed.data.initialPassword || `${crypto.randomBytes(9).toString("base64url")}!9`;
    const pwErr = validateAdminPasswordPolicy(initialPassword);
    if (pwErr) return reply.code(400).send({ error: pwErr });

    const auditId = await writeAdminAuditLog({
      adminId: admin.viaServiceKey ? null : admin.id,
      adminEmail: admin.email,
      action: "admin.staff_created",
      target: parsed.data.email.toLowerCase(),
      sourceIp: req.ip,
    });

    const hash = hashAdminPassword(initialPassword);
    const [created] = await sql<any[]>`
      INSERT INTO admin_users (email, name, password_hash, role, permissions, must_change_password)
      VALUES (${parsed.data.email.toLowerCase()}, ${parsed.data.name}, ${hash}, ${parsed.data.role}, ${jsonb(parsed.data.permissions)}, true)
      RETURNING id, email, name, role, permissions, status
    `;
    await finalizeAdminAuditLog(auditId, "success", { staffId: created.id });
    return reply.send({ ok: true, staff: created, oneTimeInitialPassword: initialPassword });
  });

  app.get("/admin-api/approvals", async (req, reply) => {
    const admin = await requireAdmin(req, reply, "audit.view");
    if (!admin) return;
    const rows = await sql<any[]>`
      SELECT r.*, req_u.email AS requester_email, app_u.email AS approver_email
      FROM admin_maker_checker_requests r
      LEFT JOIN admin_users req_u ON req_u.id = r.requester_admin_id
      LEFT JOIN admin_users app_u ON app_u.id = r.approver_admin_id
      ORDER BY r.created_at DESC LIMIT 100
    `;
    return reply.send({ requests: rows });
  });

  app.post("/admin-api/approvals/:id/decide", async (req, reply) => {
    const admin = await requireAdmin(req, reply, "admins.manage");
    if (!admin) return;
    const { id } = req.params as { id: string };
    const { decision, note } = (req.body || {}) as { decision?: "approved" | "rejected"; note?: string };
    if (decision !== "approved" && decision !== "rejected") {
      return reply.code(400).send({ error: "decision must be approved or rejected" });
    }
    const [existing] = await sql<any[]>`SELECT * FROM admin_maker_checker_requests WHERE id = ${id}::uuid LIMIT 1`;
    if (!existing) return reply.code(404).send({ error: "Request not found" });
    if (existing.requester_admin_id === admin.id && !admin.viaServiceKey) {
      return reply.code(403).send({ error: "Maker-checker violation: a different super admin must approve this request." });
    }
    await sql`
      UPDATE admin_maker_checker_requests
      SET status = ${decision}, approver_admin_id = ${admin.viaServiceKey ? null : admin.id}::uuid, decision_note = ${note ?? null}, decided_at = NOW()
      WHERE id = ${id}::uuid
    `;
    const auditId = await writeAdminAuditLog({
      adminId: admin.viaServiceKey ? null : admin.id,
      adminEmail: admin.email,
      action: `maker_checker.${decision}`,
      target: id,
      reason: note,
      sourceIp: req.ip,
    });
    await finalizeAdminAuditLog(auditId, "success");
    return reply.send({ ok: true, id, status: decision });
  });

  // ─── 3. Connection Health, Heartbeats & Alert Rules (§7) ──────────────────

  app.get("/admin-api/connections/health", async (req, reply) => {
    const admin = await requireAdmin(req, reply, "health.view");
    if (!admin) return;

    const sessions = await sql<any[]>`
      SELECT ws.merchant_id, m.name AS merchant_name, ws.channel_type AS connection_mode, ws.phone_number AS business_line_number,
             ws.state AS status, ws.last_heartbeat_at, ws.reconnect_count_1h AS reconnect_count, ws.last_disconnect_reason,
             ws.owner_worker_id AS worker_id, ws.updated_at
      FROM whatsapp_sessions ws
      JOIN merchants m ON m.id = ws.merchant_id
      ORDER BY ws.updated_at DESC LIMIT 200
    `.catch((err: any) => {
      app.log.warn({ err: err?.message }, "admin connections/health query failed");
      return [];
    });

    const nowMs = Date.now();
    const counts = { connected: 0, degraded: 0, disconnected: 0, paused: 0, reconnecting: 0 };
    const enriched = sessions.map((s) => {
      const hbAgeSec = s.last_heartbeat_at ? Math.round((nowMs - new Date(s.last_heartbeat_at).getTime()) / 1000) : 9999;
      let computedState = "disconnected";
      if (s.status === "paused" || s.status === "banned") computedState = "paused";
      else if (s.status === "connecting" || s.status === "reconnecting") computedState = hbAgeSec > 600 ? "disconnected" : "reconnecting";
      else if (s.status === "connected" && hbAgeSec <= 60 && (s.reconnect_count ?? 0) < 3) computedState = "connected";
      else if (s.status === "connected" && hbAgeSec <= 180) computedState = "degraded";
      counts[computedState as keyof typeof counts]++;
      return { ...s, computedState, heartbeatAgeSeconds: hbAgeSec };
    });

    return reply.send({ counts, sessions: enriched });
  });

  app.post("/admin-api/connections/:merchantId/control", async (req, reply) => {
    const admin = await requireAdmin(req, reply, "health.control");
    if (!admin) return;
    const { merchantId } = req.params as { merchantId: string };
    const { action, reason } = (req.body || {}) as { action?: "pause" | "resume" | "force_reconnect"; reason?: string };
    if (!action || !["pause", "resume", "force_reconnect"].includes(action)) {
      return reply.code(400).send({ error: "action must be one of pause, resume, force_reconnect" });
    }

    const auditId = await writeAdminAuditLog({
      adminId: admin.viaServiceKey ? null : admin.id,
      adminEmail: admin.email,
      action: `connections.${action}`,
      target: merchantId,
      reason: reason || "Admin fleet control",
      sourceIp: req.ip,
    });
    const nextStatus = action === "pause" ? "paused" : "reconnecting";
    await sql`
      UPDATE whatsapp_sessions SET state = ${nextStatus}, updated_at = NOW() WHERE merchant_id = ${merchantId}::uuid
    `;
    await finalizeAdminAuditLog(auditId, "success", { nextStatus });
    return reply.send({ ok: true, merchantId, status: nextStatus });
  });

  app.get("/admin-api/alerts", async (req, reply) => {
    const admin = await requireAdmin(req, reply, "health.view");
    if (!admin) return;
    const incidents = await sql<any[]>`SELECT * FROM alert_incidents ORDER BY created_at DESC LIMIT 100`;
    const emailRecipients = await getPlatformSetting<string[]>("alerts.email_recipients", []);
    const slackConfigured = Boolean(await getPlatformSetting<string>("alerts.slack_webhook_url", ""));
    return reply.send({ incidents, emailRecipients, slackConfigured });
  });

  app.post("/admin-api/alerts/test", async (req, reply) => {
    const admin = await requireAdmin(req, reply, "health.control");
    if (!admin) return;
    const [incident] = await sql<any[]>`
      INSERT INTO alert_incidents (rule_code, severity, title, detail, status)
      VALUES ('test_alert', 'low', 'Admin Portal Test Alert Dispatched', ${jsonb({ triggeredBy: admin.email })}, 'acknowledged')
      RETURNING *
    `;
    return reply.send({ ok: true, incident });
  });

  // ─── 4. Pricing, Price Book, Currencies, Entitlements & Billing (§6) ──────

  app.get("/admin-api/pricing/catalogue", async (req, reply) => {
    const admin = await requireAdmin(req, reply, "billing.view");
    if (!admin) return;
    const [plans, currencies, priceBook, allowances, creditPacks] = await Promise.all([
      sql<any[]>`SELECT * FROM plans ORDER BY created_at ASC`,
      sql<any[]>`SELECT * FROM currencies ORDER BY code ASC`,
      sql<any[]>`
        SELECT pb.*, p.code AS plan_code, p.name AS plan_name
        FROM price_book_entries pb JOIN plans p ON p.id = pb.plan_id
        WHERE pb.is_active = true ORDER BY p.code, pb.currency, pb.billing_interval
      `,
      sql<any[]>`
        SELECT pa.*, p.code AS plan_code, m.name AS meter_name, m.cap_behavior
        FROM plan_allowances pa
        JOIN plans p ON p.id = pa.plan_id
        JOIN meters m ON m.code = pa.meter_code
      `,
      sql<any[]>`SELECT * FROM credit_packs ORDER BY code ASC`,
    ]);
    return reply.send({ plans, currencies, priceBook, allowances, creditPacks });
  });

  app.post("/admin-api/pricing/price-book", async (req, reply) => {
    const admin = await requireAdmin(req, reply, "pricing.manage");
    if (!admin) return;
    const schema = z.object({
      planCode: z.string(),
      currency: z.string().length(3),
      billingInterval: z.enum(["monthly", "annual"]),
      amountMinor: z.number().int().min(0),
      effectiveFrom: z.string().optional(),
    });
    const parsed = schema.safeParse(req.body || {});
    if (!parsed.success) return reply.code(400).send({ error: "Invalid price book payload" });

    const [plan] = await sql<{ id: string }[]>`SELECT id FROM plans WHERE code = ${parsed.data.planCode} LIMIT 1`;
    if (!plan) return reply.code(404).send({ error: "Plan not found" });

    const [latest] = await sql<{ max_ver: number }[]>`
      SELECT COALESCE(MAX(version), 0)::int AS max_ver FROM price_book_entries
      WHERE plan_id = ${plan.id}::uuid AND currency = ${parsed.data.currency} AND billing_interval = ${parsed.data.billingInterval}
    `;
    const nextVersion = (latest?.max_ver ?? 0) + 1;

    await sql`
      UPDATE price_book_entries SET is_active = false
      WHERE plan_id = ${plan.id}::uuid AND currency = ${parsed.data.currency} AND billing_interval = ${parsed.data.billingInterval}
    `;
    const [created] = await sql<any[]>`
      INSERT INTO price_book_entries (plan_id, currency, billing_interval, amount_minor, version, effective_from, is_active)
      VALUES (
        ${plan.id}::uuid, ${parsed.data.currency}, ${parsed.data.billingInterval},
        ${parsed.data.amountMinor}, ${nextVersion},
        ${parsed.data.effectiveFrom ? new Date(parsed.data.effectiveFrom) : new Date()}, true
      )
      RETURNING *
    `;

    const auditId = await writeAdminAuditLog({
      adminId: admin.viaServiceKey ? null : admin.id,
      adminEmail: admin.email,
      action: "pricing.price_book_published",
      target: `${parsed.data.planCode}:${parsed.data.currency}:${parsed.data.billingInterval}`,
      newValue: { amountMinor: parsed.data.amountMinor, version: nextVersion },
      sourceIp: req.ip,
    });
    await finalizeAdminAuditLog(auditId, "success");
    return reply.send({ ok: true, entry: created });
  });

  app.post("/admin-api/billing/entitlements/check", async (req, reply) => {
    const admin = await requireAdmin(req, reply, "billing.view");
    if (!admin) return;
    const schema = z.object({
      merchantId: uuidLike,
      meterCode: z.enum([
        "shopper_conversations", "vendor_assistant_questions", "connected_channels", "catalogue_items", "team_seats", "media_storage_mb",
      ]),
      eventId: z.string().min(3),
      quantity: z.number().int().positive().default(1),
    });
    const parsed = schema.safeParse(req.body || {});
    if (!parsed.success) return reply.code(400).send({ error: "Invalid entitlement check payload" });
    const res = await checkAndConsumeAllowance(parsed.data);
    return reply.send(res);
  });

  app.get("/admin-api/billing/refunds", async (req, reply) => {
    const admin = await requireAdmin(req, reply, "billing.view");
    if (!admin) return;
    const refunds = await sql<any[]>`SELECT * FROM billing_refunds ORDER BY created_at DESC LIMIT 100`;
    return reply.send({ refunds });
  });

  app.post("/admin-api/billing/refunds", async (req, reply) => {
    const admin = await requireAdmin(req, reply, "billing.refund");
    if (!admin) return;
    const schema = z.object({
      invoiceId: uuidLike,
      merchantId: uuidLike,
      currency: z.string().length(3),
      amountMinor: z.number().int().positive(),
      reason: z.string().min(4).max(300),
    });
    const parsed = schema.safeParse(req.body || {});
    if (!parsed.success) return reply.code(400).send({ error: "Invalid refund payload" });

    const [refund] = await sql<any[]>`
      INSERT INTO billing_refunds (invoice_id, merchant_id, currency, amount_minor, reason, requested_by_admin, status)
      VALUES (
        ${parsed.data.invoiceId}::uuid, ${parsed.data.merchantId}::uuid,
        ${parsed.data.currency}, ${parsed.data.amountMinor}, ${parsed.data.reason},
        ${admin.viaServiceKey ? null : admin.id}::uuid, 'pending_approval'
      )
      RETURNING *
    `;
    if (!admin.viaServiceKey) {
      await sql`
        INSERT INTO admin_maker_checker_requests (action_type, requester_admin_id, target_ref, payload, reason)
        VALUES ('refund', ${admin.id}::uuid, ${refund.id}, ${jsonb(parsed.data)}, ${parsed.data.reason})
      `;
    }
    return reply.send({ ok: true, refund });
  });

  app.get("/admin-api/billing/invoices", async (req, reply) => {
    const admin = await requireAdmin(req, reply, "billing.view");
    if (!admin) return;
    const [invoices, creditNotes, dunningAttempts] = await Promise.all([
      sql<any[]>`
        SELECT i.*, m.name AS merchant_name, m.support_email AS merchant_email
        FROM billing_invoices i LEFT JOIN merchants m ON m.id = i.merchant_id
        ORDER BY i.issued_at DESC LIMIT 100
      `,
      sql<any[]>`SELECT * FROM billing_credit_notes ORDER BY issued_at DESC LIMIT 50`.catch(() => []),
      sql<any[]>`SELECT * FROM billing_dunning_attempts ORDER BY created_at DESC LIMIT 50`.catch(() => []),
    ]);
    return reply.send({ invoices, creditNotes, dunningAttempts });
  });

  app.post("/admin-api/billing/invoices", async (req, reply) => {
    const admin = await requireAdmin(req, reply, "billing.manage");
    if (!admin) return;
    const schema = z.object({
      merchantId: uuidLike,
      currency: z.string().length(3).default("USD"),
      subtotalMinor: z.number().int().min(0),
      discountMinor: z.number().int().min(0).optional(),
      taxMinor: z.number().int().min(0).optional(),
      status: z.enum(["open", "paid"]).default("open"),
    });
    const parsed = schema.safeParse(req.body || {});
    if (!parsed.success) return reply.code(400).send({ error: "Invalid invoice payload" });
    const invoice = await issueBillingInvoice(parsed.data);
    return reply.send({ ok: true, invoice });
  });

  app.get("/admin-api/billing/invoices/:id/document", async (req, reply) => {
    const admin = await requireAdmin(req, reply, "billing.view");
    if (!admin) return;
    const { id } = req.params as { id: string };
    const { png, invoiceNumber } = await renderBillingInvoiceDocumentPng(id);
    reply.header("Content-Type", "image/png");
    reply.header("Content-Disposition", `attachment; filename="${invoiceNumber}.png"`);
    return reply.send(png);
  });

  app.post("/admin-api/billing/credit-notes", async (req, reply) => {
    const admin = await requireAdmin(req, reply, "billing.manage");
    if (!admin) return;
    const schema = z.object({
      invoiceId: uuidLike,
      amountMinor: z.number().int().positive(),
      reason: z.string().min(4).max(300),
    });
    const parsed = schema.safeParse(req.body || {});
    if (!parsed.success) return reply.code(400).send({ error: "Invalid credit note payload" });
    const creditNote = await issueCreditNote({
      ...parsed.data,
      adminId: admin.viaServiceKey ? null : admin.id,
    });
    return reply.send({ ok: true, creditNote });
  });

  app.post("/admin-api/billing/dunning/run", async (req, reply) => {
    const admin = await requireAdmin(req, reply, "billing.manage");
    if (!admin) return;
    const result = await runSubscriptionDunningSweep();
    return reply.send({ ok: true, result });
  });

  app.get("/admin-api/billing/reconciliation", async (req, reply) => {
    const admin = await requireAdmin(req, reply, "billing.view");
    if (!admin) return;
    const report = await reconcileBillingPayments();
    return reply.send(report);
  });

  // ─── 5. Revenue Analytics, MRR/ARR & AI Cost Watch (§10 & §12) ─────────────

  app.get("/admin-api/revenue/summary", async (req, reply) => {
    const admin = await requireAdmin(req, reply, "revenue.view");
    if (!admin) return;
    const subs = await sql<any[]>`
      SELECT m.id AS merchant_id,
             COALESCE(p.code, CASE WHEN m.subscription_tier IN ('pro', 'growth') THEN 'pro' WHEN m.subscription_tier = 'enterprise' THEN 'enterprise_business' ELSE 'starter' END) AS plan_code,
             COALESCE(ms.status, CASE WHEN m.subscription_tier IN ('pro', 'growth') THEN 'active' WHEN m.subscription_tier = 'enterprise' THEN 'contract_active' ELSE 'starter' END) AS status,
             COALESCE(ms.currency, 'USD') AS currency,
             COALESCE(ms.amount_minor, CASE WHEN m.subscription_tier IN ('pro', 'growth') THEN 899 WHEN m.subscription_tier = 'enterprise' THEN 4900 ELSE 0 END) AS amount_minor,
             COALESCE(ms.billing_interval, 'monthly') AS billing_interval
      FROM merchants m
      LEFT JOIN merchant_subscriptions ms ON ms.merchant_id = m.id
      LEFT JOIN plans p ON p.id = ms.plan_id
    `;
    const fxNgn = await getLiveUsdNgnRate().catch(() => 1500);
    const [costRow] = await sql<{ total_usd: number }[]>`
      SELECT COALESCE(SUM(cost_usd), 0)::float AS total_usd FROM llm_usage_ledger WHERE created_at >= DATE_TRUNC('month', NOW())
    `.catch(() => [{ total_usd: 0 }]);

    const metrics = computeMrrMetrics({
      subscriptions: subs.map((s) => ({
        merchantId: s.merchant_id,
        planCode: s.plan_code,
        status: s.status,
        currency: s.currency,
        amountMinor: Number(s.amount_minor || 0),
        billingInterval: s.billing_interval,
        fxToUsd: s.currency === "NGN" ? 1 / fxNgn : 1,
      })),
      platformCostsMinorUsd: Math.round((costRow?.total_usd ?? 0) * 100),
      reportingCurrency: await getPlatformSetting<string>("reporting.currency", "USD"),
    });

    const definitions = await sql<any[]>`SELECT * FROM metric_definitions ORDER BY code, version DESC`;
    return reply.send({ metrics, definitions, liveFxUsdNgn: fxNgn });
  });

  app.get("/admin-api/costs/summary", async (req, reply) => {
    const admin = await requireAdmin(req, reply, "costs.view");
    if (!admin) return;
    const [byModel, byFeature, byMerchant, freeTierWatch, modelPrices] = await Promise.all([
      sql<any[]>`
        SELECT model_id, provider, COUNT(*)::int AS calls, SUM(input_tokens)::int AS input_tokens,
               SUM(output_tokens)::int AS output_tokens, ROUND(SUM(cost_usd)::numeric, 6)::float AS cost_usd
        FROM llm_usage_ledger WHERE created_at >= DATE_TRUNC('month', NOW())
        GROUP BY model_id, provider ORDER BY cost_usd DESC
      `,
      sql<any[]>`
        SELECT feature, COUNT(*)::int AS calls, ROUND(SUM(cost_usd)::numeric, 6)::float AS cost_usd
        FROM llm_usage_ledger WHERE created_at >= DATE_TRUNC('month', NOW())
        GROUP BY feature ORDER BY cost_usd DESC
      `,
      sql<any[]>`
        SELECT l.merchant_id, m.name AS merchant_name, m.subscription_tier,
               COUNT(*)::int AS calls, ROUND(SUM(l.cost_usd)::numeric, 6)::float AS cost_usd
        FROM llm_usage_ledger l
        JOIN merchants m ON m.id = l.merchant_id
        WHERE l.created_at >= DATE_TRUNC('month', NOW())
        GROUP BY l.merchant_id, m.name, m.subscription_tier
        ORDER BY cost_usd DESC LIMIT 50
      `,
      sql<any[]>`
        SELECT COUNT(DISTINCT m.id)::int AS active_free_merchants,
               COALESCE(ROUND(SUM(l.cost_usd)::numeric, 4)::float, 0) AS free_tier_cost_usd
        FROM merchants m
        LEFT JOIN llm_usage_ledger l ON l.merchant_id = m.id AND l.created_at >= DATE_TRUNC('month', NOW())
        WHERE m.subscription_tier = 'starter'
      `,
      sql<any[]>`SELECT * FROM model_price_table ORDER BY model_id ASC`,
    ]);
    return reply.send({ byModel, byFeature, byMerchant, freeTierWatch: freeTierWatch[0], modelPrices });
  });

  // ─── 6. Merchants 360 & Controlled Interaction Inspection (§8 & §9) ────────

  app.get("/admin-api/merchants", async (req, reply) => {
    const admin = await requireAdmin(req, reply, "merchants.view");
    if (!admin) return;
    const rawLimit = Number((req.query as any)?.limit);
    const rawOffset = Number((req.query as any)?.offset);
    const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(200, Math.floor(rawLimit)) : 50;
    const offset = Number.isFinite(rawOffset) && rawOffset >= 0 ? Math.floor(rawOffset) : 0;
    const rows = await sql<any[]>`
      SELECT m.id, m.name, m.subscription_tier, m.agent_paused, m.city_area, m.preferred_language,
             m.created_at, ws.state AS session_status,
             COALESCE(l.cost_usd, 0)::float AS ai_cost_month_usd
      FROM merchants m
      LEFT JOIN whatsapp_sessions ws ON ws.merchant_id = m.id
      LEFT JOIN (
        SELECT merchant_id, SUM(cost_usd) AS cost_usd FROM llm_usage_ledger
        WHERE created_at >= DATE_TRUNC('month', NOW()) GROUP BY merchant_id
      ) l ON l.merchant_id = m.id
      ORDER BY m.created_at DESC LIMIT ${limit} OFFSET ${offset}
    `;
    return reply.send({ merchants: rows });
  });

  app.post("/admin-api/interactions/grant", async (req, reply) => {
    const admin = await requireAdmin(req, reply, "interactions.view");
    if (!admin) return;
    const schema = z.object({
      merchantId: uuidLike,
      reasonCode: z.enum(["support", "abuse", "quality", "dispute", "security"]),
      note: z.string().min(4).max(300),
    });
    const parsed = schema.safeParse(req.body || {});
    if (!parsed.success) return reply.code(400).send({ error: "Reason and note required to inspect interactions" });

    const [grant] = await sql<any[]>`
      INSERT INTO interaction_access_grants (admin_id, merchant_id, reason_code, note, expires_at)
      VALUES (${admin.id}::uuid, ${parsed.data.merchantId}::uuid, ${parsed.data.reasonCode}, ${parsed.data.note}, NOW() + INTERVAL '30 minutes')
      RETURNING *
    `;
    await sql`
      INSERT INTO interaction_access_logs (grant_id, admin_id, merchant_id, thread_ref, action)
      VALUES (${grant.id}::uuid, ${admin.id}::uuid, ${parsed.data.merchantId}::uuid, 'grant', 'grant_issued')
    `;
    return reply.send({ ok: true, grant });
  });

  app.get("/admin-api/interactions/:merchantId/threads", async (req, reply) => {
    const admin = await requireAdmin(req, reply, "interactions.view");
    if (!admin) return;
    const { merchantId } = req.params as { merchantId: string };
    const grantId = (req.query as any)?.grantId as string | undefined;
    if (!grantId || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(grantId)) {
      return reply.code(403).send({ error: "Valid active 30-minute access grantId required" });
    }

    const [grant] = await sql<any[]>`
      SELECT * FROM interaction_access_grants
      WHERE id = ${grantId}::uuid AND admin_id = ${admin.id}::uuid AND merchant_id = ${merchantId}::uuid AND expires_at > NOW()
      LIMIT 1
    `;
    if (!grant) return reply.code(403).send({ error: "Access grant expired or invalid" });

    const traces = await sql<any[]>`
      SELECT session_id AS id, customer_id, outcome, final_price, authorized_floor AS floor_price,
             COALESCE(jsonb_array_length(turns), 0)::int AS message_count, created_at
      FROM negotiation_traces WHERE merchant_id = ${merchantId}::uuid ORDER BY created_at DESC LIMIT 30
    `;
    const leadMsgs = await sql<any[]>`
      SELECT id, channel, direction, body_text, created_at
      FROM lead_messages WHERE merchant_id = ${merchantId}::uuid ORDER BY created_at DESC LIMIT 30
    `;

    await sql`
      INSERT INTO interaction_access_logs (grant_id, admin_id, merchant_id, thread_ref, action)
      VALUES (${grant.id}::uuid, ${admin.id}::uuid, ${merchantId}::uuid, 'list_redacted', 'thread_opened')
    `;

    return reply.send({
      watermark: `VIEWED BY ${admin.email} AT ${new Date().toISOString()}`,
      traces: traces.map((t) => ({ ...t, customer_id: redactInteractionText(String(t.customer_id || "")) })),
      leadMessages: leadMsgs.map((m) => ({ ...m, body_text: redactInteractionText(String(m.body_text || "")) })),
    });
  });

  // ─── 7. Promotions, Mass Email Campaigns, Settings Rollback & Audit (§13-16)

  app.get("/admin-api/promotions", async (req, reply) => {
    const admin = await requireAdmin(req, reply, "promotions.manage");
    if (!admin) return;
    const promotions = await sql<any[]>`SELECT * FROM promotions ORDER BY created_at DESC LIMIT 50`;
    return reply.send({ promotions });
  });

  app.post("/admin-api/promotions", async (req, reply) => {
    const admin = await requireAdmin(req, reply, "promotions.manage");
    if (!admin) return;
    const schema = z.object({
      code: z.string().min(3).max(32),
      publicLabel: z.string().min(2).max(120),
      offerType: z.enum(["percent_off", "fixed_amount_off", "free_days", "bonus_credits"]),
      percentOff: z.number().int().min(1).max(100).optional(),
      bonusDays: z.number().int().min(1).max(365).optional(),
      bonusCredits: z.number().int().min(1).optional(),
    });
    const parsed = schema.safeParse(req.body || {});
    if (!parsed.success) return reply.code(400).send({ error: "Invalid promotion payload" });

    const [created] = await sql<any[]>`
      INSERT INTO promotions (code, public_label, offer_type, percent_off, bonus_days, bonus_credits, status)
      VALUES (${parsed.data.code.toUpperCase()}, ${parsed.data.publicLabel}, ${parsed.data.offerType}, ${parsed.data.percentOff ?? null}, ${parsed.data.bonusDays ?? null}, ${parsed.data.bonusCredits ?? null}, 'live')
      RETURNING *
    `;
    return reply.send({ ok: true, promotion: created });
  });

  app.get("/admin-api/campaigns", async (req, reply) => {
    const admin = await requireAdmin(req, reply, "email.draft");
    if (!admin) return;
    const campaigns = await sql<any[]>`SELECT * FROM email_campaigns ORDER BY created_at DESC LIMIT 50`;
    return reply.send({ campaigns });
  });

  app.post("/admin-api/campaigns", async (req, reply) => {
    const admin = await requireAdmin(req, reply, "email.send");
    if (!admin) return;
    const schema = z.object({
      kind: z.enum(["marketing", "service"]),
      subject: z.string().min(3).max(200),
      bodyText: z.string().min(10).max(20000),
      recipientCount: z.number().int().min(1).default(1),
    });
    const parsed = schema.safeParse(req.body || {});
    if (!parsed.success) return reply.code(400).send({ error: "Invalid campaign payload" });

    const approvalThreshold = await getPlatformSetting<number>("email.approval_threshold_recipients", 200);
    // SECURITY: Always compute eligible recipient count server-side (never trust client-supplied recipientCount)
    const countRows = await sql<{ cnt: string }[]>`
      SELECT COUNT(*)::text AS cnt FROM merchants
      WHERE support_email IS NOT NULL AND support_email <> ''
    `;
    const serverRecipientCount = Number(countRows[0]?.cnt ?? 0);
    const effectiveRecipientCount = Math.max(serverRecipientCount, parsed.data.recipientCount);
    const needsApproval = effectiveRecipientCount > approvalThreshold;
    const [campaign] = await sql<any[]>`
      INSERT INTO email_campaigns (kind, subject, body_text, recipient_count, status, created_by_admin)
      VALUES (
        ${parsed.data.kind}, ${parsed.data.subject}, ${parsed.data.bodyText}, ${effectiveRecipientCount},
        ${needsApproval ? "pending_approval" : "scheduled"},
        ${admin.viaServiceKey ? null : admin.id}::uuid
      )
      RETURNING *
    `;

    if (needsApproval && !admin.viaServiceKey) {
      await sql`
        INSERT INTO admin_maker_checker_requests (action_type, requester_admin_id, target_ref, payload, reason)
        VALUES ('mass_email', ${admin.id}::uuid, ${campaign.id}, ${jsonb({ recipientCount: effectiveRecipientCount, kind: parsed.data.kind })}, 'Campaign exceeds approval threshold')
      `;
    }
    return reply.send({ ok: true, campaign, requiresSecondApproval: needsApproval });
  });

  app.get("/admin-api/campaigns/sender-health", async (req, reply) => {
    const admin = await requireAdmin(req, reply, "email.draft");
    if (!admin) return;
    const q = req.query as { domain?: string; selector?: string };
    const health = await checkSenderDomainHealth(q?.domain, q?.selector || "mail");
    return reply.send(health);
  });

  app.post("/admin-api/campaigns/:id/dispatch", async (req, reply) => {
    const admin = await requireAdmin(req, reply, "email.send");
    if (!admin) return;
    const { id } = req.params as { id: string };
    const result = await dispatchEmailCampaignBatch(id);
    return reply.send({ ok: true, result });
  });

  app.post("/admin-api/campaigns/:id/:action", async (req, reply) => {
    const admin = await requireAdmin(req, reply, "email.send");
    if (!admin) return;
    const { id, action } = req.params as { id: string; action: string };
    const statusMap: Record<string, string> = { pause: "paused", resume: "scheduled", cancel: "cancelled" };
    const nextStatus = statusMap[action];
    if (!nextStatus) return reply.code(400).send({ error: "Unsupported campaign action" });
    await sql`UPDATE email_campaigns SET status = ${nextStatus} WHERE id = ${id}::uuid`;
    return reply.send({ ok: true, id, status: nextStatus });
  });

  app.get("/admin-api/announcements", async (req, reply) => {
    const admin = await requireAdmin(req, reply, "settings.view");
    if (!admin) return;
    const announcements = await sql<any[]>`SELECT * FROM announcements ORDER BY created_at DESC LIMIT 50`;
    return reply.send({ announcements });
  });

  app.post("/admin-api/announcements", async (req, reply) => {
    const admin = await requireAdmin(req, reply, "promotions.manage");
    if (!admin) return;
    const schema = z.object({
      kind: z.enum(["information", "update", "maintenance", "promotion", "incident"]).default("update"),
      titleEn: z.string().min(2).max(160),
      bodyEn: z.string().min(5).max(3000),
      targetPlans: z.array(z.string()).default(["starter", "pro", "enterprise_business"]),
      dismissible: z.boolean().default(true),
      status: z.enum(["draft", "live", "ended"]).default("live"),
    });
    const parsed = schema.safeParse(req.body || {});
    if (!parsed.success) return reply.code(400).send({ error: "Invalid announcement payload" });
    const [created] = await sql<any[]>`
      INSERT INTO announcements (kind, title_by_lang, body_by_lang, target_plans, dismissible, status, starts_at)
      VALUES (
        ${parsed.data.kind},
        ${jsonb({ en: parsed.data.titleEn })},
        ${jsonb({ en: parsed.data.bodyEn })},
        ${parsed.data.targetPlans}::text[],
        ${parsed.data.dismissible},
        ${parsed.data.status},
        NOW()
      )
      RETURNING *
    `;
    return reply.send({ ok: true, announcement: created });
  });

  app.get("/admin-api/exports/:resource", async (req, reply) => {
    const admin = await requireAdmin(req, reply, "audit.view");
    if (!admin) return;
    const { resource } = req.params as { resource: string };
    const csvEscape = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""')}"`;

    let headers: string[] = [];
    let rows: unknown[][] = [];

    if (resource === "merchants") {
      const data = await sql<any[]>`
        SELECT m.id, m.name, m.subscription_tier, ws.state AS whatsapp_status, m.created_at
        FROM merchants m
        LEFT JOIN whatsapp_sessions ws ON ws.merchant_id = m.id
        ORDER BY m.created_at DESC LIMIT 1000
      `;
      headers = ["id", "name", "subscription_tier", "whatsapp_status", "created_at"];
      rows = data.map((r) => [r.id, r.name, r.subscription_tier, r.whatsapp_status, r.created_at]);
    } else if (resource === "audit") {
      const data = await sql<any[]>`
        SELECT id, admin_email, action, target, outcome, created_at FROM admin_audit_log ORDER BY created_at DESC LIMIT 1000
      `;
      headers = ["id", "admin_email", "action", "target", "outcome", "created_at"];
      rows = data.map((r) => [r.id, r.admin_email, r.action, r.target, r.outcome, r.created_at]);
    } else if (resource === "campaigns") {
      const data = await sql<any[]>`
        SELECT id, kind, subject, recipient_count, sent_count, status, created_at FROM email_campaigns ORDER BY created_at DESC LIMIT 500
      `;
      headers = ["id", "kind", "subject", "recipient_count", "sent_count", "status", "created_at"];
      rows = data.map((r) => [r.id, r.kind, r.subject, r.recipient_count, r.sent_count, r.status, r.created_at]);
    } else {
      return reply.code(400).send({ error: "Unsupported export resource (use merchants, audit, or campaigns)" });
    }

    await sql`
      INSERT INTO admin_export_jobs (admin_id, resource, row_count, status)
      VALUES (${admin.viaServiceKey ? null : admin.id}::uuid, ${resource}, ${rows.length}, 'completed')
    `.catch(() => {});

    const csv = [headers.map(csvEscape).join(","), ...rows.map((r) => r.map(csvEscape).join(","))].join("\n");
    reply.header("Content-Type", "text/csv; charset=utf-8");
    reply.header("Content-Disposition", `attachment; filename="biblo-${resource}-${new Date().toISOString().slice(0, 10)}.csv"`);
    return reply.send(csv);
  });

  app.get("/admin-api/settings", async (req, reply) => {
    const admin = await requireAdmin(req, reply, "settings.view");
    if (!admin) return;
    const [settings, history] = await Promise.all([
      sql<any[]>`SELECT * FROM platform_settings ORDER BY group_name, key`,
      sql<any[]>`SELECT * FROM platform_settings_history ORDER BY created_at DESC LIMIT 50`,
    ]);
    return reply.send({ settings, history });
  });

  app.put("/admin-api/settings/:key", async (req, reply) => {
    const admin = await requireAdmin(req, reply, "settings.write");
    if (!admin) return;
    const { key } = req.params as { key: string };
    const { value, reason } = (req.body || {}) as { value: unknown; reason?: string };
    const [existing] = await sql<any[]>`SELECT * FROM platform_settings WHERE key = ${key} LIMIT 1`;
    if (!existing) return reply.code(404).send({ error: "Setting key not found" });

    const nextVersion = Number(existing.version || 1) + 1;
    await sql`
      UPDATE platform_settings SET value_json = ${jsonb(value)}, version = ${nextVersion}, updated_by_admin = ${admin.viaServiceKey ? null : admin.id}::uuid, updated_at = NOW()
      WHERE key = ${key}
    `;
    await sql`
      INSERT INTO platform_settings_history (setting_key, version, value_json, changed_by_admin, reason)
      VALUES (${key}, ${nextVersion}, ${jsonb(value)}, ${admin.viaServiceKey ? null : admin.id}::uuid, ${reason ?? "Admin update"})
    `;
    invalidatePlatformSettingCache(key);

    const auditId = await writeAdminAuditLog({
      adminId: admin.viaServiceKey ? null : admin.id,
      adminEmail: admin.email,
      action: "settings.updated",
      target: key,
      oldValue: existing.value_json,
      newValue: value,
      reason,
      sourceIp: req.ip,
    });
    await finalizeAdminAuditLog(auditId, "success");
    return reply.send({ ok: true, key, version: nextVersion });
  });

  app.post("/admin-api/settings/:key/rollback", async (req, reply) => {
    const admin = await requireAdmin(req, reply, "settings.write");
    if (!admin) return;
    const { key } = req.params as { key: string };
    const { version } = (req.body || {}) as { version: number };
    const [hist] = await sql<any[]>`
      SELECT * FROM platform_settings_history WHERE setting_key = ${key} AND version = ${Number(version)} LIMIT 1
    `;
    if (!hist) return reply.code(404).send({ error: "Target setting version not found" });
    await sql`
      UPDATE platform_settings SET value_json = ${jsonb(hist.value_json)}, version = version + 1, updated_at = NOW() WHERE key = ${key}
    `;
    invalidatePlatformSettingCache(key);
    return reply.send({ ok: true, key, rolledBackToVersion: version });
  });

  app.get("/admin-api/telemetry/summary", async (req, reply) => {
    const admin = await requireAdmin(req, reply, "telemetry.view");
    if (!admin) return;
    const events = await sql<any[]>`
      SELECT event_name, COUNT(*)::int AS count, MAX(created_at) AS last_seen
      FROM first_party_telemetry_events
      WHERE created_at >= NOW() - INTERVAL '30 days'
      GROUP BY event_name ORDER BY count DESC
    `;
    return reply.send({ events });
  });

  app.post("/admin-api/telemetry/track", async (req, reply) => {
    const admin = await requireAdmin(req, reply);
    if (!admin) return;
    const { merchantId, eventName, properties } = (req.body || {}) as {
      merchantId?: string;
      eventName: string;
      properties?: Record<string, unknown>;
    };
    const scrubbed = scrubTelemetryProperties(properties || {});
    await sql`
      INSERT INTO first_party_telemetry_events (merchant_id, event_name, properties)
      VALUES (${merchantId ?? null}::uuid, ${eventName}, ${jsonb(scrubbed)})
    `;
    void capturePostHogEvent({
      distinctTenantId: merchantId || "platform",
      event: eventName,
      properties: scrubbed,
    }).catch(() => {});
    return reply.send({ ok: true, scrubbedProperties: scrubbed });
  });

  app.get("/admin-api/audit", async (req, reply) => {
    const admin = await requireAdmin(req, reply, "audit.view");
    if (!admin) return;
    const logs = await sql<any[]>`SELECT * FROM admin_audit_log ORDER BY created_at DESC LIMIT 200`;
    return reply.send({ logs });
  });
}
