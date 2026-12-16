import React, { useState, useEffect } from 'react';
import { Tabs, useRouter } from 'expo-router';
import {
  Home,
  Inbox,
  MoreHorizontal,
  MessageCircle,
  ArrowLeft,
  User,
  Settings as SettingsIcon,
  Coins,
} from 'lucide-react-native';
import { View, Text, Pressable, Keyboard } from 'react-native';
import { useColorScheme } from 'nativewind';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withSequence,
  withTiming,
} from 'react-native-reanimated';
import { colors, radius } from '../../theme';
import { useChats, useInbox, useMerchantConfig } from '../../src/api/client';
import { safeHaptics } from '../../src/utils/sanitizers';
import { BeanMascot, type BeanState } from '../../src/components/BeanMascot';
import { BibloGlassSurface } from '../../src/components/BibloGlassSurface';

export type BottomTabBarProps = {
  state: any;
  descriptors?: any;
  navigation: any;
  insets?: any;
};

function useInboxBadgeCount() {
  const { data: cards } = useInbox();
  return Array.isArray(cards) ? cards.filter((c: any) => c && c.status !== 'snoozed').length : 0;
}

function useUnreadChatsCount() {
  const { data: chats } = useChats();
  return Array.isArray(chats)
    ? chats.reduce((sum: number, ch: any) => sum + (Number(ch?.unread) > 0 ? 1 : 0), 0)
    : 0;
}

function TabIcon({
  Icon,
  label,
  isFocused,
  accent,
  inactive,
  activeBg,
  badge,
  badgeBg,
}: {
  Icon: any;
  label: string;
  isFocused: boolean;
  accent: string;
  inactive: string;
  activeBg: string;
  badge?: number;
  badgeBg?: string;
}) {
  const scale = useSharedValue(1);
  const pulseScale = useSharedValue(1);

  const animatedStyle = useAnimatedStyle(() => ({
    transform: [{ scale: scale.value * pulseScale.value }],
  }));

  useEffect(() => {
    scale.value = withSpring(isFocused ? 1.04 : 1, { damping: 14, stiffness: 220 });
  }, [isFocused]);

  useEffect(() => {
    if (badge && badge > 0) {
      pulseScale.value = withSequence(
        withTiming(1.1, { duration: 180 }),
        withTiming(1, { duration: 180 }),
        withTiming(1.08, { duration: 180 }),
        withTiming(1, { duration: 180 })
      );
    }
  }, [badge]);

  return (
    <Animated.View
      style={[
        animatedStyle,
        { backgroundColor: isFocused ? activeBg : 'transparent' },
      ]}
      className="px-3.5 py-1.5 rounded-full items-center justify-center min-w-[60px]"
    >
      <View className="relative items-center justify-center">
        <Icon size={20} color={isFocused ? accent : inactive} strokeWidth={isFocused ? 2.4 : 1.9} />
        {badge && badge > 0 ? (
          <View
            style={{ backgroundColor: badgeBg || colors.light.review }}
            className="absolute -top-1.5 -right-2.5 min-w-[16px] h-4 rounded-full items-center justify-center px-1"
          >
            <Text className="text-white text-[9px] font-extrabold">{badge > 9 ? '9+' : badge}</Text>
          </View>
        ) : null}
      </View>
      <Text
        style={{
          color: isFocused ? accent : inactive,
          fontWeight: isFocused ? '700' : '600',
        }}
        className="text-[10px] mt-0.5"
        numberOfLines={1}
      >
        {label}
      </Text>
    </Animated.View>
  );
}

/**
 * Dual-set TabBar:
 * - Set 1 (!showMore): Home · Chats · Inbox · More
 * - Set 2 (showMore):  Back · Hub · Tokens · Settings
 * - Right Floating Circle: Live Biblo Sprite routing to Biblo Assistant (`/biblio-assistant`)
 */
function CustomTabBar({ state }: BottomTabBarProps) {
  const { colorScheme } = useColorScheme();
  const isDark = colorScheme === 'dark';
  const c = isDark ? colors.dark : colors.light;
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const inboxBadge = useInboxBadgeCount();
  const unreadChats = useUnreadChatsCount();
  const { data: merchantConfig } = useMerchantConfig();
  const [showMore, setShowMore] = useState(false);
  const [kbVisible, setKbVisible] = useState(false);

  useEffect(() => {
    const show = Keyboard.addListener('keyboardDidShow', () => setKbVisible(true));
    const hide = Keyboard.addListener('keyboardDidHide', () => setKbVisible(false));
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);

  if (kbVisible) return null;

  const currentRouteName = state?.routes?.[state?.index]?.name || 'index';
  const isPaused = Boolean(merchantConfig?.agent_paused || merchantConfig?.paused);

  const tabBibloState: BeanState = isPaused
    ? 'paused'
    : inboxBadge > 0
    ? 'needsYou'
    : unreadChats > 0
    ? 'working'
    : 'allHandled';

  return (
    <View
      style={{
        position: 'absolute',
        bottom: Math.max(insets.bottom, 14),
        left: 14,
        right: 14,
        height: 64,
        flexDirection: 'row',
        alignItems: 'center',
      }}
      pointerEvents="box-none"
    >
      {/* Floating Pill Container (Part 1B Liquid Glass / Biblo Glass floating nav layer) */}
      <BibloGlassSurface
        style={{
          flex: 1,
          height: '100%',
          marginRight: 10,
          borderRadius: radius.pill,
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-around',
          paddingHorizontal: 6,
          shadowColor: '#0F1115',
          shadowOffset: { width: 0, height: 8 },
          shadowOpacity: isDark ? 0.45 : 0.09,
          shadowRadius: 20,
          elevation: 6,
        }}
      >
        {!showMore ? (
          <View
            style={{ flexDirection: 'row', flex: 1, justifyContent: 'space-around', alignItems: 'center' }}
          >
            <Pressable
              onPress={() => {
                safeHaptics.impact();
                router.navigate('/(tabs)' as any);
              }}
              hitSlop={8}
              accessibilityRole="tab"
              accessibilityState={{ selected: currentRouteName === 'index' }}
            >
              <TabIcon
                Icon={Home}
                label="Home"
                isFocused={currentRouteName === 'index'}
                accent={c.accent}
                inactive={c.textTertiary}
                activeBg={c.accentSoft}
              />
            </Pressable>

            <Pressable
              onPress={() => {
                safeHaptics.impact();
                router.navigate('/(tabs)/chats' as any);
              }}
              hitSlop={8}
              accessibilityRole="tab"
              accessibilityState={{ selected: currentRouteName === 'chats' }}
            >
              <TabIcon
                Icon={MessageCircle}
                label="Chats"
                isFocused={currentRouteName === 'chats'}
                accent={c.accent}
                inactive={c.textTertiary}
                activeBg={c.accentSoft}
                badge={unreadChats}
                badgeBg={c.accent}
              />
            </Pressable>

            <Pressable
              onPress={() => {
                safeHaptics.impact();
                router.navigate('/(tabs)/inbox' as any);
              }}
              hitSlop={8}
              accessibilityRole="tab"
              accessibilityState={{ selected: currentRouteName === 'inbox' }}
            >
              <TabIcon
                Icon={Inbox}
                label="Inbox"
                isFocused={currentRouteName === 'inbox'}
                accent={c.accent}
                inactive={c.textTertiary}
                activeBg={c.accentSoft}
                badge={inboxBadge}
                badgeBg={c.review}
              />
            </Pressable>

            <Pressable
              onPress={() => {
                safeHaptics.impact();
                setShowMore(true);
              }}
              hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel="More navigation options"
            >
              <TabIcon
                Icon={MoreHorizontal}
                label="More"
                isFocused={false}
                accent={c.accent}
                inactive={c.textTertiary}
                activeBg={c.accentSoft}
              />
            </Pressable>
          </View>
        ) : (
          <View
            style={{ flexDirection: 'row', flex: 1, justifyContent: 'space-around', alignItems: 'center' }}
          >
            <Pressable onPress={() => { safeHaptics.impact(); setShowMore(false); }} hitSlop={8}>
              <TabIcon
                Icon={ArrowLeft}
                label="Back"
                isFocused={false}
                accent={c.accent}
                inactive={c.textTertiary}
                activeBg={c.accentSoft}
              />
            </Pressable>
            <Pressable
              onPress={() => {
                safeHaptics.impact();
                router.navigate('/(tabs)/profile' as any);
              }}
              hitSlop={8}
            >
              <TabIcon
                Icon={User}
                label="Profile"
                isFocused={currentRouteName === 'profile'}
                accent={c.accent}
                inactive={c.textTertiary}
                activeBg={c.accentSoft}
              />
            </Pressable>
            <Pressable
              onPress={() => {
                safeHaptics.impact();
                router.navigate('/(tabs)/more' as any);
              }}
              hitSlop={8}
            >
              <TabIcon
                Icon={MoreHorizontal}
                label="Hub"
                isFocused={currentRouteName === 'more'}
                accent={c.accent}
                inactive={c.textTertiary}
                activeBg={c.accentSoft}
              />
            </Pressable>
            <Pressable
              onPress={() => {
                safeHaptics.impact();
                router.push('/settings' as any);
              }}
              hitSlop={8}
            >
              <TabIcon
                Icon={SettingsIcon}
                label="Settings"
                isFocused={false}
                accent={c.accent}
                inactive={c.textTertiary}
                activeBg={c.accentSoft}
              />
            </Pressable>
          </View>
        )}
      </BibloGlassSurface>

      {/* Right Side Biblo Circle CTA -> Routes directly to Biblio Assistant */}
      <BibloGlassSurface
        brandTinted={inboxBadge > 0}
        style={{
          width: 58,
          height: 58,
          borderRadius: radius.pill,
          alignItems: 'center',
          justifyContent: 'center',
          shadowColor: '#0F1115',
          shadowOffset: { width: 0, height: 8 },
          shadowOpacity: isDark ? 0.45 : 0.12,
          shadowRadius: 16,
          elevation: 6,
        }}
      >
        <Pressable
          onPress={() => {
            safeHaptics.impact();
            router.push('/biblio-assistant' as any);
          }}
          accessibilityRole="button"
          accessibilityLabel="Open Biblo Assistant"
          className="w-full h-full items-center justify-center"
        >
          <BeanMascot state={tabBibloState} size="xs" />
          {inboxBadge > 0 && (
            <View
              style={{
                position: 'absolute',
                top: -2,
                right: -2,
                minWidth: 18,
                height: 18,
                borderRadius: 9,
                backgroundColor: c.accent,
                alignItems: 'center',
                justifyContent: 'center',
                paddingHorizontal: 4,
                borderWidth: 2,
                borderColor: c.bg,
              }}
            >
              <Text className="text-white text-[9px] font-extrabold">
                {inboxBadge > 9 ? '9+' : inboxBadge}
              </Text>
            </View>
          )}
        </Pressable>
      </BibloGlassSurface>
    </View>
  );
}

const renderTabBar = (props: any) => <CustomTabBar {...props} />;

export default function TabsLayout() {
  const { colorScheme } = useColorScheme();
  const c = colorScheme === 'dark' ? colors.dark : colors.light;

  return (
    <Tabs
      tabBar={renderTabBar}
      screenOptions={{
        headerShown: false,
        sceneStyle: { backgroundColor: c.bg },
      }}
    >
      <Tabs.Screen name="index" options={{ title: 'Home' }} />
      <Tabs.Screen name="chats" options={{ title: 'Chats' }} />
      <Tabs.Screen name="inbox" options={{ title: 'Inbox' }} />
      <Tabs.Screen name="more" options={{ title: 'Hub' }} />
      <Tabs.Screen name="profile" options={{ title: 'Profile' }} />
      <Tabs.Screen name="tokens" options={{ href: null, title: 'Tokens' }} />
    </Tabs>
  );
}
