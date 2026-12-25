import { APU_CAMPUS, BUKIT_JALIL_STOPS, getStopById } from '../data/stops';
import type { Direction, RideLobby, StudentProfile } from '../types';

export const PROXIMITY_RADIUS_METERS = 250;
export const STOP_DWELL_MS = 3 * 60_000; // Must stay at the stop for >3 minutes before notifying
export const STOP_ALERT_COOLDOWN_MS = 45 * 60_000; // 45 minutes per stop

const ENABLED_STORAGE_KEY = 'fairshare_stop_alerts_enabled_v1';
const COOLDOWN_STORAGE_KEY = 'fairshare_stop_alert_cooldowns_v1';

export type BrowserNotificationPermission = NotificationPermission | 'unsupported';

export interface NearbyStopMatch {
  stopId: string;
  stopName: string;
  direction: Direction;
  distanceMeters: number;
  isCampus?: boolean;
}

export interface BusStopAlertPayload {
  id: string;
  stopId: string;
  stopName: string;
  direction: Direction;
  distanceMeters?: number;
  hasOpenLobby: boolean;
  lobby?: RideLobby;
  openLobbyCount: number;
  title: string;
  body: string;
  ctaLabel: string;
  targetUrl: string;
  createdAt: number;
}

export function getNotificationPermissionState(): BrowserNotificationPermission {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return 'unsupported';
  }
  return Notification.permission;
}

export function loadStopAlertsEnabled(): boolean {
  try {
    return localStorage.getItem(ENABLED_STORAGE_KEY) === 'true';
  } catch {
    return false;
  }
}

export function saveStopAlertsEnabled(enabled: boolean): void {
  try {
    localStorage.setItem(ENABLED_STORAGE_KEY, enabled ? 'true' : 'false');
  } catch {
    // Ignore storage errors
  }
}

function loadStopAlertCooldowns(): Record<string, number> {
  try {
    const raw = localStorage.getItem(COOLDOWN_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, number>;
    const now = Date.now();
    const active: Record<string, number> = {};
    for (const [key, exp] of Object.entries(parsed)) {
      if (typeof exp === 'number' && exp > now) {
        active[key] = exp;
      }
    }
    return active;
  } catch {
    return {};
  }
}

function saveStopAlertCooldowns(map: Record<string, number>): void {
  try {
    localStorage.setItem(COOLDOWN_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage errors
  }
}

export function isStopAlertOnCooldown(stopKey: string, nowMs = Date.now()): boolean {
  const map = loadStopAlertCooldowns();
  return (map[stopKey] ?? 0) > nowMs;
}

export function markStopAlertNotified(stopKey: string, nowMs = Date.now()): void {
  const map = loadStopAlertCooldowns();
  map[stopKey] = nowMs + STOP_ALERT_COOLDOWN_MS;
  saveStopAlertCooldowns(map);
}

/** Exact Haversine distance in meters between two WGS84 coordinates. */
export function haversineMeters(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number
): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6_371_000;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

/**
 * Checks if the student is within `radiusMeters` of any preset APU shuttle bus stop
 * or APU Campus Main Entrance.
 */
export function findNearestBusStop(
  lat: number,
  lng: number,
  radiusMeters = PROXIMITY_RADIUS_METERS
): NearbyStopMatch | null {
  let best: NearbyStopMatch | null = null;

  // Check APU Campus first (for trips leaving APU -> stops)
  const campusDist = haversineMeters(lat, lng, APU_CAMPUS.lat, APU_CAMPUS.lng);
  if (campusDist <= radiusMeters) {
    best = {
      stopId: 'lrt-bj',
      stopName: 'APU Campus Bus Bay',
      direction: 'from_apu',
      distanceMeters: Math.round(campusDist),
      isCampus: true,
    };
  }

  for (const stop of BUKIT_JALIL_STOPS) {
    if (stop.id === 'other-nearby') continue;
    const dist = haversineMeters(lat, lng, stop.lat, stop.lng);
    if (dist <= radiusMeters && (!best || dist < best.distanceMeters)) {
      best = {
        stopId: stop.id,
        stopName: stop.shortName,
        direction: 'to_apu',
        distanceMeters: Math.round(dist),
        isCampus: false,
      };
    }
  }

  return best;
}

/**
 * Builds the exact "Queue too long?" notification payload for a detected (or simulated) bus stop.
 */
export function buildBusStopAlert(
  match: NearbyStopMatch,
  lobbies: RideLobby[],
  currentUser: StudentProfile
): BusStopAlertPayload {
  const openJoinable = lobbies.filter((l) => {
    if (!['open', 'ready'].includes(l.status)) return false;
    if (l.direction !== match.direction) return false;
    if (!match.isCampus && l.stopId !== match.stopId) return false;
    if (l.participants.length >= l.maxSeats) return false;
    if (l.participants.some((p) => p.userId === currentUser.id)) return false;
    if (l.genderPreference === 'ladies_only' && currentUser.gender !== 'female') return false;
    return true;
  });

  // Prefer the lobby closest to filling up (most seats filled first, then newest)
  const sorted = [...openJoinable].sort((a, b) => {
    const fillDiff = b.participants.length - a.participants.length;
    if (fillDiff !== 0) return fillDiff;
    return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
  });

  const bestLobby = sorted[0];
  const resolvedStop = getStopById(bestLobby ? bestLobby.stopId : match.stopId);

  if (bestLobby) {
    const seatsLeft = Math.max(1, bestLobby.maxSeats - bestLobby.participants.length);
    return {
      id: `stop-alert-${Date.now()}`,
      stopId: bestLobby.stopId,
      stopName: match.isCampus ? `APU → ${resolvedStop.shortName}` : match.stopName,
      direction: match.direction,
      distanceMeters: match.distanceMeters,
      hasOpenLobby: true,
      lobby: bestLobby,
      openLobbyCount: sorted.length,
      title: `FairShare · ${match.stopName}`,
      body: `Queue too long? Don't worry, there is a lobby open waiting for people (${seatsLeft} ${seatsLeft === 1 ? 'seat' : 'seats'} left). Join Now!`,
      ctaLabel: 'Join Now',
      targetUrl: `/app?join=${encodeURIComponent(bestLobby.shortCode)}`,
      createdAt: Date.now(),
    };
  }

  return {
    id: `stop-alert-${Date.now()}`,
    stopId: match.stopId,
    stopName: match.stopName,
    direction: match.direction,
    distanceMeters: match.distanceMeters,
    hasOpenLobby: false,
    openLobbyCount: 0,
    title: `FairShare · ${match.stopName}`,
    body: 'Queue too long? Be the first to start a lobby!',
    ctaLabel: 'Start a Lobby',
    targetUrl: `/app?stop=${encodeURIComponent(match.stopId)}&dir=${match.direction}&action=create`,
    createdAt: Date.now(),
  };
}

/**
 * Dispatches an OS-level PWA notification via the active Service Worker (preferred for mobile
 * notification tray + click-to-open), falling back to window.Notification if needed.
 */
export async function dispatchBusStopNotification(
  payload: BusStopAlertPayload,
  onWindowClick?: () => void
): Promise<'sw' | 'window' | 'in_app_only'> {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return 'in_app_only';
  }
  if (Notification.permission !== 'granted') {
    return 'in_app_only';
  }

  const options: NotificationOptions = {
    body: payload.body,
    icon: '/icons/icon-192.png',
    badge: '/icons/icon-192.png',
    tag: `fairshare-stop-${payload.stopId}-${payload.direction}`,
    data: { url: payload.targetUrl },
  };

  if ('serviceWorker' in navigator) {
    try {
      const reg = await navigator.serviceWorker.getRegistration();
      if (reg && 'showNotification' in reg) {
        await reg.showNotification(payload.title, options);
        return 'sw';
      }
    } catch {
      // Fallback to direct Notification API
    }
  }

  try {
    const n = new Notification(payload.title, options);
    n.onclick = () => {
      window.focus();
      onWindowClick?.();
      n.close();
    };
    return 'window';
  } catch {
    return 'in_app_only';
  }
}
