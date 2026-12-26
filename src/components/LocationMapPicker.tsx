import { useCallback, useEffect, useId, useRef, useState } from 'react';
import {
  LngLatBounds,
  Map as MapLibreMap,
  Marker,
  setWorkerUrl,
  type GeoJSONSource,
  type MapMouseEvent,
  type StyleSpecification,
} from 'maplibre-gl';
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';
import 'maplibre-gl/dist/maplibre-gl.css';
import { Loader2, LocateFixed, MapPin, Navigation, Search, X } from 'lucide-react';
import { APU_CAMPUS } from '../data/stops';
import { calcDistanceKm } from '../lib/utils';
import type { CustomSpotLocation, Direction } from '../types';

setWorkerUrl(workerUrl);

// Lightweight OpenFreeMap vector styles (~20–24 KB vs 42 KB liberty) for snappy mobile loads
const OPENFREEMAP_LIGHT_STYLE = 'https://tiles.openfreemap.org/styles/positron';
const OPENFREEMAP_DARK_STYLE = 'https://tiles.openfreemap.org/styles/dark';
const OPENFREEMAP_PLANET_TILEJSON = 'https://tiles.openfreemap.org/planet';
const ROUTE_SOURCE_ID = 'fairshare-route';
const ROUTE_LAYER_ID = 'fairshare-route-line';

const resolvedStyleCache = new Map<string, StyleSpecification>();
const inFlightStyleCache = new Map<string, Promise<StyleSpecification | string>>();
let planetTileJsonPromise: Promise<Record<string, unknown> | null> | null = null;

function fetchPlanetTileJson(): Promise<Record<string, unknown> | null> {
  if (!planetTileJsonPromise) {
    planetTileJsonPromise = fetch(OPENFREEMAP_PLANET_TILEJSON)
      .then((res) => (res.ok ? (res.json() as Promise<Record<string, unknown>>) : null))
      .catch(() => null);
  }
  return planetTileJsonPromise;
}

/**
 * Fetches & caches the OpenFreeMap style JSON with the `planet` TileJSON inlined in parallel,
 * cutting out a sequential network waterfall on every map mount.
 */
function loadFastMapStyle(styleUrl: string): Promise<StyleSpecification | string> {
  const cached = resolvedStyleCache.get(styleUrl);
  if (cached) return Promise.resolve(cached);

  const pending = inFlightStyleCache.get(styleUrl);
  if (pending) return pending;

  const task = Promise.all([
    fetch(styleUrl).then((res) => (res.ok ? (res.json() as Promise<StyleSpecification>) : null)),
    fetchPlanetTileJson(),
  ])
    .then(([styleJson, tileJson]) => {
      if (!styleJson) return styleUrl;
      const cloned: StyleSpecification = {
        ...styleJson,
        sources: { ...styleJson.sources },
      };
      const om = cloned.sources?.openmaptiles as Record<string, unknown> | undefined;
      if (om && tileJson && Array.isArray(tileJson.tiles)) {
        const { url: _unusedUrl, ...rest } = om;
        void _unusedUrl;
        cloned.sources.openmaptiles = {
          ...rest,
          tiles: tileJson.tiles,
          minzoom: typeof tileJson.minzoom === 'number' ? tileJson.minzoom : 0,
          maxzoom: typeof tileJson.maxzoom === 'number' ? tileJson.maxzoom : 14,
        } as StyleSpecification['sources'][string];
      }
      resolvedStyleCache.set(styleUrl, cloned);
      return cloned;
    })
    .catch(() => styleUrl)
    .finally(() => {
      inFlightStyleCache.delete(styleUrl);
    });

  inFlightStyleCache.set(styleUrl, task);
  return task;
}

/** Gently warms up the active OpenFreeMap style & TileJSON during browser idle time. */
export function preloadOpenFreeMap(): void {
  if (typeof window === 'undefined') return;
  const styleUrl = isDocumentDarkTheme() ? OPENFREEMAP_DARK_STYLE : OPENFREEMAP_LIGHT_STYLE;
  const run = () => {
    void loadFastMapStyle(styleUrl);
  };
  if (typeof window.requestIdleCallback === 'function') {
    window.requestIdleCallback(run);
  } else {
    globalThis.setTimeout(run, 1200);
  }
}

function isDocumentDarkTheme(): boolean {
  if (typeof document === 'undefined') return false;
  const theme = document.documentElement.dataset.theme;
  if (theme === 'dark') return true;
  if (theme === 'light') return false;
  return window.matchMedia?.('(prefers-color-scheme: dark)').matches ?? false;
}

function buildRouteGeoJson(pinLat: number, pinLng: number) {
  return {
    type: 'Feature' as const,
    properties: {},
    geometry: {
      type: 'LineString' as const,
      coordinates: [
        [pinLng, pinLat],
        [APU_CAMPUS.lng, APU_CAMPUS.lat],
      ],
    },
  };
}

interface NominatimResult {
  place_id: number;
  display_name: string;
  name?: string;
  lat: string;
  lon: string;
  address?: {
    amenity?: string;
    building?: string;
    residential?: string;
    neighbourhood?: string;
    suburb?: string;
    road?: string;
    city?: string;
    town?: string;
  };
}

interface LocationMapPickerProps {
  value: CustomSpotLocation | null;
  direction: Direction;
  onChange: (spot: CustomSpotLocation) => void;
  compact?: boolean;
}

const DEFAULT_PIN: CustomSpotLocation = {
  name: '',
  lat: 3.0582,
  lng: 101.6935,
};

function formatNominatimTitle(item: NominatimResult): { title: string; subtitle: string } {
  const addr = item.address;
  const primary =
    item.name?.trim() ||
    addr?.amenity ||
    addr?.building ||
    addr?.residential ||
    addr?.road ||
    item.display_name.split(',')[0]?.trim() ||
    'Selected location';

  const parts = item.display_name
    .split(',')
    .map((p) => p.trim())
    .filter((p) => p && p.toLowerCase() !== primary.toLowerCase());

  return {
    title: primary,
    subtitle: parts.slice(0, 2).join(', '),
  };
}

export function LocationMapPicker({
  value,
  direction,
  onChange,
  compact = false,
}: LocationMapPickerProps) {
  const inputId = useId();
  const [query, setQuery] = useState(value?.name ?? '');
  const [suggestions, setSuggestions] = useState<NominatimResult[]>([]);
  const [searching, setSearching] = useState(false);
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [locating, setLocating] = useState(false);
  const [reversing, setReversing] = useState(false);
  const [mapReady, setMapReady] = useState(false);
  const [geoError, setGeoError] = useState<string | null>(null);

  const mapContainerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MapLibreMap | null>(null);
  const userMarkerRef = useRef<Marker | null>(null);
  const pinCoordsRef = useRef<{ lat: number; lng: number }>({
    lat: value?.lat ?? DEFAULT_PIN.lat,
    lng: value?.lng ?? DEFAULT_PIN.lng,
  });
  const abortRef = useRef<AbortController | null>(null);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  const pinLat = value?.lat ?? DEFAULT_PIN.lat;
  const pinLng = value?.lng ?? DEFAULT_PIN.lng;
  pinCoordsRef.current = { lat: pinLat, lng: pinLng };

  // Keep text input synced when parent updates value externally (e.g. feed -> modal)
  useEffect(() => {
    if (value?.name !== undefined && value.name !== query) {
      setQuery(value.name);
    }
    // Only react to external value changes
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value?.name, value?.lat, value?.lng]);

  const reverseGeocode = useCallback(async (lat: number, lng: number) => {
    setReversing(true);
    try {
      const url = `https://nominatim.openstreetmap.org/reverse?format=json&lat=${encodeURIComponent(
        lat.toFixed(6)
      )}&lon=${encodeURIComponent(lng.toFixed(6))}&zoom=17&addressdetails=1`;
      const res = await fetch(url, {
        headers: { Accept: 'application/json' },
      });
      if (!res.ok) throw new Error('Reverse geocode failed');
      const data = (await res.json()) as NominatimResult;
      const { title, subtitle } = formatNominatimTitle(data);
      setQuery(title);
      onChangeRef.current({
        name: title,
        address: subtitle,
        lat,
        lng,
      });
    } catch {
      const fallbackName = `Pinned (${lat.toFixed(4)}, ${lng.toFixed(4)})`;
      setQuery(fallbackName);
      onChangeRef.current({
        name: fallbackName,
        lat,
        lng,
      });
    } finally {
      setReversing(false);
    }
  }, []);

  // Initialize OpenFreeMap (MapLibre GL JS) once
  useEffect(() => {
    const container = mapContainerRef.current;
    if (!container || mapRef.current) return;

    let cancelled = false;
    setMapReady(false);

    const initialStyleUrl = isDocumentDarkTheme()
      ? OPENFREEMAP_DARK_STYLE
      : OPENFREEMAP_LIGHT_STYLE;
    const preloadedStyle = resolvedStyleCache.get(initialStyleUrl);

    const map = new MapLibreMap({
      container,
      style: preloadedStyle ?? { version: 8, sources: {}, layers: [] },
      center: [pinLng, pinLat],
      zoom: 14,
      attributionControl: false,
      dragRotate: false,
      pitchWithRotate: false,
      fadeDuration: 0,
      maxTileCacheSize: 50,
    });

    const syncRouteLayer = () => {
      if (cancelled) return;
      const { lat, lng } = pinCoordsRef.current;
      const geojson = buildRouteGeoJson(lat, lng);
      const existingSource = map.getSource(ROUTE_SOURCE_ID) as GeoJSONSource | undefined;
      if (existingSource) {
        existingSource.setData(geojson);
        return;
      }
      if (!map.getStyle()?.layers) return;
      map.addSource(ROUTE_SOURCE_ID, {
        type: 'geojson',
        data: geojson,
      });
      map.addLayer({
        id: ROUTE_LAYER_ID,
        type: 'line',
        source: ROUTE_SOURCE_ID,
        layout: {
          'line-cap': 'round',
          'line-join': 'round',
        },
        paint: {
          'line-color': '#10b981',
          'line-width': 2.5,
          'line-opacity': 0.8,
          'line-dasharray': [2.2, 2.2],
        },
      });
    };

    map.on('style.load', syncRouteLayer);
    const markReady = () => {
      if (cancelled) return;
      const layerCount = map.getStyle()?.layers?.length ?? 0;
      if (layerCount > 2) {
        setMapReady(true);
      }
    };
    map.on('load', markReady);
    map.on('idle', markReady);

    if (!preloadedStyle) {
      void loadFastMapStyle(initialStyleUrl).then((resolved) => {
        if (!cancelled && mapRef.current === map) {
          map.setStyle(resolved);
        }
      });
    }

    // Subtle APU Campus anchor pin
    const campusEl = document.createElement('div');
    campusEl.className = 'fs-map-campus-badge';
    campusEl.textContent = 'APU';
    new Marker({ element: campusEl, anchor: 'center' })
      .setLngLat([APU_CAMPUS.lng, APU_CAMPUS.lat])
      .addTo(map);

    // Draggable emerald pin for the student's chosen custom spot
    const userEl = document.createElement('div');
    userEl.className = 'fs-map-user-icon';
    userEl.innerHTML = `<div class="fs-map-pin"><span class="fs-map-pin-dot"></span></div>`;

    const userMarker = new Marker({
      element: userEl,
      anchor: 'bottom',
      draggable: true,
    })
      .setLngLat([pinLng, pinLat])
      .addTo(map);

    const handlePinMoved = (lat: number, lng: number) => {
      setGeoError(null);
      setDropdownOpen(false);
      pinCoordsRef.current = { lat, lng };
      userMarker.setLngLat([lng, lat]);
      const source = map.getSource(ROUTE_SOURCE_ID) as GeoJSONSource | undefined;
      source?.setData(buildRouteGeoJson(lat, lng));
      void reverseGeocode(lat, lng);
    };

    map.on('click', (e: MapMouseEvent) => {
      handlePinMoved(e.lngLat.lat, e.lngLat.lng);
    });

    userMarker.on('dragend', () => {
      const pos = userMarker.getLngLat();
      handlePinMoved(pos.lat, pos.lng);
    });

    // Fit both APU and initial pin cleanly
    const bounds = new LngLatBounds();
    bounds.extend([pinLng, pinLat]);
    bounds.extend([APU_CAMPUS.lng, APU_CAMPUS.lat]);
    map.fitBounds(bounds, { padding: 44, maxZoom: 15, duration: 0 });

    mapRef.current = map;
    userMarkerRef.current = userMarker;

    // Keep map style synced if user toggles Light/Dark theme while open
    let currentStyleUrl = initialStyleUrl;
    const themeObserver = new MutationObserver(() => {
      const nextStyleUrl = isDocumentDarkTheme()
        ? OPENFREEMAP_DARK_STYLE
        : OPENFREEMAP_LIGHT_STYLE;
      if (nextStyleUrl !== currentStyleUrl) {
        currentStyleUrl = nextStyleUrl;
        void loadFastMapStyle(nextStyleUrl).then((resolved) => {
          if (!cancelled && mapRef.current === map) {
            map.setStyle(resolved);
          }
        });
      }
    });
    themeObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme'],
    });

    // Ensure canvas resizes properly inside modal dialogs or dynamic containers
    const ro = new ResizeObserver(() => {
      map.resize();
    });
    ro.observe(container);

    return () => {
      cancelled = true;
      themeObserver.disconnect();
      ro.disconnect();
      map.remove();
      mapRef.current = null;
      userMarkerRef.current = null;
    };
    // Init once; coordinate updates handled below
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reverseGeocode]);

  // Keep marker + route line synced when value lat/lng updates from search/GPS/parent
  useEffect(() => {
    const map = mapRef.current;
    const marker = userMarkerRef.current;
    if (!map || !marker) return;

    const current = marker.getLngLat();
    const moved =
      Math.abs(current.lat - pinLat) > 0.00005 || Math.abs(current.lng - pinLng) > 0.00005;
    if (moved) {
      marker.setLngLat([pinLng, pinLat]);
      const source = map.getSource(ROUTE_SOURCE_ID) as GeoJSONSource | undefined;
      source?.setData(buildRouteGeoJson(pinLat, pinLng));
      const bounds = new LngLatBounds();
      bounds.extend([pinLng, pinLat]);
      bounds.extend([APU_CAMPUS.lng, APU_CAMPUS.lat]);
      map.fitBounds(bounds, { padding: 44, maxZoom: 15, duration: 450 });
    }
  }, [pinLat, pinLng]);

  // Debounced OpenStreetMap Nominatim location search biased around APU / Bukit Jalil / KL
  useEffect(() => {
    const trimmed = query.trim();
    if (!dropdownOpen || trimmed.length < 3) {
      setSuggestions([]);
      setSearching(false);
      return;
    }

    const timer = window.setTimeout(async () => {
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      setSearching(true);

      try {
        const params = new URLSearchParams({
          format: 'json',
          q: trimmed,
          countrycodes: 'my',
          viewbox: '101.55,3.20,101.85,2.90',
          limit: '5',
          addressdetails: '1',
        });
        const res = await fetch(
          `https://nominatim.openstreetmap.org/search?${params.toString()}`,
          {
            signal: controller.signal,
            headers: { Accept: 'application/json' },
          }
        );
        if (!res.ok) throw new Error('Search failed');
        const data = (await res.json()) as NominatimResult[];
        setSuggestions(data);
      } catch (err) {
        if ((err as Error).name !== 'AbortError') {
          setSuggestions([]);
        }
      } finally {
        if (!controller.signal.aborted) {
          setSearching(false);
        }
      }
    }, 340);

    return () => {
      window.clearTimeout(timer);
    };
  }, [query, dropdownOpen]);

  const handleSelectSuggestion = (item: NominatimResult) => {
    const lat = Number(item.lat);
    const lng = Number(item.lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return;
    const { title, subtitle } = formatNominatimTitle(item);
    setQuery(title);
    setSuggestions([]);
    setDropdownOpen(false);
    setGeoError(null);
    onChange({
      name: title,
      address: subtitle,
      lat,
      lng,
    });
  };

  const handleUseMyGps = () => {
    setGeoError(null);
    if (!('geolocation' in navigator)) {
      setGeoError('GPS is not available on this device. Tap the map to pin instead.');
      return;
    }
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLocating(false);
        void reverseGeocode(pos.coords.latitude, pos.coords.longitude);
      },
      () => {
        setLocating(false);
        setGeoError('Could not read GPS location. Allow location access or tap the map.');
      },
      { enableHighAccuracy: true, timeout: 8000, maximumAge: 30_000 }
    );
  };

  const distanceKm = calcDistanceKm(pinLat, pinLng, APU_CAMPUS.lat, APU_CAMPUS.lng);

  return (
    <div className="flex flex-col gap-2.5">
      {/* Location Search Input */}
      <div className="relative">
        <label htmlFor={inputId} className="sr-only">
          {direction === 'to_apu' ? 'Search pickup location' : 'Search drop-off location'}
        </label>
        <div className="relative flex items-center">
          <Search
            className="w-4 h-4 absolute left-3.5 pointer-events-none"
            style={{ color: 'var(--text-muted)' }}
            aria-hidden="true"
          />
          <input
            id={inputId}
            type="text"
            value={query}
            onFocus={() => setDropdownOpen(true)}
            onChange={(e) => {
              const next = e.target.value;
              setQuery(next);
              setDropdownOpen(true);
              onChange({
                name: next,
                address: value?.address,
                lat: pinLat,
                lng: pinLng,
              });
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && suggestions.length > 0) {
                e.preventDefault();
                handleSelectSuggestion(suggestions[0]);
              } else if (e.key === 'Escape') {
                setDropdownOpen(false);
              }
            }}
            placeholder={
              direction === 'to_apu'
                ? 'Type pickup spot (e.g. The Z Residence, Astro)'
                : 'Type drop-off spot (e.g. LRT Sri Petaling)'
            }
            autoComplete="off"
            className="fs-input fs-input-with-icon pr-10"
          />
          {searching || reversing ? (
            <Loader2
              className="w-4 h-4 absolute right-3.5 animate-spin pointer-events-none"
              style={{ color: 'var(--brand)' }}
              aria-hidden="true"
            />
          ) : query ? (
            <button
              type="button"
              onClick={() => {
                setQuery('');
                setSuggestions([]);
                setDropdownOpen(false);
                onChange({ name: '', lat: pinLat, lng: pinLng });
              }}
              aria-label="Clear location"
              className="w-7 h-7 rounded-full absolute right-2 flex items-center justify-center cursor-pointer transition-colors hover:bg-[var(--bg-elevated)]"
              style={{ color: 'var(--text-muted)' }}
            >
              <X className="w-3.5 h-3.5" />
            </button>
          ) : null}
        </div>

        {/* Autocomplete Dropdown */}
        {dropdownOpen && suggestions.length > 0 && (
          <ul
            role="listbox"
            className="absolute left-0 right-0 top-[calc(100%+6px)] z-[500] m-0 p-1.5 list-none rounded-2xl border shadow-xl max-h-52 overflow-y-auto"
            style={{
              backgroundColor: 'var(--bg-surface)',
              borderColor: 'var(--border-subtle)',
            }}
          >
            {suggestions.map((item) => {
              const { title, subtitle } = formatNominatimTitle(item);
              return (
                <li key={item.place_id} role="option">
                  <button
                    type="button"
                    onClick={() => handleSelectSuggestion(item)}
                    className="w-full text-left px-3 py-2.5 rounded-xl flex items-start gap-2.5 cursor-pointer transition-colors hover:bg-[var(--bg-elevated)]"
                  >
                    <MapPin
                      className="w-4 h-4 shrink-0 mt-0.5"
                      style={{ color: 'var(--brand)' }}
                      aria-hidden="true"
                    />
                    <div className="min-w-0">
                      <div
                        className="text-xs font-bold truncate"
                        style={{ color: 'var(--text-primary)' }}
                      >
                        {title}
                      </div>
                      {subtitle && (
                        <div
                          className="text-[11px] truncate"
                          style={{ color: 'var(--text-muted)' }}
                        >
                          {subtitle}
                        </div>
                      )}
                    </div>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {/* Interactive OpenFreeMap Vector Map */}
      <div
        className={`relative w-full rounded-2xl overflow-hidden border ${
          compact ? 'h-[175px]' : 'h-[205px]'
        }`}
        style={{
          borderColor: 'var(--border-subtle)',
          backgroundColor: 'var(--bg-elevated)',
        }}
      >
        <div ref={mapContainerRef} className="w-full h-full z-0" />

        {/* Top-left floating helper / distance pill */}
        <div
          className="absolute top-2.5 left-2.5 z-[400] px-2.5 py-1 rounded-full text-[11px] font-bold flex items-center gap-1.5 shadow-sm pointer-events-none backdrop-blur-md"
          style={{
            backgroundColor: 'color-mix(in srgb, var(--bg-surface) 90%, transparent)',
            color: 'var(--text-primary)',
            border: '1px solid var(--border-subtle)',
          }}
        >
          <Navigation className="w-3 h-3" style={{ color: 'var(--brand)' }} aria-hidden="true" />
          <span>{distanceKm} km from APU · Tap map to pin</span>
        </div>

        {/* Bottom-left subtle loading pill while first vector tiles paint */}
        {!mapReady && (
          <div
            className="absolute bottom-2.5 left-2.5 z-[400] px-2.5 py-1 rounded-full text-[11px] font-bold flex items-center gap-1.5 shadow-sm pointer-events-none backdrop-blur-md"
            style={{
              backgroundColor: 'color-mix(in srgb, var(--bg-surface) 92%, transparent)',
              color: 'var(--text-secondary)',
              border: '1px solid var(--border-subtle)',
            }}
          >
            <Loader2 className="w-3 h-3 animate-spin" style={{ color: 'var(--brand)' }} aria-hidden="true" />
            <span>Loading map...</span>
          </div>
        )}

        {/* Bottom-right floating GPS locate button */}
        <button
          type="button"
          onClick={handleUseMyGps}
          disabled={locating}
          aria-label="Use my current GPS location"
          title="Use my current location"
          className="absolute bottom-2.5 right-2.5 z-[400] h-9 px-3 rounded-full text-[11px] font-bold flex items-center gap-1.5 shadow-md cursor-pointer transition-transform active:scale-[0.95] disabled:opacity-65"
          style={{
            backgroundColor: 'var(--bg-surface)',
            color: 'var(--brand)',
            border: '1px solid var(--border-subtle)',
          }}
        >
          {locating ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
          ) : (
            <LocateFixed className="w-3.5 h-3.5" aria-hidden="true" />
          )}
          <span>{locating ? 'Locating...' : 'My GPS'}</span>
        </button>
      </div>

      {geoError && (
        <p className="text-[11px] font-medium m-0" style={{ color: 'var(--danger)' }}>
          {geoError}
        </p>
      )}
    </div>
  );
}
