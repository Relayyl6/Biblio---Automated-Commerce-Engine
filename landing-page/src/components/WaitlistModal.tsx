import React, { useState, useEffect } from 'react';
import {
  X,
  Lock,
  ArrowRight,
  Share2,
  Copy,
  Check,
  AlertCircle,
  ChevronDown,
} from 'lucide-react';

interface WaitlistModalProps {
  isOpen: boolean;
  onClose: () => void;
  defaultPhone?: string;
  initialValue?: string;
}

const CATEGORIES = [
  { id: 'fashion', label: '👗 Fashion & Apparel' },
  { id: 'hair', label: '💇‍♀️ Hair, Wigs & Beauty' },
  { id: 'footwear', label: '👟 Sneakers & Shoes' },
  { id: 'electronics', label: '📱 Electronics & Gadgets' },
  { id: 'jewelry', label: '💍 Jewelry & Accessories' },
  { id: 'wholesale', label: '📦 Wholesale & General Merchandise' },
];

const ORDER_VOLUMES = [
  { id: 'under_50', label: '< 50 orders/mo' },
  { id: '50_to_200', label: '50 – 200 orders/mo' },
  { id: 'over_200', label: '200+ orders/mo' },
];

export const WaitlistModal: React.FC<WaitlistModalProps> = ({
  isOpen,
  onClose,
  defaultPhone = '',
  initialValue = '',
}) => {
  const [step, setStep] = useState<'form' | 'success'>('form');
  const [phone, setPhone] = useState(defaultPhone || initialValue);
  const [storeName, setStoreName] = useState('');
  const [email, setEmail] = useState('');
  const [category, setCategory] = useState('fashion');
  const [categoryOpen, setCategoryOpen] = useState(false);
  const [orderVolume, setOrderVolume] = useState('50_to_200');
  const [isLoading, setIsLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [waitlistData, setWaitlistData] = useState<{
    position: number;
    cohort: string;
    referralCode: string;
    referralLink: string;
  } | null>(null);
  const [copiedLink, setCopiedLink] = useState(false);

  useEffect(() => {
    const seed = (initialValue || defaultPhone || '').trim();
    if (seed) {
      if (seed.includes('@')) {
        setEmail(seed);
      } else {
        setPhone(seed);
      }
    }
    if (isOpen) {
      setErrorMsg(null);
      setCategoryOpen(false);
    }
  }, [initialValue, defaultPhone, isOpen]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    if (isOpen) {
      window.addEventListener('keydown', handleKeyDown);
    }
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email || !email.includes('@')) {
      setErrorMsg('Please enter a valid email address to receive your early access invite.');
      return;
    }
    if (!phone.trim()) {
      setErrorMsg('Please enter your WhatsApp phone number.');
      return;
    }

    setIsLoading(true);
    setErrorMsg(null);

    const payload = {
      email: email.trim().toLowerCase(),
      phone: phone.trim(),
      storeName: storeName.trim() || 'Lagos Social Store',
      plan: 'early_access',
      category,
      volume: orderVolume,
      dialect: 'pidgin_english',
    };

    try {
      let response: Response | null = null;
      try {
        response = await fetch('/api/waitlist', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
      } catch {
        // fallback to backend
      }

      if (!response || !response.ok) {
        try {
          response = await fetch('/waitlist', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload),
          });
        } catch {
          response = await fetch('http://localhost:3004/waitlist', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload),
          });
        }
      }

      if (response && response.ok) {
        const data = await response.json();
        setWaitlistData({
          position: data.position,
          cohort: data.cohort,
          referralCode: data.referralCode,
          referralLink: data.referralLink,
        });
        setStep('success');
      } else {
        const errPayload = response ? await response.json().catch(() => ({})) : {};
        setErrorMsg(
          errPayload.error ||
            'Could not register you on the live waitlist right now. Please try again shortly.'
        );
      }
    } catch {
      setErrorMsg(
        'Unable to reach the Biblio waitlist service. Please check your connection and try again.'
      );
    } finally {
      setIsLoading(false);
    }
  };

  const handleCopy = () => {
    if (waitlistData?.referralLink) {
      navigator.clipboard.writeText(waitlistData.referralLink);
      setCopiedLink(true);
      setTimeout(() => setCopiedLink(false), 2000);
    }
  };

  const handleShareWhatsApp = () => {
    const text = encodeURIComponent(
      `Hey! I just claimed early access ticket #${waitlistData?.position || 1} on Biblio — your business's unpaid employee on WhatsApp that haggles in Pidgin, stops fake transfer alerts, and dispatches riders. Join Lagos Batch 1 here: ${waitlistData?.referralLink || 'https://biblio.africa'}`
    );
    window.open(`https://api.whatsapp.com/send?text=${text}`, '_blank');
  };

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-ink-950/45 backdrop-blur-sm animate-fadeIn cursor-pointer"
    >
      {/* Modal Card - Clean warm light theme matching the landing page */}
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Reserve your store handle"
        onClick={(e) => e.stopPropagation()}
        className="relative w-full max-w-[450px] bg-white rounded-3xl border border-ink-950/10 shadow-[0_28px_70px_-15px_rgba(15,17,21,0.22)] overflow-hidden text-ink-950 p-6 sm:p-8 max-h-[92vh] overflow-y-auto no-scrollbar [scrollbar-width:none] [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden cursor-default animate-modalPop"
      >
        {/* Top-Right Quiet Dismiss Button */}
        <button
          onClick={onClose}
          className="absolute top-5 right-5 p-1.5 rounded-full text-ink-400 hover:text-ink-950 hover:bg-paper-100 transition-colors z-20"
          aria-label="Close modal"
        >
          <X className="w-5 h-5" />
        </button>

        {/* ================= STEP 1: INTAKE FORM ================= */}
        {step === 'form' && (
          <div className="flex flex-col text-left">
            {/* Header: Crisp Vector Emblem & Title */}
            <div className="text-center mb-6">
              <div className="w-12 h-12 mx-auto mb-3.5 rounded-2xl bg-gradient-to-br from-[#F0643C] to-[#C93B17] flex items-center justify-center shadow-[0_10px_24px_rgba(232,85,45,0.28)]">
                <svg className="w-6 h-6 text-white" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                  <path
                    d="M6.5 4.5H13.2C15.85 4.5 17.75 6.05 17.75 8.35C17.75 9.95 16.8 11.15 15.35 11.65C17.25 12.15 18.5 13.6 18.5 15.6C18.5 18.2 16.35 19.75 13.45 19.75H6.5V4.5ZM10.1 10.6H12.7C13.75 10.6 14.4 10.05 14.4 9.15C14.4 8.25 13.75 7.7 12.7 7.7H10.1V10.6ZM10.1 16.55H13.05C14.2 16.55 14.95 15.95 14.95 14.95C14.95 13.95 14.2 13.4 13.05 13.4H10.1V16.55Z"
                    fill="currentColor"
                  />
                </svg>
              </div>

              <h2 className="text-2xl sm:text-[26px] font-extrabold tracking-tight text-ink-950 mb-2">
                Reserve your store handle
              </h2>
              <p className="text-xs sm:text-sm text-ink-700 leading-relaxed max-w-sm mx-auto">
                Join 4,200+ Nigerian merchants putting their WhatsApp sales on autopilot with Biblio.
              </p>
            </div>

            {errorMsg && (
              <div className="w-full mb-4 p-3 rounded-xl bg-alert-50 border border-alert-600/20 text-alert-600 text-xs flex items-center gap-2">
                <AlertCircle className="w-4 h-4 flex-shrink-0" />
                <span>{errorMsg}</span>
              </div>
            )}

            {/* Spacious, Single-Column Form */}
            <form onSubmit={handleSubmit} className="w-full space-y-4">
              {/* Store or Brand Name */}
              <div>
                <label className="block text-xs font-semibold text-ink-950 mb-1.5">
                  Store or Brand Name (Optional)
                </label>
                <input
                  type="text"
                  placeholder="e.g. The Sneaker Hub, Glam Hair"
                  value={storeName}
                  onChange={(e) => setStoreName(e.target.value)}
                  className="w-full h-11 px-3.5 rounded-xl bg-paper-50 border border-ink-950/15 text-ink-950 placeholder-ink-400 text-sm focus:outline-none focus:bg-white focus:border-settled-600 focus:ring-2 focus:ring-settled-600/15 transition-colors"
                />
              </div>

              {/* WhatsApp Phone Number */}
              <div>
                <label className="block text-xs font-semibold text-ink-950 mb-1.5">
                  WhatsApp Phone Number <span className="text-ember-500">*</span>
                </label>
                <input
                  type="tel"
                  required
                  placeholder="+234 803 123 4567"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  className="w-full h-11 px-3.5 rounded-xl bg-paper-50 border border-ink-950/15 text-ink-950 placeholder-ink-400 text-sm focus:outline-none focus:bg-white focus:border-settled-600 focus:ring-2 focus:ring-settled-600/15 transition-colors font-mono"
                />
              </div>

              {/* Business Email */}
              <div>
                <label className="block text-xs font-semibold text-ink-950 mb-1.5">
                  Business Email Address <span className="text-ember-500">*</span>
                </label>
                <input
                  type="email"
                  required
                  placeholder="founder@yourstore.com"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="w-full h-11 px-3.5 rounded-xl bg-paper-50 border border-ink-950/15 text-ink-950 placeholder-ink-400 text-sm focus:outline-none focus:bg-white focus:border-settled-600 focus:ring-2 focus:ring-settled-600/15 transition-colors"
                />
              </div>

              {/* Clean Custom Category Dropdown */}
              <div>
                <label className="block text-xs font-semibold text-ink-950 mb-1.5">
                  What do you sell on WhatsApp?
                </label>
                <div className="relative">
                  <button
                    type="button"
                    aria-haspopup="listbox"
                    aria-expanded={categoryOpen}
                    onClick={() => setCategoryOpen((prev) => !prev)}
                    className={`w-full h-11 px-3.5 pr-10 rounded-xl bg-paper-50 border text-ink-950 text-sm text-left flex items-center transition-colors cursor-pointer ${
                      categoryOpen
                        ? 'bg-white border-settled-600 ring-2 ring-settled-600/15'
                        : 'border-ink-950/15 hover:border-ink-950/25'
                    }`}
                  >
                    <span className="truncate">
                      {CATEGORIES.find((cat) => cat.id === category)?.label || CATEGORIES[0].label}
                    </span>
                    <ChevronDown
                      className={`w-4 h-4 text-ink-400 absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none transition-transform duration-200 ${
                        categoryOpen ? 'rotate-180 text-settled-600' : ''
                      }`}
                    />
                  </button>

                  {categoryOpen && (
                    <ul
                      role="listbox"
                      className="absolute left-0 right-0 bottom-full mb-1.5 bg-white rounded-xl border border-ink-950/10 shadow-elev-2 py-1.5 z-30 max-h-56 overflow-y-auto"
                    >
                      {CATEGORIES.map((cat) => {
                        const isSelected = cat.id === category;
                        return (
                          <li key={cat.id}>
                            <button
                              type="button"
                              role="option"
                              aria-selected={isSelected}
                              onClick={() => {
                                setCategory(cat.id);
                                setCategoryOpen(false);
                              }}
                              className={`w-full px-3.5 py-2.5 text-sm text-left flex items-center justify-between transition-colors ${
                                isSelected
                                  ? 'bg-settled-50 text-settled-600 font-semibold'
                                  : 'text-ink-950 hover:bg-paper-50'
                              }`}
                            >
                              <span>{cat.label}</span>
                              {isSelected && <Check className="w-4 h-4 text-settled-600 flex-shrink-0" />}
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </div>
              </div>

              {/* Order Volume Minimal Radio Pills */}
              <div>
                <label className="block text-xs font-semibold text-ink-950 mb-1.5">
                  Estimated Monthly Orders
                </label>
                <div className="grid grid-cols-3 gap-2">
                  {ORDER_VOLUMES.map((vol) => (
                    <button
                      key={vol.id}
                      type="button"
                      onClick={() => setOrderVolume(vol.id)}
                      className={`py-2 px-1 rounded-xl text-xs font-medium border text-center transition-all duration-150 ${
                        orderVolume === vol.id
                          ? 'bg-settled-50 border-settled-600 text-settled-600 font-semibold shadow-sm'
                          : 'bg-paper-50 border-ink-950/10 text-ink-700 hover:bg-paper-100 hover:text-ink-950'
                      }`}
                    >
                      {vol.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Submit CTA */}
              <div className="pt-2">
                <button
                  type="submit"
                  disabled={isLoading}
                  className="w-full h-12 rounded-xl font-bold text-sm bg-ember-500 hover:bg-ember-600 text-white transition-all duration-150 flex items-center justify-center gap-2 shadow-lg shadow-ember-500/20 active:scale-[0.98] disabled:opacity-50 cursor-pointer"
                >
                  {isLoading ? (
                    <div className="w-5 h-5 border-2 border-white border-t-transparent rounded-full animate-spin" />
                  ) : (
                    <>
                      <span>Claim Early Access Pass</span>
                      <ArrowRight className="w-4 h-4" />
                    </>
                  )}
                </button>
              </div>

              {/* Quiet Not Now button & Disclaimer */}
              <div className="text-center pt-1 space-y-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="text-xs font-medium text-ink-400 hover:text-ink-950 transition-colors"
                >
                  Not now
                </button>

                <div className="flex items-center justify-center gap-1.5 text-[11px] text-ink-400">
                  <Lock className="w-3 h-3 text-settled-600/80" />
                  <span>Instant reservation • Invitation pass dispatched to your email</span>
                </div>
              </div>
            </form>
          </div>
        )}

        {/* ================= STEP 2: SUCCESS ACCESS PASS ================= */}
        {step === 'success' && waitlistData && (
          <div className="flex flex-col items-center text-center py-2 animate-fadeIn">
            <div className="text-settled-600 text-xs font-mono font-bold tracking-wider uppercase mb-3">
              Lagos Batch 1 Reserved
            </div>

            <div className="text-5xl font-black text-ink-950 tracking-tight mb-2 font-mono">
              #{waitlistData.position.toLocaleString()}
            </div>

            <h3 className="text-xl font-bold text-ink-950 mb-1.5">
              You&apos;re officially on the waitlist!
            </h3>
            <p className="text-xs text-ink-700 max-w-xs mb-6 leading-relaxed">
              Your early access onboarding pass has been dispatched to{' '}
              <strong className="text-ink-950">{email}</strong>.
            </p>

            {/* Ticket Card Details */}
            <div className="w-full bg-paper-50 rounded-2xl border border-ink-950/10 p-4 mb-5 text-left space-y-2.5 text-xs">
              <div className="flex items-center justify-between pb-2 border-b border-ink-950/8">
                <span className="text-ink-400">Access Cohort:</span>
                <span className="font-bold text-ember-600 uppercase font-mono">
                  Lagos Batch 1
                </span>
              </div>
              <div className="flex items-center justify-between pb-2 border-b border-ink-950/8">
                <span className="text-ink-400">Store / Merchant:</span>
                <span className="font-semibold text-ink-950 truncate max-w-[170px]">
                  {storeName || 'Verified Merchant'}
                </span>
              </div>
              <div className="flex items-center justify-between pb-2 border-b border-ink-950/8">
                <span className="text-ink-400">Product Category:</span>
                <span className="text-ink-700 font-medium">
                  {CATEGORIES.find((c) => c.id === category)?.label || category}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-ink-400">WhatsApp Phone:</span>
                <span className="font-mono text-ink-950">{phone}</span>
              </div>
            </div>

            {/* Referral Code Box */}
            <div className="w-full bg-paper-100/70 rounded-2xl border border-ink-950/10 p-3.5 mb-5 text-left">
              <div className="text-[10px] text-ink-700 font-mono uppercase mb-1.5 flex items-center justify-between">
                <span>Skip 50 spots per merchant referral:</span>
                <span className="text-ember-600 font-bold">{waitlistData.referralCode}</span>
              </div>
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  readOnly
                  value={waitlistData.referralLink}
                  className="flex-1 bg-transparent text-xs text-ink-950 font-mono outline-none truncate"
                />
                <button
                  onClick={handleCopy}
                  className="px-3 py-1.5 rounded-lg bg-white hover:bg-paper-50 border border-ink-950/10 text-xs text-ink-950 font-medium flex items-center gap-1 transition-colors flex-shrink-0 shadow-sm"
                >
                  {copiedLink ? (
                    <>
                      <Check className="w-3.5 h-3.5 text-settled-600" />
                      <span className="text-settled-600">Copied</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5 text-ink-700" />
                      <span>Copy</span>
                    </>
                  )}
                </button>
              </div>
            </div>

            {/* Share to WhatsApp Button */}
            <button
              onClick={handleShareWhatsApp}
              className="w-full h-12 rounded-xl font-bold text-xs sm:text-sm text-white bg-[#1FA855] hover:bg-[#198f47] transition-all flex items-center justify-center gap-2 shadow-lg shadow-[#1FA855]/20 active:scale-[0.98] cursor-pointer"
            >
              <Share2 className="w-4 h-4 text-white" />
              <span>Share Pass with Merchants on WhatsApp</span>
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
