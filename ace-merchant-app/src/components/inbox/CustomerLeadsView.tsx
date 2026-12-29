import React, { useState } from 'react';
import {
  View,
  Text,
  ScrollView,
  Pressable,
  Modal,
  TextInput,
  RefreshControl,
  KeyboardAvoidingView,
  Platform,
} from 'react-native';
import {
  Mail,
  MessageCircle,
  RotateCcw,
  Sparkles,
  X,
  Send,
} from 'lucide-react-native';
import { useColorScheme } from 'nativewind';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import Animated, { FadeInDown } from 'react-native-reanimated';
import {
  useUnifiedLeads,
  useLeadThread,
  useUpdateLead,
  useDraftLeadReply,
  useSendLeadReply,
  type UnifiedLeadRecord,
} from '../../api/client';
import { colors, radius } from '../../../theme';
import { BeanMascot } from '../BeanMascot';
import { InboxSkeleton } from '../PulsingSkeleton';
import { Avatar } from '../Avatar';
import { SpringPressable } from '../SpringPressable';
import { useAlert } from '../../store/alertStore';
import { safeHaptics } from '../../utils/sanitizers';

const LEAD_STATUS_META: Record<
  string,
  { label: string; colorKey: 'accent' | 'settled' | 'review' | 'alert' | 'textSecondary' }
> = {
  new: { label: 'New', colorKey: 'accent' },
  contacted: { label: 'Contacted', colorKey: 'review' },
  in_talks: { label: 'In Talks', colorKey: 'review' },
  won: { label: 'Won', colorKey: 'settled' },
  lost: { label: 'Lost', colorKey: 'textSecondary' },
};

const CHANNEL_FILTERS = [
  { key: 'all', label: 'All Channels' },
  { key: 'email', label: 'Email' },
  { key: 'whatsapp', label: 'WhatsApp' },
] as const;

export interface CustomerLeadsViewProps {
  onSwitchToDrafts?: () => void;
  draftsCount?: number;
}

export function CustomerLeadsView({
  onSwitchToDrafts,
  draftsCount = 0,
}: CustomerLeadsViewProps) {
  const router = useRouter();
  const { colorScheme } = useColorScheme();
  const isDark = colorScheme === 'dark';
  const c = isDark ? colors.dark : colors.light;
  const insets = useSafeAreaInsets();
  const alert = useAlert();

  const [channelFilter, setChannelFilter] = useState<'all' | 'email' | 'whatsapp'>('all');
  const [selectedLeadId, setSelectedLeadId] = useState<string | null>(null);
  const [replySubject, setReplySubject] = useState('');
  const [replyBody, setReplyBody] = useState('');

  const {
    data: leadsData,
    isLoading: leadsLoading,
    isError: leadsError,
    refetch: refetchLeads,
    isRefetching: leadsRefetching,
  } = useUnifiedLeads(channelFilter);
  const leadsList: UnifiedLeadRecord[] = leadsData?.leads || [];

  const { data: threadData } = useLeadThread(selectedLeadId);
  const updateLeadMutation = useUpdateLead();
  const draftReplyMutation = useDraftLeadReply();
  const sendReplyMutation = useSendLeadReply();

  const tabBarClearance = Math.max(insets.bottom, 14) + 92;

  return (
    <View className="flex-1 px-4">
      {/* Source filter pills */}
      <View className="flex-row gap-2 mb-3">
        {CHANNEL_FILTERS.map((src) => {
          const active = channelFilter === src.key;
          return (
            <Pressable
              key={src.key}
              onPress={() => {
                safeHaptics.impact();
                setChannelFilter(src.key);
              }}
              style={{
                backgroundColor: active ? c.textPrimary : c.surfaceAlt,
                minHeight: 34,
              }}
              className="px-3.5 py-1.5 rounded-full justify-center active:opacity-80"
            >
              <Text
                style={{ color: active ? c.bg : c.textSecondary }}
                className="text-xs font-semibold"
              >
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
          style={{ flex: 1, paddingBottom: tabBarClearance }}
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
          style={{ flex: 1, paddingBottom: tabBarClearance }}
          className="items-center justify-center px-6"
        >
          <View className="mb-4">
            <BeanMascot state="waiting" size="large" />
          </View>
          <Text
            style={{ color: c.textPrimary }}
            className="text-xl font-extrabold tracking-tight text-center mb-2"
          >
            {channelFilter === 'all'
              ? 'No customer leads yet'
              : `No ${channelFilter === 'email' ? 'email' : 'WhatsApp'} leads`}
          </Text>
          <Text
            style={{ color: c.textSecondary }}
            className="text-sm text-center leading-relaxed max-w-[290px] mb-6"
          >
            {channelFilter === 'all'
              ? 'Connect your email in Hub or wait for WhatsApp enquiries — every buyer question lands here together.'
              : 'Switch back to All Channels or link another source in Hub to see enquiries here.'}
          </Text>
          <View className="w-full max-w-[280px]" style={{ gap: 10 }}>
            <SpringPressable
              onPress={() => {
                safeHaptics.impact();
                if (channelFilter !== 'all') {
                  setChannelFilter('all');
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
                {channelFilter !== 'all' ? 'Show All Channels' : 'Open Channel Connections'}
              </Text>
            </SpringPressable>
            {onSwitchToDrafts ? (
              <SpringPressable
                onPress={() => {
                  safeHaptics.impact();
                  onSwitchToDrafts();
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
                  View Agent Drafts ({draftsCount})
                </Text>
              </SpringPressable>
            ) : null}
          </View>
        </Animated.View>
      ) : (
        <ScrollView
          showsVerticalScrollIndicator={false}
          contentContainerStyle={{ paddingBottom: tabBarClearance }}
          refreshControl={
            <RefreshControl
              refreshing={leadsRefetching}
              onRefresh={() => {
                void refetchLeads();
              }}
              tintColor={c.accent}
              colors={[c.accent]}
            />
          }
        >
          {leadsList.map((lead, idx) => {
            const meta = LEAD_STATUS_META[lead.status] || LEAD_STATUS_META.new;
            const statusColor = c[meta.colorKey];
            return (
              <Animated.View
                key={lead.id}
                entering={FadeInDown.delay(Math.min(idx * 35, 210)).duration(220)}
              >
                <Pressable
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
                      <Text
                        style={{ color: c.textPrimary }}
                        className="font-bold text-base flex-1 pr-2"
                        numberOfLines={1}
                      >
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
                    <Text style={{ color: c.textTertiary }} className="text-xs mt-1">
                      {lead.primary_channel === 'email' ? 'Email' : 'WhatsApp'} · {lead.urgency} urgency ·{' '}
                      {Math.round(Number(lead.confidence_score || 0.7) * 100)}% match
                    </Text>
                  </View>
                </Pressable>
              </Animated.View>
            );
          })}
        </ScrollView>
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
            <View
              className="flex-row items-center justify-between pb-3 border-b"
              style={{ borderBottomColor: c.border }}
            >
              <View className="flex-1 pr-2">
                <Text style={{ color: c.textPrimary }} className="text-lg font-bold" numberOfLines={1}>
                  {threadData?.lead?.contact_name || threadData?.lead?.contact_email || 'Customer Lead'}
                </Text>
                <Text style={{ color: c.textSecondary }} className="text-[13px]" numberOfLines={1}>
                  {threadData?.lead?.subject || threadData?.lead?.confidence_reason || 'Loading thread...'}
                </Text>
              </View>
              <Pressable
                onPress={() => setSelectedLeadId(null)}
                className="w-11 h-11 items-center justify-center"
              >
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
                        <Text
                          style={{ color: active ? '#FFFFFF' : c.textSecondary }}
                          className="text-[13px] font-semibold"
                        >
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
                  <Text
                    style={{ color: m.direction === 'outbound' ? c.accent : c.textSecondary }}
                    className="text-[13px] font-bold mb-1"
                  >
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
                      try {
                        const res = await draftReplyMutation.mutateAsync({ leadId: selectedLeadId });
                        if (Array.isArray(res?.drafts) && res.drafts[0]) {
                          setReplySubject(res.drafts[0].subject);
                          setReplyBody(res.drafts[0].body);
                        } else {
                          alert.info('No Drafts Returned', 'Try writing your reply directly or tap Draft again.');
                        }
                      } catch (e: any) {
                        alert.error('Draft Failed', e?.response?.data?.error || e?.message || 'Could not draft a reply right now.');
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
                        <Text
                          style={{ color: c.textPrimary }}
                          className="text-[13px] font-semibold capitalize"
                        >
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
                      alert.error(
                        'Send Failed',
                        e?.response?.data?.reason || e?.message || 'Could not send reply.'
                      );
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
    </View>
  );
}
