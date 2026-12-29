import { Platform } from 'react-native';
import type { LocationProgressCallback, PreciseCoordinates } from './preciseLocation';

function getSafeExpoLocation(): any | null {
  try {
    const mods = (globalThis as any)?.expo?.modules;
    if (mods && typeof mods === 'object' && !mods.ExpoLocation) {
      return null;
    }
    return require('expo-location');
  } catch {
    return null;
  }
}

function withTimeout<T>(promise: Promise<T>, ms: number, errorMessage: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  return new Promise<T>((resolve, reject) => {
    timer = setTimeout(() => reject(new Error(errorMessage)), ms);
    promise.then(
      (val) => {
        if (timer) clearTimeout(timer);
        resolve(val);
      },
      (err) => {
        if (timer) clearTimeout(timer);
        reject(err);
      }
    );
  });
}

async function getLocationViaExpo(onStatus?: LocationProgressCallback): Promise<PreciseCoordinates> {
  const Location: any = getSafeExpoLocation();
  if (!Location) {
    throw new Error('Cannot find native module ExpoLocation');
  }

  onStatus?.('Checking app permissions...');
  let perm: any = await withTimeout<any>(
    Location.getForegroundPermissionsAsync(),
    4000,
    'Timed out checking location permission.'
  );

  if (perm.status !== 'granted') {
    if (!perm.canAskAgain) {
      throw new Error(
        'Location permission is turned off in device Settings. Enable it or search your street above.'
      );
    }
    perm = await withTimeout<any>(
      Location.requestForegroundPermissionsAsync(),
      15000,
      'Location permission prompt timed out. Allow permission in Settings or search your street above.'
    );
  }

  if (perm.status !== 'granted') {
    throw new Error('Location permission denied. Allow GPS access or search your street above.');
  }

  onStatus?.('Checking device GPS...');
  let servicesEnabled: boolean = await withTimeout<boolean>(
    Location.hasServicesEnabledAsync(),
    4000,
    'Could not check GPS toggle.'
  ).catch(() => true);

  if (!servicesEnabled && Platform.OS === 'android') {
    await withTimeout<any>(Location.enableNetworkProviderAsync(), 10000, 'GPS enable prompt timed out.').catch(
      () => undefined
    );
    servicesEnabled = await Location.hasServicesEnabledAsync().catch(() => false);
  }

  if (!servicesEnabled) {
    throw new Error('Device GPS is turned off. Turn on Location in Quick Settings or search above.');
  }

  onStatus?.('Acquiring GPS lock...');
  try {
    const pos: any = await withTimeout<any>(
      Location.getCurrentPositionAsync({
        accuracy: Location.Accuracy.High,
      }),
      12000,
      'High-accuracy GPS lock timed out.'
    );
    const { latitude, longitude, accuracy } = pos.coords;
    onStatus?.(accuracy != null ? `GPS locked (±${Math.round(accuracy)}m)` : 'GPS locked');
    return {
      latitude,
      longitude,
      accuracy: typeof accuracy === 'number' ? accuracy : null,
    };
  } catch {
    // Indoor fallback: try balanced fused location (Wi-Fi + Cell + GPS), then recent accurate fix
    onStatus?.('Refining Wi-Fi/GPS fix...');
    try {
      const balanced: any = await withTimeout<any>(
        Location.getCurrentPositionAsync({
          accuracy: Location.Accuracy.Balanced,
        }),
        8000,
        'Indoor location lock timed out.'
      );
      const { latitude, longitude, accuracy } = balanced.coords;
      onStatus?.(accuracy != null ? `GPS locked (±${Math.round(accuracy)}m)` : 'GPS locked');
      return {
        latitude,
        longitude,
        accuracy: typeof accuracy === 'number' ? accuracy : null,
      };
    } catch {
      const lastKnown: any = await withTimeout<any>(
        Location.getLastKnownPositionAsync({
          maxAge: 180000,
          requiredAccuracy: 250,
        }),
        3000,
        'Cached GPS lookup timed out.'
      ).catch(() => null);

      if (lastKnown?.coords) {
        const { latitude, longitude, accuracy } = lastKnown.coords;
        onStatus?.(accuracy != null ? `GPS locked (±${Math.round(accuracy)}m)` : 'GPS locked');
        return {
          latitude,
          longitude,
          accuracy: typeof accuracy === 'number' ? accuracy : null,
        };
      }
      throw new Error(
        'Could not get a GPS fix indoors. Move near a window or tap your location on the map.'
      );
    }
  }
}

/**
 * Native Android/iOS implementation:
 * Uses `expo-location` with strict timeouts on permission check,
 * Play Services prompt, and high-accuracy -> balanced -> cached lookup.
 */
export async function getPreciseDeviceLocation(
  onStatus?: LocationProgressCallback
): Promise<PreciseCoordinates> {
  return getLocationViaExpo(onStatus);
}
