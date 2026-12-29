import React, { useEffect, useState } from 'react';
import { Menu, X, ArrowUpRight, ChevronRight } from 'lucide-react';

interface NavbarProps {
  onOpenWaitlist: () => void;
}

const BiblioMark: React.FC = () => (
  <div className="w-7 h-7 rounded-[9px] bg-gradient-to-br from-[#F0643C] to-[#C93B17] flex items-center justify-center shadow-[0_3px_10px_rgba(232,85,45,0.32),inset_0_1px_0.5px_rgba(255,255,255,0.35)] flex-shrink-0 group-hover:scale-105 transition-transform duration-200 ease-[cubic-bezier(0.16,1,0.3,1)]">
    <svg className="w-3.5 h-3.5 text-white" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M6.5 4.5H13.2C15.85 4.5 17.75 6.05 17.75 8.35C17.75 9.95 16.8 11.15 15.35 11.65C17.25 12.15 18.5 13.6 18.5 15.6C18.5 18.2 16.35 19.75 13.45 19.75H6.5V4.5ZM10.1 10.6H12.7C13.75 10.6 14.4 10.05 14.4 9.15C14.4 8.25 13.75 7.7 12.7 7.7H10.1V10.6ZM10.1 16.55H13.05C14.2 16.55 14.95 15.95 14.95 14.95C14.95 13.95 14.2 13.4 13.05 13.4H10.1V16.55Z"
        fill="currentColor"
      />
    </svg>
  </div>
);

export const Navbar: React.FC<NavbarProps> = ({ onOpenWaitlist }) => {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const [overDark, setOverDark] = useState(false);

  const navLinks = [
    { label: 'Capabilities', href: '#features' },
    { label: 'Simulator', href: '#simulator' },
    { label: 'How it works', href: '#how-it-works' },
    { label: 'FAQ', href: '#faq' },
  ];

  useEffect(() => {
    const handleScroll = () => {
      setScrolled(window.scrollY > 24);
      const footer = document.querySelector('footer');
      if (footer) {
        const rect = footer.getBoundingClientRect();
        setOverDark(rect.top < 76);
      } else {
        setOverDark(false);
      }
    };

    handleScroll();
    window.addEventListener('scroll', handleScroll, { passive: true });
    window.addEventListener('resize', handleScroll, { passive: true });
    return () => {
      window.removeEventListener('scroll', handleScroll);
      window.removeEventListener('resize', handleScroll);
    };
  }, []);

  return (
    <header className="fixed top-3 sm:top-4 left-0 right-0 z-50 flex justify-center px-4 sm:px-6 pointer-events-none">
      <div className="w-full max-w-[820px] relative pointer-events-auto">
        {/* Compact Sculpted Frosted Glass Capsule (adapts seamlessly over light paper & dark footer) */}
        <nav
          className={`w-full rounded-full pl-2.5 pr-2 sm:pl-3 sm:pr-2 py-1.5 flex items-center justify-between transition-all duration-300 ease-[cubic-bezier(0.16,1,0.3,1)] backdrop-blur-xl ${
            overDark
              ? 'bg-[#120604]/75 border border-white/15 shadow-[0_12px_36px_rgba(0,0,0,0.42)] text-white'
              : scrolled
              ? 'bg-white/86 border border-ink-950/10 shadow-[0_10px_32px_rgba(15,17,21,0.09),0_1px_2px_rgba(15,17,21,0.04)] text-ink-950'
              : 'bg-white/72 border border-ink-950/[0.08] shadow-[0_4px_20px_rgba(15,17,21,0.05)] text-ink-950'
          }`}
          style={{
            WebkitBackdropFilter: 'blur(20px) saturate(1.7)',
            backdropFilter: 'blur(20px) saturate(1.7)',
          }}
        >
          {/* Left: Clean Brand Lockup */}
          <a href="#" className="flex items-center gap-2 group flex-shrink-0 pl-0.5">
            <BiblioMark />
            <span
              className={`font-display font-extrabold text-[15px] tracking-[-0.03em] leading-none transition-colors duration-200 ${
                overDark ? 'text-white' : 'text-ink-950'
              }`}
            >
              BIBLIO
            </span>
          </a>

          {/* Center: Clean Navigation Links */}
          <div className="hidden md:flex items-center gap-1">
            {navLinks.map((link) => (
              <a
                key={link.href}
                href={link.href}
                className={`px-3 py-1.5 rounded-full text-[13px] font-medium transition-all duration-150 ${
                  overDark
                    ? 'text-white/75 hover:text-white hover:bg-white/10'
                    : 'text-ink-700 hover:text-ink-950 hover:bg-ink-950/[0.05]'
                }`}
              >
                {link.label}
              </a>
            ))}
          </div>

          {/* Right: Crisp Single-Layer Primary CTA (Desktop) */}
          <div className="hidden sm:flex items-center flex-shrink-0">
            <button
              onClick={onOpenWaitlist}
              className={`group inline-flex items-center gap-1.5 pl-4 pr-3 py-2 rounded-full text-xs font-semibold tracking-[-0.01em] transition-all duration-200 ease-[cubic-bezier(0.16,1,0.3,1)] active:scale-[0.97] ${
                overDark
                  ? 'bg-white text-ink-950 hover:bg-paper-50 shadow-sm'
                  : 'bg-ink-950 text-white hover:bg-ember-500 shadow-[0_2px_10px_rgba(15,17,21,0.14)] hover:shadow-[0_6px_18px_rgba(232,85,45,0.28)]'
              }`}
            >
              <span>Get early access</span>
              <ArrowUpRight className="w-3.5 h-3.5 transition-transform duration-200 group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
            </button>
          </div>

          {/* Mobile Right: Compact CTA + Menu Toggle */}
          <div className="flex sm:hidden items-center gap-1.5">
            <button
              onClick={onOpenWaitlist}
              className={`inline-flex items-center gap-1 px-3.5 py-1.5 rounded-full text-xs font-semibold transition-all active:scale-95 ${
                overDark ? 'bg-white text-ink-950' : 'bg-ink-950 text-white'
              }`}
            >
              <span>Early access</span>
              <ArrowUpRight className="w-3 h-3" />
            </button>
            <button
              onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
              className={`w-8 h-8 rounded-full flex items-center justify-center transition-colors ${
                overDark
                  ? 'bg-white/10 text-white hover:bg-white/15'
                  : 'bg-ink-950/[0.06] text-ink-950 hover:bg-ink-950/10'
              }`}
              aria-label="Toggle Navigation Menu"
            >
              {mobileMenuOpen ? <X className="w-4 h-4" /> : <Menu className="w-4 h-4" />}
            </button>
          </div>
        </nav>

        {/* Mobile Dropdown Menu Card */}
        {mobileMenuOpen && (
          <div
            className={`sm:hidden absolute top-full left-0 right-0 mt-2 p-2.5 rounded-2xl border shadow-elev-3 flex flex-col gap-1 animate-modalPop backdrop-blur-xl ${
              overDark
                ? 'bg-[#120604]/92 border-white/15 text-white'
                : 'bg-white/95 border-ink-950/10 text-ink-950'
            }`}
          >
            {navLinks.map((link) => (
              <a
                key={link.href}
                href={link.href}
                onClick={() => setMobileMenuOpen(false)}
                className={`flex items-center justify-between px-3.5 py-2.5 rounded-xl text-xs font-medium transition-colors ${
                  overDark
                    ? 'text-white/85 hover:text-white hover:bg-white/10'
                    : 'text-ink-700 hover:text-ink-950 hover:bg-paper-100'
                }`}
              >
                <span>{link.label}</span>
                <ChevronRight className="w-3.5 h-3.5 opacity-50" />
              </a>
            ))}
            <div className={`pt-2 mt-1 border-t ${overDark ? 'border-white/10' : 'border-ink-950/8'}`}>
              <button
                onClick={() => {
                  setMobileMenuOpen(false);
                  onOpenWaitlist();
                }}
                className="w-full flex items-center justify-center gap-1.5 py-2.5 rounded-xl bg-ember-500 hover:bg-ember-600 text-white text-xs font-bold transition-colors"
              >
                <span>Get early access</span>
                <ArrowUpRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}
      </div>
    </header>
  );
};
