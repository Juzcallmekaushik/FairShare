import { APU_CAMPUS, getStopById } from '../data/stops';
import type { CustomSpotLocation, Direction, RideLobby } from '../types';

export const APU_EMAIL_REGEX = /^[^@\s]+@(mail\.apu\.edu\.my|apu\.edu\.my)$/i;
export const TP_NUMBER_REGEX = /^TP\d{6}$/i;

export function isValidApuEmail(email: string): boolean {
  return APU_EMAIL_REGEX.test(email.trim());
}

export function normalizeTpNumber(tp: string): string {
  return tp.trim().toUpperCase();
}

export function isValidTpNumber(tp: string): boolean {
  return TP_NUMBER_REGEX.test(tp.trim());
}

export function formatRm(amount: number): string {
  return `RM ${amount.toFixed(2)}`;
}

export function getInitials(fullName: string): string {
  const parts = fullName.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'AP';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

export function calculateFareBreakdown(lobby: RideLobby) {
  const baseFare = lobby.actualFareRm ?? lobby.estimatedFareRm;
  const totalFare = baseFare + (lobby.tollRm || 0);
  const currentRiders = Math.max(1, lobby.participants.length);
  const perPersonCurrent = totalFare / currentRiders;
  const perPersonFull = totalFare / lobby.maxSeats;
  const savingsCurrent = Math.max(0, totalFare - perPersonCurrent);
  const savingsPercentFull = Math.round(((lobby.maxSeats - 1) / lobby.maxSeats) * 100);

  return {
    baseFare,
    totalFare,
    currentRiders,
    perPersonCurrent,
    perPersonFull,
    savingsCurrent,
    savingsPercentFull,
  };
}

const CUSTOM_GEO_REGEX = /\s*\[geo:(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)\]\s*$/;

export function calcDistanceKm(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number
): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  const straightKm = 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  // Multiply by typical KL urban road factor (~1.32x)
  return Math.max(0.5, Number((straightKm * 1.32).toFixed(1)));
}

export function estimateCustomFareRange(distanceKm: number): { min: number; max: number } {
  const min = Math.max(7, Math.round(5.5 + distanceKm * 1.55));
  const max = Math.max(min + 3, Math.round(min + 3 + distanceKm * 0.35));
  return { min, max };
}

export function encodeCustomMeetingPoint(
  spot: CustomSpotLocation,
  note?: string
): string {
  const cleanName = spot.name.trim() || 'Pinned Spot';
  const cleanNote = note?.trim() ?? '';
  const base =
    cleanNote && cleanNote.toLowerCase() !== cleanName.toLowerCase()
      ? `${cleanName} · ${cleanNote}`
      : cleanName;
  return `${base} [geo:${spot.lat.toFixed(5)},${spot.lng.toFixed(5)}]`;
}

export function parseMeetingPoint(raw: string): {
  display: string;
  spotName?: string;
  note?: string;
  lat?: number;
  lng?: number;
} {
  const match = raw.match(CUSTOM_GEO_REGEX);
  if (!match) {
    return { display: raw.trim() };
  }
  const lat = Number(match[1]);
  const lng = Number(match[2]);
  const textPart = raw.replace(CUSTOM_GEO_REGEX, '').trim();
  const [spotPart, ...rest] = textPart.split(' · ');
  const spotName = spotPart?.trim() || undefined;
  const note = rest.join(' · ').trim() || undefined;
  return {
    display: textPart || 'Pinned Spot',
    spotName,
    note,
    lat: Number.isFinite(lat) ? lat : undefined,
    lng: Number.isFinite(lng) ? lng : undefined,
  };
}

export function getRouteEndpoints(
  stopId: string,
  direction: Direction,
  meetingPoint?: string
) {
  const stop = getStopById(stopId);
  const parsed = meetingPoint ? parseMeetingPoint(meetingPoint) : null;
  const useCustom = stop.id === 'other-nearby' && parsed?.spotName;
  const spotName = useCustom ? parsed.spotName! : stop.name;
  const spotDetail = useCustom
    ? parsed.note || parsed.display
    : stop.landmark;
  const spotLat = useCustom && parsed.lat !== undefined ? parsed.lat : stop.lat;
  const spotLng = useCustom && parsed.lng !== undefined ? parsed.lng : stop.lng;

  if (direction === 'to_apu') {
    return {
      pickup: spotName,
      pickupDetail: spotDetail,
      dropoff: APU_CAMPUS.name,
      dropoffDetail: APU_CAMPUS.landmark,
      pickupLat: spotLat,
      pickupLng: spotLng,
      dropoffLat: APU_CAMPUS.lat,
      dropoffLng: APU_CAMPUS.lng,
    };
  }
  return {
    pickup: APU_CAMPUS.name,
    pickupDetail: stop.campusPickupPoint,
    dropoff: spotName,
    dropoffDetail: spotDetail,
    pickupLat: APU_CAMPUS.lat,
    pickupLng: APU_CAMPUS.lng,
    dropoffLat: spotLat,
    dropoffLng: spotLng,
  };
}

export function generateShortCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  for (let i = 0; i < 6; i++) {
    code += chars[Math.floor(Math.random() * chars.length)];
  }
  return code;
}

export function timeAgo(isoDate: string): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - new Date(isoDate).getTime()) / 1000));
  if (diffSec < 45) return 'Just now';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  return `${diffHr}h ago`;
}

export function buildGrabDeepLink(
  stopId: string,
  direction: Direction,
  meetingPoint?: string
): string {
  const route = getRouteEndpoints(stopId, direction, meetingPoint);
  // Grab passenger app deep link with pickup/dropoff coordinates
  const params = new URLSearchParams({
    screenType: 'BOOKING',
    pickUpLatitude: String(route.pickupLat),
    pickUpLongitude: String(route.pickupLng),
    dropOffLatitude: String(route.dropoffLat),
    dropOffLongitude: String(route.dropoffLng),
  });
  return `grab://open?${params.toString()}`;
}

export function buildShareUrl(shortCode: string): string {
  if (typeof window === 'undefined') return `https://fairshare.apu/app?join=${shortCode}`;
  const url = new URL('/app', window.location.origin);
  url.searchParams.set('join', shortCode);
  return url.toString();
}

export function isPaymentQrImage(value: string | null | undefined): boolean {
  if (!value) return false;
  const trimmed = value.trim();
  return trimmed.startsWith('data:image/') || /^https?:\/\//i.test(trimmed);
}

export function isPhotoVerified(value: boolean | string | null | undefined): boolean {
  if (typeof value === 'boolean') return value;
  if (!value) return false;
  const trimmed = value.trim().toLowerCase();
  return (
    trimmed === 'true' ||
    trimmed === 'live-verified' ||
    trimmed.startsWith('data:image/') ||
    /^https?:\/\//i.test(trimmed)
  );
}

export function isFareScreenshotImage(value: string | null | undefined): boolean {
  if (!value) return false;
  const trimmed = value.trim();
  return trimmed.startsWith('data:image/') || /^https?:\/\//i.test(trimmed);
}

/** Accepts Malaysian mobile numbers like 012-345 6789, 01123456789, or +60123456789 */
export function normalizeMalaysiaPhone(raw: string): string {
  const digits = raw.replace(/\D/g, '');
  if (digits.startsWith('60') && digits.length >= 11 && digits.length <= 12) {
    return `0${digits.slice(2)}`;
  }
  return digits;
}

export function isValidMalaysiaPhone(raw: string | null | undefined): boolean {
  if (!raw) return false;
  const normalized = normalizeMalaysiaPhone(raw);
  return /^01[0-9]{8,9}$/.test(normalized);
}

export function formatMalaysiaPhone(raw: string | null | undefined): string {
  if (!raw) return '';
  const n = normalizeMalaysiaPhone(raw);
  if (/^011\d{8}$/.test(n)) {
    return `${n.slice(0, 3)}-${n.slice(3, 7)} ${n.slice(7)}`;
  }
  if (/^01\d{8}$/.test(n)) {
    return `${n.slice(0, 3)}-${n.slice(3, 6)} ${n.slice(6)}`;
  }
  return raw.trim();
}

export function buildWhatsAppLink(raw: string, message?: string): string {
  const n = normalizeMalaysiaPhone(raw);
  const intl = n.startsWith('0') ? `60${n.slice(1)}` : n;
  const base = `https://wa.me/${intl}`;
  return message ? `${base}?text=${encodeURIComponent(message)}` : base;
}

export function getOnboardingStatus(profile: {
  photoVerified?: boolean | null;
  paymentHandle?: string | null;
  phoneNumber?: string | null;
}) {
  const hasFacePhoto = isPhotoVerified(profile.photoVerified);
  const hasPaymentQr = isPaymentQrImage(profile.paymentHandle);
  const hasPhone = isValidMalaysiaPhone(profile.phoneNumber);
  // One-time live selfie verification is required alongside payment QR and private phone.
  const complete = hasFacePhoto && hasPaymentQr && hasPhone;

  return {
    hasFacePhoto,
    hasPaymentQr,
    hasPhone,
    complete,
  };
}

export interface RiderReliabilityBadge {
  label: string;
  shortLabel: string;
  tone: 'brand' | 'amber' | 'danger' | 'neutral';
  detail: string;
}

export function getRiderReliability(rider: {
  ridesCompleted?: number;
  lateCancels?: number;
  unpaidFlags?: number;
  unpaidFlagged?: boolean;
}): RiderReliabilityBadge {
  const rides = rider.ridesCompleted ?? 0;
  const lateCancels = rider.lateCancels ?? 0;
  const unpaidFlags = rider.unpaidFlags ?? 0;

  if (rider.unpaidFlagged || unpaidFlags > 0) {
    return {
      label: 'Unpaid Flag',
      shortLabel: 'Unpaid Flag',
      tone: 'danger',
      detail: 'Has an unresolved unpaid fare report tied to their APU TP number',
    };
  }
  if (lateCancels >= 2) {
    return {
      label: `${lateCancels} Late Cancels`,
      shortLabel: `${lateCancels} Late Cancels`,
      tone: 'amber',
      detail: `${lateCancels} cancellations after marking Ready`,
    };
  }
  if (lateCancels === 1) {
    return {
      label: '1 Late Cancel',
      shortLabel: '1 Late Cancel',
      tone: 'amber',
      detail: '1 cancellation after marking Ready',
    };
  }
  if (rides >= 3) {
    return {
      label: `Reliable · ${rides} rides`,
      shortLabel: 'Reliable',
      tone: 'brand',
      detail: `${rides} completed rides · 0 late cancels · 0 unpaid flags`,
    };
  }
  if (rides >= 1) {
    return {
      label: `Good Standing · ${rides} ${rides === 1 ? 'ride' : 'rides'}`,
      shortLabel: `${rides} ${rides === 1 ? 'ride' : 'rides'}`,
      tone: 'brand',
      detail: `${rides} completed ${rides === 1 ? 'ride' : 'rides'} with clean payment & show-up record`,
    };
  }
  return {
    label: 'New APU Rider',
    shortLabel: 'New Rider',
    tone: 'neutral',
    detail: 'Verified APU email & TP number · first shared ride',
  };
}

export function needsOnboarding(
  profile:
    | {
        photoVerified?: boolean | null;
        paymentHandle?: string | null;
        phoneNumber?: string | null;
      }
    | null
    | undefined
): boolean {
  if (!profile) return false;
  return !getOnboardingStatus(profile).complete;
}

/**
 * Center-crops and compresses a face/passport photo to a clean 4:5 portrait
 * (400x500 JPEG) so it stays crisp in rider avatars and lightweight (~35-70 KB).
 */
export function compressFacePhoto(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    if (!file.type.startsWith('image/')) {
      reject(new Error('Please choose a valid photo (JPG, PNG, or WebP).'));
      return;
    }
    if (file.size > 12 * 1024 * 1024) {
      reject(new Error('Photo is too large (max 12 MB). Please take or select a smaller photo.'));
      return;
    }

    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read the selected photo.'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Unable to load photo. Try a JPG or PNG image.'));
      img.onload = () => {
        if (img.width < 140 || img.height < 140) {
          reject(new Error('Photo resolution is too low. Please upload a clearer face photo.'));
          return;
        }

        const targetW = 400;
        const targetH = 500; // 4:5 passport portrait ratio
        const targetRatio = targetW / targetH;
        const srcRatio = img.width / img.height;

        let sx = 0;
        let sy = 0;
        let sw = img.width;
        let sh = img.height;

        if (srcRatio > targetRatio) {
          // Wider than portrait: center-crop horizontally
          sw = img.height * targetRatio;
          sx = (img.width - sw) / 2;
        } else {
          // Taller than portrait: crop favoring upper-center so face stays framed
          sh = img.width / targetRatio;
          sy = Math.max(0, (img.height - sh) * 0.28);
        }

        const canvas = document.createElement('canvas');
        canvas.width = targetW;
        canvas.height = targetH;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error('Your browser could not process this photo.'));
          return;
        }

        ctx.fillStyle = '#f3f6f4';
        ctx.fillRect(0, 0, targetW, targetH);
        ctx.drawImage(img, sx, sy, sw, sh, 0, 0, targetW, targetH);

        const dataUrl = canvas.toDataURL('image/jpeg', 0.85);
        resolve(dataUrl);
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}

/**
 * Resizes and compresses a user-selected DuitNow / TnG QR image so it stays
 * razor-sharp for scanning while remaining lightweight (~40-90 KB) for storage.
 */
export function compressQrImage(
  file: File,
  maxDimension = 640,
  quality = 0.82
): Promise<string> {
  return new Promise((resolve, reject) => {
    if (!file.type.startsWith('image/')) {
      reject(new Error('Please choose a valid image file (PNG, JPG, or WebP).'));
      return;
    }
    if (file.size > 12 * 1024 * 1024) {
      reject(new Error('Image is too large (max 12 MB). Please pick a smaller screenshot.'));
      return;
    }

    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read the selected image.'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Unable to load image. Try a JPG or PNG screenshot.'));
      img.onload = () => {
        const scale = Math.min(1, maxDimension / Math.max(img.width, img.height));
        const width = Math.max(1, Math.round(img.width * scale));
        const height = Math.max(1, Math.round(img.height * scale));

        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error('Your browser could not process this image.'));
          return;
        }

        // Fill white background in case PNG QR has transparency
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, width, height);
        ctx.drawImage(img, 0, 0, width, height);

        const dataUrl = canvas.toDataURL('image/jpeg', quality);
        resolve(dataUrl);
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}

/**
 * Compresses a ride fare or payment receipt screenshot.
 * Pass maxDimension=1080 for crisp in-memory OCR, or maxDimension=720 & quality=0.68 for lightweight DB storage (~25-45 KB).
 */
export function compressFareScreenshot(
  file: File,
  maxDimension = 1080,
  quality = 0.82
): Promise<string> {
  return compressQrImage(file, maxDimension, quality);
}

export interface CompletedTripSettlement {
  isHost: boolean;
  /** True when the current user is a co-rider who has NOT paid yet */
  userUnpaid: boolean;
  /** True when the current user's seat was explicitly flagged unpaid */
  userFlagged: boolean;
  /** Number of co-riders still unpaid on this trip */
  unpaidCoRiderCount: number;
  /** Number of co-riders who have paid */
  paidCoRiderCount: number;
  /** Total co-riders (excluding host) */
  totalCoRiders: number;
  /** True when every co-rider has paid (or solo ride) */
  allSettled: boolean;
  /** Exact per-person split */
  perPerson: number;
  /** Total fare including tolls */
  totalFare: number;
  /** Amount still owed (for host: unpaid co-riders * perPerson; for unpaid rider: perPerson) */
  owedRm: number;
  /** Actual amount this user has paid out of pocket after confirmed reimbursements */
  netPaidRm: number;
  /** Real realized savings (0 if unpaid rider, or only confirmed co-rider reimbursements for host) */
  realizedSavedRm: number;
}

/**
 * Computes honest settlement & savings numbers for a completed ride
 * so unpaid rides never display as "Paid" or inflate saved totals.
 */
export function getCompletedTripSettlement(
  lobby: RideLobby,
  userId: string
): CompletedTripSettlement {
  const breakdown = calculateFareBreakdown(lobby);
  const me = lobby.participants.find((p) => p.userId === userId);
  const isHost = lobby.hostId === userId || Boolean(me?.isHost);
  const coRiders = lobby.participants.filter((p) => !p.isHost);
  const unpaidCoRiders = coRiders.filter((p) => !p.hasPaid);
  const paidCoRiders = coRiders.filter((p) => p.hasPaid);
  const allSettled = unpaidCoRiders.length === 0;
  const userUnpaid = !isHost && Boolean(me) && !me!.hasPaid;
  const userFlagged = !isHost && Boolean(me?.unpaidFlagged);

  const perPerson = Number(breakdown.perPersonCurrent.toFixed(2));
  const totalFare = Number(breakdown.totalFare.toFixed(2));

  let owedRm = 0;
  let netPaidRm = perPerson;
  let realizedSavedRm = 0;

  if (isHost) {
    const collectedRm = Number((paidCoRiders.length * perPerson).toFixed(2));
    owedRm = Number((unpaidCoRiders.length * perPerson).toFixed(2));
    netPaidRm = Math.max(0, Number((totalFare - collectedRm).toFixed(2)));
    realizedSavedRm = Math.max(0, collectedRm);
  } else if (userUnpaid) {
    owedRm = perPerson;
    netPaidRm = 0;
    realizedSavedRm = 0;
  } else {
    owedRm = 0;
    netPaidRm = perPerson;
    realizedSavedRm = Math.max(0, Number((totalFare - perPerson).toFixed(2)));
  }

  return {
    isHost,
    userUnpaid,
    userFlagged,
    unpaidCoRiderCount: unpaidCoRiders.length,
    paidCoRiderCount: paidCoRiders.length,
    totalCoRiders: coRiders.length,
    allSettled,
    perPerson,
    totalFare,
    owedRm,
    netPaidRm,
    realizedSavedRm,
  };
}
