import React, { useState } from 'react';
import { View, Text, TextInput, Pressable } from 'react-native';
import { Send, Hand, Sparkles, X, Bot } from 'lucide-react-native';
import { useColorScheme } from 'nativewind';
import Animated, { FadeIn, FadeInDown } from 'react-native-reanimated';
import { colors, typography } from '../../theme';
import { InlineLoadingDots } from './PulsingSkeleton';

export type QuotedMessagePreview = {
  id: string;
  senderLabel: string;
  text: string;
};

export type ChatInputBarProps = {
  isHumanOverride: boolean;
  value: string;
  onChangeText: (t: string) => void;
  onSend: () => void;
  isSending: boolean;
  onRequestTakeover: () => void;
  isTakingOver: boolean;
  aiGhostDraft?: string;
  onVendorTypingStart?: () => void;
  remainingTakeoverSec?: number;
  quotedMessage?: QuotedMessagePreview | null;
  onClearQuote?: () => void;
  showTools?: boolean;
  onToggleTools?: () => void;
  onReleaseTakeover?: () => void;
  isReleasingTakeover?: boolean;
  placeholder?: string;
  bottomInset?: number;
  inputRef?: React.RefObject<any>;
};

function formatCountdown(sec: number): string {
  const safe = Math.max(0, Math.floor(sec));
  const m = Math.floor(safe / 60);
  const s = safe % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function ChatInputBar({
  isHumanOverride,
  value,
  onChangeText,
  onSend,
  isSending,
  onRequestTakeover,
  isTakingOver,
  aiGhostDraft,
  onVendorTypingStart,
  remainingTakeoverSec = 0,
  quotedMessage,
  onClearQuote,
  showTools = false,
  onToggleTools,
  onReleaseTakeover,
  isReleasingTakeover = false,
  placeholder,
  bottomInset = 0,
  inputRef,
}: ChatInputBarProps) {
  const { colorScheme } = useColorScheme();
  const isDark = colorScheme === 'dark';
  const c = isDark ? colors.dark : colors.light;
  const [isFocused, setIsFocused] = useState(false);

  const canSend = value.trim().length > 0 && !isSending;

  const handleTextChange = (nextText: string) => {
    if (nextText.trim().length > 0 && onVendorTypingStart) {
      onVendorTypingStart();
    }
    onChangeText(nextText);
  };

  const resolvedPlaceholder =
    placeholder ||
    (isHumanOverride
      ? 'Type your reply...'
      : !aiGhostDraft
      ? 'Start typing to take over...'
      : '');

  const borderColor = isFocused
    ? c.accent
    : isHumanOverride
    ? c.settled
    : c.border;

  return (
    <Animated.View
      entering={FadeIn.duration(140)}
      style={{
        backgroundColor: c.surface,
        borderTopColor: c.border,
        paddingBottom: Math.max(bottomInset, 12),
      }}
      className="px-3.5 pt-2 border-t"
    >
      {/* Low-opacity Biblo ghost draft OR live vendor takeover countdown */}
      {!isHumanOverride && aiGhostDraft ? (
        <Animated.View
          entering={FadeInDown.duration(160)}
          className="mb-2 px-3 py-1.5 rounded-xl flex-row items-center justify-between"
          style={{ backgroundColor: c.accentSoft }}
        >
          <View className="flex-row items-center flex-1 mr-2" style={{ gap: 6 }}>
            <Bot size={12} color={c.accent} />
            <Text
              style={{ color: c.textSecondary }}
              className="text-xs italic flex-1"
              numberOfLines={1}
            >
              Drafting: “{aiGhostDraft}”
            </Text>
          </View>
          <Text style={{ color: c.accent }} className="text-[10px] font-bold">
            Type to override
          </Text>
        </Animated.View>
      ) : isHumanOverride && remainingTakeoverSec > 0 ? (
        <View className="mb-1.5 flex-row items-center justify-between px-1">
          <View className="flex-row items-center" style={{ gap: 6 }}>
            <View
              style={{ backgroundColor: c.settled, width: 6, height: 6, borderRadius: 3 }}
            />
            <Text style={{ color: c.settled }} className="text-[11px] font-semibold">
              Manual · Biblo paused
            </Text>
            <Text
              style={[typography.tabularNums, { color: c.textTertiary }]}
              className="text-[11px]"
            >
              {formatCountdown(remainingTakeoverSec)}
            </Text>
          </View>
          {onReleaseTakeover ? (
            <Pressable
              onPress={onReleaseTakeover}
              disabled={isReleasingTakeover}
              hitSlop={6}
              className="active:opacity-70"
            >
              <Text style={{ color: c.accent }} className="text-[11px] font-bold">
                {isReleasingTakeover ? 'Resuming...' : 'Hand back'}
              </Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}

      {/* Dismissible Quote Preview Bar */}
      {quotedMessage ? (
        <Animated.View
          entering={FadeInDown.duration(160)}
          style={{
            backgroundColor: c.surfaceAlt,
            borderLeftColor: c.accent,
            borderLeftWidth: 3,
          }}
          className="mb-2 pl-3 pr-2 py-2 rounded-xl flex-row items-center justify-between"
        >
          <View className="flex-1 mr-2">
            <Text style={{ color: c.accent }} className="text-[11px] font-bold">
              Replying to {quotedMessage.senderLabel}
            </Text>
            <Text
              style={{ color: c.textSecondary }}
              className="text-xs mt-0.5"
              numberOfLines={1}
            >
              {quotedMessage.text}
            </Text>
          </View>
          {onClearQuote ? (
            <Pressable
              onPress={onClearQuote}
              hitSlop={8}
              style={{ backgroundColor: c.surface }}
              className="w-6 h-6 rounded-full items-center justify-center active:opacity-70"
              accessibilityLabel="Clear quote"
            >
              <X size={13} color={c.textSecondary} />
            </Pressable>
          ) : null}
        </Animated.View>
      ) : null}

      {/* Composer Row */}
      <View className="flex-row items-end" style={{ gap: 8 }}>
        {onToggleTools ? (
          <Pressable
            onPress={onToggleTools}
            hitSlop={4}
            style={{
              backgroundColor: showTools ? c.accent : c.surfaceAlt,
              borderColor: showTools ? c.accent : c.border,
              borderWidth: 1,
            }}
            className="w-11 h-11 rounded-full items-center justify-center active:opacity-80"
            accessibilityLabel="Toggle AI copilot and quick replies"
          >
            <Sparkles size={18} color={showTools ? '#FFFFFF' : c.accent} />
          </Pressable>
        ) : null}

        <View
          style={{
            backgroundColor: c.bg,
            borderColor,
            minHeight: 44,
            maxHeight: 120,
          }}
          className="flex-1 border rounded-3xl px-4 justify-center relative"
        >
          {!isHumanOverride && !value && aiGhostDraft ? (
            <Text
              pointerEvents="none"
              style={{
                position: 'absolute',
                left: 16,
                right: 16,
                color: c.textSecondary,
                opacity: 0.42,
              }}
              className="text-sm"
              numberOfLines={1}
            >
              {aiGhostDraft}
            </Text>
          ) : null}
          <TextInput
            ref={inputRef}
            value={value}
            onChangeText={handleTextChange}
            onFocus={() => setIsFocused(true)}
            onBlur={() => setIsFocused(false)}
            placeholder={resolvedPlaceholder}
            placeholderTextColor={c.textTertiary}
            style={{ color: c.textPrimary, maxHeight: 104 }}
            className="text-[15px] leading-5 py-2.5"
            multiline
            maxLength={1500}
            textAlignVertical="center"
          />
        </View>

        {!isHumanOverride && !canSend ? (
          <Pressable
            onPress={onRequestTakeover}
            disabled={isTakingOver}
            style={{
              backgroundColor: c.accentSoft,
              borderColor: isDark ? 'rgba(75,123,245,0.35)' : 'rgba(27,85,226,0.2)',
              borderWidth: 1,
            }}
            className="px-3.5 h-11 rounded-full flex-row items-center active:opacity-75"
          >
            {isTakingOver ? (
              <InlineLoadingDots color={c.accent} />
            ) : (
              <>
                <Hand size={14} color={c.accent} />
                <Text style={{ color: c.accent }} className="font-bold text-xs ml-1.5">
                  Take Over
                </Text>
              </>
            )}
          </Pressable>
        ) : (
          <Pressable
            onPress={onSend}
            disabled={!canSend}
            style={{
              backgroundColor: canSend ? c.accent : c.surfaceAlt,
            }}
            className="w-11 h-11 rounded-full items-center justify-center active:opacity-80"
            accessibilityLabel="Send message"
          >
            {isSending ? (
              <InlineLoadingDots color="#FFFFFF" size={5} />
            ) : (
              <Send size={18} color={canSend ? '#FFFFFF' : c.textTertiary} />
            )}
          </Pressable>
        )}
      </View>
    </Animated.View>
  );
}
