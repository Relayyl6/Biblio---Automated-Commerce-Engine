import { NativeModules, Platform } from 'react-native';

interface BibloOverlayNativeModule {
  hasOverlayPermission(): Promise<boolean>;
  requestOverlayPermission(): Promise<boolean>;
  isOverlayRunning(): Promise<boolean>;
  startOverlayService(unansweredCount: number, statusLabel?: string): Promise<boolean>;
  stopOverlayService(): Promise<boolean>;
  syncOverlayContext(apiUrl: string, merchantId: string, authToken: string): Promise<boolean>;
  syncOutsideAppAppearance?(configJson: string): Promise<boolean>;
  pinHomeWidget?(): Promise<{ supported: boolean; requested: boolean }>;
  syncWidgetSummary(
    unansweredCount: number,
    lowStockCount: number,
    channelHealthy: boolean,
  ): Promise<boolean>;
  syncWidgetSnapshot?(
    unansweredCount: number,
    lowStockCount: number,
    todayOrdersCount: number,
    todayRevenueNgn: number,
    storeName: string,
    channelHealthy: boolean,
  ): Promise<boolean>;
  clearWidgetData?(): Promise<boolean>;
}

const nativeMod: BibloOverlayNativeModule | undefined =
  Platform.OS === 'android' ? (NativeModules.BibloOverlayModule as BibloOverlayNativeModule | undefined) : undefined;

export function isNativeAndroidOverlayAvailable(): boolean {
  return Platform.OS === 'android' && Boolean(nativeMod);
}

export async function checkAndroidOverlayPermission(): Promise<{ available: boolean; granted: boolean }> {
  if (!nativeMod) {
    return { available: false, granted: false };
  }
  const granted = await nativeMod.hasOverlayPermission();
  return { available: true, granted: Boolean(granted) };
}

export async function requestAndroidOverlayPermission(): Promise<boolean> {
  if (!nativeMod) return false;
  return nativeMod.requestOverlayPermission();
}

export async function getAndroidOverlayRunning(): Promise<boolean> {
  if (!nativeMod) return false;
  return nativeMod.isOverlayRunning();
}

export async function syncAndroidOverlayContext(params: {
  apiUrl: string;
  merchantId?: string | null;
  authToken?: string | null;
}): Promise<boolean> {
  if (!nativeMod || typeof nativeMod.syncOverlayContext !== 'function') return false;
  return nativeMod.syncOverlayContext(
    params.apiUrl || '',
    params.merchantId || '',
    params.authToken || '',
  );
}

export async function startAndroidFloatingOverlay(
  unansweredCount: number,
  statusLabel?: string,
  authContext?: { apiUrl: string; merchantId?: string | null; authToken?: string | null },
): Promise<{ started: boolean; needsPermission?: boolean; unavailable?: boolean }> {
  if (!nativeMod) {
    return { started: false, unavailable: true };
  }
  if (authContext && typeof nativeMod.syncOverlayContext === 'function') {
    await nativeMod
      .syncOverlayContext(
        authContext.apiUrl || '',
        authContext.merchantId || '',
        authContext.authToken || '',
      )
      .catch(() => {});
  }
  const granted = await nativeMod.hasOverlayPermission();
  if (!granted) {
    await nativeMod.requestOverlayPermission();
    return { started: false, needsPermission: true };
  }
  const started = await nativeMod.startOverlayService(
    Math.max(0, Math.floor(unansweredCount)),
    statusLabel || 'Biblio',
  );
  return { started: Boolean(started) };
}

export async function stopAndroidFloatingOverlay(): Promise<boolean> {
  if (!nativeMod) return false;
  return nativeMod.stopOverlayService();
}

export async function syncOutsideAppAppearance(config: Record<string, any>): Promise<boolean> {
  if (!nativeMod || typeof nativeMod.syncOutsideAppAppearance !== 'function') return false;
  return nativeMod.syncOutsideAppAppearance(JSON.stringify(config || {}));
}

export async function pinAndroidHomeWidget(): Promise<{ supported: boolean; requested: boolean }> {
  if (!nativeMod || typeof nativeMod.pinHomeWidget !== 'function') {
    return { supported: false, requested: false };
  }
  try {
    return await nativeMod.pinHomeWidget();
  } catch {
    return { supported: false, requested: false };
  }
}

export async function syncNativeWidgetSummary(params: {
  unansweredCount: number;
  lowStockCount: number;
  channelHealthy: boolean;
}): Promise<boolean> {
  if (!nativeMod) return false;
  return nativeMod.syncWidgetSummary(
    Math.max(0, Math.floor(params.unansweredCount)),
    Math.max(0, Math.floor(params.lowStockCount)),
    Boolean(params.channelHealthy),
  );
}

export async function syncNativeWidgetSnapshot(params: {
  unansweredCount: number;
  lowStockCount: number;
  todayOrdersCount?: number;
  todayRevenueNgn?: number;
  storeName?: string;
  channelHealthy: boolean;
}): Promise<boolean> {
  if (!nativeMod) return false;
  if (typeof nativeMod.syncWidgetSnapshot === 'function') {
    return nativeMod.syncWidgetSnapshot(
      Math.max(0, Math.floor(params.unansweredCount)),
      Math.max(0, Math.floor(params.lowStockCount)),
      Math.max(0, Math.floor(params.todayOrdersCount || 0)),
      Math.max(0, Math.floor(params.todayRevenueNgn || 0)),
      params.storeName || 'Biblio',
      Boolean(params.channelHealthy),
    );
  }
  return syncNativeWidgetSummary(params);
}

export async function clearAndroidWidgetData(): Promise<void> {
  if (!nativeMod || typeof nativeMod.clearWidgetData !== 'function') return;
  try {
    await nativeMod.clearWidgetData();
  } catch (err) {
    if (__DEV__) {
      console.warn('[nativeOverlayBridge] clearWidgetData failed:', err);
    }
  }
}
