import { useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import {
  Car,
  Check,
  Copy,
  ExternalLink,
  LocateFixed,
  Maximize2,
  Minimize2,
  Navigation,
} from 'lucide-react';
import { getRideProvider } from '../data/providers';
import { APU_CAMPUS, getStopById } from '../data/stops';
import { calcDistanceKm, parseMeetingPoint } from '../lib/utils';
import type { ParsedSharedRide } from '../lib/rideShareLink';
import type { RideLobby } from '../types';

interface LobbyRouteMapProps {
  lobby: RideLobby;
  sharedRide: ParsedSharedRide | null;
}

interface OsrmRouteInfo {
  coords: [number, number][];
  distanceKm: number;
  durationMins: number;
}

function makePinIcon(label: 'A' | 'B', bg: string): L.DivIcon {
  return L.divIcon({
    className: '',
    iconSize: [28, 28],
    iconAnchor: [14, 14],
    html: `<div style="width:28px;height:28px;border-radius:9999px;background:${bg};color:#fff;font-weight:800;font-size:12px;display:flex;align-items:center;justify-content:center;border:3px solid #fff;box-shadow:0 4px 12px rgba(15,23,42,0.32);font-family:system-ui,sans-serif;">${label}</div>`,
  });
}

function makeUserGpsIcon(): L.DivIcon {
  return L.divIcon({
    className: '',
    iconSize: [18, 18],
    iconAnchor: [9, 9],
    html: `<div style="width:18px;height:18px;border-radius:9999px;background:#2563eb;border:3px solid #fff;box-shadow:0 0 0 6px rgba(37,99,235,0.22),0 2px 6px rgba(15,23,42,0.3);"></div>`,
  });
}

function makeCarIcon(accent: string): L.DivIcon {
  return L.divIcon({
    className: '',
    iconSize: [30, 30],
    iconAnchor: [15, 15],
    html: `<div style="width:30px;height:30px;border-radius:9999px;background:#0f172a;color:#fff;display:flex;align-items:center;justify-content:center;border:2.5px solid ${accent};box-shadow:0 4px 14px rgba(15,23,42,0.38);font-size:14px;">🚗</div>`,
  });
}

export function LobbyRouteMap({ lobby, sharedRide }: LobbyRouteMapProps) {
  const mapContainerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<L.Map | null>(null);
  const routeLayerRef = useRef<L.Polyline | null>(null);
  const routeGlowRef = useRef<L.Polyline | null>(null);
  const carMarkerRef = useRef<L.Marker | null>(null);
  const userMarkerRef = useRef<L.Marker | null>(null);

  const [expanded, setExpanded] = useState(false);
  const [routeInfo, setRouteInfo] = useState<OsrmRouteInfo | null>(null);
  const [locating, setLocating] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);

  const stop = getStopById(lobby.stopId);
  const provider = getRideProvider(sharedRide?.provider ?? lobby.rideProvider);
  const parsedMeeting = parseMeetingPoint(lobby.meetingPoint);

  const endpoints = useMemo(() => {
    const stopPoint = {
      lat: parsedMeeting.lat ?? stop.lat,
      lng: parsedMeeting.lng ?? stop.lng,
      label: parsedMeeting.spotName || stop.shortName,
    };
    const apuPoint = {
      lat: APU_CAMPUS.lat,
      lng: APU_CAMPUS.lng,
      label: APU_CAMPUS.shortName,
    };
    return lobby.direction === 'to_apu'
      ? { pickup: stopPoint, dropoff: apuPoint }
      : { pickup: apuPoint, dropoff: stopPoint };
  }, [parsedMeeting.lat, parsedMeeting.lng, parsedMeeting.spotName, stop.lat, stop.lng, stop.shortName, lobby.direction]);

  const fallbackDistanceKm = useMemo(
    () =>
      calcDistanceKm(
        endpoints.pickup.lat,
        endpoints.pickup.lng,
        endpoints.dropoff.lat,
        endpoints.dropoff.lng
      ),
    [endpoints]
  );

  // Fetch real driving road route via OSRM (with graceful straight-line fallback)
  useEffect(() => {
    const ctrl = new AbortController();
    const { pickup, dropoff } = endpoints;
    const url = `https://router.project-osrm.org/route/v1/driving/${pickup.lng},${pickup.lat};${dropoff.lng},${dropoff.lat}?overview=full&geometries=geojson`;

    fetch(url, { signal: ctrl.signal })
      .then((r) => (r.ok ? r.json() : null))
      .then((json) => {
        const route = json?.routes?.[0];
        const rawCoords: [number, number][] | undefined = route?.geometry?.coordinates;
        if (!Array.isArray(rawCoords) || rawCoords.length < 2) return;
        const coords: [number, number][] = rawCoords.map(([lng, lat]) => [lat, lng]);
        setRouteInfo({
          coords,
          distanceKm: Number((route.distance / 1000).toFixed(1)),
          durationMins: Math.max(2, Math.round(route.duration / 60)),
        });
      })
      .catch(() => {
        // Offline or rate-limited — fallback polyline will render cleanly
      });

    return () => ctrl.abort();
  }, [endpoints]);

  // Initialize Leaflet map once
  useEffect(() => {
    const el = mapContainerRef.current;
    if (!el || mapRef.current) return;

    const map = L.map(el, {
      zoomControl: false,
      attributionControl: false,
      dragging: true,
      scrollWheelZoom: false,
    });

    L.tileLayer('https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png', {
      maxZoom: 19,
      subdomains: 'abcd',
    }).addTo(map);

    mapRef.current = map;

    return () => {
      map.remove();
      mapRef.current = null;
      routeLayerRef.current = null;
      routeGlowRef.current = null;
      carMarkerRef.current = null;
      userMarkerRef.current = null;
    };
  }, []);

  // Render pins, road polyline, and active car marker
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    // Clear previous dynamic layers (keep tiles & user GPS marker)
    map.eachLayer((layer) => {
      if (layer instanceof L.TileLayer) return;
      if (userMarkerRef.current && layer === userMarkerRef.current) return;
      map.removeLayer(layer);
    });

    const { pickup, dropoff } = endpoints;
    const pathCoords: [number, number][] = routeInfo?.coords ?? [
      [pickup.lat, pickup.lng],
      [dropoff.lat, dropoff.lng],
    ];

    routeGlowRef.current = L.polyline(pathCoords, {
      color: provider.accent,
      weight: 9,
      opacity: 0.22,
      lineCap: 'round',
      lineJoin: 'round',
    }).addTo(map);

    routeLayerRef.current = L.polyline(pathCoords, {
      color: provider.accent,
      weight: 4.5,
      opacity: 0.95,
      dashArray: routeInfo ? undefined : '7 7',
      lineCap: 'round',
      lineJoin: 'round',
    }).addTo(map);

    L.marker([pickup.lat, pickup.lng], {
      icon: makePinIcon('A', '#059669'),
    })
      .bindTooltip(pickup.label, { direction: 'top', offset: [0, -14] })
      .addTo(map);

    L.marker([dropoff.lat, dropoff.lng], {
      icon: makePinIcon('B', '#dc2626'),
    })
      .bindTooltip(dropoff.label, { direction: 'top', offset: [0, -14] })
      .addTo(map);

    // Show car beacon along the route once booked / on the way
    if (['booked', 'on_the_way'].includes(lobby.status) || Boolean(sharedRide)) {
      const idx =
        lobby.status === 'on_the_way'
          ? Math.floor(pathCoords.length * 0.45)
          : Math.min(pathCoords.length - 1, Math.max(0, Math.floor(pathCoords.length * 0.12)));
      const carPos = pathCoords[idx] ?? [pickup.lat, pickup.lng];
      carMarkerRef.current = L.marker(carPos, {
        icon: makeCarIcon(provider.accent),
        zIndexOffset: 500,
      }).addTo(map);
    }

    const bounds = L.latLngBounds(pathCoords);
    map.fitBounds(bounds, { padding: [36, 36], maxZoom: 16 });
  }, [endpoints, routeInfo, lobby.status, provider.accent, sharedRide]);

  // Reflow Leaflet cleanly when expanding/collapsing height
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const t = window.setTimeout(() => {
      map.invalidateSize();
      const pathCoords: [number, number][] = routeInfo?.coords ?? [
        [endpoints.pickup.lat, endpoints.pickup.lng],
        [endpoints.dropoff.lat, endpoints.dropoff.lng],
      ];
      map.fitBounds(L.latLngBounds(pathCoords), { padding: [36, 36], maxZoom: 16 });
    }, 180);
    return () => window.clearTimeout(t);
  }, [expanded, endpoints, routeInfo]);

  const handleLocateMe = () => {
    if (!('geolocation' in navigator) || !mapRef.current) return;
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLocating(false);
        const map = mapRef.current;
        if (!map) return;
        const latlng: [number, number] = [pos.coords.latitude, pos.coords.longitude];
        if (userMarkerRef.current) {
          userMarkerRef.current.setLatLng(latlng);
        } else {
          userMarkerRef.current = L.marker(latlng, {
            icon: makeUserGpsIcon(),
            zIndexOffset: 600,
          })
            .bindTooltip('You', { direction: 'top', offset: [0, -10] })
            .addTo(map);
        }
        const bounds = L.latLngBounds([
          [endpoints.pickup.lat, endpoints.pickup.lng],
          [endpoints.dropoff.lat, endpoints.dropoff.lng],
          latlng,
        ]);
        map.fitBounds(bounds, { padding: [36, 36], maxZoom: 16 });
      },
      () => {
        setLocating(false);
      },
      { enableHighAccuracy: true, timeout: 8000 }
    );
  };

  const handleCopyTrackLink = async () => {
    if (!sharedRide?.trackingUrl) return;
    try {
      await navigator.clipboard.writeText(sharedRide.trackingUrl);
      setCopiedLink(true);
      window.setTimeout(() => setCopiedLink(false), 1800);
    } catch {
      // ignore clipboard errors
    }
  };

  const displayPlate = lobby.grabPlate || sharedRide?.plate || '';
  const displayDistance = routeInfo?.distanceKm ?? fallbackDistanceKm;
  const displayDuration =
    lobby.grabEtaMins ?? routeInfo?.durationMins ?? Math.max(4, Math.round(fallbackDistanceKm * 2.4));

  return (
    <section
      className="rounded-3xl border overflow-hidden"
      style={{
        backgroundColor: 'var(--bg-surface)',
        borderColor: 'var(--border-subtle)',
      }}
    >
      {/* Interactive Route Map */}
      <div className="relative w-full">
        <div
          ref={mapContainerRef}
          className="w-full transition-all duration-200"
          style={{ height: expanded ? '300px' : '195px', zIndex: 0 }}
        />

        {/* Top-left floating ETA & Route Pill */}
        <div
          className="absolute top-3 left-3 z-[400] px-2.5 py-1.5 rounded-full text-[11px] font-extrabold shadow-md backdrop-blur-md flex items-center gap-1.5 border"
          style={{
            backgroundColor: 'color-mix(in srgb, var(--bg-surface) 92%, transparent)',
            borderColor: 'var(--border-subtle)',
            color: 'var(--text-primary)',
          }}
        >
          <span
            className={`w-2 h-2 rounded-full shrink-0 ${
              sharedRide || lobby.status === 'on_the_way' ? 'animate-pulse' : ''
            }`}
            style={{ backgroundColor: provider.accent }}
            aria-hidden="true"
          />
          <span className="font-mono-num">
            {lobby.grabEtaMins ? `${lobby.grabEtaMins} min ETA` : `~${displayDuration} min`}
          </span>
          <span style={{ color: 'var(--text-muted)' }}>·</span>
          <span className="font-mono-num" style={{ color: 'var(--text-secondary)' }}>
            {displayDistance} km
          </span>
        </div>

        {/* Top-right floating map controls (Locate Me + Expand) */}
        <div className="absolute top-3 right-3 z-[400] flex items-center gap-1.5">
          <button
            type="button"
            onClick={handleLocateMe}
            disabled={locating}
            aria-label="Show my location on map"
            title="Show my location"
            className="w-8 h-8 rounded-full shadow-md border flex items-center justify-center cursor-pointer fs-focus-ring"
            style={{
              backgroundColor: 'color-mix(in srgb, var(--bg-surface) 94%, transparent)',
              borderColor: 'var(--border-subtle)',
              color: locating ? 'var(--brand)' : 'var(--text-primary)',
            }}
          >
            <LocateFixed className={`w-3.5 h-3.5 ${locating ? 'animate-pulse' : ''}`} />
          </button>
          <button
            type="button"
            onClick={() => setExpanded((prev) => !prev)}
            aria-label={expanded ? 'Collapse map' : 'Expand map'}
            title={expanded ? 'Collapse map' : 'Expand map'}
            className="w-8 h-8 rounded-full shadow-md border flex items-center justify-center cursor-pointer fs-focus-ring"
            style={{
              backgroundColor: 'color-mix(in srgb, var(--bg-surface) 94%, transparent)',
              borderColor: 'var(--border-subtle)',
              color: 'var(--text-primary)',
            }}
          >
            {expanded ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
          </button>
        </div>

        {/* Bottom-left compact A -> B route legend */}
        <div
          className="absolute bottom-2.5 left-3 right-3 z-[400] px-3 py-1.5 rounded-2xl shadow-sm backdrop-blur-md border flex items-center justify-between gap-2 text-[11px]"
          style={{
            backgroundColor: 'color-mix(in srgb, var(--bg-surface) 92%, transparent)',
            borderColor: 'var(--border-subtle)',
          }}
        >
          <div className="flex items-center gap-1.5 min-w-0">
            <span
              className="w-4 h-4 rounded-full text-[9px] font-black text-white inline-flex items-center justify-center shrink-0"
              style={{ backgroundColor: '#059669' }}
            >
              A
            </span>
            <span className="font-bold truncate">{endpoints.pickup.label}</span>
            <span style={{ color: 'var(--text-muted)' }}>→</span>
            <span
              className="w-4 h-4 rounded-full text-[9px] font-black text-white inline-flex items-center justify-center shrink-0"
              style={{ backgroundColor: '#dc2626' }}
            >
              B
            </span>
            <span className="font-bold truncate">{endpoints.dropoff.label}</span>
          </div>
        </div>
      </div>

      {/* Driver Details & Live Ride Tracking Footer (shown whenever plate, model, or shared live link exists) */}
      {(displayPlate || lobby.grabCarModel || sharedRide) && (
        <div
          className="p-3.5 border-t space-y-2.5"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5 min-w-0">
              <div
                className="w-9 h-9 rounded-xl flex items-center justify-center shrink-0"
                style={{ backgroundColor: provider.badgeBg, color: provider.badgeFg }}
              >
                <Car className="w-4 h-4" aria-hidden="true" />
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 flex-wrap">
                  {displayPlate && (
                    <span className="text-sm font-black font-mono-num tracking-wide">
                      {displayPlate}
                    </span>
                  )}
                  <span
                    className="text-[10px] font-extrabold px-2 py-0.5 rounded-full"
                    style={{ backgroundColor: provider.badgeBg, color: provider.badgeFg }}
                  >
                    {provider.name}
                  </span>
                  {sharedRide && (
                    <span
                      className="inline-flex items-center gap-1 text-[10px] font-extrabold px-2 py-0.5 rounded-full"
                      style={{ backgroundColor: 'var(--brand-soft)', color: 'var(--brand)' }}
                    >
                      <span
                        className="w-1.5 h-1.5 rounded-full animate-pulse"
                        style={{ backgroundColor: 'var(--brand)' }}
                      />
                      LIVE
                    </span>
                  )}
                </div>
                <div className="text-[11px] truncate mt-0.5" style={{ color: 'var(--text-secondary)' }}>
                  {lobby.grabCarModel || (sharedRide ? 'Live ride tracking link shared' : 'Assigned vehicle')}
                  {lobby.grabEtaMins ? ` · Arriving in ${lobby.grabEtaMins} min` : ''}
                </div>
              </div>
            </div>
          </div>

          {sharedRide && (
            <div className="grid grid-cols-[1fr_auto] gap-2">
              <a
                href={sharedRide.trackingUrl}
                target="_blank"
                rel="noreferrer"
                className="py-2.5 px-3.5 rounded-xl text-xs font-extrabold flex items-center justify-center gap-1.5 no-underline"
                style={{
                  backgroundColor: 'var(--brand)',
                  color: 'var(--brand-text)',
                }}
              >
                <Navigation className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Track Live Driver on {provider.name}</span>
                <ExternalLink className="w-3 h-3 opacity-85" aria-hidden="true" />
              </a>
              <button
                type="button"
                onClick={handleCopyTrackLink}
                className="px-3 py-2.5 rounded-xl text-xs font-bold border inline-flex items-center gap-1 cursor-pointer fs-focus-ring"
                style={{
                  backgroundColor: 'var(--bg-elevated)',
                  borderColor: 'var(--border-subtle)',
                  color: 'var(--text-primary)',
                }}
              >
                {copiedLink ? (
                  <>
                    <Check className="w-3.5 h-3.5" style={{ color: 'var(--brand)' }} />
                    <span>Copied</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" />
                    <span>Share</span>
                  </>
                )}
              </button>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
