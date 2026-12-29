import React from 'react';
import { View, Text, Switch, Pressable, TextInput, type KeyboardTypeOptions } from 'react-native';
import { useColorScheme } from 'nativewind';
import { ChevronRight, LucideIcon } from 'lucide-react-native';
import Animated, { FadeInDown } from 'react-native-reanimated';
import { colors, radius, typography } from '../../theme';

function useThemeColors() {
  const { colorScheme } = useColorScheme();
  return colorScheme === 'dark' ? colors.dark : colors.light;
}

/**
 * Section
 * Follows DESIGN.md Section 3.2, 3.4 & 9:
 * Groups rows under a clean elevated card with radius-md (16px) or radius-lg (24px)
 */
export function Section({
  title,
  icon: Icon,
  children,
  delay = 0,
}: {
  title: string;
  icon?: LucideIcon;
  children: React.ReactNode;
  delay?: number;
}) {
  const c = useThemeColors();
  return (
    <Animated.View entering={FadeInDown.delay(delay).springify()} className="mb-6">
      <View className="flex-row items-center mb-3 px-4">
        {Icon && <Icon size={18} color={c.textTertiary} style={{ marginRight: 8 }} />}
        <Text style={{ color: c.textTertiary }} className="font-bold text-xs uppercase tracking-wider">
          {title}
        </Text>
      </View>
      <View
        style={{
          backgroundColor: c.surface,
          borderColor: c.border,
          borderRadius: radius.lg,
        }}
        className="mx-4 px-4 border"
      >
        {children}
      </View>
    </Animated.View>
  );
}

export function ToggleRow({
  title,
  subtitle,
  value,
  onValueChange,
  isLast = false,
}: {
  title: string;
  subtitle: string;
  value: boolean;
  onValueChange: (v: boolean) => void;
  isLast?: boolean;
}) {
  const c = useThemeColors();
  return (
    <View
      style={{ borderBottomWidth: isLast ? 0 : 1, borderBottomColor: c.border }}
      className="py-4 flex-row justify-between items-center"
    >
      <View className="flex-1 pr-4">
        <Text style={{ color: c.textPrimary }} className="font-semibold text-base mb-1">
          {title}
        </Text>
        <Text style={{ color: c.textSecondary }} className="text-[13px] leading-relaxed">
          {subtitle}
        </Text>
      </View>
      <Switch
        value={value}
        onValueChange={onValueChange}
        trackColor={{ false: c.border, true: c.accent }}
        thumbColor={c.surface}
      />
    </View>
  );
}

/**
 * InputRow
 * Follows DESIGN.md Section 9.5:
 * Height 52px, radius-sm (10px), wellBg fill, 1px border.
 */
export function InputRow({
  title,
  subtitle,
  value,
  onChangeText,
  placeholder,
  prefix = '',
  keyboardType = 'numeric',
  autoCapitalize = 'none',
  autoCorrect = false,
  isLast = false,
}: {
  title: string;
  subtitle: string;
  value: string;
  onChangeText: (t: string) => void;
  placeholder?: string;
  prefix?: string;
  keyboardType?: KeyboardTypeOptions;
  autoCapitalize?: 'none' | 'sentences' | 'words' | 'characters';
  autoCorrect?: boolean;
  isLast?: boolean;
}) {
  const c = useThemeColors();
  return (
    <View style={{ borderBottomWidth: isLast ? 0 : 1, borderBottomColor: c.border }} className="py-4">
      <View className="mb-2.5">
        <Text style={{ color: c.textPrimary }} className="font-semibold text-base mb-1">
          {title}
        </Text>
        <Text style={{ color: c.textSecondary }} className="text-[13px] leading-relaxed">
          {subtitle}
        </Text>
      </View>
      <View
        style={{
          backgroundColor: c.wellBg,
          borderColor: c.border,
          borderRadius: radius.sm,
          height: 52,
        }}
        className="flex-row items-center border px-4"
      >
        {!!prefix && (
          <Text style={{ color: c.textTertiary }} className="mr-2 font-bold text-base">
            {prefix}
          </Text>
        )}
        <TextInput
          style={{
            color: c.textPrimary,
            ...typography.tabularNums,
          }}
          className="flex-1 font-semibold text-base"
          value={value}
          onChangeText={onChangeText}
          placeholder={placeholder}
          placeholderTextColor={c.textTertiary}
          keyboardType={keyboardType}
          autoCapitalize={autoCapitalize}
          autoCorrect={autoCorrect}
        />
      </View>
    </View>
  );
}

export function NavigationRow({
  title,
  subtitle,
  icon: Icon,
  onPress,
  isLast = false,
}: {
  title: string;
  subtitle: string;
  icon: LucideIcon;
  onPress: () => void;
  isLast?: boolean;
}) {
  const c = useThemeColors();
  return (
    <Pressable
      onPress={onPress}
      style={{ borderBottomWidth: isLast ? 0 : 1, borderBottomColor: c.border }}
      className="py-4 flex-row justify-between items-center active:opacity-70"
    >
      <View style={{ backgroundColor: c.accentSoft }} className="w-10 h-10 rounded-full items-center justify-center mr-3">
        <Icon size={20} color={c.accent} />
      </View>
      <View className="flex-1 pr-4">
        <Text style={{ color: c.textPrimary }} className="font-semibold text-base mb-0.5">
          {title}
        </Text>
        <Text style={{ color: c.textSecondary }} className="text-[13px] leading-relaxed">
          {subtitle}
        </Text>
      </View>
      <ChevronRight size={20} color={c.textTertiary} />
    </Pressable>
  );
}

export function BentoSectionHeader({
  title,
  icon: Icon,
  delay = 0,
}: {
  title: string;
  icon?: LucideIcon;
  delay?: number;
}) {
  const c = useThemeColors();
  return (
    <Animated.View entering={FadeInDown.delay(delay).springify()} className="flex-row items-center mb-2.5 mt-4 px-1">
      {Icon && <Icon size={15} color={c.textTertiary} style={{ marginRight: 6 }} />}
      <Text style={{ color: c.textTertiary }} className="font-bold text-[11px] uppercase tracking-wider">
        {title}
      </Text>
    </Animated.View>
  );
}

export function BentoCard({
  children,
  accentTint = false,
  dangerTint = false,
  flex = 1,
  style,
}: {
  children: React.ReactNode;
  accentTint?: boolean;
  dangerTint?: boolean;
  flex?: number;
  style?: any;
}) {
  const c = useThemeColors();
  return (
    <View
      style={[
        {
          flex,
          minWidth: 0,
          backgroundColor: accentTint ? c.accentSoft : c.surface,
          borderColor: dangerTint ? `${c.danger}44` : accentTint ? `${c.accent}55` : c.border,
          borderRadius: radius.lg,
        },
        style,
      ]}
      className="p-4 border justify-between"
    >
      {children}
    </View>
  );
}

export function BentoNavTile({
  title,
  subtitle,
  icon: Icon,
  onPress,
  badge,
  accentTint = false,
  dangerTint = false,
  flex = 1,
}: {
  title: string;
  subtitle: string;
  icon: LucideIcon;
  onPress: () => void;
  badge?: string;
  accentTint?: boolean;
  dangerTint?: boolean;
  flex?: number;
}) {
  const c = useThemeColors();
  const iconTint = dangerTint ? c.danger : c.accent;
  const badgeBg = dangerTint ? `${c.danger}18` : c.accentSoft;
  return (
    <Pressable
      onPress={onPress}
      style={{
        flex,
        minWidth: 0,
        minHeight: 126,
        backgroundColor: accentTint ? c.accentSoft : c.surface,
        borderColor: dangerTint ? `${c.danger}44` : accentTint ? `${c.accent}55` : c.border,
        borderRadius: radius.lg,
      }}
      className="p-4 border justify-between active:opacity-80"
    >
      <View className="flex-row items-center justify-between mb-3">
        <View style={{ backgroundColor: badgeBg }} className="w-9 h-9 rounded-2xl items-center justify-center">
          <Icon size={18} color={iconTint} />
        </View>
        {badge ? (
          <View style={{ backgroundColor: c.surfaceAlt }} className="px-2 py-0.5 rounded-full">
            <Text style={{ color: iconTint }} className="text-[10px] font-bold uppercase" numberOfLines={1}>
              {badge}
            </Text>
          </View>
        ) : (
          <ChevronRight size={16} color={c.textTertiary} />
        )}
      </View>
      <View>
        <Text
          style={{ color: dangerTint ? c.danger : c.textPrimary }}
          className="font-bold text-sm mb-1"
          numberOfLines={2}
        >
          {title}
        </Text>
        <Text style={{ color: c.textSecondary }} className="text-xs leading-snug" numberOfLines={3}>
          {subtitle}
        </Text>
      </View>
    </Pressable>
  );
}

export function BentoToggleTile({
  title,
  subtitle,
  icon: Icon,
  value,
  onValueChange,
  flex = 1,
}: {
  title: string;
  subtitle: string;
  icon: LucideIcon;
  value: boolean;
  onValueChange: (v: boolean) => void;
  flex?: number;
}) {
  const c = useThemeColors();
  return (
    <View
      style={{
        flex,
        minWidth: 0,
        minHeight: 126,
        backgroundColor: value ? `${c.accentSoft}` : c.surface,
        borderColor: value ? `${c.accent}55` : c.border,
        borderRadius: radius.lg,
      }}
      className="p-4 border justify-between"
    >
      <View className="flex-row items-center justify-between mb-3">
        <View
          style={{ backgroundColor: value ? `${c.accent}26` : c.surfaceAlt }}
          className="w-9 h-9 rounded-2xl items-center justify-center"
        >
          <Icon size={18} color={value ? c.accent : c.textTertiary} />
        </View>
        <Switch
          value={value}
          onValueChange={onValueChange}
          trackColor={{ false: c.border, true: c.accent }}
          thumbColor={c.surface}
        />
      </View>
      <View>
        <Text style={{ color: c.textPrimary }} className="font-bold text-sm mb-1" numberOfLines={2}>
          {title}
        </Text>
        <Text style={{ color: c.textSecondary }} className="text-xs leading-snug" numberOfLines={3}>
          {subtitle}
        </Text>
      </View>
    </View>
  );
}

/** Compact horizontal rectangle Bento tile — great stacked beside a tall vertical hero card. */
export function BentoCompactRow({
  title,
  subtitle,
  icon: Icon,
  onPress,
  toggleValue,
  onToggleChange,
  accentTint = false,
  flex,
}: {
  title: string;
  subtitle?: string;
  icon: LucideIcon;
  onPress?: () => void;
  toggleValue?: boolean;
  onToggleChange?: (v: boolean) => void;
  accentTint?: boolean;
  flex?: number;
}) {
  const c = useThemeColors();
  const isSwitch = typeof toggleValue === 'boolean' && typeof onToggleChange === 'function';
  const active = accentTint || Boolean(toggleValue);
  const content = (
    <>
      <View
        style={{ backgroundColor: active ? `${c.accent}24` : c.surfaceAlt }}
        className="w-8 h-8 rounded-xl items-center justify-center mr-2.5"
      >
        <Icon size={16} color={active ? c.accent : c.textTertiary} />
      </View>
      <View className="flex-1 min-w-0 pr-2">
        <Text style={{ color: c.textPrimary }} className="font-bold text-xs" numberOfLines={1}>
          {title}
        </Text>
        {subtitle ? (
          <Text style={{ color: c.textSecondary }} className="text-[11px] leading-tight mt-0.5" numberOfLines={2}>
            {subtitle}
          </Text>
        ) : null}
      </View>
      {isSwitch ? (
        <Switch
          value={toggleValue}
          onValueChange={onToggleChange}
          trackColor={{ false: c.border, true: c.accent }}
          thumbColor={c.surface}
        />
      ) : (
        <ChevronRight size={15} color={c.textTertiary} />
      )}
    </>
  );

  const boxStyle = {
    ...(flex !== undefined ? { flex } : {}),
    minWidth: 0,
    backgroundColor: active ? c.accentSoft : c.surface,
    borderColor: active ? `${c.accent}55` : c.border,
    borderRadius: radius.md,
  };

  if (isSwitch) {
    return (
      <View style={boxStyle} className="px-3 py-3 border flex-row items-center">
        {content}
      </View>
    );
  }
  return (
    <Pressable onPress={onPress} style={boxStyle} className="px-3 py-3 border flex-row items-center active:opacity-80">
      {content}
    </Pressable>
  );
}

/** Compact mini square Bento tile — icon over crisp label, ideal for 3-up horizontal strips. */
export function BentoMiniSquare({
  title,
  subtitle,
  icon: Icon,
  onPress,
}: {
  title: string;
  subtitle?: string;
  icon: LucideIcon;
  onPress: () => void;
}) {
  const c = useThemeColors();
  return (
    <Pressable
      onPress={onPress}
      style={{
        flex: 1,
        minWidth: 0,
        backgroundColor: c.surface,
        borderColor: c.border,
        borderRadius: radius.md,
      }}
      className="py-3.5 px-2 border items-center justify-center active:opacity-80"
    >
      <View style={{ backgroundColor: c.accentSoft }} className="w-9 h-9 rounded-2xl items-center justify-center mb-2">
        <Icon size={17} color={c.accent} />
      </View>
      <Text style={{ color: c.textPrimary }} className="font-bold text-[11px] text-center" numberOfLines={1}>
        {title}
      </Text>
      {subtitle ? (
        <Text style={{ color: c.textTertiary }} className="text-[10px] text-center mt-0.5" numberOfLines={1}>
          {subtitle}
        </Text>
      ) : null}
    </Pressable>
  );
}
