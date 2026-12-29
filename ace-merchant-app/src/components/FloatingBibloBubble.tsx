import { useEffect, useState } from 'react';
import { AppState } from 'react-native';
import {
  getActiveApiUrl,
  hydrateCustomApiUrl,
  parseOutsideAppConfig,
  subscribeApiUrl,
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
 * - Syncs widget snapshot counts, home-screen widget customization, outside-app
 *   appearance prefs, and live Server URL / auth credentials to Android SharedPreferences
 *   so the external floating overlay always hits the exact backend URL saved in Settings.
 */
export function FloatingBibloBubble() {
  const merchantId = useAuthStore((s) => s.merchantId);
  const token = useAuthStore((s) => s.token);
  const [liveApiUrl, setLiveApiUrl] = useState<string | null>(null);
  const { data: merchantConfig } = useMerchantConfig();
  const { data: widgetSummary } = useWidgetSummary();

  useEffect(() => {
    let mounted = true;
    hydrateCustomApiUrl()
      .then((resolved) => {
        if (mounted) {
          setLiveApiUrl(resolved || getActiveApiUrl());
        }
      })
      .catch((err) => {
        if (__DEV__) {
          console.warn('[FloatingBibloBubble] hydrateCustomApiUrl failed:', err);
        }
        if (mounted) {
          setLiveApiUrl(getActiveApiUrl());
        }
      });
    const unsub = subscribeApiUrl((nextUrl) => {
      if (mounted && nextUrl) setLiveApiUrl(nextUrl);
    });
    const subApp = AppState.addEventListener('change', (state) => {
      if (state === 'active' && merchantId) {
        hydrateCustomApiUrl()
          .then((resolved) => {
            const url = resolved || getActiveApiUrl();
            if (mounted && url) setLiveApiUrl(url);
            syncAndroidOverlayContext({
              apiUrl: url,
              merchantId,
              authToken: token,
            }).catch((err) => {
              if (__DEV__) {
                console.warn('[FloatingBibloBubble] syncAndroidOverlayContext (active) failed:', err);
              }
            });
          })
          .catch((err) => {
            if (__DEV__) {
              console.warn('[FloatingBibloBubble] hydrateCustomApiUrl (active) failed:', err);
            }
          });
      }
    });
    return () => {
      mounted = false;
      unsub();
      subApp.remove();
    };
  }, [merchantId, token]);

  useEffect(() => {
    if (!merchantId || !liveApiUrl) return;
    syncAndroidOverlayContext({
      apiUrl: liveApiUrl,
      merchantId,
      authToken: token,
    }).catch((err) => {
      if (__DEV__) {
        console.warn('[FloatingBibloBubble] syncAndroidOverlayContext failed:', err);
      }
    });
  }, [merchantId, token, liveApiUrl]);

  useEffect(() => {
    if (!merchantConfig) return;
    const outsideConfig = parseOutsideAppConfig(merchantConfig.settings_preferences);
    syncOutsideAppAppearance({
      ...outsideConfig,
      overlayEnabled: Boolean(merchantConfig.floating_assistant_enabled),
    }).catch((err) => {
      if (__DEV__) {
        console.warn('[FloatingBibloBubble] syncOutsideAppAppearance failed:', err);
      }
    });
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
    }).catch((err) => {
      if (__DEV__) {
        console.warn('[FloatingBibloBubble] syncNativeWidgetSnapshot failed:', err);
      }
    });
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
