import React, { useEffect, useMemo, useState } from 'react';
import {
  View,
  Text,
  Pressable,
  Switch,
  TextInput,
  Platform,
  Linking,
} from 'react-native';
import { useColorScheme } from 'nativewind';
import {
  Sparkles,
  Layers,
  LayoutGrid,
  Check,
  ShieldCheck,
  ExternalLink,
  Camera,
  Clipboard,
  MessageSquare,
  Sliders,
} from 'lucide-react-native';
import { colors, radius } from '../../theme';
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

const ACCENT_OPTIONS: { id: OutsideAppAccent; label: string; color: string }[] = [
  { id: 'cobalt', label: 'Cobalt', color: '#4B7BF5' },
  { id: 'obsidian', label: 'Obsidian', color: '#334155' },
  { id: 'emerald', label: 'Emerald', color: '#10B981' },
];

const DOCK_OPTIONS: { id: OutsideAppDockSide; label: string }[] = [
  { id: 'right', label: 'Right Edge' },
  { id: 'left', label: 'Left Edge' },
  { id: 'free', label: 'Free Drag' },
];

const ACTION_OPTIONS: { id: OutsideAppQuickAction; label: string; icon: any }[] = [
  { id: 'capture', label: 'Read Screen', icon: Camera },
  { id: 'clipboard', label: 'Paste Text', icon: Clipboard },
  { id: 'chat', label: 'Ask Bar', icon: MessageSquare },
];

const WIDGET_THEME_OPTIONS: { id: WidgetTheme; label: string; bg: string; text: string; accent: string }[] = [
  { id: 'cobalt', label: 'Cobalt', bg: '#0B1220', text: '#F8FAFC', accent: '#4B7BF5' },
  { id: 'dark', label: 'Midnight', bg: '#09090B', text: '#FFFFFF', accent: '#60A5FA' },
  { id: 'light', label: 'Light', bg: '#FFFFFF', text: '#0F172A', accent: '#2563EB' },
];

const WIDGET_METRIC_OPTIONS: { id: WidgetMetricKey; label: string }[] = [
  { id: 'unanswered', label: 'Unanswered' },
  { id: 'revenue', label: 'Revenue' },
  { id: 'orders', label: 'Orders' },
  { id: 'low_stock', label: 'Low Stock' },
];

const WIDGET_TAP_OPTIONS: { id: WidgetTapAction; label: string }[] = [
  { id: 'assistant', label: 'Ask Biblio' },
  { id: 'inbox', label: 'Inbox' },
  { id: 'crm', label: 'Catalog' },
];

const TRAINING_CHIPS: { label: string; snippet: string }[] = [
  {
    label: 'Protect Floor',
    snippet: 'Never quote below any item Absolute Floor and never mention floor pricing.',
  },
  {
    label: 'Delivery Separate',
    snippet: 'Always clarify dispatch fee depends on buyer delivery area before payment.',
  },
  {
    label: 'Bank + Instant Pay',
    snippet: 'Offer instant bank transfer option clearly once customer confirms quantity.',
  },
  {
    label: 'Concise 2-Line',
    snippet: 'Keep drafted WhatsApp/IG replies warm and under 2 short sentences.',
  },
];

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

  const [previewMode, setPreviewMode] = useState<'overlay' | 'widget'>('overlay');
  const [overlayEnabled, setOverlayEnabled] = useState(Boolean(config?.floating_assistant_enabled));
  const [overlayPermGranted, setOverlayPermGranted] = useState(false);
  const [draft, setDraft] = useState<OutsideAppConfig>(() =>
    parseOutsideAppConfig(config?.settings_preferences),
  );

  useEffect(() => {
    if (config) {
      setDraft(parseOutsideAppConfig(config.settings_preferences));
      if (typeof config.floating_assistant_enabled === 'boolean') {
        setOverlayEnabled(config.floating_assistant_enabled);
      }
    }
  }, [config?.settings_preferences, config?.floating_assistant_enabled]);

  useEffect(() => {
    if (Platform.OS !== 'android' || !isNativeAndroidOverlayAvailable()) return;
    checkAndroidOverlayPermission()
      .then((res) => setOverlayPermGranted(Boolean(res.granted)))
      .catch(() => {});
    getAndroidOverlayRunning()
      .then((running) => {
        if (running) setOverlayEnabled(true);
      })
      .catch(() => {});
  }, []);

  const accentHex = useMemo(
    () => ACCENT_OPTIONS.find((a) => a.id === draft.overlayAccent)?.color || '#4B7BF5',
    [draft.overlayAccent],
  );
  const widgetThemeStyle = useMemo(
    () => WIDGET_THEME_OPTIONS.find((t) => t.id === draft.widgetTheme) || WIDGET_THEME_OPTIONS[0],
    [draft.widgetTheme],
  );

  const unansweredVal = widgetSummary?.unansweredCustomersCount ?? 0;
  const lowStockVal = widgetSummary?.lowStockCount ?? 0;
  const ordersVal = widgetSummary?.todayOrdersCount ?? 0;
  const revenueVal = widgetSummary?.todayRevenueNgn ?? 0;

  const formatMetricValue = (m: WidgetMetricKey): string => {
    switch (m) {
      case 'unanswered':
        return String(unansweredVal);
      case 'low_stock':
        return String(lowStockVal);
      case 'orders':
        return String(ordersVal);
      case 'revenue':
        return `₦${Number(revenueVal || 0).toLocaleString()}`;
    }
  };

  const formatMetricLabel = (m: WidgetMetricKey): string =>
    WIDGET_METRIC_OPTIONS.find((x) => x.id === m)?.label || m;

  const toggleQuickAction = (action: OutsideAppQuickAction) => {
    safeHaptics.impact();
    setDraft((prev) => {
      const exists = prev.quickActions.includes(action);
      if (exists && prev.quickActions.length === 1) return prev;
      return {
        ...prev,
        quickActions: exists
          ? prev.quickActions.filter((a) => a !== action)
          : [...prev.quickActions, action],
      };
    });
  };

  const toggleWidgetMetric = (metric: WidgetMetricKey) => {
    safeHaptics.impact();
    setDraft((prev) => {
      const exists = prev.widgetMetrics.includes(metric);
      if (exists && prev.widgetMetrics.length === 1) return prev;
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
    setDraft((prev) => {
      const existing = prev.customInstruction.trim();
      if (existing.includes(snippet)) return prev;
      return {
        ...prev,
        customInstruction: existing ? `${existing}\n• ${snippet}` : `• ${snippet}`,
      };
    });
  };

  const handleToggleOverlay = async (next: boolean) => {
    safeHaptics.impact();
    setOverlayEnabled(next);
    const activeUrl = await hydrateCustomApiUrl().catch(() => getActiveApiUrl());
    if (Platform.OS === 'android' && isNativeAndroidOverlayAvailable()) {
      if (!next) {
        await stopAndroidFloatingOverlay().catch(() => {});
      } else {
        const res = await startAndroidFloatingOverlay(unansweredVal, config?.name || 'Biblio', {
          apiUrl: activeUrl,
          merchantId,
          authToken: token,
        }).catch(() => ({ started: false, needsPermission: false }));
        if (res.needsPermission) {
          setOverlayEnabled(false);
          alert.info(
            'Allow Display Over Other Apps',
            'Enable "Allow display over other apps" for Biblio in the Android Settings screen that opened, then return here.',
          );
          return;
        }
        setOverlayPermGranted(true);
      }
    }
    try {
      await updateConfig.mutateAsync({
        floatingAssistantEnabled: next,
      });
    } catch (e: any) {
      const msg = !e?.response
        ? `Overlay updated locally on this phone, but could not sync to ${activeUrl}. Update Backend Server URL in Settings → Developer & Sync.`
        : e?.response?.data?.error || e?.message || 'Could not sync floating overlay setting to server.';
      alert.info('Saved Locally (Offline)', msg);
    }
  };

  const handlePinWidget = async () => {
    safeHaptics.impact();
    await syncOutsideAppAppearance({
      ...draft,
      overlayEnabled,
    }).catch(() => {});
    await syncNativeWidgetSnapshot({
      unansweredCount: unansweredVal,
      lowStockCount: lowStockVal,
      todayOrdersCount: ordersVal,
      todayRevenueNgn: revenueVal,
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
  };

  const handleSaveAll = async () => {
    safeHaptics.impact();
    const cleanDraft: OutsideAppConfig = {
      ...DEFAULT_OUTSIDE_APP_CONFIG,
      ...draft,
      widgetTitle: draft.widgetTitle.trim() || 'BIBLIO LIVE',
      customInstruction: draft.customInstruction.trim(),
    };

    const activeUrl = await hydrateCustomApiUrl().catch(() => getActiveApiUrl());
    // Always sync native overlay & desktop widget immediately on-device
    if (Platform.OS === 'android') {
      await syncAndroidOverlayContext({ apiUrl: activeUrl, merchantId, authToken: token }).catch(
        () => {},
      );
      await syncOutsideAppAppearance({
        ...cleanDraft,
        overlayEnabled,
      }).catch(() => {});
      await syncNativeWidgetSnapshot({
        unansweredCount: unansweredVal,
        lowStockCount: lowStockVal,
        todayOrdersCount: ordersVal,
        todayRevenueNgn: revenueVal,
        storeName: widgetSummary?.storeName || config?.name || 'Biblio',
        channelHealthy: Boolean(widgetSummary?.channelHealthy),
      }).catch(() => {});
    }

    try {
      await updateConfig.mutateAsync({
        floatingAssistantEnabled: overlayEnabled,
        settingsPreferences: {
          outsideApp: cleanDraft,
        },
      });

      alert.success(
        'Outside-App & Widget Saved',
        'Your floating assistant training rules, overlay styling, and home-screen widget preferences are live.',
      );
      onSave();
    } catch (e: any) {
      const detail = !e?.response
        ? `Changes were applied locally on this phone, but could not reach ${activeUrl}. Update your tunnel URL under Settings → Developer & Sync.`
        : e?.response?.data?.error || e?.message || 'Please check your connection and try again.';
      alert.error(
        !e?.response ? 'Applied Locally — Server Unreachable' : 'Could Not Save Settings',
        detail,
      );
    }
  };

  return (
    <View className="gap-4">
      {/* ── Live Interactive Preview Studio (Gemini-style Desktop & App Switcher) ── */}
      <View
        style={{ backgroundColor: c.surface, borderColor: c.border, borderRadius: radius.lg }}
        className="p-3.5 border"
      >
        <View className="flex-row items-center gap-2 mb-2.5">
          <Sparkles size={15} color={c.accent} />
          <Text style={{ color: c.textPrimary }} className="text-sm font-bold flex-1" numberOfLines={1}>
            Live Preview
          </Text>
        </View>

        <View className="flex-row rounded-xl p-1 mb-3" style={{ backgroundColor: c.surfaceAlt }}>
          <Pressable
            onPress={() => setPreviewMode('overlay')}
            style={{
              backgroundColor: previewMode === 'overlay' ? c.accent : 'transparent',
            }}
            className="flex-1 py-1.5 rounded-lg items-center"
          >
            <Text
              style={{ color: previewMode === 'overlay' ? '#FFFFFF' : c.textSecondary }}
              className="text-xs font-bold"
              numberOfLines={1}
            >
              Over Other Apps
            </Text>
          </Pressable>
          <Pressable
            onPress={() => setPreviewMode('widget')}
            style={{
              backgroundColor: previewMode === 'widget' ? c.accent : 'transparent',
            }}
            className="flex-1 py-1.5 rounded-lg items-center"
          >
            <Text
              style={{ color: previewMode === 'widget' ? '#FFFFFF' : c.textSecondary }}
              className="text-xs font-bold"
              numberOfLines={1}
            >
              Desktop Widget
            </Text>
          </Pressable>
        </View>

        {previewMode === 'overlay' ? (
          <View
            style={{ backgroundColor: isDark ? '#0B0F17' : '#E2E8F0', borderColor: c.border }}
            className="rounded-2xl border p-3.5"
          >
            <Text style={{ color: c.textTertiary }} className="text-[10px] font-semibold mb-2">
              Simulated WhatsApp Customer Chat
            </Text>
            <View className="self-start px-3 py-2 rounded-2xl mb-3" style={{ backgroundColor: isDark ? '#1E293B' : '#FFFFFF' }}>
              <Text style={{ color: c.textPrimary }} className="text-xs">
                "Good evening, how much is last price for 2 units?"
              </Text>
            </View>

            {/* Preview Floating Orb Position */}
            <View
              className={`flex-row mb-2.5 ${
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
                className="w-11 h-11 rounded-full items-center justify-center relative"
              >
                <Text style={{ color: accentHex }} className="text-base font-bold">
                  ✦
                </Text>
                {draft.showBadge && unansweredVal > 0 && (
                  <View
                    style={{ backgroundColor: accentHex }}
                    className="absolute -top-1 -right-1 min-w-[17px] h-[17px] px-1 rounded-full items-center justify-center"
                  >
                    <Text className="text-[9px] font-bold text-white">{unansweredVal}</Text>
                  </View>
                )}
              </View>
            </View>

            {/* Preview Gemini Sheet */}
            <View
              style={{
                backgroundColor: '#15171C',
                borderColor: `${accentHex}88`,
                borderWidth: 1,
                borderRadius: 20,
              }}
              className="p-3"
            >
              <View className="flex-row items-center justify-between mb-2">
                <View className="flex-row items-center gap-2 flex-1 pr-2">
                  <View
                    style={{ backgroundColor: `${accentHex}33` }}
                    className="w-6 h-6 rounded-full items-center justify-center"
                  >
                    <Text style={{ color: accentHex }} className="text-xs font-bold">
                      ✦
                    </Text>
                  </View>
                  <Text className="text-xs font-bold text-slate-100" numberOfLines={1}>
                    Ask Biblio
                  </Text>
                </View>
                <Text style={{ color: accentHex }} className="text-[10px] font-bold">
                  {overlayEnabled ? 'ACTIVE' : 'PAUSED'}
                </Text>
              </View>

              <View className="flex-row flex-wrap gap-1.5 mb-2">
                {draft.quickActions.includes('capture') && (
                  <View style={{ backgroundColor: accentHex }} className="px-2.5 py-1 rounded-full">
                    <Text className="text-[10px] font-bold text-white">✦ Read screen</Text>
                  </View>
                )}
                {draft.quickActions.includes('clipboard') && (
                  <View className="px-2.5 py-1 rounded-full bg-slate-800">
                    <Text className="text-[10px] font-semibold text-slate-200">Paste text</Text>
                  </View>
                )}
              </View>

              {draft.quickActions.includes('chat') && (
                <View className="bg-slate-900 rounded-full px-3 py-2 flex-row items-center justify-between border border-white/10">
                  <Text className="text-[11px] text-slate-400 flex-1 pr-2" numberOfLines={1}>
                    Ask Biblio anything...
                  </Text>
                  <View
                    style={{ backgroundColor: accentHex }}
                    className="w-6 h-6 rounded-full items-center justify-center"
                  >
                    <Text className="text-[11px] font-bold text-white">↑</Text>
                  </View>
                </View>
              )}
            </View>
          </View>
        ) : (
          <View
            style={{ backgroundColor: isDark ? '#0B0F17' : '#CBD5E1', borderColor: c.border }}
            className="rounded-2xl border p-3"
          >
            <Text style={{ color: c.textTertiary }} className="text-[10px] font-semibold mb-2" numberOfLines={1}>
              Desktop Widget Preview · {widgetThemeStyle.label}
            </Text>
            <View
              style={{
                backgroundColor: widgetThemeStyle.bg,
                borderColor: draft.widgetTheme === 'light' ? '#CBD5E1' : `${widgetThemeStyle.accent}55`,
                borderWidth: 1,
                borderRadius: 18,
              }}
              className="p-3.5"
            >
              <View className="flex-row items-center justify-between mb-2.5">
                <Text
                  style={{ color: widgetThemeStyle.accent }}
                  className="text-[11px] font-extrabold tracking-wider uppercase flex-1 pr-2"
                  numberOfLines={1}
                >
                  {draft.widgetTitle || 'BIBLIO LIVE'}
                </Text>
                <Text
                  style={{ color: widgetSummary?.channelHealthy ? '#10B981' : '#F59E0B' }}
                  className="text-[10px] font-bold"
                >
                  {widgetSummary?.channelHealthy ? '● Live' : '● Standby'}
                </Text>
              </View>
              <View className="flex-row justify-between gap-2">
                {draft.widgetMetrics.map((m) => (
                  <View key={m} className="flex-1 min-w-0">
                    <Text
                      style={{ color: widgetThemeStyle.text }}
                      className="text-base font-extrabold"
                      numberOfLines={1}
                      adjustsFontSizeToFit
                      minimumFontScale={0.7}
                    >
                      {formatMetricValue(m)}
                    </Text>
                    <Text
                      style={{
                        color: draft.widgetTheme === 'light' ? '#64748B' : '#94A3B8',
                      }}
                      className="text-[10px] mt-0.5"
                      numberOfLines={1}
                    >
                      {formatMetricLabel(m)}
                    </Text>
                  </View>
                ))}
              </View>
              <Text
                style={{ color: draft.widgetTheme === 'light' ? '#475569' : '#94A3B8' }}
                className="text-[10px] mt-2.5 pt-2 border-t border-white/10"
                numberOfLines={1}
              >
                Tap opens: {WIDGET_TAP_OPTIONS.find((t) => t.id === draft.widgetTapAction)?.label} →
              </Text>
            </View>
          </View>
        )}
      </View>

      {/* ── Section 1: Outside-App Floating Pane ── */}
      <View
        style={{ backgroundColor: c.surface, borderColor: c.border, borderRadius: radius.lg }}
        className="p-4 border gap-4"
      >
        <View className="flex-row items-center gap-2">
          <Layers size={16} color={c.accent} />
          <Text style={{ color: c.textPrimary }} className="text-sm font-bold">
            Outside-App Floating Pill & Sheet
          </Text>
        </View>

        <View className="flex-row items-center justify-between">
          <View className="flex-1 pr-3">
            <Text style={{ color: c.textPrimary }} className="text-sm font-semibold">
              Display Biblio Over Other Apps
            </Text>
            <Text style={{ color: c.textSecondary }} className="text-xs mt-0.5">
              {Platform.OS === 'android'
                ? overlayPermGranted
                  ? 'Overlay permission granted · floats over WhatsApp & IG.'
                  : 'Turn on to grant Android overlay permission and float Ask Biblio.'
                : 'Available on Android APK builds (iOS uses Share Extension).'}
            </Text>
          </View>
          <Switch
            value={overlayEnabled}
            onValueChange={handleToggleOverlay}
            trackColor={{ false: c.border, true: c.accent }}
            thumbColor={c.surface}
          />
        </View>

        <View className="flex-row items-center justify-between pt-2 border-t" style={{ borderTopColor: c.border }}>
          <View className="flex-1 pr-3">
            <Text style={{ color: c.textPrimary }} className="text-xs font-semibold">
              Show Unanswered Count Badge
            </Text>
            <Text style={{ color: c.textTertiary }} className="text-[11px]">
              Display unread queue badge on the floating orb.
            </Text>
          </View>
          <Switch
            value={draft.showBadge}
            onValueChange={(v) => setDraft((p) => ({ ...p, showBadge: v }))}
            trackColor={{ false: c.border, true: c.accent }}
            thumbColor={c.surface}
          />
        </View>

        <View>
          <Text style={{ color: c.textSecondary }} className="text-xs font-semibold mb-2">
            Orb Screen Edge Preference
          </Text>
          <View className="flex-row flex-wrap gap-2">
            {DOCK_OPTIONS.map((opt) => {
              const active = draft.dockSide === opt.id;
              return (
                <Pressable
                  key={opt.id}
                  onPress={() => {
                    safeHaptics.impact();
                    setDraft((p) => ({ ...p, dockSide: opt.id }));
                  }}
                  style={{
                    backgroundColor: active ? c.accent : c.surfaceAlt,
                    borderColor: active ? c.accent : c.border,
                  }}
                  className="flex-1 min-w-[84px] py-2 px-2 rounded-xl border items-center"
                >
                  <Text style={{ color: active ? '#FFFFFF' : c.textPrimary }} className="text-xs font-bold" numberOfLines={1}>
                    {opt.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </View>

        <View>
          <Text style={{ color: c.textSecondary }} className="text-xs font-semibold mb-2">
            Floating Pane Accent
          </Text>
          <View className="flex-row flex-wrap gap-2">
            {ACCENT_OPTIONS.map((opt) => {
              const active = draft.overlayAccent === opt.id;
              return (
                <Pressable
                  key={opt.id}
                  onPress={() => {
                    safeHaptics.impact();
                    setDraft((p) => ({ ...p, overlayAccent: opt.id }));
                  }}
                  style={{
                    backgroundColor: active ? `${opt.color}22` : c.surfaceAlt,
                    borderColor: active ? opt.color : c.border,
                  }}
                  className="flex-1 min-w-[84px] py-2 px-2 rounded-xl border flex-row items-center justify-center gap-1.5"
                >
                  <View style={{ backgroundColor: opt.color }} className="w-2.5 h-2.5 rounded-full" />
                  <Text style={{ color: c.textPrimary }} className="text-xs font-bold" numberOfLines={1}>
                    {opt.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </View>

        <View>
          <Text style={{ color: c.textSecondary }} className="text-xs font-semibold mb-2">
            Tools Shown in Outside-App Sheet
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
                    borderColor: active ? c.accent : c.border,
                  }}
                  className="px-3 py-2 rounded-xl border flex-row items-center gap-1.5"
                >
                  <Icon size={13} color={active ? c.accent : c.textTertiary} />
                  <Text
                    style={{ color: active ? c.accent : c.textPrimary }}
                    className="text-xs font-bold"
                  >
                    {opt.label}
                  </Text>
                  {active && <Check size={12} color={c.accent} />}
                </Pressable>
              );
            })}
          </View>
        </View>
      </View>

      {/* ── Section 2: Gemini-Style Outside-App Training Rules ── */}
      <View
        style={{ backgroundColor: c.surface, borderColor: c.border, borderRadius: radius.lg }}
        className="p-4 border gap-3"
      >
        <View className="flex-row items-center gap-2">
          <Sliders size={16} color={c.accent} />
          <Text style={{ color: c.textPrimary }} className="text-sm font-bold">
            Outside-App Reply Training
          </Text>
        </View>
        <Text style={{ color: c.textSecondary }} className="text-xs leading-relaxed">
          Train how Biblio drafts replies when invoked over WhatsApp, Instagram, or Gmail. Saved rules take effect immediately on live screen reads.
        </Text>

        <TextInput
          multiline
          value={draft.customInstruction}
          onChangeText={(v) => setDraft((p) => ({ ...p, customInstruction: v }))}
          placeholder="e.g. Always keep replies warm, include our bank transfer option, never drop below Absolute Floor."
          placeholderTextColor={c.textTertiary}
          style={{
            backgroundColor: c.wellBg,
            borderColor: c.border,
            color: c.textPrimary,
            borderRadius: radius.sm,
            minHeight: 88,
            textAlignVertical: 'top',
          }}
          className="border px-3.5 py-2.5 text-xs leading-relaxed"
        />

        <View className="flex-row flex-wrap gap-1.5">
          {TRAINING_CHIPS.map((chip) => (
            <Pressable
              key={chip.label}
              onPress={() => appendTrainingSnippet(chip.snippet)}
              style={{ backgroundColor: c.surfaceAlt, borderColor: c.border }}
              className="px-2.5 py-1.5 rounded-lg border active:opacity-75"
            >
              <Text style={{ color: c.accent }} className="text-[11px] font-semibold">
                + {chip.label}
              </Text>
            </Pressable>
          ))}
        </View>
      </View>

      {/* ── Section 3: Desktop / Home Screen Widget Appearance & Content ── */}
      <View
        style={{ backgroundColor: c.surface, borderColor: c.border, borderRadius: radius.lg }}
        className="p-4 border gap-4"
      >
        <View className="flex-row items-center gap-2">
          <LayoutGrid size={16} color={c.accent} />
          <Text style={{ color: c.textPrimary }} className="text-sm font-bold">
            Desktop / Home Screen Widget
          </Text>
        </View>

        <View>
          <Text style={{ color: c.textSecondary }} className="text-xs font-semibold mb-1.5">
            Widget Header Label
          </Text>
          <TextInput
            value={draft.widgetTitle}
            onChangeText={(v) => setDraft((p) => ({ ...p, widgetTitle: v }))}
            maxLength={28}
            placeholder="BIBLIO LIVE"
            placeholderTextColor={c.textTertiary}
            style={{
              backgroundColor: c.wellBg,
              borderColor: c.border,
              color: c.textPrimary,
              borderRadius: radius.sm,
            }}
            className="border px-3.5 py-2.5 text-sm font-semibold"
          />
        </View>

        <View>
          <Text style={{ color: c.textSecondary }} className="text-xs font-semibold mb-2">
            Desktop Appearance Theme
          </Text>
          <View className="flex-row flex-wrap gap-2">
            {WIDGET_THEME_OPTIONS.map((t) => {
              const active = draft.widgetTheme === t.id;
              return (
                <Pressable
                  key={t.id}
                  onPress={() => {
                    safeHaptics.impact();
                    setDraft((p) => ({ ...p, widgetTheme: t.id }));
                  }}
                  style={{
                    backgroundColor: active ? c.accentSoft : c.surfaceAlt,
                    borderColor: active ? c.accent : c.border,
                  }}
                  className="flex-1 min-w-[84px] py-2 px-2 rounded-xl border items-center"
                >
                  <Text
                    style={{ color: active ? c.accent : c.textPrimary }}
                    className="text-xs font-bold"
                    numberOfLines={1}
                  >
                    {t.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </View>

        <View>
          <Text style={{ color: c.textSecondary }} className="text-xs font-semibold mb-2">
            Metrics Shown on Widget (Select 1–3)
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
                    borderColor: active ? c.accent : c.border,
                  }}
                  className="px-3 py-2 rounded-xl border flex-row items-center gap-1.5"
                >
                  <Text
                    style={{ color: active ? c.accent : c.textPrimary }}
                    className="text-xs font-bold"
                  >
                    {m.label}
                  </Text>
                  {active && <Check size={12} color={c.accent} />}
                </Pressable>
              );
            })}
          </View>
        </View>

        <View>
          <Text style={{ color: c.textSecondary }} className="text-xs font-semibold mb-2">
            Tap Widget Opens
          </Text>
          <View className="flex-row flex-wrap gap-2">
            {WIDGET_TAP_OPTIONS.map((opt) => {
              const active = draft.widgetTapAction === opt.id;
              return (
                <Pressable
                  key={opt.id}
                  onPress={() => {
                    safeHaptics.impact();
                    setDraft((p) => ({ ...p, widgetTapAction: opt.id }));
                  }}
                  style={{
                    backgroundColor: active ? c.accent : c.surfaceAlt,
                    borderColor: active ? c.accent : c.border,
                  }}
                  className="flex-1 min-w-[88px] py-2 px-2 rounded-xl border items-center"
                >
                  <Text
                    style={{ color: active ? '#FFFFFF' : c.textPrimary }}
                    className="text-xs font-bold text-center"
                    numberOfLines={1}
                  >
                    {opt.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </View>

        {Platform.OS === 'android' && (
          <Pressable
            onPress={handlePinWidget}
            style={{ backgroundColor: c.surfaceAlt, borderColor: c.border }}
            className="py-3 px-4 rounded-xl border flex-row items-center justify-center gap-2 active:opacity-80"
          >
            <ExternalLink size={15} color={c.accent} />
            <Text style={{ color: c.textPrimary }} className="text-xs font-bold">
              Place Widget on Desktop / Home Screen
            </Text>
          </Pressable>
        )}
      </View>

      {/* ── Primary Save CTA ── */}
      <Pressable
        onPress={handleSaveAll}
        disabled={updateConfig.isPending}
        style={{ backgroundColor: c.accent }}
        className="py-3.5 rounded-xl items-center justify-center flex-row gap-2 active:opacity-85 mb-6"
      >
        {updateConfig.isPending ? (
          <InlineLoadingDots color="#FFFFFF" />
        ) : (
          <>
            <ShieldCheck size={16} color="#FFFFFF" />
            <Text className="text-white font-bold text-sm">
              Save Outside-App & Widget Config
            </Text>
          </>
        )}
      </Pressable>
    </View>
  );
}
