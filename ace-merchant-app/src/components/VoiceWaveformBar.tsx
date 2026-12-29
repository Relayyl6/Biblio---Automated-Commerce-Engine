import React, { useEffect } from 'react';
import { View, Text, Pressable } from 'react-native';
import Animated, {
  useSharedValue,
  useAnimatedStyle,
  withSpring,
  withRepeat,
  withSequence,
  withTiming,
  cancelAnimation,
  Easing,
} from 'react-native-reanimated';
import { Trash2, Send, FileText } from 'lucide-react-native';
import { useColorScheme } from 'nativewind';
import { colors, shadows } from '../../theme';

interface VoiceWaveformBarProps {
  seconds: number;
  amplitudes: number[];
  isBusy?: boolean;
  onCancel: () => void;
  onTranscribeToInput: () => void;
  onSendVoice: () => void;
}

const BAR_COUNT = 24;

function WaveBar({ level, isDark, index }: { level: number; isDark: boolean; index: number }) {
  const c = isDark ? colors.dark : colors.light;
  const h = useSharedValue(6);

  useEffect(() => {
    const target = Math.max(4, Math.min(30, 4 + level * 26));
    h.value = withSpring(target, { damping: 14, stiffness: 260, mass: 0.4 });
  }, [level]);

  const animStyle = useAnimatedStyle(() => ({
    height: h.value,
  }));

  const isRecent = index >= BAR_COUNT - 8;
  return (
    <Animated.View
      style={[
        animStyle,
        {
          width: 3,
          borderRadius: 2,
          backgroundColor: isRecent ? c.accent : isDark ? 'rgba(244,245,247,0.55)' : 'rgba(22,24,29,0.45)',
        },
      ]}
    />
  );
}

function formatDuration(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = Math.max(0, sec % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function VoiceWaveformBar({
  seconds,
  amplitudes,
  isBusy = false,
  onCancel,
  onTranscribeToInput,
  onSendVoice,
}: VoiceWaveformBarProps) {
  const { colorScheme } = useColorScheme();
  const isDark = colorScheme === 'dark';
  const c = isDark ? colors.dark : colors.light;

  const dotOpacity = useSharedValue(1);
  useEffect(() => {
    dotOpacity.value = withRepeat(
      withSequence(
        withTiming(0.25, { duration: 480, easing: Easing.inOut(Easing.ease) }),
        withTiming(1, { duration: 480, easing: Easing.inOut(Easing.ease) }),
      ),
      -1,
      true
    );
    return () => cancelAnimation(dotOpacity);
  }, [dotOpacity]);

  const dotStyle = useAnimatedStyle(() => ({
    opacity: dotOpacity.value,
    transform: [{ scale: 0.85 + dotOpacity.value * 0.25 }],
  }));

  const normalized = Array.from({ length: BAR_COUNT }, (_, idx) => {
    const start = Math.max(0, amplitudes.length - BAR_COUNT);
    const val = amplitudes[start + idx];
    if (typeof val === 'number' && Number.isFinite(val)) return Math.max(0.08, Math.min(1, val));
    return 0.1;
  });

  return (
    <View className="px-3 pt-1 pb-2.5">
      <View
        style={{
          backgroundColor: c.surface,
          borderColor: c.accent,
          borderWidth: 1.5,
          borderRadius: 28,
          ...shadows.md,
        }}
        className="px-2.5 py-2 flex-row items-center"
      >
        {/* Trash / Cancel */}
        <Pressable
          onPress={onCancel}
          disabled={isBusy}
          style={{ backgroundColor: c.alertTint }}
          className="w-10 h-10 rounded-full items-center justify-center active:opacity-75"
          accessibilityLabel="Cancel voice recording"
        >
          <Trash2 size={17} color={c.alert} />
        </Pressable>

        {/* Live Pulsing Dot + Timer */}
        <View className="flex-row items-center mx-2.5" style={{ minWidth: 46 }}>
          <Animated.View
            style={[
              dotStyle,
              { width: 8, height: 8, borderRadius: 4, backgroundColor: c.alert, marginRight: 5 },
            ]}
          />
          <Text
            style={{ color: c.textPrimary, fontVariant: ['tabular-nums'] }}
            className="text-xs font-extrabold"
          >
            {formatDuration(seconds)}
          </Text>
        </View>

        {/* Live Wavy Audio Bars (WhatsApp-inspired) */}
        <View
          className="flex-1 flex-row items-center justify-between px-1"
          style={{ height: 34, overflow: 'hidden' }}
        >
          {normalized.map((lvl, idx) => (
            <WaveBar key={idx} level={lvl} isDark={isDark} index={idx} />
          ))}
        </View>

        {/* Wispr-Flow-style Transcribe to Text Box */}
        <Pressable
          onPress={onTranscribeToInput}
          disabled={isBusy}
          style={{ backgroundColor: c.accentSoft, marginLeft: 8 }}
          className="h-9 px-2.5 rounded-full flex-row items-center justify-center active:opacity-75"
          accessibilityLabel="Transcribe to text box"
        >
          <FileText size={13} color={c.accent} />
          <Text style={{ color: c.accent }} className="text-[11px] font-bold ml-1">
            Text
          </Text>
        </Pressable>

        {/* Send Voice Note -> Whisper -> Agent */}
        <Pressable
          onPress={onSendVoice}
          disabled={isBusy}
          style={{ backgroundColor: c.accent, marginLeft: 6 }}
          className="w-10 h-10 rounded-full items-center justify-center active:opacity-80"
          accessibilityLabel="Send voice message"
        >
          <Send size={17} color="#FFFFFF" />
        </Pressable>
      </View>
      <Text style={{ color: c.textTertiary }} className="text-[10px] text-center mt-1 font-medium">
        Powered by Groq Whisper v3 Turbo · Tap Text to edit before sending, or Send directly
      </Text>
    </View>
  );
}
