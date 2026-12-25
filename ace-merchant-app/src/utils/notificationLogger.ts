import type { QueryClient } from '@tanstack/react-query';
import { api } from '../api/client';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const loggedNotificationKeys = new Set<string>();

export interface LogPushPayload {
  requestId?: string;
  title?: string;
  body?: string;
  channel?: 'push' | 'sms' | 'email' | 'in_app' | 'whatsapp';
  eventType?: string;
  data?: Record<string, any>;
  queryClient?: QueryClient;
}

/**
 * Persists a received or dispatched device push notification to `/merchants/:id/notifications`
 * and updates the Notification History React Query cache immediately.
 */
export async function logPushNotificationToHistory(
  merchantId: string | null | undefined,
  { requestId, title, body, channel = 'push', eventType, data = {}, queryClient }: LogPushPayload
): Promise<boolean> {
  if (!merchantId) return false;

  const dedupeKey = requestId || `${merchantId}:${title || ''}:${body || ''}:${Math.floor(Date.now() / 5000)}`;
  if (loggedNotificationKeys.has(dedupeKey)) return true;
  loggedNotificationKeys.add(dedupeKey);
  if (loggedNotificationKeys.size > 200) {
    const first = loggedNotificationKeys.values().next().value;
    if (first) loggedNotificationKeys.delete(first);
  }

  const rawOrderId = data?.orderId || data?.order_id;
  const validOrderId = typeof rawOrderId === 'string' && UUID_RE.test(rawOrderId) ? rawOrderId : undefined;
  const resolvedChannel = channel === 'whatsapp' ? 'in_app' : channel;

  try {
    const res = await api.post(`/merchants/${merchantId}/notifications`, {
      channel: resolvedChannel,
      priority: data?.priority || 'normal',
      event_type: eventType || String(data?.type || 'push_alert'),
      title: title || 'Biblo Alert',
      body: body || 'Push notification received.',
      orderId: validOrderId,
      payload: {
        ...data,
        sourceChannel: channel,
        referenceId: rawOrderId || requestId,
        requestId,
      },
    });

    if (queryClient) {
      const optimisticEvent = {
        id: res.data?.id || dedupeKey,
        title: title || 'Biblo Alert',
        body: body || 'Push notification received.',
        channel: channel === 'whatsapp' ? 'whatsapp' : channel === 'in_app' ? 'in-app' : channel,
        status: 'delivered',
        timestamp: new Date().toISOString(),
        metadata: { ...data, referenceId: rawOrderId || requestId },
      };

      queryClient.setQueriesData({ queryKey: ['notificationHistory', merchantId] }, (old: any) => {
        if (!old || !Array.isArray(old.events)) return old;
        if (old.events.some((e: any) => e.id === optimisticEvent.id)) return old;
        return {
          ...old,
          count: (old.count || 0) + 1,
          events: [optimisticEvent, ...old.events],
        };
      });
      queryClient.invalidateQueries({ queryKey: ['notificationHistory', merchantId] });
    }
    return true;
  } catch {
    loggedNotificationKeys.delete(dedupeKey);
    return false;
  }
}
