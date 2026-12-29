import { redis } from '@ace/shared/clients';

export type CircuitState = 'CLOSED' | 'OPEN' | 'HALF_OPEN';

export interface ProviderCircuitStatus {
  provider: string;
  state: CircuitState;
  failures: number;
  openedAtMs: number | null;
}

const FAILURE_THRESHOLD = Number(process.env.PROVIDER_CB_FAILURE_THRESHOLD || 5);
const OPEN_COOLDOWN_MS = Number(process.env.PROVIDER_CB_COOLDOWN_MS || 60_000);
const DEFAULT_TIMEOUT_MS = Number(process.env.PROVIDER_ADAPTER_TIMEOUT_MS || 8000);

function cbKey(provider: string): string {
  return `cb:provider:${provider.toLowerCase()}`;
}

export async function getProviderCircuitStatus(provider: string): Promise<ProviderCircuitStatus> {
  try {
    const raw = await redis.get(cbKey(provider));
    if (!raw) {
      return { provider, state: 'CLOSED', failures: 0, openedAtMs: null };
    }
    const parsed = JSON.parse(raw) as ProviderCircuitStatus;
    if (
      parsed.state === 'OPEN' &&
      parsed.openedAtMs &&
      Date.now() - parsed.openedAtMs >= OPEN_COOLDOWN_MS
    ) {
      return { provider, state: 'HALF_OPEN', failures: parsed.failures, openedAtMs: parsed.openedAtMs };
    }
    return parsed;
  } catch {
    return { provider, state: 'CLOSED', failures: 0, openedAtMs: null };
  }
}

export async function listOpenCircuitProviders(providers: readonly string[]): Promise<string[]> {
  const open: string[] = [];
  for (const p of providers) {
    const st = await getProviderCircuitStatus(p);
    if (st.state === 'OPEN') open.push(p);
  }
  return open;
}

export async function recordProviderSuccess(provider: string): Promise<void> {
  await redis.del(cbKey(provider)).catch(() => {});
}

export async function recordProviderFailure(provider: string): Promise<ProviderCircuitStatus> {
  const current = await getProviderCircuitStatus(provider);
  const failures = current.failures + 1;
  const next: ProviderCircuitStatus =
    failures >= FAILURE_THRESHOLD
      ? { provider, state: 'OPEN', failures, openedAtMs: Date.now() }
      : { provider, state: 'CLOSED', failures, openedAtMs: null };

  await redis.set(cbKey(provider), JSON.stringify(next), 'EX', 300).catch(() => {});
  return next;
}

/**
 * Wraps an external payment or logistics adapter call with a strict adapter-level
 * timeout and Redis-backed per-provider circuit breaker.
 */
export async function executeWithProviderBreaker<T>(
  provider: string,
  fn: (signal: AbortSignal) => Promise<T>,
  timeoutMs: number = DEFAULT_TIMEOUT_MS,
): Promise<T> {
  const status = await getProviderCircuitStatus(provider);
  if (status.state === 'OPEN') {
    throw new Error(`Circuit breaker OPEN for provider '${provider}'`);
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error(`Adapter timeout (${timeoutMs}ms)`)), timeoutMs);

  try {
    const result = await fn(controller.signal);
    await recordProviderSuccess(provider);
    return result;
  } catch (err) {
    await recordProviderFailure(provider);
    throw err;
  } finally {
    clearTimeout(timer);
  }
}
