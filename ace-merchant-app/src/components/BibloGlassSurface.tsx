import React, { useEffect, useState } from 'react';
import { AccessibilityInfo, View, type StyleProp, type ViewStyle } from 'react-native';
import { useColorScheme } from 'nativewind';
import { colors, glass, resolveBibloGlassTier, type GlassTier } from '../../theme';
import { useThemeStore } from '../store/themeStore';

let SafeBlurView: React.ComponentType<any> | null = null;
try {
  SafeBlurView = require('expo-blur').BlurView;
} catch {
  SafeBlurView = null;
}

interface BibloGlassSurfaceProps {
  children: React.ReactNode;
  style?: StyleProp<ViewStyle>;
  className?: string;
  brandTinted?: boolean;
}

/**
 * Floating-layer surface implementing Part 1B platform glass tokens:
 * - Only for floating controls (tab bars, floating CTA circles, bottom sheets, assistant bubble).
 * - Automatically downgrades across Full -> Medium -> Lite -> Off based on OS capability,
 *   the "Reduce effects" setting, and OS Reduce Transparency accessibility setting.
 */
export function BibloGlassSurface({
  children,
  style,
  className,
  brandTinted = false,
}: BibloGlassSurfaceProps) {
  const { colorScheme } = useColorScheme();
  const isDark = colorScheme === 'dark';
  const c = isDark ? colors.dark : colors.light;
  const reduceEffects = useThemeStore((s) => s.reduceEffects);
  const [reduceTransparency, setReduceTransparency] = useState(false);

  useEffect(() => {
    let mounted = true;
    AccessibilityInfo.isReduceTransparencyEnabled?.()
      .then((enabled) => {
        if (mounted) setReduceTransparency(Boolean(enabled));
      })
      .catch(() => {});
    const sub = AccessibilityInfo.addEventListener?.('reduceTransparencyChanged', (enabled) => {
      setReduceTransparency(Boolean(enabled));
    });
    return () => {
      mounted = false;
      sub?.remove?.();
    };
  }, []);

  const tier: GlassTier = resolveBibloGlassTier({
    reduceEffects,
    reduceTransparency,
  });

  const bgColor =
    tier === 'off'
      ? c.surface
      : brandTinted
      ? isDark
        ? glass.brandTintDark
        : glass.brandTintLight
      : isDark
      ? glass.tintDark
      : glass.tintLight;

  const borderColor =
    tier === 'off'
      ? c.border
      : isDark
      ? glass.edgeHighlightDark
      : glass.edgeHighlightLight;

  const useNativeBlur = Boolean(SafeBlurView) && (tier === 'full' || tier === 'medium');

  if (useNativeBlur && SafeBlurView) {
    const BlurComp = SafeBlurView;
    return (
      <View
        style={[
          {
            overflow: 'hidden',
            backgroundColor: bgColor,
            borderWidth: 1,
            borderColor,
          },
          style,
        ]}
        className={className}
      >
        <BlurComp
          intensity={tier === 'full' ? 42 : 24}
          tint={isDark ? 'dark' : 'light'}
          style={{ flex: 1 }}
        >
          {children}
        </BlurComp>
      </View>
    );
  }

  return (
    <View
      style={[
        {
          backgroundColor: bgColor,
          borderWidth: 1,
          borderColor,
        },
        style,
      ]}
      className={className}
    >
      {children}
    </View>
  );
}
