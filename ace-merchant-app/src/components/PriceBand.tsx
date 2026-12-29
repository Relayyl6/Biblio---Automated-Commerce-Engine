import React from 'react';
import { View, Text } from 'react-native';
import { useColorScheme } from 'nativewind';
import { colors, typography } from '../../theme';

interface PriceBandProps {
  askedPrice: number;
  lowestPrice: number;
  listPrice: number;
}

/**
 * Figma Data Display · PriceBand
 * Visualizes a buyer's offered price against the merchant's lowest floor and retail list price.
 */
export function PriceBand({ askedPrice, lowestPrice, listPrice }: PriceBandProps) {
  const { colorScheme } = useColorScheme();
  const c = colorScheme === 'dark' ? colors.dark : colors.light;

  const minBound = Math.min(askedPrice, lowestPrice) * 0.9;
  const maxBound = Math.max(listPrice, askedPrice) * 1.05;
  const span = Math.max(1, maxBound - minBound);

  const floorPct = Math.max(0, Math.min(100, ((lowestPrice - minBound) / span) * 100));
  const askPct = Math.max(0, Math.min(100, ((askedPrice - minBound) / span) * 100));
  const listPct = Math.max(0, Math.min(100, ((listPrice - minBound) / span) * 100));

  const isAboveFloor = askedPrice >= lowestPrice;

  return (
    <View className="w-full py-2">
      <View
        style={{ backgroundColor: c.surfaceAlt }}
        className="h-2.5 w-full rounded-full relative overflow-hidden"
      >
        {/* Safe band from floor to list */}
        <View
          style={{
            position: 'absolute',
            left: `${floorPct}%`,
            width: `${Math.max(4, listPct - floorPct)}%`,
            top: 0,
            bottom: 0,
            backgroundColor: isAboveFloor ? c.settled : c.textPrimary,
            borderRadius: 999,
          }}
        />
        {/* Offered marker dot */}
        <View
          style={{
            position: 'absolute',
            left: `${Math.max(2, Math.min(95, askPct))}%`,
            top: -1,
            width: 12,
            height: 12,
            borderRadius: 6,
            backgroundColor: isAboveFloor ? c.settled : c.review,
            borderWidth: 2,
            borderColor: c.surface,
          }}
        />
      </View>

      <View className="flex-row items-center justify-between mt-1.5">
        <Text style={{ color: c.textTertiary, ...typography.mono }} className="text-[10px]">
          Asked: ₦{Number(askedPrice || 0).toLocaleString()}
        </Text>
        <Text style={{ color: c.textSecondary, ...typography.mono }} className="text-[10px] font-bold">
          Lowest: ₦{Number(lowestPrice || 0).toLocaleString()} · List: ₦{Number(listPrice || 0).toLocaleString()}
        </Text>
      </View>
    </View>
  );
}
