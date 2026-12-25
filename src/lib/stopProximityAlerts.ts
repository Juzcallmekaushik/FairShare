import { APU_CAMPUS, BUKIT_JALIL_STOPS, getStopById } from '../data/stops';
import type { Direction, RideLobby, StopPulseStatus, StopReport, StudentProfile } from '../types';

export const PROXIMITY_RADIUS_METERS = 350;
export const STOP_DWELL_MS = 3 * 60_000; // Must stay at the stop for >3 minutes before 1st notification
export const STOP_ALERT_REPEAT_MS = 10 * 60_000; // Wait 10 minutes before sending the next follow-up
export const STOP_ALERT_COOLDOWN_MS = STOP_ALERT_REPEAT_MS;

const RECENT_PULSE_WINDOW_MS = 15 * 60_000;
const ENABLED_STORAGE_KEY = 'fairshare_stop_alerts_enabled_v1';
const COOLDOWN_STORAGE_KEY = 'fairshare_stop_alert_cooldowns_v1';
const DWELL_STORAGE_KEY = 'fairshare_stop_alert_dwell_v1';

export interface StoredStopDwell {
  stopKey: string;
  match: NearbyStopMatch;
  enteredAt: number;
  sentCount: number;
  lastSentAt?: number;
}

export function loadStopDwellState(): StoredStopDwell | null {
  try {
    const raw = localStorage.getItem(DWELL_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredStopDwell>;
    if (!parsed?.stopKey || !parsed?.match || typeof parsed.enteredAt !== 'number') {
      return null;
    }
    // Expire stale dwell sessions older than 2 hours
    if (Date.now() - parsed.enteredAt > 2 * 60 * 60_000) {
      localStorage.removeItem(DWELL_STORAGE_KEY);
      return null;
    }
    return {
      stopKey: parsed.stopKey,
      match: parsed.match,
      enteredAt: parsed.enteredAt,
      sentCount: typeof parsed.sentCount === 'number' ? parsed.sentCount : 0,
      lastSentAt: typeof parsed.lastSentAt === 'number' ? parsed.lastSentAt : undefined,
    };
  } catch {
    return null;
  }
}

export function saveStopDwellState(state: StoredStopDwell | null): void {
  try {
    if (!state) {
      localStorage.removeItem(DWELL_STORAGE_KEY);
    } else {
      localStorage.setItem(DWELL_STORAGE_KEY, JSON.stringify(state));
    }
  } catch {
    // Ignore storage errors
  }
}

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
  alertNumber: number;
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

export function getStopAlertCooldownUntil(stopKey: string, nowMs = Date.now()): number {
  const map = loadStopAlertCooldowns();
  const exp = map[stopKey] ?? 0;
  return exp > nowMs ? exp : 0;
}

export function isStopAlertOnCooldown(stopKey: string, nowMs = Date.now()): boolean {
  return getStopAlertCooldownUntil(stopKey, nowMs) > nowMs;
}

export function markStopAlertNotified(stopKey: string, nowMs = Date.now()): void {
  const map = loadStopAlertCooldowns();
  map[stopKey] = nowMs + STOP_ALERT_REPEAT_MS;
  saveStopAlertCooldowns(map);
}

/**
 * Returns the exact epoch timestamp (ms) when the next notification should fire
 * for the current stop stay:
 *  - 1st notification: 3 minutes after arriving at the stop
 *  - Follow-up notifications: 10 minutes after the previous notification
 */
export function getNextStopAlertAtMs(dwell: StoredStopDwell, nowMs = Date.now()): number {
  const cooldownUntil = getStopAlertCooldownUntil(dwell.stopKey, nowMs);
  if (dwell.sentCount <= 0) {
    return Math.max(dwell.enteredAt + STOP_DWELL_MS, cooldownUntil);
  }
  const base = dwell.lastSentAt ?? dwell.enteredAt;
  return Math.max(base + STOP_ALERT_REPEAT_MS, cooldownUntil);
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
  radiusMeters = PROXIMITY_RADIUS_METERS,
  accuracyMeters = 0
): NearbyStopMatch | null {
  const effectiveRadius = radiusMeters + Math.min(Math.max(0, accuracyMeters), 200);
  let best: NearbyStopMatch | null = null;

  // Check APU Campus first (for trips leaving APU -> stops)
  const campusDist = haversineMeters(lat, lng, APU_CAMPUS.lat, APU_CAMPUS.lng);
  if (campusDist <= effectiveRadius) {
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
    if (dist <= effectiveRadius && (!best || dist < best.distanceMeters)) {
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

function getLatestStopPulse(
  match: NearbyStopMatch,
  reports: StopReport[],
  nowMs = Date.now()
): StopPulseStatus | null {
  const recent = reports
    .filter((r) => {
      if (r.direction !== match.direction) return false;
      if (!match.isCampus && r.stopId !== match.stopId) return false;
      const age = nowMs - new Date(r.createdAt).getTime();
      return Number.isFinite(age) && age >= 0 && age <= RECENT_PULSE_WINDOW_MS;
    })
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

  return recent[0]?.status ?? null;
}

/**
 * Builds customized bus-stop notification copy that adapts to:
 *  - Whether an open ride lobby is already waiting vs. none yet
 *  - Live crowd/late-bus pulse reports at that stop
 *  - Whether this is the initial 3-minute alert or a 10-minute follow-up
 */
export function buildBusStopAlert(
  match: NearbyStopMatch,
  lobbies: RideLobby[],
  currentUser: StudentProfile,
  reports: StopReport[] = [],
  alertNumber = 1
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
  const pulse = getLatestStopPulse(match, reports);
  const destinationLabel = match.direction === 'to_apu' ? 'APU' : resolvedStop.shortName;
  const isFollowUp = alertNumber >= 2;

  if (bestLobby) {
    const seatsLeft = Math.max(1, bestLobby.maxSeats - bestLobby.participants.length);
    const seatLabel = `${seatsLeft} ${seatsLeft === 1 ? 'seat' : 'seats'} left`;

    let title = `FairShare · ${match.stopName}`;
    let body = `Queue too long or bus running late? Don't worry, there's a lobby open waiting for people (${seatLabel}). Join Now!`;

    if (pulse === 'no_bus' || pulse === 'delayed') {
      if (!isFollowUp) {
        title = `Bus running late at ${match.stopName}?`;
        body = `Students flagged a late bus — skip the wait! A ride lobby is open (${seatLabel}). Join Now!`;
      } else {
        title = `Still waiting on the late bus?`;
        body = `Don't get stuck at ${match.stopName}. A FairShare lobby still has ${seatLabel} — hop in and split the ride now!`;
      }
    } else if (pulse === 'packed') {
      if (!isFollowUp) {
        title = `Packed queue at ${match.stopName}?`;
        body = `Queue too long? Skip the crowd — a ride lobby is open waiting for people (${seatLabel}). Join Now!`;
      } else {
        title = `Queue still barely moving?`;
        body = `Beat the crowd at ${match.stopName} — a FairShare lobby is open (${seatLabel}) and ready to split!`;
      }
    } else if (alertNumber === 2) {
      title = `Still waiting at ${match.stopName}?`;
      body = `Bus running late or queue not moving? Skip the wait — a lobby is open right now (${seatLabel}). Join Now!`;
    } else if (alertNumber >= 3) {
      title = `Late bus at ${match.stopName}? Split a ride!`;
      body = `Been waiting a while for the shuttle? Jump into an open lobby (${seatLabel}) and head to ${destinationLabel} for less!`;
    }

    return {
      id: `stop-alert-${Date.now()}`,
      stopId: bestLobby.stopId,
      stopName: match.isCampus ? `APU → ${resolvedStop.shortName}` : match.stopName,
      direction: match.direction,
      distanceMeters: match.distanceMeters,
      alertNumber,
      hasOpenLobby: true,
      lobby: bestLobby,
      openLobbyCount: sorted.length,
      title,
      body,
      ctaLabel: 'Join Now',
      targetUrl: `/app?join=${encodeURIComponent(bestLobby.shortCode)}`,
      createdAt: Date.now(),
    };
  }

  let title = `FairShare · ${match.stopName}`;
  let body = `Queue too long or bus running late? Be the first to start a lobby and split the fare!`;

  if (pulse === 'no_bus' || pulse === 'delayed') {
    if (!isFollowUp) {
      title = `Bus delayed at ${match.stopName}?`;
      body = `Looks like the shuttle is running late — be the first to start a lobby and split an e-hailing ride!`;
    } else {
      title = `Bus still a no-show at ${match.stopName}?`;
      body = `Don't wait another 15 mins for the shuttle. Start a FairShare lobby now — others at the stop will join fast!`;
    }
  } else if (pulse === 'packed') {
    if (!isFollowUp) {
      title = `Long queue at ${match.stopName}?`;
      body = `Stop looks packed — be the first to start a lobby and split a ride with APU students next to you!`;
    } else {
      title = `Still stuck in the bus queue?`;
      body = `Skip the crowd at ${match.stopName}! Open a FairShare lobby and split Grab, Bolt or inDrive to ${destinationLabel}.`;
    }
  } else if (alertNumber === 2) {
    title = `Still waiting for the bus at ${match.stopName}?`;
    body = `Shuttle taking forever or queue too long? Start a FairShare lobby now so other students at the stop can split with you!`;
  } else if (alertNumber >= 3) {
    title = `Late bus at ${match.stopName}?`;
    body = `Tired of waiting at the bus stop? Open a lobby in seconds and split your ride to ${destinationLabel} instead!`;
  }

  return {
    id: `stop-alert-${Date.now()}`,
    stopId: match.stopId,
    stopName: match.stopName,
    direction: match.direction,
    distanceMeters: match.distanceMeters,
    alertNumber,
    hasOpenLobby: false,
    openLobbyCount: 0,
    title,
    body,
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
    tag: `fairshare-stop-${payload.stopId}-${payload.direction}-${payload.alertNumber}`,
    data: { url: payload.targetUrl },
  };

  if ('serviceWorker' in navigator) {
    try {
      const reg =
        (await Promise.race([
          navigator.serviceWorker.ready,
          new Promise<undefined>((resolve) => window.setTimeout(() => resolve(undefined), 2000)),
        ])) ?? (await navigator.serviceWorker.getRegistration());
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
