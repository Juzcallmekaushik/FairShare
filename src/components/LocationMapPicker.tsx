import { useCallback, useEffect, useId, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { Loader2, LocateFixed, MapPin, Navigation, Search, X } from 'lucide-react';
import { APU_CAMPUS } from '../data/stops';
import { calcDistanceKm } from '../lib/utils';
import type { CustomSpotLocation, Direction } from '../types';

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
  const [geoError, setGeoError] = useState<string | null>(null);

  const mapContainerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<L.Map | null>(null);
  const userMarkerRef = useRef<L.Marker | null>(null);
  const routeLineRef = useRef<L.Polyline | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  const pinLat = value?.lat ?? DEFAULT_PIN.lat;
  const pinLng = value?.lng ?? DEFAULT_PIN.lng;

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

  // Initialize Leaflet map once
  useEffect(() => {
    const container = mapContainerRef.current;
    if (!container || mapRef.current) return;

    const map = L.map(container, {
      center: [pinLat, pinLng],
      zoom: 14,
      zoomControl: false,
      attributionControl: false,
    });

    const cartoKey = (import.meta.env.VITE_CARTO_API_KEY as string | undefined)?.trim();
    const tileUrl = cartoKey
      ? `https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png?key=${encodeURIComponent(
          cartoKey
        )}`
      : 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';

    L.tileLayer(tileUrl, {
      subdomains: 'abcd',
      maxZoom: 19,
    }).addTo(map);

    // Subtle APU Campus anchor pin
    const campusIcon = L.divIcon({
      className: 'fs-map-campus-icon',
      html: `<div class="fs-map-campus-badge">APU</div>`,
      iconSize: [44, 24],
      iconAnchor: [22, 12],
    });
    L.marker([APU_CAMPUS.lat, APU_CAMPUS.lng], {
      icon: campusIcon,
      interactive: false,
    }).addTo(map);

    // Draggable emerald pin for the student's chosen custom spot
    const userIcon = L.divIcon({
      className: 'fs-map-user-icon',
      html: `<div class="fs-map-pin"><span class="fs-map-pin-dot"></span></div>`,
      iconSize: [30, 30],
      iconAnchor: [15, 28],
    });

    const userMarker = L.marker([pinLat, pinLng], {
      icon: userIcon,
      draggable: true,
    }).addTo(map);

    const routeLine = L.polyline(
      [
        [pinLat, pinLng],
        [APU_CAMPUS.lat, APU_CAMPUS.lng],
      ],
      {
        color: '#059669',
        weight: 2.5,
        opacity: 0.7,
        dashArray: '6 6',
      }
    ).addTo(map);

    const handlePinMoved = (lat: number, lng: number) => {
      setGeoError(null);
      setDropdownOpen(false);
      userMarker.setLatLng([lat, lng]);
      routeLine.setLatLngs([
        [lat, lng],
        [APU_CAMPUS.lat, APU_CAMPUS.lng],
      ]);
      void reverseGeocode(lat, lng);
    };

    map.on('click', (e: L.LeafletMouseEvent) => {
      handlePinMoved(e.latlng.lat, e.latlng.lng);
    });

    userMarker.on('dragend', () => {
      const pos = userMarker.getLatLng();
      handlePinMoved(pos.lat, pos.lng);
    });

    // Fit both APU and initial pin cleanly
    const bounds = L.latLngBounds([
      [pinLat, pinLng],
      [APU_CAMPUS.lat, APU_CAMPUS.lng],
    ]);
    map.fitBounds(bounds.pad(0.45), { maxZoom: 15, animate: false });

    mapRef.current = map;
    userMarkerRef.current = userMarker;
    routeLineRef.current = routeLine;

    // Ensure tiles size properly inside modal dialogs or dynamic containers
    const ro = new ResizeObserver(() => {
      map.invalidateSize();
    });
    ro.observe(container);

    return () => {
      ro.disconnect();
      map.remove();
      mapRef.current = null;
      userMarkerRef.current = null;
      routeLineRef.current = null;
    };
    // Init once; coordinate updates handled below
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reverseGeocode]);

  // Keep marker + route line synced when value lat/lng updates from search/GPS/parent
  useEffect(() => {
    const map = mapRef.current;
    const marker = userMarkerRef.current;
    const line = routeLineRef.current;
    if (!map || !marker || !line) return;

    const current = marker.getLatLng();
    const moved =
      Math.abs(current.lat - pinLat) > 0.00005 || Math.abs(current.lng - pinLng) > 0.00005;
    if (moved) {
      marker.setLatLng([pinLat, pinLng]);
      line.setLatLngs([
        [pinLat, pinLng],
        [APU_CAMPUS.lat, APU_CAMPUS.lng],
      ]);
      const bounds = L.latLngBounds([
        [pinLat, pinLng],
        [APU_CAMPUS.lat, APU_CAMPUS.lng],
      ]);
      map.fitBounds(bounds.pad(0.42), { maxZoom: 15, animate: true, duration: 0.45 });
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

      {/* Interactive Leaflet Map */}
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
