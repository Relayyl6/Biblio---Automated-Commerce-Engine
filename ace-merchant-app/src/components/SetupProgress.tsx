import React, { useEffect } from 'react';
import { View, Text } from 'react-native';
import Animated, { useSharedValue, useAnimatedStyle, withTiming, Easing } from 'react-native-reanimated';
import { useColorScheme } from 'nativewind';
import { colors, motion } from '../../theme';

interface SetupProgressProps {
  currentStep: number; // 1-indexed
  totalSteps: number;
}

/**
 * Single continuous animated progress bar showing percentage and a growing blue streak.
 */
export function SetupProgress({ currentStep, totalSteps }: SetupProgressProps) {
  const { colorScheme } = useColorScheme();
  const c = colorScheme === 'dark' ? colors.dark : colors.light;
  const pct = Math.max(0, Math.min(100, Math.round((currentStep / Math.max(1, totalSteps)) * 100)));
  const ratio = Math.max(0, Math.min(1, currentStep / Math.max(1, totalSteps)));

  const progress = useSharedValue(ratio);

  useEffect(() => {
    progress.value = withTiming(ratio, {
      duration: motion.standard,
      easing: Easing.out(Easing.cubic),
    });
  }, [ratio]);

  const barStyle = useAnimatedStyle(() => ({
    width: `${Math.max(2, progress.value * 100)}%`,
  }));

  return (
    <View className="w-full">
      <View className="flex-row items-center justify-end mb-1.5">
        <Text style={{ color: c.accent }} className="text-[11px] font-bold">
          {pct}%
        </Text>
      </View>
      <View
        style={{
          width: '100%',
          height: 5,
          borderRadius: 999,
          backgroundColor: c.border,
          overflow: 'hidden',
        }}
      >
        <Animated.View
          style={[
            barStyle,
            {
              height: '100%',
              borderRadius: 999,
              backgroundColor: c.accent,
            },
          ]}
        />
      </View>
    </View>
  );
}
