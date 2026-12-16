import React, { useState, useEffect, useRef } from 'react';
import {
  View,
  Text,
  TextInput,
  Pressable,
  Image,
  ActivityIndicator,
  Platform,
} from 'react-native';
import {
  MapPin,
  Search,
  ZoomIn,
  ZoomOut,
  Navigation,
  Check,
  X,
} from 'lucide-react-native';
import { useColorScheme } from 'nativewind';
import { colors, radius, shadows, typography } from '../../theme';
import { getPreciseDeviceLocation } from '../utils/preciseLocation';

export interface SelectedLocation {
  address: string;
  city: string;
  state: string;
  country: string;
  latitude: number;
  longitude: number;
  accuracy?: number | null;
  landmark?: string;
  placeId?: string;
}

interface NominatimItem {
  place_id: number | string;
  display_name: string;
  lat: string;
  lon: string;
  address?: {
    road?: string;
    suburb?: string;
    neighbourhood?: string;
    city?: string;
    town?: string;
    village?: string;
    county?: string;
    state?: string;
    country?: string;
  };
}

interface OsmLocationPickerProps {
  value: SelectedLocation | null;
  onChange: (loc: SelectedLocation) => void;
  landmarkValue: string;
  onLandmarkChange: (text: string) => void;
}

const DEFAULT_LAT = 6.5244; // Lagos center before user searches/pins
const DEFAULT_LON = 3.3792;
const TILE_SIZE = 128;

function latLonToTile(lat: number, lon: number, zoom: number) {
  const n = Math.pow(2, zoom);
  const clampedLat = Math.max(-85, Math.min(85, lat));
  const latRad = (clampedLat * Math.PI) / 180;
  const xExact = ((lon + 180) / 360) * n;
  const yExact =
    ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n;
  const xTile = Math.floor(xExact);
  const yTile = Math.floor(yExact);
  const fracX = xExact - xTile;
  const fracY = yExact - yTile;
  return { xTile, yTile, fracX, fracY, maxTile: n };
}

function tileToLatLon(xTileExact: number, yTileExact: number, zoom: number) {
  const n = Math.pow(2, zoom);
  const lon = (xTileExact / n) * 360 - 180;
  const latRad = Math.atan(Math.sinh(Math.PI * (1 - (2 * yTileExact) / n)));
  const lat = (latRad * 180) / Math.PI;
  return {
    latitude: Number(lat.toFixed(6)),
    longitude: Number(lon.toFixed(6)),
  };
}

function extractCityAndState(addr?: NominatimItem['address'], fallbackName?: string) {
  const city =
    addr?.city ||
    addr?.town ||
    addr?.suburb ||
    addr?.neighbourhood ||
    addr?.county ||
    addr?.village ||
    fallbackName?.split(',')[1]?.trim() ||
    'Lagos';
  const state =
    addr?.state ||
    addr?.county ||
    fallbackName?.split(',')[2]?.trim() ||
    'Lagos';
  const country = addr?.country || 'Nigeria';
  return { city, state, country };
}

/**
 * Interactive OpenStreetMap location picker powered by live Nominatim geocoding + OSM slippy tiles.
 * Works identically on iOS, Android, and Web without native map SDK lock-in.
 */
export function OsmLocationPicker({
  value,
  onChange,
  landmarkValue,
  onLandmarkChange,
}: OsmLocationPickerProps) {
  const { colorScheme } = useColorScheme();
  const c = colorScheme === 'dark' ? colors.dark : colors.light;

  const [query, setQuery] = useState(value?.address || '');
  const [results, setResults] = useState<NominatimItem[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [zoom, setZoom] = useState(14);
  const [locating, setLocating] = useState(false);
  const [gpsStatus, setGpsStatus] = useState<string | null>(null);
  const [mapLayout, setMapLayout] = useState({ width: 320, height: 196 });

  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const geocodeSeqRef = useRef(0);

  const activeLat = value?.latitude ?? DEFAULT_LAT;
  const activeLon = value?.longitude ?? DEFAULT_LON;

  useEffect(() => {
    const trimmed = query.trim();
    if (trimmed.length < 2) {
      setResults([]);
      setSearchError(null);
      return;
    }
    // Avoid re-searching right after selecting the exact display_name
    if (value && trimmed === value.address) {
      return;
    }

    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(async () => {
      setSearching(true);
      setSearchError(null);
      try {
        const url = `https://nominatim.openstreetmap.org/search?format=json&addressdetails=1&limit=5&q=${encodeURIComponent(
          trimmed
        )}`;
        const headers: Record<string, string> = { Accept: 'application/json' };
        if (Platform.OS !== 'web') {
          headers['User-Agent'] = 'BibloMerchantApp/1.0 (+https://biblio.africa; oseghaleleonard39@gmail.com)';
        }
        const res = await fetch(url, { headers });
        if (!res.ok) throw new Error(`Search unavailable (${res.status})`);
        const data = (await res.json()) as NominatimItem[];
        setResults(Array.isArray(data) ? data : []);
      } catch (err: any) {
        setSearchError("Couldn't reach OpenStreetMap right now. Check connection or tap the map pin.");
      } finally {
        setSearching(false);
      }
    }, 450);

    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
    };
  }, [query]);

  const reverseGeocode = async (
    lat: number,
    lon: number,
    labelPrefix?: string,
    accuracy?: number | null
  ) => {
    const seq = ++geocodeSeqRef.current;

    // Immediately update active pin coordinates so stale locations (like Idi Oro) never persist
    const coordLabel = labelPrefix || `${lat.toFixed(5)}, ${lon.toFixed(5)}`;
    onChange({
      address: coordLabel,
      city: 'Resolving area...',
      state: 'Pin updated',
      country: 'Nigeria',
      latitude: lat,
      longitude: lon,
      accuracy: accuracy ?? null,
      landmark: landmarkValue.trim() || undefined,
    });

    try {
      const url = `https://nominatim.openstreetmap.org/reverse?format=json&addressdetails=1&lat=${lat}&lon=${lon}`;
      const headers: Record<string, string> = { Accept: 'application/json' };
      if (Platform.OS !== 'web') {
        headers['User-Agent'] = 'BibloMerchantApp/1.0 (+https://biblio.africa; oseghaleleonard39@gmail.com)';
      }
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 5000);
      const res = await fetch(url, { headers, signal: controller.signal }).finally(() =>
        clearTimeout(timer)
      );
      if (seq !== geocodeSeqRef.current) return;
      if (res.ok) {
        const item = (await res.json()) as NominatimItem;
        if (seq !== geocodeSeqRef.current) return;
        if (item?.display_name) {
          const { city, state, country } = extractCityAndState(item.address, item.display_name);
          const next: SelectedLocation = {
            address: item.display_name,
            city,
            state,
            country,
            latitude: lat,
            longitude: lon,
            accuracy: accuracy ?? null,
            landmark: landmarkValue.trim() || undefined,
            placeId: String(item.place_id || ''),
          };
          setQuery(item.display_name);
          onChange(next);
          return;
        }
      }
    } catch {
      // Fall through to ArcGIS reverse geocoder below
    }

    if (seq !== geocodeSeqRef.current) return;

    try {
      const arcUrl = `https://geocode.arcgis.com/arcgis/rest/services/World/GeocodeServer/reverseGeocode?f=json&location=${lon},${lat}`;
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 5000);
      const arcRes = await fetch(arcUrl, { signal: controller.signal }).finally(() =>
        clearTimeout(timer)
      );
      if (seq !== geocodeSeqRef.current) return;
      if (arcRes.ok) {
        const arcJson = await arcRes.json();
        const addr = arcJson?.address;
        if (addr) {
          const city =
            addr.District || addr.Neighborhood || addr.City || addr.Subregion || 'Pinned Area';
          const state = addr.Region || addr.City || 'Nigeria';
          const country = addr.CntryName || 'Nigeria';
          const fullAddr = addr.LongLabel || addr.Match_addr || `${city}, ${state}`;
          setQuery(fullAddr);
          onChange({
            address: fullAddr,
            city,
            state,
            country,
            latitude: lat,
            longitude: lon,
            accuracy: accuracy ?? null,
            landmark: landmarkValue.trim() || undefined,
          });
          return;
        }
      }
    } catch {
      // Keep fresh coordinate pin below
    }

    if (seq !== geocodeSeqRef.current) return;

    onChange({
      address: coordLabel,
      city: 'Pinned Location',
      state: `${lat.toFixed(3)}, ${lon.toFixed(3)}`,
      country: 'Nigeria',
      latitude: lat,
      longitude: lon,
      accuracy: accuracy ?? null,
      landmark: landmarkValue.trim() || undefined,
    });
  };

  const handleSelectItem = (item: NominatimItem) => {
    geocodeSeqRef.current += 1;
    const lat = Number(item.lat);
    const lon = Number(item.lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) return;
    const { city, state, country } = extractCityAndState(item.address, item.display_name);
    setQuery(item.display_name);
    setResults([]);
    setZoom(15);
    onChange({
      address: item.display_name,
      city,
      state,
      country,
      latitude: lat,
      longitude: lon,
      landmark: landmarkValue.trim() || undefined,
      placeId: String(item.place_id),
    });
  };

  const handleUseCurrentLocation = async () => {
    setLocating(true);
    setSearchError(null);
    setGpsStatus('Initializing GPS...');
    try {
      const coords = await getPreciseDeviceLocation((msg) => setGpsStatus(msg));
      setGpsStatus('Resolving street address...');
      await reverseGeocode(coords.latitude, coords.longitude, undefined, coords.accuracy);
      setZoom(16);
    } catch (err: any) {
      setGpsStatus(null);
      setSearchError(
        err?.message || 'Could not acquire hardware GPS lock. Search your street or tap the map below.'
      );
    } finally {
      setGpsStatus(null);
      setLocating(false);
    }
  };

  // Slippy 3x3 tile calculation anchored around active coordinate
  const { xTile, yTile, fracX, fracY, maxTile } = latLonToTile(activeLat, activeLon, zoom);
  const centerX = mapLayout.width / 2;
  const centerY = mapLayout.height / 2;
  const originLeft = centerX - (1 + fracX) * TILE_SIZE;
  const originTop = centerY - (1 + fracY) * TILE_SIZE;

  const handleMapTap = (evt: any) => {
    const locX = evt?.nativeEvent?.locationX;
    const locY = evt?.nativeEvent?.locationY;
    if (typeof locX !== 'number' || typeof locY !== 'number') return;
    const dxTiles = (locX - centerX) / TILE_SIZE;
    const dyTiles = (locY - centerY) / TILE_SIZE;
    const nextX = xTile + fracX + dxTiles;
    const nextY = yTile + fracY + dyTiles;
    const coords = tileToLatLon(nextX, nextY, zoom);
    reverseGeocode(coords.latitude, coords.longitude);
  };

  return (
    <View>
      {/* Search Box */}
      <Text
        style={{ color: c.textTertiary }}
        className="text-[11px] font-bold uppercase tracking-wider mb-1.5 ml-1"
      >
        Search OpenStreetMap for your shop or street
      </Text>
      <View
        style={{
          backgroundColor: c.surface,
          borderColor: c.border,
          borderRadius: radius.md,
          ...shadows.sm,
        }}
        className="flex-row items-center border px-3.5 h-13 mb-2"
      >
        <Search size={17} color={c.accent} />
        <TextInput
          style={{ color: c.textPrimary }}
          className="flex-1 text-sm font-medium ml-2.5 py-2.5"
          placeholder="Search street, market, estate, or city..."
          placeholderTextColor={c.textTertiary}
          value={query}
          onChangeText={(t) => {
            setQuery(t);
            if (value && t !== value.address) {
              // Keep coords while user types a new query
            }
          }}
        />
        {searching ? (
          <ActivityIndicator size="small" color={c.accent} />
        ) : query.length > 0 ? (
          <Pressable
            onPress={() => {
              setQuery('');
              setResults([]);
            }}
            hitSlop={10}
            className="p-1"
          >
            <X size={16} color={c.textTertiary} />
          </Pressable>
        ) : null}
      </View>

      {/* Autocomplete Results from OpenStreetMap Nominatim */}
      {results.length > 0 && (
        <View
          style={{
            backgroundColor: c.surface,
            borderColor: c.border,
            borderRadius: radius.md,
            ...shadows.md,
          }}
          className="border mb-3 overflow-hidden"
        >
          {results.map((item, idx) => (
            <Pressable
              key={String(item.place_id)}
              onPress={() => handleSelectItem(item)}
              style={{
                borderBottomColor: c.border,
                borderBottomWidth: idx < results.length - 1 ? 1 : 0,
              }}
              className="px-3.5 py-3 flex-row items-center active:opacity-70"
            >
              <MapPin size={15} color={c.accent} style={{ marginRight: 8 }} />
              <Text style={{ color: c.textPrimary }} className="text-xs font-medium flex-1" numberOfLines={2}>
                {item.display_name}
              </Text>
            </Pressable>
          ))}
        </View>
      )}

      {searchError && (
        <Text style={{ color: c.review }} className="text-xs mb-2 ml-1 font-medium">
          {searchError}
        </Text>
      )}

      {/* Interactive Live OpenStreetMap Slippy Tile Card */}
      <View
        style={{
          backgroundColor: c.surfaceAlt,
          borderColor: c.border,
          borderRadius: radius.md,
          height: 196,
          overflow: 'hidden',
          ...shadows.sm,
        }}
        className="border mb-3 relative"
        onLayout={(e) => {
          const { width, height } = e.nativeEvent.layout;
          if (width > 0 && height > 0) setMapLayout({ width, height });
        }}
      >
        <Pressable onPress={handleMapTap} className="flex-1 w-full h-full">
          <View pointerEvents="none" style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 }}>
            {[-1, 0, 1].map((dy) =>
              [-1, 0, 1].map((dx) => {
                const tx = ((xTile + dx) % maxTile + maxTile) % maxTile;
                const ty = yTile + dy;
                if (ty < 0 || ty >= maxTile) return null;
                return (
                  <Image
                    key={`esri-${zoom}-${tx}-${ty}`}
                    source={{
                      uri: `https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/${zoom}/${ty}/${tx}`,
                    }}
                    style={{
                      position: 'absolute',
                      left: originLeft + (dx + 1) * TILE_SIZE,
                      top: originTop + (dy + 1) * TILE_SIZE,
                      width: TILE_SIZE,
                      height: TILE_SIZE,
                    }}
                    resizeMode="cover"
                  />
                );
              })
            )}
          </View>

          {/* Center Pin Marker */}
          <View
            pointerEvents="none"
            style={{
              position: 'absolute',
              left: centerX - 18,
              top: centerY - 34,
              alignItems: 'center',
            }}
          >
            <View
              style={{
                backgroundColor: c.accent,
                borderColor: '#FFFFFF',
                borderWidth: 2.5,
                ...shadows.md,
              }}
              className="w-9 h-9 rounded-full items-center justify-center"
            >
              <MapPin size={18} color="#FFFFFF" />
            </View>
            <View
              style={{
                width: 6,
                height: 6,
                borderRadius: 3,
                backgroundColor: '#0F1115',
                opacity: 0.35,
                marginTop: 2,
              }}
            />
          </View>
        </Pressable>

        {/* Map Controls Overlay */}
        <View
          style={{ position: 'absolute', top: 10, right: 10, gap: 6 }}
          pointerEvents="box-none"
        >
          <Pressable
            onPress={() => setZoom((z) => Math.min(17, z + 1))}
            style={{ backgroundColor: c.surface, borderColor: c.border, ...shadows.sm }}
            className="w-9 h-9 rounded-full border items-center justify-center active:opacity-80"
            accessibilityLabel="Zoom in"
          >
            <ZoomIn size={16} color={c.textPrimary} />
          </Pressable>
          <Pressable
            onPress={() => setZoom((z) => Math.max(11, z - 1))}
            style={{ backgroundColor: c.surface, borderColor: c.border, ...shadows.sm }}
            className="w-9 h-9 rounded-full border items-center justify-center active:opacity-80"
            accessibilityLabel="Zoom out"
          >
            <ZoomOut size={16} color={c.textPrimary} />
          </Pressable>
        </View>

        <Pressable
          onPress={handleUseCurrentLocation}
          disabled={locating}
          style={{
            position: 'absolute',
            bottom: 10,
            left: 10,
            backgroundColor: c.surface,
            borderColor: c.border,
            ...shadows.sm,
          }}
          className="px-3 py-1.5 rounded-full border flex-row items-center active:opacity-80"
        >
          {locating ? (
            <ActivityIndicator size="small" color={c.accent} style={{ marginRight: 6 }} />
          ) : (
            <Navigation size={13} color={c.accent} style={{ marginRight: 6 }} />
          )}
          <Text style={{ color: c.textPrimary }} className="text-[11px] font-bold">
            {locating ? gpsStatus || 'Acquiring GPS...' : 'Lock exact GPS'}
          </Text>
        </Pressable>

        <View
          style={{
            position: 'absolute',
            bottom: 10,
            right: 10,
            backgroundColor: 'rgba(255,255,255,0.88)',
          }}
          className="px-2 py-0.5 rounded"
        >
          <Text className="text-[9px] font-semibold text-neutral-700">
            © Esri, OpenStreetMap
          </Text>
        </View>
      </View>

      {/* Pinned Confirmation Readout */}
      {value && (
        <View
          style={{
            backgroundColor: c.settledTint,
            borderColor: c.settled,
            borderRadius: radius.md,
          }}
          className="border px-3.5 py-2.5 mb-3 flex-row items-center"
        >
          <Check size={15} color={c.settled} style={{ marginRight: 8 }} />
          <View className="flex-1">
            <Text style={{ color: c.settled }} className="text-xs font-bold" numberOfLines={1}>
              Pinned: {value.city}, {value.state}
            </Text>
            <Text style={{ color: c.textSecondary, ...typography.mono }} className="text-[11px] mt-0.5">
              {value.latitude.toFixed(5)}, {value.longitude.toFixed(5)}
              {typeof value.accuracy === 'number' ? ` · ±${Math.round(value.accuracy)}m GPS` : ''}
            </Text>
          </View>
        </View>
      )}

      {/* Optional Shop Suite / Floor Landmark */}
      <Text
        style={{ color: c.textTertiary }}
        className="text-[11px] font-bold uppercase tracking-wider mt-1 mb-1.5 ml-1"
      >
        Shop Suite / Landmark Note (Optional)
      </Text>
      <View
        style={{
          backgroundColor: c.surface,
          borderColor: c.border,
          borderRadius: radius.md,
          ...shadows.sm,
        }}
        className="flex-row items-center border px-4 h-13 mb-4"
      >
        <MapPin size={17} color={c.textTertiary} />
        <TextInput
          style={{ color: c.textPrimary }}
          className="flex-1 text-sm font-medium ml-2.5 py-3"
          placeholder="e.g. Shop 14, 2nd floor beside Access Bank"
          placeholderTextColor={c.textTertiary}
          value={landmarkValue}
          onChangeText={onLandmarkChange}
        />
      </View>
    </View>
  );
}
