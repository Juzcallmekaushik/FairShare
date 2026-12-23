import jsQR, { type QRCode } from 'jsqr';

export interface QrCheckItem {
  id: 'qr_found' | 'duitnow' | 'checksum' | 'reusable';
  label: string;
  passed: boolean;
  detail: string;
}

export interface QrAnalysisResult {
  ok: boolean;
  /** Verified, crisp QR JPEG data URL (present only when ok === true) */
  dataUrl?: string;
  /** Preview JPEG data URL of the uploaded image (present even when rejected) */
  previewUrl?: string;
  /** Recipient / account holder name parsed from EMVCo Tag 59 (when available) */
  recipientName?: string;
  /** Recognized scheme label, e.g. "Malaysia DuitNow QR" */
  schemeLabel?: string;
  /** Primary actionable reason when ok === false */
  reason?: string;
  /** Short badge summary */
  summary: string;
  checks: QrCheckItem[];
}

export interface ParsedPaymentQr {
  valid: boolean;
  isEmvco: boolean;
  crcValid: boolean;
  isMalaysiaDuitNow: boolean;
  hasFixedAmount: boolean;
  fixedAmountRm?: string;
  recipientName?: string;
  schemeLabel?: string;
  reason?: string;
}

/** Parses standard EMVCo TLV (`TT LL VALUE`) segments. Returns null if malformed. */
export function parseEmvcoTlv(payload: string): Record<string, string> | null {
  const tags: Record<string, string> = {};
  let i = 0;
  while (i + 4 <= payload.length) {
    const tag = payload.slice(i, i + 2);
    const lenStr = payload.slice(i + 2, i + 4);
    if (!/^\d{2}$/.test(tag) || !/^\d{2}$/.test(lenStr)) {
      return null;
    }
    const len = Number.parseInt(lenStr, 10);
    if (!Number.isFinite(len) || len < 0 || i + 4 + len > payload.length) {
      return null;
    }
    tags[tag] = payload.slice(i + 4, i + 4 + len);
    i += 4 + len;
  }
  return i === payload.length && Object.keys(tags).length > 0 ? tags : null;
}

/** Computes EMVCo CRC-16/CCITT-FALSE (poly 0x1021, init 0xFFFF). */
export function computeCrc16CcittFalse(input: string): string {
  let crc = 0xffff;
  for (let i = 0; i < input.length; i++) {
    crc ^= (input.charCodeAt(i) & 0xff) << 8;
    for (let j = 0; j < 8; j++) {
      crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
    }
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}

/**
 * Validates a decoded QR payload against the Malaysia National QR (DuitNow / EMVCo MPM)
 * standard used by Touch 'n Go eWallet, Maybank MAE, CIMB, Public Bank, RHB, GXBank, etc.
 */
export function validatePaymentQrPayload(rawPayload: string): ParsedPaymentQr {
  const payload = rawPayload.trim();

  // Case 1: Legacy Touch 'n Go eWallet direct receive QR URL
  if (/^https:\/\/payment\.tngdigital\.com\.my\//i.test(payload) || /^tngd:\/\//i.test(payload)) {
    return {
      valid: true,
      isEmvco: false,
      crcValid: true,
      isMalaysiaDuitNow: true,
      hasFixedAmount: false,
      schemeLabel: "Touch 'n Go eWallet QR",
    };
  }

  // Case 2: Standard EMVCo / Malaysia National DuitNow QR (TLV format)
  const tlv = parseEmvcoTlv(payload);
  const formatIndicator = tlv?.['00'];

  // PayNet Malaysia DuitNow P2P uses '02'; standard EMVCo Merchant QR uses '01'
  if (!tlv || (formatIndicator !== '01' && formatIndicator !== '02')) {
    return {
      valid: false,
      isEmvco: false,
      crcValid: false,
      isMalaysiaDuitNow: false,
      hasFixedAmount: false,
      reason:
        'A QR code was found, but it is not a Malaysian DuitNow or Touch ’n Go payment QR. Please upload your receive QR from MAE, TnG eWallet, CIMB, or another Malaysian bank.',
    };
  }

  // Verify CRC-16/CCITT-FALSE checksum (Tag 63 must be the final 4 hex chars)
  const crcTag = tlv['63'];
  const endsWithCrcTag = payload.length >= 8 && payload.slice(-8, -4) === '6304';
  const expectedCrc = crcTag ? crcTag.toUpperCase() : '';
  const computedCrc = endsWithCrcTag ? computeCrc16CcittFalse(payload.slice(0, -4)) : '';
  const crcValid = Boolean(
    endsWithCrcTag && /^[0-9A-F]{4}$/.test(expectedCrc) && expectedCrc === computedCrc
  );

  if (!crcValid) {
    return {
      valid: false,
      isEmvco: true,
      crcValid: false,
      isMalaysiaDuitNow: false,
      hasFixedAmount: false,
      reason:
        'This payment QR appears corrupted or incomplete (checksum failed). Please save a fresh screenshot directly from your banking or eWallet app.',
    };
  }

  // Inspect Merchant / Account Information templates (Tags 26..51)
  let hasAccountTemplate = false;
  let hasPayNetAid = false;

  for (const [tag, value] of Object.entries(tlv)) {
    const tagNum = Number.parseInt(tag, 10);
    if (tagNum >= 26 && tagNum <= 51) {
      const sub = parseEmvcoTlv(value);
      const aid = (sub?.['00'] ?? value).toUpperCase();
      if (aid.length >= 4) {
        hasAccountTemplate = true;
      }
      if (
        aid.startsWith('A000000615') || // PayNet Malaysia official RID (DuitNow QR)
        aid.includes('PAYNET') ||
        aid.includes('DUITNOW') ||
        aid.includes('TNGDIGITAL') ||
        aid.includes('P2PQRPAY')
      ) {
        hasPayNetAid = true;
      }
    }
  }

  const countryCode = (tlv['58'] ?? '').toUpperCase();
  const currencyCode = tlv['53'] ?? '';
  const isMalaysia = countryCode === 'MY' && currencyCode === '458';
  const isMalaysiaDuitNow = hasAccountTemplate && (isMalaysia || hasPayNetAid);

  if (!isMalaysiaDuitNow) {
    return {
      valid: false,
      isEmvco: true,
      crcValid: true,
      isMalaysiaDuitNow: false,
      hasFixedAmount: false,
      reason:
        'This QR is not a Malaysian DuitNow (MYR) payment QR. Please upload your DuitNow or Touch ’n Go receive QR.',
    };
  }

  // Reject QRs with a locked preset transaction amount (Tag 54 > 0) so co-riders can pay exact Grab splits
  const rawAmount = tlv['54']?.trim();
  const parsedAmount = rawAmount ? Number.parseFloat(rawAmount) : NaN;
  if (Number.isFinite(parsedAmount) && parsedAmount > 0) {
    return {
      valid: false,
      isEmvco: true,
      crcValid: true,
      isMalaysiaDuitNow: true,
      hasFixedAmount: true,
      fixedAmountRm: parsedAmount.toFixed(2),
      recipientName: tlv['59']?.trim() || undefined,
      schemeLabel: hasPayNetAid ? 'Malaysia DuitNow QR' : 'Malaysian Payment QR',
      reason: `This QR has a fixed amount (RM ${parsedAmount.toFixed(2)}) locked in. Please upload your standard receive QR without a preset amount so co-riders can enter their Grab split.`,
    };
  }

  const recipientName = tlv['59']?.trim() || undefined;
  return {
    valid: true,
    isEmvco: true,
    crcValid: true,
    isMalaysiaDuitNow: true,
    hasFixedAmount: false,
    recipientName,
    schemeLabel: hasPayNetAid ? 'Malaysia DuitNow QR' : 'Malaysian Payment QR',
  };
}

/**
 * Multi-pass QR decoder specifically resilient to pink/magenta Malaysia National QRs
 * (#E91E63 on white) as well as standard dark or colored bank/eWallet QRs.
 */
function decodeQrFromRgba(
  rgba: Uint8ClampedArray,
  width: number,
  height: number
): QRCode | null {
  // Pass 1: Standard jsQR decode (handles clean dark & pink QRs directly)
  const direct = jsQR(rgba, width, height, { inversionAttempts: 'attemptBoth' });
  if (direct) return direct;

  // Pass 2: Green-channel high-contrast pass (pink/magenta DuitNow QR has very low Green vs white)
  const greenBin = new Uint8ClampedArray(rgba.length);
  for (let i = 0; i < rgba.length; i += 4) {
    const v = rgba[i + 1] < 165 ? 0 : 255;
    greenBin[i] = v;
    greenBin[i + 1] = v;
    greenBin[i + 2] = v;
    greenBin[i + 3] = 255;
  }
  const greenHit = jsQR(greenBin, width, height, { inversionAttempts: 'dontInvert' });
  if (greenHit) return greenHit;

  // Pass 3: Minimum RGB channel pass (boosts any saturated brand color on white)
  const minChan = new Uint8ClampedArray(rgba.length);
  for (let i = 0; i < rgba.length; i += 4) {
    const m = Math.min(rgba[i], rgba[i + 1], rgba[i + 2]);
    const v = m < 150 ? 0 : 255;
    minChan[i] = v;
    minChan[i + 1] = v;
    minChan[i + 2] = v;
    minChan[i + 3] = 255;
  }
  return jsQR(minChan, width, height, { inversionAttempts: 'dontInvert' });
}

function loadImageFromFile(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    if (!file.type.startsWith('image/')) {
      reject(new Error('Please choose a valid image file (PNG, JPG, or WebP).'));
      return;
    }
    if (file.size > 12 * 1024 * 1024) {
      reject(new Error('Image is too large (max 12 MB). Please pick a smaller screenshot.'));
      return;
    }

    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(objectUrl);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error('Unable to load image. Try a JPG or PNG screenshot.'));
    };
    img.src = objectUrl;
  });
}

function drawToCanvas(
  img: HTMLImageElement,
  maxDimension: number
): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D; scale: number } {
  const scale = Math.min(1, maxDimension / Math.max(img.naturalWidth, img.naturalHeight));
  const width = Math.max(1, Math.round(img.naturalWidth * scale));
  const height = Math.max(1, Math.round(img.naturalHeight * scale));
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) {
    throw new Error('Your browser could not process this image.');
  }
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, width, height);
  ctx.drawImage(img, 0, 0, width, height);
  return { canvas, ctx, scale };
}

/**
 * Smart-crops cleanly around the detected QR code with generous padding so the
 * pink Malaysia National QR border & quiet zone stay crisp while phone chrome
 * (status bars, action buttons, large empty margins) are trimmed away.
 */
function renderSmartCroppedQr(
  img: HTMLImageElement,
  decoded: QRCode,
  decodeScale: number,
  maxOutputDim = 720
): { dataUrl: string; canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } {
  const { topLeftCorner, topRightCorner, bottomRightCorner, bottomLeftCorner } = decoded.location;
  const xs = [topLeftCorner.x, topRightCorner.x, bottomRightCorner.x, bottomLeftCorner.x];
  const ys = [topLeftCorner.y, topRightCorner.y, bottomRightCorner.y, bottomLeftCorner.y];

  const qrMinX = Math.min(...xs) / decodeScale;
  const qrMaxX = Math.max(...xs) / decodeScale;
  const qrMinY = Math.min(...ys) / decodeScale;
  const qrMaxY = Math.max(...ys) / decodeScale;

  const qrW = Math.max(1, qrMaxX - qrMinX);
  const qrH = Math.max(1, qrMaxY - qrMinY);
  const qrSize = Math.max(qrW, qrH);
  const qrCenterX = (qrMinX + qrMaxX) / 2;
  const qrCenterY = (qrMinY + qrMaxY) / 2;

  // Include ~32% padding on each side (keeps quiet zone + pink DuitNow frame intact)
  const desiredSide = Math.min(
    Math.max(img.naturalWidth, img.naturalHeight),
    qrSize * 1.64
  );

  let sx = qrCenterX - desiredSide / 2;
  let sy = qrCenterY - desiredSide / 2;
  let sw = Math.min(desiredSide, img.naturalWidth);
  let sh = Math.min(desiredSide, img.naturalHeight);

  // Keep crop roughly square while staying inside image bounds
  const side = Math.min(sw, sh);
  sw = side;
  sh = side;
  sx = Math.max(0, Math.min(img.naturalWidth - sw, qrCenterX - sw / 2));
  sy = Math.max(0, Math.min(img.naturalHeight - sh, qrCenterY - sh / 2));

  const outScale = Math.min(1, maxOutputDim / Math.max(sw, sh));
  const outW = Math.max(1, Math.round(sw * outScale));
  const outH = Math.max(1, Math.round(sh * outScale));

  const canvas = document.createElement('canvas');
  canvas.width = outW;
  canvas.height = outH;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) {
    throw new Error('Your browser could not process this QR image.');
  }

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, outW, outH);
  ctx.drawImage(img, sx, sy, sw, sh, 0, 0, outW, outH);

  return {
    dataUrl: canvas.toDataURL('image/jpeg', 0.92),
    canvas,
    ctx,
  };
}

/**
 * Decodes, validates, smart-crops, and re-verifies scannability of a Malaysian
 * DuitNow / Touch 'n Go payment QR image entirely on-device.
 */
export async function analyzeAndCropPaymentQr(file: File): Promise<QrAnalysisResult> {
  const img = await loadImageFromFile(file);

  // Build standard preview for error display if validation fails
  const preview = drawToCanvas(img, 560);
  const previewUrl = preview.canvas.toDataURL('image/jpeg', 0.84);

  // Decode at up to 1400px first (fast & handles normal screenshots), then retry up to 2200px if needed
  const passDimensions = Math.max(img.naturalWidth, img.naturalHeight) > 1400 ? [1400, 2200] : [1400];
  let decoded: QRCode | null = null;
  let decodeScale = 1;

  for (const dim of passDimensions) {
    const attempt = drawToCanvas(img, dim);
    const imgData = attempt.ctx.getImageData(0, 0, attempt.canvas.width, attempt.canvas.height);
    const hit = decodeQrFromRgba(imgData.data, attempt.canvas.width, attempt.canvas.height);
    if (hit) {
      decoded = hit;
      decodeScale = attempt.scale;
      break;
    }
  }

  if (!decoded || !decoded.data) {
    return {
      ok: false,
      previewUrl,
      reason:
        'No scannable QR code found in this image. Please upload a clear DuitNow or Touch ’n Go receive QR screenshot.',
      summary: 'No QR code detected',
      checks: [
        { id: 'qr_found', label: 'QR scannable', passed: false, detail: 'No QR found' },
        { id: 'duitnow', label: 'DuitNow / MYR', passed: false, detail: 'Waiting for QR' },
        { id: 'checksum', label: 'Valid checksum', passed: false, detail: 'Not verified' },
        { id: 'reusable', label: 'Open amount', passed: false, detail: 'Not verified' },
      ],
    };
  }

  const parsed = validatePaymentQrPayload(decoded.data);

  const checks: QrCheckItem[] = [
    { id: 'qr_found', label: 'QR scannable', passed: true, detail: 'Decoded cleanly' },
    {
      id: 'duitnow',
      label: 'DuitNow / MYR',
      passed: parsed.isMalaysiaDuitNow,
      detail: parsed.isMalaysiaDuitNow ? parsed.schemeLabel || 'Malaysia QR' : 'Not a payment QR',
    },
    {
      id: 'checksum',
      label: 'Valid checksum',
      passed: parsed.crcValid,
      detail: parsed.crcValid ? 'CRC-16 verified' : 'Invalid / non-EMVCo',
    },
    {
      id: 'reusable',
      label: 'Open amount',
      passed: parsed.isMalaysiaDuitNow && !parsed.hasFixedAmount,
      detail: parsed.hasFixedAmount
        ? `Locked at RM ${parsed.fixedAmountRm}`
        : parsed.isMalaysiaDuitNow
          ? 'Ready for fare splits'
          : 'Not verified',
    },
  ];

  if (!parsed.valid) {
    return {
      ok: false,
      previewUrl,
      recipientName: parsed.recipientName,
      schemeLabel: parsed.schemeLabel,
      reason:
        parsed.reason ||
        'This is not a valid Malaysian DuitNow or Touch ’n Go payment QR.',
      summary: parsed.hasFixedAmount ? 'Fixed-amount QR rejected' : 'Not a valid DuitNow QR',
      checks,
    };
  }

  // Smart-crop tightly around the QR and re-verify that the final compressed image still scans cleanly
  const cropped = renderSmartCroppedQr(img, decoded, decodeScale, 720);
  const croppedData = cropped.ctx.getImageData(0, 0, cropped.canvas.width, cropped.canvas.height);
  const stillScannable = decodeQrFromRgba(
    croppedData.data,
    cropped.canvas.width,
    cropped.canvas.height
  );

  let finalDataUrl = cropped.dataUrl;
  if (!stillScannable) {
    // Fallback to full resized image (preserving full resolution) if tight crop ever lost contrast
    const fallback = drawToCanvas(img, 760);
    finalDataUrl = fallback.canvas.toDataURL('image/jpeg', 0.92);
  }

  const shortName = parsed.recipientName
    ? parsed.recipientName.length > 26
      ? `${parsed.recipientName.slice(0, 26).trim()}…`
      : parsed.recipientName
    : null;

  return {
    ok: true,
    dataUrl: finalDataUrl,
    previewUrl: finalDataUrl,
    recipientName: parsed.recipientName,
    schemeLabel: parsed.schemeLabel,
    summary: shortName
      ? `DuitNow QR verified · ${shortName}`
      : `${parsed.schemeLabel || 'DuitNow QR'} verified & ready`,
    checks,
  };
}
