import React from 'react';
import { ArrowDown, ArrowUpRight } from 'lucide-react';
import { Reveal } from './Reveal';

interface HeroProps {
  onOpenWaitlist: (phone?: string) => void;
}

const UNSPLASH_MERCHANT_PHOTO =
  'https://images.unsplash.com/photo-1655682597128-2b10c079cf83?auto=format&fit=crop&w=2200&q=85';

export const Hero: React.FC<HeroProps> = ({ onOpenWaitlist }) => {
  return (
    <section className="relative w-full overflow-x-clip bg-paper-50 text-ink-950">
      {/* ================= FIRST VIEWPORT PANE (100svh on mobile & desktop) ================= */}
      {/* Single editorial hero screen visible before scrolling to the Unsplash merchant photo */}
      <div className="relative w-full min-h-[100svh] flex flex-col justify-between pt-20 sm:pt-28 lg:pt-32 pb-5 sm:pb-10">
        {/* Subtle dotted paper pattern fading smoothly into pure white at the bottom edge */}
        <div
          className="absolute inset-0 pointer-events-none paper-pattern"
          style={{
            maskImage: 'linear-gradient(to bottom, black 68%, transparent 100%)',
            WebkitMaskImage: 'linear-gradient(to bottom, black 68%, transparent 100%)',
          }}
        />
        <div
          className="absolute inset-x-0 bottom-0 h-28 sm:h-36 pointer-events-none"
          style={{
            background: 'linear-gradient(to bottom, rgba(250,248,244,0) 0%, #FFFFFF 100%)',
          }}
        />

        {/* ===== MOBILE / TABLET STEPPED STAIRCASE HERO (< lg) — TRANSLATES EXACT DESKTOP TYPOGRAPHY ===== */}
        <div className="lg:hidden relative z-10 flex-1 flex flex-col justify-between w-full max-w-xl mx-auto px-5 pt-2 pb-1">
          {/* Upper-Left Stacked "Your / business" */}
          <Reveal direction="left" distance={24} duration={520} immediate>
            <h1 className="hero-stagger-title font-black text-ink-950 text-[52px] xs:text-[58px] sm:text-[74px] tracking-tight leading-[0.86] select-none text-left">
              <span className="block">Your</span>
              <span className="block">business</span>
            </h1>
          </Reveal>

          {/* Centerpiece Live 3D Phone Anchor (glides cleanly down to the merchant's hand on scroll) */}
          <div className="my-1 flex items-center justify-center">
            <div
              data-phone-anchor="hero-mobile"
              className="w-[144px] h-[256px] sm:w-[178px] sm:h-[316px] pointer-events-none"
              aria-hidden="true"
            />
          </div>

          {/* Lower-Right Stepped "Biblio is your business's unpaid employee." + "runs itself." */}
          <div className="space-y-3">
            <Reveal direction="right" distance={20} delay={90} duration={500} immediate className="flex justify-end">
              <p className="text-ink-950 text-[13px] sm:text-base font-medium leading-snug border-l-2 border-ember-500 pl-3 max-w-[235px] sm:max-w-[280px] text-left">
                Biblio is your business&apos;s unpaid employee.
              </p>
            </Reveal>

            <Reveal direction="right" distance={28} delay={130} duration={540} immediate>
              <h1 className="hero-stagger-title font-black text-ink-950 text-[52px] xs:text-[58px] sm:text-[74px] tracking-tight leading-[0.86] text-right select-none">
                runs <span className="text-ember-500">itself.</span>
              </h1>
            </Reveal>

            {/* Compact Action Bar */}
            <Reveal direction="up" distance={14} delay={170} duration={500} immediate className="pt-2 flex items-center gap-2.5">
              <button
                type="button"
                onClick={() => onOpenWaitlist()}
                className="flex-1 inline-flex items-center justify-center gap-1.5 py-2.5 px-4 rounded-full bg-ink-950 hover:bg-ember-500 text-white text-xs sm:text-sm font-semibold shadow-elev-2 transition-all active:scale-[0.98]"
              >
                <span>Reserve your store</span>
                <ArrowUpRight className="w-3.5 h-3.5" />
              </button>
              <a
                href="#app-flow"
                className="inline-flex items-center justify-center py-2.5 px-4 rounded-full bg-white border border-ink-950/12 text-ink-950 text-xs sm:text-sm font-semibold shadow-elev-1 active:scale-[0.98]"
              >
                See flow
              </a>
            </Reveal>
          </div>
        </div>

        {/* ===== DESKTOP EDITORIAL STEPPED TYPOGRAPHY COMPOSITION (lg+) ===== */}
        <div className="hidden lg:flex relative z-10 flex-1 flex-col justify-center w-full max-w-[1400px] mx-auto px-5 sm:px-8 lg:px-10">
          <div className="w-full space-y-6">
            {/* Upper Row: Stacked "Your / business" Left + Clean Dedicated 3D Phone Anchor Center + Description Right */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-center">
              <Reveal direction="left" distance={36} duration={580} immediate className="lg:col-span-5">
                <h1 className="hero-stagger-title font-black text-ink-950 lg:text-[116px] xl:text-[138px] tracking-tight leading-[0.88] select-none">
                  <span className="block">Your</span>
                  <span className="block">business</span>
                </h1>
              </Reveal>

              {/* Dedicated non-overlapping anchor slot for the 3D scroll-choreographed phone on desktop */}
              <div className="lg:col-span-3 flex items-center justify-center">
                <div
                  data-phone-anchor="hero"
                  className="w-[216px] h-[390px] pointer-events-none"
                  aria-hidden="true"
                />
              </div>

              <Reveal
                direction="right"
                distance={24}
                delay={110}
                duration={560}
                immediate
                className="lg:col-span-4 lg:self-end lg:pb-6 flex lg:justify-end"
              >
                <div className="max-w-[300px] text-ink-950 text-base sm:text-lg font-medium tracking-[-0.01em] leading-snug border-l-2 border-ember-500 pl-4">
                  Biblio is your business&apos;s unpaid employee.
                </div>
              </Reveal>
            </div>

            {/* Lower Row: Stepped "runs itself." pushed cleanly to the right */}
            <div className="w-full flex justify-end pt-1">
              <Reveal direction="right" distance={40} delay={160} duration={600} immediate>
                <h1 className="hero-stagger-title font-black text-ink-950 lg:text-[116px] xl:text-[138px] tracking-tight leading-[0.88] text-right select-none">
                  runs <span className="text-ember-500">itself.</span>
                </h1>
              </Reveal>
            </div>
          </div>
        </div>

        {/* Quiet bottom scroll cue anchoring the first viewport */}
        <Reveal
          direction="up"
          distance={14}
          delay={220}
          duration={520}
          immediate
          className="relative z-10 w-full max-w-[1400px] mx-auto px-5 sm:px-8 lg:px-10 pt-3 flex items-center justify-between text-xs text-ink-400"
        >
          <span className="font-mono text-[10px] sm:text-[11px] tracking-wide">
            Lagos • Built for WhatsApp commerce
          </span>
          <a
            href="#merchant-showcase"
            className="inline-flex items-center gap-1.5 font-mono text-[10px] sm:text-[11px] text-ink-700 hover:text-ember-500 transition-colors"
          >
            <span>Scroll</span>
            <ArrowDown className="w-3.5 h-3.5 animate-bounce" />
          </a>
        </Reveal>
      </div>

      {/* ================= FULL-WIDTH UNSPLASH MERCHANT SHOWCASE (BELOW FIRST FOLD) ================= */}
      <div className="relative w-full bg-white">
        <div
          id="merchant-showcase"
          className="relative w-full aspect-[4/3] sm:aspect-[16/9] lg:aspect-[21/9] min-h-[440px] max-h-[720px] overflow-hidden bg-white"
        >
          <img
            src={UNSPLASH_MERCHANT_PHOTO}
            alt="African textile merchant arranging Ankara fabrics at her market stall (Photo by Iwaria Inc. on Unsplash)"
            className="w-full h-full object-cover object-[center_28%]"
          />

          {/* Top linear gradient: reveals smoothly from pure white above into the real photograph */}
          <div
            className="absolute inset-x-0 top-0 h-[42%] pointer-events-none"
            style={{
              background:
                'linear-gradient(to bottom, #FFFFFF 0%, rgba(255,255,255,0.88) 20%, rgba(255,255,255,0.42) 52%, rgba(255,255,255,0) 100%)',
            }}
          />

          {/* Desktop Merchant Hand Anchor Target */}
          <div
            data-phone-anchor="merchant"
            className="hidden lg:block absolute left-[59%] top-[53%] -translate-x-1/2 -translate-y-1/2 w-[180px] h-[330px] pointer-events-none"
            aria-hidden="true"
          />

          {/* Mobile Merchant Hand Anchor Target */}
          <div
            data-phone-anchor="merchant-mobile"
            className="lg:hidden absolute left-[66%] top-[48%] -translate-x-1/2 -translate-y-1/2 w-[132px] h-[238px] pointer-events-none"
            aria-hidden="true"
          />

          {/* Subtle Warm Gradient Overlay at bottom for clean photo caption */}
          <div className="absolute inset-x-0 bottom-0 h-[32%] bg-gradient-to-t from-ink-950/60 via-ink-950/15 to-transparent pointer-events-none" />

          {/* Minimal, box-free photo caption */}
          <div className="absolute bottom-4 sm:bottom-6 inset-x-0 pointer-events-none z-20">
            <div className="max-w-[1400px] mx-auto px-5 sm:px-8 lg:px-10 flex items-center justify-between text-[11px] font-mono text-white/85">
              <span className="flex items-center gap-2">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
                Adeola Fabrics • Balogun Market, Lagos
              </span>
              <span className="hidden sm:inline text-white/65">
                24/7 WhatsApp Autonomy
              </span>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
};
