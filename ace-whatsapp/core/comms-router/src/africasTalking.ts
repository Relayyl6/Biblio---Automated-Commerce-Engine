import { logger } from "@ace/shared/logger.js";
import { getMerchantApiKey } from "@ace/shared/integrations/credentials.js";
import { isTextBeeConfigured, sendViaTextBee } from "@ace/shared/smsService.js";
import AfricasTalking from "africastalking";

export async function sendEscalationSms(toPhone: string, message: string, merchantId?: string): Promise<boolean> {
  try {
    // 1. Primary (free Android SIM gateway): TextBee if configured
    if (isTextBeeConfigured()) {
      const tb = await sendViaTextBee(toPhone, message);
      if (tb.sent) return true;
      logger.warn(`[AfricasTalking] TextBee send failed (${tb.error}), falling back to Africa's Talking`);
    }

    logger.log(`[AfricasTalking] Preparing SMS to ${toPhone} for merchant ${merchantId || "default"}`);

    const apiKey = (await getMerchantApiKey(merchantId, "africas_talking").catch(() => null)) || process.env.AT_API_KEY;
    const username = process.env.AT_USERNAME || "";

    if (!apiKey || !username) {
      logger.warn(`[AfricasTalking] No Africa's Talking credentials configured for merchant ${merchantId}; cannot send SMS`);
      return false;
    }

    const atClient = AfricasTalking({
      apiKey,
      username,
    });

    const options = {
      to: [toPhone],
      message,
      enqueue: true,
    };

    const response = await atClient.SMS.send(options);
    logger.log(`[AfricasTalking] SMS successfully dispatched. Response:`, response);
    return true;
  } catch (err) {
    logger.error(`[AfricasTalking] Failed to send SMS:`, err);
    throw err;
  }
}
