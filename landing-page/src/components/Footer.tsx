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
      <div className="relative z-10 flex-1 flex flex-col justify-between w-full max-w-[1440px] mx-auto px-6 sm:px-10 lg:px-14 pt-28 sm:pt-32 lg:pt-36 pb-6 sm:pb-8">
        {/* Top Row: Headline & CTA Left + 3 Clean Link Columns Right */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-10">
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
                href="mailto:support@biblio.africa"
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-white/10 hover:bg-white/18 text-white font-medium text-sm border border-white/20 transition-all duration-150 backdrop-blur-sm"
              >
                <span>Email support</span>
                <Mail className="w-4 h-4" />
              </a>
            </div>
          </Reveal>

          {/* Right 3 Clean Link Columns (No Pricing links) */}
          <Reveal
            direction="up"
            distance={24}
            delay={90}
            duration={560}
            className="lg:col-span-7 grid grid-cols-2 sm:grid-cols-3 gap-6 sm:gap-8 lg:justify-items-end"
          >
            {/* Col 1: Pages */}
            <div>
              <h4 className="text-sm font-semibold text-white mb-3">Pages</h4>
              <ul className="space-y-2 text-sm text-white/75">
                <li>
                  <a href="#" className="hover:text-white transition-colors">
                    Home
                  </a>
                </li>
                <li>
                  <a href="#features" className="hover:text-white transition-colors">
                    Capabilities
                  </a>
                </li>
                <li>
                  <a href="#simulator" className="hover:text-white transition-colors">
                    Live demo
                  </a>
                </li>
                <li>
                  <a href="#how-it-works" className="hover:text-white transition-colors">
                    How it works
                  </a>
                </li>
                <li>
                  <a href="#faq" className="hover:text-white transition-colors">
                    FAQs
                  </a>
                </li>
              </ul>
            </div>

            {/* Col 2: Biblio */}
            <div>
              <h4 className="text-sm font-semibold text-white mb-3">Biblio</h4>
              <ul className="space-y-2 text-sm text-white/75">
                <li>
                  <a href="#features" className="hover:text-white transition-colors">
                    Pidgin haggling
                  </a>
                </li>
                <li>
                  <a href="#features" className="hover:text-white transition-colors">
                    Voice notes
                  </a>
                </li>
                <li>
                  <a href="#features" className="hover:text-white transition-colors">
                    Paystack escrow
                  </a>
                </li>
                <li>
                  <a href="#features" className="hover:text-white transition-colors">
                    Rider dispatch
                  </a>
                </li>
                <li>
                  <a href="#features" className="hover:text-white transition-colors">
                    Status stories
                  </a>
                </li>
              </ul>
            </div>

            {/* Col 3: Contact */}
            <div className="col-span-2 sm:col-span-1">
              <h4 className="text-sm font-semibold text-white mb-3">Contact</h4>
              <ul className="space-y-2 text-sm text-white/75">
                <li>
                  <a
                    href="https://wa.me/2349064982841"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="hover:text-white transition-colors"
                  >
                    WhatsApp
                  </a>
                </li>
                <li>
                  <a href="#faq" className="hover:text-white transition-colors">
                    Privacy policy
                  </a>
                </li>
                <li>
                  <a
                    href="mailto:support@biblio.africa"
                    className="hover:text-white transition-colors break-all sm:break-normal"
                  >
                    support@biblio.africa
                  </a>
                </li>
                <li className="text-white/60">Yaba, Lagos</li>
              </ul>
            </div>
          </Reveal>
        </div>

        {/* Monumental Uppercase BIBLIO Wordmark */}
        <Reveal direction="up" distance={34} delay={110} duration={600} className="w-full my-auto py-2 sm:py-4">
          <div className="w-full flex items-center justify-center overflow-hidden">
            <span
              className="block w-full text-center font-display font-black uppercase text-white select-none leading-[0.82] tracking-[-0.045em]"
              style={{
                fontSize: 'clamp(5.4rem, min(25vw, 31svh), 24rem)',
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
