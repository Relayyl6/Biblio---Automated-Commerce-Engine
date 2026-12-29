import React, { useMemo, useState } from 'react';
import { View, Text, Pressable } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { Mail, MessageCircle, Sparkles } from 'lucide-react-native';
import { useColorScheme } from 'nativewind';
import { useRouter } from 'expo-router';
import { useInbox, useUnifiedLeads } from '../../src/api/client';
import { colors } from '../../theme';
import { safeHaptics } from '../../src/utils/sanitizers';
import { ScreenHeader, HeaderIconButton } from '../../src/components/ScreenHeader';
import { CustomerLeadsView } from '../../src/components/inbox/CustomerLeadsView';
import { AgentDraftsView } from '../../src/components/inbox/AgentDraftsView';

type InboxSection = 'leads' | 'drafts';

export default function InboxScreen() {
  const router = useRouter();
  const { colorScheme } = useColorScheme();
  const isDark = colorScheme === 'dark';
  const c = isDark ? colors.dark : colors.light;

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
      <View style={{ backgroundColor: c.bg }} className="flex-1">
        {/* Centralized Header (store avatar + title + chat shortcut preserved) */}
        <ScreenHeader
          title={section === 'leads' ? 'Customer Leads' : 'Agent Drafts'}
          subtitle={
            section === 'leads'
              ? 'Incoming email & WhatsApp buyer enquiries'
              : 'Review and approve AI-prepared actions'
          }
          showBack={false}
          showStoreAvatar
          rightAction={
            <HeaderIconButton
              icon={<MessageCircle size={17} color={c.textPrimary} />}
              onPress={() => router.push('/(tabs)/chats')}
              accessibilityLabel="Open customer chats"
            />
          }
        />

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
