import React, { useState, useEffect } from 'react';
import {
  Send,
  CheckCheck,
  ShieldCheck,
  Building,
  Copy,
  Bike,
    Phone,
  Video,
  Check,
  Smartphone,
  BookOpen,
  ChevronLeft,
  ChevronRight,
  Plus,
  Camera,
  Mic,
  Play,
  Pause,
  Search,
  MoreVertical,
  Zap,
} from 'lucide-react';
import { ChatMessage } from '../types';
import { Reveal } from './Reveal';

export const WhatsAppSimulator: React.FC = () => {
  const [deviceMode, setDeviceMode] = useState<'iphone' | 'foldable'>('iphone');
  const [iphoneView, setIphoneView] = useState<'chat' | 'chats' | 'linked_devices'>('chat');
  const [foldableLeftView, setFoldableLeftView] = useState<'chats' | 'linked_devices'>('chats');
  const [showFoldableMenu, setShowFoldableMenu] = useState(false);
  const [showIphoneMenu, setShowIphoneMenu] = useState(false);
  const [pairingStatus, setPairingStatus] = useState<'ready' | 'paired'>('ready');
  const [selectedDialect, setSelectedDialect] = useState<'pidgin' | 'lagos' | 'formal'>('pidgin');
  const [copiedAccount, setCopiedAccount] = useState(false);
  const [isTyping, setIsTyping] = useState(false);
  const [inputMsg, setInputMsg] = useState('');
  const [aiPaused, setAiPaused] = useState(false);
  const [escrowReleased, setEscrowReleased] = useState(false);
  const [playingAudioId, setPlayingAudioId] = useState<string | null>(null);
  const [audioElapsed, setAudioElapsed] = useState(0);
  const [duoTilt, setDuoTilt] = useState({ rx: 7, ry: -5 });
  const audioTimerRef = React.useRef<any>(null);

  const togglePlayAudio = (msgId: string, text: string) => {
    if (playingAudioId === msgId) {
      if (audioTimerRef.current) clearInterval(audioTimerRef.current);
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
      }
      setPlayingAudioId(null);
      return;
    }

    if (audioTimerRef.current) clearInterval(audioTimerRef.current);
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }

    setPlayingAudioId(msgId);
    setAudioElapsed(0);

    try {
      const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
      if (AudioCtx) {
        const ctx = new AudioCtx();
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(587.33, ctx.currentTime);
        gain.gain.setValueAtTime(0.08, ctx.currentTime);
        gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.2);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start();
        osc.stop(ctx.currentTime + 0.2);
      }
    } catch {
      // ignored
    }

    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      const cleanText = text.replace(/^🎙️\s*Voice Note\s*\([^)]*\):\s*/i, '').replace(/["']/g, '');
      const utterance = new SpeechSynthesisUtterance(cleanText);
      utterance.rate = 1.0;
      utterance.pitch = 1.05;
      utterance.onend = () => {
        if (audioTimerRef.current) clearInterval(audioTimerRef.current);
        setPlayingAudioId(null);
        setAudioElapsed(0);
      };
      utterance.onerror = () => {
        // fallback
      };
      window.speechSynthesis.speak(utterance);
    }

    const start = Date.now();
    audioTimerRef.current = setInterval(() => {
      const sec = Math.floor((Date.now() - start) / 1000);
      if (sec >= 14) {
        clearInterval(audioTimerRef.current);
        setPlayingAudioId(null);
        setAudioElapsed(0);
      } else {
        setAudioElapsed(sec);
      }
    }, 250);
  };

  useEffect(() => {
    return () => {
      if (audioTimerRef.current) clearInterval(audioTimerRef.current);
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
      }
    };
  }, []);

  // Automatically lock to authentic single iPhone mode on mobile screens (< 768px)
  useEffect(() => {
    const handleResize = () => {
      if (typeof window !== 'undefined' && window.innerWidth < 768) {
        setDeviceMode('iphone');
      }
    };
    handleResize();
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  // Chat datasets for each scenario
  const initialChats: Record<string, ChatMessage[]> = {
    pidgin: [
      {
        id: '1',
        sender: 'customer',
        text: 'How far boss? How much last for the Jordan 4 (size 44)?',
        timestamp: '10:42 AM',
      },
      {
        id: '2',
        sender: 'biblio',
        text: 'How you dey boss! Last price na ₦40,000 for status buyers. Make I pack am?',
        timestamp: '10:42 AM',
      },
      {
        id: '3',
        sender: 'customer',
        text: 'Abeg make we do ₦37k sharp sharp.',
        timestamp: '10:43 AM',
      },
      {
        id: '4',
        sender: 'biblio',
        text: 'Oga mi, ₦37k go bite capital! 😂 ₦38,500 last and I go put free shoe cleaner.',
        timestamp: '10:43 AM',
      },
      {
        id: '5',
        sender: 'customer',
        text: 'Deal. Send am to 14 Admiralty Way, Lekki 1.',
        timestamp: '10:44 AM',
      },
      {
        id: '6',
        sender: 'biblio',
        text: 'Sharp! Here is your dedicated escrow account. Locked till shoes land safely:',
        timestamp: '10:44 AM',
        hasVanCard: true,
        vanDetails: {
          bank: 'Wema Bank • Escrow',
          accountNo: '9928 1745 20',
          amount: '₦38,500',
          expiresIn: '28:45',
        },
      },
    ],
    lagos: [
      {
        id: '1',
        sender: 'customer',
        text: 'Bro, you get 30 inches bone straight?',
        timestamp: '11:15 AM',
      },
      {
        id: '2',
        sender: 'biblio',
        text: 'Yes chief! Grade 13A double drawn dey available. ₦185,000 per bundle.',
        timestamp: '11:15 AM',
      },
      {
        id: '3',
        sender: 'customer',
        text: 'Can I send voice note? My keyboard dey mess up.',
        timestamp: '11:16 AM',
      },
      {
        id: '4',
        sender: 'customer',
        text: '🎙️ Voice Note (0:14): "Bro I want 2 bundles, need am for Ikeja GRA today."',
        timestamp: '11:16 AM',
        isAudio: true,
        audioDuration: '0:14',
      },
      {
        id: '5',
        sender: 'biblio',
        text: 'Got you! 2 bundles locked at ₦360k. Kwik rider on standby for Ikeja:',
        timestamp: '11:16 AM',
        hasVanCard: true,
        vanDetails: {
          bank: 'Titan Trust • Escrow',
          accountNo: '7821 0943 11',
          amount: '₦360,000',
          expiresIn: '29:10',
        },
      },
    ],
    formal: [
      {
        id: '1',
        sender: 'customer',
        text: 'Good afternoon. Inquiring on wholesale pricing for cotton polos (qty: 50).',
        timestamp: '02:20 PM',
      },
      {
        id: '2',
        sender: 'biblio',
        text: 'Good afternoon! For 50 units, our wholesale rate is ₦7,500/unit (₦375,000 total).',
        timestamp: '02:20 PM',
      },
      {
        id: '3',
        sender: 'customer',
        text: 'Approved. Send invoice account for Victoria Island delivery.',
        timestamp: '02:22 PM',
      },
      {
        id: '4',
        sender: 'biblio',
        text: 'Done! One-time corporate escrow account generated below:',
        timestamp: '02:22 PM',
        hasVanCard: true,
        vanDetails: {
          bank: 'Wema Bank • Escrow',
          accountNo: '8810 2394 01',
          amount: '₦375,000',
          expiresIn: '29:55',
        },
        hasRiderCard: true,
        riderDetails: {
          courier: 'Kwik #KW-902',
          trackingId: 'KW-LAG-8829',
          eta: '18m ETA',
        },
      },
    ],
  };

  const [messages, setMessages] = useState<ChatMessage[]>(initialChats.pidgin);

  const handleDialectChange = (dialect: 'pidgin' | 'lagos' | 'formal') => {
    if (audioTimerRef.current) clearInterval(audioTimerRef.current);
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    setPlayingAudioId(null);
    setAudioElapsed(0);
    setSelectedDialect(dialect);
    setMessages(initialChats[dialect]);
  };

  const handleCopyAccount = (acc: string) => {
    navigator.clipboard?.writeText(acc);
    setCopiedAccount(true);
    setTimeout(() => setCopiedAccount(false), 2000);
  };

  const handleSendMessage = (e: React.FormEvent) => {
    e.preventDefault();
    if (!inputMsg.trim()) return;

    const userText = inputMsg.trim();
    setInputMsg('');

    // Live human veto command support
    if (userText.toLowerCase() === '/pause') {
      setAiPaused(true);
      setMessages((prev) => [
        ...prev,
        { id: Date.now().toString(), sender: 'customer', text: '/pause', timestamp: 'Now' },
        {
          id: (Date.now() + 1).toString(),
          sender: 'biblio',
          text: 'Autopilot paused. You now have direct manual control of this chat. Type /resume anytime.',
          timestamp: 'Now',
        },
      ]);
      return;
    }
    if (userText.toLowerCase() === '/resume') {
      setAiPaused(false);
      setMessages((prev) => [
        ...prev,
        { id: Date.now().toString(), sender: 'customer', text: '/resume', timestamp: 'Now' },
        {
          id: (Date.now() + 1).toString(),
          sender: 'biblio',
          text: 'Autopilot resumed. Monitoring messages and floor margins live.',
          timestamp: 'Now',
        },
      ]);
      return;
    }

    const newMsg: ChatMessage = {
      id: Date.now().toString(),
      sender: 'customer',
      text: userText,
      timestamp: 'Now',
    };

    setMessages((prev) => [...prev, newMsg]);
    if (aiPaused) return;
    setIsTyping(true);

    setTimeout(() => {
      setIsTyping(false);
      let replyText = '';
      if (userText.toLowerCase().includes('discount') || userText.toLowerCase().includes('price') || userText.toLowerCase().includes('last')) {
        replyText = selectedDialect === 'pidgin'
          ? 'Boss, I check margin. Special ₦36,500 approved for you.'
          : 'Offer reviewed. A 5% concession is approved for immediate settlement.';
      } else if (userText.toLowerCase().includes('pay') || userText.toLowerCase().includes('paid')) {
        replyText = 'Payment verified via Paystack! ₦38,500 locked. Kwik Rider assigned #KW-81.';
      } else {
        replyText = 'Noted! Synced to merchant dashboard. Anything else to add?';
      }

      setMessages((prev) => [
        ...prev,
        {
          id: (Date.now() + 1).toString(),
          sender: 'biblio',
          text: replyText,
          timestamp: 'Now',
          hasRiderCard: userText.toLowerCase().includes('pay'),
          riderDetails: userText.toLowerCase().includes('pay')
            ? { courier: 'Kwik #KW-81', trackingId: 'KW-LIVE-2049', eta: '12m ETA' }
            : undefined,
        },
      ]);
    }, 850);
  };

  const handleReleaseEscrow = () => {
    setEscrowReleased(true);
    setTimeout(() => setEscrowReleased(false), 3000);
  };

  // WhatsApp Foldable Left-Pane Conversation List
  const foldableConversations = [
    {
      id: 'pidgin',
      title: 'Tobi (@thesneakerhub)',
      avatar: '👟',
      avatarBg: 'bg-emerald-600',
      subtitle: 'Sharp! Here is your dedicated escrow...',
      time: '10:44 AM',
      unreadCount: 0,
      badge: '₦38,500 ESCROW',
      badgeColor: 'text-emerald-400 bg-emerald-500/10 border-emerald-500/20',
      activeProduct: 'Nike Air Jordan 4 (Size 44)',
    },
    {
      id: 'lagos',
      title: 'Chidi (Ikeja Hair Studio)',
      avatar: '💇‍♀️',
      avatarBg: 'bg-teal-600',
      subtitle: '🎙️ Voice note (0:14) • 2 bundles locked',
      time: '11:16 AM',
      unreadCount: 1,
      badge: 'KWIK DISPATCH',
      badgeColor: 'text-amber-400 bg-amber-500/10 border-amber-500/20',
      activeProduct: 'Bone Straight 30" (Grade 13A)',
    },
    {
      id: 'formal',
      title: 'Hauwa (VI Polos Wholesale)',
      avatar: '👔',
      avatarBg: 'bg-blue-600',
      subtitle: 'Approved. Send invoice account for delivery',
      time: '02:22 PM',
      unreadCount: 0,
      badge: 'INVOICED',
      badgeColor: 'text-sky-400 bg-sky-500/10 border-sky-500/20',
      activeProduct: 'Luxury Cotton Polos (50x)',
    },
    {
      id: 'yaba',
      title: 'Emeka (Yaba Market Tech)',
      avatar: '📱',
      avatarBg: 'bg-zinc-700',
      subtitle: '✓✓ Payment settled to Wema account',
      time: 'Yesterday',
      unreadCount: 0,
      badge: 'DELIVERED',
      badgeColor: 'text-zinc-400 bg-zinc-800 border-zinc-700',
      activeProduct: 'iPhone 15 Case Pack',
    },
    {
      id: 'lekki',
      title: 'Blessing (Lekki Phase 1)',
      avatar: '🛍️',
      avatarBg: 'bg-purple-700',
      subtitle: 'Boss, you get size 42 in stock?',
      time: 'Wednesday',
      unreadCount: 0,
      badge: 'INQUIRY',
      badgeColor: 'text-zinc-400 bg-zinc-800 border-zinc-700',
      activeProduct: 'Dunk Low Panda',
    },
  ];

  // ─── Reusable WhatsApp Linked Devices Pairing Screen ───
  const renderLinkedDevicesScreen = (onBack: () => void) => (
    <div className="flex flex-col h-full bg-[#111B21] text-white select-none">
      {/* Top Header */}
      <div className="bg-[#202C33] px-3.5 py-3 flex items-center justify-between border-b border-white/[0.06] flex-shrink-0">
        <div className="flex items-center gap-1.5">
          <button
            onClick={onBack}
            className="p-1 -ml-1 rounded-full hover:bg-white/10 text-[#53bdeb] hover:text-[#72cbf0] transition-colors flex items-center gap-0.5"
            title="Back to Chat"
          >
            <ChevronLeft className="w-5 h-5" />
            <span className="text-xs font-medium">Chats</span>
          </button>
          <span className="font-bold text-sm text-white ml-2">Linked devices</span>
        </div>
        <button
          onClick={onBack}
          className="px-2.5 py-1 rounded-lg bg-emerald-500/20 text-emerald-300 hover:bg-emerald-500/30 text-[11px] font-semibold transition-colors"
        >
          Done
        </button>
      </div>

      {/* Body */}
      <div className="flex-1 overflow-y-auto p-4 flex flex-col gap-3.5">
        {/* Device Sync Illustration & Hero */}
        <div className="flex flex-col items-center justify-center p-4 rounded-2xl bg-[#1F2C34]/60 border border-white/5 text-center">
          <div className="w-12 h-12 rounded-2xl bg-emerald-500/10 border border-emerald-500/25 flex items-center justify-center text-emerald-400 mb-2 shadow-inner">
            <Smartphone className="w-6 h-6" />
          </div>
          <h3 className="font-bold text-sm text-white">Link Biblio to WhatsApp</h3>
          <p className="text-[11px] text-zinc-400 mt-1 max-w-[280px] leading-relaxed">
            Link with your phone number to enable 24/7 autopilot price haggling, escrow locking, and dispatch.
          </p>

          {/* 8-Character Pairing Code Box */}
          <div className="w-full mt-3.5 p-3 rounded-xl bg-black/60 border border-emerald-500/30 text-left shadow-lg">
            <div className="flex items-center justify-between mb-1.5">
              <span className="text-[10px] font-mono text-emerald-400 font-bold uppercase tracking-wider flex items-center gap-1">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                Pairing Code
              </span>
              <span className="text-[10px] font-mono text-zinc-400">Expires in 2:45</span>
            </div>
            <div className="flex items-center justify-between bg-[#111B21] px-3 py-2 rounded-lg border border-white/10">
              <span className="font-mono text-base font-black tracking-[0.25em] text-emerald-300">
                BIBL - 8942
              </span>
              <button
                onClick={() => {
                  navigator.clipboard?.writeText('BIBL-8942');
                  setCopiedAccount(true);
                  setTimeout(() => setCopiedAccount(false), 2000);
                }}
                className="px-2.5 py-1 rounded-md bg-emerald-500 hover:bg-emerald-400 text-black text-[10px] font-bold transition-all"
              >
                {copiedAccount ? 'Copied ✓' : 'Copy'}
              </button>
            </div>
          </div>
        </div>

        {/* Numbered Steps */}
        <div className="space-y-2">
          <span className="text-[10px] font-mono font-bold uppercase tracking-wider text-emerald-400">
            Steps to Link Phone Number:
          </span>
          <div className="space-y-1.5 text-xs">
            <div className="flex items-start gap-2.5 p-2 rounded-xl bg-[#1F2C34]/40 border border-white/5">
              <span className="w-5 h-5 rounded-full bg-emerald-500/20 text-emerald-400 text-[10px] font-bold flex items-center justify-center flex-shrink-0 mt-0.5">
                1
              </span>
              <span className="text-zinc-300 text-[11px] leading-tight">
                Open WhatsApp on your phone &gt; tap <strong>Menu (⋮)</strong> or <strong>Settings</strong>.
              </span>
            </div>

            <div className="flex items-start gap-2.5 p-2 rounded-xl bg-[#1F2C34]/40 border border-white/5">
              <span className="w-5 h-5 rounded-full bg-emerald-500/20 text-emerald-400 text-[10px] font-bold flex items-center justify-center flex-shrink-0 mt-0.5">
                2
              </span>
              <span className="text-zinc-300 text-[11px] leading-tight">
                Select <strong>Linked Devices</strong> &gt; tap <strong>Link with phone number instead</strong>.
              </span>
            </div>

            <div className="flex items-start gap-2.5 p-2 rounded-xl bg-[#1F2C34]/40 border border-white/5">
              <span className="w-5 h-5 rounded-full bg-emerald-500/20 text-emerald-400 text-[10px] font-bold flex items-center justify-center flex-shrink-0 mt-0.5">
                3
              </span>
              <span className="text-zinc-300 text-[11px] leading-tight">
                Enter code <code className="text-emerald-400 font-mono font-bold">BIBL-8942</code> on your phone to complete link.
              </span>
            </div>
          </div>
        </div>

        {/* Device Status Card */}
        <div className="p-2.5 rounded-xl bg-[#1F2C34]/60 border border-emerald-500/25 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-emerald-500/10 text-emerald-400 flex items-center justify-center flex-shrink-0">
              <Zap className="w-4 h-4 fill-emerald-400" />
            </div>
            <div>
              <div className="font-bold text-xs text-white">Biblio Autopilot Engine</div>
              <div className="text-[10px] text-emerald-400 flex items-center gap-1 font-mono mt-0.5">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                <span>
                  {pairingStatus === 'ready'
                    ? 'Handshake Ready • Cloud Baileys Gateway'
                    : 'Linked & Online • Autopilot Active'}
                </span>
              </div>
            </div>
          </div>
          <button
            onClick={() => setPairingStatus(pairingStatus === 'ready' ? 'paired' : 'ready')}
            className={`px-2.5 py-1 rounded-lg text-[10px] font-mono font-bold transition-all ${
              pairingStatus === 'paired'
                ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30'
                : 'bg-emerald-500 text-black hover:bg-emerald-400 shadow-sm'
            }`}
          >
            {pairingStatus === 'paired' ? 'Linked ✓' : 'Pair Device'}
          </button>
        </div>

        {/* Back to Live Autopilot Chat button */}
        <button
          onClick={onBack}
          className="mt-1 w-full py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-black font-bold text-xs transition-all shadow-md flex items-center justify-center gap-1.5 active:scale-[0.99]"
        >
          <span>← Back to Live Autopilot Chat</span>
        </button>
      </div>
    </div>
  );

  // ─── Reusable WhatsApp Chats List Screen ───
  const renderChatsList = (onSelectChat: (id: string) => void) => (
    <div className="flex flex-col h-full bg-[#111B21] select-none">
      {/* Top Header */}
      <div className="bg-[#202C33] px-3.5 py-3 flex items-center justify-between border-b border-white/[0.06] flex-shrink-0">
        <div className="flex items-center gap-2">
          <span className="font-bold text-sm text-white tracking-wide">WhatsApp Business</span>
          <span className="w-2 h-2 rounded-full bg-emerald-400" />
        </div>
        <div className="flex items-center gap-3 text-zinc-300">
          <Camera className="w-4 h-4 cursor-pointer hover:text-white" />
          <Search className="w-4 h-4 cursor-pointer hover:text-white" />

          {/* Three dots ellipsis with blinking indicator beacon */}
          <div className="relative">
            <button
              onClick={() => setShowFoldableMenu(!showFoldableMenu)}
              className="relative p-1 rounded-full hover:bg-white/10 text-zinc-300 hover:text-white transition-colors"
              title="WhatsApp Menu (Link Device)"
            >
              <MoreVertical className="w-4 h-4" />
              {/* Pulsing indicator ring */}
              <span className="absolute -top-1 -right-1 flex h-3 w-3">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-90" />
                <span className="relative inline-flex rounded-full h-3 w-3 bg-emerald-500 border border-black text-[7px] text-black font-black items-center justify-center shadow-sm">
                  !
                </span>
              </span>
            </button>

            {/* WhatsApp Dropdown Menu */}
            {showFoldableMenu && (
              <div className="absolute right-0 top-8 w-48 bg-[#233138] rounded-xl shadow-2xl border border-white/10 py-1.5 z-50 text-xs text-zinc-200">
                <div className="px-3 py-1.5 text-zinc-400 text-[10px] uppercase font-mono tracking-wider border-b border-white/5">
                  WhatsApp Business
                </div>
                <button
                  onClick={() => {
                    setShowFoldableMenu(false);
                    if (deviceMode === 'foldable') {
                      setFoldableLeftView('linked_devices');
                    } else {
                      setIphoneView('linked_devices');
                    }
                  }}
                  className="w-full text-left px-3 py-2 hover:bg-[#182229] flex items-center justify-between text-emerald-400 font-bold bg-emerald-500/10 transition-colors"
                >
                  <span className="flex items-center gap-1.5">
                    <span>Linked devices</span>
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                  </span>
                  <span className="text-[9px] font-mono bg-emerald-500/20 px-1.5 py-0.5 rounded text-emerald-300 font-bold">
                    Link
                  </span>
                </button>
                <button className="w-full text-left px-3 py-2 hover:bg-[#182229] text-zinc-300 opacity-60">
                  Business tools
                </button>
                <button className="w-full text-left px-3 py-2 hover:bg-[#182229] text-zinc-300 opacity-60">
                  New broadcast
                </button>
                <button className="w-full text-left px-3 py-2 hover:bg-[#182229] text-zinc-300 opacity-60">
                  Starred messages
                </button>
                <button className="w-full text-left px-3 py-2 hover:bg-[#182229] text-zinc-300 opacity-60">
                  Settings
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Filter Pills */}
      <div className="px-3 py-2 bg-[#111B21] flex items-center gap-1.5 border-b border-white/[0.04] text-[11px] overflow-x-auto">
        <span className="px-2.5 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 font-semibold border border-emerald-500/30">
          All
        </span>
        <span className="px-2.5 py-0.5 rounded-full bg-zinc-800 text-zinc-400 font-medium hover:text-white cursor-pointer">
          Unread (1)
        </span>
        <span className="px-2.5 py-0.5 rounded-full bg-zinc-800 text-zinc-400 font-medium hover:text-white cursor-pointer">
          Escrow Orders (3)
        </span>
      </div>

      {/* Chat items */}
      <div className="flex-1 overflow-y-auto divide-y divide-white/[0.03]">
        {foldableConversations.map((conv) => {
          const isSelected = selectedDialect === conv.id;
          return (
            <div
              key={conv.id}
              onClick={() => onSelectChat(conv.id)}
              className={`px-3.5 py-3 flex items-center gap-3 cursor-pointer transition-colors ${
                isSelected
                  ? 'bg-[#2A3942]/60 border-l-4 border-emerald-400'
                  : 'hover:bg-[#202C33]/50'
              }`}
            >
              <div className={`w-10 h-10 rounded-full ${conv.avatarBg} flex items-center justify-center text-base flex-shrink-0 shadow-sm border border-white/10`}>
                {conv.avatar}
              </div>
              <div className="flex-1 min-w-0">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-xs text-white truncate">{conv.title}</span>
                  <span className={`text-[10px] font-mono ${isSelected ? 'text-emerald-400' : 'text-zinc-500'}`}>
                    {conv.time}
                  </span>
                </div>
                <div className="text-[11px] text-zinc-400 truncate mt-0.5">
                  {conv.subtitle}
                </div>
                <div className="mt-1 flex items-center gap-1.5">
                  <span className={`text-[9px] font-mono font-bold px-1.5 py-0.2 rounded border ${conv.badgeColor}`}>
                    {conv.badge}
                  </span>
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {/* Autopilot Active Footer with Link Devices Shortcut */}
      <div className="p-3 bg-[#182229] border-t border-white/[0.06] text-xs flex items-center justify-between text-zinc-400">
        <div className="flex items-center gap-1.5">
          <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
          <span className="text-[11px] text-white font-medium">Autopilot Active</span>
        </div>
        <button
          onClick={() => {
            if (deviceMode === 'foldable') {
              setFoldableLeftView('linked_devices');
            } else {
              setIphoneView('linked_devices');
            }
          }}
          className="text-[10px] font-mono text-emerald-400 hover:underline flex items-center gap-1"
        >
          <span>Link Devices</span>
          <span>→</span>
        </button>
      </div>
    </div>
  );

  return (
    <section id="simulator" className="scroll-mt-24 py-16 sm:py-28 bg-paper-100/60 text-ink-950 relative overflow-x-clip border-b border-ink-950/8 w-full max-w-[100vw]">
      <div className="max-w-6xl mx-auto px-3.5 sm:px-6 relative z-10">
        
        {/* Section Header */}
        <Reveal direction="up" distance={34} duration={700} className="text-center max-w-2xl mx-auto mb-6 sm:mb-10">
          <h2 className="text-3xl sm:text-4xl lg:text-5xl font-black tracking-tight text-ink-950 mb-3">
            Experience the Nigerian AI live
          </h2>
          <p className="text-ink-700 text-sm sm:text-base leading-relaxed">
            Haggle in Pidgin, test voice notes, or unfold into native WhatsApp dual-pane view.
          </p>
        </Reveal>

        {/* Compact, Centered Controls Toolbar: Hugs content, hides unconvincing duo on mobile */}
        <Reveal direction="up" distance={26} delay={100} duration={700}>
        <div className="flex flex-wrap items-center justify-center gap-1.5 sm:gap-2.5 max-w-fit mx-auto mb-6 sm:mb-10 p-1 sm:p-1.5 rounded-2xl bg-zinc-900/90 border border-white/10 shadow-xl backdrop-blur-xl">
          {/* Dialect Switcher */}
          <div className="flex items-center gap-1">
            <button
              onClick={() => handleDialectChange('pidgin')}
              className={`px-2.5 py-1.5 sm:px-3 sm:py-1.5 rounded-xl text-[11px] sm:text-xs font-semibold transition-all ${
                selectedDialect === 'pidgin'
                  ? 'bg-emerald-500 text-black shadow-md font-bold'
                  : 'text-zinc-400 hover:text-white hover:bg-white/[0.04]'
              }`}
            >
              🇳🇬 Pidgin
            </button>
            <button
              onClick={() => handleDialectChange('lagos')}
              className={`px-2.5 py-1.5 sm:px-3 sm:py-1.5 rounded-xl text-[11px] sm:text-xs font-semibold transition-all ${
                selectedDialect === 'lagos'
                  ? 'bg-emerald-500 text-black shadow-md font-bold'
                  : 'text-zinc-400 hover:text-white hover:bg-white/[0.04]'
              }`}
            >
              🎙️ Voice Note
            </button>
            <button
              onClick={() => handleDialectChange('formal')}
              className={`px-2.5 py-1.5 sm:px-3 sm:py-1.5 rounded-xl text-[11px] sm:text-xs font-semibold transition-all ${
                selectedDialect === 'formal'
                  ? 'bg-emerald-500 text-black shadow-md font-bold'
                  : 'text-zinc-400 hover:text-white hover:bg-white/[0.04]'
              }`}
            >
              👔 Formal
            </button>
          </div>

          {/* Hardware Device Toggle: Only shown on md+ screens where dual-pane is convincing */}
          <div className="hidden md:flex items-center gap-1 p-0.5 sm:p-1 bg-black/40 rounded-xl border border-white/5 ml-1">
            <button
              onClick={() => setDeviceMode('iphone')}
              className={`flex items-center gap-1.5 px-2.5 py-1 sm:px-3 sm:py-1.5 rounded-lg text-[11px] sm:text-xs font-semibold transition-all duration-300 ${
                deviceMode === 'iphone'
                  ? 'bg-emerald-500 text-zinc-950 shadow-[0_0_12px_rgba(16,185,129,0.35)] font-bold'
                  : 'text-zinc-400 hover:text-white'
              }`}
            >
              <Smartphone className="w-3.5 h-3.5" />
              <span>iPhone 15 Pro</span>
            </button>
            
            <button
              onClick={() => setDeviceMode('foldable')}
              className={`flex items-center gap-1.5 px-2.5 py-1 sm:px-3 sm:py-1.5 rounded-lg text-[11px] sm:text-xs font-semibold transition-all duration-300 ${
                deviceMode === 'foldable'
                  ? 'bg-emerald-500 text-zinc-950 shadow-[0_0_12px_rgba(16,185,129,0.35)] font-bold'
                  : 'text-zinc-400 hover:text-white'
              }`}
            >
              <BookOpen className="w-3.5 h-3.5" />
              <span>Foldable Duo</span>
            </button>
          </div>
        </div>
        </Reveal>

        {/* Device Stage with Smooth Scripted Transition Animation */}
        <div className="flex justify-center items-start w-full transition-all duration-700 ease-[cubic-bezier(0.16,1,0.3,1)]">
          
          {deviceMode === 'iphone' ? (
            /* ================= MODE 1: AUTHENTIC UPRIGHT IPHONE 15 PRO (19.5:9 SLENDER ASPECT RATIO) ================= */
            <div className="w-full grid grid-cols-1 lg:grid-cols-12 gap-8 items-start max-w-5xl mx-auto transition-all duration-700">
              
              {/* Upright iPhone 15 Pro Chassis with Real 19.5:9 Proportions (target anchor for ScrollPhoneJourney handoff) */}
              <div className="lg:col-span-7 flex justify-center w-full">
                {/* Slender Titanium Outer Chassis: Responsive stance that fits comfortably on narrow mobile screens */}
                <div
                  data-phone-anchor="simulator"
                  className="relative w-full max-w-[340px] xs:max-w-[370px] sm:max-w-[420px] h-[670px] xs:h-[720px] sm:h-[785px] p-[3px] sm:p-[3.5px] rounded-[42px] sm:rounded-[52px] bg-gradient-to-b from-[#484a51] via-[#242529] to-[#121316] shadow-[0_30px_90px_-20px_rgba(0,0,0,0.98),0_0_45px_rgba(16,185,129,0.08),inset_0_1px_1px_rgba(255,255,255,0.3)] border border-white/10 flex flex-col mx-auto flex-shrink-0 transition-opacity duration-150"
                >
                  
                  {/* Subtle Earpiece Speaker Slit on Top Titanium Rim */}
                  <div className="absolute top-[8px] left-1/2 -translate-x-1/2 w-14 h-1 bg-zinc-800 rounded-full z-40" />

                  {/* Inner Black Bezel */}
                  <div className="p-[5px] sm:p-[7px] rounded-[39px] sm:rounded-[49px] bg-black h-full flex flex-col">
                    
                    {/* Screen Viewport with Proper Inner Radius */}
                    <div className="rounded-[34px] sm:rounded-[42px] overflow-hidden bg-[#0B141A] relative flex flex-col h-full shadow-inner select-none border border-white/[0.04]">
                      
                      {/* Top Dedicated Status Bar Zone with Centered Dynamic Island */}
                      <div className="relative bg-[#1F2C34] pt-2 px-6 pb-2 z-30 select-none border-b border-white/[0.04] flex-shrink-0">
                        {/* Status bar details */}
                        <div className="flex items-center justify-between text-white text-[12px] font-semibold tracking-tight">
                          <span>9:41</span>
                          <div className="flex items-center gap-1.5 text-white">
                            <svg className="w-3.5 h-2.5" viewBox="0 0 17 12" fill="currentColor">
                              <rect x="0" y="9" width="2.5" height="3" rx="0.5" />
                              <rect x="4.5" y="6" width="2.5" height="6" rx="0.5" />
                              <rect x="9" y="3" width="2.5" height="9" rx="0.5" />
                              <rect x="13.5" y="0" width="2.5" height="12" rx="0.5" />
                            </svg>
                            <span className="text-[10px] font-bold">5G</span>
                            <div className="flex items-center gap-0.5">
                              <div className="w-5 h-2.5 rounded-[4px] border border-white/80 p-0.5 flex items-center">
                                <div className="h-full w-full bg-emerald-400 rounded-[2px]" />
                              </div>
                              <div className="w-0.5 h-1 bg-white/80 rounded-r-sm" />
                            </div>
                          </div>
                        </div>

                        {/* Centered Dynamic Island (properly nestled within the top 44px zone) */}
                        <div className="absolute top-2 left-1/2 -translate-x-1/2 w-[114px] h-[26px] bg-black rounded-full flex items-center justify-between px-2.5 shadow-md border border-white/[0.05] pointer-events-none">
                          <div className="w-2.5 h-2.5 rounded-full bg-[#14151a] border border-[#2a2c33] flex items-center justify-center">
                            <div className="w-1 h-1 rounded-full bg-[#0a1829]" />
                          </div>
                          <div className="flex items-center gap-1.5">
                            <div className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
                          </div>
                        </div>
                      </div>

                      {/* View Router: Linked Devices Screen vs Chats List vs Active Chat */}
                      {iphoneView === 'linked_devices' ? (
                        <div className="flex-1 flex flex-col overflow-hidden">
                          {renderLinkedDevicesScreen(() => setIphoneView('chat'))}
                        </div>
                      ) : iphoneView === 'chats' ? (
                        <div className="flex-1 flex flex-col overflow-hidden">
                          {renderChatsList((id) => {
                            if (id === 'pidgin' || id === 'lagos' || id === 'formal') {
                              handleDialectChange(id);
                            }
                            setIphoneView('chat');
                          })}
                        </div>
                      ) : (
                        <div className="flex-1 flex flex-col overflow-hidden">
                          {/* WhatsApp iOS Header (Cleanly Positioned BELOW Status Bar with Adequate Spacing) */}
                          <div className="bg-[#1F2C34] px-3.5 py-2.5 flex items-center justify-between border-b border-white/[0.06] flex-shrink-0 z-20">
                            <div className="flex items-center gap-2 min-w-0">
                              <button
                                onClick={() => setIphoneView('chats')}
                                className="flex items-center text-[#53bdeb] hover:text-[#72cbf0] -ml-1 transition-colors"
                                title="Back to All Chats"
                              >
                                <ChevronLeft className="w-5 h-5" />
                                <span className="text-xs font-medium">12</span>
                              </button>
                              
                              <div className="w-8 h-8 rounded-full overflow-hidden bg-emerald-600 flex items-center justify-center flex-shrink-0 border border-white/10 shadow-sm">
                                <img src="/biblio-logo.png" alt="Biblio Bot" className="w-full h-full object-cover" />
                              </div>

                              <div className="min-w-0 truncate">
                                <div className="flex items-center gap-1">
                                  <span className="font-bold text-xs text-white truncate">Biblio Agent (Nike Hub)</span>
                                  <ShieldCheck className="w-3.5 h-3.5 text-emerald-400 flex-shrink-0" />
                                </div>
                                <div className="text-[10px] text-emerald-400 flex items-center gap-1 font-mono">
                                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                                  <span>Live Autopilot • 1.8s reply</span>
                                </div>
                              </div>
                            </div>

                            <div className="flex items-center gap-2 text-zinc-300">
                              <Video className="w-4 h-4 cursor-pointer hover:text-white" />
                              <Phone className="w-3.5 h-3.5 cursor-pointer hover:text-white" />
                              
                              {/* Three dots ellipsis with blinking indicator beacon */}
                              <div className="relative">
                                <button
                                  onClick={() => setShowIphoneMenu(!showIphoneMenu)}
                                  className="relative p-1 rounded-full hover:bg-white/10 text-zinc-300 hover:text-white transition-colors"
                                  title="WhatsApp Menu (Link Device)"
                                >
                                  <MoreVertical className="w-4 h-4" />
                                  {/* Pulsing indicator ring */}
                                  <span className="absolute -top-0.5 -right-0.5 flex h-2.5 w-2.5">
                                    <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />
                                    <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-emerald-500 border border-[#1F2C34]" />
                                  </span>
                                </button>

                                {/* Dropdown Menu */}
                                {showIphoneMenu && (
                                  <div className="absolute right-0 top-full mt-1.5 w-48 rounded-xl bg-[#233138] border border-white/10 shadow-2xl py-1 z-50 text-xs">
                                    <button
                                      onClick={() => {
                                        setShowIphoneMenu(false);
                                        setIphoneView('linked_devices');
                                      }}
                                      className="w-full text-left px-3 py-2 hover:bg-[#182229] flex items-center justify-between text-emerald-400 font-bold bg-emerald-500/10 transition-colors"
                                    >
                                      <span className="flex items-center gap-1.5">
                                        <span>Linked devices</span>
                                        <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                                      </span>
                                      <span className="text-[9px] font-mono bg-emerald-500/20 px-1.5 py-0.5 rounded text-emerald-300 font-bold">
                                        Link
                                      </span>
                                    </button>
                                    <button
                                      onClick={() => {
                                        setShowIphoneMenu(false);
                                        setIphoneView('chats');
                                      }}
                                      className="w-full text-left px-3 py-2 hover:bg-[#182229] text-zinc-300 transition-colors"
                                    >
                                      All Chats
                                    </button>
                                    <button
                                      onClick={() => setShowIphoneMenu(false)}
                                      className="w-full text-left px-3 py-2 hover:bg-[#182229] text-zinc-300 opacity-60"
                                    >
                                      Business tools
                                    </button>
                                    <button
                                      onClick={() => setShowIphoneMenu(false)}
                                      className="w-full text-left px-3 py-2 hover:bg-[#182229] text-zinc-300 opacity-60"
                                    >
                                      Settings
                                    </button>
                                  </div>
                                )}
                              </div>
                            </div>
                          </div>

                          {/* WhatsApp Message Stream with Slender Proportions */}
                          <div
                            className="flex-1 p-3.5 overflow-y-auto space-y-3 bg-[#0B141A]"
                            style={{
                              backgroundImage: `radial-gradient(rgba(255, 255, 255, 0.04) 1px, transparent 0)`,
                              backgroundSize: '24px 24px',
                            }}
                          >
                            {/* NDPA E2E Security Chip */}
                            <div className="text-center my-0.5">
                              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md bg-[#182229]/80 border border-white/5 text-[9px] text-amber-300/80 font-mono">
                                🔒 Encrypted with NDPA 2023 compliance
                              </span>
                            </div>

                            {/* In-Chat Device Linking Guidance Banner */}
                            <div className="p-2.5 rounded-xl bg-[#182229]/95 border border-emerald-500/30 shadow-md flex items-center justify-between gap-2.5 my-1">
                              <div className="flex items-center gap-2 min-w-0">
                                <div className="w-7 h-7 rounded-lg bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center text-emerald-400 flex-shrink-0">
                                  <Smartphone className="w-3.5 h-3.5" />
                                </div>
                                <div className="min-w-0">
                                  <div className="text-[11px] font-bold text-white flex items-center gap-1.5">
                                    <span>Link Autopilot Device</span>
                                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-ping" />
                                  </div>
                                  <div className="text-[10px] text-zinc-400 truncate">
                                    Tap <span className="text-white font-mono font-semibold">⋮</span> &gt; <span className="text-emerald-300 font-semibold">Linked devices</span> or tap to pair
                                  </div>
                                </div>
                              </div>
                              <button
                                onClick={() => setIphoneView('linked_devices')}
                                className="px-2 py-1 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-black text-[10px] font-bold flex items-center gap-1 flex-shrink-0 shadow-sm transition-all active:scale-95"
                              >
                                <span>Link</span>
                                <ChevronRight className="w-3 h-3" />
                              </button>
                            </div>

                        {messages.map((msg) => (
                          <div
                            key={msg.id}
                            className={`flex ${msg.sender === 'customer' ? 'justify-end' : 'justify-start'}`}
                          >
                            <div
                              className={`max-w-[88%] rounded-2xl px-3.5 py-2 text-xs shadow-md relative ${
                                msg.sender === 'customer'
                                  ? 'bg-[#005C4B] text-white rounded-tr-xs'
                                  : 'bg-[#202C33] text-zinc-100 rounded-tl-xs border border-white/[0.06]'
                              }`}
                            >
                              {/* Voice Note Audio Bar */}
                              {msg.isAudio && (
                                <div 
                                  onClick={() => togglePlayAudio(msg.id, msg.text)}
                                  className="flex items-center gap-2 mb-2 p-1.5 rounded-xl bg-black/25 hover:bg-black/40 border border-white/10 text-emerald-300 font-semibold text-[11px] cursor-pointer transition-colors group select-none"
                                  title={playingAudioId === msg.id ? "Pause voice note" : "Play voice note"}
                                >
                                  <div className={`w-7 h-7 rounded-full flex items-center justify-center flex-shrink-0 transition-transform active:scale-90 ${
                                    playingAudioId === msg.id 
                                      ? 'bg-emerald-400 text-black shadow-[0_0_12px_rgba(52,211,153,0.5)]' 
                                      : 'bg-emerald-500 text-black group-hover:scale-105'
                                  }`}>
                                    {playingAudioId === msg.id ? (
                                      <Pause className="w-3.5 h-3.5 fill-black" />
                                    ) : (
                                      <Play className="w-3.5 h-3.5 fill-black ml-0.5" />
                                    )}
                                  </div>
                                  <div className="flex-1 flex items-center gap-0.5 h-6">
                                    {[12, 20, 8, 24, 16, 12, 6, 18, 14, 22, 10, 16].map((barHeight, bIdx) => {
                                      const isPast = playingAudioId === msg.id && (bIdx / 12) <= (audioElapsed / 14);
                                      return (
                                        <div
                                          key={bIdx}
                                          className={`w-1 rounded-full transition-all duration-200 ${
                                            isPast
                                              ? 'bg-white shadow-[0_0_6px_rgba(255,255,255,0.6)]'
                                              : playingAudioId === msg.id
                                              ? 'bg-emerald-300 animate-pulse'
                                              : 'bg-emerald-400/80'
                                          }`}
                                          style={{
                                            height: playingAudioId === msg.id 
                                              ? `${Math.max(6, Math.min(24, barHeight + ((bIdx + audioElapsed) % 3) * 4 - 4))}px` 
                                              : `${barHeight}px`,
                                          }}
                                        />
                                      );
                                    })}
                                  </div>
                                  <div className="text-[10px] text-emerald-200 font-mono flex items-center gap-1">
                                    <span>
                                      {playingAudioId === msg.id
                                        ? `0:${audioElapsed < 10 ? '0' + audioElapsed : audioElapsed}`
                                        : (msg.audioDuration || '0:14')}
                                    </span>
                                    {playingAudioId === msg.id && (
                                      <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-ping" />
                                    )}
                                  </div>
                                </div>
                              )}

                              <p className="leading-relaxed text-[12px]">{msg.text}</p>

                              {/* Paystack VAN Card */}
                              {msg.hasVanCard && msg.vanDetails && (
                                <div className="mt-2.5 p-3 rounded-xl bg-[#141E24] border border-white/[0.08] space-y-2">
                                  <div className="flex items-center justify-between gap-2 text-[11px]">
                                    <span className="flex items-center gap-1.5 font-semibold text-white truncate min-w-0">
                                      <Building className="w-3.5 h-3.5 text-emerald-400 flex-shrink-0" />
                                      <span className="truncate">{msg.vanDetails.bank}</span>
                                    </span>
                                    <span className="text-[10px] text-emerald-400 font-mono whitespace-nowrap flex-shrink-0">
                                      {msg.vanDetails.expiresIn}
                                    </span>
                                  </div>

                                  <div className="flex items-center justify-between gap-2 bg-black/45 px-3 py-2 rounded-lg border border-white/[0.06]">
                                    <span className="font-mono font-bold text-white tracking-wider text-xs whitespace-nowrap">
                                      {msg.vanDetails.accountNo}
                                    </span>
                                    <button
                                      onClick={() => handleCopyAccount(msg.vanDetails!.accountNo.replace(/\s+/g, ''))}
                                      className="text-[10px] text-emerald-400 hover:text-emerald-300 flex items-center gap-1 font-semibold whitespace-nowrap flex-shrink-0"
                                    >
                                      {copiedAccount ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                                      <span>{copiedAccount ? 'Copied' : 'Copy'}</span>
                                    </button>
                                  </div>

                                  <div className="flex justify-between items-center gap-2 text-[10px] text-zinc-400">
                                    <span className="whitespace-nowrap">Locked amount</span>
                                    <span className="font-bold font-mono text-emerald-300 text-xs whitespace-nowrap">
                                      {msg.vanDetails.amount}
                                    </span>
                                  </div>
                                </div>
                              )}

                              {/* Kwik Rider Card */}
                              {msg.hasRiderCard && msg.riderDetails && (
                                <div className="mt-2 px-3 py-2 rounded-xl bg-[#141E24] border border-amber-400/25 flex items-center justify-between gap-2">
                                  <span className="flex items-center gap-1.5 text-[11px] font-semibold text-amber-300 whitespace-nowrap">
                                    <Bike className="w-3.5 h-3.5 flex-shrink-0" />
                                    <span>{msg.riderDetails.courier}</span>
                                  </span>
                                  <span className="text-emerald-400 text-[10px] font-mono font-semibold whitespace-nowrap flex-shrink-0">
                                    {msg.riderDetails.eta}
                                  </span>
                                </div>
                              )}

                              {/* Timestamp & Blue Checks */}
                              <div className="flex items-center justify-end gap-1 mt-1 text-[9px] text-zinc-400">
                                <span>{msg.timestamp}</span>
                                {msg.sender === 'customer' && (
                                  <CheckCheck className="w-3.5 h-3.5 text-[#53bdeb]" />
                                )}
                              </div>
                            </div>
                          </div>
                        ))}

                        {isTyping && (
                          <div className="flex items-center gap-1.5 text-zinc-400 text-xs pl-2">
                            <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-bounce" />
                            <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-bounce [animation-delay:0.2s]" />
                            <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-bounce [animation-delay:0.4s]" />
                            <span className="text-[10px] text-zinc-500 ml-1">typing...</span>
                          </div>
                        )}
                      </div>

                      {/* WhatsApp iOS Input Dock */}
                      <form onSubmit={handleSendMessage} className="bg-[#202C33] px-2.5 py-2 flex items-center gap-2 border-t border-white/[0.06] flex-shrink-0">
                        <button type="button" className="text-zinc-400 hover:text-white p-1">
                          <Plus className="w-5 h-5 text-[#53bdeb]" />
                        </button>
                        
                        <input
                          type="text"
                          value={inputMsg}
                          onChange={(e) => setInputMsg(e.target.value)}
                          placeholder="Type a message or price offer..."
                          className="flex-1 bg-[#2A3942] text-white placeholder-zinc-400 text-xs rounded-full px-3.5 py-2 outline-none focus:ring-1 focus:ring-emerald-500"
                        />

                        {inputMsg.trim() ? (
                          <button
                            type="submit"
                            className="p-2 rounded-full bg-emerald-500 text-black hover:bg-emerald-400 transition-colors shadow-md"
                          >
                            <Send className="w-3.5 h-3.5" />
                          </button>
                        ) : (
                          <div className="flex items-center gap-1.5 text-zinc-400">
                            <Camera className="w-4 h-4 cursor-pointer hover:text-white" />
                            <Mic className="w-4 h-4 cursor-pointer hover:text-white" />
                          </div>
                        )}
                      </form>

                      {/* iOS Home Indicator Bar */}
                      <div className="bg-[#202C33] pt-1 pb-2 flex justify-center flex-shrink-0">
                        <div className="w-32 h-1 bg-white/40 rounded-full" />
                      </div>
                    </div>
                  )}

                    </div>
                  </div>
                </div>
              </div>

              {/* Exterior Telemetry: Clean Light Theme, Scenario-Reactive & Sticky on Desktop */}
              {(() => {
                const telemetryByDialect = {
                  pidgin: {
                    latency: '1.84s',
                    steps: [
                      {
                        num: '01',
                        title: 'Floor Price Enforced',
                        desc: 'Countered ₦37,000 with ₦38,500 + free brush to protect your margin.',
                      },
                      {
                        num: '02',
                        title: 'Paystack VAN Escrow',
                        desc: '30-minute Wema Bank account locked to order. Zero fake alerts.',
                      },
                      {
                        num: '03',
                        title: 'Automated Kwik Dispatch',
                        desc: 'Rider summoned automatically on bank webhook with pickup PIN.',
                      },
                    ],
                  },
                  lagos: {
                    latency: '1.42s',
                    steps: [
                      {
                        num: '01',
                        title: 'Voice Note Transcribed',
                        desc: 'Extracted 2× 30" bone straight bundles & Ikeja GRA address from audio.',
                      },
                      {
                        num: '02',
                        title: 'Titan Trust VAN Locked',
                        desc: 'One-time ₦360,000 virtual account generated before dispatch.',
                      },
                      {
                        num: '03',
                        title: 'Same-Day Ikeja Rider',
                        desc: 'Kwik bike placed on standby for instant handoff upon NIBSS credit.',
                      },
                    ],
                  },
                  formal: {
                    latency: '0.96s',
                    steps: [
                      {
                        num: '01',
                        title: 'Wholesale Tier Quoted',
                        desc: 'Applied 50-unit cotton polo rate (₦7,500/unit) instantly.',
                      },
                      {
                        num: '02',
                        title: 'Corporate Escrow Issued',
                        desc: 'Generated dedicated ₦375,000 Wema Bank settlement account.',
                      },
                      {
                        num: '03',
                        title: 'Victoria Island Dispatch',
                        desc: 'Booked Kwik #KW-902 (18m ETA) with live SMS tracking.',
                      },
                    ],
                  },
                }[selectedDialect];

                return (
                  <div className="lg:col-span-5 lg:sticky lg:top-28 lg:self-start space-y-3.5">
                    <Reveal direction="right" distance={24} delay={120} duration={560}>
                      <div className="rounded-3xl bg-white border border-ink-950/10 p-6 sm:p-7 shadow-elev-1">
                        {/* Header Row */}
                        <div className="flex items-center justify-between pb-4 mb-5 border-b border-ink-950/8">
                          <span className="text-xs font-bold text-ink-950 uppercase tracking-[0.12em] font-mono">
                            Telemetry • {telemetryByDialect.latency}
                          </span>
                          <span className="flex items-center gap-1.5 text-[11px] font-mono font-semibold text-settled-600">
                            <span
                              className={`w-1.5 h-1.5 rounded-full ${
                                aiPaused ? 'bg-amber-500' : 'bg-settled-600 animate-pulse'
                              }`}
                            />
                            {aiPaused ? 'Paused' : 'Autopilot Live'}
                          </span>
                        </div>

                        {/* Clean Hairline-Divided Telemetry Steps */}
                        <div className="divide-y divide-ink-950/[0.07]">
                          {telemetryByDialect.steps.map((step) => (
                            <div key={step.num} className="py-3.5 first:pt-0 last:pb-0 flex items-start gap-3.5">
                              <span className="font-mono text-xs font-bold text-ember-600 pt-0.5 flex-shrink-0">
                                {step.num}
                              </span>
                              <div>
                                <div className="font-bold text-ink-950 text-sm leading-snug">
                                  {step.title}
                                </div>
                                <div className="text-xs text-ink-700 mt-0.5 leading-relaxed">
                                  {step.desc}
                                </div>
                              </div>
                            </div>
                          ))}
                        </div>

                        {/* Desktop-Only 3D Dual-Screen Switch Button (hidden on mobile where Foldable isn't supported) */}
                        <div className="hidden md:block pt-5 mt-5 border-t border-ink-950/8">
                          <button
                            type="button"
                            onClick={() => setDeviceMode('foldable')}
                            className="w-full py-2.5 px-4 rounded-xl bg-ink-950 hover:bg-ember-500 text-white text-xs font-semibold flex items-center justify-center gap-2 transition-all duration-200 group active:scale-[0.98]"
                          >
                            <BookOpen className="w-3.5 h-3.5" />
                            <span>Unfold 3D Dual-Screen</span>
                            <span className="group-hover:translate-x-0.5 transition-transform">→</span>
                          </button>
                        </div>
                      </div>
                    </Reveal>

                    {/* Interactive Human Veto Control Bar */}
                    <Reveal direction="right" distance={20} delay={180} duration={540}>
                      <div className="rounded-2xl bg-white border border-ink-950/10 px-4 py-3.5 flex items-center justify-between gap-3 text-xs shadow-elev-1">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <ShieldCheck
                            className={`w-4 h-4 flex-shrink-0 ${
                              aiPaused ? 'text-amber-600' : 'text-settled-600'
                            }`}
                          />
                          <span className="text-ink-700 truncate">
                            Human veto:{' '}
                            <code className="font-mono font-bold text-ink-950">
                              {aiPaused ? '/resume' : '/pause'}
                            </code>
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => setAiPaused((prev) => !prev)}
                          className={`px-3 py-1 rounded-lg font-mono text-[11px] font-bold transition-colors flex-shrink-0 ${
                            aiPaused
                              ? 'bg-ember-50 text-ember-600 hover:bg-ember-500 hover:text-white'
                              : 'bg-paper-100 text-ink-950 hover:bg-ink-950 hover:text-white'
                          }`}
                        >
                          {aiPaused ? 'Resume AI' : 'Pause AI'}
                        </button>
                      </div>
                    </Reveal>
                  </div>
                );
              })()}

            </div>
          ) : (
            /* ================= MODE 2: TRUE 3D BI-FOLD WHATSAPP DUO HARDWARE ================= */
            <div
              className="w-full max-w-5xl mx-auto transition-all duration-700 py-4 px-2 sm:px-6 overflow-visible"
              style={{ perspective: '1900px' }}
              onMouseMove={(e) => {
                const rect = e.currentTarget.getBoundingClientRect();
                const px = (e.clientX - rect.left) / rect.width - 0.5;
                const py = (e.clientY - rect.top) / rect.height - 0.5;
                setDuoTilt({
                  rx: Math.max(1, Math.min(13, 7 - py * 10)),
                  ry: Math.max(-13, Math.min(13, -3 + px * 14)),
                });
              }}
              onMouseLeave={() => setDuoTilt({ rx: 7, ry: -5 })}
            >
              <div
                className="relative transition-transform duration-500 ease-[cubic-bezier(0.16,1,0.3,1)]"
                style={{
                  transformStyle: 'preserve-3d',
                  transform: `rotateX(${duoTilt.rx}deg) rotateY(${duoTilt.ry}deg)`,
                }}
              >
                {/* Floating ambient desk shadow beneath the 3D open-book foldable */}
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute -bottom-10 left-[6%] right-[6%] h-14 rounded-full bg-ink-950/35 blur-3xl"
                  style={{ transform: 'translateZ(-42px)' }}
                />

                {/* Extruded 3D Metallic Titanium Chassis Thickness */}
                <div
                  aria-hidden="true"
                  className="hidden md:block pointer-events-none absolute inset-0 rounded-[44px]"
                  style={{
                    background:
                      'linear-gradient(135deg, #b8beca 0%, #525866 30%, #1c1e24 65%, #8b92a1 100%)',
                    transform: 'translate3d(0px, 11px, -14px)',
                    boxShadow: '0 32px 72px rgba(15, 17, 21, 0.45)',
                  }}
                />
                <div
                  aria-hidden="true"
                  className="hidden md:block pointer-events-none absolute inset-0 rounded-[44px]"
                  style={{
                    background: 'linear-gradient(180deg, #7f8694 0%, #2a2d36 55%, #111317 100%)',
                    transform: 'translate3d(0px, 6px, -7px)',
                  }}
                />

                {/* Dual-Screen 3D Foldable Hardware Frame */}
                <div
                  className="relative rounded-[32px] sm:rounded-[44px] p-2 sm:p-3.5 bg-gradient-to-b from-[#464a54] via-[#202228] to-[#0D0E12] border border-white/20 shadow-[0_30px_90px_-20px_rgba(0,0,0,0.85),inset_0_1px_1px_rgba(255,255,255,0.4)]"
                  style={{ transformStyle: 'preserve-3d' }}
                >
                  {/* Open-Book Bi-Fold Display Stage */}
                  <div
                    className="flex flex-col md:flex-row rounded-[24px] sm:rounded-[30px] h-[660px] md:h-[620px] relative overflow-hidden bg-black"
                  >
                    {/* ====== LEFT WING (38% WIDTH): ANGLED SLIGHTLY INWARD LIKE A REAL OPEN BOOK ====== */}
                    <div
                      className="w-full md:w-[38%] flex flex-col h-[260px] md:h-full bg-[#111B21] overflow-hidden border-b md:border-b-0 border-white/10 flex-shrink-0 relative shadow-[inset_-14px_0_24px_rgba(0,0,0,0.45)]"
                    >
                      {/* Subtle specular glass reflection across left display */}
                      <div
                        aria-hidden="true"
                        className="pointer-events-none absolute inset-0 z-30"
                        style={{
                          background:
                            'linear-gradient(115deg, rgba(255,255,255,0.08) 0%, rgba(255,255,255,0.01) 35%, transparent 60%, rgba(0,0,0,0.28) 100%)',
                        }}
                      />
                      {foldableLeftView === 'linked_devices' ? (
                        renderLinkedDevicesScreen(() => setFoldableLeftView('chats'))
                      ) : (
                        renderChatsList((id) => {
                          if (id === 'pidgin' || id === 'lagos' || id === 'formal') {
                            handleDialectChange(id);
                          }
                        })
                      )}
                    </div>

                    {/* ====== SCULPTED 3D ANODIZED TITANIUM MECHANICAL HINGE SPINE ====== */}
                    <div
                      className="hidden md:flex flex-col items-center justify-between w-5 relative py-7 select-none flex-shrink-0 z-20"
                      style={{
                        background:
                          'linear-gradient(90deg, #090A0D 0%, #3a3e47 22%, #6c7280 48%, #262930 76%, #090A0D 100%)',
                        boxShadow:
                          'inset 0 2px 6px rgba(255,255,255,0.2), 0 0 22px rgba(0,0,0,0.7)',
                      }}
                    >
                      <div className="w-2.5 h-6 rounded-full bg-gradient-to-b from-zinc-400 via-zinc-700 to-zinc-900 border border-white/15 shadow-inner" />
                      <div className="w-1.5 h-32 rounded-full bg-gradient-to-b from-zinc-500/40 via-white/25 to-zinc-700/40" />
                      <div className="w-2.5 h-6 rounded-full bg-gradient-to-b from-zinc-400 via-zinc-700 to-zinc-900 border border-white/15 shadow-inner" />
                    </div>

                    {/* ====== RIGHT WING (62% WIDTH): ANGLED GENTLY INWARD WITH REALISTIC FOLD CREASE ====== */}
                    <div
                      className="flex-1 flex flex-col h-full bg-[#0B141A] overflow-hidden relative shadow-[inset_16px_0_28px_rgba(0,0,0,0.52)]"
                    >
                      {/* Subtle fold shadow & ambient glass sheen on right display */}
                      <div
                        aria-hidden="true"
                        className="pointer-events-none absolute inset-0 z-30"
                        style={{
                          background:
                            'linear-gradient(90deg, rgba(0,0,0,0.32) 0%, transparent 10%, rgba(255,255,255,0.04) 48%, rgba(255,255,255,0.09) 100%)',
                        }}
                      />
                    
                    {/* Right Screen Chat Top Bar */}
                    <div className="bg-[#202C33] px-4 py-2.5 flex items-center justify-between border-b border-white/[0.06] flex-shrink-0">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <div className="w-8 h-8 rounded-full overflow-hidden bg-emerald-600 flex items-center justify-center flex-shrink-0 border border-white/10 shadow-sm">
                          <img src="/biblio-logo.png" alt="Biblio Bot" className="w-full h-full object-cover" />
                        </div>
                        <div className="min-w-0 truncate">
                          <div className="flex items-center gap-1">
                            <span className="font-bold text-xs text-white truncate">
                              Biblio Agent • {selectedDialect === 'pidgin' ? 'Nike Hub' : selectedDialect === 'lagos' ? 'Hair Studio' : 'Wholesale VI'}
                            </span>
                            <ShieldCheck className="w-3.5 h-3.5 text-emerald-400 flex-shrink-0" />
                          </div>
                          <div className="text-[10px] text-emerald-400 flex items-center gap-1 font-mono">
                            <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                            <span>1.8s Response • Floor Enforced</span>
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center gap-3 text-zinc-300">
                        <Video className="w-4 h-4 cursor-pointer hover:text-white" />
                        <Phone className="w-3.5 h-3.5 cursor-pointer hover:text-white" />
                        {/* Three dots ellipsis with blinking indicator beacon for Linked Devices */}
                        <div className="relative">
                          <button
                            onClick={() => setFoldableLeftView(foldableLeftView === 'linked_devices' ? 'chats' : 'linked_devices')}
                            className="relative p-1 rounded-full hover:bg-white/10 text-zinc-300 hover:text-white transition-colors"
                            title="Toggle Linked Devices (Left Pane)"
                          >
                            <MoreVertical className="w-4 h-4" />
                            <span className="absolute -top-0.5 -right-0.5 flex h-2.5 w-2.5">
                              <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />
                              <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-emerald-500 border border-[#1F2C34]" />
                            </span>
                          </button>
                        </div>
                      </div>
                    </div>

                    {/* Chat Message Stream */}
                    <div
                      className="flex-1 p-4 overflow-y-auto space-y-3 bg-[#0B141A]"
                      style={{
                        backgroundImage: `radial-gradient(rgba(255, 255, 255, 0.04) 1px, transparent 0)`,
                        backgroundSize: '24px 24px',
                      }}
                    >
                      {/* Security notice */}
                      <div className="text-center my-0.5">
                        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md bg-[#182229]/80 border border-white/5 text-[9px] text-amber-300/80 font-mono">
                          🔒 Messages are end-to-end encrypted with NDPA 2023 compliance
                        </span>
                      </div>

                      {/* In-Chat Device Linking Guidance Banner */}
                      <div className="p-2.5 rounded-xl bg-[#182229]/95 border border-emerald-500/30 shadow-md flex items-center justify-between gap-2.5 my-1">
                        <div className="flex items-center gap-2 min-w-0">
                          <div className="w-7 h-7 rounded-lg bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center text-emerald-400 flex-shrink-0">
                            <Smartphone className="w-3.5 h-3.5" />
                          </div>
                          <div className="min-w-0">
                            <div className="text-[11px] font-bold text-white flex items-center gap-1.5">
                              <span>Link Autopilot Device</span>
                              <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-ping" />
                            </div>
                            <div className="text-[10px] text-zinc-400 truncate">
                              Tap <span className="text-white font-mono font-semibold">⋮</span> &gt; <span className="text-emerald-300 font-semibold">Linked devices</span> or tap to pair
                            </div>
                          </div>
                        </div>
                        <button
                          onClick={() => setFoldableLeftView('linked_devices')}
                          className="px-2 py-1 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-black text-[10px] font-bold flex items-center gap-1 flex-shrink-0 shadow-sm transition-all active:scale-95"
                        >
                          <span>Link</span>
                          <ChevronRight className="w-3 h-3" />
                        </button>
                      </div>

                      {messages.map((msg) => (
                        <div
                          key={msg.id}
                          className={`flex ${msg.sender === 'customer' ? 'justify-end' : 'justify-start'}`}
                        >
                          <div
                            className={`max-w-[85%] rounded-2xl px-3.5 py-2 text-xs shadow-md ${
                              msg.sender === 'customer'
                                ? 'bg-[#005C4B] text-white rounded-tr-xs'
                                : 'bg-[#202C33] text-zinc-100 rounded-tl-xs border border-white/[0.06]'
                            }`}
                          >
                            {/* Voice Note Audio Bar */}
                              {msg.isAudio && (
                                <div 
                                  onClick={() => togglePlayAudio(msg.id, msg.text)}
                                  className="flex items-center gap-2 mb-2 p-1.5 rounded-xl bg-black/25 hover:bg-black/40 border border-white/10 text-emerald-300 font-semibold text-[11px] cursor-pointer transition-colors group select-none"
                                  title={playingAudioId === msg.id ? "Pause voice note" : "Play voice note"}
                                >
                                  <div className={`w-7 h-7 rounded-full flex items-center justify-center flex-shrink-0 transition-transform active:scale-90 ${
                                    playingAudioId === msg.id 
                                      ? 'bg-emerald-400 text-black shadow-[0_0_12px_rgba(52,211,153,0.5)]' 
                                      : 'bg-emerald-500 text-black group-hover:scale-105'
                                  }`}>
                                    {playingAudioId === msg.id ? (
                                      <Pause className="w-3.5 h-3.5 fill-black" />
                                    ) : (
                                      <Play className="w-3.5 h-3.5 fill-black ml-0.5" />
                                    )}
                                  </div>
                                  <div className="flex-1 flex items-center gap-0.5 h-6">
                                    {[12, 20, 8, 24, 16, 12, 6, 18, 14, 22, 10, 16].map((barHeight, bIdx) => {
                                      const isPast = playingAudioId === msg.id && (bIdx / 12) <= (audioElapsed / 14);
                                      return (
                                        <div
                                          key={bIdx}
                                          className={`w-1 rounded-full transition-all duration-200 ${
                                            isPast
                                              ? 'bg-white shadow-[0_0_6px_rgba(255,255,255,0.6)]'
                                              : playingAudioId === msg.id
                                              ? 'bg-emerald-300 animate-pulse'
                                              : 'bg-emerald-400/80'
                                          }`}
                                          style={{
                                            height: playingAudioId === msg.id 
                                              ? `${Math.max(6, Math.min(24, barHeight + ((bIdx + audioElapsed) % 3) * 4 - 4))}px` 
                                              : `${barHeight}px`,
                                          }}
                                        />
                                      );
                                    })}
                                  </div>
                                  <div className="text-[10px] text-emerald-200 font-mono flex items-center gap-1">
                                    <span>
                                      {playingAudioId === msg.id
                                        ? `0:${audioElapsed < 10 ? '0' + audioElapsed : audioElapsed}`
                                        : (msg.audioDuration || '0:14')}
                                    </span>
                                    {playingAudioId === msg.id && (
                                      <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-ping" />
                                    )}
                                  </div>
                                </div>
                              )}

                            <p className="leading-relaxed text-[12px]">{msg.text}</p>

                            {/* Paystack VAN Escrow Card */}
                            {msg.hasVanCard && msg.vanDetails && (
                              <div className="mt-2.5 p-3 rounded-xl bg-[#141E24] border border-white/[0.08] space-y-2">
                                <div className="flex items-center justify-between gap-2 text-[11px]">
                                  <span className="flex items-center gap-1.5 font-semibold text-white truncate min-w-0">
                                    <Building className="w-3.5 h-3.5 text-emerald-400 flex-shrink-0" />
                                    <span className="truncate">{msg.vanDetails.bank}</span>
                                  </span>
                                  <span className="text-[10px] text-emerald-400 font-mono whitespace-nowrap flex-shrink-0">
                                    {msg.vanDetails.expiresIn}
                                  </span>
                                </div>
                                <div className="flex items-center justify-between gap-2 bg-black/45 px-3 py-2 rounded-lg border border-white/[0.06] font-mono text-xs">
                                  <span className="text-white font-bold tracking-wider whitespace-nowrap">
                                    {msg.vanDetails.accountNo}
                                  </span>
                                  <button
                                    onClick={() => handleCopyAccount(msg.vanDetails!.accountNo.replace(/\s+/g, ''))}
                                    className="text-emerald-400 hover:text-emerald-300 text-[10px] font-semibold flex items-center gap-1 whitespace-nowrap flex-shrink-0"
                                  >
                                    {copiedAccount ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                                    <span>{copiedAccount ? 'Copied' : 'Copy'}</span>
                                  </button>
                                </div>
                                <div className="flex justify-between items-center gap-2 text-[10px] text-zinc-400">
                                  <span className="whitespace-nowrap">Locked amount</span>
                                  <span className="font-bold font-mono text-emerald-300 text-xs whitespace-nowrap">
                                    {msg.vanDetails.amount}
                                  </span>
                                </div>
                              </div>
                            )}

                            {/* Kwik Rider Card */}
                            {msg.hasRiderCard && msg.riderDetails && (
                              <div className="mt-2 px-3 py-2 rounded-xl bg-[#141E24] border border-amber-400/25 flex items-center justify-between gap-2">
                                <span className="flex items-center gap-1.5 text-[11px] font-semibold text-amber-300 whitespace-nowrap">
                                  <Bike className="w-3.5 h-3.5 flex-shrink-0" />
                                  <span>{msg.riderDetails.courier}</span>
                                </span>
                                <span className="text-emerald-400 text-[10px] font-mono font-semibold whitespace-nowrap flex-shrink-0">
                                  {msg.riderDetails.eta}
                                </span>
                              </div>
                            )}

                            {/* Checks */}
                            <div className="flex items-center justify-end gap-1 mt-1 text-[9px] text-zinc-400">
                              <span>{msg.timestamp}</span>
                              {msg.sender === 'customer' && (
                                <CheckCheck className="w-3.5 h-3.5 text-[#53bdeb]" />
                              )}
                            </div>
                          </div>
                        </div>
                      ))}

                      {isTyping && (
                        <div className="flex items-center gap-1.5 text-zinc-400 text-xs pl-2">
                          <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-bounce" />
                          <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-bounce [animation-delay:0.2s]" />
                          <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-bounce [animation-delay:0.4s]" />
                          <span className="text-[10px] text-zinc-500 ml-1">typing...</span>
                        </div>
                      )}
                    </div>

                    {/* Quick Merchant Controls Strip (Native to WhatsApp Foldable Business Edition) */}
                    <div className="px-3.5 py-2 bg-[#182229] border-t border-white/[0.06] flex items-center justify-between text-xs gap-2">
                      <div className="flex items-center gap-2">
                        <button
                          onClick={handleReleaseEscrow}
                          className={`px-3 py-1.5 rounded-lg font-bold text-[11px] flex items-center gap-1 transition-all ${
                            escrowReleased
                              ? 'bg-emerald-400 text-black shadow-md'
                              : 'bg-emerald-500 hover:bg-emerald-400 text-zinc-950'
                          }`}
                        >
                          <Check className="w-3 h-3" />
                          <span>{escrowReleased ? 'Escrow Released to Bank!' : 'Release Escrow'}</span>
                        </button>

                        <button
                          onClick={() => setAiPaused(!aiPaused)}
                          className={`px-3 py-1.5 rounded-lg border text-[11px] font-semibold flex items-center gap-1 transition-all ${
                            aiPaused
                              ? 'bg-amber-500/20 border-amber-500/40 text-amber-300'
                              : 'bg-zinc-800/90 border-white/10 text-zinc-300 hover:text-white'
                          }`}
                        >
                          {aiPaused ? <Play className="w-3 h-3" /> : <Pause className="w-3 h-3" />}
                          <span>{aiPaused ? 'Resume AI' : 'Pause AI'}</span>
                        </button>
                      </div>

                      <div className="hidden sm:flex items-center gap-1.5 text-[10px] text-zinc-400 font-mono">
                        <Bike className="w-3.5 h-3.5 text-amber-400" />
                        <span>Kwik #KW-81 (14m ETA)</span>
                      </div>
                    </div>

                    {/* WhatsApp Input Bar */}
                    <form onSubmit={handleSendMessage} className="bg-[#202C33] px-3 py-2 flex items-center gap-2 border-t border-white/[0.06]">
                      <button type="button" className="text-zinc-400 hover:text-white p-1">
                        <Plus className="w-5 h-5 text-[#53bdeb]" />
                      </button>
                      
                      <input
                        type="text"
                        value={inputMsg}
                        onChange={(e) => setInputMsg(e.target.value)}
                        placeholder="Type a message or price offer..."
                        className="flex-1 bg-[#2A3942] text-white placeholder-zinc-400 text-xs rounded-full px-3.5 py-2 outline-none focus:ring-1 focus:ring-emerald-500"
                      />

                      {inputMsg.trim() ? (
                        <button
                          type="submit"
                          className="p-2 rounded-full bg-emerald-500 text-black hover:bg-emerald-400 transition-colors shadow-md"
                        >
                          <Send className="w-3.5 h-3.5" />
                        </button>
                      ) : (
                        <div className="flex items-center gap-1.5 text-zinc-400">
                          <Camera className="w-4 h-4 cursor-pointer hover:text-white" />
                          <Mic className="w-4 h-4 cursor-pointer hover:text-white" />
                        </div>
                      )}
                    </form>

                  </div>

                </div>
              </div>
              </div>

            </div>
          )}

        </div>

      </div>
    </section>
  );
};
