import React, { useState, useRef, useEffect } from 'react';
import {
  MessageSquare,
  ShieldCheck,
  Bike,
  Play,
  Pause,
  Copy,
  Check,
  CheckCheck,
  Sparkles,
  ArrowUpRight,
} from 'lucide-react';
import { Reveal } from './Reveal';

interface BentoFeaturesProps {
  onOpenWaitlist?: () => void;
}

type MiniPhoneTab = 'haggle' | 'escrow' | 'dispatch';

/** Sculptural glossy liquid-metal & ember 3D Biblio emblem */
const SculptedBiblioEmblem: React.FC = () => (
  <div className="relative w-36 h-36 sm:w-44 sm:h-44 flex items-center justify-center select-none">
    <div
      aria-hidden="true"
      className="absolute -bottom-3 w-28 h-7 rounded-full bg-ink-950/15 blur-xl"
    />
    <svg
      viewBox="0 0 180 180"
      className="w-full h-full drop-shadow-[0_20px_30px_rgba(15,17,21,0.18)]"
      fill="none"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id="biblioChrome" x1="18" y1="14" x2="158" y2="168" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#FFFFFF" />
          <stop offset="22%" stopColor="#D8DCE4" />
          <stop offset="42%" stopColor="#1B1F2A" />
          <stop offset="56%" stopColor="#E8552D" />
          <stop offset="70%" stopColor="#FFAE42" />
          <stop offset="84%" stopColor="#F5F7FA" />
          <stop offset="100%" stopColor="#262B38" />
        </linearGradient>

        <linearGradient id="biblioHighlight" x1="32" y1="18" x2="132" y2="144" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0.95" />
          <stop offset="35%" stopColor="#FFFFFF" stopOpacity="0.18" />
          <stop offset="68%" stopColor="#E8552D" stopOpacity="0.45" />
          <stop offset="100%" stopColor="#11131A" stopOpacity="0.8" />
        </linearGradient>

        <radialGradient id="biblioEmberGlow" cx="68%" cy="34%" r="48%">
          <stop offset="0%" stopColor="#FF7A45" stopOpacity="0.9" />
          <stop offset="45%" stopColor="#E8552D" stopOpacity="0.4" />
          <stop offset="100%" stopColor="#0F1115" stopOpacity="0" />
        </radialGradient>

        <clipPath id="biblioBClip">
          <path d="M44 26H104C127 26 143 40 143 60C143 74 134 85 120 89C137 94 148 107 148 124C148 146 130 160 105 160H44C36 160 30 154 30 146V40C30 32 36 26 44 26ZM62 78H97C106 78 112 73 112 65C112 57 106 52 97 52H62V78ZM62 134H101C111 134 117 128 117 120C117 112 111 106 101 106H62V134Z" />
        </clipPath>
      </defs>

      <g clipPath="url(#biblioBClip)">
        <rect x="20" y="16" width="144" height="154" fill="url(#biblioChrome)" />
        <rect x="20" y="16" width="144" height="154" fill="url(#biblioEmberGlow)" />
        <g className="animate-bento-sheen">
          <rect
            x="45"
            y="-10"
            width="46"
            height="210"
            fill="url(#biblioHighlight)"
            opacity="0.7"
          />
        </g>
      </g>

      <path
        d="M44 26H104C127 26 143 40 143 60C143 74 134 85 120 89C137 94 148 107 148 124C148 146 130 160 105 160H44C36 160 30 154 30 146V40C30 32 36 26 44 26ZM62 78H97C106 78 112 73 112 65C112 57 106 52 97 52H62V78ZM62 134H101C111 134 117 128 117 120C117 112 111 106 101 106H62V134Z"
        stroke="rgba(255,255,255,0.65)"
        strokeWidth="1.5"
      />
    </svg>
  </div>
);

/** Glossy Nigerian commerce rail icons for the rotating arc wheel */
const RAIL_BADGES = [
  {
    name: 'WhatsApp',
    bg: 'bg-[#25D366]',
    text: 'text-white',
    content: (
      <svg className="w-7 h-7" viewBox="0 0 24 24" fill="none">
        <path
          d="M17.5 14.39C17.2 14.24 15.73 13.51 15.45 13.41C15.18 13.31 14.98 13.26 14.78 13.56C14.58 13.86 14.01 14.53 13.83 14.73C13.66 14.93 13.48 14.96 13.18 14.81C12.88 14.66 11.91 14.34 10.77 13.32C9.88 12.53 9.28 11.55 9.11 11.25C8.93 10.95 9.09 10.79 9.24 10.64C9.37 10.51 9.53 10.3 9.68 10.13C9.83 9.96 9.88 9.83 9.98 9.63C10.08 9.43 10.03 9.26 9.96 9.11C9.88 8.96 9.28 7.49 9.03 6.89C8.79 6.3 8.55 6.39 8.37 6.38C8.2 6.37 8 6.37 7.8 6.37C7.6 6.75 7.28 6.45 7 6.75C6.73 7.05 5.95 7.78 5.95 9.26C5.95 10.74 7.03 12.17 7.18 12.37C7.33 12.57 9.29 15.59 12.3 16.89C13.02 17.2 13.57 17.38 14.01 17.52C14.73 17.75 15.38 17.72 15.9 17.64C16.48 17.55 17.68 16.91 17.93 16.21C18.18 15.51 18.18 14.91 18.1 14.79C18.03 14.66 17.8 14.54 17.5 14.39Z"
          fill="white"
        />
      </svg>
    ),
  },
  {
    name: 'Paystack',
    bg: 'bg-[#00A8E8]',
    text: 'text-white',
    content: (
      <svg className="w-6 h-6" viewBox="0 0 24 24" fill="none">
        <rect x="3" y="4" width="18" height="3" rx="1.5" fill="white" />
        <rect x="3" y="9" width="14" height="3" rx="1.5" fill="white" />
        <rect x="3" y="14" width="18" height="3" rx="1.5" fill="white" opacity="0.88" />
        <rect x="3" y="19" width="10" height="3" rx="1.5" fill="white" opacity="0.88" />
      </svg>
    ),
  },
  {
    name: 'Kwik',
    bg: 'bg-[#FF6B00]',
    text: 'text-white',
    content: (
      <svg className="w-6 h-6" viewBox="0 0 24 24" fill="none">
        <path d="M13 2L3 14H12L11 22L21 10H12L13 2Z" fill="white" />
      </svg>
    ),
  },
  {
    name: 'Wema',
    bg: 'bg-[#8E0D4B]',
    text: 'text-white',
    content: <span className="font-display font-black text-lg tracking-tight">W</span>,
  },
  {
    name: 'NIBSS',
    bg: 'bg-white border border-ink-950/10',
    text: 'text-ink-950',
    content: <span className="font-mono font-black text-[11px] tracking-tighter text-settled-600">NIBSS</span>,
  },
  {
    name: 'Moniepoint',
    bg: 'bg-[#034EA2]',
    text: 'text-white',
    content: <span className="font-display font-black text-lg tracking-tight">M</span>,
  },
  {
    name: 'Gokada',
    bg: 'bg-[#111317]',
    text: 'text-emerald-400',
    content: <span className="font-display font-black text-lg tracking-tight">G</span>,
  },
  {
    name: 'Groq AI',
    bg: 'bg-[#F54E29]',
    text: 'text-white',
    content: <span className="font-mono font-black text-xs tracking-tight">AI</span>,
  },
];

export const BentoFeatures: React.FC<BentoFeaturesProps> = ({ onOpenWaitlist }) => {
  const [phoneTab, setPhoneTab] = useState<MiniPhoneTab>('haggle');
  const [userInteracted, setUserInteracted] = useState(false);
  const [isPlayingAudio, setIsPlayingAudio] = useState(false);
  const [audioProgress, setAudioProgress] = useState(0);
  const [currentTimeStr, setCurrentTimeStr] = useState('0:00');
  const [durationStr, setDurationStr] = useState('0:15');
  const [copiedVan, setCopiedVan] = useState(false);

  const audioRef = useRef<HTMLAudioElement | null>(null);

  useEffect(() => {
    if (userInteracted) return;
    const order: MiniPhoneTab[] = ['haggle', 'escrow', 'dispatch'];
    const timer = window.setInterval(() => {
      setPhoneTab((prev) => order[(order.indexOf(prev) + 1) % order.length]);
    }, 4800);
    return () => window.clearInterval(timer);
  }, [userInteracted]);

  const formatSecs = (s: number) => {
    const mins = Math.floor(s / 60);
    const secs = Math.floor(s % 60);
    return `${mins}:${secs < 10 ? '0' : ''}${secs}`;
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

  const handleLoadedMetadata = () => {
    if (!audioRef.current || !Number.isFinite(audioRef.current.duration)) return;
    setDurationStr(formatSecs(audioRef.current.duration));
  };

  const handleTimeUpdate = () => {
    if (!audioRef.current) return;
    const current = audioRef.current.currentTime;
    const total = audioRef.current.duration || 15.2;
    setAudioProgress((current / total) * 100);
    setCurrentTimeStr(formatSecs(current));
  };

  const handleAudioEnded = () => {
    setIsPlayingAudio(false);
    setAudioProgress(0);
    setCurrentTimeStr('0:00');
  };

  const handleSeek = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!audioRef.current || !Number.isFinite(audioRef.current.duration)) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    audioRef.current.currentTime = ratio * audioRef.current.duration;
    setAudioProgress(ratio * 100);
    setCurrentTimeStr(formatSecs(audioRef.current.currentTime));
  };

  const handleCopyVan = () => {
    setUserInteracted(true);
    navigator.clipboard?.writeText('9928174520');
    setCopiedVan(true);
    setTimeout(() => setCopiedVan(false), 2000);
  };

  const wheelItems = [...RAIL_BADGES, ...RAIL_BADGES.slice(0, 4)];

  return (
    <section
      id="features"
      className="scroll-mt-24 py-16 sm:py-28 relative bg-paper-50 text-ink-950 border-b border-ink-950/[0.06] overflow-hidden w-full max-w-[100vw]"
    >
      <audio
        ref={audioRef}
        src="/voice-note-demo.m4a"
        onLoadedMetadata={handleLoadedMetadata}
        onTimeUpdate={handleTimeUpdate}
        onEnded={handleAudioEnded}
        preload="metadata"
      />

      <div className="relative max-w-[1160px] mx-auto px-4 sm:px-6">
        {/* Section Header: Sweeps crisply in from the right to settle cleanly on the left */}
        <div className="max-w-xl mb-10 sm:mb-14">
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
              Haggling, voice notes, escrow, and dispatch—built into one quiet engine.
            </p>
          </Reveal>
        </div>

        {/* ================= WARM-HARMONIZED TALLER EXPO-INSPIRED BENTO GRID ================= */}
        {/* Seamless warm paper canvas (#FAF8F4) + warm alabaster tiles (#F1EDE6), hero tile on the RIGHT */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 sm:gap-5 items-stretch">
          {/* LEFT INTERACTIVE STACK (7 cols: Row 1 two tall tiles, Row 2 playable Voice Note + Transcript, Row 3 AI-native banner) */}
          <div className="lg:col-span-7 grid grid-cols-1 sm:grid-cols-2 gap-4 sm:gap-5 order-2 lg:order-1">
            {/* TOP-LEFT TILE: Descending Masked iPhone (Haggle | Escrow | Dispatch) */}
            <Reveal direction="up" distance={24} delay={60} duration={560} className="flex">
              <div className="w-full min-h-[365px] rounded-[28px] bg-[#F1EDE6] border border-ink-950/[0.05] px-5 pt-0 pb-7 flex flex-col justify-between items-center text-center relative overflow-hidden">
                <div className="relative w-full max-w-[272px] mx-auto">
                  {/* Warm alabaster top fade mask matching #F1EDE6 seamlessly */}
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-x-0 top-0 h-14 z-20"
                    style={{
                      background:
                        'linear-gradient(to bottom, #F1EDE6 0%, rgba(241,237,230,0.86) 38%, rgba(241,237,230,0) 100%)',
                    }}
                  />

                  <div className="rounded-b-[34px] border-x-[4px] border-b-[4px] border-[#1A1C21] bg-[#0B0D11] shadow-[0_18px_36px_rgba(15,17,21,0.16)] overflow-hidden pt-11 pb-2.5 px-2.5 flex flex-col justify-between min-h-[228px]">
                    {/* Active Mini Screen */}
                    <div className="flex-1 flex flex-col justify-center px-1 mb-2.5 text-left">
                      {phoneTab === 'haggle' && (
                        <div key="haggle" className="space-y-1.5 animate-screenSwap">
                          <div className="max-w-[85%] rounded-2xl rounded-tl-sm bg-white/10 px-2.5 py-1.5 text-[10px] text-zinc-200 leading-snug">
                            “Abeg cut am to ₦20k sharp sharp.”
                          </div>
                          <div className="max-w-[92%] ml-auto rounded-2xl rounded-tr-sm bg-[#005C4B] px-2.5 py-1.5 text-[10px] text-white leading-snug">
                            <p>“₦23k last + free brush, boss.”</p>
                            <div className="flex items-center justify-end gap-0.5 text-[8px] text-emerald-200/80 mt-0.5">
                              <span>Floor ₦22.5k</span>
                              <CheckCheck className="w-2.5 h-2.5 text-[#53BDEB]" />
                            </div>
                          </div>
                        </div>
                      )}

                      {phoneTab === 'escrow' && (
                        <div key="escrow" className="space-y-1.5 animate-screenSwap">
                          <div className="flex items-center justify-between px-1 text-[9.5px] font-mono text-zinc-400">
                            <span className="text-white font-semibold">Wema Bank VAN</span>
                            <span className="text-emerald-400">29:48</span>
                          </div>
                          <div className="flex items-center justify-between bg-white/[0.08] border border-white/10 rounded-xl px-2.5 py-2">
                            <span className="font-mono text-xs font-bold text-white tracking-wider">
                              9928 1745 20
                            </span>
                            <button
                              type="button"
                              onClick={handleCopyVan}
                              className="text-[10px] font-mono font-semibold text-emerald-400 hover:text-emerald-300 flex items-center gap-1"
                            >
                              {copiedVan ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                              <span>{copiedVan ? 'Done' : 'Copy'}</span>
                            </button>
                          </div>
                          <div className="flex items-center justify-between px-1 text-[9.5px]">
                            <span className="text-zinc-400">Zero fake alerts</span>
                            <span className="font-mono font-bold text-emerald-400">₦540k ✓</span>
                          </div>
                        </div>
                      )}

                      {phoneTab === 'dispatch' && (
                        <div key="dispatch" className="space-y-2 animate-screenSwap">
                          <div className="flex items-center justify-between px-1 text-[10px] font-mono">
                            <span className="font-bold text-white">Kwik #KW-81</span>
                            <span className="text-emerald-400 font-semibold">14m ETA</span>
                          </div>
                          <div className="rounded-xl bg-white/[0.07] border border-white/10 px-3 py-2 space-y-1.5 text-[10px]">
                            <div className="flex items-center gap-2 text-zinc-300">
                              <span className="w-1.5 h-1.5 rounded-full bg-ember-500 flex-shrink-0" />
                              <span className="truncate">Yaba Merchant Hub</span>
                            </div>
                            <div className="flex items-center gap-2 text-white font-semibold">
                              <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 flex-shrink-0" />
                              <span className="truncate">Admiralty Way, Lekki 1</span>
                            </div>
                          </div>
                        </div>
                      )}
                    </div>

                    {/* Frosted Glass iOS Pill Tab Dock */}
                    <div className="grid grid-cols-3 p-1 rounded-full bg-white/[0.11] border border-white/12 backdrop-blur-md">
                      {(
                        [
                          { id: 'haggle', label: 'Haggle', icon: MessageSquare },
                          { id: 'escrow', label: 'Escrow', icon: ShieldCheck },
                          { id: 'dispatch', label: 'Dispatch', icon: Bike },
                        ] as const
                      ).map((tab) => {
                        const Icon = tab.icon;
                        const active = phoneTab === tab.id;
                        return (
                          <button
                            key={tab.id}
                            type="button"
                            onClick={() => {
                              setUserInteracted(true);
                              setPhoneTab(tab.id);
                            }}
                            className={`py-1.5 px-1 rounded-full flex flex-col items-center justify-center gap-0.5 transition-all duration-200 ${
                              active
                                ? 'bg-white/22 text-white shadow-sm'
                                : 'text-zinc-400 hover:text-zinc-200'
                            }`}
                          >
                            <Icon className="w-3 h-3" />
                            <span className="text-[9px] font-medium leading-none">{tab.label}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>

                <div className="pt-5">
                  <p className="text-[15px] sm:text-base font-semibold tracking-[-0.015em] text-ink-950 leading-snug">
                    Haggling, escrow &amp; riders
                    <br />
                    on{' '}
                    <code className="font-mono text-[13px] font-medium bg-ink-950/[0.06] text-ink-950 px-1.5 py-0.5 rounded-md">
                      autopilot
                    </code>{' '}
                    24/7
                  </p>
                </div>
              </div>
            </Reveal>

            {/* TOP-RIGHT TILE: Curved Rotating Wheel of Glossy Nigerian Rail Icons */}
            <Reveal direction="up" distance={24} delay={110} duration={560} className="flex">
              <div className="w-full min-h-[365px] rounded-[28px] bg-[#F1EDE6] border border-ink-950/[0.05] px-6 pt-7 pb-7 flex flex-col justify-between items-center text-center relative overflow-hidden">
                <div className="relative w-full h-[212px] overflow-hidden flex items-start justify-center">
                  {/* Warm alabaster side fades matching #F1EDE6 */}
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-y-0 left-0 w-10 z-20 bg-gradient-to-r from-[#F1EDE6] to-transparent"
                  />
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-y-0 right-0 w-10 z-20 bg-gradient-to-l from-[#F1EDE6] to-transparent"
                  />

                  <div
                    className="relative w-[360px] h-[360px] mt-[34px] flex-shrink-0 animate-bento-orbit"
                    aria-label="Integrated Nigerian commerce rails"
                  >
                    {wheelItems.map((item, idx) => {
                      const angle = (idx / wheelItems.length) * 360;
                      return (
                        <div
                          key={`${item.name}-${idx}`}
                          className="absolute top-1/2 left-1/2 -ml-7 -mt-7"
                          style={{
                            transform: `rotate(${angle}deg) translateY(-150px)`,
                          }}
                        >
                          <div
                            title={item.name}
                            className={`w-14 h-14 rounded-[16px] ${item.bg} ${item.text} flex items-center justify-center shadow-[0_12px_24px_rgba(15,17,21,0.16),inset_0_1px_1px_rgba(255,255,255,0.45)]`}
                          >
                            {item.content}
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  {/* Subtle Centered Upward Pointer Triangle */}
                  <div
                    aria-hidden="true"
                    className="absolute bottom-5 left-1/2 -translate-x-1/2 z-20 w-0 h-0 border-l-[5px] border-l-transparent border-r-[5px] border-r-transparent border-b-[7px] border-b-ink-950/30"
                  />
                </div>

                <div className="pt-2">
                  <p className="text-[15px] sm:text-base font-semibold tracking-[-0.015em] text-ink-950 leading-snug">
                    All Nigerian rails
                    <br />
                    built right in
                  </p>
                </div>
              </div>
            </Reveal>

            {/* ROW 2 WIDE TILE: Uncluttered Editorial Voice-to-Order + Live Transcript Reading */}
            <Reveal direction="up" distance={24} delay={150} duration={560} className="sm:col-span-2 flex">
              <div className="w-full rounded-[28px] bg-[#F1EDE6] border border-ink-950/[0.05] px-6 sm:px-7 py-6 sm:py-7 flex flex-col justify-between gap-5 relative overflow-hidden">
                {/* Clean Sculpted Audio Strip — zero nested box clutter, fine studio waveform */}
                <div className="flex items-center gap-3.5 sm:gap-4">
                  <button
                    type="button"
                    onClick={togglePlayAudio}
                    className={`w-10 h-10 rounded-full flex items-center justify-center flex-shrink-0 transition-all duration-200 active:scale-95 cursor-pointer ${
                      isPlayingAudio
                        ? 'bg-ember-500 text-white shadow-[0_8px_20px_rgba(232,85,45,0.35)]'
                        : 'bg-ink-950 hover:bg-ember-500 text-white shadow-[0_8px_18px_rgba(15,17,21,0.16)]'
                    }`}
                    aria-label={isPlayingAudio ? 'Pause voice note' : 'Play voice note'}
                  >
                    {isPlayingAudio ? (
                      <Pause className="w-3.5 h-3.5 fill-white" />
                    ) : (
                      <Play className="w-3.5 h-3.5 fill-white ml-0.5" />
                    )}
                  </button>

                  <div
                    onClick={handleSeek}
                    className="flex-1 flex items-center justify-between gap-[3px] sm:gap-1 h-9 cursor-pointer group/wave"
                    title="Click to seek voice note"
                  >
                    {[
                      18, 32, 54, 40, 72, 92, 60, 38, 48, 84, 100, 76, 44, 30, 56, 86, 68, 42,
                      64, 94, 78, 50, 34, 62, 88, 70, 46, 28, 58, 82, 96, 66, 44, 52, 74, 48,
                      36, 22,
                    ].map((height, i, arr) => {
                      const barPct = (i / arr.length) * 100;
                      const isPlayed = audioProgress > barPct;
                      return (
                        <span
                          key={i}
                          className={`w-[2.5px] sm:w-[3px] rounded-full transition-colors duration-150 ${
                            isPlayed
                              ? 'bg-ember-500'
                              : isPlayingAudio
                              ? 'bg-ink-950/25'
                              : 'bg-ink-950/20 group-hover/wave:bg-ink-950/30'
                          }`}
                          style={{ height: `${height}%` }}
                        />
                      );
                    })}
                  </div>

                  <span className="text-[11px] font-mono font-medium text-ink-700 tabular-nums pl-1 whitespace-nowrap">
                    {isPlayingAudio ? currentTimeStr : durationStr}
                  </span>
                </div>

                {/* Live Editorial Transcript — highlights spoken segments as audio plays */}
                <p className="text-[14px] sm:text-[15.5px] leading-[1.55] tracking-[-0.01em] font-normal">
                  {(
                    [
                      { text: '“How far bro, abeg help me with ', start: 0, entity: false },
                      { text: 'three bundles of the bone straight hair', start: 22, entity: true },
                      { text: '… put am inside nylon, ship am for me for ', start: 54, entity: false },
                      { text: 'Lag', start: 78, entity: true },
                      { text: '.”', start: 92, entity: false },
                    ] as const
                  ).map((seg, idx) => {
                    const isListening = isPlayingAudio;
                    const reached = audioProgress >= seg.start;
                    const toneClass = isListening
                      ? reached
                        ? seg.entity
                          ? 'text-ink-950 font-semibold'
                          : 'text-ink-700'
                        : 'text-ink-400/75'
                      : seg.entity
                      ? 'text-ink-950 font-semibold'
                      : 'text-ink-400';
                    return (
                      <span key={idx} className={`transition-colors duration-300 ${toneClass}`}>
                        {seg.text}
                      </span>
                    );
                  })}
                </p>

                {/* Quiet Unified Footer matching the Hero tile rhythm */}
                <div className="pt-3.5 border-t border-ink-950/[0.06] flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[14px] sm:text-[15px] font-semibold tracking-[-0.015em] text-ink-950">
                    Voice notes, straight to order
                  </span>
                  <span className="text-[11px] font-mono text-ink-700 flex items-center gap-1.5">
                    <span>3× Bone Straight</span>
                    <span className="text-ink-400">·</span>
                    <span>Lagos</span>
                    <span className="text-ink-400">·</span>
                    <span className="text-settled-600 font-bold">₦540k</span>
                  </span>
                </div>
              </div>
            </Reveal>

            {/* ROW 3 WIDE TILE: Overlapping Tilted Badges + Dreamy Bottom Glow + Status Reach */}
            <Reveal direction="up" distance={24} delay={190} duration={560} className="sm:col-span-2 flex">
              <div className="w-full min-h-[156px] rounded-[28px] bg-[#F1EDE6] border border-ink-950/[0.05] px-6 py-7 flex flex-col items-center justify-center relative overflow-hidden group">
                {/* Soft Dreamy Dual-Tone Bottom Glow */}
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute -bottom-14 left-[6%] w-[46%] h-28 rounded-full bg-settled-600/18 blur-3xl"
                />
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute -bottom-14 right-[6%] w-[46%] h-28 rounded-full bg-ember-500/26 blur-3xl"
                />

                <div className="relative z-10 flex flex-col sm:flex-row items-center justify-center gap-3.5 sm:gap-6 text-center">
                  <span className="text-[15px] sm:text-[17px] font-semibold tracking-[-0.015em] text-ink-950">
                    Powering AI-native
                  </span>

                  <div className="flex items-center -space-x-2.5 py-1">
                    <div className="w-[58px] h-[58px] rounded-[15px] bg-white border border-ink-950/8 shadow-[0_12px_26px_rgba(15,17,21,0.12)] flex flex-col items-center justify-center gap-0.5 -rotate-6 group-hover:-rotate-12 group-hover:-translate-x-1 transition-transform duration-300 ease-[cubic-bezier(0.16,1,0.3,1)]">
                      <Sparkles className="w-4 h-4 text-ink-700" />
                      <span className="font-mono text-[8px] font-semibold text-ink-700 tracking-tight">
                        pidgin-ai
                      </span>
                    </div>

                    <div className="w-[58px] h-[58px] rounded-[15px] bg-ink-950 border border-ember-500/45 shadow-[0_14px_30px_rgba(15,17,21,0.28)] flex flex-col items-center justify-between p-2 rotate-6 group-hover:rotate-12 group-hover:translate-x-1 transition-transform duration-300 ease-[cubic-bezier(0.16,1,0.3,1)]">
                      <span className="self-start font-display font-black text-[10px] text-ember-500 leading-none">
                        B
                      </span>
                      <span className="font-mono text-[10px] font-bold text-white tracking-wider">
                        VAN
                      </span>
                    </div>
                  </div>

                  <span className="text-[15px] sm:text-[17px] font-semibold tracking-[-0.015em] text-ink-950">
                    Lagos stores
                  </span>
                </div>
              </div>
            </Reveal>
          </div>

          {/* RIGHT FULL-HEIGHT TALL HERO TILE (5 cols on desktop — spans all 3 left rows!) */}
          <Reveal
            direction="up"
            distance={24}
            delay={40}
            duration={560}
            className="lg:col-span-5 flex order-1 lg:order-2"
          >
            <div className="w-full min-h-[440px] lg:min-h-[720px] rounded-[28px] bg-[#F1EDE6] border border-ink-950/[0.05] p-8 sm:p-10 flex flex-col items-center justify-between text-center relative overflow-hidden group transition-colors duration-300 hover:bg-[#EDE8DF]">
              {/* Subtle top micro-indicator */}
              <div className="text-[10px] font-mono uppercase tracking-[0.2em] text-ink-400">
                WhatsApp Commerce OS
              </div>

              {/* Centerpiece Sculpted Emblem + Headline + CTA */}
              <div className="my-auto py-8 flex flex-col items-center">
                <div className="mb-9 transform group-hover:-translate-y-1.5 transition-transform duration-500 ease-[cubic-bezier(0.16,1,0.3,1)]">
                  <SculptedBiblioEmblem />
                </div>

                <h3 className="font-display font-extrabold text-3xl sm:text-[36px] tracking-[-0.035em] text-ink-950 leading-none mb-3.5">
                  The Biblio Engine
                </h3>
                <p className="text-ink-700 text-sm sm:text-[15px] leading-relaxed max-w-[270px] mb-8">
                  Built for Nigerian social commerce. Closing WhatsApp deals 24/7.
                </p>

                <button
                  type="button"
                  onClick={() => onOpenWaitlist && onOpenWaitlist()}
                  className="inline-flex items-center gap-2 px-5 py-2.5 rounded-full bg-ink-950 hover:bg-ember-500 text-white text-xs sm:text-[13px] font-semibold shadow-[0_8px_20px_rgba(15,17,21,0.16)] transition-all duration-200 active:scale-[0.97]"
                >
                  <span className="w-4 h-4 rounded-full bg-white/15 flex items-center justify-center font-display font-black text-[10px]">
                    B
                  </span>
                  <span>biblio / early-access</span>
                  <ArrowUpRight className="w-3.5 h-3.5 opacity-80" />
                </button>
              </div>

              {/* Quiet Original Status Reach Footer (zero clutter) */}
              <div className="w-full pt-5 border-t border-ink-950/[0.07] flex items-center justify-between text-[11px] font-mono text-ink-700">
                <span>1,450+ daily Status views</span>
                <span className="text-settled-600 font-bold">+38% lift</span>
              </div>
            </div>
          </Reveal>
        </div>
      </div>
    </section>
  );
};
