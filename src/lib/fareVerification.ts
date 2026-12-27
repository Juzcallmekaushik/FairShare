import { getRideProvider } from '../data/providers';
import { compressFareScreenshot } from './utils';
import type { RideProvider, VehicleType } from '../types';

export interface FareCheckItem {
  id: 'ride_screen' | 'provider' | 'fare_found' | 'freshness';
  label: string;
  passed: boolean;
  detail: string;
}

export const MAX_SCREENSHOT_AGE_MINUTES = 10;
const MAX_FUTURE_SKEW_MINUTES = 2;

export interface ScreenshotFreshnessResult {
  fresh: boolean;
  ageMinutes?: number;
  clockLabel?: string;
  detail: string;
  reason?: string;
}

export interface DetectedFareOption {
  amount: number;
  label: string;
  isSixSeater: boolean;
  /** Internal match confidence (3 = explicit standard/6-seater tier, 2 = standard subtitle, 1 = generic RM fare) */
  priority?: number;
}

export interface FareAnalysisResult {
  ok: boolean;
  /** Compressed crisp JPEG data URL (present when ok === true) */
  dataUrl?: string;
  /** Preview data URL (present even when rejected) */
  previewUrl?: string;
  /** Auto-detected ride provider if identified from screenshot text */
  detectedProvider?: RideProvider;
  /** Recommended fare matching the selected vehicle size (or primary fare) */
  detectedFareRm?: number;
  /** All valid RM fares found in the screenshot for 1-tap switching */
  fareOptions: DetectedFareOption[];
  /** Auto-detected Malaysian car plate on booked ride screenshots (e.g. "VKL 8492") */
  detectedPlate?: string;
  /** Auto-detected car color & model on booked ride screenshots (e.g. "White Perodua Bezza") */
  detectedCarModel?: string;
  /** Auto-detected driver arrival ETA in minutes (e.g. 4) */
  detectedEtaMins?: number;
  reason?: string;
  summary: string;
  checks: FareCheckItem[];
}

export interface ParsedFareText {
  valid: boolean;
  detectedProvider?: RideProvider;
  isRideScreen: boolean;
  fareOptions: DetectedFareOption[];
  recommendedFareRm?: number;
  reason?: string;
}

const PROVIDER_PATTERNS: { id: RideProvider; pattern: RegExp }[] = [
  {
    id: 'grab',
    pattern:
      /grabmaps|grobmaps|grabunlimited|grabuniimited|grabcoins|justgrab|grabcar|grabpay|book\s+standard|group\s+ride|safety\s+centre|board\s+immediately|check\s+this\s+out\s+before\s+arriving|\bgrab\b/i,
  },
  {
    id: 'bolt',
    pattern: /select\s+bolt|\bbolt\b\s*rm|\bbolt\b|listed\s+price\s+includes\s+tolls/i,
  },
  {
    id: 'indrive',
    pattern:
      /\bindrive\b|in\s*drive|offer\s+your\s+fare|find\s+a\s+driver|recommended\s+fare|auto-accept|accept\s+for\s+(?:rm|myr)/i,
  },
  {
    id: 'airasia',
    pattern:
      /airasia\s*ride|airasia\s*move|\bairasia\b|\banyride\b|\bxtra\b|select\s+your\s+ride[\s\S]*?(?:pax\s+and\s+\d+\s+bags|see\s+less)/i,
  },
  {
    id: 'maxim',
    pattern:
      /\bmaxim\b|taximaxim|compact\s*mpv|balance\s+between\s+price\s+and\s+quality|high\s+level\s+of\s+comfort|need\s+a\s+ride\s+asap|(?:in\s*cash[\s\S]*?\border\b)|(?:pickup\s+point[\s\S]*?\border\b)/i,
  },
];

const RIDE_UI_SIGNALS: RegExp[] = [
  /\bbook\b/i,
  /\bselect\b/i,
  /\bstandard\b/i,
  /\bcomfort\b/i,
  /\bpremium\b/i,
  /\beconomy\b/i,
  /\bjustgrab\b/i,
  /\b6\s*seater\b|\b4\s*seater\b|\bseater\b|\b6\s*seats?\b|compact\s*mpv/i,
  /\bxl\b|\bxtra\b|\banyride\b/i,
  /select\s+your\s+ride|pax\s+and\s+\d+\s+bags|up\s+to\s+\d+\s+passengers|pickup\s+point|\bin\s*cash\b/i,
  /car\s+or\s+taxi/i,
  /offer\s+your\s+fare|find\s+a\s+driver|recommended\s+fare/i,
  /\d+\s*mins?\s*away|\b\d+\s*min\b/i,
  /\bpickup\b|\bdropoff\b/i,
  /\btolls?\b/i,
  /\bcash\b|\boffers\b/i,
  /\bbukit\s*jalil\b|\bapu\b|asia\s*pacific/i,
  /\bdriver\b|\bconfirm\b|\border\b|\bride\b/i,
];

const EXCLUDED_TIER_PATTERN =
  /standard\s*plus|grab(?:car)?\s*(?:plus|premium|exec|saver|pet|family)|justgrab\s*saver|standard\s*saver|bolt\s*saver|airasia\s*saver|grabshare|shared\s*ride|carpool|grabtaxi|metered\s*taxi|\bsav(?:er|ar|or|et)\b|\b5aver\b|\bsover\b|\bplus\b|\bcomfort\b|\bpremium\b|\bexec(?:utive)?\b|\bluxe?\b|\bpriority\b|\burgent\b|\bpet\b|\bfamily\b|\badvance\b|\bscheduled?\b/i;

const EXCLUDED_SUBTITLE_PATTERN =
  /longer\s*wait|wait\s*(?:a\s*)?(?:bit\s*)?longer|slightly\s*longer|slower\s*pickup|cheaper\s*fare|lower\s*fare|save\s*more|extra\s*wait|shared\s*with\s*other|carpool/i;

const NON_FARE_LINE_PATTERN =
  /offers|wallet|balance|grabcoins|cashback|voucher|grabunlimited|save\s+(?:up\s+to\s+)?(?:rm|myr)|discount|promo\s*code|subscription|off\s+your/i;

const TIER_HEADER_PATTERN =
  /\b(?:standard(?:\s*plus|\s*saver|\s*6[\s-]*seater)?|justgrab(?:\s*saver)?|grabcar(?:\s*(?:plus|premium|exec|saver))?|grabshare|grabtaxi|sav(?:er|ar|or|et)|5aver|sover|6[\s-]*seater|6\s*seats?|compact\s*mpv|bolt(?:\s*(?:saver|comfort|xl|priority))?|\bxl\b|xtra|anyride|economy|comfort|premium|priority|exec(?:utive)?|luxe?|urgent|metered\s*taxi)\b/i;

const EXPLICIT_STANDARD_4_PATTERN =
  /\b(?:standard(?!\s*(?:plus|saver|6))|justgrab(?!\s*saver)|anyride|compact(?!\s*mpv))\b/i;

const STANDARD_4_SUBTITLE_PATTERN =
  /nearest\s*car|car\s*or\s*taxi|4\s*seats?|4[\s-]*seater|up\s*to\s*4|book\s+standard|select\s+bolt/i;

function cleanTierLabel(
  rawLine: string,
  isSixSeater: boolean,
  detectedProvider?: RideProvider
): string {
  if (detectedProvider === 'grab') {
    return isSixSeater ? '6-Seater' : 'Standard';
  }
  if (detectedProvider === 'bolt') {
    return isSixSeater ? 'XL' : 'Bolt';
  }
  if (detectedProvider === 'indrive') {
    return isSixSeater ? '6-Seater' : 'Ride';
  }
  if (detectedProvider === 'airasia') {
    return isSixSeater ? 'Xtra' : 'Anyride';
  }
  if (detectedProvider === 'maxim') {
    return isSixSeater ? 'Compact MPV' : 'Economy';
  }

  const cleaned = rawLine
    .replace(/\b(?:RM|MYR)\s*\d{1,3}(?:\.\d{1,2})?\b/gi, '')
    .replace(/[^a-zA-Z0-9+\-\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (/standard\s*6|6\s*seater/i.test(cleaned)) return '6-Seater';
  if (/standard/i.test(cleaned)) return 'Standard';
  if (/\bxl\b/i.test(cleaned) || isSixSeater) return 'XL';
  if (/bolt/i.test(cleaned)) return 'Bolt';
  if (/justgrab/i.test(cleaned)) return 'JustGrab';
  if (/economy/i.test(cleaned)) return 'Economy';
  if (/compact/i.test(cleaned)) return 'Compact';

  const short = cleaned.slice(0, 18).trim();
  return short.length >= 2 ? short : 'Ride Fare';
}

/**
 * Pure parser for OCR text extracted from Malaysian e-hailing screenshots
 * (Grab, Bolt, inDrive, AirAsia, Maxim).
 */
export function parseFareScreenshotText(
  rawText: string,
  preferredVehicle: VehicleType = 'grab_4'
): ParsedFareText {
  const text = rawText || '';
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  // Detect provider (prioritize strongest specific matches first)
  let detectedProvider: RideProvider | undefined;
  for (const entry of PROVIDER_PATTERNS) {
    if (entry.pattern.test(text)) {
      detectedProvider = entry.id;
      break;
    }
  }

  // Count ride-screen UI signals
  let signalHits = 0;
  for (const rx of RIDE_UI_SIGNALS) {
    if (rx.test(text)) signalHits++;
  }

  // Extract Malaysian RM / MYR fares line-by-line (filtering realistic ride range RM 4..180)
  // Collect scored candidates per seat class so explicit Standard / 6-Seater tiers always beat
  // unlabeled or lower-confidence fares, while Saver / Plus / Comfort / Priority are strictly excluded.
  const seenAmounts = new Set<string>();
  const bestBySeatClass: {
    four?: DetectedFareOption & { priority: number };
    six?: DetectedFareOption & { priority: number };
  } = {};

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const nextLine = lines[i + 1] ?? '';

    // Skip obvious non-fare promo/wallet/savings banner lines (e.g. "RM0.44 Offers", "Save RM 5.00")
    if (NON_FARE_LINE_PATTERN.test(line)) {
      continue;
    }

    // Build card header text without bleeding into the previous card's subtitle:
    // - If the current line already names a ride tier, use it directly.
    // - Otherwise look back up to 2 lines, stopping at any earlier RM price or once a tier header is found.
    const cardHeaderLines: string[] = [];
    if (!TIER_HEADER_PATTERN.test(line)) {
      for (let back = 1; back <= 2 && i - back >= 0; back++) {
        const earlier = lines[i - back];
        if (/\b(?:RM|MYR)\s*\d/i.test(earlier)) break;
        if (NON_FARE_LINE_PATTERN.test(earlier)) break;
        cardHeaderLines.unshift(earlier);
        if (TIER_HEADER_PATTERN.test(earlier)) break;
      }
    }
    const cardText = `${cardHeaderLines.join(' ')} ${line}`.trim();

    // Only treat nextLine as this card's subtitle if it doesn't start a new tier or price
    const hasOwnSubtitle =
      Boolean(nextLine) &&
      !/\b(?:RM|MYR)\s*\d/i.test(nextLine) &&
      !TIER_HEADER_PATTERN.test(nextLine);
    const cardSubtitle = hasOwnSubtitle ? nextLine : '';
    const context = `${cardText} ${cardSubtitle}`.trim();

    // Strictly exclude Saver, Standard Plus, Comfort, Premium, Priority, GrabShare, Taxi, etc.
    if (
      EXCLUDED_TIER_PATTERN.test(cardText) ||
      EXCLUDED_SUBTITLE_PATTERN.test(cardText) ||
      EXCLUDED_SUBTITLE_PATTERN.test(cardSubtitle)
    ) {
      continue;
    }

    const matches = line.matchAll(/\b(?:RM|MYR)\s*(\d{1,4}(?:[.,]\d{1,2})?)\b/gi);
    for (const match of matches) {
      const rawNum = match[1];
      const hasDecimal = /[.,]/.test(rawNum);
      let amount = Number.parseFloat(rawNum.replace(',', '.'));
      // Recover missing decimal dot on 3–4 digit OCR reads (e.g. "MYR700" -> RM 7.00, "MYR1300" -> RM 13.00)
      if (!hasDecimal && Number.isFinite(amount) && amount >= 200 && amount <= 18000) {
        amount = amount / 100;
      }
      if (!Number.isFinite(amount) || amount < 4 || amount > 180) {
        continue;
      }
      const rounded = Math.round(amount * 100) / 100;
      const key = rounded.toFixed(2);
      if (seenAmounts.has(key)) continue;
      seenAmounts.add(key);

      const isSixSeater =
        /6\s*seater|6-seater|6\s*seats?|compact\s*mpv|\bxl\b|\bxtra\b|\b[&\$8]\s*6\b|\d?\s*x\s*6\b|6\s*pax/i.test(
          context
        );

      let priority = 1;
      if (isSixSeater) {
        priority = /6\s*seater|6-seater|6\s*seats?|compact\s*mpv|\bxl\b|\bxtra\b/i.test(cardText)
          ? 3
          : 2;
      } else if (
        EXPLICIT_STANDARD_4_PATTERN.test(cardText) ||
        (detectedProvider === 'bolt' && /\bbolt\b/i.test(cardText)) ||
        (detectedProvider === 'maxim' && /\beconomy\b/i.test(cardText)) ||
        (detectedProvider === 'indrive' && /\b(?:ride|mini|city)\b/i.test(cardText))
      ) {
        priority = 3;
      } else if (STANDARD_4_SUBTITLE_PATTERN.test(context)) {
        priority = 2;
      }

      const candidate: DetectedFareOption & { priority: number } = {
        amount: rounded,
        label: cleanTierLabel(cardText, isSixSeater, detectedProvider),
        isSixSeater,
        priority,
      };

      const slot = isSixSeater ? 'six' : 'four';
      const existing = bestBySeatClass[slot];
      if (!existing || candidate.priority > existing.priority) {
        bestBySeatClass[slot] = candidate;
      }
    }
  }

  const fareOptions: DetectedFareOption[] = [
    ...(bestBySeatClass.four ? [bestBySeatClass.four] : []),
    ...(bestBySeatClass.six ? [bestBySeatClass.six] : []),
  ];

  const isRideScreen = Boolean(
    (detectedProvider && signalHits >= 1) || signalHits >= 2
  );

  if (fareOptions.length === 0) {
    return {
      valid: false,
      detectedProvider,
      isRideScreen,
      fareOptions: [],
      reason:
        'No Malaysian RM fare was detected in this image. Please upload a clear screenshot of the fare screen from Grab, Bolt, inDrive, AirAsia Move, or Maxim.',
    };
  }

  if (!isRideScreen) {
    return {
      valid: false,
      detectedProvider,
      isRideScreen: false,
      fareOptions,
      reason:
        'This does not look like a Grab, Bolt, inDrive, AirAsia Move, or Maxim ride fare screenshot. Please capture the ride selection or booking screen showing the RM fare.',
    };
  }

  // Pick the most relevant fare for the currently selected vehicle size
  const sixSeaterMatch = fareOptions.find((f) => f.isSixSeater);
  const fourSeaterMatch = fareOptions.find((f) => !f.isSixSeater);
  const recommended =
    preferredVehicle === 'grab_6'
      ? sixSeaterMatch ?? fareOptions[0]
      : fourSeaterMatch ?? fareOptions[0];

  return {
    valid: true,
    detectedProvider,
    isRideScreen: true,
    fareOptions: fareOptions.slice(0, 4),
    recommendedFareRm: recommended.amount,
  };
}

/**
 * Merges a full-screenshot OCR parse with a 2× zoomed bottom fare-panel parse
 * (useful when a busy map above the bottom sheet degrades full-image OCR, e.g. AirAsia Move).
 */
export function mergeFareParses(
  full: ParsedFareText,
  cropped: ParsedFareText,
  preferredVehicle: VehicleType = 'grab_4'
): ParsedFareText {
  const detectedProvider = cropped.detectedProvider ?? full.detectedProvider;
  const isRideScreen = full.isRideScreen || cropped.isRideScreen;

  // Compare full vs cropped per seat class: always prefer higher tier-match priority
  // (so a zoomed bottom crop that slices off "Standard" can never overwrite full's explicit Standard fare).
  const pickBetter = (
    fullOpt?: DetectedFareOption,
    cropOpt?: DetectedFareOption
  ): DetectedFareOption | undefined => {
    if (!fullOpt) return cropOpt;
    if (!cropOpt) return fullOpt;
    const fullPrio = fullOpt.priority ?? 1;
    const cropPrio = cropOpt.priority ?? 1;
    if (fullPrio > cropPrio) return fullOpt;
    if (cropPrio > fullPrio) return cropOpt;
    // Equal confidence: keep full-pass order when full already saw an explicit Standard/6-seater tier,
    // otherwise prefer the 2× zoomed bottom crop for sharper digit OCR.
    return fullPrio >= 3 ? fullOpt : cropOpt;
  };

  const mergedFour = pickBetter(
    full.fareOptions.find((o) => !o.isSixSeater),
    cropped.fareOptions.find((o) => !o.isSixSeater)
  );
  const mergedSix = pickBetter(
    full.fareOptions.find((o) => o.isSixSeater),
    cropped.fareOptions.find((o) => o.isSixSeater)
  );
  const mergedOptions: DetectedFareOption[] = [
    ...(mergedFour ? [mergedFour] : []),
    ...(mergedSix ? [mergedSix] : []),
  ];

  // Re-normalize labels with the combined detected provider
  const labeledOptions = mergedOptions
    .sort((a, b) => Number(a.isSixSeater) - Number(b.isSixSeater))
    .map((o) => ({
      ...o,
      label: cleanTierLabel(o.label, o.isSixSeater, detectedProvider),
    }));

  if (!isRideScreen || labeledOptions.length === 0) {
    return full.valid ? full : cropped.valid ? cropped : full;
  }

  const six = labeledOptions.find((f) => f.isSixSeater);
  const four = labeledOptions.find((f) => !f.isSixSeater);
  const recommended =
    preferredVehicle === 'grab_6' ? six ?? labeledOptions[0] : four ?? labeledOptions[0];

  return {
    valid: true,
    detectedProvider,
    isRideScreen: true,
    fareOptions: labeledOptions.slice(0, 4),
    recommendedFareRm: recommended.amount,
  };
}

function cropBottomPanelForOcr(dataUrl: string, topFraction = 0.55): Promise<string | null> {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      // Only crop tall phone screenshots where the fare sheet sits in the lower portion
      if (img.height < img.width * 1.25) {
        resolve(null);
        return;
      }
      const sy = Math.floor(img.height * topFraction);
      const sh = img.height - sy;
      if (sh < 80) {
        resolve(null);
        return;
      }
      const scale = Math.min(2, 1400 / Math.max(1, img.width));
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(img.width * scale);
      canvas.height = Math.round(sh * scale);
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        resolve(null);
        return;
      }
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(img, 0, sy, img.width, sh, 0, 0, canvas.width, canvas.height);
      resolve(canvas.toDataURL('image/png'));
    };
    img.onerror = () => resolve(null);
    img.src = dataUrl;
  });
}

// Lazily cached Tesseract.js worker so subsequent fare checks are super fast
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let ocrWorkerPromise: Promise<any> | null = null;

async function getOcrWorker() {
  if (ocrWorkerPromise) return ocrWorkerPromise;
  ocrWorkerPromise = (async () => {
    try {
      const Tesseract = await import('tesseract.js');
      return await Tesseract.createWorker('eng');
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (/dynamically imported module|importing a module script|chunk/i.test(msg)) {
        throw new Error(
          'App updated in the background — please refresh the page once and upload your screenshot again.'
        );
      }
      throw err;
    }
  })().catch((err) => {
    ocrWorkerPromise = null;
    throw err;
  });
  return ocrWorkerPromise;
}

/** Pre-warms OCR worker when the Create Ride modal opens so validation feels snappy. */
export function preloadFareOcr(): void {
  if (typeof window === 'undefined') return;
  void getOcrWorker().catch(() => {
    // Silent preload
  });
}

/**
 * Extracts a capture timestamp from common Android / iOS / macOS / Windows screenshot filenames.
 */
export function parseFilenameTimestamp(fileName?: string): number | null {
  if (!fileName) return null;

  // e.g. "Screenshot 2026-12-23 at 3.23.01 PM.png"
  const ampm = fileName.match(
    /(20\d{2})[-_.](\d{2})[-_.](\d{2})\s*(?:at\s+)?(\d{1,2})[-_.:](\d{2})(?:[-_.:](\d{2}))?\s*([AP]M)/i
  );
  if (ampm) {
    const [, y, mo, d, hRaw, mi, s = '0', mer] = ampm;
    let h = Number(hRaw) % 12;
    if (mer.toUpperCase() === 'PM') h += 12;
    const dt = new Date(Number(y), Number(mo) - 1, Number(d), h, Number(mi), Number(s));
    if (!Number.isNaN(dt.getTime())) return dt.getTime();
  }

  // e.g. "Screenshot_20261223-152301.png", "Screenshot_2026-12-23-15-23-01-123_com.grab.jpg"
  const std = fileName.match(
    /(20\d{2})[-_.]?(\d{2})[-_.]?(\d{2})[-_ T]+(\d{2})[-_.:]?(\d{2})[-_.:]?(\d{2})?/
  );
  if (std) {
    const [, y, mo, d, h, mi, s = '0'] = std;
    const monthNum = Number(mo);
    const dayNum = Number(d);
    const hourNum = Number(h);
    const minNum = Number(mi);
    const secNum = Number(s);
    if (
      monthNum >= 1 &&
      monthNum <= 12 &&
      dayNum >= 1 &&
      dayNum <= 31 &&
      hourNum <= 23 &&
      minNum <= 59 &&
      secNum <= 59
    ) {
      const dt = new Date(Number(y), monthNum - 1, dayNum, hourNum, minNum, secNum);
      if (!Number.isNaN(dt.getTime())) return dt.getTime();
    }
  }

  return null;
}

/**
 * Lightweight zero-dependency JPEG EXIF DateTimeOriginal / DateTime extractor.
 */
export function extractExifTimestamp(buffer: ArrayBuffer): number | null {
  try {
    const view = new DataView(buffer);
    if (view.byteLength < 12 || view.getUint16(0, false) !== 0xffd8) {
      return null;
    }

    let offset = 2;
    while (offset + 4 < view.byteLength) {
      const marker = view.getUint16(offset, false);
      offset += 2;
      if (marker === 0xffe1) {
        const segLen = view.getUint16(offset, false);
        const exifStart = offset + 2;
        if (
          exifStart + 14 > view.byteLength ||
          view.getUint32(exifStart, false) !== 0x45786966 // "Exif"
        ) {
          return null;
        }
        const tiffStart = exifStart + 6;
        const littleEndian = view.getUint16(tiffStart, false) === 0x4949;
        const firstIfdOffset = view.getUint32(tiffStart + 4, littleEndian);

        const readAscii = (valOffset: number, count: number): string => {
          const start = tiffStart + valOffset;
          if (start < 0 || start + count > view.byteLength) return '';
          let out = '';
          for (let i = 0; i < count; i++) {
            const ch = view.getUint8(start + i);
            if (ch === 0) break;
            out += String.fromCharCode(ch);
          }
          return out.trim();
        };

        const parseExifDate = (raw: string): number | null => {
          const m = raw.match(/^(\d{4}):(\d{2}):(\d{2})\s+(\d{2}):(\d{2}):(\d{2})/);
          if (!m) return null;
          const dt = new Date(
            Number(m[1]),
            Number(m[2]) - 1,
            Number(m[3]),
            Number(m[4]),
            Number(m[5]),
            Number(m[6])
          );
          return Number.isNaN(dt.getTime()) ? null : dt.getTime();
        };

        const scanIfd = (ifdStart: number): { date?: number; exifIfd?: number } => {
          if (ifdStart + 2 > view.byteLength) return {};
          const entries = view.getUint16(ifdStart, littleEndian);
          let bestDate: number | undefined;
          let exifIfd: number | undefined;
          for (let i = 0; i < entries; i++) {
            const entry = ifdStart + 2 + i * 12;
            if (entry + 12 > view.byteLength) break;
            const tag = view.getUint16(entry, littleEndian);
            const count = view.getUint32(entry + 4, littleEndian);
            const valOffset = view.getUint32(entry + 8, littleEndian);
            if (tag === 0x8769) {
              exifIfd = tiffStart + valOffset;
            } else if ((tag === 0x9003 || tag === 0x9004 || tag === 0x0132) && count >= 19) {
              const parsed = parseExifDate(readAscii(valOffset, count));
              if (parsed !== null) {
                // Prioritize DateTimeOriginal (0x9003)
                if (tag === 0x9003 || bestDate === undefined) {
                  bestDate = parsed;
                }
              }
            }
          }
          return { date: bestDate, exifIfd };
        };

        const ifd0 = scanIfd(tiffStart + firstIfdOffset);
        if (ifd0.exifIfd) {
          const sub = scanIfd(ifd0.exifIfd);
          if (sub.date !== undefined) return sub.date;
        }
        if (ifd0.date !== undefined) return ifd0.date;
        offset += segLen;
      } else if ((marker & 0xff00) !== 0xff00) {
        break;
      } else {
        const segLen = view.getUint16(offset, false);
        if (segLen < 2) break;
        offset += segLen;
      }
    }
  } catch {
    return null;
  }
  return null;
}

/**
 * Parses a phone status-bar clock like "2:55", "3:23", "15:23", or "3:23 PM".
 */
export function parseStatusBarClock(
  text?: string
): { hours: number; minutes: number; is24h: boolean; raw: string } | null {
  if (!text) return null;
  const match = text.match(/\b([01]?\d|2[0-3]):([0-5]\d)(?:\s*([AaPp][Mm]))?\b/);
  if (!match) return null;

  let hours = Number(match[1]);
  const minutes = Number(match[2]);
  const mer = match[3]?.toUpperCase();

  if (hours > 23 || minutes > 59) return null;

  let is24h = hours === 0 || hours >= 13;
  if (mer) {
    is24h = true;
    hours = (hours % 12) + (mer === 'PM' ? 12 : 0);
  }

  return {
    hours,
    minutes,
    is24h,
    raw: `${match[1]}:${match[2]}${mer ? ` ${mer}` : ''}`,
  };
}

function formatAgeLabel(ageMin: number): string {
  if (ageMin < 1) return 'Just now';
  if (ageMin < 60) return `${Math.round(ageMin)}m ago`;
  const hrs = Math.round(ageMin / 60);
  return hrs < 24 ? `${hrs}h ago` : `${Math.round(hrs / 24)}d ago`;
}

/**
 * Verifies that a fare screenshot was taken within the last 10 minutes by cross-checking:
 * 1) JPEG EXIF capture time, 2) filename timestamp, 3) file.lastModified, and 4) phone status-bar clock.
 */
export function evaluateScreenshotFreshness(input: {
  fileName?: string;
  fileLastModified?: number;
  exifTimestampMs?: number | null;
  statusBarClockText?: string;
  fullOcrText?: string;
  nowMs?: number;
}): ScreenshotFreshnessResult {
  const nowMs = input.nowMs ?? Date.now();
  const nowDate = new Date(nowMs);
  const MIN_VALID_EPOCH = 1_577_836_800_000; // 2020-01-01

  // 1) Check exact timestamps (EXIF, filename, file.lastModified)
  const exactSources: { label: string; ts: number; embedded: boolean }[] = [];
  if (input.exifTimestampMs && input.exifTimestampMs > MIN_VALID_EPOCH) {
    exactSources.push({ label: 'photo metadata', ts: input.exifTimestampMs, embedded: true });
  }
  const fileNameTs = parseFilenameTimestamp(input.fileName);
  if (fileNameTs && fileNameTs > MIN_VALID_EPOCH) {
    exactSources.push({ label: 'filename', ts: fileNameTs, embedded: true });
  }
  if (input.fileLastModified && input.fileLastModified > MIN_VALID_EPOCH) {
    exactSources.push({ label: 'file timestamp', ts: input.fileLastModified, embedded: false });
  }

  for (const src of exactSources) {
    const ageMin = (nowMs - src.ts) / 60_000;
    if (ageMin > MAX_SCREENSHOT_AGE_MINUTES) {
      const ago = formatAgeLabel(ageMin);
      return {
        fresh: false,
        ageMinutes: Math.round(ageMin),
        detail: `Expired (${ago})`,
        reason: `This screenshot is too old (${ago}). Please take a fresh fare screenshot within the last ${MAX_SCREENSHOT_AGE_MINUTES} minutes.`,
      };
    }
    if (ageMin < -MAX_FUTURE_SKEW_MINUTES) {
      return {
        fresh: false,
        detail: 'Invalid time',
        reason: `Screenshot ${src.label} is in the future. Please take a fresh fare screenshot now.`,
      };
    }
  }

  // 2) Check phone status-bar clock (from isolated pure-ink status-bar OCR, or top 2 lines of full OCR)
  const topLines = (input.fullOcrText ?? '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .slice(0, 2)
    .join(' ');
  const clock = parseStatusBarClock(input.statusBarClockText) ?? parseStatusBarClock(topLines);

  if (clock) {
    const nowMin24 = nowDate.getHours() * 60 + nowDate.getMinutes();
    let deltaMin: number;
    if (clock.is24h) {
      const shotMin24 = clock.hours * 60 + clock.minutes;
      let d = (nowMin24 - shotMin24 + 1440) % 1440;
      if (d > 720) d -= 1440;
      deltaMin = d;
    } else {
      const nowMin12 = (nowDate.getHours() % 12) * 60 + nowDate.getMinutes();
      const shotMin12 = (clock.hours % 12) * 60 + clock.minutes;
      let d = (nowMin12 - shotMin12 + 720) % 720;
      if (d > 360) d -= 720;
      deltaMin = d;
    }

    if (deltaMin > MAX_SCREENSHOT_AGE_MINUTES) {
      return {
        fresh: false,
        ageMinutes: deltaMin,
        clockLabel: clock.raw,
        detail: `${clock.raw} (${deltaMin}m ago)`,
        reason: `Screenshot clock shows ${clock.raw} (${deltaMin} mins ago). Screenshots must be taken within the last ${MAX_SCREENSHOT_AGE_MINUTES} minutes.`,
      };
    }

    if (deltaMin < -MAX_FUTURE_SKEW_MINUTES) {
      return {
        fresh: false,
        ageMinutes: deltaMin,
        clockLabel: clock.raw,
        detail: `Clock ${clock.raw}`,
        reason: `Screenshot clock (${clock.raw}) doesn't match the current time. Please take a fresh screenshot now.`,
      };
    }

    const safeAgo = Math.max(0, deltaMin);
    return {
      fresh: true,
      ageMinutes: safeAgo,
      clockLabel: clock.raw,
      detail: safeAgo <= 1 ? `Fresh · ${clock.raw}` : `${safeAgo}m ago (${clock.raw})`,
    };
  }

  // 3) If no phone clock was readable, accept if embedded EXIF or screenshot filename timestamp verified <= 10 mins
  const embeddedExact = exactSources.find((s) => s.embedded);
  if (embeddedExact) {
    const ageMin = Math.max(0, Math.round((nowMs - embeddedExact.ts) / 60_000));
    return {
      fresh: true,
      ageMinutes: ageMin,
      detail: ageMin <= 1 ? 'Fresh (<1m)' : `${ageMin}m ago`,
    };
  }

  // No embedded timestamp (e.g., cropped status bar + stripped metadata) — reject to prevent stale screenshot reuse
  return {
    fresh: false,
    detail: 'No clock found',
    reason: `Could not verify when this screenshot was taken. Upload a full uncropped phone screenshot showing the top clock (within ${MAX_SCREENSHOT_AGE_MINUTES} mins).`,
  };
}

/**
 * Pure-ink isolation of the phone status-bar clock (handles translucent maps & dark mode).
 */
function cropStatusBarClockForOcr(
  dataUrl: string,
  region: 'left' | 'center'
): Promise<string | null> {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      if (img.height < img.width * 1.15) {
        resolve(null);
        return;
      }
      const sx = Math.floor(img.width * (region === 'left' ? 0.03 : 0.38));
      const sy = Math.floor(img.height * 0.008);
      const cw = Math.floor(img.width * (region === 'left' ? 0.16 : 0.24));
      const ch = Math.floor(img.height * 0.036);
      if (cw < 20 || ch < 10) {
        resolve(null);
        return;
      }

      const scale = 4;
      const pad = 28;
      const w2 = cw * scale;
      const h2 = ch * scale;
      const canvas = document.createElement('canvas');
      canvas.width = w2 + pad * 2;
      canvas.height = h2 + pad * 2;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) {
        resolve(null);
        return;
      }

      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(img, sx, sy, cw, ch, pad, pad, w2, h2);

      const imgData = ctx.getImageData(pad, pad, w2, h2);
      const d = imgData.data;
      let sumLum = 0;
      const pixelCount = w2 * h2;
      for (let i = 0; i < d.length; i += 4) {
        sumLum += 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
      }
      const isDark = sumLum / Math.max(1, pixelCount) < 120;

      // Isolate pure white (dark status bar) or pure black (light status bar) clock digits
      for (let i = 0; i < d.length; i += 4) {
        const lum = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
        const ink = isDark ? lum > 195 : lum < 95;
        const v = ink ? 0 : 255;
        d[i] = v;
        d[i + 1] = v;
        d[i + 2] = v;
        d[i + 3] = 255;
      }
      ctx.putImageData(imgData, pad, pad);
      resolve(canvas.toDataURL('image/png'));
    };
    img.onerror = () => resolve(null);
    img.src = dataUrl;
  });
}

/**
 * Compresses, runs on-device OCR, validates that an uploaded image is a real & fresh (<= 10 min)
 * Grab / Bolt / inDrive / AirAsia Move / Maxim fare screenshot, and extracts the RM fare.
 */
export async function analyzeFareScreenshot(
  file: File,
  preferredVehicle: VehicleType = 'grab_4'
): Promise<FareAnalysisResult> {
  const [compressed, storageUrl, rawBuffer] = await Promise.all([
    compressFareScreenshot(file, 1080, 0.86),
    compressFareScreenshot(file, 720, 0.68),
    file.arrayBuffer().catch(() => null),
  ]);

  const exifTimestampMs = rawBuffer ? extractExifTimestamp(rawBuffer) : null;

  const worker = await getOcrWorker();
  const { data } = await worker.recognize(compressed);
  const fullOcrText = data?.text ?? '';
  let parsed = parseFareScreenshotText(fullOcrText, preferredVehicle);

  // If full-screen OCR missed either the 4-seater or 6-seater tier (e.g. AirAsia Move's tinted
  // bottom sheet under a busy map), run a 2× zoomed pass on the bottom fare panel and merge.
  const hasBothTiers =
    parsed.valid &&
    parsed.fareOptions.some((o) => !o.isSixSeater) &&
    parsed.fareOptions.some((o) => o.isSixSeater);

  if (!hasBothTiers) {
    const croppedPanel = await cropBottomPanelForOcr(compressed, 0.42);
    if (croppedPanel) {
      const { data: cropData } = await worker.recognize(croppedPanel);
      const cropParsed = parseFareScreenshotText(cropData?.text ?? '', preferredVehicle);
      parsed = mergeFareParses(parsed, cropParsed, preferredVehicle);
    }
  }

  // Read phone status-bar clock using pure-ink isolation (top-left, fallback top-center)
  let statusBarClockText = '';
  try {
    await worker.setParameters({
      tessedit_pageseg_mode: '7',
      tessedit_char_whitelist: '0123456789: APM',
    });
    const leftCrop = await cropStatusBarClockForOcr(compressed, 'left');
    if (leftCrop) {
      const { data: clockData } = await worker.recognize(leftCrop);
      statusBarClockText = clockData?.text?.trim() ?? '';
    }
    if (!parseStatusBarClock(statusBarClockText)) {
      const centerCrop = await cropStatusBarClockForOcr(compressed, 'center');
      if (centerCrop) {
        const { data: clockData } = await worker.recognize(centerCrop);
        statusBarClockText = clockData?.text?.trim() ?? '';
      }
    }
  } finally {
    await worker
      .setParameters({
        tessedit_pageseg_mode: '3',
        tessedit_char_whitelist: '',
      })
      .catch(() => {});
  }

  const freshness = evaluateScreenshotFreshness({
    fileName: file.name,
    fileLastModified: file.lastModified,
    exifTimestampMs,
    statusBarClockText,
    fullOcrText,
  });

  const providerMeta = parsed.detectedProvider
    ? getRideProvider(parsed.detectedProvider)
    : null;

  const checks: FareCheckItem[] = [
    {
      id: 'ride_screen',
      label: 'Screen',
      passed: parsed.isRideScreen,
      detail: parsed.isRideScreen ? 'Ride screen' : 'Not ride app',
    },
    {
      id: 'provider',
      label: 'App',
      passed: Boolean(providerMeta) || parsed.isRideScreen,
      detail: providerMeta ? providerMeta.name : parsed.isRideScreen ? 'E-hailing' : 'Unknown',
    },
    {
      id: 'fare_found',
      label: 'Fare',
      passed: parsed.fareOptions.length > 0,
      detail:
        parsed.recommendedFareRm !== undefined
          ? `RM ${parsed.recommendedFareRm.toFixed(2)}`
          : 'No RM fare',
    },
    {
      id: 'freshness',
      label: 'Time',
      passed: freshness.fresh,
      detail: freshness.detail,
    },
  ];

  if (!parsed.valid || parsed.recommendedFareRm === undefined) {
    return {
      ok: false,
      previewUrl: compressed,
      detectedProvider: parsed.detectedProvider,
      fareOptions: parsed.fareOptions,
      reason:
        parsed.reason ||
        'Could not verify this as a valid Grab, Bolt, inDrive, AirAsia Move, or Maxim fare screenshot.',
      summary: 'Invalid fare screenshot',
      checks,
    };
  }

  if (!freshness.fresh) {
    return {
      ok: false,
      previewUrl: compressed,
      detectedProvider: parsed.detectedProvider,
      fareOptions: parsed.fareOptions,
      reason:
        freshness.reason ||
        `Screenshot is older than ${MAX_SCREENSHOT_AGE_MINUTES} minutes. Please take a fresh fare screenshot.`,
      summary: 'Screenshot expired',
      checks,
    };
  }

  return {
    ok: true,
    dataUrl: storageUrl,
    previewUrl: storageUrl,
    detectedProvider: parsed.detectedProvider,
    detectedFareRm: parsed.recommendedFareRm,
    fareOptions: parsed.fareOptions,
    summary: providerMeta
      ? `${providerMeta.name} fare verified · RM ${parsed.recommendedFareRm.toFixed(2)}`
      : `Fare screenshot verified · RM ${parsed.recommendedFareRm.toFixed(2)}`,
    checks,
  };
}

const NON_PLATE_PREFIXES = new Set([
  'RM',
  'MYR',
  'SP',
  'TP',
  'LRT',
  'MRT',
  'KTM',
  'APU',
  'AM',
  'PM',
  'KM',
  'MIN',
  'PAX',
  'XL',
  'MPV',
  'NO',
  'ID',
  'ETA',
  'E',
  'EX',
  'BLK',
  'LOT',
  'LVL',
]);

const MALAYSIAN_CAR_MODELS =
  /\b(Bezza|Myvi|Axia|Alza|Aruz|Ativa|Saga|Persona|Iriz|Exora|X50|X70|X90|S70|Vios|Avanza|Veloz|Innova|Yaris|Camry|Corolla|City|Civic|Jazz|HR-?V|WR-?V|BR-?V|CR-?V|Almera|Serena|Livina|Elantra|Staria|Tucson|Atto\s*3|Dolphin|Seal|Xpander|Triton|Mazda\s*[236]|CX-?[358])\b/i;

const MALAYSIAN_CAR_MAKES =
  /\b(Perodua|Proton|Toyota|Honda|Nissan|Hyundai|Kia|Mazda|Mitsubishi|Suzuki|Chery|BYD|Volkswagen|Subaru)\b/i;

const CAR_COLORS =
  /\b(White|Silver|Black|Grey|Gray|Red|Blue|Maroon|Brown|Gold|Green|Bronze|Yellow|Orange|Beige|Dark\s+Grey|Dark\s+Blue)\b/i;

const BOOKING_SCREEN_SIGNALS: RegExp[] = [
  /arriving|on\s+the\s+way|driver\s+is|your\s+driver|headed\s+your\s+way|picking\s+you\s+up/i,
  /\bmins?\s+away\b|\bmin\b/i,
  /\bmessage\b|\bcall\b|\bchat\b|\bcontact\b|\bshare\s+trip\b|\bsafety\b/i,
  /\bpickup\b|\bdropoff\b|\bdrop-off\b|\btrip\s+details\b|\bbooking\b/i,
  /\b(?:4\.\d|5\.0)\b/,
];

function toTitleCaseWord(word: string): string {
  if (!word) return '';
  return word
    .split(/\s+/)
    .map((part) => {
      // Preserve short all-caps model codes like HR-V, X50, BYD, S70
      if (/^[A-Z0-9-]{2,4}$/.test(part) && /\d|-/.test(part)) return part;
      return part.charAt(0).toUpperCase() + part.slice(1).toLowerCase();
    })
    .join(' ');
}

/**
 * Extracts Malaysian vehicle plate (e.g. "VRJ 8467"), car color/model (e.g. "Black Perodua Bezza"),
 * and driver ETA minutes from an e-hailing booking confirmation / driver-assigned screenshot.
 */
export function extractBookingDetailsFromText(rawText: string): {
  plate?: string;
  carModel?: string;
  etaMins?: number;
  hasBookingSignals: boolean;
} {
  const text = rawText || '';
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  // 1) Detect Malaysian license plate
  let plate: string | undefined;
  const plateRx = /\b([A-Z]{1,3})\s?(\d{1,4})(?:\s?([A-Z]))?\b/g;
  for (const line of lines) {
    // Skip obvious map/highway/station lines (e.g. "LRT Bukit Jalil (SP17)", "E20", "Jalan 1/149E")
    if (/jalan|lrt|mrt|stadium|apartment|expressway|highway|bukit\s*jalil/i.test(line)) {
      continue;
    }
    for (const m of line.matchAll(plateRx)) {
      const prefix = m[1];
      const digits = m[2];
      const suffix = m[3] ?? '';
      if (NON_PLATE_PREFIXES.has(prefix)) continue;
      // Standard Malaysian plates: 2-3 letters + 1-4 digits (e.g. VRJ8467, VKL 8492) OR single state letter + 3-4 digits (+ optional letter, e.g. W 1234 A)
      const isValidShape =
        (prefix.length >= 2 && digits.length >= 1 && digits.length <= 4) ||
        (prefix.length === 1 && /^[VWBPJKACDMNQRST]$/.test(prefix) && digits.length >= 3);
      if (!isValidShape) continue;
      if (prefix.length === 1 && /^20\d{2}$/.test(digits)) continue;

      plate = `${prefix} ${digits}${suffix ? ` ${suffix}` : ''}`.trim();
      break;
    }
    if (plate) break;
  }

  // 2) Detect car color + make + model (handles color on the line above/below the model, e.g. Grab's "BLACK •\nPerodua Bezza")
  let carModel: string | undefined;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const modelMatch = line.match(MALAYSIAN_CAR_MODELS);
    if (modelMatch) {
      const prevLine = lines[i - 1] ?? '';
      const nextLine = lines[i + 1] ?? '';
      const colorMatch =
        line.match(CAR_COLORS) ?? prevLine.match(CAR_COLORS) ?? nextLine.match(CAR_COLORS);
      const makeMatch = line.match(MALAYSIAN_CAR_MAKES) ?? prevLine.match(MALAYSIAN_CAR_MAKES);
      const parts = [
        colorMatch ? toTitleCaseWord(colorMatch[1]) : null,
        makeMatch ? toTitleCaseWord(makeMatch[1]) : null,
        toTitleCaseWord(modelMatch[1]),
      ].filter(Boolean);
      carModel = parts.join(' ');
      break;
    }
  }
  if (!carModel) {
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const makeMatch = line.match(MALAYSIAN_CAR_MAKES);
      if (makeMatch) {
        const prevLine = lines[i - 1] ?? '';
        const colorMatch = line.match(CAR_COLORS) ?? prevLine.match(CAR_COLORS);
        carModel = [
          colorMatch ? toTitleCaseWord(colorMatch[1]) : null,
          toTitleCaseWord(makeMatch[1]),
        ]
          .filter(Boolean)
          .join(' ');
        break;
      }
    }
  }

  // 3) Detect driver ETA (e.g. "4 min", "7 mins away")
  let etaMins: number | undefined;
  const etaMatch = text.match(/\b(\d{1,2})\s*mins?\b/i);
  if (etaMatch) {
    const val = Number(etaMatch[1]);
    if (Number.isFinite(val) && val >= 1 && val <= 45) {
      etaMins = val;
    }
  }

  let bookingHits = 0;
  for (const rx of BOOKING_SCREEN_SIGNALS) {
    if (rx.test(text)) bookingHits++;
  }

  return {
    plate,
    carModel,
    etaMins,
    hasBookingSignals: bookingHits >= 1 || Boolean(plate && carModel),
  };
}

/**
 * Analyzes a ride booking / driver-assigned OR fare screenshot uploaded inside an active lobby.
 * Enforces the 10-minute freshness check and extracts Ride App, updated RM Fare (if shown),
 * Malaysian Car Plate, and Car Color & Model.
 */
export async function analyzeBookingScreenshot(
  file: File,
  preferredVehicle: VehicleType = 'grab_4'
): Promise<FareAnalysisResult> {
  const [compressed, storageUrl, rawBuffer] = await Promise.all([
    compressFareScreenshot(file, 1080, 0.86),
    compressFareScreenshot(file, 720, 0.68),
    file.arrayBuffer().catch(() => null),
  ]);

  const exifTimestampMs = rawBuffer ? extractExifTimestamp(rawBuffer) : null;

  const worker = await getOcrWorker();
  const { data } = await worker.recognize(compressed);
  const fullOcrText = data?.text ?? '';
  let parsed = parseFareScreenshotText(fullOcrText, preferredVehicle);

  const hasBothTiers =
    parsed.valid &&
    parsed.fareOptions.some((o) => !o.isSixSeater) &&
    parsed.fareOptions.some((o) => o.isSixSeater);

  let combinedText = fullOcrText;
  if (!hasBothTiers) {
    const croppedPanel = await cropBottomPanelForOcr(compressed, 0.42);
    if (croppedPanel) {
      const { data: cropData } = await worker.recognize(croppedPanel);
      const cropText = cropData?.text ?? '';
      combinedText = `${fullOcrText}\n${cropText}`;
      const cropParsed = parseFareScreenshotText(cropText, preferredVehicle);
      parsed = mergeFareParses(parsed, cropParsed, preferredVehicle);
    }
  }

  const bookingDetails = extractBookingDetailsFromText(combinedText);

  let statusBarClockText = '';
  try {
    await worker.setParameters({
      tessedit_pageseg_mode: '7',
      tessedit_char_whitelist: '0123456789: APM',
    });
    const leftCrop = await cropStatusBarClockForOcr(compressed, 'left');
    if (leftCrop) {
      const { data: clockData } = await worker.recognize(leftCrop);
      statusBarClockText = clockData?.text?.trim() ?? '';
    }
    if (!parseStatusBarClock(statusBarClockText)) {
      const centerCrop = await cropStatusBarClockForOcr(compressed, 'center');
      if (centerCrop) {
        const { data: clockData } = await worker.recognize(centerCrop);
        statusBarClockText = clockData?.text?.trim() ?? '';
      }
    }
  } finally {
    await worker
      .setParameters({
        tessedit_pageseg_mode: '3',
        tessedit_char_whitelist: '',
      })
      .catch(() => {});
  }

  const freshness = evaluateScreenshotFreshness({
    fileName: file.name,
    fileLastModified: file.lastModified,
    exifTimestampMs,
    statusBarClockText,
    fullOcrText,
  });

  const providerMeta = parsed.detectedProvider
    ? getRideProvider(parsed.detectedProvider)
    : null;

  const isBookingOrFareScreen =
    parsed.valid ||
    (bookingDetails.hasBookingSignals &&
      (Boolean(bookingDetails.plate) || Boolean(bookingDetails.carModel)));

  const checks: FareCheckItem[] = [
    {
      id: 'ride_screen',
      label: 'Screen',
      passed: isBookingOrFareScreen,
      detail: bookingDetails.plate
        ? `Plate ${bookingDetails.plate}`
        : isBookingOrFareScreen
          ? 'Ride screen'
          : 'Not ride app',
    },
    {
      id: 'provider',
      label: 'App',
      passed: Boolean(providerMeta) || isBookingOrFareScreen,
      detail: providerMeta ? providerMeta.name : isBookingOrFareScreen ? 'E-hailing' : 'Unknown',
    },
    {
      id: 'fare_found',
      label: 'Fare',
      passed: parsed.fareOptions.length > 0 || Boolean(bookingDetails.plate),
      detail:
        parsed.recommendedFareRm !== undefined
          ? `RM ${parsed.recommendedFareRm.toFixed(2)}`
          : bookingDetails.carModel || 'No RM fare',
    },
    {
      id: 'freshness',
      label: 'Time',
      passed: freshness.fresh,
      detail: freshness.detail,
    },
  ];

  if (!isBookingOrFareScreen) {
    return {
      ok: false,
      previewUrl: compressed,
      detectedProvider: parsed.detectedProvider,
      fareOptions: parsed.fareOptions,
      reason:
        'Please upload a Grab, Bolt, inDrive, AirAsia Move, or Maxim booking or fare screenshot.',
      summary: 'Invalid screenshot',
      checks,
    };
  }

  if (!freshness.fresh) {
    return {
      ok: false,
      previewUrl: compressed,
      detectedProvider: parsed.detectedProvider,
      fareOptions: parsed.fareOptions,
      reason:
        freshness.reason ||
        `Screenshot is older than ${MAX_SCREENSHOT_AGE_MINUTES} minutes. Please take a fresh screenshot.`,
      summary: 'Screenshot expired',
      checks,
    };
  }

  const summaryParts = [
    providerMeta ? providerMeta.name : 'Ride',
    bookingDetails.plate ? bookingDetails.plate : null,
    parsed.recommendedFareRm !== undefined
      ? `RM ${parsed.recommendedFareRm.toFixed(2)}`
      : null,
  ].filter(Boolean);

  return {
    ok: true,
    dataUrl: storageUrl,
    previewUrl: storageUrl,
    detectedProvider: parsed.detectedProvider,
    detectedFareRm: parsed.recommendedFareRm,
    fareOptions: parsed.fareOptions,
    detectedPlate: bookingDetails.plate,
    detectedCarModel: bookingDetails.carModel,
    detectedEtaMins: bookingDetails.etaMins,
    summary: `${summaryParts.join(' · ')} verified`,
    checks,
  };
}
