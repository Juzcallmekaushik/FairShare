import { buildGrabDeepLink } from '../lib/utils';
import type { Direction, RideProvider, VehicleType } from '../types';

export interface RideProviderMeta {
  id: RideProvider;
  name: string;
  shortName: string;
  fourSeatLabel: string;
  sixSeatLabel: string;
  accent: string;
  badgeBg: string;
  badgeFg: string;
  webUrl: string;
}

export const RIDE_PROVIDERS: RideProviderMeta[] = [
  {
    id: 'grab',
    name: 'Grab',
    shortName: 'Grab',
    fourSeatLabel: 'Standard',
    sixSeatLabel: '6-Seater',
    accent: '#00B14F',
    badgeBg: 'rgba(0, 177, 79, 0.13)',
    badgeFg: '#047857',
    webUrl: 'https://www.grab.com/my/transport/',
  },
  {
    id: 'bolt',
    name: 'Bolt',
    shortName: 'Bolt',
    fourSeatLabel: 'Bolt',
    sixSeatLabel: 'XL',
    accent: '#2BB673',
    badgeBg: 'rgba(43, 182, 115, 0.14)',
    badgeFg: '#0f766e',
    webUrl: 'https://bolt.eu/',
  },
  {
    id: 'indrive',
    name: 'inDrive',
    shortName: 'inDrive',
    fourSeatLabel: 'Ride',
    sixSeatLabel: '6-Seater',
    accent: '#84CC16',
    badgeBg: 'rgba(132, 204, 22, 0.16)',
    badgeFg: '#4d7c0f',
    webUrl: 'https://indrive.com/en/my/',
  },
  {
    id: 'airasia',
    name: 'AirAsia Move',
    shortName: 'AirAsia',
    fourSeatLabel: 'Anyride',
    sixSeatLabel: 'Xtra',
    accent: '#E31E24',
    badgeBg: 'rgba(227, 30, 36, 0.12)',
    badgeFg: '#b91c1c',
    webUrl: 'https://www.airasia.com/ride',
  },
  {
    id: 'maxim',
    name: 'Maxim',
    shortName: 'Maxim',
    fourSeatLabel: 'Economy',
    sixSeatLabel: 'Compact MPV',
    accent: '#EAB308',
    badgeBg: 'rgba(234, 179, 8, 0.18)',
    badgeFg: '#854d0e',
    webUrl: 'https://taximaxim.com/my/',
  },
];

export const RIDE_PROVIDER_LIST_LABEL = 'Grab, Bolt, inDrive, AirAsia Move & Maxim';

export function normalizeRideProvider(raw?: string | null): RideProvider {
  const val = (raw ?? '').trim().toLowerCase();
  if (val === 'in drive' || val === 'in_drive') return 'indrive';
  if (
    val === 'grab' ||
    val === 'bolt' ||
    val === 'indrive' ||
    val === 'airasia' ||
    val === 'maxim'
  ) {
    return val;
  }
  return 'grab';
}

export function getRideProvider(id?: string | null): RideProviderMeta {
  const normalized = normalizeRideProvider(id);
  return RIDE_PROVIDERS.find((p) => p.id === normalized) ?? RIDE_PROVIDERS[0];
}

export function getProviderTierLabel(
  providerId: RideProvider | string | undefined | null,
  vehicleType: VehicleType
): string {
  const meta = getRideProvider(providerId);
  return vehicleType === 'grab_6' ? meta.sixSeatLabel : meta.fourSeatLabel;
}

export function buildProviderBookingLink(
  provider: RideProvider,
  stopId: string,
  direction: Direction,
  meetingPoint?: string
): { href: string; isExternalWeb: boolean } {
  if (provider === 'grab') {
    return {
      href: buildGrabDeepLink(stopId, direction, meetingPoint),
      isExternalWeb: false,
    };
  }
  return {
    href: getRideProvider(provider).webUrl,
    isExternalWeb: true,
  };
}
