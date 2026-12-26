import React, { useState, useRef, useEffect } from 'react';
import { View, Text, ScrollView, Pressable, KeyboardAvoidingView, Platform, Linking, Modal } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { ArrowLeft, Bot, MoreVertical, Phone, UserCheck, ShieldAlert, CreditCard, Copy, X, RefreshCw, AlertCircle } from 'lucide-react-native';
import { useColorScheme } from 'nativewind';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useChatDetails, useTakeoverChat, useReleaseTakeoverChat, useSendChatMessage, useReportChatVendorTyping } from '../../src/api/client';
import { useAlert } from '../../src/store/alertStore';
import { colors } from '../../theme';
import { Avatar } from '../../src/components/Avatar';
import { MessageBubble, ChatMessage } from '../../src/components/MessageBubble';
import { DateSeparator, groupMessagesByDay } from '../../src/components/DateSeparator';
import { ChatInputBar } from '../../src/components/ChatInputBar';
import { TypingIndicator } from '../../src/components/TypingIndicator';
import { ChatLoadSkeleton, InlineLoadingDots } from '../../src/components/PulsingSkeleton';
import { EmptyState } from '../../src/components/EmptyState';
import { BeanMascot } from '../../src/components/BeanMascot';
import { decodeRouteParam, safeHaptics, normalizePhoneNumber } from '../../src/utils/sanitizers';
import { useKeyboardBottomInset } from '../../src/hooks/useKeyboardBottomInset';

export default function ChatDetailScreen() {
  const { id } = useLocalSearchParams();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const rawDecodedId = decodeRouteParam(id);
  // Strip any legacy list-key suffix (e.g. "32830914588708@lid_0") so older deep links still load cleanly
  const customerId = rawDecodedId.replace(/(@lid)_\d+$/i, '$1');
  const { colorScheme } = useColorScheme();
  const c = colorScheme === 'dark' ? colors.dark : colors.light;
  const alert = useAlert();

  const { data: chatData, isLoading, isError, error, refetch } = useChatDetails(customerId);
  const takeoverMutation = useTakeoverChat();
  const releaseTakeoverMutation = useReleaseTakeoverChat();
  const sendMutation = useSendChatMessage();
  const reportVendorTypingMutation = useReportChatVendorTyping();

  const [replyText, setReplyText] = useState('');
  const [showOptionsModal, setShowOptionsModal] = useState(false);
  const [localVendorChatActive, setLocalVendorChatActive] = useState(false);
  const [remainingTakeoverSec, setRemainingTakeoverSec] = useState(0);
  const lastTypingPingRef = useRef(0);
  const scrollRef = useRef<any>(null);
  const {
    containerRef: chatRootRef,
    onContainerLayout: handleChatLayout,
    bottomPadding: chatBottomPadding,
  } = useKeyboardBottomInset({
    closedMinPadding: 0,
    openPadding: 6,
    onKeyboardShow: () => {
      setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 60);
    },
  });

  const isHumanOverride = Boolean(chatData?.isHumanOverride || localVendorChatActive);
  const messages: ChatMessage[] = Array.isArray(chatData?.messages) ? chatData.messages : [];
  const formatFallbackName = (cid: string) => {
    const clean = String(cid || '').trim();
    if (!clean) return 'WhatsApp Customer';
    if (/@lid$/i.test(clean)) {
      const digits = clean.replace(/@.*/, '').replace(/\D/g, '');
      return digits.length >= 4 ? `WhatsApp Contact • ${digits.slice(-4)}` : 'WhatsApp Contact';
    }
    const digits = clean.replace(/\D/g, '');
    if (digits.startsWith('234') && digits.length === 13) {
      return `+234 ${digits.slice(3, 6)} ${digits.slice(6, 9)} ${digits.slice(9)}`;
    }
    if (digits.length >= 10 && digits.length <= 15) return `+${digits}`;
    return 'WhatsApp Customer';
  };
  const customerName = chatData?.customerName || formatFallbackName(customerId);
  const customerPhone = chatData?.customerPhone || (customerId && !/@lid$/i.test(customerId) && (customerId.startsWith('+') || /^\d+$/.test(customerId)) ? customerId : undefined);
  const isAiComposing = !isHumanOverride && Boolean(chatData?.isAiComposing);
  const aiDraftMessage = chatData?.aiDraftMessage || '';

  useEffect(() => {
    const serverSec = Number(chatData?.vendorTakeoverRemainingSec || 0);
    if (chatData?.vendorChatActive && serverSec > 0) {
      setLocalVendorChatActive(true);
      setRemainingTakeoverSec(serverSec);
    } else if (!chatData?.isHumanOverride) {
      setLocalVendorChatActive(false);
      setRemainingTakeoverSec(0);
    }
  }, [chatData?.vendorChatActive, chatData?.vendorTakeoverRemainingSec, chatData?.isHumanOverride]);

  // 5-minute countdown: if vendor stops replying for 300s, Biblo automatically regains precedence
  useEffect(() => {
    if (!localVendorChatActive || remainingTakeoverSec <= 0) return;
    const timer = setInterval(() => {
      setRemainingTakeoverSec((prev) => {
        if (prev <= 1) {
          setLocalVendorChatActive(false);
          refetch();
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => clearInterval(timer);
  }, [localVendorChatActive, remainingTakeoverSec > 0]);

  const handleVendorTypingStart = () => {
    if (!customerId) return;
    setLocalVendorChatActive(true);
    setRemainingTakeoverSec(300); // 5-minute vendor chat window
    const now = Date.now();
    if (now - lastTypingPingRef.current > 4000) {
      lastTypingPingRef.current = now;
      reportVendorTypingMutation.mutate({ customerId, active: true });
    }
  };

  const grouped = groupMessagesByDay(messages as any);

  useEffect(() => {
    const t = setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 100);
    return () => clearTimeout(t);
  }, [messages.length, isAiComposing, aiDraftMessage]);

  const handleTakeover = async () => {
    if (!customerId) return;
    try {
      safeHaptics.impact();
      await takeoverMutation.mutateAsync(customerId);
      alert.info('Manual Override Active', 'Biblo AI is paused. You have taken over this chat for the next hour.');
      refetch();
    } catch (e: any) {
      alert.error('Takeover Failed', e?.message || 'Could not pause Biblo AI.');
    }
  };

  const handleReleaseTakeover = async () => {
    if (!customerId) return;
    try {
      safeHaptics.impact();
      await releaseTakeoverMutation.mutateAsync(customerId);
      alert.success('Biblo AI Resumed', 'Autopilot restored. Biblo AI is now actively handling this customer.');
      refetch();
    } catch (e: any) {
      alert.error('Handback Failed', e?.message || 'Could not resume Biblo AI.');
    }
  };

  const handleCall = () => {
    if (!customerPhone) {
      alert.warning('No Phone Number', 'No valid phone number recorded for this customer.');
      return;
    }
    const cleanPhone = normalizePhoneNumber(customerPhone);
    if (!cleanPhone) {
      alert.warning('Invalid Phone Number', 'The phone number format could not be verified.');
      return;
    }
    Linking.openURL(`tel:+${cleanPhone}`).catch(() => {
      alert.error('Dialer Error', 'Could not open native phone dialer.');
    });
  };

  const handleSend = async () => {
    const text = replyText.trim();
    if (!text || !customerId) return;
    try {
      await sendMutation.mutateAsync({ customerId, text });
      setReplyText('');
      setLocalVendorChatActive(true);
      setRemainingTakeoverSec(300); // Refresh 5-min window after vendor reply
      refetch();
    } catch (e: any) {
      alert.error('Failed to Send', e?.message || 'Could not deliver message to customer.');
    }
  };

  return (
    <KeyboardAvoidingView
      ref={chatRootRef as any}
      onLayout={handleChatLayout}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      style={{
        flex: 1,
        backgroundColor: c.bg,
        paddingBottom: Platform.OS === 'android' ? chatBottomPadding : 0,
      }}
      keyboardVerticalOffset={Platform.OS === 'ios' ? 0 : 0}
    >
      <View
        style={{
          backgroundColor: c.surface,
          borderBottomColor: c.border,
          paddingTop: Math.max(insets.top, 16),
        }}
        className="px-4 pb-3 border-b flex-row items-center"
      >
        <Pressable onPress={() => (router.canGoBack() ? router.back() : router.replace('/(tabs)/chats' as any))} hitSlop={10} className="mr-2 active:opacity-60 p-1">
          <ArrowLeft size={24} color={c.textPrimary} />
        </Pressable>

        <Avatar name={customerName} size={38} online={chatData?.isOnline} />

        <View className="flex-1 ml-3">
          <Text style={{ color: c.textPrimary }} className="font-bold text-base" numberOfLines={1}>
            {customerName}
          </Text>
          <View className="flex-row items-center" style={{ gap: 4 }}>
            {!isHumanOverride && <Bot size={11} color={c.accent} />}
            <Text style={{ color: isHumanOverride ? c.success : c.textSecondary }} className="text-xs font-medium">
              {isHumanOverride ? 'You are replying' : 'Managed by Biblo AI'}
            </Text>
          </View>
        </View>

        {customerPhone && (
          <Pressable
            onPress={handleCall}
            style={{ backgroundColor: c.surfaceAlt }}
            className="w-9 h-9 rounded-full items-center justify-center mr-2 active:opacity-70"
          >
            <Phone size={16} color={c.textPrimary} />
          </Pressable>
        )}
        <Pressable
          onPress={() => setShowOptionsModal(true)}
          style={{ backgroundColor: c.surfaceAlt }}
          className="w-9 h-9 rounded-full items-center justify-center active:opacity-70"
        >
          <MoreVertical size={16} color={c.textPrimary} />
        </Pressable>
      </View>

      {!isHumanOverride ? (
        <View style={{ backgroundColor: c.accentSoft }} className="px-4 py-2.5 flex-row items-center justify-between">
          <View className="flex-row items-center flex-1 mr-3">
            <View className="mr-2">
              <BeanMascot state="working" size="xs" />
            </View>
            <Text style={{ color: c.textPrimary }} className="text-xs flex-1 font-medium">
              Biblo is handling replies automatically. Step in anytime.
            </Text>
          </View>
          <Pressable onPress={handleTakeover} disabled={takeoverMutation.isPending} className="active:opacity-70">
            {takeoverMutation.isPending ? (
              <InlineLoadingDots color={c.accent} />
            ) : (
              <Text style={{ color: c.accent }} className="text-xs font-bold">
                Take over
              </Text>
            )}
          </Pressable>
        </View>
      ) : (
        <View style={{ backgroundColor: c.settledTint }} className="px-4 py-2.5 flex-row items-center justify-between">
          <View className="flex-row items-center flex-1 mr-3">
            <View className="mr-2">
              <BeanMascot state="stepped_back" size="xs" />
            </View>
            <Text style={{ color: c.textPrimary }} className="text-xs flex-1 font-medium">
              You’re replying. I’ll stay quiet.
            </Text>
          </View>
          <Pressable onPress={handleReleaseTakeover} disabled={releaseTakeoverMutation.isPending} className="active:opacity-70">
            {releaseTakeoverMutation.isPending ? (
              <InlineLoadingDots color={c.settled} />
            ) : (
              <Text style={{ color: c.settled }} className="text-xs font-bold">
                Hand back to Biblo
              </Text>
            )}
          </Pressable>
        </View>
      )}

      {/* Query error alert banner */}
      {isError && (
        <View style={{ backgroundColor: c.dangerSoft, borderColor: c.danger }} className="mx-4 mt-3 p-3 rounded-2xl border flex-row items-center justify-between">
          <View className="flex-row items-center flex-1 mr-2">
            <AlertCircle size={16} color={c.danger} />
            <Text style={{ color: c.danger }} className="text-xs font-medium ml-2">
              {(error as any)?.message || 'Failed to load conversation messages.'}
            </Text>
          </View>
          <Pressable onPress={() => refetch()} className="px-2.5 py-1 rounded-lg bg-red-500/10 active:opacity-70 flex-row items-center">
            <RefreshCw size={12} color={c.danger} />
            <Text style={{ color: c.danger }} className="text-xs font-bold ml-1">Retry</Text>
          </Pressable>
        </View>
      )}

      <ScrollView
        ref={scrollRef}
        className="flex-1 px-4 pt-4"
        contentContainerStyle={{ paddingBottom: 12 }}
        onContentSizeChange={() => scrollRef.current?.scrollToEnd({ animated: false })}
      >
        {isLoading ? (
          <ChatLoadSkeleton />
        ) : !customerId ? (
          <EmptyState
            beanState="problem"
            title="I couldn't open this chat"
            subtitle="This conversation link didn't include a customer number. Tap below to head back."
            actionLabel="Back to Chats"
            onAction={() => (router.canGoBack() ? router.back() : router.replace('/(tabs)/chats' as any))}
          />
        ) : messages.length === 0 && !isAiComposing ? (
          <EmptyState
            beanState="allHandled"
            title="No messages yet"
            subtitle={`Replies with ${customerName} will show up right here.`}
          />
        ) : (
          <>
            {grouped.map((group, gi) => (
              <View key={gi}>
                {!!group.label && <DateSeparator label={group.label} />}
                {group.items.map((msg: any, idx: number) => (
                  <MessageBubble key={msg.id ?? idx} message={msg} index={idx} />
                ))}
              </View>
            ))}
            
            {/* The streaming draft UI */}
            {isAiComposing && aiDraftMessage ? (
              <MessageBubble 
                message={{ id: 'draft', sender: 'ai', text: aiDraftMessage, time: '' }} 
                index={messages.length} 
                isDraft={true} 
              />
            ) : isAiComposing ? (
              <TypingIndicator />
            ) : null}
          </>
        )}
      </ScrollView>

      <ChatInputBar
        isHumanOverride={isHumanOverride}
        value={replyText}
        onChangeText={setReplyText}
        onSend={handleSend}
        isSending={sendMutation.isPending}
        onRequestTakeover={handleTakeover}
        isTakingOver={takeoverMutation.isPending}
        aiGhostDraft={aiDraftMessage}
        onVendorTypingStart={handleVendorTypingStart}
        remainingTakeoverSec={remainingTakeoverSec}
      />

      {/* Options Sheet Modal */}
      <Modal visible={showOptionsModal} transparent animationType="fade" onRequestClose={() => setShowOptionsModal(false)}>
        <Pressable onPress={() => setShowOptionsModal(false)} className="flex-1 bg-black/60 justify-end">
          <Pressable onPress={e => e.stopPropagation()} style={{ backgroundColor: c.surface, borderColor: c.border }} className="rounded-t-3xl p-6 border-t">
            <View className="flex-row items-center justify-between pb-4 border-b mb-4" style={{ borderColor: c.border }}>
              <View>
                <Text style={{ color: c.textPrimary }} className="text-lg font-bold">
                  {customerName}
                </Text>
                <Text style={{ color: c.textSecondary }} className="text-xs">
                  {customerPhone || 'Customer Actions'}
                </Text>
              </View>
              <Pressable onPress={() => setShowOptionsModal(false)} className="p-2">
                <X size={20} color={c.textTertiary} />
              </Pressable>
            </View>

            <View className="gap-2">
              <Pressable
                onPress={() => {
                  setShowOptionsModal(false);
                  if (isHumanOverride) {
                    handleReleaseTakeover();
                  } else {
                    handleTakeover();
                  }
                }}
                style={{ backgroundColor: c.surfaceAlt }}
                className="flex-row items-center p-3.5 rounded-2xl active:opacity-70"
              >
                <Bot size={18} color={c.accent} style={{ marginRight: 12 }} />
                <View className="flex-1">
                  <Text style={{ color: c.textPrimary }} className="font-bold text-sm">
                    {isHumanOverride ? 'Resume Biblo AI Autopilot' : 'Take Over Conversation'}
                  </Text>
                  <Text style={{ color: c.textSecondary }} className="text-xs">
                    {isHumanOverride ? 'Let AI auto-reply to incoming texts' : 'Pause AI and reply manually'}
                  </Text>
                </View>
              </Pressable>

              <Pressable
                onPress={() => {
                  setShowOptionsModal(false);
                  router.push('/crm');
                }}
                style={{ backgroundColor: c.surfaceAlt }}
                className="flex-row items-center p-3.5 rounded-2xl active:opacity-70"
              >
                <UserCheck size={18} color="#8B5CF6" style={{ marginRight: 12 }} />
                <View className="flex-1">
                  <Text style={{ color: c.textPrimary }} className="font-bold text-sm">
                    View in CRM & Catalog
                  </Text>
                  <Text style={{ color: c.textSecondary }} className="text-xs">
                    Inspect product floors and stock
                  </Text>
                </View>
              </Pressable>

              <Pressable
                onPress={() => {
                  setShowOptionsModal(false);
                  router.push('/finance');
                }}
                style={{ backgroundColor: c.surfaceAlt }}
                className="flex-row items-center p-3.5 rounded-2xl active:opacity-70"
              >
                <CreditCard size={18} color={c.success} style={{ marginRight: 12 }} />
                <View className="flex-1">
                  <Text style={{ color: c.textPrimary }} className="font-bold text-sm">
                    Open Orders & Payments
                  </Text>
                  <Text style={{ color: c.textSecondary }} className="text-xs">
                    Generate verified Paystack checkout links from an order
                  </Text>
                </View>
              </Pressable>

              {customerPhone && (
                <Pressable
                  onPress={() => {
                    setShowOptionsModal(false);
                    handleCall();
                  }}
                  style={{ backgroundColor: c.surfaceAlt }}
                  className="flex-row items-center p-3.5 rounded-2xl active:opacity-70"
                >
                  <Phone size={18} color="#3B82F6" style={{ marginRight: 12 }} />
                  <View className="flex-1">
                    <Text style={{ color: c.textPrimary }} className="font-bold text-sm">
                      Call Customer
                    </Text>
                    <Text style={{ color: c.textSecondary }} className="text-xs">
                      {customerPhone}
                    </Text>
                  </View>
                </Pressable>
              )}
            </View>
          </Pressable>
        </Pressable>
      </Modal>
    </KeyboardAvoidingView>
  );
}
