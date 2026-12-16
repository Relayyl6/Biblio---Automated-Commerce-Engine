import React from 'react';
import { View, Text, Pressable } from 'react-native';
import { useColorScheme } from 'nativewind';
import Animated, { FadeInUp } from 'react-native-reanimated';
import { LucideIcon } from 'lucide-react-native';
import { colors } from '../../theme';
import { BeanMascot, BeanState } from './BeanMascot';

type Props = {
  icon?: LucideIcon;
  beanState?: BeanState;
  title: string;
  subtitle?: string;
  actionLabel?: string;
  onAction?: () => void;
};

/**
 * Reusable zero-state backed by the live 12-state Biblo sprite.
 */
export function EmptyState({
  beanState = 'emptyBag',
  title,
  subtitle,
  actionLabel,
  onAction,
}: Props) {
  const { colorScheme } = useColorScheme();
  const c = colorScheme === 'dark' ? colors.dark : colors.light;

  return (
    <Animated.View
      entering={FadeInUp.duration(300)}
      className="flex-1 items-center justify-center px-10 py-8"
    >
      <View className="mb-3 items-center justify-center">
        <BeanMascot state={beanState} size="medium" />
      </View>
      <Text style={{ color: c.textPrimary }} className="text-xl font-bold mb-2 text-center">
        {title}
      </Text>
      {subtitle && (
        <Text style={{ color: c.textSecondary }} className="text-sm text-center leading-relaxed mb-6">
          {subtitle}
        </Text>
      )}
      {actionLabel && onAction && (
        <Pressable
          onPress={onAction}
          style={{ backgroundColor: c.accent }}
          className="px-6 rounded-full active:opacity-80 min-h-[48px] items-center justify-center"
        >
          <Text className="text-white font-bold text-sm">
            {actionLabel}
          </Text>
        </Pressable>
      )}
    </Animated.View>
  );
}
