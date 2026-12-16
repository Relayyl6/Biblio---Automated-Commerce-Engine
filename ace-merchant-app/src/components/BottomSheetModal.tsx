import React from 'react';
import { View, Text, Modal, Pressable } from 'react-native';
import { X } from 'lucide-react-native';
import { useColorScheme } from 'nativewind';
import { colors, radius, shadows, typography } from '../../theme';
import { InlineLoadingDots } from './PulsingSkeleton';
import { safeHaptics } from '../utils/sanitizers';

interface BottomSheetModalProps {
  visible: boolean;
  onClose: () => void;
  title: string;
  amountLabel?: string;
  description?: string;
  primaryLabel: string;
  onPrimary: () => void | Promise<void>;
  secondaryLabel?: string;
  onSecondary?: () => void;
  isLoading?: boolean;
  destructive?: boolean;
  children?: React.ReactNode;
}

/**
 * Figma Feedback & Patterns · BottomSheet (Decide -> Confirm -> Record)
 * Calm money-moment approval sheet: no mascot, no grain, no decorative motion.
 * Repeats exact Naira amount in title and CTA button.
 */
export function BottomSheetModal({
  visible,
  onClose,
  title,
  amountLabel,
  description,
  primaryLabel,
  onPrimary,
  secondaryLabel,
  onSecondary,
  isLoading = false,
  destructive = false,
  children,
}: BottomSheetModalProps) {
  const { colorScheme } = useColorScheme();
  const c = colorScheme === 'dark' ? colors.dark : colors.light;

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <Pressable onPress={onClose} className="flex-1 bg-black/55 justify-end">
        <Pressable
          onPress={(e) => e.stopPropagation()}
          style={{
            backgroundColor: c.surface,
            borderColor: c.border,
            borderTopLeftRadius: radius.lg,
            borderTopRightRadius: radius.lg,
            ...shadows.lg,
          }}
          className="p-6 border-t"
        >
          <View className="flex-row items-start justify-between mb-3">
            <View className="flex-1 pr-3">
              <Text style={{ color: c.textPrimary }} className="text-lg font-extrabold tracking-tight">
                {title}
              </Text>
              {amountLabel && (
                <Text
                  style={{ color: c.textPrimary, ...typography.tabularNums }}
                  className="text-3xl font-black tracking-tight mt-2"
                >
                  {amountLabel}
                </Text>
              )}
            </View>
            <Pressable
              onPress={onClose}
              style={{ backgroundColor: c.surfaceAlt }}
              className="w-11 h-11 rounded-full items-center justify-center active:opacity-70"
              hitSlop={8}
              accessibilityLabel="Close"
            >
              <X size={18} color={c.textPrimary} />
            </Pressable>
          </View>

          {description && (
            <Text style={{ color: c.textSecondary }} className="text-sm leading-relaxed mb-4">
              {description}
            </Text>
          )}

          {children}

          <View className="mt-2" style={{ gap: 10 }}>
            <Pressable
              onPress={() => {
                safeHaptics.impact();
                onPrimary();
              }}
              disabled={isLoading}
              style={{
                backgroundColor: destructive ? c.alert : c.accent,
                borderRadius: radius.pill,
                height: 52,
              }}
              className="items-center justify-center active:opacity-85"
            >
              {isLoading ? (
                <InlineLoadingDots color="#FFFFFF" />
              ) : (
                <Text style={{ color: '#FFFFFF' }} className="text-base font-bold">
                  {primaryLabel}
                </Text>
              )}
            </Pressable>

            {secondaryLabel && (
              <Pressable
                onPress={() => {
                  safeHaptics.impact();
                  if (onSecondary) onSecondary();
                  else onClose();
                }}
                style={{
                  backgroundColor: c.surface,
                  borderColor: c.border,
                  borderRadius: radius.pill,
                  height: 52,
                }}
                className="border items-center justify-center active:opacity-75"
              >
                <Text style={{ color: c.textPrimary }} className="text-base font-bold">
                  {secondaryLabel}
                </Text>
              </Pressable>
            )}
          </View>
        </Pressable>
      </Pressable>
    </Modal>
  );
}
