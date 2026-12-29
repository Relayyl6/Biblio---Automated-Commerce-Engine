import React, { useState, useRef } from 'react';
import {
  MessageSquare,
  Mic,
  Shield,
  Bike,
  Play,
  Pause,
  Copy,
  Check,
  CheckCheck,
  Clock,
  TrendingUp,
  ChevronLeft,
  ChevronRight,
} from 'lucide-react';
import { Reveal } from './Reveal';

export const BentoFeatures: React.FC = () => {
  const [isPlayingAudio, setIsPlayingAudio] = useState(false);
  const [audioProgress, setAudioProgress] = useState(0);
  const [currentTimeStr, setCurrentTimeStr] = useState('0:00');
  const [copiedVan, setCopiedVan] = useState(false);
  const [activeCardIndex, setActiveCardIndex] = useState(0);

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const carouselRef = useRef<HTMLDivElement | null>(null);

  const bentoTabs = [
    { label: 'Pidgin Haggling', icon: MessageSquare, shortLabel: 'Haggling' },
    { label: 'Voice Notes', icon: Mic, shortLabel: 'Voice Note' },
    { label: 'Paystack Escrow', icon: Shield, shortLabel: 'Escrow' },
    { label: 'Rider Dispatch', icon: Bike, shortLabel: 'Dispatch' },
    { label: 'Status Auto-Poster', icon: TrendingUp, shortLabel: 'Status' },
  ];

  const scrollToCard = (index: number) => {
    setActiveCardIndex(index);
    if (!carouselRef.current) return;
    const card = carouselRef.current.children[index] as HTMLElement;
    if (card) {
      card.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' });
    }
  };

  const handleScroll = () => {
    if (!carouselRef.current) return;
    const scrollLeft = carouselRef.current.scrollLeft;
    const cardWidth = carouselRef.current.children[0]?.clientWidth || 320;
    const newIndex = Math.min(4, Math.max(0, Math.round(scrollLeft / (cardWidth + 14))));
    if (newIndex !== activeCardIndex) {
      setActiveCardIndex(newIndex);
    }
  };

  const togglePlayAudio = () => {
    if (!audioRef.current) return;
    if (isPlayingAudio) {
      audioRef.current.pause();
      setIsPlayingAudio(false);
    } else {
      audioRef.current
        .play()
        .then(() => setIsPlayingAudio(true))
        .catch(console.error);
    }
  };

  const handleTimeUpdate = () => {
    if (!audioRef.current) return;
    const current = audioRef.current.currentTime;
    const total = audioRef.current.duration || 7;
    setAudioProgress((current / total) * 100);
    const mins = Math.floor(current / 60);
    const secs = Math.floor(current % 60);
    setCurrentTimeStr(`${mins}:${secs < 10 ? '0' : ''}${secs}`);
  };

  const handleAudioEnded = () => {
    setIsPlayingAudio(false);
    setAudioProgress(0);
    setCurrentTimeStr('0:00');
  };

  const handleCopyVan = () => {
    navigator.clipboard?.writeText('9928174520');
    setCopiedVan(true);
    setTimeout(() => setCopiedVan(false), 2000);
  };

  return (
    <section
      id="features"
      className="scroll-mt-24 py-14 sm:py-24 relative bg-paper-50 text-ink-950 paper-pattern border-b border-ink-950/8 overflow-hidden w-full max-w-[100vw]"
    >
      <div className="relative max-w-6xl mx-auto px-4 sm:px-6">
        {/* Section Header: Sweeps crisply in from the right to settle cleanly on the left */}
        <div className="max-w-xl mb-8 sm:mb-14">
          <h2 className="text-3xl sm:text-4xl lg:text-5xl font-black tracking-tight text-ink-950 leading-[1.06] mb-3">
            <Reveal direction="right" distance={135} scale={1} delay={0} duration={620}>
              <span className="block">Everything your store</span>
            </Reveal>
            <Reveal direction="right" distance={175} scale={1} delay={85} duration={620}>
              <span className="block">needs on autopilot.</span>
            </Reveal>
          </h2>
          <Reveal direction="right" distance={115} scale={1} delay={155} duration={620}>
            <p className="text-ink-700 text-sm sm:text-base leading-relaxed">
              Haggling, verified payments, and rider dispatch—handled automatically.
            </p>
          </Reveal>
        </div>

        {/* Mobile-Only Feature Carousel Navigation Toolbar */}
        <div className="md:hidden flex flex-col gap-2.5 mb-4">
          <div className="flex items-center gap-1.5 overflow-x-auto pb-1 scrollbar-none -mx-4 px-4">
            {bentoTabs.map((tab, idx) => {
              const Icon = tab.icon;
              const isActive = activeCardIndex === idx;
              return (
                <button
                  key={idx}
                  onClick={() => scrollToCard(idx)}
                  className={`flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold whitespace-nowrap transition-all duration-200 flex-shrink-0 ${
                    isActive
                      ? 'bg-ink-950 text-white shadow-sm'
                      : 'bg-white text-ink-700 border border-ink-950/8'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  <span>{tab.shortLabel}</span>
                </button>
              );
            })}
          </div>

          <div className="flex items-center justify-between px-1 text-xs text-ink-400">
            <span className="font-mono text-[10px]">
              <span className="text-ember-600 font-bold">{activeCardIndex + 1}</span> / 5 •{' '}
              {bentoTabs[activeCardIndex].label}
            </span>
            <div className="flex items-center gap-1">
              <button
                onClick={() => activeCardIndex > 0 && scrollToCard(activeCardIndex - 1)}
                disabled={activeCardIndex === 0}
                className="w-7 h-7 rounded-full bg-white border border-ink-950/8 flex items-center justify-center text-ink-700 disabled:opacity-30"
                aria-label="Previous feature"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <button
                onClick={() => activeCardIndex < 4 && scrollToCard(activeCardIndex + 1)}
                disabled={activeCardIndex === 4}
                className="w-7 h-7 rounded-full bg-white border border-ink-950/8 flex items-center justify-center text-ink-700 disabled:opacity-30"
                aria-label="Next feature"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>

        {/* Clean, Low-Clutter Bento Grid */}
        <div
          ref={carouselRef}
          onScroll={handleScroll}
          className="flex md:grid overflow-x-auto md:overflow-x-visible snap-x snap-mandatory md:snap-none md:grid-cols-2 lg:grid-cols-3 gap-4 sm:gap-5 pb-4 md:pb-0 -mx-4 px-4 sm:mx-0 sm:px-0 scrollbar-none items-stretch"
        >
          {/* CARD 1: Pidgin Haggling (Span 2 cols on lg) */}
          <Reveal
            direction="up"
            distance={28}
            delay={40}
            duration={560}
            className="w-[88vw] max-w-[360px] md:w-auto md:max-w-none flex-shrink-0 md:flex-shrink snap-center lg:col-span-2 flex"
          >
            <div className="w-full rounded-2xl sm:rounded-3xl bg-white border border-ink-950/8 p-5 sm:p-7 flex flex-col justify-between shadow-elev-1 hover:shadow-elev-2 hover:border-ember-500/30 transition-all duration-200">
              <div className="mb-5">
                <div className="flex items-center justify-between mb-3">
                  <div className="w-9 h-9 rounded-xl bg-ember-50 text-ember-600 flex items-center justify-center">
                    <MessageSquare className="w-4 h-4" />
                  </div>
                  <span className="text-[11px] font-mono text-ink-400">Pidgin &amp; English</span>
                </div>
                <h3 className="text-xl font-bold text-ink-950 tracking-tight mb-1">
                  Pidgin Price Bargaining
                </h3>
                <p className="text-ink-700 text-xs sm:text-sm">
                  Haggles naturally while locking your minimum margin.
                </p>
              </div>

              {/* Clean Minimal WhatsApp Exchange */}
              <div className="rounded-2xl bg-[#EFEAE2] border border-ink-950/8 p-4 space-y-2.5">
                <div className="flex justify-start">
                  <div className="max-w-[82%] rounded-2xl rounded-tl-sm bg-white px-3.5 py-2 text-xs text-ink-950 shadow-sm">
                    “Abeg cut am to <span className="font-bold">₦20,000</span> for 2 pairs.”
                  </div>
                </div>

                <div className="flex justify-end">
                  <div className="max-w-[85%] rounded-2xl rounded-tr-sm bg-[#D9FDD3] px-3.5 py-2 text-xs text-[#111B21] shadow-sm">
                    <p>“Boss, ₦20k go bite capital! ₦23,000 last + free shoe brush.”</p>
                    <div className="flex items-center justify-end gap-1 text-[9px] text-emerald-800 mt-0.5">
                      <span>10:42 AM</span>
                      <CheckCheck className="w-3 h-3 text-[#53BDEB]" />
                    </div>
                  </div>
                </div>

                <div className="pt-2 border-t border-black/10 flex items-center justify-between text-[11px] font-mono">
                  <span className="text-ink-700">Floor ₦22.5k</span>
                  <span className="text-settled-600 font-bold">Closed ₦23k ✓</span>
                </div>
              </div>
            </div>
          </Reveal>

          {/* CARD 2: Voice Note Orders */}
          <Reveal
            direction="up"
            distance={28}
            delay={100}
            duration={560}
            className="w-[88vw] max-w-[360px] md:w-auto md:max-w-none flex-shrink-0 md:flex-shrink snap-center flex"
          >
            <div className="w-full rounded-2xl sm:rounded-3xl bg-white border border-ink-950/8 p-5 sm:p-7 flex flex-col justify-between shadow-elev-1 hover:shadow-elev-2 hover:border-ember-500/30 transition-all duration-200">
              <div className="mb-5">
                <div className="flex items-center justify-between mb-3">
                  <div className="w-9 h-9 rounded-xl bg-teal-50 text-teal-600 flex items-center justify-center">
                    <Mic className="w-4 h-4" />
                  </div>
                  <span className="text-[11px] font-mono text-ink-400">1.4s Audio</span>
                </div>
                <h3 className="text-xl font-bold text-ink-950 tracking-tight mb-1">
                  Voice-to-Order
                </h3>
                <p className="text-ink-700 text-xs sm:text-sm">
                  Extracts items &amp; addresses from Nigerian voice notes.
                </p>
              </div>

              <div className="rounded-2xl bg-paper-50 border border-ink-950/8 p-3.5 space-y-3">
                <audio
                  ref={audioRef}
                  src="/voice-note-demo.mp3"
                  onTimeUpdate={handleTimeUpdate}
                  onEnded={handleAudioEnded}
                  preload="auto"
                />

                {/* Playable Waveform */}
                <div className="flex items-center gap-3 bg-white p-2.5 rounded-xl border border-ink-950/8">
                  <button
                    type="button"
                    onClick={togglePlayAudio}
                    className="w-8 h-8 rounded-full bg-ember-500 hover:bg-ember-600 text-white flex items-center justify-center flex-shrink-0 transition-transform active:scale-95 cursor-pointer"
                    aria-label={isPlayingAudio ? 'Pause voice note' : 'Play voice note'}
                  >
                    {isPlayingAudio ? (
                      <Pause className="w-3.5 h-3.5 fill-white" />
                    ) : (
                      <Play className="w-3.5 h-3.5 fill-white ml-0.5" />
                    )}
                  </button>

                  <div className="flex-1 flex items-center gap-1 h-5">
                    {[35, 65, 90, 45, 100, 70, 50, 85, 95, 60, 40, 75, 90, 55, 70].map(
                      (height, i, arr) => {
                        const barPercent = (i / arr.length) * 100;
                        const isPlayed = audioProgress > barPercent;
                        return (
                          <span
                            key={i}
                            className={`flex-1 rounded-full transition-all duration-200 ${
                              isPlayed
                                ? 'bg-ember-500'
                                : isPlayingAudio
                                ? 'bg-ember-500/40'
                                : 'bg-ink-400/30'
                            }`}
                            style={{ height: `${height}%` }}
                          />
                        );
                      }
                    )}
                  </div>

                  <span className="text-[11px] text-ember-600 font-mono font-bold tabular-nums">
                    {isPlayingAudio ? currentTimeStr : '0:07'}
                  </span>
                </div>

                {/* Single-Row Parsed Result */}
                <div className="flex items-center justify-between px-1 text-xs">
                  <div className="min-w-0">
                    <div className="font-bold text-ink-950 truncate">Bone Straight 30&quot;</div>
                    <div className="text-[11px] text-ink-400">2 Bundles • Ikeja GRA</div>
                  </div>
                  <span className="font-mono font-bold text-settled-600 tabular-nums">₦360k</span>
                </div>
              </div>
            </div>
          </Reveal>

          {/* CARD 3: Paystack VAN Escrow */}
          <Reveal
            direction="up"
            distance={28}
            delay={60}
            duration={560}
            className="w-[88vw] max-w-[360px] md:w-auto md:max-w-none flex-shrink-0 md:flex-shrink snap-center flex"
          >
            <div className="w-full rounded-2xl sm:rounded-3xl bg-white border border-ink-950/8 p-5 sm:p-7 flex flex-col justify-between shadow-elev-1 hover:shadow-elev-2 hover:border-ember-500/30 transition-all duration-200">
              <div className="mb-5">
                <div className="flex items-center justify-between mb-3">
                  <div className="w-9 h-9 rounded-xl bg-cyan-50 text-cyan-600 flex items-center justify-center">
                    <Shield className="w-4 h-4" />
                  </div>
                  <span className="text-[11px] font-mono text-ink-400">Anti-Fraud</span>
                </div>
                <h3 className="text-xl font-bold text-ink-950 tracking-tight mb-1">
                  Paystack VAN Escrow
                </h3>
                <p className="text-ink-700 text-xs sm:text-sm">
                  One-time accounts per order. Zero fake alerts.
                </p>
              </div>

              <div className="rounded-2xl bg-paper-50 border border-ink-950/8 p-4 space-y-3">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-bold text-ink-950">Wema Bank</span>
                  <span className="flex items-center gap-1 text-[11px] text-settled-600 font-mono">
                    <Clock className="w-3 h-3" />
                    29:48
                  </span>
                </div>

                <div className="flex items-center justify-between bg-white rounded-xl px-3.5 py-2.5 border border-ink-950/8">
                  <span className="font-mono text-base font-bold text-ink-950 tracking-wider">
                    9928 1745 20
                  </span>
                  <button
                    onClick={handleCopyVan}
                    className="px-2.5 py-1 rounded-lg bg-paper-100 hover:bg-paper-200 text-[11px] text-ink-950 font-medium flex items-center gap-1 transition-colors"
                  >
                    {copiedVan ? (
                      <>
                        <Check className="w-3 h-3 text-settled-600" />
                        <span className="text-settled-600 font-bold">Copied</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3 h-3 text-ink-700" />
                        <span>Copy</span>
                      </>
                    )}
                  </button>
                </div>
              </div>
            </div>
          </Reveal>

          {/* CARD 4: 1-Click Dispatch */}
          <Reveal
            direction="up"
            distance={28}
            delay={120}
            duration={560}
            className="w-[88vw] max-w-[360px] md:w-auto md:max-w-none flex-shrink-0 md:flex-shrink snap-center flex"
          >
            <div className="w-full rounded-2xl sm:rounded-3xl bg-white border border-ink-950/8 p-5 sm:p-7 flex flex-col justify-between shadow-elev-1 hover:shadow-elev-2 hover:border-ember-500/30 transition-all duration-200">
              <div className="mb-5">
                <div className="flex items-center justify-between mb-3">
                  <div className="w-9 h-9 rounded-xl bg-amber-50 text-amber-600 flex items-center justify-center">
                    <Bike className="w-4 h-4" />
                  </div>
                  <span className="text-[11px] font-mono text-ink-400">Auto-Summon</span>
                </div>
                <h3 className="text-xl font-bold text-ink-950 tracking-tight mb-1">
                  1-Click Dispatch
                </h3>
                <p className="text-ink-700 text-xs sm:text-sm">
                  Books the nearest Kwik rider once payment clears.
                </p>
              </div>

              <div className="rounded-2xl bg-paper-50 border border-ink-950/8 p-4 space-y-3">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-bold text-ink-950">Kwik #KW-81</span>
                  <span className="text-settled-600 text-[11px] font-mono font-bold">14m ETA</span>
                </div>

                <div className="relative pl-4 space-y-1.5 text-xs before:absolute before:left-1.5 before:top-2 before:bottom-2 before:w-0.5 before:bg-paper-200">
                  <div className="relative text-ink-700">
                    <span className="absolute -left-[14px] top-1.5 w-2 h-2 rounded-full bg-amber-500" />
                    Yaba Hub
                  </div>
                  <div className="relative font-semibold text-ink-950">
                    <span className="absolute -left-[14px] top-1.5 w-2 h-2 rounded-full bg-settled-600" />
                    Admiralty Way, Lekki 1
                  </div>
                </div>
              </div>
            </div>
          </Reveal>

          {/* CARD 5: Status Auto-Poster */}
          <Reveal
            direction="up"
            distance={28}
            delay={180}
            duration={560}
            className="w-[88vw] max-w-[360px] md:w-auto md:max-w-none flex-shrink-0 md:flex-shrink snap-center flex"
          >
            <div className="w-full rounded-2xl sm:rounded-3xl bg-white border border-ink-950/8 p-5 sm:p-7 flex flex-col justify-between shadow-elev-1 hover:shadow-elev-2 hover:border-ember-500/30 transition-all duration-200">
              <div className="mb-5">
                <div className="flex items-center justify-between mb-3">
                  <div className="w-9 h-9 rounded-xl bg-emerald-50 text-emerald-600 flex items-center justify-center">
                    <TrendingUp className="w-4 h-4" />
                  </div>
                  <span className="text-[11px] font-mono text-ink-400">Daily Reach</span>
                </div>
                <h3 className="text-xl font-bold text-ink-950 tracking-tight mb-1">
                  Status Auto-Poster
                </h3>
                <p className="text-ink-700 text-xs sm:text-sm">
                  Posts 9:16 product stories at Lagos peak hours.
                </p>
              </div>

              <div className="rounded-2xl bg-paper-50 border border-ink-950/8 p-4 space-y-2.5">
                <div className="bg-white p-3 rounded-xl border border-ink-950/8 flex items-center justify-between">
                  <div>
                    <div className="text-[10px] text-ink-400 font-mono">DAILY VIEWS</div>
                    <div className="text-lg font-bold text-ink-950 tabular-nums">1,450+</div>
                  </div>
                  <div className="text-right">
                    <div className="text-[10px] text-ink-400 font-mono">ORDERS</div>
                    <div className="text-lg font-bold text-settled-600 font-mono tabular-nums">
                      +38%
                    </div>
                  </div>
                </div>
                <div className="text-[11px] text-ink-400 font-mono text-center">
                  8 AM • 1 PM • 7 PM
                </div>
              </div>
            </div>
          </Reveal>
        </div>
      </div>
    </section>
  );
};
