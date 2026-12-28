import type { IncomingMessage, ServerResponse } from 'node:http';
import dns from 'node:dns';
import { MongoClient } from 'mongodb';
import {
  applyApiSecurityHeaders,
  assertSameOriginRequest,
  checkRateLimit,
  getClientIp,
  isVerifiedApuEmail,
  matchesImageMagicBytes,
  readSafeJsonBody,
  sendSecureJson,
} from './_security.js';

interface MediaRequestBody {
  action?: 'upload' | 'cleanup-lobby';
  kind?: 'fare' | 'receipt' | 'qr';
  lobbyId?: string;
  dataUrl?: string;
}

interface ContentfulServerConfig {
  spaceId: string;
  managementToken: string;
  environment: string;
  locale: string;
}

interface ContentfulAssetItem {
  sys?: {
    id?: string;
    version?: number;
    publishedVersion?: number;
  };
  fields?: {
    title?: Record<string, string>;
    file?: Record<string, { url?: string; fileName?: string }>;
  };
}

interface VerifiedMediaUser {
  id: string;
  email: string;
  photoVerified: boolean;
}

const MAX_BYTES = 2 * 1024 * 1024; // 2 MB cap per compressed screenshot/QR
const MAX_JSON_BODY_BYTES = 3 * 1024 * 1024; // 3 MB cap accounting for base64 overhead
const ALLOWED_MIME_TO_EXT: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
};

const globalMediaMongo = globalThis as unknown as {
  __fairshareMongoClientPromise?: Promise<MongoClient>;
};

async function getMongoLobbyStatus(
  lobbyId: string
): Promise<{ exists: boolean; hostId?: string; status?: string } | null> {
  const uri = process.env.MONGODB_URI?.trim();
  if (!uri) return null;
  const dbName = process.env.MONGODB_DB?.trim() || 'fairshare';

  try {
    if (!globalMediaMongo.__fairshareMongoClientPromise) {
      const connect = async (): Promise<MongoClient> => {
        const opts = {
          maxPoolSize: 5,
          serverSelectionTimeoutMS: 6000,
          connectTimeoutMS: 6000,
          autoSelectFamily: false,
        };
        try {
          const c = new MongoClient(uri, opts);
          await c.connect();
          return c;
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          if (msg.includes('querySrv') || msg.includes('ECONNREFUSED') || msg.includes('ENOTFOUND')) {
            dns.setServers(['1.1.1.1', '8.8.8.8']);
            const retry = new MongoClient(uri, opts);
            await retry.connect();
            return retry;
          }
          throw err;
        }
      };
      globalMediaMongo.__fairshareMongoClientPromise = connect();
    }

    const client = await globalMediaMongo.__fairshareMongoClientPromise;
    const doc = await client
      .db(dbName)
      .collection<{ _id: string; hostId?: string; status?: string }>('ride_lobbies')
      .findOne({ _id: lobbyId }, { projection: { hostId: 1, status: 1 } });

    if (!doc) return { exists: false };
    return { exists: true, hostId: doc.hostId, status: doc.status };
  } catch {
    return null;
  }
}

function getContentfulConfig(): ContentfulServerConfig | null {
  const spaceId = (process.env.CONTENTFUL_SPACE_ID || process.env.VITE_CONTENTFUL_SPACE_ID)?.trim();
  const managementToken = (
    process.env.CONTENTFUL_MANAGEMENT_TOKEN || process.env.VITE_CONTENTFUL_MANAGEMENT_TOKEN
  )?.trim();
  const environment =
    (process.env.CONTENTFUL_ENVIRONMENT || process.env.VITE_CONTENTFUL_ENVIRONMENT)?.trim() ||
    'master';
  const locale =
    (process.env.CONTENTFUL_LOCALE || process.env.VITE_CONTENTFUL_LOCALE)?.trim() || 'en-US';

  if (!spaceId || !managementToken) {
    return null;
  }

  return { spaceId, managementToken, environment, locale };
}

async function verifySupabaseUser(authHeader?: string): Promise<VerifiedMediaUser | null> {
  const token = authHeader?.replace(/^Bearer\s+/i, '').trim();
  const supabaseUrl = (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL)?.trim();
  const supabaseKey = (
    process.env.SUPABASE_PUBLISHABLE_KEY ||
    process.env.VITE_SUPABASE_PUBLISHABLE_KEY ||
    process.env.VITE_SUPABASE_ANON_KEY
  )?.trim();

  if (!token || !supabaseUrl || !supabaseKey) return null;

  try {
    const res = await fetch(`${supabaseUrl}/auth/v1/user`, {
      headers: {
        Authorization: `Bearer ${token}`,
        apikey: supabaseKey,
      },
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { id?: string; email?: string };
    const authEmail = (data.email || '').trim().toLowerCase();
    if (!data.id || !/^[^@\s]+@(mail\.)?apu\.edu\.my$/i.test(authEmail) || !isVerifiedApuEmail(authEmail)) {
      return null;
    }

    const profileRes = await fetch(
      `${supabaseUrl}/rest/v1/profiles?id=eq.${encodeURIComponent(data.id)}&select=email,photo_verified`,
      {
        headers: {
          Authorization: `Bearer ${token}`,
          apikey: supabaseKey,
        },
      }
    );
    if (!profileRes.ok) return null;

    const rows = (await profileRes.json()) as Array<{ email?: string; photo_verified?: boolean }>;
    const row = rows?.[0];
    if (!row) return null;

    const profileEmail = String(row.email ?? '').trim().toLowerCase();
    if (!/^[^@\s]+@(mail\.)?apu\.edu\.my$/i.test(profileEmail) || !isVerifiedApuEmail(profileEmail)) {
      return null;
    }

    return {
      id: data.id,
      email: profileEmail,
      photoVerified: Boolean(row.photo_verified),
    };
  } catch {
    return null;
  }
}

function sanitizeSegment(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);
}

function userPrefix12(userId: string): string {
  const clean = (userId || 'USER00000000').replace(/[^a-zA-Z0-9]/g, '');
  return clean.slice(0, 12).padEnd(12, '0');
}

function formatSimplifiedDatetime(date: Date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return [
    date.getUTCFullYear(),
    pad(date.getUTCMonth() + 1),
    pad(date.getUTCDate()),
    pad(date.getUTCHours()),
    pad(date.getUTCMinutes()),
    pad(date.getUTCSeconds()),
  ].join('');
}

async function deleteAssetsByTitlePrefix(
  config: ContentfulServerConfig,
  prefix: string,
  excludeAssetId?: string
): Promise<number> {
  const baseUrl = `https://api.contentful.com/spaces/${config.spaceId}/environments/${config.environment}/assets`;
  const listRes = await fetch(`${baseUrl}?query=${encodeURIComponent(prefix)}&limit=50`, {
    headers: {
      Authorization: `Bearer ${config.managementToken}`,
    },
  });

  if (!listRes.ok) return 0;
  const listData = (await listRes.json()) as { items?: ContentfulAssetItem[] };
  const matches = (listData.items ?? []).filter((item) => {
    const id = item.sys?.id;
    if (!id || (excludeAssetId && id === excludeAssetId)) return false;
    const title = item.fields?.title?.[config.locale] ?? '';
    const fileName = item.fields?.file?.[config.locale]?.fileName ?? '';
    return title.startsWith(prefix) || fileName.startsWith(prefix);
  });

  let deleted = 0;
  for (const item of matches) {
    const assetId = item.sys?.id;
    if (!assetId) continue;
    try {
      // Contentful requires unpublishing before deleting a published asset
      if (item.sys?.publishedVersion) {
        await fetch(`${baseUrl}/${assetId}/published`, {
          method: 'DELETE',
          headers: {
            Authorization: `Bearer ${config.managementToken}`,
          },
        });
      }
      const delRes = await fetch(`${baseUrl}/${assetId}`, {
        method: 'DELETE',
        headers: {
          Authorization: `Bearer ${config.managementToken}`,
        },
      });
      if (delRes.ok) deleted += 1;
    } catch {
      // Best-effort cleanup per asset
    }
  }

  return deleted;
}

async function uploadBufferToContentful(
  config: ContentfulServerConfig,
  buffer: Buffer,
  fileName: string,
  contentType: string,
  description: string
): Promise<{ url: string; assetId: string; fileName: string }> {
  const { spaceId, managementToken, environment, locale } = config;

  // 1. Upload binary payload to Contentful Upload Service
  const uploadRes = await fetch(`https://upload.contentful.com/spaces/${spaceId}/uploads`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${managementToken}`,
      'Content-Type': 'application/octet-stream',
    },
    body: new Uint8Array(buffer),
  });

  if (!uploadRes.ok) {
    const errText = await uploadRes.text();
    throw new Error(`Contentful upload binary failed (${uploadRes.status}): ${errText}`);
  }

  const uploadData = (await uploadRes.json()) as { sys?: { id?: string } };
  const uploadSysId = uploadData.sys?.id;
  if (!uploadSysId) {
    throw new Error('No upload ID returned by Contentful');
  }

  // 2. Create Asset referencing the uploaded binary
  const assetPayload = {
    fields: {
      title: { [locale]: fileName },
      description: { [locale]: description },
      file: {
        [locale]: {
          fileName,
          contentType,
          uploadFrom: {
            sys: {
              type: 'Link',
              linkType: 'Upload',
              id: uploadSysId,
            },
          },
        },
      },
    },
  };

  const assetsBaseUrl = `https://api.contentful.com/spaces/${spaceId}/environments/${environment}/assets`;
  const assetRes = await fetch(assetsBaseUrl, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${managementToken}`,
      'Content-Type': 'application/vnd.contentful.management.v1+json',
    },
    body: JSON.stringify(assetPayload),
  });

  if (!assetRes.ok) {
    const errText = await assetRes.text();
    throw new Error(`Contentful asset creation failed (${assetRes.status}): ${errText}`);
  }

  const assetData = (await assetRes.json()) as ContentfulAssetItem;
  const assetId = assetData.sys?.id;
  if (!assetId) {
    throw new Error('No asset ID returned by Contentful');
  }
  let version = assetData.sys?.version ?? 1;

  // 3. Trigger Contentful asset processing
  await fetch(`${assetsBaseUrl}/${assetId}/files/${encodeURIComponent(locale)}/process`, {
    method: 'PUT',
    headers: {
      Authorization: `Bearer ${managementToken}`,
      'X-Contentful-Version': String(version),
    },
  });

  // 4. Poll for processing completion, then publish for public CDN delivery
  let resolvedCdnUrl = '';
  for (let attempt = 0; attempt < 8; attempt++) {
    await new Promise((r) => setTimeout(r, 600));
    const checkRes = await fetch(`${assetsBaseUrl}/${assetId}`, {
      headers: {
        Authorization: `Bearer ${managementToken}`,
      },
    });
    if (!checkRes.ok) continue;

    const checkData = (await checkRes.json()) as ContentfulAssetItem;
    version = checkData.sys?.version ?? version;
    const rawUrl = checkData.fields?.file?.[locale]?.url;
    if (rawUrl) {
      resolvedCdnUrl = rawUrl.startsWith('//') ? `https:${rawUrl}` : rawUrl;
      await fetch(`${assetsBaseUrl}/${assetId}/published`, {
        method: 'PUT',
        headers: {
          Authorization: `Bearer ${managementToken}`,
          'X-Contentful-Version': String(version),
        },
      });
      break;
    }
  }

  if (!resolvedCdnUrl) {
    throw new Error('Contentful asset processing timed out before CDN URL became available');
  }

  return { url: resolvedCdnUrl, assetId, fileName };
}

export default async function handler(
  req: IncomingMessage & { body?: unknown },
  res: ServerResponse
) {
  applyApiSecurityHeaders(res);

  if (req.method !== 'POST') {
    return sendSecureJson(res, 405, { error: 'Method not allowed' });
  }

  // Same-origin / Fetch Metadata CSRF protection
  const originCheck = assertSameOriginRequest(req);
  if (!originCheck.ok) {
    return sendSecureJson(res, 403, { error: originCheck.reason || 'Origin blocked.' });
  }

  // IP-level rate limit before any upstream auth/storage calls
  const clientIp = getClientIp(req);
  const ipLimit = checkRateLimit(`media:ip:${clientIp}`, 30, 5 * 60_000);
  if (!ipLimit.allowed) {
    res.setHeader('Retry-After', String(ipLimit.retryAfterSec ?? 60));
    return sendSecureJson(res, 429, { error: 'Too many media requests. Please wait a moment.' });
  }

  const config = getContentfulConfig();
  if (!config) {
    return sendSecureJson(res, 503, {
      configured: false,
      error: 'Media storage is not configured.',
    });
  }

  const authUser = await verifySupabaseUser(req.headers.authorization);
  if (!authUser) {
    return sendSecureJson(res, 401, { error: 'Unauthorized — verified APU account required.' });
  }

  const parsed = await readSafeJsonBody<MediaRequestBody>(req, MAX_JSON_BODY_BYTES);
  if (!parsed.ok || !parsed.data) {
    return sendSecureJson(res, parsed.status ?? 400, { error: parsed.error || 'Invalid request.' });
  }
  const body = parsed.data;
  if (
    !body ||
    typeof body !== 'object' ||
    typeof body.action !== 'string' ||
    (body.lobbyId !== undefined && typeof body.lobbyId !== 'string')
  ) {
    return sendSecureJson(res, 400, { error: 'Invalid request payload.' });
  }

  // 1) Upload a temporary ride screenshot / receipt or permanent host DuitNow QR to Contentful
  if (body.action === 'upload') {
    const uploadLimit = checkRateLimit(`media:upload:${authUser.id}`, 12, 5 * 60_000);
    if (!uploadLimit.allowed) {
      res.setHeader('Retry-After', String(uploadLimit.retryAfterSec ?? 60));
      return sendSecureJson(res, 429, { error: 'Upload limit reached. Try again in a few minutes.' });
    }

    const kind = body.kind;
    const dataUrl = typeof body.dataUrl === 'string' ? body.dataUrl : '';
    if (!kind || !['fare', 'receipt', 'qr'].includes(kind)) {
      return sendSecureJson(res, 400, { error: 'Invalid media kind' });
    }

    // Require completed one-time live verification for ride fare & receipt uploads
    if ((kind === 'fare' || kind === 'receipt') && !authUser.photoVerified) {
      return sendSecureJson(res, 403, {
        error: 'Complete one-time live verification before uploading ride media.',
      });
    }

    const match = dataUrl.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,([A-Za-z0-9+/=\s]+)$/);
    if (!match) {
      return sendSecureJson(res, 400, { error: 'Invalid image data URL' });
    }

    const mime = match[1].toLowerCase();
    const ext = ALLOWED_MIME_TO_EXT[mime];
    if (!ext) {
      return sendSecureJson(res, 400, { error: 'Unsupported image format (JPEG, PNG, or WebP only)' });
    }

    const buffer = Buffer.from(match[2], 'base64');
    if (buffer.byteLength === 0 || buffer.byteLength > MAX_BYTES) {
      return sendSecureJson(res, 400, { error: 'Image exceeds 2 MB limit' });
    }

    // Verify real binary image header (magic bytes) to block disguised HTML/SVG/scripts
    if (!matchesImageMagicBytes(buffer, mime)) {
      return sendSecureJson(res, 400, { error: 'Invalid or corrupted image file header.' });
    }

    const user12 = userPrefix12(authUser.id);
    const safeLobbyId = sanitizeSegment(body.lobbyId || 'pending') || 'pending';
    const ts = formatSimplifiedDatetime();

    let fileName: string;
    let description: string;
    if (kind === 'qr') {
      fileName = `fairshare_qr_${user12}_${ts}.${ext}`;
      description = `FairShare host payment QR (${fileName})`;
    } else if (kind === 'fare') {
      fileName = `fairshare_lobby_${safeLobbyId}_fare_${ts}.${ext}`;
      description = `FairShare ride fare screenshot (${fileName})`;
    } else {
      fileName = `fairshare_lobby_${safeLobbyId}_receipt_${user12}_${ts}.${ext}`;
      description = `FairShare payment receipt (${fileName})`;
    }

    try {
      const uploaded = await uploadBufferToContentful(config, buffer, fileName, mime, description);

      // Best-effort cleanup of older QR assets for this user so only the latest QR remains
      if (kind === 'qr') {
        await deleteAssetsByTitlePrefix(config, `fairshare_qr_${user12}_`, uploaded.assetId).catch(
          () => {}
        );
      }

      return sendSecureJson(res, 200, {
        ok: true,
        url: uploaded.url,
        assetId: uploaded.assetId,
        fileName: uploaded.fileName,
      });
    } catch (error) {
      console.error('[FairShare] Contentful upload error:', error);
      return sendSecureJson(res, 502, {
        error: 'Failed to upload image. Please try again.',
      });
    }
  }

  // 2) Auto-delete all temporary screenshots & receipts for a completed/cancelled ride
  if (body.action === 'cleanup-lobby') {
    const cleanupLimit = checkRateLimit(`media:cleanup:${authUser.id}`, 15, 60_000);
    if (!cleanupLimit.allowed) {
      res.setHeader('Retry-After', String(cleanupLimit.retryAfterSec ?? 60));
      return sendSecureJson(res, 429, { error: 'Too many cleanup requests.' });
    }

    const safeLobbyId = sanitizeSegment(body.lobbyId || '');
    if (!safeLobbyId || safeLobbyId === 'pending') {
      return sendSecureJson(res, 400, { error: 'Missing lobbyId' });
    }

    // Prevent arbitrary users from deleting screenshots of another student's active lobby
    const lobbyInfo = await getMongoLobbyStatus(safeLobbyId);
    if (lobbyInfo === null) {
      return sendSecureJson(res, 403, { error: 'Unable to verify lobby ownership for cleanup.' });
    }
    if (
      lobbyInfo.exists &&
      lobbyInfo.status !== 'completed' &&
      lobbyInfo.status !== 'cancelled' &&
      lobbyInfo.hostId !== authUser.id
    ) {
      return sendSecureJson(res, 403, {
        error: 'Only the ride host can clean up assets for an active lobby.',
      });
    }

    try {
      const deleted = await deleteAssetsByTitlePrefix(config, `fairshare_lobby_${safeLobbyId}_`);
      return sendSecureJson(res, 200, { ok: true, deleted });
    } catch (error) {
      console.error('[FairShare] Contentful cleanup error:', error);
      return sendSecureJson(res, 502, {
        error: 'Failed to clean up ride media.',
      });
    }
  }

  return sendSecureJson(res, 400, { error: 'Unsupported action' });
}
