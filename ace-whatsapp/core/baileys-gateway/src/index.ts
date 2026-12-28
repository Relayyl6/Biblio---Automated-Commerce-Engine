// core/baileys-gateway/src/index.ts
//
// Entry point for the baileys-gateway service.
//
// At startup:
//   1. Queries the DB for all vendors with a stored session (session_status != 'logged_out')
//   2. Calls createSession() for each, which reconnects the Baileys WebSocket
//      using the stored Redis auth state — no re-pairing needed
//   3. Starts the Status posting cron
//   4. Starts a small Fastify HTTP server for internal management calls
//     (pairing a new vendor, checking session status, manually triggering a
//      Status post or cron run)
//
// PROCESS MODEL:
// This runs as a single long-lived Node.js process. Each vendor gets one
// Baileys socket (one WebSocket connection) maintained by sessionManager.
// BullMQ workers (for the negotiator) are in the comms-router process —
// this process only routes inbound events to the same BullMQ queue and
// reads from the same Redis/PG.
//
// PORT: 3005 (configurable via BAILEYS_GATEWAY_PORT)

import os from "node:os";
import Fastify from "fastify";
import cors from "@fastify/cors";
import rateLimit from "@fastify/rate-limit";
import P from "pino";
import { sql } from "@ace/shared/clients";
import { timingSafeSecretMatch } from "@ace/shared/auth/otpSecurity.js";
import { createSession, getSession, getAllActiveSessions, pairVendorNumber, getSessionStatus, disconnectVendorSession } from "./sessionManager.js";
import { startStatusCron, runStatusCron, getStatusCandidates, postProductToStatusBySku } from "./statusPoster.js";
import { sendViaBaileys, canSendViaBaileys } from "./outboundAdapter.js";
import type { OutboundMessage } from "@ace/shared/types";

const logger = P({ level: "info" });
const app = Fastify({ logger: true });

const allowedOrigins = (process.env.ALLOWED_ORIGINS ?? "http://localhost:3000,http://localhost:5173").split(",").map(o => o.trim());
  await app.register(cors, {
    origin: (origin, cb) => {
      if (!origin || allowedOrigins.includes(origin) || process.env.NODE_ENV === "development") {
        cb(null, true);
      } else {
        cb(new Error(`Origin ${origin} not allowed`), false);
      }
    },
    credentials: true,
  });

  await app.register(rateLimit, {
    max: 100,
    timeWindow: '1 minute'
  });

  // Authenticate all internal gateway calls (except /health) via INTERNAL_SERVICE_SECRET
  app.addHook("onRequest", async (request, reply) => {
    const path = (request.url || "").split("?")[0];
    if (path === "/health") return;
    const expected = process.env.INTERNAL_SERVICE_SECRET?.trim();
    if (!expected) {
      if (process.env.NODE_ENV === "production") {
        return reply.code(503).send({ error: "INTERNAL_SERVICE_SECRET not configured" });
      }
      return;
    }
    const provided = String(request.headers["x-internal-secret"] || "").trim();
    if (!timingSafeSecretMatch(provided, expected)) {
      return reply.code(401).send({ error: "Unauthorized internal service call" });
    }
  });

  app.setNotFoundHandler((request, reply) => {
    reply.code(404).send({ error: "Not Found", message: `Route ${request.method}:${request.url} does not exist` });
  });

// ─── Health ───────────────────────────────────────────────────────────────────
app.get("/health", async () => ({
  ok: true,
  activeSessions: getAllActiveSessions().length,
  sessions: getAllActiveSessions(),
}));

// ─── Pair a new vendor business line ─────────────────────────────────────────
// Called from the merchant-api / dashboard onboarding flow or CLI.
// Body: { phoneNumber: string, vendorId?: string }
// Returns: { ok: true, code: string, vendorId: string, merchantId: string }
app.post("/pair", async (req, reply) => {
  const { vendorId, merchantId, phoneNumber } = req.body as {
    vendorId?: string;
    merchantId?: string;
    phoneNumber?: string;
  };

  if (!phoneNumber) {
    return reply.code(400).send({ error: "phoneNumber is required (E.164 format, e.g. 2348012345678)" });
  }

  try {
    const res = await pairVendorNumber(phoneNumber, vendorId, merchantId);
    return reply.send({ ok: true, ...res });
  } catch (err) {
    req.log.error({ err, vendorId, merchantId, phoneNumber }, "Pairing failed");
    return reply.code(500).send({ ok: false, error: (err as Error).message });
  }
});

// ─── Get vendor session status ────────────────────────────────────────────────
app.get("/sessions/:vendorId", async (req, reply) => {
  const { vendorId } = req.params as { vendorId: string };
  const status = await getSessionStatus(vendorId);
  return reply.send(status);
});

// ─── Manually reconnect a vendor session ─────────────────────────────────────
app.post("/sessions/:vendorId/connect", async (req, reply) => {
  const { vendorId } = req.params as { vendorId: string };
  try {
    await createSession(vendorId);
    return reply.send({ ok: true, message: `Session creation started for vendor ${vendorId}` });
  } catch (err) {
    return reply.code(500).send({ ok: false, error: (err as Error).message });
  }
});

// ─── Disconnect / Unlink a vendor session ─────────────────────────────────────
app.post("/sessions/:vendorId/disconnect", async (req, reply) => {
  const { vendorId } = req.params as { vendorId: string };
  try {
    await disconnectVendorSession(vendorId);
    return reply.send({ ok: true, message: `WhatsApp unlinked cleanly for vendor ${vendorId}` });
  } catch (err) {
    return reply.code(500).send({ ok: false, error: (err as Error).message });
  }
});

// ─── Manually trigger status cron ────────────────────────────────────────────
// Useful for testing — mirrors the scheduled cron job
app.post("/status/cron", async (_req, reply) => {
  await runStatusCron();
  return reply.send({ ok: true, message: "Status cron run completed" });
});


// ─── Status Candidates & Immediate Post ──────────────────────────────────────
app.get("/status/:vendorId/candidates", async (req, reply) => {
  const { vendorId } = req.params as { vendorId: string };
  const limit = Number((req.query as any)?.limit ?? 5);
  try {
    const candidates = await getStatusCandidates(vendorId, limit);
    return reply.send({ ok: true, candidates });
  } catch (err: any) {
    return reply.code(500).send({ ok: false, error: err.message });
  }
});

app.post("/status/:vendorId/post-now", async (req, reply) => {
  const { vendorId } = req.params as { vendorId: string };
  const { sku } = (req.body as { sku?: string }) ?? {};
  try {
    const res = await postProductToStatusBySku(vendorId, sku);
    if (!res.ok) {
      return reply.code(400).send(res);
    }
    return reply.send(res);
  } catch (err: any) {
    return reply.code(500).send({ ok: false, error: err.message });
  }
});

// ─── Outbound send (called by comms-router across process boundary) ───────────
// Body: OutboundMessage & { merchantId: string }
// Returns: { ok: true } or { ok: false, error: string }
app.post("/send", async (req, reply) => {
  const body = req.body as OutboundMessage & { merchantId: string };
  if (!body.merchantId) {
    return reply.code(400).send({ ok: false, error: "merchantId is required" });
  }
  if (!canSendViaBaileys(body.merchantId)) {
    return reply.code(503).send({ ok: false, error: `No active Baileys session for merchant ${body.merchantId}` });
  }
  try {
    await sendViaBaileys(body, body.merchantId);
    return reply.send({ ok: true });
  } catch (err) {
    req.log.error({ err, merchantId: body.merchantId }, "Baileys send failed via /send");
    return reply.code(500).send({ ok: false, error: (err as Error).message });
  }
});

// ─── Presence update (called by comms-router to show typing indicator) ────────
// Body: { merchantId: string, toJid: string, presence: "composing" | "paused" }
app.post("/presence", async (req, reply) => {
  const { merchantId, toJid, presence } = req.body as { merchantId?: string; toJid?: string; presence?: "composing" | "paused" };
  if (!merchantId || !toJid || !presence) {
    return reply.code(400).send({ ok: false, error: "merchantId, toJid, and presence are required" });
  }
  
  const sock = getSession(merchantId);
  if (!sock) {
    return reply.code(503).send({ ok: false, error: `No active session for merchant ${merchantId}` });
  }
  
  try {
    await sock.sendPresenceUpdate(presence, toJid);
    return reply.send({ ok: true });
  } catch (err) {
    req.log.error({ err, merchantId, toJid }, "Failed to send presence update");
    return reply.code(500).send({ ok: false, error: (err as Error).message });
  }
});

// ─── Startup ─────────────────────────────────────────────────────────────────

async function boot() {
  // Reconcile stale 'connected' rows that have no stored credentials so dashboards never show ghost sessions
  await sql`
    UPDATE vendors
    SET session_status = 'disconnected', updated_at = now()
    WHERE session_status = 'connected' AND auth_creds IS NULL
  `.catch(() => {});
  await sql`
    UPDATE whatsapp_sessions ws
    SET state = 'disconnected', owner_worker_id = NULL, lease_expires_at = NULL, updated_at = now()
    FROM vendors v
    WHERE ws.vendor_id = v.id
      AND ws.state = 'connected'
      AND (v.auth_creds IS NULL OR v.session_status IN ('logged_out', 'disconnected'))
  `.catch(() => {});

  // Load all vendors that should have active sessions
  const vendors = await sql<{ id: string; session_status: string }[]>`
    SELECT id, session_status FROM vendors
    WHERE session_status NOT IN ('logged_out')
    ORDER BY created_at ASC
  `;

  logger.info({ count: vendors.length }, "Bootstrapping Baileys sessions");

  // Stagger session startup to avoid hammering WA servers simultaneously
  for (let i = 0; i < vendors.length; i++) {
    const vendor = vendors[i];
    setTimeout(async () => {
      try {
        await createSession(vendor.id);
        logger.info({ vendorId: vendor.id }, "Session bootstrapped");
      } catch (err) {
        logger.error({ err, vendorId: vendor.id }, "Session bootstrap failed");
      }
    }, i * 2000); // 2 second stagger between sessions
  }

  // Start the Status posting cron
  startStatusCron();

  // Drain queued status-posts jobs produced by marketingTools / inventoryParser
  const { createWorker } = await import("@ace/shared/pgQueue.js");
  const { postProductToStatus } = await import("./statusPoster.js");
  statusPostsWorker = createWorker("status-posts", async (job: any) => {
    const d = job.data || {};
    let merchantId: string | undefined = d.merchantId;
    let vendorId: string | undefined = d.vendorId;

    if (!merchantId && vendorId) {
      const mRows = await sql<{ merchant_id: string }[]>`
        SELECT merchant_id FROM vendors WHERE id = ${vendorId}::uuid LIMIT 1
      `.catch(() => []);
      merchantId = mRows[0]?.merchant_id;
    }

    if (!vendorId && merchantId) {
      const vRows = await sql<{ id: string }[]>`
        SELECT id FROM vendors WHERE merchant_id = ${merchantId}::uuid AND session_status = 'connected' LIMIT 1
      `.catch(() => []);
      vendorId = vRows[0]?.id;
    }

    if (!vendorId) {
      logger.warn({ merchantId, jobId: job.id }, "[status-posts] No connected vendor session found — skipping");
      return;
    }
    const sock = getSession(vendorId);
    if (!sock) {
      throw new Error(`Baileys socket not ready for vendor ${vendorId}`);
    }

    let imageUrl: string | undefined = d.imageUrl || d.image_url;
    let productName: string = String(d.caption || d.productName || d.title || "Featured Item");
    let price: number | null = typeof d.price === "number" ? d.price : (Number(d.price) || null);
    let businessPhone: string | undefined = d.businessPhone || undefined;

    if ((!imageUrl || !merchantId) && d.sku) {
      const pRows = merchantId
        ? await sql<{ name: string; price: number | null; image_url: string | null; merchant_id: string; business_line_number: string | null }[]>`
            SELECT p.name, p.price, p.image_url, p.merchant_id, v.business_line_number
            FROM products p
            LEFT JOIN vendors v ON v.id = ${vendorId}::uuid
            WHERE p.sku = ${String(d.sku)} AND p.merchant_id = ${merchantId}::uuid
            LIMIT 1
          `.catch(() => [])
        : await sql<{ name: string; price: number | null; image_url: string | null; merchant_id: string; business_line_number: string | null }[]>`
            SELECT p.name, p.price, p.image_url, p.merchant_id, v.business_line_number
            FROM products p
            JOIN vendors v ON v.merchant_id = p.merchant_id
            WHERE v.id = ${vendorId}::uuid AND p.sku = ${String(d.sku)}
            LIMIT 1
          `.catch(() => []);
      if (pRows[0]) {
        imageUrl = imageUrl || pRows[0].image_url || undefined;
        merchantId = merchantId || pRows[0].merchant_id;
        if (!d.caption && !d.productName && !d.title && pRows[0].name) {
          productName = pRows[0].name;
        }
        if (price === null && pRows[0].price !== null) {
          price = Number(pRows[0].price);
        }
        if (!businessPhone && pRows[0].business_line_number) {
          businessPhone = pRows[0].business_line_number;
        }
      }
    }

    if (!imageUrl) {
      logger.warn({ jobId: job.id, merchantId, vendorId, sku: d.sku }, "[status-posts] Missing imageUrl — skipping");
      return;
    }
    await postProductToStatus(
      sock,
      {
        sku: String(d.sku || `POST-${job.id}`),
        product_name: productName,
        price,
        image_url: String(imageUrl),
        business_phone: businessPhone,
      },
      vendorId
    );
  });
  statusPostsWorker.on("error", (err) => logger.warn({ err: err.message }, "[status-posts] Worker notice"));

  // Start the management HTTP server
  const port = Number(process.env.BAILEYS_GATEWAY_PORT ?? 3005);
  await app.listen({ port, host: "0.0.0.0" });
  logger.info({ port }, "baileys-gateway listening");
}

const WORKER_ID = `${os.hostname()}-${process.pid}`;
let statusPostsWorker: { close(): Promise<void>; on(event: string, listener: (...args: any[]) => void): unknown } | null = null;
let shuttingDown = false;

async function shutdown(signal: string) {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info({ signal, workerId: WORKER_ID }, "[baileys-gateway] Graceful shutdown started");
  try {
    if (statusPostsWorker) {
      await statusPostsWorker.close();
    }
  } catch (err) {
    logger.warn({ err }, "[baileys-gateway] Error closing statusPostsWorker");
  }
  await sql`
    UPDATE whatsapp_sessions
    SET state = 'disconnected',
        owner_worker_id = NULL,
        lease_expires_at = NULL,
        updated_at = NOW()
    WHERE state = 'connected'
      AND owner_worker_id = ${WORKER_ID}
  `.catch((err) => {
    logger.warn({ err }, "[baileys-gateway] Error marking sessions disconnected on shutdown");
  });
  await app.close().catch(() => {});
  process.exit(0);
}

process.on("SIGTERM", () => void shutdown("SIGTERM"));
process.on("SIGINT", () => void shutdown("SIGINT"));

// Guard against transient Baileys internal socket/retry rejections (e.g. Boom 400 bad-request
// emitted from sendPeerDataOperationMessage / sendRetryRequest right after pairing) so one
// session's retry blip can never crash the entire gateway process.
process.on("unhandledRejection", (reason: any) => {
  const msg = reason?.message || String(reason);
  const stack = reason?.stack || "";
  logger.error({ err: msg, stack: stack.slice(0, 800), isBoom: Boolean(reason?.isBoom) }, "[baileys-gateway] Caught unhandled rejection (kept gateway alive)");
});

boot().catch((err) => {
  logger.error({ err }, "baileys-gateway failed to boot");
  process.exit(1);
});
