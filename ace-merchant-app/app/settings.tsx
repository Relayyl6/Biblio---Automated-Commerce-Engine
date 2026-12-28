import React, { useState, useEffect } from 'react';
import {
  View,
  Text,
  ScrollView,
  Linking,
  Pressable,
  Share,
  Platform,
  AppState,
  Switch,
  TextInput,
  KeyboardAvoidingView,
} from 'react-native';
import { useRouter } from 'expo-router';
import { useColorScheme } from 'nativewind';
import Animated, { FadeInDown } from 'react-native-reanimated';
import {
  Bot,
  ShieldCheck,
  Truck,
  MessageSquare,
  Key,
  Bell,
  HelpCircle,
  LogOut,
  Crown,
  Coins,
  ShieldAlert,
  Trash2,
  Sun,
  FileText,
  PhoneCall,
  PauseCircle,
  PlayCircle,
  History,
  Download,
  User,
  RefreshCw,
  Layers,
  LayoutGrid,
  Sparkles,
  Package,
  Clock,
  Sliders,
  Mail,
  Smartphone,
  ChevronRight,
  Globe,
} from 'lucide-react-native';
import { useThemeStore } from '../src/store/themeStore';
import { colors, radius, typography } from '../theme';
import { useAuthStore } from '../src/store/authStore';
import { useAlert } from '../src/store/alertStore';
import {
  getActiveApiUrl,
  getApiBaseUrl,
  hydrateCustomApiUrl,
  parseOutsideAppConfig,
  setCustomApiUrl,
  testBackendHealth,
  useMerchantConfig,
  useMerchantSessions,
  useUpdateMerchantConfig,
  useWidgetSummary,
  useRecordConsent,
} from '../src/api/client';
import { ScreenHeader } from '../src/components/ScreenHeader';
import {
  BentoSectionHeader,
  BentoCard,
  BentoNavTile,
  BentoToggleTile,
} from '../src/components/SettingsRows';
import { StatusPill } from '../src/components/StatusPill';
import { safeHaptics, sanitizeDisplayPhone } from '../src/utils/sanitizers';
import {
  checkAndroidOverlayPermission,
  getAndroidOverlayRunning,
  isNativeAndroidOverlayAvailable,
  pinAndroidHomeWidget,
  startAndroidFloatingOverlay,
  stopAndroidFloatingOverlay,
  syncAndroidOverlayContext,
  syncNativeWidgetSnapshot,
  syncOutsideAppAppearance,
} from '../src/utils/nativeOverlayBridge';

type PanelKey =
  | 'dispatch'
  | 'tone'
  | 'ledger'
  | 'profile'
  | 'developer'
  | 'status'
  | 'plan'
  | 'voice_calls'
  | 'outside_app'
  | 'security';

export default function SettingsScreen() {
  const router = useRouter();
  const { colorScheme, setColorScheme } = useColorScheme();
  const { reduceEffects, setReduceEffects, setTheme } = useThemeStore();
  const c = colorScheme === 'dark' ? colors.dark : colors.light;
  const alert = useAlert();
  const logout = useAuthStore((state) => state.logout);
  const merchantId = useAuthStore((state) => state.merchantId);
  const token = useAuthStore((state) => state.token);
  const { data: config, isError: configError } = useMerchantConfig();
  const { data: widgetSummary } = useWidgetSummary();
  const { data: sessionsData } = useMerchantSessions();
  const updateConfigMutation = useUpdateMerchantConfig();
  const recordConsentMutation = useRecordConsent();

  const openPanel = (panel: PanelKey) => {
    safeHaptics.impact();
    router.push(`/settings/${panel}` as any);
  };

  const [isAcePaused, setIsAcePaused] = useState(false);
  const [autoDispatch, setAutoDispatch] = useState(true);
  const [autoRestock, setAutoRestock] = useState(false);
  const [smsEscalation, setSmsEscalation] = useState(true);
  const [coolingPeriod, setCoolingPeriod] = useState(false);
  const [dataConsent, setDataConsent] = useState(true);
  const [maxAutoValue, setMaxAutoValue] = useState('50000');
  const [maxDiscount, setMaxDiscount] = useState('8');
  const isAndroid = Platform.OS === 'android';
  const nativeOverlayAvailable = isAndroid && isNativeAndroidOverlayAvailable();

  const [customServerUrl, setCustomServerUrl] = useState(() => getActiveApiUrl());
  const [overlayRunning, setOverlayRunning] = useState(false);
  const [overlayPermGranted, setOverlayPermGranted] = useState(false);
  const [overlayPrefEnabled, setOverlayPrefEnabled] = useState(false);
  const [awaitingOverlayPerm, setAwaitingOverlayPerm] = useState(false);
  const [savingNotice, setSavingNotice] = useState<string | null>(null);

  useEffect(() => {
    hydrateCustomApiUrl()
      .then((resolved) => {
        if (resolved) setCustomServerUrl(resolved);
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (!nativeOverlayAvailable) return;
    checkAndroidOverlayPermission()
      .then((res) => setOverlayPermGranted(Boolean(res.granted)))
      .catch(() => {});
    getAndroidOverlayRunning()
      .then((running) => setOverlayRunning(Boolean(running)))
      .catch(() => {});
  }, [nativeOverlayAvailable]);

  useEffect(() => {
    if (!nativeOverlayAvailable) return;
    const sub = AppState.addEventListener('change', async (nextState) => {
      if (nextState !== 'active') return;
      const perm = await checkAndroidOverlayPermission().catch(() => ({
        available: true,
        granted: false,
      }));
      setOverlayPermGranted(Boolean(perm.granted));

      if (awaitingOverlayPerm && perm.granted) {
        const activeUrl = await hydrateCustomApiUrl().catch(() => getActiveApiUrl());
        const res = await startAndroidFloatingOverlay(
          widgetSummary?.unansweredCustomersCount ?? 0,
          config?.name || 'Biblio',
          {
            apiUrl: activeUrl,
            merchantId,
            authToken: token,
          },
        ).catch(() => ({
          started: false,
          needsPermission: false,
          unavailable: false,
        }));
        if (res.started === true) {
          setOverlayRunning(true);
          setOverlayPermGranted(true);
          setOverlayPrefEnabled(true);
          setAwaitingOverlayPerm(false);
          void persistSetting({ floatingAssistantEnabled: true }, 'Overlay active over other apps');
          return;
        }
        setOverlayRunning(false);
        setAwaitingOverlayPerm(false);
        alert.info(
          'Could Not Start Overlay',
          'Overlay permission is granted, but Android could not start the floating service. Check battery optimization settings and try again.',
        );
        return;
      }

      const running = await getAndroidOverlayRunning().catch(() => false);
      setOverlayRunning(Boolean(running));
    });
    return () => sub.remove();
  }, [
    nativeOverlayAvailable,
    awaitingOverlayPerm,
    config?.name,
    merchantId,
    token,
    widgetSummary?.unansweredCustomersCount,
  ]);

  useEffect(() => {
    if (!config) return;
    setIsAcePaused(Boolean(config.agent_paused || config.paused));
    if (config.max_discount_percentage !== undefined) {
      setMaxDiscount(String(config.max_discount_percentage));
    }
    if (config.max_auto_order_value_ngn !== undefined) {
      setMaxAutoValue(String(config.max_auto_order_value_ngn));
    }
    if (config.auto_dispatch_riders !== undefined) {
      setAutoDispatch(Boolean(config.auto_dispatch_riders));
    }
    if (config.auto_restock !== undefined) {
      setAutoRestock(Boolean(config.auto_restock));
    }
    if (config.sms_escalation !== undefined) {
      setSmsEscalation(Boolean(config.sms_escalation));
    }
    if (config.cooling_period !== undefined) {
      setCoolingPeriod(Boolean(config.cooling_period));
    }
    if (typeof config.ai_research_consent === 'boolean') {
      setDataConsent(config.ai_research_consent);
    }
    if (config.floating_assistant_enabled !== undefined) {
      setOverlayPrefEnabled(Boolean(config.floating_assistant_enabled));
      if (nativeOverlayAvailable) {
        checkAndroidOverlayPermission()
          .then((res) => setOverlayPermGranted(Boolean(res.granted)))
          .catch(() => {});
        getAndroidOverlayRunning()
          .then((running) => setOverlayRunning(Boolean(running)))
          .catch(() => setOverlayRunning(false));
      } else {
        setOverlayRunning(false);
      }
    }
  }, [config]);

  const showSavedToast = (label: string) => {
    setSavingNotice(label);
    setTimeout(() => setSavingNotice((curr) => (curr === label ? null : curr)), 2400);
  };

  const persistSetting = async (
    patch: Record<string, unknown>,
    successLabel: string,
    revertFn?: () => void,
  ) => {
    try {
      await updateConfigMutation.mutateAsync(patch);
      showSavedToast(successLabel);
    } catch (e: any) {
      revertFn?.();
      const activeUrl = await hydrateCustomApiUrl().catch(() => getActiveApiUrl());
      const detail = !e?.response
        ? `Cannot reach ${activeUrl}. Your tunnel URL may have rotated — update it under Settings → Developer & Sync.`
        : e?.response?.data?.error || e?.message || 'Please check your connection and try again.';
      alert.error('Could Not Save Setting', detail);
    }
  };

  const togglePauseAce = async () => {
    const prev = isAcePaused;
    const nextState = !prev;
    setIsAcePaused(nextState);
    await persistSetting(
      { agentPaused: nextState },
      nextState ? 'Autopilot paused' : 'Autopilot active',
      () => setIsAcePaused(prev),
    );
  };

  const saveNumericBoundaries = async () => {
    const parsedNgn = Number(maxAutoValue);
    const valNgn = maxAutoValue.trim() !== '' && Number.isFinite(parsedNgn) ? Math.max(1000, parsedNgn) : 50000;
    const parsedPct = Number(maxDiscount);
    const valPct = maxDiscount.trim() !== '' && Number.isFinite(parsedPct) ? Math.max(0, Math.min(40, parsedPct)) : 8;
    await persistSetting(
      {
        maxAutoOrderValueNgn: valNgn,
        maxDiscountPercentage: valPct,
      },
      'Autonomy limits saved',
    );
  };

  const handleToggleOverApps = async (next: boolean) => {
    safeHaptics.impact();
    if (!isAndroid) {
      setOverlayRunning(false);
      alert.info('Android Only', 'Floating overlay over other apps is available on Android only right now.');
      return;
    }
    const activeUrl = await hydrateCustomApiUrl().catch(() => getActiveApiUrl());
    if (!next) {
      await stopAndroidFloatingOverlay().catch(() => {});
      setOverlayRunning(false);
      setOverlayPrefEnabled(false);
      setAwaitingOverlayPerm(false);
      void persistSetting({ floatingAssistantEnabled: false }, 'Outside-app overlay turned off');
      return;
    }
    if (!nativeOverlayAvailable) {
      setOverlayRunning(false);
      alert.info(
        'Overlay Unavailable',
        'The native floating overlay module is not included in this build. Install the latest Biblio Android APK.',
      );
      return;
    }
    const res = await startAndroidFloatingOverlay(widgetSummary?.unansweredCustomersCount ?? 0, config?.name || 'Biblio', {
      apiUrl: activeUrl,
      merchantId,
      authToken: token,
    }).catch(() => ({
      started: false,
      needsPermission: false,
      unavailable: false,
    }));
    if (res.unavailable) {
      setOverlayRunning(false);
      setAwaitingOverlayPerm(false);
      alert.info(
        'Overlay Unavailable',
        'The native floating overlay module is unavailable in this build. Install the latest Biblio Android APK.',
      );
      return;
    }
    if (res.needsPermission) {
      setOverlayRunning(false);
      setOverlayPermGranted(false);
      setAwaitingOverlayPerm(true);
      alert.info(
        'Allow Display Over Other Apps',
        'Turn on "Allow display over other apps" for Biblio on the Android Settings page that just opened, then come back here.',
      );
      return;
    }
    if (res.started === true) {
      setOverlayRunning(true);
      setOverlayPermGranted(true);
      setOverlayPrefEnabled(true);
      setAwaitingOverlayPerm(false);
      void persistSetting({ floatingAssistantEnabled: true }, 'Overlay active over other apps');
      return;
    }
    setOverlayRunning(false);
    setAwaitingOverlayPerm(false);
    alert.info(
      'Could Not Start Overlay',
      'Android could not start the floating overlay service. Check overlay permission and battery optimization settings, then try again.',
    );
  };

  const handlePinWidget = async () => {
    safeHaptics.impact();
    if (!isAndroid) {
      alert.info('Android Only', 'Home screen widget controls are available on Android only right now.');
      return;
    }
    const outsideCfg = parseOutsideAppConfig(config?.settings_preferences);
    await syncOutsideAppAppearance({
      ...outsideCfg,
      overlayEnabled: overlayRunning,
    }).catch(() => {});
    await syncNativeWidgetSnapshot({
      unansweredCount: widgetSummary?.unansweredCustomersCount ?? 0,
      lowStockCount: widgetSummary?.lowStockCount ?? 0,
      todayOrdersCount: widgetSummary?.todayOrdersCount ?? 0,
      todayRevenueNgn: widgetSummary?.todayRevenueNgn ?? 0,
      storeName: widgetSummary?.storeName || config?.name || 'Biblio',
      channelHealthy: Boolean(widgetSummary?.channelHealthy),
    }).catch(() => {});
    const res = await pinAndroidHomeWidget();
    if (res.requested) {
      alert.info(
        'Widget Prompt Sent',
        'Confirm the popup to place "Biblio Live Summary" on your Home Screen. If nothing appeared, long-press your Home Screen → Widgets → "Biblio Live Summary".',
      );
      return;
    }
    alert.showConfirm({
      title: 'Add Widget Manually',
      message:
        'Long-press an empty space on your phone Home Screen → tap Widgets → find "Biblio Live Summary" and drag it onto your desktop. On Xiaomi/Redmi/HyperOS, enable "Home screen shortcuts" under App Permissions.',
      confirmLabel: 'App Permissions',
      onConfirm: () => {
        Linking.openSettings().catch(() => {});
      },
    });
  };

  const handleExportMyData = async () => {
    try {
      const exportPayload = JSON.stringify(
        {
          exportedAt: new Date().toISOString(),
          shopName: config?.name,
          ownerName: `${config?.owner_first_name || ''} ${config?.owner_last_name || ''}`.trim(),
          phone:
            sanitizeDisplayPhone(config?.contact_phone) ||
            sanitizeDisplayPhone(config?.support_phone) ||
            sanitizeDisplayPhone(config?.phone_number_id) ||
            null,
          email: config?.support_email,
          plan: config?.subscription_tier || 'starter',
        },
        null,
        2,
      );
      await Share.share({ message: exportPayload, title: 'Biblio Account Export' });
    } catch {
      alert.info('Data Export', 'Contact support or visit Settings → Privacy Policy to request a full archive.');
    }
  };

  const handleSignOut = () => {
    alert.showConfirm({
      title: 'Sign Out',
      message: 'Sign out of this device and clear saved session data?',
      confirmLabel: 'Sign Out',
      destructive: true,
      onConfirm: () => {
        logout();
        router.replace('/login');
      },
    });
  };

  const apiBase = getApiBaseUrl();
  const overlayStatusLabel = !isAndroid
    ? 'Android only right now'
    : !nativeOverlayAvailable
    ? 'Unavailable in this build'
    : overlayRunning
    ? 'Active'
    : overlayPrefEnabled && !overlayPermGranted
    ? 'Permission needed'
    : overlayPrefEnabled
    ? 'Enabled · Tap to start'
    : 'Off';
  const overlayStatusTone: 'settled' | 'review' | 'neutral' = overlayRunning
    ? 'settled'
    : isAndroid && overlayPrefEnabled
    ? 'review'
    : 'neutral';
  const savedBankAcc = String(
    config?.bank_details?.accountNumber || config?.bank_account_number || '',
  ).trim();
  const savedBankTail = savedBankAcc.length >= 4 ? `•••${savedBankAcc.slice(-4)}` : '';
  const bankSubtitle = savedBankTail
    ? `${config?.bank_details?.provider === 'providus' ? 'Providus Bank' : 'Paystack'} · ${savedBankTail} saved for escrow sweeps.`
    : 'Connect your settlement account for verified payouts.';
  const linkedEmail = config?.support_email || 'No email linked';
  const emailVerified = Boolean(config?.email_verified);
  const sessionCount = sessionsData?.sessions?.length || 1;
  const sessionVer = sessionsData?.sessionVersion || config?.security_meta?.sessionVersion || 1;

  return (
    <View style={{ backgroundColor: c.bg }} className="flex-1">
      <ScreenHeader
        title="Settings"
        subtitle="Autopilot, security, sessions, overlay studio & store configuration"
        variant="bar"
        rightAction={
          savingNotice ? (
            <StatusPill label={savingNotice} tone="settled" />
          ) : configError ? (
            <StatusPill label="Offline" tone="review" />
          ) : undefined
        }
      />

      <KeyboardAvoidingView
        className="flex-1"
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      >
        <ScrollView
          className="flex-1 px-4 pt-3"
          contentContainerStyle={{ paddingBottom: 120 }}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          {/* ── 1. Account, Security & Sessions ── */}
          <BentoSectionHeader title="Account, Security & Sessions" icon={ShieldCheck} delay={15} />
          <Animated.View entering={FadeInDown.delay(25).springify()} className="gap-3.5">
            {/* Tall Hero Autopilot Card + Two Generous Stacked Tiles */}
            <View className="flex-row gap-3.5 items-stretch">
              <BentoCard flex={1.08} accentTint={!isAcePaused} style={{ minHeight: 228 }}>
                <View>
                  <View className="flex-row items-center justify-between mb-3.5">
                    <View
                      style={{ backgroundColor: isAcePaused ? `${c.review}24` : `${c.accent}24` }}
                      className="w-11 h-11 rounded-2xl items-center justify-center"
                    >
                      <Bot size={22} color={isAcePaused ? c.review : c.accent} />
                    </View>
                    <StatusPill label={isAcePaused ? 'Paused' : 'Active'} tone={isAcePaused ? 'review' : 'settled'} />
                  </View>
                  <Text style={{ color: c.textPrimary }} className="font-bold text-lg mb-1">
                    Shop Autopilot
                  </Text>
                  <Text style={[{ color: c.textPrimary }, typography.tabularNums]} className="text-2xl font-extrabold mb-1.5">
                    ₦{Number(maxAutoValue || 50000).toLocaleString()}
                  </Text>
                  <Text style={{ color: c.textSecondary }} className="text-xs leading-relaxed mb-4">
                    Replies on WhatsApp, prepares bank accounts, and holds orders above your threshold for review.
                  </Text>
                </View>
                <Pressable
                  onPress={togglePauseAce}
                  disabled={updateConfigMutation.isPending}
                  style={{
                    backgroundColor: isAcePaused ? c.settled : c.review,
                    borderRadius: radius.pill,
                  }}
                  className="h-11 items-center justify-center flex-row px-4 active:opacity-85"
                >
                  {isAcePaused ? (
                    <>
                      <PlayCircle size={16} color="#FFFFFF" style={{ marginRight: 6 }} />
                      <Text className="text-white font-bold text-xs">Resume Autopilot</Text>
                    </>
                  ) : (
                    <>
                      <PauseCircle size={16} color="#FFFFFF" style={{ marginRight: 6 }} />
                      <Text className="text-white font-bold text-xs">Pause Autopilot</Text>
                    </>
                  )}
                </Pressable>
              </BentoCard>

              <View className="flex-1 gap-3.5 justify-between">
                <BentoNavTile
                  flex={1}
                  title={config?.name || 'Store Profile'}
                  subtitle="Owner name, shop bio, pickup address & language."
                  icon={User}
                  badge="Profile"
                  onPress={() => router.navigate('/(tabs)/profile' as any)}
                />
                <BentoNavTile
                  flex={1}
                  title="Email & OTP"
                  subtitle={linkedEmail}
                  icon={Mail}
                  badge={emailVerified ? 'Verified' : 'Verify'}
                  onPress={() => openPanel('security')}
                />
              </View>
            </View>

            {/* Full-width Active Sessions Management Banner */}
            <Pressable
              onPress={() => openPanel('security')}
              style={{
                backgroundColor: c.surface,
                borderColor: c.border,
                borderRadius: radius.lg,
              }}
              className="p-5 border flex-row items-center active:opacity-80"
            >
              <View style={{ backgroundColor: c.accentSoft }} className="w-11 h-11 rounded-2xl items-center justify-center mr-3.5">
                <Smartphone size={20} color={c.accent} />
              </View>
              <View className="flex-1 pr-3">
                <Text style={{ color: c.textPrimary }} className="font-bold text-base mb-0.5">
                  Active Sessions & Devices
                </Text>
                <Text style={{ color: c.textSecondary }} className="text-xs leading-relaxed">
                  {sessionCount} active session{sessionCount === 1 ? '' : 's'} · Session v{sessionVer}. Review linked devices or sign out all other phones.
                </Text>
              </View>
              <ChevronRight size={18} color={c.textTertiary} />
            </Pressable>
          </Animated.View>

          {/* ── 2. Autonomy & Guardrails ── */}
          <BentoSectionHeader title="Autonomy & Guardrails" icon={Sliders} delay={45} />
          <Animated.View entering={FadeInDown.delay(55).springify()} className="gap-3.5">
            {/* Spacious Guardrails Input Card */}
            <BentoCard>
              <View className="flex-row items-center gap-3 mb-4">
                <View style={{ backgroundColor: c.accentSoft }} className="w-10 h-10 rounded-2xl items-center justify-center">
                  <Sliders size={18} color={c.accent} />
                </View>
                <View className="flex-1">
                  <Text style={{ color: c.textPrimary }} className="font-bold text-base">
                    Order & Discount Guardrails
                  </Text>
                  <Text style={{ color: c.textSecondary }} className="text-xs mt-0.5">
                    Orders above your ceiling wait in Inbox for approval; discounts never exceed your cap.
                  </Text>
                </View>
              </View>

              <View className="flex-row gap-3 mb-4">
                <View className="flex-1 min-w-0">
                  <Text style={{ color: c.textSecondary }} className="text-xs font-semibold mb-1.5">
                    Max Auto Order (₦)
                  </Text>
                  <View
                    style={{ backgroundColor: c.wellBg, borderColor: c.border, borderRadius: radius.sm, height: 48 }}
                    className="flex-row items-center border px-3.5"
                  >
                    <Text style={{ color: c.textTertiary }} className="mr-1.5 font-bold text-base">₦</Text>
                    <TextInput
                      style={{ color: c.textPrimary, ...typography.tabularNums }}
                      className="flex-1 font-bold text-base"
                      value={maxAutoValue}
                      onChangeText={setMaxAutoValue}
                      placeholder="50000"
                      placeholderTextColor={c.textTertiary}
                      keyboardType="numeric"
                    />
                  </View>
                </View>

                <View className="flex-1 min-w-0">
                  <Text style={{ color: c.textSecondary }} className="text-xs font-semibold mb-1.5">
                    Max Loyalty Disc (%)
                  </Text>
                  <View
                    style={{ backgroundColor: c.wellBg, borderColor: c.border, borderRadius: radius.sm, height: 48 }}
                    className="flex-row items-center border px-3.5"
                  >
                    <Text style={{ color: c.textTertiary }} className="mr-1.5 font-bold text-base">%</Text>
                    <TextInput
                      style={{ color: c.textPrimary, ...typography.tabularNums }}
                      className="flex-1 font-bold text-base"
                      value={maxDiscount}
                      onChangeText={setMaxDiscount}
                      placeholder="8"
                      placeholderTextColor={c.textTertiary}
                      keyboardType="numeric"
                    />
                  </View>
                </View>
              </View>

              <Pressable
                onPress={saveNumericBoundaries}
                disabled={updateConfigMutation.isPending}
                style={{ backgroundColor: c.accent, borderRadius: radius.pill }}
                className="h-11 items-center justify-center active:opacity-85"
              >
                <Text className="text-white font-bold text-xs">Save Autonomy Limits</Text>
              </Pressable>
            </BentoCard>

            {/* Asymmetric Toggle Grid */}
            <View className="flex-row gap-3.5 items-stretch">
              <BentoToggleTile
                flex={1}
                title="Auto-Dispatch Riders"
                subtitle="Automatically book Kwik, Sendbox, or Gokada riders right after payment clears."
                icon={Truck}
                value={autoDispatch}
                onValueChange={(next) => {
                  const prev = autoDispatch;
                  setAutoDispatch(next);
                  void persistSetting({ autoDispatchRiders: next }, 'Rider setting saved', () => setAutoDispatch(prev));
                }}
              />
              <BentoToggleTile
                flex={1}
                title="Low-Stock Restock Drafts"
                subtitle="Prepare supplier purchase drafts in Inbox whenever inventory runs low."
                icon={Package}
                value={autoRestock}
                onValueChange={(next) => {
                  const prev = autoRestock;
                  setAutoRestock(next);
                  void persistSetting({ autoRestock: next }, 'Restock setting saved', () => setAutoRestock(prev));
                }}
              />
            </View>

            <View className="flex-row gap-3.5 items-stretch">
              <BentoToggleTile
                flex={1.15}
                title="New Buyer Cooling Period"
                subtitle="Hold first-time buyer orders briefly for manual review before rider dispatch."
                icon={Clock}
                value={coolingPeriod}
                onValueChange={(next) => {
                  const prev = coolingPeriod;
                  setCoolingPeriod(next);
                  void persistSetting({ coolingPeriod: next }, 'Cooling period saved', () => setCoolingPeriod(prev));
                }}
              />
              <BentoNavTile
                flex={0.95}
                title="Approvals & Guardrails"
                subtitle="Review held orders & veto caps."
                icon={ShieldAlert}
                onPress={() => router.push('/veto')}
              />
            </View>

            <View className="flex-row gap-3.5 items-stretch">
              <BentoNavTile
                flex={1}
                title="Tone & Dialect"
                subtitle="Adjust Pidgin mix, formality & greeting style for AI replies."
                icon={MessageSquare}
                onPress={() => openPanel('tone')}
              />
              <BentoNavTile
                flex={1}
                title="Voice Calling"
                subtitle="Configure call triggers, buyer pre-approvals & speech previews."
                icon={PhoneCall}
                onPress={() => openPanel('voice_calls')}
              />
            </View>
          </Animated.View>

          {/* ── 3. Outside-App & Desktop Widget ── */}
          <BentoSectionHeader title="Outside-App & Desktop Widget" icon={Layers} delay={75} />
          <Animated.View entering={FadeInDown.delay(85).springify()} className="gap-3.5">
            <BentoCard accentTint={isAndroid && overlayRunning}>
              <View className="flex-row items-center justify-between gap-3">
                <View className="flex-row items-center gap-3.5 flex-1 min-w-0">
                  <View
                    style={{ backgroundColor: isAndroid && overlayRunning ? `${c.accent}28` : c.surfaceAlt }}
                    className="w-11 h-11 rounded-2xl items-center justify-center"
                  >
                    <Sparkles size={21} color={isAndroid && overlayRunning ? c.accent : c.textTertiary} />
                  </View>
                  <View className="flex-1 min-w-0">
                    <View className="flex-row items-center gap-2 flex-wrap">
                      <Text style={{ color: c.textPrimary }} className="font-bold text-base">
                        Ask Biblio Over Other Apps
                      </Text>
                      <StatusPill label={overlayStatusLabel} tone={overlayStatusTone} />
                    </View>
                    <Text style={{ color: c.textSecondary }} className="text-xs leading-relaxed mt-0.5">
                      {isAndroid
                        ? 'Float a Gemini-style sparkle orb over WhatsApp, Instagram & Gmail to read screens and draft floor-safe replies without switching apps.'
                        : 'Android only right now. Floating overlay and home widget controls are unavailable on iOS.'}
                    </Text>
                  </View>
                </View>
                <Switch
                  value={isAndroid ? overlayRunning : false}
                  disabled={!isAndroid}
                  onValueChange={handleToggleOverApps}
                  trackColor={{ false: c.border, true: c.accent }}
                  thumbColor={c.surface}
                />
              </View>
            </BentoCard>

            <View className="flex-row gap-3.5 items-stretch">
              <BentoNavTile
                flex={1.15}
                title="Overlay & Widget Studio"
                subtitle={
                  isAndroid
                    ? `Customize orb side, accent, reply training & widget (${widgetSummary?.lowStockCount ?? 0} low stock live).`
                    : 'Reply training rules (overlay & widget are Android only right now).'
                }
                icon={Sparkles}
                badge="Studio"
                onPress={() => openPanel('outside_app')}
              />
              {isAndroid ? (
                <BentoNavTile
                  flex={0.95}
                  title="Pin Desktop Widget"
                  subtitle="Place live store card on your phone home screen."
                  icon={LayoutGrid}
                  onPress={handlePinWidget}
                />
              ) : (
                <BentoNavTile
                  flex={0.95}
                  title="Status Engine"
                  subtitle="Automate WhatsApp Status product broadcasts."
                  icon={Sparkles}
                  onPress={() => openPanel('status')}
                />
              )}
            </View>
          </Animated.View>

          {/* ── 4. Notifications & Appearance ── */}
          <BentoSectionHeader title="Notifications & Appearance" icon={Bell} delay={105} />
          <Animated.View entering={FadeInDown.delay(115).springify()} className="gap-3.5">
            <View className="flex-row gap-3.5 items-stretch">
              <View className="flex-1 gap-3.5 justify-between">
                <BentoNavTile
                  flex={1}
                  title="Notification Prefs"
                  subtitle="Push pings, order alerts & quiet hours."
                  icon={Bell}
                  onPress={() => router.push('/notifications')}
                />
                <BentoNavTile
                  flex={1}
                  title="Alert History"
                  subtitle="Full push, WhatsApp & SMS delivery logs."
                  icon={History}
                  onPress={() => router.push('/notification-history')}
                />
              </View>

              <BentoToggleTile
                flex={0.95}
                title="Dark Mode"
                subtitle={colorScheme === 'dark' ? 'Dark OLED surface theme active for lower battery draw.' : 'Clean light paper theme active.'}
                icon={Sun}
                value={colorScheme === 'dark'}
                onValueChange={(enableDark) => {
                  const next = enableDark ? 'dark' : 'light';
                  setTheme(next);
                  setColorScheme(next);
                }}
              />
            </View>

            <View className="flex-row gap-3.5 items-stretch">
              <BentoToggleTile
                flex={1}
                title="SMS Escalation Alerts"
                subtitle="Send an offline SMS whenever an urgent order needs approval."
                icon={MessageSquare}
                value={smsEscalation}
                onValueChange={(next) => {
                  const prev = smsEscalation;
                  setSmsEscalation(next);
                  void persistSetting({ smsEscalation: next }, 'SMS alert setting saved', () => setSmsEscalation(prev));
                }}
              />
              <BentoToggleTile
                flex={1}
                title="Reduce Effects"
                subtitle="Use solid surfaces on floating bars for faster scrolling."
                icon={Layers}
                value={reduceEffects}
                onValueChange={setReduceEffects}
              />
            </View>
          </Animated.View>

          {/* ── 5. Billing, Tokens & Bank Settlement ── */}
          <BentoSectionHeader title="Billing, Tokens & Payouts" icon={Crown} delay={135} />
          <Animated.View entering={FadeInDown.delay(145).springify()} className="gap-3.5">
            <Pressable
              onPress={() => openPanel('plan')}
              style={{
                backgroundColor: c.accentSoft,
                borderColor: `${c.accent}55`,
                borderRadius: radius.lg,
              }}
              className="p-5 border flex-row items-center active:opacity-80"
            >
              <View style={{ backgroundColor: `${c.accent}24` }} className="w-11 h-11 rounded-2xl items-center justify-center mr-3.5">
                <Crown size={21} color={c.accent} />
              </View>
              <View className="flex-1 pr-3">
                <Text style={{ color: c.textPrimary }} className="font-bold text-base mb-0.5">
                  Plan & Allowances · {String(config?.subscription_tier || 'Starter').toUpperCase()}
                </Text>
                <Text style={{ color: c.textSecondary }} className="text-xs leading-relaxed">
                  View unlocked AI features, WhatsApp automation limits, and upgrade your Biblio plan.
                </Text>
              </View>
              <ChevronRight size={18} color={c.accent} />
            </Pressable>

            <View className="flex-row gap-3.5 items-stretch">
              <BentoNavTile
                flex={0.95}
                title="Tokens & Spend Caps"
                subtitle="AI assistant balance, daily spend caps & usage logs."
                icon={Coins}
                onPress={() => router.push('/tokens')}
              />
              <BentoNavTile
                flex={1.2}
                title="Bank & Payouts"
                subtitle={bankSubtitle}
                icon={ShieldCheck}
                badge={savedBankTail ? 'Saved' : 'Setup'}
                onPress={() => openPanel('ledger')}
              />
            </View>
          </Animated.View>

          {/* ── 6. Developer, Tunnel URL & Updates ── */}
          <BentoSectionHeader title="Developer, Server & Updates" icon={Key} delay={165} />
          <Animated.View entering={FadeInDown.delay(175).springify()} className="gap-3.5">
            <View className="flex-row gap-3.5 items-stretch">
              <BentoNavTile
                flex={1}
                title="API & LLM Keys"
                subtitle="Override Paystack, webhooks & custom AI provider keys."
                icon={Key}
                onPress={() => openPanel('developer')}
              />
              <BentoNavTile
                flex={1}
                title="Dispatch Carriers"
                subtitle="Configure Kwik, Gokada & MAX courier API keys."
                icon={Truck}
                onPress={() => openPanel('dispatch')}
              />
            </View>

            <BentoCard>
              <View className="flex-row items-center gap-3 mb-3">
                <View style={{ backgroundColor: c.accentSoft }} className="w-10 h-10 rounded-2xl items-center justify-center">
                  <Globe size={18} color={c.accent} />
                </View>
                <View className="flex-1">
                  <Text style={{ color: c.textPrimary }} className="font-bold text-base">
                    Backend Server URL
                  </Text>
                  <Text style={{ color: c.textSecondary }} className="text-xs">
                    Live tunnel or local Wi-Fi endpoint used by the app and floating overlay.
                  </Text>
                </View>
              </View>
              <View
                style={{ backgroundColor: c.wellBg, borderColor: c.border, borderRadius: radius.sm, height: 50 }}
                className="flex-row items-center border px-3.5 mb-3"
              >
                <TextInput
                  style={{ color: c.textPrimary }}
                  className="flex-1 font-semibold text-sm"
                  value={customServerUrl}
                  onChangeText={setCustomServerUrl}
                  placeholder="https://xxxx.trycloudflare.com"
                  placeholderTextColor={c.textTertiary}
                  keyboardType="url"
                  autoCapitalize="none"
                  autoCorrect={false}
                />
              </View>
              <View className="flex-row gap-2.5 mb-3">
                <Pressable
                  onPress={async () => {
                    const candidate = customServerUrl.trim();
                    const res = await testBackendHealth(candidate);
                    if (res.ok) {
                      const saved = await setCustomApiUrl(res.url);
                      await syncAndroidOverlayContext({ apiUrl: saved, merchantId, authToken: token }).catch(() => {});
                      showSavedToast(`Connected to ${saved}`);
                    } else {
                      alert.error('Server Unreachable', `${res.detail}. Previous server URL kept.`);
                    }
                  }}
                  style={{ backgroundColor: c.accent }}
                  className="flex-1 h-11 rounded-xl items-center justify-center active:opacity-85"
                >
                  <Text className="text-white text-xs font-bold">Test & Save URL</Text>
                </Pressable>
                <Pressable
                  onPress={async () => {
                    const reset = await setCustomApiUrl(null);
                    setCustomServerUrl(reset);
                    await syncAndroidOverlayContext({ apiUrl: reset, merchantId, authToken: token }).catch(() => {});
                    showSavedToast('Reset to default URL');
                  }}
                  style={{ backgroundColor: c.surfaceAlt }}
                  className="px-5 h-11 rounded-xl items-center justify-center active:opacity-85"
                >
                  <Text style={{ color: c.textPrimary }} className="text-xs font-bold">Reset</Text>
                </Pressable>
              </View>

              <Pressable
                onPress={async () => {
                  try {
                    const Updates = require('expo-updates');
                    if (!Updates?.isEnabled) {
                      alert.info('Updates Disabled', 'OTA updates only run inside installed APK builds.');
                      return;
                    }
                    const check = await Updates.checkForUpdateAsync();
                    if (!check?.isAvailable) {
                      alert.success('Up to Date', 'You already have the latest Biblio update installed.');
                      return;
                    }
                    showSavedToast('Downloading update...');
                    const fetched = await Updates.fetchUpdateAsync();
                    if (fetched?.isNew) {
                      await Updates.reloadAsync();
                    }
                  } catch (err: any) {
                    alert.error('Update Check Failed', err?.message || 'Could not check Expo updates.');
                  }
                }}
                style={{ backgroundColor: c.surfaceAlt, borderColor: c.border }}
                className="h-11 px-4 rounded-xl border flex-row items-center justify-center gap-2 active:opacity-80"
              >
                <RefreshCw size={15} color={c.accent} />
                <Text style={{ color: c.textPrimary }} className="text-xs font-bold">
                  Check for OTA App Update
                </Text>
              </Pressable>
            </BentoCard>
          </Animated.View>

          {/* ── 7. Support, Privacy & Data ── */}
          <BentoSectionHeader title="Support, Privacy & Data" icon={HelpCircle} delay={195} />
          <Animated.View entering={FadeInDown.delay(205).springify()} className="gap-3.5">
            <View className="flex-row gap-3.5 items-stretch">
              <BentoNavTile
                flex={1.1}
                title="Help & Support"
                subtitle="Setup guides, live system health & direct support tickets."
                icon={HelpCircle}
                onPress={() => router.push('/support')}
              />
              <BentoToggleTile
                flex={1}
                title="AI Research Consent"
                subtitle="Allow redacted commerce patterns to improve Nigerian language accuracy."
                icon={ShieldCheck}
                value={dataConsent}
                onValueChange={async (next) => {
                  const prev = dataConsent;
                  setDataConsent(next);
                  try {
                    await recordConsentMutation.mutateAsync({
                      consentType: 'ai_data_aggregation',
                      consentVersion: '2026-12-16',
                      granted: next,
                    });
                    showSavedToast(next ? 'Research consent saved' : 'Research opt-out saved');
                  } catch {
                    setDataConsent(prev);
                    alert.error('Consent Update Failed', 'Could not save your privacy choice.');
                  }
                }}
              />
            </View>

            <View className="flex-row gap-3.5 items-stretch">
              <BentoNavTile
                flex={1}
                title="Privacy Policy"
                subtitle="NDPA 2023 data rights, encryption & retention policy."
                icon={ShieldCheck}
                onPress={() => Linking.openURL(`${apiBase}/legal/privacy`)}
              />
              <BentoNavTile
                flex={1}
                title="Terms of Service"
                subtitle="Merchant agreement & WhatsApp Quick Connect terms."
                icon={FileText}
                onPress={() => Linking.openURL(`${apiBase}/legal/terms`)}
              />
            </View>

            <Pressable
              onPress={handleExportMyData}
              style={{
                backgroundColor: c.surface,
                borderColor: c.border,
                borderRadius: radius.lg,
              }}
              className="p-4 border flex-row items-center active:opacity-80"
            >
              <View style={{ backgroundColor: c.accentSoft }} className="w-10 h-10 rounded-2xl items-center justify-center mr-3">
                <Download size={18} color={c.accent} />
              </View>
              <View className="flex-1 pr-2">
                <Text style={{ color: c.textPrimary }} className="font-bold text-sm">
                  Export My Data
                </Text>
                <Text style={{ color: c.textSecondary }} className="text-xs">
                  Download a shareable JSON copy of your shop profile and account record.
                </Text>
              </View>
              <ChevronRight size={17} color={c.textTertiary} />
            </Pressable>
          </Animated.View>

          {/* ── 8. Standalone Sign Out Action ── */}
          <Animated.View entering={FadeInDown.delay(225).springify()} className="mt-7 mb-2">
            <Pressable
              onPress={handleSignOut}
              style={{
                backgroundColor: c.surface,
                borderColor: c.border,
                borderRadius: radius.pill,
              }}
              className="h-14 border flex-row items-center justify-center gap-2.5 active:opacity-80"
            >
              <LogOut size={18} color={c.textPrimary} />
              <Text style={{ color: c.textPrimary }} className="font-bold text-sm">
                Sign Out of This Device
              </Text>
            </Pressable>
          </Animated.View>

          {/* ── 9. Separated Danger Zone ── */}
          <BentoSectionHeader title="Danger Zone" icon={Trash2} delay={245} />
          <Animated.View entering={FadeInDown.delay(255).springify()}>
            <Pressable
              onPress={() => router.push('/delete-account')}
              style={{
                backgroundColor: c.dangerSoft,
                borderColor: `${c.danger}44`,
                borderRadius: radius.lg,
              }}
              className="p-4 border flex-row items-center active:opacity-80"
            >
              <View style={{ backgroundColor: `${c.danger}22` }} className="w-10 h-10 rounded-2xl items-center justify-center mr-3">
                <Trash2 size={18} color={c.danger} />
              </View>
              <View className="flex-1 pr-2">
                <Text style={{ color: c.danger }} className="font-bold text-sm">
                  Delete Account
                </Text>
                <Text style={{ color: c.textSecondary }} className="text-xs mt-0.5">
                  Permanently erase your shop, products, WhatsApp session, and order history.
                </Text>
              </View>
              <ChevronRight size={17} color={c.danger} />
            </Pressable>
          </Animated.View>
        </ScrollView>
      </KeyboardAvoidingView>
    </View>
  );
}
