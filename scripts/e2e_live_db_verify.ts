/**
 * scripts/e2e_live_db_verify.ts
 * Live E2E test suite verifying Phases 1-3 against connected Neon Postgres + merchant-api Fastify app.
 * Uses only the seeded staging merchant UUID (11111111-1111-1111-1111-111111111111) and cleans up
 * temporary test artifacts afterwards. Never touches real customer chats or WhatsApp numbers.
 */
import assert from "node:assert/strict";
import { sql } from "@ace/shared/clients";
import { SharedAuthEngine } from "@ace/shared/auth/index.js";
import { encryptTenantSecret, decryptTenantSecret } from "@ace/shared/crypto/tenantEncryption.js";
import { formatWelcomeMessage } from "../ace-whatsapp/core/baileys-gateway/src/sessionManager.js";
import { recordLlmCall } from "../shared/ai-sdk/metering.js";

const STAGING_MERCHANT_ID = "11111111-1111-1111-1111-111111111111";
const OTHER_MERCHANT_ID = "22222222-2222-2222-2222-222222222222";
const OTHER_VENDOR_ID = "33333333-3333-3333-3333-333333333333";

// Valid 1x1 PNG buffer (> 32 bytes)
const TINY_VALID_PNG_BASE64 = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
  0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
  0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4,
  0x89, 0x00, 0x00, 0x00, 0x0a, 0x49, 0x44, 0x41,
  0x54, 0x78, 0x9c, 0x63, 0x00, 0x01, 0x00, 0x00,
  0x05, 0x00, 0x01, 0x0d, 0x0a, 0x2d, 0xb4, 0x00,
  0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae,
  0x42, 0x60, 0x82,
]).toString("base64");

async function main() {
  process.env.MERCHANT_API_LOG_DISABLED = "true";
  const prevEnv = process.env.NODE_ENV;
  // Exercise production-strict auth enforcement without disabling local imports
  process.env.NODE_ENV = "production";
  process.env.ENCRYPTION_MASTER_KEY ||= "staging-e2e-verification-key-32-chars";

  const { app } = await import("../ace-whatsapp/core/merchant-api/src/index.js");
  await app.ready();

  const authEngine = new SharedAuthEngine();
  const merchantJwt = await authEngine.issueToken(STAGING_MERCHANT_ID, "merchant");
  const authHeaders = { authorization: `Bearer ${merchantJwt}` };

  let passed = 0;
  const runCase = async (name: string, fn: () => Promise<void>) => {
    await fn();
    passed++;
    console.log(`✅ E2E PASS [${passed}]: ${name}`);
  };

  // Capture initial state to restore cleanly after E2E mutations
  const [origRow] = await sql<any[]>`
    SELECT subscription_tier, agent_paused, max_auto_order_value_ngn, auto_dispatch_riders,
           auto_restock, sms_escalation, cooling_period, city_area, preferred_language, default_discount_pct
    FROM merchants WHERE id = ${STAGING_MERCHANT_ID}::uuid LIMIT 1
  `;

  try {
    await runCase("DB Seeded: schema_migrations has all 13 SQL files + 4 seeded products", async () => {
      const migRows = await sql<{ count: number }[]>`SELECT COUNT(*)::int AS count FROM schema_migrations`;
      assert.ok(migRows[0].count >= 13, `Expected >=13 migrations recorded, got ${migRows[0].count}`);
      const prodRows = await sql<{ sku: string }[]>`
        SELECT sku FROM products WHERE merchant_id = ${STAGING_MERCHANT_ID}::uuid
      `;
      assert.ok(prodRows.length >= 4, `Expected >=4 seeded products, got ${prodRows.length}`);
    });

    await runCase("HTTP Cache-Control: no-store & security headers enforced", async () => {
      const res = await app.inject({
        method: "GET",
        url: `/merchants/${STAGING_MERCHANT_ID}`,
        headers: authHeaders,
      });
      assert.equal(res.statusCode, 200);
      assert.match(String(res.headers["cache-control"]), /no-store/i);
      assert.equal(res.headers["x-content-type-options"], "nosniff");
      assert.equal(res.headers["x-frame-options"], "DENY");
    });

    await runCase("Phase 1 Security: '123456' OTP backdoor rejected & legacy /auth/login disabled", async () => {
      const otpRes = await app.inject({
        method: "POST",
        url: "/auth/merchant/verify",
        payload: { phone: "+2348099998888", code: "123456" },
      });
      assert.equal(otpRes.statusCode, 401);

      const legacyRes = await app.inject({
        method: "POST",
        url: "/auth/login",
        payload: { phone: "+2348099998888", password: "any" },
      });
      assert.equal(legacyRes.statusCode, 410);
    });

    await runCase("Phase 1 Security: Unauthenticated /auth/merchant/finish-profile & hardcoded admin key blocked", async () => {
      const fpRes = await app.inject({
        method: "POST",
        url: "/auth/merchant/finish-profile",
        payload: { merchantId: STAGING_MERCHANT_ID, businessName: "Hijacked" },
      });
      assert.equal(fpRes.statusCode, 401);

      const tokRes = await app.inject({
        method: "POST",
        url: "/auth/token",
        headers: { "x-admin-key": "biblio_owner_2026" },
        payload: { merchantId: STAGING_MERCHANT_ID, role: "admin" },
      });
      assert.equal(tokRes.statusCode, 403);
    });

    await runCase("Phase 1 Tenant Isolation: Cross-merchant GET, list-all, & cross-vendor IDORs return 403", async () => {
      const otherM = await app.inject({
        method: "GET",
        url: `/merchants/${OTHER_MERCHANT_ID}`,
        headers: authHeaders,
      });
      assert.equal(otherM.statusCode, 403);

      const listM = await app.inject({
        method: "GET",
        url: "/merchants",
        headers: authHeaders,
      });
      assert.equal(listM.statusCode, 403);

      const listV = await app.inject({
        method: "GET",
        url: "/vendors",
        headers: authHeaders,
      });
      assert.equal(listV.statusCode, 403);

      const otherV = await app.inject({
        method: "GET",
        url: `/vendors/${OTHER_VENDOR_ID}/status`,
        headers: authHeaders,
      });
      assert.equal(otherV.statusCode, 403);
    });

    await runCase("Phase 1 Money Guards: PATCH tier bypass ignored & unpaid billing/token top-ups rejected (402)", async () => {
      const patchRes = await app.inject({
        method: "PATCH",
        url: `/merchants/${STAGING_MERCHANT_ID}`,
        headers: authHeaders,
        payload: { subscriptionTier: "enterprise", subscription_tier: "enterprise" },
      });
      assert.equal(patchRes.statusCode, 200);
      const [after] = await sql<{ subscription_tier: string }[]>`
        SELECT subscription_tier FROM merchants WHERE id = ${STAGING_MERCHANT_ID}::uuid
      `;
      assert.equal(after.subscription_tier, origRow.subscription_tier);

      const upgRes = await app.inject({
        method: "POST",
        url: `/merchants/${STAGING_MERCHANT_ID}/billing/upgrade`,
        headers: authHeaders,
        payload: { targetTier: "enterprise", paymentMethod: "admin_grant" },
      });
      assert.equal(upgRes.statusCode, 402);

      const topRes = await app.inject({
        method: "POST",
        url: `/merchants/${STAGING_MERCHANT_ID}/tokens/top-up`,
        headers: authHeaders,
        payload: { amountNaira: 5000 },
      });
      assert.equal(topRes.statusCode, 402);
    });

    await runCase("Phase 2 Silos, Welcome Copy & Live LLM Usage Ledger E2E", async () => {
      const enc = encryptTenantSecret(STAGING_MERCHANT_ID, '{"creds":"live-test"}');
      assert.equal(decryptTenantSecret(STAGING_MERCHANT_ID, enc), '{"creds":"live-test"}');
      assert.throws(() => decryptTenantSecret(OTHER_MERCHANT_ID, enc));

      const welcome = formatWelcomeMessage("Leonard");
      assert.ok(welcome.startsWith("Welcome to Biblo, on WhatsApp, Leonard"));

      const meterRes = await recordLlmCall({
        merchantId: STAGING_MERCHANT_ID,
        conversationId: "e2e-test-conv",
        feature: "e2e_verification",
        provider: "groq",
        modelId: "openai/gpt-oss-20b",
        inputTokens: 120,
        outputTokens: 45,
        latencyMs: 85,
      });
      assert.equal(meterRes.totalTokens, 165);
      const ledgerRows = await sql<{ id: string }[]>`
        SELECT id FROM llm_usage_ledger
        WHERE merchant_id = ${STAGING_MERCHANT_ID}::uuid AND feature = 'e2e_verification'
        ORDER BY created_at DESC LIMIT 1
      `;
      assert.equal(ledgerRows.length, 1);
      await sql`DELETE FROM llm_usage_ledger WHERE id = ${ledgerRows[0].id}::uuid`;
    });

    await runCase("Phase 3 Profile Photo Magic-Byte Validation, Upload, Serve & Delete E2E", async () => {
      const badRes = await app.inject({
        method: "POST",
        url: `/merchants/${STAGING_MERCHANT_ID}/profile-photo`,
        headers: authHeaders,
        payload: { imageBase64: Buffer.from("THIS_IS_NOT_A_REAL_PNG_FILE_PAYLOAD_XYZ").toString("base64") },
      });
      assert.equal(badRes.statusCode, 415);

      const upRes = await app.inject({
        method: "POST",
        url: `/merchants/${STAGING_MERCHANT_ID}/profile-photo`,
        headers: authHeaders,
        payload: { imageBase64: TINY_VALID_PNG_BASE64 },
      });
      assert.equal(upRes.statusCode, 200);
      const body = upRes.json() as { ok: boolean; profilePhotoUrl: string };
      assert.equal(body.ok, true);
      assert.match(body.profilePhotoUrl, /\/media\/profile\/profile-11111111-1111-1111-1111-111111111111-v\d+\.png$/);

      const mediaPath = new URL(body.profilePhotoUrl).pathname;
      const getMedia = await app.inject({ method: "GET", url: mediaPath });
      assert.equal(getMedia.statusCode, 200);
      assert.equal(getMedia.headers["content-type"], "image/png");

      const delRes = await app.inject({
        method: "DELETE",
        url: `/merchants/${STAGING_MERCHANT_ID}/profile-photo`,
        headers: authHeaders,
      });
      assert.equal(delRes.statusCode, 200);
    });

    await runCase("Phase 3 Wired Settings & Consent Persistence E2E against Neon DB", async () => {
      const patch = await app.inject({
        method: "PATCH",
        url: `/merchants/${STAGING_MERCHANT_ID}`,
        headers: authHeaders,
        payload: {
          agentPaused: true,
          autoDispatchRiders: false,
          autoRestock: true,
          smsEscalation: false,
          coolingPeriod: true,
          maxAutoOrderValueNgn: 75000,
          maxDiscountPercentage: 12,
          cityArea: "Yaba, Lagos",
          preferredLanguage: "pidgin",
        },
      });
      assert.equal(patch.statusCode, 200);

      const getRes = await app.inject({
        method: "GET",
        url: `/merchants/${STAGING_MERCHANT_ID}`,
        headers: authHeaders,
      });
      assert.equal(getRes.statusCode, 200);
      const m = getRes.json() as any;
      assert.equal(m.agent_paused, true);
      assert.equal(m.auto_dispatch_riders, false);
      assert.equal(m.auto_restock, true);
      assert.equal(m.sms_escalation, false);
      assert.equal(m.cooling_period, true);
      assert.equal(m.max_auto_order_value_ngn, 75000);
      assert.equal(m.max_discount_percentage, 12);
      assert.equal(m.city_area, "Yaba, Lagos");
      assert.equal(m.preferred_language, "pidgin");

      const consentRes = await app.inject({
        method: "POST",
        url: `/merchants/${STAGING_MERCHANT_ID}/consent`,
        headers: authHeaders,
        payload: { consentType: "quick_connect_tos", consentVersion: "2026-12-16", granted: true },
      });
      assert.equal(consentRes.statusCode, 200);
      const cRows = await sql<{ id: string }[]>`
        SELECT id FROM consent_records WHERE merchant_id = ${STAGING_MERCHANT_ID}::uuid ORDER BY accepted_at DESC LIMIT 1
      `;
      assert.equal(cRows.length, 1);
      await sql`DELETE FROM consent_records WHERE id = ${cRows[0].id}::uuid`;
    });

    await runCase("Phase 4 Unified Channels, Email Leads, Draft/Reply, Widget Summary & Floating Assistant E2E", async () => {
      const connRes = await app.inject({
        method: "POST",
        url: `/merchants/${STAGING_MERCHANT_ID}/channels/email/connect`,
        headers: authHeaders,
        payload: { provider: "forwarding", emailAddress: "sales@staging-shop.ng", consentAccepted: true, consentVersion: "2026-12-16" },
      });
      assert.equal(connRes.statusCode, 200);
      assert.equal(connRes.json().connected, true);

      const chRes = await app.inject({ method: "GET", url: `/merchants/${STAGING_MERCHANT_ID}/channels`, headers: authHeaders });
      assert.equal(chRes.statusCode, 200);
      assert.equal(chRes.json().channels.find((c: any) => c.id === "email")?.status, "connected");

      const ingest1 = await app.inject({
        method: "POST",
        url: `/merchants/${STAGING_MERCHANT_ID}/leads/ingest-email`,
        headers: authHeaders,
        payload: {
          externalMessageId: "e2e-lead-msg-001",
          sender: "Buyer <buyer@lagos.ng>",
          subject: "Urgent bulk quote for 10 cartons?",
          bodyText: "How much for 10 cartons today? Call 08031234567",
          skipLlm: true,
        },
      });
      assert.equal(ingest1.statusCode, 200);
      assert.equal(ingest1.json().ingested, true);
      const leadId = ingest1.json().leadId;

      // Idempotent duplicate email ingestion must not duplicate message
      const ingestDup = await app.inject({
        method: "POST",
        url: `/merchants/${STAGING_MERCHANT_ID}/leads/ingest-email`,
        headers: authHeaders,
        payload: {
          externalMessageId: "e2e-lead-msg-001",
          sender: "Buyer <buyer@lagos.ng>",
          subject: "Urgent bulk quote for 10 cartons?",
          bodyText: "How much for 10 cartons today? Call 08031234567",
          skipLlm: true,
        },
      });
      assert.equal(ingestDup.json().duplicate, true);

      const draftRes = await app.inject({
        method: "POST",
        url: `/merchants/${STAGING_MERCHANT_ID}/leads/${leadId}/draft-reply`,
        headers: authHeaders,
        payload: { skipLlm: true },
      });
      assert.equal(draftRes.statusCode, 200);
      assert.ok(Array.isArray(draftRes.json().drafts) && draftRes.json().drafts.length >= 1);

      const sendRes = await app.inject({
        method: "POST",
        url: `/merchants/${STAGING_MERCHANT_ID}/leads/${leadId}/reply`,
        headers: authHeaders,
        payload: { subject: "Re: Bulk quote", bodyText: "Approved reply with pricing.", appendUnsubscribe: true },
      });
      assert.equal(sendRes.statusCode, 200);
      assert.equal(sendRes.json().sent, true);

      const widgetRes = await app.inject({ method: "GET", url: `/merchants/${STAGING_MERCHANT_ID}/widgets/summary`, headers: authHeaders });
      assert.equal(widgetRes.statusCode, 200);
      assert.equal(typeof widgetRes.json().unansweredCustomersCount, "number");

      const asstRes = await app.inject({
        method: "POST",
        url: `/merchants/${STAGING_MERCHANT_ID}/assistant/screen-draft`,
        headers: authHeaders,
        payload: { pastedMessage: "Customer asks last price on Ankara", skipLlm: true },
      });
      assert.equal(asstRes.statusCode, 200);
      assert.equal(asstRes.json().ephemeralProcessed, true);

      const discRes = await app.inject({
        method: "DELETE",
        url: `/merchants/${STAGING_MERCHANT_ID}/channels/email?deleteLeads=true`,
        headers: authHeaders,
      });
      assert.equal(discRes.statusCode, 200);
      assert.equal(discRes.json().deletedLeads, true);
    });

    await runCase("Phase 5 Closed Admin API, 2FA, Multi-Currency Price Book, Entitlements, MRR & Audit E2E", async () => {
      const { hashAdminPassword, computeTotpCode, generateTotpSecretBase32, encryptAdminTotpSecret, ALL_ADMIN_PERMISSIONS } =
        await import("../shared/src/admin/adminService.js");
      const unauth = await app.inject({ method: "GET", url: "/admin-api/revenue/summary" });
      assert.equal(unauth.statusCode, 401);

      const e2eEmail = "e2e-superadmin@biblo.internal";
      const e2ePass = "E2E!AdminPass2026#Secure";
      const secret = generateTotpSecretBase32();
      await sql`DELETE FROM admin_users WHERE email = ${e2eEmail}`;
      const [adm] = await sql<{ id: string }[]>`
        INSERT INTO admin_users (email, name, password_hash, role, permissions, must_change_password, two_factor_enabled)
        VALUES (${e2eEmail}, 'E2E Super', ${hashAdminPassword(e2ePass)}, 'super_admin', ${sql.json([...ALL_ADMIN_PERMISSIONS])}, false, true)
        RETURNING id
      `;
      await sql`UPDATE admin_users SET totp_secret_enc = ${encryptAdminTotpSecret(adm.id, secret)} WHERE id = ${adm.id}::uuid`;

      try {
        const loginRes = await app.inject({
          method: "POST",
          url: "/admin-api/auth/login",
          payload: { email: e2eEmail, password: e2ePass, totpCode: computeTotpCode(secret) },
        });
        assert.equal(loginRes.statusCode, 200);
        const sessionHeaders = { "x-admin-session": loginRes.json().sessionToken };

        const catRes = await app.inject({ method: "GET", url: "/admin-api/pricing/catalogue", headers: sessionHeaders });
        assert.equal(catRes.statusCode, 200);
        const proUsdMonthly = catRes.json().priceBook.find((p: any) => p.plan_code === "pro" && p.currency === "USD" && p.billing_interval === "monthly");
        assert.equal(Number(proUsdMonthly?.amount_minor), 899);

        const revRes = await app.inject({ method: "GET", url: "/admin-api/revenue/summary", headers: sessionHeaders });
        assert.equal(revRes.statusCode, 200);
        assert.equal(revRes.json().metrics.reportingCurrency, "USD");

        const entRes1 = await app.inject({
          method: "POST",
          url: "/admin-api/billing/entitlements/check",
          headers: sessionHeaders,
          payload: { merchantId: STAGING_MERCHANT_ID, meterCode: "shopper_conversations", eventId: "e2e-meter-evt-001", quantity: 1 },
        });
        assert.equal(entRes1.statusCode, 200);
        const entRes2 = await app.inject({
          method: "POST",
          url: "/admin-api/billing/entitlements/check",
          headers: sessionHeaders,
          payload: { merchantId: STAGING_MERCHANT_ID, meterCode: "shopper_conversations", eventId: "e2e-meter-evt-001", quantity: 1 },
        });
        assert.equal(entRes2.json().duplicate, true);

        const setCookie = String(loginRes.headers["set-cookie"] || "");
        assert.ok(setCookie.includes("biblo_admin_session=") && setCookie.includes("HttpOnly") && setCookie.includes("SameSite=Strict"), "Expected HttpOnly SameSite=Strict admin session cookie");

        const csrfRes = await app.inject({
          method: "POST",
          url: "/admin-api/campaigns",
          headers: { ...sessionHeaders, origin: "https://untrusted-evil.example" },
          payload: { kind: "marketing", subject: "CSRF Blocked", bodyText: "Should never succeed", recipientCount: 1 },
        });
        assert.equal(csrfRes.statusCode, 403);

        const campRes = await app.inject({
          method: "POST",
          url: "/admin-api/campaigns",
          headers: sessionHeaders,
          payload: { kind: "marketing", subject: "E2E Launch Test", bodyText: "Hello merchants testing >200 approval!", recipientCount: 250 },
        });
        assert.equal(campRes.statusCode, 200);
        assert.equal(campRes.json().requiresSecondApproval, true);
        assert.equal(campRes.json().campaign.status, "pending_approval");

        // Billing Invoice, PNG rendering, Credit Note, Dunning Sweep, Reconciliation, Announcements & CSV export
        const invCreateRes = await app.inject({
          method: "POST",
          url: "/admin-api/billing/invoices",
          headers: sessionHeaders,
          payload: { merchantId: STAGING_MERCHANT_ID, currency: "USD", subtotalMinor: 899, status: "paid" },
        });
        assert.equal(invCreateRes.statusCode, 200);
        const createdInvId = invCreateRes.json().invoice.id;

        const invPngRes = await app.inject({
          method: "GET",
          url: `/admin-api/billing/invoices/${createdInvId}/document`,
          headers: sessionHeaders,
        });
        assert.equal(invPngRes.statusCode, 200);
        assert.equal(invPngRes.headers["content-type"], "image/png");
        assert.ok(invPngRes.rawPayload.length > 5000);

        const cnRes = await app.inject({
          method: "POST",
          url: "/admin-api/billing/credit-notes",
          headers: sessionHeaders,
          payload: { invoiceId: createdInvId, amountMinor: 200, reason: "E2E partial credit note" },
        });
        assert.equal(cnRes.statusCode, 200);

        const dunningRes = await app.inject({ method: "POST", url: "/admin-api/billing/dunning/run", headers: sessionHeaders, payload: {} });
        assert.equal(dunningRes.statusCode, 200);

        const reconRes = await app.inject({ method: "GET", url: "/admin-api/billing/reconciliation", headers: sessionHeaders });
        assert.equal(reconRes.statusCode, 200);

        const csvRes = await app.inject({ method: "GET", url: "/admin-api/exports/audit", headers: sessionHeaders });
        assert.equal(csvRes.statusCode, 200);
        assert.ok(String(csvRes.headers["content-type"]).includes("text/csv"));

        const annCreateRes = await app.inject({
          method: "POST",
          url: "/admin-api/announcements",
          headers: sessionHeaders,
          payload: { kind: "update", titleEn: "E2E Release", bodyEn: "Verification check for live announcement banner." },
        });
        assert.equal(annCreateRes.statusCode, 200);

        const auditRes = await app.inject({ method: "GET", url: "/admin-api/audit", headers: sessionHeaders });
        assert.equal(auditRes.statusCode, 200);
        assert.ok(auditRes.json().logs.some((l: any) => l.action === "admin.login"));
      } finally {
        await sql`DELETE FROM billing_credit_notes WHERE reason = 'E2E partial credit note'`.catch(() => {});
        await sql`DELETE FROM billing_invoices WHERE merchant_id = ${STAGING_MERCHANT_ID}::uuid AND invoice_number LIKE 'BIB-INV-%'`.catch(() => {});
        await sql`DELETE FROM announcements WHERE title_by_lang->>'en' = 'E2E Release'`.catch(() => {});
        await sql`DELETE FROM billing_usage_events WHERE event_id = 'e2e-meter-evt-001'`.catch(() => {});
        await sql`DELETE FROM email_campaigns WHERE subject = 'E2E Launch Test'`.catch(() => {});
        await sql`DELETE FROM admin_users WHERE email = ${e2eEmail}`.catch(() => {});
      }
    });

    console.log(`\n🎉 ALL ${passed} LIVE DB + API E2E SUITES PASSED!`);
  } finally {
    // Restore original staging merchant fields cleanly
    if (origRow) {
      await sql`
        UPDATE merchants SET
          agent_paused = ${Boolean(origRow.agent_paused)},
          max_auto_order_value_ngn = ${Number(origRow.max_auto_order_value_ngn ?? 50000)},
          auto_dispatch_riders = ${origRow.auto_dispatch_riders !== false},
          auto_restock = ${Boolean(origRow.auto_restock)},
          sms_escalation = ${origRow.sms_escalation !== false},
          cooling_period = ${Boolean(origRow.cooling_period)},
          city_area = ${origRow.city_area ?? null},
          preferred_language = ${origRow.preferred_language || 'english'},
          default_discount_pct = ${Number(origRow.default_discount_pct ?? 0)}
        WHERE id = ${STAGING_MERCHANT_ID}::uuid
      `.catch(() => {});
    }
    process.env.NODE_ENV = prevEnv;
    await app.close();
  }
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error("❌ E2E VERIFICATION FAILED:", err);
    process.exit(1);
  });
