import React from 'react';
import { View, Text, Pressable, StatusBar } from 'react-native';
import { useRouter } from 'expo-router';
import { ArrowLeft } from 'lucide-react-native';
import { useColorScheme } from 'nativewind';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { colors, shadows } from '../../theme';
import { useMerchantConfig } from '../api/client';
import { Avatar } from './Avatar';
import { safeHaptics } from '../utils/sanitizers';

export type HeaderIconButtonProps = {
  icon: React.ReactNode;
  onPress: () => void;
  accessibilityLabel: string;
  active?: boolean;
  badge?: number;
};

/**
 * Standardized circular icon action used inside every header across the app.
 */
export function HeaderIconButton({
  icon,
  onPress,
  accessibilityLabel,
  active = false,
  badge,
}: HeaderIconButtonProps) {
  const { colorScheme } = useColorScheme();
  const c = colorScheme === 'dark' ? colors.dark : colors.light;

  return (
    <Pressable
      onPress={() => {
        safeHaptics.impact();
        onPress();
      }}
      hitSlop={8}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      style={{
        backgroundColor: active ? c.accentSoft : c.surface,
        borderColor: active ? c.accent : c.border,
        ...shadows.sm,
      }}
      className="w-10 h-10 rounded-full border items-center justify-center active:opacity-75 relative"
    >
      {icon}
      {badge && badge > 0 ? (
        <View
          style={{ backgroundColor: c.accent }}
          className="absolute -top-1 -right-1 min-w-[16px] h-4 rounded-full items-center justify-center px-1"
        >
          <Text className="text-white text-[9px] font-extrabold">{badge > 9 ? '9+' : badge}</Text>
        </View>
      ) : null}
    </Pressable>
  );
}

type Props = {
  title: string;
  subtitle?: string;
  /** Optional small eyebrow label rendered above the title (e.g. greeting on Home). */
  eyebrow?: string;
  /** Render as a bordered bar sitting flush at the top (Settings/CRM style)
   *  instead of floating over the background (tab roots / Finance style). */
  variant?: 'bar' | 'floating';
  /** Show the back arrow on the left. Set to false on top-level tab screens. */
  showBack?: boolean;
  /** Show the live merchant store photo/avatar on the left (tapping opens Profile). */
  showStoreAvatar?: boolean;
  rightAction?: React.ReactNode;
  onBack?: () => void;
};

/**
 * Single centralized header component for the entire app (both top-level tabs
 * and nested subscreens). Standardizes safe-area spacing, store avatar anchor,
 * typography hierarchy, back-button hit target, and right-side action alignment.
 */
export function ScreenHeader({
  title,
  subtitle,
  eyebrow,
  variant = 'floating',
  showBack = true,
  showStoreAvatar = false,
  rightAction,
  onBack,
}: Props) {
  const router = useRouter();
  const { colorScheme } = useColorScheme();
  const c = colorScheme === 'dark' ? colors.dark : colors.light;
  const insets = useSafeAreaInsets();
  const topPad = Math.max(insets.top, StatusBar.currentHeight || 0) + 6;
  const { data: merchantConfig } = useMerchantConfig();

  const handleBack =
    onBack ??
    (() => {
      if (router.canGoBack()) {
        router.back();
      } else {
        router.replace('/(tabs)' as any);
      }
    });

  const storeName = merchantConfig?.name || 'Biblio';
  const storePhoto = merchantConfig?.profile_photo_url || null;

  const content = (
    <View className="flex-row items-center justify-between min-h-[46px]" style={{ gap: 10 }}>
      <View className="flex-row items-center flex-1 min-w-0">
        {showBack ? (
          <Pressable
            onPress={() => {
              safeHaptics.impact();
              handleBack();
            }}
            hitSlop={10}
            className="w-10 h-10 items-center justify-center -ml-2 mr-1 rounded-full active:opacity-60"
            accessibilityLabel="Back"
          >
            <ArrowLeft size={22} color={c.textPrimary} />
          </Pressable>
        ) : null}

        {showStoreAvatar ? (
          <Pressable
            onPress={() => {
              safeHaptics.impact();
              router.navigate('/(tabs)/profile' as any);
            }}
            hitSlop={6}
            accessibilityRole="button"
            accessibilityLabel="Open store profile"
            style={{
              borderRadius: 999,
              borderWidth: 1.5,
              borderColor: c.border,
              marginRight: 11,
            }}
            className="active:opacity-75"
          >
            <Avatar name={storeName} photoUrl={storePhoto} size={38} />
          </Pressable>
        ) : null}

        <View className="flex-1 min-w-0 justify-center">
          {eyebrow ? (
            <Text
              style={{ color: c.textTertiary }}
              className="text-[11px] font-semibold leading-tight"
              numberOfLines={1}
            >
              {eyebrow}
            </Text>
          ) : null}
          <Text
            style={{ color: c.textPrimary }}
            className="text-[22px] font-extrabold tracking-tight leading-tight"
            numberOfLines={1}
          >
            {title}
          </Text>
          {subtitle ? (
            <Text
              style={{ color: c.textSecondary }}
              className="text-[12px] mt-0.5 leading-tight"
              numberOfLines={1}
            >
              {subtitle}
            </Text>
          ) : null}
        </View>
      </View>

      {rightAction ? (
        <View className="flex-row items-center shrink-0" style={{ gap: 8 }}>
          {rightAction}
        </View>
      ) : null}
    </View>
  );

  if (variant === 'bar') {
    return (
      <View
        style={{
          backgroundColor: c.surface,
          borderBottomColor: c.border,
          borderBottomWidth: 1,
          paddingTop: topPad,
        }}
        className="pb-3 px-4"
      >
        {content}
      </View>
    );
  }

  return (
    <View style={{ paddingTop: topPad }} className="px-4 pb-2.5">
      {content}
    </View>
  );
}
