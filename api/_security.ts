import type { IncomingMessage, ServerResponse } from 'node:http';

const APU_EMAIL_REGEX = /^[a-z0-9._%+-]+@(mail\.)?apu\.edu\.my$/i;

export const VALID_STOP_IDS = new Set([
  'lrt-bj',
  'parkhill',
  'fortune-park',
  'one-south',
  'cog',
  'm-vertica',
  'the-harmony',
  'endah',
  'pavilion-bj',
  'pinnacle-sp',
  'other-nearby',
]);

// Sliding-window rate-limit store (lives across warm serverless invocations)
interface RateBucket {
  timestamps: number[];
}
const globalSecurity = globalThis as unknown as {
  __fairshareRateBuckets?: Map<string, RateBucket>;
};
function getRateBuckets(): Map<string, RateBucket> {
  if (!globalSecurity.__fairshareRateBuckets) {
    globalSecurity.__fairshareRateBuckets = new Map();
  }
  return globalSecurity.__fairshareRateBuckets;
}

/**
 * Applies defensive HTTP security headers to every API response.
 */
export function applyApiSecurityHeaders(res: ServerResponse): void {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  res.setHeader('Pragma', 'no-cache');
}

export function sendSecureJson(res: ServerResponse, status: number, payload: unknown): void {
  applyApiSecurityHeaders(res);
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(payload));
}

export function getClientIp(req: IncomingMessage): string {
  const xff = req.headers['x-forwarded-for'];
  const firstXff = Array.isArray(xff) ? xff[0] : xff;
  if (firstXff) {
    const ip = firstXff.split(',')[0]?.trim();
    if (ip) return ip;
  }
  const realIp = req.headers['x-real-ip'];
  if (typeof realIp === 'string' && realIp.trim()) {
    return realIp.trim();
  }
  return req.socket?.remoteAddress || 'unknown';
}

/**
 * Enforces same-origin / Fetch Metadata CSRF protection on mutating requests (POST/PUT/DELETE).
 * Blocks cross-site form posts or foreign-origin fetch attempts while allowing same-origin,
 * Vercel preview/production deployments, and localhost development.
 */
export function assertSameOriginRequest(req: IncomingMessage): { ok: true } | { ok: false; reason: string } {
  const method = (req.method || 'GET').toUpperCase();
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') {
    return { ok: true };
  }

  // Block explicit cross-site browser requests via Sec-Fetch-Site
  const fetchSite = String(req.headers['sec-fetch-site'] || '').toLowerCase();
  if (fetchSite === 'cross-site') {
    return { ok: false, reason: 'Cross-site requests are not allowed.' };
  }

  const originHeader = req.headers.origin;
  const hostHeader = String(req.headers['x-forwarded-host'] || req.headers.host || '').toLowerCase();
  if (typeof originHeader === 'string' && originHeader.trim()) {
    try {
      const originUrl = new URL(originHeader);
      const originHost = originUrl.host.toLowerCase();
      const isLocalOrigin =
        originUrl.hostname === 'localhost' ||
        originUrl.hostname === '127.0.0.1' ||
        /^192\.168\.\d+\.\d+$/.test(originUrl.hostname) ||
        /^10\.\d+\.\d+\.\d+$/.test(originUrl.hostname);
      const envOrigin = process.env.APP_ORIGIN?.trim();
      const allowedEnvHost = envOrigin ? new URL(envOrigin).host.toLowerCase() : '';

      if (
        originHost !== hostHeader &&
        !(allowedEnvHost && originHost === allowedEnvHost) &&
        !isLocalOrigin
      ) {
        return { ok: false, reason: 'Origin mismatch — request blocked.' };
      }
    } catch {
      return { ok: false, reason: 'Invalid Origin header.' };
    }
  }

  return { ok: true };
}

/**
 * In-memory sliding-window rate limiter keyed by scope + IP / userId.
 */
export function checkRateLimit(
  key: string,
  maxRequests: number,
  windowMs: number
): { allowed: true; remaining: number } | { allowed: false; retryAfterSec: number } {
  const buckets = getRateBuckets();
  const now = Date.now();
  const cutoff = now - windowMs;

  // Periodic lightweight cleanup to keep memory bounded
  if (buckets.size > 1500) {
    for (const [k, b] of buckets.entries()) {
      const fresh = b.timestamps.filter((t) => t > cutoff);
      if (fresh.length === 0) buckets.delete(k);
      else b.timestamps = fresh;
    }
  }

  const bucket = buckets.get(key) ?? { timestamps: [] };
  bucket.timestamps = bucket.timestamps.filter((t) => t > cutoff);

  if (bucket.timestamps.length >= maxRequests) {
    const oldest = bucket.timestamps[0] ?? now;
    const retryAfterSec = Math.max(1, Math.ceil((oldest + windowMs - now) / 1000));
    buckets.set(key, bucket);
    return { allowed: false, retryAfterSec };
  }

  bucket.timestamps.push(now);
  buckets.set(key, bucket);
  return { allowed: true, remaining: Math.max(0, maxRequests - bucket.timestamps.length) };
}

/**
 * Recursively strips prototype-pollution keys (`__proto__`, `constructor`, `prototype`)
 * and MongoDB query-operator keys (`$...`) from parsed user JSON payloads.
 */
export function sanitizePayload<T>(value: T, depth = 0): T {
  if (depth > 8 || value === null || value === undefined) return value;
  if (Array.isArray(value)) {
    return value.map((item) => sanitizePayload(item, depth + 1)) as unknown as T;
  }
  if (typeof value === 'object') {
    const clean: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (
        k === '__proto__' ||
        k === 'constructor' ||
        k === 'prototype' ||
        k.startsWith('$') ||
        k.includes('\0')
      ) {
        continue;
      }
      clean[k] = sanitizePayload(v, depth + 1);
    }
    return clean as T;
  }
  return value;
}

/**
 * Reads and parses a JSON request body with a strict byte-size cap to prevent DoS / OOM attacks.
 */
export async function readSafeJsonBody<T>(
  req: IncomingMessage & { body?: unknown },
  maxBytes: number
): Promise<{ ok: true; data: T } | { ok: false; status: number; error: string }> {
  try {
    if (req.body && typeof req.body === 'object') {
      const approxSize = Buffer.byteLength(JSON.stringify(req.body), 'utf8');
      if (approxSize > maxBytes) {
        return { ok: false, status: 413, error: 'Request payload is too large.' };
      }
      return { ok: true, data: sanitizePayload(req.body as T) };
    }

    const contentLength = Number(req.headers['content-length'] || 0);
    if (Number.isFinite(contentLength) && contentLength > maxBytes) {
      return { ok: false, status: 413, error: 'Request payload is too large.' };
    }

    const chunks: Buffer[] = [];
    let totalBytes = 0;
    for await (const chunk of req) {
      const buf = typeof chunk === 'string' ? Buffer.from(chunk) : chunk;
      totalBytes += buf.byteLength;
      if (totalBytes > maxBytes) {
        return { ok: false, status: 413, error: 'Request payload is too large.' };
      }
      chunks.push(buf);
    }

    const raw = Buffer.concat(chunks).toString('utf8').trim();
    if (!raw) return { ok: true, data: {} as T };
    const parsed = JSON.parse(raw) as T;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { ok: false, status: 400, error: 'Invalid JSON request body.' };
    }
    return { ok: true, data: sanitizePayload(parsed) };
  } catch {
    return { ok: false, status: 400, error: 'Malformed JSON body.' };
  }
}

export function isVerifiedApuEmail(email: string): boolean {
  return APU_EMAIL_REGEX.test((email || '').trim());
}

/**
 * Strips invisible control characters and enforces max string length.
 */
export function cleanBoundedText(raw: unknown, maxLen: number): string {
  if (typeof raw !== 'string') return '';
  return raw
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001F\u007F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

/**
 * Verifies real binary file headers (magic bytes) so disguised HTML/SVG/scripts
 * cannot be uploaded as JPEG/PNG/WebP images.
 */
export function matchesImageMagicBytes(buffer: Buffer, mime: string): boolean {
  if (buffer.byteLength < 12) return false;
  if (mime === 'image/jpeg' || mime === 'image/jpg') {
    return buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
  }
  if (mime === 'image/png') {
    return (
      buffer[0] === 0x89 &&
      buffer[1] === 0x50 &&
      buffer[2] === 0x4e &&
      buffer[3] === 0x47 &&
      buffer[4] === 0x0d &&
      buffer[5] === 0x0a &&
      buffer[6] === 0x1a &&
      buffer[7] === 0x0a
    );
  }
  if (mime === 'image/webp') {
    return (
      buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
      buffer.subarray(8, 12).toString('ascii') === 'WEBP'
    );
  }
  return false;
}
