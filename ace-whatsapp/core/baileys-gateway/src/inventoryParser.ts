// core/baileys-gateway/src/inventoryParser.ts
//
// WHAT THIS FILE DOES:
// When the vendor sends a photo + caption to their own business line,
// this pipeline fires:
//
//   1. Download the image from the Baileys socket (Buffer)
//   2. Upload it to persistent storage (S3 or Cloudinary) before the
//      WhatsApp media URL expires
//   3. Send the image + caption to Claude Vision for structured extraction
//   4. Upsert the parsed product into the `products` table
//   5. Optionally post the product to WhatsApp Status immediately
//   6. Send a human-readable confirmation back to the vendor
//
// FAILURE MODES:
// - Image download fails: vendor gets a friendly retry message
// - Claude returns no JSON: vendor gets a specific error asking them to
//   include price in the caption
// - Storage upload fails: we still upsert the product but with null image_url
//
// THE CLAUDE PROMPT DESIGN:
// The prompt is engineered for Nigerian informal commerce. Key decisions:
// - "8k", "8,000", "₦8000" should all parse to 8000
// - Descriptions should help CUSTOMERS decide, not just label the product
// - Out-of-stock and made-to-order are explicitly supported availability states
// - Confidence: if price is ambiguous, set to null rather than guess wrong

import Groq from "groq-sdk";
import type { WAMessage, WASocket } from "@whiskeysockets/baileys";
import P from "pino";
import { createQueue } from "@ace/shared/pgQueue.js";
import { v2 as cloudinary } from "cloudinary";
import { sql, redis } from "@ace/shared/clients";
import { dataIntelligence } from "@ace/shared/data-intelligence/engine";
import type { VendorConfig } from "./sessionManager.js";
import { postProductToStatus } from "./statusPoster.js";
import { markAiSentMessage } from "./outboundAdapter.js";
import { downloadBuffer, transcribeBuffer, unwrapWAMessage, isValidImageBuffer } from "./mediaProcessor.js";
import { meterGroqChatCompletion } from "../../../../shared/ai-sdk/metering.js";

// ─── Cloudinary config ────────────────────────────────────────────────────────
// Configured once at module load. If any credential is absent, uploadImage()
// will log a warning and return null — the product is still saved without an
// image URL so the pipeline never hard-crashes due to missing CDN credentials.

let cloudinaryConfigured = false;
function ensureCloudinaryConfigured(): boolean {
  if (cloudinaryConfigured) return true;
  const { CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, CLOUDINARY_API_SECRET } =
    process.env;
  if (!CLOUDINARY_CLOUD_NAME || !CLOUDINARY_API_KEY || !CLOUDINARY_API_SECRET) {
    return false;
  }
  cloudinary.config({
    cloud_name: CLOUDINARY_CLOUD_NAME,
    api_key: CLOUDINARY_API_KEY,
    api_secret: CLOUDINARY_API_SECRET,
    secure: true,
  });
  cloudinaryConfigured = true;
  return true;
}



const logger = P({ level: "info" });
let groqClient: Groq | null = null;
function getGroq(): Groq {
  if (!groqClient) {
    groqClient = new Groq({ apiKey: process.env.GROQ_API_KEY || process.env.ANTHROPIC_API_KEY || "" });
  }
  return groqClient;
}

// ─── Parsed output shape from Claude ─────────────────────────────────────────

interface ParsedProduct {
  product_name: string;
  price: number | null;   // null if price not found in caption/image
  stock: number | null;   // null if stock not mentioned
  description: string;
  availability: "in_stock" | "out_of_stock" | "made_to_order";
  currency: string;
}

// ─── Post instruction ─────────────────────────────────────────────────────────
// Parsed from the vendor's message after the word "post".
//
// Vendor can append to ANY product message:
//   "post this now"           → post to Status immediately
//   "post in 30 minutes"      → schedule Status post in 30 min
//   "post in 2 hours"         → schedule Status post in 2 hours
//   "post to 09023287443"     → DM the product directly to that WhatsApp number
//   (no "post" keyword)       → honour vendor.auto_status_enabled setting

type PostInstruction =
  | { type: "now" }
  | { type: "delayed"; delayMs: number; label: string }
  | { type: "direct"; targetPhone: string }
  | { type: "none" };

/**
 * Extracts a PostInstruction from the raw caption/text.
 * Strips the "post ..." suffix and returns the cleaned content + instruction.
 */
function parsePostInstruction(raw: string): { content: string; instruction: PostInstruction } {
  // Match: "post this now", "post now", "post it now"
  const nowMatch = raw.match(/\bpost(?:\s+(?:this|it))?\s+now\b/i);
  if (nowMatch) {
    return {
      content: raw.replace(nowMatch[0], "").trim(),
      instruction: { type: "now" },
    };
  }

  // Match: "post in 30 minutes", "post in 2 hours", "post in 1 hour"
  const delayMatch = raw.match(/\bpost(?:\s+(?:this|it))?\s+in\s+(\d+)\s*(minutes?|hours?|mins?|hrs?)\b/i);
  if (delayMatch) {
    const amount = parseInt(delayMatch[1], 10);
    const unit = delayMatch[2].toLowerCase();
    const isHours = unit.startsWith("h");
    const delayMs = amount * (isHours ? 3600_000 : 60_000);
    const label = `${amount} ${isHours ? "hour" : "minute"}${amount !== 1 ? "s" : ""}`;
    return {
      content: raw.replace(delayMatch[0], "").trim(),
      instruction: { type: "delayed", delayMs, label },
    };
  }

  // Match: "post to 09023287443" or "post to +2349023287443"
  const directMatch = raw.match(/\bpost(?:\s+(?:this|it))?\s+to\s+([+\d][\d\s]{7,14})\b/i);
  if (directMatch) {
    let targetPhone = directMatch[1].replace(/[^\d]/g, "");
    if (targetPhone.startsWith("0") && targetPhone.length === 11) {
      targetPhone = `234${targetPhone.slice(1)}`;
    }
    return {
      content: raw.replace(directMatch[0], "").trim(),
      instruction: { type: "direct", targetPhone },
    };
  }

  return { content: raw, instruction: { type: "none" } };
}

interface InflightItem {
  id: string;
  text: string;
  imageBuffer: Buffer | null;
  audioTranscript: string | null;
  hadAudio?: boolean;
}

interface InflightVendorBuffer {
  items: InflightItem[];
  timer: NodeJS.Timeout | null;
  senderJid: string;
}

const vendorBuffers = new Map<string, InflightVendorBuffer>();
const VENDOR_DEBOUNCE_MS = 10_000; // 10-second sliding debounce window

/**
 * Returns true if this vendor has an in-flight debounce buffer collecting
 * multi-part inventory submission messages (e.g. photo sent first, caption sent second).
 */
export function isVendorBuffering(vendorId: string): boolean {
  const inflight = vendorBuffers.get(vendorId);
  return !!(inflight && inflight.items.length > 0);
}

// ─── Main pipeline with 10-second Sliding Debounce ───────────────────────────

export async function parseVendorSubmission(
  msg: WAMessage,
  vendor: VendorConfig,
  sock: WASocket
): Promise<void> {
  const msgContent = unwrapWAMessage(msg.message);
  const senderJid = msg.key.remoteJid || (vendor.business_line_number ? `${vendor.business_line_number}@s.whatsapp.net` : "");

  // ── Detect submission type ────────────────────────────────────────────────
  const hasImage = !!msgContent?.imageMessage;
  const hasAudio = !!msgContent?.audioMessage;
  const rawText =
    msgContent?.conversation ||
    msgContent?.extendedTextMessage?.text ||
    msgContent?.imageMessage?.caption ||
    "";

  // Standalone status command
  if (!hasImage && !hasAudio && /^status\s+(on|off)$/i.test(rawText.trim())) {
    await handleTextOnlySubmission(msg, senderJid, sock, vendor);
    return;
  }

  // ── Acquire media immediately before buffering ───────────────────────────
  let imageBuffer: Buffer | null = null;
  let audioTranscript: string | null = null;

  if (hasImage) {
    try {
      imageBuffer = await downloadBuffer(msg, sock, 15_000);
      if (!imageBuffer || !isValidImageBuffer(imageBuffer)) {
        throw new Error("Image buffer empty, corrupt, or unsupported format");
      }
    } catch (err) {
      logger.error({ err, vendorId: vendor.id }, "Failed to download or validate vendor image");
      if (senderJid) {
        const errMsg = await sock.sendMessage(senderJid, {
          text: "❌ Couldn't process your photo (download failed or corrupt format). Please try sending it again.",
        });
        markAiSentMessage(errMsg?.key?.id);
      }
      return;
    }
  }

  if (hasAudio) {
    try {
      const audioBuffer = await downloadBuffer(msg, sock, 15_000);
      if (audioBuffer) {
        const mimetype = msgContent?.audioMessage?.mimetype;
        audioTranscript = await transcribeBuffer(audioBuffer, mimetype, vendor.id);
      }
    } catch (err) {
      logger.warn({ err, vendorId: vendor.id }, "Audio transcription failed — proceeding without it");
    }
  }

  // ── Enqueue into Vendor Debounce Buffer ────────────────────────────────────
  let inflight = vendorBuffers.get(vendor.id);
  if (!inflight) {
    inflight = {
      items: [],
      timer: null,
      senderJid,
    };
    vendorBuffers.set(vendor.id, inflight);
  }

  inflight.items.push({
    id: msg.key.id || String(Date.now()),
    text: rawText.trim(),
    imageBuffer,
    audioTranscript,
    hadAudio: hasAudio,
  });

  // Reset 10-second sliding debounce timer
  if (inflight.timer) {
    clearTimeout(inflight.timer);
  }

  logger.info(
    { vendorId: vendor.id, bufferedCount: inflight.items.length, debounceMs: VENDOR_DEBOUNCE_MS },
    "Vendor message buffered in 10s debounce window"
  );

  inflight.timer = setTimeout(() => {
    void flushVendorBuffer(vendor, sock).catch((err) => {
      logger.error({ err, vendorId: vendor.id }, "Vendor debounce flush failed");
    });
  }, VENDOR_DEBOUNCE_MS);
}

/**
 * Flushes and processes all buffered messages for a vendor into a single inventory entry.
 */
export async function flushVendorBuffer(
  vendor: VendorConfig,
  sock: WASocket
): Promise<void> {
  const inflight = vendorBuffers.get(vendor.id);
  if (!inflight || inflight.items.length === 0) {
    if (inflight?.timer) clearTimeout(inflight.timer);
    vendorBuffers.delete(vendor.id);
    return;
  }

  if (inflight.timer) clearTimeout(inflight.timer);
  vendorBuffers.delete(vendor.id);

  await processGroupedVendorSubmission(inflight.items, inflight.senderJid, vendor, sock);
}

/**
 * Parses and saves the consolidated inventory item.
 */
async function processGroupedVendorSubmission(
  items: InflightItem[],
  senderJid: string,
  vendor: VendorConfig,
  sock: WASocket
): Promise<void> {
  // Combine all texts and captions
  const combinedTexts = items
    .map(i => i.text)
    .filter(Boolean)
    .join("\n");

  // Combine audio transcripts
  const combinedTranscripts = items
    .map(i => i.audioTranscript)
    .filter(Boolean)
    .join("\n");

  // First non-null image buffer
  const imageBuffer = items.find(i => i.imageBuffer)?.imageBuffer || null;
  const primaryMessageId = items[0]?.id || String(Date.now());

  const fullRaw = [
    combinedTranscripts ? `Voice note: ${combinedTranscripts}` : "",
    combinedTexts,
  ].filter(Boolean).join("\n");

  if (!imageBuffer && !fullRaw.trim()) {
    if (senderJid && items.some(i => i.hadAudio)) {
      const errMsg = await sock.sendMessage(senderJid, {
        text: "❌ Couldn't transcribe your voice note. Please send a text message with the product name and price, or try again.",
      });
      markAiSentMessage(errMsg?.key?.id);
    }
    return;
  }

  // Parse post instruction from combined text
  const { content: cleanContent, instruction } = parsePostInstruction(fullRaw);

  // ── Groq extraction with full consolidated context ────────────────────────
  let parsed: ParsedProduct;
  try {
    parsed = await parseWithGroq(imageBuffer, cleanContent, vendor.id);
  } catch (err) {
    logger.error({ err, vendorId: vendor.id, cleanContent }, "Groq parse failed on grouped submission");
    if (senderJid) {
      const errMsg = await sock.sendMessage(senderJid, {
        text:
          "❌ Couldn't extract product details from your submission.\n\n" +
          "Please include the price, for example:\n" +
          '"Ankara fabric – ₦8,000" or "Gown – 15k"',
      });
      markAiSentMessage(errMsg?.key?.id);
    }
    return;
  }

  // ── Upload image ──────────────────────────────────────────────────────────
  const imageUrl = imageBuffer
    ? await uploadImage(imageBuffer, vendor.id, primaryMessageId)
    : null;

  // ── Upsert into products ──────────────────────────────────────────────────
  const sku = generateSku(vendor.id, parsed.product_name);

  // ── Generate CLIP Embedding for Visual Search ───────────────────────────────
  let embeddingStr = "[]";
  try {
    const { generateEmbedding } = await import("@ace/shared/data-intelligence/embeddings");
    let inputForEmbedding = parsed.product_name + " " + parsed.description;
    if (imageBuffer) {
      inputForEmbedding = `data:image/jpeg;base64,${imageBuffer.toString("base64")}`;
    }
    const vector = await generateEmbedding(inputForEmbedding);
    embeddingStr = `[${vector.join(",")}]`;
    logger.info({ sku, vendorId: vendor.id }, "Successfully generated 512-dim embedding for product");
  } catch (err) {
    logger.error({ err, sku }, "Failed to generate CLIP embedding");
  }

  // ── Database Upsert ─────────────────────────────────────────────────────────
  await sql`
    INSERT INTO products (
      sku, merchant_id, name, price, description,
      image_url, stock, currency, active, source,
      image_embedding,
      last_posted_at, updated_at
    ) VALUES (
      ${sku},
      ${vendor.merchant_id},
      ${parsed.product_name},
      ${parsed.price ?? 0},
      ${parsed.description},
      ${imageUrl},
      ${parsed.stock ?? 1},
      ${parsed.currency},
      true,
      'vendor_push',
      ${embeddingStr},
      NULL,
      now()
    )
    ON CONFLICT (sku, merchant_id) DO UPDATE SET
      name          = EXCLUDED.name,
      price         = EXCLUDED.price,
      description   = EXCLUDED.description,
      image_url     = COALESCE(EXCLUDED.image_url, products.image_url),
      image_embedding = EXCLUDED.image_embedding,
      active        = true,
      source        = 'vendor_push',
      updated_at    = now()
  `;

  logger.info(
    { sku, vendorId: vendor.id, productName: parsed.product_name, price: parsed.price },
    "Grouped product upserted from vendor push"
  );

  // Telemetry: Record product intelligence event
  dataIntelligence.logInventoryIngestion({
    merchantId: vendor.merchant_id,
    vendorId: vendor.id,
    sku,
    productName: parsed.product_name,
    price: parsed.price,
    stock: parsed.stock ?? 1,
    source: combinedTranscripts ? "whatsapp_voice" : "whatsapp_image",
  }).catch(err => logger.error({ err }, "[InventoryParser] Non-critical status notification failed"));

  // ── Handle post instruction ───────────────────────────────────────────────
  const statusNote = await scheduleOrSendPost(
    instruction,
    sock,
    { sku, ...parsed, image_url: imageUrl, imageBuffer, business_phone: vendor.business_line_number },
    vendor
  );

  // ── Confirmation to vendor ────────────────────────────────────────────────
  const priceDisplay = parsed.price
    ? `₦${parsed.price.toLocaleString("en-NG")}`
    : "⚠️ No price found — please set it in your dashboard";

  const confirmationLines = [
    `✅ *${parsed.product_name}* added to your shop inventory`,
    `💰 Price: ${priceDisplay}`,
    `📦 Availability: ${parsed.availability.replace(/_/g, " ")}`,
    statusNote,
  ].filter(Boolean);

  if (senderJid) {
    const confirmMsg = await sock.sendMessage(senderJid, {
      text: confirmationLines.join("\n"),
    });
    markAiSentMessage(confirmMsg?.key?.id);
  }
}

// ─── Post routing based on instruction ───────────────────────────────────────

async function scheduleOrSendPost(
  instruction: PostInstruction,
  sock: WASocket,
  product: { sku: string; product_name: string; price: number | null; image_url: string | null; imageBuffer?: Buffer | null; business_phone?: string | null },
  vendor: VendorConfig
): Promise<string> {
  switch (instruction.type) {
    case "now":
      try {
        await postProductToStatus(sock, product, vendor.id);
        return "📢 Posted to your Status now ✅";
      } catch (err) {
        logger.error({ err, vendorId: vendor.id, sku: product.sku }, "Immediate Status post failed");
        return "⚠️ Saved to inventory, but Status post failed — try again from the dashboard.";
      }

    case "delayed": {
      const { delayMs, label } = instruction;
      // Production-grade: push a delayed BullMQ job instead of setTimeout.
      // This survives process restarts and guarantees the post fires even if
      // the pod crashes between now and the scheduled time.
      const statusPostQueue = createQueue("status-posts");
      await statusPostQueue.add(
        "delayed-status-post",
        {
          vendorId: vendor.id,
          merchantId: vendor.merchant_id,
          sku: product.sku,
          imageUrl: product.image_url,
        },
        {
          delay: delayMs,
          attempts: 3,
          backoff: { type: "exponential", delay: 2000 },
          removeOnComplete: true,
          removeOnFail: false, // keep failed jobs for inspection
        }
      );
      return `⏰ Scheduled to post to your Status in ${label}`;
    }

    case "direct": {
      // DM the product directly to the specified WhatsApp number
      const { targetPhone } = instruction;
      const targetJid = `${targetPhone}@s.whatsapp.net`;
      const caption = buildStatusCaption(
        { product_name: product.product_name, price: product.price },
        vendor.business_line_number ?? "",
        product.sku
      );
      try {
        if (product.image_url) {
          const sentMsg = await sock.sendMessage(targetJid, { image: { url: product.image_url }, caption });
          markAiSentMessage(sentMsg?.key?.id);
        } else {
          const sentMsg = await sock.sendMessage(targetJid, { text: `${product.product_name}\n${caption}` });
          markAiSentMessage(sentMsg?.key?.id);
        }
        return `📤 Sent directly to ${targetPhone} ✅`;
      } catch (err) {
        logger.error({ err, vendorId: vendor.id, targetPhone }, "Direct DM post failed");
        return `❌ Failed to send to ${targetPhone} — check the number and try again`;
      }
    }

    case "none":
    default:
      // Fall back to the vendor's auto_status_enabled setting
      if (vendor.auto_status_enabled) {
        if (!vendor.approve_before_post) {
          try {
            await postProductToStatus(sock, product, vendor.id);
            return "📢 Posted to your Status ✅";
          } catch (err) {
            logger.error({ err, vendorId: vendor.id, sku: product.sku }, "Auto Status post failed");
            return "⚠️ Saved to inventory, but auto-Status post failed — try again from the dashboard.";
          }
        } else {
          await sql`
            INSERT INTO status_post_queue (vendor_id, sku, image_url, caption, queued_at)
            VALUES (
              ${vendor.id},
              ${product.sku},
              ${product.image_url},
              ${buildStatusCaption(
                { product_name: product.product_name, price: product.price },
                vendor.business_line_number ?? "",
                product.sku
              )},
              now()
            )
          `;
          return "📋 Queued for your approval in the dashboard";
        }
      }
      return "";
  }
}

// ─── Groq Extraction ─────────────────────────────────────────────────────────

/**
 * Robustly extract a JSON object from a model response that may be:
 *   - Pure JSON: {"product_name": ...}
 *   - Markdown-fenced: ```json\n{...}\n```
 *   - JSON embedded in prose: "Here is the result: {...} Done."
 */
function extractJson(raw: string): Record<string, unknown> {
  // 1. Try direct parse first
  try { return JSON.parse(raw); } catch { /* fall through */ }

  // 2. Strip markdown code fences
  const fenceMatch = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenceMatch) {
    try { return JSON.parse(fenceMatch[1].trim()); } catch { /* fall through */ }
  }

  // 3. Extract first {...} block
  const braceMatch = raw.match(/\{[\s\S]*\}/);
  if (braceMatch) {
    try { return JSON.parse(braceMatch[0]); } catch { /* fall through */ }
  }

  throw new Error(`Cannot extract JSON from model response: ${raw.slice(0, 200)}`);
}

/**
 * Fallback price extractor from raw text — handles "320k", "320K", "₦320,000", "320000", "1.5m"
 * Used when the model returns null price but there's clearly a price in the caption.
 */
function extractPriceFromText(text: string): number | null {
  // e.g. "1.5m", "1.5M" → 1_500_000
  const millionMatch = text.match(/(\d+(?:\.\d+)?)\s*m\b/i);
  if (millionMatch) return Math.round(parseFloat(millionMatch[1]) * 1_000_000);

  // e.g. "320k", "8K", "15k"
  const kMatch = text.match(/(\d+(?:\.\d+)?)\s*k\b/i);
  if (kMatch) return Math.round(parseFloat(kMatch[1]) * 1_000);

  // e.g. "₦8,500" or "8,500" or "8500"
  const nairaMatch = text.match(/[₦#]?\s*(\d{1,3}(?:[,_]\d{3})+|\d{4,})/);
  if (nairaMatch) return parseInt(nairaMatch[1].replace(/[,_]/g, ""), 10);

  return null;
}

async function parseWithGroq(
  imageBuffer: Buffer | null,
  textContext: string,
  merchantId?: string,
): Promise<ParsedProduct> {
  const client = getGroq();
  const messages: Groq.Chat.ChatCompletionMessageParam[] = [];

  let rawContent: string;

  if (imageBuffer) {
    const imageBase64 = imageBuffer.toString("base64");
    messages.push({
      role: "user",
      content: [
        { type: "text", text: GROQ_PARSE_PROMPT(textContext) },
        {
          type: "image_url",
          image_url: {
            url: `data:image/jpeg;base64,${imageBase64}`,
          },
        },
      ],
    });

    // NOTE: llama-3.2-11b-vision-preview does NOT support response_format JSON mode.
    // We ask for JSON in the prompt and parse robustly instead.
    try {
      const response = await meterGroqChatCompletion(
        { merchantId: merchantId || "", feature: "inventory_parser_vision" },
        () => client.chat.completions.create({
          model: "llama-3.2-11b-vision-preview",
          max_tokens: 512,
          temperature: 0.1,
          messages,
        }),
      );
      rawContent = response.choices[0]?.message?.content ?? "{}";
    } catch (err: any) {
      if (err?.error?.error?.code === "model_decommissioned" || err?.status === 400 || err?.status === 404) {
        if (!textContext.trim()) {
          throw new Error("Vision analysis is unavailable and no caption was provided with the photo. Please include a description with price.");
        }
        // Groq took their vision models offline. Fallback to text-only extraction using the caption text.
        const textResponse = await meterGroqChatCompletion(
          { merchantId: merchantId || "", feature: "inventory_parser_text_fallback" },
          () => client.chat.completions.create({
            model: process.env.GROQ_MODEL || "llama-3.3-70b-versatile",
            max_tokens: 512,
            temperature: 0.1,
            response_format: { type: "json_object" },
            messages: [{ role: "user", content: GROQ_PARSE_PROMPT(textContext) }],
          }),
        );
        rawContent = textResponse.choices[0]?.message?.content ?? "{}";
      } else {
        throw err;
      }
    }
  } else {
    // Text-only path — text models DO support JSON mode
    messages.push({
      role: "user",
      content: GROQ_PARSE_PROMPT(textContext),
    });

    const response = await meterGroqChatCompletion(
      { merchantId: merchantId || "", feature: "inventory_parser_text" },
      () => client.chat.completions.create({
        model: process.env.GROQ_MODEL || "llama-3.3-70b-versatile",
        max_tokens: 512,
        temperature: 0.1,
        response_format: { type: "json_object" },
        messages,
      }),
    );
    rawContent = response.choices[0]?.message?.content ?? "{}";
  }

  const parsed = extractJson(rawContent) as Partial<ParsedProduct>;

  if (!parsed.product_name || typeof parsed.product_name !== "string") {
    throw new Error("Groq returned no product_name");
  }

  // If the model missed the price, try to extract it ourselves from the caption
  let price: number | null = typeof parsed.price === "number" ? Math.round(parsed.price) : null;
  if (price === null && textContext) {
    price = extractPriceFromText(textContext);
  }

  return {
    product_name: parsed.product_name.trim(),
    price,
    stock: (parsed.stock as number | null) ?? null,
    description: (parsed.description as string) ?? "",
    availability: (parsed.availability as ParsedProduct["availability"]) ?? "in_stock",
    currency: (parsed.currency as string) ?? "NGN",
  };
}

const GROQ_PARSE_PROMPT = (context: string) => `
You are a product cataloguing assistant for Nigerian informal commerce merchants.

The vendor submitted this product (text/caption/voice transcript):
"${context}"

Analyse the image (if provided) and the text carefully. Return ONLY valid JSON with this exact structure, nothing else:

{
  "product_name": "string — concise, searchable product name (e.g. 'Red Ankara Fabric', 'Straight-leg Jeans', 'Peak Milk 400g')",
  "price": number_or_null — price in Nigerian Naira as a plain integer. Extract from caption or visible price tags. Set null if not found.,
  "stock": number_or_null — available stock quantity as a plain integer. Extract from caption if explicitly stated (e.g., '5 pieces left' -> 5, '3 available' -> 3). Set null if not found.,
  "description": "string — 1-2 sentences that help a WhatsApp customer decide to buy. Mention visible details: fabric type, colours, sizes, occasion, quality signals.",
  "availability": "in_stock" | "out_of_stock" | "made_to_order",
  "currency": "NGN"
}

Price extraction rules:
- "₦8,000" → 8000
- "8k" or "8K" → 8000
- "15k" → 15000
- "1.5m" or "1.5M" → 1500000
- "8,500" → 8500
- "8500" → 8500
- If no price visible anywhere, set null

Keep product_name short and searchable — customers will search for it.
Description must be customer-facing, not just a label.
`.trim();

// ─── Status caption builder ───────────────────────────────────────────────────

export function buildStatusCaption(
  product: Pick<ParsedProduct, "product_name" | "price">,
  businessPhone: string,
  sku: string
): string {
  const priceStr = product.price
    ? `₦${product.price.toLocaleString("en-NG")}`
    : "DM for price";

  // Normalise phone: strip non-digits and convert Nigerian 0... (11 digits) to 234... so wa.me accepts it
  let normalised = businessPhone.replace(/\D/g, "");
  if (normalised.startsWith("0") && normalised.length === 11) {
    normalised = `234${normalised.slice(1)}`;
  }

  // Pre-filled message customers tap-to-send — includes SKU so the vendor
  // immediately knows which product is being referenced
  const prefill = encodeURIComponent(
    `Hi! I'd like to order ${product.product_name} (ref: ${sku}) — ${priceStr} 🛍️`
  );
  const deepLink = `https://wa.me/${normalised}?text=${prefill}`;

  return (
    `*${product.product_name}*\n` +
    `${priceStr}\n\n` +
    `📦 Tap to order:\n${deepLink}`
  );
}


// ─── Image Storage ────────────────────────────────────────────────────────────
// Uploads the image buffer to Cloudinary and returns a publicly-accessible CDN
// URL that can be stored in products.image_url and used in Status posts.
//
// GRACEFUL DEGRADATION:
// If credentials are missing or the upload fails, returns null so the product
// is still upserted without an image rather than crashing the pipeline.
// The vendor receives a confirmation that still shows the product was saved
// (the confirmation builder notes when no image_url is present).

async function uploadImage(
  buffer: Buffer,
  vendorId: string,
  messageId: string
): Promise<string | null> {
  if (!buffer || buffer.length === 0 || !isValidImageBuffer(buffer)) {
    logger.warn({ vendorId, messageId }, "Invalid or corrupt image buffer provided for Cloudinary upload");
    return null;
  }

  if (!ensureCloudinaryConfigured()) {
    logger.warn(
      { vendorId },
      "Cloudinary credentials not configured — skipping image upload. " +
        "Set CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, CLOUDINARY_API_SECRET."
    );
    return null;
  }

  return new Promise<string | null>((resolve) => {
    let settled = false;
    const safeResolve = (url: string | null) => {
      if (!settled) {
        settled = true;
        resolve(url);
      }
    };

    const uploadStream = cloudinary.uploader.upload_stream(
      {
        folder: `ace/vendors/${vendorId}`,
        public_id: messageId,
        resource_type: "image",
        // Auto-format + quality for WhatsApp delivery
        transformation: [{ quality: "auto", fetch_format: "auto" }],
      },
      (error, result) => {
        if (error || !result) {
          logger.error(
            { error, vendorId, messageId },
            "Cloudinary upload failed — product saved without image"
          );
          safeResolve(null);
        } else {
          logger.info(
            { vendorId, messageId, url: result.secure_url },
            "Image uploaded to Cloudinary"
          );
          safeResolve(result.secure_url);
        }
      }
    );

    uploadStream.on("error", (streamErr) => {
      logger.error({ streamErr, vendorId, messageId }, "Cloudinary upload stream emitted error");
      safeResolve(null);
    });

    try {
      uploadStream.end(buffer);
    } catch (writeErr) {
      logger.error({ writeErr, vendorId, messageId }, "Exception writing to Cloudinary upload stream");
      safeResolve(null);
    }
  });
}



// ─── SKU generation ───────────────────────────────────────────────────────────

function generateSku(vendorId: string, productName: string): string {
  // Deterministic: same vendor + same product name → same SKU
  // This ensures re-sending the same photo updates the existing row (ON CONFLICT)
  const slug = productName
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, "")
    .trim()
    .replace(/\s+/g, "-")
    .slice(0, 30);
  return `vp-${vendorId.slice(0, 8)}-${slug}`;
}

// ─── Text-only handler ────────────────────────────────────────────────────────

async function handleTextOnlySubmission(
  msg: WAMessage,
  senderJid: string,
  sock: WASocket,
  vendor: VendorConfig
): Promise<void> {
  const inner = unwrapWAMessage(msg.message);
  const text =
    inner?.conversation ||
    inner?.extendedTextMessage?.text ||
    "";

  // Simple command: "status on" / "status off"
  if (/^status\s+(on|off)$/i.test(text.trim())) {
    const enable = /on/i.test(text);
    try {
      await sql`
        UPDATE vendors
        SET auto_status_enabled = ${enable}, updated_at = now()
        WHERE id = ${vendor.id}::uuid
      `;
      vendor.auto_status_enabled = enable;
      const sentMsg = await sock.sendMessage(senderJid, {
        text: `Auto-Status posting ${enable ? "enabled ✅" : "disabled ⏸️"} and saved to your store settings.`,
      });
      markAiSentMessage(sentMsg?.key?.id);
    } catch (err) {
      logger.error({ err, vendorId: vendor.id, enable }, "[InventoryParser] Failed to persist auto_status_enabled");
      const sentMsg = await sock.sendMessage(senderJid, {
        text: `⚠️ Couldn't save your Auto-Status preference right now. Please try again or update it in your dashboard.`,
      });
      markAiSentMessage(sentMsg?.key?.id);
    }
    return;
  }

  // Default: show help
  const helpMsg = await sock.sendMessage(senderJid, {
    text:
      "📦 *Adding a product:*\n" +
      "Send a photo OR voice note with the name and price.\n\n" +
      "*Examples:*\n" +
      "• _Red Ankara Fabric – ₦8,000_\n" +
      "• _White sneakers size 40-45, 15k_\n" +
      "• Voice note describing any product\n\n" +
      "*📢 Posting options* (add to end of caption):\n" +
      "• _...post this now_ → post to Status immediately\n" +
      "• _...post in 30 minutes_ → schedule Status post\n" +
      "• _...post in 2 hours_ → schedule Status post\n" +
      "• _...post to 09023287443_ → DM directly to that number\n\n" +
      "Without a post instruction, auto-Status uses your dashboard settings.",
  });
  markAiSentMessage(helpMsg?.key?.id);
}
