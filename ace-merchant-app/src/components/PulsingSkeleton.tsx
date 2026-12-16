import React, { useEffect } from 'react';
import { View, StyleProp, ViewStyle } from 'react-native';
import Animated, {
  useSharedValue,
  useAnimatedStyle,
  withRepeat,
  withSequence,
  withTiming,
  useReducedMotion,
  Easing,
  type SharedValue,
} from 'react-native-reanimated';
import { useColorScheme } from 'nativewind';
import { colors } from '../../theme';

/**
 * Single shared pulse driver per screen (Part 1C: one native-driven SharedValue
 * per screen instead of one animation per placeholder, respecting Reduce Motion).
 */
export function useSharedSkeletonOpacity(): SharedValue<number> {
  const reducedMotion = useReducedMotion();
  const opacity = useSharedValue(reducedMotion ? 0.55 : 0.35);

  useEffect(() => {
    if (reducedMotion) {
      opacity.value = 0.55;
      return;
    }
    opacity.value = withRepeat(
      withSequence(
        withTiming(0.75, { duration: 850, easing: Easing.inOut(Easing.ease) }),
        withTiming(0.35, { duration: 850, easing: Easing.inOut(Easing.ease) }),
      ),
      -1,
      true,
    );
  }, [opacity, reducedMotion]);

  return opacity;
}

interface PulsingSkeletonItemProps {
  width?: number | string;
  height?: number | string;
  borderRadius?: number;
  style?: StyleProp<ViewStyle>;
  className?: string;
  sharedOpacity?: SharedValue<number>;
}

export function PulsingSkeletonItem({
  width = '100%',
  height = 20,
  borderRadius = 10,
  style,
  className,
  sharedOpacity,
}: PulsingSkeletonItemProps) {
  const { colorScheme } = useColorScheme();
  const isDark = colorScheme === 'dark';
  const reducedMotion = useReducedMotion();
  const fallbackOpacity = useSharedValue(reducedMotion ? 0.55 : 0.45);
  const driver = sharedOpacity ?? fallbackOpacity;

  useEffect(() => {
    if (sharedOpacity || reducedMotion) return;
    fallbackOpacity.value = withRepeat(
      withSequence(
        withTiming(0.75, { duration: 850, easing: Easing.inOut(Easing.ease) }),
        withTiming(0.35, { duration: 850, easing: Easing.inOut(Easing.ease) }),
      ),
      -1,
      true,
    );
  }, [fallbackOpacity, reducedMotion, sharedOpacity]);

  const animatedStyle = useAnimatedStyle(() => ({
    opacity: driver.value,
  }));

  return (
    <Animated.View
      style={[
        {
          width: width as any,
          height: height as any,
          borderRadius,
          backgroundColor: isDark ? '#23272F' : '#E2E4EA',
        },
        animatedStyle,
        style,
      ]}
      className={className}
    />
  );
}

/** Custom skeleton matching `/hub` (no boxes — profile strip + channels + list rows). */
export function HubSkeleton() {
  const { colorScheme } = useColorScheme();
  const c = colorScheme === 'dark' ? colors.dark : colors.light;
  const opacity = useSharedSkeletonOpacity();

  return (
    <View
      style={{ backgroundColor: c.bg }}
      className="flex-1 px-5 pt-6"
      accessibilityLiveRegion="polite"
      accessibilityLabel="Loading Hub"
    >
      {/* Profile strip */}
      <View className="flex-row items-center pb-5 border-b" style={{ borderBottomColor: c.border }}>
        <PulsingSkeletonItem width={48} height={48} borderRadius={24} sharedOpacity={opacity} style={{ marginRight: 14 }} />
        <View style={{ flex: 1, gap: 8 }}>
          <PulsingSkeletonItem width="55%" height={18} borderRadius={8} sharedOpacity={opacity} />
          <PulsingSkeletonItem width="75%" height={12} borderRadius={6} sharedOpacity={opacity} />
        </View>
      </View>

      {/* Channel rows */}
      <View className="pt-5 pb-3">
        <PulsingSkeletonItem width={90} height={11} borderRadius={5} sharedOpacity={opacity} style={{ marginBottom: 12 }} />
        {[0, 1, 2, 3].map((i) => (
          <View key={i} className="flex-row items-center justify-between py-3.5 border-b" style={{ borderBottomColor: c.border }}>
            <View className="flex-row items-center" style={{ gap: 10, flex: 1 }}>
              <PulsingSkeletonItem width={10} height={10} borderRadius={5} sharedOpacity={opacity} />
              <PulsingSkeletonItem width={`${42 + (i % 2) * 18}%`} height={15} borderRadius={7} sharedOpacity={opacity} />
            </View>
            <PulsingSkeletonItem width={72} height={20} borderRadius={10} sharedOpacity={opacity} />
          </View>
        ))}
      </View>

      {/* Operations rows */}
      <View className="pt-4">
        <PulsingSkeletonItem width={110} height={11} borderRadius={5} sharedOpacity={opacity} style={{ marginBottom: 12 }} />
        {[0, 1, 2, 3, 4].map((i) => (
          <View key={i} className="flex-row items-center py-3.5 border-b" style={{ borderBottomColor: c.border }}>
            <PulsingSkeletonItem width={22} height={22} borderRadius={6} sharedOpacity={opacity} style={{ marginRight: 14 }} />
            <View style={{ flex: 1, gap: 6 }}>
              <PulsingSkeletonItem width={`${48 + (i % 3) * 14}%`} height={15} borderRadius={7} sharedOpacity={opacity} />
              <PulsingSkeletonItem width="70%" height={11} borderRadius={5} sharedOpacity={opacity} />
            </View>
          </View>
        ))}
      </View>
    </View>
  );
}

/** Custom skeleton matching Home Command Center (greeting + figures + attention rows). */
export function HomeSkeleton() {
  const { colorScheme } = useColorScheme();
  const c = colorScheme === 'dark' ? colors.dark : colors.light;
  const opacity = useSharedSkeletonOpacity();

  return (
    <View
      style={{ backgroundColor: c.bg }}
      className="flex-1 px-5 pt-6"
      accessibilityLiveRegion="polite"
      accessibilityLabel="Loading Home"
    >
      <View className="flex-row justify-between items-center mb-6">
        <PulsingSkeletonItem width={130} height={32} borderRadius={16} sharedOpacity={opacity} />
        <PulsingSkeletonItem width={42} height={42} borderRadius={21} sharedOpacity={opacity} />
      </View>

      {/* Greeting + figures */}
      <View className="items-center mb-6" style={{ gap: 10 }}>
        <PulsingSkeletonItem width={96} height={96} borderRadius={48} sharedOpacity={opacity} />
        <PulsingSkeletonItem width="58%" height={20} borderRadius={8} sharedOpacity={opacity} />
        <PulsingSkeletonItem width="40%" height={14} borderRadius={6} sharedOpacity={opacity} />
      </View>

      <View className="flex-row justify-between py-4 border-y mb-5" style={{ borderColor: c.border }}>
        <PulsingSkeletonItem width="28%" height={36} borderRadius={8} sharedOpacity={opacity} />
        <PulsingSkeletonItem width="28%" height={36} borderRadius={8} sharedOpacity={opacity} />
        <PulsingSkeletonItem width="28%" height={36} borderRadius={8} sharedOpacity={opacity} />
      </View>

      {[0, 1, 2].map((i) => (
        <View key={i} className="py-3.5 border-b" style={{ borderBottomColor: c.border, gap: 8 }}>
          <PulsingSkeletonItem width={`${60 + (i % 2) * 20}%`} height={15} borderRadius={7} sharedOpacity={opacity} />
          <PulsingSkeletonItem width="82%" height={12} borderRadius={6} sharedOpacity={opacity} />
        </View>
      ))}
    </View>
  );
}

/** Custom skeleton matching Inbox exception rows. */
export function InboxSkeleton({ count = 5 }: { count?: number }) {
  const { colorScheme } = useColorScheme();
  const c = colorScheme === 'dark' ? colors.dark : colors.light;
  const opacity = useSharedSkeletonOpacity();

  return (
    <View
      style={{ backgroundColor: c.bg }}
      className="flex-1 px-4 pt-3"
      accessibilityLiveRegion="polite"
      accessibilityLabel="Loading Inbox"
    >
      <View className="flex-row mb-4" style={{ gap: 8 }}>
        <PulsingSkeletonItem width={64} height={30} borderRadius={15} sharedOpacity={opacity} />
        <PulsingSkeletonItem width={82} height={30} borderRadius={15} sharedOpacity={opacity} />
        <PulsingSkeletonItem width={74} height={30} borderRadius={15} sharedOpacity={opacity} />
      </View>
      {Array.from({ length: count }).map((_, idx) => (
        <View key={idx} className="py-4 border-b" style={{ borderBottomColor: c.border, gap: 8 }}>
          <View className="flex-row justify-between items-center">
            <PulsingSkeletonItem width={`${45 + (idx % 3) * 14}%`} height={16} borderRadius={7} sharedOpacity={opacity} />
            <PulsingSkeletonItem width={54} height={18} borderRadius={9} sharedOpacity={opacity} />
          </View>
          <PulsingSkeletonItem width="88%" height={13} borderRadius={6} sharedOpacity={opacity} />
          <PulsingSkeletonItem width="62%" height={13} borderRadius={6} sharedOpacity={opacity} />
        </View>
      ))}
    </View>
  );
}

/** Custom skeleton matching Inventory & Products (thumbnail, name, price, stock). */
export function InventorySkeleton({ count = 6 }: { count?: number }) {
  const { colorScheme } = useColorScheme();
  const c = colorScheme === 'dark' ? colors.dark : colors.light;
  const opacity = useSharedSkeletonOpacity();

  return (
    <View
      style={{ backgroundColor: c.bg }}
      className="flex-1 px-4 pt-4"
      accessibilityLiveRegion="polite"
      accessibilityLabel="Loading Inventory"
    >
      <PulsingSkeletonItem width="100%" height={44} borderRadius={12} sharedOpacity={opacity} style={{ marginBottom: 16 }} />
      {Array.from({ length: count }).map((_, idx) => (
        <View key={idx} className="flex-row items-center py-3.5 border-b" style={{ borderBottomColor: c.border }}>
          <PulsingSkeletonItem width={48} height={48} borderRadius={10} sharedOpacity={opacity} style={{ marginRight: 12 }} />
          <View className="flex-1" style={{ gap: 6 }}>
            <PulsingSkeletonItem width={`${55 + (idx % 3) * 12}%`} height={15} borderRadius={7} sharedOpacity={opacity} />
            <PulsingSkeletonItem width="45%" height={12} borderRadius={6} sharedOpacity={opacity} />
          </View>
          <PulsingSkeletonItem width={60} height={16} borderRadius={6} sharedOpacity={opacity} />
        </View>
      ))}
    </View>
  );
}

/** Custom skeleton matching Finance & Orders (totals header + ledger rows). */
export function FinanceSkeleton({ count = 6 }: { count?: number }) {
  const { colorScheme } = useColorScheme();
  const c = colorScheme === 'dark' ? colors.dark : colors.light;
  const opacity = useSharedSkeletonOpacity();

  return (
    <View
      style={{ backgroundColor: c.bg }}
      className="flex-1 px-4 pt-4"
      accessibilityLiveRegion="polite"
      accessibilityLabel="Loading Finance"
    >
      <View className="pb-5 mb-4 border-b" style={{ borderBottomColor: c.border, gap: 10 }}>
        <PulsingSkeletonItem width="38%" height={12} borderRadius={6} sharedOpacity={opacity} />
        <PulsingSkeletonItem width="55%" height={28} borderRadius={8} sharedOpacity={opacity} />
      </View>
      {Array.from({ length: count }).map((_, idx) => (
        <View key={idx} className="flex-row items-center justify-between py-3.5 border-b" style={{ borderBottomColor: c.border }}>
          <View style={{ flex: 1, gap: 6 }}>
            <PulsingSkeletonItem width={`${50 + (idx % 3) * 14}%`} height={15} borderRadius={7} sharedOpacity={opacity} />
            <PulsingSkeletonItem width="36%" height={11} borderRadius={5} sharedOpacity={opacity} />
          </View>
          <PulsingSkeletonItem width={76} height={16} borderRadius={6} sharedOpacity={opacity} />
        </View>
      ))}
    </View>
  );
}

/** Custom skeleton matching Profile (avatar + You / Business / Biblo sections). */
export function ProfileSkeleton() {
  const { colorScheme } = useColorScheme();
  const c = colorScheme === 'dark' ? colors.dark : colors.light;
  const opacity = useSharedSkeletonOpacity();

  return (
    <View
      style={{ backgroundColor: c.bg }}
      className="flex-1 px-5 pt-6"
      accessibilityLiveRegion="polite"
      accessibilityLabel="Loading Profile"
    >
      <View className="flex-row items-center pb-6 border-b" style={{ borderBottomColor: c.border }}>
        <PulsingSkeletonItem width={72} height={72} borderRadius={36} sharedOpacity={opacity} style={{ marginRight: 16 }} />
        <View style={{ flex: 1, gap: 8 }}>
          <PulsingSkeletonItem width="55%" height={20} borderRadius={8} sharedOpacity={opacity} />
          <PulsingSkeletonItem width="45%" height={13} borderRadius={6} sharedOpacity={opacity} />
        </View>
      </View>
      {[0, 1, 2, 3, 4].map((i) => (
        <View key={i} className="py-4 border-b" style={{ borderBottomColor: c.border, gap: 8 }}>
          <PulsingSkeletonItem width="30%" height={11} borderRadius={5} sharedOpacity={opacity} />
          <PulsingSkeletonItem width="72%" height={16} borderRadius={7} sharedOpacity={opacity} />
        </View>
      ))}
    </View>
  );
}

/** Kept exported for backward compatibility; now routes to HomeSkeleton. */
export function BentoGridSkeleton() {
  return <HomeSkeleton />;
}

export function ChatLoadSkeleton() {
  const opacity = useSharedSkeletonOpacity();

  return (
    <View style={{ padding: 16, gap: 16 }} accessibilityLiveRegion="polite" accessibilityLabel="Loading conversation">
      <View style={{ flexDirection: 'row', gap: 10, alignItems: 'flex-end' }}>
        <PulsingSkeletonItem width={34} height={34} borderRadius={17} sharedOpacity={opacity} />
        <PulsingSkeletonItem width="68%" height={52} borderRadius={18} sharedOpacity={opacity} />
      </View>
      <View style={{ flexDirection: 'row', gap: 10, alignItems: 'flex-end', justifyContent: 'flex-end' }}>
        <PulsingSkeletonItem width="55%" height={40} borderRadius={18} sharedOpacity={opacity} />
      </View>
      <View style={{ flexDirection: 'row', gap: 10, alignItems: 'flex-end' }}>
        <PulsingSkeletonItem width={34} height={34} borderRadius={17} sharedOpacity={opacity} />
        <PulsingSkeletonItem width="75%" height={64} borderRadius={18} sharedOpacity={opacity} />
      </View>
      <View style={{ flexDirection: 'row', gap: 10, alignItems: 'flex-end', justifyContent: 'flex-end' }}>
        <PulsingSkeletonItem width="42%" height={40} borderRadius={18} sharedOpacity={opacity} />
      </View>
      <View style={{ flexDirection: 'row', gap: 10, alignItems: 'flex-end' }}>
        <PulsingSkeletonItem width={34} height={34} borderRadius={17} sharedOpacity={opacity} />
        <PulsingSkeletonItem width="60%" height={44} borderRadius={18} sharedOpacity={opacity} />
      </View>
    </View>
  );
}

export function NotificationSkeleton({ count = 4 }: { count?: number }) {
  const { colorScheme } = useColorScheme();
  const c = colorScheme === 'dark' ? colors.dark : colors.light;
  const opacity = useSharedSkeletonOpacity();

  return (
    <View style={{ gap: 4 }} accessibilityLiveRegion="polite" accessibilityLabel="Loading notifications">
      {Array.from({ length: count }).map((_, idx) => (
        <View
          key={idx}
          style={{
            paddingVertical: 14,
            gap: 8,
            borderBottomWidth: 1,
            borderBottomColor: c.border,
          }}
        >
          <View style={{ flexDirection: 'row', gap: 10, alignItems: 'center' }}>
            <PulsingSkeletonItem width={32} height={32} borderRadius={16} sharedOpacity={opacity} />
            <View style={{ flex: 1, gap: 6 }}>
              <PulsingSkeletonItem width={`${55 + (idx % 3) * 10}%`} height={14} borderRadius={7} sharedOpacity={opacity} />
              <PulsingSkeletonItem width="30%" height={11} borderRadius={5} sharedOpacity={opacity} />
            </View>
          </View>
          <PulsingSkeletonItem width="90%" height={12} borderRadius={6} sharedOpacity={opacity} />
        </View>
      ))}
    </View>
  );
}

export function InlineLoadingDots({ color = '#FFFFFF', size = 6 }: { color?: string; size?: number }) {
  const reducedMotion = useReducedMotion();
  const op1 = useSharedValue(reducedMotion ? 0.7 : 0.3);
  const op2 = useSharedValue(reducedMotion ? 0.7 : 0.3);
  const op3 = useSharedValue(reducedMotion ? 0.7 : 0.3);

  useEffect(() => {
    if (reducedMotion) return;
    const delay = 220;
    op1.value = withRepeat(
      withSequence(withTiming(1, { duration: 350 }), withTiming(0.3, { duration: 350 })),
      -1,
      false,
    );
    const t2 = setTimeout(() => {
      op2.value = withRepeat(
        withSequence(withTiming(1, { duration: 350 }), withTiming(0.3, { duration: 350 })),
        -1,
        false,
      );
    }, delay);
    const t3 = setTimeout(() => {
      op3.value = withRepeat(
        withSequence(withTiming(1, { duration: 350 }), withTiming(0.3, { duration: 350 })),
        -1,
        false,
      );
    }, delay * 2);
    return () => {
      clearTimeout(t2);
      clearTimeout(t3);
    };
  }, [reducedMotion]);

  const s1 = useAnimatedStyle(() => ({ opacity: op1.value }));
  const s2 = useAnimatedStyle(() => ({ opacity: op2.value }));
  const s3 = useAnimatedStyle(() => ({ opacity: op3.value }));

  const dot = {
    width: size,
    height: size,
    borderRadius: size / 2,
    backgroundColor: color,
    marginHorizontal: 2,
  };

  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', height: 20 }}>
      <Animated.View style={[dot, s1]} />
      <Animated.View style={[dot, s2]} />
      <Animated.View style={[dot, s3]} />
    </View>
  );
}

export function SearchSkeleton({ count = 6 }: { count?: number }) {
  const { colorScheme } = useColorScheme();
  const c = colorScheme === 'dark' ? colors.dark : colors.light;
  const opacity = useSharedSkeletonOpacity();

  return (
    <View className="py-2" accessibilityLiveRegion="polite" accessibilityLabel="Loading list">
      {Array.from({ length: count }).map((_, idx) => (
        <View
          key={idx}
          className="flex-row items-center py-4 border-b"
          style={{ borderBottomColor: c.border }}
        >
          <PulsingSkeletonItem width={42} height={42} borderRadius={21} sharedOpacity={opacity} style={{ marginRight: 14 }} />
          <View className="flex-1" style={{ gap: 8 }}>
            <PulsingSkeletonItem width={`${65 + (idx % 3) * 10}%`} height={16} borderRadius={8} sharedOpacity={opacity} />
            <PulsingSkeletonItem width={`${40 + (idx % 2) * 15}%`} height={12} borderRadius={6} sharedOpacity={opacity} />
          </View>
        </View>
      ))}
    </View>
  );
}
