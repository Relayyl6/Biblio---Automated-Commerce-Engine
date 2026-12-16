import { sql, redis, jsonb } from "@ace/shared/clients";
import { logger } from "@ace/shared/logger.js";
import { dataIntelligence } from "@ace/shared/data-intelligence/engine";
import crypto from "crypto";
import { MerchantSettingsService } from "../services/merchantSettingsService.js";

export const settingsTools = [
  {
    "type": "function",
    "function": {
      "name": "update_store_hours",
      "description": "Set specific business availability times. You can map specific days (monday, tuesday, etc) to their open/close times or 'closed' status. For example: { monday: { open: '09:00', close: '17:00' }, tuesday: 'closed' }",
      "parameters": {
        "type": "object",
        "properties": {
          "schedule": {
            "type": "string",
            "description": "A JSON string representing the daily schedule. Keys are lowercase day names. Values are { 'open': 'HH:MM', 'close': 'HH:MM' } or 'closed'."
          }
        },
        "required": ["schedule"]
      }
    }
  },
  {
    "type": "function",
    "function": {
      "name": "update_welcome_message",
      "description": "Change the auto-greeting",
      "parameters": {
        "type": "object",
        "properties": {
          "message": {
            "type": "string"
          }
        },
        "required": [
          "message"
        ]
      }
    }
  },
  {
    "type": "function",
    "function": {
      "name": "update_store_policy",
      "description": "Change return/refund rules",
      "parameters": {
        "type": "object",
        "properties": {
          "policy": {
            "type": "string"
          }
        },
        "required": [
          "policy"
        ]
      }
    }
  },
  {
    "type": "function",
    "function": {
      "name": "set_store_language",
      "description": "Change AI primary language",
      "parameters": {
        "type": "object",
        "properties": {
          "language": {
            "type": "string"
          }
        },
        "required": [
          "language"
        ]
      }
    }
  },
  {
    "type": "function",
    "function": {
      "name": "toggle_vacation_mode",
      "description": "Pause all orders and auto-reply Away",
      "parameters": {
        "type": "object",
        "properties": {
          "enabled": {
            "type": "boolean"
          }
        },
        "required": [
          "enabled"
        ]
      }
    }
  },
  {
    "type": "function",
    "function": {
      "name": "add_staff_member",
      "description": "Add an employee phone number to admin access",
      "parameters": {
        "type": "object",
        "properties": {
          "phone": {
            "type": "string"
          }
        },
        "required": [
          "phone"
        ]
      }
    }
  },
  {
    "type": "function",
    "function": {
      "name": "remove_staff_member",
      "description": "Revoke employee access",
      "parameters": {
        "type": "object",
        "properties": {
          "phone": {
            "type": "string"
          }
        },
        "required": [
          "phone"
        ]
      }
    }
  },
  {
    "type": "function",
    "function": {
      "name": "set_staff_permissions",
      "description": "Restrict an employee from seeing revenue",
      "parameters": {
        "type": "object",
        "properties": {
          "phone": {
            "type": "string"
          },
          "permissions": {
            "type": "array"
          }
        },
        "required": [
          "phone"
        ]
      }
    }
  },
  {
    "type": "function",
    "function": {
      "name": "update_business_address",
      "description": "Change physical location",
      "parameters": {
        "type": "object",
        "properties": {
          "address": {
            "type": "string"
          }
        },
        "required": [
          "address"
        ]
      }
    }
  },
  {
    "type": "function",
    "function": {
      "name": "link_social_accounts",
      "description": "Add IG/Twitter links to profile",
      "parameters": {
        "type": "object",
        "properties": {
          "platform": {
            "type": "string"
          },
          "handle": {
            "type": "string"
          }
        },
        "required": [
          "platform",
          "handle"
        ]
      }
    }
  },
  {
    "type": "function",
    "function": {
      "name": "set_vendor_profile",
      "description": "Configure the merchant/vendor's complete business profile: owner first name (e.g. 'Jane'), store/business name, registration status (isRegistered, CAC RC number or BN number), business type ('SOLE_PROPRIETOR', 'CORPORATION', 'REGISTERED_BUSINESS_NAME', 'FREELANCER', 'PARTNERSHIP'), taxId/TIN, store category, bio/description, support contact (email & phone), website, physical address (street, city, state), operating hours, return policy, delivery notes, bank details (bank name, account number, account name), payout frequency ('instant', 'daily', 'weekly', 'manual'), fee padding model ('customer_padded' or 'vendor_absorbed'), and platform fee percentage.",
      "parameters": {
        "type": "object",
        "properties": {
          "ownerFirstName": { "type": "string", "description": "Owner first name to address them by (e.g. 'Jane')" },
          "businessName": { "type": "string", "description": "Official business/store name (e.g. 'Jane\'s Fabrics')" },
          "isRegistered": { "type": "boolean", "description": "Whether the business is legally registered (e.g. with CAC in Nigeria)" },
          "rcNumber": { "type": "string", "description": "CAC Registration / RC / Business Name number (e.g. 'RC-1928374' or 'BN-829102')" },
          "businessType": { 
            "type": "string", 
            "enum": ["SOLE_PROPRIETOR", "CORPORATION", "REGISTERED_BUSINESS_NAME", "FREELANCER", "PARTNERSHIP"],
            "description": "Legal structure of business"
          },
          "taxId": { "type": "string", "description": "Tax Identification Number (TIN)" },
          "category": { "type": "string", "description": "Primary industry/category (e.g. 'Fashion & Textiles', 'Electronics')" },
          "storeDescription": { "type": "string", "description": "Store bio, brand story or value proposition" },
          "supportEmail": { "type": "string", "description": "Official customer support email" },
          "supportPhone": { "type": "string", "description": "Dedicated customer support phone line" },
          "websiteUrl": { "type": "string", "description": "Official website URL" },
          "physicalAddress": {
            "type": "object",
            "properties": {
              "street": { "type": "string" },
              "city": { "type": "string" },
              "state": { "type": "string" },
              "country": { "type": "string" },
              "landmark": { "type": "string" }
            },
            "description": "Store or dispatch location"
          },
          "operatingHours": { "type": "string", "description": "Business schedule (e.g. 'Mon-Sat 8am - 6pm')" },
          "returnPolicy": { "type": "string", "description": "Customer return/refund policy (e.g. '7-day returns on unworn items')" },
          "deliveryNotes": { "type": "string", "description": "Dispatch & courier info (e.g. 'Same-day delivery in Lagos via Gokada/Sendbox')" },
          "bankName": { "type": "string", "description": "Bank name (e.g. Access Bank, Kuda, GTBank, Zenith)" },
          "accountNumber": { "type": "string", "description": "10-digit NUBAN account number" },
          "accountName": { "type": "string", "description": "Account holder name if known" },
          "payoutFrequency": { "type": "string", "enum": ["instant", "daily", "weekly", "manual"], "description": "Payout schedule" },
          "feePaddingModel": { "type": "string", "enum": ["customer_padded", "vendor_absorbed"], "description": "Fee model: 'customer_padded' (Zero-Deduction Model) or 'vendor_absorbed'" },
          "platformFeePercent": { "type": "number", "description": "Biblio fee percentage (e.g. 3.0 for 3%)" }
        }
      }
    }
  },
  {
    "type": "function",
    "function": {
      "name": "configure_fee_padding",
      "description": "Configure the fee padding strategy and Biblio take-rate percentage for payments.",
      "parameters": {
        "type": "object",
        "properties": {
          "model": {
            "type": "string",
            "enum": ["customer_padded", "vendor_absorbed"],
            "description": "'customer_padded' (Zero-Deduction Model: price + 2% VAN + Biblio % padded to customer invoice) or 'vendor_absorbed' (fees deducted from vendor payout)"
          },
          "platformFeePercent": {
            "type": "number",
            "description": "Biblio platform fee percentage (default 3.0)"
          }
        },
        "required": ["model"]
      }
    }
  },
  {
    "type": "function",
    "function": {
      "name": "set_tax_rate",
      "description": "Configure the store's VAT or Sales Tax percentage (e.g. 7.5)",
      "parameters": {
        "type": "object",
        "properties": {
          "rate": { "type": "number", "description": "VAT/tax rate percentage between 0 and 100" }
        },
        "required": ["rate"]
      }
    }
  },
  {
    "type": "function",
    "function": {
      "name": "get_business_profile",
      "description": "Fetch the merchant's current complete business profile: store name, legal registration status (CAC RC number), warehouse address, operating hours, policies, support contact, and settlement bank details.",
      "parameters": {
        "type": "object",
        "properties": {}
      }
    }
  }
];

export const settingsHandlers: Record<string, (merchantId: string, args: any) => Promise<any>> = {
  get_business_profile: async (merchantId: string, _args: any) => {
    try {
      const rows = await sql<{
        name: string;
        owner_first_name: string;
        owner_last_name: string;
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
        business_policies: string;
        bank_details: any;
        bank_account_number: string;
        payout_frequency: string;
        fee_padding_model: string;
        platform_fee_percent: number;
      }[]>`
        SELECT name, owner_first_name, owner_last_name, is_registered, rc_number, business_type, tax_id,
               support_email, support_phone, website_url, physical_address, operating_hours, return_policy,
               delivery_notes, delivery_info, business_policies, bank_details, bank_account_number,
               payout_frequency, fee_padding_model, platform_fee_percent
        FROM merchants WHERE id = ${merchantId}::uuid LIMIT 1
      `;
      if (rows.length === 0) return "Merchant profile not found.";
      const m = rows[0];

      let addrObj: any = {};
      if (typeof m.physical_address === "string") {
        try { addrObj = JSON.parse(m.physical_address); } catch { addrObj = { address: m.physical_address }; }
      } else if (m.physical_address && typeof m.physical_address === "object") {
        addrObj = m.physical_address;
      }

      let bankObj: any = {};
      if (typeof m.bank_details === "string") {
        try { bankObj = JSON.parse(m.bank_details); } catch { bankObj = {}; }
      } else if (m.bank_details && typeof m.bank_details === "object") {
        bankObj = m.bank_details;
      }
      const bankName = bankObj.bankName || bankObj.bank_name || "";
      const accountNumber = bankObj.accountNumber || bankObj.account_number || m.bank_account_number || "";
      const accountName = bankObj.accountName || bankObj.account_name || "";

      const regText = m.rc_number 
        ? `Verified CAC (${m.rc_number} - ${m.business_type || 'Registered Entity'})` 
        : (m.is_registered ? 'Registered Business' : 'Sole Proprietorship');

      return `Store Profile for ${m.name || 'Your Store'}:
• Owner: ${m.owner_first_name || 'Merchant'}${m.owner_last_name ? ` ${m.owner_last_name}` : ''}
• Legal Status: ${regText}${m.tax_id ? ` (TIN: ${m.tax_id})` : ''}
• Warehouse / Address: ${addrObj.street || addrObj.address || m.delivery_info || 'Not configured'}
• Operating Hours: ${m.operating_hours ? (typeof m.operating_hours === 'object' ? JSON.stringify(m.operating_hours) : m.operating_hours) : 'Mon-Sat 8:00 AM - 6:00 PM WAT'}
• Return Policy: ${m.return_policy || m.business_policies || 'Standard store return policy'}
• Delivery Info: ${m.delivery_notes || m.delivery_info || 'Standard local dispatch'}
• Support Contact: ${m.support_phone || 'Direct WhatsApp'} ${m.support_email ? `(${m.support_email})` : ''}
• Destination Payout Bank: ${bankName ? `${bankName} (${accountNumber}${accountName ? ` - ${accountName}` : ''})` : 'Not configured yet'}
• Payout Schedule: ${m.payout_frequency || 'instant'}
• Fee Model: ${m.fee_padding_model || 'customer_padded'} (${m.platform_fee_percent || 3}% platform fee padded to buyer)`;
    } catch (e: any) {
      await logger.error("[get_business_profile error]", e);
      return "Failed to load store profile.";
    }
  },
  update_store_hours: async (merchantId: string, args: { schedule: string | object }) => {
    let parsedSchedule: any = {};
    if (typeof args.schedule === 'string') {
      try {
        parsedSchedule = JSON.parse(args.schedule);
      } catch {
        parsedSchedule = { scheduleText: args.schedule.trim() };
      }
    } else if (args.schedule && typeof args.schedule === 'object') {
      parsedSchedule = args.schedule;
    }
    await MerchantSettingsService.updateStoreHours(merchantId, parsedSchedule);
    return `Store operating hours successfully updated: ${JSON.stringify(parsedSchedule)}`;
  },
  update_welcome_message: async (merchantId: string, args: any) => {
    try {
      const msg = String(args.message || '').trim();
      if (!msg) return "Welcome greeting message cannot be empty.";
      await sql`
        UPDATE merchants 
        SET tone_guide = ${msg}, updated_at = NOW() 
        WHERE id = ${merchantId}::uuid
      `;
      return `Welcome greeting updated to: "${msg}"`;
    } catch (e: any) {
      return "Failed to update welcome message.";
    }
  },
  update_store_policy: async (merchantId: string, args: any) => {
    const res = await MerchantSettingsService.updateStorePolicy({
      merchantId,
      returnPolicy: args.policy,
      deliveryNotes: args.policy
    });
    return res.message;
  },
  set_store_language: async (merchantId: string, args: any) => {
    try {
      const rawLang = String(args.language || 'english').trim().toLowerCase();
      const dialectMap: Record<string, string> = {
        en: 'english',
        english: 'english',
        pcm: 'pidgin',
        pidgin: 'pidgin',
        nigeria_pidgin: 'pidgin',
        yo: 'yoruba',
        yoruba: 'yoruba',
        ig: 'igbo',
        igbo: 'igbo',
        ha: 'hausa',
        hausa: 'hausa',
      };
      const normalized = dialectMap[rawLang] || rawLang;
      await sql`
        UPDATE merchants 
        SET dialect = ${normalized}, updated_at = NOW() 
        WHERE id = ${merchantId}::uuid
      `;
      return `Store dialect calibrated to '${normalized}'. Biblio will respond using culturally authentic phrasing.`;
    } catch (e: any) {
      return "Failed to set store language.";
    }
  },
  toggle_vacation_mode: async (merchantId: string, args: any) => {
    const enabled = args.enabled !== false;
    const res = await MerchantSettingsService.toggleVacationMode(merchantId, enabled, args.autoResponder);
    return res.message;
  },
  add_staff_member: async (merchantId: string, args: any) => {
    const phone = String(args.phone || args.email || '').trim();
    if (!phone) return "Staff phone number or email is required.";
    const name = String(args.name || 'Staff Member').trim();
    const role = String(args.role || 'support').trim();
    const defaultPerms = Array.isArray(args.permissions) ? args.permissions : ['orders:read', 'customers:read'];

    await sql`
      INSERT INTO merchant_staff (merchant_id, phone, name, role, permissions, active, updated_at)
      VALUES (${merchantId}::uuid, ${phone}, ${name}, ${role}, ${jsonb(defaultPerms)}, true, now())
      ON CONFLICT (merchant_id, phone) DO UPDATE SET
        name = EXCLUDED.name,
        role = EXCLUDED.role,
        permissions = EXCLUDED.permissions,
        active = true,
        updated_at = now()
    `;
    const activeStaff = await sql`
      SELECT phone, name, role, permissions, active
      FROM merchant_staff
      WHERE merchant_id = ${merchantId}::uuid AND active = true
      ORDER BY created_at ASC
    `.catch(() => []);
    await sql`
      UPDATE merchants SET staff_members = ${jsonb(activeStaff)}, updated_at = now()
      WHERE id = ${merchantId}::uuid
    `.catch(() => {});

    return `Staff member '${name}' (${phone}) added with '${role}' permissions.`;
  },
  remove_staff_member: async (merchantId: string, args: any) => {
    const identifier = String(args.phone || args.staffId || '').trim();
    if (!identifier) return "Staff phone number or ID is required.";

    await sql`
      UPDATE merchant_staff
      SET active = false, updated_at = now()
      WHERE merchant_id = ${merchantId}::uuid
        AND (phone = ${identifier} OR id::text = ${identifier})
    `;
    const activeStaff = await sql`
      SELECT phone, name, role, permissions, active
      FROM merchant_staff
      WHERE merchant_id = ${merchantId}::uuid AND active = true
      ORDER BY created_at ASC
    `.catch(() => []);
    await sql`
      UPDATE merchants SET staff_members = ${jsonb(activeStaff)}, updated_at = now()
      WHERE id = ${merchantId}::uuid
    `.catch(() => {});

    return `Staff access revoked for '${identifier}'.`;
  },
  set_staff_permissions: async (merchantId: string, args: any) => {
    const identifier = String(args.phone || args.staffId || '').trim();
    if (!identifier) return "Staff phone number or ID is required.";
    const perms = Array.isArray(args.permissions) ? args.permissions : [];

    const rows = await sql`
      UPDATE merchant_staff
      SET permissions = ${jsonb(perms)}, updated_at = now()
      WHERE merchant_id = ${merchantId}::uuid
        AND (phone = ${identifier} OR id::text = ${identifier})
      RETURNING id
    `;
    if (rows.length === 0) {
      await sql`
        INSERT INTO merchant_staff (merchant_id, phone, name, role, permissions, active)
        VALUES (${merchantId}::uuid, ${identifier}, 'Staff Member', 'support', ${jsonb(perms)}, true)
        ON CONFLICT (merchant_id, phone) DO UPDATE SET permissions = ${jsonb(perms)}, active = true, updated_at = now()
      `;
    }
    const activeStaff = await sql`
      SELECT phone, name, role, permissions, active
      FROM merchant_staff
      WHERE merchant_id = ${merchantId}::uuid AND active = true
      ORDER BY created_at ASC
    `.catch(() => []);
    await sql`
      UPDATE merchants SET staff_members = ${jsonb(activeStaff)}, updated_at = now()
      WHERE id = ${merchantId}::uuid
    `.catch(() => {});

    return `Staff permissions updated for '${identifier}': ${JSON.stringify(perms)}.`;
  },
  update_business_address: async (merchantId: string, args: any) => {
    try {
      const addressObj = typeof args.address === 'object' ? args.address : { address: args.address, street: args.address, city: 'Lagos', state: 'Lagos' };
      await sql`
        UPDATE merchants 
        SET physical_address = ${jsonb(addressObj)}, updated_at = NOW() 
        WHERE id = ${merchantId}::uuid
      `;
      return `Store physical address updated to "${typeof args.address === 'string' ? args.address : args.address.address || addressObj.street || 'Address updated'}".`;
    } catch (e: any) {
      return "Failed to update business address.";
    }
  },
  link_social_accounts: async (merchantId: string, args: any) => {
    try {
      const platform = String(args.platform || 'instagram').trim().toLowerCase();
      const handle = String(args.handle || '').trim();
      if (!handle) return "Social handle is required.";
      await sql`
        UPDATE merchants 
        SET social_links = jsonb_set(
              CASE WHEN jsonb_typeof(social_links) = 'object' THEN social_links ELSE '{}'::jsonb END,
              ARRAY[${platform}]::text[],
              ${jsonb(handle)}
            ),
            updated_at = NOW() 
        WHERE id = ${merchantId}::uuid
      `;
      return `Social account linked: ${platform} -> ${handle}.`;
    } catch (e: any) {
      await logger.error("[link_social_accounts error]", e);
      return `Failed to link social accounts: ${e.message}`;
    }
  },
  set_tax_rate: async (merchantId: string, args: any) => {
    const rate = Number(args.rate);
    if (!Number.isFinite(rate) || rate < 0 || rate > 100) {
      return "Invalid tax rate. Please provide a percentage between 0 and 100.";
    }
    await sql`
      UPDATE merchants
      SET tax_rate_percent = ${rate},
          metadata = jsonb_set(
            CASE WHEN jsonb_typeof(metadata) = 'object' THEN metadata ELSE '{}'::jsonb END,
            '{tax_rate}',
            ${jsonb(rate)}
          ),
          updated_at = NOW()
      WHERE id = ${merchantId}::uuid
    `;
    return `Store VAT / Sales Tax rate configured to ${rate}%. Applied to applicable customer checkouts.`;
  },
  set_vendor_profile: async (merchantId: string, args: any) => {
    const {
      ownerFirstName, ownerLastName, businessName, isRegistered, rcNumber, businessType, taxId,
      supportEmail, supportPhone, websiteUrl,
      physicalAddress, operatingHours, returnPolicy, deliveryNotes,
      bankName, accountNumber, accountName, payoutFrequency,
      feePaddingModel, platformFeePercent
    } = args;

    const cleanAcct = accountNumber !== undefined ? String(accountNumber).replace(/\s+/g, '') : undefined;
    if (cleanAcct !== undefined && !/^\d{10}$/.test(cleanAcct)) {
      return `Invalid Nigerian NUBAN account number '${cleanAcct}'. Account number must be exactly 10 digits.`;
    }

    let validFeePct: number | null = null;
    if (platformFeePercent !== undefined) {
      const parsed = Number(platformFeePercent);
      if (!Number.isFinite(parsed) || parsed < 0 || parsed > 25) {
        return "Invalid platform fee percentage. Please provide a percentage between 0 and 25.";
      }
      validFeePct = parsed;
    }

    const validFeeModel = feePaddingModel
      ? (feePaddingModel === 'vendor_absorbed' ? 'vendor_absorbed' : 'customer_padded')
      : null;

    const currentRows = await sql<{
      physical_address: any;
      operating_hours: any;
      bank_details: any;
      bank_account_number: string | null;
      owner_first_name: string;
      name: string;
    }[]>`
      SELECT physical_address, operating_hours, bank_details, bank_account_number, owner_first_name, name
      FROM merchants WHERE id = ${merchantId}::uuid LIMIT 1
    `;
    const current = currentRows[0];
    if (!current) return "Merchant record not found.";

    const currentAddr = (current.physical_address && typeof current.physical_address === 'object') ? current.physical_address : {};
    const addrPatch = typeof physicalAddress === 'string' ? { address: physicalAddress, street: physicalAddress } : (physicalAddress || {});
    const updatedAddr = physicalAddress ? { ...currentAddr, ...addrPatch } : currentAddr;

    let updatedHours = current.operating_hours || {};
    if (operatingHours !== undefined) {
      if (typeof operatingHours === 'string') {
        try { updatedHours = JSON.parse(operatingHours); } catch { updatedHours = { scheduleText: operatingHours }; }
      } else if (operatingHours && typeof operatingHours === 'object') {
        updatedHours = operatingHours;
      }
    }

    const currentBank = (current.bank_details && typeof current.bank_details === 'object') ? current.bank_details : {};
    const updatedBank = {
      ...currentBank,
      ...(bankName ? { bankName: String(bankName).trim() } : {}),
      ...(cleanAcct ? { accountNumber: cleanAcct } : {}),
      ...(accountName ? { accountName: String(accountName).trim() } : {}),
      ...(bankName || cleanAcct || accountName ? { configuredAt: new Date().toISOString() } : {}),
    };

    const registeredBool = isRegistered !== undefined ? Boolean(isRegistered) : (rcNumber ? true : null);

    await sql`
      UPDATE merchants SET
        owner_first_name     = COALESCE(${ownerFirstName || null}, owner_first_name),
        owner_last_name      = COALESCE(${ownerLastName || null}, owner_last_name),
        name                 = COALESCE(${businessName || null}, name),
        physical_address     = ${jsonb(updatedAddr)},
        operating_hours      = ${jsonb(updatedHours)},
        is_registered        = COALESCE(${registeredBool}, is_registered),
        rc_number            = COALESCE(${rcNumber || null}, rc_number),
        business_type        = COALESCE(${businessType || null}, business_type),
        tax_id               = COALESCE(${taxId || null}, tax_id),
        support_email        = COALESCE(${supportEmail || null}, support_email),
        support_phone        = COALESCE(${supportPhone || null}, support_phone),
        website_url          = COALESCE(${websiteUrl || null}, website_url),
        return_policy        = COALESCE(${returnPolicy || null}, return_policy),
        delivery_notes       = COALESCE(${deliveryNotes || null}, delivery_notes),
        delivery_info        = COALESCE(${deliveryNotes || null}, delivery_info),
        bank_details         = ${jsonb(updatedBank)},
        bank_account_number  = COALESCE(${cleanAcct || null}, bank_account_number),
        payout_frequency     = COALESCE(${payoutFrequency || null}, payout_frequency),
        fee_padding_model    = COALESCE(${validFeeModel}, fee_padding_model),
        platform_fee_percent = COALESCE(${validFeePct}, platform_fee_percent),
        updated_at           = now()
      WHERE id = ${merchantId}::uuid
    `;

    await sql`
      UPDATE vendors SET
        owner_first_name     = COALESCE(${ownerFirstName || null}, owner_first_name),
        is_registered        = COALESCE(${registeredBool}, is_registered),
        rc_number            = COALESCE(${rcNumber || null}, rc_number),
        business_type        = COALESCE(${businessType || null}, business_type),
        payout_frequency     = COALESCE(${payoutFrequency || null}, payout_frequency),
        fee_padding_model    = COALESCE(${validFeeModel}, fee_padding_model),
        platform_fee_percent = COALESCE(${validFeePct}, platform_fee_percent),
        updated_at           = now()
      WHERE merchant_id = ${merchantId}::uuid
    `.catch(() => {});

    dataIntelligence.auditLog({
      service: 'biblio-assistant',
      merchantId,
      action: 'merchant_profile_updated',
      metadata: {
        updatedFields: Object.keys(args || {}).filter((k) => args[k] !== undefined),
        hasBankUpdate: Boolean(bankName || cleanAcct || accountName),
      },
    }).catch(() => {});

    const effectiveBiz = businessName || current.name || "Store";
    const regLabel = rcNumber ? `Verified (${rcNumber} - ${businessType || 'Registered'})` : registeredBool ? "Registered" : "Sole Proprietor";
    const bankSummary = updatedBank.accountNumber
      ? `\nSettlement Bank: ${updatedBank.bankName || 'Recorded'} (${updatedBank.accountNumber}${updatedBank.accountName ? ` - ${updatedBank.accountName}` : ''})`
      : '';

    return `Business profile updated for ${effectiveBiz}.\nLegal status: ${regLabel}${supportPhone ? `\nSupport line: ${supportPhone}` : ""}${bankSummary}`;
  },
  configure_fee_padding: async (merchantId: string, args: { model: string; platformFeePercent?: number }) => {
    const rawModel = String(args.model || '').trim();
    const model = rawModel === 'merchant_absorbed' ? 'vendor_absorbed' : rawModel;
    if (model !== 'customer_padded' && model !== 'vendor_absorbed') {
      return "Invalid fee model. Choose 'customer_padded' or 'vendor_absorbed'.";
    }
    let validPct: number | null = null;
    if (args.platformFeePercent !== undefined) {
      const n = Number(args.platformFeePercent);
      if (!Number.isFinite(n) || n < 0 || n > 25) {
        return "Platform fee percentage must be between 0 and 25.";
      }
      validPct = n;
    }

    await sql`
      UPDATE merchants SET
        fee_padding_model = ${model},
        platform_fee_percent = COALESCE(${validPct}, platform_fee_percent),
        updated_at = now()
      WHERE id = ${merchantId}::uuid
    `;
    await sql`
      UPDATE vendors SET
        fee_padding_model = ${model},
        platform_fee_percent = COALESCE(${validPct}, platform_fee_percent),
        updated_at = now()
      WHERE merchant_id = ${merchantId}::uuid
    `.catch(() => {});

    dataIntelligence.auditLog({
      service: 'biblio-assistant',
      merchantId,
      action: 'fee_padding_updated',
      metadata: { model, platformFeePercent: validPct },
    }).catch(() => {});

    const desc = model === "customer_padded"
      ? "Zero-Deduction Fee Padding enabled. Customers are invoiced for product + 2% VAN fee + Biblio platform fee. You receive 100% of your sales price."
      : "Vendor Absorption mode enabled. Fees will be deducted from your net payout.";
    return `Fee policy updated to '${model}'${validPct !== null ? ` (${validPct}%)` : ''}: ${desc}`;
  },
};
