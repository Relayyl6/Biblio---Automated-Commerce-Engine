import React, { useEffect } from 'react';
import { View, Text } from 'react-native';
import Svg, { Polygon } from 'react-native-svg';
import Animated, {
  useSharedValue,
  useAnimatedStyle,
  withTiming,
  Easing,
  FadeInDown,
} from 'react-native-reanimated';
import { Check, Loader2 } from 'lucide-react-native';
import { useColorScheme } from 'nativewind';
import { colors, motion, radius, shadows, typography } from '../../theme';

export type StampType = 'PAID' | 'HANDLED' | 'HELD' | 'AGREED';

export interface ReceiptLineItem {
  label: string;
  amount: string | number;
  isCurrency?: boolean;
}

interface MarketReceiptProps {
  header: string;
  meta?: string;
  lines: ReceiptLineItem[];
  totalLabel: string;
  totalAmount: string | number;
  stamp?: StampType;
  animate?: boolean;
}

/**
 * Figma Signature · InkStamp
 * Rotated -8deg rubber trader stamp. Appears only after a decision or settled record.
 */
export function InkStamp({ stamp }: { stamp: StampType }) {
  const { colorScheme } = useColorScheme();
  const c = colorScheme === 'dark' ? colors.dark : colors.light;

  const scale = useSharedValue(1.35);
  const opacity = useSharedValue(0);

  useEffect(() => {
    scale.value = withTiming(1, { duration: 180, easing: Easing.out(Easing.cubic) });
    opacity.value = withTiming(1, { duration: 160 });
  }, [stamp]);

  const animStyle = useAnimatedStyle(() => ({
    transform: [{ rotate: '-8deg' }, { scale: scale.value }],
    opacity: opacity.value,
  }));

  const toneMap: Record<StampType, string> = {
    PAID: c.settled,
    AGREED: c.settled,
    HANDLED: c.accent,
    HELD: c.review,
  };
  const stroke = toneMap[stamp] || c.accent;

  return (
    <Animated.View
      style={[
        animStyle,
        {
          borderWidth: 2,
          borderColor: stroke,
          borderRadius: 10,
          padding: 2,
          backgroundColor: colorScheme === 'dark' ? 'rgba(21,23,28,0.85)' : 'rgba(255,255,255,0.9)',
        },
      ]}
    >
      <View
        style={{
          borderWidth: 1.5,
          borderColor: stroke,
          borderRadius: 7,
          paddingHorizontal: 10,
          paddingVertical: 4,
        }}
      >
        <Text
          style={{ color: stroke, letterSpacing: 1.4, ...typography.mono }}
          className="text-xs font-black uppercase"
        >
          {stamp}
        </Text>
      </View>
    </Animated.View>
  );
}

/**
 * Figma Signature · MarketReceipt
 * Printed market receipt card with DM Mono aligned columns, bold total, optional InkStamp,
 * and torn zig-zag paper edge at bottom.
 */
export function MarketReceipt({
  header,
  meta,
  lines,
  totalLabel,
  totalAmount,
  stamp,
  animate = true,
}: MarketReceiptProps) {
  const { colorScheme } = useColorScheme();
  const c = colorScheme === 'dark' ? colors.dark : colors.light;

  const formattedTotal =
    typeof totalAmount === 'number'
      ? `₦${Number(totalAmount).toLocaleString()}`
      : totalAmount;

  // Build clean 24-tooth zig-zag path across 360 viewBox width
  const teeth = 24;
  const step = 360 / teeth;
  const points: string[] = ['0,0'];
  for (let i = 0; i < teeth; i++) {
    const midX = i * step + step / 2;
    const endX = (i + 1) * step;
    points.push(`${midX},9`);
    points.push(`${endX},0`);
  }

  return (
    <Animated.View
      entering={animate ? FadeInDown.duration(motion.countUp).easing(Easing.out(Easing.cubic)) : undefined}
      style={{
        ...shadows.md,
      }}
      className="w-full"
    >
      <View
        style={{
          backgroundColor: c.surface,
          borderColor: c.border,
          borderTopLeftRadius: radius.md,
          borderTopRightRadius: radius.md,
          borderTopWidth: 1,
          borderLeftWidth: 1,
          borderRightWidth: 1,
        }}
        className="px-5 pt-5 pb-4"
      >
        {/* Header Row + Stamp */}
        <View className="flex-row items-start justify-between mb-3">
          <View className="flex-1 pr-2">
            <Text
              style={{ color: c.textSecondary, ...typography.mono }}
              className="text-[11px] font-bold uppercase tracking-wider"
            >
              {header}
            </Text>
            {meta && (
              <Text
                style={{ color: c.textTertiary, ...typography.mono }}
                className="text-xs mt-1"
              >
                {meta}
              </Text>
            )}
          </View>
          {stamp && <InkStamp stamp={stamp} />}
        </View>

        {/* Monospace Receipt Lines */}
        <View style={{ gap: 7 }} className="mb-3.5">
          {lines.map((line, idx) => {
            const valText =
              line.isCurrency && typeof line.amount === 'number'
                ? `₦${Number(line.amount).toLocaleString()}`
                : typeof line.amount === 'number'
                ? Number(line.amount).toLocaleString()
                : line.amount;
            return (
              <View key={idx} className="flex-row items-center justify-between">
                <Text
                  style={{ color: c.textPrimary, ...typography.mono }}
                  className="text-xs flex-1 pr-3"
                  numberOfLines={1}
                >
                  {line.label}
                </Text>
                <Text
                  style={{ color: c.textPrimary, ...typography.mono }}
                  className="text-xs font-semibold"
                >
                  {valText}
                </Text>
              </View>
            );
          })}
        </View>

        {/* Perforated Dashed Divider */}
        <View
          style={{
            borderBottomWidth: 1,
            borderStyle: 'dashed',
            borderColor: c.border,
          }}
          className="my-2.5"
        />

        {/* Bold Total */}
        <View className="flex-row items-center justify-between pt-1">
          <Text style={{ color: c.textPrimary }} className="text-sm font-bold">
            {totalLabel}
          </Text>
          <Text
            style={{ color: c.textPrimary, ...typography.tabularNums }}
            className="text-2xl font-black tracking-tight"
          >
            {formattedTotal}
          </Text>
        </View>
      </View>

      {/* Torn Zig-Zag Bottom Edge */}
      <View style={{ width: '100%', height: 10, overflow: 'hidden' }}>
        <Svg width="100%" height={10} viewBox="0 0 360 10" preserveAspectRatio="none">
          <Polygon points={points.join(' ')} fill={c.surface} />
        </Svg>
      </View>
    </Animated.View>
  );
}

/**
 * Figma Motion · BibloWorkingStrip / BibloWorkLog
 * "Show the work: labor illusion" — real steps, past tense when done, "..." when running, max 4 steps.
 */
export function BibloWorkingStrip({
  steps,
}: {
  steps: Array<{ label: string; status: 'done' | 'running' }>;
}) {
  const { colorScheme } = useColorScheme();
  const c = colorScheme === 'dark' ? colors.dark : colors.light;

  const visibleSteps = steps.slice(-8);
  if (visibleSteps.length === 0) return null;

  return (
    <View
      style={{
        backgroundColor: c.accentSoft,
        borderColor: c.border,
        borderRadius: radius.md,
      }}
      className="px-4 py-3 border mb-2"
    >
      <Text
        style={{ color: c.textTertiary }}
        className="text-[10px] font-bold uppercase tracking-wider mb-2"
      >
        Biblo is working
      </Text>
      <View style={{ gap: 6 }}>
        {visibleSteps.map((st, idx) => (
          <View key={idx} className="flex-row items-center">
            <View
              style={{
                backgroundColor: st.status === 'done' ? c.settled : c.accent,
              }}
              className="w-4 h-4 rounded-full items-center justify-center mr-2.5"
            >
              {st.status === 'done' ? (
                <Check size={10} color="#FFFFFF" strokeWidth={3} />
              ) : (
                <Loader2 size={10} color="#FFFFFF" />
              )}
            </View>
            <Text
              style={{
                color: st.status === 'done' ? c.textSecondary : c.textPrimary,
                fontWeight: st.status === 'done' ? '500' : '700',
                opacity: st.status === 'done' ? 0.72 : 1,
              }}
              className="text-xs flex-1"
            >
              {st.label}
            </Text>
          </View>
        ))}
      </View>
    </View>
  );
}
