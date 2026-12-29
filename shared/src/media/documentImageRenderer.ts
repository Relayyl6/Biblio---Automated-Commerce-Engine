import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";

export interface DocumentLineItem {
  name: string;
  quantity: number;
  unitPriceNgn: number;
  description?: string;
}

export interface InvoiceImageInput {
  merchantName: string;
  invoiceNumber: string;
  customerName: string;
  customerPhone?: string;
  items: DocumentLineItem[];
  subtotalNgn: number;
  vatNgn?: number;
  deliveryFeeNgn?: number;
  totalNgn: number;
  status?: "UNPAID" | "PAID" | "PENDING_ESCROW";
  dueDate?: string;
  paymentInstructions?: {
    bankName?: string;
    accountNumber?: string;
    accountName?: string;
    paymentLink?: string;
  };
  notes?: string;
}

export interface ReceiptImageInput {
  merchantName: string;
  receiptNumber: string;
  orderId: string;
  providerRef?: string;
  customerPhoneOrName: string;
  items: DocumentLineItem[];
  amountPaidNgn: number;
  virtualAccount?: string;
  fulfillmentType?: "delivery" | "pickup";
  paidAtIso?: string;
}

export interface ServiceRequestImageInput {
  merchantName: string;
  referenceId: string;
  serviceTitle: string;
  serviceCategory?: string;
  customerName: string;
  customerPhone?: string;
  items?: DocumentLineItem[];
  scheduledFor?: string;
  fulfillmentType?: "service_booking" | "delivery" | "pickup";
  addressOrLocation?: string;
  totalNgn: number;
  depositRequiredNgn?: number;
  paymentAccount?: {
    bankName?: string;
    accountNumber?: string;
    accountName?: string;
  };
  statusLabel?: string;
  notes?: string;
}

export interface RenderedDocumentImage {
  docType: "invoice" | "receipt" | "service_request";
  fileName: string;
  localPath: string;
  imageUrl: string;
  cloudinaryUrl?: string;
  width: number;
  height: number;
  byteLength: number;
  sha256: string;
}

export const GENERATED_DOCS_DIR = path.resolve(
  process.cwd(),
  "data",
  "generated-docs",
);

function escapeXml(value: unknown): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function truncateText(value: string, maxLen: number): string {
  const clean = value.replace(/\s+/g, " ").trim();
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, Math.max(1, maxLen - 1))}…`;
}

function formatNgn(amount: number): string {
  const n = Math.round(Number(amount || 0));
  return `NGN ${n.toLocaleString("en-NG")}`;
}

function pickServiceTheme(categoryOrTitle: string): {
  accent: string;
  softBg: string;
  badgeText: string;
  glyph: string;
} {
  const s = categoryOrTitle.toLowerCase();
  if (/hair|salon|spa|beauty|makeup|nail|lash|barber/.test(s)) {
    return {
      accent: "#B45309",
      softBg: "#FEF3C7",
      badgeText: "BEAUTY & CARE",
      glyph: "✦",
    };
  }
  if (/tailor|fabric|fashion|dress|suit|shoe|bag/.test(s)) {
    return {
      accent: "#6D28D9",
      softBg: "#EDE9FE",
      badgeText: "BESPOKE & FASHION",
      glyph: "❖",
    };
  }
  if (/food|cater|cake|kitchen|meal|grill/.test(s)) {
    return {
      accent: "#C2410C",
      softBg: "#FFEDD5",
      badgeText: "CULINARY ORDER",
      glyph: "◈",
    };
  }
  if (/repair|phone|laptop|solar|auto|install|clean|Plumb/.test(s)) {
    return {
      accent: "#0F766E",
      softBg: "#CCFBF1",
      badgeText: "TECHNICAL SERVICE",
      glyph: "⚙",
    };
  }
  return {
    accent: "#1D4ED8",
    softBg: "#DBEAFE",
    badgeText: "REQUESTED SERVICE",
    glyph: "★",
  };
}

async function persistAndPublishPng(params: {
  docType: RenderedDocumentImage["docType"];
  prefix: string;
  svg: string;
  width: number;
  height: number;
}): Promise<RenderedDocumentImage> {
  await fs.mkdir(GENERATED_DOCS_DIR, { recursive: true });

  const pngBuffer = await sharp(Buffer.from(params.svg, "utf8"))
    .png({ compressionLevel: 8 })
    .toBuffer();

  const sha256 = crypto.createHash("sha256").update(pngBuffer).digest("hex");
  const safeSlug = params.prefix.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 48);
  const fileName = `${params.docType}-${safeSlug}-${sha256.slice(0, 8)}.png`;
  const localPath = path.join(GENERATED_DOCS_DIR, fileName);
  await fs.writeFile(localPath, pngBuffer);

  let cloudinaryUrl: string | undefined;
  const cloudName = process.env.CLOUDINARY_CLOUD_NAME;
  const apiKey = process.env.CLOUDINARY_API_KEY;
  const apiSecret = process.env.CLOUDINARY_API_SECRET;

  if (
    cloudName &&
    apiKey &&
    apiSecret &&
    process.env.DISABLE_REMOTE_MEDIA_UPLOAD !== "true"
  ) {
    try {
      const { v2: cloudinary } = await import("cloudinary");
      cloudinary.config({
        cloud_name: cloudName,
        api_key: apiKey,
        api_secret: apiSecret,
      });

      cloudinaryUrl = await new Promise<string | undefined>((resolve) => {
        const timer = setTimeout(() => resolve(undefined), 12000);
        const uploadStream = cloudinary.uploader.upload_stream(
          {
            folder: "biblio/documents",
            public_id: fileName.replace(/\.png$/i, ""),
            resource_type: "image",
            format: "png",
          },
          (err, result) => {
            clearTimeout(timer);
            if (err || !result?.secure_url) {
              resolve(undefined);
              return;
            }
            resolve(result.secure_url);
          },
        );
        uploadStream.end(pngBuffer);
      });
    } catch {
      cloudinaryUrl = undefined;
    }
  }

  const baseUrl = (
    process.env.PUBLIC_API_URL ||
    `http://127.0.0.1:${process.env.MERCHANT_API_PORT ?? 3004}`
  ).replace(/\/+$/, "");

  const imageUrl = cloudinaryUrl || `${baseUrl}/media/documents/${fileName}`;

  return {
    docType: params.docType,
    fileName,
    localPath,
    imageUrl,
    cloudinaryUrl,
    width: params.width,
    height: params.height,
    byteLength: pngBuffer.byteLength,
    sha256,
  };
}

export async function renderInvoiceImage(
  input: InvoiceImageInput,
): Promise<RenderedDocumentImage> {
  const width = 920;
  const items = (input.items.length > 0
    ? input.items
    : [{ name: "Order / Service Charge", quantity: 1, unitPriceNgn: input.subtotalNgn }]
  ).slice(0, 8);

  const rowHeight = 48;
  const headerHeight = 250;
  const rowsHeight = items.length * rowHeight + 48;
  const footerHeight = input.paymentInstructions?.accountNumber ? 310 : 230;
  const height = headerHeight + rowsHeight + footerHeight;

  const statusText = input.status || "UNPAID";
  const statusBg = statusText === "PAID" ? "#DCFCE7" : "#FEF3C7";
  const statusFg = statusText === "PAID" ? "#166534" : "#92400E";

  const rowsSvg = items
    .map((item, idx) => {
      const y = headerHeight + 52 + idx * rowHeight;
      const lineTotal = Math.round(item.quantity * item.unitPriceNgn);
      return `
        <line x1="48" y1="${y + 32}" x2="${width - 48}" y2="${y + 32}" stroke="#E2E8F0" stroke-width="1" />
        <text x="56" y="${y + 14}" font-family="Segoe UI, Arial, sans-serif" font-size="18" font-weight="600" fill="#0F172A">${escapeXml(truncateText(item.name, 38))}</text>
        <text x="540" y="${y + 14}" font-family="Segoe UI, Arial, sans-serif" font-size="18" text-anchor="middle" fill="#334155">${item.quantity}</text>
        <text x="690" y="${y + 14}" font-family="Segoe UI, Arial, sans-serif" font-size="18" text-anchor="end" fill="#334155">${escapeXml(formatNgn(item.unitPriceNgn))}</text>
        <text x="${width - 56}" y="${y + 14}" font-family="Segoe UI, Arial, sans-serif" font-size="18" font-weight="700" text-anchor="end" fill="#0F172A">${escapeXml(formatNgn(lineTotal))}</text>
      `;
    })
    .join("\n");

  const summaryTop = headerHeight + rowsHeight + 16;
  const vat = Math.round(input.vatNgn ?? 0);
  const delivery = Math.round(input.deliveryFeeNgn ?? 0);

  const paymentBlock = input.paymentInstructions?.accountNumber
    ? `
      <rect x="48" y="${summaryTop + 132}" width="${width - 96}" height="106" rx="14" fill="#EFF6FF" stroke="#BFDBFE" stroke-width="1.5" />
      <text x="68" y="${summaryTop + 162}" font-family="Segoe UI, Arial, sans-serif" font-size="15" font-weight="700" fill="#1E3A8A">ESCROW TRANSFER DETAILS</text>
      <text x="68" y="${summaryTop + 190}" font-family="Segoe UI, Arial, sans-serif" font-size="18" font-weight="700" fill="#0F172A">${escapeXml(input.paymentInstructions.bankName || "Providus Bank")} — ${escapeXml(input.paymentInstructions.accountNumber)}</text>
      <text x="68" y="${summaryTop + 216}" font-family="Segoe UI, Arial, sans-serif" font-size="15" fill="#1E40AF">Account Name: ${escapeXml(input.paymentInstructions.accountName || input.merchantName)} • Secured by Biblio Escrow</text>
    `
    : `
      <rect x="48" y="${summaryTop + 132}" width="${width - 96}" height="64" rx="12" fill="#F8FAFC" stroke="#CBD5E1" stroke-width="1" />
      <text x="68" y="${summaryTop + 170}" font-family="Segoe UI, Arial, sans-serif" font-size="16" font-weight="600" fill="#334155">Protected by Biblio Escrow — pay only after verifying merchant name &amp; total.</text>
    `;

  const svg = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
  <rect width="${width}" height="${height}" fill="#F1F5F9" />
  <rect x="24" y="24" width="${width - 48}" height="${height - 48}" rx="20" fill="#FFFFFF" stroke="#E2E8F0" stroke-width="2" />
  <rect x="24" y="24" width="${width - 48}" height="132" rx="20" fill="#0F172A" />
  <rect x="24" y="128" width="${width - 48}" height="28" fill="#0F172A" />

  <text x="56" y="74" font-family="Segoe UI, Arial, sans-serif" font-size="28" font-weight="800" fill="#FFFFFF">${escapeXml(truncateText(input.merchantName || "Biblio Store", 32))}</text>
  <text x="56" y="106" font-family="Segoe UI, Arial, sans-serif" font-size="16" fill="#94A3B8">OFFICIAL COMMERCIAL INVOICE • BIBLIO VERIFIED</text>

  <rect x="${width - 230}" y="52" width="166" height="40" rx="20" fill="${statusBg}" />
  <text x="${width - 147}" y="78" font-family="Segoe UI, Arial, sans-serif" font-size="15" font-weight="800" text-anchor="middle" fill="${statusFg}">${escapeXml(statusText)}</text>

  <text x="56" y="192" font-family="Segoe UI, Arial, sans-serif" font-size="14" font-weight="700" fill="#64748B">BILLED TO</text>
  <text x="56" y="218" font-family="Segoe UI, Arial, sans-serif" font-size="20" font-weight="700" fill="#0F172A">${escapeXml(truncateText(input.customerName || "Valued Customer", 34))}</text>
  ${input.customerPhone ? `<text x="56" y="242" font-family="Segoe UI, Arial, sans-serif" font-size="15" fill="#475569">${escapeXml(input.customerPhone)}</text>` : ""}

  <text x="${width - 56}" y="192" font-family="Segoe UI, Arial, sans-serif" font-size="14" font-weight="700" text-anchor="end" fill="#64748B">INVOICE NUMBER</text>
  <text x="${width - 56}" y="218" font-family="Segoe UI, Arial, sans-serif" font-size="20" font-weight="700" text-anchor="end" fill="#0F172A">${escapeXml(input.invoiceNumber)}</text>
  <text x="${width - 56}" y="242" font-family="Segoe UI, Arial, sans-serif" font-size="14" text-anchor="end" fill="#475569">Issued ${escapeXml(new Date().toISOString().slice(0, 10))}${input.dueDate ? ` • Due ${escapeXml(input.dueDate.slice(0, 10))}` : ""}</text>

  <rect x="48" y="${headerHeight}" width="${width - 96}" height="38" rx="8" fill="#F8FAFC" />
  <text x="56" y="${headerHeight + 25}" font-family="Segoe UI, Arial, sans-serif" font-size="14" font-weight="700" fill="#475569">ITEM / SERVICE</text>
  <text x="540" y="${headerHeight + 25}" font-family="Segoe UI, Arial, sans-serif" font-size="14" font-weight="700" text-anchor="middle" fill="#475569">QTY</text>
  <text x="690" y="${headerHeight + 25}" font-family="Segoe UI, Arial, sans-serif" font-size="14" font-weight="700" text-anchor="end" fill="#475569">UNIT PRICE</text>
  <text x="${width - 56}" y="${headerHeight + 25}" font-family="Segoe UI, Arial, sans-serif" font-size="14" font-weight="700" text-anchor="end" fill="#475569">LINE TOTAL</text>

  ${rowsSvg}

  <text x="640" y="${summaryTop + 20}" font-family="Segoe UI, Arial, sans-serif" font-size="16" text-anchor="end" fill="#475569">Subtotal:</text>
  <text x="${width - 56}" y="${summaryTop + 20}" font-family="Segoe UI, Arial, sans-serif" font-size="16" font-weight="600" text-anchor="end" fill="#0F172A">${escapeXml(formatNgn(input.subtotalNgn))}</text>

  <text x="640" y="${summaryTop + 48}" font-family="Segoe UI, Arial, sans-serif" font-size="16" text-anchor="end" fill="#475569">VAT / Tax:</text>
  <text x="${width - 56}" y="${summaryTop + 48}" font-family="Segoe UI, Arial, sans-serif" font-size="16" font-weight="600" text-anchor="end" fill="#0F172A">${escapeXml(formatNgn(vat))}</text>

  <text x="640" y="${summaryTop + 76}" font-family="Segoe UI, Arial, sans-serif" font-size="16" text-anchor="end" fill="#475569">Delivery / Fee:</text>
  <text x="${width - 56}" y="${summaryTop + 76}" font-family="Segoe UI, Arial, sans-serif" font-size="16" font-weight="600" text-anchor="end" fill="#0F172A">${escapeXml(formatNgn(delivery))}</text>

  <line x1="480" y1="${summaryTop + 92}" x2="${width - 48}" y2="${summaryTop + 92}" stroke="#0F172A" stroke-width="2" />
  <text x="640" y="${summaryTop + 118}" font-family="Segoe UI, Arial, sans-serif" font-size="22" font-weight="800" text-anchor="end" fill="#0F172A">TOTAL DUE:</text>
  <text x="${width - 56}" y="${summaryTop + 118}" font-family="Segoe UI, Arial, sans-serif" font-size="24" font-weight="800" text-anchor="end" fill="#1D4ED8">${escapeXml(formatNgn(input.totalNgn))}</text>

  ${paymentBlock}
</svg>`;

  return persistAndPublishPng({
    docType: "invoice",
    prefix: input.invoiceNumber,
    svg,
    width,
    height,
  });
}

export async function renderReceiptImage(
  input: ReceiptImageInput,
): Promise<RenderedDocumentImage> {
  const width = 920;
  const items = (input.items.length > 0
    ? input.items
    : [{ name: "Confirmed Order", quantity: 1, unitPriceNgn: input.amountPaidNgn }]
  ).slice(0, 6);

  const rowHeight = 42;
  const headerHeight = 250;
  const rowsHeight = items.length * rowHeight + 48;
  const height = headerHeight + rowsHeight + 230;

  const rowsSvg = items
    .map((item, idx) => {
      const y = headerHeight + 46 + idx * rowHeight;
      const lineTotal = Math.round(item.quantity * item.unitPriceNgn);
      return `
        <line x1="48" y1="${y + 26}" x2="${width - 48}" y2="${y + 26}" stroke="#E2E8F0" stroke-width="1" />
        <text x="56" y="${y + 12}" font-family="Segoe UI, Arial, sans-serif" font-size="17" font-weight="600" fill="#0F172A">${escapeXml(truncateText(item.name, 42))}</text>
        <text x="590" y="${y + 12}" font-family="Segoe UI, Arial, sans-serif" font-size="17" text-anchor="middle" fill="#334155">x${item.quantity}</text>
        <text x="${width - 56}" y="${y + 12}" font-family="Segoe UI, Arial, sans-serif" font-size="17" font-weight="700" text-anchor="end" fill="#0F172A">${escapeXml(formatNgn(lineTotal))}</text>
      `;
    })
    .join("\n");

  const footerTop = headerHeight + rowsHeight + 20;
  const paidDate = (input.paidAtIso || new Date().toISOString()).slice(0, 19).replace("T", " ");

  const svg = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
  <rect width="${width}" height="${height}" fill="#ECFDF5" />
  <rect x="24" y="24" width="${width - 48}" height="${height - 48}" rx="20" fill="#FFFFFF" stroke="#A7F3D0" stroke-width="2" />
  <rect x="24" y="24" width="${width - 48}" height="132" rx="20" fill="#065F46" />
  <rect x="24" y="128" width="${width - 48}" height="28" fill="#065F46" />

  <text x="56" y="74" font-family="Segoe UI, Arial, sans-serif" font-size="28" font-weight="800" fill="#FFFFFF">${escapeXml(truncateText(input.merchantName || "Biblio Store", 32))}</text>
  <text x="56" y="106" font-family="Segoe UI, Arial, sans-serif" font-size="16" fill="#A7F3D0">OFFICIAL PAYMENT RECEIPT • ESCROW VERIFIED</text>

  <rect x="${width - 256}" y="50" width="194" height="42" rx="21" fill="#DCFCE7" />
  <text x="${width - 159}" y="77" font-family="Segoe UI, Arial, sans-serif" font-size="16" font-weight="800" text-anchor="middle" fill="#065F46">✓ PAYMENT PAID</text>

  <text x="56" y="192" font-family="Segoe UI, Arial, sans-serif" font-size="14" font-weight="700" fill="#64748B">CUSTOMER</text>
  <text x="56" y="218" font-family="Segoe UI, Arial, sans-serif" font-size="19" font-weight="700" fill="#0F172A">${escapeXml(truncateText(input.customerPhoneOrName, 32))}</text>
  <text x="56" y="240" font-family="Segoe UI, Arial, sans-serif" font-size="14" fill="#475569">Fulfillment: ${escapeXml(input.fulfillmentType === "pickup" ? "Store Pickup" : "Rider Dispatch Delivery")}</text>

  <text x="${width - 56}" y="192" font-family="Segoe UI, Arial, sans-serif" font-size="14" font-weight="700" text-anchor="end" fill="#64748B">RECEIPT &amp; REF</text>
  <text x="${width - 56}" y="218" font-family="Segoe UI, Arial, sans-serif" font-size="19" font-weight="700" text-anchor="end" fill="#0F172A">${escapeXml(input.receiptNumber)}</text>
  <text x="${width - 56}" y="240" font-family="Segoe UI, Arial, sans-serif" font-size="14" text-anchor="end" fill="#475569">Order #${escapeXml(input.orderId.slice(0, 8).toUpperCase())} • ${escapeXml(paidDate)} UTC</text>

  <rect x="48" y="${headerHeight}" width="${width - 96}" height="34" rx="8" fill="#F0FDF4" />
  <text x="56" y="${headerHeight + 23}" font-family="Segoe UI, Arial, sans-serif" font-size="14" font-weight="700" fill="#166534">PURCHASED ITEMS / SERVICES</text>
  <text x="590" y="${headerHeight + 23}" font-family="Segoe UI, Arial, sans-serif" font-size="14" font-weight="700" text-anchor="middle" fill="#166534">QTY</text>
  <text x="${width - 56}" y="${headerHeight + 23}" font-family="Segoe UI, Arial, sans-serif" font-size="14" font-weight="700" text-anchor="end" fill="#166534">AMOUNT</text>

  ${rowsSvg}

  <rect x="48" y="${footerTop}" width="${width - 96}" height="156" rx="14" fill="#F0FDF4" stroke="#BBF7D0" stroke-width="1.5" />
  <text x="72" y="${footerTop + 44}" font-family="Segoe UI, Arial, sans-serif" font-size="16" font-weight="700" fill="#166534">TOTAL AMOUNT CONFIRMED</text>
  <text x="72" y="${footerTop + 88}" font-family="Segoe UI, Arial, sans-serif" font-size="36" font-weight="800" fill="#065F46">${escapeXml(formatNgn(input.amountPaidNgn))}</text>
  <text x="72" y="${footerTop + 122}" font-family="Segoe UI, Arial, sans-serif" font-size="15" fill="#15803D">Ref: ${escapeXml(input.providerRef || input.receiptNumber)}${input.virtualAccount ? ` • VAN ${escapeXml(input.virtualAccount)}` : ""}</text>
</svg>`;

  return persistAndPublishPng({
    docType: "receipt",
    prefix: input.receiptNumber,
    svg,
    width,
    height,
  });
}

export async function renderServiceRequestImage(
  input: ServiceRequestImageInput,
): Promise<RenderedDocumentImage> {
  const width = 920;
  const theme = pickServiceTheme(`${input.serviceCategory || ""} ${input.serviceTitle}`);
  const items = (input.items && input.items.length > 0
    ? input.items
    : [{ name: input.serviceTitle, quantity: 1, unitPriceNgn: input.totalNgn }]
  ).slice(0, 6);

  const rowHeight = 44;
  const topHeight = 320;
  const itemsHeight = items.length * rowHeight + 48;
  const footerHeight = input.paymentAccount?.accountNumber ? 220 : 160;
  const height = topHeight + itemsHeight + footerHeight;

  const itemsSvg = items
    .map((item, idx) => {
      const y = topHeight + 46 + idx * rowHeight;
      const lineTotal = Math.round(item.quantity * item.unitPriceNgn);
      return `
        <line x1="48" y1="${y + 28}" x2="${width - 48}" y2="${y + 28}" stroke="#E2E8F0" stroke-width="1" />
        <text x="56" y="${y + 12}" font-family="Segoe UI, Arial, sans-serif" font-size="17" font-weight="600" fill="#0F172A">${escapeXml(truncateText(item.name, 42))}</text>
        <text x="580" y="${y + 12}" font-family="Segoe UI, Arial, sans-serif" font-size="17" text-anchor="middle" fill="#475569">x${item.quantity}</text>
        <text x="${width - 56}" y="${y + 12}" font-family="Segoe UI, Arial, sans-serif" font-size="17" font-weight="700" text-anchor="end" fill="#0F172A">${escapeXml(formatNgn(lineTotal))}</text>
      `;
    })
    .join("\n");

  const footerTop = topHeight + itemsHeight + 16;

  const paymentCard = input.paymentAccount?.accountNumber
    ? `
      <rect x="48" y="${footerTop}" width="${width - 96}" height="156" rx="14" fill="#F8FAFC" stroke="#CBD5E1" stroke-width="1.5" />
      <text x="72" y="${footerTop + 34}" font-family="Segoe UI, Arial, sans-serif" font-size="14" font-weight="700" fill="#64748B">TOTAL SERVICE / ORDER VALUE</text>
      <text x="72" y="${footerTop + 74}" font-family="Segoe UI, Arial, sans-serif" font-size="30" font-weight="800" fill="${theme.accent}">${escapeXml(formatNgn(input.totalNgn))}</text>
      ${input.depositRequiredNgn && input.depositRequiredNgn > 0 ? `<text x="${width - 72}" y="${footerTop + 68}" font-family="Segoe UI, Arial, sans-serif" font-size="18" font-weight="700" text-anchor="end" fill="#B45309">Deposit Due: ${escapeXml(formatNgn(input.depositRequiredNgn))}</text>` : ""}
      <line x1="72" y1="${footerTop + 94}" x2="${width - 72}" y2="${footerTop + 94}" stroke="#E2E8F0" stroke-width="1" />
      <text x="72" y="${footerTop + 126}" font-family="Segoe UI, Arial, sans-serif" font-size="16" font-weight="700" fill="#0F172A">Pay via ${escapeXml(input.paymentAccount.bankName || "Providus Bank")} — ${escapeXml(input.paymentAccount.accountNumber)} (${escapeXml(input.paymentAccount.accountName || input.merchantName)})</text>
    `
    : `
      <rect x="48" y="${footerTop}" width="${width - 96}" height="106" rx="14" fill="#F8FAFC" stroke="#CBD5E1" stroke-width="1.5" />
      <text x="72" y="${footerTop + 40}" font-family="Segoe UI, Arial, sans-serif" font-size="15" font-weight="700" fill="#64748B">TOTAL VALUE</text>
      <text x="72" y="${footerTop + 78}" font-family="Segoe UI, Arial, sans-serif" font-size="30" font-weight="800" fill="${theme.accent}">${escapeXml(formatNgn(input.totalNgn))}</text>
      <text x="${width - 72}" y="${footerTop + 68}" font-family="Segoe UI, Arial, sans-serif" font-size="15" font-weight="600" text-anchor="end" fill="#475569">${escapeXml(input.notes ? truncateText(input.notes, 48) : "Confirmed by Biblio Assistant")}</text>
    `;

  const svg = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
  <rect width="${width}" height="${height}" fill="#F8FAFC" />
  <rect x="24" y="24" width="${width - 48}" height="${height - 48}" rx="20" fill="#FFFFFF" stroke="#E2E8F0" stroke-width="2" />

  <rect x="24" y="24" width="${width - 48}" height="186" rx="20" fill="${theme.softBg}" />
  <rect x="24" y="182" width="${width - 48}" height="28" fill="${theme.softBg}" />

  <circle cx="96" cy="112" r="42" fill="${theme.accent}" />
  <text x="96" y="126" font-family="Segoe UI, Arial, sans-serif" font-size="36" text-anchor="middle" fill="#FFFFFF">${escapeXml(theme.glyph)}</text>

  <rect x="160" y="54" width="210" height="30" rx="15" fill="${theme.accent}" />
  <text x="265" y="74" font-family="Segoe UI, Arial, sans-serif" font-size="13" font-weight="800" text-anchor="middle" fill="#FFFFFF">${escapeXml(theme.badgeText)}</text>

  <text x="160" y="124" font-family="Segoe UI, Arial, sans-serif" font-size="30" font-weight="800" fill="#0F172A">${escapeXml(truncateText(input.serviceTitle, 32))}</text>
  <text x="160" y="156" font-family="Segoe UI, Arial, sans-serif" font-size="16" font-weight="600" fill="#334155">Provided by ${escapeXml(truncateText(input.merchantName, 30))} • Ref ${escapeXml(input.referenceId)}</text>

  <rect x="${width - 240}" y="54" width="182" height="36" rx="18" fill="#FFFFFF" stroke="${theme.accent}" stroke-width="1.5" />
  <text x="${width - 149}" y="77" font-family="Segoe UI, Arial, sans-serif" font-size="14" font-weight="800" text-anchor="middle" fill="${theme.accent}">${escapeXml(input.statusLabel || "REQUESTED")}</text>

  <text x="56" y="244" font-family="Segoe UI, Arial, sans-serif" font-size="13" font-weight="700" fill="#64748B">REQUESTED BY</text>
  <text x="56" y="270" font-family="Segoe UI, Arial, sans-serif" font-size="19" font-weight="700" fill="#0F172A">${escapeXml(truncateText(input.customerName || "Customer", 30))}</text>
  ${input.customerPhone ? `<text x="56" y="294" font-family="Segoe UI, Arial, sans-serif" font-size="14" fill="#475569">${escapeXml(input.customerPhone)}</text>` : ""}

  <text x="${width - 56}" y="244" font-family="Segoe UI, Arial, sans-serif" font-size="13" font-weight="700" text-anchor="end" fill="#64748B">SCHEDULE / FULFILLMENT</text>
  <text x="${width - 56}" y="270" font-family="Segoe UI, Arial, sans-serif" font-size="18" font-weight="700" text-anchor="end" fill="#0F172A">${escapeXml(input.scheduledFor || (input.fulfillmentType === "pickup" ? "Store Pickup" : "Express Dispatch"))}</text>
  ${input.addressOrLocation ? `<text x="${width - 56}" y="294" font-family="Segoe UI, Arial, sans-serif" font-size="14" text-anchor="end" fill="#475569">${escapeXml(truncateText(input.addressOrLocation, 44))}</text>` : ""}

  <rect x="48" y="${topHeight}" width="${width - 96}" height="34" rx="8" fill="#F1F5F9" />
  <text x="56" y="${topHeight + 23}" font-family="Segoe UI, Arial, sans-serif" font-size="14" font-weight="700" fill="#334155">REQUESTED SERVICE BREAKDOWN</text>
  <text x="580" y="${topHeight + 23}" font-family="Segoe UI, Arial, sans-serif" font-size="14" font-weight="700" text-anchor="middle" fill="#334155">QTY</text>
  <text x="${width - 56}" y="${topHeight + 23}" font-family="Segoe UI, Arial, sans-serif" font-size="14" font-weight="700" text-anchor="end" fill="#334155">PRICE</text>

  ${itemsSvg}

  ${paymentCard}
</svg>`;

  return persistAndPublishPng({
    docType: "service_request",
    prefix: input.referenceId,
    svg,
    width,
    height,
  });
}
