import React, { useEffect, useId } from 'react';
import { Platform, StyleSheet, Text, View } from 'react-native';
import Svg, {
  Circle,
  Defs,
  Ellipse,
  G,
  Path,
  RadialGradient,
  Rect,
  Stop,
} from 'react-native-svg';
import Animated, {
  Easing,
  cancelAnimation,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withDelay,
  withRepeat,
  withSequence,
  withTiming,
} from 'react-native-reanimated';
import { useColorScheme } from 'nativewind';
import { colors } from '../../theme';

export type BeanState =
  | 'hello'
  | 'working'
  | 'needs_you'
  | 'needsYou'
  | 'all_handled'
  | 'allHandled'
  | 'paused'
  | 'problem'
  | 'announcing'
  | 'blank_order'
  | 'blankOrder'
  | 'empty_bag'
  | 'emptyBag'
  | 'got_it'
  | 'gotIt'
  | 'stepped_back'
  | 'steppedBack'
  | 'waiting';

export type NormalizedBeanState =
  | 'hello'
  | 'working'
  | 'needsYou'
  | 'allHandled'
  | 'paused'
  | 'problem'
  | 'announcing'
  | 'blankOrder'
  | 'emptyBag'
  | 'gotIt'
  | 'steppedBack'
  | 'waiting';

interface BeanMascotProps {
  state?: BeanState;
  size?: 'xs' | 'small' | 'medium' | 'large';
  badgeText?: string;
}

const SIZE_MAP = {
  xs: 34,
  small: 56,
  medium: 96,
  large: 168,
};

const STATE_ALIASES: Record<BeanState, NormalizedBeanState> = {
  hello: 'hello',
  working: 'working',
  needs_you: 'needsYou',
  needsYou: 'needsYou',
  all_handled: 'allHandled',
  allHandled: 'allHandled',
  paused: 'paused',
  problem: 'problem',
  announcing: 'announcing',
  blank_order: 'blankOrder',
  blankOrder: 'blankOrder',
  empty_bag: 'emptyBag',
  emptyBag: 'emptyBag',
  got_it: 'gotIt',
  gotIt: 'gotIt',
  stepped_back: 'steppedBack',
  steppedBack: 'steppedBack',
  waiting: 'waiting',
};

type EyeKind = 'open' | 'round' | 'happy' | 'closed' | 'worried';
type MouthKind = 'smileOpen' | 'smile' | 'flat' | 'wavy' | 'dots' | 'none';
type PropKind =
  | 'bubble'
  | 'paper'
  | 'cup'
  | 'drop'
  | 'mega'
  | 'receipt'
  | 'bag'
  | 'check'
  | 'card'
  | 'clock'
  | 'spark';

interface StateConfig {
  label: string;
  eyes: EyeKind;
  mouth: MouthKind;
  L: number;
  R: number;
  props: PropKind[];
  idle: boolean;
  stageScale?: number;
}

export const STATE_CONFIGS: Record<NormalizedBeanState, StateConfig> = {
  hello: { label: 'Hello', eyes: 'open', mouth: 'smileOpen', L: 5, R: 150, props: [], idle: true },
  working: { label: 'Working', eyes: 'open', mouth: 'dots', L: 8, R: -45, props: ['bubble', 'paper'], idle: true },
  needsYou: { label: 'Needs you', eyes: 'round', mouth: 'smile', L: 5, R: 150, props: [], idle: false },
  allHandled: { label: 'All handled', eyes: 'happy', mouth: 'smile', L: 150, R: 150, props: ['spark'], idle: false },
  paused: { label: 'Paused', eyes: 'closed', mouth: 'none', L: 5, R: -45, props: ['cup'], idle: true },
  problem: { label: 'Problem', eyes: 'worried', mouth: 'wavy', L: 5, R: 165, props: ['drop'], idle: false },
  announcing: { label: 'Announcing', eyes: 'open', mouth: 'smileOpen', L: 5, R: -45, props: ['mega'], idle: false },
  blankOrder: { label: 'Blank order', eyes: 'open', mouth: 'smile', L: 5, R: -45, props: ['receipt'], idle: true },
  emptyBag: { label: 'Empty bag', eyes: 'open', mouth: 'smile', L: 5, R: -45, props: ['bag'], idle: true },
  gotIt: { label: 'Got it', eyes: 'happy', mouth: 'smile', L: 8, R: -8, props: ['check'], idle: false },
  steppedBack: { label: 'Stepped back', eyes: 'open', mouth: 'smile', L: 12, R: -12, props: ['card'], idle: true, stageScale: 0.86 },
  waiting: { label: 'Waiting', eyes: 'open', mouth: 'flat', L: 5, R: -45, props: ['clock'], idle: true },
};

const N = '#1a2680';
const B = '#3b6bff';
const P = '#f4f6ff';

/**
 * Biblo · Exact 12-State SVG Sprite & Native GPU Animation Kit
 * Uses native Animated.View transform layers with SVG-space pivot math so every motion
 * renders visibly at 60fps on Android Fabric, iOS, and Web.
 */
export function BeanMascot({
  state = 'allHandled',
  size = 'large',
  badgeText,
}: BeanMascotProps) {
  const { colorScheme } = useColorScheme();
  const isDark = colorScheme === 'dark';
  const c = isDark ? colors.dark : colors.light;
  const reducedMotion = useReducedMotion();

  const rawId = useId().replace(/[^a-zA-Z0-9]/g, '');
  const uid = rawId || 'biblo';
  const normState = STATE_ALIASES[state] || 'allHandled';
  const cfg = STATE_CONFIGS[normState];
  const px = SIZE_MAP[size] || 168;
  const k = px / 200;

  // Motion shared values
  const botY = useSharedValue(0);
  const botX = useSharedValue(0);
  const botRot = useSharedValue(0);
  const shScaleX = useSharedValue(1);
  const antRot = useSharedValue(0);
  const armLRot = useSharedValue(cfg.L);
  const armRRot = useSharedValue(-cfg.R);
  const eyesScaleY = useSharedValue(1);
  const eyesScale = useSharedValue(1);
  const eyesX = useSharedValue(0);

  // Prop motion values
  const d1Op = useSharedValue(1);
  const d2Op = useSharedValue(1);
  const d3Op = useSharedValue(1);
  const paperRot = useSharedValue(0);
  const steamY = useSharedValue(0);
  const steamOp = useSharedValue(0.65);
  const cupRot = useSharedValue(0);
  const dropY = useSharedValue(0);
  const dropOp = useSharedValue(1);
  const snd1X = useSharedValue(0);
  const snd1Op = useSharedValue(0.8);
  const snd2X = useSharedValue(0);
  const snd2Op = useSharedValue(0.8);
  const megaScale = useSharedValue(1);
  const receiptRot = useSharedValue(0);
  const bagRot = useSharedValue(0);
  const checkScale = useSharedValue(1);
  const checkOp = useSharedValue(1);
  const cardY = useSharedValue(0);
  const clockRot = useSharedValue(0);
  const sp1Scale = useSharedValue(1);
  const sp1Op = useSharedValue(1);
  const sp2Scale = useSharedValue(1);
  const sp2Op = useSharedValue(1);
  const sp3Scale = useSharedValue(1);
  const sp3Op = useSharedValue(1);

  useEffect(() => {
    const allVals = [
      botY, botX, botRot, shScaleX, antRot, armLRot, armRRot,
      eyesScaleY, eyesScale, eyesX, d1Op, d2Op, d3Op, paperRot,
      steamY, steamOp, cupRot, dropY, dropOp, snd1X, snd1Op, snd2X, snd2Op,
      megaScale, receiptRot, bagRot, checkScale, checkOp,
      cardY, clockRot, sp1Scale, sp1Op, sp2Scale, sp2Op, sp3Scale, sp3Op,
    ];
    allVals.forEach((v) => cancelAnimation(v));

    botY.value = 0;
    botX.value = 0;
    botRot.value = 0;
    shScaleX.value = 1;
    antRot.value = 0;
    armLRot.value = cfg.L;
    armRRot.value = -cfg.R;
    eyesScaleY.value = 1;
    eyesScale.value = 1;
    eyesX.value = 0;
    d1Op.value = 1;
    d2Op.value = 1;
    d3Op.value = 1;
    paperRot.value = 0;
    steamY.value = 0;
    steamOp.value = 0.7;
    cupRot.value = 0;
    dropY.value = 0;
    dropOp.value = 1;
    snd1X.value = 0;
    snd1Op.value = 0.85;
    snd2X.value = 0;
    snd2Op.value = 0.85;
    megaScale.value = 1;
    receiptRot.value = 0;
    bagRot.value = 0;
    checkScale.value = 1;
    checkOp.value = 1;
    cardY.value = 0;
    clockRot.value = 0;
    sp1Scale.value = 1;
    sp1Op.value = 1;
    sp2Scale.value = 1;
    sp2Op.value = 1;
    sp3Scale.value = 1;
    sp3Op.value = 1;

    if (reducedMotion) return;

    const easeInOut = Easing.inOut(Easing.ease);

    // Base idle float, ground shadow, antenna sway
    if (cfg.idle) {
      botY.value = withRepeat(withTiming(-4, { duration: 1600, easing: easeInOut }), -1, true);
    }
    shScaleX.value = withRepeat(withTiming(0.92, { duration: 1600, easing: easeInOut }), -1, true);
    antRot.value = withRepeat(
      withSequence(
        withTiming(-6, { duration: 750, easing: easeInOut }),
        withTiming(6, { duration: 1500, easing: easeInOut }),
        withTiming(0, { duration: 750, easing: easeInOut })
      ),
      -1,
      false
    );

    switch (normState) {
      case 'hello':
        armRRot.value = -132;
        armRRot.value = withRepeat(
          withTiming(-168, { duration: 380, easing: easeInOut }),
          -1,
          true
        );
        break;

      case 'working':
        d1Op.value = withRepeat(
          withSequence(withTiming(0.2, { duration: 480 }), withTiming(1, { duration: 480 })),
          -1,
          false
        );
        d2Op.value = withDelay(
          180,
          withRepeat(
            withSequence(withTiming(0.2, { duration: 480 }), withTiming(1, { duration: 480 })),
            -1,
            false
          )
        );
        d3Op.value = withDelay(
          360,
          withRepeat(
            withSequence(withTiming(0.2, { duration: 480 }), withTiming(1, { duration: 480 })),
            -1,
            false
          )
        );
        paperRot.value = -6;
        paperRot.value = withRepeat(
          withTiming(6, { duration: 600, easing: easeInOut }),
          -1,
          true
        );
        break;

      case 'needsYou':
        botY.value = withRepeat(
          withSequence(
            withTiming(-11, { duration: 300, easing: Easing.out(Easing.quad) }),
            withTiming(0, { duration: 300, easing: Easing.in(Easing.quad) }),
            withTiming(0, { duration: 850 })
          ),
          -1,
          false
        );
        armRRot.value = -138;
        armRRot.value = withRepeat(
          withTiming(-172, { duration: 320, easing: easeInOut }),
          -1,
          true
        );
        eyesScale.value = withRepeat(
          withTiming(1.14, { duration: 450, easing: easeInOut }),
          -1,
          true
        );
        break;

      case 'allHandled':
        botY.value = withRepeat(
          withSequence(
            withTiming(-14, { duration: 320, easing: Easing.out(Easing.quad) }),
            withTiming(0, { duration: 320, easing: Easing.in(Easing.quad) }),
            withTiming(0, { duration: 460 })
          ),
          -1,
          false
        );
        armLRot.value = 136;
        armLRot.value = withRepeat(withTiming(164, { duration: 500, easing: easeInOut }), -1, true);
        armRRot.value = -136;
        armRRot.value = withRepeat(withTiming(-164, { duration: 500, easing: easeInOut }), -1, true);

        sp1Scale.value = 0.35;
        sp1Op.value = 0.1;
        sp1Scale.value = withRepeat(withSequence(withTiming(1.25, { duration: 650 }), withTiming(0.35, { duration: 650 })), -1, false);
        sp1Op.value = withRepeat(withSequence(withTiming(1, { duration: 650 }), withTiming(0.1, { duration: 650 })), -1, false);

        sp2Scale.value = withDelay(300, withRepeat(withSequence(withTiming(1.25, { duration: 650 }), withTiming(0.35, { duration: 650 })), -1, false));
        sp2Op.value = withDelay(300, withRepeat(withSequence(withTiming(1, { duration: 650 }), withTiming(0.1, { duration: 650 })), -1, false));

        sp3Scale.value = withDelay(600, withRepeat(withSequence(withTiming(1.25, { duration: 650 }), withTiming(0.35, { duration: 650 })), -1, false));
        sp3Op.value = withDelay(600, withRepeat(withSequence(withTiming(1, { duration: 650 }), withTiming(0.1, { duration: 650 })), -1, false));
        break;

      case 'paused':
        steamY.value = 2;
        steamOp.value = 0;
        steamY.value = withRepeat(
          withSequence(withTiming(-10, { duration: 2000, easing: Easing.out(Easing.ease) }), withTiming(2, { duration: 0 })),
          -1,
          false
        );
        steamOp.value = withRepeat(
          withSequence(withTiming(0.95, { duration: 800 }), withTiming(0, { duration: 1200 })),
          -1,
          false
        );
        cupRot.value = withRepeat(
          withSequence(
            withTiming(0, { duration: 2200 }),
            withTiming(-12, { duration: 800, easing: easeInOut }),
            withTiming(0, { duration: 800, easing: easeInOut })
          ),
          -1,
          false
        );
        break;

      case 'problem':
        botX.value = withRepeat(
          withSequence(
            withTiming(-4, { duration: 120, easing: Easing.linear }),
            withTiming(4, { duration: 120, easing: Easing.linear }),
            withTiming(-4, { duration: 120, easing: Easing.linear }),
            withTiming(0, { duration: 120, easing: Easing.linear }),
            withTiming(0, { duration: 1800 })
          ),
          -1,
          false
        );
        armRRot.value = -158;
        armRRot.value = withRepeat(withTiming(-169, { duration: 280, easing: easeInOut }), -1, true);
        dropY.value = withRepeat(
          withSequence(withTiming(22, { duration: 1600, easing: Easing.in(Easing.ease) }), withTiming(0, { duration: 0 })),
          -1,
          false
        );
        dropOp.value = withRepeat(
          withSequence(withTiming(0, { duration: 1600, easing: Easing.in(Easing.ease) }), withTiming(1, { duration: 0 })),
          -1,
          false
        );
        break;

      case 'announcing':
        botRot.value = -3;
        botRot.value = withRepeat(withTiming(3, { duration: 900, easing: easeInOut }), -1, true);
        megaScale.value = withRepeat(withTiming(1.1, { duration: 500, easing: easeInOut }), -1, true);
        snd1X.value = -3;
        snd1Op.value = 0;
        snd1X.value = withRepeat(withSequence(withTiming(5, { duration: 1000 }), withTiming(-3, { duration: 0 })), -1, false);
        snd1Op.value = withRepeat(withSequence(withTiming(1, { duration: 500 }), withTiming(0, { duration: 500 })), -1, false);

        snd2X.value = -3;
        snd2Op.value = 0;
        snd2X.value = withDelay(220, withRepeat(withSequence(withTiming(5, { duration: 1000 }), withTiming(-3, { duration: 0 })), -1, false));
        snd2Op.value = withDelay(220, withRepeat(withSequence(withTiming(1, { duration: 500 }), withTiming(0, { duration: 500 })), -1, false));
        break;

      case 'blankOrder':
        receiptRot.value = -5;
        receiptRot.value = withRepeat(withTiming(5, { duration: 850, easing: easeInOut }), -1, true);
        break;

      case 'emptyBag':
        bagRot.value = -8;
        bagRot.value = withRepeat(withTiming(8, { duration: 1150, easing: easeInOut }), -1, true);
        eyesX.value = withRepeat(
          withSequence(
            withTiming(-4.5, { duration: 1000, easing: easeInOut }),
            withTiming(4.5, { duration: 1000, easing: easeInOut }),
            withTiming(0, { duration: 1400, easing: easeInOut })
          ),
          -1,
          false
        );
        break;

      case 'gotIt':
        botY.value = withRepeat(
          withSequence(
            withTiming(5, { duration: 280, easing: Easing.out(Easing.quad) }),
            withTiming(0, { duration: 280, easing: Easing.in(Easing.quad) }),
            withTiming(0, { duration: 2200 })
          ),
          -1,
          false
        );
        checkScale.value = 0.2;
        checkOp.value = 0;
        checkScale.value = withRepeat(
          withSequence(
            withTiming(1.22, { duration: 350 }),
            withTiming(1, { duration: 240 }),
            withTiming(1, { duration: 1700 }),
            withTiming(0.2, { duration: 450 })
          ),
          -1,
          false
        );
        checkOp.value = withRepeat(
          withSequence(
            withTiming(1, { duration: 350 }),
            withTiming(1, { duration: 1940 }),
            withTiming(0, { duration: 450 })
          ),
          -1,
          false
        );
        break;

      case 'steppedBack':
        cardY.value = withRepeat(withTiming(-3, { duration: 1400, easing: easeInOut }), -1, true);
        break;

      case 'waiting':
        clockRot.value = withRepeat(withTiming(360, { duration: 3600, easing: Easing.linear }), -1, false);
        eyesX.value = withRepeat(
          withSequence(
            withTiming(-4.5, { duration: 1300, easing: easeInOut }),
            withTiming(4.5, { duration: 1300, easing: easeInOut }),
            withTiming(0, { duration: 1800, easing: easeInOut })
          ),
          -1,
          false
        );
        break;
    }
  }, [normState, reducedMotion]);

  // Eye blink timer every 2.2s - 4.8s
  useEffect(() => {
    if (reducedMotion || cfg.eyes === 'closed' || cfg.eyes === 'happy') {
      eyesScaleY.value = 1;
      return;
    }
    let timer: ReturnType<typeof setTimeout> | null = null;
    let active = true;
    const scheduleBlink = (delayMs: number) => {
      timer = setTimeout(() => {
        if (!active) return;
        eyesScaleY.value = withSequence(
          withTiming(0.08, { duration: 75 }),
          withTiming(1, { duration: 85 })
        );
        scheduleBlink(2200 + Math.random() * 2600);
      }, delayMs);
    };
    scheduleBlink(1200);
    return () => {
      active = false;
      if (timer) clearTimeout(timer);
    };
  }, [normState, reducedMotion, cfg.eyes]);

  // Helper values for exact pixel-space pivot transforms inside px*px layer
  const cxBot = 0;
  const cyBot = 60 * k; // 160 in 200-space
  const stageScale = cfg.stageScale ?? 1;

  const shStyle = useAnimatedStyle(() => ({
    transform: [{ scaleX: shScaleX.value }],
  }));

  const stageBotStyle = useAnimatedStyle(() => ({
    transform: [
      { translateX: botX.value * k + cxBot },
      { translateY: botY.value * k + cyBot },
      { rotate: `${botRot.value}deg` },
      { scale: stageScale },
      { translateX: -cxBot },
      { translateY: -cyBot },
    ],
  }));

  const cxAnt = 0;
  const cyAnt = -42 * k; // 58 in 200-space
  const antStyle = useAnimatedStyle(() => ({
    transform: [
      { translateX: cxAnt },
      { translateY: cyAnt },
      { rotate: `${antRot.value}deg` },
      { translateX: -cxAnt },
      { translateY: -cyAnt },
    ],
  }));

  const cxArmL = -54 * k; // 46
  const cyArmL = 12 * k;  // 112
  const armLStyle = useAnimatedStyle(() => ({
    transform: [
      { translateX: cxArmL },
      { translateY: cyArmL },
      { rotate: `${armLRot.value}deg` },
      { translateX: -cxArmL },
      { translateY: -cyArmL },
    ],
  }));

  const cxArmR = 54 * k;  // 154
  const cyArmR = 12 * k;  // 112
  const armRStyle = useAnimatedStyle(() => ({
    transform: [
      { translateX: cxArmR },
      { translateY: cyArmR },
      { rotate: `${armRRot.value}deg` },
      { translateX: -cxArmR },
      { translateY: -cyArmR },
    ],
  }));

  const cyEyes = -6 * k; // 94 in 200-space
  const eyesStyle = useAnimatedStyle(() => ({
    transform: [
      { translateX: eyesX.value * k },
      { translateY: cyEyes },
      { scaleX: eyesScale.value },
      { scaleY: eyesScale.value * eyesScaleY.value },
      { translateY: -cyEyes },
    ],
  }));

  const d1Style = useAnimatedStyle(() => ({ opacity: d1Op.value }));
  const d2Style = useAnimatedStyle(() => ({ opacity: d2Op.value }));
  const d3Style = useAnimatedStyle(() => ({ opacity: d3Op.value }));

  const cxPaper = 44 * k;
  const cyPaper = 35 * k;
  const paperStyle = useAnimatedStyle(() => ({
    transform: [
      { translateX: cxPaper },
      { translateY: cyPaper },
      { rotate: `${paperRot.value}deg` },
      { translateX: -cxPaper },
      { translateY: -cyPaper },
    ],
  }));

  const steamStyle = useAnimatedStyle(() => ({
    opacity: steamOp.value,
    transform: [{ translateY: steamY.value * k }],
  }));

  const cxCup = 50 * k;
  const cyCup = 34 * k;
  const cupStyle = useAnimatedStyle(() => ({
    transform: [
      { translateX: cxCup },
      { translateY: cyCup },
      { rotate: `${cupRot.value}deg` },
      { translateX: -cxCup },
      { translateY: -cyCup },
    ],
  }));

  const dropStyle = useAnimatedStyle(() => ({
    opacity: dropOp.value,
    transform: [{ translateY: dropY.value * k }],
  }));

  const cxMega = 42 * k;
  const cyMega = 18 * k;
  const megaStyle = useAnimatedStyle(() => ({
    transform: [
      { translateX: cxMega },
      { translateY: cyMega },
      { scale: megaScale.value },
      { translateX: -cxMega },
      { translateY: -cyMega },
    ],
  }));

  const snd1Style = useAnimatedStyle(() => ({
    opacity: snd1Op.value,
    transform: [{ translateX: snd1X.value * k }],
  }));
  const snd2Style = useAnimatedStyle(() => ({
    opacity: snd2Op.value,
    transform: [{ translateX: snd2X.value * k }],
  }));

  const cxReceipt = 49 * k;
  const cyReceipt = 19 * k;
  const receiptStyle = useAnimatedStyle(() => ({
    transform: [
      { translateX: cxReceipt },
      { translateY: cyReceipt },
      { rotate: `${receiptRot.value}deg` },
      { translateX: -cxReceipt },
      { translateY: -cyReceipt },
    ],
  }));

  const cxBag = 50 * k;
  const cyBag = 12 * k;
  const bagStyle = useAnimatedStyle(() => ({
    transform: [
      { translateX: cxBag },
      { translateY: cyBag },
      { rotate: `${bagRot.value}deg` },
      { translateX: -cxBag },
      { translateY: -cyBag },
    ],
  }));

  const cxCheck = 42 * k;
  const cyCheck = -50 * k;
  const checkStyle = useAnimatedStyle(() => ({
    opacity: checkOp.value,
    transform: [
      { translateX: cxCheck },
      { translateY: cyCheck },
      { scale: checkScale.value },
      { translateX: -cxCheck },
      { translateY: -cyCheck },
    ],
  }));

  const cardStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: cardY.value * k }],
  }));

  const cxClock = 50 * k;
  const cyClock = 36 * k;
  const clockStyle = useAnimatedStyle(() => ({
    transform: [
      { translateX: cxClock },
      { translateY: cyClock },
      { rotate: `${clockRot.value}deg` },
      { translateX: -cxClock },
      { translateY: -cyClock },
    ],
  }));

  const sp1Cx = (46 - 100) * k;
  const sp1Cy = (42 - 100) * k;
  const sp1Style = useAnimatedStyle(() => ({
    opacity: sp1Op.value,
    transform: [
      { translateX: sp1Cx },
      { translateY: sp1Cy },
      { scale: sp1Scale.value },
      { translateX: -sp1Cx },
      { translateY: -sp1Cy },
    ],
  }));

  const sp2Cx = (100 - 100) * k;
  const sp2Cy = (14 - 100) * k;
  const sp2Style = useAnimatedStyle(() => ({
    opacity: sp2Op.value,
    transform: [
      { translateX: sp2Cx },
      { translateY: sp2Cy },
      { scale: sp2Scale.value },
      { translateX: -sp2Cx },
      { translateY: -sp2Cy },
    ],
  }));

  const sp3Cx = (156 - 100) * k;
  const sp3Cy = (42 - 100) * k;
  const sp3Style = useAnimatedStyle(() => ({
    opacity: sp3Op.value,
    transform: [
      { translateX: sp3Cx },
      { translateY: sp3Cy },
      { scale: sp3Scale.value },
      { translateX: -sp3Cx },
      { translateY: -sp3Cy },
    ],
  }));

  const hasProp = (p: PropKind) => cfg.props.includes(p);
  const webOverflow = Platform.OS === 'web' ? ({ overflow: 'visible' } as any) : undefined;

  return (
    <View
      style={[{ width: px, height: px, alignItems: 'center', justifyContent: 'center' }, webOverflow]}
      accessible
      accessibilityRole="image"
      accessibilityLabel={`Biblo mascot, ${cfg.label}`}
    >
      {/* Layer 1: Ground Shadow */}
      <Animated.View style={[StyleSheet.absoluteFill, shStyle]} pointerEvents="none">
        <Svg width={px} height={px} viewBox="0 0 200 200">
          <Ellipse
            cx={100}
            cy={180}
            rx={40}
            ry={6}
            fill={isDark ? '#000000' : '#1a1a2e'}
            opacity={isDark ? 0.35 : 0.16}
          />
        </Svg>
      </Animated.View>

      {/* Layer 2: Animated Bot Stage */}
      <Animated.View style={[StyleSheet.absoluteFill, stageBotStyle]} pointerEvents="none">
        {/* Antenna Layer */}
        <Animated.View style={[StyleSheet.absoluteFill, antStyle]}>
          <Svg width={px} height={px} viewBox="0 0 200 200">
            <Defs>
              <RadialGradient id={`a1-${uid}`} cx="35%" cy="30%" r="80%">
                <Stop offset="0%" stopColor="#6f8aff" />
                <Stop offset="100%" stopColor="#1e35b8" />
              </RadialGradient>
            </Defs>
            <Path d="M100 58V37" stroke="#2540c8" strokeWidth={3.5} strokeLinecap="round" />
            <Circle cx={100} cy={33} r={6} fill={`url(#a1-${uid})`} />
          </Svg>
        </Animated.View>

        {/* Left Arm Layer */}
        <Animated.View style={[StyleSheet.absoluteFill, armLStyle]}>
          <Svg width={px} height={px} viewBox="0 0 200 200">
            <Defs>
              <RadialGradient id={`al-${uid}`} cx="35%" cy="30%" r="80%">
                <Stop offset="0%" stopColor="#6f8aff" />
                <Stop offset="100%" stopColor="#1e35b8" />
              </RadialGradient>
            </Defs>
            <Path d="M46 112L42 146" stroke="#2540c8" strokeWidth={8} strokeLinecap="round" />
            <Circle cx={41.5} cy={150} r={8.5} fill={`url(#al-${uid})`} />
          </Svg>
        </Animated.View>

        {/* Right Arm Layer */}
        <Animated.View style={[StyleSheet.absoluteFill, armRStyle]}>
          <Svg width={px} height={px} viewBox="0 0 200 200">
            <Defs>
              <RadialGradient id={`ar-${uid}`} cx="35%" cy="30%" r="80%">
                <Stop offset="0%" stopColor="#6f8aff" />
                <Stop offset="100%" stopColor="#1e35b8" />
              </RadialGradient>
            </Defs>
            <Path d="M154 112L158 146" stroke="#2540c8" strokeWidth={8} strokeLinecap="round" />
            <Circle cx={158.5} cy={150} r={8.5} fill={`url(#ar-${uid})`} />
          </Svg>
        </Animated.View>

        {/* Static Shell, Ear Pods, Visor, Blush, Static Mouth */}
        <Svg width={px} height={px} viewBox="0 0 200 200" style={StyleSheet.absoluteFill}>
          <Defs>
            <RadialGradient id={`h-${uid}`} cx="32%" cy="22%" r="95%">
              <Stop offset="0%" stopColor="#5a78ff" />
              <Stop offset="55%" stopColor="#2a45d4" />
              <Stop offset="100%" stopColor="#14238a" />
            </RadialGradient>
            <RadialGradient id={`s-${uid}`} cx="50%" cy="25%" r="85%">
              <Stop offset="0%" stopColor="#18246f" />
              <Stop offset="100%" stopColor="#070d33" />
            </RadialGradient>
            <RadialGradient id={`a-${uid}`} cx="35%" cy="30%" r="80%">
              <Stop offset="0%" stopColor="#6f8aff" />
              <Stop offset="100%" stopColor="#1e35b8" />
            </RadialGradient>
          </Defs>
          <Rect x={38} y={86} width={10} height={24} rx={5} fill={`url(#a-${uid})`} />
          <Rect x={152} y={86} width={10} height={24} rx={5} fill={`url(#a-${uid})`} />
          <Rect x={45} y={55} width={110} height={88} rx={36} fill={`url(#h-${uid})`} />
          <Path
            d="M62 65Q100 52 138 65"
            fill="none"
            stroke="#ffffff"
            strokeOpacity={0.35}
            strokeWidth={3}
            strokeLinecap="round"
          />
          <Rect
            x={45}
            y={55}
            width={110}
            height={88}
            rx={36}
            fill="none"
            stroke="#8aa0ff"
            strokeOpacity={0.45}
            strokeWidth={1.5}
          />
          <Rect x={56} y={66} width={88} height={66} rx={26} fill={`url(#s-${uid})`} />
          <Ellipse cx={68} cy={110} rx={5} ry={3} fill="#ff8fb0" opacity={0.25} />
          <Ellipse cx={132} cy={110} rx={5} ry={3} fill="#ff8fb0" opacity={0.25} />

          {cfg.mouth === 'smileOpen' && (
            <Path
              d="M88 109Q100 128 112 109Z"
              fill="#ffffff"
              stroke="#ffffff"
              strokeWidth={2}
              strokeLinejoin="round"
            />
          )}
          {cfg.mouth === 'smile' && (
            <Path
              d="M90 112Q100 121 110 112"
              fill="none"
              stroke="#ffffff"
              strokeWidth={4}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          )}
          {cfg.mouth === 'flat' && (
            <Path d="M92 115H108" fill="none" stroke="#ffffff" strokeWidth={4} strokeLinecap="round" />
          )}
          {cfg.mouth === 'wavy' && (
            <Path
              d="M88 117Q94 111 100 117T112 117"
              fill="none"
              stroke="#ffffff"
              strokeWidth={3}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          )}
        </Svg>

        {/* Eyes Layer (blinks + glances + widens) */}
        <Animated.View style={[StyleSheet.absoluteFill, eyesStyle]}>
          <Svg width={px} height={px} viewBox="0 0 200 200">
            {cfg.eyes === 'open' && (
              <>
                <Ellipse cx={80} cy={94} rx={7.5} ry={9} fill="#ffffff" />
                <Ellipse cx={120} cy={94} rx={7.5} ry={9} fill="#ffffff" />
              </>
            )}
            {cfg.eyes === 'round' && (
              <>
                <Circle cx={80} cy={94} r={9.5} fill="#ffffff" />
                <Circle cx={120} cy={94} r={9.5} fill="#ffffff" />
              </>
            )}
            {cfg.eyes === 'happy' && (
              <Path
                d="M70 98Q80 86 90 98M110 98Q120 86 130 98"
                fill="none"
                stroke="#ffffff"
                strokeWidth={4}
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            )}
            {cfg.eyes === 'closed' && (
              <Path
                d="M70 93Q80 101 90 93M110 93Q120 101 130 93"
                fill="none"
                stroke="#ffffff"
                strokeWidth={4}
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            )}
            {cfg.eyes === 'worried' && (
              <>
                <Ellipse cx={80} cy={98} rx={6} ry={8} fill="#ffffff" />
                <Ellipse cx={120} cy={98} rx={6} ry={8} fill="#ffffff" />
                <Path
                  d="M70 85L90 80M110 80L130 85"
                  fill="none"
                  stroke="#ffffff"
                  strokeWidth={3}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </>
            )}
          </Svg>
        </Animated.View>

        {/* Working Mouth Dots */}
        {cfg.mouth === 'dots' && (
          <>
            <Animated.View style={[StyleSheet.absoluteFill, d1Style]}>
              <Svg width={px} height={px} viewBox="0 0 200 200">
                <Circle cx={90} cy={115} r={2.6} fill="#ffffff" />
              </Svg>
            </Animated.View>
            <Animated.View style={[StyleSheet.absoluteFill, d2Style]}>
              <Svg width={px} height={px} viewBox="0 0 200 200">
                <Circle cx={100} cy={115} r={2.6} fill="#ffffff" />
              </Svg>
            </Animated.View>
            <Animated.View style={[StyleSheet.absoluteFill, d3Style]}>
              <Svg width={px} height={px} viewBox="0 0 200 200">
                <Circle cx={110} cy={115} r={2.6} fill="#ffffff" />
              </Svg>
            </Animated.View>
          </>
        )}

        {/* Prop: Working Bubble + 3 Pulsing Dots */}
        {hasProp('bubble') && (
          <>
            <Svg width={px} height={px} viewBox="0 0 200 200" style={StyleSheet.absoluteFill}>
              <Rect x={132} y={22} width={42} height={26} rx={12} fill={B} />
              <Path d="M142 46h10l-8 9z" fill={B} />
            </Svg>
            <Animated.View style={[StyleSheet.absoluteFill, d1Style]}>
              <Svg width={px} height={px} viewBox="0 0 200 200">
                <Circle cx={143} cy={35} r={3} fill="#ffffff" />
              </Svg>
            </Animated.View>
            <Animated.View style={[StyleSheet.absoluteFill, d2Style]}>
              <Svg width={px} height={px} viewBox="0 0 200 200">
                <Circle cx={153} cy={35} r={3} fill="#ffffff" />
              </Svg>
            </Animated.View>
            <Animated.View style={[StyleSheet.absoluteFill, d3Style]}>
              <Svg width={px} height={px} viewBox="0 0 200 200">
                <Circle cx={163} cy={35} r={3} fill="#ffffff" />
              </Svg>
            </Animated.View>
          </>
        )}

        {/* Prop: Working Paper */}
        {hasProp('paper') && (
          <Animated.View style={[StyleSheet.absoluteFill, paperStyle]}>
            <Svg width={px} height={px} viewBox="0 0 200 200">
              <Rect x={134} y={122} width={20} height={26} rx={2} fill={P} stroke={N} strokeWidth={1.5} />
              <Path d="M138 130h12M138 136h12M138 142h7" fill="none" stroke={N} strokeWidth={1.5} strokeLinecap="round" />
            </Svg>
          </Animated.View>
        )}

        {/* Prop: Paused Tea Cup + Rising Steam */}
        {hasProp('cup') && (
          <Animated.View style={[StyleSheet.absoluteFill, cupStyle]}>
            <Animated.View style={[StyleSheet.absoluteFill, steamStyle]}>
              <Svg width={px} height={px} viewBox="0 0 200 200">
                <Path
                  d="M144 120q-4-6 0-11q4-5 0-10M153 120q-4-6 0-11q4-5 0-10"
                  fill="none"
                  stroke={N}
                  strokeWidth={2}
                  strokeLinecap="round"
                />
              </Svg>
            </Animated.View>
            <Svg width={px} height={px} viewBox="0 0 200 200">
              <Path d="M140 124h20v12a8 8 0 0 1-8 8h-4a8 8 0 0 1-8-8z" fill={P} stroke={N} strokeWidth={1.5} />
              <Path d="M160 128h3a5 5 0 0 1 0 10h-3" fill="none" stroke={N} strokeWidth={2} strokeLinecap="round" />
            </Svg>
          </Animated.View>
        )}

        {/* Prop: Problem Falling Sweat Drop */}
        {hasProp('drop') && (
          <Animated.View style={[StyleSheet.absoluteFill, dropStyle]}>
            <Svg width={px} height={px} viewBox="0 0 200 200">
              <Path d="M48 52q8 12 0 18q-8-6 0-18z" fill={B} />
            </Svg>
          </Animated.View>
        )}

        {/* Prop: Announcing Megaphone + Soundwaves */}
        {hasProp('mega') && (
          <>
            <Animated.View style={[StyleSheet.absoluteFill, megaStyle]}>
              <Svg width={px} height={px} viewBox="0 0 200 200">
                <Path d="M134 112l20-11v32l-20-11z" fill={P} stroke={N} strokeWidth={1.8} strokeLinejoin="round" />
                <Rect x={128} y={112} width={8} height={10} rx={2} fill={P} stroke={N} strokeWidth={1.8} />
              </Svg>
            </Animated.View>
            <Animated.View style={[StyleSheet.absoluteFill, snd1Style]}>
              <Svg width={px} height={px} viewBox="0 0 200 200">
                <Path d="M160 106q5 6 0 12" fill="none" stroke={N} strokeWidth={2} strokeLinecap="round" />
              </Svg>
            </Animated.View>
            <Animated.View style={[StyleSheet.absoluteFill, snd2Style]}>
              <Svg width={px} height={px} viewBox="0 0 200 200">
                <Path d="M166 100q9 12 0 24" fill="none" stroke={N} strokeWidth={2} strokeLinecap="round" />
              </Svg>
            </Animated.View>
          </>
        )}

        {/* Prop: Blank Order Jagged Receipt */}
        {hasProp('receipt') && (
          <Animated.View style={[StyleSheet.absoluteFill, receiptStyle]}>
            <Svg width={px} height={px} viewBox="0 0 200 200">
              <Path d="M134 96h30v46l-5-3-5 3-5-3-5 3-5-3-5 3z" fill={P} stroke={N} strokeWidth={1.5} strokeLinejoin="round" />
              <Path d="M139 104h20M139 110h20M139 116h20M139 122h12" fill="none" stroke={N} strokeWidth={1.5} strokeDasharray="2 2" strokeLinecap="round" />
            </Svg>
          </Animated.View>
        )}

        {/* Prop: Empty Bag */}
        {hasProp('bag') && (
          <Animated.View style={[StyleSheet.absoluteFill, bagStyle]}>
            <Svg width={px} height={px} viewBox="0 0 200 200">
              <Path d="M142 120q0-12 8-12t8 12" fill="none" stroke={N} strokeWidth={2} strokeLinecap="round" />
              <Path d="M136 120h28l3 28h-34z" fill={P} stroke={N} strokeWidth={1.8} strokeLinejoin="round" />
            </Svg>
          </Animated.View>
        )}

        {/* Prop: Got It Checkmark Bubble */}
        {hasProp('check') && (
          <Animated.View style={[StyleSheet.absoluteFill, checkStyle]}>
            <Svg width={px} height={px} viewBox="0 0 200 200">
              <Rect x={136} y={20} width={32} height={24} rx={11} fill={B} />
              <Path d="M144 42h8l-6 9z" fill={B} />
              <Path d="M146 32l5 5 9-10" fill="none" stroke="#ffffff" strokeWidth={3.5} strokeLinecap="round" strokeLinejoin="round" />
            </Svg>
          </Animated.View>
        )}

        {/* Prop: Stepped Back Reply Card */}
        {hasProp('card') && (
          <Animated.View style={[StyleSheet.absoluteFill, cardStyle]}>
            <Svg width={px} height={px} viewBox="0 0 200 200">
              <Rect x={136} y={164} width={38} height={14} rx={5} fill={P} stroke={N} strokeWidth={1.5} />
              <Rect x={141} y={169} width={18} height={4} rx={2} fill={B} />
            </Svg>
          </Animated.View>
        )}

        {/* Prop: Waiting Ticking Clock */}
        {hasProp('clock') && (
          <>
            <Svg width={px} height={px} viewBox="0 0 200 200" style={StyleSheet.absoluteFill}>
              <Circle cx={150} cy={136} r={14} fill={P} stroke={N} strokeWidth={2} />
              <Path d="M150 136l5 3" fill="none" stroke={N} strokeWidth={2} strokeLinecap="round" />
            </Svg>
            <Animated.View style={[StyleSheet.absoluteFill, clockStyle]}>
              <Svg width={px} height={px} viewBox="0 0 200 200">
                <Path d="M150 136V127" fill="none" stroke={N} strokeWidth={2} strokeLinecap="round" />
              </Svg>
            </Animated.View>
          </>
        )}

        {/* Prop: All Handled Twinkling Sparkles */}
        {hasProp('spark') && (
          <>
            <Animated.View style={[StyleSheet.absoluteFill, sp1Style]}>
              <Svg width={px} height={px} viewBox="0 0 200 200">
                <Path d="M46 35L48 40 53 42 48 44 46 49 44 44 39 42 44 40z" fill={B} />
              </Svg>
            </Animated.View>
            <Animated.View style={[StyleSheet.absoluteFill, sp2Style]}>
              <Svg width={px} height={px} viewBox="0 0 200 200">
                <Path d="M100 8L101.8 12.2 106 14 101.8 15.8 100 20 98.2 15.8 94 14 98.2 12.2z" fill={B} />
              </Svg>
            </Animated.View>
            <Animated.View style={[StyleSheet.absoluteFill, sp3Style]}>
              <Svg width={px} height={px} viewBox="0 0 200 200">
                <Path d="M156 35L158 40 163 42 158 44 156 49 154 44 149 42 154 40z" fill={B} />
              </Svg>
            </Animated.View>
          </>
        )}
      </Animated.View>

      {/* Optional Waiting countdown or notification badge */}
      {badgeText && (
        <View
          style={{
            position: 'absolute',
            bottom: size === 'xs' ? -4 : 0,
            right: size === 'xs' ? -6 : -4,
            backgroundColor: c.surface,
            borderColor: c.border,
            borderWidth: 1,
            paddingHorizontal: size === 'xs' ? 4 : 6,
            paddingVertical: 2,
            borderRadius: 999,
          }}
        >
          <Text
            style={{
              fontSize: size === 'xs' ? 9 : 11,
              fontWeight: '700',
              color: c.accent,
              fontVariant: ['tabular-nums'],
            }}
          >
            {badgeText}
          </Text>
        </View>
      )}
    </View>
  );
}

export const BIBLO_SPRITE_STATES: NormalizedBeanState[] = [
  'hello',
  'working',
  'needsYou',
  'allHandled',
  'paused',
  'problem',
  'announcing',
  'blankOrder',
  'emptyBag',
  'gotIt',
  'steppedBack',
  'waiting',
];
