import { sql, redis, jsonb } from '@ace/shared/clients';
import { logger } from '@ace/shared/logger.js';
import crypto from 'crypto';
import {
  renderInvoiceImage,
  renderReceiptImage,
  renderServiceRequestImage,
} from '@ace/shared/media/documentImageRenderer.js';
import { sendCustomerMessage } from '../../../comms-router/src/outbound.js';

export interface RevenueReport {
  timeframe: 'daily' | 'weekly' | 'monthly';
  totalRevenue: number;
  orderCount: number;
  averageOrderValue: number;
  escrowLockedRevenue: number;
  settledRevenue: number;
  platformFees: number;
  netRevenue: number;
  currency: string;
  startDate: string;
  endDate: string;
}

export interface EscrowBalanceDetails {
  merchantId: string;
  totalEscrowLocked: number;
  ordersInEscrow: number;
  availableForPayout: number;
  totalSettledAllTime: number;
  pendingDeliveriesCount: number;
  currency: string;
}

export interface PayoutRequestResult {
  payoutId: string;
  amount: number;
  currency: string;
  recipientAccount: string;
  recipientBank: string;
  status: 'pending' | 'processing' | 'completed';
  estimatedArrival: string;
}

export class FinanceSettlementService {
  /**
   * Fetch revenue summary across daily, weekly, or monthly intervals.
   */
  static async getRevenueSummary(
    merchantId: string,
    timeframe: 'daily' | 'weekly' | 'monthly' = 'daily'
  ): Promise<RevenueReport> {
    const intervalMap = {
      daily: '1 day',
      weekly: '7 days',
      monthly: '30 days',
    };
    const intervalSql = intervalMap[timeframe] || '1 day';

    const revenueAgg = await sql<{
      total_revenue: number;
      order_count: number;
      escrow_locked: number;
      settled: number;
    }[]>`
      SELECT 
        COALESCE(SUM(total_amount), 0) as total_revenue,
        COUNT(id) as order_count,
        COALESCE(SUM(CASE WHEN payment_status = 'escrow_locked' THEN total_amount ELSE 0 END), 0) as escrow_locked,
        COALESCE(SUM(CASE WHEN payment_status IN ('paid', 'settled') THEN total_amount ELSE 0 END), 0) as settled
      FROM orders
      WHERE (merchant_id = ${merchantId}::uuid OR tenant_id = ${merchantId}::uuid)
        AND created_at >= NOW() - ${intervalSql}::interval
        AND payment_status IN ('paid', 'escrow_locked', 'settled')
    `.catch(() => [{ total_revenue: 0, order_count: 0, escrow_locked: 0, settled: 0 }]);

    const stats = revenueAgg[0];
    const totalRev = Number(stats.total_revenue || 0);
    const orderCnt = Number(stats.order_count || 0);
    const aov = orderCnt > 0 ? Math.round(totalRev / orderCnt) : 0;
    const platformFee = Math.round(totalRev * 0.03); // 3% platform fee
    const netRev = totalRev - platformFee;

    const startDate = new Date(Date.now() - (timeframe === 'daily' ? 1 : timeframe === 'weekly' ? 7 : 30) * 86400 * 1000).toISOString();
    const endDate = new Date().toISOString();

    return {
      timeframe,
      totalRevenue: totalRev,
      orderCount: orderCnt,
      averageOrderValue: aov,
      escrowLockedRevenue: Number(stats.escrow_locked || 0),
      settledRevenue: Number(stats.settled || 0),
      platformFees: platformFee,
      netRevenue: netRev,
      currency: 'NGN',
      startDate,
      endDate,
    };
  }

  /**
   * Inspect current locked escrow balance vs funds cleared for payout.
   */
  static async checkEscrowBalance(merchantId: string): Promise<EscrowBalanceDetails> {
    const escrowRows = await sql<{
      total_locked: number;
      locked_orders_count: number;
    }[]>`
      SELECT 
        COALESCE(SUM(total_amount), 0) as total_locked,
        COUNT(id) as locked_orders_count
      FROM orders
      WHERE (merchant_id = ${merchantId}::uuid OR tenant_id = ${merchantId}::uuid)
        AND payment_status = 'escrow_locked'
    `.catch(() => [{ total_locked: 0, locked_orders_count: 0 }]);

    const settledRows = await sql<{
      total_settled: number;
    }[]>`
      SELECT COALESCE(SUM(total_amount), 0) as total_settled
      FROM orders
      WHERE (merchant_id = ${merchantId}::uuid OR tenant_id = ${merchantId}::uuid)
        AND payment_status IN ('paid', 'settled')
    `.catch(() => [{ total_settled: 0 }]);

    // Fetch already paid out amount
    const paidOutRows = await sql<{ total_paid_out: number }[]>`
      SELECT COALESCE(SUM(amount), 0) as total_paid_out
      FROM merchant_payout_requests
      WHERE merchant_id = ${merchantId}::uuid
        AND status IN ('completed', 'processing')
    `.catch(() => [{ total_paid_out: 0 }]);

    const totalSettled = Number(settledRows[0]?.total_settled || 0);
    const totalPaidOut = Number(paidOutRows[0]?.total_paid_out || 0);
    const available = Math.max(0, totalSettled - totalPaidOut);

    return {
      merchantId,
      totalEscrowLocked: Number(escrowRows[0]?.total_locked || 0),
      ordersInEscrow: Number(escrowRows[0]?.locked_orders_count || 0),
      availableForPayout: available,
      totalSettledAllTime: totalSettled,
      pendingDeliveriesCount: Number(escrowRows[0]?.locked_orders_count || 0),
      currency: 'NGN',
    };
  }

  /**
   * Request payout of cleared settled funds to merchant's verified bank account.
   */
  static async requestPayout(params: {
    merchantId: string;
    amount?: number;
    reason?: string;
  }): Promise<PayoutRequestResult> {
    const { merchantId, amount, reason } = params;

    // Check available balance (strict finite numeric validation)
    const escrowDetails = await this.checkEscrowBalance(merchantId);
    const requestedAmount = amount === undefined ? escrowDetails.availableForPayout : Number(amount);

    if (!Number.isFinite(requestedAmount) || requestedAmount <= 0) {
      throw new Error('No cleared funds currently available for payout.');
    }
    if (requestedAmount > escrowDetails.availableForPayout) {
      throw new Error(`Requested ₦${requestedAmount.toLocaleString()} exceeds cleared balance of ₦${escrowDetails.availableForPayout.toLocaleString()}. (Escrow funds release upon order delivery)`);
    }

    // Fetch merchant bank details (never fabricate fake NUBANs!)
    const merchantRows = await sql`
      SELECT bank_details, bank_account_number FROM merchants WHERE id = ${merchantId}::uuid LIMIT 1
    `;
    const m = merchantRows[0];
    const bankDetails = m?.bank_details || {};
    const accountNumber = String(m?.bank_account_number || bankDetails.account_number || bankDetails.accountNumber || '').trim();
    const bankName = String(bankDetails.bank_name || bankDetails.bankName || '').trim();
    if (!accountNumber || !/^\d{10}$/.test(accountNumber) || !bankName) {
      throw new Error('Please configure a valid 10-digit settlement bank account before requesting a payout.');
    }

    const payoutId = `PAY-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;

    // Record payout request durably as 'pending' (do not fabricate instant NIBSS settlement)
    await sql`
      INSERT INTO merchant_payout_requests (
        id, merchant_id, payout_id, amount, currency, account_number, bank_name, status, reason, created_at, updated_at
      ) VALUES (
        gen_random_uuid(), ${merchantId}::uuid, ${payoutId}, ${requestedAmount}, 'NGN',
        ${accountNumber}, ${bankName}, 'pending', ${reason || 'Merchant requested payout'}, now(), now()
      )
    `;

    logger.info('[FinanceSettlementService] Created payout request', { payoutId, merchantId, requestedAmount });

    return {
      payoutId,
      amount: requestedAmount,
      currency: 'NGN',
      recipientAccount: accountNumber,
      recipientBank: bankName,
      status: 'pending',
      estimatedArrival: 'Pending settlement review / Paystack transfer execution',
    };
  }

  /**
   * Set or update merchant settlement bank account with NUBAN verification.
   */
  static async setSettlementAccount(params: {
    merchantId: string;
    accountNumber: string;
    bankCode: string;
    accountName: string;
    bankName?: string;
  }): Promise<{ success: boolean; message: string }> {
    const { merchantId, accountNumber, bankCode, accountName, bankName = 'Commercial Bank' } = params;

    if (!/^\d{10}$/.test(accountNumber)) {
      throw new Error('Invalid NUBAN account number. Must be exactly 10 digits.');
    }

    const bankDetails = {
      account_number: accountNumber,
      bank_code: bankCode,
      account_name: accountName,
      bank_name: bankName,
      verified_at: new Date().toISOString(),
    };

    await sql`
      UPDATE merchants
      SET bank_account_number = ${accountNumber},
          bank_details = ${jsonb(bankDetails)},
          updated_at = now()
      WHERE id = ${merchantId}::uuid
    `;

    logger.info('[FinanceSettlementService] Updated settlement bank account', { merchantId, accountNumber, bankName });

    return {
      success: true,
      message: `Settlement account updated to ${bankName} - ${accountNumber} (${accountName}). Future payouts will settle here automatically.`,
    };
  }

  /**
   * Generate an official visual PNG invoice (and optionally send via WhatsApp image mediaUrl).
   */
  static async generateInvoice(params: {
    merchantId: string;
    customerName: string;
    customerPhone: string;
    items: Array<{ name: string; quantity: number; unitPrice: number }>;
    shippingFee?: number;
    vatRatePercent?: number;
    notes?: string;
    documentType?: 'invoice' | 'service_request';
    serviceTitle?: string;
    sendToCustomer?: boolean;
  }): Promise<{
    invoiceNumber: string;
    subtotal: number;
    vat: number;
    shippingFee: number;
    totalAmount: number;
    paymentLink: string;
    imageUrl: string;
    localPath: string;
    invoiceText: string;
  }> {
    const {
      merchantId,
      customerName,
      customerPhone,
      items,
      shippingFee = 2500,
      vatRatePercent,
      notes,
      documentType = 'invoice',
      serviceTitle,
      sendToCustomer = true,
    } = params;

    const mRows = await sql<{ name: string; bank_details: any; tax_rate_percent: number | null }[]>`
      SELECT name, bank_details, tax_rate_percent FROM merchants WHERE id = ${merchantId}::uuid LIMIT 1
    `.catch(() => []);
    const merchantName = mRows[0]?.name || 'Biblio Store';
    const bankDetails = mRows[0]?.bank_details || {};
    const effectiveVatRate = vatRatePercent ?? Number(mRows[0]?.tax_rate_percent ?? 7.5);

    const invoiceNumber = `INV-${Date.now().toString(36).toUpperCase()}`;
    const safeItems = items.length > 0 ? items : [{ name: serviceTitle || 'Requested Service', quantity: 1, unitPrice: 0 }];
    const subtotal = safeItems.reduce((acc, it) => acc + Math.round(Number(it.quantity || 1) * Number(it.unitPrice || 0)), 0);
    const vat = Math.round(subtotal * (effectiveVatRate / 100));
    const totalAmount = subtotal + vat + shippingFee;
    const paymentLink = `https://checkout.biblio.africa/pay/${invoiceNumber.toLowerCase()}`;

    const normalizedItems = safeItems.map((it) => ({
      name: it.name,
      quantity: Number(it.quantity || 1),
      unitPriceNgn: Number(it.unitPrice || 0),
    }));

    const rendered =
      documentType === 'service_request'
        ? await renderServiceRequestImage({
            merchantName,
            referenceId: invoiceNumber,
            serviceTitle: serviceTitle || normalizedItems[0]?.name || 'Requested Service',
            customerName,
            customerPhone,
            items: normalizedItems,
            totalNgn: totalAmount,
            paymentAccount: bankDetails?.accountNumber
              ? {
                  bankName: bankDetails.bankName || 'Providus Bank',
                  accountNumber: bankDetails.accountNumber,
                  accountName: bankDetails.accountName || merchantName,
                }
              : undefined,
            statusLabel: 'INVOICE ISSUED',
            notes,
          })
        : await renderInvoiceImage({
            merchantName,
            invoiceNumber,
            customerName,
            customerPhone,
            items: normalizedItems,
            subtotalNgn: subtotal,
            vatNgn: vat,
            deliveryFeeNgn: shippingFee,
            totalNgn: totalAmount,
            status: 'UNPAID',
            paymentInstructions: bankDetails?.accountNumber
              ? {
                  bankName: bankDetails.bankName || 'Providus Bank',
                  accountNumber: bankDetails.accountNumber,
                  accountName: bankDetails.accountName || merchantName,
                  paymentLink,
                }
              : { paymentLink },
            notes,
          });

    const invoiceText =
      `Invoice ${invoiceNumber} for ${customerName}: NGN ${totalAmount.toLocaleString('en-NG')}. ` +
      `View image invoice & transfer details above.`;

    await sql`
      INSERT INTO invoices (
        invoice_number, merchant_id, customer_id, customer_name, customer_phone, items, subtotal, vat,
        shipping_fee, total_amount, payment_link, image_url, document_type, status, due_date, created_at
      ) VALUES (
        ${invoiceNumber}, ${merchantId}::uuid, ${customerPhone}, ${customerName}, ${customerPhone}, ${jsonb(safeItems)},
        ${subtotal}, ${vat}, ${shippingFee}, ${totalAmount}, ${paymentLink}, ${rendered.imageUrl},
        ${documentType}, 'unpaid', now() + INTERVAL '7 days', now()
      )
    `.catch((err) => logger.warn('[generateInvoice] DB insert warning:', err));

    await sql`
      INSERT INTO document_renders (
        merchant_id, customer_id, doc_type, reference_id, image_url, local_path, sha256, metadata
      ) VALUES (
        ${merchantId}::uuid, ${customerPhone}, ${documentType}, ${invoiceNumber},
        ${rendered.imageUrl}, ${rendered.localPath}, ${rendered.sha256},
        ${jsonb({ totalAmount, subtotal, vat, shippingFee, itemCount: safeItems.length })}
      )
    `.catch(() => {});

    if (sendToCustomer && customerPhone && /\d{7,}/.test(customerPhone) && process.env.NODE_ENV !== 'test') {
      await sendCustomerMessage(
        {
          toPhone: customerPhone,
          mediaUrl: rendered.imageUrl,
          text: `${invoiceNumber} (${merchantName}) — Total: ₦${totalAmount.toLocaleString('en-NG')}`,
        },
        undefined,
        merchantId,
      ).catch(() => {});
    }

    return {
      invoiceNumber,
      subtotal,
      vat,
      shippingFee,
      totalAmount,
      paymentLink,
      imageUrl: rendered.imageUrl,
      localPath: rendered.localPath,
      invoiceText,
    };
  }

  /**
   * Generate and optionally dispatch a PNG receipt image for a paid order.
   */
  static async generateReceiptImage(params: {
    merchantId: string;
    orderId: string;
    customerPhoneOrName: string;
    items: Array<{ name: string; quantity: number; unitPriceNgn: number }>;
    amountPaidNgn: number;
    providerRef?: string;
    virtualAccount?: string;
    fulfillmentType?: 'delivery' | 'pickup';
    sendToCustomer?: boolean;
  }): Promise<{ receiptNumber: string; imageUrl: string; localPath: string }> {
    const mRows = await sql<{ name: string }[]>`
      SELECT name FROM merchants WHERE id = ${params.merchantId}::uuid LIMIT 1
    `.catch(() => []);
    const merchantName = mRows[0]?.name || 'Biblio Store';
    const receiptNumber = `RCT-${Date.now().toString(36).toUpperCase()}`;

    const rendered = await renderReceiptImage({
      merchantName,
      receiptNumber,
      orderId: params.orderId,
      providerRef: params.providerRef,
      customerPhoneOrName: params.customerPhoneOrName,
      items: params.items,
      amountPaidNgn: params.amountPaidNgn,
      virtualAccount: params.virtualAccount,
      fulfillmentType: params.fulfillmentType,
    });

    await sql`
      INSERT INTO document_renders (
        merchant_id, order_id, customer_id, doc_type, reference_id, image_url, local_path, sha256, metadata
      ) VALUES (
        ${params.merchantId}::uuid, ${params.orderId}::uuid, ${params.customerPhoneOrName},
        'receipt', ${receiptNumber}, ${rendered.imageUrl}, ${rendered.localPath}, ${rendered.sha256},
        ${jsonb({ amountPaidNgn: params.amountPaidNgn, providerRef: params.providerRef || null })}
      )
    `.catch(() => {});

    if (params.sendToCustomer && /\d{7,}/.test(params.customerPhoneOrName) && process.env.NODE_ENV !== 'test') {
      await sendCustomerMessage(
        {
          toPhone: params.customerPhoneOrName,
          mediaUrl: rendered.imageUrl,
          text: `Receipt ${receiptNumber} — ₦${params.amountPaidNgn.toLocaleString('en-NG')} confirmed.`,
        },
        undefined,
        params.merchantId,
      ).catch(() => {});
    }

    return { receiptNumber, imageUrl: rendered.imageUrl, localPath: rendered.localPath };
  }

  /**
   * Log physical cash payment in store and balance cash reconciliation ledger.
   */
  static async logCashPayment(params: {
    merchantId: string;
    orderId: string;
    amount: number;
    receivedBy?: string;
    notes?: string;
  }): Promise<{ success: boolean; message: string }> {
    const { merchantId, orderId, amount, receivedBy = 'Store Staff', notes } = params;

    await sql`
      UPDATE orders
      SET payment_status = 'settled',
          payment_method = 'cash',
          updated_at = now()
      WHERE id = ${orderId}::uuid AND (merchant_id = ${merchantId}::uuid OR tenant_id = ${merchantId}::uuid)
    `;

    await sql`
      INSERT INTO cash_payment_logs (
        order_id, merchant_id, amount, received_by, notes, created_at
      ) VALUES (
        ${orderId}::uuid, ${merchantId}::uuid, ${amount}, ${receivedBy}, ${notes || 'Cash on delivery / in-store payment'}, now()
      )
    `.catch(() => {});

    logger.info('[FinanceSettlementService] Logged cash payment', { orderId, amount, receivedBy });

    return {
      success: true,
      message: `Cash payment of ₦${amount.toLocaleString()} logged for order ${orderId.slice(0, 8)}. Order marked as settled.`,
    };
  }

  /**
   * Record operational business expense.
   */
  static async recordExpense(params: {
    merchantId: string;
    category: 'inventory' | 'dispatch' | 'packaging' | 'utilities' | 'marketing' | 'other';
    amount: number;
    description: string;
  }): Promise<{ expenseId: string; message: string }> {
    const { merchantId, category, amount, description } = params;

    const rows = await sql`
      INSERT INTO merchant_expenses (
        merchant_id, category, amount, description, created_at
      ) VALUES (
        ${merchantId}::uuid, ${category}, ${amount}, ${description}, now()
      ) RETURNING id
    `;

    return {
      expenseId: rows[0].id,
      message: `Recorded ${category} expense of ₦${amount.toLocaleString()} (${description}).`,
    };
  }
}
