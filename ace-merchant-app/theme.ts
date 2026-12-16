/**
 * theme.ts
 * Single source of truth design system tokens for Biblio ACE Mobile App
 * Aligned with Biblio Foundations (Figma Spec)
 */

import { Platform, TextStyle } from 'react-native';

export const colors = {
  light: {
    bg: '#F8F6F0',          // paper-50 warm cream canvas ("bg/page")
    surface: '#FFFFFF',     // pure white card surface ("bg/surface")
    surfaceAlt: '#EFECE4',  // warm sand well ("bg/well")
    wellBg: '#EFECE4',
    border: 'rgba(15,17,21,0.09)',
    textPrimary: '#16181D', // ink-950 primary text
    textSecondary: '#4B515C', // ink-700
    textTertiary: '#818794',  // ink-400

    // Brand Accent (Biblo Cobalt Blue from Figma Foundations)
    accent: '#1B55E2',        // primary cobalt blue (buttons, active nav, Bean)
    accentPressed: '#1543B5', // pressed state
    accentTint: '#E9F0FD',    // soft sky blue tint
    accentSoft: '#E9F0FD',

    // Semantic Colours (Never used decoratively)
    settled: '#14865B',       // green (PAID stamp, verified, delivered, settled)
    settledTint: '#E7F5EE',
    success: '#14865B',
    successSoft: '#E7F5EE',

    review: '#A96A12',        // amber (Needs you, HELD stamp, held funds)
    reviewTint: '#FBF3E4',
    warning: '#A96A12',
    warningSoft: '#FBF3E4',

    alert: '#B93832',         // red (Problem, destructive actions, failed)
    alertTint: '#FBE9E8',
    danger: '#B93832',
    dangerSoft: '#FBE9E8',

    signal: '#1B55E2',        // information / Biblo active / HANDLED stamp
    signalTint: '#E9F0FD',
  },
  dark: {
    bg: '#0B0C0F',            // OLED deep near-black
    surface: '#15171C',       // elevated card surface
    surfaceAlt: '#1C1F26',    // well background
    wellBg: '#1C1F26',
    border: 'rgba(255,255,255,0.09)',
    textPrimary: '#F4F5F7',
    textSecondary: '#B5BAC4',
    textTertiary: '#7C828E',

    // Brand Accent (Lifted Cobalt Blue for dark contrast)
    accent: '#4B7BF5',
    accentPressed: '#3464E0',
    accentTint: 'rgba(75,123,245,0.18)',
    accentSoft: 'rgba(75,123,245,0.18)',

    // Semantics
    settled: '#3DC58A',
    settledTint: 'rgba(61,197,138,0.14)',
    success: '#3DC58A',
    successSoft: 'rgba(61,197,138,0.14)',

    review: '#F0B45A',
    reviewTint: 'rgba(240,180,90,0.14)',
    warning: '#F0B45A',
    warningSoft: 'rgba(240,180,90,0.14)',

    alert: '#F0746C',
    alertTint: 'rgba(240,116,108,0.14)',
    danger: '#F0746C',
    dangerSoft: 'rgba(240,116,108,0.14)',

    signal: '#6A9DFF',
    signalTint: 'rgba(106,157,255,0.16)',
  },
};

export type ThemeColors = typeof colors.light;

export const radii = {
  xs: 8,
  sm: 12,
  md: 18,
  lg: 24,
  pill: 999,
};

export const radius = radii;

export const spacing = (n: number) => n * 4;

export const space = { 0: 0, 1: 4, 2: 8, 3: 12, 4: 16, 5: 20, 6: 24, 8: 32, 10: 40, 12: 48, 16: 64 };

export const motion = {
  micro: 150,     // blink, press
  standard: 300,  // state swap, toast
  emphasis: 450,  // hop, peek, stamp
  countUp: 600,   // money count-up & receipt reveal
  stepMin: 400,   // minimum readable work step interval
};

export type GlassTier = 'full' | 'medium' | 'lite' | 'off';

/**
 * Shared floating-layer glass tokens (Part 1B):
 * - iOS 26+ uses native Liquid Glass on navigation/floating controls; iOS <26 falls back to translucent tint.
 * - Android uses Biblo Glass on top of Material 3 Expressive floating surfaces with 4 runtime quality tiers.
 */
export const glass = {
  blur: 24,
  blurLite: 0,
  tintLight: 'rgba(255,255,255,0.94)',
  tintDark: 'rgba(21,23,28,0.94)',
  brandTintLight: 'rgba(27,85,226,0.06)',
  brandTintDark: 'rgba(75,123,245,0.12)',
  edgeHighlightLight: 'rgba(255,255,255,0.85)',
  edgeHighlightDark: 'rgba(255,255,255,0.14)',
  borderLight: 'rgba(15,17,21,0.08)',
  borderDark: 'rgba(255,255,255,0.10)',
  saturate: 1.6,
};

export function resolveBibloGlassTier(options: {
  reduceEffects?: boolean;
  reduceTransparency?: boolean;
  frameJankDowngraded?: boolean;
}): GlassTier {
  if (options.reduceEffects || options.reduceTransparency) return 'off';
  if (options.frameJankDowngraded) return 'lite';
  if (Platform.OS === 'ios') {
    const major = Number(String(Platform.Version).split('.')[0] || 0);
    return major >= 26 ? 'full' : 'medium';
  }
  if (Platform.OS === 'android') {
    const apiLevel = Number(Platform.Version || 0);
    if (apiLevel >= 33) return 'full';   // Android 13+: blur + edge highlight + subtle refraction
    if (apiLevel >= 31) return 'medium'; // Android 12: blur + edge highlight
    return 'lite';                       // Android <=11: tinted translucent surface, zero blur
  }
  return 'medium';
}

export const shadows = {
  none: {},
  sm: {
    shadowColor: '#0F1115',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.05,
    shadowRadius: 6,
    elevation: 1,
  },
  md: {
    shadowColor: '#0F1115',
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.08,
    shadowRadius: 20,
    elevation: 3,
  },
  lg: {
    shadowColor: '#0F1115',
    shadowOffset: { width: 0, height: 14 },
    shadowOpacity: 0.14,
    shadowRadius: 32,
    elevation: 6,
  },
};

export const typography = {
  tabularNums: {
    fontVariant: ['tabular-nums'],
  } as TextStyle,
  mono: {
    fontFamily: Platform.select({ ios: 'Menlo', android: 'monospace', default: 'monospace' }),
    fontVariant: ['tabular-nums'],
  } as TextStyle,
};
