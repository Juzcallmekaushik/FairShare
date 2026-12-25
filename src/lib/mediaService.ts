import { isSupabaseConfigured, supabase } from './supabase';

export type FairShareMediaKind = 'fare' | 'receipt' | 'qr';

export interface ContentfulConfig {
  spaceId: string;
  deliveryToken: string;
  managementToken: string;
  environment: string;
  locale: string;
}

export interface ContentfulAssetMetadata {
  id: string;
  title?: string;
  description?: string;
  url: string;
  fileName: string;
  contentType: string;
  size?: number;
  width?: number;
  height?: number;
  createdAt?: string;
  updatedAt?: string;
  spaceId: string;
}

interface ContentfulCmaAssetItem {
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

const ALLOWED_MIME_TO_EXT: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
};

// Cache whether /api/media is available in this environment
// so local Vite dev doesn't repeatedly wait on 404/503 responses.
let serverProxyUnavailable = false;

export function getContentfulConfig(): ContentfulConfig {
  return {
    spaceId: (import.meta.env.VITE_CONTENTFUL_SPACE_ID || '').trim(),
    deliveryToken: (import.meta.env.VITE_CONTENTFUL_DELIVERY_TOKEN || '').trim(),
    managementToken: (import.meta.env.VITE_CONTENTFUL_MANAGEMENT_TOKEN || '').trim(),
    environment: (import.meta.env.VITE_CONTENTFUL_ENVIRONMENT || 'master').trim() || 'master',
    locale: (import.meta.env.VITE_CONTENTFUL_LOCALE || 'en-US').trim() || 'en-US',
  };
}

export function isContentfulConfigured(): boolean {
  const config = getContentfulConfig();
  return Boolean(config.spaceId && (config.managementToken || config.deliveryToken));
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
    date.getFullYear(),
    pad(date.getMonth() + 1),
    pad(date.getDate()),
    pad(date.getHours()),
    pad(date.getMinutes()),
    pad(date.getSeconds()),
  ].join('');
}

export function formatFairShareFilename(
  kind: FairShareMediaKind,
  options: { userId?: string; lobbyId?: string; ext?: string; date?: Date } = {}
): string {
  const ext = options.ext || 'jpg';
  const user12 = userPrefix12(options.userId || 'USER00000000');
  const safeLobbyId = sanitizeSegment(options.lobbyId || 'pending');
  const ts = formatSimplifiedDatetime(options.date);

  if (kind === 'qr') {
    return `fairshare_qr_${user12}_${ts}.${ext}`;
  }
  if (kind === 'fare') {
    return `fairshare_lobby_${safeLobbyId}_fare_${ts}.${ext}`;
  }
  return `fairshare_lobby_${safeLobbyId}_receipt_${user12}_${ts}.${ext}`;
}

function dataUrlToBlob(dataUrl: string): { blob: Blob; mime: string; ext: string } | null {
  const match = dataUrl.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,([A-Za-z0-9+/=\s]+)$/);
  if (!match) return null;
  const mime = match[1].toLowerCase();
  const ext = ALLOWED_MIME_TO_EXT[mime];
  if (!ext) return null;

  const binary = atob(match[2].replace(/\s/g, ''));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return { blob: new Blob([bytes], { type: mime }), mime, ext };
}

async function getSupabaseSessionInfo(): Promise<{ token: string | null; userId: string | null }> {
  if (!isSupabaseConfigured || !supabase) return { token: null, userId: null };
  const { data } = await supabase.auth.getSession();
  return {
    token: data.session?.access_token ?? null,
    userId: data.session?.user?.id ?? null,
  };
}

async function deleteClientAssetsByPrefix(
  config: ContentfulConfig,
  prefix: string,
  excludeAssetId?: string
): Promise<void> {
  if (!config.spaceId || !config.managementToken) return;
  const baseUrl = `https://api.contentful.com/spaces/${config.spaceId}/environments/${config.environment}/assets`;

  try {
    const listRes = await fetch(`${baseUrl}?query=${encodeURIComponent(prefix)}&limit=50`, {
      headers: {
        Authorization: `Bearer ${config.managementToken}`,
      },
    });
    if (!listRes.ok) return;

    const listData = (await listRes.json()) as { items?: ContentfulCmaAssetItem[] };
    const matches = (listData.items ?? []).filter((item) => {
      const id = item.sys?.id;
      if (!id || (excludeAssetId && id === excludeAssetId)) return false;
      const title = item.fields?.title?.[config.locale] ?? '';
      const fileName = item.fields?.file?.[config.locale]?.fileName ?? '';
      return title.startsWith(prefix) || fileName.startsWith(prefix);
    });

    for (const item of matches) {
      const assetId = item.sys?.id;
      if (!assetId) continue;
      try {
        if (item.sys?.publishedVersion) {
          await fetch(`${baseUrl}/${assetId}/published`, {
            method: 'DELETE',
            headers: {
              Authorization: `Bearer ${config.managementToken}`,
            },
          });
        }
        await fetch(`${baseUrl}/${assetId}`, {
          method: 'DELETE',
          headers: {
            Authorization: `Bearer ${config.managementToken}`,
          },
        });
      } catch {
        // Best-effort cleanup per asset
      }
    }
  } catch {
    // Best-effort cleanup
  }
}

async function uploadDirectToContentful(
  dataUrl: string,
  options: { kind: FairShareMediaKind; lobbyId?: string; userId?: string | null }
): Promise<string> {
  const config = getContentfulConfig();
  if (!config.spaceId || !config.managementToken) {
    return dataUrl;
  }

  const parsed = dataUrlToBlob(dataUrl);
  if (!parsed) return dataUrl;

  const { spaceId, managementToken, environment, locale } = config;
  const fileName = formatFairShareFilename(options.kind, {
    userId: options.userId ?? undefined,
    lobbyId: options.lobbyId,
    ext: parsed.ext,
  });

  const descriptionMap: Record<FairShareMediaKind, string> = {
    qr: `FairShare host payment QR (${fileName})`,
    fare: `FairShare ride fare screenshot (${fileName})`,
    receipt: `FairShare payment receipt (${fileName})`,
  };

  try {
    // 1. Upload binary file to Contentful Upload Service
    const uploadRes = await fetch(`https://upload.contentful.com/spaces/${spaceId}/uploads`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${managementToken}`,
        'Content-Type': 'application/octet-stream',
      },
      body: parsed.blob,
    });

    if (!uploadRes.ok) {
      const errText = await uploadRes.text();
      throw new Error(`Contentful upload binary failed (${uploadRes.status}): ${errText}`);
    }

    const uploadData = (await uploadRes.json()) as { sys?: { id?: string } };
    const uploadSysId = uploadData.sys?.id;
    if (!uploadSysId) throw new Error('No upload ID returned by Contentful');

    // 2. Create Asset referencing the uploaded binary
    const assetsBaseUrl = `https://api.contentful.com/spaces/${spaceId}/environments/${environment}/assets`;
    const assetPayload = {
      fields: {
        title: { [locale]: fileName },
        description: { [locale]: descriptionMap[options.kind] },
        file: {
          [locale]: {
            fileName,
            contentType: parsed.mime,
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

    const assetData = (await assetRes.json()) as ContentfulCmaAssetItem;
    const assetId = assetData.sys?.id;
    if (!assetId) throw new Error('No asset ID returned by Contentful');
    let version = assetData.sys?.version ?? 1;

    // 3. Trigger asset processing
    await fetch(`${assetsBaseUrl}/${assetId}/files/${encodeURIComponent(locale)}/process`, {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${managementToken}`,
        'X-Contentful-Version': String(version),
      },
    });

    // 4. Poll for processing to complete and publish for public CDN delivery
    let resolvedCdnUrl = '';
    for (let attempt = 0; attempt < 8; attempt++) {
      await new Promise((r) => setTimeout(r, 600));
      try {
        const checkRes = await fetch(`${assetsBaseUrl}/${assetId}`, {
          headers: {
            Authorization: `Bearer ${managementToken}`,
          },
        });
        if (!checkRes.ok) continue;

        const checkData = (await checkRes.json()) as ContentfulCmaAssetItem;
        version = checkData.sys?.version ?? version;
        const rawUrl = checkData.fields?.file?.[locale]?.url;
        if (rawUrl) {
          resolvedCdnUrl = rawUrl.startsWith('//') ? `https:${rawUrl}` : rawUrl;
          try {
            await fetch(`${assetsBaseUrl}/${assetId}/published`, {
              method: 'PUT',
              headers: {
                Authorization: `Bearer ${managementToken}`,
                'X-Contentful-Version': String(version),
              },
            });
          } catch (pubErr) {
            console.warn('Contentful publish asset warning:', pubErr);
          }
          break;
        }
      } catch (pollErr) {
        console.warn('Contentful polling asset status warning:', pollErr);
      }
    }

    if (!resolvedCdnUrl) {
      return dataUrl;
    }

    // Best-effort cleanup of previous QR assets for this user
    if (options.kind === 'qr' && options.userId) {
      void deleteClientAssetsByPrefix(
        config,
        `fairshare_qr_${userPrefix12(options.userId)}_`,
        assetId
      );
    }

    return resolvedCdnUrl;
  } catch (error) {
    console.warn('Contentful upload error, falling back to compressed data URL:', error);
    return dataUrl;
  }
}

/**
 * Uploads a compressed fare screenshot, payment receipt, or DuitNow QR to Contentful Assets.
 *
 * 1. Prefers the `/api/media` Vercel serverless proxy so `CONTENTFUL_MANAGEMENT_TOKEN` stays server-side.
 * 2. Falls back to direct client-side Contentful CMA upload when running in local Vite dev with
 *    `VITE_CONTENTFUL_SPACE_ID` + `VITE_CONTENTFUL_MANAGEMENT_TOKEN` in `.env`.
 * 3. Gracefully returns the original compressed dataUrl if Contentful isn't configured or fails.
 */
export async function uploadFairShareMedia(
  dataUrl: string,
  options: { kind: FairShareMediaKind; lobbyId?: string }
): Promise<string> {
  if (!dataUrl || !dataUrl.startsWith('data:image/')) {
    return dataUrl;
  }

  const { token, userId } = await getSupabaseSessionInfo();

  // 1. Try server-side Vercel proxy first (keeps Contentful management token off the browser)
  if (!serverProxyUnavailable && token) {
    try {
      const res = await fetch('/api/media', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          action: 'upload',
          kind: options.kind,
          lobbyId: options.lobbyId,
          dataUrl,
        }),
      });

      if (res.status === 404 || res.status === 503) {
        serverProxyUnavailable = true;
      } else if (res.ok) {
        const json = (await res.json()) as { url?: string };
        if (json.url) return json.url;
      }
    } catch {
      // Network error reaching /api/media -> try direct client upload if configured
    }
  }

  // 2. Direct client-side Contentful CMA upload (if VITE_CONTENTFUL_* credentials are configured)
  return uploadDirectToContentful(dataUrl, { ...options, userId });
}

/**
 * Deletes all temporary fare screenshots & payment receipts for a ride from Contentful
 * once the ride is completed or cancelled.
 */
export async function cleanupLobbyMedia(lobbyId: string): Promise<void> {
  if (!lobbyId) return;
  const { token } = await getSupabaseSessionInfo();

  if (!serverProxyUnavailable && token) {
    try {
      const res = await fetch('/api/media', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          action: 'cleanup-lobby',
          lobbyId,
        }),
      });
      if (res.ok) return;
      if (res.status === 404 || res.status === 503) {
        serverProxyUnavailable = true;
      }
    } catch {
      // Fall through to optional client-side cleanup
    }
  }

  const config = getContentfulConfig();
  if (config.spaceId && config.managementToken) {
    const safeLobbyId = sanitizeSegment(lobbyId);
    if (safeLobbyId && safeLobbyId !== 'pending') {
      await deleteClientAssetsByPrefix(config, `fairshare_lobby_${safeLobbyId}_`);
    }
  }
}

/**
 * Fetches an asset's metadata directly from Contentful Delivery API (CDA).
 */
export async function fetchContentfulAsset(
  assetId: string
): Promise<ContentfulAssetMetadata | null> {
  const config = getContentfulConfig();
  if (!config.spaceId || !config.deliveryToken) return null;

  try {
    const res = await fetch(
      `https://cdn.contentful.com/spaces/${config.spaceId}/environments/${config.environment}/assets/${assetId}?access_token=${config.deliveryToken}`
    );
    if (!res.ok) return null;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const data = (await res.json()) as any;
    const rawUrl: string | undefined = data.fields?.file?.url;
    if (!rawUrl) return null;

    const url = rawUrl.startsWith('//') ? `https:${rawUrl}` : rawUrl;
    return {
      id: data.sys?.id || assetId,
      title: data.fields?.title,
      description: data.fields?.description,
      url,
      fileName: data.fields?.file?.fileName || 'media.jpg',
      contentType: data.fields?.file?.contentType || 'image/jpeg',
      size: data.fields?.file?.details?.size,
      width: data.fields?.file?.details?.image?.width,
      height: data.fields?.file?.details?.image?.height,
      createdAt: data.sys?.createdAt,
      updatedAt: data.sys?.updatedAt,
      spaceId: config.spaceId,
    };
  } catch (err) {
    console.warn('Error fetching asset from Contentful CDA:', err);
    return null;
  }
}
