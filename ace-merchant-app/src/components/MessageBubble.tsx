import React from 'react';
import { View, Text, Pressable } from 'react-native';
import { Check, CheckCheck, Clock, AlertCircle, Sparkles, User } from 'lucide-react-native';
import { useColorScheme } from 'nativewind';
import Animated, { FadeIn } from 'react-native-reanimated';
import { colors } from '../../theme';
import { safeHaptics } from '../utils/sanitizers';

export type MessageSender = 'customer' | 'ai' | 'human';
export type MessageStatus = 'sending' | 'sent' | 'delivered' | 'read' | 'failed';

export type ChatMessage = {
  id: string;
  sender: MessageSender;
  text: string;
  time: string;
  status?: MessageStatus;
  dateKey?: string;
};

export type MessageBubbleProps = {
  message: ChatMessage;
  index: number;
  isDraft?: boolean;
  isHighlighted?: boolean;
  onLongPress?: (message: ChatMessage) => void;
};

function StatusIcon({ status, color, dangerColor }: { status?: MessageStatus; color: string; dangerColor: string }) {
  if (status === 'sending') return <Clock size={11} color={color} />;
  if (status === 'failed') return <AlertCircle size={11} color={dangerColor} />;
  if (status === 'read') return <CheckCheck size={11} color={color} />;
  if (status === 'delivered' || status === 'sent') return <Check size={11} color={color} />;
  return null;
}

function parseQuotedText(raw: string): { quote: string | null; body: string } {
  const value = String(raw ?? '');
  if (!value.startsWith('> ')) {
    return { quote: null, body: value };
  }
  const doubleNewline = value.indexOf('\n\n');
  if (doubleNewline !== -1) {
    const quote = value
      .slice(0, doubleNewline)
      .split('\n')
      .map((line) => line.replace(/^>\s?/, ''))
      .join(' ')
      .trim();
    const body = value.slice(doubleNewline + 2).trim();
    return { quote: quote || null, body: body || value };
  }
  const singleNewline = value.indexOf('\n');
  if (singleNewline !== -1) {
    const quote = value.slice(0, singleNewline).replace(/^>\s?/, '').trim();
    const body = value.slice(singleNewline + 1).trim();
    return { quote: quote || null, body: body || value };
  }
  return { quote: null, body: value };
}

/**
 * MessageBubble
 * Crisp Biblio cobalt/surface message bubble with:
 * - Sender micro-tag (`Biblo AI` / `You`) on outgoing messages
 * - Optional quote block rendering for `> snippet` replies
 * - Optimistic sending / failed indicators
 * - Optional long-press callback for message actions
 * - Non-springy crisp FadeIn animation
 */
export function MessageBubble({
  message,
  index,
  isDraft = false,
  isHighlighted = false,
  onLongPress,
}: MessageBubbleProps) {
  const { colorScheme } = useColorScheme();
  const isDark = colorScheme === 'dark';
  const c = isDark ? colors.dark : colors.light;
  const { sender, text, time, status } = message;

  const isCustomer = sender === 'customer';
  const isAI = sender === 'ai';
  const isHuman = sender === 'human';
  const isSending = status === 'sending';
  const isFailed = status === 'failed';

  let bubbleBg = c.accent; // Human / Merchant: crisp Biblio cobalt
  let bubbleTextColor = '#FFFFFF';
  let borderColor = 'transparent';
  let quoteBg = 'rgba(255,255,255,0.16)';
  let quoteBorder = 'rgba(255,255,255,0.65)';
  let quoteTextColor = 'rgba(255,255,255,0.92)';

  if (isDraft) {
    bubbleBg = c.accentTint;
    bubbleTextColor = c.textPrimary;
    borderColor = c.accent;
    quoteBg = isDark ? 'rgba(255,255,255,0.06)' : 'rgba(27,85,226,0.07)';
    quoteBorder = c.accent;
    quoteTextColor = c.textSecondary;
  } else if (isCustomer) {
    bubbleBg = c.surface;
    bubbleTextColor = c.textPrimary;
    borderColor = c.border;
    quoteBg = c.surfaceAlt;
    quoteBorder = c.accent;
    quoteTextColor = c.textSecondary;
  } else if (isAI) {
    bubbleBg = c.accentTint;
    bubbleTextColor = isDark ? '#E9F0FD' : '#163075';
    borderColor = isDark ? 'rgba(106,157,255,0.28)' : 'rgba(27,85,226,0.18)';
    quoteBg = isDark ? 'rgba(255,255,255,0.07)' : 'rgba(27,85,226,0.08)';
    quoteBorder = c.accent;
    quoteTextColor = isDark ? '#C8DBFF' : '#25448F';
  }

  if (isFailed) {
    borderColor = c.danger;
  } else if (isHighlighted) {
    borderColor = c.accent;
  }

  const { quote, body } = parseQuotedText(text);

  const handleLongPress = () => {
    if (!onLongPress || isDraft) return;
    safeHaptics.impact();
    onLongPress(message);
  };

  const footerLabel = isDraft
    ? 'Biblo AI is drafting...'
    : isSending
    ? 'Sending...'
    : isFailed
    ? `${time ? `${time} · ` : ''}Failed to send`
    : isCustomer
    ? time
    : `${time ? `${time} · ` : ''}${isAI ? 'Biblo AI' : 'You'}`;

  return (
    <Animated.View
      entering={FadeIn.delay(Math.min(index * 12, 84)).duration(140)}
      style={{
        alignSelf: isCustomer ? 'flex-start' : 'flex-end',
        maxWidth: '82%',
        opacity: isDraft ? 0.85 : isSending ? 0.78 : 1,
      }}
      className="mb-3"
    >
      {/* Outgoing sender micro-tag */}
      {!isCustomer && (
        <View
          className="flex-row items-center justify-end mb-1 mr-1"
          style={{ gap: 4 }}
        >
          {isAI ? (
            <>
              <Sparkles size={10} color={c.accent} />
              <Text
                style={{ color: c.accent }}
                className="text-[10px] font-bold uppercase tracking-wider"
              >
                {isDraft ? 'Biblo AI Draft' : 'Biblo AI'}
              </Text>
            </>
          ) : (
            <>
              <User size={10} color={c.textTertiary} />
              <Text
                style={{ color: c.textTertiary }}
                className="text-[10px] font-bold uppercase tracking-wider"
              >
                You
              </Text>
            </>
          )}
        </View>
      )}

      <Pressable
        onLongPress={onLongPress && !isDraft ? handleLongPress : undefined}
        delayLongPress={260}
        disabled={!onLongPress || isDraft}
        style={({ pressed }) => ({
          backgroundColor: bubbleBg,
          borderColor,
          borderWidth: isHighlighted || isFailed ? 1.5 : 1,
          borderStyle: isDraft ? 'dashed' : 'solid',
          borderRadius: 18,
          borderTopLeftRadius: isCustomer ? 5 : 18,
          borderTopRightRadius: isCustomer ? 18 : 5,
          opacity: pressed ? 0.86 : 1,
        })}
        className="px-3.5 py-2.5"
      >
        {quote ? (
          <View
            style={{
              backgroundColor: quoteBg,
              borderLeftColor: quoteBorder,
              borderLeftWidth: 3,
            }}
            className="px-2.5 py-1.5 rounded-lg mb-2"
          >
            <Text
              style={{ color: quoteTextColor }}
              className="text-xs leading-4"
              numberOfLines={2}
            >
              {quote}
            </Text>
          </View>
        ) : null}

        <Text
          style={{ color: bubbleTextColor }}
          className="text-[15px] leading-[21px]"
          selectable={false}
        >
          {body}
        </Text>
      </Pressable>

      {/* Timestamp & status row */}
      <View
        className={`flex-row items-center mt-1 mx-1 ${isCustomer ? 'justify-start' : 'justify-end'}`}
        style={{ gap: 4 }}
      >
        {!isCustomer && !isDraft && isHuman && (
          <Text
            style={{ color: isFailed ? c.danger : c.textTertiary }}
            className="text-[10px] font-medium"
          >
            {footerLabel}
          </Text>
        )}
        {(isCustomer || isAI || isDraft) && (
          <Text style={{ color: c.textTertiary }} className="text-[10px]">
            {footerLabel}
          </Text>
        )}
        {!isCustomer && !isDraft && (
          <StatusIcon status={status} color={c.textTertiary} dangerColor={c.danger} />
        )}
      </View>
    </Animated.View>
  );
}
