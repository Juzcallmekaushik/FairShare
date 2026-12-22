import { APU_CAMPUS, getStopById } from '../data/stops';
import type { Direction, RideLobby } from '../types';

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

export function getRouteEndpoints(stopId: string, direction: Direction) {
  const stop = getStopById(stopId);
  if (stop.id === 'apu-main') {
    return {
      pickup: APU_CAMPUS.name,
      pickupDetail: stop.campusPickupPoint,
      dropoff: direction === 'to_apu' ? APU_CAMPUS.name : 'Nearby Bukit Jalil / TPM',
      dropoffDetail:
        direction === 'to_apu'
          ? APU_CAMPUS.landmark
          : 'Confirm exact drop-off stop in lobby chat',
      pickupLat: APU_CAMPUS.lat,
      pickupLng: APU_CAMPUS.lng,
      dropoffLat: stop.lat,
      dropoffLng: stop.lng,
    };
  }
  if (direction === 'to_apu') {
    return {
      pickup: stop.name,
      pickupDetail: stop.landmark,
      dropoff: APU_CAMPUS.name,
      dropoffDetail: APU_CAMPUS.landmark,
      pickupLat: stop.lat,
      pickupLng: stop.lng,
      dropoffLat: APU_CAMPUS.lat,
      dropoffLng: APU_CAMPUS.lng,
    };
  }
  return {
    pickup: APU_CAMPUS.name,
    pickupDetail: stop.campusPickupPoint,
    dropoff: stop.name,
    dropoffDetail: stop.landmark,
    pickupLat: APU_CAMPUS.lat,
    pickupLng: APU_CAMPUS.lng,
    dropoffLat: stop.lat,
    dropoffLng: stop.lng,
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

export function buildGrabDeepLink(stopId: string, direction: Direction): string {
  const route = getRouteEndpoints(stopId, direction);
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

/**
 * Resizes and compresses a user-selected DuitNow / TnG QR image so it stays
 * razor-sharp for scanning while remaining lightweight (~40-90 KB) for storage.
 */
export function compressQrImage(file: File, maxDimension = 720): Promise<string> {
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

        const dataUrl = canvas.toDataURL('image/jpeg', 0.86);
        resolve(dataUrl);
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}
