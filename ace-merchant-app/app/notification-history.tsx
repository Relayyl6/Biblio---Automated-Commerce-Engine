import React, { useState, useMemo } from 'react';
import { View, Text, ScrollView, Pressable, RefreshControl } from 'react-native';
import { useColorScheme } from 'nativewind';
import { useRouter } from 'expo-router';
import {
  Bell,
  MessageCircle,
  Smartphone,
  ShieldAlert,
  Trash2,
  CheckCircle2,
  Clock,
  AlertCircle,
  Radio,
  ChevronRight,
} from 'lucide-react-native';
import { colors } from '../theme';
import { ScreenHeader } from '../src/components/ScreenHeader';
import { SegmentedControl } from '../src/components/SegmentedControl';
import { EmptyState } from '../src/components/EmptyState';
import { useNotificationHistory, useClearNotificationHistory, NotificationEvent } from '../src/api/client';
import { useAlert } from '../src/store/alertStore';
import { NotificationSkeleton } from '../src/components/PulsingSkeleton';
import { safeHaptics } from '../src/utils/sanitizers';

type ChannelFilter = 'All' | 'Push' | 'WhatsApp' | 'SMS' | 'In-App';

export default function NotificationHistoryScreen() {
  const { colorScheme } = useColorScheme();
  const isDark = colorScheme === 'dark';
  const c = isDark ? colors.dark : colors.light;
  const alert = useAlert();
  const router = useRouter();

  const [activeFilter, setActiveFilter] = useState<ChannelFilter>('All');
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});
  const { data, isLoading, refetch, isRefetching } = useNotificationHistory();
  const clearMutation = useClearNotificationHistory();

  const toggleExpand = (id: string) => {
    safeHaptics.impact();
    setExpandedIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const formatMetadataEntries = (meta: Record<string, any> | undefined): { key: string; value: string }[] => {
    if (!meta || typeof meta !== 'object') return [];
    const entries: { key: string; value: string }[] = [];
    for (const [k, v] of Object.entries(meta)) {
      if (v === undefined || v === null || v === '') continue;
      if (k === 'sourceChannel') continue;
      const prettyKey = k.replace(/([A-Z])/g, ' $1').replace(/_/g, ' ').trim();
      const label = prettyKey.charAt(0).toUpperCase() + prettyKey.slice(1);
      const valStr = typeof v === 'object' ? JSON.stringify(v) : String(v);
      entries.push({ key: label, value: valStr });
    }
    return entries;
  };

  const events: NotificationEvent[] = Array.isArray(data?.events) ? data.events : [];

  const handleNotificationTap = (event: NotificationEvent) => {
    safeHaptics.impact();
    const meta = event.metadata || {};
    const chatId = meta.chatId || meta.chat_id || meta.customerId || meta.customer_id;
    const threadId = meta.threadId || meta.thread_id;
    const orderId = meta.orderId || meta.order_id;

    if (chatId) {
      router.push(`/chat/${encodeURIComponent(String(chatId))}` as any);
    } else if (threadId) {
      router.push(`/chat/${encodeURIComponent(String(threadId))}` as any);
    } else if (orderId) {
      router.push('/(tabs)/inbox' as any);
    } else if (event.channel === 'whatsapp') {
      router.push('/(tabs)/chats' as any);
    } else {
      router.push('/biblio-assistant' as any);
    }
  };

  const filteredEvents = useMemo(() => {
    if (activeFilter === 'All') return events;
    if (activeFilter === 'Push') return events.filter((e) => e.channel === 'push');
    if (activeFilter === 'WhatsApp') return events.filter((e) => e.channel === 'whatsapp');
    if (activeFilter === 'SMS') return events.filter((e) => e.channel === 'sms');
    return events.filter((e) => e.channel === 'in-app');
  }, [events, activeFilter]);

  const handleClearHistory = () => {
    alert.showConfirm({
      title: 'Clear Notification History?',
      message: 'This will remove the delivery log from your device. Active alerts will not be affected.',
      confirmLabel: 'Clear Log',
      destructive: true,
      onConfirm: async () => {
        try {
          await clearMutation.mutateAsync();
          alert.success('Log Cleared', 'Notification history has been cleared.');
        } catch (err: any) {
          alert.error('Error', err?.message || 'Could not clear history.');
        }
      },
    });
  };

  const getChannelIcon = (channel: string) => {
    switch (channel) {
      case 'whatsapp':
        return <MessageCircle size={18} color="#25D366" />;
      case 'sms':
        return <Smartphone size={18} color="#3B82F6" />;
      case 'push':
        return <Bell size={18} color={c.accent} />;
      default:
        return <Bell size={18} color="#F59E0B" />;
    }
  };

  const getChannelBadge = (channel: string) => {
    switch (channel) {
      case 'whatsapp':
        return { label: 'WhatsApp', bg: isDark ? 'rgba(37, 211, 102, 0.15)' : '#DCFCE7', text: '#16A34A' };
      case 'sms':
        return { label: 'Direct SMS', bg: isDark ? 'rgba(59, 130, 246, 0.15)' : '#DBEAFE', text: '#2563EB' };
      case 'push':
        return { label: 'Push Alert', bg: c.accentSoft, text: c.accent };
      default:
        return { label: 'Shop Alert', bg: isDark ? 'rgba(245, 158, 11, 0.15)' : '#FEF3C7', text: '#D97706' };
    }
  };

  const formatTime = (isoString?: string) => {
    if (!isoString) return 'Just now';
    try {
      const date = new Date(isoString);
      const diffSecs = Math.floor((Date.now() - date.getTime()) / 1000);
      if (diffSecs < 60) return 'Just now';
      if (diffSecs < 3600) return `${Math.floor(diffSecs / 60)}m ago`;
      if (diffSecs < 86400) return `${Math.floor(diffSecs / 3600)}h ago`;
      return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
    } catch {
      return isoString;
    }
  };

  return (
    <View style={{ backgroundColor: c.bg }} className="flex-1">
      <ScreenHeader
        title="Notification History"
        variant="bar"
        rightAction={
          events.length > 0 ? (
            <Pressable
              onPress={handleClearHistory}
              hitSlop={10}
              className="p-2 rounded-full active:opacity-60"
              style={{ backgroundColor: c.surfaceAlt }}
            >
              <Trash2 size={18} color={c.danger} />
            </Pressable>
          ) : undefined
        }
      />

      <View className="px-4 pt-4 pb-2">
        <SegmentedControl
          options={['All', 'Push', 'WhatsApp', 'SMS', 'In-App']}
          value={activeFilter}
          onChange={(val) => setActiveFilter(val as ChannelFilter)}
        />
      </View>

      <ScrollView
        className="flex-1 px-4 pt-2"
        contentContainerStyle={{ paddingBottom: 100 }}
        refreshControl={
          <RefreshControl refreshing={isRefetching} onRefresh={() => { refetch(); }} tintColor={c.accent} colors={[c.accent]} />
        }
      >
        {isLoading ? (
          <View className="py-6">
            <NotificationSkeleton count={4} />
          </View>
        ) : filteredEvents.length === 0 ? (
          <View className="py-16">
            <EmptyState
              beanState="announcing"
              title="No alerts yet"
              subtitle={
                activeFilter === 'All'
                  ? "I'll log customer alerts, bank checks, and rider updates here as your shop runs."
                  : `No ${activeFilter} alerts saved for now.`
              }
            />
          </View>
        ) : (
          <View className="mt-3" style={{ gap: 12 }}>
            {filteredEvents.map((event) => {
              const badge = getChannelBadge(event.channel);
              return (
                <Pressable
                  key={event.id}
                  onPress={() => handleNotificationTap(event)}
                  style={{ backgroundColor: c.surface, borderColor: c.border }}
                  className="p-4 rounded-2xl border active:opacity-75"
                >
                  <View className="flex-row items-start justify-between mb-2">
                    <View className="flex-row items-center flex-1 mr-2">
                      <View
                        style={{ backgroundColor: badge.bg }}
                        className="w-8 h-8 rounded-xl items-center justify-center mr-2.5"
                      >
                        {getChannelIcon(event.channel)}
                      </View>
                      <View className="flex-1">
                        <Text style={{ color: c.textPrimary }} className="text-sm font-bold leading-snug">
                          {event.title}
                        </Text>
                        <Text style={{ color: c.textTertiary }} className="text-[11px]">
                          {formatTime(event.timestamp)}
                        </Text>
                      </View>
                    </View>

                    <View className="flex-row items-center gap-1.5">
                      <View style={{ backgroundColor: badge.bg }} className="px-2 py-0.5 rounded-md">
                        <Text style={{ color: badge.text }} className="text-[10px] font-extrabold uppercase">
                          {badge.label}
                        </Text>
                      </View>
                      <ChevronRight size={14} color={c.textTertiary} />
                    </View>
                  </View>

                  <Text style={{ color: c.textSecondary }} className="text-xs leading-relaxed mb-3" selectable>
                    {event.body}
                  </Text>

                  {(() => {
                    const metaEntries = formatMetadataEntries(event.metadata);
                    const isExpanded = Boolean(expandedIds[event.id]);
                    return (
                      <>
                        {isExpanded && metaEntries.length > 0 && (
                          <View
                            style={{ backgroundColor: c.wellBg, borderColor: c.border }}
                            className="rounded-xl border p-3 mb-3 gap-1.5"
                          >
                            <Text style={{ color: c.textTertiary }} className="text-[10px] font-bold uppercase tracking-wider mb-0.5">
                              Full Logged Details
                            </Text>
                            {metaEntries.map((entry, idx) => (
                              <View key={`${event.id}_m_${idx}`} className="flex-row gap-2">
                                <Text style={{ color: c.textTertiary }} className="text-[11px] font-semibold w-24">
                                  {entry.key}
                                </Text>
                                <Text style={{ color: c.textPrimary }} className="text-[11px] flex-1" selectable>
                                  {entry.value}
                                </Text>
                              </View>
                            ))}
                          </View>
                        )}

                        <View className="flex-row items-center justify-between pt-2 border-t" style={{ borderColor: c.border }}>
                          <View className="flex-row items-center">
                            <CheckCircle2 size={13} color={event.status === 'failed' ? c.danger : '#10B981'} />
                            <Text
                              style={{ color: event.status === 'failed' ? c.danger : '#10B981' }}
                              className="text-[11px] font-bold ml-1"
                            >
                              {event.status === 'delivered' ? 'Carrier Delivered' : event.status === 'failed' ? 'Delivery Issue' : 'Queued / In Flight'}
                            </Text>
                          </View>

                          {metaEntries.length > 0 && (
                            <Pressable
                              onPress={(e) => {
                                e.stopPropagation?.();
                                toggleExpand(event.id);
                              }}
                              hitSlop={8}
                              style={{ backgroundColor: c.surfaceAlt }}
                              className="px-2.5 py-1 rounded-full active:opacity-70"
                            >
                              <Text style={{ color: c.accent }} className="text-[10px] font-bold">
                                {isExpanded ? 'Hide Details ▴' : `Full Details (${metaEntries.length}) ▾`}
                              </Text>
                            </Pressable>
                          )}
                        </View>
                      </>
                    );
                  })()}
                </Pressable>
              );
            })}
          </View>
        )}
      </ScrollView>
    </View>
  );
}
