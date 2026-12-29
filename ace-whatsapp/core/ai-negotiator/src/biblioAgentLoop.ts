import { generateText, isStepCount, jsonSchema, tool as aiTool, type LanguageModel } from "ai";
import { sql, redis } from "@ace/shared/clients";
import { loadNegotiatorEnv } from "@ace/shared/env.js";
import type { ConversationTurn } from "@ace/shared/types";
import { sendCustomerMessage } from "../../comms-router/src/outbound.js";
import { logger } from "@ace/shared/logger.js";
import { routerTools, subAgentToolsets, subAgentPrompts } from "./routerConfig.js";
import { toolHandlers } from "./toolHandlers.js";
import { recordTokenUsage } from "@ace/shared/tokenLedger.js";
import { dataIntelligence } from "@ace/shared/data-intelligence/engine.js";
import { narrateLiveBiblioStep } from "../../../../shared/ai-sdk/narrator/biblioNarrator.js";
import {
  ensureSessionsAndMemorySchema,
  extractAndPersistMemories,
  formatMemoriesForPrompt,
  getMerchantMemories,
} from "./services/merchantMemoryService.js";
import {
  isProviderAvailable,
  resolveLanguageModel,
  type ModelSpec,
} from "../../../../shared/ai-sdk/config/providers.js";

const env = loadNegotiatorEnv();
const MODEL = env.GROQ_MODEL || process.env.GROQ_MODEL || "llama-3.3-70b-versatile";

const sessionTurnQueues = new Map<string, Promise<unknown>>();

function withSessionTurnLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const previous = sessionTurnQueues.get(key) ?? Promise.resolve();
  const current = previous.catch(() => undefined).then(fn);
  const tail = current.catch(() => undefined);
  sessionTurnQueues.set(key, tail);
  void tail.finally(() => {
    if (sessionTurnQueues.get(key) === tail) {
      sessionTurnQueues.delete(key);
    }
  });
  return current;
}

function getBiblioModelChain(): Array<{ model: LanguageModel; label: string }> {
  const specs: ModelSpec[] = [];
  if (isProviderAvailable("groq")) {
    const groqCandidates = [
      MODEL,
      "openai/gpt-oss-20b",
      "openai/gpt-oss-120b",
    ];
    const seen = new Set<string>();
    for (const id of groqCandidates) {
      if (id && !seen.has(id)) {
        seen.add(id);
        specs.push({ provider: "groq", modelId: id });
      }
    }
  }
  if (isProviderAvailable("google")) {
    specs.push({ provider: "google", modelId: "gemini-3.5-flash-lite" });
    specs.push({ provider: "google", modelId: "gemini-3.8-flash" });
  }
  if (isProviderAvailable("anthropic") && process.env.ANTHROPIC_API_KEY?.startsWith("sk-ant-")) {
    specs.push({ provider: "anthropic", modelId: "claude-haiku-4-5-20251001" });
    specs.push({ provider: "anthropic", modelId: "claude-sonnet-4-5-20250929" });
  }
  return specs.map((spec) => ({
    model: resolveLanguageModel(spec),
    label: `${spec.provider}:${spec.modelId}`,
  }));
}

function parseModelLabel(label: string): { provider: string; modelId: string } {
  const idx = label.indexOf(":");
  if (idx > 0) {
    return { provider: label.slice(0, idx), modelId: label.slice(idx + 1) };
  }
  return { provider: "unknown", modelId: label || MODEL };
}

const BIBLIO_FALLBACK_REPLY =
  "I hit a quick snag processing that request. Please try again in a moment or rephrase what you need.";

function normalizeJsonSchema(node: any): any {
  if (!node || typeof node !== "object") {
    return { type: "object", properties: {} };
  }
  const copy: any = { ...node };
  if (copy.type === "array" && !copy.items) {
    copy.items = { type: "string" };
  }
  if (copy.type === "object" && !copy.properties) {
    copy.properties = {};
  }
  if (copy.properties && typeof copy.properties === "object") {
    const nextProps: Record<string, any> = {};
    for (const [k, v] of Object.entries(copy.properties)) {
      nextProps[k] = normalizeJsonSchema(v);
    }
    copy.properties = nextProps;
  }
  if (copy.items && typeof copy.items === "object") {
    copy.items = normalizeJsonSchema(copy.items);
  }
  return copy;
}

function findRouteOwningTool(toolName: string): string | undefined {
  for (const [route, defs] of Object.entries(subAgentToolsets)) {
    if (defs.some((d) => d?.function?.name === toolName)) {
      return route;
    }
  }
  return undefined;
}

const modelCooldowns = new Map<string, number>();

async function runGenerateTextWithChain<T extends Record<string, any>>(params: {
  chain: Array<{ model: LanguageModel; label: string }>;
  system: string;
  prompt: string;
  tools?: T;
  maxSteps?: number;
  temperature?: number;
}) {
  let lastErr: unknown;
  const now = Date.now();
  const activeChain = params.chain.filter((c) => (modelCooldowns.get(c.label) ?? 0) <= now);
  const candidates = activeChain.length > 0 ? activeChain : params.chain;

  for (const candidate of candidates) {
    try {
      const { modelId } = parseModelLabel(candidate.label);
      const isReasoning = /^openai\/gpt-oss/i.test(modelId);
      const res = await generateText({
        model: candidate.model,
        system: params.system,
        prompt: params.prompt,
        tools: params.tools,
        maxRetries: 1,
        ...(params.maxSteps ? { stopWhen: isStepCount(params.maxSteps) } : {}),
        maxOutputTokens: isReasoning ? 2048 : 700,
        temperature: params.temperature ?? 0.2,
      });
      return { res, modelLabel: candidate.label };
    } catch (err: any) {
      lastErr = err;
      const errText = String(err?.message || "");
      const status = err?.statusCode || err?.status;
      if (status === 401 || status === 404 || /tokens per day|TPD/i.test(errText)) {
        modelCooldowns.set(candidate.label, Date.now() + 180_000);
      } else if (status === 429 || /rate limit/i.test(errText)) {
        modelCooldowns.set(candidate.label, Date.now() + 3_000);
      }
      await logger.warn(`[BiblioAgent] Model ${candidate.label} failed (${status || errText || "err"}); trying fallback`);
    }
  }
  throw lastErr ?? new Error("No AI provider configured for BiblioAgent");
}

export interface BiblioStepProgress {
  id: string;
  label: string;
  status: "running" | "done";
  toolName?: string;
  ts: number;
}

export interface BiblioTurnOptions {
  turnId?: string;
  sessionId?: string | null;
  onProgress?: (payload: {
    steps: BiblioStepProgress[];
    draftText?: string;
    done: boolean;
  }) => void | Promise<void>;
}

export async function runBiblioAgentTurn(
  turn: ConversationTurn,
  channel: "whatsapp" | "in_app" = "whatsapp",
  options?: BiblioTurnOptions,
): Promise<string> {
  const { customerId: merchantPhone, merchantId, messages } = turn;
  
  if (messages.length === 0) return "";
  const lastMsg = messages[messages.length - 1];
  
  if ((lastMsg as any).fromMe || !(lastMsg.content as any)?.text) {
    return ""; // Only process inbound text from the merchant
  }

  const lockKey = `${merchantId}:${options?.sessionId || "default"}`;
  return withSessionTurnLock(lockKey, async () => {
  const userText = (lastMsg.content as any).text;
  let textToProcess = userText;

  // Extract images from text if present
  const imageRegex = /\[Image:\s*(https?:\/\/[^\]]+)\]/g;
  const imageMatches = [...userText.matchAll(imageRegex)];
  const imageUrls = imageMatches.map(m => m[1]);
  if (imageUrls.length > 0) {
    textToProcess += `\n\n(Attached images: ${imageUrls.join(", ")})`;
  }

  // 1. Fetch live merchant profile & settings
  const merchantRows = await sql<{
    name: string;
    owner_first_name: string;
    owner_last_name: string;
    bank_details: any;
    bank_account_number: string;
    payout_frequency: string;
    fee_padding_model: string;
    platform_fee_percent: number;
    onboarding_state: string;
    is_registered: boolean;
    rc_number: string;
    business_type: string;
    tax_id: string;
    support_email: string;
    support_phone: string;
    website_url: string;
    physical_address: any;
    operating_hours: any;
    return_policy: string;
    delivery_notes: string;
    delivery_info: string;
    dialect: string;
    tone_guide: string;
    default_discount_pct: number;
  }[]>`
    SELECT name, owner_first_name, owner_last_name, bank_details, bank_account_number, payout_frequency,
           fee_padding_model, platform_fee_percent, onboarding_state,
           is_registered, rc_number, business_type, tax_id, support_email, support_phone,
           website_url, physical_address, operating_hours, return_policy, delivery_notes, delivery_info,
           dialect, tone_guide, default_discount_pct
    FROM merchants WHERE id = ${merchantId} LIMIT 1
  `;
  const m = merchantRows[0] || {
    name: "Your Store",
    owner_first_name: "Merchant",
    owner_last_name: "",
    bank_details: {},
    bank_account_number: "",
    payout_frequency: "instant",
    fee_padding_model: "customer_padded",
    platform_fee_percent: 3.0,
    onboarding_state: "completed",
    is_registered: false,
    rc_number: "",
    business_type: "SOLE_PROPRIETOR",
    tax_id: "",
    support_email: "",
    support_phone: "",
    website_url: "",
    physical_address: {},
    operating_hours: {},
    return_policy: "",
    delivery_notes: "",
    delivery_info: "",
    dialect: "english",
    tone_guide: "",
    default_discount_pct: 0
  };

  // 2. Fetch recent customer WhatsApp inquiries
  const recentInquiries = await sql<{
    customer_id: string;
    source: string;
    content: string;
    created_at: string;
  }[]>`
    SELECT customer_id, source, content, created_at
    FROM conversation_messages
    WHERE merchant_id = ${merchantId}::uuid
    ORDER BY created_at DESC
    LIMIT 6
  `.catch(() => []);

  const hourWAT = (new Date().getUTCHours() + 1) % 24;
  const timeOfDay = hourWAT < 12 ? "Good morning" : hourWAT < 17 ? "Good afternoon" : "Good evening";
  const ownerName = m.owner_first_name && m.owner_first_name !== "Merchant" ? m.owner_first_name : "";
  const personalizedGreeting = ownerName ? `${timeOfDay} ${ownerName}` : `${timeOfDay}`;

  // Safely parse bank_details which postgres-js returns as JSON string or object
  let bankObj: any = {};
  if (typeof m.bank_details === "string") {
    try { bankObj = JSON.parse(m.bank_details); } catch { bankObj = {}; }
  } else if (m.bank_details && typeof m.bank_details === "object") {
    bankObj = m.bank_details;
  }
  const bankName = String(bankObj.bankName || bankObj.bank_name || bankObj.bank || "").trim();
  const accountNumber = String(bankObj.accountNumber || bankObj.account_number || m.bank_account_number || "").trim();
  const accountName = String(bankObj.accountName || bankObj.account_name || "").trim();

  const hasLinkedBank = !!(bankName && accountNumber);
  const bankDisplay = hasLinkedBank
    ? `${bankName} (${accountNumber}${accountName ? ` - ${accountName}` : ""})`
    : (accountNumber ? `Linked Account (${accountNumber}${accountName ? ` - ${accountName}` : ""})` : "Not configured yet");

  const inquiriesContext = recentInquiries.length === 0
    ? "Customer WhatsApp Inquiries: 0 customer messages logged so far. (When asked about recent customer inquiries, state clearly that no customer messages have arrived on their WhatsApp line yet, and that once buyers send messages, they will appear here immediately)."
    : `Recent Customer Inquiries (${recentInquiries.length}):\n` + recentInquiries.map((inq, i) => `  ${i+1}. [${inq.source || 'WhatsApp'}] ${inq.customer_id}: "${(inq.content || '').replace(/\n/g, ' ').slice(0, 80)}"`).join("\n");

  const providusVanContext = `PROVIDUS VAN SETTLEMENT SYSTEM:
- Providus Virtual Account Numbers (VAN) are Biblio's automated zero-deduction settlement rails.
- For every customer checkout on WhatsApp, Biblio generates a unique Providus VAN for the customer to transfer funds to.
- Under Biblio's Zero-Deduction fee model, the buyer pays the 2% VAN fee and Biblio platform fee padded on top. The merchant receives 100% of their product price without any deductions.
- Destination Payout Account: ${bankDisplay}
${hasLinkedBank 
  ? "- Instant auto-settlement is active. All cleared buyer payments sweep immediately into this destination account."
  : "- No destination payout bank is linked yet. Providus VAN holds incoming customer funds in verified escrow until the merchant provides their destination bank account. If the merchant asks to setup their settlement account, ask them for their Bank Name, 10-digit Account Number, and Account Name, and call 'set_settlement_account' to link it."
}`;

  let addrObj: any = {};
  if (typeof m.physical_address === "string") {
    try { addrObj = JSON.parse(m.physical_address); } catch { addrObj = { address: m.physical_address }; }
  } else if (m.physical_address && typeof m.physical_address === "object") {
    addrObj = m.physical_address;
  }
  const addressDisplay = addrObj.street || addrObj.address || m.delivery_info || "Not set yet";

  let hoursObj: any = {};
  if (typeof m.operating_hours === "string") {
    try { hoursObj = JSON.parse(m.operating_hours); } catch { hoursObj = {}; }
  } else if (m.operating_hours && typeof m.operating_hours === "object") {
    hoursObj = m.operating_hours;
  }
  const hoursDisplay = Object.keys(hoursObj).length > 0
    ? JSON.stringify(hoursObj)
    : "Mon-Sat 8:00 AM - 6:00 PM WAT";

  const legalStatusDisplay = m.rc_number
    ? `Registered with CAC (${m.rc_number} - ${m.business_type || 'Registered Entity'})`
    : (m.is_registered ? 'Registered Business' : 'Sole Proprietorship');

  // ── Dynamic Tone, Language & Dialect Inference Engine ──
  const userTextClean = userText.trim();
  const lowerText = userTextClean.toLowerCase();

  // Explicit Directives from User:
  const explicitEnglishDirective = /\b(speak|talk|use|write|switch to|prefer)\s+(in\s+)?(proper\s+|standard\s+)?english\b|\benglish\s+please\b|\bdon'?t\s+(speak|use|talk\s+in)\s+pidgin\b|\bstop\s+pidgin\b/i.test(lowerText);
  const explicitPidginDirective = /\b(speak|talk|use|write|switch to|prefer)\s+(in\s+)?(pidgin|broken)\b|\bpidgin\s+please\b/i.test(lowerText);

  // Slang & Dialect Indicators:
  const pidginRegex = /\b(wetin|abeg|dey|fit|oya|no be|don|na so|wahala|sha|sef|abi|dem|chop|commot|comot|kwanu|ke|nna|jare|biko|shey|na|bros|wetin dey|how far|no vex)\b/i;
  const englishFormalRegex = /\b(please|kindly|could you|would you|assist|regards|thank you|hello|good morning|good afternoon|good evening|inquire|update|schedule|confirm|verify)\b/i;

  let activeDialect: string = "english";

  if (explicitEnglishDirective) {
    activeDialect = "english";
    // Persist explicitly chosen preference to DB
    await sql`UPDATE merchants SET dialect = 'english', updated_at = NOW() WHERE id = ${merchantId}::uuid`.catch(() => {});
  } else if (explicitPidginDirective) {
    activeDialect = "pidgin";
    await sql`UPDATE merchants SET dialect = 'pidgin', updated_at = NOW() WHERE id = ${merchantId}::uuid`.catch(() => {});
  } else if (m.dialect && m.dialect !== "pidgin") {
    activeDialect = m.dialect.toLowerCase();
  } else {
    // Dynamic Adaptive Inference: First start with proper English; adapt if user speaks Pidgin
    const pidginMatches = (userTextClean.match(new RegExp(pidginRegex.source, 'gi')) || []).length;
    const isEnglishStyle = englishFormalRegex.test(lowerText) || pidginMatches === 0;

    if (isEnglishStyle) {
      activeDialect = "english";
    } else if (pidginMatches >= 2) {
      activeDialect = "pidgin";
    } else {
      activeDialect = "english";
    }
  }

  const dialectRulesMap: Record<string, string> = {
    english: "Speak in clear, professional, warm, and proper English first. Do NOT use Pidgin or slang. The merchant expects clean, standard English communication.",
    pidgin: "Speak in natural, respectful, light Nigerian Pidgin. Be concise and commercial. Never use forced slang or 'sharp sharp'.",
    yoruba: "Speak primarily in clear English infused with warm, polite Yoruba commercial courtesies (e.g. 'E kaaro', 'E ku ise', 'Bawo ni').",
    igbo: "Speak primarily in clear English infused with warm, polite Igbo commercial phrasing (e.g. 'Nno', 'Daalu', 'Kedu').",
    hausa: "Speak primarily in clear English infused with warm, polite Hausa greetings (e.g. 'Sannu', 'Madalla').",
  };
  const dialectGuidanceText = dialectRulesMap[activeDialect] || dialectRulesMap.english;

  const businessProfileContext = `STORE BUSINESS PROFILE & POLICIES:
- Store Name: "${m.name}"
- Legal Status: ${legalStatusDisplay}
- Warehouse / Pickup Address: ${addressDisplay}
- Operating Hours: ${hoursDisplay}
- Return & Refund Policy: ${m.return_policy || 'Standard store return policy (items eligible for return upon inspection).'}
- Delivery & Courier Notes: ${m.delivery_notes || m.delivery_info || 'Same-day / next-day dispatch via verified couriers.'}
- Support Line: ${m.support_phone || merchantPhone || 'Direct WhatsApp Line'}
- Dialect: ${activeDialect} (${dialectGuidanceText})`;

  const toneAndStyleRules = `COMMUNICATION STYLE & TONE GUIDELINES:
1. Speak as an experienced, sharp, respectful Nigerian commercial partner / COO. ${dialectGuidanceText}
2. TONE & DIALECT COMPLIANCE: If the active dialect is 'english' (or if the user speaks English or asks for English), YOU MUST REPLY IN PROPER ENGLISH. NEVER force Pidgin when the user prefers English. Note: this only governs YOUR reply style to the merchant—if the merchant explicitly asks to change the store's customer-facing language/dialect (e.g. to 'pidgin', 'yoruba', 'igbo', 'hausa', or 'english'), you MUST ALWAYS call 'set_store_language' to update the store setting!
3. ABSOLUTELY NO MARKDOWN BOLD ASTERISKS (**word**). Never output ** or __ around any words. Write in clean, normal text.
4. NO EMOJI SPAM. Use zero emojis or at most one subtle emoji in the entire message. Never output bulleted lists of emojis (no 🚀, ✨, 🛒, 💼, 🤖, 🔥).
5. NEVER say you lack access to WhatsApp chat logs, customer inquiries, or store data. You have direct database access to all store logs, customer messages, inventory, orders, and settlements.
6. Be concise, direct, and actionable. Zero generic AI filler, no robotic declarations, no corporate fluff.`;

  // 2b. Load central shared long-term memory across ALL chat sessions + recent turns in THIS session
  const turnId = options?.turnId || `turn_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const sessionId = options?.sessionId || null;
  await ensureSessionsAndMemorySchema();
  const [sharedMemories, sessionHistoryRows] = await Promise.all([
    getMerchantMemories(merchantId, 25),
    sessionId
      ? sql<{ sender_role: string; content: string }[]>`
          SELECT sender_role, content
          FROM merchant_agent_transcripts
          WHERE merchant_id = ${merchantId} AND session_id = ${sessionId}::uuid
          ORDER BY created_at DESC
          LIMIT 8
        `.catch(() => [])
      : sql<{ sender_role: string; content: string }[]>`
          SELECT sender_role, content
          FROM merchant_agent_transcripts
          WHERE merchant_id = ${merchantId} AND session_id IS NULL
          ORDER BY created_at DESC
          LIMIT 8
        `.catch(() => []),
  ]);
  const sharedMemoryContext = formatMemoriesForPrompt(sharedMemories);
  const recentSessionContext = sessionHistoryRows.length > 0
    ? `RECENT CONVERSATION IN THIS SESSION:\n${[...sessionHistoryRows]
        .reverse()
        .map((r) => `  ${r.sender_role === 'agent' ? 'Biblio' : 'Merchant'}: ${(r.content || '').replace(/\n/g, ' ').slice(0, 220)}`)
        .join('\n')}`
    : '';

  // Idempotent inbound transcript insert keyed by turnId (prevents duplicate user bubbles on retries/double-taps)
  const existingVendorTurn = options?.turnId
    ? await sql<{ id: string }[]>`
        SELECT id FROM merchant_agent_transcripts
        WHERE merchant_id = ${merchantId}
          AND sender_role = 'vendor'
          AND metadata->>'turnId' = ${turnId}
        LIMIT 1
      `.catch(() => [])
    : [];

  if (existingVendorTurn.length === 0) {
    await sql`
      INSERT INTO merchant_agent_transcripts (merchant_id, session_id, channel, sender_role, content, metadata)
      VALUES (${merchantId}, ${sessionId}, ${channel}, 'vendor', ${textToProcess}, ${JSON.stringify({ phone: merchantPhone, turnId, sessionId })}::jsonb)
    `.catch(e => logger.warn("[BiblioAgent] Transcript insert failed", e));

    if (sessionId) {
      const snippet = userTextClean.replace(/\s+/g, ' ').slice(0, 48);
      await sql`
        UPDATE merchant_agent_sessions
        SET title = CASE WHEN title IN ('New Chat', 'Untitled') AND ${snippet.length > 0} THEN ${snippet} ELSE title END,
            message_count = message_count + 1,
            last_message_at = NOW(),
            updated_at = NOW()
        WHERE id = ${sessionId}::uuid AND merchant_id = ${merchantId}::uuid
      `.catch(() => {});
    }
  } else {
    logger.info("[BiblioAgent] Duplicate turnId detected for vendor transcript insert; skipping insert", { merchantId, turnId });
  }

  // --- STEP 1: ROUTER AGENT ---
  const routerSystemPrompt = `You are Biblio, the autonomous AI business assistant for ${ownerName || "the store owner"}.
Store: "${m.name}"
Owner: "${ownerName || 'Merchant'}"
Fee Padding Model: ${m.fee_padding_model} (${m.platform_fee_percent}% Biblio platform take rate)
Bank Account: ${bankDisplay}
Payout Frequency: ${m.payout_frequency || 'instant'}
Onboarding State: ${m.onboarding_state || 'completed'}

${sharedMemoryContext}

${recentSessionContext}

${inquiriesContext}

${providusVanContext}

${businessProfileContext}

${toneAndStyleRules}

ADDRESSING & IDENTITY RULES:
1. Always address the owner as "${personalizedGreeting}" if this is a greeting or initial request.
2. If the user asks about fees or payments, or if onboarding_state is 'pending', make them aware of Biblio's Zero-Deduction Fee Padding Model: "When you price an item at ₦20,000, your buyer is invoiced ₦21,000 (2% VAN fee + Biblio platform fee padded on top). You receive 100% of your ₦20,000 directly into your bank without deductions!"
3. If onboarding_state is 'pending' or 'tutorial_offered', prompt them to set their profile/bank or ask if they'd like a quick 2-minute interactive demo to learn how Biblio manages their store.
4. Analyze the vendor's request and route it to the correct specialized sub-agent.
5. ONLY call one of the route_to_* tools or direct_reply. NEVER call leaf action tools (such as set_settlement_account or update_store_hours) from this router. If the vendor is just saying hello or asking a general question already answered in context, use direct_reply. Otherwise, select exactly ONE routing tool.`;

  let finalReplyText = "";
  const liveSteps: BiblioStepProgress[] = [];
  const modelChain = getBiblioModelChain();

  const syncProgress = async (done: boolean = false, draftText?: string) => {
    const payload = { steps: [...liveSteps], draftText, done, reply: done ? finalReplyText : undefined };
    await redis
      .set(`biblio:progress:${merchantId}:${turnId}`, JSON.stringify(payload), "EX", 180)
      .catch(() => {});
    if (options?.onProgress) {
      await Promise.resolve(options.onProgress({ steps: [...liveSteps], draftText, done })).catch(() => {});
    }
  };

  const startStep = async (id: string, label: string, toolName?: string) => {
    const existing = liveSteps.find((s) => s.id === id);
    if (existing) {
      existing.label = label;
      existing.status = "running";
    } else {
      liveSteps.push({ id, label, status: "running", toolName, ts: Date.now() });
    }
    await syncProgress(false);
  };

  const completeStep = async (id: string, doneLabel?: string) => {
    const existing = liveSteps.find((s) => s.id === id);
    if (existing) {
      if (doneLabel) existing.label = doneLabel;
      existing.status = "done";
    }
    await syncProgress(false);
  };

  const dispatchReply = async (rawText: string) => {
    // Sanitize any raw markdown bold asterisks or excessive formatting
    const cleanText = (rawText || "")
      .replace(/\*\*(.*?)\*\*/g, '$1')   // Remove bold asterisks
      .replace(/\*(.*?)\*/g, '$1')       // Remove italic asterisks
      .replace(/__(.*?)__/g, '$1')       // Remove bold underscores
      .replace(/^#{1,4}\s+/gm, '')       // Remove markdown headers
      .replace(/^---+$/gm, '')           // Remove horizontal rules
      .trim();

    finalReplyText = cleanText;
    await syncProgress(false, cleanText);
    if (channel === "whatsapp" && merchantPhone) {
      await sendCustomerMessage({
        toPhone: merchantPhone,
        text: cleanText
      }, undefined, merchantId);
    }
    // Record outbound to transcript (including live step log in metadata)
    await sql`
      INSERT INTO merchant_agent_transcripts (merchant_id, session_id, channel, sender_role, content, metadata)
      VALUES (${merchantId}, ${sessionId}, ${channel}, 'agent', ${cleanText}, ${JSON.stringify({ timestamp: Date.now(), turnId, sessionId, steps: liveSteps })}::jsonb)
    `.catch(e => logger.warn("[BiblioAgent] Outbound transcript insert failed", e));

    if (sessionId) {
      await sql`
        UPDATE merchant_agent_sessions
        SET message_count = message_count + 1,
            last_message_at = NOW(),
            updated_at = NOW()
        WHERE id = ${sessionId}::uuid AND merchant_id = ${merchantId}::uuid
      `.catch(() => {});
    }

    // Feed consent-gated redacted turn telemetry into centralized DataIntelligence layer
    void dataIntelligence.logAgentTrainingSignal({
      service: "biblio-assistant",
      merchantId,
      signalType: "assistant_turn",
      metadata: {
        channel,
        dialect: activeDialect,
        sessionId: sessionId || null,
        promptLength: userTextClean.length,
        replyLength: cleanText.length,
        stepsCount: liveSteps.length,
        toolsCalled: liveSteps.filter((s) => Boolean(s.toolName)).map((s) => s.toolName),
      },
    });

    // Fire-and-forget long-term memory extraction into central shared knowledge base
    if (cleanText.length > 0) {
      void extractAndPersistMemories({
        merchantId,
        sessionId,
        userText: userTextClean,
        assistantReply: cleanText,
      }).catch(() => {});
    }

    // Publish to Redis for real-time mobile app sync
    await redis.publish(`agent:stream:${merchantId}`, JSON.stringify({
      channel,
      session_id: sessionId,
      sender_role: "agent",
      content: cleanText,
      metadata: { turnId, sessionId, steps: liveSteps },
      created_at: new Date().toISOString()
    })).catch(e => logger.warn("[BiblioAgent] PubSub failed", e));

    await syncProgress(true, cleanText);
  };

  try {
    await logger.log(`[BiblioAgent] Invoking Router Agent for merchant ${merchantId} (${ownerName})...`, { merchantId });
    await startStep("thinking", "Thinking...");

    const routerToolSet: Record<string, any> = {};
    for (const def of routerTools) {
      const fn = def.function as { name: string; description: string; parameters?: any };
      routerToolSet[fn.name] = aiTool({
        description: fn.description,
        inputSchema: jsonSchema<Record<string, any>>(normalizeJsonSchema(fn.parameters)),
      });
    }

    let routeName = "";
    let directReplyArg: string | undefined;
    let routerFallbackText = "";
    let routerTokens = 0;

    try {
      const { res: routerRes, modelLabel: routerModelLabel } = await runGenerateTextWithChain({
        chain: modelChain,
        system: routerSystemPrompt,
        prompt: textToProcess,
        tools: routerToolSet,
        temperature: 0.1,
      });
      const routerMeta = parseModelLabel(routerModelLabel);
      routerTokens = Number(routerRes.totalUsage?.totalTokens ?? routerRes.usage?.totalTokens ?? 0);
      const routerIn = Number(routerRes.totalUsage?.inputTokens ?? routerRes.usage?.inputTokens ?? Math.round(routerTokens * 0.75));
      const routerOut = Number(routerRes.totalUsage?.outputTokens ?? routerRes.usage?.outputTokens ?? Math.max(0, routerTokens - routerIn));
      const firstCall = routerRes.toolCalls?.[0] as { toolName: string; input?: any; args?: any } | undefined;
      if (firstCall) {
        routeName = firstCall.toolName;
        const callArgs = firstCall.input ?? firstCall.args ?? {};
        if (routeName === "direct_reply") {
          directReplyArg = String(callArgs?.reply || "");
        }
      } else {
        routerFallbackText = String(routerRes.text || "");
      }
      if (routerTokens > 0) {
        import("../../../../shared/ai-sdk/metering.js")
          .then(({ recordLlmCall }) =>
            recordLlmCall({
              merchantId,
              conversationId: `${merchantId}:biblio_assistant`,
              feature: "biblio_assistant_router",
              provider: routerMeta.provider,
              modelId: routerMeta.modelId,
              inputTokens: routerIn,
              outputTokens: routerOut,
              metadata: { stage: "router", routeName: routeName || "direct" },
            }),
          )
          .catch(() => {});
      }
    } catch (routerErr: any) {
      const msg = String(routerErr?.message || "");
      const leafMatch = msg.match(/tool ['"]([a-z0-9_]+)['"]/i);
      const owningRoute = leafMatch ? findRouteOwningTool(leafMatch[1]) : undefined;
      if (owningRoute) {
        routeName = owningRoute;
      } else {
        throw routerErr;
      }
    }

    // NOTE: router token usage is already metered inside recordLlmCall(); avoid double-charging here.

    if (!routeName) {
      await completeStep("thinking", "Analyzed your request");
      await dispatchReply(routerFallbackText.trim() || BIBLIO_FALLBACK_REPLY);
      return finalReplyText;
    }

    if (routeName === "direct_reply") {
      await completeStep("thinking", "Analyzed your request");
      const text = (directReplyArg || routerFallbackText || "").trim() || BIBLIO_FALLBACK_REPLY;
      await dispatchReply(text);
      return finalReplyText;
    }

    // Check if router named a leaf tool directly instead of route_to_*
    if (!subAgentToolsets[routeName]) {
      const ownedBy = findRouteOwningTool(routeName);
      if (ownedBy) {
        routeName = ownedBy;
      } else {
        await completeStep("thinking", "Analyzed your request");
        await logger.error(`[BiblioAgent] Unknown route ${routeName}`, { merchantId });
        await dispatchReply("I wasn't sure which store tool to use for that. Could you rephrase what you'd like me to do?");
        return finalReplyText;
      }
    }

    await completeStep("thinking", "Understood your request");
    const routeStepLabel = await narrateLiveBiblioStep({
      stage: "routing",
      routeName,
      userIntentSummary: userText,
    });
    await startStep(`route:${routeName}`, routeStepLabel);

    // --- STEP 2: SUB-AGENT EXECUTION (Vercel AI SDK multi-step loop + provider failover) ---
    const subAgentTools = subAgentToolsets[routeName];
    const subAgentSystemPrompt = subAgentPrompts[routeName] + `
You are talking directly to ${ownerName || "the merchant"}. Address them warmly as "${personalizedGreeting}" when greeting.
Store: "${m.name}"
Fee Padding Model: ${m.fee_padding_model} (${m.platform_fee_percent}% platform cut)

${sharedMemoryContext}

${recentSessionContext}

${inquiriesContext}

${providusVanContext}

${businessProfileContext}

${toneAndStyleRules}
`;

    await logger.log(`[BiblioAgent] Routing to Sub-Agent: ${routeName}`, { merchantId });

    let executedAnyTool = false;
    const completedToolSummaries: string[] = [];
    const subAgentAiTools: Record<string, any> = {};

    for (let tcIdx = 0; tcIdx < subAgentTools.length; tcIdx++) {
      const def = subAgentTools[tcIdx];
      const fn = def.function as { name: string; description: string; parameters?: any };
      const toolName = fn.name;

      subAgentAiTools[toolName] = aiTool({
        description: fn.description,
        inputSchema: jsonSchema<Record<string, any>>(normalizeJsonSchema(fn.parameters)),
        execute: async (args: Record<string, any>) => {
          if (!executedAnyTool) {
            await completeStep(`route:${routeName}`);
          }
          executedAnyTool = true;

          const liveToolNarration = await narrateLiveBiblioStep({
            stage: "tool_execution",
            routeName,
            toolName,
            args,
            userIntentSummary: userText,
          });
          const stepId = `tool:${completedToolSummaries.length}:${toolName}`;
          await startStep(stepId, liveToolNarration, toolName);
          await logger.log(`[BiblioAgent] Sub-Agent executing tool ${toolName}`, { merchantId, args });

          let toolResult: any = "";
          if (toolHandlers[toolName]) {
            try {
              toolResult = await toolHandlers[toolName](merchantId, args);
            } catch (err: any) {
              toolResult = `Failed to execute ${toolName}: ${err.message}`;
              await logger.error(`[BiblioAgent] Tool execution failed`, { merchantId, toolName, err });
            }
          } else {
            toolResult = `Error: Tool '${toolName}' is not registered in toolHandlers.`;
            await logger.warn(`[BiblioAgent] Unregistered tool called`, { merchantId, toolName });
          }

          const serialized = typeof toolResult === "string"
            ? toolResult
            : (toolResult?.message || JSON.stringify(toolResult));
          completedToolSummaries.push(serialized);
          await completeStep(stepId, liveToolNarration.replace(/\.\.\.$/, ""));

          return typeof toolResult === "string" ? toolResult : JSON.stringify(toolResult);
        },
      });
    }

    let finalReplyContent = "";
    try {
      const { res: subRes, modelLabel: subModelLabel } = await runGenerateTextWithChain({
        chain: modelChain,
        system: subAgentSystemPrompt,
        prompt: textToProcess,
        tools: subAgentAiTools,
        maxSteps: 5,
        temperature: 0.2,
      });
      const subMeta = parseModelLabel(subModelLabel);

      const subTokens = Number(subRes.totalUsage?.totalTokens ?? subRes.usage?.totalTokens ?? 0);
      if (subTokens > 0) {
        const subIn = Number(subRes.totalUsage?.inputTokens ?? subRes.usage?.inputTokens ?? Math.round(subTokens * 0.75));
        const subOut = Number(subRes.totalUsage?.outputTokens ?? subRes.usage?.outputTokens ?? Math.max(0, subTokens - subIn));
        import("../../../../shared/ai-sdk/metering.js")
          .then(({ recordLlmCall }) =>
            recordLlmCall({
              merchantId,
              conversationId: `${merchantId}:biblio_assistant`,
              feature: "biblio_assistant_subagent",
              provider: subMeta.provider,
              modelId: subMeta.modelId,
              inputTokens: subIn,
              outputTokens: subOut,
              metadata: { stage: "sub_agent", route: routeName },
            }),
          )
          .catch(() => {});
      }

      if (!executedAnyTool) {
        await completeStep(`route:${routeName}`, routeStepLabel.replace(/\.\.\.$/, ""));
      }

      finalReplyContent = String(subRes.text || "").trim();
      if (executedAnyTool && finalReplyContent) {
        const synthLabel = await narrateLiveBiblioStep({
          stage: "synthesis",
          routeName,
          userIntentSummary: userText,
        });
        await startStep("synthesis", synthLabel);
        await completeStep("synthesis", synthLabel.replace(/\.\.\.$/, ""));
      }
    } catch (subErr: any) {
      if (executedAnyTool && completedToolSummaries.length > 0) {
        await logger.warn("[BiblioAgent] Post-tool synthesis failed across providers; using verified summary", { merchantId, err: subErr?.message });
        finalReplyContent = completedToolSummaries.join("\n");
      } else {
        throw subErr;
      }
    }

    if (finalReplyContent) {
      await dispatchReply(finalReplyContent);
    } else if (completedToolSummaries.length > 0) {
      await dispatchReply(completedToolSummaries.join("\n"));
    } else {
      await dispatchReply(BIBLIO_FALLBACK_REPLY);
    }

    return finalReplyText;

  } catch (err) {
    await logger.error(`[biblioAgentLoop] Error running agent turn:`, { merchantId, err });
    try {
      await dispatchReply(BIBLIO_FALLBACK_REPLY);
    } catch {
      await syncProgress(true);
    }
    return finalReplyText || BIBLIO_FALLBACK_REPLY;
  }
  });
}
