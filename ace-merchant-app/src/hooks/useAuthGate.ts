import { useEffect, useState } from 'react';
import { useRouter, useSegments } from 'expo-router';
import { useAuthStore } from '../store/authStore';

/**
 * Redirects to /login when logged out and back to / when logged in,
 * same behavior as before — but now returns `isReady` so the root
 * layout can hold a splash frame instead of flashing the wrong
 * screen for one tick while segments/auth settle on cold start.
 */
export function useAuthGate() {
  const merchantId = useAuthStore(state => state.merchantId);
  const token = useAuthStore(state => state.token);
  const hasHydrated = useAuthStore(state => state._hasHydrated);
  const segments = useSegments();
  const router = useRouter();
  const [isReady, setIsReady] = useState(false);

  useEffect(() => {
    // Wait until zustand persist rehydration from AsyncStorage finishes
    if (!hasHydrated) return;

    // Both login/signup and help/support are available unauthenticated
    const isPublicRoute = segments[0] === 'login' || segments[0] === 'support';
    const isAuthed = Boolean(merchantId && token);
    if (!isAuthed && !isPublicRoute) {
      router.replace('/login');
      return;
    }
    if (isAuthed && segments[0] === 'login') {
      router.replace('/');
      return;
    }
    setIsReady(true);
  }, [hasHydrated, merchantId, token, segments]);

  return { isReady };
}
