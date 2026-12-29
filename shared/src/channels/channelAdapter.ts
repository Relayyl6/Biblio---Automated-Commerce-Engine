/**
 * Unified Channel Interface (Part 4B & Part 5).
 * WhatsApp Official (Meta Cloud API), WhatsApp Quick Connect (Baileys),
 * Email (Forwarding / Microsoft Graph / Gmail), and future channels (Instagram, TikTok)
 * all implement this single contract so UI, inbox, and leads stay identical.
 */

export type ChannelId = "whatsapp_official" | "whatsapp_baileys" | "email" | "instagram" | "tiktok";

export type ChannelConnectionState =
  | "not_connected"
  | "connecting"
  | "connected"
  | "needs_attention"
  | "paused"
  | "coming_soon";

export interface ChannelStatusSnapshot {
  channelId: ChannelId;
  displayName: string;
  state: ChannelConnectionState;
  accountLabel?: string;
  healthLabel?: "Healthy" | "Needs attention" | "Paused";
  lastHeartbeatAt?: string | null;
  lastError?: string | null;
  supportsColdOutreach: boolean;
  canUpgradeToOfficial?: boolean;
}

export interface ChannelOutboundPayload {
  merchantId: string;
  recipient: string;
  text: string;
  subject?: string;
  isColdOutreach?: boolean;
  mediaUrl?: string;
}

export interface ChannelSendResult {
  sent: boolean;
  providerMessageId?: string;
  blockedReason?: string;
  error?: string;
}

export interface ChannelAdapter {
  readonly channelId: ChannelId;
  readonly supportsColdOutreach: boolean;
  getStatus(merchantId: string): Promise<ChannelStatusSnapshot>;
  disconnect(merchantId: string): Promise<{ ok: boolean }>;
  sendMessage(payload: ChannelOutboundPayload): Promise<ChannelSendResult>;
  healthCheck(merchantId: string): Promise<{ healthy: boolean; detail?: string }>;
}

/**
 * Guardrail (Part 4B): Cold outreach and bulk broadcasts are strictly blocked
 * on Quick Connect (unofficial Baileys) and permitted only on official channels.
 */
export function assertChannelOutreachAllowed(
  channelId: ChannelId,
  isColdOutreach: boolean,
): { allowed: boolean; reason?: string } {
  if (isColdOutreach && channelId === "whatsapp_baileys") {
    return {
      allowed: false,
      reason:
        "Cold outreach and bulk broadcasts are blocked on Quick Connect to protect your number from WhatsApp bans. Upgrade to Official Meta WhatsApp to send broadcasts.",
    };
  }
  return { allowed: true };
}

/**
 * Formats the one-time WhatsApp welcome confirmation sent to a newly connected vendor (Part 4).
 */
export function formatWelcomeMessage(vendorName: string): string {
  const cleanName = String(vendorName || "Merchant").trim() || "Merchant";
  return (
    `Welcome to Biblo, on WhatsApp, ${cleanName}\n\n` +
    `Your WhatsApp is now connected. Biblo is ready to answer customer questions, check stock, and help close orders — even when your phone is offline.\n\n` +
    `Reply here anytime to check stock, view recent inquiries, or manage your store.`
  );
}
