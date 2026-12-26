import type { RideLobby } from '../types';

export const LOBBY_INACTIVITY_MS = 15 * 60_000;
export const LOBBY_EXTEND_GRACE_MS = 2 * 60_000;

const ACTIVITY_STORAGE_KEY = 'fairshare_lobby_activity_v1';

export type LobbyInactivityState =
  | { status: 'active'; idleMs: number; remainingUntilPromptMs: number }
  | { status: 'prompt'; idleMs: number; remainingGraceMs: number }
  | { status: 'expired'; idleMs: number; remainingGraceMs: 0 };

export function buildLobbyActivitySignature(lobby: RideLobby): string {
  const paxSig = lobby.participants
    .map((p) => `${p.userId}:${p.isHost ? 1 : 0}:${p.isReady ? 1 : 0}:${p.hasPaid ? 1 : 0}`)
    .sort()
    .join(',');
  return [
    lobby.status,
    lobby.rideProvider,
    lobby.actualFareRm ?? lobby.estimatedFareRm,
    lobby.tollRm,
    lobby.fareScreenshotUrl ? lobby.fareScreenshotUrl.length : 0,
    lobby.grabPlate,
    lobby.grabCarModel,
    paxSig,
  ].join('|');
}

/**
 * Parses scheduled departure labels (e.g. "In 30 mins", "In 1 hour", "At 5:30 PM")
 * so pre-scheduled rides stay active until after their planned departure time.
 */
export function getScheduledDepartureMs(lobby: RideLobby): number | null {
  const createdMs = new Date(lobby.createdAt).getTime();
  if (!Number.isFinite(createdMs)) return null;
  const label = (lobby.departureLabel || '').trim();
  if (!label || /leaving\s+now/i.test(label)) return null;

  const minsMatch = label.match(/^in\s+(\d{1,3})\s*mins?$/i);
  if (minsMatch) {
    const mins = Number(minsMatch[1]);
    if (Number.isFinite(mins) && mins > 0 && mins <= 360) {
      return createdMs + mins * 60_000;
    }
  }

  const hrMatch = label.match(/^in\s+(\d{1,2})\s*hours?$/i);
  if (hrMatch) {
    const hrs = Number(hrMatch[1]);
    if (Number.isFinite(hrs) && hrs > 0 && hrs <= 6) {
      return createdMs + hrs * 60 * 60_000;
    }
  }

  const clockMatch = label.match(/(?:at\s+)?(\d{1,2}):(\d{2})\s*([AP]M)/i);
  if (clockMatch) {
    let h = Number(clockMatch[1]) % 12;
    const m = Number(clockMatch[2]);
    if (clockMatch[3].toUpperCase() === 'PM') h += 12;
    if (m >= 0 && m <= 59) {
      const base = new Date(createdMs);
      const target = new Date(
        base.getFullYear(),
        base.getMonth(),
        base.getDate(),
        h,
        m,
        0,
        0
      );
      if (target.getTime() < createdMs - 5 * 60_000) {
        target.setDate(target.getDate() + 1);
      }
      const deltaMs = target.getTime() - createdMs;
      if (deltaMs > 0 && deltaMs <= 12 * 60 * 60_000) {
        return target.getTime();
      }
    }
  }

  return null;
}

export function getLobbyLastActivityMs(
  lobby: RideLobby,
  storedActivityMs?: number,
  latestMessageMs?: number
): number {
  const candidates: number[] = [];
  const createdMs = new Date(lobby.createdAt).getTime();
  if (Number.isFinite(createdMs)) candidates.push(createdMs);

  const scheduledMs = getScheduledDepartureMs(lobby);
  if (scheduledMs !== null) {
    candidates.push(scheduledMs);
  }

  if (lobby.lastActivityAt) {
    const dbActMs = new Date(lobby.lastActivityAt).getTime();
    if (Number.isFinite(dbActMs)) candidates.push(dbActMs);
  }

  for (const p of lobby.participants) {
    const joinedMs = new Date(p.joinedAt).getTime();
    if (Number.isFinite(joinedMs)) candidates.push(joinedMs);
  }

  if (storedActivityMs && Number.isFinite(storedActivityMs)) {
    candidates.push(storedActivityMs);
  }

  if (latestMessageMs && Number.isFinite(latestMessageMs)) {
    candidates.push(latestMessageMs);
  }

  return candidates.length > 0 ? Math.max(...candidates) : Date.now();
}

export function evaluateLobbyInactivity(
  lastActivityMs: number,
  nowMs: number = Date.now()
): LobbyInactivityState {
  const idleMs = Math.max(0, nowMs - lastActivityMs);

  if (idleMs < LOBBY_INACTIVITY_MS) {
    return {
      status: 'active',
      idleMs,
      remainingUntilPromptMs: LOBBY_INACTIVITY_MS - idleMs,
    };
  }

  const totalCutoff = LOBBY_INACTIVITY_MS + LOBBY_EXTEND_GRACE_MS;
  if (idleMs < totalCutoff) {
    return {
      status: 'prompt',
      idleMs,
      remainingGraceMs: totalCutoff - idleMs,
    };
  }

  return {
    status: 'expired',
    idleMs,
    remainingGraceMs: 0,
  };
}

export function loadStoredLobbyActivity(): Record<string, number> {
  try {
    const raw = localStorage.getItem(ACTIVITY_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, number>;
    const cutoff = Date.now() - 24 * 60 * 60_000;
    const clean: Record<string, number> = {};
    for (const [id, ts] of Object.entries(parsed)) {
      if (typeof ts === 'number' && ts >= cutoff) {
        clean[id] = ts;
      }
    }
    return clean;
  } catch {
    return {};
  }
}

export function saveStoredLobbyActivity(map: Record<string, number>): void {
  try {
    localStorage.setItem(ACTIVITY_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage quota errors
  }
}

export function formatCountdownMmSs(ms: number): string {
  const totalSec = Math.max(0, Math.ceil(ms / 1000));
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${mins}:${String(secs).padStart(2, '0')}`;
}
