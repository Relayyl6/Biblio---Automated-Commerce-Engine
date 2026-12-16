import React from 'react';
import { View, Text, Pressable } from 'react-native';
import { Check } from 'lucide-react-native';
import { useColorScheme } from 'nativewind';
import { colors, radius, shadows } from '../../theme';
import { safeHaptics } from '../utils/sanitizers';

interface ChoiceRowProps {
  title: string;
  subtitle?: string;
  selected: boolean;
  onPress: () => void;
  badge?: string;
  icon?: React.ReactNode;
}

/**
 * Figma Inputs · ChoiceRow
 * Clean bordered card option with radio/check indicator for calm, tap-friendly choices.
 */
export function ChoiceRow({ title, subtitle, selected, onPress, badge, icon }: ChoiceRowProps) {
  const { colorScheme } = useColorScheme();
  const c = colorScheme === 'dark' ? colors.dark : colors.light;

  return (
    <Pressable
      onPress={() => {
        safeHaptics.impact();
        onPress();
      }}
      accessibilityRole="radio"
      accessibilityState={{ selected }}
      style={{
        backgroundColor: selected ? c.accentSoft : c.surface,
        borderColor: selected ? c.accent : c.border,
        borderWidth: selected ? 1.5 : 1,
        borderRadius: radius.md,
        ...shadows.sm,
      }}
      className="p-4 flex-row items-center active:opacity-85 mb-2.5"
    >
      {icon && (
        <View
          style={{
            backgroundColor: selected ? c.accent : c.surfaceAlt,
            borderRadius: radius.sm,
          }}
          className="w-10 h-10 items-center justify-center mr-3"
        >
          {icon}
        </View>
      )}
      <View className="flex-1 pr-3">
        <View className="flex-row items-center flex-wrap" style={{ gap: 6 }}>
          <Text
            style={{ color: c.textPrimary }}
            className="text-sm font-bold"
          >
            {title}
          </Text>
          {badge && (
            <View
              style={{ backgroundColor: selected ? c.accent : c.surfaceAlt }}
              className="px-2 py-0.5 rounded-full"
            >
              <Text
                style={{ color: selected ? '#FFFFFF' : c.textSecondary }}
                className="text-[10px] font-bold"
              >
                {badge}
              </Text>
            </View>
          )}
        </View>
        {subtitle && (
          <Text style={{ color: c.textSecondary }} className="text-xs mt-0.5 leading-relaxed">
            {subtitle}
          </Text>
        )}
      </View>

      <View
        style={{
          width: 22,
          height: 22,
          borderRadius: 11,
          borderWidth: 1.5,
          borderColor: selected ? c.accent : c.border,
          backgroundColor: selected ? c.accent : 'transparent',
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        {selected && <Check size={13} color="#FFFFFF" strokeWidth={3} />}
      </View>
    </Pressable>
  );
}
