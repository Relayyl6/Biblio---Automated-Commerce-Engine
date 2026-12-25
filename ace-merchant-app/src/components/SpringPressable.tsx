import React from 'react';
import { Pressable, type PressableProps, type StyleProp, type ViewStyle } from 'react-native';
import Animated, {
  useSharedValue,
  useAnimatedStyle,
  withSpring,
} from 'react-native-reanimated';

const AnimatedPressable = Animated.createAnimatedComponent(Pressable);

interface SpringPressableProps extends Omit<PressableProps, 'style'> {
  scaleTo?: number;
  style?: StyleProp<ViewStyle>;
  className?: string;
  children: React.ReactNode;
}

/**
 * UI-thread tactile spring pressable powered by Reanimated 4.
 * Runs entirely off the JS thread for crisp 60-120fps press feedback.
 */
export function SpringPressable({
  scaleTo = 0.96,
  style,
  className,
  onPressIn,
  onPressOut,
  children,
  ...rest
}: SpringPressableProps) {
  const scale = useSharedValue(1);
  const animStyle = useAnimatedStyle(() => ({
    transform: [{ scale: scale.value }],
  }));

  return (
    <AnimatedPressable
      {...rest}
      className={className}
      style={[style, animStyle]}
      onPressIn={(e) => {
        scale.value = withSpring(scaleTo, { damping: 18, stiffness: 360, mass: 0.4 });
        onPressIn?.(e);
      }}
      onPressOut={(e) => {
        scale.value = withSpring(1, { damping: 16, stiffness: 300, mass: 0.45 });
        onPressOut?.(e);
      }}
    >
      {children}
    </AnimatedPressable>
  );
}
