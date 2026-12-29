/**
 * Safe lazy loader for `expo-notifications`.
 *
 * In Expo Go / runtimes where `ExpoApplication` (pulled in by the root
 * `expo-notifications` barrel via `getExpoPushTokenAsync`) or another native
 * sub-module is unavailable, static top-level imports crash the app on boot.
 * This helper loads full `expo-notifications` inside try/catch and, when that
 * fails, falls back to the standalone notification submodules that do not touch
 * `ExpoApplication` (emitter, handler, permissions, scheduler, badge).
 */

type AnyFn = (...args: any[]) => any;

interface SafeNotificationsApi {
  addNotificationReceivedListener?: AnyFn;
  addNotificationResponseReceivedListener?: AnyFn;
  setNotificationHandler?: AnyFn;
  getPermissionsAsync?: AnyFn;
  requestPermissionsAsync?: AnyFn;
  scheduleNotificationAsync?: AnyFn;
  setBadgeCountAsync?: AnyFn;
}

let cachedApi: SafeNotificationsApi | null = null;

function hasExpoModule(name: string): boolean {
  try {
    const mods = (globalThis as any)?.expo?.modules;
    if (mods && typeof mods === 'object') {
      return Boolean(mods[name]);
    }
  } catch {
    // ignore
  }
  return true; // fall back to try/catch require when global proxy isn't inspecting JSI directly
}

export function getSafeNotifications(): SafeNotificationsApi {
  if (cachedApi) return cachedApi;

  const api: SafeNotificationsApi = {};

  // Only require the root barrel if ExpoApplication is registered (prevents LogBox crash)
  if (hasExpoModule('ExpoApplication')) {
    try {
      const full = require('expo-notifications');
      if (full) {
        cachedApi = full;
        return full;
      }
    } catch {
      // Fall through to individual submodules that don't require ExpoApplication
    }
  }

  try {
    if (hasExpoModule('ExpoNotificationsEmitter')) {
      const emitter = require('expo-notifications/build/NotificationsEmitter');
      api.addNotificationReceivedListener = emitter.addNotificationReceivedListener;
      api.addNotificationResponseReceivedListener = emitter.addNotificationResponseReceivedListener;
    }
  } catch {}

  try {
    if (hasExpoModule('ExpoNotificationsHandlerModule')) {
      const handler = require('expo-notifications/build/NotificationsHandler');
      api.setNotificationHandler = handler.setNotificationHandler;
    }
  } catch {}

  try {
    if (hasExpoModule('ExpoNotificationPermissionsModule')) {
      const perms = require('expo-notifications/build/NotificationPermissions');
      api.getPermissionsAsync = perms.getPermissionsAsync;
      api.requestPermissionsAsync = perms.requestPermissionsAsync;
    }
  } catch {}

  try {
    if (hasExpoModule('ExpoNotificationScheduler')) {
      const sched = require('expo-notifications/build/scheduleNotificationAsync');
      api.scheduleNotificationAsync = sched.scheduleNotificationAsync;
    }
  } catch {}

  try {
    if (hasExpoModule('ExpoBadgeModule')) {
      const badge = require('expo-notifications/build/setBadgeCountAsync');
      api.setBadgeCountAsync = badge.setBadgeCountAsync;
    }
  } catch {}

  cachedApi = api;
  return api;
}
