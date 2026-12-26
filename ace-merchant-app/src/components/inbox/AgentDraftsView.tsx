import React, { useMemo, useState, useRef, useEffect, useCallback } from 'react';
import {
  View,
  Text,
  ScrollView,
  Pressable,
  RefreshControl,
} from 'react-native';
import {
  RotateCcw,
  MessageCircle,
  Layers,
  LayoutGrid,
  Sparkles,
} from 'lucide-react-native';
import { useColorScheme } from 'nativewind';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import Animated, { FadeInDown, SlideInDown, SlideOutDown } from 'react-native-reanimated';
import {
  useInbox,
  useExecuteInboxAction,
  useSeedInboxCards,
} from '../../api/client';
import { useAuthStore } from '../../store/authStore';
import { colors } from '../../../theme';
import { SwipeableDraftCard } from '../SwipeableDraftCard';
import { TinderCardStack } from '../TinderCardStack';
import { BeanMascot } from '../BeanMascot';
import { InboxSkeleton } from '../PulsingSkeleton';
import { BottomSheetModal } from '../BottomSheetModal';
import { PriceBand } from '../PriceBand';
import { useAlert } from '../../store/alertStore';
import { safeHaptics } from '../../utils/sanitizers';

type FilterKey = 'all' | 'priority' | 'restocks' | 'snoozed';

const FILTERS: { key: FilterKey; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'priority', label: 'Priority' },
  { key: 'restocks', label: 'Restocks' },
  { key: 'snoozed', label: 'Snoozed' },
];

export function AgentDraftsView() {
  const router = useRouter();
  const { colorScheme } = useColorScheme();
  const isDark = colorScheme === 'dark';
  const c = isDark ? colors.dark : colors.light;
  const queryClient = useQueryClient();
  const insets = useSafeAreaInsets();
  const merchantId = useAuthStore((state) => state.merchantId);
  const alert = useAlert();

  const [viewMode, setViewMode] = useState<'stack' | 'list'>('stack');
  const [activeFilter, setActiveFilter] = useState<FilterKey>('all');
  const [confirmCard, setConfirmCard] = useState<any | null>(null);
  const [undoToast, setUndoToast] = useState<{
    visible: boolean;
    action: string;
    cardId: string | null;
  }>({
    visible: false,
    action: '',
    cardId: null,
  });

  const timeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingActionRef = useRef<{
    cardId: string;
    action: 'approve' | 'reject' | 'snooze' | 'unsnooze';
    previousCards: any[];
  } | null>(null);

  const {
    data: rawCards = [],
    isLoading,
    refetch: refetchInbox,
    isRefetching: inboxRefetching,
  } = useInbox();
  const cards = useMemo(() => (Array.isArray(rawCards) ? rawCards : []), [rawCards]);
  const { mutate: executeAction } = useExecuteInboxAction();
  const seedMutation = useSeedInboxCards();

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
      priority: safe.filter(
        (item: any) => item && item.priority === 'high' && item.status !== 'snoozed'
      ).length,
      restocks: safe.filter((item: any) => item && item.type === 'restock' && item.status !== 'snoozed').length,
      snoozed: safe.filter((item: any) => item && item.status === 'snoozed').length,
    };
  }, [cards]);

  const visibleCards = useMemo(() => {
    const safe = Array.isArray(cards) ? cards : [];
    if (activeFilter === 'all') return safe.filter((item: any) => item && item.status !== 'snoozed');
    if (activeFilter === 'priority') {
      return safe.filter(
        (item: any) => item && item.priority === 'high' && item.status !== 'snoozed'
      );
    }
    if (activeFilter === 'restocks') {
      return safe.filter((item: any) => item && item.type === 'restock' && item.status !== 'snoozed');
    }
    return safe.filter((item: any) => item && item.status === 'snoozed');
  }, [cards, activeFilter]);

  const schedulePendingAction = (
    id: string,
    action: 'approve' | 'reject' | 'snooze' | 'unsnooze',
    actionLabel: string,
    nextCards: any[]
  ) => {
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
    schedulePendingAction(id, 'reject', 'Dismissed', nextCards);
  };

  const handleSnooze = (id: string) => {
    const target = cards.find((item: any) => item && item.id === id);
    const isAlreadySnoozed = target?.status === 'snoozed';

    if (isAlreadySnoozed) {
      const nextCards = cards.map((item: any) =>
        item && item.id === id ? { ...item, status: 'pending' } : item
      );
      schedulePendingAction(id, 'unsnooze', 'Restored', nextCards);
    } else {
      const nextCards = cards.map((item: any) =>
        item && item.id === id ? { ...item, status: 'snoozed' } : item
      );
      schedulePendingAction(id, 'snooze', 'Snoozed', nextCards);
    }
  };

  // Bottom clearance above the floating tab bar (height 64 + bottom inset >= 14 + breathing gap)
  const stackBottomClearance = Math.max(insets.bottom, 14) + 88;
  const listBottomClearance = Math.max(insets.bottom, 14) + 96;

  return (
    <View className="flex-1">
      {/* Row 1: Full-width filter chips (never clipped by view toggle) */}
      <View style={{ height: 36 }} className="mb-2">
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={{ paddingHorizontal: 16, gap: 6, alignItems: 'center' }}
        >
          {FILTERS.map((f) => {
            const isActive = activeFilter === f.key;
            return (
              <Pressable
                key={f.key}
                onPress={() => {
                  safeHaptics.impact();
                  setActiveFilter(f.key);
                }}
                style={{
                  backgroundColor: isActive ? c.textPrimary : c.surfaceAlt,
                  height: 32,
                }}
                className="px-3.5 rounded-full active:opacity-80 flex-row items-center justify-center"
              >
                <Text
                  style={{ color: isActive ? c.bg : c.textSecondary }}
                  className="font-semibold text-xs"
                >
                  {f.label}
                </Text>
                <View
                  style={{
                    backgroundColor: isActive ? c.accent : isDark ? 'rgba(255,255,255,0.08)' : 'rgba(15,17,21,0.06)',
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

      {/* Row 2: Queue count & clearly labeled Deck/List toggle */}
      <View className="flex-row items-center justify-between px-4 mb-2">
        <Text style={{ color: c.textTertiary }} className="text-xs font-medium">
          {visibleCards.length === 0
            ? 'No drafts in this view'
            : `${visibleCards.length} ${visibleCards.length === 1 ? 'draft' : 'drafts'} · ${viewMode === 'stack' ? 'Deck' : 'List'}`}
        </Text>

        <View
          style={{ backgroundColor: c.surfaceAlt, borderColor: c.border }}
          className="flex-row items-center p-0.5 rounded-full border"
        >
          <Pressable
            onPress={() => {
              safeHaptics.impact();
              setViewMode('stack');
            }}
            accessibilityLabel="Deck view"
            style={{ backgroundColor: viewMode === 'stack' ? c.accent : 'transparent' }}
            className="px-2.5 py-1 rounded-full flex-row items-center active:opacity-80"
          >
            <Layers size={12} color={viewMode === 'stack' ? '#FFFFFF' : c.textSecondary} />
            <Text
              style={{ color: viewMode === 'stack' ? '#FFFFFF' : c.textSecondary }}
              className="text-[11px] font-bold ml-1"
            >
              Cards
            </Text>
          </Pressable>
          <Pressable
            onPress={() => {
              safeHaptics.impact();
              setViewMode('list');
            }}
            accessibilityLabel="List view"
            style={{ backgroundColor: viewMode === 'list' ? c.accent : 'transparent' }}
            className="px-2.5 py-1 rounded-full flex-row items-center active:opacity-80"
          >
            <LayoutGrid size={12} color={viewMode === 'list' ? '#FFFFFF' : c.textSecondary} />
            <Text
              style={{ color: viewMode === 'list' ? '#FFFFFF' : c.textSecondary }}
              className="text-[11px] font-bold ml-1"
            >
              List
            </Text>
          </Pressable>
        </View>
      </View>

      {/* Main Content */}
      {isLoading && visibleCards.length === 0 ? (
        <InboxSkeleton count={5} />
      ) : visibleCards.length > 0 ? (
        viewMode === 'stack' ? (
          <View className="flex-1 px-4" style={{ paddingBottom: stackBottomClearance }}>
            <TinderCardStack
              key={`${activeFilter}-stack`}
              cards={visibleCards}
              onApprove={handleApprove}
              onReject={handleReject}
              onSnooze={handleSnooze}
              onInspect={(card) => setConfirmCard(card)}
            />
          </View>
        ) : (
          <ScrollView
            className="flex-1 px-4 pt-1"
            contentContainerStyle={{ paddingBottom: listBottomClearance }}
            showsVerticalScrollIndicator={false}
            refreshControl={
              <RefreshControl
                refreshing={inboxRefetching}
                onRefresh={() => {
                  void refetchInbox();
                }}
                tintColor={c.accent}
                colors={[c.accent]}
              />
            }
          >
            {visibleCards.map((card: any, i: number) => (
              <Animated.View key={card.id} entering={FadeInDown.delay(i * 35).springify()}>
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
            flexGrow: 1,
            justifyContent: 'center',
            alignItems: 'center',
            paddingBottom: listBottomClearance,
          }}
          showsVerticalScrollIndicator={false}
          refreshControl={
            <RefreshControl
              refreshing={inboxRefetching}
              onRefresh={() => {
                void refetchInbox();
              }}
              tintColor={c.accent}
              colors={[c.accent]}
            />
          }
        >
          <View className="w-full px-4 items-center">
            <View className="mb-4">
              <BeanMascot state="all_handled" size="large" />
            </View>
            <Text style={{ color: c.textPrimary }} className="text-xl font-extrabold tracking-tight text-center mb-2">
              {activeFilter === 'all'
                ? 'Nothing needs you right now'
                : activeFilter === 'restocks'
                ? 'No restock drafts'
                : activeFilter === 'snoozed'
                ? 'No snoozed drafts'
                : 'No high-priority drafts'}
            </Text>
            <Text
              style={{ color: c.textSecondary }}
              className="text-sm text-center leading-relaxed max-w-[290px] mb-6"
            >
              {activeFilter === 'all'
                ? "I'm keeping watch on your WhatsApp chats. Anything that needs your call shows up here."
                : 'Switch back to All to review the rest of your queued agent drafts.'}
            </Text>

            <View className="w-full max-w-[280px]" style={{ gap: 10 }}>
              {activeFilter !== 'all' ? (
                <Pressable
                  onPress={() => {
                    safeHaptics.impact();
                    setActiveFilter('all');
                  }}
                  style={{ backgroundColor: c.accent, minHeight: 48 }}
                  className="w-full px-6 rounded-full items-center justify-center active:opacity-85"
                >
                  <Text style={{ color: '#FFFFFF' }} className="font-bold text-sm">
                    Show All Drafts ({counts.all})
                  </Text>
                </Pressable>
              ) : (
                <Pressable
                  onPress={() => router.push('/(tabs)/chats')}
                  style={{ backgroundColor: c.accent, minHeight: 48 }}
                  className="w-full px-6 rounded-full items-center justify-center flex-row active:opacity-85"
                >
                  <MessageCircle size={16} color="#FFFFFF" />
                  <Text style={{ color: '#FFFFFF' }} className="font-bold text-sm ml-2">
                    Open Live Chats
                  </Text>
                </Pressable>
              )}

              <Pressable
                onPress={() => router.push('/crm')}
                style={{ backgroundColor: c.surfaceAlt, borderColor: c.border, minHeight: 44 }}
                className="w-full px-6 rounded-full border items-center justify-center active:opacity-80"
              >
                <Text style={{ color: c.textPrimary }} className="font-bold text-xs">
                  Manage CRM & Inventory
                </Text>
              </Pressable>

              {__DEV__ && activeFilter === 'all' && (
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
                  className="py-2 px-4 rounded-full items-center justify-center flex-row active:opacity-75"
                >
                  <Sparkles size={13} color={c.accent} />
                  <Text style={{ color: c.accent }} className="font-bold text-xs ml-1.5">
                    {seedMutation.isPending ? 'Loading...' : 'Load Sample Drafts'}
                  </Text>
                </Pressable>
              )}
            </View>
          </View>
        </ScrollView>
      )}

      {/* Confirmation Sheet */}
      <BottomSheetModal
        visible={Boolean(confirmCard)}
        onClose={() => setConfirmCard(null)}
        title={confirmCard?.title || 'Your call'}
        amountLabel={
          typeof (confirmCard?.askedPrice ?? confirmCard?.offeredPrice ?? confirmCard?.amount) === 'number'
            ? `₦${Number(
                confirmCard?.askedPrice ?? confirmCard?.offeredPrice ?? confirmCard?.amount
              ).toLocaleString()}`
            : undefined
        }
        description={confirmCard?.subtitle}
        primaryLabel={
          typeof (confirmCard?.askedPrice ?? confirmCard?.offeredPrice ?? confirmCard?.amount) === 'number'
            ? `Approve ₦${Number(
                confirmCard?.askedPrice ?? confirmCard?.offeredPrice ?? confirmCard?.amount
              ).toLocaleString()}`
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

      {/* Undo Toast sitting cleanly above the floating tab bar */}
      {undoToast.visible && (
        <Animated.View
          entering={SlideInDown.duration(300)}
          exiting={SlideOutDown.duration(220)}
          style={{
            backgroundColor: isDark ? c.surfaceAlt : c.textPrimary,
            bottom: Math.max(insets.bottom, 14) + 86,
            zIndex: 50,
          }}
          className="absolute left-4 right-4 rounded-2xl flex-row items-center justify-between px-4 py-3.5 shadow-lg"
        >
          <Text className="text-white text-sm font-medium">
            {undoToast.action}
          </Text>
          <Pressable
            onPress={handleUndo}
            className="flex-row items-center bg-white/15 px-3 py-1.5 rounded-full active:opacity-70"
          >
            <RotateCcw size={13} color={c.accent} />
            <Text
              style={{ color: isDark ? c.accent : '#93B4FF' }}
              className="text-xs font-bold uppercase tracking-wider ml-1.5"
            >
              Undo
            </Text>
          </Pressable>
        </Animated.View>
      )}
    </View>
  );
}
