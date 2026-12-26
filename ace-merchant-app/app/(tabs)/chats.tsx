import React, { useState, useMemo, useCallback, useEffect, useRef } from 'react';
import {
  View,
  Text,
  FlatList,
  ScrollView,
  Pressable,
  RefreshControl,
  Modal,
  TextInput,
  KeyboardAvoidingView,
  Platform,
  ActivityIndicator,
} from 'react-native';
import { useRouter } from 'expo-router';
import {
  Filter,
  AlertTriangle,
  RefreshCw,
  Pin,
  PinOff,
  BellOff,
  Bell,
  Archive,
  ArchiveRestore,
  CheckCheck,
  Tag,
  Sparkles,
  Hand,
  MessageSquare,
  ArrowUpDown,
  MoreVertical,
  Pencil,
  Inbox,
  X,
} from 'lucide-react-native';
import { useColorScheme } from 'nativewind';
import Animated, { FadeIn, FadeInDown, FadeOut } from 'react-native-reanimated';
import {
  useChats,
  useTakeoverChat,
  useReleaseTakeoverChat,
  useUpdateChatMeta,
} from '../../src/api/client';
import { useAlert } from '../../src/store/alertStore';
import { colors, radius, shadows, typography } from '../../theme';
import { ScreenHeader, HeaderIconButton } from '../../src/components/ScreenHeader';
import { SearchBar } from '../../src/components/SearchBar';
import { EmptyState } from '../../src/components/EmptyState';
import { SearchSkeleton } from '../../src/components/PulsingSkeleton';
import { StatusPill } from '../../src/components/StatusPill';
import { BeanMascot } from '../../src/components/BeanMascot';
import { Avatar } from '../../src/components/Avatar';
import { safeHaptics, formatPhoneDisplay } from '../../src/utils/sanitizers';

type FilterKey = 'all' | 'unread' | 'ai' | 'manual' | 'pinned' | 'archived';
type SortKey = 'newest' | 'unread' | 'active';

interface ChatThread {
  id: string;
  customerId?: string;
  name?: string;
  phone?: string;
  photoUrl?: string | null;
  avatarUrl?: string | null;
  message?: string;
  lastSender?: 'ai' | 'human' | 'customer' | string;
  messageCount?: number;
  timestamp?: string | number | null;
  time?: string;
  isAI?: boolean;
  isHumanOverride?: boolean;
  isOnline?: boolean;
  pinned?: boolean;
  muted?: boolean;
  archived?: boolean;
  customLabel?: string | null;
  confidence?: number;
  unread?: number;
  sentiment?: string;
  summary?: string;
  trend?: string;
}

interface ChatOptimisticPatch {
  isHumanOverride?: boolean;
  isAI?: boolean;
  pinned?: boolean;
  muted?: boolean;
  archived?: boolean;
  customLabel?: string | null;
  unread?: number;
}

interface PendingOverrideEntry {
  patch: ChatOptimisticPatch;
  settledAt: number | null;
}

const FILTER_ORDER: FilterKey[] = ['all', 'unread', 'ai', 'manual', 'pinned', 'archived'];

const SORT_LABELS: Record<SortKey, string> = {
  newest: 'Newest',
  unread: 'Unread first',
  active: 'Most active',
};

const SORT_ORDER: SortKey[] = ['newest', 'unread', 'active'];

function getChatKey(chat: ChatThread): string {
  return String(chat.customerId || chat.id || '');
}

function getChatTimestampMs(chat: ChatThread): number {
  const raw = chat.timestamp;
  if (raw === null || raw === undefined || raw === '') return 0;
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    return raw < 1_000_000_000_000 ? raw * 1000 : raw;
  }
  const asNum = Number(raw);
  if (Number.isFinite(asNum) && String(raw).trim() === String(asNum)) {
    return asNum < 1_000_000_000_000 ? asNum * 1000 : asNum;
  }
  const parsed = Date.parse(String(raw));
  return Number.isNaN(parsed) ? 0 : parsed;
}

function formatThreadTime(chat: ChatThread): string {
  if (chat.time && String(chat.time).trim()) return String(chat.time).trim();
  const ms = getChatTimestampMs(chat);
  if (!ms) return '';
  const date = new Date(ms);
  const now = new Date();
  const isSameDay =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate();
  if (isSameDay) {
    return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  }
  const diffDays = Math.floor((now.getTime() - date.getTime()) / (1000 * 60 * 60 * 24));
  if (diffDays === 1) return 'Yesterday';
  if (diffDays > 1 && diffDays < 7) {
    return date.toLocaleDateString([], { weekday: 'short' });
  }
  return date.toLocaleDateString([], { day: 'numeric', month: 'short' });
}

function getDisplayName(chat: ChatThread): string {
  const name = String(chat.name || '').trim();
  if (name) return name;
  const label = String(chat.customLabel || '').trim();
  if (label) return label;
  const phone = formatPhoneDisplay(chat.phone);
  if (phone) return phone;
  return 'Customer';
}

function isFlaggedSentiment(sentiment?: string): boolean {
  const s = String(sentiment || '').toLowerCase();
  return s === 'negative' || s === 'frustrated' || s === 'urgent' || s === 'angry';
}

export default function ChatsTabScreen() {
  const router = useRouter();
  const alert = useAlert();
  const { colorScheme } = useColorScheme();
  const isDark = colorScheme === 'dark';
  const c = isDark ? colors.dark : colors.light;

  const { data: rawChats, isLoading, isError, refetch, isRefetching, dataUpdatedAt } = useChats();
  const takeoverChat = useTakeoverChat();
  const releaseTakeover = useReleaseTakeoverChat();
  const updateMeta = useUpdateChatMeta();

  const [query, setQuery] = useState('');
  const [activeFilter, setActiveFilter] = useState<FilterKey>('all');
  const [sortBy, setSortBy] = useState<SortKey>('newest');
  const [overrides, setOverrides] = useState<Record<string, PendingOverrideEntry>>({});
  const [busyModeKey, setBusyModeKey] = useState<string | null>(null);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);
  const noticeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const modalTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Rename Contact Modal state
  const [renameTarget, setRenameTarget] = useState<ChatThread | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [isSavingRename, setIsSavingRename] = useState(false);

  const showNotice = useCallback((message: string) => {
    if (noticeTimerRef.current) clearTimeout(noticeTimerRef.current);
    setStatusNotice(message);
    noticeTimerRef.current = setTimeout(() => {
      setStatusNotice(null);
    }, 2400);
  }, []);

  useEffect(() => {
    return () => {
      if (noticeTimerRef.current) clearTimeout(noticeTimerRef.current);
      if (modalTimerRef.current) clearTimeout(modalTimerRef.current);
    };
  }, []);

  // Reconcile optimistic patches only after the mutation settled and a fresher chats query arrived
  useEffect(() => {
    if (!dataUpdatedAt) return;
    setOverrides((prev) => {
      const entries = Object.entries(prev);
      if (entries.length === 0) return prev;
      let changed = false;
      const next: Record<string, PendingOverrideEntry> = {};
      for (const [k, entry] of entries) {
        if (entry.settledAt === null || entry.settledAt >= dataUpdatedAt) {
          next[k] = entry;
        } else {
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [dataUpdatedAt]);

  const applyOptimistic = useCallback((key: string, patch: ChatOptimisticPatch) => {
    setOverrides((prev) => {
      const existing = prev[key]?.patch || {};
      return {
        ...prev,
        [key]: {
          patch: { ...existing, ...patch },
          settledAt: null,
        },
      };
    });
  }, []);

  const markOptimisticSettled = useCallback((key: string) => {
    setOverrides((prev) => {
      const existing = prev[key];
      if (!existing) return prev;
      return {
        ...prev,
        [key]: { ...existing, settledAt: Date.now() },
      };
    });
  }, []);

  const clearOptimisticFields = useCallback((key: string, fields: (keyof ChatOptimisticPatch)[]) => {
    setOverrides((prev) => {
      const existing = prev[key];
      if (!existing) return prev;
      const nextPatch: ChatOptimisticPatch = { ...existing.patch };
      for (const field of fields) {
        delete nextPatch[field];
      }
      if (Object.keys(nextPatch).length === 0) {
        const clone = { ...prev };
        delete clone[key];
        return clone;
      }
      return {
        ...prev,
        [key]: { ...existing, patch: nextPatch },
      };
    });
  }, []);

  const chats: ChatThread[] = useMemo(() => {
    if (!Array.isArray(rawChats)) return [];
    return rawChats
      .filter((ch): ch is ChatThread => Boolean(ch))
      .map((ch) => {
        const key = getChatKey(ch);
        const pending = key ? overrides[key]?.patch : undefined;
        return pending ? { ...ch, ...pending } : ch;
      });
  }, [rawChats, overrides]);

  // Live filter tab counts (active tabs exclude archived chats)
  const counts = useMemo(() => {
    let all = 0;
    let unread = 0;
    let ai = 0;
    let manual = 0;
    let pinned = 0;
    let archived = 0;
    for (const ch of chats) {
      if (ch.archived) {
        archived += 1;
        continue;
      }
      all += 1;
      if (Number(ch.unread) > 0) unread += 1;
      if (ch.isHumanOverride) manual += 1;
      else ai += 1;
      if (ch.pinned) pinned += 1;
    }
    return { all, unread, ai, manual, pinned, archived };
  }, [chats]);

  const normalizedQuery = query.trim().toLowerCase();

  const matchesSearch = useCallback(
    (chat: ChatThread) => {
      if (!normalizedQuery) return true;
      const phoneRaw = String(chat.phone || '').toLowerCase();
      const phoneFormatted = formatPhoneDisplay(chat.phone).toLowerCase();
      const digitsOnlyQuery = normalizedQuery.replace(/\D/g, '');
      const phoneDigits = phoneRaw.replace(/\D/g, '');
      return (
        String(chat.name || '').toLowerCase().includes(normalizedQuery) ||
        String(chat.customLabel || '').toLowerCase().includes(normalizedQuery) ||
        String(chat.message || '').toLowerCase().includes(normalizedQuery) ||
        String(chat.summary || '').toLowerCase().includes(normalizedQuery) ||
        String(chat.customerId || '').toLowerCase().includes(normalizedQuery) ||
        phoneRaw.includes(normalizedQuery) ||
        phoneFormatted.includes(normalizedQuery) ||
        (digitsOnlyQuery.length >= 3 && phoneDigits.includes(digitsOnlyQuery))
      );
    },
    [normalizedQuery]
  );

  const archivedSearchMatches = useMemo(() => {
    if (!normalizedQuery || activeFilter === 'archived') return 0;
    return chats.filter((ch) => ch.archived && matchesSearch(ch)).length;
  }, [chats, normalizedQuery, activeFilter, matchesSearch]);

  const filteredChats = useMemo(() => {
    const filtered = chats.filter((chat) => {
      if (!matchesSearch(chat)) return false;
      switch (activeFilter) {
        case 'archived':
          return Boolean(chat.archived);
        case 'unread':
          return !chat.archived && Number(chat.unread) > 0;
        case 'ai':
          return !chat.archived && !chat.isHumanOverride;
        case 'manual':
          return !chat.archived && Boolean(chat.isHumanOverride);
        case 'pinned':
          return !chat.archived && Boolean(chat.pinned);
        case 'all':
        default:
          return !chat.archived;
      }
    });

    return filtered.sort((a, b) => {
      // Pinned conversations always float to the top inside non-archived views
      if (activeFilter !== 'archived') {
        const pinDiff = Number(Boolean(b.pinned)) - Number(Boolean(a.pinned));
        if (pinDiff !== 0) return pinDiff;
      }

      if (sortBy === 'unread') {
        const unreadA = Number(a.unread) > 0 ? 1 : 0;
        const unreadB = Number(b.unread) > 0 ? 1 : 0;
        if (unreadB !== unreadA) return unreadB - unreadA;
        const unreadCountDiff = Number(b.unread || 0) - Number(a.unread || 0);
        if (unreadCountDiff !== 0) return unreadCountDiff;
      } else if (sortBy === 'active') {
        const activeDiff = Number(b.messageCount || 0) - Number(a.messageCount || 0);
        if (activeDiff !== 0) return activeDiff;
      }

      return getChatTimestampMs(b) - getChatTimestampMs(a);
    });
  }, [chats, activeFilter, sortBy, matchesSearch]);

  const cycleFilter = useCallback(() => {
    safeHaptics.impact();
    setActiveFilter((prev) => {
      const idx = FILTER_ORDER.indexOf(prev);
      return FILTER_ORDER[(idx + 1) % FILTER_ORDER.length];
    });
  }, []);

  const cycleSort = useCallback(() => {
    safeHaptics.selection();
    setSortBy((prev) => {
      const idx = SORT_ORDER.indexOf(prev);
      return SORT_ORDER[(idx + 1) % SORT_ORDER.length];
    });
  }, []);

  const openChat = useCallback(
    (chat: ChatThread) => {
      safeHaptics.impact();
      const targetId = chat.customerId || chat.id;
      router.push(`/chat/${encodeURIComponent(String(targetId))}` as any);
    },
    [router]
  );

  const handleToggleTakeover = useCallback(
    async (chat: ChatThread) => {
      const targetKey = getChatKey(chat);
      const customerId = String(chat.customerId || chat.id || '');
      if (!customerId || busyModeKey === targetKey) return;

      const currentlyManual = Boolean(chat.isHumanOverride);
      const nextManual = !currentlyManual;

      safeHaptics.impact();
      setBusyModeKey(targetKey);
      applyOptimistic(targetKey, { isHumanOverride: nextManual, isAI: !nextManual });

      try {
        if (nextManual) {
          await takeoverChat.mutateAsync(customerId);
          markOptimisticSettled(targetKey);
          showNotice(`You took over ${getDisplayName(chat)}`);
        } else {
          await releaseTakeover.mutateAsync(customerId);
          markOptimisticSettled(targetKey);
          showNotice(`Handed ${getDisplayName(chat)} back to Biblo`);
        }
      } catch (err: any) {
        clearOptimisticFields(targetKey, ['isHumanOverride', 'isAI']);
        alert.error(
          nextManual ? 'Could not take over chat' : 'Could not hand back to Biblo',
          err?.response?.data?.error || err?.message || 'Please check your connection and try again.'
        );
      } finally {
        setBusyModeKey((prev) => (prev === targetKey ? null : prev));
      }
    },
    [alert, applyOptimistic, busyModeKey, clearOptimisticFields, markOptimisticSettled, releaseTakeover, showNotice, takeoverChat]
  );

  const handleMetaUpdate = useCallback(
    async (
      chat: ChatThread,
      payload: { pinned?: boolean; muted?: boolean; archived?: boolean; read?: boolean },
      successMessage: string
    ) => {
      const targetKey = getChatKey(chat);
      const customerId = String(chat.customerId || chat.id || '');
      if (!customerId) return;

      const optimisticPatch: ChatOptimisticPatch = {};
      const rollbackFields: (keyof ChatOptimisticPatch)[] = [];

      if (payload.pinned !== undefined) {
        optimisticPatch.pinned = payload.pinned;
        rollbackFields.push('pinned');
      }
      if (payload.muted !== undefined) {
        optimisticPatch.muted = payload.muted;
        rollbackFields.push('muted');
      }
      if (payload.archived !== undefined) {
        optimisticPatch.archived = payload.archived;
        rollbackFields.push('archived');
      }
      if (payload.read) {
        optimisticPatch.unread = 0;
        rollbackFields.push('unread');
      }

      safeHaptics.impact();
      applyOptimistic(targetKey, optimisticPatch);

      try {
        await updateMeta.mutateAsync({ customerId, ...payload });
        markOptimisticSettled(targetKey);
        showNotice(successMessage);
      } catch (err: any) {
        clearOptimisticFields(targetKey, rollbackFields);
        alert.error(
          'Could not update conversation',
          err?.response?.data?.error || err?.message || 'Please try again in a moment.'
        );
      }
    },
    [alert, applyOptimistic, clearOptimisticFields, markOptimisticSettled, showNotice, updateMeta]
  );

  const openRenameModal = useCallback((chat: ChatThread) => {
    setRenameValue(String(chat.customLabel || ''));
    setRenameTarget(chat);
  }, []);

  const closeRenameModal = useCallback(() => {
    if (isSavingRename) return;
    setRenameTarget(null);
    setRenameValue('');
  }, [isSavingRename]);

  const handleSaveRename = useCallback(
    async (overrideValue?: string | null) => {
      if (!renameTarget) return;
      const targetKey = getChatKey(renameTarget);
      const customerId = String(renameTarget.customerId || renameTarget.id || '');
      if (!customerId) return;

      const trimmed =
        overrideValue === null ? null : String(overrideValue ?? renameValue).trim() || null;

      setIsSavingRename(true);
      applyOptimistic(targetKey, { customLabel: trimmed });

      try {
        await updateMeta.mutateAsync({ customerId, customLabel: trimmed });
        markOptimisticSettled(targetKey);
        safeHaptics.notification();
        setRenameTarget(null);
        setRenameValue('');
        showNotice(trimmed ? `Labeled as "${trimmed}"` : 'Contact label cleared');
      } catch (err: any) {
        clearOptimisticFields(targetKey, ['customLabel']);
        alert.error(
          'Could not rename contact',
          err?.response?.data?.error || err?.message || 'Please try again in a moment.'
        );
      } finally {
        setIsSavingRename(false);
      }
    },
    [alert, applyOptimistic, clearOptimisticFields, markOptimisticSettled, renameTarget, renameValue, showNotice, updateMeta]
  );

  const openThreadActions = useCallback(
    (chat: ChatThread) => {
      safeHaptics.impact();
      const displayName = getDisplayName(chat);
      const isManual = Boolean(chat.isHumanOverride);
      const isPinned = Boolean(chat.pinned);
      const isMuted = Boolean(chat.muted);
      const isArchived = Boolean(chat.archived);
      const hasUnread = Number(chat.unread) > 0;
      const formattedPhone = formatPhoneDisplay(chat.phone);

      const actions = [
        {
          label: isManual ? 'Hand Back to Biblo' : 'Take Over Chat',
          variant: (isManual ? 'outline' : 'primary') as 'outline' | 'primary',
          icon: isManual ? (
            <Sparkles size={16} color={c.accent} />
          ) : (
            <Hand size={16} color="#FFFFFF" />
          ),
          onPress: () => {
            void handleToggleTakeover(chat);
          },
        },
        {
          label: isPinned ? 'Unpin' : 'Pin to Top',
          variant: 'outline' as const,
          icon: isPinned ? (
            <PinOff size={16} color={c.textPrimary} />
          ) : (
            <Pin size={16} color={c.accent} />
          ),
          onPress: () => {
            void handleMetaUpdate(
              chat,
              { pinned: !isPinned },
              !isPinned ? `Pinned ${displayName}` : `Unpinned ${displayName}`
            );
          },
        },
        {
          label: isMuted ? 'Unmute' : 'Mute Alerts',
          variant: 'outline' as const,
          icon: isMuted ? (
            <Bell size={16} color={c.textPrimary} />
          ) : (
            <BellOff size={16} color={c.textSecondary} />
          ),
          onPress: () => {
            void handleMetaUpdate(
              chat,
              { muted: !isMuted },
              !isMuted ? `Muted alerts for ${displayName}` : `Unmuted ${displayName}`
            );
          },
        },
        ...(hasUnread
          ? [
              {
                label: 'Mark as Read',
                variant: 'outline' as const,
                icon: <CheckCheck size={16} color={c.settled} />,
                onPress: () => {
                  void handleMetaUpdate(chat, { read: true }, `Marked ${displayName} as read`);
                },
              },
            ]
          : []),
        {
          label: 'Rename Contact',
          variant: 'outline' as const,
          icon: <Pencil size={16} color={c.textPrimary} />,
          onPress: () => {
            if (modalTimerRef.current) clearTimeout(modalTimerRef.current);
            modalTimerRef.current = setTimeout(() => {
              openRenameModal(chat);
            }, 120);
          },
        },
        {
          label: isArchived ? 'Unarchive' : 'Archive',
          variant: (isArchived ? 'outline' : 'soft-delete') as 'outline' | 'soft-delete',
          icon: isArchived ? (
            <ArchiveRestore size={16} color={c.textPrimary} />
          ) : (
            <Archive size={16} color={isDark ? '#A78BFA' : '#7C3AED'} />
          ),
          onPress: () => {
            void handleMetaUpdate(
              chat,
              { archived: !isArchived },
              !isArchived ? `Archived ${displayName}` : `Moved ${displayName} back to inbox`
            );
          },
        },
        {
          label: 'Cancel',
          variant: 'cancel' as const,
        },
      ];

      alert.showAlert({
        title: displayName,
        message:
          chat.summary ||
          formattedPhone ||
          (isManual ? 'Manual reply mode is active.' : 'Biblo AI is managing this conversation.'),
        variant: 'neutral',
        badge: isManual ? 'Manual · You' : 'Biblo AI',
        buttonLayout: 'column',
        actions,
      });
    },
    [alert, c, handleMetaUpdate, handleToggleTakeover, isDark, openRenameModal]
  );

  const filterTabs: { key: FilterKey; label: string; count: number; highlightUnread?: boolean }[] =
    useMemo(
      () => [
        { key: 'all', label: 'All', count: counts.all },
        { key: 'unread', label: 'Unread', count: counts.unread, highlightUnread: true },
        { key: 'ai', label: 'AI Managed', count: counts.ai },
        { key: 'manual', label: 'Manual', count: counts.manual },
        { key: 'pinned', label: 'Pinned', count: counts.pinned },
        { key: 'archived', label: 'Archived', count: counts.archived },
      ],
      [counts]
    );

  const headerSubtitle = useMemo(() => {
    if (counts.unread > 0 && counts.manual > 0) {
      return `${counts.unread} unread · ${counts.manual} manual`;
    }
    if (counts.unread > 0) {
      return `${counts.unread} unread conversation${counts.unread === 1 ? '' : 's'}`;
    }
    if (counts.manual > 0) {
      return `${counts.manual} manual · ${counts.ai} with Biblo`;
    }
    if (counts.all > 0) {
      return `${counts.all} active conversation${counts.all === 1 ? '' : 's'}`;
    }
    return 'Customer conversations';
  }, [counts]);

  const emptyStateProps = useMemo(() => {
    if (normalizedQuery) {
      return {
        beanState: 'emptyBag' as const,
        title: 'No matching chats',
        subtitle:
          archivedSearchMatches > 0
            ? `No matches in this tab, but ${archivedSearchMatches} archived chat${archivedSearchMatches === 1 ? '' : 's'} match "${query.trim()}".`
            : `Nothing matched "${query.trim()}" in name, phone, message, or label.`,
        actionLabel: archivedSearchMatches > 0 ? `View Archived (${archivedSearchMatches})` : 'Clear Search',
        onAction: () => {
          safeHaptics.impact();
          if (archivedSearchMatches > 0) {
            setActiveFilter('archived');
          } else {
            setQuery('');
          }
        },
      };
    }

    switch (activeFilter) {
      case 'unread':
        return {
          beanState: 'allHandled' as const,
          title: 'All caught up',
          subtitle: 'You have no unread customer messages right now.',
          actionLabel: counts.all > 0 ? 'View All Chats' : undefined,
          onAction: counts.all > 0 ? () => setActiveFilter('all') : undefined,
        };
      case 'ai':
        return {
          beanState: 'allHandled' as const,
          title: 'No AI-managed chats',
          subtitle: 'Active buyer threads handled automatically by Biblo AI will appear here.',
          actionLabel: counts.all > 0 ? 'View All Chats' : undefined,
          onAction: counts.all > 0 ? () => setActiveFilter('all') : undefined,
        };
      case 'manual':
        return {
          beanState: 'allHandled' as const,
          title: 'No manual chats',
          subtitle: 'Tap Take over on any conversation to pause Biblo AI and reply yourself.',
          actionLabel: counts.all > 0 ? 'View All Chats' : undefined,
          onAction: counts.all > 0 ? () => setActiveFilter('all') : undefined,
        };
      case 'pinned':
        return {
          beanState: 'allHandled' as const,
          title: 'No pinned chats',
          subtitle: 'Long-press any thread and choose Pin to Top to keep priority buyers close.',
          actionLabel: counts.all > 0 ? 'View All Chats' : undefined,
          onAction: counts.all > 0 ? () => setActiveFilter('all') : undefined,
        };
      case 'archived':
        return {
          beanState: 'allHandled' as const,
          title: 'Archive is empty',
          subtitle: 'Archived conversations stay out of your main inbox and appear here.',
          actionLabel: counts.all > 0 ? 'Back to Inbox' : undefined,
          onAction: counts.all > 0 ? () => setActiveFilter('all') : undefined,
        };
      case 'all':
      default:
        return {
          beanState: 'allHandled' as const,
          title: 'No chats waiting',
          subtitle: "I'll show WhatsApp conversations here as soon as customers message your shop.",
        };
    }
  }, [activeFilter, archivedSearchMatches, counts.all, normalizedQuery, query]);

  const renderThreadCard = useCallback(
    ({ item: chat, index }: { item: ChatThread; index: number }) => {
      const chatKey = getChatKey(chat);
      const displayName = getDisplayName(chat);
      const hasUnread = Number(chat.unread) > 0;
      const unreadNum = Number(chat.unread) || 0;
      const isManual = Boolean(chat.isHumanOverride);
      const isPinned = Boolean(chat.pinned);
      const isMuted = Boolean(chat.muted);
      const isArchived = Boolean(chat.archived);
      const isBusy = busyModeKey === chatKey;
      const messageCount = Number(chat.messageCount || 0);
      const customLabel = String(chat.customLabel || '').trim();
      const timeLabel = formatThreadTime(chat);
      const flagged = isFlaggedSentiment(chat.sentiment);
      const lastSender = String(chat.lastSender || '').toLowerCase();
      const rawMessage = String(chat.message || '').trim();

      const senderPrefix =
        lastSender === 'human' ? 'You:' : lastSender === 'ai' ? 'Biblo:' : null;

      return (
        <Animated.View entering={FadeInDown.delay(Math.min(index, 6) * 24).duration(160)}>
          <Pressable
            onPress={() => openChat(chat)}
            onLongPress={() => openThreadActions(chat)}
            delayLongPress={280}
            style={{
              backgroundColor: c.surface,
              borderColor: hasUnread ? c.accent : isManual ? c.settled : c.border,
              borderWidth: hasUnread ? 1.5 : 1,
              borderRadius: radius.md,
              ...shadows.sm,
            }}
            className="p-3.5 mb-2.5 flex-row items-start active:opacity-85"
            accessibilityRole="button"
            accessibilityLabel={`Open chat with ${displayName}`}
            accessibilityHint="Long press for quick actions"
          >
            {/* Avatar with real status badges */}
            <View className="mr-3 mt-0.5 relative">
              <Avatar
                name={displayName}
                photoUrl={chat.photoUrl || chat.avatarUrl}
                size={46}
                online={typeof chat.isOnline === 'boolean' ? chat.isOnline : undefined}
              />

              {isPinned && (
                <View
                  style={{
                    backgroundColor: c.accent,
                    borderColor: c.surface,
                    borderWidth: 2,
                  }}
                  className="absolute -top-1 -right-1 w-[18px] h-[18px] rounded-full items-center justify-center"
                >
                  <Pin size={9} color="#FFFFFF" />
                </View>
              )}

              {typeof chat.isOnline !== 'boolean' && (
                <View
                  style={{
                    backgroundColor: isManual ? c.settled : c.accent,
                    borderColor: c.surface,
                    borderWidth: 2,
                  }}
                  className="absolute -bottom-0.5 -right-0.5 w-[18px] h-[18px] rounded-full items-center justify-center"
                >
                  {isManual ? (
                    <Hand size={9} color="#FFFFFF" />
                  ) : (
                    <Sparkles size={9} color="#FFFFFF" />
                  )}
                </View>
              )}
            </View>

            {/* Thread content */}
            <View className="flex-1 min-w-0">
              {/* Row 1: Name + Mute indicator + Timestamp */}
              <View className="flex-row items-center justify-between mb-1">
                <View className="flex-row items-center flex-1 min-w-0 mr-2">
                  <Text
                    style={{ color: c.textPrimary }}
                    className="font-bold text-[15px] leading-tight shrink"
                    numberOfLines={1}
                  >
                    {displayName}
                  </Text>
                  {isMuted && (
                    <BellOff size={12} color={c.textTertiary} style={{ marginLeft: 5 }} />
                  )}
                </View>
                {timeLabel ? (
                  <Text
                    style={[
                      { color: hasUnread ? c.accent : c.textTertiary },
                      typography.tabularNums,
                    ]}
                    className={`text-[11px] shrink-0 ${hasUnread ? 'font-bold' : 'font-medium'}`}
                  >
                    {timeLabel}
                  </Text>
                ) : null}
              </View>

              {/* Row 2: Sender-prefixed message preview + unread badge */}
              <View className="flex-row items-center mb-2">
                <Text
                  style={{ color: hasUnread ? c.textPrimary : c.textSecondary }}
                  className={`text-[13px] leading-snug flex-1 mr-2 ${
                    hasUnread ? 'font-semibold' : ''
                  }`}
                  numberOfLines={1}
                >
                  {senderPrefix && rawMessage ? (
                    <Text
                      style={{ color: lastSender === 'ai' ? c.accent : c.settled }}
                      className="font-bold"
                    >
                      {senderPrefix}{' '}
                    </Text>
                  ) : null}
                  {rawMessage || 'Tap to view conversation'}
                </Text>

                {hasUnread && (
                  <View
                    style={{ backgroundColor: c.accent }}
                    className="min-w-[20px] h-5 px-1.5 rounded-full items-center justify-center shrink-0"
                  >
                    <Text
                      style={[{ color: '#FFFFFF' }, typography.tabularNums]}
                      className="text-[10px] font-extrabold"
                    >
                      {unreadNum > 99 ? '99+' : unreadNum}
                    </Text>
                  </View>
                )}
              </View>

              {/* Row 3: Mode pill, optional label/count/archive chips + inline quick toggle */}
              <View className="flex-row items-center justify-between" style={{ gap: 6 }}>
                <View className="flex-row items-center flex-wrap flex-1 min-w-0" style={{ gap: 5 }}>
                  <StatusPill
                    label={isManual ? 'Manual · You' : 'Biblo AI'}
                    tone={isManual ? 'settled' : 'ai_handled'}
                  />

                  {customLabel && customLabel !== displayName ? (
                    <View
                      style={{ backgroundColor: c.surfaceAlt, borderColor: c.border }}
                      className="px-2 py-0.5 rounded-full border flex-row items-center max-w-[130px]"
                    >
                      <Tag size={10} color={c.accent} style={{ marginRight: 3 }} />
                      <Text
                        style={{ color: c.textPrimary }}
                        className="text-[10px] font-semibold"
                        numberOfLines={1}
                      >
                        {customLabel}
                      </Text>
                    </View>
                  ) : null}

                  {flagged && (
                    <View
                      style={{ backgroundColor: c.reviewTint }}
                      className="px-2 py-0.5 rounded-full flex-row items-center"
                    >
                      <Text style={{ color: c.review }} className="text-[10px] font-bold">
                        Needs eye
                      </Text>
                    </View>
                  )}

                  {isArchived && (
                    <View
                      style={{ backgroundColor: c.surfaceAlt }}
                      className="px-2 py-0.5 rounded-full flex-row items-center"
                    >
                      <Archive size={9} color={c.textTertiary} style={{ marginRight: 3 }} />
                      <Text style={{ color: c.textTertiary }} className="text-[10px] font-bold">
                        Archived
                      </Text>
                    </View>
                  )}

                  {messageCount > 0 && (
                    <View
                      style={{ backgroundColor: c.surfaceAlt }}
                      className="px-1.5 py-0.5 rounded-full flex-row items-center"
                    >
                      <MessageSquare size={9} color={c.textTertiary} style={{ marginRight: 3 }} />
                      <Text
                        style={[{ color: c.textTertiary }, typography.tabularNums]}
                        className="text-[10px] font-semibold"
                      >
                        {messageCount}
                      </Text>
                    </View>
                  )}
                </View>

                <View className="flex-row items-center shrink-0" style={{ gap: 4 }}>
                  <Pressable
                    onPress={(e) => {
                      e.stopPropagation();
                      void handleToggleTakeover(chat);
                    }}
                    disabled={isBusy}
                    hitSlop={6}
                    style={{
                      backgroundColor: isManual ? c.accentSoft : c.surfaceAlt,
                      borderColor: isManual ? c.accent : c.border,
                      minWidth: 74,
                      height: 24,
                    }}
                    className="px-2 rounded-full border flex-row items-center justify-center active:opacity-70"
                    accessibilityRole="button"
                    accessibilityLabel={
                      isManual
                        ? `Hand ${displayName} back to Biblo AI`
                        : `Take over chat with ${displayName}`
                    }
                  >
                    {isBusy ? (
                      <ActivityIndicator
                        size="small"
                        color={isManual ? c.accent : c.textSecondary}
                        style={{ transform: [{ scale: 0.65 }] }}
                      />
                    ) : isManual ? (
                      <>
                        <Sparkles size={10} color={c.accent} style={{ marginRight: 3 }} />
                        <Text style={{ color: c.accent }} className="text-[10px] font-bold">
                          Hand back
                        </Text>
                      </>
                    ) : (
                      <>
                        <Hand size={10} color={c.textSecondary} style={{ marginRight: 3 }} />
                        <Text style={{ color: c.textSecondary }} className="text-[10px] font-bold">
                          Take over
                        </Text>
                      </>
                    )}
                  </Pressable>

                  <Pressable
                    onPress={(e) => {
                      e.stopPropagation();
                      openThreadActions(chat);
                    }}
                    hitSlop={8}
                    className="w-6 h-6 rounded-full items-center justify-center active:opacity-60"
                    accessibilityRole="button"
                    accessibilityLabel={`More options for ${displayName}`}
                  >
                    <MoreVertical size={14} color={c.textTertiary} />
                  </Pressable>
                </View>
              </View>
            </View>
          </Pressable>
        </Animated.View>
      );
    },
    [busyModeKey, c, handleToggleTakeover, openChat, openThreadActions]
  );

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
        title="Chats"
        subtitle={headerSubtitle}
        showBack={false}
        showStoreAvatar
        rightAction={
          <>
            <Pressable
              onPress={() => {
                safeHaptics.impact();
                router.push('/biblio-assistant');
              }}
              style={{
                backgroundColor: c.accentSoft,
                borderColor: c.accent,
                ...shadows.sm,
              }}
              className="pl-1.5 pr-3 h-10 rounded-full border flex-row items-center active:opacity-75"
              accessibilityLabel="Ask Biblo"
            >
              <BeanMascot state="working" size="xs" />
              <Text style={{ color: c.accent }} className="text-xs font-bold ml-1.5">
                Ask Biblo
              </Text>
            </Pressable>

            <HeaderIconButton
              icon={<Filter size={17} color={activeFilter !== 'all' ? c.accent : c.textPrimary} />}
              onPress={cycleFilter}
              accessibilityLabel="Cycle chat filter"
              active={activeFilter !== 'all'}
            />
          </>
        }
      />

      {/* Search Bar */}
      <View className="px-4 mb-2">
        <SearchBar
          value={query}
          onChangeText={setQuery}
          placeholder="Search name, phone, message, or label..."
          variant="pill"
        />
      </View>

      {/* Rich Filter Tabs with Live Counts */}
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        style={{ maxHeight: 42 }}
        className="mb-2"
        contentContainerStyle={{ paddingHorizontal: 16, gap: 7, alignItems: 'center' }}
      >
        {filterTabs.map((tab) => {
          const isActive = activeFilter === tab.key;
          const showUnreadAccent = !isActive && tab.highlightUnread && tab.count > 0;
          return (
            <Pressable
              key={tab.key}
              onPress={() => {
                safeHaptics.impact();
                setActiveFilter(tab.key);
              }}
              style={{
                backgroundColor: isActive ? c.accent : showUnreadAccent ? c.accentSoft : c.surface,
                borderColor: isActive ? c.accent : showUnreadAccent ? c.accent : c.border,
              }}
              className="pl-3 pr-2 py-1.5 rounded-full border flex-row items-center active:opacity-75"
              accessibilityRole="tab"
              accessibilityState={{ selected: isActive }}
              accessibilityLabel={`${tab.label}, ${tab.count} conversations`}
            >
              <Text
                style={{
                  color: isActive ? '#FFFFFF' : showUnreadAccent ? c.accent : c.textSecondary,
                }}
                className="text-xs font-bold mr-1.5"
              >
                {tab.label}
              </Text>
              <View
                style={{
                  backgroundColor: isActive
                    ? 'rgba(255,255,255,0.22)'
                    : showUnreadAccent
                    ? c.accent
                    : c.surfaceAlt,
                }}
                className="min-w-[19px] h-[19px] px-1 rounded-full items-center justify-center"
              >
                <Text
                  style={[
                    {
                      color: isActive
                        ? '#FFFFFF'
                        : showUnreadAccent
                        ? '#FFFFFF'
                        : c.textSecondary,
                    },
                    typography.tabularNums,
                  ]}
                  className="text-[10px] font-bold"
                >
                  {tab.count}
                </Text>
              </View>
            </Pressable>
          );
        })}
      </ScrollView>

      {/* Summary & Sort Control Strip */}
      <View className="px-4 mb-2 flex-row items-center justify-between">
        <View className="flex-row items-center flex-1 mr-2">
          <Inbox size={12} color={c.textTertiary} style={{ marginRight: 5 }} />
          <Text
            style={[{ color: c.textTertiary }, typography.tabularNums]}
            className="text-[11px] font-semibold"
            numberOfLines={1}
          >
            {filteredChats.length} {filteredChats.length === 1 ? 'thread' : 'threads'}
            {activeFilter === 'archived'
              ? ' archived'
              : counts.pinned > 0 && activeFilter === 'all'
              ? ` · ${counts.pinned} pinned`
              : ''}
          </Text>
        </View>

        <Pressable
          onPress={cycleSort}
          hitSlop={6}
          style={{
            backgroundColor: c.surface,
            borderColor: sortBy !== 'newest' ? c.accent : c.border,
          }}
          className="px-2.5 py-1 rounded-full border flex-row items-center active:opacity-75"
          accessibilityRole="button"
          accessibilityLabel={`Sort conversations, currently ${SORT_LABELS[sortBy]}`}
        >
          <ArrowUpDown
            size={11}
            color={sortBy !== 'newest' ? c.accent : c.textSecondary}
            style={{ marginRight: 4 }}
          />
          <Text
            style={{ color: sortBy !== 'newest' ? c.accent : c.textSecondary }}
            className="text-[11px] font-bold"
          >
            {SORT_LABELS[sortBy]}
          </Text>
        </Pressable>
      </View>

      {/* Threads List */}
      <FlatList
        data={filteredChats}
        keyExtractor={(item, idx) => getChatKey(item) || `chat-${idx}`}
        renderItem={renderThreadCard}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{
          paddingHorizontal: 16,
          paddingBottom: 120,
          flexGrow: filteredChats.length === 0 ? 1 : undefined,
        }}
        refreshControl={
          <RefreshControl
            refreshing={isRefetching}
            onRefresh={() => {
              void refetch();
            }}
            tintColor={c.accent}
            colors={[c.accent]}
          />
        }
        ListHeaderComponent={
          isError ? (
            <View
              style={{
                backgroundColor: c.alertTint,
                borderColor: c.alert,
                borderRadius: radius.md,
              }}
              className="p-3.5 border mb-3 flex-row items-center justify-between"
            >
              <View className="flex-row items-center flex-1 mr-2">
                <AlertTriangle size={16} color={c.alert} />
                <Text style={{ color: c.alert }} className="text-xs font-semibold ml-2 flex-1">
                  Could not refresh WhatsApp chats right now.
                </Text>
              </View>
              <Pressable
                onPress={() => {
                  void refetch();
                }}
                style={{ backgroundColor: c.surface, borderColor: c.alert }}
                className="px-3 py-1.5 rounded-full border flex-row items-center active:opacity-75"
              >
                <RefreshCw size={11} color={c.alert} />
                <Text style={{ color: c.alert }} className="text-xs font-bold ml-1">
                  Retry
                </Text>
              </Pressable>
            </View>
          ) : undefined
        }
        ListEmptyComponent={<EmptyState {...emptyStateProps} />}
      />

      {/* Subtle Non-Blocking Action Toast */}
      {statusNotice && (
        <Animated.View
          entering={FadeIn.duration(140)}
          exiting={FadeOut.duration(140)}
          pointerEvents="none"
          style={{
            backgroundColor: isDark ? '#1E2430' : '#16181D',
            borderColor: 'rgba(255,255,255,0.12)',
            ...shadows.md,
          }}
          className="absolute bottom-24 self-center px-4 py-2.5 rounded-full border flex-row items-center"
        >
          <CheckCheck size={14} color="#3DC58A" style={{ marginRight: 6 }} />
          <Text className="text-white text-xs font-bold">{statusNotice}</Text>
        </Animated.View>
      )}

      {/* Rename Contact Label Modal */}
      <Modal
        visible={Boolean(renameTarget)}
        transparent
        animationType="fade"
        onRequestClose={closeRenameModal}
      >
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.6)' }}
          className="items-center justify-center px-6"
        >
          <Pressable
            style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 }}
            onPress={closeRenameModal}
          />
          <View
            style={{
              backgroundColor: c.surface,
              borderColor: c.border,
              borderRadius: radius.lg,
              ...shadows.lg,
            }}
            className="w-full p-5 border"
          >
            <View className="flex-row items-center justify-between mb-3">
              <View className="flex-row items-center flex-1 mr-2">
                <View
                  style={{ backgroundColor: c.accentSoft }}
                  className="w-9 h-9 rounded-xl items-center justify-center mr-2.5"
                >
                  <Pencil size={16} color={c.accent} />
                </View>
                <View className="flex-1">
                  <Text style={{ color: c.textPrimary }} className="text-base font-extrabold">
                    Rename Contact
                  </Text>
                  <Text style={{ color: c.textTertiary }} className="text-xs" numberOfLines={1}>
                    {renameTarget ? getDisplayName(renameTarget) : ''}
                  </Text>
                </View>
              </View>

              <Pressable
                onPress={closeRenameModal}
                disabled={isSavingRename}
                hitSlop={8}
                style={{ backgroundColor: c.surfaceAlt }}
                className="p-1.5 rounded-full active:opacity-60"
              >
                <X size={15} color={c.textTertiary} />
              </Pressable>
            </View>

            <Text style={{ color: c.textSecondary }} className="text-xs leading-relaxed mb-3">
              Add a private merchant label (for example, VIP Buyer or Lekki Wholesale) to spot this
              customer faster.
            </Text>

            <View
              style={{
                backgroundColor: c.surfaceAlt,
                borderColor: c.border,
                borderRadius: radius.sm,
              }}
              className="flex-row items-center border px-3 h-12 mb-1.5"
            >
              <Tag size={15} color={c.textTertiary} />
              <TextInput
                value={renameValue}
                onChangeText={setRenameValue}
                placeholder="e.g. VIP · Lagos Island"
                placeholderTextColor={c.textTertiary}
                maxLength={48}
                autoFocus
                returnKeyType="done"
                editable={!isSavingRename}
                onSubmitEditing={() => {
                  void handleSaveRename();
                }}
                style={{ color: c.textPrimary }}
                className="flex-1 ml-2.5 text-sm font-semibold"
              />
              {renameValue.length > 0 && !isSavingRename && (
                <Pressable onPress={() => setRenameValue('')} hitSlop={8} className="p-1">
                  <X size={14} color={c.textTertiary} />
                </Pressable>
              )}
            </View>

            <View className="flex-row justify-between items-center mb-4">
              {renameTarget?.customLabel ? (
                <Pressable
                  onPress={() => {
                    void handleSaveRename(null);
                  }}
                  disabled={isSavingRename}
                  hitSlop={6}
                >
                  <Text style={{ color: c.alert }} className="text-xs font-bold">
                    Clear label
                  </Text>
                </Pressable>
              ) : (
                <View />
              )}
              <Text
                style={[{ color: c.textTertiary }, typography.tabularNums]}
                className="text-[11px]"
              >
                {renameValue.length}/48
              </Text>
            </View>

            <View className="flex-row" style={{ gap: 10 }}>
              <Pressable
                onPress={closeRenameModal}
                disabled={isSavingRename}
                style={{ backgroundColor: c.surfaceAlt }}
                className="flex-1 py-3 rounded-xl items-center justify-center active:opacity-80"
              >
                <Text style={{ color: c.textPrimary }} className="text-sm font-bold">
                  Cancel
                </Text>
              </Pressable>
              <Pressable
                onPress={() => {
                  void handleSaveRename();
                }}
                disabled={isSavingRename}
                style={{
                  backgroundColor: c.accent,
                  opacity: isSavingRename ? 0.7 : 1,
                }}
                className="flex-1 py-3 rounded-xl items-center justify-center flex-row active:opacity-85"
              >
                {isSavingRename ? (
                  <ActivityIndicator size="small" color="#FFFFFF" />
                ) : (
                  <Text className="text-white text-sm font-bold">Save Label</Text>
                )}
              </Pressable>
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </View>
  );
}
