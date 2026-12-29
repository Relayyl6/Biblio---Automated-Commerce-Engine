import React, { useEffect, useState } from 'react';
import { View, Text, Pressable, Dimensions } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  useSharedValue,
  useAnimatedStyle,
  withSpring,
  withTiming,
  interpolate,
  runOnJS,
  Extrapolation,
} from 'react-native-reanimated';
import { Check, X, Clock, Sparkles, MessageCircle, ShieldCheck, Tag, Zap } from 'lucide-react-native';
import { safeHaptics } from '../utils/sanitizers';
import { useColorScheme } from 'nativewind';
import { colors, shadows } from '../../theme';
import { SpringPressable } from './SpringPressable';

const SCREEN_WIDTH = Dimensions.get('window').width;
const SWIPE_THRESHOLD = SCREEN_WIDTH * 0.32;
// Reserved vertical space for action buttons + micro-labels + counter + gap
const CONTROLS_HEIGHT = 112;
const STACK_PEEK = 14;

export interface TinderCardStackProps {
  cards: any[];
  onApprove: (id: string) => void;
  onReject: (id: string) => void;
  onSnooze: (id: string) => void;
  onInspect?: (card: any) => void;
}

export function TinderCardStack({
  cards,
  onApprove,
  onReject,
  onSnooze,
  onInspect,
}: TinderCardStackProps) {
  const { colorScheme } = useColorScheme();
  const isDark = colorScheme === 'dark';
  const c = isDark ? colors.dark : colors.light;

  const [deckAreaHeight, setDeckAreaHeight] = useState(0);

  const topCard = cards[0];
  const nextCard = cards[1];

  const cardHeight =
    deckAreaHeight > 0
      ? Math.max(220, Math.min(460, deckAreaHeight - CONTROLS_HEIGHT - STACK_PEEK))
      : 320;

  const translateX = useSharedValue(0);
  const translateY = useSharedValue(0);

  useEffect(() => {
    translateX.value = 0;
    translateY.value = 0;
  }, [topCard?.id]);

  const triggerHaptic = () => {
    safeHaptics.impact();
  };

  const handleActionComplete = (action: 'approve' | 'reject') => {
    translateX.value = 0;
    translateY.value = 0;
    if (!topCard || !topCard.id) return;
    if (action === 'approve') {
      if (typeof onApprove === 'function') onApprove(topCard.id);
    } else {
      if (typeof onReject === 'function') onReject(topCard.id);
    }
  };

  const panGesture = Gesture.Pan()
    .activeOffsetX([-12, 12])
    .onUpdate((event) => {
      translateX.value = event.translationX;
      translateY.value = event.translationY * 0.2;
    })
    .onEnd(() => {
      if (translateX.value > SWIPE_THRESHOLD) {
        runOnJS(triggerHaptic)();
        translateX.value = withTiming(SCREEN_WIDTH * 1.4, { duration: 220 }, () => {
          runOnJS(handleActionComplete)('approve');
        });
      } else if (translateX.value < -SWIPE_THRESHOLD) {
        runOnJS(triggerHaptic)();
        translateX.value = withTiming(-SCREEN_WIDTH * 1.4, { duration: 220 }, () => {
          runOnJS(handleActionComplete)('reject');
        });
      } else {
        translateX.value = withSpring(0, { damping: 18, stiffness: 200 });
        translateY.value = withSpring(0, { damping: 18, stiffness: 200 });
      }
    });

  const topCardStyle = useAnimatedStyle(() => {
    const rotate = interpolate(
      translateX.value,
      [-SCREEN_WIDTH * 0.8, 0, SCREEN_WIDTH * 0.8],
      [-12, 0, 12]
    );
    return {
      transform: [
        { translateX: translateX.value },
        { translateY: translateY.value },
        { rotate: `${rotate}deg` },
      ],
    };
  });

  const nextCardStyle = useAnimatedStyle(() => {
    const scale = interpolate(
      Math.abs(translateX.value),
      [0, SWIPE_THRESHOLD],
      [0.94, 1],
      Extrapolation.CLAMP
    );
    const translateYNext = interpolate(
      Math.abs(translateX.value),
      [0, SWIPE_THRESHOLD],
      [STACK_PEEK, 0],
      Extrapolation.CLAMP
    );
    const opacity = interpolate(
      Math.abs(translateX.value),
      [0, SWIPE_THRESHOLD],
      [0.7, 1],
      Extrapolation.CLAMP
    );
    return {
      transform: [{ scale }, { translateY: translateYNext }],
      opacity,
    };
  });

  const approveStampStyle = useAnimatedStyle(() => {
    const opacity = interpolate(
      translateX.value,
      [20, SWIPE_THRESHOLD * 0.7],
      [0, 1],
      Extrapolation.CLAMP
    );
    return { opacity };
  });

  const rejectStampStyle = useAnimatedStyle(() => {
    const opacity = interpolate(
      translateX.value,
      [-SWIPE_THRESHOLD * 0.7, -20],
      [1, 0],
      Extrapolation.CLAMP
    );
    return { opacity };
  });

  const triggerSwipeRight = () => {
    triggerHaptic();
    translateX.value = withTiming(SCREEN_WIDTH * 1.4, { duration: 220 }, () => {
      runOnJS(handleActionComplete)('approve');
    });
  };

  const triggerSwipeLeft = () => {
    triggerHaptic();
    translateX.value = withTiming(-SCREEN_WIDTH * 1.4, { duration: 220 }, () => {
      runOnJS(handleActionComplete)('reject');
    });
  };

  if (!topCard) return null;

  const isSnoozed = topCard.status === 'snoozed';

  return (
    <View
      className="flex-1 justify-between"
      onLayout={(e) => {
        const nextH = Math.round(e.nativeEvent.layout.height);
        if (nextH > 0 && Math.abs(nextH - deckAreaHeight) > 2) {
          setDeckAreaHeight(nextH);
        }
      }}
    >
      {/* Dynamic Deck Area sized to remaining viewport height */}
      <View
        className="relative w-full"
        style={{ height: cardHeight + STACK_PEEK }}
      >
        {/* Next Card Preview Underneath */}
        {nextCard && (
          <Animated.View
            style={[
              nextCardStyle,
              {
                height: cardHeight,
                backgroundColor: c.surface,
                borderColor: c.border,
                ...shadows.sm,
              },
            ]}
            className="absolute inset-x-2 top-0 p-5 rounded-[28px] border justify-between overflow-hidden"
          >
            <View>
              <View className="flex-row justify-between items-center mb-2.5">
                <View
                  style={{ backgroundColor: c.accentSoft }}
                  className="px-3 py-1 rounded-full"
                >
                  <Text
                    style={{ color: c.accent }}
                    className="text-[11px] font-bold uppercase tracking-wider"
                  >
                    {String(nextCard?.type || 'Draft').replace(/_/g, ' ')}
                  </Text>
                </View>
                <Text style={{ color: c.textTertiary }} className="text-xs font-semibold">
                  Up Next
                </Text>
              </View>

              <Text
                style={{ color: c.textPrimary }}
                className="text-xl font-bold tracking-tight mb-1.5"
                numberOfLines={2}
              >
                {nextCard.title || 'Pending AI Draft'}
              </Text>
              <Text
                style={{ color: c.textSecondary }}
                className="text-sm leading-snug"
                numberOfLines={2}
              >
                {nextCard.subtitle || nextCard.message_draft || 'AI recommendation ready for review.'}
              </Text>
            </View>

            <View
              style={{ backgroundColor: c.surfaceAlt }}
              className="px-3.5 py-2.5 rounded-2xl flex-row items-center"
            >
              <Sparkles size={14} color={c.accent} />
              <Text
                style={{ color: c.textSecondary }}
                className="text-xs ml-2 flex-1"
                numberOfLines={1}
              >
                {nextCard.proposed_discount_percent
                  ? `${nextCard.proposed_discount_percent}% loyalty discount`
                  : 'Queued for your approval'}
              </Text>
            </View>
          </Animated.View>
        )}

        {/* Top Active Card */}
        <GestureDetector gesture={panGesture}>
          <Animated.View
            style={[
              topCardStyle,
              {
                height: cardHeight,
                backgroundColor: c.surface,
                borderColor: c.border,
                ...shadows.md,
                zIndex: 10,
              },
            ]}
            className="w-full p-5 rounded-[28px] border relative overflow-hidden justify-between"
          >
            {/* Swipe Stamp Overlays */}
            <Animated.View
              pointerEvents="none"
              style={[
                approveStampStyle,
                { borderColor: c.settled, backgroundColor: c.settledTint },
              ]}
              className="absolute top-6 left-6 border-2 px-3.5 py-1.5 rounded-xl z-20 flex-row items-center"
            >
              <Check size={18} color={c.settled} />
              <Text
                style={{ color: c.settled }}
                className="font-black text-xs uppercase ml-1.5 tracking-wider"
              >
                APPROVE
              </Text>
            </Animated.View>

            <Animated.View
              pointerEvents="none"
              style={[
                rejectStampStyle,
                { borderColor: c.alert, backgroundColor: c.alertTint },
              ]}
              className="absolute top-6 right-6 border-2 px-3.5 py-1.5 rounded-xl z-20 flex-row items-center"
            >
              <X size={18} color={c.alert} />
              <Text
                style={{ color: c.alert }}
                className="font-black text-xs uppercase ml-1.5 tracking-wider"
              >
                PASS
              </Text>
            </Animated.View>

            {/* Card Header + Title */}
            <View>
              <View className="flex-row justify-between items-center mb-3">
                <View className="flex-row items-center" style={{ gap: 6 }}>
                  <View
                    style={{ backgroundColor: c.accentSoft }}
                    className="px-3 py-1 rounded-full flex-row items-center"
                  >
                    <Tag size={12} color={c.accent} style={{ marginRight: 5 }} />
                    <Text
                      style={{ color: c.accent }}
                      className="text-[11px] font-bold uppercase tracking-wider"
                    >
                      {String(topCard?.type || 'Draft').replace(/_/g, ' ')}
                    </Text>
                  </View>

                  {isSnoozed && (
                    <View
                      style={{ backgroundColor: c.reviewTint }}
                      className="px-2.5 py-1 rounded-full flex-row items-center"
                    >
                      <Clock size={11} color={c.review} style={{ marginRight: 3 }} />
                      <Text
                        style={{ color: c.review }}
                        className="text-[10px] font-bold uppercase"
                      >
                        Snoozed
                      </Text>
                    </View>
                  )}
                </View>

                {onInspect ? (
                  <Pressable
                    onPress={() => {
                      safeHaptics.impact();
                      onInspect(topCard);
                    }}
                    hitSlop={10}
                    style={{ backgroundColor: c.surfaceAlt }}
                    className="px-2.5 py-1 rounded-full active:opacity-70"
                  >
                    <Text
                      style={{ color: c.textSecondary }}
                      className="text-[11px] font-semibold"
                    >
                      Details
                    </Text>
                  </Pressable>
                ) : null}
              </View>

              <Text
                style={{ color: c.textPrimary }}
                className="text-xl font-extrabold tracking-tight mb-1"
                numberOfLines={2}
              >
                {topCard.title}
              </Text>

              <Text
                style={{ color: c.textSecondary }}
                className="text-[13px] leading-snug mb-3"
                numberOfLines={2}
              >
                {topCard.subtitle}
              </Text>
            </View>

            {/* Simulated WhatsApp Message Draft */}
            <View
              style={{
                backgroundColor: isDark ? '#1C1F26' : '#F3F5F8',
                borderColor: c.border,
                minHeight: 72,
              }}
              className="p-3.5 rounded-2xl border flex-1 mb-2.5 justify-between"
            >
              <View className="flex-row items-center justify-between mb-1">
                <View className="flex-row items-center">
                  <MessageCircle size={13} color={c.settled} />
                  <Text
                    style={{ color: c.settled }}
                    className="text-[10px] font-bold uppercase ml-1.5 tracking-wider"
                  >
                    Prepared Draft
                  </Text>
                </View>
                <ShieldCheck size={13} color={c.textTertiary} />
              </View>

              <Text
                style={{ color: c.textPrimary }}
                className="text-[13px] leading-relaxed italic my-auto"
                numberOfLines={4}
              >
                &ldquo;{topCard.message_draft || topCard.subtitle || 'Ready to send on your approval.'}&rdquo;
              </Text>

              <View
                className="flex-row items-center justify-between pt-1.5 mt-1 border-t"
                style={{ borderColor: c.border }}
              >
                <Text style={{ color: c.textTertiary }} className="text-[10px]">
                  Sent only after approval
                </Text>
                <View className="flex-row items-center">
                  <Zap size={10} color={c.accent} style={{ marginRight: 3 }} />
                  <Text style={{ color: c.accent }} className="text-[10px] font-bold uppercase">
                    Verified
                  </Text>
                </View>
              </View>
            </View>

            {/* Subtle footer cue */}
            <View className="flex-row items-center justify-between">
              <Text style={{ color: c.textTertiary }} className="text-[11px] font-medium">
                Swipe left to pass • right to approve
              </Text>
              <Text style={{ color: c.textTertiary }} className="text-[11px] font-semibold">
                1 / {cards.length}
              </Text>
            </View>
          </Animated.View>
        </GestureDetector>
      </View>

      {/* Action Controls — Always visible above the floating tab bar */}
      <View
        className="items-center justify-center"
        style={{ height: CONTROLS_HEIGHT }}
      >
        <View className="flex-row items-start justify-center" style={{ gap: 28 }}>
          {/* Pass / Reject */}
          <View className="items-center">
            <SpringPressable
              onPress={triggerSwipeLeft}
              hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel="Pass draft"
              style={{
                backgroundColor: c.alertTint,
                borderColor: c.alert,
                width: 56,
                height: 56,
                borderRadius: 28,
                ...shadows.sm,
              }}
              className="items-center justify-center border"
            >
              <X size={24} color={c.alert} strokeWidth={2.4} />
            </SpringPressable>
            <Text style={{ color: c.textSecondary }} className="text-[11px] font-semibold mt-1.5">
              Pass
            </Text>
          </View>

          {/* Snooze / Restore */}
          <View className="items-center pt-1">
            <SpringPressable
              onPress={() => {
                safeHaptics.impact();
                onSnooze(topCard.id);
              }}
              hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel={isSnoozed ? 'Restore draft' : 'Snooze draft'}
              style={{
                backgroundColor: isSnoozed ? c.reviewTint : c.surfaceAlt,
                borderColor: isSnoozed ? c.review : c.border,
                width: 48,
                height: 48,
                borderRadius: 24,
              }}
              className="items-center justify-center border"
            >
              <Clock size={20} color={isSnoozed ? c.review : c.textSecondary} strokeWidth={2.2} />
            </SpringPressable>
            <Text style={{ color: c.textSecondary }} className="text-[11px] font-semibold mt-1.5">
              {isSnoozed ? 'Restore' : 'Snooze'}
            </Text>
          </View>

          {/* Approve / Execute */}
          <View className="items-center">
            <SpringPressable
              onPress={triggerSwipeRight}
              hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel="Approve draft"
              style={{
                backgroundColor: c.settledTint,
                borderColor: c.settled,
                width: 56,
                height: 56,
                borderRadius: 28,
                ...shadows.sm,
              }}
              className="items-center justify-center border"
            >
              <Check size={24} color={c.settled} strokeWidth={2.4} />
            </SpringPressable>
            <Text style={{ color: c.textSecondary }} className="text-[11px] font-semibold mt-1.5">
              Approve
            </Text>
          </View>
        </View>
      </View>
    </View>
  );
}
