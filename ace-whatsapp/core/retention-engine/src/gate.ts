import { sql } from '@ace/shared/clients.js';
import { createQueue } from '@ace/shared/pgQueue.js';
import { logger } from '@ace/shared/logger.js';
import { dataIntelligence } from '@ace/shared/data-intelligence/engine.js';

export const outboundQueue = createQueue('outbound_messages');

export class RetentionApprovalGate {
  async approveAndSend(draftId: string, merchantId: string): Promise<boolean> {
    try {
      const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(merchantId);
      if (!isUuid) return false;

      const drafts = await sql<any[]>`
        SELECT d.id, d.customer_id, d.message_draft, d.status
        FROM winback_drafts d
        WHERE d.id = ${draftId} AND d.merchant_id = ${merchantId}::uuid
      `;

      if (drafts.length === 0) {
        logger.error('Winback draft not found or unauthorized', { draftId, merchantId });
        return false;
      }

      const draft = drafts[0];

      if (draft.status !== 'pending_approval' && draft.status !== 'pending' && draft.status !== 'draft' && draft.status !== 'snoozed') {
        logger.warn('Draft is not pending approval', { draftId, status: draft.status });
        return false;
      }

      // Atomic claim prevents concurrent double-send of winback messages
      const claimed = await sql`
        UPDATE winback_drafts
        SET status = 'sent', updated_at = NOW()
        WHERE id = ${draftId}
          AND merchant_id = ${merchantId}::uuid
          AND status IN ('pending_approval', 'pending', 'draft', 'snoozed')
        RETURNING id
      `;
      if (claimed.length === 0) {
        logger.warn('Winback draft already claimed or status changed', { draftId });
        return false;
      }

      const targetPhone = draft.customer_id;
      if (targetPhone) {
        await outboundQueue.add('send_system_message', {
          merchantId,
          customerId: targetPhone,
          text: draft.message_draft,
          source: 'system'
        });
        logger.log('Winback message dispatched to outbound queue', { draftId, targetPhone });
      }

      void dataIntelligence.logAgentTrainingSignal({
        service: 'retention-engine',
        merchantId,
        signalType: 'retention_event',
        metadata: { draftId, action: 'approved_and_sent', hasTargetPhone: Boolean(targetPhone) },
      });

      return true;
    } catch (err) {
      logger.error('Failed to approve and send winback draft', { err, draftId });
      return false;
    }
  }

  async reject(draftId: string, merchantId: string): Promise<boolean> {
    try {
      const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(merchantId);
      if (!isUuid) return false;

      const result = await sql`
        UPDATE winback_drafts 
        SET status = 'rejected', updated_at = NOW() 
        WHERE id = ${draftId} AND merchant_id = ${merchantId}::uuid
        RETURNING id
      `;
      if (result.length > 0) {
        void dataIntelligence.logAgentTrainingSignal({
          service: 'retention-engine',
          merchantId,
          signalType: 'retention_event',
          metadata: { draftId, action: 'rejected' },
        });
      }
      return result.length > 0;
    } catch (err) {
      logger.error('Failed to reject draft', { err, draftId });
      return false;
    }
  }
}
