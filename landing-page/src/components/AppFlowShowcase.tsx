import React, { useEffect, useRef, useState } from 'react';
import { ArrowUpRight } from 'lucide-react';
import { BiblioPhone3D, PhoneScreenMode } from './BiblioPhone3D';
import { Reveal } from './Reveal';

interface FlowStep {
  id: PhoneScreenMode;
  number: string;
  shortLabel: string;
  title: string;
  description: string;
  metric: string;
  rotation: { rx: number; ry: number; rz: number };
}

const FLOW_STEPS: FlowStep[] = [
  {
    id: 'negotiate',
    number: '01',
    shortLabel: 'Haggle',
    title: 'Closes Pidgin & voice DMs.',
    description:
      'Transcribes Nigerian voice notes, counters lowballs, and protects your floor price automatically.',
    metric: '1.2s reply',
    rotation: { rx: 6, ry: -16, rz: 3 },
  },
  {
    id: 'escrow',
    number: '02',
    shortLabel: 'Escrow',
    title: 'Zero fake bank alerts.',
    description:
      'Generates a one-time Wema Bank account per order—only real NIBSS funds mark it paid.',
    metric: '100% verified',
    rotation: { rx: 7, ry: 16, rz: -3 },
  },
  {
    id: 'dispatch',
    number: '03',
    shortLabel: 'Dispatch',
    title: 'Dispatches riders on payment.',
    description:
      'Summons the nearest Kwik bike the moment escrow clears and texts live tracking PINs.',
    metric: '14m ETA',
    rotation: { rx: 5, ry: -15, rz: 3 },
  },
  {
    id: 'restock',
    number: '04',
    shortLabel: 'Inventory',
    title: 'Syncs stock & Status drops.',
    description:
      'Deducts paid SKUs in real time and auto-posts 9:16 catalog stories at peak hours.',
    metric: '+38% orders',
    rotation: { rx: 7, ry: 14, rz: -2 },
  },
];

interface AppFlowShowcaseProps {
  onOpenWaitlist?: () => void;
}

/**
 * Pure, low-clutter Swiss editorial walkthrough:
 * - Zero boxes, zero backgrounds, zero bullet walls.
 * - Alternating Left / Right stages separated by a single clean hairline.
 * - Desktop: single ScrollPhoneJourney 3D phone physically crosses the center line per stage
 *   and glides straight down into the WhatsApp Simulator below.
 * - Mobile: borderless sticky 3D phone updates live as alternating text rows scroll beneath.
 */
export const AppFlowShowcase: React.FC<AppFlowShowcaseProps> = ({
  onOpenWaitlist,
}) => {
  const [activeIndex, setActiveIndex] = useState(0);
  const mobileStepRefs = useRef<Array<HTMLDivElement | null>>([]);

  useEffect(() => {
    const observers: IntersectionObserver[] = [];

    mobileStepRefs.current.forEach((node, idx) => {
      if (!node) return;
      const obs = new IntersectionObserver(
        (entries) => {
          entries.forEach((entry) => {
            if (entry.isIntersecting) {
              setActiveIndex(idx);
            }
          });
        },
        {
          rootMargin: '-38% 0px -42% 0px',
          threshold: 0.05,
        }
      );
      obs.observe(node);
      observers.push(obs);
    });

    return () => observers.forEach((obs) => obs.disconnect());
  }, []);

  const scrollToMobileStep = (idx: number) => {
    setActiveIndex(idx);
    const el = mobileStepRefs.current[idx];
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  };

  const activeStep = FLOW_STEPS[activeIndex];

  return (
    <section
      id="app-flow"
      className="scroll-mt-24 py-16 sm:py-24 bg-paper-50 border-b border-ink-950/8 relative w-full overflow-x-clip"
    >
      <div className="max-w-6xl mx-auto px-5 sm:px-6">
        {/* Concise Editorial Intro */}
        <Reveal direction="up" distance={20} duration={520} className="max-w-xl mb-10 sm:mb-16">
          <h2 className="text-3xl sm:text-4xl lg:text-5xl font-black tracking-tight text-ink-950 leading-[1.06] mb-2.5">
            From DM to bank alert.
          </h2>
          <p className="text-ink-700 text-sm sm:text-base">
            Follow one live order across every screen.
          </p>
        </Reveal>

        {/* ================= MOBILE STICKY 3D STAGE + CLEAN ALTERNATING ROWS (< lg) ================= */}
        <div className="lg:hidden">
          <div className="sticky top-16 z-20 -mx-5 px-5 pt-2 pb-3 mb-4 bg-paper-50/92 backdrop-blur-xl border-b border-ink-950/10">
            <div className="flex items-center justify-between border-b border-ink-950/10 mb-2">
              {FLOW_STEPS.map((step, idx) => {
                const isActive = idx === activeIndex;
                return (
                  <button
                    key={step.id}
                    type="button"
                    onClick={() => scrollToMobileStep(idx)}
                    className={`pb-2 text-[11px] font-mono transition-colors relative ${
                      isActive ? 'text-ink-950 font-bold' : 'text-ink-400'
                    }`}
                  >
                    <span>
                      {step.number} {step.shortLabel}
                    </span>
                    {isActive && (
                      <span className="absolute left-0 right-0 -bottom-[1px] h-[2px] bg-ember-500" />
                    )}
                  </button>
                );
              })}
            </div>

            <div className="relative h-[284px] flex items-center justify-center overflow-visible">
              <div className="scale-[0.54] origin-center">
                <BiblioPhone3D
                  variant="showcase"
                  screen={activeStep.id}
                  rotation={activeStep.rotation}
                  disableHoverTilt
                />
              </div>
            </div>
          </div>

          <div className="divide-y divide-ink-950/10">
            {FLOW_STEPS.map((step, idx) => {
              const isRight = idx % 2 === 1;
              return (
                <div
                  key={step.id}
                  ref={(el) => {
                    mobileStepRefs.current[idx] = el;
                  }}
                  onClick={() => setActiveIndex(idx)}
                  className={`py-8 ${isRight ? 'text-right' : 'text-left'}`}
                >
                  <div
                    className={`flex items-center justify-between gap-3 mb-2.5 text-[11px] font-mono whitespace-nowrap ${
                      isRight ? 'flex-row-reverse' : ''
                    }`}
                  >
                    <span className="font-bold tracking-[0.14em] uppercase text-ember-600">
                      {step.number} / {step.shortLabel}
                    </span>
                    <span className="text-settled-600 font-bold">{step.metric}</span>
                  </div>

                  <h3 className="text-2xl font-extrabold tracking-tight text-ink-950 leading-tight mb-2">
                    {step.title}
                  </h3>
                  <p className="text-sm text-ink-700 leading-relaxed max-w-[320px] inline-block">
                    {step.description}
                  </p>
                </div>
              );
            })}
          </div>
        </div>

        {/* ================= DESKTOP BOX-FREE ALTERNATING LEFT / RIGHT DIVIDED BY A SINGLE LINE (lg+) ================= */}
        <div className="hidden lg:block relative">
          <div
            aria-hidden="true"
            className="pointer-events-none absolute top-0 bottom-0 left-1/2 -translate-x-1/2 w-px bg-ink-950/12"
          />

          <div className="divide-y divide-ink-950/10">
            {FLOW_STEPS.map((step, idx) => {
              const textOnLeft = idx % 2 === 0;
              return (
                <div
                  key={step.id}
                  className="grid grid-cols-12 items-center min-h-[500px] py-14 relative"
                >
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 w-2.5 h-2.5 rounded-full bg-paper-50 border-2 border-ember-500 z-10"
                  />

                  {textOnLeft ? (
                    <>
                      <Reveal
                        direction="left"
                        distance={24}
                        duration={540}
                        className="col-span-6 pr-16"
                      >
                        <div className="flex items-center justify-between mb-4 pb-2.5 border-b border-ink-950/10 text-xs font-mono">
                          <span className="font-bold tracking-[0.16em] uppercase text-ember-600">
                            {step.number} — {step.shortLabel}
                          </span>
                          <span className="font-bold text-settled-600">{step.metric}</span>
                        </div>

                        <h3 className="text-3xl xl:text-4xl font-extrabold tracking-tight text-ink-950 leading-[1.1] mb-3">
                          {step.title}
                        </h3>
                        <p className="text-base text-ink-700 leading-relaxed max-w-md">
                          {step.description}
                        </p>
                      </Reveal>

                      <div className="col-span-6 pl-16 flex items-center justify-center">
                        <div
                          data-phone-anchor={`flow-${idx}`}
                          className="w-[278px] h-[510px] pointer-events-none"
                          aria-hidden="true"
                        />
                      </div>
                    </>
                  ) : (
                    <>
                      <div className="col-span-6 pr-16 flex items-center justify-center">
                        <div
                          data-phone-anchor={`flow-${idx}`}
                          className="w-[278px] h-[510px] pointer-events-none"
                          aria-hidden="true"
                        />
                      </div>

                      <Reveal
                        direction="right"
                        distance={24}
                        duration={540}
                        className="col-span-6 pl-16"
                      >
                        <div className="flex items-center justify-between mb-4 pb-2.5 border-b border-ink-950/10 text-xs font-mono">
                          <span className="font-bold tracking-[0.16em] uppercase text-ember-600">
                            {step.number} — {step.shortLabel}
                          </span>
                          <span className="font-bold text-settled-600">{step.metric}</span>
                        </div>

                        <h3 className="text-3xl xl:text-4xl font-extrabold tracking-tight text-ink-950 leading-[1.1] mb-3">
                          {step.title}
                        </h3>
                        <p className="text-base text-ink-700 leading-relaxed max-w-md">
                          {step.description}
                        </p>
                      </Reveal>
                    </>
                  )}
                </div>
              );
            })}
          </div>
        </div>

        {onOpenWaitlist && (
          <div className="pt-10 sm:pt-14 flex justify-center">
            <button
              type="button"
              onClick={onOpenWaitlist}
              className="inline-flex items-center gap-2 px-6 py-3 rounded-full bg-ink-950 hover:bg-ember-500 text-white text-sm font-semibold transition-all duration-200 shadow-elev-2 active:scale-[0.98]"
            >
              <span>Put Biblio on your WhatsApp</span>
              <ArrowUpRight className="w-4 h-4" />
            </button>
          </div>
        )}
      </div>
    </section>
  );
};

export default AppFlowShowcase;
