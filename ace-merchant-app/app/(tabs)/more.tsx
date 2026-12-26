import React from 'react';
import { View, Text, StatusBar, Pressable, ScrollView, RefreshControl } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import {
  CreditCard,
  Users,
  ChevronRight,
  Package,
  Settings,
  Bot,
  ShieldAlert,
  WifiOff,
  RotateCcw,
} from 'lucide-react-native';
import { useColorScheme } from 'nativewind';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { colors } from '../../theme';
import { useMerchantConfig } from '../../src/api/client';
import { Avatar } from '../../src/components/Avatar';
import { ScreenHeader, HeaderIconButton } from '../../src/components/ScreenHeader';
import { ChannelConnectionsList } from '../../src/components/ChannelConnectionsList';
import { HubSkeleton } from '../../src/components/PulsingSkeleton';
import { safeHaptics } from '../../src/utils/sanitizers';

type OperationRow = {
  id: string;
  title: string;
  subtitle: string;
  icon: any;
  route: string;
  tone: 'signal' | 'accent' | 'review' | 'settled';
};

const OPERATIONS: OperationRow[] = [
  {
    id: 'biblio-assistant',
    title: 'Biblio Assistant',
    subtitle: 'Ask your store assistant about stock, orders, or replies',
    icon: Bot,
    route: '/biblio-assistant',
    tone: 'signal',
  },
  {
    id: 'crm',
    title: 'Products & Stock',
    subtitle: 'Prices, quantities, and lowest selling price',
    icon: Package,
    route: '/crm',
    tone: 'accent',
  },
  {
    id: 'finance',
    title: 'Money & Payouts',
    subtitle: 'Payments received, bank settlement, and follow-ups',
    icon: CreditCard,
    route: '/finance',
    tone: 'settled',
  },
  {
    id: 'suppliers',
    title: 'Suppliers',
    subtitle: 'Restock suppliers and purchase messages',
    icon: Users,
    route: '/suppliers',
    tone: 'accent',
  },
  {
    id: 'veto',
    title: 'Approvals & Guardrails',
    subtitle: 'Pause autopilot or review held orders',
    icon: ShieldAlert,
    route: '/veto',
    tone: 'review',
  },
  {
    id: 'settings',
    title: 'Settings',
    subtitle: 'Account, notifications, billing, developer keys, sign out',
    icon: Settings,
    route: '/settings',
    tone: 'accent',
  },
];

/**
 * Redesigned `/hub` (Part 1 — Remove the Boxes):
 * Zero card borders or stacked boxes. Hierarchy is driven cleanly by typography,
 * spacing, and thin hairline dividers, with one clear primary flow.
 */
export default function HubScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ openPairing?: string }>();
  const { colorScheme } = useColorScheme();
  const c = colorScheme === 'dark' ? colors.dark : colors.light;
  const insets = useSafeAreaInsets();

  const {
    data: merchantConfig,
    isLoading,
    isError,
    isRefetching,
    refetch,
  } = useMerchantConfig();

  if (isLoading && !merchantConfig) {
    return (
      <View style={{ backgroundColor: c.bg, paddingTop: Math.max(insets.top, StatusBar.currentHeight || 0) }} className="flex-1">
        <HubSkeleton />
      </View>
    );
  }

  const ownerFullName = [merchantConfig?.owner_first_name, merchantConfig?.owner_last_name]
    .filter(Boolean)
    .join(' ')
    .trim();
  const displayName = ownerFullName || merchantConfig?.name || 'Your Shop';
  const storeName = merchantConfig?.name || 'Complete shop setup';
  const tierLabel = String(merchantConfig?.subscription_tier || 'starter').toUpperCase();

  // Single quiet completion nudge (Part 2)
  const missingItem = !merchantConfig?.delivery_info
    ? 'Add delivery area'
    : !merchantConfig?.support_email
    ? 'Verify email'
    : !merchantConfig?.profile_photo_url
    ? 'Add shop photo'
    : null;

  const toneColor = (tone: OperationRow['tone']) => {
    if (tone === 'signal') return c.signal;
    if (tone === 'review') return c.review;
    if (tone === 'settled') return c.settled;
    return c.accent;
  };

  return (
    <View style={{ backgroundColor: c.bg }} className="flex-1">
      <ScreenHeader
        title="Hub"
        subtitle={`${storeName} · ${tierLabel}`}
        showBack={false}
        showStoreAvatar
        rightAction={
          <HeaderIconButton
            icon={<Settings size={17} color={c.textPrimary} />}
            onPress={() => router.push('/settings' as any)}
            accessibilityLabel="Open Settings"
          />
        }
      />
      <ScrollView
        className="flex-1 px-5"
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{ paddingBottom: 120 }}
        refreshControl={
          <RefreshControl refreshing={isRefetching} onRefresh={() => { void refetch(); }} tintColor={c.accent} />
        }
      >
        {/* Offline / error fallback banner (never blocks cached profile) */}
        {isError && (
          <Pressable
            onPress={() => refetch()}
            className="flex-row items-center justify-between py-2.5 border-b mb-2 min-h-[44px]"
            style={{ borderBottomColor: c.border }}
          >
            <View className="flex-row items-center flex-1 mr-2">
              <WifiOff size={15} color={c.review} style={{ marginRight: 8 }} />
              <Text style={{ color: c.review }} className="text-xs font-medium">
                {merchantConfig ? 'Offline — showing saved profile' : 'Could not load shop details'}
              </Text>
            </View>
            <View className="flex-row items-center">
              <RotateCcw size={13} color={c.accent} style={{ marginRight: 4 }} />
              <Text style={{ color: c.accent }} className="text-xs font-bold">Retry</Text>
            </View>
          </Pressable>
        )}

        {/* 1. Profile Strip (No box — clean horizontal row tapping to Profile tab) */}
        <Pressable
          onPress={() => {
            safeHaptics.impact();
            router.navigate('/(tabs)/profile' as any);
          }}
          className="flex-row items-center py-4 border-b min-h-[68px] active:opacity-70"
          style={{ borderBottomColor: c.border }}
          accessibilityRole="button"
          accessibilityLabel="Open your profile"
        >
          <Avatar
            name={displayName}
            photoUrl={merchantConfig?.profile_photo_url}
            size={48}
          />
          <View className="flex-1 ml-3.5 pr-2">
            <View className="flex-row items-center">
              <Text style={{ color: c.textPrimary }} className="font-bold text-lg mr-2" numberOfLines={1}>
                {displayName}
              </Text>
              <Text style={{ color: c.accent }} className="text-[11px] font-bold uppercase tracking-wider">
                {tierLabel}
              </Text>
            </View>
            <Text style={{ color: c.textSecondary }} className="text-[13px] mt-0.5" numberOfLines={1}>
              {storeName}
              {missingItem ? ` · ${missingItem} →` : ''}
            </Text>
          </View>
          <ChevronRight size={18} color={c.textTertiary} />
        </Pressable>

        {/* 2. Primary Focal Area: Channel Connections (shared single source of truth) */}
        <View className="pt-6 pb-2">
          <Text style={{ color: c.textTertiary }} className="text-xs font-bold uppercase tracking-wider mb-1">
            Channels
          </Text>
          <ChannelConnectionsList initialOpenPairing={params?.openPairing === '1'} />
        </View>

        {/* 3. Shop Operations List (plain ledger rows, hairline dividers, 48px+ targets) */}
        <View className="pt-6">
          <Text style={{ color: c.textTertiary }} className="text-xs font-bold uppercase tracking-wider mb-1">
            Shop & Operations
          </Text>
          {OPERATIONS.map((item, idx) => {
            const Icon = item.icon;
            const isLast = idx === OPERATIONS.length - 1;
            return (
              <Pressable
                key={item.id}
                onPress={() => {
                  safeHaptics.impact();
                  router.push(item.route as any);
                }}
                style={{ borderBottomWidth: isLast ? 0 : 1, borderBottomColor: c.border }}
                className="py-3.5 flex-row items-center min-h-[54px] active:opacity-70"
                accessibilityRole="button"
                accessibilityLabel={item.title}
              >
                <Icon size={20} color={toneColor(item.tone)} style={{ marginRight: 14 }} />
                <View className="flex-1 pr-2">
                  <Text style={{ color: c.textPrimary }} className="font-semibold text-base">
                    {item.title}
                  </Text>
                  <Text style={{ color: c.textSecondary }} className="text-[13px] mt-0.5">
                    {item.subtitle}
                  </Text>
                </View>
                <ChevronRight size={16} color={c.textTertiary} />
              </Pressable>
            );
          })}
        </View>
      </ScrollView>
    </View>
  );
}
