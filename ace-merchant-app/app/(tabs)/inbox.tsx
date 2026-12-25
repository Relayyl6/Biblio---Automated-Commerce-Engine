import React, { useMemo, useState, useRef, useEffect, useCallback } from 'react';
import {
  View,
  Text,
  StatusBar,
  ScrollView,
  Pressable,
  Modal,
  TextInput,
  RefreshControl,
  KeyboardAvoidingView,
  Platform,
} from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SwipeableDraftCard } from '../../src/components/SwipeableDraftCard';
import { TinderCardStack } from '../../src/components/TinderCardStack';
import {
  CheckCircle2,
  RotateCcw,
  MessageCircle,
  Layers,
  LayoutGrid,
  Mail,
  Sparkles,
  X,
  Clock,
  Send,
  AlertCircle,
} from 'lucide-react-native';
import { useColorScheme } from 'nativewind';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import {
  useInbox,
  useExecuteInboxAction,
  useSeedInboxCards,
  useUnifiedLeads,
  useLeadThread,
  useUpdateLead,
  useDraftLeadReply,
  useSendLeadReply,
  type UnifiedLeadRecord,
} from '../../src/api/client';
import { useAuthStore } from '../../src/store/authStore';
import { colors, radius } from '../../theme';
import { BeanMascot } from '../../src/components/BeanMascot';
import { InboxSkeleton } from '../../src/components/PulsingSkeleton';
import { BottomSheetModal } from '../../src/components/BottomSheetModal';
import { PriceBand } from '../../src/components/PriceBand';
import { Avatar } from '../../src/components/Avatar';
import { SpringPressable } from '../../src/components/SpringPressable';
import { useAlert } from '../../src/store/alertStore';
import { safeHaptics } from '../../src/utils/sanitizers';
import Animated, { FadeInDown, SlideInDown, SlideOutDown } from 'react-native-reanimated';

type FilterKey = 'all' | 'priority' | 'restocks' | 'snoozed';

const FILTERS: { key: FilterKey; label: string }[] = [
  { key: 'all', label: 'All Drafts' },
  { key: 'priority', label: 'High Priority' },
  { key: 'restocks', label: 'Restocks' },
  { key: 'snoozed', label: 'Snoozed' },
];

const LEAD_STATUS_META: Record<string, { label: string; colorKey: 'accent' | 'settled' | 'review' | 'alert' | 'textSecondary' }> = {
  new: { label: 'New', colorKey: 'accent' },
  contacted: { label: 'Contacted', colorKey: 'review' },
  in_talks: { label: 'In Talks', colorKey: 'review' },
  won: { label: 'Won', colorKey: 'settled' },
  lost: { label: 'Lost', colorKey: 'textSecondary' },
};

export default function InboxScreen() {
  const router = useRouter();
  const { colorScheme } = useColorScheme();
  const isDark = colorScheme === 'dark';
  const c = isDark ? colors.dark : colors.light;
  const queryClient = useQueryClient();
  const insets = useSafeAreaInsets();
  const merchantId = useAuthStore((state) => state.merchantId);

  const [inboxMode, setInboxMode] = useState<'leads' | 'actions'>('leads');
  const [leadChannelFilter, setLeadChannelFilter] = useState<'all' | 'email' | 'whatsapp'>('all');
  const [selectedLeadId, setSelectedLeadId] = useState<string | null>(null);
  const [replySubject, setReplySubject] = useState('');
  const [replyBody, setReplyBody] = useState('');

  const [viewMode, setViewMode] = useState<'stack' | 'list'>('stack');
  const [activeFilter, setActiveFilter] = useState<FilterKey>('all');
  const [confirmCard, setConfirmCard] = useState<any | null>(null);
  const [undoToast, setUndoToast] = useState<{ visible: boolean; action: string; cardId: string | null }>({
    visible: false,
    action: '',
    cardId: null,
  });
  const timeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const alert = useAlert();

  const { data: leadsData, isLoading: leadsLoading, isError: leadsError, refetch: refetchLeads, isRefetching: leadsRefetching } = useUnifiedLeads(leadChannelFilter);
  const leadsList: UnifiedLeadRecord[] = leadsData?.leads || [];
  const { data: threadData } = useLeadThread(selectedLeadId);
  const updateLeadMutation = useUpdateLead();
  const draftReplyMutation = useDraftLeadReply();
  const sendReplyMutation = useSendLeadReply();

  const { data: rawCards = [], isLoading, refetch: refetchInbox, isRefetching: inboxRefetching } = useInbox();
  const cards = useMemo(() => (Array.isArray(rawCards) ? rawCards : []), [rawCards]);
  const { mutate: executeAction } = useExecuteInboxAction();
  const seedMutation = useSeedInboxCards();

  const pendingActionRef = useRef<{
    cardId: string;
    action: 'approve' | 'reject' | 'snooze' | 'unsnooze';
    previousCards: any[];
  } | null>(null);

  const flushPendingAction = useCallback(() => {
    const pending = pendingActionRef.current;
    if (timeoutRef.current) {
      clearTimeout(timeoutRef.current);
      timeoutRef.current = null;
    }
    if (pending) {
      pendingActionRef.current = null;
      executeAction({ cardId: pending.cardId, action: pending.action as any });
    }
  }, [executeAction]);

  useEffect(() => {
    return () => {
      flushPendingAction();
    };
  }, [flushPendingAction]);

  const counts = useMemo(() => {
    const safe = Array.isArray(cards) ? cards : [];
    return {
      all: safe.filter((item: any) => item && item.status !== 'snoozed').length,
      priority: safe.filter((item: any) => item && (item.priority === 'high' || !item.priority) && item.status !== 'snoozed').length,
      restocks: safe.filter((item: any) => item && item.type === 'restock' && item.status !== 'snoozed').length,
      snoozed: safe.filter((item: any) => item && item.status === 'snoozed').length,
    };
  }, [cards]);

  const visibleCards = useMemo(() => {
    const safe = Array.isArray(cards) ? cards : [];
    if (activeFilter === 'all') return safe.filter((item: any) => item && item.status !== 'snoozed');
    if (activeFilter === 'priority') return safe.filter((item: any) => item && (item.priority === 'high' || !item.priority) && item.status !== 'snoozed');
    if (activeFilter === 'restocks') return safe.filter((item: any) => item && item.type === 'restock' && item.status !== 'snoozed');
    return safe.filter((item: any) => item && item.status === 'snoozed');
  }, [cards, activeFilter]);

  const schedulePendingAction = (
    id: string,
    action: 'approve' | 'reject' | 'snooze' | 'unsnooze',
    actionLabel: string,
    nextCards: any[]
  ) => {
    // Commit any prior pending card immediately so nothing is lost
    flushPendingAction();

    const previousCards = Array.isArray(cards) ? [...cards] : [];
    pendingActionRef.current = { cardId: id, action, previousCards };
    queryClient.setQueryData(['inboxCards', merchantId], nextCards);
    setUndoToast({ visible: true, action: actionLabel, cardId: id });
    timeoutRef.current = setTimeout(() => {
      flushPendingAction();
      setUndoToast((prev) => ({ ...prev, visible: false }));
    }, 4500);
  };

  const handleUndo = () => {
    if (timeoutRef.current) {
      clearTimeout(timeoutRef.current);
      timeoutRef.current = null;
    }
    const pending = pendingActionRef.current;
    pendingActionRef.current = null;
    if (pending) {
      queryClient.setQueryData(['inboxCards', merchantId], pending.previousCards);
      safeHaptics.impact();
    }
    setUndoToast({ visible: false, action: '', cardId: null });
  };

  const handleApprove = (id: string) => {
    const nextCards = cards.filter((card: any) => card && card.id !== id);
    schedulePendingAction(id, 'approve', 'Approved', nextCards);
  };

  const handleReject = (id: string) => {
    const nextCards = cards.filter((card: any) => card && card.id !== id);
    schedulePendingAction(id, 'reject', 'Rejected', nextCards);
  };

  const handleSnooze = (id: string) => {
    const target = cards.find((item: any) => item && item.id === id);
    const isAlreadySnoozed = target?.status === 'snoozed';

    if (isAlreadySnoozed) {
      const nextCards = cards.map((item: any) => (item && item.id === id ? { ...item, status: 'pending' } : item));
      schedulePendingAction(id, 'unsnooze', 'Restored to Active', nextCards);
    } else {
      const nextCards = cards.map((item: any) => (item && item.id === id ? { ...item, status: 'snoozed' } : item));
      schedulePendingAction(id, 'snooze', 'Snoozed', nextCards);
    }
  };

  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <View
        style={{
          backgroundColor: c.bg,
          paddingTop: Math.max(insets.top, StatusBar.currentHeight || 0) + 2,
        }}
        className="flex-1"
      >
        {/* Header */}
        <View className="px-4 mb-2 flex-row justify-between items-center">
          <View className="flex-1 pr-2">
            <Text style={{ color: c.textPrimary }} className="text-2xl font-bold tracking-tight">
              Inbox
            </Text>
            <Text style={{ color: c.textSecondary }} className="text-xs mt-0.5">
              {inboxMode === 'leads'
                ? 'Unified email & WhatsApp buyer enquiries'
                : 'Swipe right to approve • Swipe left to reject'}
            </Text>
          </View>

          {/* Mode & Action Pill Controls */}
          <View className="flex-row items-center">
            {/* View Mode Toggle: Card vs Grid (only on Agent Drafts) */}
            {inboxMode === 'actions' && (
              <View
                style={{ backgroundColor: c.surface, borderColor: c.border }}
                className="flex-row items-center p-0.5 rounded-full border mr-2"
              >
                <Pressable
                  onPress={() => { safeHaptics.impact(); setViewMode('stack'); }}
                  style={{ backgroundColor: viewMode === 'stack' ? c.accent : 'transparent' }}
                  className="px-2.5 py-1 rounded-full flex-row items-center active:opacity-80"
                >
                  <Layers size={13} color={viewMode === 'stack' ? '#FFFFFF' : c.textTertiary} />
                  <Text
                    style={{ color: viewMode === 'stack' ? '#FFFFFF' : c.textTertiary }}
                    className="text-[11px] font-bold ml-1"
                  >
                    Cards
                  </Text>
                </Pressable>

                <Pressable
                  onPress={() => { safeHaptics.impact(); setViewMode('list'); }}
                  style={{ backgroundColor: viewMode === 'list' ? c.accent : 'transparent' }}
                  className="px-2.5 py-1 rounded-full flex-row items-center active:opacity-80"
                >
                  <LayoutGrid size={13} color={viewMode === 'list' ? '#FFFFFF' : c.textTertiary} />
                  <Text
                    style={{ color: viewMode === 'list' ? '#FFFFFF' : c.textTertiary }}
                    className="text-[11px] font-bold ml-1"
                  >
                    Grid
                  </Text>
                </Pressable>
              </View>
            )}

            <Pressable
              onPress={() => router.push('/(tabs)/chats')}
              style={{ backgroundColor: c.surface, borderColor: c.border }}
              className="w-8 h-8 rounded-full border items-center justify-center active:opacity-70"
            >
              <MessageCircle size={15} color={c.textPrimary} />
            </Pressable>
          </View>
        </View>

        {/* Unified Section Switcher: Customer Leads (Email + WhatsApp) vs Agent Actions */}
        <View className="px-4 mb-2 flex-row items-center gap-2">
          <Pressable
            onPress={() => {
              safeHaptics.impact();
              setInboxMode('leads');
            }}
            style={{
              backgroundColor: inboxMode === 'leads' ? c.accent : c.surfaceAlt,
              minHeight: 40,
            }}
            className="px-4 py-2 rounded-full flex-row items-center"
          >
            <Mail size={14} color={inboxMode === 'leads' ? '#FFFFFF' : c.textSecondary} style={{ marginRight: 6 }} />
            <Text style={{ color: inboxMode === 'leads' ? '#FFFFFF' : c.textSecondary }} className="text-[13px] font-bold">
              Customer Leads ({leadsList.length})
            </Text>
          </Pressable>

          <Pressable
            onPress={() => {
              safeHaptics.impact();
              setInboxMode('actions');
            }}
            style={{
              backgroundColor: inboxMode === 'actions' ? c.accent : c.surfaceAlt,
              minHeight: 40,
            }}
            className="px-4 py-2 rounded-full flex-row items-center"
          >
            <Sparkles size={14} color={inboxMode === 'actions' ? '#FFFFFF' : c.textSecondary} style={{ marginRight: 6 }} />
            <Text style={{ color: inboxMode === 'actions' ? '#FFFFFF' : c.textSecondary }} className="text-[13px] font-bold">
              Agent Drafts ({counts.all})
            </Text>
          </Pressable>
        </View>

        {inboxMode === 'leads' ? (
          <View className="flex-1 px-4">
            {/* Source filter pills */}
            <View className="flex-row gap-2 mb-3">
              {([
                { key: 'all', label: 'All Channels' },
                { key: 'email', label: 'Email' },
                { key: 'whatsapp', label: 'WhatsApp' },
              ] as const).map((src) => {
                const active = leadChannelFilter === src.key;
                return (
                  <Pressable
                    key={src.key}
                    onPress={() => setLeadChannelFilter(src.key)}
                    style={{ backgroundColor: active ? c.textPrimary : c.surfaceAlt, minHeight: 36 }}
                    className="px-3.5 py-1.5 rounded-full justify-center"
                  >
                    <Text style={{ color: active ? c.bg : c.textSecondary }} className="text-[13px] font-semibold">
                      {src.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>

            {leadsLoading ? (
              <InboxSkeleton count={5} />
            ) : leadsError ? (
              <Animated.View
                entering={FadeInDown.duration(260).springify().damping(18)}
                style={{ flex: 1, paddingBottom: Math.max(insets.bottom, 16) + 90 }}
                className="items-center justify-center px-6"
              >
                <View className="mb-4">
                  <BeanMascot state="problem" size="large" />
                </View>
                <Text
                  style={{ color: c.textPrimary }}
                  className="text-xl font-extrabold tracking-tight text-center mb-2"
                >
                  Couldn’t reach your leads
                </Text>
                <Text
                  style={{ color: c.textSecondary }}
                  className="text-sm text-center leading-relaxed max-w-[290px] mb-6"
                >
                  The connection dropped before your enquiries loaded. Check your signal or try again.
                </Text>
                <View className="w-full max-w-[280px]" style={{ gap: 10 }}>
                  <SpringPressable
                    onPress={() => {
                      safeHaptics.impact();
                      void refetchLeads();
                    }}
                    disabled={leadsRefetching}
                    style={{
                      backgroundColor: c.accent,
                      borderRadius: radius.pill,
                      minHeight: 50,
                    }}
                    className="w-full flex-row items-center justify-center px-6"
                  >
                    <RotateCcw size={16} color="#FFFFFF" style={{ marginRight: 8 }} />
                    <Text className="text-white text-sm font-bold">
                      {leadsRefetching ? 'Retrying...' : 'Try Again'}
                    </Text>
                  </SpringPressable>
                  <SpringPressable
                    onPress={() => {
                      safeHaptics.impact();
                      router.push('/settings/developer' as any);
                    }}
                    style={{
                      backgroundColor: c.surfaceAlt,
                      borderColor: c.border,
                      borderRadius: radius.pill,
                      minHeight: 46,
                    }}
                    className="w-full border items-center justify-center px-6"
                  >
                    <Text style={{ color: c.textPrimary }} className="text-xs font-bold">
                      Check Server URL
                    </Text>
                  </SpringPressable>
                </View>
              </Animated.View>
            ) : leadsList.length === 0 ? (
              <Animated.View
                entering={FadeInDown.duration(260).springify().damping(18)}
                style={{ flex: 1, paddingBottom: Math.max(insets.bottom, 16) + 90 }}
                className="items-center justify-center px-6"
              >
                <View className="mb-4">
                  <BeanMascot state="waiting" size="large" />
                </View>
                <Text
                  style={{ color: c.textPrimary }}
                  className="text-xl font-extrabold tracking-tight text-center mb-2"
                >
                  {leadChannelFilter === 'all'
                    ? 'No customer leads yet'
                    : `No ${leadChannelFilter === 'email' ? 'email' : 'WhatsApp'} leads`}
                </Text>
                <Text
                  style={{ color: c.textSecondary }}
                  className="text-sm text-center leading-relaxed max-w-[290px] mb-6"
                >
                  {leadChannelFilter === 'all'
                    ? 'Connect your email in Hub or wait for WhatsApp enquiries — every buyer question lands here together.'
                    : 'Switch back to All Channels or link another source in Hub to see enquiries here.'}
                </Text>
                <View className="w-full max-w-[280px]" style={{ gap: 10 }}>
                  <SpringPressable
                    onPress={() => {
                      safeHaptics.impact();
                      if (leadChannelFilter !== 'all') {
                        setLeadChannelFilter('all');
                      } else {
                        router.push('/(tabs)/more');
                      }
                    }}
                    style={{
                      backgroundColor: c.accent,
                      borderRadius: radius.pill,
                      minHeight: 50,
                    }}
                    className="w-full items-center justify-center px-6"
                  >
                    <Text className="text-white text-sm font-bold">
                      {leadChannelFilter !== 'all' ? 'Show All Channels' : 'Open Channel Connections'}
                    </Text>
                  </SpringPressable>
                  <SpringPressable
                    onPress={() => {
                      safeHaptics.impact();
                      setInboxMode('actions');
                    }}
                    style={{
                      backgroundColor: c.surfaceAlt,
                      borderColor: c.border,
                      borderRadius: radius.pill,
                      minHeight: 46,
                    }}
                    className="w-full border items-center justify-center px-6"
                  >
                    <Text style={{ color: c.textPrimary }} className="text-xs font-bold">
                      View Agent Drafts ({counts.all})
                    </Text>
                  </SpringPressable>
                </View>
              </Animated.View>
            ) : (
              <ScrollView
                showsVerticalScrollIndicator={false}
                contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 16) + 96 }}
                refreshControl={
                  <RefreshControl
                    refreshing={leadsRefetching}
                    onRefresh={() => { void refetchLeads(); }}
                    tintColor={c.accent}
                    colors={[c.accent]}
                  />
                }
              >
                {leadsList.map((lead) => {
                  const meta = LEAD_STATUS_META[lead.status] || LEAD_STATUS_META.new;
                  const statusColor = c[meta.colorKey];
                  return (
                    <Pressable
                      key={lead.id}
                      onPress={() => {
                        safeHaptics.impact();
                        setSelectedLeadId(lead.id);
                        setReplySubject(`Re: ${lead.subject || 'Your enquiry'}`);
                        setReplyBody('');
                      }}
                      className="py-3.5 border-b active:opacity-75 flex-row items-start"
                      style={{ borderBottomColor: c.border }}
                    >
                      <Avatar name={lead.contact_name || lead.contact_email || 'Customer'} size={42} />
                      <View className="flex-1 ml-3">
                        <View className="flex-row items-center justify-between mb-0.5">
                          <Text style={{ color: c.textPrimary }} className="font-bold text-base flex-1 pr-2" numberOfLines={1}>
                            {lead.contact_name || lead.contact_email || lead.contact_phone || 'Customer Lead'}
                          </Text>
                          <View className="flex-row items-center">
                            {lead.primary_channel === 'email' ? (
                              <Mail size={13} color={c.textSecondary} style={{ marginRight: 4 }} />
                            ) : (
                              <MessageCircle size={13} color={c.settled} style={{ marginRight: 4 }} />
                            )}
                            <Text style={{ color: statusColor }} className="text-[13px] font-semibold">
                              {meta.label}
                            </Text>
                          </View>
                        </View>
                        <Text style={{ color: c.textSecondary }} className="text-[13px]" numberOfLines={2}>
                          {lead.summary || lead.subject}
                        </Text>
                        <Text style={{ color: c.textTertiary }} className="text-[13px] mt-1">
                          {lead.primary_channel === 'email' ? 'Email' : 'WhatsApp'} · {lead.urgency} urgency · {Math.round(Number(lead.confidence_score || 0.7) * 100)}% match
                        </Text>
                      </View>
                    </Pressable>
                  );
                })}
              </ScrollView>
            )}
          </View>
        ) : (
        <>
        {/* Scrollable Filter Chips */}
        <View style={{ height: 38 }} className="mb-2">
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            className="pl-4"
            contentContainerStyle={{ paddingRight: 24, alignItems: 'center' }}
          >
            {FILTERS.map((f) => {
              const isActive = activeFilter === f.key;
              return (
                <Pressable
                  key={f.key}
                  onPress={() => setActiveFilter(f.key)}
                  style={{
                    backgroundColor: isActive ? c.textPrimary : c.surface,
                    borderColor: isActive ? c.textPrimary : c.border,
                    height: 32,
                  }}
                  className="px-3.5 rounded-full border mr-2 active:opacity-80 flex-row items-center justify-center self-center"
                >
                  <Text
                    style={{ color: isActive ? c.bg : c.textSecondary }}
                    className="font-semibold text-xs"
                  >
                    {f.label}
                  </Text>
                  <View
                    style={{
                      backgroundColor: isActive ? c.accent : c.surfaceAlt,
                    }}
                    className="ml-1.5 px-1.5 py-0.5 rounded-full"
                  >
                    <Text
                      style={{
                        color: isActive ? '#FFFFFF' : c.textTertiary,
                      }}
                      className="text-[10px] font-bold"
                    >
                      {counts[f.key]}
                    </Text>
                  </View>
                </Pressable>
              );
            })}
          </ScrollView>
        </View>

        {/* Cards, Stack Deck, Loading Skeleton, or Empty State */}
        {isLoading && visibleCards.length === 0 ? (
          <InboxSkeleton count={5} />
        ) : visibleCards.length > 0 ? (
          viewMode === 'stack' ? (
            <View className="flex-1 px-4 pt-1" style={{ paddingBottom: Math.max(insets.bottom, 16) + 80 }}>
              <TinderCardStack
                cards={visibleCards}
                onApprove={handleApprove}
                onReject={handleReject}
                onSnooze={handleSnooze}
              />
            </View>
          ) : (
            <ScrollView
              className="flex-1 px-4 pt-2"
              contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 16) + 88 }}
              showsVerticalScrollIndicator={false}
              refreshControl={
                <RefreshControl
                  refreshing={inboxRefetching}
                  onRefresh={() => { void refetchInbox(); }}
                  tintColor={c.accent}
                  colors={[c.accent]}
                />
              }
            >
              {visibleCards.map((card: any, i: number) => (
                <Animated.View key={card.id} entering={FadeInDown.delay(i * 40).springify()}>
                  <SwipeableDraftCard
                    id={card.id}
                    type={card.type}
                    title={card.title}
                    subtitle={card.subtitle}
                    status={card.status}
                    askedPrice={card.askedPrice ?? card.offeredPrice}
                    lowestPrice={card.lowestPrice ?? card.floorPrice}
                    listPrice={card.listPrice ?? card.price}
                    onPress={() => setConfirmCard(card)}
                    onApprove={handleApprove}
                    onReject={handleReject}
                    onSnooze={handleSnooze}
                  />
                </Animated.View>
              ))}
            </ScrollView>
          )
        ) : (
          <ScrollView
            className="flex-1 px-4"
            contentContainerStyle={{
              paddingTop: 8,
              alignItems: 'center',
              paddingBottom: Math.max(insets.bottom, 16) + 88,
            }}
            showsVerticalScrollIndicator={false}
            refreshControl={
              <RefreshControl
                refreshing={inboxRefetching}
                onRefresh={() => { void refetchInbox(); }}
                tintColor={c.accent}
                colors={[c.accent]}
              />
            }
          >
            <View
              style={{ backgroundColor: c.surface, borderColor: c.border }}
              className="w-full p-5 rounded-[22px] border items-center text-center"
            >
              <View className="mb-3">
                <BeanMascot state="all_handled" size="medium" />
              </View>

              <Text style={{ color: c.textPrimary }} className="text-lg font-bold text-center mb-1">
                Nothing needs you right now
              </Text>
              <Text
                style={{ color: c.textSecondary }}
                className="text-xs text-center leading-relaxed mb-4 px-1"
              >
                I&apos;m keeping watch on your WhatsApp chats. Anything that needs your call shows up here.
              </Text>

              <View className="w-full" style={{ gap: 8 }}>
                <Pressable
                  onPress={() => router.push('/(tabs)/chats')}
                  style={{ backgroundColor: c.accent }}
                  className="py-3 px-4 rounded-xl items-center justify-center flex-row active:opacity-80"
                >
                  <MessageCircle size={15} color="#FFFFFF" />
                  <Text style={{ color: '#FFFFFF' }} className="font-bold text-xs ml-2">
                    Open Live Customer Chats →
                  </Text>
                </Pressable>

                <Pressable
                  onPress={() => router.push('/crm')}
                  style={{ backgroundColor: c.surfaceAlt, borderColor: c.border }}
                  className="py-3 px-4 rounded-xl border items-center justify-center flex-row active:opacity-80"
                >
                  <Text style={{ color: c.textPrimary }} className="font-bold text-xs">
                    Manage CRM & Inventory
                  </Text>
                </Pressable>

                <Pressable
                  onPress={async () => {
                    safeHaptics.impact();
                    try {
                      await seedMutation.mutateAsync();
                      alert.success('Drafts Loaded', 'Sample action cards added to your Inbox deck.');
                    } catch (e: any) {
                      alert.error('Could Not Load', e?.message || 'Try again in a moment.');
                    }
                  }}
                  disabled={seedMutation.isPending}
                  className="py-2.5 px-4 rounded-xl items-center justify-center flex-row active:opacity-75"
                >
                  <Sparkles size={13} color={c.accent} />
                  <Text style={{ color: c.accent }} className="font-bold text-xs ml-1.5">
                    {seedMutation.isPending ? 'Loading...' : 'Load Sample Drafts'}
                  </Text>
                </Pressable>
              </View>
            </View>
          </ScrollView>
        )}

        </>
        )}

        {/* Unified Lead Thread & Approved Reply Drawer */}
        <Modal
          visible={Boolean(selectedLeadId)}
          transparent
          animationType="slide"
          onRequestClose={() => setSelectedLeadId(null)}
        >
          <KeyboardAvoidingView
            behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
            style={{ flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(0,0,0,0.45)' }}
          >
            <Pressable style={{ flex: 1 }} onPress={() => setSelectedLeadId(null)} />
            <View
              style={{
                backgroundColor: c.surface,
                borderTopLeftRadius: radius.lg,
                borderTopRightRadius: radius.lg,
                padding: 18,
                paddingBottom: Math.max(20, insets.bottom + 14),
                maxHeight: '88%',
              }}
            >
              <View className="flex-row items-center justify-between pb-3 border-b" style={{ borderBottomColor: c.border }}>
                <View className="flex-1 pr-2">
                  <Text style={{ color: c.textPrimary }} className="text-lg font-bold" numberOfLines={1}>
                    {threadData?.lead?.contact_name || threadData?.lead?.contact_email || 'Customer Lead'}
                  </Text>
                  <Text style={{ color: c.textSecondary }} className="text-[13px]" numberOfLines={1}>
                    {threadData?.lead?.subject || threadData?.lead?.confidence_reason || 'Loading thread...'}
                  </Text>
                </View>
                <Pressable onPress={() => setSelectedLeadId(null)} className="w-11 h-11 items-center justify-center">
                  <X size={20} color={c.textSecondary} />
                </Pressable>
              </View>

              <ScrollView showsVerticalScrollIndicator={false} className="my-3">
                {/* Status Pills */}
                {threadData?.lead && (
                  <View className="flex-row flex-wrap gap-2 mb-3">
                    {(['new', 'contacted', 'in_talks', 'won', 'lost'] as const).map((st) => {
                      const active = threadData.lead.status === st;
                      return (
                        <Pressable
                          key={st}
                          onPress={() => updateLeadMutation.mutate({ leadId: threadData.lead.id, status: st })}
                          style={{ backgroundColor: active ? c.accent : c.surfaceAlt }}
                          className="px-3 py-1.5 rounded-full"
                        >
                          <Text style={{ color: active ? '#FFFFFF' : c.textSecondary }} className="text-[13px] font-semibold">
                            {LEAD_STATUS_META[st].label}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>
                )}

                {/* Messages Timeline */}
                {(threadData?.messages || []).map((m: any) => (
                  <View
                    key={m.id}
                    className="py-2.5 border-b"
                    style={{ borderBottomColor: c.border }}
                  >
                    <Text style={{ color: m.direction === 'outbound' ? c.accent : c.textSecondary }} className="text-[13px] font-bold mb-1">
                      {m.direction === 'outbound' ? 'You replied' : `${m.sender || 'Customer'} (${m.channel})`}
                    </Text>
                    <Text style={{ color: c.textPrimary }} className="text-sm leading-relaxed">
                      {m.body_text}
                    </Text>
                  </View>
                ))}

                {/* Draft & Approve Reply Box */}
                <View className="pt-3">
                  <View className="flex-row items-center justify-between mb-2">
                    <Text style={{ color: c.textPrimary }} className="text-sm font-bold">
                      Reply (sent only after your tap)
                    </Text>
                    <Pressable
                      onPress={async () => {
                        if (!selectedLeadId) return;
                        const res = await draftReplyMutation.mutateAsync({ leadId: selectedLeadId });
                        if (res.drafts[0]) {
                          setReplySubject(res.drafts[0].subject);
                          setReplyBody(res.drafts[0].body);
                        }
                      }}
                      style={{ backgroundColor: c.accentSoft }}
                      className="px-3 py-1.5 rounded-full flex-row items-center"
                    >
                      <Sparkles size={13} color={c.accent} style={{ marginRight: 5 }} />
                      <Text style={{ color: c.accent }} className="text-[13px] font-bold">
                        {draftReplyMutation.isPending ? 'Drafting...' : 'Draft with Biblo'}
                      </Text>
                    </Pressable>
                  </View>

                  {draftReplyMutation.data?.drafts && (
                    <View className="flex-row gap-2 mb-2">
                      {draftReplyMutation.data.drafts.map((d, i) => (
                        <Pressable
                          key={`${d.tone}-${i}`}
                          onPress={() => {
                            setReplySubject(d.subject);
                            setReplyBody(d.body);
                          }}
                          style={{ backgroundColor: c.surfaceAlt }}
                          className="px-3 py-1.5 rounded-full"
                        >
                          <Text style={{ color: c.textPrimary }} className="text-[13px] font-semibold capitalize">
                            {d.tone}
                          </Text>
                        </Pressable>
                      ))}
                    </View>
                  )}

                  <TextInput
                    value={replyBody}
                    onChangeText={setReplyBody}
                    multiline
                    numberOfLines={4}
                    placeholder="Write or generate a reply before sending..."
                    placeholderTextColor={c.textTertiary}
                    style={{
                      backgroundColor: c.surfaceAlt,
                      color: c.textPrimary,
                      borderRadius: radius.md,
                      minHeight: 92,
                      textAlignVertical: 'top',
                    }}
                    className="p-3 text-sm mb-3"
                  />

                  <Pressable
                    onPress={async () => {
                      if (!selectedLeadId || !replyBody.trim()) return;
                      try {
                        await sendReplyMutation.mutateAsync({
                          leadId: selectedLeadId,
                          subject: replySubject || 'Re: Your enquiry',
                          bodyText: replyBody.trim(),
                        });
                        alert.success('Reply Sent', 'Your approved message has been logged and sent.');
                        setReplyBody('');
                      } catch (e: any) {
                        alert.error('Send Failed', e?.response?.data?.reason || e?.message || 'Could not send reply.');
                      }
                    }}
                    disabled={!replyBody.trim() || sendReplyMutation.isPending}
                    style={{ backgroundColor: c.accent, opacity: !replyBody.trim() ? 0.55 : 1 }}
                    className="py-3 px-4 rounded-full flex-row items-center justify-center min-h-[46px]"
                  >
                    <Send size={15} color="#FFFFFF" style={{ marginRight: 6 }} />
                    <Text className="text-white font-bold text-[13px]">
                      {sendReplyMutation.isPending ? 'Sending...' : 'Approve & Send Reply'}
                    </Text>
                  </Pressable>
                </View>
              </ScrollView>
            </View>
          </KeyboardAvoidingView>
        </Modal>

        {/* Figma Calm 3-Beat Confirmation Sheet (Decide -> Confirm -> Record) */}
        <BottomSheetModal
          visible={Boolean(confirmCard)}
          onClose={() => setConfirmCard(null)}
          title={confirmCard?.title || 'Your call'}
          amountLabel={
            typeof (confirmCard?.askedPrice ?? confirmCard?.offeredPrice ?? confirmCard?.amount) === 'number'
              ? `₦${Number(confirmCard?.askedPrice ?? confirmCard?.offeredPrice ?? confirmCard?.amount).toLocaleString()}`
              : undefined
          }
          description={confirmCard?.subtitle}
          primaryLabel={
            typeof (confirmCard?.askedPrice ?? confirmCard?.offeredPrice ?? confirmCard?.amount) === 'number'
              ? `Approve ₦${Number(confirmCard?.askedPrice ?? confirmCard?.offeredPrice ?? confirmCard?.amount).toLocaleString()}`
              : 'Approve'
          }
          onPrimary={() => {
            if (!confirmCard) return;
            const id = confirmCard.id;
            setConfirmCard(null);
            handleApprove(id);
          }}
          secondaryLabel="Turn down instead"
          onSecondary={() => {
            if (!confirmCard) return;
            const id = confirmCard.id;
            setConfirmCard(null);
            handleReject(id);
          }}
        >
          {confirmCard &&
            typeof (confirmCard.askedPrice ?? confirmCard.offeredPrice) === 'number' &&
            typeof (confirmCard.lowestPrice ?? confirmCard.floorPrice) === 'number' &&
            typeof (confirmCard.listPrice ?? confirmCard.price) === 'number' && (
              <View className="mb-3">
                <PriceBand
                  askedPrice={confirmCard.askedPrice ?? confirmCard.offeredPrice}
                  lowestPrice={confirmCard.lowestPrice ?? confirmCard.floorPrice}
                  listPrice={confirmCard.listPrice ?? confirmCard.price}
                />
              </View>
            )}
        </BottomSheetModal>

        {/* Undo Toast - Slow, non-bouncy slide up animation */}
        {undoToast.visible && (
          <Animated.View
            entering={SlideInDown.duration(400)}
            exiting={SlideOutDown.duration(280)}
            style={{
              backgroundColor: isDark ? c.surfaceAlt : c.textPrimary,
              bottom: Math.max(insets.bottom, 16) + 76,
            }}
            className="absolute left-4 right-4 rounded-2xl flex-row items-center justify-between px-5 py-4 shadow-lg"
          >
            <Text className="text-white text-sm font-medium">
              Action applied ({undoToast.action})
            </Text>
            <Pressable
              onPress={handleUndo}
              className="flex-row items-center bg-white/10 px-3 py-1.5 rounded-full active:opacity-70"
            >
              <RotateCcw size={14} color={c.accent} />
              <Text style={{ color: c.accent }} className="text-xs font-bold uppercase tracking-wider ml-1.5">
                Undo
              </Text>
            </Pressable>
          </Animated.View>
        )}
      </View>
    </GestureHandlerRootView>
  );
}
