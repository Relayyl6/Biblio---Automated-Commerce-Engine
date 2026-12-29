import React, { useState } from 'react';
import {
  Check,
  CheckCheck,
  ShieldCheck,
  TrendingUp,
  Bike,
  User,
  Sparkles,
  Mic,
  Building,
  MapPin,
  Package,
  Clock,
  Eye,
} from 'lucide-react';

export type PhoneScreenMode =
  | 'dashboard'
  | 'negotiate'
  | 'escrow'
  | 'dispatch'
  | 'restock';

export interface BiblioPhone3DProps {
  /**
   * "hero"     = Compact angled 3D phone
   * "showcase" = Full-scale interactive 3D phone mockup
   */
  variant?: 'hero' | 'showcase';
  /** Active screen rendered inside the 3D phone */
  screen?: PhoneScreenMode;
  /** Optional external 3D rotation override (used by ScrollPhoneJourney or AppFlowShowcase) */
  rotation?: { rx: number; ry: number; rz: number };
  /** Hide outer floating callout badges (e.g. when morphing tightly into the simulator chassis) */
  calloutOpacity?: number;
  /** Disable hover tilt when scroll choreography drives rotation */
  disableHoverTilt?: boolean;
  /** Optional click handler (e.g. open waitlist modal) */
  onClick?: () => void;
  className?: string;
}

const CALLOUT_COPY: Record<
  PhoneScreenMode,
  {
    topTitle: string;
    topSub: string;
    topTag: string;
    accent: string;
    bottomTitle: string;
    bottomSub: string;
  }
> = {
  dashboard: {
    topTitle: 'WhatsApp • New Order',
    topSub: '2× Ankara Wax Fabric • Lekki 1',
    topTag: 'now',
    accent: '#25D366',
    bottomTitle: 'Floor Protected',
    bottomSub: '1.4s Pidgin Close',
  },
  negotiate: {
    topTitle: 'Voice Note Parsed',
    topSub: '“Cut am to ₦37k” → Countered ₦38.5k',
    topTag: '1.2s',
    accent: '#25D366',
    bottomTitle: 'Margin Locked',
    bottomSub: '+₦6,500 profit kept',
  },
  escrow: {
    topTitle: 'NIBSS Bank Match',
    topSub: '₦38,500 cleared • Zero fake alerts',
    topTag: 'verified',
    accent: '#14865B',
    bottomTitle: 'VAN Escrow Active',
    bottomSub: 'Wema Bank 30m lock',
  },
  dispatch: {
    topTitle: 'Kwik Bike Summoned',
    topSub: 'Rider Tunde B. • Pickup PIN 4829',
    topTag: '14m ETA',
    accent: '#E8552D',
    bottomTitle: 'Auto-Dispatched',
    bottomSub: 'SMS sent to buyer',
  },
  restock: {
    topTitle: 'Status Auto-Posted',
    topSub: '9:16 catalog story live at 7:00 PM',
    topTag: '1.4k views',
    accent: '#25D366',
    bottomTitle: 'Low Stock Alert',
    bottomSub: 'Ankara Wax • 4 left',
  },
};

export const BiblioPhone3D: React.FC<BiblioPhone3DProps> = ({
  variant = 'showcase',
  screen = 'dashboard',
  rotation,
  calloutOpacity = 1,
  disableHoverTilt = false,
  onClick,
  className = '',
}) => {
  const isHero = variant === 'hero';
  const defaultTilt = {
    rx: isHero ? 8 : 6,
    ry: isHero ? -18 : -16,
    rz: isHero ? 5 : 2,
  };
  const [hoverTilt, setHoverTilt] = useState(defaultTilt);
  const [hovered, setHovered] = useState(false);

  const activeTilt = rotation ?? hoverTilt;
  const callout = CALLOUT_COPY[screen];

  const handleMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    if (disableHoverTilt || rotation) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const px = (e.clientX - rect.left) / rect.width - 0.5;
    const py = (e.clientY - rect.top) / rect.height - 0.5;
    setHoverTilt({
      rx: Math.max(-14, Math.min(14, -py * 18 + (isHero ? 5 : 4))),
      ry: Math.max(-26, Math.min(18, px * 26 + (isHero ? -12 : -10))),
      rz: isHero ? 3 : 1,
    });
  };

  const handleMouseLeave = () => {
    setHovered(false);
    if (!disableHoverTilt && !rotation) {
      setHoverTilt(defaultTilt);
    }
  };

  const rotMagnitude = Math.min(
    1,
    (Math.abs(activeTilt.rx) + Math.abs(activeTilt.ry)) / 22
  );
  const edgeOffsetX = (activeTilt.ry <= 0 ? 1 : -1) * 7 * rotMagnitude;
  const edgeOffsetY = 5 * rotMagnitude;

  const renderScreenContent = () => {
    switch (screen) {
      case 'negotiate':
        return (
          <div key="negotiate" className="flex-1 flex flex-col justify-between p-3.5 -mt-2 animate-screenSwap">
            <div className="space-y-2">
              {/* Customer Voice Note Bubble */}
              <div className="rounded-2xl rounded-tl-sm bg-white border border-ink-950/8 p-2.5 shadow-sm">
                <div className="flex items-center gap-2 mb-1.5">
                  <div className="w-6 h-6 rounded-full bg-ember-500 text-white flex items-center justify-center flex-shrink-0">
                    <Mic className="w-3 h-3" />
                  </div>
                  <div className="flex-1 flex items-center gap-0.5 h-3.5">
                    {[40, 85, 55, 100, 65, 90, 45, 75, 60, 85, 50, 70].map((h, i) => (
                      <span
                        key={i}
                        className="flex-1 rounded-full bg-ember-500/75"
                        style={{ height: `${h}%` }}
                      />
                    ))}
                  </div>
                  <span className="text-[9px] font-mono text-ink-400">0:11</span>
                </div>
                <p className="text-[10px] text-ink-700 italic leading-snug">
                  “Abeg cut Jordan 4 to ₦37k sharp sharp.”
                </p>
              </div>

              {/* Biblio Pidgin Counter Bubble */}
              <div className="rounded-2xl rounded-tr-sm bg-[#D9FDD3] border border-settled-600/15 p-2.5 ml-4 shadow-sm">
                <p className="text-[10px] text-ink-950 leading-snug font-medium">
                  “Oga mi, ₦37k go bite capital! ₦38,500 last + free shoe brush.”
                </p>
                <div className="flex items-center justify-end gap-1 mt-1 text-[8px] text-settled-600 font-mono">
                  <span>1.2s</span>
                  <CheckCheck className="w-3 h-3 text-[#34B7F1]" />
                </div>
              </div>

              {/* Spacer for floating Z-callout */}
              <div className="h-[52px]" />

              {/* Live Floor Price Guardrail */}
              <div className="rounded-2xl bg-white border border-ink-950/8 p-2.5 shadow-sm space-y-1.5">
                <div className="flex items-center justify-between text-[9px] font-mono">
                  <span className="text-ink-400 uppercase font-bold">Floor Guardrail</span>
                  <span className="text-settled-600 font-bold">₦38,000 MIN</span>
                </div>
                <div className="w-full h-2 rounded-full bg-paper-200 overflow-hidden flex">
                  <div className="w-[74%] h-full bg-settled-600 rounded-full" />
                </div>
                <div className="flex items-center justify-between text-[9px] text-ink-700 font-mono">
                  <span>Buyer: ₦37k</span>
                  <span className="font-bold text-ink-950">Closed: ₦38.5k</span>
                </div>
              </div>
            </div>

            <div className="mt-2 rounded-xl bg-ink-950 text-white px-3 py-2 flex items-center justify-between">
              <span className="text-[10px] text-zinc-300 font-medium">Auto-Close Rate</span>
              <span className="text-xs font-mono font-bold text-emerald-400">85% Deals</span>
            </div>
          </div>
        );

      case 'escrow':
        return (
          <div key="escrow" className="flex-1 flex flex-col justify-between p-3.5 -mt-2 animate-screenSwap">
            <div className="space-y-2.5">
              {/* Dedicated Virtual Account Card */}
              <div className="rounded-2xl bg-white border border-ink-950/8 p-3 shadow-sm space-y-2">
                <div className="flex items-center justify-between">
                  <span className="flex items-center gap-1 text-[10px] font-bold text-ink-950">
                    <Building className="w-3 h-3 text-settled-600" />
                    Wema Bank VAN
                  </span>
                  <span className="flex items-center gap-1 text-[9px] font-mono font-bold text-ember-600">
                    <Clock className="w-2.5 h-2.5" />
                    29:42
                  </span>
                </div>

                <div className="rounded-xl bg-paper-50 border border-ink-950/8 px-3 py-2 flex items-center justify-between">
                  <div>
                    <div className="text-[8px] font-mono uppercase text-ink-400">One-Time Account</div>
                    <div className="text-sm font-mono font-extrabold text-ink-950 tracking-wider">
                      9928 1745 20
                    </div>
                  </div>
                  <span className="px-2 py-0.5 rounded-md bg-settled-50 text-settled-600 text-[9px] font-mono font-bold">
                    LOCKED
                  </span>
                </div>
              </div>

              {/* Spacer for floating Z-callout */}
              <div className="h-[52px]" />

              {/* Instant Webhook Settlement Card */}
              <div className="rounded-2xl bg-gradient-to-br from-[#14865B] to-[#0E6A47] text-white p-3 shadow-md space-y-1.5">
                <div className="flex items-center justify-between text-[9px] font-mono text-emerald-100">
                  <span className="flex items-center gap-1 font-bold">
                    <ShieldCheck className="w-3 h-3" />
                    NIBSS CONFIRMED
                  </span>
                  <span>0 FAKE ALERTS</span>
                </div>
                <div className="text-xl font-extrabold font-mono tracking-tight tabular-nums">
                  ₦38,500.00
                </div>
                <div className="text-[9px] text-emerald-100/90">
                  Sweeps directly to merchant bank on delivery PIN.
                </div>
              </div>
            </div>

            <div className="mt-2 rounded-xl bg-ink-950 text-white px-3 py-2 flex items-center justify-between">
              <span className="text-[10px] text-zinc-300 font-medium">Escrow Protection</span>
              <span className="text-xs font-mono font-bold text-emerald-400">100% Verified</span>
            </div>
          </div>
        );

      case 'dispatch':
        return (
          <div key="dispatch" className="flex-1 flex flex-col justify-between p-3.5 -mt-2 animate-screenSwap">
            <div className="space-y-2.5">
              {/* Live Courier Card */}
              <div className="rounded-2xl bg-white border border-ink-950/8 p-3 shadow-sm space-y-2">
                <div className="flex items-center justify-between">
                  <span className="flex items-center gap-1.5 text-[11px] font-bold text-ink-950">
                    <Bike className="w-3.5 h-3.5 text-ember-500" />
                    Kwik Delivery #KW-81
                  </span>
                  <span className="text-[9px] font-mono font-bold text-settled-600 bg-settled-50 px-1.5 py-0.5 rounded">
                    EN ROUTE
                  </span>
                </div>

                {/* Route Map Visual */}
                <div className="relative pl-4 space-y-2 text-[10px] before:absolute before:left-1.5 before:top-1.5 before:bottom-1.5 before:w-0.5 before:bg-paper-200">
                  <div className="relative">
                    <span className="absolute -left-[14px] top-1 w-2 h-2 rounded-full bg-ember-500" />
                    <span className="text-ink-400">Pickup:</span>{' '}
                    <span className="font-semibold text-ink-950">Balogun Hub, Yaba</span>
                  </div>
                  <div className="relative">
                    <span className="absolute -left-[14px] top-1 w-2 h-2 rounded-full bg-settled-600" />
                    <span className="text-ink-400">Dropoff:</span>{' '}
                    <span className="font-semibold text-ink-950">Admiralty Way, Lekki 1</span>
                  </div>
                </div>
              </div>

              {/* Spacer for floating Z-callout */}
              <div className="h-[52px]" />

              {/* Rider Handshake PIN */}
              <div className="rounded-2xl bg-white border border-ink-950/8 p-3 shadow-sm">
                <div className="flex items-center justify-between mb-1.5">
                  <span className="text-[9px] font-mono uppercase text-ink-400 font-bold">
                    Rider Release PIN
                  </span>
                  <span className="text-[9px] font-mono text-settled-600 font-bold">
                    SMS Sent ✓
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-1.5">
                    {['4', '8', '2', '9'].map((digit, i) => (
                      <span
                        key={i}
                        className="w-7 h-8 rounded-lg bg-paper-100 border border-ink-950/10 flex items-center justify-center font-mono font-black text-sm text-ink-950"
                      >
                        {digit}
                      </span>
                    ))}
                  </div>
                  <div className="text-right">
                    <div className="text-[10px] font-bold text-ink-950">Tunde B.</div>
                    <div className="text-[9px] font-mono text-ember-600">ETA 14m</div>
                  </div>
                </div>
              </div>
            </div>

            <div className="mt-2 rounded-xl bg-ink-950 text-white px-3 py-2 flex items-center justify-between">
              <span className="text-[10px] text-zinc-300 font-medium flex items-center gap-1">
                <MapPin className="w-3 h-3 text-ember-500" />
                Live GPS Link
              </span>
              <span className="text-xs font-mono font-bold text-emerald-400">Active</span>
            </div>
          </div>
        );

      case 'restock':
        return (
          <div key="restock" className="flex-1 flex flex-col justify-between p-3.5 -mt-2 animate-screenSwap">
            <div className="space-y-2.5">
              {/* Inventory Auto-Deduction Card */}
              <div className="rounded-2xl bg-white border border-ink-950/8 p-3 shadow-sm space-y-2">
                <div className="flex items-center justify-between">
                  <span className="flex items-center gap-1.5 text-[10px] font-bold text-ink-950">
                    <Package className="w-3.5 h-3.5 text-ember-500" />
                    Live Stock Ledger
                  </span>
                  <span className="text-[9px] font-mono text-ink-400">Auto-synced</span>
                </div>

                <div className="space-y-1.5 text-[10px]">
                  <div className="flex items-center justify-between p-1.5 rounded-lg bg-ember-50/70 border border-ember-500/20">
                    <span className="font-semibold text-ink-950 truncate">Ankara Wax (6 yds)</span>
                    <span className="font-mono font-bold text-ember-600 flex-shrink-0">4 left</span>
                  </div>
                  <div className="flex items-center justify-between p-1.5 rounded-lg bg-paper-50 border border-ink-950/6">
                    <span className="font-medium text-ink-700 truncate">Jordan 4 (Sz 44)</span>
                    <span className="font-mono font-semibold text-settled-600 flex-shrink-0">12 in stock</span>
                  </div>
                </div>
              </div>

              {/* Spacer for floating Z-callout */}
              <div className="h-[52px]" />

              {/* WhatsApp Status Auto-Poster */}
              <div className="rounded-2xl bg-white border border-ink-950/8 p-3 shadow-sm space-y-1.5">
                <div className="flex items-center justify-between text-[9px] font-mono">
                  <span className="text-ink-400 uppercase font-bold">Peak Status Drop</span>
                  <span className="text-settled-600 font-bold">7:00 PM LIVE</span>
                </div>
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-1.5">
                    <Eye className="w-3.5 h-3.5 text-ember-500" />
                    <span className="text-sm font-extrabold font-mono text-ink-950 tabular-nums">
                      1,450
                    </span>
                    <span className="text-[10px] text-ink-400">views</span>
                  </div>
                  <span className="text-[10px] font-mono font-bold text-settled-600">+38% DMs</span>
                </div>
              </div>
            </div>

            <div className="mt-2 rounded-xl bg-ink-950 text-white px-3 py-2 flex items-center justify-between">
              <span className="text-[10px] text-zinc-300 font-medium">Restock Supplier Ping</span>
              <span className="text-xs font-mono font-bold text-emerald-400">Queued</span>
            </div>
          </div>
        );

      case 'dashboard':
      default:
        return (
          <div key="dashboard" className={`flex-1 flex flex-col justify-between ${isHero ? 'p-3 -mt-2' : 'p-4 -mt-2.5'} animate-screenSwap`}>
            <div className="space-y-2.5">
              <div className="rounded-2xl bg-white border border-ink-950/8 p-2.5 shadow-sm">
                <div className="flex items-center justify-between mb-1.5">
                  <span className="text-[9px] font-mono font-bold uppercase tracking-wider text-settled-600">
                    Instant VAN Escrow
                  </span>
                  <span className="text-[9px] font-mono text-ink-400">2s ago</span>
                </div>

                <div className="rounded-xl bg-gradient-to-r from-[#14865B] to-[#1FA855] text-white px-3 py-2.5 flex items-center justify-between shadow-md shadow-settled-600/20">
                  <div className="w-6 h-6 rounded-full bg-white/20 flex items-center justify-center flex-shrink-0">
                    <Check className="w-3.5 h-3.5 text-white stroke-[3]" />
                  </div>
                  <div className="text-right">
                    <div className={`font-extrabold font-mono tracking-tight tabular-nums leading-none ${isHero ? 'text-base' : 'text-lg'}`}>
                      +₦45,000
                    </div>
                    <div className="text-[9px] text-white/90 font-medium flex items-center justify-end gap-1 mt-0.5">
                      <ShieldCheck className="w-2.5 h-2.5" />
                      <span>Paystack Verified</span>
                    </div>
                  </div>
                </div>
              </div>

              <div className={isHero ? 'h-[54px]' : 'h-[62px]'} />

              <div className="rounded-2xl bg-white border border-ink-950/8 p-2.5 shadow-sm space-y-2">
                <div className="flex items-center justify-between">
                  <div>
                    <div className="text-[9px] text-ink-400">Customer</div>
                    <div className="text-xs font-bold text-ink-950">Adeola K.</div>
                  </div>
                  <div className="text-right">
                    <div className="text-[9px] text-ink-400">Settled</div>
                    <div className="text-xs font-bold font-mono text-ink-950 tabular-nums">
                      ₦45,000
                    </div>
                  </div>
                </div>

                <div className="pt-1.5 border-t border-ink-950/6 flex items-center justify-between text-[10px]">
                  <span className="text-ink-700 font-medium truncate">
                    2× Ankara Wax Fabric
                  </span>
                  <span className="px-1.5 py-0.5 rounded-md bg-settled-50 text-settled-600 font-mono font-bold text-[9px] flex-shrink-0">
                    Paid
                  </span>
                </div>

                <div className="pt-1.5 border-t border-ink-950/6 flex items-center justify-between text-[10px] text-ink-700">
                  <span className="flex items-center gap-1 font-medium">
                    <Bike className="w-3 h-3 text-ember-500" />
                    Kwik Rider #KW-81
                  </span>
                  <span className="font-mono text-settled-600 font-semibold">
                    ETA 14m
                  </span>
                </div>
              </div>
            </div>

            <div className="mt-2 rounded-xl bg-ink-950 text-white px-3 py-2 flex items-center justify-between">
              <div className="flex items-center gap-1.5">
                <TrendingUp className="w-3.5 h-3.5 text-emerald-400" />
                <span className="text-[10px] text-zinc-300 font-medium">Today</span>
              </div>
              <span className="text-xs font-mono font-bold text-emerald-400 tabular-nums">
                ₦284,500
              </span>
            </div>
          </div>
        );
    }
  };

  return (
    <div
      onClick={onClick}
      onMouseEnter={() => setHovered(true)}
      onMouseMove={handleMouseMove}
      onMouseLeave={handleMouseLeave}
      className={`relative select-none ${onClick ? 'cursor-pointer' : ''} ${className}`}
      style={{
        perspective: '1350px',
      }}
    >
      {/* Ambient shadow beneath the 3D device */}
      <div
        className={`pointer-events-none absolute left-1/2 -translate-x-1/2 rounded-full blur-2xl ${
          isHero
            ? '-bottom-4 w-[76%] h-7 bg-ink-950/20'
            : '-bottom-7 w-[76%] h-11 bg-ink-950/22'
        }`}
        style={{
          opacity: Math.max(0.25, rotMagnitude),
          transform: `translateX(-50%) scale(${hovered && !disableHoverTilt ? 1.06 : 1})`,
        }}
      />

      {/* 3D Transform Stage */}
      <div
        className={`relative mx-auto ${
          disableHoverTilt ? 'transition-transform duration-500 ease-[cubic-bezier(0.16,1,0.3,1)]' : 'transition-transform duration-500 ease-out'
        }`}
        style={{
          width: isHero ? '230px' : '278px',
          transformStyle: 'preserve-3d',
          transform: `rotateX(${activeTilt.rx}deg) rotateY(${activeTilt.ry}deg) rotateZ(${activeTilt.rz}deg) scale(${
            hovered && !disableHoverTilt ? 1.03 : 1
          })`,
        }}
      >
        {/* Extruded 3D Titanium Side Thickness */}
        <div
          aria-hidden="true"
          className="absolute inset-0 rounded-[36px] pointer-events-none"
          style={{
            background:
              'linear-gradient(145deg, #d6dae2 0%, #6d7482 32%, #242730 70%, #9ca3af 100%)',
            transform: `translate3d(${edgeOffsetX}px, ${edgeOffsetY}px, -10px)`,
            boxShadow: `0 24px 48px rgba(15, 17, 21, ${0.18 + 0.14 * rotMagnitude})`,
            opacity: rotMagnitude > 0.04 ? 1 : 0,
          }}
        />
        <div
          aria-hidden="true"
          className="absolute inset-0 rounded-[36px] pointer-events-none"
          style={{
            background:
              'linear-gradient(180deg, #b8beca 0%, #525866 50%, #2a2e38 100%)',
            transform: `translate3d(${edgeOffsetX * 0.55}px, ${edgeOffsetY * 0.55}px, -5px)`,
            opacity: rotMagnitude > 0.04 ? 1 : 0,
          }}
        />

        {/* Metallic Side Button */}
        <div
          aria-hidden="true"
          className="absolute -right-[5px] top-[96px] w-[3px] h-12 rounded-r-full bg-gradient-to-b from-zinc-300 via-zinc-500 to-zinc-700"
          style={{ transform: 'translateZ(-3px)', opacity: rotMagnitude }}
        />

        {/* Outer Brushed Titanium Bezel */}
        <div
          className="relative rounded-[36px] p-[4px] bg-gradient-to-br from-[#e2e5ec] via-[#777e8d] to-[#1e2128] shadow-[inset_0_1px_1px_rgba(255,255,255,0.85)]"
          style={{ transformStyle: 'preserve-3d' }}
        >
          {/* Inner Jet Black Screen Bezel */}
          <div className="relative rounded-[32px] p-[5px] bg-[#0B0D11]">
            {/* Phone Screen Viewport */}
            <div
              className="relative rounded-[27px] overflow-hidden bg-[#FAF8F4] text-ink-950 flex flex-col"
              style={{
                height: isHero ? '432px' : '510px',
              }}
            >
              {/* Subtle Glass Reflection Sweep */}
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 z-20"
                style={{
                  background:
                    'linear-gradient(125deg, rgba(255,255,255,0.22) 0%, rgba(255,255,255,0.04) 28%, transparent 45%)',
                }}
              />

              {/* Top Ember Brand App Header */}
              <div
                className={`relative bg-gradient-to-br from-[#EE5C34] via-[#E8552D] to-[#C94420] text-white ${
                  isHero ? 'px-3.5 pt-2.5 pb-4' : 'px-4 pt-3 pb-5'
                }`}
              >
                {/* Dynamic Island */}
                <div className="mx-auto mb-2.5 w-16 h-4 rounded-full bg-[#090B0E] flex items-center justify-between px-2 shadow-inner">
                  <span className="w-1.5 h-1.5 rounded-full bg-zinc-700" />
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                </div>

                {/* App Header Row */}
                <div className="flex items-center justify-between">
                  <div>
                    <div className={`font-extrabold tracking-tight leading-none ${isHero ? 'text-xs' : 'text-sm'}`}>
                      BIBLIO
                    </div>
                    <div className="text-[9px] font-mono text-white/85 mt-0.5 capitalize">
                      {screen === 'dashboard' ? 'Autopilot • Live' : `${screen} • Live`}
                    </div>
                  </div>
                  <div className="relative w-7 h-7 rounded-full bg-white/20 border border-white/30 flex items-center justify-center">
                    <User className="w-3.5 h-3.5 text-white" />
                    <span className="absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 rounded-full bg-emerald-400 border-2 border-[#C94420]" />
                  </div>
                </div>
              </div>

              {/* Active Screen Content */}
              {renderScreenContent()}
            </div>
          </div>
        </div>

        {/* FLOATING 3D NOTIFICATION CARD — Elevated forward in Z-space */}
        <div
          className={`absolute z-30 rounded-2xl bg-white/95 backdrop-blur-md border border-ink-950/10 shadow-[0_18px_38px_rgba(15,17,21,0.18)] flex items-center gap-2.5 transition-all duration-300 ${
            isHero
              ? '-left-6 right-1 top-[186px] px-3 py-2'
              : '-left-8 right-2 top-[226px] px-3.5 py-2.5'
          }`}
          style={{
            opacity: calloutOpacity,
            transform: `translateZ(${32 * Math.max(0.25, calloutOpacity)}px) scale(${0.92 + 0.08 * calloutOpacity})`,
          }}
        >
          <div
            className="w-8 h-8 rounded-xl flex items-center justify-center flex-shrink-0 shadow-sm"
            style={{ backgroundColor: callout.accent }}
          >
            <Check className="w-4 h-4 text-white stroke-[2.8]" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex items-center justify-between gap-1">
              <span className="text-[11px] font-bold text-ink-950 truncate">
                {callout.topTitle}
              </span>
              <span className="text-[9px] font-mono text-settled-600 font-bold flex-shrink-0">
                {callout.topTag}
              </span>
            </div>
            <div className="text-[10px] text-ink-700 truncate">
              {callout.topSub}
            </div>
          </div>
        </div>

        {/* Floating Bottom-Right AI Badge */}
        <div
          className="hidden sm:flex absolute -right-8 bottom-14 z-30 items-center gap-2 px-3 py-2 rounded-xl bg-ink-950 text-white border border-white/15 shadow-elev-3 transition-all duration-300"
          style={{
            opacity: calloutOpacity,
            transform: `translateZ(${36 * Math.max(0.25, calloutOpacity)}px) scale(${0.9 + 0.1 * calloutOpacity})`,
          }}
        >
          <Sparkles className="w-3.5 h-3.5 text-[#F07552]" />
          <div className="text-[10px] leading-tight">
            <div className="font-bold">{callout.bottomTitle}</div>
            <div className="text-zinc-400 font-mono">{callout.bottomSub}</div>
          </div>
        </div>
      </div>
    </div>
  );
};

export default BiblioPhone3D;
