import { useEffect } from 'react';
import {
  API_URL,
  parseOutsideAppConfig,
  useMerchantConfig,
  useWidgetSummary,
} from '../api/client';
import { useAuthStore } from '../store/authStore';
import {
  syncAndroidOverlayContext,
  syncNativeWidgetSnapshot,
  syncOutsideAppAppearance,
} from '../utils/nativeOverlayBridge';

/**
 * Headless Native Sync Component:
 * - No floating pill is rendered inside the Biblio app itself (Assistant lives
 *   directly in-app via the Assistant screen, while the Gemini-style overlay is
 *   strictly for drawing OVER external apps like WhatsApp, Instagram, and Gmail).
 * - Syncs widget snapshot counts, home-screen widget customization, outside-app
 *   appearance prefs, and active backend/auth credentials to Android SharedPreferences.
 */
export function FloatingBibloBubble() {
  const merchantId = useAuthStore((s) => s.merchantId);
  const token = useAuthStore((s) => s.token);
  const { data: merchantConfig } = useMerchantConfig();
  const { data: widgetSummary } = useWidgetSummary();

  useEffect(() => {
    if (!merchantId) return;
    syncAndroidOverlayContext({
      apiUrl: API_URL,
      merchantId,
      authToken: token,
    }).catch(() => {});
  }, [merchantId, token]);

  useEffect(() => {
    if (!merchantConfig) return;
    const outsideConfig = parseOutsideAppConfig(merchantConfig.settings_preferences);
    syncOutsideAppAppearance({
      ...outsideConfig,
      overlayEnabled: Boolean(merchantConfig.floating_assistant_enabled),
    }).catch(() => {});
  }, [merchantConfig?.settings_preferences, merchantConfig?.floating_assistant_enabled]);

  useEffect(() => {
    if (!widgetSummary) return;
    syncNativeWidgetSnapshot({
      unansweredCount: widgetSummary.unansweredCustomersCount ?? 0,
      lowStockCount: widgetSummary.lowStockCount ?? 0,
      todayOrdersCount: widgetSummary.todayOrdersCount ?? 0,
      todayRevenueNgn: widgetSummary.todayRevenueNgn ?? 0,
      storeName: widgetSummary.storeName || merchantConfig?.name || 'Biblio',
      channelHealthy: Boolean(widgetSummary.channelHealthy),
    }).catch(() => {});
  }, [
    widgetSummary?.unansweredCustomersCount,
    widgetSummary?.lowStockCount,
    widgetSummary?.todayOrdersCount,
    widgetSummary?.todayRevenueNgn,
    widgetSummary?.storeName,
    widgetSummary?.channelHealthy,
    merchantConfig?.name,
  ]);

  return null;
}
