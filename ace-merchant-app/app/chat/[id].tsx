import React, { useState, useRef, useEffect, useCallback, useMemo } from 'react';
import {
  View,
  Text,
  TextInput,
  ScrollView,
  Pressable,
  KeyboardAvoidingView,
  Platform,
  Linking,
  Modal,
  RefreshControl,
  Share,
} from 'react-native';
import { useLocalSearchParams, useRouter, useFocusEffect } from 'expo-router';
import {
  ArrowLeft,
  ArrowDown,
  Bot,
  MoreVertical,
  Phone,
  UserCheck,
  CreditCard,
  Copy,
  X,
  RefreshCw,
  AlertCircle,
  Search,
  Pin,
  BellOff,
  Bell,
  Archive,
  ArchiveRestore,
  Sparkles,
  StickyNote,
  Share2,
  CornerUpLeft,
  Edit3,
  Zap,
  ShieldCheck,
} from 'lucide-react-native';
import { useColorScheme } from 'nativewind';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Animated, { FadeIn, FadeInDown, FadeOut } from 'react-native-reanimated';
import {
  useChatDetails,
  useTakeoverChat,
  useReleaseTakeoverChat,
  useSendChatMessage,
  useReportChatVendorTyping,
  useUpdateChatMeta,
  useDraftChatReply,
  useAddChatNote,
} from '../../src/api/client';
import { useAlert } from '../../src/store/alertStore';
import { colors, shadows, typography } from '../../theme';
import { Avatar } from '../../src/components/Avatar';
import { MessageBubble, ChatMessage } from '../../src/components/MessageBubble';
import { DateSeparator, groupMessagesByDay } from '../../src/components/DateSeparator';
import { ChatInputBar, QuotedMessagePreview } from '../../src/components/ChatInputBar';
import { TypingIndicator } from '../../src/components/TypingIndicator';
import { ChatLoadSkeleton, InlineLoadingDots } from '../../src/components/PulsingSkeleton';
import { EmptyState } from '../../src/components/EmptyState';
import { BeanMascot } from '../../src/components/BeanMascot';
import {
  decodeRouteParam,
  safeHaptics,
  normalizePhoneNumber,
} from '../../src/utils/sanitizers';
import { useKeyboardBottomInset } from '../../src/hooks/useKeyboardBottomInset';

type DraftTone = 'friendly' | 'pidgin' | 'firm' | 'closing';

type OptimisticMessage = ChatMessage & {
  baseServerCount: number;
  createdAtMs: number;
};

type ChatNoteItem = {
  note: string;
  createdAt?: string;
};

const AI_TONE_OPTIONS: Array<{ tone: DraftTone; label: string }> = [
  { tone: 'friendly', label: 'Friendly' },
  { tone: 'pidgin', label: 'Pidgin' },
  { tone: 'firm', label: 'Firm' },
  { tone: 'closing', label: 'Close Sale' },
];

const QUICK_REPLY_TEMPLATES: Array<{ id: string; label: string; text: string }> = [
  {
    id: 'price',
    label: 'Price & Availability',
    text: "Hi! Yes, this item is currently available. Please let me know your preferred size, colour, or quantity so I can confirm the exact price for you.",
  },
  {
    id: 'delivery',
    label: 'Delivery Info',
    text: "We deliver across Lagos within 24 hours (same-day available for early orders) and nationwide via dispatch in 2–4 working days. Where should we deliver to?",
  },
  {
    id: 'payment',
    label: 'Payment Steps',
    text: "To confirm your order, please pay via the verified checkout link I'll share or bank transfer, then send your payment receipt screenshot here so we can process right away.",
  },
  {
    id: 'thanks',
    label: 'Thank You',
    text: "Thank you so much for shopping with us! We've received your order and will keep you updated as soon as it's packed and on the way.",
  },
  {
    id: 'stock',
    label: 'Check Stock',
    text: "Let me quickly double-check our current stock for you right now and get back to you in a moment!",
  },
];

function getApiErrorMessage(e: any, fallback: string): string {
  return (
    e?.response?.data?.error ||
    e?.response?.data?.message ||
    e?.message ||
    fallback
  );
}

function formatCountdown(sec: number): string {
  const safe = Math.max(0, Math.floor(sec));
  const m = Math.floor(safe / 60);
  const s = safe % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function formatNowTime(): string {
  try {
    return new Date().toLocaleTimeString('en-NG', {
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return 'Now';
  }
}

function formatNoteDate(raw?: string): string {
  if (!raw) return 'Just now';
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return raw;
  try {
    return d.toLocaleString('en-NG', {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return d.toDateString();
  }
}

function formatFallbackName(cid: string): string {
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
}

export default function ChatDetailScreen() {
  const { id } = useLocalSearchParams();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const rawDecodedId = decodeRouteParam(id);
  // Strip any legacy list-key suffix (e.g. "32830914588708@lid_0") so older deep links still load cleanly
  const customerId = rawDecodedId.replace(/(@lid)_\d+$/i, '$1');
  const { colorScheme } = useColorScheme();
  const isDark = colorScheme === 'dark';
  const c = isDark ? colors.dark : colors.light;
  const alert = useAlert();

  const { data: chatData, isLoading, isError, error, refetch } = useChatDetails(customerId);
  const takeoverMutation = useTakeoverChat();
  const releaseTakeoverMutation = useReleaseTakeoverChat();
  const sendMutation = useSendChatMessage();
  const reportVendorTypingMutation = useReportChatVendorTyping();
  const updateMetaMutation = useUpdateChatMeta();
  const draftReplyMutation = useDraftChatReply();
  const addNoteMutation = useAddChatNote();

  const [replyText, setReplyText] = useState('');
  const [showOptionsModal, setShowOptionsModal] = useState(false);
  const [showSearchBar, setShowSearchBar] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [showToolsTray, setShowToolsTray] = useState(false);
  const [activeDraftTone, setActiveDraftTone] = useState<DraftTone | null>(null);
  const [quotedMessage, setQuotedMessage] = useState<QuotedMessagePreview | null>(null);
  const [selectedMessage, setSelectedMessage] = useState<ChatMessage | null>(null);
  const [showNotesModal, setShowNotesModal] = useState(false);
  const [newNoteText, setNewNoteText] = useState('');
  const [showProfileModal, setShowProfileModal] = useState(false);
  const [labelInput, setLabelInput] = useState('');
  const [isManualRefreshing, setIsManualRefreshing] = useState(false);
  const [optimisticMessages, setOptimisticMessages] = useState<OptimisticMessage[]>([]);
  const [showScrollToBottom, setShowScrollToBottom] = useState(false);
  const [hasNewBelow, setHasNewBelow] = useState(false);

  const [localVendorChatActive, setLocalVendorChatActive] = useState(false);
  const [remainingTakeoverSec, setRemainingTakeoverSec] = useState(0);

  const lastTypingPingRef = useRef(0);
  const markedReadForIdRef = useRef<string | null>(null);
  const scrollRef = useRef<any>(null);
  const composerInputRef = useRef<any>(null);
  const isNearBottomRef = useRef(true);
  const prevServerCountRef = useRef(0);
  const forceScrollBottomRef = useRef(true);

  const {
    containerRef: chatRootRef,
    onContainerLayout: handleChatLayout,
    bottomPadding: chatBottomPadding,
  } = useKeyboardBottomInset({
    closedMinPadding: 0,
    openPadding: 6,
    onKeyboardShow: () => {
      if (isNearBottomRef.current) {
        setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 60);
      }
    },
  });

  const isHumanOverride = Boolean(chatData?.isHumanOverride || localVendorChatActive);
  const isPinned = Boolean(chatData?.pinned);
  const isMuted = Boolean(chatData?.muted);
  const isArchived = Boolean(chatData?.archived);
  const customLabel = typeof chatData?.customLabel === 'string' ? chatData.customLabel.trim() : '';

  const notes: ChatNoteItem[] = useMemo(() => {
    const raw = Array.isArray(chatData?.notes) ? chatData.notes : [];
    return raw
      .map((item: any) => {
        if (typeof item === 'string') return { note: item };
        return {
          note: String(item?.note || item?.text || '').trim(),
          createdAt: item?.createdAt || item?.created_at,
        };
      })
      .filter((n: ChatNoteItem) => n.note.length > 0);
  }, [chatData?.notes]);

  const serverMessages: ChatMessage[] = useMemo(
    () => (Array.isArray(chatData?.messages) ? chatData.messages : []),
    [chatData?.messages]
  );

  // Reconcile optimistic messages against freshly fetched server messages
  useEffect(() => {
    if (optimisticMessages.length === 0) return;
    setOptimisticMessages((prev) =>
      prev.filter((opt) => {
        if (opt.status === 'failed') return true;
        // Check server messages added since this optimistic message was created
        const recentHuman = serverMessages
          .slice(Math.max(0, opt.baseServerCount - 2))
          .some(
            (m) =>
              m.sender === 'human' &&
              String(m.text || '').trim() === opt.text.trim()
          );
        if (recentHuman) return false;
        // Safety expiry after 30s if backend already normalized the text
        if (opt.status === 'sent' && Date.now() - opt.createdAtMs > 15000) {
          return false;
        }
        return true;
      })
    );
  }, [serverMessages, optimisticMessages.length]);

  const allMessages: ChatMessage[] = useMemo(
    () => [...serverMessages, ...optimisticMessages],
    [serverMessages, optimisticMessages]
  );

  const normalizedSearch = searchQuery.trim().toLowerCase();
  const visibleMessages: ChatMessage[] = useMemo(() => {
    if (!showSearchBar || !normalizedSearch) return allMessages;
    return allMessages.filter((m) =>
      String(m.text || '').toLowerCase().includes(normalizedSearch)
    );
  }, [allMessages, showSearchBar, normalizedSearch]);

  const searchMatchCount =
    showSearchBar && normalizedSearch ? visibleMessages.length : 0;

  const customerName = chatData?.customerName || formatFallbackName(customerId);
  const customerPhone =
    chatData?.customerPhone ||
    (customerId &&
    !/@lid$/i.test(customerId) &&
    (customerId.startsWith('+') || /^\d+$/.test(customerId))
      ? customerId
      : undefined);

  const isAiComposing = !isHumanOverride && Boolean(chatData?.isAiComposing);
  const aiDraftMessage = chatData?.aiDraftMessage || '';

  // Auto mark-read once per opened chat thread
  useEffect(() => {
    if (!customerId || markedReadForIdRef.current === customerId) return;
    markedReadForIdRef.current = customerId;
    updateMetaMutation.mutate({ customerId, read: true });
  }, [customerId]);

  // Reset optimistic messages if navigating to a different customer
  useEffect(() => {
    setOptimisticMessages([]);
    setQuotedMessage(null);
    setSearchQuery('');
    setShowSearchBar(false);
    forceScrollBottomRef.current = true;
    prevServerCountRef.current = 0;
    setHasNewBelow(false);
  }, [customerId]);

  // Clean focus refetch + 5s live polling interval (pauses when screen loses focus)
  useFocusEffect(
    useCallback(() => {
      if (!customerId) return;
      refetch();
      const iv = setInterval(() => {
        refetch();
      }, 5000);
      return () => clearInterval(iv);
    }, [customerId, refetch])
  );

  // Sync vendor takeover countdown from server
  useEffect(() => {
    const serverSec = Number(chatData?.vendorTakeoverRemainingSec || 0);
    if (chatData?.vendorChatActive && serverSec > 0) {
      setLocalVendorChatActive(true);
      setRemainingTakeoverSec(serverSec);
    } else if (!chatData?.isHumanOverride) {
      setLocalVendorChatActive(false);
      setRemainingTakeoverSec(0);
    }
  }, [
    chatData?.vendorChatActive,
    chatData?.vendorTakeoverRemainingSec,
    chatData?.isHumanOverride,
  ]);

  // 1-second local countdown for the active vendor takeover window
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
  }, [localVendorChatActive, remainingTakeoverSec > 0, refetch]);

  // Track new incoming messages while scrolled up vs auto-scroll when near bottom
  useEffect(() => {
    const grew = serverMessages.length > prevServerCountRef.current;
    prevServerCountRef.current = serverMessages.length;

    if (showSearchBar && normalizedSearch) return;

    if (forceScrollBottomRef.current || isNearBottomRef.current) {
      const t = setTimeout(() => {
        scrollRef.current?.scrollToEnd({ animated: !forceScrollBottomRef.current });
        forceScrollBottomRef.current = false;
        setHasNewBelow(false);
      }, 80);
      return () => clearTimeout(t);
    } else if (grew) {
      setHasNewBelow(true);
    }
  }, [
    serverMessages.length,
    optimisticMessages.length,
    isAiComposing,
    aiDraftMessage,
    showSearchBar,
    normalizedSearch,
  ]);

  const handleScroll = (event: any) => {
    const { layoutMeasurement, contentOffset, contentSize } = event.nativeEvent;
    const distFromBottom =
      contentSize.height - layoutMeasurement.height - contentOffset.y;
    const nearBottom = distFromBottom < 120;
    isNearBottomRef.current = nearBottom;
    const shouldShowJump = distFromBottom > 180;
    if (shouldShowJump !== showScrollToBottom) {
      setShowScrollToBottom(shouldShowJump);
    }
    if (nearBottom && hasNewBelow) {
      setHasNewBelow(false);
    }
  };

  const jumpToBottom = () => {
    safeHaptics.selection();
    isNearBottomRef.current = true;
    setHasNewBelow(false);
    setShowScrollToBottom(false);
    scrollRef.current?.scrollToEnd({ animated: true });
  };

  const handleManualRefresh = async () => {
    setIsManualRefreshing(true);
    try {
      await refetch();
    } finally {
      setIsManualRefreshing(false);
    }
  };

  const handleVendorTypingStart = () => {
    if (!customerId) return;
    setLocalVendorChatActive(true);
    setRemainingTakeoverSec(300);
    const now = Date.now();
    if (now - lastTypingPingRef.current > 4000) {
      lastTypingPingRef.current = now;
      reportVendorTypingMutation.mutate({ customerId, active: true });
    }
  };

  const handleTakeover = async () => {
    if (!customerId) return;
    try {
      safeHaptics.impact();
      await takeoverMutation.mutateAsync(customerId);
      setLocalVendorChatActive(true);
      setRemainingTakeoverSec(3600);
      alert.info(
        'Manual Override Active',
        'Biblo AI is paused. You are now replying directly in this chat.'
      );
      refetch();
    } catch (e: any) {
      alert.error('Takeover Failed', getApiErrorMessage(e, 'Could not pause Biblo AI.'));
    }
  };

  const handleReleaseTakeover = async () => {
    if (!customerId) return;
    try {
      safeHaptics.impact();
      await releaseTakeoverMutation.mutateAsync(customerId);
      setLocalVendorChatActive(false);
      setRemainingTakeoverSec(0);
      alert.success(
        'Biblo AI Resumed',
        'Autopilot restored. Biblo AI is now handling this customer.'
      );
      refetch();
    } catch (e: any) {
      alert.error('Handback Failed', getApiErrorMessage(e, 'Could not resume Biblo AI.'));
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
    const raw = replyText.trim();
    if (!raw || !customerId) return;

    const quotePrefix = quotedMessage
      ? `> ${quotedMessage.text.replace(/\s+/g, ' ').slice(0, 120)}\n\n`
      : '';
    const finalText = `${quotePrefix}${raw}`;

    const optId = `opt-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const optimistic: OptimisticMessage = {
      id: optId,
      sender: 'human',
      text: finalText,
      time: formatNowTime(),
      status: 'sending',
      dateKey: new Date().toISOString(),
      baseServerCount: serverMessages.length,
      createdAtMs: Date.now(),
    };

    safeHaptics.impact();
    setOptimisticMessages((prev) => [...prev, optimistic]);
    setReplyText('');
    setQuotedMessage(null);
    setShowToolsTray(false);
    isNearBottomRef.current = true;
    forceScrollBottomRef.current = true;
    setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 40);

    try {
      await sendMutation.mutateAsync({ customerId, text: finalText });
      setOptimisticMessages((prev) =>
        prev.map((m) => (m.id === optId ? { ...m, status: 'sent' } : m))
      );
      setLocalVendorChatActive(true);
      setRemainingTakeoverSec(300);
      refetch();
    } catch (e: any) {
      setOptimisticMessages((prev) =>
        prev.map((m) => (m.id === optId ? { ...m, status: 'failed' } : m))
      );
      alert.error(
        'Failed to Send',
        getApiErrorMessage(e, 'Could not deliver message to customer.')
      );
    }
  };

  const handleRetryFailedOptimistic = async (msg: ChatMessage) => {
    if (!customerId) return;
    setOptimisticMessages((prev) =>
      prev.map((m) => (m.id === msg.id ? { ...m, status: 'sending' } : m))
    );
    try {
      await sendMutation.mutateAsync({ customerId, text: msg.text });
      setOptimisticMessages((prev) =>
        prev.map((m) => (m.id === msg.id ? { ...m, status: 'sent' } : m))
      );
      setLocalVendorChatActive(true);
      setRemainingTakeoverSec(300);
      refetch();
    } catch (e: any) {
      setOptimisticMessages((prev) =>
        prev.map((m) => (m.id === msg.id ? { ...m, status: 'failed' } : m))
      );
      alert.error(
        'Retry Failed',
        getApiErrorMessage(e, 'Could not deliver message to customer.')
      );
    }
  };

  const handleGenerateDraft = async (tone: DraftTone) => {
    if (!customerId || draftReplyMutation.isPending) return;
    safeHaptics.selection();
    setActiveDraftTone(tone);
    try {
      const res = await draftReplyMutation.mutateAsync({ customerId, tone });
      if (res?.draft) {
        setReplyText(res.draft);
        handleVendorTypingStart();
        setTimeout(() => composerInputRef.current?.focus(), 80);
      } else {
        alert.warning('No Draft Ready', 'Biblo could not draft a reply for this thread right now.');
      }
    } catch (e: any) {
      alert.error(
        'Draft Failed',
        getApiErrorMessage(e, 'Could not generate an AI reply draft.')
      );
    } finally {
      setActiveDraftTone(null);
    }
  };

  const handleApplyTemplate = (templateText: string) => {
    safeHaptics.selection();
    setReplyText(templateText);
    handleVendorTypingStart();
    setShowToolsTray(false);
    setTimeout(() => composerInputRef.current?.focus(), 80);
  };

  const handleMetaToggle = async (
    patch: { pinned?: boolean; muted?: boolean; archived?: boolean },
    successTitle: string,
    successBody: string
  ) => {
    if (!customerId) return;
    safeHaptics.selection();
    try {
      await updateMetaMutation.mutateAsync({ customerId, ...patch });
      alert.success(successTitle, successBody);
    } catch (e: any) {
      alert.error('Update Failed', getApiErrorMessage(e, 'Could not update chat settings.'));
    }
  };

  const openProfileModal = () => {
    setLabelInput(customLabel);
    setShowProfileModal(true);
  };

  const handleSaveLabel = async () => {
    if (!customerId) return;
    const trimmed = labelInput.trim();
    try {
      safeHaptics.impact();
      await updateMetaMutation.mutateAsync({
        customerId,
        customLabel: trimmed || null,
      });
      setShowProfileModal(false);
      alert.success(
        trimmed ? 'Label Updated' : 'Label Cleared',
        trimmed ? `Saved as “${trimmed}”.` : 'Custom contact label removed.'
      );
    } catch (e: any) {
      alert.error('Save Failed', getApiErrorMessage(e, 'Could not save contact label.'));
    }
  };

  const handleAddNote = async () => {
    const note = newNoteText.trim();
    if (!note || !customerId) return;
    try {
      safeHaptics.impact();
      await addNoteMutation.mutateAsync({ customerId, note });
      setNewNoteText('');
      refetch();
    } catch (e: any) {
      alert.error('Note Failed', getApiErrorMessage(e, 'Could not save private note.'));
    }
  };

  const copyOrShareText = async (text: string, label: string) => {
    try {
      if (
        Platform.OS === 'web' &&
        typeof navigator !== 'undefined' &&
        (navigator as any)?.clipboard?.writeText
      ) {
        await (navigator as any).clipboard.writeText(text);
        safeHaptics.notification();
        alert.success('Copied', `${label} copied to clipboard.`);
        return;
      }
      await Share.share({ message: text, title: label });
    } catch (e: any) {
      alert.error(
        'Action Failed',
        getApiErrorMessage(e, `Could not share ${label.toLowerCase()}.`)
      );
    }
  };

  const handleExportTranscript = async () => {
    if (allMessages.length === 0) {
      alert.info('Nothing to Export', 'There are no messages in this chat yet.');
      return;
    }
    const header = [
      `Biblio Chat Transcript — ${customerName}`,
      customerPhone ? `Phone: ${customerPhone}` : null,
      customLabel ? `Label: ${customLabel}` : null,
      `Exported: ${new Date().toLocaleString('en-NG')}`,
      '----------------------------------------',
    ]
      .filter(Boolean)
      .join('\n');

    const body = allMessages
      .map((m) => {
        const who =
          m.sender === 'customer' ? customerName : m.sender === 'ai' ? 'Biblo AI' : 'You';
        return `[${m.time || '--'}] ${who}: ${m.text}`;
      })
      .join('\n');

    try {
      await Share.share({
        title: `Transcript — ${customerName}`,
        message: `${header}\n\n${body}`,
      });
    } catch (e: any) {
      alert.error(
        'Export Failed',
        getApiErrorMessage(e, 'Could not export conversation transcript.')
      );
    }
  };

  const handleLongPressMessage = (msg: ChatMessage) => {
    setSelectedMessage(msg);
  };

  const handleQuoteSelected = () => {
    if (!selectedMessage) return;
    const senderLabel =
      selectedMessage.sender === 'customer'
        ? customerName
        : selectedMessage.sender === 'ai'
        ? 'Biblo AI'
        : 'You';
    setQuotedMessage({
      id: selectedMessage.id,
      senderLabel,
      text: selectedMessage.text.replace(/^>.*\n+/, '').trim(),
    });
    setSelectedMessage(null);
    setTimeout(() => composerInputRef.current?.focus(), 100);
  };

  const handleAskBiblioAboutSelected = () => {
    if (!selectedMessage) return;
    const snippet = selectedMessage.text.trim();
    setSelectedMessage(null);
    router.push({
      pathname: '/biblio-assistant',
      params: {
        draftText: `Help me respond to this message from ${customerName}: "${snippet}"`,
      },
    } as any);
  };

  const grouped = useMemo(
    () => groupMessagesByDay(visibleMessages as any),
    [visibleMessages]
  );

  const maskedRef = useMemo(() => {
    if (customerPhone) return customerPhone;
    const digits = customerId.replace(/\D/g, '');
    return digits.length >= 4 ? `Contact #${digits.slice(-6)}` : 'WhatsApp Thread';
  }, [customerId, customerPhone]);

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
    >
      {/* Upgraded Header */}
      <View
        style={{
          backgroundColor: c.surface,
          borderBottomColor: c.border,
          paddingTop: Math.max(insets.top, 14),
        }}
        className="px-3 pb-2.5 border-b flex-row items-center"
      >
        <Pressable
          onPress={() =>
            router.canGoBack() ? router.back() : router.replace('/(tabs)/chats' as any)
          }
          hitSlop={10}
          className="mr-1.5 active:opacity-60 p-1.5"
          accessibilityLabel="Go back"
        >
          <ArrowLeft size={22} color={c.textPrimary} />
        </Pressable>

        <Pressable
          onPress={openProfileModal}
          className="flex-row items-center flex-1 mr-2 active:opacity-75"
        >
          <Avatar name={customerName} size={38} online={chatData?.isOnline} />
          <View className="flex-1 ml-2.5">
            <View className="flex-row items-center" style={{ gap: 6 }}>
              <Text
                style={{ color: c.textPrimary }}
                className="font-bold text-[15px] flex-shrink"
                numberOfLines={1}
              >
                {customerName}
              </Text>
              {customLabel ? (
                <View
                  style={{ backgroundColor: c.accentSoft }}
                  className="px-2 py-0.5 rounded-full"
                >
                  <Text
                    style={{ color: c.accent }}
                    className="text-[10px] font-bold"
                    numberOfLines={1}
                  >
                    {customLabel}
                  </Text>
                </View>
              ) : null}
            </View>

            <View className="flex-row items-center mt-0.5" style={{ gap: 5 }}>
              {isHumanOverride ? (
                <View
                  style={{
                    width: 6,
                    height: 6,
                    borderRadius: 3,
                    backgroundColor: c.settled,
                  }}
                />
              ) : (
                <Bot size={11} color={c.accent} />
              )}
              <Text
                style={{ color: isHumanOverride ? c.settled : c.accent }}
                className="text-[11px] font-semibold"
              >
                {isHumanOverride ? 'Manual · You' : 'Biblo AI'}
              </Text>
              {isPinned ? <Pin size={10} color={c.textTertiary} /> : null}
              {isMuted ? <BellOff size={10} color={c.textTertiary} /> : null}
              {isArchived ? <Archive size={10} color={c.textTertiary} /> : null}
            </View>
          </View>
        </Pressable>

        <View className="flex-row items-center" style={{ gap: 6 }}>
          <Pressable
            onPress={() => {
              safeHaptics.selection();
              setShowSearchBar((prev) => {
                if (prev) setSearchQuery('');
                return !prev;
              });
            }}
            style={{
              backgroundColor: showSearchBar ? c.accentSoft : c.surfaceAlt,
            }}
            className="w-9 h-9 rounded-full items-center justify-center active:opacity-70"
            accessibilityLabel="Search messages"
          >
            {showSearchBar ? (
              <X size={16} color={c.accent} />
            ) : (
              <Search size={16} color={c.textPrimary} />
            )}
          </Pressable>

          {customerPhone ? (
            <Pressable
              onPress={handleCall}
              style={{ backgroundColor: c.surfaceAlt }}
              className="w-9 h-9 rounded-full items-center justify-center active:opacity-70"
              accessibilityLabel="Call customer"
            >
              <Phone size={16} color={c.textPrimary} />
            </Pressable>
          ) : null}

          <Pressable
            onPress={() => setShowOptionsModal(true)}
            style={{ backgroundColor: c.surfaceAlt }}
            className="w-9 h-9 rounded-full items-center justify-center active:opacity-70"
            accessibilityLabel="Chat options"
          >
            <MoreVertical size={16} color={c.textPrimary} />
          </Pressable>
        </View>
      </View>

      {/* Toggleable In-Chat Search Bar */}
      {showSearchBar ? (
        <Animated.View
          entering={FadeInDown.duration(160)}
          exiting={FadeOut.duration(110)}
          style={{ backgroundColor: c.surface, borderBottomColor: c.border }}
          className="px-4 py-2 border-b flex-row items-center"
        >
          <View
            style={{ backgroundColor: c.bg, borderColor: c.border }}
            className="flex-1 flex-row items-center border rounded-xl px-3 h-9"
          >
            <Search size={14} color={c.textTertiary} />
            <TextInput
              value={searchQuery}
              onChangeText={setSearchQuery}
              placeholder="Search messages in this chat..."
              placeholderTextColor={c.textTertiary}
              style={{ color: c.textPrimary }}
              className="flex-1 text-sm ml-2 py-0"
              autoFocus
              returnKeyType="search"
            />
            {searchQuery.length > 0 ? (
              <Pressable onPress={() => setSearchQuery('')} hitSlop={8}>
                <X size={14} color={c.textTertiary} />
              </Pressable>
            ) : null}
          </View>
          {normalizedSearch ? (
            <Text
              style={{ color: searchMatchCount > 0 ? c.accent : c.textTertiary }}
              className="text-xs font-bold ml-2.5"
            >
              {searchMatchCount} {searchMatchCount === 1 ? 'match' : 'matches'}
            </Text>
          ) : null}
        </Animated.View>
      ) : null}

      {/* Enhanced Takeover / Hand-Back Banner */}
      {!isHumanOverride ? (
        <View
          style={{ backgroundColor: c.accentSoft, borderBottomColor: c.border }}
          className="px-4 py-2 flex-row items-center justify-between border-b"
        >
          <View className="flex-row items-center flex-1 mr-3">
            <View className="mr-2">
              <BeanMascot state="working" size="xs" />
            </View>
            <Text
              style={{ color: c.textPrimary }}
              className="text-xs flex-1 font-medium"
              numberOfLines={1}
            >
              Biblo AI is replying automatically.
            </Text>
          </View>
          <Pressable
            onPress={handleTakeover}
            disabled={takeoverMutation.isPending}
            style={{ backgroundColor: c.accent }}
            className="px-3 py-1.5 rounded-full active:opacity-80"
          >
            {takeoverMutation.isPending ? (
              <InlineLoadingDots color="#FFFFFF" size={4} />
            ) : (
              <Text className="text-white text-[11px] font-bold">Take over</Text>
            )}
          </Pressable>
        </View>
      ) : (
        <View
          style={{ backgroundColor: c.settledTint, borderBottomColor: c.border }}
          className="px-4 py-2 flex-row items-center justify-between border-b"
        >
          <View className="flex-row items-center flex-1 mr-3">
            <View className="mr-2">
              <BeanMascot state="stepped_back" size="xs" />
            </View>
            <Text
              style={[typography.tabularNums, { color: c.textPrimary }]}
              className="text-xs flex-1 font-medium"
              numberOfLines={1}
            >
              {remainingTakeoverSec > 0
                ? `Manual mode · Auto-resumes in ${formatCountdown(remainingTakeoverSec)}`
                : 'You are replying · Biblo AI is paused'}
            </Text>
          </View>
          <Pressable
            onPress={handleReleaseTakeover}
            disabled={releaseTakeoverMutation.isPending}
            style={{ backgroundColor: c.settled }}
            className="px-3 py-1.5 rounded-full active:opacity-80"
          >
            {releaseTakeoverMutation.isPending ? (
              <InlineLoadingDots color="#FFFFFF" size={4} />
            ) : (
              <Text className="text-white text-[11px] font-bold">
                Hand back to Biblo
              </Text>
            )}
          </Pressable>
        </View>
      )}

      {/* Query error alert banner */}
      {isError ? (
        <View
          style={{ backgroundColor: c.dangerSoft, borderColor: c.danger }}
          className="mx-4 mt-3 p-3 rounded-2xl border flex-row items-center justify-between"
        >
          <View className="flex-row items-center flex-1 mr-2">
            <AlertCircle size={16} color={c.danger} />
            <Text style={{ color: c.danger }} className="text-xs font-medium ml-2 flex-1">
              {getApiErrorMessage(error, 'Failed to load conversation messages.')}
            </Text>
          </View>
          <Pressable
            onPress={() => refetch()}
            style={{ backgroundColor: isDark ? 'rgba(240,116,108,0.16)' : 'rgba(185,56,50,0.1)' }}
            className="px-2.5 py-1.5 rounded-lg active:opacity-70 flex-row items-center"
          >
            <RefreshCw size={12} color={c.danger} />
            <Text style={{ color: c.danger }} className="text-xs font-bold ml-1">
              Retry
            </Text>
          </Pressable>
        </View>
      ) : null}

      {/* Message Stream */}
      <View className="flex-1 relative">
        <ScrollView
          ref={scrollRef}
          className="flex-1 px-4 pt-3"
          contentContainerStyle={{ paddingBottom: 18, flexGrow: 1 }}
          onScroll={handleScroll}
          scrollEventThrottle={16}
          keyboardShouldPersistTaps="handled"
          refreshControl={
            <RefreshControl
              refreshing={isManualRefreshing}
              onRefresh={handleManualRefresh}
              tintColor={c.accent}
              colors={[c.accent]}
            />
          }
          onContentSizeChange={() => {
            if (showSearchBar && normalizedSearch) return;
            if (forceScrollBottomRef.current) {
              scrollRef.current?.scrollToEnd({ animated: false });
            }
          }}
        >
          {isLoading ? (
            <ChatLoadSkeleton />
          ) : !customerId ? (
            <EmptyState
              beanState="problem"
              title="Couldn't open this chat"
              subtitle="This conversation link didn't include a customer reference. Head back to try again."
              actionLabel="Back to Chats"
              onAction={() =>
                router.canGoBack() ? router.back() : router.replace('/(tabs)/chats' as any)
              }
            />
          ) : showSearchBar && normalizedSearch && visibleMessages.length === 0 ? (
            <EmptyState
              beanState="allHandled"
              title="No matching messages"
              subtitle={`Nothing matched “${searchQuery.trim()}” in this thread.`}
              actionLabel="Clear Search"
              onAction={() => setSearchQuery('')}
            />
          ) : allMessages.length === 0 && !isAiComposing ? (
            <EmptyState
              beanState="allHandled"
              title="No messages yet"
              subtitle={`Replies with ${customerName} will show up right here.`}
            />
          ) : (
            <>
              {grouped.map((group, gi) => (
                <View key={`g-${gi}`}>
                  {!!group.label && <DateSeparator label={group.label} />}
                  {group.items.map((msg: any, idx: number) => (
                    <MessageBubble
                      key={msg.id ?? `${gi}-${idx}`}
                      message={msg}
                      index={idx}
                      isHighlighted={Boolean(showSearchBar && normalizedSearch)}
                      onLongPress={handleLongPressMessage}
                    />
                  ))}
                </View>
              ))}

              {/* Streaming AI draft / typing indicator */}
              {!normalizedSearch && isAiComposing && aiDraftMessage ? (
                <MessageBubble
                  message={{ id: 'draft', sender: 'ai', text: aiDraftMessage, time: '' }}
                  index={visibleMessages.length}
                  isDraft={true}
                />
              ) : !normalizedSearch && isAiComposing ? (
                <TypingIndicator />
              ) : null}
            </>
          )}
        </ScrollView>

        {/* Floating Jump-to-Bottom Button */}
        {showScrollToBottom ? (
          <Animated.View
            entering={FadeIn.duration(140)}
            exiting={FadeOut.duration(110)}
            style={{ position: 'absolute', right: 16, bottom: 14 }}
          >
            <Pressable
              onPress={jumpToBottom}
              style={[
                shadows.md,
                {
                  backgroundColor: c.surface,
                  borderColor: hasNewBelow ? c.accent : c.border,
                  borderWidth: hasNewBelow ? 1.5 : 1,
                },
              ]}
              className="w-10 h-10 rounded-full items-center justify-center active:opacity-80"
              accessibilityLabel="Scroll to latest messages"
            >
              <ArrowDown size={18} color={hasNewBelow ? c.accent : c.textPrimary} />
              {hasNewBelow ? (
                <View
                  style={{
                    position: 'absolute',
                    top: -2,
                    right: -2,
                    width: 10,
                    height: 10,
                    borderRadius: 5,
                    backgroundColor: c.accent,
                    borderWidth: 1.5,
                    borderColor: c.surface,
                  }}
                />
              ) : null}
            </Pressable>
          </Animated.View>
        ) : null}
      </View>

      {/* Collapsible AI Reply Copilot + Quick-Reply Templates Tray */}
      {showToolsTray ? (
        <Animated.View
          entering={FadeInDown.duration(160)}
          exiting={FadeOut.duration(110)}
          style={{ backgroundColor: c.surface, borderTopColor: c.border }}
          className="border-t pt-2.5 pb-2 px-3.5"
        >
          {/* AI Reply Copilot Row */}
          <View className="flex-row items-center justify-between mb-2">
            <View className="flex-row items-center" style={{ gap: 5 }}>
              <Sparkles size={13} color={c.accent} />
              <Text style={{ color: c.textPrimary }} className="text-xs font-bold">
                AI Reply Copilot
              </Text>
            </View>
            <Pressable onPress={() => setShowToolsTray(false)} hitSlop={8}>
              <Text style={{ color: c.textTertiary }} className="text-[11px] font-semibold">
                Hide
              </Text>
            </Pressable>
          </View>

          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={{ gap: 8, paddingRight: 8 }}
            className="mb-2.5"
          >
            {AI_TONE_OPTIONS.map(({ tone, label }) => {
              const isBusy = draftReplyMutation.isPending && activeDraftTone === tone;
              return (
                <Pressable
                  key={tone}
                  onPress={() => handleGenerateDraft(tone)}
                  disabled={draftReplyMutation.isPending}
                  style={{
                    backgroundColor: c.accentSoft,
                    borderColor: isDark ? 'rgba(75,123,245,0.35)' : 'rgba(27,85,226,0.2)',
                    borderWidth: 1,
                    opacity: draftReplyMutation.isPending && !isBusy ? 0.55 : 1,
                  }}
                  className="px-3.5 py-2 rounded-full flex-row items-center active:opacity-75"
                >
                  {isBusy ? (
                    <InlineLoadingDots color={c.accent} size={4} />
                  ) : (
                    <>
                      <Sparkles size={11} color={c.accent} />
                      <Text style={{ color: c.accent }} className="text-xs font-bold ml-1.5">
                        {label}
                      </Text>
                    </>
                  )}
                </Pressable>
              );
            })}
          </ScrollView>

          {/* Quick-Reply Templates Row */}
          <View className="flex-row items-center mb-1.5" style={{ gap: 5 }}>
            <Zap size={12} color={c.textSecondary} />
            <Text style={{ color: c.textSecondary }} className="text-[11px] font-semibold">
              Quick Replies
            </Text>
          </View>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={{ gap: 8, paddingRight: 8 }}
          >
            {QUICK_REPLY_TEMPLATES.map((tpl) => (
              <Pressable
                key={tpl.id}
                onPress={() => handleApplyTemplate(tpl.text)}
                style={{ backgroundColor: c.surfaceAlt, borderColor: c.border, borderWidth: 1 }}
                className="px-3 py-1.5 rounded-full active:opacity-75"
              >
                <Text style={{ color: c.textPrimary }} className="text-xs font-medium">
                  {tpl.label}
                </Text>
              </Pressable>
            ))}
          </ScrollView>
        </Animated.View>
      ) : null}

      {/* Upgraded Composer Bar */}
      <ChatInputBar
        isHumanOverride={isHumanOverride}
        value={replyText}
        onChangeText={setReplyText}
        onSend={handleSend}
        isSending={sendMutation.isPending}
        onRequestTakeover={handleTakeover}
        isTakingOver={takeoverMutation.isPending}
        onReleaseTakeover={handleReleaseTakeover}
        isReleasingTakeover={releaseTakeoverMutation.isPending}
        aiGhostDraft={aiDraftMessage}
        onVendorTypingStart={handleVendorTypingStart}
        remainingTakeoverSec={remainingTakeoverSec}
        quotedMessage={quotedMessage}
        onClearQuote={() => setQuotedMessage(null)}
        showTools={showToolsTray}
        onToggleTools={() => {
          safeHaptics.selection();
          setShowToolsTray((prev) => !prev);
        }}
        bottomInset={Platform.OS === 'ios' ? 4 : Math.max(insets.bottom, 10)}
        inputRef={composerInputRef}
      />

      {/* Message Long-Press Action Sheet */}
      <Modal
        visible={Boolean(selectedMessage)}
        transparent
        animationType="fade"
        onRequestClose={() => setSelectedMessage(null)}
      >
        <Pressable
          onPress={() => setSelectedMessage(null)}
          className="flex-1 bg-black/55 justify-end"
        >
          <Pressable
            onPress={(e) => e.stopPropagation()}
            style={{
              backgroundColor: c.surface,
              borderColor: c.border,
              paddingBottom: Math.max(insets.bottom + 16, 24),
            }}
            className="rounded-t-3xl px-5 pt-5 border-t"
          >
            {selectedMessage ? (
              <>
                <View
                  style={{ backgroundColor: c.surfaceAlt, borderLeftColor: c.accent, borderLeftWidth: 3 }}
                  className="px-3.5 py-2.5 rounded-xl mb-4"
                >
                  <Text style={{ color: c.textTertiary }} className="text-[11px] font-semibold mb-0.5">
                    {selectedMessage.sender === 'customer'
                      ? customerName
                      : selectedMessage.sender === 'ai'
                      ? 'Biblo AI'
                      : 'You'}{' '}
                    {selectedMessage.time ? `· ${selectedMessage.time}` : ''}
                  </Text>
                  <Text style={{ color: c.textPrimary }} className="text-sm" numberOfLines={3}>
                    {selectedMessage.text}
                  </Text>
                </View>

                <View className="gap-2">
                  {selectedMessage.status === 'failed' ? (
                    <Pressable
                      onPress={() => {
                        const target = selectedMessage;
                        setSelectedMessage(null);
                        handleRetryFailedOptimistic(target);
                      }}
                      style={{ backgroundColor: c.dangerSoft }}
                      className="flex-row items-center p-3.5 rounded-2xl active:opacity-75"
                    >
                      <RefreshCw size={18} color={c.danger} style={{ marginRight: 12 }} />
                      <Text style={{ color: c.danger }} className="font-bold text-sm">
                        Retry Sending Message
                      </Text>
                    </Pressable>
                  ) : null}

                  <Pressable
                    onPress={handleQuoteSelected}
                    style={{ backgroundColor: c.surfaceAlt }}
                    className="flex-row items-center p-3.5 rounded-2xl active:opacity-75"
                  >
                    <CornerUpLeft size={18} color={c.accent} style={{ marginRight: 12 }} />
                    <View className="flex-1">
                      <Text style={{ color: c.textPrimary }} className="font-bold text-sm">
                        Quote Reply
                      </Text>
                      <Text style={{ color: c.textSecondary }} className="text-xs">
                        Reply directly with this snippet quoted
                      </Text>
                    </View>
                  </Pressable>

                  <Pressable
                    onPress={() => {
                      const text = selectedMessage.text;
                      setSelectedMessage(null);
                      copyOrShareText(text, 'Message');
                    }}
                    style={{ backgroundColor: c.surfaceAlt }}
                    className="flex-row items-center p-3.5 rounded-2xl active:opacity-75"
                  >
                    <Copy size={18} color={c.textPrimary} style={{ marginRight: 12 }} />
                    <View className="flex-1">
                      <Text style={{ color: c.textPrimary }} className="font-bold text-sm">
                        Copy Text
                      </Text>
                      <Text style={{ color: c.textSecondary }} className="text-xs">
                        {Platform.OS === 'web'
                          ? 'Copy message to clipboard'
                          : 'Copy or share this message'}
                      </Text>
                    </View>
                  </Pressable>

                  <Pressable
                    onPress={handleAskBiblioAboutSelected}
                    style={{ backgroundColor: c.accentSoft }}
                    className="flex-row items-center p-3.5 rounded-2xl active:opacity-75"
                  >
                    <Sparkles size={18} color={c.accent} style={{ marginRight: 12 }} />
                    <View className="flex-1">
                      <Text style={{ color: c.accent }} className="font-bold text-sm">
                        Ask Biblio About This
                      </Text>
                      <Text style={{ color: c.textSecondary }} className="text-xs">
                        Open in Biblio Assistant with this message
                      </Text>
                    </View>
                  </Pressable>
                </View>
              </>
            ) : null}
          </Pressable>
        </Pressable>
      </Modal>

      {/* Customer Profile / Rename Modal */}
      <Modal
        visible={showProfileModal}
        transparent
        animationType="fade"
        onRequestClose={() => setShowProfileModal(false)}
      >
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
          className="flex-1"
        >
          <Pressable
            onPress={() => setShowProfileModal(false)}
            className="flex-1 bg-black/60 justify-end"
          >
            <Pressable
              onPress={(e) => e.stopPropagation()}
              style={{
                backgroundColor: c.surface,
                borderColor: c.border,
                paddingBottom: Math.max(insets.bottom + 16, 24),
              }}
              className="rounded-t-3xl px-5 pt-5 border-t"
            >
              <View className="flex-row items-center justify-between mb-4">
                <Text style={{ color: c.textPrimary }} className="text-lg font-bold">
                  Contact Profile
                </Text>
                <Pressable onPress={() => setShowProfileModal(false)} className="p-1.5">
                  <X size={20} color={c.textTertiary} />
                </Pressable>
              </View>

              <View className="items-center mb-4">
                <Avatar name={customerName} size={60} online={chatData?.isOnline} />
                <Text
                  style={{ color: c.textPrimary }}
                  className="text-lg font-bold mt-2.5 text-center"
                >
                  {customerName}
                </Text>
                <Text style={{ color: c.textSecondary }} className="text-xs mt-0.5">
                  {maskedRef}
                </Text>
                <View className="flex-row items-center mt-2" style={{ gap: 6 }}>
                  <View
                    style={{ backgroundColor: isHumanOverride ? c.settledTint : c.accentSoft }}
                    className="px-2.5 py-1 rounded-full"
                  >
                    <Text
                      style={{ color: isHumanOverride ? c.settled : c.accent }}
                      className="text-[11px] font-bold"
                    >
                      {isHumanOverride ? 'Manual Override' : 'Biblo AI Active'}
                    </Text>
                  </View>
                  {notes.length > 0 ? (
                    <View
                      style={{ backgroundColor: c.surfaceAlt }}
                      className="px-2.5 py-1 rounded-full"
                    >
                      <Text style={{ color: c.textSecondary }} className="text-[11px] font-semibold">
                        {notes.length} {notes.length === 1 ? 'note' : 'notes'}
                      </Text>
                    </View>
                  ) : null}
                </View>
              </View>

              {/* Rename / Custom Label */}
              <Text style={{ color: c.textSecondary }} className="text-xs font-semibold mb-1.5">
                Custom Label (shown beside contact name)
              </Text>
              <View className="flex-row items-center mb-4" style={{ gap: 8 }}>
                <TextInput
                  value={labelInput}
                  onChangeText={setLabelInput}
                  placeholder="e.g. VIP Buyer, Lagos Island, Wholesale"
                  placeholderTextColor={c.textTertiary}
                  style={{
                    backgroundColor: c.bg,
                    borderColor: c.border,
                    color: c.textPrimary,
                  }}
                  className="flex-1 border rounded-xl px-3.5 h-11 text-sm"
                  maxLength={40}
                />
                <Pressable
                  onPress={handleSaveLabel}
                  disabled={updateMetaMutation.isPending}
                  style={{ backgroundColor: c.accent }}
                  className="px-4 h-11 rounded-xl items-center justify-center active:opacity-80"
                >
                  {updateMetaMutation.isPending ? (
                    <InlineLoadingDots color="#FFFFFF" size={4} />
                  ) : (
                    <Text className="text-white text-xs font-bold">Save</Text>
                  )}
                </Pressable>
              </View>

              {/* Quick Actions Grid */}
              <View className="flex-row" style={{ gap: 8 }}>
                <Pressable
                  onPress={() => {
                    setShowProfileModal(false);
                    setShowNotesModal(true);
                  }}
                  style={{ backgroundColor: c.surfaceAlt }}
                  className="flex-1 py-3 rounded-2xl items-center active:opacity-75"
                >
                  <StickyNote size={18} color={c.accent} />
                  <Text style={{ color: c.textPrimary }} className="text-xs font-semibold mt-1">
                    Notes
                  </Text>
                </Pressable>

                <Pressable
                  onPress={() => {
                    handleMetaToggle(
                      { pinned: !isPinned },
                      isPinned ? 'Unpinned' : 'Pinned',
                      isPinned ? 'Removed from pinned chats.' : 'Chat pinned to top.'
                    );
                  }}
                  style={{ backgroundColor: isPinned ? c.accentSoft : c.surfaceAlt }}
                  className="flex-1 py-3 rounded-2xl items-center active:opacity-75"
                >
                  <Pin size={18} color={isPinned ? c.accent : c.textPrimary} />
                  <Text
                    style={{ color: isPinned ? c.accent : c.textPrimary }}
                    className="text-xs font-semibold mt-1"
                  >
                    {isPinned ? 'Unpin' : 'Pin'}
                  </Text>
                </Pressable>

                <Pressable
                  onPress={() => {
                    handleMetaToggle(
                      { muted: !isMuted },
                      isMuted ? 'Unmuted' : 'Muted',
                      isMuted ? 'Notifications resumed.' : 'Chat notifications muted.'
                    );
                  }}
                  style={{ backgroundColor: isMuted ? c.accentSoft : c.surfaceAlt }}
                  className="flex-1 py-3 rounded-2xl items-center active:opacity-75"
                >
                  {isMuted ? (
                    <Bell size={18} color={c.accent} />
                  ) : (
                    <BellOff size={18} color={c.textPrimary} />
                  )}
                  <Text
                    style={{ color: isMuted ? c.accent : c.textPrimary }}
                    className="text-xs font-semibold mt-1"
                  >
                    {isMuted ? 'Unmute' : 'Mute'}
                  </Text>
                </Pressable>

                {customerPhone ? (
                  <Pressable
                    onPress={() => {
                      setShowProfileModal(false);
                      handleCall();
                    }}
                    style={{ backgroundColor: c.surfaceAlt }}
                    className="flex-1 py-3 rounded-2xl items-center active:opacity-75"
                  >
                    <Phone size={18} color={c.settled} />
                    <Text style={{ color: c.textPrimary }} className="text-xs font-semibold mt-1">
                      Call
                    </Text>
                  </Pressable>
                ) : null}
              </View>
            </Pressable>
          </Pressable>
        </KeyboardAvoidingView>
      </Modal>

      {/* Private Merchant Notes Modal */}
      <Modal
        visible={showNotesModal}
        transparent
        animationType="fade"
        onRequestClose={() => setShowNotesModal(false)}
      >
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
          className="flex-1"
        >
          <Pressable
            onPress={() => setShowNotesModal(false)}
            className="flex-1 bg-black/60 justify-end"
          >
            <Pressable
              onPress={(e) => e.stopPropagation()}
              style={{
                backgroundColor: c.surface,
                borderColor: c.border,
                maxHeight: '80%',
                paddingBottom: Math.max(insets.bottom + 14, 22),
              }}
              className="rounded-t-3xl px-5 pt-5 border-t"
            >
              <View className="flex-row items-center justify-between mb-3">
                <View className="flex-row items-center" style={{ gap: 8 }}>
                  <StickyNote size={20} color={c.accent} />
                  <Text style={{ color: c.textPrimary }} className="text-lg font-bold">
                    Private Notes
                  </Text>
                </View>
                <Pressable onPress={() => setShowNotesModal(false)} className="p-1.5">
                  <X size={20} color={c.textTertiary} />
                </Pressable>
              </View>

              <View
                style={{ backgroundColor: c.accentSoft }}
                className="flex-row items-center px-3 py-2 rounded-xl mb-3"
              >
                <ShieldCheck size={14} color={c.accent} />
                <Text style={{ color: c.textSecondary }} className="text-xs ml-2 flex-1">
                  Internal only — customers never see these notes.
                </Text>
              </View>

              <ScrollView
                style={{ maxHeight: 260 }}
                showsVerticalScrollIndicator={false}
                className="mb-3"
              >
                {notes.length === 0 ? (
                  <View
                    style={{ backgroundColor: c.surfaceAlt }}
                    className="p-4 rounded-2xl items-center"
                  >
                    <Text style={{ color: c.textSecondary }} className="text-sm font-semibold">
                      No notes yet
                    </Text>
                    <Text
                      style={{ color: c.textTertiary }}
                      className="text-xs mt-1 text-center"
                    >
                      Keep track of delivery preferences, sizes, or payment promises for {customerName}.
                    </Text>
                  </View>
                ) : (
                  <View className="gap-2">
                    {[...notes].reverse().map((n, idx) => (
                      <View
                        key={`note-${idx}-${n.createdAt || idx}`}
                        style={{ backgroundColor: c.surfaceAlt, borderColor: c.border }}
                        className="p-3 rounded-2xl border"
                      >
                        <Text style={{ color: c.textPrimary }} className="text-sm leading-5">
                          {n.note}
                        </Text>
                        <Text style={{ color: c.textTertiary }} className="text-[10px] mt-1.5">
                          {formatNoteDate(n.createdAt)}
                        </Text>
                      </View>
                    ))}
                  </View>
                )}
              </ScrollView>

              {/* Add Note Form */}
              <View className="flex-row items-end" style={{ gap: 8 }}>
                <TextInput
                  value={newNoteText}
                  onChangeText={setNewNoteText}
                  placeholder="Write an internal note..."
                  placeholderTextColor={c.textTertiary}
                  multiline
                  maxLength={500}
                  style={{
                    backgroundColor: c.bg,
                    borderColor: c.border,
                    color: c.textPrimary,
                    minHeight: 46,
                    maxHeight: 110,
                  }}
                  className="flex-1 border rounded-2xl px-3.5 py-2.5 text-sm"
                />
                <Pressable
                  onPress={handleAddNote}
                  disabled={!newNoteText.trim() || addNoteMutation.isPending}
                  style={{
                    backgroundColor: newNoteText.trim() ? c.accent : c.surfaceAlt,
                  }}
                  className="px-4 h-11 rounded-2xl items-center justify-center active:opacity-80"
                >
                  {addNoteMutation.isPending ? (
                    <InlineLoadingDots color="#FFFFFF" size={4} />
                  ) : (
                    <Text
                      style={{ color: newNoteText.trim() ? '#FFFFFF' : c.textTertiary }}
                      className="text-xs font-bold"
                    >
                      Save
                    </Text>
                  )}
                </Pressable>
              </View>
            </Pressable>
          </Pressable>
        </KeyboardAvoidingView>
      </Modal>

      {/* Upgraded Options Bottom Sheet */}
      <Modal
        visible={showOptionsModal}
        transparent
        animationType="fade"
        onRequestClose={() => setShowOptionsModal(false)}
      >
        <Pressable
          onPress={() => setShowOptionsModal(false)}
          className="flex-1 bg-black/60 justify-end"
        >
          <Pressable
            onPress={(e) => e.stopPropagation()}
            style={{
              backgroundColor: c.surface,
              borderColor: c.border,
              maxHeight: '85%',
              paddingBottom: Math.max(insets.bottom + 14, 22),
            }}
            className="rounded-t-3xl px-5 pt-5 border-t"
          >
            <View
              className="flex-row items-center justify-between pb-3.5 border-b mb-3"
              style={{ borderColor: c.border }}
            >
              <View className="flex-row items-center flex-1 mr-2">
                <Avatar name={customerName} size={38} online={chatData?.isOnline} />
                <View className="ml-2.5 flex-1">
                  <Text style={{ color: c.textPrimary }} className="text-base font-bold" numberOfLines={1}>
                    {customerName}
                  </Text>
                  <Text style={{ color: c.textSecondary }} className="text-xs" numberOfLines={1}>
                    {maskedRef}
                  </Text>
                </View>
              </View>
              <Pressable onPress={() => setShowOptionsModal(false)} className="p-2">
                <X size={20} color={c.textTertiary} />
              </Pressable>
            </View>

            <ScrollView showsVerticalScrollIndicator={false}>
              <View className="gap-2">
                {/* Takeover / Hand-Back */}
                <Pressable
                  onPress={() => {
                    setShowOptionsModal(false);
                    if (isHumanOverride) handleReleaseTakeover();
                    else handleTakeover();
                  }}
                  style={{ backgroundColor: isHumanOverride ? c.settledTint : c.accentSoft }}
                  className="flex-row items-center p-3.5 rounded-2xl active:opacity-75"
                >
                  <Bot
                    size={18}
                    color={isHumanOverride ? c.settled : c.accent}
                    style={{ marginRight: 12 }}
                  />
                  <View className="flex-1">
                    <Text style={{ color: c.textPrimary }} className="font-bold text-sm">
                      {isHumanOverride ? 'Resume Biblo AI Autopilot' : 'Take Over Conversation'}
                    </Text>
                    <Text style={{ color: c.textSecondary }} className="text-xs">
                      {isHumanOverride
                        ? 'Hand this thread back to Biblo AI'
                        : 'Pause AI and reply manually'}
                    </Text>
                  </View>
                </Pressable>

                {/* Rename / Label */}
                <Pressable
                  onPress={() => {
                    setShowOptionsModal(false);
                    openProfileModal();
                  }}
                  style={{ backgroundColor: c.surfaceAlt }}
                  className="flex-row items-center p-3.5 rounded-2xl active:opacity-75"
                >
                  <Edit3 size={18} color={c.accent} style={{ marginRight: 12 }} />
                  <View className="flex-1">
                    <Text style={{ color: c.textPrimary }} className="font-bold text-sm">
                      Rename / Edit Label
                    </Text>
                    <Text style={{ color: c.textSecondary }} className="text-xs">
                      {customLabel ? `Current label: ${customLabel}` : 'Add a tag like VIP or Wholesale'}
                    </Text>
                  </View>
                </Pressable>

                {/* Private Notes */}
                <Pressable
                  onPress={() => {
                    setShowOptionsModal(false);
                    setShowNotesModal(true);
                  }}
                  style={{ backgroundColor: c.surfaceAlt }}
                  className="flex-row items-center p-3.5 rounded-2xl active:opacity-75"
                >
                  <StickyNote size={18} color={c.accent} style={{ marginRight: 12 }} />
                  <View className="flex-1">
                    <Text style={{ color: c.textPrimary }} className="font-bold text-sm">
                      Private Notes
                    </Text>
                    <Text style={{ color: c.textSecondary }} className="text-xs">
                      {notes.length > 0
                        ? `${notes.length} internal ${notes.length === 1 ? 'note' : 'notes'} saved`
                        : 'Save private context for this customer'}
                    </Text>
                  </View>
                </Pressable>

                {/* Pin / Mute / Archive compact row */}
                <View className="flex-row" style={{ gap: 8 }}>
                  <Pressable
                    onPress={() => {
                      setShowOptionsModal(false);
                      handleMetaToggle(
                        { pinned: !isPinned },
                        isPinned ? 'Chat Unpinned' : 'Chat Pinned',
                        isPinned ? 'Removed from top of chats.' : 'Pinned to the top of your inbox.'
                      );
                    }}
                    style={{ backgroundColor: isPinned ? c.accentSoft : c.surfaceAlt }}
                    className="flex-1 py-3 rounded-2xl items-center active:opacity-75"
                  >
                    <Pin size={17} color={isPinned ? c.accent : c.textPrimary} />
                    <Text
                      style={{ color: isPinned ? c.accent : c.textPrimary }}
                      className="text-xs font-semibold mt-1"
                    >
                      {isPinned ? 'Unpin' : 'Pin'}
                    </Text>
                  </Pressable>

                  <Pressable
                    onPress={() => {
                      setShowOptionsModal(false);
                      handleMetaToggle(
                        { muted: !isMuted },
                        isMuted ? 'Chat Unmuted' : 'Chat Muted',
                        isMuted ? 'Notifications turned back on.' : 'Notifications muted for this chat.'
                      );
                    }}
                    style={{ backgroundColor: isMuted ? c.accentSoft : c.surfaceAlt }}
                    className="flex-1 py-3 rounded-2xl items-center active:opacity-75"
                  >
                    {isMuted ? (
                      <Bell size={17} color={c.accent} />
                    ) : (
                      <BellOff size={17} color={c.textPrimary} />
                    )}
                    <Text
                      style={{ color: isMuted ? c.accent : c.textPrimary }}
                      className="text-xs font-semibold mt-1"
                    >
                      {isMuted ? 'Unmute' : 'Mute'}
                    </Text>
                  </Pressable>

                  <Pressable
                    onPress={() => {
                      setShowOptionsModal(false);
                      handleMetaToggle(
                        { archived: !isArchived },
                        isArchived ? 'Chat Unarchived' : 'Chat Archived',
                        isArchived
                          ? 'Returned to your active chat list.'
                          : 'Moved to archived chats.'
                      );
                    }}
                    style={{ backgroundColor: isArchived ? c.accentSoft : c.surfaceAlt }}
                    className="flex-1 py-3 rounded-2xl items-center active:opacity-75"
                  >
                    {isArchived ? (
                      <ArchiveRestore size={17} color={c.accent} />
                    ) : (
                      <Archive size={17} color={c.textPrimary} />
                    )}
                    <Text
                      style={{ color: isArchived ? c.accent : c.textPrimary }}
                      className="text-xs font-semibold mt-1"
                    >
                      {isArchived ? 'Unarchive' : 'Archive'}
                    </Text>
                  </Pressable>
                </View>

                {/* Copy Reference */}
                <Pressable
                  onPress={() => {
                    setShowOptionsModal(false);
                    copyOrShareText(customerPhone || customerId, 'Customer Reference');
                  }}
                  style={{ backgroundColor: c.surfaceAlt }}
                  className="flex-row items-center p-3.5 rounded-2xl active:opacity-75"
                >
                  <Copy size={18} color={c.textPrimary} style={{ marginRight: 12 }} />
                  <View className="flex-1">
                    <Text style={{ color: c.textPrimary }} className="font-bold text-sm">
                      Copy Reference
                    </Text>
                    <Text style={{ color: c.textSecondary }} className="text-xs" numberOfLines={1}>
                      {maskedRef}
                    </Text>
                  </View>
                </Pressable>

                {/* Export Transcript */}
                <Pressable
                  onPress={() => {
                    setShowOptionsModal(false);
                    handleExportTranscript();
                  }}
                  style={{ backgroundColor: c.surfaceAlt }}
                  className="flex-row items-center p-3.5 rounded-2xl active:opacity-75"
                >
                  <Share2 size={18} color={c.accent} style={{ marginRight: 12 }} />
                  <View className="flex-1">
                    <Text style={{ color: c.textPrimary }} className="font-bold text-sm">
                      Export Transcript
                    </Text>
                    <Text style={{ color: c.textSecondary }} className="text-xs">
                      Share full conversation log ({allMessages.length} messages)
                    </Text>
                  </View>
                </Pressable>

                {/* CRM */}
                <Pressable
                  onPress={() => {
                    setShowOptionsModal(false);
                    router.push('/crm');
                  }}
                  style={{ backgroundColor: c.surfaceAlt }}
                  className="flex-row items-center p-3.5 rounded-2xl active:opacity-75"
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

                {/* Orders & Payments */}
                <Pressable
                  onPress={() => {
                    setShowOptionsModal(false);
                    router.push('/finance');
                  }}
                  style={{ backgroundColor: c.surfaceAlt }}
                  className="flex-row items-center p-3.5 rounded-2xl active:opacity-75"
                >
                  <CreditCard size={18} color={c.success} style={{ marginRight: 12 }} />
                  <View className="flex-1">
                    <Text style={{ color: c.textPrimary }} className="font-bold text-sm">
                      Open Orders & Payments
                    </Text>
                    <Text style={{ color: c.textSecondary }} className="text-xs">
                      Generate verified Paystack checkout links
                    </Text>
                  </View>
                </Pressable>

                {/* Call Customer */}
                {customerPhone ? (
                  <Pressable
                    onPress={() => {
                      setShowOptionsModal(false);
                      handleCall();
                    }}
                    style={{ backgroundColor: c.surfaceAlt }}
                    className="flex-row items-center p-3.5 rounded-2xl active:opacity-75"
                  >
                    <Phone size={18} color={c.settled} style={{ marginRight: 12 }} />
                    <View className="flex-1">
                      <Text style={{ color: c.textPrimary }} className="font-bold text-sm">
                        Call Customer
                      </Text>
                      <Text style={{ color: c.textSecondary }} className="text-xs">
                        {customerPhone}
                      </Text>
                    </View>
                  </Pressable>
                ) : null}
              </View>
            </ScrollView>
          </Pressable>
        </Pressable>
      </Modal>
    </KeyboardAvoidingView>
  );
}
