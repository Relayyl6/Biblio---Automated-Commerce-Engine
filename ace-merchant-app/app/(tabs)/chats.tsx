import React, { useState, useMemo } from 'react';
import { View, Text, ScrollView, Pressable, RefreshControl } from 'react-native';
import { useRouter } from 'expo-router';
import { Filter, AlertTriangle, RefreshCw } from 'lucide-react-native';
import { useColorScheme } from 'nativewind';
import Animated, { FadeInDown } from 'react-native-reanimated';
import { useChats } from '../../src/api/client';
import { colors, radius, shadows } from '../../theme';
import { ScreenHeader } from '../../src/components/ScreenHeader';
import { SearchBar } from '../../src/components/SearchBar';
import { EmptyState } from '../../src/components/EmptyState';
import { SearchSkeleton } from '../../src/components/PulsingSkeleton';
import { StatusPill } from '../../src/components/StatusPill';
import { BeanMascot } from '../../src/components/BeanMascot';
import { Avatar } from '../../src/components/Avatar';
import { safeHaptics } from '../../src/utils/sanitizers';

export default function ChatsTabScreen() {
  const router = useRouter();
  const { data: chats, isLoading, isError, refetch, isRefetching } = useChats();
  const { colorScheme } = useColorScheme();
  const isDark = colorScheme === 'dark';
  const c = isDark ? colors.dark : colors.light;
  const [query, setQuery] = useState('');
  const [activeFilter, setActiveFilter] = useState<'all' | 'unread' | 'takeover'>('all');

  const unreadCount = useMemo(() => (Array.isArray(chats) ? chats : []).filter((ch: any) => Number(ch?.unread) > 0).length, [chats]);
  const takeoverCount = useMemo(() => (Array.isArray(chats) ? chats : []).filter((ch: any) => ch?.isHumanOverride).length, [chats]);

  const cycleFilter = () => {
    safeHaptics.impact();
    setActiveFilter(prev => {
      if (prev === 'all') return 'unread';
      if (prev === 'unread') return 'takeover';
      return 'all';
    });
  };

  const filteredChats = useMemo(() => {
    if (!Array.isArray(chats)) return [];
    return chats.filter((chat: any) => {
      if (!chat) return false;
      const matchesQuery = !query ||
        chat.name?.toLowerCase().includes(query.toLowerCase()) ||
        chat.message?.toLowerCase().includes(query.toLowerCase());

      if (!matchesQuery) return false;
      if (activeFilter === 'unread') return Number(chat.unread) > 0;
      if (activeFilter === 'takeover') return !!chat.isHumanOverride;
      return true;
    });
  }, [chats, query, activeFilter]);

  if (isLoading) {
    return (
      <View style={{ backgroundColor: c.bg }} className="flex-1 px-4 pt-12">
        <SearchSkeleton count={7} />
      </View>
    );
  }

  return (
    <View style={{ backgroundColor: c.bg }} className="flex-1">
      <ScreenHeader
        title="Conversation Hub"
        rightAction={
          <View className="flex-row items-center gap-2">
            <Pressable
              onPress={() => router.push('/biblio-assistant')}
              style={{
                backgroundColor: c.accentSoft,
                borderColor: c.accent,
                ...shadows.sm,
              }}
              className="pl-1.5 pr-3 py-1 rounded-full border flex-row items-center active:opacity-70 min-h-[44px]"
              accessibilityLabel="Ask Biblo"
            >
              <BeanMascot state="working" size="xs" />
              <Text style={{ color: c.accent }} className="text-xs font-bold ml-1.5">
                Ask Biblo
              </Text>
            </Pressable>

            <Pressable
              onPress={cycleFilter}
              style={{
                backgroundColor: activeFilter !== 'all' ? c.accentSoft : c.surface,
                borderColor: activeFilter !== 'all' ? c.accent : c.border,
                ...shadows.sm,
              }}
              className="w-11 h-11 rounded-full border items-center justify-center active:opacity-70"
              accessibilityLabel="Filter chats"
            >
              <Filter size={18} color={activeFilter !== 'all' ? c.accent : c.textPrimary} />
            </Pressable>
          </View>
        }
      />

      <View className="px-4 mb-2">
        <SearchBar value={query} onChangeText={setQuery} placeholder="Search conversations..." variant="pill" />
      </View>

      {/* Quick Filter Pills */}
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        style={{ maxHeight: 44 }}
        className="mb-2.5"
        contentContainerStyle={{ paddingHorizontal: 16, gap: 8, alignItems: 'center' }}
      >
        <Pressable
          onPress={() => { safeHaptics.impact(); setActiveFilter('all'); }}
          style={{
            backgroundColor: activeFilter === 'all' ? c.accent : c.surface,
            borderColor: activeFilter === 'all' ? c.accent : c.border,
          }}
          className="px-3.5 py-2 rounded-full border flex-row items-center active:opacity-70"
        >
          <Text
            style={{ color: activeFilter === 'all' ? '#FFFFFF' : c.textSecondary }}
            className="text-xs font-bold"
          >
            All ({Array.isArray(chats) ? chats.length : 0})
          </Text>
        </Pressable>

        <Pressable
          onPress={() => { safeHaptics.impact(); setActiveFilter('unread'); }}
          style={{
            backgroundColor: activeFilter === 'unread' ? c.accent : c.surface,
            borderColor: activeFilter === 'unread' ? c.accent : c.border,
          }}
          className="px-3.5 py-2 rounded-full border flex-row items-center active:opacity-70"
        >
          <Text
            style={{ color: activeFilter === 'unread' ? '#FFFFFF' : c.textSecondary }}
            className="text-xs font-bold"
          >
            Unread ({unreadCount})
          </Text>
        </Pressable>

        <Pressable
          onPress={() => { safeHaptics.impact(); setActiveFilter('takeover'); }}
          style={{
            backgroundColor: activeFilter === 'takeover' ? c.accent : c.surface,
            borderColor: activeFilter === 'takeover' ? c.accent : c.border,
          }}
          className="px-3.5 py-2 rounded-full border flex-row items-center active:opacity-70"
        >
          <Text
            style={{ color: activeFilter === 'takeover' ? '#FFFFFF' : c.textSecondary }}
            className="text-xs font-bold"
          >
            Manual ({takeoverCount})
          </Text>
        </Pressable>
      </ScrollView>

      <ScrollView
        className="flex-1 px-4"
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{ paddingBottom: 120 }}
        refreshControl={
          <RefreshControl
            refreshing={isRefetching}
            onRefresh={() => { void refetch(); }}
            tintColor={c.accent}
            colors={[c.accent]}
          />
        }
      >
        {isError && (
          <View
            style={{ backgroundColor: c.alertTint, borderColor: c.alert, borderRadius: radius.md }}
            className="p-3.5 border mb-3 flex-row items-center justify-between"
          >
            <View className="flex-row items-center flex-1 mr-2">
              <AlertTriangle size={16} color={c.alert} />
              <Text style={{ color: c.alert }} className="text-xs font-semibold ml-2 flex-1">
                Could not refresh WhatsApp chats right now.
              </Text>
            </View>
            <Pressable
              onPress={() => { void refetch(); }}
              style={{ backgroundColor: c.surface, borderColor: c.alert }}
              className="px-3 py-1.5 rounded-full border flex-row items-center active:opacity-75"
            >
              <RefreshCw size={11} color={c.alert} />
              <Text style={{ color: c.alert }} className="text-xs font-bold ml-1">Retry</Text>
            </Pressable>
          </View>
        )}

        {filteredChats.length === 0 ? (
          <EmptyState
            beanState={query ? 'emptyBag' : 'allHandled'}
            title={query ? 'No matching chats' : activeFilter === 'unread' ? 'No unread chats' : activeFilter === 'takeover' ? 'No manual chats' : 'No chats waiting'}
            subtitle={query ? `Nothing matched "${query}".` : activeFilter !== 'all' ? 'Try switching back to All conversations.' : "I'll show WhatsApp conversations here as soon as customers message your shop."}
          />
        ) : (
          filteredChats.map((chat: any, i: number) => {
            const hasUnread = Number(chat.unread) > 0;
            const isManual = Boolean(chat.isHumanOverride);
            return (
              <Animated.View key={chat.id} entering={FadeInDown.delay(Math.min(i, 8) * 35).springify()}>
                <Pressable
                  onPress={() => {
                    safeHaptics.impact();
                    router.push(`/chat/${encodeURIComponent(chat.id)}` as any);
                  }}
                  style={{
                    backgroundColor: c.surface,
                    borderColor: hasUnread ? c.accent : isManual ? c.settled : c.border,
                    borderRadius: radius.md,
                    ...shadows.sm,
                  }}
                  className="p-4 mb-3 border flex-row items-center active:opacity-80"
                >
                  <View className="mr-3.5">
                    <Avatar name={chat.name || 'Customer'} size={46} online={Boolean(chat.isOnline)} />
                  </View>
                  <View className="flex-1">
                    <View className="flex-row justify-between items-center mb-1">
                      <Text style={{ color: c.textPrimary }} className="font-bold text-base flex-1 mr-2" numberOfLines={1}>
                        {chat.name}
                      </Text>
                      <Text style={{ color: c.textTertiary }} className="text-xs font-medium">
                        {chat.time}
                      </Text>
                    </View>
                    <View className="flex-row items-center mb-1">
                      <Text
                        style={{ color: hasUnread ? c.textPrimary : c.textSecondary }}
                        className={`text-sm flex-1 mr-2 ${hasUnread ? 'font-semibold' : ''}`}
                        numberOfLines={1}
                      >
                        {chat.message}
                      </Text>
                      {hasUnread && (
                        <View style={{ backgroundColor: c.accent }} className="min-w-[20px] h-5 px-1.5 rounded-full items-center justify-center">
                          <Text style={{ color: '#FFFFFF' }} className="text-[10px] font-bold">
                            {chat.unread}
                          </Text>
                        </View>
                      )}
                    </View>
                    <View className="flex-row items-center">
                      <StatusPill
                        label={isManual ? 'Manual reply' : 'Biblo AI'}
                        tone={isManual ? 'settled' : 'neutral'}
                      />
                    </View>
                  </View>
                </Pressable>
              </Animated.View>
            );
          })
        )}
      </ScrollView>
    </View>
  );
}
