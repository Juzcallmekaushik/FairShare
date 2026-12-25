import type { IncomingMessage, ServerResponse } from 'node:http';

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

const MAX_BYTES = 2 * 1024 * 1024; // 2 MB cap per compressed screenshot/QR
const ALLOWED_MIME_TO_EXT: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
};

function sendJson(res: ServerResponse, status: number, payload: unknown) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(payload));
}

async function readJsonBody(req: IncomingMessage & { body?: unknown }): Promise<MediaRequestBody> {
  if (req.body && typeof req.body === 'object') {
    return req.body as MediaRequestBody;
  }
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
  }
  const raw = Buffer.concat(chunks).toString('utf8');
  return raw ? (JSON.parse(raw) as MediaRequestBody) : {};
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

async function verifySupabaseUser(authHeader?: string): Promise<{ id: string } | null> {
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
    const data = (await res.json()) as { id?: string };
    return data.id ? { id: data.id } : null;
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
  if (req.method !== 'POST') {
    return sendJson(res, 405, { error: 'Method not allowed' });
  }

  const config = getContentfulConfig();
  if (!config) {
    return sendJson(res, 503, {
      configured: false,
      error: 'Contentful environment variables are not configured.',
    });
  }

  const authUser = await verifySupabaseUser(req.headers.authorization);
  if (!authUser) {
    return sendJson(res, 401, { error: 'Unauthorized' });
  }

  let body: MediaRequestBody;
  try {
    body = await readJsonBody(req);
  } catch {
    return sendJson(res, 400, { error: 'Invalid JSON body' });
  }

  // 1) Upload a temporary ride screenshot / receipt or permanent host DuitNow QR to Contentful
  if (body.action === 'upload') {
    const kind = body.kind;
    const dataUrl = body.dataUrl ?? '';
    if (!kind || !['fare', 'receipt', 'qr'].includes(kind)) {
      return sendJson(res, 400, { error: 'Invalid media kind' });
    }

    const match = dataUrl.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,([A-Za-z0-9+/=\s]+)$/);
    if (!match) {
      return sendJson(res, 400, { error: 'Invalid image data URL' });
    }

    const mime = match[1].toLowerCase();
    const ext = ALLOWED_MIME_TO_EXT[mime];
    if (!ext) {
      return sendJson(res, 400, { error: 'Unsupported image format' });
    }

    const buffer = Buffer.from(match[2], 'base64');
    if (buffer.byteLength === 0 || buffer.byteLength > MAX_BYTES) {
      return sendJson(res, 400, { error: 'Image exceeds 2 MB limit' });
    }

    const user12 = userPrefix12(authUser.id);
    const safeLobbyId = sanitizeSegment(body.lobbyId || 'pending');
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

      return sendJson(res, 200, {
        ok: true,
        url: uploaded.url,
        assetId: uploaded.assetId,
        fileName: uploaded.fileName,
      });
    } catch (error) {
      return sendJson(res, 502, {
        error: error instanceof Error ? error.message : 'Contentful upload failed',
      });
    }
  }

  // 2) Auto-delete all temporary screenshots & receipts for a completed/cancelled ride
  if (body.action === 'cleanup-lobby') {
    const safeLobbyId = sanitizeSegment(body.lobbyId || '');
    if (!safeLobbyId || safeLobbyId === 'pending') {
      return sendJson(res, 400, { error: 'Missing lobbyId' });
    }

    try {
      const deleted = await deleteAssetsByTitlePrefix(config, `fairshare_lobby_${safeLobbyId}_`);
      return sendJson(res, 200, { ok: true, deleted });
    } catch (error) {
      return sendJson(res, 502, {
        error: error instanceof Error ? error.message : 'Contentful cleanup failed',
      });
    }
  }

  return sendJson(res, 400, { error: 'Unsupported action' });
}
