import React from 'react';
import { ArrowUpRight, Mail } from 'lucide-react';
import { Reveal } from './Reveal';

interface FooterProps {
  onOpenWaitlist?: (phone?: string) => void;
}

export const Footer: React.FC<FooterProps> = ({ onOpenWaitlist }) => {
  const handleBackToTop = () => {
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  return (
    <footer
      className="relative w-full min-h-[100svh] flex flex-col text-white overflow-x-clip"
      style={{
        background:
          'linear-gradient(180deg, #080201 0%, #240703 24%, #6E1A08 58%, #C43A16 84%, #E8552D 100%)',
      }}
    >
      {/* Subtle architectural sheen */}
      <div
        className="absolute inset-0 pointer-events-none opacity-25"
        style={{
          background:
            'radial-gradient(ellipse 80% 45% at 50% 0%, rgba(255,255,255,0.06) 0%, transparent 70%)',
        }}
      />

      {/* Full-viewport flex column: pt clears the floating navbar at y=0, justify-between fills 100svh cleanly */}
      <div className="relative z-10 flex-1 flex flex-col justify-between w-full max-w-[1440px] mx-auto px-6 sm:px-10 lg:px-14 pt-28 sm:pt-32 lg:pt-32 pb-6 sm:pb-8">
        {/* Top Row: Headline & CTA Left + Asymmetric Staggered Editorial Link Groups Right */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-8 items-start">
          {/* Left CTA Block */}
          <Reveal direction="left" distance={28} duration={560} className="lg:col-span-5 flex flex-col items-start">
            <h2 className="font-display font-bold text-3xl sm:text-4xl lg:text-[42px] tracking-[-0.03em] leading-[1.06] text-white max-w-md mb-3">
              Need help with Biblio?
            </h2>
            <p className="text-sm sm:text-base text-white/75 leading-relaxed max-w-sm mb-5 sm:mb-6">
              Reach out about Lagos Batch 1 access, setup, or your WhatsApp store.
            </p>

            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={() => onOpenWaitlist && onOpenWaitlist()}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-white text-ink-950 hover:bg-paper-50 font-semibold text-sm transition-all duration-150 shadow-lg active:scale-[0.97]"
              >
                <span>Join early access</span>
                <ArrowUpRight className="w-4 h-4" />
              </button>

              <a
                href="mailto:yemuelinc@gmail.com"
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-white/10 hover:bg-white/18 text-white font-medium text-sm border border-white/20 transition-all duration-150 backdrop-blur-sm"
              >
                <span>Email support</span>
                <Mail className="w-4 h-4" />
              </a>
            </div>
          </Reveal>

          {/* Right: Intentionally Staggered / Scattered Architectural Navigation Clusters */}
          <Reveal
            direction="up"
            distance={24}
            delay={90}
            duration={560}
            className="lg:col-span-7 grid grid-cols-2 sm:grid-cols-12 gap-x-6 gap-y-8"
          >
            {/* Cluster 01 — Explore (Top-left aligned) */}
            <div className="col-span-1 sm:col-span-4 border-t border-white/15 pt-3">
              <div className="flex items-center justify-between text-[10px] font-mono uppercase tracking-[0.18em] text-white/50 mb-3">
                <span>Pages</span>
                <span>01</span>
              </div>
              <ul className="space-y-2 text-sm text-white/80">
                <li>
                  <a href="#" className="hover:text-white hover:translate-x-0.5 inline-block transition-all">
                    Home
                  </a>
                </li>
                <li>
                  <a href="#features" className="hover:text-white hover:translate-x-0.5 inline-block transition-all">
                    Capabilities
                  </a>
                </li>
                <li>
                  <a href="#app-flow" className="hover:text-white hover:translate-x-0.5 inline-block transition-all">
                    Order flow
                  </a>
                </li>
                <li>
                  <a href="#simulator" className="hover:text-white hover:translate-x-0.5 inline-block transition-all">
                    Live demo
                  </a>
                </li>
                <li>
                  <a href="#faq" className="hover:text-white hover:translate-x-0.5 inline-block transition-all">
                    FAQs
                  </a>
                </li>
              </ul>
            </div>

            {/* Cluster 02 — Product (Stepped lower for airy editorial rhythm) */}
            <div className="col-span-1 sm:col-span-4 sm:mt-7 border-t border-white/15 pt-3">
              <div className="flex items-center justify-between text-[10px] font-mono uppercase tracking-[0.18em] text-white/50 mb-3">
                <span>Biblio</span>
                <span>02</span>
              </div>
              <ul className="space-y-2 text-sm text-white/80">
                <li>
                  <a href="#features" className="hover:text-white hover:translate-x-0.5 inline-block transition-all">
                    Pidgin haggling
                  </a>
                </li>
                <li>
                  <a href="#features" className="hover:text-white hover:translate-x-0.5 inline-block transition-all">
                    Voice notes
                  </a>
                </li>
                <li>
                  <a href="#features" className="hover:text-white hover:translate-x-0.5 inline-block transition-all">
                    Paystack escrow
                  </a>
                </li>
                <li>
                  <a href="#features" className="hover:text-white hover:translate-x-0.5 inline-block transition-all">
                    Rider dispatch
                  </a>
                </li>
              </ul>
            </div>

            {/* Cluster 03 — Direct Contact (Offset subtly between 01 & 02) */}
            <div className="col-span-2 sm:col-span-4 sm:mt-3 border-t border-white/15 pt-3">
              <div className="flex items-center justify-between text-[10px] font-mono uppercase tracking-[0.18em] text-white/50 mb-3">
                <span>Direct</span>
                <span>03</span>
              </div>
              <ul className="grid grid-cols-2 sm:grid-cols-1 gap-x-4 gap-y-2 text-sm text-white/80">
                <li>
                  <a
                    href="https://wa.me/2349064982841"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 hover:text-white transition-colors"
                  >
                    <span>WhatsApp</span>
                    <ArrowUpRight className="w-3 h-3 opacity-60" />
                  </a>
                </li>
                <li>
                  <a
                    href="mailto:yemuelinc@gmail.com"
                    className="hover:text-white transition-colors break-all sm:break-normal"
                  >
                    yemuelinc@gmail.com
                  </a>
                </li>
                <li>
                  <a href="#faq" className="hover:text-white transition-colors">
                    Privacy policy
                  </a>
                </li>
                <li className="text-white/55 font-mono text-xs pt-0.5">Yaba, Lagos</li>
              </ul>
            </div>
          </Reveal>
        </div>

        {/* Monumental Uppercase BIBLIO Wordmark */}
        <Reveal direction="up" distance={34} delay={110} duration={600} className="w-full my-auto py-2 sm:py-3">
          <div className="w-full flex items-center justify-center overflow-hidden">
            <span
              className="block w-full text-center font-display font-black uppercase text-white select-none leading-[0.82] tracking-[-0.045em]"
              style={{
                fontSize: 'clamp(5.2rem, min(25vw, 30svh), 24rem)',
              }}
              aria-label="BIBLIO"
            >
              BIBLIO
            </span>
          </div>
        </Reveal>

        {/* Minimal Bottom Bar */}
        <div className="pt-2 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs sm:text-sm text-white/80">
          <div>
            © {new Date().getFullYear()} Biblio Technologies Ltd. Built in Lagos, Nigeria.
          </div>
          <button
            type="button"
            onClick={handleBackToTop}
            className="hover:text-white transition-colors font-medium"
          >
            Back to top
          </button>
        </div>
      </div>
    </footer>
  );
};
