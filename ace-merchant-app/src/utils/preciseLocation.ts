export interface PreciseCoordinates {
  latitude: number;
  longitude: number;
  accuracy: number | null;
}

export type LocationProgressCallback = (status: string) => void;

/**
 * Web implementation: bypasses IP geolocation by enforcing hardware/Wi-Fi
 * triangulation via `enableHighAccuracy: true` and `maximumAge: 0`.
 */
export async function getPreciseDeviceLocation(
  onStatus?: LocationProgressCallback
): Promise<PreciseCoordinates> {
  if (typeof navigator === 'undefined' || !navigator.geolocation) {
    throw new Error('Location is not supported by this browser. Search your street above instead.');
  }

  onStatus?.('Requesting browser GPS lock...');

  return new Promise<PreciseCoordinates>((resolve, reject) => {
    navigator.geolocation.getCurrentPosition(
      (position) => {
        const { latitude, longitude, accuracy } = position.coords;
        onStatus?.(
          accuracy != null
            ? `GPS locked (±${Math.round(accuracy)}m)`
            : 'GPS locked'
        );
        resolve({
          latitude,
          longitude,
          accuracy: typeof accuracy === 'number' ? accuracy : null,
        });
      },
      (error) => {
        if (error.code === 1) {
          reject(new Error('Location access declined. Allow permission or search your street above.'));
        } else if (error.code === 3) {
          reject(new Error('GPS lock timed out. Move near a window or search your street above.'));
        } else {
          reject(new Error(error.message || 'Could not acquire GPS location.'));
        }
      },
      {
        enableHighAccuracy: true,
        timeout: 15000,
        maximumAge: 0,
      }
    );
  });
}
