import React, { useEffect, useState } from 'react';
import { View, Text, Image } from 'react-native';
import { useColorScheme } from 'nativewind';
import { colors } from '../../theme';
import { API_URL } from '../api/client';

function resolveMediaUrl(rawUrl?: string | null): string | null {
  if (!rawUrl) return null;
  const trimmed = String(rawUrl).trim();
  if (!trimmed) return null;
  const base = API_URL.replace(/\/+$/, '');
  if (trimmed.startsWith('/media/')) {
    return `${base}${trimmed}`;
  }
  // Rewrite local loopback or rotated tunnel media paths to the active backend base
  const match = trimmed.match(/^https?:\/\/(?:127\.0\.0\.1|localhost|[^/]+\.(?:lhr\.life|trycloudflare\.com|ngrok-free\.dev|serveousercontent\.com))(?::\d+)?(\/media\/.*)$/i);
  if (match) {
    return `${base}${match[1]}`;
  }
  return trimmed;
}

type Props = {
  name: string;
  photoUrl?: string | null;
  size?: number;
  online?: boolean;
};

const PALETTE = ['#1B55E2', '#14865B', '#A96A12', '#2563EB', '#0EA5E9', '#0F766E'];

function colorForName(name: string) {
  let hash = 0;
  for (let i = 0; i < name.length; i++) hash = name.charCodeAt(i) + ((hash << 5) - hash);
  return PALETTE[Math.abs(hash) % PALETTE.length];
}

export function computeInitials(name: string): string {
  const words = String(name || '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (words.length === 0) return 'B';
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return `${words[0][0] || ''}${words[words.length - 1][0] || ''}`.toUpperCase();
}

/**
 * Circular Avatar (Part 2):
 * - Always renders deterministic brand-tinted initials first (never a blank circle).
 * - Overlays the merchant/customer photo smoothly once loaded, and falls back cleanly on error.
 */
export function Avatar({ name, photoUrl, size = 44, online }: Props) {
  const { colorScheme } = useColorScheme();
  const c = colorScheme === 'dark' ? colors.dark : colors.light;
  const resolvedUrl = resolveMediaUrl(photoUrl);
  const [imageError, setImageError] = useState(false);

  useEffect(() => {
    setImageError(false);
  }, [resolvedUrl]);

  const initials = computeInitials(name);
  const tint = colorForName(name || 'Biblo');
  const showImage = Boolean(resolvedUrl && !imageError);

  return (
    <View style={{ width: size, height: size }}>
      <View
        style={{
          width: size,
          height: size,
          borderRadius: size / 2,
          backgroundColor: tint + '22',
          overflow: 'hidden',
        }}
        className="items-center justify-center"
      >
        <Text
          style={{ color: tint, fontSize: Math.max(12, Math.round(size * 0.36)) }}
          className="font-bold"
          accessibilityLabel={`Avatar for ${name || 'Merchant'}`}
        >
          {initials}
        </Text>
        {showImage && (
          <Image
            source={{ uri: resolvedUrl!, headers: { 'ngrok-skip-browser-warning': 'true' } }}
            onError={() => setImageError(true)}
            style={{
              position: 'absolute',
              inset: 0,
              width: size,
              height: size,
              borderRadius: size / 2,
            }}
            resizeMode="cover"
          />
        )}
      </View>
      {online !== undefined && (
        <View
          style={{
            position: 'absolute',
            bottom: 0,
            right: 0,
            width: Math.max(10, Math.round(size * 0.28)),
            height: Math.max(10, Math.round(size * 0.28)),
            borderRadius: Math.round(size * 0.14),
            backgroundColor: online ? c.settled : c.textTertiary,
            borderWidth: 2,
            borderColor: c.bg,
          }}
        />
      )}
    </View>
  );
}
