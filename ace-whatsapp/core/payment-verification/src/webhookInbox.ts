import crypto from 'node:crypto';
import { sql, jsonb } from '@ace/shared/clients';

export interface StoreWebhookInput {
  provider: string;
  providerEventId: string;
  signatureValid: boolean;
  rawBody: string;
  headers: Record<string, unknown>;
}

export interface StoreWebhookResult {
  inserted: boolean;
  duplicate: boolean;
  inboxId: string | null;
}

/**
 * Durable Webhook Inbox: stores raw payload FIRST before async processing,
 * enforces DB-level uniqueness on (provider, provider_event_id),
 * and records rejected signatures for forensic replay auditing.
 */
export async function storeRawWebhookInbox(
  input: StoreWebhookInput,
): Promise<StoreWebhookResult> {
  const safeEventId =
    input.providerEventId ||
    crypto.createHash('sha256').update(input.rawBody).digest('hex');

  const status = input.signatureValid ? 'received' : 'rejected';
  const rows = await sql<{ id: string }[]>`
    INSERT INTO webhook_inbox (
      provider, provider_event_id, signature_valid, raw_body, headers, status, error_message
    ) VALUES (
      ${input.provider},
      ${safeEventId},
      ${input.signatureValid},
      ${input.rawBody},
      ${jsonb(input.headers)},
      ${status},
      ${input.signatureValid ? null : 'signature_verification_failed'}
    )
    ON CONFLICT (provider, provider_event_id) DO UPDATE
      SET signature_valid = EXCLUDED.signature_valid,
          raw_body = EXCLUDED.raw_body,
          headers = EXCLUDED.headers,
          status = EXCLUDED.status,
          error_message = EXCLUDED.error_message
      WHERE webhook_inbox.signature_valid = false AND EXCLUDED.signature_valid = true
    RETURNING id
  `;

  if (rows.length === 0) {
    return { inserted: false, duplicate: true, inboxId: null };
  }
  return { inserted: true, duplicate: false, inboxId: rows[0].id };
}

export async function markWebhookInboxStatus(
  inboxId: string | null,
  status: 'processing' | 'processed' | 'rejected' | 'dead_letter',
  errorMessage?: string,
): Promise<void> {
  if (!inboxId) return;
  await sql`
    UPDATE webhook_inbox
    SET status = ${status},
        error_message = ${errorMessage ?? null},
        processed_at = CASE WHEN ${status} IN ('processed', 'rejected', 'dead_letter') THEN NOW() ELSE processed_at END
    WHERE id = ${inboxId}::uuid
  `.catch(() => {});
}
