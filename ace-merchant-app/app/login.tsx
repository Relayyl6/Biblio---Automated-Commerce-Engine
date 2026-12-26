import React, { useState, useRef, useEffect } from 'react';
import {
  View,
  Text,
  TextInput,
  Pressable,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  Modal,
  Linking,
} from 'react-native';
import { useRouter } from 'expo-router';
import {
  Phone,
  ShieldCheck,
  ArrowLeft,
  HelpCircle,
  ChevronDown,
  X,
  Store,
  Calendar,
  CheckCircle2,
  Shield,
  Bell,
  Smartphone,
  Mail,
  Lock,
  MapPin,
  MessageCircle,
  Sliders,
  Landmark,
  Package,
  Sparkles,
  ShoppingBag,
  Utensils,
  Cpu,
  Briefcase,
  Scissors,
} from 'lucide-react-native';
import Animated, {
  FadeInUp,
  FadeInDown,
  FadeIn,
  FadeInRight,
  Layout,
} from 'react-native-reanimated';
import { useColorScheme } from 'nativewind';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useAuthStore } from '../src/store/authStore';
import {
  api,
  API_URL,
  DEFAULT_API_URL,
  hydrateCustomApiUrl,
  setCustomApiUrl,
  testBackendHealth,
} from '../src/api/client';
import { colors, radius, shadows, typography } from '../theme';
import { InlineLoadingDots } from '../src/components/PulsingSkeleton';
import { normalizePhoneNumber, isValidPhoneNumber, safeHaptics } from '../src/utils/sanitizers';
import { BeanMascot, type BeanState } from '../src/components/BeanMascot';
import { SetupProgress } from '../src/components/SetupProgress';
import { ChoiceRow } from '../src/components/ChoiceRow';
import { MarketReceipt } from '../src/components/MarketReceipt';
import { OsmLocationPicker, type SelectedLocation } from '../src/components/OsmLocationPicker';

const TOTAL_STEPS = 12;
const OTP_LENGTH = 6;

const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

const DAYS = Array.from({ length: 31 }, (_, i) => String(i + 1));
const CURRENT_YEAR = new Date().getFullYear();
const YEARS = Array.from({ length: 70 }, (_, i) => String(CURRENT_YEAR - 18 - i));

const SHOP_CATEGORIES = [
  { id: 'fashion', title: 'Fashion & Apparel', subtitle: 'Dresses, sneakers, fabrics, thrift & accessories', Icon: ShoppingBag },
  { id: 'beauty', title: 'Beauty & Skincare', subtitle: 'Wigs, skincare, fragrances, makeup studios', Icon: Sparkles },
  { id: 'food', title: 'Food & Groceries', subtitle: 'Catering, bowls, pastries, provisions & drinks', Icon: Utensils },
  { id: 'tech', title: 'Phones & Gadgets', subtitle: 'Devices, laptops, repairs & accessories', Icon: Cpu },
  { id: 'services', title: 'Services & Bookings', subtitle: 'Salons, photography, tailoring & consultations', Icon: Scissors },
  { id: 'general', title: 'General Merchandise', subtitle: 'Homeware, wholesale, mixed goods & trade', Icon: Briefcase },
];

const DIALECT_OPTIONS = [
  {
    id: 'pidgin',
    title: 'Mixed Pidgin & English',
    subtitle: 'Friendly Lagos market vibe — warm, sharp, builds instant trust',
    badge: 'Most popular',
    preview: '"Good afternoon boss! This Blue Satin Dress dey ₦17,500, size M & L dey available. Make I pack am for Ikeja today?"',
  },
  {
    id: 'en',
    title: 'Warm Nigerian English',
    subtitle: 'Clear, polite shop assistant tone with Naira precision',
    preview: '"Hello Ada! The Blue Satin Dress is ₦17,500 and ready for dispatch. Would you like me to confirm your order?"',
  },
  {
    id: 'formal',
    title: 'Corporate & Boutique Formal',
    subtitle: 'Concise executive style for luxury brands & B2B clients',
    preview: '"Thank you for reaching out. The Blue Satin Dress is available at ₦17,500. Kindly confirm your preferred delivery location."',
  },
];

const HAGGLE_MODES = [
  { id: '5', title: 'Firm Pricing (Up to 5% off)', subtitle: 'Protects maximum profit. Only small loyalty rounding allowed.', badge: 'Safe' },
  { id: '12', title: 'Balanced Market Trader (Up to 12% off)', subtitle: 'Negotiates naturally in steps, stops cleanly at your floor.', badge: 'Recommended' },
  { id: '20', title: 'Fast Dealmaker (Up to 20% off)', subtitle: 'Closes bundle & repeat buyers quickly to maximize volume.', badge: 'High volume' },
];

const BANKS = [
  'GTBank', 'Access Bank', 'Zenith Bank', 'UBA', 'First Bank',
  'Kuda MFB', 'Moniepoint MFB', 'OPay', 'Fidelity Bank', 'Providus Bank',
];

export default function LoginScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { colorScheme } = useColorScheme();
  const isDark = colorScheme === 'dark';
  const c = isDark ? colors.dark : colors.light;

  const [flowIntent, setFlowIntent] = useState<'login' | 'signup'>('signup');
  const [step, setStep] = useState<number>(0);
  const [unregisteredPrompt, setUnregisteredPrompt] = useState(false);
  const [authMode, setAuthMode] = useState<'phone' | 'email'>('phone');
  const [phone, setPhone] = useState('');
  const [otpDigits, setOtpDigits] = useState<string[]>(Array(OTP_LENGTH).fill(''));
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [resendCooldown, setResendCooldown] = useState(0);
  const [serverModalOpen, setServerModalOpen] = useState(false);
  const [serverUrlInput, setServerUrlInput] = useState(API_URL);
  const [serverCheckStatus, setServerCheckStatus] = useState<string | null>(null);
  const [testingServer, setTestingServer] = useState(false);

  useEffect(() => {
    hydrateCustomApiUrl().then((url) => setServerUrlInput(url)).catch(() => {});
  }, []);

  // Auth channel fallback
  const [activeChannel, setActiveChannel] = useState<'sms' | 'email'>('sms');
  const [email, setEmail] = useState('');
  const [showEmailFallback, setShowEmailFallback] = useState(false);
  const [isEmailSending, setIsEmailSending] = useState(false);
  const [pushBannerCode, setPushBannerCode] = useState<string | null>(null);
  const [channelMessage, setChannelMessage] = useState<string>('');

  // Step 3-4: Personal Identity & KYC Compliance
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [selectedMonth, setSelectedMonth] = useState('October');
  const [selectedDay, setSelectedDay] = useState('24');
  const [selectedYear, setSelectedYear] = useState('2000');
  const [activePicker, setActivePicker] = useState<'month' | 'day' | 'year' | 'bank' | null>(null);
  const [isWhyBirthdayOpen, setIsWhyBirthdayOpen] = useState(false);

  // Step 5-10: Shop Profile, Dialect, Guardrails, Bank, First Product
  const [businessName, setBusinessName] = useState('');
  const [shopCategory, setShopCategory] = useState('fashion');
  const [selectedLocation, setSelectedLocation] = useState<SelectedLocation | null>(null);
  const [warehouseAddress, setWarehouseAddress] = useState('');
  const [dialect, setDialect] = useState('pidgin');
  const [maxDiscountPct, setMaxDiscountPct] = useState('12');
  const [bankName, setBankName] = useState('GTBank');
  const [accountNumber, setAccountNumber] = useState('');
  const [feeModel, setFeeModel] = useState<'customer_padded' | 'vendor_absorbed'>('customer_padded');
  const [firstProdName, setFirstProdName] = useState('');
  const [firstProdPrice, setFirstProdPrice] = useState('');
  const [firstProdStock, setFirstProdStock] = useState('10');

  // Step 11: Live Baileys WhatsApp Linking inside Onboarding
  const [waLinePhone, setWaLinePhone] = useState('');
  const [waPairCode, setWaPairCode] = useState<string | null>(null);
  const [waStatusText, setWaStatusText] = useState<string | null>(null);
  const [waLinked, setWaLinked] = useState(false);
  const [isPairingWa, setIsPairingWa] = useState(false);

  const [tempAuth, setTempAuth] = useState<{ merchantId: string; token: string } | null>(null);

  const setAuth = useAuthStore((state) => state.setAuth);
  const otpRefs = useRef<Array<any>>([]);
  const code = otpDigits.join('');

  useEffect(() => {
    if (resendCooldown <= 0) return;
    const t = setTimeout(() => setResendCooldown((val) => val - 1), 1000);
    return () => clearTimeout(t);
  }, [resendCooldown]);

  useEffect(() => {
    if (step === 2 && code.length === OTP_LENGTH && !isLoading) {
      handleVerifyOTP();
    }
  }, [code, step]);

  // Poll Baileys gateway during Step 11 every 2s so user gets instant confirmation when linked
  useEffect(() => {
    if (step !== 11 || !tempAuth?.merchantId || waLinked) return;
    const poll = setInterval(async () => {
      try {
        const res = await api.get(`/vendors/${tempAuth.merchantId}/status`, {
          headers: { Authorization: `Bearer ${tempAuth.token}` },
        });
        const d = res.data || {};
        if (d.statusMessage) setWaStatusText(d.statusMessage);
        if (d.connected || d.dbStatus === 'connected') {
          setWaLinked(true);
          safeHaptics.notification();
          clearInterval(poll);
        }
      } catch {}
    }, 2000);
    return () => clearInterval(poll);
  }, [step, tempAuth, waLinked]);

  const formatPhoneDisplay = (value: string) => {
    const digits = value.replace(/\D/g, '');
    if (digits.startsWith('234')) {
      if (digits.length <= 3) return `+${digits}`;
      if (digits.length <= 6) return `+${digits.slice(0, 3)} ${digits.slice(3)}`;
      if (digits.length <= 9) return `+${digits.slice(0, 3)} ${digits.slice(3, 6)} ${digits.slice(6)}`;
      return `+${digits.slice(0, 3)} ${digits.slice(3, 6)} ${digits.slice(6, 9)} ${digits.slice(9, 13)}`;
    }
    if (digits.length <= 4) return digits;
    if (digits.length <= 7) return `${digits.slice(0, 4)} ${digits.slice(4)}`;
    return `${digits.slice(0, 4)} ${digits.slice(4, 7)} ${digits.slice(7, 11)}`;
  };

  const isPhoneValid = isValidPhoneNumber(phone);
  const isEmailValid = email.trim().length > 3 && email.includes('@');

  const handleSendOTP = async () => {
    setError(null);
    if (!isPhoneValid) {
      setError('That number looks too short. Enter a Nigerian number like 0801 234 5678.');
      return;
    }
    setIsLoading(true);
    try {
      const cleanPhone = normalizePhoneNumber(phone);
      const res = await api.post('/auth/merchant/login', { phone: cleanPhone, channel: 'sms' });
      setActiveChannel('sms');
      setWaLinePhone(cleanPhone);
      if (res.data?.pushOtp) {
        setPushBannerCode(res.data.pushOtp);
        safeHaptics.notification();
      } else {
        setPushBannerCode(null);
      }
      if (res.data?.smsDelivered === false) {
        setShowEmailFallback(true);
        setChannelMessage('Enter your email below to receive a 6-digit login code.');
        setError('OTP sending failed. Use Email below to receive your verification code.');
      } else if (res.data?.message) {
        setChannelMessage(res.data.message);
      }
      setStep(2);
      setResendCooldown(30);
      setTimeout(() => otpRefs.current[0]?.focus(), 350);
    } catch (err: any) {
      const msg = err.response?.data?.error || err.response?.data?.message || err.message;
      setError(msg || 'Could not send SMS code. Try email instead.');
    } finally {
      setIsLoading(false);
    }
  };

  const handleSendEmailAuth = async () => {
    setError(null);
    if (!isEmailValid) {
      setError('Enter a valid email address like store@gmail.com.');
      return;
    }
    setIsLoading(true);
    try {
      const cleanEmail = email.trim().toLowerCase();
      const res = await api.post('/auth/merchant/login', { email: cleanEmail, channel: 'email' });
      setActiveChannel('email');
      setChannelMessage(res.data?.message || `Code sent to ${cleanEmail}`);
      safeHaptics.notification();
      setStep(2);
      setResendCooldown(30);
      setTimeout(() => otpRefs.current[0]?.focus(), 350);
    } catch (err: any) {
      setError(err.response?.data?.error || err.message || 'Could not send code to email.');
    } finally {
      setIsLoading(false);
    }
  };

  const handleSendEmailFallback = async () => {
    setError(null);
    if (!isEmailValid) {
      setError('Enter a valid email address.');
      return;
    }
    setIsEmailSending(true);
    try {
      const cleanPhone = normalizePhoneNumber(phone);
      const res = await api.post('/auth/merchant/email-otp', {
        phone: cleanPhone,
        email: email.trim().toLowerCase(),
      });
      setActiveChannel('email');
      setShowEmailFallback(false);
      setChannelMessage(res.data?.message || `Passcode sent to ${email.trim()}`);
      safeHaptics.notification();
      setResendCooldown(30);
    } catch (err: any) {
      setError(err.response?.data?.error || 'Could not send email code.');
    } finally {
      setIsEmailSending(false);
    }
  };

  const handleResend = async () => {
    if (resendCooldown > 0) return;
    setOtpDigits(Array(OTP_LENGTH).fill(''));
    otpRefs.current[0]?.focus();
    if (activeChannel === 'email' && email.trim()) {
      if (showEmailFallback) await handleSendEmailFallback();
      else await handleSendEmailAuth();
    } else {
      await handleSendOTP();
    }
  };

  const handleVerifyOTP = async () => {
    setError(null);
    if (code.length !== OTP_LENGTH) return;
    setIsLoading(true);
    try {
      const cleanPhone = normalizePhoneNumber(phone);
      const payload: Record<string, string> = { code };
      if (cleanPhone) payload.phone = cleanPhone;
      if (email.trim()) payload.email = email.trim().toLowerCase();

      const res = await api.post('/auth/merchant/verify', payload);
      if (res.data && res.data.merchantId) {
        if (res.data.isNewUser) {
          setTempAuth({ merchantId: res.data.merchantId, token: res.data.token });
          safeHaptics.notification();
          if (flowIntent === 'login') {
            // Returning-user login entered an unregistered number — let them choose instead of forcing 12-step setup
            setUnregisteredPrompt(true);
          } else {
            setStep(3);
          }
        } else {
          setAuth(res.data.merchantId, res.data.token);
        }
      }
    } catch (err: any) {
      setError(err.response?.data?.error || 'Code did not match. Check and try again.');
      setOtpDigits(Array(OTP_LENGTH).fill(''));
      otpRefs.current[0]?.focus();
    } finally {
      setIsLoading(false);
    }
  };

  const handlePairWhatsAppStep = async () => {
    setError(null);
    const cleanPhone = normalizePhoneNumber(waLinePhone || phone);
    if (!cleanPhone) {
      setError('Enter your WhatsApp phone number (e.g. 0801 234 5678).');
      return;
    }
    if (!tempAuth?.merchantId) return;
    setIsPairingWa(true);
    try {
      const res = await api.post(
        '/pair',
        { phoneNumber: cleanPhone, merchantId: tempAuth.merchantId },
        { headers: { Authorization: `Bearer ${tempAuth.token}` } }
      );
      if (res.data?.code === 'already_registered') {
        setWaLinked(true);
        setWaStatusText('Connected');
      } else if (res.data?.code) {
        setWaPairCode(res.data.code);
        setWaStatusText(res.data.statusMessage || 'Code ready — enter on WhatsApp Linked Devices');
      }
    } catch (err: any) {
      setError(err.response?.data?.error || 'WhatsApp link service unavailable right now. You can link later in Connections.');
    } finally {
      setIsPairingWa(false);
    }
  };

  const handleCompleteOnboarding = async () => {
    setError(null);
    if (!tempAuth?.merchantId) {
      setError('Session expired. Please sign in again.');
      setStep(1);
      return;
    }
    setIsLoading(true);
    try {
      const activeDialect = DIALECT_OPTIONS.find((d) => d.id === dialect);
      await api.post(
        '/auth/merchant/finish-profile',
        {
          merchantId: tempAuth.merchantId,
          firstName: firstName.trim(),
          lastName: lastName.trim(),
          businessName: businessName.trim() || `${firstName.trim()}'s Shop`,
          dobMonth: selectedMonth,
          dobDay: Number(selectedDay),
          dobYear: Number(selectedYear),
          businessType: shopCategory,
          physicalAddress: selectedLocation
            ? {
                ...selectedLocation,
                landmark: warehouseAddress.trim() || selectedLocation.landmark,
              }
            : warehouseAddress.trim()
            ? {
                address: warehouseAddress.trim(),
              }
            : undefined,
          deliveryInfo: selectedLocation
            ? `${selectedLocation.city}, ${selectedLocation.state} (${selectedLocation.latitude.toFixed(4)}, ${selectedLocation.longitude.toFixed(4)})`
            : warehouseAddress.trim() || 'Rider dispatch from shop pin',
          dialect,
          toneGuide: activeDialect?.subtitle,
          maxDiscountPct: Number(maxDiscountPct),
          feePaddingModel: feeModel,
          bankAccount: accountNumber.trim().length >= 10
            ? {
                bankName,
                accountNumber: accountNumber.trim(),
                accountName: businessName.trim() || `${firstName.trim()} ${lastName.trim()}`.trim(),
              }
            : undefined,
          firstProduct: firstProdName.trim() && Number(firstProdPrice.replace(/\D/g, '')) > 0
            ? {
                name: firstProdName.trim(),
                price: Number(firstProdPrice.replace(/\D/g, '')),
                stock: firstProdStock.trim() !== '' && Number.isFinite(Number(firstProdStock))
                  ? Math.max(0, Math.round(Number(firstProdStock)))
                  : 10,
              }
            : undefined,
        },
        {
          headers: { Authorization: `Bearer ${tempAuth.token}` },
          timeout: 45000,
        }
      );
      safeHaptics.notification();
      setAuth(tempAuth.merchantId, tempAuth.token);
    } catch (err: any) {
      setError(
        err.response?.data?.message ||
          err.response?.data?.error ||
          'Could not save your shop setup. Please tap Open My Shop to retry.'
      );
    } finally {
      setIsLoading(false);
    }
  };

  const handleNextStep = () => {
    setError(null);
    safeHaptics.impact();
    if (step === 3 && (!firstName.trim() || !lastName.trim())) {
      setError('Enter your first and last name to continue.');
      return;
    }
    if (step === 5 && !businessName.trim()) {
      setError('Give your shop a name so customers recognize you.');
      return;
    }
    setStep((s) => Math.min(TOTAL_STEPS, s + 1));
  };

  const handleBackStep = () => {
    setError(null);
    setUnregisteredPrompt(false);
    safeHaptics.impact();
    if (step === 2) {
      setOtpDigits(Array(OTP_LENGTH).fill(''));
    }
    setStep((s) => Math.max(0, s - 1));
  };

  const handleOtpChange = (text: string, index: number) => {
    if (text.length > 1) {
      const pasted = text.replace(/\D/g, '').slice(0, OTP_LENGTH).split('');
      const next = Array(OTP_LENGTH).fill('');
      pasted.forEach((d, i) => (next[i] = d));
      setOtpDigits(next);
      const lastIndex = Math.min(pasted.length, OTP_LENGTH) - 1;
      otpRefs.current[lastIndex]?.focus();
      return;
    }
    const digit = text.replace(/\D/g, '');
    const next = [...otpDigits];
    next[index] = digit;
    setOtpDigits(next);
    if (digit && index < OTP_LENGTH - 1) {
      otpRefs.current[index + 1]?.focus();
    }
  };

  const handleOtpKeyPress = (e: any, index: number) => {
    if (e.nativeEvent.key === 'Backspace' && !otpDigits[index] && index > 0) {
      otpRefs.current[index - 1]?.focus();
      const next = [...otpDigits];
      next[index - 1] = '';
      setOtpDigits(next);
    }
  };

  // Bean mascot reactive state across Welcome, Login, and all 12 onboarding beats
  const mascotState: BeanState =
    error
      ? 'problem'
      : unregisteredPrompt
      ? 'needsYou'
      : step <= 1
      ? flowIntent === 'login' && step === 1
        ? 'gotIt'
        : 'hello'
      : step === 2
      ? 'working'
      : step === 4 || step === 11
      ? waLinked
        ? 'gotIt'
        : 'waiting'
      : step === 6
      ? selectedLocation
        ? 'gotIt'
        : 'blankOrder'
      : step === 7 || step === 8
      ? 'announcing'
      : step === 9
      ? 'needsYou'
      : step === 10
      ? firstProdName.trim()
        ? 'gotIt'
        : 'emptyBag'
      : step === 12
      ? 'allHandled'
      : 'gotIt';

  const selectedDialectObj = DIALECT_OPTIONS.find((d) => d.id === dialect) || DIALECT_OPTIONS[0];

  return (
    <KeyboardAvoidingView
      style={{ flex: 1, backgroundColor: c.bg }}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      {/* ── Figma TopBar (Back · Step X of 12 when onboarding · Help) ── */}
      <View style={{ paddingTop: Math.max(insets.top, 14) }} className="px-5 pb-3 z-10">
        <View className="flex-row items-center justify-between mb-3">
          {step >= 1 && (
            <Pressable
              onPress={handleBackStep}
              style={{ backgroundColor: c.surface, borderColor: c.border, ...shadows.sm }}
              className="w-11 h-11 rounded-full border items-center justify-center active:opacity-70"
              hitSlop={10}
              accessibilityLabel="Back"
            >
              <ArrowLeft color={c.textPrimary} size={19} />
            </Pressable>
          )}
          {step === 0 && <View className="w-11 h-11" />}

          <View className="flex-row items-center gap-2">
            <Pressable
              onPress={() => {
                setServerUrlInput(API_URL);
                setServerCheckStatus(null);
                setServerModalOpen(true);
              }}
              style={{ backgroundColor: c.surface, borderColor: c.border, ...shadows.sm }}
              className="flex-row items-center px-3 py-2 rounded-full border active:opacity-70 min-h-[44px]"
            >
              <Text style={{ color: c.textSecondary }} className="text-xs font-bold">
                Server
              </Text>
            </Pressable>
            <Pressable
              onPress={() => router.push('/support')}
              style={{ backgroundColor: c.surface, borderColor: c.border, ...shadows.sm }}
              className="flex-row items-center px-3.5 py-2 rounded-full border active:opacity-70 min-h-[44px]"
            >
              <HelpCircle size={15} color={c.accent} />
              <Text style={{ color: c.textPrimary }} className="text-xs font-bold ml-1.5">
                Help
              </Text>
            </Pressable>
          </View>
        </View>

        {step >= 1 && (
          <SetupProgress currentStep={step} totalSteps={flowIntent === 'login' ? 2 : TOTAL_STEPS} />
        )}
      </View>

      <ScrollView
        contentContainerStyle={{ flexGrow: 1, paddingHorizontal: 22, paddingBottom: 36 }}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        {/* ── Animated Bean Companion Header ── */}
        <Animated.View
          layout={Layout.springify()}
          className="items-center mt-2 mb-5"
        >
          <BeanMascot state={mascotState} size={step === 0 ? 'large' : 'medium'} />
        </Animated.View>

        {/* ── Step Content Card Container ── */}
        <Animated.View key={`step-${flowIntent}-${step}`} entering={FadeInRight.duration(260).springify()}>
          {/* STEP 0: Welcome Screen — Separate New Shop Onboarding vs Existing Shop Login */}
          {step === 0 && (
            <View>
              <Text style={{ color: c.textPrimary }} className="text-3xl font-extrabold tracking-tight text-center mb-2">
                Hi, I’m Biblo
              </Text>
              <Text style={{ color: c.textSecondary }} className="text-sm text-center mb-7 leading-relaxed px-3">
                I answer your WhatsApp customers, write orders, and watch your bank alerts while you work.
              </Text>

              <Pressable
                onPress={() => {
                  safeHaptics.impact();
                  setError(null);
                  setUnregisteredPrompt(false);
                  setFlowIntent('signup');
                  setStep(1);
                }}
                style={{ backgroundColor: c.accent, borderRadius: radius.pill, height: 52, ...shadows.md }}
                className="items-center justify-center mb-3 active:opacity-85"
              >
                <Text style={{ color: '#FFFFFF' }} className="text-base font-bold">
                  Open a new shop
                </Text>
              </Pressable>

              <Pressable
                onPress={() => {
                  safeHaptics.impact();
                  setError(null);
                  setUnregisteredPrompt(false);
                  setFlowIntent('login');
                  setStep(1);
                }}
                style={{ backgroundColor: c.surface, borderColor: c.border, borderRadius: radius.pill, height: 52, ...shadows.sm }}
                className="border items-center justify-center active:opacity-85"
              >
                <Text style={{ color: c.textPrimary }} className="text-base font-bold">
                  Log in to my shop
                </Text>
              </Pressable>

              <Text style={{ color: c.textTertiary }} className="text-[11px] text-center mt-5 px-4 leading-4">
                New shops take 12 quick steps to set your voice, price floor, pickup pin, and WhatsApp line. Returning merchants sign straight in.
              </Text>
            </View>
          )}

          {/* STEP 1: Phone or Email Entry (adapts cleanly to Login vs Signup) */}
          {step === 1 && (
            <View>
              <Text style={{ color: c.textPrimary }} className="text-2xl font-extrabold tracking-tight text-center mb-1.5">
                {flowIntent === 'login' ? 'Welcome back' : 'Let’s open your shop'}
              </Text>
              <Text style={{ color: c.textSecondary }} className="text-sm text-center mb-6 leading-relaxed px-3">
                {flowIntent === 'login'
                  ? 'Enter the phone number or email on your shop and I’ll send a 6-digit login code.'
                  : 'First, confirm the phone number or email you’ll use to run your shop.'}
              </Text>

              {authMode === 'phone' ? (
                <>
                  <Text style={{ color: c.textTertiary }} className="text-[11px] font-bold uppercase tracking-wider mb-2 ml-1">
                    Mobile Phone Number
                  </Text>
                  <View
                    style={{
                      backgroundColor: c.surface,
                      borderColor: error ? c.alert : c.border,
                      borderRadius: radius.md,
                      ...shadows.sm,
                    }}
                    className="flex-row items-center border px-4 h-14"
                  >
                    <View className="flex-row items-center pr-3 border-r mr-3" style={{ borderColor: c.border }}>
                      <Text className="text-base mr-1.5">🇳🇬</Text>
                      <Text style={{ color: c.textPrimary, ...typography.tabularNums }} className="text-sm font-bold">
                        +234
                      </Text>
                    </View>
                    <TextInput
                      style={{ color: c.textPrimary, ...typography.tabularNums }}
                      className="flex-1 text-base font-semibold"
                      placeholder="801 234 5678"
                      placeholderTextColor={c.textTertiary}
                      keyboardType="phone-pad"
                      autoComplete="tel"
                      value={phone}
                      onChangeText={(t) => {
                        setPhone(t);
                        if (error) setError(null);
                      }}
                      maxLength={20}
                      returnKeyType="done"
                      onSubmitEditing={handleSendOTP}
                    />
                  </View>

                  {error && (
                    <Animated.View entering={FadeIn.duration(150)} className="mt-2.5 ml-1">
                      <Text style={{ color: c.alert }} className="text-xs font-medium">{error}</Text>
                      <Pressable
                        onPress={() => { setAuthMode('email'); setError(null); }}
                        className="mt-1.5 flex-row items-center"
                      >
                        <Mail size={12} color={c.accent} style={{ marginRight: 5 }} />
                        <Text style={{ color: c.accent }} className="text-xs font-bold underline">
                          Try email passcode instead →
                        </Text>
                      </Pressable>
                    </Animated.View>
                  )}

                  <View className="py-3 flex-row items-center">
                    <Lock size={13} color={c.textTertiary} style={{ marginRight: 6 }} />
                    <Text style={{ color: c.textTertiary }} className="text-[11px] flex-1 leading-4">
                      We will never ask for your 6-digit code over call or chat.
                    </Text>
                  </View>

                  <Pressable
                    onPress={handleSendOTP}
                    disabled={isLoading}
                    style={{ backgroundColor: isLoading ? c.border : c.accent, borderRadius: radius.pill, height: 52, ...shadows.sm }}
                    className="items-center justify-center mt-2 active:opacity-85"
                  >
                    {isLoading ? (
                      <InlineLoadingDots color="#FFFFFF" />
                    ) : (
                      <Text style={{ color: '#FFFFFF' }} className="text-base font-bold">
                        Continue with SMS code
                      </Text>
                    )}
                  </Pressable>

                  <Pressable
                    onPress={() => { setAuthMode('email'); setError(null); }}
                    className="mt-4 py-2 flex-row items-center justify-center active:opacity-70"
                  >
                    <Mail size={14} color={c.accent} style={{ marginRight: 6 }} />
                    <Text style={{ color: c.accent }} className="text-xs font-bold">
                      Use email address instead
                    </Text>
                  </Pressable>
                </>
              ) : (
                <>
                  <Text style={{ color: c.textTertiary }} className="text-[11px] font-bold uppercase tracking-wider mb-2 ml-1">
                    Email Address
                  </Text>
                  <View
                    style={{
                      backgroundColor: c.surface,
                      borderColor: error ? c.alert : c.border,
                      borderRadius: radius.md,
                      ...shadows.sm,
                    }}
                    className="flex-row items-center border px-4 h-14"
                  >
                    <Mail color={c.accent} size={18} />
                    <TextInput
                      style={{ color: c.textPrimary }}
                      className="flex-1 text-base ml-3 font-semibold"
                      placeholder="merchant@yourshop.com"
                      placeholderTextColor={c.textTertiary}
                      keyboardType="email-address"
                      autoCapitalize="none"
                      autoCorrect={false}
                      value={email}
                      onChangeText={(t) => { setEmail(t); if (error) setError(null); }}
                      returnKeyType="done"
                      onSubmitEditing={handleSendEmailAuth}
                    />
                  </View>

                  {error && <Text style={{ color: c.alert }} className="text-xs mt-2 ml-1 font-medium">{error}</Text>}

                  <Pressable
                    onPress={handleSendEmailAuth}
                    disabled={isLoading}
                    style={{ backgroundColor: isLoading ? c.border : c.accent, borderRadius: radius.pill, height: 52, ...shadows.sm }}
                    className="items-center justify-center mt-5 active:opacity-85"
                  >
                    {isLoading ? (
                      <InlineLoadingDots color="#FFFFFF" />
                    ) : (
                      <Text style={{ color: '#FFFFFF' }} className="text-base font-bold">
                        Send Email Code
                      </Text>
                    )}
                  </Pressable>

                  <Pressable
                    onPress={() => { setAuthMode('phone'); setError(null); }}
                    className="mt-4 py-2 flex-row items-center justify-center active:opacity-70"
                  >
                    <Smartphone size={14} color={c.accent} style={{ marginRight: 6 }} />
                    <Text style={{ color: c.accent }} className="text-xs font-bold">
                      ← Use Nigerian phone number
                    </Text>
                  </Pressable>
                </>
              )}

              <Pressable
                onPress={() => {
                  safeHaptics.impact();
                  setError(null);
                  setUnregisteredPrompt(false);
                  setFlowIntent(flowIntent === 'login' ? 'signup' : 'login');
                }}
                className="mt-5 pt-4 border-t items-center active:opacity-70"
                style={{ borderColor: c.border }}
              >
                <Text style={{ color: c.textSecondary }} className="text-xs font-medium">
                  {flowIntent === 'login' ? 'New merchant? ' : 'Already have a shop? '}
                  <Text style={{ color: c.accent }} className="font-bold">
                    {flowIntent === 'login' ? 'Open a new shop instead' : 'Log in instead'}
                  </Text>
                </Text>
              </Pressable>
            </View>
          )}

          {/* STEP 2: OTP CodeInput Verification */}
          {step === 2 && (
            <View>
              {unregisteredPrompt ? (
                <Animated.View
                  entering={FadeInDown.duration(260).springify()}
                  style={{ backgroundColor: c.surface, borderColor: c.border, borderRadius: radius.md, ...shadows.md }}
                  className="p-5 border"
                >
                  <Text style={{ color: c.textPrimary }} className="text-xl font-extrabold text-center mb-2">
                    No shop found under that account
                  </Text>
                  <Text style={{ color: c.textSecondary }} className="text-sm text-center leading-relaxed mb-5">
                    I verified your code, and this {activeChannel === 'email' ? 'email' : 'number'} doesn’t have a Biblo shop yet. Want to set up your shop in 12 quick steps?
                  </Text>

                  <Pressable
                    onPress={() => {
                      safeHaptics.impact();
                      setUnregisteredPrompt(false);
                      setFlowIntent('signup');
                      setStep(3);
                    }}
                    style={{ backgroundColor: c.accent, borderRadius: radius.pill, height: 52, ...shadows.sm }}
                    className="items-center justify-center mb-3 active:opacity-85"
                  >
                    <Text style={{ color: '#FFFFFF' }} className="text-base font-bold">
                      Open my shop
                    </Text>
                  </Pressable>

                  <Pressable
                    onPress={() => {
                      safeHaptics.impact();
                      setUnregisteredPrompt(false);
                      setTempAuth(null);
                      setOtpDigits(Array(OTP_LENGTH).fill(''));
                      setStep(1);
                    }}
                    style={{ backgroundColor: c.surfaceAlt, borderColor: c.border, borderRadius: radius.pill, height: 52 }}
                    className="border items-center justify-center active:opacity-85"
                  >
                    <Text style={{ color: c.textPrimary }} className="text-base font-bold">
                      Try another number or email
                    </Text>
                  </Pressable>
                </Animated.View>
              ) : (
                <>
              {pushBannerCode && (
                <Animated.View
                  entering={FadeInDown.duration(300).springify()}
                  style={{ backgroundColor: c.settledTint, borderColor: c.settled, borderRadius: radius.md }}
                  className="border p-3.5 mb-4 flex-row items-center justify-between"
                >
                  <View className="flex-row items-center flex-1 mr-3">
                    <Bell size={18} color={c.settled} />
                    <View className="ml-2.5 flex-1">
                      <Text style={{ color: c.textPrimary }} className="text-xs font-bold">
                        Your code is {pushBannerCode}
                      </Text>
                      <Text style={{ color: c.textSecondary }} className="text-[11px]">
                        Tap autofill to enter automatically
                      </Text>
                    </View>
                  </View>
                  <Pressable
                    onPress={() => {
                      safeHaptics.notification();
                      setOtpDigits(pushBannerCode.split(''));
                    }}
                    style={{ backgroundColor: c.settled, borderRadius: radius.pill }}
                    className="px-3.5 py-2 active:opacity-85"
                  >
                    <Text className="text-white text-xs font-bold">Autofill</Text>
                  </Pressable>
                </Animated.View>
              )}

              <Text style={{ color: c.textPrimary }} className="text-2xl font-extrabold tracking-tight text-center mb-1">
                Enter your 6-digit code
              </Text>
              <Text style={{ color: c.textSecondary }} className="text-sm text-center mb-5 leading-5">
                {channelMessage || `Sent via ${activeChannel.toUpperCase()} to ${activeChannel === 'sms' ? formatPhoneDisplay(phone) : email}`}
              </Text>

              <View className="flex-row justify-between mb-3">
                {otpDigits.map((digit, i) => (
                  <TextInput
                    key={i}
                    ref={(ref) => { otpRefs.current[i] = ref as any; }}
                    value={digit}
                    onChangeText={(t) => handleOtpChange(t, i)}
                    onKeyPress={(e) => handleOtpKeyPress(e, i)}
                    keyboardType="number-pad"
                    maxLength={OTP_LENGTH}
                    style={{
                      backgroundColor: c.surface,
                      borderColor: error ? c.alert : digit ? c.accent : c.border,
                      color: c.textPrimary,
                      borderRadius: radius.sm,
                      ...typography.tabularNums,
                      ...shadows.sm,
                    }}
                    className="w-12 h-14 text-center text-xl font-black border"
                    selectTextOnFocus
                  />
                ))}
              </View>

              {error && <Text style={{ color: c.alert }} className="text-xs text-center font-medium mb-2">{error}</Text>}

              {isLoading && (
                <View className="flex-row items-center justify-center mt-3">
                  <InlineLoadingDots color={c.accent} />
                  <Text style={{ color: c.textSecondary }} className="text-xs ml-2 font-semibold">
                    Checking code...
                  </Text>
                </View>
              )}

              <View className="mt-5 pt-4 border-t" style={{ borderColor: c.border }}>
                {!showEmailFallback ? (
                  <Pressable
                    onPress={() => setShowEmailFallback(true)}
                    className="flex-row items-center justify-center py-1 active:opacity-70"
                  >
                    <Mail size={14} color={c.accent} style={{ marginRight: 6 }} />
                    <Text style={{ color: c.accent }} className="text-xs font-bold">
                      Didn’t get the SMS? Send to email instead
                    </Text>
                  </Pressable>
                ) : (
                  <View className="mt-1">
                    <View className="flex-row items-center">
                      <View
                        style={{ backgroundColor: c.surface, borderColor: c.border, borderRadius: radius.sm }}
                        className="flex-1 flex-row items-center border px-3 h-11 mr-2"
                      >
                        <Mail size={15} color={c.textTertiary} />
                        <TextInput
                          style={{ color: c.textPrimary }}
                          className="flex-1 text-xs ml-2 font-semibold"
                          placeholder="you@shop.com"
                          placeholderTextColor={c.textTertiary}
                          keyboardType="email-address"
                          autoCapitalize="none"
                          value={email}
                          onChangeText={setEmail}
                        />
                      </View>
                      <Pressable
                        onPress={handleSendEmailFallback}
                        disabled={isEmailSending || !email.trim()}
                        style={{ backgroundColor: isEmailSending || !email.trim() ? c.border : c.accent, borderRadius: radius.pill }}
                        className="h-11 px-4 items-center justify-center"
                      >
                        {isEmailSending ? (
                          <InlineLoadingDots color="#FFFFFF" />
                        ) : (
                          <Text className="text-white text-xs font-bold">Send</Text>
                        )}
                      </Pressable>
                    </View>
                  </View>
                )}
              </View>

              <View className="flex-row items-center justify-between mt-5 px-1">
                <Pressable onPress={() => { setStep(1); setOtpDigits(Array(OTP_LENGTH).fill('')); setError(null); }}>
                  <Text style={{ color: c.accent }} className="text-xs font-bold">← Change number</Text>
                </Pressable>
                <Pressable onPress={handleResend} disabled={resendCooldown > 0}>
                  <Text style={{ color: resendCooldown > 0 ? c.textTertiary : c.accent }} className="text-xs font-bold">
                    {resendCooldown > 0 ? `Resend in ${resendCooldown}s` : 'Resend code'}
                  </Text>
                </Pressable>
              </View>
                </>
              )}
            </View>
          )}

          {/* STEP 3: Owner Identity */}
          {step === 3 && (
            <View>
              <Text style={{ color: c.textPrimary }} className="text-2xl font-extrabold tracking-tight text-center mb-1.5">
                Who runs this shop?
              </Text>
              <Text style={{ color: c.textSecondary }} className="text-sm text-center mb-6 leading-relaxed">
                So I know what name to put on bank settlement accounts and call you properly.
              </Text>

              <Text style={{ color: c.textTertiary }} className="text-[11px] font-bold uppercase tracking-wider mb-1.5 ml-1">
                First Name
              </Text>
              <View style={{ backgroundColor: c.surface, borderColor: c.border, borderRadius: radius.md, ...shadows.sm }} className="border px-4 h-14 justify-center mb-4">
                <TextInput
                  style={{ color: c.textPrimary }}
                  className="text-base font-semibold"
                  placeholder="e.g. Ada"
                  placeholderTextColor={c.textTertiary}
                  value={firstName}
                  onChangeText={(t) => { setFirstName(t); if (error) setError(null); }}
                  autoCapitalize="words"
                />
              </View>

              <Text style={{ color: c.textTertiary }} className="text-[11px] font-bold uppercase tracking-wider mb-1.5 ml-1">
                Last Name
              </Text>
              <View style={{ backgroundColor: c.surface, borderColor: c.border, borderRadius: radius.md, ...shadows.sm }} className="border px-4 h-14 justify-center mb-4">
                <TextInput
                  style={{ color: c.textPrimary }}
                  className="text-base font-semibold"
                  placeholder="e.g. Okafor"
                  placeholderTextColor={c.textTertiary}
                  value={lastName}
                  onChangeText={(t) => { setLastName(t); if (error) setError(null); }}
                  autoCapitalize="words"
                />
              </View>

              {error && <Text style={{ color: c.alert }} className="text-xs font-medium mb-3 ml-1">{error}</Text>}

              <Pressable
                onPress={handleNextStep}
                style={{ backgroundColor: c.accent, borderRadius: radius.pill, height: 52, ...shadows.sm }}
                className="items-center justify-center mt-2 active:opacity-85"
              >
                <Text style={{ color: '#FFFFFF' }} className="text-base font-bold">Continue</Text>
              </Pressable>
            </View>
          )}

          {/* STEP 4: Birthday & Compliance */}
          {step === 4 && (
            <View>
              <Text style={{ color: c.textPrimary }} className="text-2xl font-extrabold tracking-tight text-center mb-1.5">
                Confirm your date of birth
              </Text>
              <Text style={{ color: c.textSecondary }} className="text-sm text-center mb-2 leading-relaxed">
                Nigerian banking regulations require business owners to be 18+ for instant payouts.
              </Text>
              <Pressable onPress={() => setIsWhyBirthdayOpen(true)} className="items-center mb-6 active:opacity-75">
                <Text style={{ color: c.accent }} className="text-xs font-bold underline">
                  Why do we ask for this?
                </Text>
              </Pressable>

              <View className="flex-row mb-6" style={{ gap: 8 }}>
                <Pressable
                  onPress={() => setActivePicker('month')}
                  style={{ backgroundColor: c.surface, borderColor: c.border, borderRadius: radius.md, ...shadows.sm }}
                  className="flex-1 border p-3.5"
                >
                  <Text style={{ color: c.textTertiary }} className="text-[10px] font-bold uppercase">Month</Text>
                  <View className="flex-row items-center justify-between mt-1">
                    <Text style={{ color: c.textPrimary }} className="text-sm font-bold" numberOfLines={1}>{selectedMonth}</Text>
                    <ChevronDown size={14} color={c.textTertiary} />
                  </View>
                </Pressable>

                <Pressable
                  onPress={() => setActivePicker('day')}
                  style={{ backgroundColor: c.surface, borderColor: c.border, borderRadius: radius.md, ...shadows.sm }}
                  className="w-20 border p-3.5"
                >
                  <Text style={{ color: c.textTertiary }} className="text-[10px] font-bold uppercase">Day</Text>
                  <View className="flex-row items-center justify-between mt-1">
                    <Text style={{ color: c.textPrimary, ...typography.tabularNums }} className="text-sm font-bold">{selectedDay}</Text>
                    <ChevronDown size={14} color={c.textTertiary} />
                  </View>
                </Pressable>

                <Pressable
                  onPress={() => setActivePicker('year')}
                  style={{ backgroundColor: c.surface, borderColor: c.border, borderRadius: radius.md, ...shadows.sm }}
                  className="w-24 border p-3.5"
                >
                  <Text style={{ color: c.textTertiary }} className="text-[10px] font-bold uppercase">Year</Text>
                  <View className="flex-row items-center justify-between mt-1">
                    <Text style={{ color: c.textPrimary, ...typography.tabularNums }} className="text-sm font-bold">{selectedYear}</Text>
                    <ChevronDown size={14} color={c.textTertiary} />
                  </View>
                </Pressable>
              </View>

              <Pressable
                onPress={handleNextStep}
                style={{ backgroundColor: c.accent, borderRadius: radius.pill, height: 52, ...shadows.sm }}
                className="items-center justify-center active:opacity-85"
              >
                <Text style={{ color: '#FFFFFF' }} className="text-base font-bold">Continue</Text>
              </Pressable>
            </View>
          )}

          {/* STEP 5: Shop Name & Category */}
          {step === 5 && (
            <View>
              <Text style={{ color: c.textPrimary }} className="text-2xl font-extrabold tracking-tight text-center mb-1.5">
                Name your shop
              </Text>
              <Text style={{ color: c.textSecondary }} className="text-sm text-center mb-5">
                What should buyers see on WhatsApp receipts?
              </Text>

              <View
                style={{ backgroundColor: c.surface, borderColor: error ? c.alert : c.border, borderRadius: radius.md, ...shadows.sm }}
                className="flex-row items-center border px-4 h-14 mb-5"
              >
                <Store size={18} color={c.accent} />
                <TextInput
                  style={{ color: c.textPrimary }}
                  className="flex-1 text-base font-bold ml-3"
                  placeholder="e.g. Ada’s Closet"
                  placeholderTextColor={c.textTertiary}
                  value={businessName}
                  onChangeText={(t) => { setBusinessName(t); if (error) setError(null); }}
                />
              </View>

              {error && <Text style={{ color: c.alert }} className="text-xs font-medium mb-3 ml-1">{error}</Text>}

              <Text style={{ color: c.textTertiary }} className="text-[11px] font-bold uppercase tracking-wider mb-2 ml-1">
                What do you sell most?
              </Text>

              {SHOP_CATEGORIES.map((cat) => {
                const Icon = cat.Icon;
                const isSelected = shopCategory === cat.id;
                return (
                  <ChoiceRow
                    key={cat.id}
                    title={cat.title}
                    subtitle={cat.subtitle}
                    selected={isSelected}
                    onPress={() => setShopCategory(cat.id)}
                    icon={<Icon size={18} color={isSelected ? '#FFFFFF' : c.accent} />}
                  />
                );
              })}

              <Pressable
                onPress={handleNextStep}
                style={{ backgroundColor: c.accent, borderRadius: radius.pill, height: 52, ...shadows.sm }}
                className="items-center justify-center mt-3 active:opacity-85"
              >
                <Text style={{ color: '#FFFFFF' }} className="text-base font-bold">Continue</Text>
              </Pressable>
            </View>
          )}

          {/* STEP 6: Store Location via OpenStreetMap */}
          {step === 6 && (
            <View>
              <Text style={{ color: c.textPrimary }} className="text-2xl font-extrabold tracking-tight text-center mb-1.5">
                Pin your shop on the map
              </Text>
              <Text style={{ color: c.textSecondary }} className="text-sm text-center mb-5 leading-relaxed">
                Search OpenStreetMap or drop a pin so I can quote fair delivery prices and tell walk-in buyers where to meet you.
              </Text>

              <OsmLocationPicker
                value={selectedLocation}
                onChange={setSelectedLocation}
                landmarkValue={warehouseAddress}
                onLandmarkChange={setWarehouseAddress}
              />

              <Pressable
                onPress={handleNextStep}
                style={{ backgroundColor: c.accent, borderRadius: radius.pill, height: 52, ...shadows.sm }}
                className="items-center justify-center active:opacity-85"
              >
                <Text style={{ color: '#FFFFFF' }} className="text-base font-bold">
                  {selectedLocation ? 'Save Pin & Continue' : 'Skip Pin for Now'}
                </Text>
              </Pressable>
            </View>
          )}

          {/* STEP 7: Biblo Voice & Dialect with Live WhatsApp Bubble Preview */}
          {step === 7 && (
            <View>
              <Text style={{ color: c.textPrimary }} className="text-2xl font-extrabold tracking-tight text-center mb-1.5">
                How should I sound?
              </Text>
              <Text style={{ color: c.textSecondary }} className="text-sm text-center mb-5">
                Pick the tone that matches your customers on WhatsApp.
              </Text>

              {DIALECT_OPTIONS.map((opt) => (
                <ChoiceRow
                  key={opt.id}
                  title={opt.title}
                  subtitle={opt.subtitle}
                  badge={opt.badge}
                  selected={dialect === opt.id}
                  onPress={() => setDialect(opt.id)}
                />
              ))}

              {/* Figma Customer WhatsApp Live Bubble Preview */}
              <View
                style={{ backgroundColor: isDark ? '#1A241E' : '#EFEAE2', borderColor: c.border, borderRadius: radius.md }}
                className="p-4 border mt-2 mb-5"
              >
                <Text style={{ color: c.textTertiary }} className="text-[10px] font-bold uppercase tracking-wider mb-2">
                  Live WhatsApp Preview · {businessName || 'Your Shop'}
                </Text>
                <View
                  style={{ backgroundColor: isDark ? '#144D37' : '#D9FDD3', borderRadius: 14 }}
                  className="p-3 self-end max-w-[92%]"
                >
                  <Text style={{ color: isDark ? '#FFFFFF' : '#111B21' }} className="text-xs leading-relaxed">
                    {selectedDialectObj.preview}
                  </Text>
                  <Text style={{ color: isDark ? '#86EFAC' : '#667781' }} className="text-[10px] text-right mt-1">
                    10:42 ✓✓
                  </Text>
                </View>
              </View>

              <Pressable
                onPress={handleNextStep}
                style={{ backgroundColor: c.accent, borderRadius: radius.pill, height: 52, ...shadows.sm }}
                className="items-center justify-center active:opacity-85"
              >
                <Text style={{ color: '#FFFFFF' }} className="text-base font-bold">Use this tone</Text>
              </Pressable>
            </View>
          )}

          {/* STEP 8: Bargaining & Margin Rules */}
          {step === 8 && (
            <View>
              <Text style={{ color: c.textPrimary }} className="text-2xl font-extrabold tracking-tight text-center mb-1.5">
                Protect your last price
              </Text>
              <Text style={{ color: c.textSecondary }} className="text-sm text-center mb-5 leading-relaxed">
                If a customer begs for a discount, how far can I go before asking you?
              </Text>

              {HAGGLE_MODES.map((m) => (
                <ChoiceRow
                  key={m.id}
                  title={m.title}
                  subtitle={m.subtitle}
                  badge={m.badge}
                  selected={maxDiscountPct === m.id}
                  onPress={() => setMaxDiscountPct(m.id)}
                  icon={<Sliders size={18} color={maxDiscountPct === m.id ? '#FFFFFF' : c.accent} />}
                />
              ))}

              <View style={{ backgroundColor: c.accentSoft, borderRadius: radius.md }} className="p-3.5 mt-2 mb-5">
                <Text style={{ color: c.textPrimary }} className="text-xs leading-relaxed">
                  Anything below your lowest price triggers a <Text className="font-bold">Needs you</Text> alert so you always have the final say on money.
                </Text>
              </View>

              <Pressable
                onPress={handleNextStep}
                style={{ backgroundColor: c.accent, borderRadius: radius.pill, height: 52, ...shadows.sm }}
                className="items-center justify-center active:opacity-85"
              >
                <Text style={{ color: '#FFFFFF' }} className="text-base font-bold">Save my price rule</Text>
              </Pressable>
            </View>
          )}

          {/* STEP 9: Bank Alert & Settlement Account */}
          {step === 9 && (
            <View>
              <Text style={{ color: c.textPrimary }} className="text-2xl font-extrabold tracking-tight text-center mb-1.5">
                Where should sales land?
              </Text>
              <Text style={{ color: c.textSecondary }} className="text-sm text-center mb-5 leading-relaxed">
                Verified transfers settle straight into your Nigerian bank account.
              </Text>

              <Text style={{ color: c.textTertiary }} className="text-[11px] font-bold uppercase tracking-wider mb-1.5 ml-1">
                Bank Name
              </Text>
              <Pressable
                onPress={() => setActivePicker('bank')}
                style={{ backgroundColor: c.surface, borderColor: c.border, borderRadius: radius.md, ...shadows.sm }}
                className="border px-4 h-13 flex-row items-center justify-between mb-4"
              >
                <View className="flex-row items-center">
                  <Landmark size={17} color={c.accent} />
                  <Text style={{ color: c.textPrimary }} className="text-sm font-bold ml-3 py-3">{bankName}</Text>
                </View>
                <ChevronDown size={16} color={c.textTertiary} />
              </Pressable>

              <Text style={{ color: c.textTertiary }} className="text-[11px] font-bold uppercase tracking-wider mb-1.5 ml-1">
                10-Digit Account Number (Optional now)
              </Text>
              <View style={{ backgroundColor: c.surface, borderColor: c.border, borderRadius: radius.md, ...shadows.sm }} className="border px-4 h-13 justify-center mb-5">
                <TextInput
                  style={{ color: c.textPrimary, ...typography.tabularNums }}
                  className="text-base font-bold py-3"
                  placeholder="0123456789"
                  placeholderTextColor={c.textTertiary}
                  keyboardType="number-pad"
                  maxLength={10}
                  value={accountNumber}
                  onChangeText={setAccountNumber}
                />
              </View>

              <Text style={{ color: c.textTertiary }} className="text-[11px] font-bold uppercase tracking-wider mb-2 ml-1">
                Transfer Fee Handling
              </Text>
              <ChoiceRow
                title="Keep 100% of my price"
                subtitle="Buyer pays the small checkout charge on top"
                badge="Zero deduction"
                selected={feeModel === 'customer_padded'}
                onPress={() => setFeeModel('customer_padded')}
              />
              <ChoiceRow
                title="Include fee inside my price"
                subtitle="Customer pays exact sticker price, small charge comes from payout"
                selected={feeModel === 'vendor_absorbed'}
                onPress={() => setFeeModel('vendor_absorbed')}
              />

              <Pressable
                onPress={handleNextStep}
                style={{ backgroundColor: c.accent, borderRadius: radius.pill, height: 52, ...shadows.sm }}
                className="items-center justify-center mt-3 active:opacity-85"
              >
                <Text style={{ color: '#FFFFFF' }} className="text-base font-bold">
                  {accountNumber.length === 10 ? 'Save bank details' : 'Continue (I’ll add bank later)'}
                </Text>
              </Pressable>
            </View>
          )}

          {/* STEP 10: First Flagship Product */}
          {step === 10 && (
            <View>
              <Text style={{ color: c.textPrimary }} className="text-2xl font-extrabold tracking-tight text-center mb-1.5">
                Add one best-seller
              </Text>
              <Text style={{ color: c.textSecondary }} className="text-sm text-center mb-5 leading-relaxed">
                Drop just 1 item so customers have something to buy right away. You can snap more photos on WhatsApp anytime.
              </Text>

              <Text style={{ color: c.textTertiary }} className="text-[11px] font-bold uppercase tracking-wider mb-1.5 ml-1">
                Product or Service Name
              </Text>
              <View style={{ backgroundColor: c.surface, borderColor: c.border, borderRadius: radius.md, ...shadows.sm }} className="flex-row items-center border px-4 h-13 mb-4">
                <Package size={17} color={c.accent} />
                <TextInput
                  style={{ color: c.textPrimary }}
                  className="flex-1 text-sm font-semibold ml-2.5 py-3"
                  placeholder="e.g. Blue Satin Dress"
                  placeholderTextColor={c.textTertiary}
                  value={firstProdName}
                  onChangeText={setFirstProdName}
                />
              </View>

              <View className="flex-row mb-6" style={{ gap: 10 }}>
                <View className="flex-1">
                  <Text style={{ color: c.textTertiary }} className="text-[11px] font-bold uppercase tracking-wider mb-1.5 ml-1">
                    Price (₦)
                  </Text>
                  <View style={{ backgroundColor: c.surface, borderColor: c.border, borderRadius: radius.md, ...shadows.sm }} className="flex-row items-center border px-4 h-13">
                    <Text style={{ color: c.textPrimary, ...typography.mono }} className="font-bold mr-1">₦</Text>
                    <TextInput
                      style={{ color: c.textPrimary, ...typography.tabularNums }}
                      className="flex-1 text-sm font-bold py-3"
                      placeholder="17500"
                      placeholderTextColor={c.textTertiary}
                      keyboardType="number-pad"
                      value={firstProdPrice}
                      onChangeText={setFirstProdPrice}
                    />
                  </View>
                </View>

                <View className="w-28">
                  <Text style={{ color: c.textTertiary }} className="text-[11px] font-bold uppercase tracking-wider mb-1.5 ml-1">
                    Quantity
                  </Text>
                  <View style={{ backgroundColor: c.surface, borderColor: c.border, borderRadius: radius.md, ...shadows.sm }} className="border px-4 h-13 justify-center">
                    <TextInput
                      style={{ color: c.textPrimary, ...typography.tabularNums }}
                      className="text-sm font-bold py-3 text-center"
                      keyboardType="number-pad"
                      value={firstProdStock}
                      onChangeText={setFirstProdStock}
                    />
                  </View>
                </View>
              </View>

              <Pressable
                onPress={handleNextStep}
                style={{ backgroundColor: c.accent, borderRadius: radius.pill, height: 52, ...shadows.sm }}
                className="items-center justify-center active:opacity-85"
              >
                <Text style={{ color: '#FFFFFF' }} className="text-base font-bold">
                  {firstProdName.trim() && firstProdPrice ? 'Save & Continue' : 'Skip for now'}
                </Text>
              </Pressable>
            </View>
          )}

          {/* STEP 11: Connect Your WhatsApp Business Line (Baileys Live Handshake) */}
          {step === 11 && (
            <View>
              <Text style={{ color: c.textPrimary }} className="text-2xl font-extrabold tracking-tight text-center mb-1.5">
                Pair your WhatsApp
              </Text>
              <Text style={{ color: c.textSecondary }} className="text-sm text-center mb-5 leading-relaxed">
                Link your shop WhatsApp so I can read customer chats and reply automatically.
              </Text>

              {waLinked ? (
                <View style={{ backgroundColor: c.settledTint, borderColor: c.settled, borderRadius: radius.md }} className="p-5 border items-center mb-5">
                  <CheckCircle2 size={32} color={c.settled} />
                  <Text style={{ color: c.settled }} className="text-base font-extrabold mt-2">
                    WhatsApp Linked!
                  </Text>
                  <Text style={{ color: c.textSecondary }} className="text-xs text-center mt-1">
                    Your shop line is active and backed up safely.
                  </Text>
                </View>
              ) : !waPairCode ? (
                <View>
                  <Text style={{ color: c.textTertiary }} className="text-[11px] font-bold uppercase tracking-wider mb-1.5 ml-1">
                    WhatsApp Business Phone Number
                  </Text>
                  <View style={{ backgroundColor: c.surface, borderColor: c.border, borderRadius: radius.md, ...shadows.sm }} className="flex-row items-center border px-4 h-14 mb-4">
                    <MessageCircle size={18} color={c.settled} />
                    <TextInput
                      style={{ color: c.textPrimary, ...typography.tabularNums }}
                      className="flex-1 text-base font-bold ml-3"
                      placeholder="2348012345678"
                      placeholderTextColor={c.textTertiary}
                      keyboardType="phone-pad"
                      value={waLinePhone}
                      onChangeText={setWaLinePhone}
                    />
                  </View>

                  {error && <Text style={{ color: c.alert }} className="text-xs font-medium mb-3">{error}</Text>}

                  <Pressable
                    onPress={handlePairWhatsAppStep}
                    disabled={isPairingWa}
                    style={{ backgroundColor: c.accent, borderRadius: radius.pill, height: 52, ...shadows.sm }}
                    className="items-center justify-center active:opacity-85 mb-3"
                  >
                    {isPairingWa ? (
                      <InlineLoadingDots color="#FFFFFF" />
                    ) : (
                      <Text style={{ color: '#FFFFFF' }} className="text-base font-bold">
                        Get 8-Digit Linking Code
                      </Text>
                    )}
                  </Pressable>
                </View>
              ) : (
                <View style={{ backgroundColor: c.surface, borderColor: c.border, borderRadius: radius.md, ...shadows.sm }} className="p-5 border items-center mb-5">
                  <Text style={{ color: c.textSecondary }} className="text-xs text-center mb-3 leading-relaxed">
                    Open <Text className="font-bold">WhatsApp → Settings → Linked Devices → Link with phone number</Text> and enter:
                  </Text>
                  <View style={{ backgroundColor: c.wellBg, borderRadius: radius.sm }} className="px-6 py-4 mb-3">
                    <Text style={{ color: c.textPrimary, letterSpacing: 6, ...typography.mono }} className="text-2xl font-black">
                      {waPairCode}
                    </Text>
                  </View>
                  {waStatusText && (
                    <Text style={{ color: c.accent }} className="text-xs font-bold mb-2">
                      {waStatusText}
                    </Text>
                  )}
                  <Pressable onPress={() => setWaPairCode(null)} className="py-1">
                    <Text style={{ color: c.textTertiary }} className="text-xs font-semibold">Use another number</Text>
                  </Pressable>
                </View>
              )}

              <Pressable
                onPress={handleNextStep}
                style={{
                  backgroundColor: waLinked ? c.accent : c.surface,
                  borderColor: waLinked ? c.accent : c.border,
                  borderRadius: radius.pill,
                  height: 52,
                }}
                className="border items-center justify-center active:opacity-80"
              >
                <Text style={{ color: waLinked ? '#FFFFFF' : c.textPrimary }} className="text-base font-bold">
                  {waLinked ? 'Finish Setup →' : 'Skip WhatsApp for now'}
                </Text>
              </Pressable>
            </View>
          )}

          {/* STEP 12: Go Live Celebration Receipt (Figma Image 6 & Image 15) */}
          {step === 12 && (
            <View>
              <Text style={{ color: c.textPrimary }} className="text-2xl font-extrabold tracking-tight text-center mb-1.5">
                {businessName || 'Your shop'} is ready
              </Text>
              <Text style={{ color: c.textSecondary }} className="text-sm text-center mb-5">
                Here is everything I’ve set up for our first shift together.
              </Text>

              <View className="mb-6">
                <MarketReceipt
                  header={`SHOP SETUP · ${(businessName || 'BIBLIO SHOP').toUpperCase()}`}
                  meta={`${firstName} ${lastName} · ${SHOP_CATEGORIES.find((x) => x.id === shopCategory)?.title || 'Store'}`}
                  lines={[
                    { label: 'Owner ID Checked (18+)', amount: 'Yes' },
                    {
                      label: 'Pickup Pin',
                      amount: selectedLocation ? `${selectedLocation.city}, ${selectedLocation.state}` : warehouseAddress.trim() || 'Set later',
                    },
                    { label: 'Voice & Style', amount: DIALECT_OPTIONS.find((d) => d.id === dialect)?.id.toUpperCase() || 'PIDGIN' },
                    { label: 'Last-Price Guard', amount: `Max ${maxDiscountPct}% off` },
                    { label: 'Bank Alert', amount: accountNumber ? `${bankName} ••${accountNumber.slice(-4)}` : 'Set later' },
                    { label: 'WhatsApp Line', amount: waLinked ? 'Linked' : 'Ready to link' },
                    ...(firstProdName
                      ? [{ label: `${firstProdName} ×${firstProdStock}`, amount: Number(firstProdPrice.replace(/\D/g, '') || 0), isCurrency: true }]
                      : []),
                  ]}
                  totalLabel="Status"
                  totalAmount="Ready to open"
                  stamp="HANDLED"
                />
              </View>

              {error && <Text style={{ color: c.alert }} className="text-xs font-medium text-center mb-3">{error}</Text>}

              <Pressable
                onPress={handleCompleteOnboarding}
                disabled={isLoading}
                style={{ backgroundColor: c.accent, borderRadius: radius.pill, height: 52, ...shadows.md }}
                className="items-center justify-center active:opacity-85 mb-3"
              >
                {isLoading ? (
                  <InlineLoadingDots color="#FFFFFF" />
                ) : (
                  <Text style={{ color: '#FFFFFF' }} className="text-base font-bold">
                    Open My Shop
                  </Text>
                )}
              </Pressable>

              <Text style={{ color: c.textTertiary }} className="text-[11px] text-center leading-relaxed px-2">
                By opening your shop, you agree to our{' '}
                <Text
                  onPress={() => Linking.openURL(`${process.env.EXPO_PUBLIC_API_URL || 'https://api.biblio.africa'}/legal/terms`).catch(() => router.push('/support'))}
                  style={{ color: c.accent }}
                  className="font-bold underline"
                >
                  terms
                </Text>{' '}
                and{' '}
                <Text
                  onPress={() => Linking.openURL(`${process.env.EXPO_PUBLIC_API_URL || 'https://api.biblio.africa'}/legal/privacy`).catch(() => router.push('/support'))}
                  style={{ color: c.accent }}
                  className="font-bold underline"
                >
                  policies
                </Text>.
              </Text>
            </View>
          )}
        </Animated.View>
      </ScrollView>

      {/* ─── Modal 1: Why Biblio asks for your birthday ─── */}
      <Modal
        visible={isWhyBirthdayOpen}
        animationType="slide"
        presentationStyle="pageSheet"
        onRequestClose={() => setIsWhyBirthdayOpen(false)}
      >
        <View style={{ flex: 1, backgroundColor: c.bg }}>
          <View style={{ backgroundColor: c.surface, borderBottomColor: c.border }} className="px-6 py-4 border-b flex-row items-center justify-between">
            <View className="flex-1 pr-3">
              <Text style={{ color: c.textPrimary }} className="text-base font-bold">Birthday & Compliance</Text>
              <Text style={{ color: c.textTertiary }} className="text-[11px]">Nigeria Data Protection Act (NDPA 2023)</Text>
            </View>
            <Pressable
              onPress={() => setIsWhyBirthdayOpen(false)}
              style={{ backgroundColor: c.surfaceAlt }}
              className="w-8 h-8 rounded-full items-center justify-center"
            >
              <X size={16} color={c.textPrimary} />
            </Pressable>
          </View>

          <ScrollView className="flex-1 px-6 pt-5" contentContainerStyle={{ paddingBottom: 60 }}>
            <Text style={{ color: c.textPrimary }} className="text-2xl font-black tracking-tight mb-3">
              Why Biblio asks for your birthday
            </Text>
            <View style={{ backgroundColor: c.surface, borderColor: c.border, borderRadius: radius.md }} className="p-4 border mb-5">
              <Text style={{ color: c.textSecondary }} className="text-xs leading-relaxed">
                We collect your birthday under NDPA 2023 and Central Bank of Nigeria (CBN) Customer Due Diligence guidelines so Nigerian banks can activate instant payout accounts safely. Your birthday never shows to customers or on receipts.
              </Text>
            </View>

            <View style={{ gap: 12 }} className="mb-6">
              <View className="flex-row items-start">
                <CheckCircle2 size={16} color={c.settled} style={{ marginTop: 2, marginRight: 10 }} />
                <Text style={{ color: c.textPrimary }} className="text-xs flex-1 leading-relaxed">
                  Confirms you are 18+ and eligible for business escrow settlements.
                </Text>
              </View>
              <View className="flex-row items-start">
                <Shield size={16} color={c.accent} style={{ marginTop: 2, marginRight: 10 }} />
                <Text style={{ color: c.textPrimary }} className="text-xs flex-1 leading-relaxed">
                  Enables Nigerian payment gateway payout clearance and CAC/BVN matching.
                </Text>
              </View>
              <View className="flex-row items-start">
                <Calendar size={16} color={c.review} style={{ marginTop: 2, marginRight: 10 }} />
                <Text style={{ color: c.textPrimary }} className="text-xs flex-1 leading-relaxed">
                  Stored privately — never displayed on WhatsApp or public pages.
                </Text>
              </View>
            </View>

            <Pressable
              onPress={() => setIsWhyBirthdayOpen(false)}
              style={{ backgroundColor: c.accent, borderRadius: radius.pill, height: 52 }}
              className="items-center justify-center"
            >
              <Text className="text-white font-bold text-base">Got it</Text>
            </Pressable>
          </ScrollView>
        </View>
      </Modal>

      {/* ─── Modal 2: Picker Sheet (Month / Day / Year / Bank) ─── */}
      <Modal
        visible={activePicker !== null}
        transparent
        animationType="fade"
        onRequestClose={() => setActivePicker(null)}
      >
        <Pressable onPress={() => setActivePicker(null)} className="flex-1 bg-black/55 justify-end">
          <Pressable
            onPress={(e) => e.stopPropagation()}
            style={{ backgroundColor: c.surface, borderColor: c.border }}
            className="rounded-t-3xl border-t p-6 max-h-96"
          >
            <View className="flex-row items-center justify-between pb-3 border-b mb-3" style={{ borderColor: c.border }}>
              <Text style={{ color: c.textPrimary }} className="text-base font-bold capitalize">
                Select {activePicker}
              </Text>
              <Pressable onPress={() => setActivePicker(null)} className="p-1">
                <X size={18} color={c.textTertiary} />
              </Pressable>
            </View>

            <ScrollView showsVerticalScrollIndicator={false} className="max-h-72">
              {activePicker === 'month' &&
                MONTHS.map((m) => (
                  <Pressable
                    key={m}
                    onPress={() => { setSelectedMonth(m); setActivePicker(null); }}
                    style={{ backgroundColor: selectedMonth === m ? c.accentSoft : 'transparent' }}
                    className="p-3.5 rounded-xl flex-row items-center justify-between mb-1"
                  >
                    <Text style={{ color: selectedMonth === m ? c.accent : c.textPrimary, fontWeight: selectedMonth === m ? '700' : '500' }} className="text-sm">{m}</Text>
                    {selectedMonth === m && <CheckCircle2 size={16} color={c.accent} />}
                  </Pressable>
                ))}
              {activePicker === 'day' &&
                DAYS.map((d) => (
                  <Pressable
                    key={d}
                    onPress={() => { setSelectedDay(d); setActivePicker(null); }}
                    style={{ backgroundColor: selectedDay === d ? c.accentSoft : 'transparent' }}
                    className="p-3.5 rounded-xl flex-row items-center justify-between mb-1"
                  >
                    <Text style={{ color: selectedDay === d ? c.accent : c.textPrimary, fontWeight: selectedDay === d ? '700' : '500' }} className="text-sm">{d}</Text>
                    {selectedDay === d && <CheckCircle2 size={16} color={c.accent} />}
                  </Pressable>
                ))}
              {activePicker === 'year' &&
                YEARS.map((y) => (
                  <Pressable
                    key={y}
                    onPress={() => { setSelectedYear(y); setActivePicker(null); }}
                    style={{ backgroundColor: selectedYear === y ? c.accentSoft : 'transparent' }}
                    className="p-3.5 rounded-xl flex-row items-center justify-between mb-1"
                  >
                    <Text style={{ color: selectedYear === y ? c.accent : c.textPrimary, fontWeight: selectedYear === y ? '700' : '500' }} className="text-sm">{y}</Text>
                    {selectedYear === y && <CheckCircle2 size={16} color={c.accent} />}
                  </Pressable>
                ))}
              {activePicker === 'bank' &&
                BANKS.map((b) => (
                  <Pressable
                    key={b}
                    onPress={() => { setBankName(b); setActivePicker(null); }}
                    style={{ backgroundColor: bankName === b ? c.accentSoft : 'transparent' }}
                    className="p-3.5 rounded-xl flex-row items-center justify-between mb-1"
                  >
                    <Text style={{ color: bankName === b ? c.accent : c.textPrimary, fontWeight: bankName === b ? '700' : '500' }} className="text-sm">{b}</Text>
                    {bankName === b && <CheckCircle2 size={16} color={c.accent} />}
                  </Pressable>
                ))}
            </ScrollView>
          </Pressable>
        </Pressable>
      </Modal>

      {/* ── Runtime Backend Server URL Switcher (for Local Tunnel / Staging APK testing) ── */}
      <Modal
        visible={serverModalOpen}
        transparent
        animationType="fade"
        onRequestClose={() => setServerModalOpen(false)}
      >
        <View className="flex-1 bg-black/70 items-center justify-center px-5">
          <View style={{ backgroundColor: c.surface, borderColor: c.border }} className="w-full max-w-md rounded-3xl border p-5">
            <Text style={{ color: c.textPrimary }} className="text-base font-bold mb-1">
              Backend Server URL
            </Text>
            <Text style={{ color: c.textSecondary }} className="text-xs mb-3">
              Paste your HTTPS tunnel URL (e.g. Cloudflare Tunnel or ngrok) to connect this APK to your local laptop backend.
            </Text>
            <TextInput
              value={serverUrlInput}
              onChangeText={setServerUrlInput}
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="url"
              placeholder="https://xxxx.trycloudflare.com"
              placeholderTextColor={c.textTertiary}
              style={{
                backgroundColor: c.surfaceAlt,
                color: c.textPrimary,
                borderColor: c.border,
              }}
              className="border rounded-xl px-3.5 py-3 text-sm mb-3"
            />
            {serverCheckStatus && (
              <Text style={{ color: serverCheckStatus.startsWith('Connected') ? c.settled : c.accent }} className="text-xs font-semibold mb-3">
                {serverCheckStatus}
              </Text>
            )}
            <View className="flex-row gap-2 mb-2">
              <Pressable
                onPress={async () => {
                  const resetUrl = await setCustomApiUrl(null);
                  setServerUrlInput(resetUrl);
                  setServerCheckStatus(`Reset to default: ${DEFAULT_API_URL}`);
                }}
                style={{ backgroundColor: c.surfaceAlt }}
                className="flex-1 py-3 rounded-xl items-center"
              >
                <Text style={{ color: c.textPrimary }} className="text-xs font-bold">
                  Reset Default
                </Text>
              </Pressable>
              <Pressable
                disabled={testingServer}
                onPress={async () => {
                  setTestingServer(true);
                  setServerCheckStatus('Checking /health...');
                  try {
                    const candidate = serverUrlInput.trim();
                    const res = await testBackendHealth(candidate);
                    setServerCheckStatus(`${res.detail} · ${res.url}`);
                    if (res.ok) {
                      await setCustomApiUrl(res.url);
                      setTimeout(() => setServerModalOpen(false), 700);
                    }
                  } finally {
                    setTestingServer(false);
                  }
                }}
                style={{ backgroundColor: c.accent }}
                className="flex-1 py-3 rounded-xl items-center"
              >
                <Text className="text-white text-xs font-bold">
                  {testingServer ? 'Testing...' : 'Test & Save'}
                </Text>
              </Pressable>
            </View>
            <Pressable onPress={() => setServerModalOpen(false)} className="py-2 items-center">
              <Text style={{ color: c.textTertiary }} className="text-xs font-semibold">
                Close
              </Text>
            </Pressable>
          </View>
        </View>
      </Modal>
    </KeyboardAvoidingView>
  );
}
