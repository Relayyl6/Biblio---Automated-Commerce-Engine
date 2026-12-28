import { create } from 'zustand';
import { persist, createJSONStorage, type StateStorage } from 'zustand/middleware';
import { Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SecureStore from 'expo-secure-store';

import {
  clearAndroidWidgetData,
  stopAndroidFloatingOverlay,
  syncAndroidOverlayContext,
} from '../utils/nativeOverlayBridge';

// Store auth credentials in OS-encrypted SecureStore on iOS/Android (never plaintext AsyncStorage)
const secureAuthStorage: StateStorage = {
  getItem: async (name: string) => {
    if (Platform.OS === 'web') return AsyncStorage.getItem(name);
    try {
      const val = await SecureStore.getItemAsync(name);
      if (val !== null) return val;
      // One-time migration from legacy plaintext AsyncStorage key
      const legacy = await AsyncStorage.getItem(name);
      if (legacy !== null) {
        await SecureStore.setItemAsync(name, legacy);
        await AsyncStorage.removeItem(name);
        return legacy;
      }
      return null;
    } catch {
      return AsyncStorage.getItem(name);
    }
  },
  setItem: async (name: string, value: string) => {
    if (Platform.OS === 'web') {
      await AsyncStorage.setItem(name, value);
      return;
    }
    try {
      await SecureStore.setItemAsync(name, value);
      await AsyncStorage.removeItem(name).catch(() => {});
    } catch {
      await AsyncStorage.setItem(name, value);
    }
  },
  removeItem: async (name: string) => {
    if (Platform.OS !== 'web') {
      await SecureStore.deleteItemAsync(name).catch(() => {});
    }
    await AsyncStorage.removeItem(name).catch(() => {});
  },
};

const SENSITIVE_ASYNC_KEYS = [
  'REACT_QUERY_OFFLINE_CACHE',
  '@biblio_recent_searches',
  'dispatch_key_gokada',
  'dispatch_key_kwik',
  'dispatch_key_max',
  'ledger_provider',
  'ledger_acc_num',
  'ledger_bank_code',
  'ledger_acc_name',
  'dev_key_groq',
  'dev_key_twilio_sid',
  'dev_key_twilio_auth',
  'dev_key_paystack',
  'dev_key_africas_talking',
];

let logoutCacheCleaner: (() => void) | null = null;

export function registerLogoutCacheCleaner(fn: () => void) {
  logoutCacheCleaner = fn;
}

interface AuthState {
  merchantId: string | null;
  token: string | null;
  _hasHydrated: boolean;
  setAuth: (merchantId: string, token: string) => void;
  logout: () => void;
  setHasHydrated: (state: boolean) => void;
}

export const useAuthStore = create<AuthState>()(
  persist(
    (set) => ({
      merchantId: null,
      token: null,
      _hasHydrated: false,
      setAuth: (merchantId, token) => set({ merchantId, token }),
      logout: () => {
        set({ merchantId: null, token: null });
        try {
          logoutCacheCleaner?.();
        } catch {}
        syncAndroidOverlayContext({ apiUrl: '', merchantId: '', authToken: '' }).catch(() => {});
        stopAndroidFloatingOverlay().catch(() => {});
        clearAndroidWidgetData().catch(() => {});
        AsyncStorage.multiRemove(SENSITIVE_ASYNC_KEYS).catch(() => {});
      },
      setHasHydrated: (state) => set({ _hasHydrated: state }),
    }),
    {
      name: 'auth-storage',
      storage: createJSONStorage(() => secureAuthStorage),
      partialize: (state) => ({ merchantId: state.merchantId, token: state.token }),
      onRehydrateStorage: () => (_state, error) => {
        if (error) {
          console.error('Auth storage rehydration failed:', error);
        }
        useAuthStore.getState().setHasHydrated(true);
      },
    }
  )
);
