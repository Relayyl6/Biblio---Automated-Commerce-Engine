import React, { useEffect, useState } from 'react';
import '../global.css';
import { Stack } from 'expo-router';
import { View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { getSafeNotifications } from '../src/utils/safeNotifications';
import { useColorScheme } from 'nativewind';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { QueryClient } from '@tanstack/react-query';
import { PersistQueryClientProvider } from '@tanstack/react-query-persist-client';
import { createAsyncStoragePersister } from '@tanstack/query-async-storage-persister';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useThemeSync } from '../src/hooks/useThemeSync';
import { useAuthGate } from '../src/hooks/useAuthGate';
import { GlobalAlertModal } from '../src/components/GlobalAlertModal';
import { HomeSkeleton } from '../src/components/PulsingSkeleton';
import { FloatingBibloBubble } from '../src/components/FloatingBibloBubble';
import { AnimatedSplashScreen } from '../src/components/AnimatedSplashScreen';
import { colors } from '../theme';
import { useAuthStore, registerLogoutCacheCleaner } from '../src/store/authStore';
import { logPushNotificationToHistory } from '../src/utils/notificationLogger';

// Part 3 Caching Policy: ONLY user profile, preferences, and subscription/plan may be persisted offline.
// Orders, chats, messages, balances, finance, inventory, and leads are NEVER persisted.
const ALLOWED_OFFLINE_CACHE_KEYS = new Set([
  'merchantConfig',
  'merchantFeatures',
  'preferences',
  'subscription',
]);

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      gcTime: 1000 * 60 * 2, // 2 minutes in-memory default
      staleTime: 0, // Always revalidate live commerce data
      networkMode: 'offlineFirst',
      retry: (failureCount, error: any) => {
        // Do not retry on client auth or resource not found errors
        const status = error?.response?.status;
        if (status === 401 || status === 403 || status === 404) {
          return false;
        }
        return failureCount < 2;
      },
    },
    mutations: {
      networkMode: 'offlineFirst',
      retry: false,
    },
  },
});

registerLogoutCacheCleaner(() => {
  queryClient.clear();
});

const asyncStoragePersister = createAsyncStoragePersister({
  storage: AsyncStorage,
});

function BootSplash() {
  const { colorScheme } = useColorScheme();
  const c = colorScheme === 'dark' ? colors.dark : colors.light;
  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      <HomeSkeleton />
    </View>
  );
}

function RootNavigator() {
  useThemeSync();
  const { isReady } = useAuthGate();
  const merchantId = useAuthStore((state) => state.merchantId);
  const { colorScheme } = useColorScheme();
  const isDark = colorScheme === 'dark';
  const c = isDark ? colors.dark : colors.light;
  const [splashFinished, setSplashFinished] = useState(false);

  // Silently check, download & apply ready OTA updates on cold start in preview/production APK builds
  useEffect(() => {
    if (__DEV__) return;
    let cancelled = false;
    (async () => {
      try {
        const Updates = require('expo-updates');
        if (!Updates?.isEnabled) return;
        const check = await Updates.checkForUpdateAsync();
        if (cancelled || !check?.isAvailable) return;
        const fetched = await Updates.fetchUpdateAsync();
        if (!cancelled && fetched?.isNew) {
          await Updates.reloadAsync();
        }
      } catch {
        // Non-fatal on offline / Expo Go / web
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // Persist every incoming or tapped device push notification into backend Notification History
  useEffect(() => {
    if (!merchantId) return;
    let receivedSub: any = null;
    let responseSub: any = null;
    try {
      const Notifications = getSafeNotifications();
      receivedSub = Notifications.addNotificationReceivedListener?.((notification: any) => {
        const req = notification?.request;
        if (!req?.content) return;
        logPushNotificationToHistory(merchantId, {
          requestId: req.identifier,
          title: req.content.title || 'Biblo Alert',
          body: req.content.body || 'Notification received',
          channel: 'push',
          data: (req.content.data as Record<string, any>) || {},
          queryClient,
        });
      });

      responseSub = Notifications.addNotificationResponseReceivedListener?.((response: any) => {
        const req = response?.notification?.request;
        if (!req?.content) return;
        logPushNotificationToHistory(merchantId, {
          requestId: req.identifier,
          title: req.content.title || 'Biblo Alert',
          body: req.content.body || 'Notification opened',
          channel: 'push',
          data: (req.content.data as Record<string, any>) || {},
          queryClient,
        });
      });
    } catch {
      // Safe fallback on Web or environments lacking native notification listeners
    }
    return () => {
      try { receivedSub?.remove?.(); } catch {}
      try { responseSub?.remove?.(); } catch {}
    };
  }, [merchantId]);

  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      <StatusBar style={isDark ? 'light' : 'dark'} />
      {isReady && (
        <Stack
        screenOptions={{
          headerShown: false,
          contentStyle: { backgroundColor: c.bg },
          animation: 'slide_from_right',
          gestureEnabled: true,
        }}
      >
        <Stack.Screen name="(tabs)" options={{ headerShown: false, animation: 'fade' }} />
        <Stack.Screen name="suppliers" options={{ headerShown: false }} />
        <Stack.Screen name="crm" options={{ headerShown: false }} />
        <Stack.Screen name="chats" options={{ headerShown: false }} />
        <Stack.Screen name="chat/[id]" options={{ headerShown: false }} />
        <Stack.Screen name="finance" options={{ headerShown: false }} />
        <Stack.Screen name="settings" options={{ headerShown: false }} />
        <Stack.Screen name="settings/[panel]" options={{ headerShown: false }} />
        <Stack.Screen name="support" options={{ headerShown: false }} />
        <Stack.Screen name="notifications" options={{ headerShown: false }} />
        <Stack.Screen name="notification-history" options={{ headerShown: false }} />
        <Stack.Screen name="search" options={{ headerShown: false, animation: 'slide_from_bottom' }} />
        <Stack.Screen name="biblio-assistant" options={{ headerShown: false, animation: 'slide_from_bottom' }} />
        <Stack.Screen name="delete-account" options={{ headerShown: false }} />
        <Stack.Screen name="veto" options={{ headerShown: false }} />
        <Stack.Screen name="tokens" options={{ headerShown: false }} />
        <Stack.Screen name="login" options={{ headerShown: false, animation: 'fade' }} />
      </Stack>
      )}
      {!splashFinished && (
        <AnimatedSplashScreen
          isReady={isReady}
          onAnimationFinish={() => setSplashFinished(true)}
        />
      )}
      <GlobalAlertModal />
      <FloatingBibloBubble />
    </View>
  );
}

export default function RootLayout() {
  const { colorScheme } = useColorScheme();
  const c = colorScheme === 'dark' ? colors.dark : colors.light;

  return (
    <GestureHandlerRootView style={{ flex: 1, backgroundColor: c.bg }}>
      <SafeAreaProvider style={{ flex: 1, backgroundColor: c.bg }}>
        <PersistQueryClientProvider
          client={queryClient}
          persistOptions={{
            persister: asyncStoragePersister,
            maxAge: 1000 * 60 * 30, // 30-min max TTL for allowed profile/prefs/plan cache
            dehydrateOptions: {
              shouldDehydrateQuery: (query) =>
                query.state.status === 'success' &&
                ALLOWED_OFFLINE_CACHE_KEYS.has(String(query.queryKey[0] ?? '')),
            },
          }}
        >
          <RootNavigator />
        </PersistQueryClientProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}