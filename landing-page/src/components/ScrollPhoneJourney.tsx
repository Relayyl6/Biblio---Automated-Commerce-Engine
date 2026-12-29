import React, { useEffect, useRef, useState } from 'react';
import { BiblioPhone3D, PhoneScreenMode } from './BiblioPhone3D';

interface ScrollPhoneJourneyProps {
  onOpenWaitlist: () => void;
}

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const easeInOutQuart = (t: number) =>
  t < 0.5 ? 8 * t * t * t * t : 1 - Math.pow(-2 * t + 2, 4) / 2;
const easeOutExpo = (t: number) => (t === 1 ? 1 : 1 - Math.pow(2, -10 * t));

const quadBezier = (p0: number, p1: number, p2: number, t: number) => {
  const u = 1 - t;
  return u * u * p0 + 2 * u * t * p1 + t * t * p2;
};

const BASE_PHONE_WIDTH = 278;

interface PhonePose {
  visible: boolean;
  interactive: boolean;
  screen: PhoneScreenMode;
  x: number;
  y: number;
  scale: number;
  rx: number;
  ry: number;
  rz: number;
  opacity: number;
  calloutOpacity: number;
}

const FLOW_CONFIG: Array<{
  screen: PhoneScreenMode;
  rx: number;
  ry: number;
  rz: number;
}> = [
  { screen: 'negotiate', rx: 6, ry: -16, rz: 3 }, // Stage 01: Right of center line
  { screen: 'escrow', rx: 7, ry: 16, rz: -3 },    // Stage 02: Left of center line
  { screen: 'dispatch', rx: 5, ry: -15, rz: 3 },  // Stage 03: Right of center line
  { screen: 'restock', rx: 7, ry: 14, rz: -2 },   // Stage 04: Left of center line
];

/**
 * Single continuous 3D phone choreographed across the entire page:
 * - Mobile (< 1024px): Hero -> Merchant's hand -> clean fade before Bento cards (AppFlowShowcase sticky phone takes over)
 * - Desktop (lg+):
 *     1. Hero center (`dashboard`)
 *     2. Merchant's hand on Unsplash photo (`dashboard`)
 *     3. Right gutter glide past Features & Metrics
 *     4. Alternates Right -> Left -> Right -> Left across AppFlowShowcase Stages 01..04 (`negotiate` -> `escrow` -> `dispatch` -> `restock`)
 *     5. Glides straight down from Stage 04 (Left) into the WhatsApp Simulator iPhone (`data-phone-anchor="simulator"`),
 *        straightens to 0°, scales up, and hands off seamlessly with zero ghosting.
 */
export const ScrollPhoneJourney: React.FC<ScrollPhoneJourneyProps> = ({
  onOpenWaitlist,
}) => {
  const [pose, setPose] = useState<PhonePose>({
    visible: false,
    interactive: false,
    screen: 'dashboard',
    x: 0,
    y: 0,
    scale: 0.78,
    rx: 7,
    ry: -16,
    rz: 4,
    opacity: 0,
    calloutOpacity: 1,
  });

  const currentRef = useRef<PhonePose | null>(null);
  const targetRef = useRef<PhonePose | null>(null);

  useEffect(() => {
    let rafId = 0;
    let lastTime = performance.now();
    let isLooping = false;

    const updateSimulatorReveal = (reveal: number) => {
      const simEl = document.querySelector<HTMLElement>(
        '[data-phone-anchor="simulator"]'
      );
      if (simEl) {
        simEl.style.opacity = String(reveal);
      }
    };

    const computeTargetPose = (): PhonePose | null => {
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const scrollY = window.scrollY;
      const isMobile = vw < 1024;

      if (isMobile) {
        updateSimulatorReveal(1);
        const heroEl = document.querySelector<HTMLElement>('[data-phone-anchor="hero-mobile"]');
        const merchantEl = document.querySelector<HTMLElement>('[data-phone-anchor="merchant-mobile"]');
        if (!heroEl || !merchantEl) return null;

        const heroRect = heroEl.getBoundingClientRect();
        const merchRect = merchantEl.getBoundingClientRect();

        const heroCenterX = heroRect.left + heroRect.width / 2;
        const heroCenterY = heroRect.top + heroRect.height / 2;

        const merchCenterX = merchRect.left + merchRect.width / 2;
        const merchCenterY = merchRect.top + merchRect.height / 2;
        const merchDocCenterY = merchCenterY + scrollY;

        const heroScale = Math.max(0.46, Math.min(0.68, heroRect.width / BASE_PHONE_WIDTH));
        const merchScale = Math.max(0.4, Math.min(0.54, merchRect.width / BASE_PHONE_WIDTH));

        const sArrive = Math.max(120, merchDocCenterY - vh * 0.5);
        const sDepart = sArrive + Math.min(180, vh * 0.22);
        const sFadeEnd = sDepart + Math.min(220, vh * 0.28);

        if (scrollY <= sArrive) {
          const rawT = clamp01(scrollY / Math.max(1, sArrive));
          const t = easeInOutQuart(rawT);
          const ctrlX = Math.max(heroCenterX, merchCenterX) + 22;
          const ctrlY = (heroCenterY + merchCenterY) * 0.5;

          return {
            visible: true,
            interactive: rawT < 0.08,
            screen: 'dashboard',
            x: quadBezier(heroCenterX, ctrlX, merchCenterX, t),
            y: quadBezier(heroCenterY, ctrlY, merchCenterY, t),
            scale: lerp(heroScale, merchScale, t),
            rx: lerp(6, 9, t),
            ry: lerp(-15, 14, t),
            rz: lerp(3, -9, t),
            opacity: 1,
            calloutOpacity: lerp(0.95, 0.78, t),
          };
        }

        if (scrollY <= sDepart) {
          return {
            visible: true,
            interactive: false,
            screen: 'dashboard',
            x: merchCenterX,
            y: merchCenterY,
            scale: merchScale,
            rx: 9,
            ry: 14,
            rz: -9,
            opacity: 1,
            calloutOpacity: 0.78,
          };
        }

        if (scrollY < sFadeEnd) {
          const t = easeOutExpo(clamp01((scrollY - sDepart) / Math.max(1, sFadeEnd - sDepart)));
          return {
            visible: t < 0.98,
            interactive: false,
            screen: 'dashboard',
            x: merchCenterX,
            y: merchCenterY - t * 36,
            scale: lerp(merchScale, merchScale * 0.88, t),
            rx: 9,
            ry: 14,
            rz: -9,
            opacity: 1 - t,
            calloutOpacity: (1 - t) * 0.75,
          };
        }

        return {
          visible: false,
          interactive: false,
          screen: 'dashboard',
          x: merchCenterX,
          y: merchCenterY,
          scale: merchScale,
          rx: 0,
          ry: 0,
          rz: 0,
          opacity: 0,
          calloutOpacity: 0,
        };
      }

      // ================= DESKTOP CONTINUOUS JOURNEY (Hero -> Merchant -> Flow 0..3 -> Simulator) =================
      const heroEl = document.querySelector<HTMLElement>('[data-phone-anchor="hero"]');
      const merchantEl = document.querySelector<HTMLElement>('[data-phone-anchor="merchant"]');
      const simEl = document.querySelector<HTMLElement>('[data-phone-anchor="simulator"]');
      const flowEls = [0, 1, 2, 3].map((i) =>
        document.querySelector<HTMLElement>(`[data-phone-anchor="flow-${i}"]`)
      );

      if (!heroEl || !merchantEl) {
        updateSimulatorReveal(1);
        return null;
      }

      const heroRect = heroEl.getBoundingClientRect();
      const merchRect = merchantEl.getBoundingClientRect();

      const heroCenterX = heroRect.left + heroRect.width / 2;
      const heroCenterY = heroRect.top + heroRect.height / 2;

      const merchCenterX = merchRect.left + merchRect.width / 2;
      const merchCenterY = merchRect.top + merchRect.height / 2;
      const merchDocCenterY = merchCenterY + scrollY;

      const heroScale = Math.max(0.68, Math.min(0.84, heroRect.width / BASE_PHONE_WIDTH));
      const merchantScale = Math.max(0.56, Math.min(0.7, (merchRect.width || 185) / BASE_PHONE_WIDTH));
      const flowScale = 0.92;
      const railX = Math.max(vw - 64, vw * 0.955);
      const railY = vh * 0.54;

      const sHero = 0;
      const sMerchantArrive = Math.max(120, merchDocCenterY - vh * 0.52);
      const sMerchantDepart = sMerchantArrive + Math.min(180, vh * 0.2);

      // Compute anchor milestones for Flow Stages 0..3
      const flowAnchors = flowEls
        .map((el, i) => {
          if (!el) return null;
          const r = el.getBoundingClientRect();
          const cx = r.left + r.width / 2;
          const cy = r.top + r.height / 2;
          const docY = cy + scrollY;
          return {
            idx: i,
            cx,
            cy,
            scrollMark: docY - vh * 0.52,
            ...FLOW_CONFIG[i],
          };
        })
        .filter((item): item is NonNullable<typeof item> => item !== null);

      const firstFlow = flowAnchors[0];
      const lastFlow = flowAnchors[flowAnchors.length - 1];

      // Simulator milestone
      let simCenterX = vw * 0.36;
      let simCenterY = vh * 0.52;
      let simTargetScale = 1.48;
      let sSimDock = (lastFlow ? lastFlow.scrollMark : sMerchantDepart + vh * 2) + vh * 0.9;

      if (simEl) {
        const simRect = simEl.getBoundingClientRect();
        simCenterX = simRect.left + simRect.width / 2;
        simCenterY = simRect.top + simRect.height / 2;
        const simDocTop = simRect.top + scrollY;
        simTargetScale = simRect.width / BASE_PHONE_WIDTH;
        // Finish docking cleanly right as the simulator heading + mode-switcher rest below the navbar
        sSimDock = Math.max(
          (lastFlow ? lastFlow.scrollMark : sMerchantDepart) + 260,
          simDocTop - vh * 0.56
        );
      }

      // ─── STAGE 1: HERO -> MERCHANT HAND ───
      if (scrollY <= sMerchantArrive) {
        const rawT = clamp01((scrollY - sHero) / Math.max(1, sMerchantArrive - sHero));
        const t = easeInOutQuart(rawT);

        const ctrlX = Math.max(heroCenterX, merchCenterX) + 48;
        const ctrlY = (heroCenterY + merchCenterY) * 0.5 - 18;

        updateSimulatorReveal(1);
        return {
          visible: true,
          interactive: rawT < 0.06,
          screen: 'dashboard',
          x: quadBezier(heroCenterX, ctrlX, merchCenterX, t),
          y: quadBezier(heroCenterY, ctrlY, merchCenterY, t),
          scale: lerp(heroScale, merchantScale, t) + Math.sin(t * Math.PI) * 0.035,
          rx: lerp(7, 10, t),
          ry: lerp(-16, 15, t),
          rz: lerp(4, -10, t),
          opacity: 1,
          calloutOpacity: lerp(1, 0.88, t),
        };
      }

      // ─── STAGE 2: DOCKED IN MERCHANT'S HAND ───
      if (scrollY <= sMerchantDepart) {
        updateSimulatorReveal(1);
        return {
          visible: true,
          interactive: false,
          screen: 'dashboard',
          x: merchCenterX,
          y: merchCenterY,
          scale: merchantScale,
          rx: 10,
          ry: 15,
          rz: -10,
          opacity: 1,
          calloutOpacity: 0.88,
        };
      }

      // ─── STAGE 3: GLIDING ALONG RIGHT GUTTER -> ARRIVING AT APP FLOW STAGE 01 (RIGHT) ───
      if (firstFlow) {
        const sFlowApproach = Math.max(sMerchantDepart + 100, firstFlow.scrollMark - vh * 0.52);

        if (scrollY <= sFlowApproach) {
          const rawT = clamp01(
            (scrollY - sMerchantDepart) / Math.max(1, sFlowApproach - sMerchantDepart)
          );
          const leaveT = easeOutExpo(clamp01(rawT * 2.2));

          updateSimulatorReveal(1);
          return {
            visible: true,
            interactive: false,
            screen: 'dashboard',
            x: lerp(merchCenterX, railX, leaveT),
            y: lerp(merchCenterY, railY, leaveT) + Math.sin(rawT * Math.PI * 1.5) * 14,
            scale: lerp(merchantScale, 0.36, leaveT),
            rx: lerp(10, 5, leaveT),
            ry: lerp(15, -22, leaveT),
            rz: lerp(-10, 4, leaveT),
            opacity: lerp(1, 0.85, leaveT),
            calloutOpacity: lerp(0.88, 0, leaveT),
          };
        }

        if (scrollY <= firstFlow.scrollMark) {
          const rawT = clamp01(
            (scrollY - sFlowApproach) / Math.max(1, firstFlow.scrollMark - sFlowApproach)
          );
          const t = easeInOutQuart(rawT);

          updateSimulatorReveal(1);
          return {
            visible: true,
            interactive: false,
            screen: rawT > 0.35 ? firstFlow.screen : 'dashboard',
            x: lerp(railX, firstFlow.cx, t),
            y: lerp(railY, firstFlow.cy, t),
            scale: lerp(0.36, flowScale, t),
            rx: lerp(5, firstFlow.rx, t),
            ry: lerp(-22, firstFlow.ry, t),
            rz: lerp(4, firstFlow.rz, t),
            opacity: lerp(0.85, 1, t),
            calloutOpacity: lerp(0, 1, t),
          };
        }

        // ─── STAGE 4: ALTERNATING RIGHT -> LEFT -> RIGHT -> LEFT ACROSS FLOW 01..04 ───
        for (let i = 0; i < flowAnchors.length - 1; i++) {
          const from = flowAnchors[i];
          const to = flowAnchors[i + 1];

          if (scrollY <= to.scrollMark) {
            const rawT = clamp01(
              (scrollY - from.scrollMark) / Math.max(1, to.scrollMark - from.scrollMark)
            );
            // Brief natural dwell at each stage center (first 16% and last 16% stay poised)
            const dwellT = clamp01((rawT - 0.14) / 0.72);
            const t = easeInOutQuart(dwellT);

            // Arc gently upward as it crosses the center vertical spine
            const ctrlX = (from.cx + to.cx) * 0.5;
            const ctrlY = Math.min(from.cy, to.cy) - 24;

            updateSimulatorReveal(0);
            return {
              visible: true,
              interactive: false,
              screen: dwellT < 0.5 ? from.screen : to.screen,
              x: quadBezier(from.cx, ctrlX, to.cx, t),
              y: quadBezier(from.cy, ctrlY, to.cy, t),
              scale: flowScale + Math.sin(t * Math.PI) * 0.03,
              rx: lerp(from.rx, to.rx, t),
              ry: lerp(from.ry, to.ry, t),
              rz: lerp(from.rz, to.rz, t),
              opacity: 1,
              calloutOpacity: 1 - Math.sin(t * Math.PI) * 0.35,
            };
          }
        }
      }

      // ─── STAGE 5: GLIDING STRAIGHT FROM FLOW STAGE 04 (LEFT) -> WHATSAPP SIMULATOR (LEFT) ───
      if (lastFlow && simEl && scrollY < sSimDock) {
        const rawT = clamp01(
          (scrollY - lastFlow.scrollMark) / Math.max(1, sSimDock - lastFlow.scrollMark)
        );
        // Short dwell at Stage 04 before smoothly descending into the Simulator iPhone
        const moveT = easeInOutQuart(clamp01((rawT - 0.12) / 0.88));

        const ctrlX = (lastFlow.cx + simCenterX) * 0.5 - 24;
        const ctrlY = (lastFlow.cy + simCenterY) * 0.5;

        const handoff = clamp01((rawT - 0.82) / 0.18);
        updateSimulatorReveal(handoff);

        return {
          visible: handoff < 0.98,
          interactive: false,
          screen: lastFlow.screen,
          x: quadBezier(lastFlow.cx, ctrlX, simCenterX, moveT),
          y: quadBezier(lastFlow.cy, ctrlY, simCenterY, moveT),
          scale: lerp(flowScale, simTargetScale, moveT),
          rx: lerp(lastFlow.rx, 0, moveT),
          ry: lerp(lastFlow.ry, 0, moveT),
          rz: lerp(lastFlow.rz, 0, moveT),
          opacity: 1 - handoff,
          calloutOpacity: clamp01(1 - moveT * 1.9),
        };
      }

      // If Foldable Duo mode is active (no simulator iPhone anchor), fade cleanly after Stage 04
      if (lastFlow && !simEl && scrollY < lastFlow.scrollMark + vh * 0.45) {
        const t = easeOutExpo(
          clamp01((scrollY - lastFlow.scrollMark) / (vh * 0.45))
        );
        return {
          visible: t < 0.98,
          interactive: false,
          screen: lastFlow.screen,
          x: lastFlow.cx,
          y: lastFlow.cy - t * 48,
          scale: lerp(flowScale, flowScale * 0.88, t),
          rx: lastFlow.rx,
          ry: lastFlow.ry,
          rz: lastFlow.rz,
          opacity: 1 - t,
          calloutOpacity: 1 - t,
        };
      }

      // ─── STAGE 6: SIMULATOR OWNS THE STAGE (ZERO GHOSTING) ───
      updateSimulatorReveal(1);
      return {
        visible: false,
        interactive: false,
        screen: 'restock',
        x: simCenterX,
        y: simCenterY,
        scale: simTargetScale,
        rx: 0,
        ry: 0,
        rz: 0,
        opacity: 0,
        calloutOpacity: 0,
      };
    };

    const tick = (now: number) => {
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
      lastTime = now;

      const target = targetRef.current;
      if (!target) {
        isLooping = false;
        return;
      }

      const prev = currentRef.current;
      if (!prev || !prev.visible || !target.visible) {
        currentRef.current = { ...target };
        setPose({ ...target });
        isLooping = false;
        return;
      }

      const alpha = 1 - Math.exp(-16 * dt);
      const next: PhonePose = {
        visible: target.visible,
        interactive: target.interactive,
        screen: target.screen,
        x: lerp(prev.x, target.x, alpha),
        y: lerp(prev.y, target.y, alpha),
        scale: lerp(prev.scale, target.scale, alpha),
        rx: lerp(prev.rx, target.rx, alpha),
        ry: lerp(prev.ry, target.ry, alpha),
        rz: lerp(prev.rz, target.rz, alpha),
        opacity: lerp(prev.opacity, target.opacity, alpha),
        calloutOpacity: lerp(prev.calloutOpacity, target.calloutOpacity, alpha),
      };

      const settled =
        Math.abs(next.x - target.x) < 0.25 &&
        Math.abs(next.y - target.y) < 0.25 &&
        Math.abs(next.scale - target.scale) < 0.001 &&
        Math.abs(next.ry - target.ry) < 0.05 &&
        Math.abs(next.opacity - target.opacity) < 0.005;

      if (settled) {
        currentRef.current = { ...target };
        setPose({ ...target });
        isLooping = false;
      } else {
        currentRef.current = next;
        setPose(next);
        rafId = requestAnimationFrame(tick);
      }
    };

    const syncTarget = (immediateSnap = false) => {
      const nextTarget = computeTargetPose();
      if (!nextTarget) return;
      targetRef.current = nextTarget;

      if (immediateSnap || !currentRef.current) {
        currentRef.current = { ...nextTarget };
        setPose({ ...nextTarget });
        return;
      }

      if (!isLooping) {
        isLooping = true;
        lastTime = performance.now();
        rafId = requestAnimationFrame(tick);
      }
    };

    const onScroll = () => syncTarget(false);
    const onResize = () => syncTarget(true);

    syncTarget(true);
    const settleTimer = window.setTimeout(() => syncTarget(true), 220);

    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onResize, { passive: true });

    return () => {
      cancelAnimationFrame(rafId);
      window.clearTimeout(settleTimer);
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onResize);
      updateSimulatorReveal(1);
    };
  }, []);

  if (!pose.visible || pose.opacity <= 0.01) return null;

  return (
    <div
      aria-hidden={!pose.interactive}
      className={`fixed top-0 left-0 z-30 will-change-transform ${
        pose.interactive ? 'pointer-events-auto' : 'pointer-events-none'
      }`}
      style={{
        opacity: pose.opacity,
        transform: `translate3d(${pose.x}px, ${pose.y}px, 0) translate3d(-50%, -50%, 0) scale(${pose.scale})`,
        transformOrigin: 'center center',
      }}
    >
      <BiblioPhone3D
        variant="showcase"
        screen={pose.screen}
        rotation={{ rx: pose.rx, ry: pose.ry, rz: pose.rz }}
        calloutOpacity={pose.calloutOpacity}
        disableHoverTilt={!pose.interactive}
        onClick={pose.interactive ? onOpenWaitlist : undefined}
      />
    </div>
  );
};

export default ScrollPhoneJourney;
