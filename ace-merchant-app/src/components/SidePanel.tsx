import React, { useEffect } from 'react';
import {
  View,
  Text,
  Pressable,
  StatusBar,
  StyleSheet,
  BackHandler,
  Modal,
  ScrollView,
} from 'react-native';
import { ArrowLeft } from 'lucide-react-native';
import { useColorScheme } from 'nativewind';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Animated, { FadeIn, FadeOut } from 'react-native-reanimated';
import { colors } from '../../theme';
import { useKeyboardBottomInset } from '../hooks/useKeyboardBottomInset';

type Props = {
  visible: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  children: React.ReactNode;
  widthFraction?: number;
};

/**
 * Full-page configuration screen modal for secondary forms & controls (CRM, Suppliers, etc.).
 * Renders edge-to-edge (100% width & height) with a standard Back header.
 */
export function SidePanel({
  visible,
  onClose,
  title,
  subtitle,
  children,
}: Props) {
  const { colorScheme } = useColorScheme();
  const c = colorScheme === 'dark' ? colors.dark : colors.light;
  const insets = useSafeAreaInsets();
  const { containerRef, onContainerLayout, bottomPadding: kbBottomPadding } = useKeyboardBottomInset({
    closedMinPadding: Math.max(insets.bottom, 24) + 28,
    openPadding: 24,
  });

  useEffect(() => {
    if (!visible) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      onClose();
      return true;
    });
    return () => sub.remove();
  }, [visible, onClose]);

  if (!visible) return null;

  const topInset = Math.max(insets.top, StatusBar.currentHeight || 0);

  return (
    <Modal
      visible={visible}
      transparent={false}
      statusBarTranslucent
      animationType="slide"
      onRequestClose={onClose}
    >
      <Animated.View
        ref={containerRef as any}
        onLayout={onContainerLayout}
        entering={FadeIn.duration(180)}
        exiting={FadeOut.duration(140)}
        style={[
          StyleSheet.absoluteFill,
          {
            backgroundColor: c.bg,
            paddingTop: topInset + 8,
            width: '100%',
            height: '100%',
          },
        ]}
      >
        {/* Full-Page TopBar Header */}
        <View
          style={{ backgroundColor: c.surface, borderBottomColor: c.border, borderBottomWidth: 1 }}
          className="px-4 pb-3 flex-row items-center"
        >
          <Pressable
            onPress={onClose}
            hitSlop={10}
            className="w-11 h-11 rounded-full items-center justify-center mr-2 active:opacity-70"
            accessibilityLabel="Back"
          >
            <ArrowLeft size={22} color={c.textPrimary} />
          </Pressable>
          <View className="flex-1">
            <Text style={{ color: c.textPrimary }} className="text-xl font-bold tracking-tight" numberOfLines={1}>
              {title}
            </Text>
            {subtitle && (
              <Text style={{ color: c.textSecondary }} className="text-xs mt-0.5" numberOfLines={2}>
                {subtitle}
              </Text>
            )}
          </View>
        </View>

        {/* Scrollable Full-Page Content */}
        <ScrollView
          className="flex-1 px-5 pt-5"
          contentContainerStyle={{ paddingBottom: Math.max(kbBottomPadding, Math.max(insets.bottom, 24) + 28) }}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          {children}
        </ScrollView>
      </Animated.View>
    </Modal>
  );
}
