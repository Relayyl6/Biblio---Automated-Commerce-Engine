import React, { useState, useEffect } from 'react';
import { View, Text, ScrollView, Linking, Pressable, Share, Platform, AppState } from 'react-native';
import { useRouter } from 'expo-router';
import { useColorScheme } from 'nativewind';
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
} from 'lucide-react-native';
import { useThemeStore } from '../src/store/themeStore';
import { colors, radius, typography } from '../theme';
import { useAuthStore } from '../src/store/authStore';
import { useAlert } from '../src/store/alertStore';
import {
  API_URL,
  setCustomApiUrl,
  testBackendHealth,
  useMerchantConfig,
  useUpdateMerchantConfig,
  useRecordConsent,
} from '../src/api/client';
import { ScreenHeader } from '../src/components/ScreenHeader';
import { Section, ToggleRow, InputRow, NavigationRow } from '../src/components/SettingsRows';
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
  const [customServerUrl, setCustomServerUrl] = useState(API_URL);
  const [overAppsOverlayOn, setOverAppsOverlayOn] = useState(false);
  const [awaitingOverlayPerm, setAwaitingOverlayPerm] = useState(false);
  const [savingNotice, setSavingNotice] = useState<string | null>(null);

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

  const apiBase = process.env.EXPO_PUBLIC_API_URL || 'http://127.0.0.1:3004';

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

      <ScrollView className="flex-1 pt-3" contentContainerStyle={{ paddingBottom: 110 }}>
        {/* ── 1. Account & Autonomy ── */}
        <Section title="Account & Autonomy" icon={User} delay={20}>
          <NavigationRow
            title="Profile & Business Details"
            subtitle={config?.name ? `${config.name} · Photo, location & language` : 'Edit your name, photo & shop profile'}
            icon={User}
            onPress={() => router.navigate('/(tabs)/profile' as any)}
          />
          <View className="py-3.5 border-b" style={{ borderBottomColor: c.border }}>
            <View className="flex-row items-center justify-between mb-2">
              <Text style={{ color: c.textPrimary }} className="font-semibold text-base">
                Shop Autopilot
              </Text>
              <StatusPill label={isAcePaused ? 'Paused' : 'Active'} tone={isAcePaused ? 'review' : 'settled'} />
            </View>
            <Text style={{ color: c.textSecondary }} className="text-[13px] leading-relaxed mb-3">
              Replies on WhatsApp, creates bank payment accounts, and holds orders above{' '}
              <Text style={[{ color: c.textPrimary, fontWeight: '700' }, typography.tabularNums]}>
                ₦{Number(maxAutoValue || 50000).toLocaleString()}
              </Text>{' '}
              for your review.
            </Text>
            <Pressable
              onPress={togglePauseAce}
              disabled={updateConfigMutation.isPending}
              style={{
                backgroundColor: isAcePaused ? c.settled : c.review,
                borderRadius: radius.pill,
              }}
              className="h-11 items-center justify-center flex-row active:opacity-85"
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
          </View>
          <InputRow
            title="Max Auto-Approved Order"
            subtitle="Orders above this amount wait for your Inbox approval."
            prefix="₦"
            value={maxAutoValue}
            onChangeText={setMaxAutoValue}
            placeholder="50000"
          />
          <InputRow
            title="Max Auto-Loyalty Discount"
            subtitle="Highest discount allowed for repeat buyers (0–40%)."
            prefix="%"
            value={maxDiscount}
            onChangeText={setMaxDiscount}
            placeholder="8"
          />
          <View className="py-3 border-b" style={{ borderBottomColor: c.border }}>
            <Pressable
              onPress={saveNumericBoundaries}
              disabled={updateConfigMutation.isPending}
              style={{ backgroundColor: c.accent, borderRadius: radius.pill }}
              className="h-11 items-center justify-center active:opacity-85"
            >
              <Text className="text-white font-bold text-xs">Save Limits</Text>
            </Pressable>
          </View>
          <ToggleRow
            title="Auto-Dispatch Riders"
            subtitle="Automatically book Kwik or Sendbox riders once payment clears."
            value={autoDispatch}
            onValueChange={(next) => {
              const prev = autoDispatch;
              setAutoDispatch(next);
              void persistSetting({ autoDispatchRiders: next }, 'Rider setting saved', () => setAutoDispatch(prev));
            }}
          />
          <ToggleRow
            title="Low-Stock Restock Drafts"
            subtitle="Prepare supplier restock drafts when stock runs low."
            value={autoRestock}
            onValueChange={(next) => {
              const prev = autoRestock;
              setAutoRestock(next);
              void persistSetting({ autoRestock: next }, 'Restock setting saved', () => setAutoRestock(prev));
            }}
          />
          <ToggleRow
            title="New Buyer Cooling Period"
            subtitle="Hold first-time buyer orders for review before dispatch."
            value={coolingPeriod}
            onValueChange={(next) => {
              const prev = coolingPeriod;
              setCoolingPeriod(next);
              void persistSetting({ coolingPeriod: next }, 'Cooling period saved', () => setCoolingPeriod(prev));
            }}
          />
          <NavigationRow
            title="Tone & Dialect Calibration"
            subtitle="Adjust how formal or Pidgin-friendly Biblo sounds."
            icon={MessageSquare}
            onPress={() => openPanel('tone')}
          />
          <NavigationRow
            title="Autonomous Voice Calling"
            subtitle="Call triggers and approval thresholds."
            icon={PhoneCall}
            onPress={() => openPanel('voice_calls')}
          />
          <NavigationRow
            title="Approvals & Guardrails"
            subtitle="Review held orders and safety limits."
            icon={ShieldAlert}
            onPress={() => router.push('/veto')}
            isLast
          />
        </Section>

        {/* ── 2. Outside-App Biblio & Desktop Widget (Dedicated Gemini-Style Section) ── */}
        <Section title="Outside-App & Desktop Widget" icon={Layers} delay={35}>
          <ToggleRow
            title="Outside-App Floating Orb"
            subtitle="Float Ask Biblio over WhatsApp, Instagram & Gmail to read screens and draft floor-safe replies."
            value={overAppsOverlayOn}
            onValueChange={async (next) => {
              safeHaptics.impact();
              if (Platform.OS === 'android' && isNativeAndroidOverlayAvailable()) {
                if (!next) {
                  await stopAndroidFloatingOverlay().catch(() => {});
                  setOverAppsOverlayOn(false);
                  setAwaitingOverlayPerm(false);
                  void persistSetting({ floatingAssistantEnabled: false }, 'Outside-app overlay turned off');
                  return;
                }
                const res = await startAndroidFloatingOverlay(0, config?.name || 'Biblio', {
                  apiUrl: API_URL,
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
            }}
          />
          <NavigationRow
            title="Customize Overlay, Training & Widget"
            subtitle="Set desktop widget metrics & appearance, orb placement, and outside-app reply instructions."
            icon={Sparkles}
            onPress={() => openPanel('outside_app')}
            isLast={Platform.OS !== 'android'}
          />
          {Platform.OS === 'android' && (
            <NavigationRow
              title="Add Widget to Phone Desktop"
              subtitle="Pin the live Biblio summary widget directly onto your home screen."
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
              isLast
            />
          )}
        </Section>

        {/* ── 2. Notifications (Notification History nested inside per Part 2) ── */}
        <Section title="Notifications" icon={Bell} delay={50}>
          <NavigationRow
            title="Notification Preferences"
            subtitle="Push alerts, order pings, and quiet hours."
            icon={Bell}
            onPress={() => router.push('/notifications')}
          />
          <NavigationRow
            title="Notification History"
            subtitle="Recent push, WhatsApp, and SMS alert delivery log."
            icon={History}
            onPress={() => router.push('/notification-history')}
          />
          <ToggleRow
            title="SMS Escalation Alerts"
            subtitle="Send an offline SMS when an urgent order needs you."
            value={smsEscalation}
            onValueChange={(next) => {
              const prev = smsEscalation;
              setSmsEscalation(next);
              void persistSetting({ smsEscalation: next }, 'SMS alert setting saved', () => setSmsEscalation(prev));
            }}
            isLast
          />
        </Section>

        {/* ── 3. Appearance ── */}
        <Section title="Appearance" icon={Sun} delay={80}>
          <ToggleRow
            title="Dark Mode"
            subtitle={colorScheme === 'dark' ? 'Dark mode active (battery friendly)' : 'Light paper theme active'}
            value={colorScheme === 'dark'}
            onValueChange={(enableDark) => {
              const next = enableDark ? 'dark' : 'light';
              setTheme(next);
              setColorScheme(next);
            }}
          />
          <ToggleRow
            title="Reduce Effects"
            subtitle="Use solid surfaces instead of Biblo Glass on floating bars for faster scrolling."
            value={reduceEffects}
            onValueChange={setReduceEffects}
            isLast
          />
        </Section>

        {/* ── 4. Billing & Plan ── */}
        <Section title="Billing & Plan" icon={Crown} delay={110}>
          <NavigationRow
            title="Plan & Allowances"
            subtitle={`Current plan: ${String(config?.subscription_tier || 'Starter').toUpperCase()}`}
            icon={Crown}
            onPress={() => openPanel('plan')}
          />
          <NavigationRow
            title="Tokens & Spend Caps"
            subtitle="Assistant usage balance and monthly limits."
            icon={Coins}
            onPress={() => router.push('/tokens')}
          />
          <NavigationRow
            title="Bank Accounts & Payouts"
            subtitle="Settlement bank account for customer transfers."
            icon={ShieldCheck}
            onPress={() => openPanel('ledger')}
            isLast
          />
        </Section>

        {/* ── 5. Developer (Tokens live here, masked by default) ── */}
        <Section title="Developer" icon={Key} delay={170}>
          <NavigationRow
            title="Provider & Webhook Keys"
            subtitle="Masked API keys (Paystack, Logistics, Custom LLM)."
            icon={Key}
            onPress={() => openPanel('developer')}
          />
          <NavigationRow
            title="Dispatch Carrier Keys"
            subtitle="Configure Kwik, Gokada, or MAX courier keys."
            icon={Truck}
            onPress={() => openPanel('dispatch')}
          />
          <InputRow
            title="Backend Server URL"
            subtitle="Override API URL for local tunnel testing."
            value={customServerUrl}
            onChangeText={setCustomServerUrl}
            placeholder="https://xxxx.trycloudflare.com"
            keyboardType="url"
            autoCapitalize="none"
            autoCorrect={false}
          />
          <View className="px-4 pb-3 flex-row gap-2">
            <Pressable
              onPress={async () => {
                const saved = await setCustomApiUrl(customServerUrl);
                await syncAndroidOverlayContext({ apiUrl: saved, merchantId, authToken: token }).catch(() => {});
                const res = await testBackendHealth(saved);
                if (res.ok) showSavedToast(`Connected to ${saved}`);
                else alert.error('Server Unreachable', res.detail);
              }}
              style={{ backgroundColor: c.accent }}
              className="flex-1 py-2.5 rounded-xl items-center"
            >
              <Text className="text-white text-xs font-bold">Test & Save URL</Text>
            </Pressable>
            <Pressable
              onPress={async () => {
                const reset = await setCustomApiUrl(null);
                setCustomServerUrl(reset);
                await syncAndroidOverlayContext({ apiUrl: reset, merchantId, authToken: token }).catch(() => {});
                showSavedToast('Reset to default server URL');
              }}
              style={{ backgroundColor: c.surfaceAlt }}
              className="px-4 py-2.5 rounded-xl items-center"
            >
              <Text style={{ color: c.textPrimary }} className="text-xs font-bold">Reset</Text>
            </Pressable>
          </View>
          <NavigationRow
            title="Check for App Update"
            subtitle="Download & apply the latest UI/JS update over-the-air."
            icon={RefreshCw}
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
            isLast
          />
        </Section>

        {/* ── 7. Support & Legal ── */}
        <Section title="Support & Legal" icon={HelpCircle} delay={200}>
          <NavigationRow
            title="Help & Support"
            subtitle="Guides, system status, and support tickets."
            icon={HelpCircle}
            onPress={() => router.push('/support')}
          />
          <ToggleRow
            title="AI Improvement & Market Research"
            subtitle="Optional: allow redacted commerce patterns to improve Nigerian language accuracy."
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
          <NavigationRow
            title="Privacy Policy"
            subtitle="NDPA 2023 data rights and retention."
            icon={ShieldCheck}
            onPress={() => Linking.openURL(`${apiBase}/legal/privacy`)}
          />
          <NavigationRow
            title="Terms of Service"
            subtitle="Merchant agreement and Quick Connect disclosure."
            icon={FileText}
            onPress={() => Linking.openURL(`${apiBase}/legal/terms`)}
            isLast
          />
        </Section>

        {/* ── 8. Sign Out (ONCE ONLY, in its own section) ── */}
        <Section title="Session" icon={LogOut} delay={230}>
          <NavigationRow
            title="Sign Out"
            subtitle="Disconnect this phone from your Biblo account."
            icon={LogOut}
            onPress={handleSignOut}
            isLast
          />
        </Section>

        {/* ── 9. Danger Zone (Clearly separated at bottom) ── */}
        <Section title="Danger Zone" icon={Trash2} delay={260}>
          <NavigationRow
            title="Export My Data"
            subtitle="Download a copy of your shop profile and account record."
            icon={Download}
            onPress={handleExportMyData}
          />
          <NavigationRow
            title="Delete Account"
            subtitle="Permanently erase your shop, products, WhatsApp session, and history."
            icon={Trash2}
            onPress={() => router.push('/delete-account')}
            isLast
          />
        </Section>
      </ScrollView>
    </View>
  );
}
