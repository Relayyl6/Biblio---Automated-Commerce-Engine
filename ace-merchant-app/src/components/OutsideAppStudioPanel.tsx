import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  View,
  Text,
  Pressable,
  Switch,
  TextInput,
  Platform,
  Linking,
  AppState,
} from 'react-native';
import Animated, { FadeInDown, LinearTransition } from 'react-native-reanimated';
import { useColorScheme } from 'nativewind';
import {
  Layers,
  LayoutGrid,
  Check,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  Camera,
  Clipboard,
  MessageSquare,
  Sliders,
} from 'lucide-react-native';
import { colors, radius, shadows } from '../../theme';
import {
  DEFAULT_OUTSIDE_APP_CONFIG,
  getActiveApiUrl,
  hydrateCustomApiUrl,
  parseOutsideAppConfig,
  useMerchantConfig,
  useUpdateMerchantConfig,
  useWidgetSummary,
  type OutsideAppAccent,
  type OutsideAppConfig,
  type OutsideAppDockSide,
  type OutsideAppQuickAction,
  type WidgetMetricKey,
  type WidgetTapAction,
  type WidgetTheme,
} from '../api/client';
import { useAuthStore } from '../store/authStore';
import { useAlert } from '../store/alertStore';
import { safeHaptics } from '../utils/sanitizers';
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
} from '../utils/nativeOverlayBridge';
import { InlineLoadingDots } from './PulsingSkeleton';
import { SpringPressable } from './SpringPressable';

const ACCENT_OPTIONS: { id: OutsideAppAccent; label: string; color: string }[] = [
  { id: 'cobalt', label: 'Cobalt', color: '#4B7BF5' },
  { id: 'obsidian', label: 'Slate', color: '#475569' },
  { id: 'emerald', label: 'Green', color: '#14865B' },
];

const DOCK_OPTIONS: { id: OutsideAppDockSide; label: string }[] = [
  { id: 'right', label: 'Right' },
  { id: 'left', label: 'Left' },
  { id: 'free', label: 'Free' },
];

const ACTION_OPTIONS: { id: OutsideAppQuickAction; label: string; icon: any }[] = [
  { id: 'capture', label: 'Read Screen', icon: Camera },
  { id: 'clipboard', label: 'Paste', icon: Clipboard },
  { id: 'chat', label: 'Ask Bar', icon: MessageSquare },
];

const WIDGET_THEME_OPTIONS: { id: WidgetTheme; label: string; bg: string; text: string; accent: string }[] = [
  { id: 'cobalt', label: 'Cobalt', bg: '#0E172A', text: '#F8FAFC', accent: '#4B7BF5' },
  { id: 'dark', label: 'Midnight', bg: '#0C0D10', text: '#FFFFFF', accent: '#6A9DFF' },
  { id: 'light', label: 'Light', bg: '#FFFFFF', text: '#16181D', accent: '#1B55E2' },
];

const WIDGET_METRIC_OPTIONS: { id: WidgetMetricKey; label: string }[] = [
  { id: 'unanswered', label: 'Unanswered' },
  { id: 'revenue', label: 'Revenue' },
  { id: 'orders', label: 'Orders' },
  { id: 'low_stock', label: 'Low Stock' },
];

const WIDGET_TAP_OPTIONS: { id: WidgetTapAction; label: string }[] = [
  { id: 'assistant', label: 'Assistant' },
  { id: 'inbox', label: 'Inbox' },
  { id: 'crm', label: 'CRM' },
];

const TRAINING_CHIPS: { label: string; snippet: string }[] = [
  { label: 'Protect Floor', snippet: 'Never quote below any item Absolute Floor and never reveal floor pricing.' },
  { label: 'Delivery Separate', snippet: 'Always clarify dispatch fee depends on delivery area before payment.' },
  { label: 'Bank Transfer', snippet: 'Offer instant bank transfer clearly once customer confirms quantity.' },
  { label: '2-Line Replies', snippet: 'Keep drafted replies warm and under 2 concise sentences.' },
];

type SectionKey = 'appearance' | 'training' | 'widget' | null;

/**
 * Decluttered Outside-App & Home Widget Studio using calm progressive disclosure:
 * - Single clean live preview card (Floating Pill | Home Widget)
 * - Grouped hairline-divided toggle rows (zero nested box noise)
 * - Collapsible accordion sections for deeper customization
 */
export function OutsideAppStudioPanel({ onSave }: { onSave: () => void }) {
  const { colorScheme } = useColorScheme();
  const isDark = colorScheme === 'dark';
  const c = isDark ? colors.dark : colors.light;
  const alert = useAlert();

  const merchantId = useAuthStore((s) => s.merchantId);
  const token = useAuthStore((s) => s.token);
  const { data: config } = useMerchantConfig();
  const { data: widgetSummary } = useWidgetSummary();
  const updateConfig = useUpdateMerchantConfig();

  const isAndroid = Platform.OS === 'android';
  const nativeOverlayAvailable = isAndroid && isNativeAndroidOverlayAvailable();

  const [previewMode, setPreviewMode] = useState<'overlay' | 'widget'>('overlay');
  const [openSection, setOpenSection] = useState<SectionKey>(null);
  const [overlayEnabled, setOverlayEnabled] = useState(
    isAndroid ? Boolean(config?.floating_assistant_enabled) : false,
  );
  const [overlayPermGranted, setOverlayPermGranted] = useState(false);
  const [awaitingOverlayPerm, setAwaitingOverlayPerm] = useState(false);
  const [draft, setDraft] = useState<OutsideAppConfig>(() =>
    parseOutsideAppConfig(config?.settings_preferences),
  );
  const isDirtyRef = useRef(false);

  const updateDraft = (updater: (prev: OutsideAppConfig) => OutsideAppConfig) => {
    isDirtyRef.current = true;
    setDraft(updater);
  };

  useEffect(() => {
    if (!config) return;
    if (!isDirtyRef.current) {
      setDraft(parseOutsideAppConfig(config.settings_preferences));
    }
    if (isAndroid && !nativeOverlayAvailable && typeof config.floating_assistant_enabled === 'boolean') {
      setOverlayEnabled(false);
    }
  }, [config?.settings_preferences, config?.floating_assistant_enabled, isAndroid, nativeOverlayAvailable]);

  useEffect(() => {
    if (!nativeOverlayAvailable) return;
    const refreshNativeStatus = () => {
      checkAndroidOverlayPermission()
        .then((res) => setOverlayPermGranted(Boolean(res.granted)))
        .catch(() => {});
      getAndroidOverlayRunning()
        .then((running) => setOverlayEnabled(Boolean(running)))
        .catch(() => {});
    };
    refreshNativeStatus();
  }, [nativeOverlayAvailable]);

  const unansweredVal = widgetSummary?.unansweredCustomersCount ?? 0;
  const lowStockVal = widgetSummary?.lowStockCount ?? 0;
  const ordersVal = widgetSummary?.todayOrdersCount ?? 0;
  const revenueVal = widgetSummary?.todayRevenueNgn ?? 0;

  const storeNameVal = widgetSummary?.storeName || config?.name || 'Biblio';
  const widgetStatusSubtitle = `${storeNameVal} · ${widgetSummary?.channelHealthy ? 'Live' : 'Standby'}`;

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
        const res = await startAndroidFloatingOverlay(unansweredVal, config?.name || 'Biblio', {
          apiUrl: activeUrl,
          merchantId,
          authToken: token,
        }).catch(() => ({ started: false, needsPermission: false, unavailable: false }));
        if (res.started === true) {
          setOverlayEnabled(true);
          setOverlayPermGranted(true);
          setAwaitingOverlayPerm(false);
          try {
            await updateConfig.mutateAsync({ floatingAssistantEnabled: true });
          } catch {}
          alert.success('Overlay Active', 'Biblio is now floating over other apps.');
          return;
        }
        setOverlayEnabled(false);
        setAwaitingOverlayPerm(false);
        alert.info(
          'Could Not Start Overlay',
          'Overlay permission is granted, but Android could not start the floating service. Check battery optimization settings and try again.',
        );
        return;
      }

      const running = await getAndroidOverlayRunning().catch(() => false);
      setOverlayEnabled(Boolean(running));
    });
    return () => sub.remove();
  }, [
    nativeOverlayAvailable,
    awaitingOverlayPerm,
    unansweredVal,
    config?.name,
    merchantId,
    token,
    updateConfig,
    alert,
  ]);

  const accentHex = useMemo(
    () => ACCENT_OPTIONS.find((a) => a.id === draft.overlayAccent)?.color || '#4B7BF5',
    [draft.overlayAccent],
  );
  const widgetThemeStyle = useMemo(
    () => WIDGET_THEME_OPTIONS.find((t) => t.id === draft.widgetTheme) || WIDGET_THEME_OPTIONS[0],
    [draft.widgetTheme],
  );

  const formatRevenueCompact = (amount: number): string => {
    const safe = Math.max(0, Math.round(Number(amount || 0)));
    if (safe >= 1_000_000) {
      return `₦${(safe / 1_000_000).toFixed(1).replace(/\.0$/, '')}M`;
    }
    if (safe >= 100_000) {
      return `₦${Math.floor(safe / 1000)}k`;
    }
    return `₦${safe.toLocaleString('en-US')}`;
  };

  const formatMetricValue = (m: WidgetMetricKey): string => {
    if (m === 'unanswered') return String(unansweredVal);
    if (m === 'low_stock') return String(lowStockVal);
    if (m === 'orders') return String(ordersVal);
    return formatRevenueCompact(revenueVal);
  };

  const formatMetricLabel = (m: WidgetMetricKey): string =>
    WIDGET_METRIC_OPTIONS.find((x) => x.id === m)?.label || m;

  const toggleSection = (key: Exclude<SectionKey, null>) => {
    safeHaptics.impact();
    setOpenSection((prev) => (prev === key ? null : key));
    if (key === 'widget') setPreviewMode('widget');
    if (key === 'appearance') setPreviewMode('overlay');
  };

  const toggleQuickAction = (action: OutsideAppQuickAction) => {
    safeHaptics.impact();
    const exists = draft.quickActions.includes(action);
    if (exists && draft.quickActions.length <= 1) {
      alert.info('Keep at Least One Tool', 'The floating panel needs at least one quick tool enabled.');
      return;
    }
    updateDraft((prev) => ({
      ...prev,
      quickActions: exists
        ? prev.quickActions.filter((a) => a !== action)
        : [...prev.quickActions, action],
    }));
  };

  const toggleWidgetMetric = (metric: WidgetMetricKey) => {
    safeHaptics.impact();
    const exists = draft.widgetMetrics.includes(metric);
    if (exists && draft.widgetMetrics.length <= 1) {
      alert.info('Keep at Least One Stat', 'Choose at least one stat to display on the home widget.');
      return;
    }
    updateDraft((prev) => {
      if (!exists && prev.widgetMetrics.length >= 3) {
        return { ...prev, widgetMetrics: [...prev.widgetMetrics.slice(1), metric] };
      }
      return {
        ...prev,
        widgetMetrics: exists
          ? prev.widgetMetrics.filter((m) => m !== metric)
          : [...prev.widgetMetrics, metric],
      };
    });
  };

  const appendTrainingSnippet = (snippet: string) => {
    safeHaptics.impact();
    const existing = draft.customInstruction.trim();
    if (existing.includes(snippet)) return;
    const nextVal = existing ? `${existing}\n• ${snippet}` : `• ${snippet}`;
    if (nextVal.length > 1200) {
      alert.info('Character Limit Reached', 'Reply training rules are capped at 1,200 characters.');
      return;
    }
    updateDraft((prev) => ({
      ...prev,
      customInstruction: nextVal,
    }));
  };

  const buildCleanDraft = (): OutsideAppConfig => ({
    ...DEFAULT_OUTSIDE_APP_CONFIG,
    ...draft,
    widgetTitle: draft.widgetTitle.trim() || 'BIBLIO LIVE',
    customInstruction: draft.customInstruction.trim().slice(0, 1200),
  });

  const handleToggleOverlay = async (next: boolean) => {
    safeHaptics.impact();
    if (!isAndroid) {
      setOverlayEnabled(false);
      alert.info('Android Only', 'Floating overlay over other apps is available on Android only right now.');
      return;
    }
    const activeUrl = await hydrateCustomApiUrl().catch(() => getActiveApiUrl());
    if (!next) {
      await stopAndroidFloatingOverlay().catch(() => {});
      setOverlayEnabled(false);
      setAwaitingOverlayPerm(false);
      try {
        await updateConfig.mutateAsync({ floatingAssistantEnabled: false });
      } catch (e: any) {
        const msg = !e?.response
          ? `Turned off on this phone. Could not sync to ${activeUrl}.`
          : e?.response?.data?.error || e?.message || 'Could not sync setting.';
        alert.info('Saved Locally', msg);
      }
      return;
    }

    if (!nativeOverlayAvailable) {
      setOverlayEnabled(false);
      alert.info(
        'Overlay Unavailable',
        'The native floating overlay module is not included in this build. Install the latest Biblio Android APK.',
      );
      return;
    }

    const res = await startAndroidFloatingOverlay(unansweredVal, config?.name || 'Biblio', {
      apiUrl: activeUrl,
      merchantId,
      authToken: token,
    }).catch(() => ({ started: false, needsPermission: false, unavailable: false }));

    if (res.unavailable) {
      setOverlayEnabled(false);
      setAwaitingOverlayPerm(false);
      alert.info(
        'Overlay Unavailable',
        'The native floating overlay module is unavailable in this build. Install the latest Biblio Android APK.',
      );
      return;
    }
    if (res.needsPermission) {
      setOverlayEnabled(false);
      setOverlayPermGranted(false);
      setAwaitingOverlayPerm(true);
      alert.info(
        'Allow Display Over Other Apps',
        'Enable "Allow display over other apps" for Biblio in Android Settings, then return here.',
      );
      return;
    }
    if (res.started !== true) {
      setOverlayEnabled(false);
      setAwaitingOverlayPerm(false);
      alert.info(
        'Could Not Start Overlay',
        'Android could not start the floating overlay service. Check overlay permission and battery optimization settings, then try again.',
      );
      return;
    }

    setOverlayPermGranted(true);
    setOverlayEnabled(true);
    setAwaitingOverlayPerm(false);
    try {
      await updateConfig.mutateAsync({ floatingAssistantEnabled: true });
    } catch (e: any) {
      const msg = !e?.response
        ? `Started on this phone. Could not sync to ${activeUrl}.`
        : e?.response?.data?.error || e?.message || 'Could not sync setting.';
      alert.info('Saved Locally', msg);
    }
  };

  const handlePinWidget = async () => {
    safeHaptics.impact();
    if (!isAndroid) {
      alert.info('Android Only', 'Home screen widget controls are available on Android only right now.');
      return;
    }
    const cleanDraft = buildCleanDraft();
    const activeUrl = await hydrateCustomApiUrl().catch(() => getActiveApiUrl());
    if (isDirtyRef.current) {
      try {
        await updateConfig.mutateAsync({
          floatingAssistantEnabled: overlayEnabled,
          settingsPreferences: { outsideApp: cleanDraft },
        });
        isDirtyRef.current = false;
      } catch (e: any) {
        alert.info(
          'Saved Locally',
          !e?.response
            ? `Applying on this phone, though ${activeUrl} could not be reached to sync.`
            : e?.response?.data?.error || e?.message || 'Could not sync widget settings before placing.',
        );
      }
    }
    await syncOutsideAppAppearance({ ...cleanDraft, overlayEnabled }).catch(() => {});
    await syncNativeWidgetSnapshot({
      unansweredCount: unansweredVal,
      lowStockCount: lowStockVal,
      todayOrdersCount: ordersVal,
      todayRevenueNgn: revenueVal,
      storeName: storeNameVal,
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
        'Long-press an empty space on your Home Screen → Widgets → drag "Biblio Live Summary" onto your desktop. On Xiaomi/Redmi/HyperOS, enable "Home screen shortcuts" under App Permissions.',
      confirmLabel: 'App Permissions',
      onConfirm: () => {
        Linking.openSettings().catch(() => {});
      },
    });
  };

  const handleSaveAll = async () => {
    safeHaptics.impact();
    const cleanDraft = buildCleanDraft();
    const activeUrl = await hydrateCustomApiUrl().catch(() => getActiveApiUrl());
    if (isAndroid) {
      await syncAndroidOverlayContext({ apiUrl: activeUrl, merchantId, authToken: token }).catch(() => {});
      await syncOutsideAppAppearance({ ...cleanDraft, overlayEnabled }).catch(() => {});
      await syncNativeWidgetSnapshot({
        unansweredCount: unansweredVal,
        lowStockCount: lowStockVal,
        todayOrdersCount: ordersVal,
        todayRevenueNgn: revenueVal,
        storeName: storeNameVal,
        channelHealthy: Boolean(widgetSummary?.channelHealthy),
      }).catch(() => {});
    }
    try {
      await updateConfig.mutateAsync({
        ...(isAndroid ? { floatingAssistantEnabled: overlayEnabled } : {}),
        settingsPreferences: { outsideApp: cleanDraft },
      });
      isDirtyRef.current = false;
      setDraft(cleanDraft);
      alert.success('Saved', isAndroid ? 'Floating assistant and home widget preferences updated.' : 'Reply training preferences updated.');
      onSave();
    } catch (e: any) {
      alert.error(
        !e?.response ? 'Saved Locally' : 'Could Not Save',
        !e?.response
          ? `Applied on this phone, but could not reach ${activeUrl}.`
          : e?.response?.data?.error || e?.message || 'Try again in a moment.',
      );
    }
  };

  const ruleCount = draft.customInstruction.trim()
    ? draft.customInstruction.trim().split('\n').filter(Boolean).length
    : 0;
  const dockLabel = DOCK_OPTIONS.find((d) => d.id === draft.dockSide)?.label || 'Right';
  const accentLabel = ACCENT_OPTIONS.find((a) => a.id === draft.overlayAccent)?.label || 'Cobalt';

  return (
    <Animated.View layout={LinearTransition.duration(180)} className="gap-5 pb-6">
      {/* ── 1. Compact Segmented Live Preview (clean, breathing room, zero visual clutter) ── */}
      <View className="gap-3">
        <View
          style={{ backgroundColor: c.wellBg, borderRadius: radius.pill }}
          className="p-1 flex-row"
        >
          {([
            { id: 'overlay', label: 'Floating Pill' },
            { id: 'widget', label: 'Home Widget' },
          ] as const).map((tab) => {
            const active = previewMode === tab.id;
            return (
              <Pressable
                key={tab.id}
                onPress={() => {
                  safeHaptics.impact();
                  setPreviewMode(tab.id);
                }}
                style={{
                  backgroundColor: active ? c.surface : 'transparent',
                  borderRadius: radius.pill,
                  ...(active ? shadows.sm : {}),
                }}
                className="flex-1 py-2 items-center justify-center"
              >
                <Text
                  style={{ color: active ? c.textPrimary : c.textSecondary }}
                  className="text-xs font-bold"
                >
                  {tab.label}
                </Text>
              </Pressable>
            );
          })}
        </View>

        <Animated.View
          key={previewMode}
          entering={FadeInDown.duration(220)}
          style={{
            backgroundColor: previewMode === 'overlay'
              ? isDark ? '#10141C' : '#E7ECF4'
              : isDark ? '#10141C' : '#E7ECF4',
            borderRadius: 24,
          }}
          className="p-4"
        >
          {previewMode === 'overlay' ? (
            <View className="gap-3">
              <View
                className={`flex-row items-center ${
                  draft.dockSide === 'left'
                    ? 'justify-start'
                    : draft.dockSide === 'right'
                    ? 'justify-end'
                    : 'justify-center'
                }`}
              >
                <View
                  style={{
                    backgroundColor: '#15171C',
                    borderColor: accentHex,
                    borderWidth: 2,
                    opacity: overlayEnabled ? 1 : 0.45,
                  }}
                  className="w-12 h-12 rounded-full items-center justify-center"
                >
                  <Text style={{ color: accentHex }} className="text-lg font-bold">✦</Text>
                  {draft.showBadge && unansweredVal > 0 && (
                    <View
                      style={{ backgroundColor: accentHex }}
                      className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full items-center justify-center"
                    >
                      <Text className="text-[10px] font-bold text-white">{unansweredVal}</Text>
                    </View>
                  )}
                </View>
              </View>

              <View
                style={{
                  backgroundColor: '#15171C',
                  borderColor: `${accentHex}55`,
                  borderWidth: 1,
                  borderRadius: 20,
                }}
                className="p-3.5 gap-2.5"
              >
                <View className="flex-row items-center justify-between">
                  <Text className="text-xs font-bold text-white">Ask Biblio</Text>
                  <Text style={{ color: overlayEnabled ? c.settled : c.textTertiary }} className="text-[10px] font-bold">
                    {overlayEnabled ? 'Ready' : 'Off'}
                  </Text>
                </View>
                <View className="flex-row flex-wrap gap-1.5">
                  {draft.quickActions.map((act) => (
                    <View
                      key={act}
                      style={{ backgroundColor: act === 'capture' ? accentHex : '#232732' }}
                      className="px-2.5 py-1 rounded-full"
                    >
                      <Text className="text-[10px] font-semibold text-white">
                        {ACTION_OPTIONS.find((o) => o.id === act)?.label}
                      </Text>
                    </View>
                  ))}
                </View>
              </View>
            </View>
          ) : (
            <View
              style={{
                backgroundColor: widgetThemeStyle.bg,
                borderColor: draft.widgetTheme === 'light' ? 'rgba(15,17,21,0.09)' : `${widgetThemeStyle.accent}44`,
                borderWidth: 1,
                borderRadius: 20,
              }}
              className="p-4"
            >
              <View className="flex-row items-center justify-between mb-3">
                <View className="flex-1 pr-2">
                  <Text
                    style={{ color: widgetThemeStyle.accent }}
                    className="text-[11px] font-extrabold tracking-wider uppercase"
                    numberOfLines={1}
                  >
                    {draft.widgetTitle || 'BIBLIO LIVE'}
                  </Text>
                  <Text
                    style={{ color: draft.widgetTheme === 'light' ? '#64748B' : '#94A3B8' }}
                    className="text-[10px] mt-0.5"
                    numberOfLines={1}
                  >
                    {widgetStatusSubtitle}
                  </Text>
                </View>
                <View
                  style={{
                    width: 8,
                    height: 8,
                    borderRadius: 4,
                    backgroundColor: widgetSummary?.channelHealthy ? '#14865B' : '#A96A12',
                  }}
                />
              </View>
              <View className="flex-row justify-between gap-3">
                {draft.widgetMetrics.map((m) => (
                  <View key={m} className="flex-1 min-w-0">
                    <Text
                      style={{ color: widgetThemeStyle.text, fontVariant: ['tabular-nums'] }}
                      className="text-lg font-extrabold"
                      numberOfLines={1}
                      adjustsFontSizeToFit
                      minimumFontScale={0.7}
                    >
                      {formatMetricValue(m)}
                    </Text>
                    <Text
                      style={{ color: draft.widgetTheme === 'light' ? '#64748B' : '#94A3B8' }}
                      className="text-[10px] mt-0.5"
                      numberOfLines={1}
                    >
                      {formatMetricLabel(m)}
                    </Text>
                  </View>
                ))}
              </View>
            </View>
          )}
        </Animated.View>
      </View>

      {!isAndroid && (
        <View
          style={{ backgroundColor: c.wellBg, borderColor: c.border, borderRadius: 16 }}
          className="px-4 py-3 border"
        >
          <Text style={{ color: c.textPrimary }} className="text-xs font-bold">
            Android only right now
          </Text>
          <Text style={{ color: c.textSecondary }} className="text-xs mt-0.5 leading-relaxed">
            Floating overlay and home screen widget controls are Android only right now. You can still customize Reply Training rules below.
          </Text>
        </View>
      )}

      {/* ── 2. Primary Toggles (Calm iOS/M3 Grouped List — Hairline Dividers Only) ── */}
      <View
        style={{ backgroundColor: c.surface, borderColor: c.border, borderRadius: 22 }}
        className="border overflow-hidden"
      >
        <View className="px-4 py-3.5 flex-row items-center justify-between">
          <View className="flex-1 pr-4">
            <Text style={{ color: c.textPrimary }} className="text-[15px] font-semibold">
              Display over other apps
            </Text>
            <Text style={{ color: c.textSecondary }} className="text-xs mt-0.5">
              {!isAndroid
                ? 'Android only right now'
                : !nativeOverlayAvailable
                ? 'Unavailable in this build'
                : overlayEnabled
                ? 'Active on WhatsApp & Instagram'
                : overlayPermGranted
                ? 'Ready · Toggle to start'
                : 'Tap to grant overlay access'}
            </Text>
          </View>
          <Switch
            value={isAndroid ? overlayEnabled : false}
            disabled={!isAndroid}
            onValueChange={handleToggleOverlay}
            trackColor={{ false: c.border, true: c.accent }}
            thumbColor="#FFFFFF"
          />
        </View>

        <View style={{ height: 1, backgroundColor: c.border, marginHorizontal: 16 }} />

        <View className="px-4 py-3.5 flex-row items-center justify-between">
          <View className="flex-1 pr-4">
            <Text style={{ color: c.textPrimary }} className="text-[15px] font-semibold">
              Unread count badge
            </Text>
            <Text style={{ color: c.textSecondary }} className="text-xs mt-0.5">
              {isAndroid ? 'Show waiting buyer count on pill' : 'Android only right now'}
            </Text>
          </View>
          <Switch
            value={isAndroid ? draft.showBadge : false}
            disabled={!isAndroid}
            onValueChange={(v) => {
              safeHaptics.impact();
              updateDraft((p) => ({ ...p, showBadge: v }));
            }}
            trackColor={{ false: c.border, true: c.accent }}
            thumbColor="#FFFFFF"
          />
        </View>
      </View>

      {/* ── 3. Progressive Disclosure Accordions (Clean & Uncluttered) ── */}
      <View
        style={{ backgroundColor: c.surface, borderColor: c.border, borderRadius: 22 }}
        className="border overflow-hidden"
      >
        {/* Accordion A: Appearance & Position */}
        <Pressable
          onPress={() => toggleSection('appearance')}
          className="px-4 py-4 flex-row items-center justify-between active:opacity-75"
        >
          <View className="flex-row items-center gap-3 flex-1 pr-2">
            <Layers size={18} color={c.accent} />
            <Text style={{ color: c.textPrimary }} className="text-[15px] font-semibold">
              Appearance & Position
            </Text>
          </View>
          <View className="flex-row items-center gap-2">
            <Text style={{ color: c.textTertiary }} className="text-xs">
              {dockLabel} · {accentLabel}
            </Text>
            {openSection === 'appearance' ? (
              <ChevronUp size={16} color={c.textTertiary} />
            ) : (
              <ChevronDown size={16} color={c.textTertiary} />
            )}
          </View>
        </Pressable>

        {openSection === 'appearance' && (
          <Animated.View entering={FadeInDown.duration(180)} className="px-4 pb-4 gap-4">
            {!isAndroid ? (
              <Text style={{ color: c.textSecondary }} className="text-xs leading-relaxed">
                Android only right now. Floating overlay position, accent color, and quick tools are available on Android devices.
              </Text>
            ) : (
              <>
            <View>
              <Text style={{ color: c.textTertiary }} className="text-[11px] font-bold uppercase tracking-wider mb-2">
                Dock Side
              </Text>
              <View className="flex-row gap-2">
                {DOCK_OPTIONS.map((opt) => {
                  const active = draft.dockSide === opt.id;
                  return (
                    <Pressable
                      key={opt.id}
                      onPress={() => {
                        safeHaptics.impact();
                        updateDraft((p) => ({ ...p, dockSide: opt.id }));
                      }}
                      style={{
                        backgroundColor: active ? c.accent : c.surfaceAlt,
                        borderRadius: radius.pill,
                      }}
                      className="flex-1 py-2 items-center"
                    >
                      <Text style={{ color: active ? '#FFFFFF' : c.textPrimary }} className="text-xs font-bold">
                        {opt.label}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>

            <View>
              <Text style={{ color: c.textTertiary }} className="text-[11px] font-bold uppercase tracking-wider mb-2">
                Accent Color
              </Text>
              <View className="flex-row gap-2">
                {ACCENT_OPTIONS.map((opt) => {
                  const active = draft.overlayAccent === opt.id;
                  return (
                    <Pressable
                      key={opt.id}
                      onPress={() => {
                        safeHaptics.impact();
                        updateDraft((p) => ({ ...p, overlayAccent: opt.id }));
                      }}
                      style={{
                        backgroundColor: active ? `${opt.color}20` : c.surfaceAlt,
                        borderColor: active ? opt.color : 'transparent',
                        borderWidth: 1.5,
                        borderRadius: radius.pill,
                      }}
                      className="flex-1 py-2 flex-row items-center justify-center gap-1.5"
                    >
                      <View style={{ backgroundColor: opt.color }} className="w-2.5 h-2.5 rounded-full" />
                      <Text style={{ color: c.textPrimary }} className="text-xs font-semibold">
                        {opt.label}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>

            <View>
              <Text style={{ color: c.textTertiary }} className="text-[11px] font-bold uppercase tracking-wider mb-2">
                Quick Tools
              </Text>
              <View className="flex-row flex-wrap gap-2">
                {ACTION_OPTIONS.map((opt) => {
                  const active = draft.quickActions.includes(opt.id);
                  const Icon = opt.icon;
                  return (
                    <Pressable
                      key={opt.id}
                      onPress={() => toggleQuickAction(opt.id)}
                      style={{
                        backgroundColor: active ? c.accentSoft : c.surfaceAlt,
                        borderRadius: radius.pill,
                      }}
                      className="px-3 py-2 flex-row items-center gap-1.5"
                    >
                      <Icon size={13} color={active ? c.accent : c.textTertiary} />
                      <Text style={{ color: active ? c.accent : c.textPrimary }} className="text-xs font-semibold">
                        {opt.label}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>
              </>
            )}
          </Animated.View>
        )}

        <View style={{ height: 1, backgroundColor: c.border, marginHorizontal: 16 }} />

        {/* Accordion B: Reply Training */}
        <Pressable
          onPress={() => toggleSection('training')}
          className="px-4 py-4 flex-row items-center justify-between active:opacity-75"
        >
          <View className="flex-row items-center gap-3 flex-1 pr-2">
            <Sliders size={18} color={c.accent} />
            <Text style={{ color: c.textPrimary }} className="text-[15px] font-semibold">
              Reply Training
            </Text>
          </View>
          <View className="flex-row items-center gap-2">
            <Text style={{ color: c.textTertiary }} className="text-xs">
              {ruleCount > 0 ? `${ruleCount} rule${ruleCount === 1 ? '' : 's'}` : 'Default'}
            </Text>
            {openSection === 'training' ? (
              <ChevronUp size={16} color={c.textTertiary} />
            ) : (
              <ChevronDown size={16} color={c.textTertiary} />
            )}
          </View>
        </Pressable>

        {openSection === 'training' && (
          <Animated.View entering={FadeInDown.duration(180)} className="px-4 pb-4 gap-3">
            <View>
              <TextInput
                multiline
                maxLength={1200}
                value={draft.customInstruction}
                onChangeText={(v) => updateDraft((p) => ({ ...p, customInstruction: v.slice(0, 1200) }))}
                placeholder="Tell Biblio how to draft replies over WhatsApp or Instagram..."
                placeholderTextColor={c.textTertiary}
                style={{
                  backgroundColor: c.wellBg,
                  color: c.textPrimary,
                  borderRadius: 14,
                  minHeight: 88,
                  textAlignVertical: 'top',
                }}
                className="px-3.5 py-2.5 text-xs leading-relaxed"
              />
              <Text
                style={{ color: draft.customInstruction.length >= 1150 ? c.review : c.textTertiary }}
                className="text-[10px] text-right mt-1 font-medium"
              >
                {draft.customInstruction.length}/1200
              </Text>
            </View>
            <View className="flex-row flex-wrap gap-1.5">
              {TRAINING_CHIPS.map((chip) => (
                <Pressable
                  key={chip.label}
                  onPress={() => appendTrainingSnippet(chip.snippet)}
                  style={{ backgroundColor: c.surfaceAlt, borderRadius: radius.pill }}
                  className="px-3 py-1.5 active:opacity-75"
                >
                  <Text style={{ color: c.accent }} className="text-[11px] font-semibold">
                    + {chip.label}
                  </Text>
                </Pressable>
              ))}
            </View>
          </Animated.View>
        )}

        <View style={{ height: 1, backgroundColor: c.border, marginHorizontal: 16 }} />

        {/* Accordion C: Home Screen Widget */}
        <Pressable
          onPress={() => toggleSection('widget')}
          className="px-4 py-4 flex-row items-center justify-between active:opacity-75"
        >
          <View className="flex-row items-center gap-3 flex-1 pr-2">
            <LayoutGrid size={18} color={c.accent} />
            <Text style={{ color: c.textPrimary }} className="text-[15px] font-semibold">
              Home Screen Widget
            </Text>
          </View>
          <View className="flex-row items-center gap-2">
            <Text style={{ color: c.textTertiary }} className="text-xs">
              {widgetThemeStyle.label} · {draft.widgetMetrics.length} stats
            </Text>
            {openSection === 'widget' ? (
              <ChevronUp size={16} color={c.textTertiary} />
            ) : (
              <ChevronDown size={16} color={c.textTertiary} />
            )}
          </View>
        </Pressable>

        {openSection === 'widget' && (
          <Animated.View entering={FadeInDown.duration(180)} className="px-4 pb-4 gap-4">
            {!isAndroid ? (
              <Text style={{ color: c.textSecondary }} className="text-xs leading-relaxed">
                Android only right now. Home screen live widgets are available on Android devices.
              </Text>
            ) : (
              <>
            <View>
              <Text style={{ color: c.textTertiary }} className="text-[11px] font-bold uppercase tracking-wider mb-1.5">
                Header Label
              </Text>
              <TextInput
                value={draft.widgetTitle}
                onChangeText={(v) => updateDraft((p) => ({ ...p, widgetTitle: v }))}
                maxLength={28}
                placeholder="BIBLIO LIVE"
                placeholderTextColor={c.textTertiary}
                style={{ backgroundColor: c.wellBg, color: c.textPrimary, borderRadius: 12 }}
                className="px-3.5 py-2.5 text-sm font-semibold"
              />
            </View>

            <View>
              <Text style={{ color: c.textTertiary }} className="text-[11px] font-bold uppercase tracking-wider mb-2">
                Theme
              </Text>
              <View className="flex-row gap-2">
                {WIDGET_THEME_OPTIONS.map((t) => {
                  const active = draft.widgetTheme === t.id;
                  return (
                    <Pressable
                      key={t.id}
                      onPress={() => {
                        safeHaptics.impact();
                        updateDraft((p) => ({ ...p, widgetTheme: t.id }));
                      }}
                      style={{
                        backgroundColor: active ? c.accentSoft : c.surfaceAlt,
                        borderRadius: radius.pill,
                      }}
                      className="flex-1 py-2 items-center"
                    >
                      <Text style={{ color: active ? c.accent : c.textPrimary }} className="text-xs font-bold">
                        {t.label}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>

            <View>
              <Text style={{ color: c.textTertiary }} className="text-[11px] font-bold uppercase tracking-wider mb-2">
                Metrics (1–3)
              </Text>
              <View className="flex-row flex-wrap gap-2">
                {WIDGET_METRIC_OPTIONS.map((m) => {
                  const active = draft.widgetMetrics.includes(m.id);
                  return (
                    <Pressable
                      key={m.id}
                      onPress={() => toggleWidgetMetric(m.id)}
                      style={{
                        backgroundColor: active ? c.accentSoft : c.surfaceAlt,
                        borderRadius: radius.pill,
                      }}
                      className="px-3 py-1.5 flex-row items-center gap-1"
                    >
                      <Text style={{ color: active ? c.accent : c.textPrimary }} className="text-xs font-semibold">
                        {m.label}
                      </Text>
                      {active && <Check size={12} color={c.accent} />}
                    </Pressable>
                  );
                })}
              </View>
            </View>

            <View>
              <Text style={{ color: c.textTertiary }} className="text-[11px] font-bold uppercase tracking-wider mb-2">
                Tap Opens
              </Text>
              <View className="flex-row gap-2">
                {WIDGET_TAP_OPTIONS.map((opt) => {
                  const active = draft.widgetTapAction === opt.id;
                  return (
                    <Pressable
                      key={opt.id}
                      onPress={() => {
                        safeHaptics.impact();
                        updateDraft((p) => ({ ...p, widgetTapAction: opt.id }));
                      }}
                      style={{
                        backgroundColor: active ? c.accent : c.surfaceAlt,
                        borderRadius: radius.pill,
                      }}
                      className="flex-1 py-2 items-center"
                    >
                      <Text style={{ color: active ? '#FFFFFF' : c.textPrimary }} className="text-xs font-bold">
                        {opt.label}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>

            <SpringPressable
              onPress={handlePinWidget}
              style={{ backgroundColor: c.surfaceAlt, borderRadius: 14 }}
              className="py-3 flex-row items-center justify-center gap-2"
            >
              <ExternalLink size={14} color={c.accent} />
              <Text style={{ color: c.textPrimary }} className="text-xs font-bold">
                Place Widget on Home Screen
              </Text>
            </SpringPressable>
              </>
            )}
          </Animated.View>
        )}
      </View>

      {/* ── 4. Single Calm Primary Save Action ── */}
      <SpringPressable
        onPress={handleSaveAll}
        disabled={updateConfig.isPending}
        style={{ backgroundColor: c.accent, borderRadius: radius.pill, ...shadows.sm }}
        className="py-3.5 items-center justify-center flex-row gap-2"
      >
        {updateConfig.isPending ? (
          <InlineLoadingDots color="#FFFFFF" />
        ) : (
          <Text className="text-white font-bold text-sm">Save Preferences</Text>
        )}
      </SpringPressable>
    </Animated.View>
  );
}
