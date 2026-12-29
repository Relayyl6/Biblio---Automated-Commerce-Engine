import fs from 'node:fs/promises';
import { describe, expect, it, beforeAll } from 'vitest';
import {
  renderInvoiceImage,
  renderReceiptImage,
  renderServiceRequestImage,
} from './documentImageRenderer';

const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

describe('documentImageRenderer (PNG invoices, receipts, and service-request cards)', () => {
  beforeAll(() => {
    process.env.DISABLE_REMOTE_MEDIA_UPLOAD = 'true';
  });

  it('renders a valid PNG invoice image on disk with dimensions & URL', async () => {
    const res = await renderInvoiceImage({
      merchantName: "Ada Fabrics & Tailoring",
      invoiceNumber: "INV-TEST01",
      customerName: "Chinedu Okafor",
      customerPhone: "+2348091112222",
      items: [
        { name: "Bespoke Linen Agbada", quantity: 1, unitPriceNgn: 45000 },
        { name: "Express Tailoring Hemming", quantity: 2, unitPriceNgn: 5000 },
      ],
      subtotalNgn: 55000,
      vatNgn: 4125,
      deliveryFeeNgn: 2500,
      totalNgn: 61625,
      status: "UNPAID",
      paymentInstructions: {
        bankName: "Providus Bank",
        accountNumber: "9901122334",
        accountName: "Biblio Escrow - Ada Fabrics",
      },
    });

    expect(res.docType).toBe('invoice');
    expect(res.imageUrl).toContain('/media/documents/invoice-INV-TEST01');
    const bytes = await fs.readFile(res.localPath);
    expect(bytes.subarray(0, 8).equals(PNG_MAGIC)).toBe(true);
    expect(bytes.byteLength).toBeGreaterThan(5_000);
    await fs.unlink(res.localPath).catch(() => {});
  });

  it('renders a valid PNG receipt image after payment confirmation', async () => {
    const res = await renderReceiptImage({
      merchantName: "Ada Fabrics & Tailoring",
      receiptNumber: "RCT-TEST01",
      orderId: "11111111-2222-3333-4444-555555555555",
      providerRef: "PSK-REF-8812",
      customerPhoneOrName: "+2348091112222",
      items: [{ name: "Bespoke Linen Agbada", quantity: 1, unitPriceNgn: 55000 }],
      amountPaidNgn: 61625,
      virtualAccount: "9901122334",
      fulfillmentType: "delivery",
    });

    expect(res.docType).toBe('receipt');
    const bytes = await fs.readFile(res.localPath);
    expect(bytes.subarray(0, 8).equals(PNG_MAGIC)).toBe(true);
    await fs.unlink(res.localPath).catch(() => {});
  });

  it('renders a visual PNG service-request card depicting the requested service', async () => {
    const res = await renderServiceRequestImage({
      merchantName: "Glow Studio Lagos",
      referenceId: "APT-TEST09",
      serviceTitle: "Bridal Makeup & Hair Styling",
      serviceCategory: "Beauty & Spa",
      customerName: "Tolu Adeyemi",
      customerPhone: "+2348034445555",
      scheduledFor: "2026-12-12 at 10:00",
      fulfillmentType: "service_booking",
      totalNgn: 85000,
      depositRequiredNgn: 20000,
      paymentAccount: {
        bankName: "Providus Bank",
        accountNumber: "9988776655",
        accountName: "Glow Studio Escrow",
      },
      statusLabel: "BOOKING CONFIRMED",
    });

    expect(res.docType).toBe('service_request');
    const bytes = await fs.readFile(res.localPath);
    expect(bytes.subarray(0, 8).equals(PNG_MAGIC)).toBe(true);
    await fs.unlink(res.localPath).catch(() => {});
  });
});
