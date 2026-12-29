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
  StyleSheet,
  Dimensions,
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
import {
  useKeyboardBottomInset,
  useModalKeyboardInset,
} from '../../src/hooks/useKeyboardBottomInset';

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
  const [noteInputFocused, setNoteInputFocused] = useState(false);
  const [showProfileModal, setShowProfileModal] = useState(false);
  const [labelInput, setLabelInput] = useState('');
  const [labelInputFocused, setLabelInputFocused] = useState(false);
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
  const noteInputRef = useRef<any>(null);
  const notesScrollRef = useRef<any>(null);
  const isNearBottomRef = useRef(true);
  const prevServerCountRef = useRef(0);
  const forceScrollBottomRef = useRef(true);

  const {
    containerRef: chatRootRef,
    onContainerLayout: handleChatLayout,
    keyboardVisible: chatKeyboardVisible,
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

  const profileKb = useModalKeyboardInset(showProfileModal);
  const notesKb = useModalKeyboardInset(showNotesModal);
  const screenHeight = Dimensions.get('window').height;
  const notesListMaxHeight = notesKb.keyboardVisible
    ? Math.max(96, Math.min(220, screenHeight - notesKb.keyboardInset - insets.top - 250))
    : 300;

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

  // Clean focus refetch + 15s live polling interval (pauses when screen loses focus)
  useFocusEffect(
    useCallback(() => {
      if (!customerId) return;
      refetch();
      const iv = setInterval(() => {
        refetch();
      }, 15_000);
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
      notesScrollRef.current?.scrollTo?.({ y: 0, animated: true });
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
      {/* Clean Native Header */}
      <View
        style={{
          backgroundColor: c.surface,
          borderBottomColor: c.border,
          borderBottomWidth: StyleSheet.hairlineWidth,
          paddingTop: Math.max(insets.top, 14),
        }}
        className="px-2.5 pb-2.5 flex-row items-center"
      >
        <Pressable
          onPress={() =>
            router.canGoBack() ? router.back() : router.replace('/(tabs)/chats' as any)
          }
          hitSlop={10}
          className="mr-1 active:opacity-50 p-1.5"
          accessibilityLabel="Go back"
        >
          <ArrowLeft size={22} color={c.textPrimary} />
        </Pressable>

        <Pressable
          onPress={openProfileModal}
          className="flex-row items-center flex-1 mr-1.5 active:opacity-75"
        >
          <Avatar name={customerName} size={38} online={chatData?.isOnline} />
          <View className="flex-1 ml-2.5">
            <View className="flex-row items-center" style={{ gap: 6 }}>
              <Text
                style={{ color: c.textPrimary }}
                className="font-semibold text-[15.5px] flex-shrink"
                numberOfLines={1}
              >
                {customerName}
              </Text>
              {customLabel && customLabel !== customerName ? (
                <View
                  style={{ backgroundColor: c.surfaceAlt }}
                  className="px-2 py-0.5 rounded-md"
                >
                  <Text
                    style={{ color: c.textSecondary }}
                    className="text-[10.5px] font-medium"
                    numberOfLines={1}
                  >
                    {customLabel}
                  </Text>
                </View>
              ) : null}
            </View>

            <View className="flex-row items-center mt-0.5" style={{ gap: 5 }}>
              <View
                style={{
                  width: 6,
                  height: 6,
                  borderRadius: 3,
                  backgroundColor: isHumanOverride ? c.settled : c.accent,
                }}
              />
              <Text
                style={{ color: isHumanOverride ? c.settled : c.textSecondary }}
                className="text-[11.5px] font-medium"
              >
                {isHumanOverride ? 'Manual · You' : 'Biblo AI'}
              </Text>
              {isPinned ? <Pin size={10} color={c.textTertiary} /> : null}
              {isMuted ? <BellOff size={10} color={c.textTertiary} /> : null}
              {isArchived ? <Archive size={10} color={c.textTertiary} /> : null}
            </View>
          </View>
        </Pressable>

        <View className="flex-row items-center" style={{ gap: 2 }}>
          <Pressable
            onPress={() => {
              safeHaptics.selection();
              setShowSearchBar((prev) => {
                if (prev) setSearchQuery('');
                return !prev;
              });
            }}
            style={{
              backgroundColor: showSearchBar ? c.accentSoft : 'transparent',
            }}
            className="w-9 h-9 rounded-full items-center justify-center active:opacity-60"
            accessibilityLabel="Search messages"
          >
            {showSearchBar ? (
              <X size={18} color={c.accent} />
            ) : (
              <Search size={18} color={c.textPrimary} />
            )}
          </Pressable>

          {customerPhone ? (
            <Pressable
              onPress={handleCall}
              className="w-9 h-9 rounded-full items-center justify-center active:opacity-60"
              accessibilityLabel="Call customer"
            >
              <Phone size={18} color={c.textPrimary} />
            </Pressable>
          ) : null}

          <Pressable
            onPress={() => setShowOptionsModal(true)}
            className="w-9 h-9 rounded-full items-center justify-center active:opacity-60"
            accessibilityLabel="Chat options"
          >
            <MoreVertical size={18} color={c.textPrimary} />
          </Pressable>
        </View>
      </View>

      {/* Toggleable In-Chat Search Bar */}
      {showSearchBar ? (
        <Animated.View
          entering={FadeInDown.duration(150)}
          exiting={FadeOut.duration(100)}
          style={{
            backgroundColor: c.surface,
            borderBottomColor: c.border,
            borderBottomWidth: StyleSheet.hairlineWidth,
          }}
          className="px-4 py-2 flex-row items-center"
        >
          <View
            style={{ backgroundColor: c.surfaceAlt }}
            className="flex-1 flex-row items-center rounded-full px-3.5 h-9"
          >
            <Search size={14} color={c.textTertiary} />
            <TextInput
              value={searchQuery}
              onChangeText={setSearchQuery}
              placeholder="Search in conversation..."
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
              className="text-xs font-semibold ml-2.5"
            >
              {searchMatchCount}
            </Text>
          ) : null}
        </Animated.View>
      ) : null}

      {/* Sleek Takeover / Hand-Back Strip */}
      {!isHumanOverride ? (
        <View
          style={{
            backgroundColor: isDark ? 'rgba(75,123,245,0.10)' : 'rgba(27,85,226,0.055)',
            borderBottomColor: c.border,
            borderBottomWidth: StyleSheet.hairlineWidth,
          }}
          className="px-4 py-2 flex-row items-center justify-between"
        >
          <View className="flex-row items-center flex-1 mr-3">
            <View className="mr-2">
              <BeanMascot state="working" size="xs" />
            </View>
            <Text
              style={{ color: c.textSecondary }}
              className="text-xs flex-1 font-medium"
              numberOfLines={1}
            >
              Biblo is replying automatically
            </Text>
          </View>
          <Pressable
            onPress={handleTakeover}
            disabled={takeoverMutation.isPending}
            style={{ backgroundColor: c.accentSoft }}
            className="px-3 py-1.5 rounded-full active:opacity-75"
          >
            {takeoverMutation.isPending ? (
              <InlineLoadingDots color={c.accent} size={4} />
            ) : (
              <Text style={{ color: c.accent }} className="text-[11.5px] font-semibold">
                Take over
              </Text>
            )}
          </Pressable>
        </View>
      ) : (
        <View
          style={{
            backgroundColor: isDark ? 'rgba(61,197,138,0.10)' : 'rgba(20,134,91,0.06)',
            borderBottomColor: c.border,
            borderBottomWidth: StyleSheet.hairlineWidth,
          }}
          className="px-4 py-2 flex-row items-center justify-between"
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
                ? `Manual · Resumes in ${formatCountdown(remainingTakeoverSec)}`
                : 'Manual · Biblo is paused'}
            </Text>
          </View>
          <Pressable
            onPress={handleReleaseTakeover}
            disabled={releaseTakeoverMutation.isPending}
            style={{ backgroundColor: c.settledTint }}
            className="px-3 py-1.5 rounded-full active:opacity-75"
          >
            {releaseTakeoverMutation.isPending ? (
              <InlineLoadingDots color={c.settled} size={4} />
            ) : (
              <Text style={{ color: c.settled }} className="text-[11.5px] font-semibold">
                Hand back
              </Text>
            )}
          </Pressable>
        </View>
      )}

      {/* Query error alert banner */}
      {isError ? (
        <View
          style={{ backgroundColor: c.dangerSoft }}
          className="mx-4 mt-3 p-3 rounded-2xl flex-row items-center justify-between"
        >
          <View className="flex-row items-center flex-1 mr-2">
            <AlertCircle size={15} color={c.danger} />
            <Text style={{ color: c.danger }} className="text-xs font-medium ml-2 flex-1">
              {getApiErrorMessage(error, 'Failed to load conversation messages.')}
            </Text>
          </View>
          <Pressable
            onPress={() => refetch()}
            style={{ backgroundColor: isDark ? 'rgba(240,116,108,0.18)' : 'rgba(255,255,255,0.75)' }}
            className="px-2.5 py-1.5 rounded-full active:opacity-70 flex-row items-center"
          >
            <RefreshCw size={11} color={c.danger} />
            <Text style={{ color: c.danger }} className="text-xs font-semibold ml-1">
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
                { backgroundColor: c.surface },
              ]}
              className="w-10 h-10 rounded-full items-center justify-center active:opacity-80"
              accessibilityLabel="Scroll to latest messages"
            >
              <ArrowDown size={18} color={hasNewBelow ? c.accent : c.textPrimary} />
              {hasNewBelow ? (
                <View
                  style={{
                    position: 'absolute',
                    top: 1,
                    right: 1,
                    width: 9,
                    height: 9,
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
          entering={FadeInDown.duration(150)}
          exiting={FadeOut.duration(100)}
          style={{
            backgroundColor: c.surface,
            borderTopColor: c.border,
            borderTopWidth: StyleSheet.hairlineWidth,
          }}
          className="pt-2.5 pb-2 px-3.5"
        >
          {/* AI Reply Copilot Row */}
          <View className="flex-row items-center justify-between mb-2">
            <View className="flex-row items-center" style={{ gap: 5 }}>
              <Sparkles size={13} color={c.accent} />
              <Text style={{ color: c.textPrimary }} className="text-xs font-semibold">
                AI Reply Copilot
              </Text>
            </View>
            <Pressable onPress={() => setShowToolsTray(false)} hitSlop={8}>
              <Text style={{ color: c.textTertiary }} className="text-xs font-medium">
                Hide
              </Text>
            </Pressable>
          </View>

          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={{ gap: 7, paddingRight: 8 }}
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
                    opacity: draftReplyMutation.isPending && !isBusy ? 0.5 : 1,
                  }}
                  className="px-3.5 py-2 rounded-full flex-row items-center active:opacity-75"
                >
                  {isBusy ? (
                    <InlineLoadingDots color={c.accent} size={4} />
                  ) : (
                    <>
                      <Sparkles size={11} color={c.accent} />
                      <Text style={{ color: c.accent }} className="text-xs font-semibold ml-1.5">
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
            <Zap size={11} color={c.textTertiary} />
            <Text style={{ color: c.textTertiary }} className="text-[11px] font-medium">
              Quick replies
            </Text>
          </View>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={{ gap: 7, paddingRight: 8 }}
          >
            {QUICK_REPLY_TEMPLATES.map((tpl) => (
              <Pressable
                key={tpl.id}
                onPress={() => handleApplyTemplate(tpl.text)}
                style={{ backgroundColor: c.surfaceAlt }}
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
        bottomInset={
          Platform.OS === 'ios'
            ? 4
            : chatKeyboardVisible
            ? 4
            : Math.max(insets.bottom, 10)
        }
        inputRef={composerInputRef}
      />

      {/* Message Long-Press Action Sheet */}
      <Modal
        visible={Boolean(selectedMessage)}
        transparent
        statusBarTranslucent
        animationType="fade"
        onRequestClose={() => setSelectedMessage(null)}
      >
        <Pressable
          onPress={() => setSelectedMessage(null)}
          className="flex-1 bg-black/50 justify-end"
        >
          <Pressable
            onPress={(e) => e.stopPropagation()}
            style={{
              backgroundColor: c.surface,
              paddingBottom: Math.max(insets.bottom + 14, 22),
            }}
            className="rounded-t-3xl px-5 pt-2.5"
          >
            <View
              style={{ backgroundColor: c.border, width: 36, height: 4, borderRadius: 2 }}
              className="self-center mb-4"
            />
            {selectedMessage ? (
              <>
                <View
                  style={{
                    backgroundColor: c.surfaceAlt,
                    borderLeftColor: c.accent,
                    borderLeftWidth: 2.5,
                  }}
                  className="px-3.5 py-2.5 rounded-xl mb-4"
                >
                  <Text style={{ color: c.textTertiary }} className="text-[11px] font-medium mb-0.5">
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

                <View
                  style={{ backgroundColor: c.surfaceAlt }}
                  className="rounded-2xl overflow-hidden"
                >
                  {selectedMessage.status === 'failed' ? (
                    <Pressable
                      onPress={() => {
                        const target = selectedMessage;
                        setSelectedMessage(null);
                        handleRetryFailedOptimistic(target);
                      }}
                      style={{
                        borderBottomColor: c.border,
                        borderBottomWidth: StyleSheet.hairlineWidth,
                      }}
                      className="flex-row items-center px-4 py-3.5 active:opacity-70"
                    >
                      <RefreshCw size={18} color={c.danger} style={{ marginRight: 14 }} />
                      <Text style={{ color: c.danger }} className="font-semibold text-[15px]">
                        Retry Sending
                      </Text>
                    </Pressable>
                  ) : null}

                  <Pressable
                    onPress={handleQuoteSelected}
                    style={{
                      borderBottomColor: c.border,
                      borderBottomWidth: StyleSheet.hairlineWidth,
                    }}
                    className="flex-row items-center px-4 py-3.5 active:opacity-70"
                  >
                    <CornerUpLeft size={18} color={c.textPrimary} style={{ marginRight: 14 }} />
                    <View className="flex-1">
                      <Text style={{ color: c.textPrimary }} className="font-medium text-[15px]">
                        Quote Reply
                      </Text>
                      <Text style={{ color: c.textTertiary }} className="text-xs mt-0.5">
                        Reply directly with this snippet
                      </Text>
                    </View>
                  </Pressable>

                  <Pressable
                    onPress={() => {
                      const text = selectedMessage.text;
                      setSelectedMessage(null);
                      copyOrShareText(text, 'Message');
                    }}
                    style={{
                      borderBottomColor: c.border,
                      borderBottomWidth: StyleSheet.hairlineWidth,
                    }}
                    className="flex-row items-center px-4 py-3.5 active:opacity-70"
                  >
                    <Copy size={18} color={c.textPrimary} style={{ marginRight: 14 }} />
                    <View className="flex-1">
                      <Text style={{ color: c.textPrimary }} className="font-medium text-[15px]">
                        Copy Text
                      </Text>
                      <Text style={{ color: c.textTertiary }} className="text-xs mt-0.5">
                        {Platform.OS === 'web'
                          ? 'Copy message to clipboard'
                          : 'Copy or share this message'}
                      </Text>
                    </View>
                  </Pressable>

                  <Pressable
                    onPress={handleAskBiblioAboutSelected}
                    className="flex-row items-center px-4 py-3.5 active:opacity-70"
                  >
                    <Sparkles size={18} color={c.accent} style={{ marginRight: 14 }} />
                    <View className="flex-1">
                      <Text style={{ color: c.accent }} className="font-semibold text-[15px]">
                        Ask Biblio About This
                      </Text>
                      <Text style={{ color: c.textTertiary }} className="text-xs mt-0.5">
                        Open in Biblio Assistant
                      </Text>
                    </View>
                  </Pressable>
                </View>
              </>
            ) : null}
          </Pressable>
        </Pressable>
      </Modal>

      {/* Customer Profile / Rename Modal (Keyboard-safe on Android Edge-to-Edge & iOS) */}
      <Modal
        visible={showProfileModal}
        transparent
        statusBarTranslucent
        animationType="fade"
        onRequestClose={() => setShowProfileModal(false)}
      >
        <View
          ref={profileKb.backdropRef as any}
          onLayout={profileKb.onBackdropLayout}
          style={{
            flex: 1,
            backgroundColor: 'rgba(0,0,0,0.55)',
            paddingBottom: profileKb.keyboardInset,
          }}
          className="justify-end"
        >
          <Pressable
            style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 }}
            onPress={() => setShowProfileModal(false)}
          />
          <View
            style={{
              backgroundColor: c.surface,
              maxHeight: profileKb.keyboardVisible
                ? Math.max(240, screenHeight - profileKb.keyboardInset - insets.top - 16)
                : '85%',
              paddingBottom: profileKb.keyboardVisible ? 14 : Math.max(insets.bottom + 14, 22),
            }}
            className="rounded-t-3xl px-5 pt-2.5"
          >
            <View
              style={{ backgroundColor: c.border, width: 36, height: 4, borderRadius: 2 }}
              className="self-center mb-3"
            />
            <ScrollView
              showsVerticalScrollIndicator={false}
              keyboardShouldPersistTaps="handled"
            >
              <View className="flex-row items-center justify-between mb-3">
                <Text style={{ color: c.textPrimary }} className="text-[17px] font-bold">
                  Contact Info
                </Text>
                <Pressable
                  onPress={() => setShowProfileModal(false)}
                  hitSlop={8}
                  style={{ backgroundColor: c.surfaceAlt }}
                  className="w-8 h-8 rounded-full items-center justify-center active:opacity-60"
                >
                  <X size={15} color={c.textSecondary} />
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
                <View className="flex-row items-center mt-2" style={{ gap: 8 }}>
                  <View className="flex-row items-center">
                    <View
                      style={{
                        width: 6,
                        height: 6,
                        borderRadius: 3,
                        backgroundColor: isHumanOverride ? c.settled : c.accent,
                        marginRight: 5,
                      }}
                    />
                    <Text
                      style={{ color: isHumanOverride ? c.settled : c.textSecondary }}
                      className="text-xs font-medium"
                    >
                      {isHumanOverride ? 'Manual Override' : 'Biblo AI Active'}
                    </Text>
                  </View>
                  {notes.length > 0 ? (
                    <Text style={{ color: c.textTertiary }} className="text-xs">
                      · {notes.length} {notes.length === 1 ? 'note' : 'notes'}
                    </Text>
                  ) : null}
                </View>
              </View>

              {/* Rename / Custom Label */}
              <Text style={{ color: c.textSecondary }} className="text-xs font-medium mb-1.5">
                Private label (shown beside contact name)
              </Text>
              <View className="flex-row items-center mb-4" style={{ gap: 8 }}>
                <TextInput
                  value={labelInput}
                  onChangeText={setLabelInput}
                  onFocus={() => setLabelInputFocused(true)}
                  onBlur={() => setLabelInputFocused(false)}
                  placeholder="e.g. VIP Buyer, Lagos Island"
                  placeholderTextColor={c.textTertiary}
                  returnKeyType="done"
                  onSubmitEditing={handleSaveLabel}
                  style={{
                    backgroundColor: c.surfaceAlt,
                    borderColor: labelInputFocused ? c.accent : 'transparent',
                    borderWidth: labelInputFocused ? 1 : 0,
                    color: c.textPrimary,
                  }}
                  className="flex-1 rounded-xl px-3.5 h-11 text-[15px]"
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
                    <Text className="text-white text-sm font-semibold">Save</Text>
                  )}
                </Pressable>
              </View>

              {/* Quick Actions Row */}
              <View className="flex-row pb-1" style={{ gap: 8 }}>
                <Pressable
                  onPress={() => {
                    setShowProfileModal(false);
                    setShowNotesModal(true);
                  }}
                  style={{ backgroundColor: c.surfaceAlt }}
                  className="flex-1 py-3 rounded-2xl items-center active:opacity-75"
                >
                  <StickyNote size={18} color={c.accent} />
                  <Text style={{ color: c.textPrimary }} className="text-xs font-medium mt-1">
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
                    className="text-xs font-medium mt-1"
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
                    className="text-xs font-medium mt-1"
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
                    <Text style={{ color: c.textPrimary }} className="text-xs font-medium mt-1">
                      Call
                    </Text>
                  </Pressable>
                ) : null}
              </View>
            </ScrollView>
          </View>
        </View>
      </Modal>

      {/* Private Merchant Notes Modal (Keyboard-safe on Android Edge-to-Edge & iOS) */}
      <Modal
        visible={showNotesModal}
        transparent
        statusBarTranslucent
        animationType="fade"
        onRequestClose={() => setShowNotesModal(false)}
      >
        <View
          ref={notesKb.backdropRef as any}
          onLayout={notesKb.onBackdropLayout}
          style={{
            flex: 1,
            backgroundColor: 'rgba(0,0,0,0.55)',
            paddingBottom: notesKb.keyboardInset,
          }}
          className="justify-end"
        >
          <Pressable
            style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 }}
            onPress={() => setShowNotesModal(false)}
          />
          <View
            style={{
              backgroundColor: c.surface,
              maxHeight: notesKb.keyboardVisible
                ? Math.max(220, screenHeight - notesKb.keyboardInset - insets.top - 16)
                : '82%',
              paddingBottom: notesKb.keyboardVisible ? 12 : Math.max(insets.bottom + 14, 22),
            }}
            className="rounded-t-3xl px-5 pt-2.5"
          >
            <View
              style={{ backgroundColor: c.border, width: 36, height: 4, borderRadius: 2 }}
              className="self-center mb-3"
            />
            <View className="flex-row items-center justify-between mb-1">
              <Text style={{ color: c.textPrimary }} className="text-[17px] font-bold">
                Private Notes
              </Text>
              <Pressable
                onPress={() => setShowNotesModal(false)}
                hitSlop={8}
                style={{ backgroundColor: c.surfaceAlt }}
                className="w-8 h-8 rounded-full items-center justify-center active:opacity-60"
              >
                <X size={15} color={c.textSecondary} />
              </Pressable>
            </View>

            <View className="flex-row items-center mb-3" style={{ gap: 5 }}>
              <ShieldCheck size={13} color={c.textTertiary} />
              <Text style={{ color: c.textTertiary }} className="text-xs flex-1">
                Internal only · customers never see these notes
              </Text>
            </View>

            <ScrollView
              ref={notesScrollRef}
              style={{ maxHeight: notesListMaxHeight }}
              showsVerticalScrollIndicator={false}
              keyboardShouldPersistTaps="handled"
              className="mb-3"
            >
              {notes.length === 0 ? (
                <View className="py-5 px-3 items-center">
                  <Text style={{ color: c.textSecondary }} className="text-sm font-medium">
                    No notes yet
                  </Text>
                  <Text
                    style={{ color: c.textTertiary }}
                    className="text-xs mt-1 text-center leading-4"
                  >
                    Save delivery preferences, sizes, or payment promises for {customerName}.
                  </Text>
                </View>
              ) : (
                <View style={{ backgroundColor: c.surfaceAlt }} className="rounded-2xl overflow-hidden">
                  {[...notes].reverse().map((n, idx, arr) => (
                    <View
                      key={`note-${idx}-${n.createdAt || idx}`}
                      style={
                        idx < arr.length - 1
                          ? {
                              borderBottomColor: c.border,
                              borderBottomWidth: StyleSheet.hairlineWidth,
                            }
                          : undefined
                      }
                      className="px-4 py-3"
                    >
                      <Text style={{ color: c.textPrimary }} className="text-[14px] leading-5">
                        {n.note}
                      </Text>
                      <Text style={{ color: c.textTertiary }} className="text-[11px] mt-1">
                        {formatNoteDate(n.createdAt)}
                      </Text>
                    </View>
                  ))}
                </View>
              )}
            </ScrollView>

            {/* Add Note Composer */}
            <View className="flex-row items-end" style={{ gap: 8 }}>
              <TextInput
                ref={noteInputRef}
                value={newNoteText}
                onChangeText={setNewNoteText}
                onFocus={() => setNoteInputFocused(true)}
                onBlur={() => setNoteInputFocused(false)}
                placeholder="Write a private note..."
                placeholderTextColor={c.textTertiary}
                multiline
                maxLength={500}
                textAlignVertical="center"
                style={{
                  backgroundColor: c.surfaceAlt,
                  borderColor: noteInputFocused ? c.accent : 'transparent',
                  borderWidth: noteInputFocused ? 1 : 0,
                  color: c.textPrimary,
                  minHeight: 46,
                  maxHeight: 108,
                }}
                className="flex-1 rounded-2xl px-4 py-2.5 text-[15px]"
              />
              <Pressable
                onPress={handleAddNote}
                disabled={!newNoteText.trim() || addNoteMutation.isPending}
                style={{
                  backgroundColor: newNoteText.trim() ? c.accent : c.surfaceAlt,
                }}
                className="px-4 h-[46px] rounded-2xl items-center justify-center active:opacity-80"
              >
                {addNoteMutation.isPending ? (
                  <InlineLoadingDots color="#FFFFFF" size={4} />
                ) : (
                  <Text
                    style={{ color: newNoteText.trim() ? '#FFFFFF' : c.textTertiary }}
                    className="text-sm font-semibold"
                  >
                    Save
                  </Text>
                )}
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>

      {/* Clean Grouped Options Bottom Sheet */}
      <Modal
        visible={showOptionsModal}
        transparent
        statusBarTranslucent
        animationType="fade"
        onRequestClose={() => setShowOptionsModal(false)}
      >
        <Pressable
          onPress={() => setShowOptionsModal(false)}
          className="flex-1 bg-black/50 justify-end"
        >
          <Pressable
            onPress={(e) => e.stopPropagation()}
            style={{
              backgroundColor: c.surface,
              maxHeight: '85%',
              paddingBottom: Math.max(insets.bottom + 14, 22),
            }}
            className="rounded-t-3xl px-5 pt-2.5"
          >
            <View
              style={{ backgroundColor: c.border, width: 36, height: 4, borderRadius: 2 }}
              className="self-center mb-3.5"
            />
            <View className="flex-row items-center justify-between mb-4">
              <View className="flex-row items-center flex-1 mr-2">
                <Avatar name={customerName} size={40} online={chatData?.isOnline} />
                <View className="ml-3 flex-1">
                  <Text style={{ color: c.textPrimary }} className="text-base font-bold" numberOfLines={1}>
                    {customerName}
                  </Text>
                  <Text style={{ color: c.textTertiary }} className="text-xs mt-0.5" numberOfLines={1}>
                    {maskedRef}
                  </Text>
                </View>
              </View>
              <Pressable
                onPress={() => setShowOptionsModal(false)}
                hitSlop={8}
                style={{ backgroundColor: c.surfaceAlt }}
                className="w-8 h-8 rounded-full items-center justify-center active:opacity-60"
              >
                <X size={15} color={c.textSecondary} />
              </Pressable>
            </View>

            <ScrollView showsVerticalScrollIndicator={false}>
              {/* Pin / Mute / Archive compact toggle strip */}
              <View className="flex-row mb-3.5" style={{ gap: 8 }}>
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
                    className="text-xs font-medium mt-1"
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
                    className="text-xs font-medium mt-1"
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
                    className="text-xs font-medium mt-1"
                  >
                    {isArchived ? 'Unarchive' : 'Archive'}
                  </Text>
                </Pressable>
              </View>

              {/* Group 1: Conversation Controls */}
              <View
                style={{ backgroundColor: c.surfaceAlt }}
                className="rounded-2xl overflow-hidden mb-3"
              >
                <Pressable
                  onPress={() => {
                    setShowOptionsModal(false);
                    if (isHumanOverride) handleReleaseTakeover();
                    else handleTakeover();
                  }}
                  style={{
                    borderBottomColor: c.border,
                    borderBottomWidth: StyleSheet.hairlineWidth,
                  }}
                  className="flex-row items-center px-4 py-3.5 active:opacity-70"
                >
                  <Bot
                    size={18}
                    color={isHumanOverride ? c.settled : c.accent}
                    style={{ marginRight: 14 }}
                  />
                  <View className="flex-1">
                    <Text style={{ color: c.textPrimary }} className="font-medium text-[15px]">
                      {isHumanOverride ? 'Resume Biblo AI' : 'Take Over Conversation'}
                    </Text>
                    <Text style={{ color: c.textTertiary }} className="text-xs mt-0.5">
                      {isHumanOverride
                        ? 'Hand this thread back to autopilot'
                        : 'Pause AI and reply manually'}
                    </Text>
                  </View>
                </Pressable>

                <Pressable
                  onPress={() => {
                    setShowOptionsModal(false);
                    openProfileModal();
                  }}
                  style={{
                    borderBottomColor: c.border,
                    borderBottomWidth: StyleSheet.hairlineWidth,
                  }}
                  className="flex-row items-center px-4 py-3.5 active:opacity-70"
                >
                  <Edit3 size={18} color={c.textPrimary} style={{ marginRight: 14 }} />
                  <View className="flex-1">
                    <Text style={{ color: c.textPrimary }} className="font-medium text-[15px]">
                      Rename / Edit Label
                    </Text>
                    <Text style={{ color: c.textTertiary }} className="text-xs mt-0.5">
                      {customLabel ? `Current label: ${customLabel}` : 'Add a tag like VIP or Wholesale'}
                    </Text>
                  </View>
                </Pressable>

                <Pressable
                  onPress={() => {
                    setShowOptionsModal(false);
                    setShowNotesModal(true);
                  }}
                  className="flex-row items-center px-4 py-3.5 active:opacity-70"
                >
                  <StickyNote size={18} color={c.textPrimary} style={{ marginRight: 14 }} />
                  <View className="flex-1">
                    <Text style={{ color: c.textPrimary }} className="font-medium text-[15px]">
                      Private Notes
                    </Text>
                    <Text style={{ color: c.textTertiary }} className="text-xs mt-0.5">
                      {notes.length > 0
                        ? `${notes.length} internal ${notes.length === 1 ? 'note' : 'notes'} saved`
                        : 'Internal notes customers never see'}
                    </Text>
                  </View>
                </Pressable>
              </View>

              {/* Group 2: Tools & Shortcuts */}
              <View
                style={{ backgroundColor: c.surfaceAlt }}
                className="rounded-2xl overflow-hidden mb-1"
              >
                <Pressable
                  onPress={() => {
                    setShowOptionsModal(false);
                    copyOrShareText(customerPhone || customerId, 'Customer Reference');
                  }}
                  style={{
                    borderBottomColor: c.border,
                    borderBottomWidth: StyleSheet.hairlineWidth,
                  }}
                  className="flex-row items-center px-4 py-3.5 active:opacity-70"
                >
                  <Copy size={18} color={c.textPrimary} style={{ marginRight: 14 }} />
                  <View className="flex-1">
                    <Text style={{ color: c.textPrimary }} className="font-medium text-[15px]">
                      Copy Reference
                    </Text>
                    <Text style={{ color: c.textTertiary }} className="text-xs mt-0.5" numberOfLines={1}>
                      {maskedRef}
                    </Text>
                  </View>
                </Pressable>

                <Pressable
                  onPress={() => {
                    setShowOptionsModal(false);
                    handleExportTranscript();
                  }}
                  style={{
                    borderBottomColor: c.border,
                    borderBottomWidth: StyleSheet.hairlineWidth,
                  }}
                  className="flex-row items-center px-4 py-3.5 active:opacity-70"
                >
                  <Share2 size={18} color={c.textPrimary} style={{ marginRight: 14 }} />
                  <View className="flex-1">
                    <Text style={{ color: c.textPrimary }} className="font-medium text-[15px]">
                      Export Transcript
                    </Text>
                    <Text style={{ color: c.textTertiary }} className="text-xs mt-0.5">
                      Share conversation log ({allMessages.length})
                    </Text>
                  </View>
                </Pressable>

                <Pressable
                  onPress={() => {
                    setShowOptionsModal(false);
                    router.push('/crm');
                  }}
                  style={{
                    borderBottomColor: c.border,
                    borderBottomWidth: StyleSheet.hairlineWidth,
                  }}
                  className="flex-row items-center px-4 py-3.5 active:opacity-70"
                >
                  <UserCheck size={18} color={c.textPrimary} style={{ marginRight: 14 }} />
                  <View className="flex-1">
                    <Text style={{ color: c.textPrimary }} className="font-medium text-[15px]">
                      CRM & Catalog
                    </Text>
                    <Text style={{ color: c.textTertiary }} className="text-xs mt-0.5">
                      Inspect product floors and stock
                    </Text>
                  </View>
                </Pressable>

                <Pressable
                  onPress={() => {
                    setShowOptionsModal(false);
                    router.push('/finance');
                  }}
                  style={
                    customerPhone
                      ? {
                          borderBottomColor: c.border,
                          borderBottomWidth: StyleSheet.hairlineWidth,
                        }
                      : undefined
                  }
                  className="flex-row items-center px-4 py-3.5 active:opacity-70"
                >
                  <CreditCard size={18} color={c.textPrimary} style={{ marginRight: 14 }} />
                  <View className="flex-1">
                    <Text style={{ color: c.textPrimary }} className="font-medium text-[15px]">
                      Orders & Payments
                    </Text>
                    <Text style={{ color: c.textTertiary }} className="text-xs mt-0.5">
                      Generate verified Paystack checkout links
                    </Text>
                  </View>
                </Pressable>

                {customerPhone ? (
                  <Pressable
                    onPress={() => {
                      setShowOptionsModal(false);
                      handleCall();
                    }}
                    className="flex-row items-center px-4 py-3.5 active:opacity-70"
                  >
                    <Phone size={18} color={c.settled} style={{ marginRight: 14 }} />
                    <View className="flex-1">
                      <Text style={{ color: c.textPrimary }} className="font-medium text-[15px]">
                        Call Customer
                      </Text>
                      <Text style={{ color: c.textTertiary }} className="text-xs mt-0.5">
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
