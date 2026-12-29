import axios from 'axios';
import Constants from 'expo-constants';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useAuthStore } from '../store/authStore';

// Dynamically extract the Metro packager host IP that the mobile device is connected to
function resolveApiUrl(): string {
  if (__DEV__) {
    const hostUri =
      Constants.expoConfig?.hostUri ||
      (Constants as any).manifest?.debuggerHost ||
      (Constants as any).manifest2?.extra?.expoClient?.hostUri;

    if (hostUri) {
      const ip = hostUri.split(':')[0];
      if (ip && ip !== 'localhost' && ip !== '127.0.0.1') {
        return `http://${ip}:3004`;
      }
    }

    if (process.env.EXPO_PUBLIC_API_URL) {
      return process.env.EXPO_PUBLIC_API_URL;
    }

    return 'http://localhost:3004';
  }

  return process.env.EXPO_PUBLIC_API_URL || 'https://api.biblio.africa';
}

export const DEFAULT_API_URL = resolveApiUrl();
export const API_URL_STORAGE_KEY = 'biblo_custom_api_url_v1';
export let API_URL = DEFAULT_API_URL;

export const api = axios.create({
  baseURL: API_URL,
  timeout: 15000,
  headers: {
    'Content-Type': 'application/json',
    'ngrok-skip-browser-warning': 'true',
  },
});

let apiUrlHydrated = false;
const apiUrlListeners = new Set<(url: string) => void>();

function notifyApiUrlListeners(url: string) {
  for (const listener of apiUrlListeners) {
    try {
      listener(url);
    } catch {}
  }
}

export function getActiveApiUrl(): string {
  return API_URL;
}

export function getApiBaseUrl(): string {
  return getActiveApiUrl() || DEFAULT_API_URL;
}

export function subscribeApiUrl(listener: (url: string) => void): () => void {
  apiUrlListeners.add(listener);
  return () => {
    apiUrlListeners.delete(listener);
  };
}

export function normalizeBackendUrl(raw: string): string {
  const trimmed = String(raw || '').trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  if (!/^https?:\/\//i.test(trimmed)) return `https://${trimmed}`;
  return trimmed;
}

export async function hydrateCustomApiUrl(): Promise<string> {
  if (apiUrlHydrated) return API_URL;
  apiUrlHydrated = true;
  try {
    const saved = await AsyncStorage.getItem(API_URL_STORAGE_KEY);
    if (saved && /^https?:\/\//i.test(saved)) {
      API_URL = saved;
      api.defaults.baseURL = saved;
      notifyApiUrlListeners(saved);
    }
  } catch {}
  return API_URL;
}

export async function setCustomApiUrl(rawUrl: string | null): Promise<string> {
  const normalized = rawUrl ? normalizeBackendUrl(rawUrl) : '';
  if (!normalized) {
    API_URL = DEFAULT_API_URL;
    api.defaults.baseURL = DEFAULT_API_URL;
    await AsyncStorage.removeItem(API_URL_STORAGE_KEY).catch(() => {});
    notifyApiUrlListeners(API_URL);
    return API_URL;
  }
  API_URL = normalized;
  api.defaults.baseURL = normalized;
  await AsyncStorage.setItem(API_URL_STORAGE_KEY, normalized).catch(() => {});
  notifyApiUrlListeners(API_URL);
  return API_URL;
}

export async function testBackendHealth(rawUrl: string): Promise<{ ok: boolean; url: string; detail: string }> {
  const url = normalizeBackendUrl(rawUrl) || API_URL;
  try {
    const res = await fetch(`${url}/health`, {
      headers: { 'ngrok-skip-browser-warning': 'true' },
    });
    if (res.ok) return { ok: true, url, detail: `Connected (${res.status})` };
    return { ok: false, url, detail: `Server responded HTTP ${res.status}` };
  } catch (err: any) {
    return { ok: false, url, detail: err?.message || 'Could not reach server' };
  }
}

void hydrateCustomApiUrl();

// Intercept requests to dynamically inject the active auth token (never log sensitive payloads or forge x-admin-key)
api.interceptors.request.use(async (config) => {
  if (!apiUrlHydrated) {
    await hydrateCustomApiUrl();
  }
  config.baseURL = API_URL;
  if (__DEV__) {
    console.log(`[Biblio-API-Req] -> ${config.method?.toUpperCase()} ${config.url}`);
  }
  const { token } = useAuthStore.getState();
  if (token) {
    config.headers['Authorization'] = `Bearer ${token}`;
  }
  return config;
}, (error) => {
  return Promise.reject(error);
});

// Intercept responses to handle 401 Unauthorized session invalidation
api.interceptors.response.use(
  (response) => {
    if (__DEV__) {
      console.log(`[Biblio-API-Res] <- ${response.status} ${response.config.url}`);
    }
    return response;
  },
  (error) => {
    const status = error?.response?.status;
    if (__DEV__) {
      console.warn(`[Biblio-API-Res-Error] <- ${status || 'ERR'} ${error.config?.url}`);
    }
    if (status === 401) {
      const { token, logout } = useAuthStore.getState();
      if (token) {
        logout();
      }
    }
    return Promise.reject(error);
  }
);

// --- TELEMETRY / PULSE ---
export const usePulseData = () => {
  const merchantId = useAuthStore((state) => state.merchantId);
  return useQuery({
    queryKey: ['pulse', merchantId],
    queryFn: async () => {
      const res = await api.get('/telemetry/dashboard');
      return res.data;
    },
    enabled: !!merchantId,
  });
};

// --- PRODUCTS / CRM ---
export const useProducts = () => {
  const merchantId = useAuthStore((state) => state.merchantId);
  return useQuery({
    queryKey: ['products', merchantId],
    queryFn: async () => {
      try {
        const res = await api.get(`/merchants/${merchantId}/products`);
        return Array.isArray(res.data) ? res.data : [];
      } catch (e) {
        return [];
      }
    },
    enabled: !!merchantId,
    initialData: [],
  });
};

export const useAddProduct = () => {
  const queryClient = useQueryClient();
  const merchantId = useAuthStore((state) => state.merchantId);
  return useMutation({
    mutationFn: async (data: any) => {
      const res = await api.post(`/merchants/${merchantId}/products`, data);
      return res.data;
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['products', merchantId] }),
  });
};

export const useDeleteProduct = () => {
  const queryClient = useQueryClient();
  const merchantId = useAuthStore((state) => state.merchantId);
  return useMutation({
    mutationFn: async (sku: string) => {
      const res = await api.delete(`/merchants/${encodeURIComponent(merchantId || '')}/products/${encodeURIComponent(sku)}`);
      return res.data;
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['products', merchantId] }),
  });
};

export const useUpdateProduct = () => {
  const queryClient = useQueryClient();
  const merchantId = useAuthStore((state) => state.merchantId);
  return useMutation({
    mutationFn: async ({
      sku,
      ...data
    }: {
      sku: string;
      name?: string;
      price?: number;
      floor?: number;
      floorPrice?: number;
      stock?: number;
      category?: string;
      description?: string;
      imageUrl?: string;
      active?: boolean;
    }) => {
      const res = await api.patch(`/merchants/${encodeURIComponent(merchantId || '')}/products/${encodeURIComponent(sku)}`, data);
      return res.data;
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['products', merchantId] }),
  });
};

export const useSyncWhatsAppCatalog = () => {
  const queryClient = useQueryClient();
  const merchantId = useAuthStore((state) => state.merchantId);
  return useMutation({
    mutationFn: async () => {
      const res = await api.post(`/merchants/${merchantId}/catalog-sync`);
      return res.data;
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['products', merchantId] }),
  });
};

// --- VENDOR CONFIG (Allowed offline cache: profile, preferences & plan) ---
export const useMerchantConfig = () => {
  const merchantId = useAuthStore((state) => state.merchantId);
  return useQuery({
    queryKey: ['merchantConfig', merchantId],
    queryFn: async () => {
      const res = await api.get(`/merchants/${merchantId}`);
      return res.data;
    },
    enabled: !!merchantId,
    staleTime: 1000 * 60 * 3,
    gcTime: 1000 * 60 * 30,
  });
};

export const useUpdateMerchantConfig = () => {
  const queryClient = useQueryClient();
  const merchantId = useAuthStore((state) => state.merchantId);

  return useMutation({
    mutationFn: async (data: any) => {
      const res = await api.patch(`/merchants/${merchantId}`, data);
      return res.data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['merchantConfig', merchantId] });
      queryClient.invalidateQueries({ queryKey: ['widgetSummary', merchantId] });
    },
  });
};

export const useUploadProfilePhoto = () => {
  const queryClient = useQueryClient();
  const merchantId = useAuthStore((state) => state.merchantId);
  return useMutation({
    mutationFn: async (imageBase64: string) => {
      const res = await api.post(`/merchants/${merchantId}/profile-photo`, { imageBase64 }, { timeout: 45000 });
      return res.data as { ok: boolean; profilePhotoUrl: string; version: number };
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['merchantConfig', merchantId] });
    },
  });
};

export const useDeleteProfilePhoto = () => {
  const queryClient = useQueryClient();
  const merchantId = useAuthStore((state) => state.merchantId);
  return useMutation({
    mutationFn: async () => {
      const res = await api.delete(`/merchants/${merchantId}/profile-photo`);
      return res.data as { ok: boolean };
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['merchantConfig', merchantId] });
    },
  });
};

export const useRecordConsent = () => {
  const merchantId = useAuthStore((state) => state.merchantId);
  return useMutation({
    mutationFn: async (payload: {
      consentType: 'quick_connect_tos' | 'marketing_email' | 'terms' | 'privacy' | 'ai_data_aggregation';
      consentVersion?: string;
      granted?: boolean;
      metadata?: Record<string, unknown>;
    }) => {
      const res = await api.post(`/merchants/${merchantId}/consent`, payload);
      return res.data;
    },
  });
};

// --- CHATS / INBOX ---
export const useChats = () => {
  const merchantId = useAuthStore((state) => state.merchantId);
  return useQuery({
    queryKey: ['chats', merchantId],
    queryFn: async () => {
      try {
        const res = await api.get(`/merchants/${merchantId}/chats`);
        return Array.isArray(res.data) ? res.data : [];
      } catch (e) {
        return [];
      }
    },
    enabled: !!merchantId,
    initialData: [],
  });
};
// --- CUSTOMERS ---
export const useCustomers = () => {
  const merchantId = useAuthStore((state) => state.merchantId);
  return useQuery({
    queryKey: ['customers', merchantId],
    queryFn: async () => {
      try {
        const res = await api.get(`/merchants/${merchantId}/customers`);
        return Array.isArray(res.data) ? res.data : [];
      } catch (e) {
        return [];
      }
    },
    enabled: !!merchantId,
    initialData: [],
  });
};

export const useAddCustomer = () => {
  const merchantId = useAuthStore((state) => state.merchantId);
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (customerId: string) => {
      const res = await api.post(`/merchants/${merchantId}/customers`, { customerId });
      return res.data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['customers', merchantId] });
    },
  });
};

// --- INBOX ---
export const useInbox = () => {
  const merchantId = useAuthStore((state) => state.merchantId);
  return useQuery({
    queryKey: ['inboxCards', merchantId],
    queryFn: async () => {
      try {
        const res = await api.get(`/merchants/${merchantId}/inbox`);
        if (Array.isArray(res.data)) {
          return res.data;
        }
        if (res.data && Array.isArray((res.data as any).cards)) {
          return (res.data as any).cards;
        }
        return [];
      } catch (err) {
        console.warn('Failed to fetch inbox cards:', err);
        return [];
      }
    },
    enabled: !!merchantId,
    initialData: [],
  });
};

export const useExecuteInboxAction = () => {
  const queryClient = useQueryClient();
  const merchantId = useAuthStore((state) => state.merchantId);
  return useMutation({
    mutationFn: async ({ cardId, action, payload }: { cardId: string, action: 'approve' | 'reject' | 'snooze' | 'unsnooze', payload?: any }) => {
      const res = await api.post(`/merchants/${encodeURIComponent(merchantId || '')}/inbox/${encodeURIComponent(cardId)}/execute`, { action, payload });
      return res.data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['inboxCards', merchantId] });
    },
  });
};

export const useSeedInboxCards = () => {
  const queryClient = useQueryClient();
  const merchantId = useAuthStore((state) => state.merchantId);
  return useMutation({
    mutationFn: async () => {
      const res = await api.post(`/merchants/${merchantId}/inbox/sample`);
      return res.data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['inboxCards', merchantId] });
    },
  });
};

export const useFinanceData = () => {
  const merchantId = useAuthStore((state) => state.merchantId);
  return useQuery({
    queryKey: ['finance', merchantId],
    queryFn: async () => {
      const res = await api.get(`/merchants/${merchantId}/finance`);
      return res.data;
    },
    enabled: !!merchantId,
  });
};

export interface QuarantineRecord {
  id: string;
  merchant_id: string;
  contact_raw_phone: string;
  sender_name: string | null;
  trigger_message: string;
  confidence_score: number;
  intent_detected: string;
  status: string;
  expires_at: string;
  created_at: string;
}

export const useQuarantineChats = () => {
  const merchantId = useAuthStore((state) => state.merchantId);
  return useQuery<QuarantineRecord[]>({
    queryKey: ['quarantineChats', merchantId],
    queryFn: async () => {
      if (!merchantId) return [];
      const res = await api.get(`/merchants/${merchantId}/quarantine`);
      return Array.isArray(res.data) ? res.data : [];
    },
    enabled: !!merchantId,
    refetchInterval: 5000,
  });
};

export const useResolveQuarantine = () => {
  const merchantId = useAuthStore((state) => state.merchantId);
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({
      quarantineId,
      action,
      draftText,
    }: {
      quarantineId: string;
      action: 'reply_as_biblio' | 'draft_for_me' | 'ignore';
      draftText?: string;
    }) => {
      const res = await api.post(`/merchants/${encodeURIComponent(merchantId || '')}/quarantine/${encodeURIComponent(quarantineId)}/resolve`, {
        action,
        draftText,
      });
      return res.data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['quarantineChats', merchantId] });
      queryClient.invalidateQueries({ queryKey: ['agentMessages', merchantId] });
      queryClient.invalidateQueries({ queryKey: ['inboxCards', merchantId] });
    },
  });
};


export function useSearchData(id: string, q: string) {
  return useQuery({
    queryKey: ['search', id, q],
    queryFn: async () => {
      try {
        if (!q || q.length < 2) return [];
        const { data } = await api.get(`/merchants/${encodeURIComponent(id)}/search?q=${encodeURIComponent(q)}`);
        return Array.isArray(data) ? data : [];
      } catch (e) {
        return [];
      }
    },
    enabled: !!id && q.length >= 2,
    initialData: [],
  });
}


export const useChatDetails = (customerId: string) => {
  const merchantId = useAuthStore((state) => state.merchantId);
  return useQuery({
    queryKey: ['chat', merchantId, customerId],
    queryFn: async () => {
      const res = await api.get(`/merchants/${encodeURIComponent(merchantId || '')}/chats/${encodeURIComponent(customerId)}`);
      return res.data;
    },
    enabled: !!merchantId && !!customerId,
  });
};

export const useTakeoverChat = () => {
  const merchantId = useAuthStore((state) => state.merchantId);
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (customerId: string) => {
      const res = await api.post(
        `/merchants/${encodeURIComponent(merchantId || '')}/chats/${encodeURIComponent(customerId)}/takeover`,
        {},
      );
      return res.data;
    },
    onSuccess: (_data, customerId) => {
      queryClient.invalidateQueries({ queryKey: ['chat', merchantId, customerId] });
      queryClient.invalidateQueries({ queryKey: ['chats', merchantId] });
    },
  });
};

export const useReleaseTakeoverChat = () => {
  const merchantId = useAuthStore((state) => state.merchantId);
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (customerId: string) => {
      const res = await api.post(
        `/merchants/${encodeURIComponent(merchantId || '')}/chats/${encodeURIComponent(customerId)}/release-takeover`,
        {},
      );
      return res.data;
    },
    onSuccess: (_data, customerId) => {
      queryClient.invalidateQueries({ queryKey: ['chat', merchantId, customerId] });
      queryClient.invalidateQueries({ queryKey: ['chats', merchantId] });
    },
  });
};

export const useUpdateChatMeta = () => {
  const merchantId = useAuthStore((state) => state.merchantId);
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({
      customerId,
      pinned,
      muted,
      archived,
      customLabel,
      read,
    }: {
      customerId: string;
      pinned?: boolean;
      muted?: boolean;
      archived?: boolean;
      customLabel?: string | null;
      read?: boolean;
    }) => {
      const res = await api.patch(
        `/merchants/${encodeURIComponent(merchantId || '')}/chats/${encodeURIComponent(customerId)}/meta`,
        { pinned, muted, archived, customLabel, read },
      );
      return res.data;
    },
    onSuccess: (_data, vars) => {
      queryClient.invalidateQueries({ queryKey: ['chats', merchantId] });
      queryClient.invalidateQueries({ queryKey: ['chat', merchantId, vars.customerId] });
    },
  });
};

export const useDraftChatReply = () => {
  const merchantId = useAuthStore((state) => state.merchantId);
  return useMutation({
    mutationFn: async ({ customerId, tone }: { customerId: string; tone?: 'friendly' | 'firm' | 'closing' | 'pidgin' }) => {
      const res = await api.post(
        `/merchants/${encodeURIComponent(merchantId || '')}/chats/${encodeURIComponent(customerId)}/ai-draft`,
        { tone: tone || 'friendly' },
      );
      return res.data as { ok: boolean; draft: string; engine?: string };
    },
  });
};

export const useAddChatNote = () => {
  const merchantId = useAuthStore((state) => state.merchantId);
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ customerId, note }: { customerId: string; note: string }) => {
      const res = await api.post(
        `/merchants/${encodeURIComponent(merchantId || '')}/chats/${encodeURIComponent(customerId)}/notes`,
        { note },
      );
      return res.data;
    },
    onSuccess: (_data, vars) => {
      queryClient.invalidateQueries({ queryKey: ['chat', merchantId, vars.customerId] });
    },
  });
};

export const useSendChatMessage = () => {
  const merchantId = useAuthStore((state) => state.merchantId);
  return useMutation({
    mutationFn: async ({ customerId, text }: { customerId: string, text: string }) => {
      const res = await api.post(`/merchants/${encodeURIComponent(merchantId || '')}/chats/${encodeURIComponent(customerId)}/send`, { text });
      return res.data;
    }
  });
};

// --- SUPPLIERS / PROCUREMENT NODES ---
export const useSuppliers = () => {
  const merchantId = useAuthStore((state) => state.merchantId);
  return useQuery({
    queryKey: ['suppliers', merchantId],
    queryFn: async () => {
      try {
        const res = await api.get(`/merchants/${merchantId}/suppliers`);
        return Array.isArray(res.data) ? res.data : [];
      } catch (e) {
        return [];
      }
    },
    enabled: !!merchantId,
    initialData: [],
  });
};

export const useAddSupplier = () => {
  const queryClient = useQueryClient();
  const merchantId = useAuthStore((state) => state.merchantId);
  return useMutation({
    mutationFn: async (data: any) => {
      const res = await api.post(`/merchants/${merchantId}/suppliers`, data);
      return res.data;
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['suppliers', merchantId] }),
  });
};

export const useUpdateSupplier = () => {
  const queryClient = useQueryClient();
  const merchantId = useAuthStore((state) => state.merchantId);
  return useMutation({
    mutationFn: async ({ id, ...data }: any) => {
      const res = await api.patch(`/merchants/${encodeURIComponent(merchantId || '')}/suppliers/${encodeURIComponent(id)}`, data);
      return res.data;
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['suppliers', merchantId] }),
  });
};

export const useDeleteSupplier = () => {
  const queryClient = useQueryClient();
  const merchantId = useAuthStore((state) => state.merchantId);
  return useMutation({
    mutationFn: async (id: string) => {
      const res = await api.delete(`/merchants/${encodeURIComponent(merchantId || '')}/suppliers/${encodeURIComponent(id)}`);
      return res.data;
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['suppliers', merchantId] }),
  });
};

export const usePairWhatsApp = () => {
  const merchantId = useAuthStore((state) => state.merchantId);
  return useMutation({
    mutationFn: async (phoneNumber: string) => {
      const res = await api.post('/pair', { phoneNumber, merchantId }, { timeout: 35000 });
      return res.data;
    }
  });
};

export const useDisconnectWhatsApp = () => {
  const queryClient = useQueryClient();
  const merchantId = useAuthStore((state) => state.merchantId);
  return useMutation({
    mutationFn: async (vendorId?: string) => {
      const targetId = vendorId || merchantId;
      const res = await api.post(`/vendors/${targetId}/disconnect`);
      return res.data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['vendorStatus', merchantId] });
      queryClient.invalidateQueries({ queryKey: ['statusSettings', merchantId] });
    },
  });
};

// --- WHATSAPP STATUS AUTOMATION & SMART RANKING ---
export const useStatusSettings = () => {
  const merchantId = useAuthStore((state) => state.merchantId);
  return useQuery({
    queryKey: ['statusSettings', merchantId],
    queryFn: async () => {
      const res = await api.get(`/merchants/${merchantId}/status-settings`);
      return res.data;
    },
    enabled: !!merchantId,
  });
};

export const useUpdateStatusSettings = () => {
  const queryClient = useQueryClient();
  const merchantId = useAuthStore((state) => state.merchantId);
  return useMutation({
    mutationFn: async (data: {
      autoStatusEnabled?: boolean;
      postingFrequencyHours?: number;
      approveBeforePost?: boolean;
      statusStrategy?: 'balanced' | 'margin_priority' | 'velocity_priority' | 'freshness';
      marginWeight?: number;
      velocityWeight?: number;
    }) => {
      const res = await api.patch(`/merchants/${merchantId}/status-settings`, data);
      return res.data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['statusSettings', merchantId] });
      queryClient.invalidateQueries({ queryKey: ['statusCandidates', merchantId] });
    },
  });
};

export interface StatusCandidate {
  sku: string;
  name: string;
  price: number;
  image_url?: string;
  margin_pct: number;
  recent_sales_velocity: number;
  promotion_score: number;
  last_posted_at?: string;
}

export interface StatusCandidatesResponse {
  ok: boolean;
  candidates: StatusCandidate[];
  strategy?: string;
  marginWeight?: number;
  velocityWeight?: number;
}

export const useStatusCandidates = (limit = 5) => {
  const merchantId = useAuthStore((state) => state.merchantId);
  return useQuery<StatusCandidatesResponse>({
    queryKey: ['statusCandidates', merchantId, limit],
    queryFn: async () => {
      try {
        const res = await api.get(`/merchants/${merchantId}/status-candidates?limit=${limit}`);
        if (res.data && Array.isArray(res.data.candidates)) {
          return res.data;
        }
        if (Array.isArray(res.data)) {
          return { ok: true, candidates: res.data };
        }
        return { ok: true, candidates: [] };
      } catch (e) {
        return { ok: false, candidates: [] };
      }
    },
    enabled: !!merchantId,
    initialData: { ok: true, candidates: [] },
  });
};

export const usePostStatusNow = () => {
  const queryClient = useQueryClient();
  const merchantId = useAuthStore((state) => state.merchantId);
  return useMutation({
    mutationFn: async (sku?: string) => {
      const res = await api.post(`/merchants/${merchantId}/status-post-now`, { sku });
      return res.data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['statusCandidates', merchantId] });
      queryClient.invalidateQueries({ queryKey: ['statusLog', merchantId] });
    },
  });
};

export const useStatusLog = (limit = 10) => {
  const merchantId = useAuthStore((state) => state.merchantId);
  return useQuery({
    queryKey: ['statusLog', merchantId, limit],
    queryFn: async () => {
      try {
        const res = await api.get(`/merchants/${merchantId}/status-log?limit=${limit}`);
        return Array.isArray(res.data) ? res.data : [];
      } catch (e) {
        return [];
      }
    },
    enabled: !!merchantId,
    initialData: [],
  });
};

// --- NOTIFICATION HISTORY & AUDIT PIPELINE ---
export interface NotificationEvent {
  id: string;
  title: string;
  body: string;
  channel: 'whatsapp' | 'push' | 'sms' | 'in-app';
  status: 'delivered' | 'pending' | 'failed';
  timestamp: string;
  metadata?: Record<string, any>;
}

export const useNotificationHistory = (limit = 50) => {
  const merchantId = useAuthStore((state) => state.merchantId);
  return useQuery({
    queryKey: ['notificationHistory', merchantId, limit],
    queryFn: async (): Promise<{ ok: boolean; count: number; events: NotificationEvent[] }> => {
      const res = await api.get(`/merchants/${merchantId}/notification-history?limit=${limit}`);
      return res.data;
    },
    enabled: !!merchantId,
  });
};

export const useClearNotificationHistory = () => {
  const queryClient = useQueryClient();
  const merchantId = useAuthStore((state) => state.merchantId);
  return useMutation({
    mutationFn: async () => {
      const res = await api.delete(`/merchants/${merchantId}/notification-history`);
      return res.data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['notificationHistory', merchantId] });
    },
  });
};

// --- SUPPORT TICKETING PIPELINE ---
export interface SupportTicketInput {
  subject: string;
  message: string;
  priority?: 'low' | 'normal' | 'high' | 'urgent';
  category?: string;
}

export const useSubmitSupportTicket = () => {
  const merchantId = useAuthStore((state) => state.merchantId);
  return useMutation({
    mutationFn: async (data: SupportTicketInput) => {
      const res = await api.post(`/merchants/${merchantId}/support-tickets`, data);
      return res.data;
    },
  });
};

export const useSupportTickets = () => {
  const merchantId = useAuthStore((state) => state.merchantId);
  return useQuery({
    queryKey: ['supportTickets', merchantId],
    queryFn: async () => {
      try {
        const res = await api.get(`/merchants/${merchantId}/support-tickets`);
        return Array.isArray(res.data?.tickets) ? res.data.tickets : Array.isArray(res.data) ? res.data : [];
      } catch (e) {
        return [];
      }
    },
    enabled: !!merchantId,
    initialData: [],
  });
};

export interface AgentMessage {
  id: string;
  channel: 'whatsapp' | 'in_app';
  sender_role: 'vendor' | 'agent' | 'system';
  content: string;
  metadata?: any;
  created_at: string;
}

export interface AgentSession {
  id: string;
  title: string;
  summary?: string | null;
  is_pinned?: boolean;
  message_count?: number;
  last_message_at?: string;
  created_at?: string;
}

export interface MerchantMemoryItem {
  id: string;
  category: 'preference' | 'restock_pattern' | 'pricing_rule' | 'customer_habit' | 'schedule' | 'store_fact';
  fact: string;
  confidence: number;
  source_session_id?: string | null;
  created_at?: string;
  updated_at?: string;
}

export const useAgentSessions = () => {
  const merchantId = useAuthStore((state) => state.merchantId);
  return useQuery<{ ok: boolean; sessions: AgentSession[]; legacyCount: number }>({
    queryKey: ['agentSessions', merchantId],
    queryFn: async () => {
      if (!merchantId) return { ok: false, sessions: [], legacyCount: 0 };
      try {
        const res = await api.get(`/merchants/${merchantId}/agent-sessions`);
        return res.data;
      } catch {
        return { ok: false, sessions: [], legacyCount: 0 };
      }
    },
    enabled: !!merchantId,
    staleTime: 10000,
  });
};

export const useCreateAgentSession = () => {
  const merchantId = useAuthStore((state) => state.merchantId);
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (title?: string) => {
      const res = await api.post(`/merchants/${merchantId}/agent-sessions`, { title: title || 'New Chat' });
      return res.data as { ok: boolean; session: AgentSession };
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['agentSessions', merchantId] });
    },
  });
};

export const useRenameAgentSession = () => {
  const merchantId = useAuthStore((state) => state.merchantId);
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ sessionId, title, isPinned }: { sessionId: string; title?: string; isPinned?: boolean }) => {
      const res = await api.patch(`/merchants/${merchantId}/agent-sessions/${encodeURIComponent(sessionId)}`, { title, isPinned });
      return res.data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['agentSessions', merchantId] });
    },
  });
};

export const useDeleteAgentSession = () => {
  const merchantId = useAuthStore((state) => state.merchantId);
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (sessionId: string) => {
      const res = await api.delete(`/merchants/${merchantId}/agent-sessions/${encodeURIComponent(sessionId)}`);
      return res.data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['agentSessions', merchantId] });
      queryClient.invalidateQueries({ queryKey: ['agentMessages', merchantId] });
    },
  });
};

export const useMerchantMemories = () => {
  const merchantId = useAuthStore((state) => state.merchantId);
  return useQuery<{ ok: boolean; memories: MerchantMemoryItem[]; count: number }>({
    queryKey: ['merchantMemories', merchantId],
    queryFn: async () => {
      if (!merchantId) return { ok: false, memories: [], count: 0 };
      try {
        const res = await api.get(`/merchants/${merchantId}/memories`);
        return res.data;
      } catch {
        return { ok: false, memories: [], count: 0 };
      }
    },
    enabled: !!merchantId,
    staleTime: 10000,
  });
};

export const useAddMerchantMemory = () => {
  const merchantId = useAuthStore((state) => state.merchantId);
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ category, fact }: { category: MerchantMemoryItem['category']; fact: string }) => {
      const res = await api.post(`/merchants/${merchantId}/memories`, { category, fact });
      return res.data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['merchantMemories', merchantId] });
    },
  });
};

export const useDeleteMerchantMemory = () => {
  const merchantId = useAuthStore((state) => state.merchantId);
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (memoryId: string) => {
      const res = await api.delete(`/merchants/${merchantId}/memories/${encodeURIComponent(memoryId)}`);
      return res.data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['merchantMemories', merchantId] });
    },
  });
};

export const useAgentMessages = (sessionId?: string | null) => {
  const merchantId = useAuthStore((state) => state.merchantId);
  const effectiveSession = sessionId || 'all';
  return useQuery<AgentMessage[]>({
    queryKey: ['agentMessages', merchantId, effectiveSession],
    queryFn: async () => {
      if (!merchantId) return [];
      try {
        const qs = sessionId ? `?sessionId=${encodeURIComponent(sessionId)}` : '';
        const res = await api.get(`/merchants/${merchantId}/agent-messages${qs}`);
        return Array.isArray(res.data) ? res.data : [];
      } catch {
        // Avoid throwing into repeated loading/skeleton retries on transient tunnel blips
        return [];
      }
    },
    enabled: !!merchantId,
    staleTime: 5000,
    refetchInterval: 8000,
    refetchIntervalInBackground: false,
    placeholderData: (previousData) => previousData,
  });
};

export interface AgentStepProgress {
  id: string;
  label: string;
  status: 'running' | 'done';
  toolName?: string;
  ts: number;
}

export const fetchAgentTurnProgress = async (
  merchantId: string,
  turnId: string
): Promise<{ steps: AgentStepProgress[]; draftText?: string; done: boolean; reply?: string }> => {
  const res = await api.get(
    `/merchants/${merchantId}/agent-messages/progress/${encodeURIComponent(turnId)}`
  );
  return res.data;
};

export const useSendAgentMessage = () => {
  const merchantId = useAuthStore((state) => state.merchantId);
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({
      text,
      imageUrl,
      imageBase64,
      attachmentType,
      turnId,
      sessionId,
    }: {
      text?: string;
      imageUrl?: string;
      imageBase64?: string;
      attachmentType?: string;
      turnId?: string;
      sessionId?: string | null;
    }) => {
      const res = await api.post(`/merchants/${merchantId}/agent-messages`, {
        text: text || '',
        imageUrl,
        imageBase64,
        attachmentType,
        turnId,
        sessionId: sessionId && sessionId !== 'main' && sessionId !== 'all' ? sessionId : undefined,
      });
      return res.data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['agentMessages', merchantId] });
      queryClient.invalidateQueries({ queryKey: ['agentSessions', merchantId] });
      queryClient.invalidateQueries({ queryKey: ['merchantMemories', merchantId] });
    },
  });
};

export const useTranscribeAgentAudio = () => {
  const merchantId = useAuthStore((state) => state.merchantId);
  return useMutation({
    mutationFn: async ({
      audioBase64,
      mimeType,
    }: {
      audioBase64: string;
      mimeType?: string;
    }) => {
      const res = await api.post(`/merchants/${merchantId}/agent-audio/transcribe`, {
        audioBase64,
        mimeType: mimeType || 'audio/m4a',
      }, { timeout: 45000 });
      return res.data as { ok: boolean; transcription: string; engineUsed: string };
    },
  });
};

export const useVendorPresenceStatus = () => {
  const merchantId = useAuthStore((state) => state.merchantId);
  return useQuery<{ vendorChatActive: boolean; remainingSeconds: number; takeoverWindowSeconds: number }>({
    queryKey: ['vendorPresenceStatus', merchantId],
    queryFn: async () => {
      if (!merchantId) return { vendorChatActive: false, remainingSeconds: 0, takeoverWindowSeconds: 300 };
      const res = await api.get(`/merchants/${merchantId}/vendor-presence-status`);
      return res.data;
    },
    enabled: !!merchantId,
    refetchInterval: 20_000,
    refetchIntervalInBackground: false,
  });
};

export const useReportVendorTyping = () => {
  const merchantId = useAuthStore((state) => state.merchantId);
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ active, chatId }: { active: boolean; chatId?: string }) => {
      if (!merchantId) return { ok: false };
      const res = await api.post(`/merchants/${merchantId}/vendor-typing`, { active, chatId });
      return res.data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['vendorPresenceStatus', merchantId] });
    },
  });
};

export const useReportChatVendorTyping = () => {
  const merchantId = useAuthStore((state) => state.merchantId);
  return useMutation({
    mutationFn: async ({ customerId, active = true }: { customerId: string; active?: boolean }) => {
      if (!merchantId || !customerId) return { ok: false };
      const res = await api.post(
        `/merchants/${encodeURIComponent(merchantId)}/chats/${encodeURIComponent(customerId)}/vendor-typing`,
        { active }
      );
      return res.data;
    },
  });
};

export const useSendAgentAudio = () => {
  const merchantId = useAuthStore((state) => state.merchantId);
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({
      audioBase64,
      mimeType,
      durationSeconds,
      sessionId,
    }: {
      audioBase64: string;
      mimeType?: string;
      durationSeconds?: number;
      sessionId?: string | null;
    }) => {
      const res = await api.post(`/merchants/${merchantId}/agent-audio`, {
        audioBase64,
        mimeType: mimeType || 'audio/m4a',
        durationSeconds,
        sessionId: sessionId && sessionId !== 'main' && sessionId !== 'all' ? sessionId : undefined,
      }, { timeout: 60000 });
      return res.data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['agentMessages', merchantId] });
      queryClient.invalidateQueries({ queryKey: ['agentSessions', merchantId] });
      queryClient.invalidateQueries({ queryKey: ['merchantMemories', merchantId] });
    },
  });
};

export interface DisputeItem {
  id: string;
  order_id: string;
  customer_id: string;
  reason: string;
  refund_amount_ngn: number;
  status: 'pending_review' | 'approved' | 'rejected';
  created_at: string;
  resolved_at?: string;
  order_state?: any;
}

export const useDisputes = () => {
  const merchantId = useAuthStore((state) => state.merchantId);
  return useQuery<DisputeItem[]>({
    queryKey: ['disputes', merchantId],
    queryFn: async () => {
      try {
        const res = await api.get(`/merchants/${merchantId}/disputes`);
        return Array.isArray(res.data) ? res.data : [];
      } catch (err) {
        return [];
      }
    },
    enabled: !!merchantId,
    initialData: [],
  });
};

export const useResolveDispute = () => {
  const merchantId = useAuthStore((state) => state.merchantId);
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ disputeId, decision, note }: { disputeId: string; decision: 'approve' | 'reject'; note?: string }) => {
      const res = await api.post(`/merchants/${encodeURIComponent(merchantId || '')}/disputes/${encodeURIComponent(disputeId)}/resolve`, { decision, note });
      return res.data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['disputes', merchantId] });
      queryClient.invalidateQueries({ queryKey: ['inboxCards', merchantId] });
    },
  });
};

// --- MERCHANT INTEGRATIONS & API KEYS ---
export type MerchantTier = 'starter' | 'growth' | 'enterprise';
export type CredentialStatus = 'custom_override' | 'managed_pool' | 'unconfigured';

export interface MerchantIntegrationsData {
  subscriptionTier?: MerchantTier;
  canEditCustomKeys?: boolean;
  tierRequirements?: Record<string, string>;
  dispatch: {
    gokada: string;
    hasGokada: boolean;
    statusGokada?: CredentialStatus;
    hasPlatformDefaultGokada?: boolean;

    kwik: string;
    hasKwik: boolean;
    statusKwik?: CredentialStatus;
    hasPlatformDefaultKwik?: boolean;

    max: string;
    hasMax: boolean;
    statusMax?: CredentialStatus;
    hasPlatformDefaultMax?: boolean;

    sendstack: string;
    hasSendstack: boolean;
    statusSendstack?: CredentialStatus;
    hasPlatformDefaultSendstack?: boolean;
  };
  developer: {
    groq: string;
    hasGroq: boolean;
    statusGroq?: CredentialStatus;
    hasPlatformDefaultGroq?: boolean;

    twilioSid: string;
    hasTwilioSid: boolean;
    statusTwilioSid?: CredentialStatus;
    hasPlatformDefaultTwilioSid?: boolean;

    twilioAuth: string;
    hasTwilioAuth: boolean;
    statusTwilioAuth?: CredentialStatus;
    hasPlatformDefaultTwilioAuth?: boolean;

    paystack: string;
    hasPaystack: boolean;
    statusPaystack?: CredentialStatus;
    hasPlatformDefaultPaystack?: boolean;

    africasTalking: string;
    hasAfricasTalking: boolean;
    statusAfricasTalking?: CredentialStatus;
    hasPlatformDefaultAfricasTalking?: boolean;
  };
  fulfillment: {
    supportsPickup: boolean;
    pickupAddress: string;
  };
}

export const useMerchantIntegrations = () => {
  const merchantId = useAuthStore((state) => state.merchantId);
  return useQuery<MerchantIntegrationsData>({
    queryKey: ['merchantIntegrations', merchantId],
    queryFn: async () => {
      const res = await api.get(`/merchants/${merchantId}/integrations`);
      return res.data;
    },
    enabled: !!merchantId,
  });
};

export const useUpdateMerchantIntegrations = () => {
  const merchantId = useAuthStore((state) => state.merchantId);
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (data: {
      dispatch?: {
        gokada?: string;
        kwik?: string;
        max?: string;
        sendstack?: string;
      };
      developer?: {
        groq?: string;
        twilioSid?: string;
        twilioAuth?: string;
        paystack?: string;
        africasTalking?: string;
      };
      fulfillment?: {
        supportsPickup?: boolean;
        pickupAddress?: string;
      };
    }) => {
      const res = await api.patch(`/merchants/${merchantId}/integrations`, data);
      return res.data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['merchantIntegrations', merchantId] });
      queryClient.invalidateQueries({ queryKey: ['merchantConfig', merchantId] });
    },
  });
};

export const useUpdateSubscriptionTier = () => {
  const merchantId = useAuthStore((state) => state.merchantId);
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (tier: MerchantTier) => {
      if (tier === 'growth' || tier === 'enterprise') {
        const res = await api.post(`/merchants/${merchantId}/billing/upgrade`, {
          targetTier: tier,
          paymentMethod: 'admin_grant',
        });
        return res.data;
      }
      const res = await api.patch(`/merchants/${merchantId}`, { subscriptionTier: tier });
      return res.data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['merchantIntegrations', merchantId] });
      queryClient.invalidateQueries({ queryKey: ['merchantConfig', merchantId] });
      queryClient.invalidateQueries({ queryKey: ['merchantFeatures', merchantId] });
    },
  });
};

export interface FeatureEntitlement {
  id: string;
  name: string;
  description: string;
  category: 'core' | 'growth' | 'enterprise';
  requiredTier: MerchantTier;
  isAllowed: boolean;
}

export const useMerchantFeatures = () => {
  const merchantId = useAuthStore((state) => state.merchantId);
  return useQuery<{
    merchantId: string;
    currentTier: MerchantTier;
    entitlements: FeatureEntitlement[];
  }>({
    queryKey: ['merchantFeatures', merchantId],
    queryFn: async () => {
      const res = await api.get(`/merchants/${merchantId}/features`);
      return res.data;
    },
    enabled: !!merchantId,
  });
};

// --- BANK ACCOUNT ONBOARDING (PAYSTACK NUBAN ESCROW PAYOUTS) ---
export const useUpdateBankAccount = () => {
  const merchantId = useAuthStore((state) => state.merchantId);
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (data: {
      accountNumber: string;
      bankCode: string;
      accountName: string;
      bankName?: string;
      provider?: 'paystack' | 'providus';
    }) => {
      const res = await api.post(`/merchants/${merchantId}/bank-account`, data);
      return res.data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['merchantConfig', merchantId] });
      queryClient.invalidateQueries({ queryKey: ['merchantConfig', merchantId] });
      queryClient.invalidateQueries({ queryKey: ['finance', merchantId] });
    },
  });
};

// --- PRICING RULES (NEGOTIATION AUTHORITY) ---
export interface PricingRulesInput {
  basePrice?: number;
  absoluteFloor: number;
  maxDiscountByTier?: Record<string, number>;
  maxBundleValueAddByTier?: Record<string, number>;
  futureCreditCapByTier?: Record<string, number>;
}

export const useUpdatePricingRules = () => {
  const merchantId = useAuthStore((state) => state.merchantId);
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (data: PricingRulesInput) => {
      const res = await api.put(`/merchants/${merchantId}/pricing-rules`, data);
      return res.data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['merchantConfig', merchantId] });
    },
  });
};

// --- PLATFORM MASTER CREDENTIALS (ADMIN CONTROL PLANE) ---
export interface AdminPlatformCredential {
  provider: string;
  maskedKey: string;
  isActive: boolean;
  description: string | null;
  updatedAt: string | null;
}

export const useAdminPlatformCredentials = () => {
  return useQuery<{ credentials: AdminPlatformCredential[] }>({
    queryKey: ['adminPlatformCredentials'],
    queryFn: async () => {
      const res = await api.get('/admin/platform-credentials');
      return res.data;
    },
  });
};

export const useUpdateAdminPlatformCredential = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (data: {
      provider: string;
      apiKey: string;
      secretKey?: string;
      description?: string;
    }) => {
      const res = await api.patch('/admin/platform-credentials', data);
      return res.data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['adminPlatformCredentials'] });
    },
  });
};

// --- ADMIN TELEMETRY FINANCIALS (GMV, ESCROW, AI COST ATTRIBUTION) ---
export const useAdminTelemetryFinancials = () => {
  return useQuery({
    queryKey: ['adminTelemetryFinancials'],
    queryFn: async () => {
      const res = await api.get('/admin/telemetry/financials');
      return res.data;
    },
  });
};

// --- VENDOR & BAILEYS WHATSAPP SESSION STATUS ---
export interface VendorStatusData {
  vendorId: string;
  businessLineNumber: string | null;
  dbStatus: string;
  connected?: boolean;
  inMemory?: boolean;
  isPairing?: boolean;
  lastError?: string | null;
  state?: string;
  [key: string]: any;
}

export const useVendorStatus = (vendorId?: string, fastPoll = false) => {
  const merchantId = useAuthStore((state) => state.merchantId);
  const targetId = vendorId || merchantId;
  return useQuery<VendorStatusData>({
    queryKey: ['vendorStatus', targetId],
    queryFn: async () => {
      const res = await api.get(`/vendors/${targetId}/status`);
      return res.data;
    },
    enabled: !!targetId,
    refetchInterval: (query) => {
      if (fastPoll) return 2000;
      const d = query.state.data;
      if (d?.isPairing || d?.dbStatus === 'pairing' || d?.dbStatus === 'reconnecting') {
        return 2000;
      }
      return 6000;
    },
  });
};

export const useConnectOfficialMetaWhatsApp = () => {
  const merchantId = useAuthStore((state) => state.merchantId);
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (payload: {
      phoneNumberId: string;
      wabaId: string;
      accessToken: string;
      displayPhone?: string;
    }) => {
      if (!merchantId) throw new Error('Not authenticated');
      const res = await api.post(`/vendors/${merchantId}/whatsapp/meta-connect`, payload);
      return res.data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['merchantConfig', merchantId] });
      queryClient.invalidateQueries({ queryKey: ['vendorStatus', merchantId] });
      queryClient.invalidateQueries({ queryKey: ['statusSettings', merchantId] });
      queryClient.invalidateQueries({ queryKey: ['merchantChannels', merchantId] });
    },
  });
};

export const useVendors = () => {
  return useQuery({
    queryKey: ['vendors'],
    queryFn: async () => {
      try {
        const res = await api.get('/vendors');
        return Array.isArray(res.data) ? res.data : [];
      } catch (e) {
        return [];
      }
    },
    initialData: [],
  });
};

export const useCreateVendor = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (data: {
      merchantId: string;
      personalNumber: string;
      autoStatusEnabled?: boolean;
      postingFrequencyHours?: number;
      approveBeforePost?: boolean;
    }) => {
      const res = await api.post('/vendors', data);
      return res.data;
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['vendors'] }),
  });
};

export const useUpdateVendorSettings = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({
      vendorId,
      ...settings
    }: {
      vendorId: string;
      autoStatusEnabled?: boolean;
      postingFrequencyHours?: number;
      approveBeforePost?: boolean;
      statusStrategy?: string;
      marginWeight?: number;
      velocityWeight?: number;
    }) => {
      const res = await api.patch(`/vendors/${vendorId}/settings`, settings);
      return res.data;
    },
    onSuccess: (_data, variables) => {
      queryClient.invalidateQueries({ queryKey: ['vendorStatus', variables.vendorId] });
      queryClient.invalidateQueries({ queryKey: ['statusSettings'] });
    },
  });
};

export const useVendorQueue = (vendorId?: string) => {
  const merchantId = useAuthStore((state) => state.merchantId);
  const targetId = vendorId || merchantId;
  return useQuery({
    queryKey: ['vendorQueue', targetId],
    queryFn: async () => {
      try {
        const res = await api.get(`/vendors/${targetId}/queue`);
        return Array.isArray(res.data) ? res.data : [];
      } catch (e) {
        return [];
      }
    },
    enabled: !!targetId,
    initialData: [],
  });
};

export const useApproveVendorQueueItem = (vendorId?: string) => {
  const queryClient = useQueryClient();
  const merchantId = useAuthStore((state) => state.merchantId);
  const targetId = vendorId || merchantId;
  return useMutation({
    mutationFn: async (queueId: string) => {
      const res = await api.post(`/vendors/${encodeURIComponent(targetId || '')}/queue/${encodeURIComponent(queueId)}/approve`);
      return res.data;
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['vendorQueue', targetId] }),
  });
};

// --- CUSTOMER IDENTITY & RELATIONSHIP LINK ---
export const useLinkCustomer = () => {
  const merchantId = useAuthStore((state) => state.merchantId);
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (customerId: string) => {
      const res = await api.post(`/merchants/${merchantId}/customers`, { customerId });
      return res.data;
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['customers', merchantId] }),
  });
};

// --- AUTHENTICATION & LOGIN MUTATIONS ---
export const useMerchantLogin = () => {
  return useMutation({
    mutationFn: async (phone: string) => {
      const res = await api.post('/auth/merchant/login', { phone });
      return res.data;
    },
  });
};

export const useMerchantVerifyOtp = () => {
  return useMutation({
    mutationFn: async ({
      phone,
      code,
      firstName,
      lastName,
      dobMonth,
      dobDay,
      dobYear,
      businessName,
    }: {
      phone: string;
      code: string;
      firstName?: string;
      lastName?: string;
      dobMonth?: string;
      dobDay?: number;
      dobYear?: number;
      businessName?: string;
    }) => {
      const res = await api.post('/auth/merchant/verify', {
        phone,
        code,
        firstName,
        lastName,
        dobMonth,
        dobDay,
        dobYear,
        businessName,
      });
      return res.data;
    },
  });
};

export const useFinishProfile = () => {
  const queryClient = useQueryClient();
  const merchantId = useAuthStore((state) => state.merchantId);
  return useMutation({
    mutationFn: async (data: {
      firstName: string;
      lastName: string;
      dobMonth: string;
      dobDay: number;
      dobYear: number;
      businessName?: string;
    }) => {
      const res = await api.post('/auth/merchant/finish-profile', {
        merchantId,
        ...data,
      });
      return res.data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['merchantConfig', merchantId] });
      queryClient.invalidateQueries({ queryKey: ['pulse', merchantId] });
    },
  });
};

export const usePasswordLogin = () => {
  return useMutation({
    mutationFn: async ({ phone, password }: { phone: string; password: string }) => {
      const res = await api.post('/auth/login', { phone, password });
      return res.data;
    },
  });
};

// --- SYSTEM HEALTH & ADMIN TOKENS ---
export const useHealthCheck = () => {
  return useQuery({
    queryKey: ['health'],
    queryFn: async () => {
      const res = await api.get('/health');
      return res.data;
    },
  });
};

export const useIssueAdminToken = () => {
  return useMutation({
    mutationFn: async ({ merchantId, role }: { merchantId: string; role?: 'merchant' | 'admin' }) => {
      const res = await api.post('/auth/token', { merchantId, role });
      return res.data;
    },
  });
};

export const getGoogleOAuthUrl = (merchantId: string) => {
  return `${api.defaults.baseURL}/oauth/google?merchantId=${encodeURIComponent(merchantId)}`;
};

// ==========================================
// BUILD BRIEF v7 HOOKS
// ==========================================

// 1. Vendor Presence & Availability
export interface PresenceStateData {
  state: 'present' | 'delayed' | 'away' | 'off';
  sla_minutes: number;
  read_grace_minutes: number;
  cover_me: boolean;
  last_active_at: string;
  context_summary?: string;
}

export const useVendorPresence = (merchantId: string) => {
  return useQuery<PresenceStateData>({
    queryKey: ['vendorPresence', merchantId],
    queryFn: async () => {
      if (!merchantId) return { state: 'present', sla_minutes: 10, read_grace_minutes: 5, cover_me: false, last_active_at: new Date().toISOString() };
      const res = await api.get(`/merchants/${merchantId}/presence`);
      return res.data;
    },
    enabled: !!merchantId,
  });
};

export const useUpdatePresence = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ merchantId, data }: { merchantId: string; data: Partial<PresenceStateData> }) => {
      const res = await api.post(`/merchants/${merchantId}/presence`, data);
      return res.data;
    },
    onSuccess: (_, vars) => {
      queryClient.invalidateQueries({ queryKey: ['vendorPresence', vars.merchantId] });
    },
  });
};

export const useCoverMe = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ merchantId, enabled }: { merchantId: string; enabled: boolean }) => {
      const res = await api.post(`/merchants/${merchantId}/presence/cover-me`, { enabled });
      return res.data;
    },
    onSuccess: (_, vars) => {
      queryClient.invalidateQueries({ queryKey: ['vendorPresence', vars.merchantId] });
    },
  });
};

export const useSetHandsOff = () => {
  return useMutation({
    mutationFn: async ({ chatId, merchantId, handsOff }: { chatId: string; merchantId: string; handsOff: boolean }) => {
      const res = await api.post(`/chats/${encodeURIComponent(chatId)}/hands-off`, { merchantId, handsOff });
      return res.data;
    },
  });
};

// 2. Tokens & Spend Caps
export interface TokenLedgerData {
  balance_tokens: number;
  balance_naira: number;
  daily_cap: number;
  monthly_cap: number;
  spent_today: number;
  spent_month: number;
  burn_rate_7d: number;
  usage_breakdown: {
    feature: string;
    tokens: number;
    naira: number;
    percentage: number;
  }[];
}

export const useTokens = (merchantId: string) => {
  return useQuery<TokenLedgerData>({
    queryKey: ['tokens', merchantId],
    queryFn: async () => {
      if (!merchantId) throw new Error('No merchant ID');
      const res = await api.get(`/merchants/${merchantId}/tokens`);
      return res.data;
    },
    enabled: !!merchantId,
  });
};

export const useUpdateSpendCaps = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ merchantId, dailyCap, monthlyCap }: { merchantId: string; dailyCap?: number; monthlyCap?: number }) => {
      const res = await api.post(`/merchants/${merchantId}/tokens/caps`, { dailyCap, monthlyCap });
      return res.data;
    },
    onSuccess: (_, vars) => {
      queryClient.invalidateQueries({ queryKey: ['tokens', vars.merchantId] });
    },
  });
};

export const useTopUpTokens = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ merchantId, amountNaira }: { merchantId: string; amountNaira: number }) => {
      const res = await api.post(`/merchants/${merchantId}/tokens/top-up`, { amountNaira });
      return res.data;
    },
    onSuccess: (_, vars) => {
      queryClient.invalidateQueries({ queryKey: ['tokens', vars.merchantId] });
    },
  });
};

// 3. Veto Actions & Audit Logs
export interface VetoAuditItem {
  id: string;
  chat_id: string | null;
  action_type: string;
  blocked_by: string;
  reason: string;
  payload: any;
  created_at: string;
}

export const useVetoActions = (merchantId: string) => {
  return useQuery<VetoAuditItem[]>({
    queryKey: ['vetoActions', merchantId],
    queryFn: async () => {
      try {
        if (!merchantId) return [];
        const res = await api.get(`/merchants/${merchantId}/veto/actions`);
        return Array.isArray(res.data) ? res.data : [];
      } catch (e) {
        return [];
      }
    },
    enabled: !!merchantId,
    initialData: [],
  });
};

export const useExecuteVetoAction = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({
      merchantId,
      chatId,
      actionType,
      blockedBy,
      reason,
      payload,
    }: {
      merchantId: string;
      chatId?: string;
      actionType: string;
      blockedBy: string;
      reason: string;
      payload?: any;
    }) => {
      const res = await api.post(`/merchants/${merchantId}/veto/action`, {
        chatId,
        actionType,
        blockedBy,
        reason,
        payload,
      });
      return res.data;
    },
    onSuccess: (_, vars) => {
      queryClient.invalidateQueries({ queryKey: ['vetoActions', vars.merchantId] });
    },
  });
};

// 5. In-App Account Deletion (App Store 5.1.1(v) Compliant)
export const useDeleteAccount = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ merchantId, confirmation }: { merchantId: string; confirmation: string }) => {
      const res = await api.post(
        `/merchants/${merchantId}/delete-account`,
        { confirmation },
        { timeout: 60000 }
      );
      return res.data;
    },
    onSuccess: () => {
      queryClient.clear();
    },
  });
};

// --- AUTONOMOUS VOICE CALLING & PROXY DIALING ---
export interface VoiceConfigData {
  enabled: boolean;
  approvalMode: 'require_approval' | 'fully_autonomous';
  callOnOrderConfirmation: boolean;
  callOnPendingPayment: boolean;
  callOnHighValue: boolean;
  highValueThreshold: number;
  callOnRiderDispatch: boolean;
  voicePersona: 'warm_nigerian_english' | 'pidgin_blend' | 'formal_corporate';
  customScriptTemplate?: string;
}

export interface QueuedVoiceCallData {
  queueId: string;
  merchantId: string;
  merchantName: string;
  toPhone: string;
  purpose: string;
  scriptPreview: string;
  orderTotal?: number;
  status: 'pending_approval' | 'approved' | 'rejected';
  createdAt: string;
}

export const useVoiceConfig = (merchantId: string) => {
  return useQuery<{ ok: boolean; config: VoiceConfigData }>({
    queryKey: ['voiceConfig', merchantId],
    queryFn: async () => {
      const res = await api.get(`/merchants/${merchantId}/voice-config`);
      return res.data;
    },
    enabled: Boolean(merchantId),
  });
};

export const useUpdateVoiceConfig = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ merchantId, data }: { merchantId: string; data: Partial<VoiceConfigData> }) => {
      const res = await api.put(`/merchants/${merchantId}/voice-config`, data);
      return res.data;
    },
    onSuccess: (_, vars) => {
      queryClient.invalidateQueries({ queryKey: ['voiceConfig', vars.merchantId] });
    },
  });
};

export const useVoiceQueue = (merchantId: string) => {
  return useQuery<{ ok: boolean; count: number; queue: QueuedVoiceCallData[] }>({
    queryKey: ['voiceQueue', merchantId],
    queryFn: async () => {
      const res = await api.get(`/merchants/${merchantId}/voice-queue`);
      return res.data;
    },
    enabled: Boolean(merchantId),
    refetchInterval: 8000,
  });
};

export const useApproveVoiceCall = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ merchantId, queueId }: { merchantId: string; queueId: string }) => {
      const res = await api.post(`/merchants/${encodeURIComponent(merchantId)}/voice-queue/${encodeURIComponent(queueId)}/approve`);
      return res.data;
    },
    onSuccess: (_, vars) => {
      queryClient.invalidateQueries({ queryKey: ['voiceQueue', vars.merchantId] });
      queryClient.invalidateQueries({ queryKey: ['voiceCalls', vars.merchantId] });
    },
  });
};

export const useRejectVoiceCall = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ merchantId, queueId }: { merchantId: string; queueId: string }) => {
      const res = await api.post(`/merchants/${encodeURIComponent(merchantId)}/voice-queue/${encodeURIComponent(queueId)}/reject`);
      return res.data;
    },
    onSuccess: (_, vars) => {
      queryClient.invalidateQueries({ queryKey: ['voiceQueue', vars.merchantId] });
    },
  });
};

export const useVoiceCallPreview = () => {
  return useMutation({
    mutationFn: async ({
      merchantId,
      purpose,
      orderTotal,
      deliveryAddress,
      voicePersona,
    }: {
      merchantId: string;
      purpose: string;
      orderTotal?: number;
      deliveryAddress?: string;
      voicePersona?: string;
    }) => {
      const res = await api.post(`/merchants/${merchantId}/voice-preview`, {
        purpose,
        orderTotal,
        deliveryAddress,
        voicePersona,
      });
      return res.data;
    },
  });
};

export const useTriggerVoiceCall = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({
      merchantId,
      toPhone,
      purpose,
      orderTotal,
      deliveryAddress,
      forceImmediate,
    }: {
      merchantId: string;
      toPhone: string;
      purpose: string;
      orderTotal?: number;
      deliveryAddress?: string;
      forceImmediate?: boolean;
    }) => {
      const res = await api.post(`/merchants/${merchantId}/voice-call`, {
        toPhone,
        purpose,
        orderTotal,
        deliveryAddress,
        forceImmediate,
      });
      return res.data;
    },
    onSuccess: (_, vars) => {
      queryClient.invalidateQueries({ queryKey: ['voiceQueue', vars.merchantId] });
      queryClient.invalidateQueries({ queryKey: ['voiceCalls', vars.merchantId] });
    },
  });
};





// --- PHASE 4: UNIFIED CHANNELS, EMAIL LEAD INBOX, WIDGETS & ASSISTANT SCREEN DRAFT ---

export interface ChannelConnectionSummary {
  id: 'whatsapp' | 'email' | 'instagram' | 'tiktok';
  name: string;
  mode?: 'official' | 'quick_connect';
  provider?: string;
  status: 'connected' | 'connecting' | 'not_connected' | 'needs_attention' | 'coming_soon';
  accountLabel: string | null;
  forwardingAlias?: string;
  canUpgradeToOfficial?: boolean;
  lastHeartbeatAt?: string | null;
  lastDisconnectReason?: string | null;
  lastError?: string | null;
}

export const useMerchantChannels = () => {
  const merchantId = useAuthStore((state) => state.merchantId);
  return useQuery<{ merchantId: string; channels: ChannelConnectionSummary[] }>({
    queryKey: ['merchantChannels', merchantId],
    queryFn: async () => {
      const res = await api.get(`/merchants/${merchantId}/channels`);
      return res.data;
    },
    enabled: Boolean(merchantId),
  });
};

export const useConnectEmailChannel = () => {
  const merchantId = useAuthStore((state) => state.merchantId);
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (data: {
      provider: 'gmail' | 'microsoft' | 'forwarding' | 'imap';
      emailAddress?: string;
      excludeSenders?: string[];
      consentAccepted: boolean;
      consentVersion?: string;
    }) => {
      const res = await api.post(`/merchants/${merchantId}/channels/email/connect`, data);
      return res.data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['merchantChannels', merchantId] });
      queryClient.invalidateQueries({ queryKey: ['merchantConfig', merchantId] });
    },
  });
};

export const useDisconnectEmailChannel = () => {
  const merchantId = useAuthStore((state) => state.merchantId);
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (deleteLeads: boolean = false) => {
      const res = await api.delete(`/merchants/${merchantId}/channels/email?deleteLeads=${deleteLeads ? 'true' : 'false'}`);
      return res.data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['merchantChannels', merchantId] });
      queryClient.invalidateQueries({ queryKey: ['unifiedLeads', merchantId] });
    },
  });
};

export interface UnifiedLeadRecord {
  id: string;
  primary_channel: 'whatsapp' | 'email';
  contact_name: string | null;
  contact_email: string | null;
  contact_phone: string | null;
  subject: string | null;
  summary: string | null;
  status: 'new' | 'contacted' | 'in_talks' | 'won' | 'lost';
  urgency: 'low' | 'medium' | 'high';
  classification: 'enquiry' | 'quote_request' | 'reply' | 'order' | 'unrelated';
  confidence_score: number;
  confidence_reason: string;
  last_activity_at: string;
}

export const useUnifiedLeads = (channel: 'all' | 'email' | 'whatsapp' = 'all', status?: string) => {
  const merchantId = useAuthStore((state) => state.merchantId);
  return useQuery<{ leads: UnifiedLeadRecord[] }>({
    queryKey: ['unifiedLeads', merchantId, channel, status || 'all'],
    queryFn: async () => {
      const params = new URLSearchParams();
      if (channel !== 'all') params.set('channel', channel);
      if (status && status !== 'all') params.set('status', status);
      const res = await api.get(`/merchants/${merchantId}/leads?${params.toString()}`);
      return res.data;
    },
    enabled: Boolean(merchantId),
  });
};

export const useLeadThread = (leadId: string | null) => {
  const merchantId = useAuthStore((state) => state.merchantId);
  return useQuery<{ lead: UnifiedLeadRecord; messages: any[] }>({
    queryKey: ['leadThread', merchantId, leadId],
    queryFn: async () => {
      const res = await api.get(`/merchants/${merchantId}/leads/${leadId}`);
      return res.data;
    },
    enabled: Boolean(merchantId && leadId),
  });
};

export const useUpdateLead = () => {
  const merchantId = useAuthStore((state) => state.merchantId);
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (data: {
      leadId: string;
      status?: 'new' | 'contacted' | 'in_talks' | 'won' | 'lost';
      classification?: 'enquiry' | 'quote_request' | 'reply' | 'order' | 'unrelated';
    }) => {
      const { leadId, ...body } = data;
      const res = await api.patch(`/merchants/${merchantId}/leads/${leadId}`, body);
      return res.data;
    },
    onSuccess: (_, vars) => {
      queryClient.invalidateQueries({ queryKey: ['unifiedLeads', merchantId] });
      queryClient.invalidateQueries({ queryKey: ['leadThread', merchantId, vars.leadId] });
    },
  });
};

export const useDraftLeadReply = () => {
  const merchantId = useAuthStore((state) => state.merchantId);
  return useMutation({
    mutationFn: async (data: { leadId: string; preferredTone?: 'friendly' | 'firm' | 'discount' }) => {
      const res = await api.post(`/merchants/${merchantId}/leads/${data.leadId}/draft-reply`, {
        preferredTone: data.preferredTone,
      });
      return res.data as {
        leadId: string;
        drafts: { tone: 'friendly' | 'firm' | 'discount'; subject: string; body: string }[];
      };
    },
  });
};

export const useSendLeadReply = () => {
  const merchantId = useAuthStore((state) => state.merchantId);
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (data: { leadId: string; subject: string; bodyText: string; appendUnsubscribe?: boolean }) => {
      const res = await api.post(`/merchants/${merchantId}/leads/${data.leadId}/reply`, data);
      return res.data;
    },
    onSuccess: (_, vars) => {
      queryClient.invalidateQueries({ queryKey: ['unifiedLeads', merchantId] });
      queryClient.invalidateQueries({ queryKey: ['leadThread', merchantId, vars.leadId] });
    },
  });
};

export type OutsideAppDockSide = 'right' | 'left' | 'free';
export type OutsideAppAccent = 'cobalt' | 'obsidian' | 'emerald';
export type OutsideAppQuickAction = 'capture' | 'clipboard' | 'chat';
export type WidgetTheme = 'cobalt' | 'dark' | 'light';
export type WidgetMetricKey = 'unanswered' | 'revenue' | 'orders' | 'low_stock';
export type WidgetTapAction = 'assistant' | 'inbox' | 'crm';

export interface OutsideAppConfig {
  dockSide: OutsideAppDockSide;
  overlayAccent: OutsideAppAccent;
  showBadge: boolean;
  quickActions: OutsideAppQuickAction[];
  customInstruction: string;
  widgetTheme: WidgetTheme;
  widgetTitle: string;
  widgetMetrics: WidgetMetricKey[];
  widgetTapAction: WidgetTapAction;
}

export const DEFAULT_OUTSIDE_APP_CONFIG: OutsideAppConfig = {
  dockSide: 'right',
  overlayAccent: 'cobalt',
  showBadge: true,
  quickActions: ['capture', 'clipboard', 'chat'],
  customInstruction: '',
  widgetTheme: 'cobalt',
  widgetTitle: 'BIBLIO LIVE',
  widgetMetrics: ['unanswered', 'revenue', 'low_stock'],
  widgetTapAction: 'assistant',
};

export function parseOutsideAppConfig(settingsPreferences: any): OutsideAppConfig {
  let obj: Record<string, any> = {};
  if (Array.isArray(settingsPreferences)) {
    for (const item of settingsPreferences) {
      if (item && typeof item === 'object' && !Array.isArray(item)) {
        Object.assign(obj, item);
      } else if (typeof item === 'string') {
        try {
          const parsed = JSON.parse(item);
          if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) Object.assign(obj, parsed);
        } catch {}
      }
    }
  } else if (settingsPreferences && typeof settingsPreferences === 'object') {
    obj = settingsPreferences;
  }
  const raw = obj.outsideApp || {};
  const dockSide: OutsideAppDockSide =
    raw.dockSide === 'left' || raw.dockSide === 'free' ? raw.dockSide : 'right';
  const overlayAccent: OutsideAppAccent =
    raw.overlayAccent === 'obsidian' || raw.overlayAccent === 'emerald' ? raw.overlayAccent : 'cobalt';
  const widgetTheme: WidgetTheme =
    raw.widgetTheme === 'dark' || raw.widgetTheme === 'light' ? raw.widgetTheme : 'cobalt';
  const widgetTapAction: WidgetTapAction =
    raw.widgetTapAction === 'inbox' || raw.widgetTapAction === 'crm' ? raw.widgetTapAction : 'assistant';
  const validActions: OutsideAppQuickAction[] = Array.isArray(raw.quickActions)
    ? raw.quickActions.filter((a: any) => a === 'capture' || a === 'clipboard' || a === 'chat')
    : [];
  const validMetrics: WidgetMetricKey[] = Array.isArray(raw.widgetMetrics)
    ? raw.widgetMetrics.filter(
        (m: any) => m === 'unanswered' || m === 'revenue' || m === 'orders' || m === 'low_stock',
      )
    : [];

  return {
    dockSide,
    overlayAccent,
    showBadge: raw.showBadge !== false,
    quickActions: validActions.length > 0 ? validActions : DEFAULT_OUTSIDE_APP_CONFIG.quickActions,
    customInstruction:
      typeof raw.customInstruction === 'string' ? raw.customInstruction.slice(0, 1200) : '',
    widgetTheme,
    widgetTitle:
      typeof raw.widgetTitle === 'string' && raw.widgetTitle.trim()
        ? raw.widgetTitle.trim().slice(0, 28)
        : DEFAULT_OUTSIDE_APP_CONFIG.widgetTitle,
    widgetMetrics:
      validMetrics.length > 0 ? validMetrics.slice(0, 3) : DEFAULT_OUTSIDE_APP_CONFIG.widgetMetrics,
    widgetTapAction,
  };
}

export const useWidgetSummary = () => {
  const merchantId = useAuthStore((state) => state.merchantId);
  return useQuery<{
    unansweredCustomersCount: number;
    lowStockCount: number;
    todayOrdersCount?: number;
    todayRevenueNgn?: number;
    storeName?: string;
    channelHealthy: boolean;
    updatedAt: string;
  }>({
    queryKey: ['widgetSummary', merchantId],
    queryFn: async () => {
      const res = await api.get(`/merchants/${merchantId}/widgets/summary`);
      return res.data;
    },
    enabled: Boolean(merchantId),
    staleTime: 60_000,
  });
};

export const useAssistantScreenDraft = () => {
  const merchantId = useAuthStore((state) => state.merchantId);
  return useMutation({
    mutationFn: async (data: {
      pastedMessage?: string;
      imageBase64?: string;
      activeScreen?: string;
    }) => {
      const res = await api.post(`/merchants/${merchantId}/assistant/screen-draft`, data);
      return res.data as {
        summary: string;
        drafts: { tone: 'friendly' | 'firm' | 'discount'; reply: string }[];
        ephemeralProcessed: boolean;
        missingDataWarning?: string | null;
        modelUsed?: string;
        degraded?: boolean;
      };
    },
  });
};

// --- VERIFIED EMAIL CHANGE (OTP) & ACTIVE SESSIONS ---

export const useRequestEmailChangeOtp = () => {
  const merchantId = useAuthStore((state) => state.merchantId);
  return useMutation({
    mutationFn: async (newEmail: string) => {
      const res = await api.post(`/merchants/${merchantId}/email-change/request-otp`, { newEmail });
      return res.data as { ok: boolean; email: string; expiresInSec: number; provider: string };
    },
  });
};

export const useVerifyEmailChangeOtp = () => {
  const merchantId = useAuthStore((state) => state.merchantId);
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ newEmail, code }: { newEmail: string; code: string }) => {
      const res = await api.post(`/merchants/${merchantId}/email-change/verify-otp`, { newEmail, code });
      return res.data as { ok: boolean; email: string; emailVerified: boolean };
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['merchantConfig', merchantId] });
      queryClient.invalidateQueries({ queryKey: ['merchantConfig', merchantId] });
      queryClient.invalidateQueries({ queryKey: ['merchantSessions', merchantId] });
      queryClient.invalidateQueries({ queryKey: ['notificationHistory', merchantId] });
    },
  });
};

export interface MerchantSessionItem {
  id: string;
  device: string;
  type: 'mobile_app' | 'whatsapp_gateway';
  status: string;
  isCurrent: boolean;
  ipMasked: string;
  lastActiveAt: string;
}

export const useMerchantSessions = () => {
  const merchantId = useAuthStore((state) => state.merchantId);
  return useQuery<{
    ok: boolean;
    sessionVersion: number;
    lastRevokedAt: string | null;
    linkedEmail: string | null;
    emailVerified: boolean;
    sessions: MerchantSessionItem[];
  }>({
    queryKey: ['merchantSessions', merchantId],
    queryFn: async () => {
      const res = await api.get(`/merchants/${merchantId}/sessions`);
      return res.data;
    },
    enabled: Boolean(merchantId),
  });
};

export const useRevokeOtherSessions = () => {
  const merchantId = useAuthStore((state) => state.merchantId);
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async () => {
      const res = await api.post(`/merchants/${merchantId}/sessions/revoke-others`);
      return res.data as { ok: boolean; sessionVersion: number; lastRevokedAt: string };
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['merchantSessions', merchantId] });
      queryClient.invalidateQueries({ queryKey: ['merchantConfig', merchantId] });
      queryClient.invalidateQueries({ queryKey: ['notificationHistory', merchantId] });
    },
  });
};
