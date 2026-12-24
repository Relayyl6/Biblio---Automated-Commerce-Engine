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
  setCustomApiUrl,
  testBackendHealth,
  useMerchantConfig,
  useUpdateMerchantConfig,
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
  getAndroidOverlayRunning,
  isNativeAndroidOverlayAvailable,
  pinAndroidHomeWidget,
  startAndroidFloatingOverlay,
  stopAndroidFloatingOverlay,
  syncAndroidOverlayContext,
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
      setOverAppsOverlayOn((prev) => prev || Boolean(config.floating_assistant_enabled));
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
      alert.error('Could Not Save Setting', e?.response?.data?.error || e?.message || 'Please check your connection and try again.');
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
          {/* ── 1. Bento Hero: Autopilot + Store Profile ── */}
          <BentoSectionHeader title="Account & Autonomy" icon={Bot} delay={15} />
          <Animated.View entering={FadeInDown.delay(25).springify()} className="gap-3">
            <View className="flex-row gap-3">
              <BentoCard flex={1.2} accentTint={!isAcePaused}>
                <View>
                  <View className="flex-row items-center justify-between mb-2.5">
                    <View
                      style={{ backgroundColor: isAcePaused ? `${c.review}24` : `${c.accent}24` }}
                      className="w-9 h-9 rounded-2xl items-center justify-center"
                    >
                      <Bot size={18} color={isAcePaused ? c.review : c.accent} />
                    </View>
                    <StatusPill label={isAcePaused ? 'Paused' : 'Active'} tone={isAcePaused ? 'review' : 'settled'} />
                  </View>
                  <Text style={{ color: c.textPrimary }} className="font-bold text-base mb-1" numberOfLines={1}>
                    Shop Autopilot
                  </Text>
                  <Text style={{ color: c.textSecondary }} className="text-xs leading-snug mb-3">
                    Auto-approves orders up to{' '}
                    <Text style={[{ color: c.textPrimary, fontWeight: '700' }, typography.tabularNums]}>
                      ₦{Number(maxAutoValue || 50000).toLocaleString()}
                    </Text>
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

              <BentoNavTile
                flex={0.95}
                title={config?.name || 'Store Profile'}
                subtitle="Owner, shop bio, location & language"
                icon={User}
                badge="Account"
                onPress={() => router.navigate('/(tabs)/profile' as any)}
              />
            </View>

            {/* ── Spend & Discount Limits Wide Bento Card ── */}
            <BentoCard>
              <View className="flex-row items-center justify-between mb-3">
                <View className="flex-row items-center gap-2 flex-1 pr-2">
                  <View style={{ backgroundColor: c.accentSoft }} className="w-8 h-8 rounded-xl items-center justify-center">
                    <Sliders size={16} color={c.accent} />
                  </View>
                  <View className="flex-1">
                    <Text style={{ color: c.textPrimary }} className="font-bold text-sm" numberOfLines={1}>
                      Order & Discount Guardrails
                    </Text>
                    <Text style={{ color: c.textSecondary }} className="text-[11px]" numberOfLines={1}>
                      Cap autonomous orders & buyer discounts
                    </Text>
                  </View>
                </View>
              </View>

              <View className="flex-row gap-2.5 mb-3">
                <View className="flex-1 min-w-0">
                  <Text style={{ color: c.textSecondary }} className="text-[11px] font-semibold mb-1" numberOfLines={1}>
                    Max Auto Order (₦)
                  </Text>
                  <View
                    style={{ backgroundColor: c.wellBg, borderColor: c.border, borderRadius: radius.sm, height: 44 }}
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
                    Max Loyalty Disc (%)
                  </Text>
                  <View
                    style={{ backgroundColor: c.wellBg, borderColor: c.border, borderRadius: radius.sm, height: 44 }}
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
                className="h-10 items-center justify-center active:opacity-85"
              >
                <Text className="text-white font-bold text-xs">Save Limits</Text>
              </Pressable>
            </BentoCard>

            {/* ── 2x2 Autonomy Toggle & Navigation Bento Tiles ── */}
            <View className="flex-row gap-3">
              <BentoToggleTile
                title="Auto-Dispatch Riders"
                subtitle="Book riders automatically after payment clears."
                icon={Truck}
                value={autoDispatch}
                onValueChange={(next) => {
                  const prev = autoDispatch;
                  setAutoDispatch(next);
                  void persistSetting({ autoDispatchRiders: next }, 'Rider setting saved', () => setAutoDispatch(prev));
                }}
              />
              <BentoToggleTile
                title="Restock Drafts"
                subtitle="Draft supplier reorders when SKU stock dips."
                icon={Package}
                value={autoRestock}
                onValueChange={(next) => {
                  const prev = autoRestock;
                  setAutoRestock(next);
                  void persistSetting({ autoRestock: next }, 'Restock setting saved', () => setAutoRestock(prev));
                }}
              />
            </View>

            <View className="flex-row gap-3">
              <BentoToggleTile
                title="Buyer Cooling Period"
                subtitle="Hold first-time buyer orders for brief review."
                icon={Clock}
                value={coolingPeriod}
                onValueChange={(next) => {
                  const prev = coolingPeriod;
                  setCoolingPeriod(next);
                  void persistSetting({ coolingPeriod: next }, 'Cooling period saved', () => setCoolingPeriod(prev));
                }}
              />
              <BentoNavTile
                title="Tone & Dialect"
                subtitle="Pidgin mix, formality & reply style."
                icon={MessageSquare}
                onPress={() => openPanel('tone')}
              />
            </View>

            <View className="flex-row gap-3">
              <BentoNavTile
                title="Voice Calling"
                subtitle="Call triggers & buyer voice approvals."
                icon={PhoneCall}
                onPress={() => openPanel('voice_calls')}
              />
              <BentoNavTile
                title="Guardrails & Approvals"
                subtitle="Review held orders and safety veto caps."
                icon={ShieldAlert}
                onPress={() => router.push('/veto')}
              />
            </View>
          </Animated.View>

          {/* ── 2. Outside-App Biblio & Desktop Widget Bento ── */}
          <BentoSectionHeader title="Outside-App & Desktop Widget" icon={Layers} delay={45} />
          <Animated.View entering={FadeInDown.delay(55).springify()} className="gap-3">
            <BentoCard accentTint={overAppsOverlayOn}>
              <View className="flex-row items-center justify-between gap-3">
                <View className="flex-row items-center gap-3 flex-1 min-w-0">
                  <View
                    style={{ backgroundColor: overAppsOverlayOn ? `${c.accent}28` : c.surfaceAlt }}
                    className="w-10 h-10 rounded-2xl items-center justify-center"
                  >
                    <Sparkles size={19} color={overAppsOverlayOn ? c.accent : c.textTertiary} />
                  </View>
                  <View className="flex-1 min-w-0">
                    <Text style={{ color: c.textPrimary }} className="font-bold text-sm" numberOfLines={1}>
                      Ask Biblio Over Other Apps
                    </Text>
                    <Text style={{ color: c.textSecondary }} className="text-xs leading-snug mt-0.5">
                      Float Gemini-style orb over WhatsApp, IG & Gmail to draft floor-safe replies.
                    </Text>
                  </View>
                </View>
                <Switch
                  value={overAppsOverlayOn}
                  onValueChange={handleToggleOverApps}
                  trackColor={{ false: c.border, true: c.accent }}
                  thumbColor={c.surface}
                />
              </View>
            </BentoCard>

            <View className="flex-row gap-3">
              <BentoNavTile
                title="Overlay & Widget Studio"
                subtitle="Theme, reply training, orb side & widget stats."
                icon={Sparkles}
                badge="Studio"
                onPress={() => openPanel('outside_app')}
              />
              {Platform.OS === 'android' ? (
                <BentoNavTile
                  title="Pin Desktop Widget"
                  subtitle="Drop Biblio Live card onto home screen."
                  icon={LayoutGrid}
                  onPress={async () => {
                    safeHaptics.impact();
                    const res = await pinAndroidHomeWidget();
                    if (res.requested) {
                      showSavedToast('Follow Android prompt to place widget');
                    } else {
                      alert.info(
                        'Place Widget on Desktop',
                        'Long-press your Home Screen → Widgets → choose "Biblio Live Summary" to place it on your desktop.',
                      );
                    }
                  }}
                />
              ) : (
                <BentoNavTile
                  title="Status Auto-Engine"
                  subtitle="Automated WhatsApp Status broadcasts."
                  icon={Sparkles}
                  onPress={() => openPanel('status')}
                />
              )}
            </View>
          </Animated.View>

          {/* ── 3. Appearance & Notifications Bento ── */}
          <BentoSectionHeader title="Appearance & Alerts" icon={Sun} delay={75} />
          <Animated.View entering={FadeInDown.delay(85).springify()} className="gap-3">
            <View className="flex-row gap-3">
              <BentoToggleTile
                title="Dark Mode"
                subtitle={colorScheme === 'dark' ? 'Battery-friendly dark UI active.' : 'Clean paper light theme.'}
                icon={Sun}
                value={colorScheme === 'dark'}
                onValueChange={(enableDark) => {
                  const next = enableDark ? 'dark' : 'light';
                  setTheme(next);
                  setColorScheme(next);
                }}
              />
              <BentoToggleTile
                title="Reduce Effects"
                subtitle="Use solid cards on overlays for faster scrolling."
                icon={Layers}
                value={reduceEffects}
                onValueChange={setReduceEffects}
              />
            </View>

            <View className="flex-row gap-3">
              <BentoNavTile
                title="Notification Prefs"
                subtitle="Push pings, order alerts & quiet hours."
                icon={Bell}
                onPress={() => router.push('/notifications')}
              />
              <BentoNavTile
                title="Alert History"
                subtitle="Push, WhatsApp & SMS delivery logs."
                icon={History}
                onPress={() => router.push('/notification-history')}
              />
            </View>

            <BentoCard>
              <View className="flex-row items-center justify-between gap-3">
                <View className="flex-row items-center gap-3 flex-1 min-w-0">
                  <View style={{ backgroundColor: c.accentSoft }} className="w-9 h-9 rounded-2xl items-center justify-center">
                    <MessageSquare size={17} color={c.accent} />
                  </View>
                  <View className="flex-1 min-w-0">
                    <Text style={{ color: c.textPrimary }} className="font-bold text-sm" numberOfLines={1}>
                      SMS Escalation Alerts
                    </Text>
                    <Text style={{ color: c.textSecondary }} className="text-xs leading-snug">
                      Send an offline SMS whenever an urgent order needs you.
                    </Text>
                  </View>
                </View>
                <Switch
                  value={smsEscalation}
                  onValueChange={(next) => {
                    const prev = smsEscalation;
                    setSmsEscalation(next);
                    void persistSetting({ smsEscalation: next }, 'SMS alert setting saved', () => setSmsEscalation(prev));
                  }}
                  trackColor={{ false: c.border, true: c.accent }}
                  thumbColor={c.surface}
                />
              </View>
            </BentoCard>
          </Animated.View>

          {/* ── 4. Billing & Payouts Bento ── */}
          <BentoSectionHeader title="Billing & Payouts" icon={Crown} delay={105} />
          <Animated.View entering={FadeInDown.delay(115).springify()} className="gap-3">
            <BentoNavTile
              title={`Plan & Allowances · ${String(config?.subscription_tier || 'Starter').toUpperCase()}`}
              subtitle="Manage your Biblio tier, WhatsApp automation quota, and unlocked AI workflows."
              icon={Crown}
              badge={String(config?.subscription_tier || 'Starter').toUpperCase()}
              onPress={() => openPanel('plan')}
            />
            <View className="flex-row gap-3">
              <BentoNavTile
                title="Tokens & Spend"
                subtitle="AI token balance & monthly limits."
                icon={Coins}
                onPress={() => router.push('/tokens')}
              />
              <BentoNavTile
                title="Bank & Payouts"
                subtitle="Settlement bank account for payouts."
                icon={ShieldCheck}
                onPress={() => openPanel('ledger')}
              />
            </View>
          </Animated.View>

          {/* ── 5. Developer, Tunnel URL & OTA Bento ── */}
          <BentoSectionHeader title="Developer & Sync" icon={Key} delay={135} />
          <Animated.View entering={FadeInDown.delay(145).springify()} className="gap-3">
            <View className="flex-row gap-3">
              <BentoNavTile
                title="API & LLM Keys"
                subtitle="Paystack, custom AI & webhook secrets."
                icon={Key}
                onPress={() => openPanel('developer')}
              />
              <BentoNavTile
                title="Dispatch Carriers"
                subtitle="Kwik, Gokada & MAX delivery keys."
                icon={Truck}
                onPress={() => openPanel('dispatch')}
              />
            </View>

            <BentoCard>
              <View className="mb-2.5">
                <Text style={{ color: c.textPrimary }} className="font-bold text-sm mb-0.5">
                  Backend Server URL
                </Text>
                <Text style={{ color: c.textSecondary }} className="text-xs">
                  Override live API URL for tunnel or LAN testing.
                </Text>
              </View>
              <View
                style={{ backgroundColor: c.wellBg, borderColor: c.border, borderRadius: radius.sm, height: 48 }}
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
              <View className="flex-row gap-2 mb-3">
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

          {/* ── 6. Support, Privacy & Account Bento ── */}
          <BentoSectionHeader title="Support, Privacy & Session" icon={HelpCircle} delay={165} />
          <Animated.View entering={FadeInDown.delay(175).springify()} className="gap-3">
            <View className="flex-row gap-3">
              <BentoNavTile
                title="Help & Support"
                subtitle="Guides, system health & support."
                icon={HelpCircle}
                onPress={() => router.push('/support')}
              />
              <BentoToggleTile
                title="AI Research Data"
                subtitle="Share redacted commerce insights."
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

            <View className="flex-row gap-3">
              <BentoNavTile
                title="Privacy Policy"
                subtitle="NDPA 2023 data rights."
                icon={ShieldCheck}
                onPress={() => Linking.openURL(`${apiBase}/legal/privacy`)}
              />
              <BentoNavTile
                title="Terms of Service"
                subtitle="Merchant platform agreement."
                icon={FileText}
                onPress={() => Linking.openURL(`${apiBase}/legal/terms`)}
              />
            </View>

            <View className="flex-row gap-3">
              <BentoNavTile
                title="Export My Data"
                subtitle="Share shop profile JSON copy."
                icon={Download}
                onPress={handleExportMyData}
              />
              <BentoNavTile
                title="Sign Out"
                subtitle="Disconnect this phone session."
                icon={LogOut}
                onPress={handleSignOut}
              />
            </View>

            <BentoNavTile
              title="Delete Account"
              subtitle="Permanently erase your shop, products, WhatsApp session, and history."
              icon={Trash2}
              dangerTint
              onPress={() => router.push('/delete-account')}
            />
          </Animated.View>
        </ScrollView>
      </KeyboardAvoidingView>
    </View>
  );
}
