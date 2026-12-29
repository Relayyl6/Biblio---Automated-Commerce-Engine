import React, { useEffect } from 'react';
import { View, Text, StyleSheet } from 'react-native';
import Animated, {
  useSharedValue,
  useAnimatedStyle,
  withTiming,
  withSpring,
  useReducedMotion,
  Easing,
  runOnJS,
} from 'react-native-reanimated';
import { useColorScheme } from 'nativewind';
import { colors } from '../../theme';
import { BeanMascot } from './BeanMascot';

interface AnimatedSplashScreenProps {
  onAnimationFinish?: () => void;
  isReady?: boolean;
}

export function AnimatedSplashScreen({ onAnimationFinish, isReady = false }: AnimatedSplashScreenProps) {
  const { colorScheme } = useColorScheme();
  const isDark = colorScheme === 'dark';
  const c = isDark ? colors.dark : colors.light;
  const reducedMotion = useReducedMotion();

  const logoScale = useSharedValue(reducedMotion ? 1 : 0.88);
  const logoOpacity = useSharedValue(reducedMotion ? 1 : 0);
  const textOpacity = useSharedValue(reducedMotion ? 1 : 0);
  const textTranslateY = useSharedValue(reducedMotion ? 0 : 12);
  const footerOpacity = useSharedValue(reducedMotion ? 1 : 0);
  const containerOpacity = useSharedValue(1);

  useEffect(() => {
    if (reducedMotion) return;
    logoOpacity.value = withTiming(1, { duration: 300, easing: Easing.out(Easing.cubic) });
    logoScale.value = withSpring(1, { damping: 14, stiffness: 160 });
    textOpacity.value = withTiming(1, { duration: 350 });
    textTranslateY.value = withTiming(0, { duration: 350, easing: Easing.out(Easing.cubic) });
    footerOpacity.value = withTiming(1, { duration: 450 });
  }, [reducedMotion]);

  useEffect(() => {
    if (isReady) {
      const timer = setTimeout(() => {
        containerOpacity.value = withTiming(
          0,
          { duration: reducedMotion ? 120 : 300, easing: Easing.inOut(Easing.ease) },
          (finished) => {
            if (finished && onAnimationFinish) {
              runOnJS(onAnimationFinish)();
            }
          }
        );
      }, reducedMotion ? 200 : 750);

      return () => clearTimeout(timer);
    }
  }, [isReady, reducedMotion]);

  const animatedLogoStyle = useAnimatedStyle(() => ({
    opacity: logoOpacity.value,
    transform: [{ scale: logoScale.value }],
  }));

  const animatedTextStyle = useAnimatedStyle(() => ({
    opacity: textOpacity.value,
    transform: [{ translateY: textTranslateY.value }],
  }));

  const animatedFooterStyle = useAnimatedStyle(() => ({
    opacity: footerOpacity.value,
  }));

  const animatedContainerStyle = useAnimatedStyle(() => ({
    opacity: containerOpacity.value,
  }));

  return (
    <Animated.View
      style={[
        StyleSheet.absoluteFill,
        { backgroundColor: c.bg, zIndex: 99999 },
        animatedContainerStyle,
      ]}
      className="items-center justify-between py-16"
    >
      <View className="h-6" />

      {/* Centered Biblo Sprite Presentation (transparent bg, no glow per Figma spec) */}
      <View className="items-center justify-center px-8">
        <Animated.View style={[animatedLogoStyle]} className="items-center justify-center mb-3">
          <BeanMascot state={isReady ? 'allHandled' : 'hello'} size="large" />
        </Animated.View>

        <Animated.View style={[animatedTextStyle]} className="items-center">
          <View className="flex-row items-center">
            <Text style={{ color: c.textPrimary }} className="text-3xl font-black tracking-tight">
              Biblo
            </Text>
            <View
              style={{ backgroundColor: c.accent }}
              className="w-2.5 h-2.5 rounded-full ml-2"
            />
          </View>

          <Text
            style={{ color: c.textSecondary }}
            className="text-sm font-semibold text-center mt-2"
          >
            Your 24/7 WhatsApp shop assistant.
          </Text>
        </Animated.View>
      </View>

      {/* Footer Status */}
      <Animated.View style={[animatedFooterStyle]} className="items-center">
        <View className="flex-row items-center mb-1.5">
          <View style={{ backgroundColor: c.accent }} className="w-2 h-2 rounded-full mr-2" />
          <Text
            style={{ color: c.textTertiary }}
            className="text-[11px] font-bold tracking-widest uppercase"
          >
            {isReady ? 'Ready for business' : 'Opening your shop'}
          </Text>
        </View>
        <Text style={{ color: c.textTertiary }} className="text-[11px] font-medium opacity-75">
          Replies, receipts &amp; bank alerts in one place
        </Text>
      </Animated.View>
    </Animated.View>
  );
}
