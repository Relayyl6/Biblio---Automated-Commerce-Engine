import React, { useMemo, useState } from 'react';
import { View, Text, StatusBar, Pressable } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { Mail, MessageCircle, Sparkles } from 'lucide-react-native';
import { useColorScheme } from 'nativewind';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { useInbox, useUnifiedLeads } from '../../src/api/client';
import { colors } from '../../theme';
import { safeHaptics } from '../../src/utils/sanitizers';
import { CustomerLeadsView } from '../../src/components/inbox/CustomerLeadsView';
import { AgentDraftsView } from '../../src/components/inbox/AgentDraftsView';

type InboxSection = 'leads' | 'drafts';

export default function InboxScreen() {
  const router = useRouter();
  const { colorScheme } = useColorScheme();
  const isDark = colorScheme === 'dark';
  const c = isDark ? colors.dark : colors.light;
  const insets = useSafeAreaInsets();

  const [section, setSection] = useState<InboxSection>('leads');

  // Lightweight queries purely for header badge counts (React Query dedupes with mounted child)
  const { data: leadsData } = useUnifiedLeads('all');
  const { data: rawCards = [] } = useInbox();

  const leadsCount = Array.isArray(leadsData?.leads) ? leadsData.leads.length : 0;
  const draftsCount = useMemo(
    () => (Array.isArray(rawCards) ? rawCards.filter((item: any) => item && item.status !== 'snoozed').length : 0),
    [rawCards]
  );

  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <View
        style={{
          backgroundColor: c.bg,
          paddingTop: Math.max(insets.top, StatusBar.currentHeight || 0) + 4,
        }}
        className="flex-1"
      >
        {/* Dynamic Header */}
        <View className="px-4 mb-2.5 flex-row justify-between items-center">
          <View className="flex-1 pr-2">
            <Text style={{ color: c.textPrimary }} className="text-2xl font-bold tracking-tight">
              {section === 'leads' ? 'Customer Leads' : 'Agent Drafts'}
            </Text>
            <Text style={{ color: c.textSecondary }} className="text-xs mt-0.5">
              {section === 'leads'
                ? 'Incoming email & WhatsApp buyer enquiries'
                : 'Review and approve AI-prepared actions'}
            </Text>
          </View>

          <Pressable
            onPress={() => {
              safeHaptics.impact();
              router.push('/(tabs)/chats');
            }}
            accessibilityLabel="Open customer chats"
            style={{ backgroundColor: c.surface, borderColor: c.border }}
            className="w-9 h-9 rounded-full border items-center justify-center active:opacity-70"
          >
            <MessageCircle size={16} color={c.textPrimary} />
          </Pressable>
        </View>

        {/* Full-Width Segmented Concern Switcher */}
        <View className="px-4 mb-2.5">
          <View
            style={{ backgroundColor: c.surfaceAlt, borderColor: c.border }}
            className="flex-row p-1 rounded-full border"
          >
            <Pressable
              onPress={() => {
                safeHaptics.impact();
                setSection('leads');
              }}
              accessibilityRole="tab"
              accessibilityState={{ selected: section === 'leads' }}
              style={{
                flex: 1,
                minHeight: 38,
                backgroundColor: section === 'leads' ? c.accent : 'transparent',
              }}
              className="rounded-full flex-row items-center justify-center px-3 active:opacity-85"
            >
              <Mail
                size={14}
                color={section === 'leads' ? '#FFFFFF' : c.textSecondary}
                style={{ marginRight: 6 }}
              />
              <Text
                style={{ color: section === 'leads' ? '#FFFFFF' : c.textSecondary }}
                className="text-[13px] font-bold"
                numberOfLines={1}
              >
                Customer Leads ({leadsCount})
              </Text>
            </Pressable>

            <Pressable
              onPress={() => {
                safeHaptics.impact();
                setSection('drafts');
              }}
              accessibilityRole="tab"
              accessibilityState={{ selected: section === 'drafts' }}
              style={{
                flex: 1,
                minHeight: 38,
                backgroundColor: section === 'drafts' ? c.accent : 'transparent',
              }}
              className="rounded-full flex-row items-center justify-center px-3 active:opacity-85"
            >
              <Sparkles
                size={14}
                color={section === 'drafts' ? '#FFFFFF' : c.textSecondary}
                style={{ marginRight: 6 }}
              />
              <Text
                style={{ color: section === 'drafts' ? '#FFFFFF' : c.textSecondary }}
                className="text-[13px] font-bold"
                numberOfLines={1}
              >
                Agent Drafts ({draftsCount})
              </Text>
            </Pressable>
          </View>
        </View>

        {/* Separated Concern View */}
        {section === 'leads' ? (
          <CustomerLeadsView
            onSwitchToDrafts={() => setSection('drafts')}
            draftsCount={draftsCount}
          />
        ) : (
          <AgentDraftsView />
        )}
      </View>
    </GestureHandlerRootView>
  );
}
