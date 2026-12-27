import { compressFareScreenshot } from './utils';
import {
  extractExifTimestamp,
  parseFilenameTimestamp,
  parseStatusBarClock,
} from './fareVerification';

export interface ReceiptCheckItem {
  id: 'receipt_screen' | 'amount' | 'freshness';
  label: string;
  passed: boolean;
  detail: string;
}

export interface PaymentReceiptAnalysisResult {
  ok: boolean;
  dataUrl?: string;
  previewUrl?: string;
  detectedAmountRm?: number;
  detectedBank?: string;
  reason?: string;
  summary: string;
  checks: ReceiptCheckItem[];
}

const BANK_PATTERNS: { name: string; pattern: RegExp }[] = [
  { name: "Touch 'n Go eWallet", pattern: /touch\s*['’]?n\s*go|tng\s*ewallet|tng\s*digital/i },
  { name: 'Maybank / MAE', pattern: /maybank|m2u|\bmae\b/i },
  { name: 'CIMB', pattern: /\bcimb\b|octo/i },
  { name: 'Public Bank', pattern: /public\s*bank|\bpbe\b|\bpb\s*engage\b/i },
  { name: 'RHB', pattern: /\brhb\b/i },
  { name: 'Hong Leong Bank', pattern: /hong\s*leong|\bhlb\b/i },
  { name: 'GXBank', pattern: /gxbank|gx\s*bank/i },
  { name: 'Boost Bank', pattern: /\bboost\b/i },
  { name: 'GrabPay', pattern: /grabpay/i },
  { name: 'Bank Islam', pattern: /bank\s*islam|\bbimb\b/i },
  { name: 'AmBank', pattern: /ambank|amonline/i },
  { name: 'Affin Bank', pattern: /affin/i },
  { name: 'Alliance Bank', pattern: /alliance\s*bank/i },
  { name: 'BSN', pattern: /\bbsn\b|bank\s*simpanan/i },
  { name: 'DuitNow', pattern: /duitnow/i },
];

const RECEIPT_SIGNALS: RegExp[] = [
  /\bsuccessful\b|\bsuccess\b|\bcompleted\b|\bapproved\b|\bpaid\b|\bberjaya\b/i,
  /\btransfer(?:red)?\b|\bpayment\b|\bduitnow\b|\binstant\s+transfer\b|\bqr\s*pay\b/i,
  /\breference\b|\bref\s*(?:no|id|number)?\b|\btransaction\s*(?:id|no|ref)\b|\breceipt\b/i,
  /\brecipient\b|\bbeneficiary\b|\bpaid\s+to\b|\bto\s+account\b|\bfrom\s+account\b/i,
  /\bdate\s*(?:&|and)?\s*time\b|\bamount\b|\btotal\s+paid\b/i,
];

export const MAX_RECEIPT_AGE_MINUTES = 30;

export function parsePaymentReceiptText(
  rawText: string,
  expectedAmountRm: number
): {
  isReceipt: boolean;
  detectedBank?: string;
  detectedAmountRm?: number;
  amountMatches: boolean;
  reason?: string;
} {
  const text = rawText || '';

  let detectedBank: string | undefined;
  for (const bank of BANK_PATTERNS) {
    if (bank.pattern.test(text)) {
      detectedBank = bank.name;
      break;
    }
  }

  let signalHits = 0;
  for (const rx of RECEIPT_SIGNALS) {
    if (rx.test(text)) signalHits++;
  }

  const isReceipt = Boolean(
    (detectedBank && signalHits >= 1) || signalHits >= 2
  );

  // Extract all RM / MYR amounts from the receipt (including negative "-RM 4.65" shown on TnG/MAE)
  const amounts: number[] = [];
  const rx = /[-]?\s*(?:RM|MYR)\s*(\d{1,4}(?:[.,]\d{1,2})?)\b/gi;
  for (const m of text.matchAll(rx)) {
    const rawNum = m[1];
    const hasDecimal = /[.,]/.test(rawNum);
    let val = Number.parseFloat(rawNum.replace(',', '.'));
    if (!hasDecimal && Number.isFinite(val) && val >= 200 && val <= 50000) {
      val = val / 100;
    }
    if (Number.isFinite(val) && val >= 0.5 && val <= 500) {
      amounts.push(Math.round(val * 100) / 100);
    }
  }

  // Pick the amount closest to expectedAmountRm (or the largest realistic amount if none close)
  let detectedAmountRm: number | undefined;
  if (amounts.length > 0) {
    detectedAmountRm = amounts.reduce((best, curr) =>
      Math.abs(curr - expectedAmountRm) < Math.abs(best - expectedAmountRm) ? curr : best
    );
  }

  // Must cover at least expectedAmountRm (allow RM 0.05 rounding tolerance)
  const minAccepted = Math.max(0.5, expectedAmountRm - 0.05);
  const amountMatches =
    detectedAmountRm !== undefined && detectedAmountRm >= minAccepted;

  if (!isReceipt) {
    return {
      isReceipt: false,
      detectedBank,
      detectedAmountRm,
      amountMatches,
      reason:
        'This does not look like a DuitNow, Touch \'n Go, or Malaysian bank payment receipt screenshot.',
    };
  }

  if (detectedAmountRm === undefined) {
    return {
      isReceipt: true,
      detectedBank,
      detectedAmountRm: undefined,
      amountMatches: false,
      reason:
        'No RM payment amount was detected on this receipt. Upload a clear receipt showing the RM amount paid.',
    };
  }

  if (!amountMatches) {
    return {
      isReceipt: true,
      detectedBank,
      detectedAmountRm,
      amountMatches: false,
      reason: `Receipt shows RM ${detectedAmountRm.toFixed(2)}, which is less than your RM ${expectedAmountRm.toFixed(2)} share.`,
    };
  }

  return {
    isReceipt: true,
    detectedBank,
    detectedAmountRm,
    amountMatches: true,
  };
}

function checkReceiptFreshness(input: {
  fileName?: string;
  fileLastModified?: number;
  exifTimestampMs?: number | null;
  fullOcrText?: string;
  nowMs?: number;
}): { fresh: boolean; detail: string; reason?: string } {
  const nowMs = input.nowMs ?? Date.now();
  const MIN_VALID_EPOCH = 1_577_836_800_000;

  const exactCandidates = [
    input.exifTimestampMs,
    parseFilenameTimestamp(input.fileName),
    input.fileLastModified,
  ].filter((t): t is number => typeof t === 'number' && t > MIN_VALID_EPOCH);

  for (const ts of exactCandidates) {
    const ageMin = (nowMs - ts) / 60_000;
    if (ageMin > MAX_RECEIPT_AGE_MINUTES) {
      const ago =
        ageMin < 60
          ? `${Math.round(ageMin)}m ago`
          : ageMin < 1440
            ? `${Math.round(ageMin / 60)}h ago`
            : `${Math.round(ageMin / 1440)}d ago`;
      return {
        fresh: false,
        detail: `Too old (${ago})`,
        reason: `This receipt appears to be from ${ago}. Please upload the receipt from this ride's payment.`,
      };
    }
  }

  const topLines = (input.fullOcrText ?? '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .slice(0, 3)
    .join(' ');
  const clock = parseStatusBarClock(topLines);
  if (clock) {
    const nowDate = new Date(nowMs);
    let deltaMin: number;
    if (clock.is24h) {
      let d = (nowDate.getHours() * 60 + nowDate.getMinutes() - (clock.hours * 60 + clock.minutes) + 1440) % 1440;
      if (d > 720) d -= 1440;
      deltaMin = d;
    } else {
      let d = ((nowDate.getHours() % 12) * 60 + nowDate.getMinutes() - ((clock.hours % 12) * 60 + clock.minutes) + 720) % 720;
      if (d > 360) d -= 720;
      deltaMin = d;
    }
    if (deltaMin > MAX_RECEIPT_AGE_MINUTES) {
      return {
        fresh: false,
        detail: `${clock.raw} (${deltaMin}m ago)`,
        reason: `Receipt screenshot clock shows ${clock.raw} (${deltaMin} mins ago). Please upload a recent payment receipt.`,
      };
    }
    return {
      fresh: true,
      detail: deltaMin <= 1 ? `Recent · ${clock.raw}` : `${Math.max(0, deltaMin)}m ago`,
    };
  }

  return {
    fresh: true,
    detail: 'Recent transfer',
  };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
let receiptWorkerPromise: Promise<any> | null = null;

async function getReceiptOcrWorker() {
  if (receiptWorkerPromise) return receiptWorkerPromise;
  receiptWorkerPromise = (async () => {
    try {
      const Tesseract = await import('tesseract.js');
      return await Tesseract.createWorker('eng');
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (/dynamically imported module|importing a module script|chunk/i.test(msg)) {
        throw new Error(
          'App updated in the background — please refresh the page once and upload your receipt again.'
        );
      }
      throw err;
    }
  })().catch((err) => {
    receiptWorkerPromise = null;
    throw err;
  });
  return receiptWorkerPromise;
}

/**
 * Verifies a Malaysian DuitNow / TnG / Bank transfer payment receipt screenshot on-device.
 */
export async function analyzePaymentReceipt(
  file: File,
  expectedAmountRm: number
): Promise<PaymentReceiptAnalysisResult> {
  const [compressed, storageUrl, rawBuffer] = await Promise.all([
    compressFareScreenshot(file, 1080, 0.86),
    compressFareScreenshot(file, 720, 0.68),
    file.arrayBuffer().catch(() => null),
  ]);

  const exifTimestampMs = rawBuffer ? extractExifTimestamp(rawBuffer) : null;
  const worker = await getReceiptOcrWorker();
  const { data } = await worker.recognize(compressed);
  const ocrText = data?.text ?? '';

  const parsed = parsePaymentReceiptText(ocrText, expectedAmountRm);
  const freshness = checkReceiptFreshness({
    fileName: file.name,
    fileLastModified: file.lastModified,
    exifTimestampMs,
    fullOcrText: ocrText,
  });

  const checks: ReceiptCheckItem[] = [
    {
      id: 'receipt_screen',
      label: 'Receipt',
      passed: parsed.isReceipt,
      detail: parsed.detectedBank ?? (parsed.isReceipt ? 'Payment receipt' : 'Not a receipt'),
    },
    {
      id: 'amount',
      label: 'Amount',
      passed: parsed.amountMatches,
      detail:
        parsed.detectedAmountRm !== undefined
          ? `RM ${parsed.detectedAmountRm.toFixed(2)}`
          : `Need RM ${expectedAmountRm.toFixed(2)}`,
    },
    {
      id: 'freshness',
      label: 'Time',
      passed: freshness.fresh,
      detail: freshness.detail,
    },
  ];

  if (!parsed.isReceipt || !parsed.amountMatches) {
    return {
      ok: false,
      previewUrl: compressed,
      detectedAmountRm: parsed.detectedAmountRm,
      detectedBank: parsed.detectedBank,
      reason: parsed.reason || 'Please upload a valid DuitNow, TnG, or bank transfer receipt.',
      summary: !parsed.isReceipt ? 'Invalid payment receipt' : 'Amount mismatch',
      checks,
    };
  }

  if (!freshness.fresh) {
    return {
      ok: false,
      previewUrl: compressed,
      detectedAmountRm: parsed.detectedAmountRm,
      detectedBank: parsed.detectedBank,
      reason: freshness.reason,
      summary: 'Receipt too old',
      checks,
    };
  }

  return {
    ok: true,
    dataUrl: storageUrl,
    previewUrl: storageUrl,
    detectedAmountRm: parsed.detectedAmountRm,
    detectedBank: parsed.detectedBank,
    summary: parsed.detectedBank
      ? `${parsed.detectedBank} · RM ${parsed.detectedAmountRm!.toFixed(2)} verified`
      : `Payment receipt · RM ${parsed.detectedAmountRm!.toFixed(2)} verified`,
    checks,
  };
}
