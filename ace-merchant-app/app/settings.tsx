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
} from 'lucide-react-native';
import { useThemeStore } from '../src/store/themeStore';
import { colors, radius, typography } from '../theme';
import { useAuthStore } from '../src/store/authStore';
import { useAlert } from '../src/store/alertStore';
import {
  API_URL,
  getActiveApiUrl,
  hydrateCustomApiUrl,
  parseOutsideAppConfig,
  setCustomApiUrl,
  testBackendHealth,
  useMerchantConfig,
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
  BentoCompactRow,
  BentoMiniSquare,
} from '../src/components/SettingsRows';
import { StatusPill } from '../src/components/StatusPill';
import { safeHaptics, sanitizeDisplayPhone } from '../src/utils/sanitizers';
import {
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
  | 'outside_app';

/**
 * Reorganized Settings (Part 2):
 * Exact hierarchy: Account · Notifications (history nested inside) · Appearance (Dark + Reduce effects) ·
 * Billing & Plan · Connections · Developer · Support · Sign Out (ONCE) · Danger Zone.
 * Every toggle & boundary saves to the backend with instant error recovery.
 */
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
  const [fraudInsurance, setFraudInsurance] = useState(false);
  const [coolingPeriod, setCoolingPeriod] = useState(false);
  const [dataConsent, setDataConsent] = useState(false);
  const [maxAutoValue, setMaxAutoValue] = useState('50000');
  const [maxDiscount, setMaxDiscount] = useState('8');
  const [customServerUrl, setCustomServerUrl] = useState(() => getActiveApiUrl());
  const [overAppsOverlayOn, setOverAppsOverlayOn] = useState(false);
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
    if (Platform.OS === 'android' && isNativeAndroidOverlayAvailable()) {
      getAndroidOverlayRunning()
        .then((running) => setOverAppsOverlayOn(running))
        .catch(() => {});
    }
  }, []);

  useEffect(() => {
    if (!awaitingOverlayPerm || Platform.OS !== 'android') return;
    const sub = AppState.addEventListener('change', async (nextState) => {
      if (nextState === 'active') {
        const res = await startAndroidFloatingOverlay(0, config?.name || 'Biblio', {
          apiUrl: API_URL,
          merchantId,
          authToken: token,
        }).catch(() => ({
          started: false,
          needsPermission: true,
        }));
        if (res.started) {
          setOverAppsOverlayOn(true);
          setAwaitingOverlayPerm(false);
          void persistSetting({ floatingAssistantEnabled: true }, 'Overlay active over other apps');
        }
      }
    });
    return () => sub.remove();
  }, [awaitingOverlayPerm, config?.name, merchantId, token]);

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
    if (config.fraud_insurance !== undefined) {
      setFraudInsurance(Boolean(config.fraud_insurance));
    }
    if (config.floating_assistant_enabled !== undefined) {
      if (Platform.OS === 'android' && isNativeAndroidOverlayAvailable()) {
        getAndroidOverlayRunning()
          .then((running) => setOverAppsOverlayOn(running || Boolean(config.floating_assistant_enabled)))
          .catch(() => setOverAppsOverlayOn(Boolean(config.floating_assistant_enabled)));
      } else {
        setOverAppsOverlayOn(Boolean(config.floating_assistant_enabled));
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
    const valNgn = Math.max(1000, Number(maxAutoValue) || 50000);
    const valPct = Math.max(0, Math.min(40, Number(maxDiscount) || 8));
    await persistSetting(
      {
        maxAutoOrderValueNgn: valNgn,
        maxDiscountPercentage: valPct,
      },
      'Autonomy limits saved',
    );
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
      await Share.share({ message: exportPayload, title: 'Biblo Account Export' });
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

  const apiBase = getActiveApiUrl() || process.env.EXPO_PUBLIC_API_URL || 'http://127.0.0.1:3004';

  const handleToggleOverApps = async (next: boolean) => {
    safeHaptics.impact();
    const activeUrl = await hydrateCustomApiUrl().catch(() => getActiveApiUrl());
    if (Platform.OS === 'android' && isNativeAndroidOverlayAvailable()) {
      if (!next) {
        await stopAndroidFloatingOverlay().catch(() => {});
        setOverAppsOverlayOn(false);
        setAwaitingOverlayPerm(false);
        void persistSetting({ floatingAssistantEnabled: false }, 'Outside-app overlay turned off');
        return;
      }
      const res = await startAndroidFloatingOverlay(0, config?.name || 'Biblio', {
        apiUrl: activeUrl,
        merchantId,
        authToken: token,
      }).catch(() => ({
        started: false,
        needsPermission: false,
      }));
      if (res.needsPermission) {
        setAwaitingOverlayPerm(true);
        alert.info(
          'Allow Display Over Other Apps',
          'Turn on "Allow display over other apps" for Biblio on the Android Settings page that just opened, then come back here.',
        );
        return;
      } else if (res.started) {
        setOverAppsOverlayOn(true);
        void persistSetting({ floatingAssistantEnabled: true }, 'Overlay active over other apps');
        return;
      }
    }
    const prev = overAppsOverlayOn;
    setOverAppsOverlayOn(next);
    void persistSetting(
      { floatingAssistantEnabled: next },
      next ? 'Outside-app overlay enabled' : 'Outside-app overlay disabled',
      () => setOverAppsOverlayOn(prev),
    );
  };

  const savedBankAcc = String(
    config?.bank_details?.accountNumber || config?.bank_account_number || '',
  ).trim();
  const savedBankTail = savedBankAcc.length >= 4 ? `•••${savedBankAcc.slice(-4)}` : '';
  const bankSubtitle = savedBankTail
    ? `${config?.bank_details?.provider === 'providus' ? 'Providus' : 'Paystack'} · ${savedBankTail}`
    : 'Connect settlement account';

  return (
    <View style={{ backgroundColor: c.bg }} className="flex-1">
      <ScreenHeader
        title="Settings"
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
          className="flex-1 px-4 pt-2"
          contentContainerStyle={{ paddingBottom: 110 }}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          {/* ── 1. Asymmetric Hero Bento: Tall Autopilot Card + 2 Stacked Rectangles ── */}
          <BentoSectionHeader title="Account & Autonomy" icon={Bot} delay={15} />
          <Animated.View entering={FadeInDown.delay(25).springify()} className="gap-2.5">
            <View className="flex-row gap-2.5 items-stretch">
              {/* Tall Vertical Bento Hero */}
              <BentoCard flex={1.08} accentTint={!isAcePaused}>
                <View>
                  <View className="flex-row items-center justify-between mb-3">
                    <View
                      style={{ backgroundColor: isAcePaused ? `${c.review}24` : `${c.accent}24` }}
                      className="w-10 h-10 rounded-2xl items-center justify-center"
                    >
                      <Bot size={20} color={isAcePaused ? c.review : c.accent} />
                    </View>
                    <StatusPill label={isAcePaused ? 'Paused' : 'Live'} tone={isAcePaused ? 'review' : 'settled'} />
                  </View>
                  <Text style={{ color: c.textPrimary }} className="font-bold text-base mb-1" numberOfLines={1}>
                    Autopilot
                  </Text>
                  <Text style={[{ color: c.textPrimary }, typography.tabularNums]} className="text-xl font-extrabold mb-0.5">
                    ₦{Number(maxAutoValue || 50000).toLocaleString()}
                  </Text>
                  <Text style={{ color: c.textSecondary }} className="text-[11px] leading-snug mb-3">
                    Auto-approves up to limit
                  </Text>
                </View>
                <Pressable
                  onPress={togglePauseAce}
                  disabled={updateConfigMutation.isPending}
                  style={{
                    backgroundColor: isAcePaused ? c.settled : c.review,
                    borderRadius: radius.pill,
                  }}
                  className="h-9 items-center justify-center flex-row px-3 active:opacity-85"
                >
                  {isAcePaused ? (
                    <>
                      <PlayCircle size={14} color="#FFFFFF" style={{ marginRight: 5 }} />
                      <Text className="text-white font-bold text-xs">Resume</Text>
                    </>
                  ) : (
                    <>
                      <PauseCircle size={14} color="#FFFFFF" style={{ marginRight: 5 }} />
                      <Text className="text-white font-bold text-xs">Pause</Text>
                    </>
                  )}
                </Pressable>
              </BentoCard>

              {/* Right Column: 2 Stacked Horizontal Rectangles */}
              <View className="flex-1 gap-2.5 justify-between">
                <BentoCompactRow
                  flex={1}
                  title={config?.name || 'Store Profile'}
                  subtitle="Owner, location & bio"
                  icon={User}
                  onPress={() => router.navigate('/(tabs)/profile' as any)}
                />
                <BentoCompactRow
                  flex={1}
                  title="Dark Mode"
                  subtitle={colorScheme === 'dark' ? 'Dark active' : 'Light active'}
                  icon={Sun}
                  toggleValue={colorScheme === 'dark'}
                  onToggleChange={(enableDark) => {
                    const next = enableDark ? 'dark' : 'light';
                    setTheme(next);
                    setColorScheme(next);
                  }}
                />
              </View>
            </View>

            {/* ── Full-Width Horizontal Rectangle: Spend & Discount Guardrails ── */}
            <BentoCard>
              <View className="flex-row items-center gap-2 mb-3">
                <View style={{ backgroundColor: c.accentSoft }} className="w-8 h-8 rounded-xl items-center justify-center">
                  <Sliders size={16} color={c.accent} />
                </View>
                <View className="flex-1">
                  <Text style={{ color: c.textPrimary }} className="font-bold text-sm" numberOfLines={1}>
                    Order & Discount Guardrails
                  </Text>
                  <Text style={{ color: c.textSecondary }} className="text-[11px]" numberOfLines={1}>
                    Cap autonomous orders and buyer discounts
                  </Text>
                </View>
              </View>

              <View className="flex-row gap-2.5 mb-2.5">
                <View className="flex-1 min-w-0">
                  <Text style={{ color: c.textSecondary }} className="text-[11px] font-semibold mb-1" numberOfLines={1}>
                    Max Order (₦)
                  </Text>
                  <View
                    style={{ backgroundColor: c.wellBg, borderColor: c.border, borderRadius: radius.sm, height: 42 }}
                    className="flex-row items-center border px-3"
                  >
                    <Text style={{ color: c.textTertiary }} className="mr-1.5 font-bold text-sm">₦</Text>
                    <TextInput
                      style={{ color: c.textPrimary, ...typography.tabularNums }}
                      className="flex-1 font-bold text-sm"
                      value={maxAutoValue}
                      onChangeText={setMaxAutoValue}
                      placeholder="50000"
                      placeholderTextColor={c.textTertiary}
                      keyboardType="numeric"
                    />
                  </View>
                </View>

                <View className="flex-1 min-w-0">
                  <Text style={{ color: c.textSecondary }} className="text-[11px] font-semibold mb-1" numberOfLines={1}>
                    Max Disc (%)
                  </Text>
                  <View
                    style={{ backgroundColor: c.wellBg, borderColor: c.border, borderRadius: radius.sm, height: 42 }}
                    className="flex-row items-center border px-3"
                  >
                    <Text style={{ color: c.textTertiary }} className="mr-1.5 font-bold text-sm">%</Text>
                    <TextInput
                      style={{ color: c.textPrimary, ...typography.tabularNums }}
                      className="flex-1 font-bold text-sm"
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
                className="h-9 items-center justify-center active:opacity-85"
              >
                <Text className="text-white font-bold text-xs">Save Limits</Text>
              </Pressable>
            </BentoCard>

            {/* ── Asymmetric 3-Piece: Left Square Rider Card + Right 2 Stacked Toggles ── */}
            <View className="flex-row gap-2.5 items-stretch">
              <BentoToggleTile
                flex={1}
                title="Auto-Dispatch Riders"
                subtitle="Book couriers automatically once paid."
                icon={Truck}
                value={autoDispatch}
                onValueChange={(next) => {
                  const prev = autoDispatch;
                  setAutoDispatch(next);
                  void persistSetting({ autoDispatchRiders: next }, 'Rider setting saved', () => setAutoDispatch(prev));
                }}
              />
              <View className="flex-1.15 gap-2.5 justify-between" style={{ flex: 1.15 }}>
                <BentoCompactRow
                  flex={1}
                  title="Restock Drafts"
                  subtitle="Auto-draft on low stock"
                  icon={Package}
                  toggleValue={autoRestock}
                  onToggleChange={(next) => {
                    const prev = autoRestock;
                    setAutoRestock(next);
                    void persistSetting({ autoRestock: next }, 'Restock setting saved', () => setAutoRestock(prev));
                  }}
                />
                <BentoCompactRow
                  flex={1}
                  title="Cooling Period"
                  subtitle="Hold first-time buyers"
                  icon={Clock}
                  toggleValue={coolingPeriod}
                  onToggleChange={(next) => {
                    const prev = coolingPeriod;
                    setCoolingPeriod(next);
                    void persistSetting({ coolingPeriod: next }, 'Cooling period saved', () => setCoolingPeriod(prev));
                  }}
                />
              </View>
            </View>

            {/* ── 3-Up Mini Square Strip ── */}
            <View className="flex-row gap-2.5">
              <BentoMiniSquare
                title="Tone"
                subtitle="Pidgin & voice"
                icon={MessageSquare}
                onPress={() => openPanel('tone')}
              />
              <BentoMiniSquare
                title="Voice Calls"
                subtitle="Auto calling"
                icon={PhoneCall}
                onPress={() => openPanel('voice_calls')}
              />
              <BentoMiniSquare
                title="Guardrails"
                subtitle="Veto & holds"
                icon={ShieldAlert}
                onPress={() => router.push('/veto')}
              />
            </View>
          </Animated.View>

          {/* ── 2. Outside-App & Widget Bento: Tall Card Left + 2 Stacked Rectangles Right ── */}
          <BentoSectionHeader title="Outside-App & Desktop Widget" icon={Layers} delay={45} />
          <Animated.View entering={FadeInDown.delay(55).springify()} className="flex-row gap-2.5 items-stretch">
            <BentoToggleTile
              flex={1.08}
              title="Floating Orb"
              subtitle="Float Ask Biblio over WhatsApp, IG & Gmail."
              icon={Sparkles}
              value={overAppsOverlayOn}
              onValueChange={handleToggleOverApps}
            />
            <View className="flex-1.15 gap-2.5 justify-between" style={{ flex: 1.15 }}>
              <BentoCompactRow
                flex={1}
                title="Overlay Studio"
                subtitle="Theme, replies & widget"
                icon={Sparkles}
                onPress={() => openPanel('outside_app')}
              />
              {Platform.OS === 'android' ? (
                <BentoCompactRow
                  flex={1}
                  title="Pin Widget"
                  subtitle="Place on home screen"
                  icon={LayoutGrid}
                  onPress={async () => {
                    safeHaptics.impact();
                    const outsideCfg = parseOutsideAppConfig(config?.settings_preferences);
                    await syncOutsideAppAppearance({
                      ...outsideCfg,
                      overlayEnabled: overAppsOverlayOn,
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
                    alert.showConfirm({
                      title: res.requested ? 'Widget Prompt Sent' : 'Add Widget Manually',
                      message: res.requested
                        ? 'If no popup appeared (common on Xiaomi/Redmi/HyperOS), tap "App Permissions" → Other permissions → enable "Home screen shortcuts", or long-press your Home Screen → Widgets → "Biblio Live Summary".'
                        : 'Long-press an empty space on your phone Home Screen → tap Widgets → find "Biblio Live Summary" and drag it onto your desktop.',
                      confirmLabel: 'App Permissions',
                      onConfirm: () => {
                        Linking.openSettings().catch(() => {});
                      },
                    });
                  }}
                />
              ) : (
                <BentoCompactRow
                  flex={1}
                  title="Status Engine"
                  subtitle="WhatsApp broadcasts"
                  icon={Sparkles}
                  onPress={() => openPanel('status')}
                />
              )}
            </View>
          </Animated.View>

          {/* ── 3. Alerts & Effects Bento: Asymmetric Stacked + Tall Square ── */}
          <BentoSectionHeader title="Alerts & Effects" icon={Bell} delay={75} />
          <Animated.View entering={FadeInDown.delay(85).springify()} className="gap-2.5">
            <View className="flex-row gap-2.5 items-stretch">
              <View className="flex-1.15 gap-2.5 justify-between" style={{ flex: 1.15 }}>
                <BentoCompactRow
                  flex={1}
                  title="Notification Prefs"
                  subtitle="Push & quiet hours"
                  icon={Bell}
                  onPress={() => router.push('/notifications')}
                />
                <BentoCompactRow
                  flex={1}
                  title="Alert History"
                  subtitle="Full delivery logs"
                  icon={History}
                  onPress={() => router.push('/notification-history')}
                />
              </View>
              <BentoToggleTile
                flex={0.95}
                title="Reduce Effects"
                subtitle="Solid surfaces for smoother scrolling."
                icon={Layers}
                value={reduceEffects}
                onValueChange={setReduceEffects}
              />
            </View>
            <BentoCompactRow
              title="SMS Escalation Alerts"
              subtitle="Send an offline SMS when an urgent order needs you."
              icon={MessageSquare}
              toggleValue={smsEscalation}
              onToggleChange={(next) => {
                const prev = smsEscalation;
                setSmsEscalation(next);
                void persistSetting({ smsEscalation: next }, 'SMS alert setting saved', () => setSmsEscalation(prev));
              }}
            />
          </Animated.View>

          {/* ── 4. Billing & Payouts Bento: Wide Banner + Asymmetric Split ── */}
          <BentoSectionHeader title="Billing & Payouts" icon={Crown} delay={105} />
          <Animated.View entering={FadeInDown.delay(115).springify()} className="gap-2.5">
            <BentoCompactRow
              accentTint
              title={`Plan & Allowances · ${String(config?.subscription_tier || 'Starter').toUpperCase()}`}
              subtitle="Manage subscription tier, quotas & unlocked features"
              icon={Crown}
              onPress={() => openPanel('plan')}
            />
            <View className="flex-row gap-2.5 items-stretch">
              <BentoNavTile
                flex={0.92}
                title="Tokens"
                subtitle="AI balance & caps"
                icon={Coins}
                onPress={() => router.push('/tokens')}
              />
              <BentoNavTile
                flex={1.25}
                title="Bank & Payouts"
                subtitle={bankSubtitle}
                icon={ShieldCheck}
                badge={savedBankTail ? 'Saved' : undefined}
                onPress={() => openPanel('ledger')}
              />
            </View>
          </Animated.View>

          {/* ── 5. Developer & Sync Bento: 2 Compact Rectangles + Full-Width Server Card ── */}
          <BentoSectionHeader title="Developer & Sync" icon={Key} delay={135} />
          <Animated.View entering={FadeInDown.delay(145).springify()} className="gap-2.5">
            <View className="flex-row gap-2.5">
              <BentoCompactRow
                flex={1}
                title="API Keys"
                subtitle="Paystack & LLM"
                icon={Key}
                onPress={() => openPanel('developer')}
              />
              <BentoCompactRow
                flex={1}
                title="Carriers"
                subtitle="Kwik & Gokada"
                icon={Truck}
                onPress={() => openPanel('dispatch')}
              />
            </View>

            <BentoCard>
              <View className="mb-2">
                <Text style={{ color: c.textPrimary }} className="font-bold text-sm">
                  Backend Server URL
                </Text>
                <Text style={{ color: c.textSecondary }} className="text-[11px]">
                  Tunnel or local LAN API endpoint
                </Text>
              </View>
              <View
                style={{ backgroundColor: c.wellBg, borderColor: c.border, borderRadius: radius.sm, height: 46 }}
                className="flex-row items-center border px-3.5 mb-2.5"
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
              <View className="flex-row gap-2 mb-2.5">
                <Pressable
                  onPress={async () => {
                    const saved = await setCustomApiUrl(customServerUrl);
                    await syncAndroidOverlayContext({ apiUrl: saved, merchantId, authToken: token }).catch(() => {});
                    const res = await testBackendHealth(saved);
                    if (res.ok) showSavedToast(`Connected to ${saved}`);
                    else alert.error('Server Unreachable', res.detail);
                  }}
                  style={{ backgroundColor: c.accent }}
                  className="flex-1 py-2.5 rounded-xl items-center active:opacity-85"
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
                  className="px-4 py-2.5 rounded-xl items-center active:opacity-85"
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
                className="py-2.5 px-3 rounded-xl border flex-row items-center justify-center gap-2 active:opacity-80"
              >
                <RefreshCw size={14} color={c.accent} />
                <Text style={{ color: c.textPrimary }} className="text-xs font-bold">
                  Check for OTA App Update
                </Text>
              </Pressable>
            </BentoCard>
          </Animated.View>

          {/* ── 6. Support & Privacy Bento ── */}
          <BentoSectionHeader title="Support & Privacy" icon={HelpCircle} delay={165} />
          <Animated.View entering={FadeInDown.delay(175).springify()} className="gap-2.5">
            <View className="flex-row gap-2.5 items-stretch">
              <BentoNavTile
                flex={1.1}
                title="Help & Support"
                subtitle="Guides, system status & support tickets."
                icon={HelpCircle}
                onPress={() => router.push('/support')}
              />
              <BentoToggleTile
                flex={0.95}
                title="AI Research"
                subtitle="Share redacted patterns."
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

            <View className="flex-row gap-2.5">
              <BentoCompactRow
                flex={1}
                title="Privacy Policy"
                subtitle="NDPA 2023"
                icon={ShieldCheck}
                onPress={() => Linking.openURL(`${apiBase}/legal/privacy`)}
              />
              <BentoCompactRow
                flex={1}
                title="Terms"
                subtitle="Agreement"
                icon={FileText}
                onPress={() => Linking.openURL(`${apiBase}/legal/terms`)}
              />
            </View>

            <BentoCompactRow
              title="Export My Data"
              subtitle="Download a JSON copy of your shop profile and account record"
              icon={Download}
              onPress={handleExportMyData}
            />
          </Animated.View>

          {/* ── 7. Standalone Sign Out (Own Dedicated Full-Width Action) ── */}
          <Animated.View entering={FadeInDown.delay(205).springify()} className="mt-6">
            <Pressable
              onPress={handleSignOut}
              style={{
                backgroundColor: c.surface,
                borderColor: c.border,
                borderRadius: radius.pill,
              }}
              className="h-12 border flex-row items-center justify-center gap-2 active:opacity-80"
            >
              <LogOut size={17} color={c.textPrimary} />
              <Text style={{ color: c.textPrimary }} className="font-bold text-sm">
                Sign Out
              </Text>
            </Pressable>
          </Animated.View>

          {/* ── 8. Separated Danger Zone ── */}
          <BentoSectionHeader title="Danger Zone" icon={Trash2} delay={225} />
          <Animated.View entering={FadeInDown.delay(235).springify()}>
            <Pressable
              onPress={() => router.push('/delete-account')}
              style={{
                backgroundColor: c.dangerSoft,
                borderColor: `${c.danger}44`,
                borderRadius: radius.md,
              }}
              className="px-4 py-3.5 border flex-row items-center active:opacity-80"
            >
              <View style={{ backgroundColor: `${c.danger}20` }} className="w-9 h-9 rounded-xl items-center justify-center mr-3">
                <Trash2 size={17} color={c.danger} />
              </View>
              <View className="flex-1">
                <Text style={{ color: c.danger }} className="font-bold text-sm">
                  Delete Account
                </Text>
                <Text style={{ color: c.textSecondary }} className="text-[11px]">
                  Permanently erase your shop, products & history
                </Text>
              </View>
            </Pressable>
          </Animated.View>
        </ScrollView>
      </KeyboardAvoidingView>
    </View>
  );
}
