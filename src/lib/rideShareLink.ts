import type { RideMessage, RideProvider } from '../types';

export interface ParsedSharedRide {
  trackingUrl: string;
  provider?: RideProvider;
  plate?: string;
}

const KNOWN_TRACKING_HOST_RX =
  /https?:\/\/(?:[\w-]+\.)*(?:s\.grab\.com|grab\.com\/(?:ride|share|my)|bolt\.eu|m\.bolt\.eu|indrive\.com|airasia\.com|move\.airasia\.com|taximaxim\.com|maxim\.my)[^\s<>"')\]}]*/i;

const GENERIC_URL_RX = /https?:\/\/[^\s<>"')\]}]+/i;

function detectProviderFromUrlOrText(url: string, fullText: string): RideProvider | undefined {
  const combined = `${url} ${fullText}`.toLowerCase();
  if (/grab\.com|\bgrab\b/.test(combined)) return 'grab';
  if (/bolt\.eu|\bbolt\b/.test(combined)) return 'bolt';
  if (/indrive\.com|\bindrive\b|in\s*drive/.test(combined)) return 'indrive';
  if (/airasia/.test(combined)) return 'airasia';
  if (/maxim/.test(combined)) return 'maxim';
  return undefined;
}

function extractPlateFromShareText(text: string): string | undefined {
  // Strip URLs first so random tokens inside URLs (like "6uQxKRJK...") never match as plates
  const withoutUrls = text.replace(/https?:\/\/\S+/gi, ' ');

  // 1) Look for explicit pattern like "in VGW2431" or "plate VGW 2431"
  const explicit = withoutUrls.match(
    /\b(?:in|plate|car|vehicle)\s+([A-Z]{1,3})\s?(\d{1,4})(?:\s?([A-Z]))?\b/i
  );
  if (explicit) {
    const prefix = explicit[1].toUpperCase();
    const digits = explicit[2];
    const suffix = explicit[3] ? explicit[3].toUpperCase() : '';
    return `${prefix} ${digits}${suffix ? ` ${suffix}` : ''}`.trim();
  }

  // 2) Fallback: standalone Malaysian plate token (e.g. VGW2431, VKL 8492)
  const standalone = withoutUrls.match(/\b([A-Z]{2,3})\s?(\d{1,4})(?:\s?([A-Z]))?\b/);
  if (standalone) {
    const prefix = standalone[1];
    if (!['RM', 'MYR', 'ETA', 'LRT', 'MRT', 'APU', 'SP', 'TP', 'PM', 'AM'].includes(prefix)) {
      const suffix = standalone[3] ?? '';
      return `${prefix} ${standalone[2]}${suffix ? ` ${suffix}` : ''}`.trim();
    }
  }

  return undefined;
}

/**
 * Parses a pasted Grab / Bolt / AirAsia Move / Maxim "Share My Ride" message or tracking URL.
 * Example:
 * "Track my current Grab ride in VGW2431! See my route, expected time of arrival, and more at https://s.grab.com/ride/..."
 */
export function parseSharedRideText(
  rawText: string,
  allowGenericUrl = false
): ParsedSharedRide | null {
  if (!rawText) return null;

  const knownMatch = rawText.match(KNOWN_TRACKING_HOST_RX);
  const urlMatch = knownMatch ?? (allowGenericUrl ? rawText.match(GENERIC_URL_RX) : null);
  if (!urlMatch) return null;

  const trackingUrl = urlMatch[0].replace(/[.,!?;:]+$/, '');
  const provider = detectProviderFromUrlOrText(trackingUrl, rawText);
  const plate = extractPlateFromShareText(rawText);

  return {
    trackingUrl,
    provider,
    plate,
  };
}

/**
 * Finds the most recent shared ride tracking link across lobby messages (newest first).
 */
export function findLatestSharedRide(messages: RideMessage[]): ParsedSharedRide | null {
  for (let i = messages.length - 1; i >= 0; i--) {
    const parsed = parseSharedRideText(messages[i].body, false);
    if (parsed) return parsed;
  }
  return null;
}
