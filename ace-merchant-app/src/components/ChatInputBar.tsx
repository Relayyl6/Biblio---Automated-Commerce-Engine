import React from 'react';
import { View, Text, TextInput, Pressable } from 'react-native';
import { Send, Hand } from 'lucide-react-native';
import { useColorScheme } from 'nativewind';
import Animated, { FadeInUp } from 'react-native-reanimated';
import { colors } from '../../theme';
import { InlineLoadingDots } from './PulsingSkeleton';

type Props = {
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
};

function formatCountdown(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = Math.max(0, sec % 60);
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
}: Props) {
  const { colorScheme } = useColorScheme();
  const isDark = colorScheme === 'dark';
  const c = isDark ? colors.dark : colors.light;

  const canSend = value.trim().length > 0 && !isSending;

  const handleTextChange = (nextText: string) => {
    if (!isHumanOverride && nextText.trim().length > 0 && onVendorTypingStart) {
      onVendorTypingStart();
    } else if (isHumanOverride && nextText.length > 0 && onVendorTypingStart) {
      onVendorTypingStart();
    }
    onChangeText(nextText);
  };

  return (
    <Animated.View
      entering={FadeInUp.springify()}
      style={{ backgroundColor: c.surface, borderTopColor: c.border }}
      className="px-4 pt-2.5 pb-4 border-t"
    >
      {/* Low-opacity Biblio draft / standby hint OR live 5-min Vendor Chat indicator */}
      {!isHumanOverride && aiGhostDraft ? (
        <View className="mb-2 px-3 py-1.5 rounded-xl flex-row items-center justify-between" style={{ backgroundColor: c.surfaceAlt }}>
          <Text
            style={{ color: c.textSecondary, opacity: 0.48 }}
            className="text-xs italic flex-1 mr-2"
            numberOfLines={2}
          >
            Biblo drafting: “{aiGhostDraft}”
          </Text>
          <Text style={{ color: c.accent }} className="text-[10px] font-bold">
            Type to override
          </Text>
        </View>
      ) : isHumanOverride && remainingTakeoverSec > 0 ? (
        <View className="mb-1.5 flex-row items-center justify-between px-1">
          <Text style={{ color: c.settled }} className="text-[11px] font-semibold">
            Vendor Chat active · Biblo paused
          </Text>
          <Text style={{ color: c.textTertiary }} className="text-[11px] font-mono">
            Auto-resume in {formatCountdown(remainingTakeoverSec)}
          </Text>
        </View>
      ) : null}

      <View className="flex-row items-center">
        <View
          style={{
            backgroundColor: c.bg,
            borderColor: isHumanOverride ? c.settled : c.border,
          }}
          className="flex-1 border rounded-full px-4 min-h-[46px] justify-center relative"
        >
          {!isHumanOverride && !value && aiGhostDraft ? (
            <Text
              pointerEvents="none"
              style={{
                position: 'absolute',
                left: 16,
                right: 16,
                color: c.textSecondary,
                opacity: 0.4,
              }}
              className="text-sm"
              numberOfLines={1}
            >
              {aiGhostDraft}
            </Text>
          ) : null}
          <TextInput
            value={value}
            onChangeText={handleTextChange}
            placeholder={
              isHumanOverride
                ? 'Vendor Chat: type your reply...'
                : !aiGhostDraft
                ? 'Start typing to take over from Biblo...'
                : ''
            }
            placeholderTextColor={c.textTertiary}
            style={{ color: c.textPrimary }}
            className="text-sm py-2"
            multiline
            maxLength={1000}
          />
        </View>

        {!isHumanOverride && !canSend ? (
          <Pressable
            onPress={onRequestTakeover}
            disabled={isTakingOver}
            style={{ backgroundColor: c.dangerSoft }}
            className="ml-2.5 px-3.5 h-11 rounded-full flex-row items-center active:opacity-70"
          >
            {isTakingOver ? (
              <InlineLoadingDots color={c.danger} />
            ) : (
              <>
                <Hand size={13} color={c.danger} />
                <Text style={{ color: c.danger }} className="font-bold text-xs ml-1">
                  Take Over
                </Text>
              </>
            )}
          </Pressable>
        ) : (
          <Pressable
            onPress={onSend}
            disabled={!canSend}
            style={{ backgroundColor: canSend ? c.accent : c.surfaceAlt }}
            className="ml-2.5 w-11 h-11 rounded-full items-center justify-center active:opacity-80"
          >
            {isSending ? (
              <InlineLoadingDots color={isDark ? '#090A0C' : '#FFFFFF'} size={5} />
            ) : (
              <Send size={18} color={canSend ? (isDark ? '#090A0C' : '#FFFFFF') : c.textTertiary} />
            )}
          </Pressable>
        )}
      </View>
    </Animated.View>
  );
}
