import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { View, Text, ScrollView, Pressable, StatusBar, RefreshControl } from 'react-native';
import {
  Search,
  Activity,
  Sparkles,
  MessageCircle,
  Package,
  ArrowUpRight,
  ChevronRight,
  CheckCircle2,
  Pause,
  Play,
} from 'lucide-react-native';
import { useRouter } from 'expo-router';
import { useColorScheme } from 'nativewind';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Animated, { FadeInDown } from 'react-native-reanimated';
import {
  usePulseData,
  useProducts,
  useMerchantConfig,
  useUpdateMerchantConfig,
  useInbox,
  useChats,
  useVendorStatus,
} from '../../src/api/client';
import { colors, radius, shadows, typography } from '../../theme';
import { HomeSkeleton } from '../../src/components/PulsingSkeleton';
import { StatusPill } from '../../src/components/StatusPill';
import {
  BeanMascot,
  BIBLO_SPRITE_STATES,
  STATE_CONFIGS,
  type NormalizedBeanState,
} from '../../src/components/BeanMascot';
import { MarketReceipt } from '../../src/components/MarketReceipt';
import { safeHaptics } from '../../src/utils/sanitizers';

export default function CommandCenterScreen() {
  const { data, isLoading, refetch: refetchPulse } = usePulseData();
  const { data: products, refetch: refetchProducts } = useProducts();
  const { data: config, refetch: refetchConfig } = useMerchantConfig();
  const updateConfigMutation = useUpdateMerchantConfig();
  const { data: rawInbox, refetch: refetchInbox } = useInbox();
  const { data: rawChats, refetch: refetchChats } = useChats();
  const { data: vendorStatus, refetch: refetchVendorStatus } = useVendorStatus();
  const [refreshing, setRefreshing] = useState(false);

  const handleRefresh = useCallback(async () => {
    setRefreshing(true);
    try {
      await Promise.allSettled([
        refetchPulse(),
        refetchProducts(),
        refetchConfig(),
        refetchInbox(),
        refetchChats(),
        refetchVendorStatus(),
      ]);
    } finally {
      setRefreshing(false);
    }
  }, [refetchPulse, refetchProducts, refetchConfig, refetchInbox, refetchChats, refetchVendorStatus]);
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { colorScheme } = useColorScheme();
  const isDark = colorScheme === 'dark';
  const c = isDark ? colors.dark : colors.light;

  const [manualBeanState, setManualBeanState] = useState<NormalizedBeanState | null>(null);
  const [showAllStatesBar, setShowAllStatesBar] = useState(false);
  const [beatIdx, setBeatIdx] = useState(0);

  // Only treat WhatsApp as connected when live Baileys gateway / vendor session confirms 'connected'
  const isWhatsAppConnected = Boolean(
    vendorStatus
      ? vendorStatus.connected === true || vendorStatus.dbStatus === 'connected'
      : data?.whatsapp_connected
  );
  const isPaused = Boolean(config?.agent_paused || config?.paused);

  const greeting = useMemo(() => {
    const hour = new Date().getHours();
    if (hour < 12) return 'Good morning';
    if (hour < 17) return 'Good afternoon';
    return 'Good evening';
  }, []);

  const merchantName = config?.name || 'Your shop';

  const recentProducts = Array.isArray(products) ? products.slice(0, 8) : [];
  const exceptions = Array.isArray(rawInbox)
    ? rawInbox.filter((item: any) => item && item.status !== 'snoozed')
    : [];
  const chatsList = Array.isArray(rawChats) ? rawChats : [];
  const activeChatsCount = Number(data?.active_chats_count ?? chatsList.length ?? 0);
  const todayRevenue = Number(data?.revenue?.total || 0);
  const ordersCount = Number(data?.orders_count ?? data?.revenue?.orders_count ?? 0);
  const pendingPayCount = Number(data?.pending_payments_count ?? exceptions.length ?? 0);

  // Live changing states when idle so Home Biblo visibly moves & shows real actions
  const autoCyclePool = useMemo<NormalizedBeanState[]>(() => {
    if (isPaused) return ['paused'];
    if (exceptions.length > 0) return ['needsYou', 'waiting'];
    if (!isWhatsAppConnected) {
      return recentProducts.length === 0
        ? ['hello', 'waiting', 'emptyBag', 'announcing']
        : ['hello', 'waiting', 'announcing', 'gotIt'];
    }
    return ['working', 'allHandled', 'gotIt', 'announcing'];
  }, [isPaused, exceptions.length, isWhatsAppConnected, recentProducts.length]);

  useEffect(() => {
    if (manualBeanState || autoCyclePool.length <= 1) return;
    const timer = setInterval(() => {
      setBeatIdx((prev) => (prev + 1) % autoCyclePool.length);
    }, 3800);
    return () => clearInterval(timer);
  }, [manualBeanState, autoCyclePool]);

  const activeBeanState: NormalizedBeanState =
    manualBeanState || autoCyclePool[beatIdx % autoCyclePool.length] || 'hello';

  const stateActionMap: Record<
    NormalizedBeanState,
    { caption: string; ctaLabel: string; onPress: () => void }
  > = {
    hello: {
      caption: isWhatsAppConnected
        ? "Hi, I'm ready to reply to your customers while you work."
        : "Hi, I'm Biblo. Pair your WhatsApp number so I can start replying.",
      ctaLabel: isWhatsAppConnected ? 'Ask Biblo' : 'Link WhatsApp Phone',
      onPress: () =>
        isWhatsAppConnected
          ? router.push('/biblio-assistant')
          : router.push({ pathname: '/(tabs)/more', params: { openPairing: '1' } } as any),
    },
    working: {
      caption: chatsList[0]?.name
        ? `Watching WhatsApp · latest with ${chatsList[0].name}`
        : 'Checking customer messages and order alerts...',
      ctaLabel: 'Open Live Chats',
      onPress: () => router.push('/(tabs)/chats'),
    },
    needsYou: {
      caption:
        exceptions.length > 0
          ? `${exceptions.length} customer request${exceptions.length === 1 ? '' : 's'} waiting for your call.`
          : 'Waiting on your confirmation before replying.',
      ctaLabel: exceptions.length > 0 ? `Review ${exceptions.length} Waiting` : 'Open Inbox',
      onPress: () => router.push('/(tabs)/inbox'),
    },
    allHandled: {
      caption: "All caught up. I'll alert you the moment someone needs you.",
      ctaLabel: 'View Today’s Ledger',
      onPress: () => router.push('/finance'),
    },
    paused: {
      caption: "I'm paused on a quick break. Tap below whenever you want me back on.",
      ctaLabel: 'Resume Biblo',
      onPress: () => updateConfigMutation.mutate({ agent_paused: false }),
    },
    problem: {
      caption: !isWhatsAppConnected
        ? 'WhatsApp isn’t paired yet, so messages can’t reach me.'
        : 'Something needs a quick check. Tap to inspect connections.',
      ctaLabel: 'Fix Connection',
      onPress: () => router.push({ pathname: '/(tabs)/more', params: { openPairing: '1' } } as any),
    },
    announcing: {
      caption: 'Tip: broadcast top items to your WhatsApp Status automatically.',
      ctaLabel: 'Open Status & Rules',
      onPress: () => router.push('/settings'),
    },
    blankOrder: {
      caption:
        ordersCount === 0
          ? 'No paid orders written today yet. Check pending transfers or add items.'
          : `${ordersCount} orders written today. Tap to open receipts.`,
      ctaLabel: 'Open Finance & Orders',
      onPress: () => router.push('/finance'),
    },
    emptyBag: {
      caption:
        recentProducts.length === 0
          ? 'Your catalog has no products yet. Add one so I can quote buyers.'
          : `${recentProducts.length} items ready in your catalog.`,
      ctaLabel: 'Manage Catalog',
      onPress: () => router.push({ pathname: '/crm', params: { action: 'add' } } as any),
    },
    gotIt: {
      caption: 'Got it — your rules, floor prices, and bank details are locked in.',
      ctaLabel: 'Adjust Shop Rules',
      onPress: () => router.push('/settings'),
    },
    steppedBack: {
      caption: "When you reply directly in a chat, I step back and stay quiet.",
      ctaLabel: 'Check Conversation Hub',
      onPress: () => router.push('/(tabs)/chats'),
    },
    waiting: {
      caption: !isWhatsAppConnected
        ? 'Waiting for your WhatsApp phone link to start watching chats.'
        : 'Waiting on a buyer transfer or supplier restock confirmation.',
      ctaLabel: !isWhatsAppConnected ? 'Pair WhatsApp Now' : 'Check Suppliers',
      onPress: () =>
        !isWhatsAppConnected
          ? router.push({ pathname: '/(tabs)/more', params: { openPairing: '1' } } as any)
          : router.push('/suppliers'),
    },
  };

  const currentBeatMeta = stateActionMap[activeBeanState];

  const handleTogglePause = () => {
    safeHaptics.impact();
    updateConfigMutation.mutate({ agent_paused: !isPaused });
  };

  const handleHeroTap = () => {
    safeHaptics.impact();
    const currentIndex = BIBLO_SPRITE_STATES.indexOf(activeBeanState);
    const nextState = BIBLO_SPRITE_STATES[(currentIndex + 1) % BIBLO_SPRITE_STATES.length];
    setManualBeanState(nextState);
  };

  if (isLoading) {
    return (
      <View
        style={{
          backgroundColor: c.bg,
          paddingTop: Math.max(insets.top, StatusBar.currentHeight || 0) + 2,
        }}
        className="flex-1"
      >
        <HomeSkeleton />
      </View>
    );
  }

  const statusPillLabel = isPaused
    ? 'Paused'
    : exceptions.length > 0
    ? 'Needs you'
    : isWhatsAppConnected
    ? 'Working'
    : 'Not linked';

  const statusPillColor = isPaused
    ? c.textSecondary
    : exceptions.length > 0
    ? c.review
    : isWhatsAppConnected
    ? c.accent
    : c.alert;
  const statusPillBg = isPaused
    ? c.surfaceAlt
    : exceptions.length > 0
    ? c.reviewTint
    : isWhatsAppConnected
    ? c.accentSoft
    : c.alertTint;

  return (
    <ScrollView
      style={{
        backgroundColor: c.bg,
        paddingTop: Math.max(insets.top, StatusBar.currentHeight || 0) + 4,
      }}
      className="flex-1"
      contentContainerStyle={{ paddingBottom: 140 }}
      showsVerticalScrollIndicator={false}
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={() => {
            void handleRefresh();
          }}
          tintColor={c.accent}
          colors={[c.accent]}
        />
      }
    >
      {/* ── 1. Top Bar: "Your shop" + Live Pause/Resume Pill + Settings ── */}
      <View className="px-5 flex-row justify-between items-center mb-3">
        <View className="flex-1 pr-2">
          <Text style={{ color: c.textTertiary }} className="text-xs font-semibold">
            {greeting}, {config?.owner_first_name || 'Boss'}
          </Text>
          <Text style={{ color: c.textPrimary }} className="text-2xl font-extrabold tracking-tight" numberOfLines={1}>
            {merchantName}
          </Text>
        </View>

        <View className="flex-row items-center" style={{ gap: 8 }}>
          <Pressable
            onPress={handleTogglePause}
            style={{ backgroundColor: statusPillBg, borderRadius: radius.pill }}
            className="px-3.5 py-2 flex-row items-center active:opacity-80 min-h-[40px]"
            accessibilityLabel={isPaused ? 'Resume Biblo' : 'Pause Biblo'}
          >
            {isPaused ? (
              <Play size={12} color={statusPillColor} style={{ marginRight: 5 }} />
            ) : (
              <View
                style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: statusPillColor, marginRight: 6 }}
              />
            )}
            <Text style={{ color: statusPillColor }} className="text-xs font-bold">
              {statusPillLabel}
            </Text>
          </Pressable>

          <Pressable
            onPress={() => {
              safeHaptics.impact();
              router.push('/search');
            }}
            style={{ backgroundColor: c.surface, borderColor: c.border, ...shadows.sm }}
            className="w-11 h-11 rounded-full border items-center justify-center active:opacity-70"
            accessibilityRole="button"
            accessibilityLabel="Search"
          >
            <Search size={18} color={c.textPrimary} />
          </Pressable>
        </View>
      </View>

      {/* ── 2. Centered Animated Hero Biblo + Interactive Action Switcher ── */}
      <Animated.View entering={FadeInDown.delay(40).springify()} className="items-center px-5 pt-1 pb-4">
        <Pressable
          onPress={handleHeroTap}
          className="items-center active:opacity-90"
          accessibilityLabel="Tap Biblo to cycle animations and actions"
        >
          <BeanMascot
            state={activeBeanState}
            size="large"
            badgeText={
              activeBeanState === 'needsYou' && exceptions.length > 0
                ? `${exceptions.length} waiting`
                : manualBeanState
                ? STATE_CONFIGS[manualBeanState].label
                : undefined
            }
          />
        </Pressable>

        <Text
          style={{ color: c.textPrimary, ...typography.tabularNums }}
          className="text-3xl font-black tracking-tight mt-2 text-center"
        >
          {activeChatsCount > 0
            ? `${activeChatsCount} chat${activeChatsCount === 1 ? '' : 's'}`
            : exceptions.length > 0
            ? `${exceptions.length} awaiting you`
            : STATE_CONFIGS[activeBeanState].label}
        </Text>

        <Text style={{ color: c.textSecondary }} className="text-sm font-medium mt-1 text-center px-4">
          {currentBeatMeta.caption}
        </Text>

        {/* Action & Interactive Sprite Bar */}
        <View className="flex-row items-center mt-3" style={{ gap: 8 }}>
          <Pressable
            onPress={() => {
              safeHaptics.impact();
              currentBeatMeta.onPress();
            }}
            style={{ backgroundColor: c.accent, borderRadius: radius.pill, ...shadows.sm }}
            className="px-4 py-2.5 flex-row items-center active:opacity-85 min-h-[40px]"
          >
            <Text style={{ color: '#FFFFFF' }} className="text-xs font-bold">
              {currentBeatMeta.ctaLabel}
            </Text>
          </Pressable>

          <Pressable
            onPress={() => {
              safeHaptics.impact();
              setShowAllStatesBar((v) => !v);
            }}
            style={{ backgroundColor: c.surface, borderColor: c.border, borderRadius: radius.pill }}
            className="px-3.5 py-2.5 border flex-row items-center active:opacity-80 min-h-[40px]"
          >
            <Text style={{ color: c.textPrimary }} className="text-xs font-bold">
              {showAllStatesBar ? 'Hide States' : 'All 12 States'}
            </Text>
          </Pressable>

          <Pressable
            onPress={handleTogglePause}
            style={{ backgroundColor: c.surface, borderColor: c.border, borderRadius: radius.pill }}
            className="w-10 h-10 border items-center justify-center active:opacity-80"
            accessibilityLabel={isPaused ? 'Resume Biblo' : 'Pause Biblo'}
          >
            {isPaused ? <Play size={14} color={c.settled} /> : <Pause size={14} color={c.textSecondary} />}
          </Pressable>
        </View>

        {showAllStatesBar && (
          <View className="w-full mt-3">
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={{ paddingHorizontal: 4, gap: 8 }}
            >
              {manualBeanState && (
                <Pressable
                  onPress={() => {
                    safeHaptics.impact();
                    setManualBeanState(null);
                  }}
                  style={{
                    backgroundColor: c.settledTint,
                    borderColor: c.settled,
                    borderRadius: radius.pill,
                  }}
                  className="px-3 py-1.5 border justify-center"
                >
                  <Text style={{ color: c.settled }} className="text-[11px] font-bold">
                    Auto Live
                  </Text>
                </Pressable>
              )}
              {BIBLO_SPRITE_STATES.map((st) => {
                const selected = activeBeanState === st;
                return (
                  <Pressable
                    key={st}
                    onPress={() => {
                      safeHaptics.impact();
                      setManualBeanState(st);
                    }}
                    style={{
                      backgroundColor: selected ? c.accent : c.surface,
                      borderColor: selected ? c.accent : c.border,
                      borderRadius: radius.pill,
                    }}
                    className="px-3 py-1.5 border flex-row items-center"
                  >
                    <Text
                      style={{ color: selected ? '#FFFFFF' : c.textPrimary }}
                      className="text-[11px] font-bold"
                    >
                      {STATE_CONFIGS[st].label}
                    </Text>
                  </Pressable>
                );
              })}
            </ScrollView>
          </View>
        )}
      </Animated.View>

      {/* ── 3. Figma Signature Printed Market Receipt: TODAY SO FAR ── */}
      <Animated.View entering={FadeInDown.delay(80).springify()} className="mx-4 mb-4">
        <Pressable onPress={() => { safeHaptics.impact(); router.push('/finance'); }} className="active:opacity-95">
          <MarketReceipt
            header="TODAY SO FAR"
            meta={new Date().toLocaleDateString('en-NG', { weekday: 'short', day: 'numeric', month: 'short' })}
            lines={[
              { label: 'Orders written', amount: ordersCount },
              { label: 'Waiting to pay / decide', amount: pendingPayCount },
              { label: 'Revenue trend', amount: data?.revenue?.delta_label || 'Steady' },
            ]}
            totalLabel="Sales"
            totalAmount={todayRevenue}
            stamp={exceptions.length > 0 ? 'HELD' : todayRevenue > 0 ? 'PAID' : 'HANDLED'}
          />
        </Pressable>
      </Animated.View>

      {/* ── 4. Primary Action CTA when Needs You ── */}
      {exceptions.length > 0 && (
        <Animated.View entering={FadeInDown.delay(110).springify()} className="mx-4 mb-5">
          <Pressable
            onPress={() => { safeHaptics.impact(); router.push('/(tabs)/inbox'); }}
            style={{
              backgroundColor: c.accent,
              borderRadius: radius.pill,
              height: 52,
              ...shadows.md,
            }}
            className="items-center justify-center active:opacity-90"
          >
            <Text style={{ color: '#FFFFFF' }} className="text-base font-bold">
              See the {exceptions.length} that need{exceptions.length === 1 ? 's' : ''} you
            </Text>
          </Pressable>
        </Animated.View>
      )}

      {/* ── 5. Accurate WhatsApp Connection Card (Only shows Active when gateway/DB session is linked!) ── */}
      <Animated.View entering={FadeInDown.delay(130).springify()} className="mx-4 mb-5">
        <Pressable
          onPress={() => {
            safeHaptics.impact();
            router.push({ pathname: '/(tabs)/more', params: { openPairing: '1' } } as any);
          }}
          style={{
            backgroundColor: isWhatsAppConnected ? c.settledTint : c.reviewTint,
            borderColor: isWhatsAppConnected ? c.settled : c.review,
            borderRadius: radius.md,
          }}
          className="p-4 border flex-row items-center justify-between active:opacity-85"
        >
          <View className="flex-1 pr-3">
            <View className="flex-row items-center mb-1">
              <Text
                style={{ color: isWhatsAppConnected ? c.settled : c.review }}
                className="font-extrabold text-sm"
              >
                {isWhatsAppConnected ? 'WhatsApp Shop Line Active' : 'WhatsApp Not Linked'}
              </Text>
              <View
                style={{ backgroundColor: isWhatsAppConnected ? c.settled : c.review }}
                className="w-2 h-2 rounded-full ml-2"
              />
            </View>
            <Text style={{ color: c.textSecondary }} className="text-xs font-medium leading-tight">
              {isWhatsAppConnected
                ? 'I reply to buyers 24/7, write orders, and watch bank alerts.'
                : 'Tap to pair your WhatsApp number with a pairing code.'}
            </Text>
          </View>
          <View
            style={{ backgroundColor: isWhatsAppConnected ? c.settled : c.review }}
            className="w-10 h-10 rounded-full items-center justify-center"
          >
            <MessageCircle size={20} color="#FFFFFF" />
          </View>
        </Pressable>
      </Animated.View>

      {/* ── 6. Exception Queue Cards ── */}
      <Animated.View entering={FadeInDown.delay(150).springify()} className="mb-5">
        <View className="mx-4 flex-row justify-between items-center mb-3">
          <Text style={{ color: c.textPrimary }} className="text-lg font-bold tracking-tight">
            Waiting for your call
          </Text>
          <Pressable onPress={() => router.push('/(tabs)/inbox')} className="flex-row items-center active:opacity-70">
            <Text style={{ color: c.accent }} className="text-xs font-bold mr-1">
              {exceptions.length > 0 ? `Open Inbox (${exceptions.length})` : 'Open Inbox'}
            </Text>
            <ChevronRight size={14} color={c.accent} />
          </Pressable>
        </View>

        {exceptions.length > 0 ? (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} className="pl-4" contentContainerStyle={{ paddingRight: 16 }}>
            {exceptions.slice(0, 4).map((card: any, idx: number) => (
              <Pressable
                key={card.id || idx}
                onPress={() => router.push('/(tabs)/inbox')}
                style={{
                  backgroundColor: c.surface,
                  borderColor: c.border,
                  borderLeftColor: c.review,
                  borderLeftWidth: 4,
                  borderRadius: radius.md,
                  ...shadows.sm,
                }}
                className="w-80 p-5 border mr-3 justify-between active:opacity-90"
              >
                <View>
                  <View className="flex-row items-center justify-between mb-2">
                    <StatusPill label={card.type || 'Needs you'} tone="review" />
                    <Text style={{ color: c.textTertiary }} className="text-xs">
                      {card.time || 'Pending'}
                    </Text>
                  </View>
                  <Text style={{ color: c.textPrimary }} className="font-bold text-base mb-1" numberOfLines={1}>
                    {card.title || card.customerName || 'Customer Request'}
                  </Text>
                  <Text style={{ color: c.textSecondary }} className="text-xs leading-relaxed mb-3" numberOfLines={2}>
                    {card.reason || card.description || 'Price request or bank alert needs your confirmation.'}
                  </Text>
                </View>

                <View
                  style={{ backgroundColor: c.accent, borderRadius: radius.pill }}
                  className="h-10 items-center justify-center"
                >
                  <Text style={{ color: '#FFFFFF' }} className="font-bold text-xs">
                    Review Decision
                  </Text>
                </View>
              </Pressable>
            ))}
          </ScrollView>
        ) : (
          <Pressable
            onPress={() => router.push('/biblio-assistant')}
            style={{
              backgroundColor: c.settledTint,
              borderColor: c.settled,
              borderRadius: radius.md,
            }}
            className="mx-4 p-4 border flex-row items-center active:opacity-85"
          >
            <View style={{ backgroundColor: c.settled }} className="w-8 h-8 rounded-full items-center justify-center mr-3">
              <CheckCircle2 size={18} color="#FFFFFF" />
            </View>
            <View className="flex-1">
              <Text style={{ color: c.settled }} className="font-bold text-sm">
                All caught up
              </Text>
              <Text style={{ color: c.textSecondary }} className="text-xs mt-0.5">
                I’ll tell you right away if a buyer asks below your last price or needs help.
              </Text>
            </View>
            <ChevronRight size={16} color={c.settled} />
          </Pressable>
        )}
      </Animated.View>

      {/* ── 7. Biblo Shop Note ── */}
      <Animated.View entering={FadeInDown.delay(175).springify()} className="mx-4 mb-5">
        <Pressable
          onPress={() => router.push('/biblio-assistant')}
          style={{
            backgroundColor: c.surface,
            borderColor: c.border,
            borderRadius: radius.md,
            ...shadows.sm,
          }}
          className="p-4 border active:opacity-90"
        >
          <View className="flex-row items-center justify-between mb-2">
            <View className="flex-row items-center">
              <Sparkles size={16} color={c.accent} />
              <Text style={{ color: c.accent }} className="font-bold text-xs ml-2 uppercase tracking-wider">
                Biblo Shop Note
              </Text>
            </View>
            <StatusPill label={isWhatsAppConnected ? 'Live' : 'Standby'} tone={isWhatsAppConnected ? 'signal' : 'neutral'} />
          </View>
          <Text style={{ color: c.textPrimary }} className="text-sm leading-relaxed mb-3">
            {data?.market_pulse?.trend
              ? `Customers are asking for '${data.market_pulse.trend}'. Catalog prices average ₦${Number(data.market_pulse.avg_price || 0).toLocaleString()}.`
              : 'I’m answering WhatsApp chats in under 3 seconds, watching stockouts, and checking bank alerts.'}
          </Text>
          <View className="flex-row items-center">
            <Text style={{ color: c.accent }} className="text-xs font-bold mr-1">
              Chat with Biblo about your shop
            </Text>
            <ArrowUpRight size={13} color={c.accent} />
          </View>
        </Pressable>
      </Animated.View>

      {/* ── 8. Cash Flow River ── */}
      <Animated.View entering={FadeInDown.delay(195).springify()} className="mx-4 mb-5">
        <View className="flex-row justify-between items-center mb-3">
          <Text style={{ color: c.textPrimary }} className="text-lg font-bold tracking-tight">
            Money In &amp; Out
          </Text>
          <Pressable onPress={() => router.push('/finance')} className="flex-row items-center active:opacity-70">
            <Text style={{ color: c.accent }} className="text-xs font-bold mr-1">
              Open Ledger
            </Text>
            <ChevronRight size={14} color={c.accent} />
          </Pressable>
        </View>

        <Pressable
          onPress={() => router.push('/finance')}
          style={{
            backgroundColor: c.surface,
            borderColor: c.border,
            borderRadius: radius.md,
            ...shadows.sm,
          }}
          className="p-5 border flex-row justify-between items-center active:opacity-80"
        >
          <View>
            <Text style={{ color: c.settled, ...typography.tabularNums }} className="font-bold text-lg">
              +₦{todayRevenue.toLocaleString()}
            </Text>
            <Text style={{ color: c.textSecondary }} className="text-xs">
              Paid sales
            </Text>
          </View>
          <Activity size={22} color={c.textTertiary} />
          <View className="items-end">
            <Text style={{ color: c.alert, ...typography.tabularNums }} className="font-bold text-lg">
              −₦{Number(data?.supplier_outflow || 0).toLocaleString()}
            </Text>
            <Text style={{ color: c.textSecondary }} className="text-xs">
              Restocks &amp; payouts
            </Text>
          </View>
        </Pressable>
      </Animated.View>

      {/* ── 9. Live Inventory & Products Carousel ── */}
      <View className="mb-5">
        <View className="mx-4 flex-row justify-between items-center mb-3">
          <Text style={{ color: c.textPrimary }} className="text-lg font-bold tracking-tight">
            Shop Catalog
          </Text>
          <Pressable onPress={() => router.push('/crm')} className="flex-row items-center active:opacity-70">
            <Text style={{ color: c.accent }} className="text-xs font-bold mr-1">
              Manage Products
            </Text>
            <ChevronRight size={14} color={c.accent} />
          </Pressable>
        </View>

        <ScrollView horizontal showsHorizontalScrollIndicator={false} className="pl-4" contentContainerStyle={{ paddingRight: 16 }}>
          {recentProducts.length === 0 ? (
            <Pressable
              onPress={() => router.push({ pathname: '/crm', params: { action: 'add' } })}
              style={{
                backgroundColor: c.surface,
                borderColor: c.border,
                borderRadius: radius.md,
              }}
              className="w-72 p-5 border border-dashed flex-row items-center mr-4 active:opacity-70"
            >
              <View style={{ backgroundColor: c.accentSoft }} className="w-11 h-11 rounded-2xl items-center justify-center mr-3">
                <Package size={22} color={c.accent} />
              </View>
              <View className="flex-1">
                <Text style={{ color: c.textPrimary }} className="font-bold text-sm">Add First Product</Text>
                <Text style={{ color: c.textSecondary }} className="text-xs mt-0.5">Snap on WhatsApp or tap here</Text>
              </View>
            </Pressable>
          ) : (
            recentProducts.map((p: any, idx: number) => {
              const inStock = Number(p.stock ?? p.quantity ?? 0) > 0;
              const stockCount = Number(p.stock ?? p.quantity ?? 0);
              return (
                <Pressable
                  key={p.sku || p.id || idx}
                  onPress={() => router.push('/crm')}
                  style={{
                    backgroundColor: c.surface,
                    borderColor: c.border,
                    borderRadius: radius.md,
                    ...shadows.sm,
                  }}
                  className="w-56 p-4 border mr-3 justify-between active:opacity-80"
                >
                  <View>
                    <View className="flex-row items-center justify-between mb-2">
                      <StatusPill
                        label={inStock ? `${stockCount} left` : 'Sold out'}
                        tone={inStock ? 'settled' : 'alert'}
                      />
                    </View>
                    <Text style={{ color: c.textPrimary }} className="font-bold text-sm mt-1" numberOfLines={1}>
                      {p.name}
                    </Text>
                    {p.description ? (
                      <Text style={{ color: c.textTertiary }} className="text-[11px] mt-0.5" numberOfLines={1}>
                        {typeof p.description === 'string' ? p.description : p.category || ''}
                      </Text>
                    ) : null}
                  </View>

                  <View className="mt-4 pt-3 flex-row items-center justify-between border-t" style={{ borderColor: c.border }}>
                    <Text style={{ color: c.textPrimary, ...typography.tabularNums }} className="font-extrabold text-base">
                      ₦{Number(p.price || 0).toLocaleString()}
                    </Text>
                    <ArrowUpRight size={16} color={c.textTertiary} />
                  </View>
                </Pressable>
              );
            })
          )}
        </ScrollView>
      </View>
    </ScrollView>
  );
}
