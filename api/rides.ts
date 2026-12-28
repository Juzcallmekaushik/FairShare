import crypto from 'node:crypto';
import dns from 'node:dns';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { MongoClient, type Collection, type Db } from 'mongodb';
import {
  applyApiSecurityHeaders,
  assertSameOriginRequest,
  checkRateLimit,
  cleanBoundedText,
  getClientIp,
  isVerifiedApuEmail,
  readSafeJsonBody,
  sendSecureJson,
  VALID_STOP_IDS,
} from './_security.js';

type Direction = 'to_apu' | 'from_apu';
type RideProvider = 'grab' | 'bolt' | 'indrive' | 'airasia' | 'maxim';
type VehicleType = 'grab_4' | 'grab_6';
type Gender = 'female' | 'male' | 'other' | 'prefer_not';
type GenderPreference = 'any' | 'ladies_only';
type LobbyStatus = 'open' | 'ready' | 'booked' | 'on_the_way' | 'completed' | 'cancelled';
type StopPulseStatus = 'packed' | 'delayed' | 'no_bus';

interface MongoStopReport {
  _id: string;
  id?: string;
  stopId: string;
  direction: Direction;
  userId: string;
  status: StopPulseStatus;
  createdAt: string;
  expiresAt: Date;
}

interface MongoFareQuote {
  _id: string;
  id?: string;
  stopId: string;
  direction: Direction;
  rideProvider: RideProvider;
  vehicleType: VehicleType;
  fareRm: number;
  userId: string;
  reporterName: string;
  createdAt: string;
  expiresAt: Date;
}

interface MongoParticipant {
  /** Legacy field (no longer written; reconstructed as `${lobby._id}-${userId}`) */
  id?: string;
  /** Legacy field (no longer written) */
  lobbyId?: string;
  userId: string;
  fullName: string;
  tpNumber: string;
  gender?: Gender;
  photoVerified?: boolean;
  /** Legacy field (never written; phone numbers are private) */
  phoneNumber?: string;
  /** Legacy field (no longer written; loaded live from Supabase profiles) */
  paymentHandle?: string;
  isHost: boolean;
  isReady?: boolean;
  hasPaid: boolean;
  paymentReceiptUrl?: string;
  ridesCompleted?: number;
  lateCancels?: number;
  unpaidFlags?: number;
  unpaidFlagged?: boolean;
  hasSelfieBadge?: boolean;
  joinedAt: string;
}

interface MongoRideLobby {
  _id: string;
  /** Legacy alias of _id (no longer written on new docs) */
  id?: string;
  shortCode: string;
  hostId: string;
  stopId: string;
  direction: Direction;
  rideProvider: RideProvider;
  vehicleType: VehicleType;
  maxSeats: 4 | 6;
  genderPreference?: GenderPreference;
  departureLabel?: string;
  meetingPoint?: string;
  status: LobbyStatus;
  estimatedFareRm: number;
  actualFareRm?: number | null;
  tollRm?: number;
  fareScreenshotUrl?: string;
  grabPlate?: string;
  grabCarModel?: string;
  grabEtaMins?: number | null;
  createdAt: string;
  lastActivityAt?: string;
  completedAt?: string;
  participants: MongoParticipant[];
}

interface VerifiedSupabaseProfile {
  id: string;
  email: string;
  fullName: string;
  tpNumber: string;
  gender: Gender;
  photoVerified: boolean;
  paymentHandle: string;
  ridesCompleted: number;
  totalSavedRm: number;
  lateCancels: number;
  unpaidFlags: number;
  joinCooldownUntil: string | null;
}

interface RidesRequestBody {
  action?: string;
  lobbyId?: string;
  targetUserId?: string;
  field?: 'isReady' | 'hasPaid';
  value?: boolean;
  receiptUrl?: string;
  amountRm?: number;
  reason?: string;
  stopId?: string;
  direction?: Direction;
  pulseStatus?: StopPulseStatus;
  quote?: {
    stopId: string;
    direction: Direction;
    rideProvider: RideProvider;
    vehicleType: VehicleType;
    fareRm: number;
  };
  input?: {
    id?: string;
    stopId: string;
    direction: Direction;
    rideProvider: RideProvider;
    vehicleType: VehicleType;
    genderPreference: GenderPreference;
    departureLabel: string;
    meetingPoint: string;
    estimatedFareRm: number;
    fareScreenshotUrl: string;
  };
  updates?: {
    status?: LobbyStatus;
    rideProvider?: RideProvider;
    actualFareRm?: number | null;
    tollRm?: number;
    fareScreenshotUrl?: string;
    grabPlate?: string;
    grabCarModel?: string;
    grabEtaMins?: number | null;
  };
  payload?: {
    fareScreenshotUrl?: string;
    actualFareRm?: number;
    rideProvider?: RideProvider;
    grabPlate?: string;
    grabCarModel?: string;
    grabEtaMins?: number;
  };
}

const VALID_PROVIDERS = new Set<RideProvider>(['grab', 'bolt', 'indrive', 'airasia', 'maxim']);
const VALID_STATUSES = new Set<LobbyStatus>([
  'open',
  'ready',
  'booked',
  'on_the_way',
  'completed',
  'cancelled',
]);
const PROVIDER_NAMES: Record<RideProvider, string> = {
  grab: 'Grab',
  bolt: 'Bolt',
  indrive: 'inDrive',
  airasia: 'AirAsia Move',
  maxim: 'Maxim',
};

const globalMongo = globalThis as typeof globalThis & {
  __fairshareMongoPromise?: Promise<MongoClient>;
  __fairshareMongoIndexed?: boolean;
};

function sendJson(res: ServerResponse, status: number, payload: unknown) {
  sendSecureJson(res, status, payload);
}

const MAX_RIDES_BODY_BYTES = 64 * 1024; // 64 KB cap for JSON API payloads

function clampFareRm(raw: unknown): number | null {
  const num = Number(raw);
  if (!Number.isFinite(num) || num < 4 || num > 250) return null;
  return Number(num.toFixed(2));
}

function clampTollRm(raw: unknown): number {
  const num = Number(raw);
  if (!Number.isFinite(num) || num < 0) return 0;
  return Number(Math.min(50, num).toFixed(2));
}

function cleanCarPlate(raw: unknown): string {
  return cleanBoundedText(raw, 16)
    .toUpperCase()
    .replace(/[^A-Z0-9 ]/g, '')
    .trim();
}

function getMongoConfig(): { uri: string; dbName: string } | null {
  const uri = process.env.MONGODB_URI?.trim();
  if (!uri) return null;
  const dbName = process.env.MONGODB_DB?.trim() || 'fairshare';
  return { uri, dbName };
}

async function getMongoCollections(): Promise<{
  rides: Collection<MongoRideLobby>;
  stopReports: Collection<MongoStopReport>;
  fareQuotes: Collection<MongoFareQuote>;
}> {
  const cfg = getMongoConfig();
  if (!cfg) {
    throw new Error('MONGODB_NOT_CONFIGURED');
  }
  if (!globalMongo.__fairshareMongoPromise) {
    const connectWithSrvFallback = async (): Promise<MongoClient> => {
      const clientOpts = {
        maxPoolSize: 10,
        serverSelectionTimeoutMS: 8000,
        autoSelectFamily: false,
      };
      const client = new MongoClient(cfg.uri, clientOpts);
      try {
        return await client.connect();
      } catch (err) {
        const msg = err instanceof Error ? err.message : '';
        // Some local ISP/Windows DNS stubs reject SRV lookups; retry once with public resolvers
        if (msg.includes('querySrv') || msg.includes('ECONNREFUSED')) {
          try {
            dns.setServers(['1.1.1.1', '8.8.8.8']);
          } catch {
            // ignore if runtime disallows setServers
          }
          const retryClient = new MongoClient(cfg.uri, clientOpts);
          return await retryClient.connect();
        }
        throw err;
      }
    };

    globalMongo.__fairshareMongoPromise = connectWithSrvFallback().catch((err) => {
      globalMongo.__fairshareMongoPromise = undefined;
      throw err;
    });
  }
  const client = await globalMongo.__fairshareMongoPromise;
  const db: Db = client.db(cfg.dbName);
  const rides = db.collection<MongoRideLobby>('ride_lobbies');
  const stopReports = db.collection<MongoStopReport>('stop_reports');
  const fareQuotes = db.collection<MongoFareQuote>('fare_quotes');

  if (!globalMongo.__fairshareMongoIndexed) {
    globalMongo.__fairshareMongoIndexed = true;
    void Promise.all([
      rides.createIndex({ status: 1, createdAt: -1 }),
      rides.createIndex({ shortCode: 1 }),
      rides.createIndex({ 'participants.userId': 1 }),
      stopReports.createIndex({ createdAt: -1 }),
      stopReports.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
      fareQuotes.createIndex({ createdAt: -1 }),
      fareQuotes.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
    ]).catch(() => {
      globalMongo.__fairshareMongoIndexed = false;
    });
  }

  return { rides, stopReports, fareQuotes };
}

async function getRidesCollection(): Promise<Collection<MongoRideLobby>> {
  const { rides } = await getMongoCollections();
  return rides;
}

function getSupabaseEnv() {
  const url = (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL)?.trim();
  const anonKey = (
    process.env.SUPABASE_PUBLISHABLE_KEY ||
    process.env.VITE_SUPABASE_PUBLISHABLE_KEY ||
    process.env.VITE_SUPABASE_ANON_KEY
  )?.trim();
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() || '';
  return { url, anonKey, serviceKey };
}

function normalizeProvider(raw?: string): RideProvider {
  const key = (raw || 'grab').toLowerCase() as RideProvider;
  return VALID_PROVIDERS.has(key) ? key : 'grab';
}

function isPhotoVerifiedValue(val?: boolean | string | null): boolean {
  if (typeof val === 'boolean') return val;
  const trimmed = (val || '').trim().toLowerCase();
  if (!trimmed) return false;
  return (
    trimmed === 'true' ||
    trimmed === 'live-verified' ||
    trimmed.startsWith('data:image/') ||
    trimmed.startsWith('https://') ||
    trimmed.startsWith('http://')
  );
}

function generateShortCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let out = '';
  for (let i = 0; i < 6; i++) {
    out += chars[crypto.randomInt(0, chars.length)];
  }
  return out;
}

async function generateUniqueShortCode(rides: Collection<MongoRideLobby>): Promise<string> {
  for (let attempt = 0; attempt < 8; attempt++) {
    const candidate = generateShortCode();
    const exists = await rides.findOne({ shortCode: candidate }, { projection: { _id: 1 } });
    if (!exists) return candidate;
  }
  return generateShortCode();
}

async function verifySupabaseProfile(authHeader?: string): Promise<{
  token: string;
  profile: VerifiedSupabaseProfile;
} | null> {
  const token = authHeader?.replace(/^Bearer\s+/i, '').trim();
  const { url, anonKey, serviceKey } = getSupabaseEnv();
  if (!token || !url || !anonKey) return null;

  try {
    const userRes = await fetch(`${url}/auth/v1/user`, {
      headers: {
        Authorization: `Bearer ${token}`,
        apikey: anonKey,
      },
    });
    if (!userRes.ok) return null;
    const authUser = (await userRes.json()) as {
      id?: string;
      email?: string;
      user_metadata?: Record<string, unknown>;
    };
    if (!authUser.id) return null;

    const restKey = serviceKey || anonKey;
    const restAuth = serviceKey ? `Bearer ${serviceKey}` : `Bearer ${token}`;
    const profRes = await fetch(
      `${url}/rest/v1/profiles?id=eq.${encodeURIComponent(authUser.id)}&select=*`,
      {
        headers: {
          Authorization: restAuth,
          apikey: restKey,
          Accept: 'application/json',
        },
      }
    );

    if (!profRes.ok) return null;
    const rows = (await profRes.json()) as Record<string, unknown>[];
    const row = rows[0];
    if (!row) return null;

    const email = String(row.email ?? '').trim().toLowerCase();
    // Enforce APU student domain server-side on the persisted profile row
    if (!/^[^@\s]+@(mail\.)?apu\.edu\.my$/i.test(email) || !isVerifiedApuEmail(email)) {
      return null;
    }
    const tpFromEmail = email.split('@')[0]?.toUpperCase() || 'TP000000';

    return {
      token,
      profile: {
        id: authUser.id,
        email,
        fullName: String(row.full_name ?? 'APU Student'),
        tpNumber: String(row.tp_number ?? tpFromEmail),
        gender: (String(row.gender ?? 'prefer_not') as Gender) || 'prefer_not',
        photoVerified: isPhotoVerifiedValue(
          (row.photo_verified as boolean | string | undefined) ??
            (row.avatar_url as string | undefined)
        ),
        paymentHandle: String(row.payment_handle ?? ''),
        ridesCompleted: Number(row.rides_completed ?? 0),
        totalSavedRm: Number(row.total_saved_rm ?? 0),
        lateCancels: Number(row.late_cancels ?? 0),
        unpaidFlags: Number(row.unpaid_flags ?? 0),
        joinCooldownUntil: row.join_cooldown_until ? String(row.join_cooldown_until) : null,
      },
    };
  } catch {
    return null;
  }
}

async function fetchSupabaseProfilesByIds(
  userIds: string[],
  userToken: string
): Promise<Map<string, Record<string, unknown>>> {
  const result = new Map<string, Record<string, unknown>>();
  const uniqueIds = Array.from(new Set(userIds.filter(Boolean)));
  if (uniqueIds.length === 0) return result;

  const { url, anonKey, serviceKey } = getSupabaseEnv();
  if (!url || !anonKey) return result;

  try {
    const inList = uniqueIds.map((id) => `"${id.replace(/"/g, '')}"`).join(',');
    const res = await fetch(
      `${url}/rest/v1/profiles?id=in.(${encodeURIComponent(inList)})&select=*`,
      {
        headers: {
          Authorization: serviceKey ? `Bearer ${serviceKey}` : `Bearer ${userToken}`,
          apikey: serviceKey || anonKey,
          Accept: 'application/json',
        },
      }
    );
    if (!res.ok) return result;
    const rows = (await res.json()) as Record<string, unknown>[];
    for (const r of rows) {
      if (typeof r.id === 'string') {
        result.set(r.id, r);
      }
    }
  } catch {
    // Best-effort profile hydration
  }
  return result;
}

async function patchSupabaseProfileServer(
  userId: string,
  patch: Record<string, unknown>,
  actorToken?: string,
  actorUserId?: string
): Promise<boolean> {
  const { url, anonKey, serviceKey } = getSupabaseEnv();
  if (!url) return false;
  const authToken = serviceKey || (userId === actorUserId ? actorToken : undefined);
  const apiKey = serviceKey || anonKey;
  if (!authToken || !apiKey) return false;
  try {
    const res = await fetch(
      `${url}/rest/v1/profiles?id=eq.${encodeURIComponent(userId)}`,
      {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${authToken}`,
          apikey: apiKey,
          'Content-Type': 'application/json',
          Prefer: 'return=minimal',
        },
        body: JSON.stringify(patch),
      }
    );
    return res.ok;
  } catch {
    return false;
  }
}

async function insertSupabaseSystemMessage(
  lobbyId: string,
  body: string,
  actorId: string | null,
  _userToken?: string
): Promise<void> {
  const { url, serviceKey } = getSupabaseEnv();
  if (!url || !serviceKey || !body.trim()) return;
  try {
    await fetch(`${url}/rest/v1/ride_messages`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${serviceKey}`,
        apikey: serviceKey,
        'Content-Type': 'application/json',
        Prefer: 'return=minimal',
      },
      body: JSON.stringify({
        lobby_id: lobbyId,
        user_id: actorId,
        sender_name: 'FairShare',
        body,
        is_system: true,
      }),
    });
  } catch {
    // Non-fatal if chat insert fails
  }
}

async function upsertSupabaseLobbyMember(lobbyId: string, userId: string): Promise<void> {
  const { url, serviceKey } = getSupabaseEnv();
  if (!url || !serviceKey || !lobbyId || !userId) return;
  try {
    await fetch(`${url}/rest/v1/lobby_members`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${serviceKey}`,
        apikey: serviceKey,
        'Content-Type': 'application/json',
        Prefer: 'resolution=ignore-duplicates,return=minimal',
      },
      body: JSON.stringify({
        lobby_id: lobbyId,
        user_id: userId,
      }),
    });
  } catch {
    // Best-effort membership sync
  }
}

async function deleteSupabaseLobbyMembers(lobbyId: string, userId?: string): Promise<void> {
  const { url, serviceKey } = getSupabaseEnv();
  if (!url || !serviceKey || !lobbyId) return;
  try {
    const filter = userId
      ? `lobby_id=eq.${encodeURIComponent(lobbyId)}&user_id=eq.${encodeURIComponent(userId)}`
      : `lobby_id=eq.${encodeURIComponent(lobbyId)}`;
    await fetch(`${url}/rest/v1/lobby_members?${filter}`, {
      method: 'DELETE',
      headers: {
        Authorization: `Bearer ${serviceKey}`,
        apikey: serviceKey,
        Prefer: 'return=minimal',
      },
    });
  } catch {
    // Best-effort membership sync
  }
}

async function purgeSupabaseLobbyMessages(lobbyId: string, userToken: string): Promise<void> {
  const { url, anonKey, serviceKey } = getSupabaseEnv();
  if (!url || !anonKey) return;
  try {
    await fetch(
      `${url}/rest/v1/ride_messages?lobby_id=eq.${encodeURIComponent(lobbyId)}`,
      {
        method: 'DELETE',
        headers: {
          Authorization: serviceKey ? `Bearer ${serviceKey}` : `Bearer ${userToken}`,
          apikey: serviceKey || anonKey,
          Prefer: 'return=minimal',
        },
      }
    );
  } catch {
    // Non-fatal; client also issues best-effort delete
  }
}

/**
 * Publishes an instant Supabase Realtime Broadcast over HTTPS so every connected phone
 * refreshes immediately after any MongoDB ride / seat / payment / pulse / quote change
 * (reliable even when the acting user's mobile WebSocket briefly dropped).
 */
async function broadcastRidesChangedServer(
  action: string,
  lobbyId?: string,
  userToken?: string
): Promise<void> {
  const { url, anonKey, serviceKey } = getSupabaseEnv();
  const apiKey = serviceKey || anonKey;
  if (!url || !apiKey) return;
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 1800);
    await fetch(`${url}/realtime/v1/api/broadcast`, {
      method: 'POST',
      signal: controller.signal,
      headers: {
        apikey: apiKey,
        Authorization: `Bearer ${serviceKey || userToken || apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        messages: [
          {
            topic: 'fairshare-live',
            event: 'rides_changed',
            payload: {
              ts: Date.now(),
              action,
              ...(lobbyId ? { lobbyId } : {}),
            },
          },
        ],
      }),
    });
    clearTimeout(timer);
  } catch {
    // Non-fatal; client broadcast + focus/poll safety net still sync
  }
}

/**
 * Only allow external hosted CDN URLs (e.g. Contentful) to be stored in MongoDB —
 * never persist raw `data:image/...` base64 blobs inside MongoDB documents.
 */
function toHostedMediaUrl(raw?: string | null): string | undefined {
  const trimmed = (raw || '').trim();
  if (!trimmed) return undefined;
  if (trimmed.startsWith('https://') || trimmed.startsWith('http://')) {
    return trimmed;
  }
  return undefined;
}

function getContentfulServerConfig(): {
  spaceId: string;
  managementToken: string;
  environment: string;
  locale: string;
} | null {
  const spaceId = (process.env.CONTENTFUL_SPACE_ID || process.env.VITE_CONTENTFUL_SPACE_ID)?.trim();
  const managementToken = (
    process.env.CONTENTFUL_MANAGEMENT_TOKEN || process.env.VITE_CONTENTFUL_MANAGEMENT_TOKEN
  )?.trim();
  const environment =
    (process.env.CONTENTFUL_ENVIRONMENT || process.env.VITE_CONTENTFUL_ENVIRONMENT)?.trim() ||
    'master';
  const locale =
    (process.env.CONTENTFUL_LOCALE || process.env.VITE_CONTENTFUL_LOCALE)?.trim() || 'en-US';
  if (!spaceId || !managementToken) return null;
  return { spaceId, managementToken, environment, locale };
}

function extractContentfulAssetId(url: string | undefined, expectedSpaceId: string): string | null {
  if (!url) return null;
  // Contentful CDN format: https://images.ctfassets.net/<spaceId>/<assetId>/<token>/<fileName>
  const match = url.match(/ctfassets\.net\/([^/]+)\/([^/]+)\//i);
  if (!match) return null;
  if (match[1] !== expectedSpaceId) return null;
  return match[2] || null;
}

async function deleteContentfulAssetById(
  cfg: { spaceId: string; managementToken: string; environment: string },
  assetId: string
): Promise<void> {
  const baseUrl = `https://api.contentful.com/spaces/${cfg.spaceId}/environments/${cfg.environment}/assets/${encodeURIComponent(assetId)}`;
  try {
    // Unpublish first (Contentful requires unpublishing before deleting a published asset)
    await fetch(`${baseUrl}/published`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${cfg.managementToken}` },
    }).catch(() => {});
    await fetch(baseUrl, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${cfg.managementToken}` },
    });
  } catch {
    // Best-effort cleanup
  }
}

/**
 * Deletes specific Contentful asset URLs (e.g. fare screenshots & payment receipts)
 * plus any remaining assets matching `fairshare_lobby_<lobbyId>_*`.
 * Never touches permanent `fairshare_qr_*` host payment QRs.
 */
async function purgeContentfulLobbyAssets(
  lobbyId: string | null,
  urls: (string | undefined)[]
): Promise<void> {
  const cfg = getContentfulServerConfig();
  if (!cfg) return;

  const assetIds = new Set<string>();
  for (const url of urls) {
    const id = extractContentfulAssetId(url, cfg.spaceId);
    if (id) assetIds.add(id);
  }

  // Also sweep any assets titled `fairshare_lobby_<lobbyId>_*`
  if (lobbyId) {
    const safeLobbyId = lobbyId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);
    if (safeLobbyId && safeLobbyId !== 'pending') {
      const prefix = `fairshare_lobby_${safeLobbyId}_`;
      const listUrl = `https://api.contentful.com/spaces/${cfg.spaceId}/environments/${cfg.environment}/assets?query=${encodeURIComponent(prefix)}&limit=50`;
      try {
        const res = await fetch(listUrl, {
          headers: { Authorization: `Bearer ${cfg.managementToken}` },
        });
        if (res.ok) {
          const data = (await res.json()) as {
            items?: {
              sys?: { id?: string };
              fields?: {
                title?: Record<string, string>;
                file?: Record<string, { fileName?: string }>;
              };
            }[];
          };
          for (const item of data.items ?? []) {
            const id = item.sys?.id;
            if (!id) continue;
            const title = item.fields?.title?.[cfg.locale] ?? '';
            const fileName = item.fields?.file?.[cfg.locale]?.fileName ?? '';
            if (title.startsWith(prefix) || fileName.startsWith(prefix)) {
              assetIds.add(id);
            }
          }
        }
      } catch {
        // Continue deleting directly extracted IDs
      }
    }
  }

  if (assetIds.size === 0) return;
  await Promise.all(
    Array.from(assetIds).map((assetId) => deleteContentfulAssetById(cfg, assetId))
  );
}

function collectLobbyMediaUrls(lobby: MongoRideLobby): (string | undefined)[] {
  return [
    lobby.fareScreenshotUrl,
    ...(lobby.participants ?? []).map((p) => p.paymentReceiptUrl),
  ];
}

function compactCompletedParticipants(participants: MongoParticipant[]): MongoParticipant[] {
  return participants.map((p) => {
    const isHost = Boolean(p.isHost);
    const hasPaid = isHost ? true : Boolean(p.hasPaid);
    // Any co-rider who finishes a ride without paying is automatically flagged unpaid
    const unpaidFlagged = !isHost && (!hasPaid || Boolean(p.unpaidFlagged));
    return {
      userId: p.userId,
      fullName: p.fullName,
      tpNumber: p.tpNumber,
      isHost,
      hasPaid,
      ...(unpaidFlagged ? { unpaidFlagged: true } : {}),
      joinedAt: p.joinedAt,
    };
  });
}

function stripHeavyLobbyFields(
  lobby: MongoRideLobby,
  liveProfiles?: Map<string, Record<string, unknown>>,
  mongoUnpaidCounts?: Map<string, number>
) {
  const lobbyId = lobby.id || lobby._id;
  return {
    id: lobbyId,
    shortCode: lobby.shortCode,
    hostId: lobby.hostId,
    stopId: lobby.stopId,
    direction: lobby.direction,
    rideProvider: normalizeProvider(lobby.rideProvider),
    vehicleType: lobby.vehicleType,
    maxSeats: lobby.maxSeats,
    genderPreference: lobby.genderPreference ?? 'any',
    departureLabel: lobby.departureLabel || '',
    meetingPoint: lobby.meetingPoint || '',
    status: lobby.status,
    estimatedFareRm: Number(lobby.estimatedFareRm),
    actualFareRm: lobby.actualFareRm != null ? Number(lobby.actualFareRm) : null,
    tollRm: Number(lobby.tollRm || 0),
    fareScreenshotUrl: '',
    grabPlate: lobby.grabPlate || '',
    grabCarModel: lobby.grabCarModel || '',
    grabEtaMins: lobby.grabEtaMins ?? null,
    createdAt: lobby.createdAt,
    lastActivityAt: lobby.lastActivityAt || lobby.completedAt || lobby.createdAt,
    participants: (lobby.participants ?? []).map((p) => {
      const lp = liveProfiles?.get(p.userId);
      const verified =
        isPhotoVerifiedValue(
          (lp?.photo_verified as boolean | string | undefined) ??
            (lp?.avatar_url as string | undefined)
        ) ||
        Boolean(p.photoVerified) ||
        Boolean(p.hasSelfieBadge);
      const mongoUnpaid = mongoUnpaidCounts?.get(p.userId) ?? 0;
      const supabaseUnpaid = Number(lp?.unpaid_flags ?? p.unpaidFlags ?? 0);
      const unpaidFlagged =
        Boolean(p.unpaidFlagged) ||
        (lobby.status === 'completed' && !p.isHost && !p.hasPaid);
      return {
        id: p.id || `${lobbyId}-${p.userId}`,
        lobbyId,
        userId: p.userId,
        fullName: p.fullName,
        tpNumber: p.tpNumber,
        gender: p.gender ?? 'prefer_not',
        photoVerified: verified,
        phoneNumber: '',
        paymentHandle: '',
        isHost: Boolean(p.isHost),
        isReady: Boolean(p.isReady),
        hasPaid: Boolean(p.hasPaid),
        paymentReceiptUrl: '',
        ridesCompleted: Number(lp?.rides_completed ?? p.ridesCompleted ?? 0),
        lateCancels: Number(lp?.late_cancels ?? p.lateCancels ?? 0),
        unpaidFlags: Math.max(supabaseUnpaid, mongoUnpaid, unpaidFlagged ? 1 : 0),
        unpaidFlagged,
        hasSelfieBadge: verified,
        joinedAt: p.joinedAt,
      };
    }),
  };
}

function computePerPersonFare(lobby: MongoRideLobby): number {
  const baseFare = Number(lobby.actualFareRm ?? lobby.estimatedFareRm);
  const total = Math.max(0, baseFare + Number(lobby.tollRm || 0));
  const riderCount = Math.max(1, lobby.participants.length);
  return Number((total / riderCount).toFixed(2));
}

function computeSavingsPerRider(lobby: MongoRideLobby): number {
  const baseFare = Number(lobby.actualFareRm ?? lobby.estimatedFareRm);
  const total = Math.max(0, baseFare + Number(lobby.tollRm || 0));
  const split = computePerPersonFare(lobby);
  return Number(Math.max(0, total - split).toFixed(2));
}

async function findUnpaidCompletedRide(
  col: Collection<MongoRideLobby>,
  userId: string
): Promise<{ shortCode: string; owedRm: number } | null> {
  const unpaidDoc = await col.findOne(
    {
      status: 'completed',
      participants: {
        $elemMatch: { userId, isHost: false, hasPaid: false },
      },
    },
    { sort: { completedAt: -1, createdAt: -1 } }
  );
  if (!unpaidDoc) return null;
  return {
    shortCode: unpaidDoc.shortCode,
    owedRm: computePerPersonFare(unpaidDoc),
  };
}

function getInitialsServer(name: string): string {
  const parts = (name || 'AP').trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'AP';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

export default async function handler(
  req: IncomingMessage & { body?: unknown },
  res: ServerResponse
) {
  applyApiSecurityHeaders(res);

  // Block cross-site / foreign-origin mutating requests
  const originCheck = assertSameOriginRequest(req);
  if (!originCheck.ok) {
    return sendJson(res, 403, { error: originCheck.reason || 'Origin blocked.' });
  }

  if (!getMongoConfig()) {
    return sendJson(res, 503, { error: 'MONGODB_NOT_CONFIGURED' });
  }

  const clientIp = getClientIp(req);
  const parsedUrl = new URL(req.url || '/api/rides', 'http://localhost');

  // Anonymized public GET endpoints for the landing page (no PII exposed)
  if (req.method === 'GET') {
    const publicAction = parsedUrl.searchParams.get('action');
    if (publicAction === 'public-open' || publicAction === 'fare-stats') {
      const pubRate = checkRateLimit(`rides:pub:${clientIp}`, 45, 60_000);
      if (!pubRate.allowed) {
        res.setHeader('Retry-After', String(pubRate.retryAfterSec ?? 60));
        return sendJson(res, 429, { error: 'Too many requests. Please slow down.' });
      }
    }
    if (publicAction === 'public-open') {
      try {
        const col = await getRidesCollection();
        const docs = await col
          .find({ status: { $in: ['open', 'ready'] } })
          .sort({ createdAt: -1 })
          .limit(30)
          .toArray();
        const lobbies = docs
          .filter((l) => (l.participants?.length ?? 0) < l.maxSeats)
          .slice(0, 20)
          .map((l) => ({
            shortCode: l.shortCode,
            stopId: l.stopId,
            direction: l.direction,
            maxSeats: l.maxSeats,
            seatsFilled: l.participants?.length ?? 0,
            departureLabel: l.departureLabel || 'Leaving soon',
            meetingPoint: l.meetingPoint || '',
            riderInitials: (l.participants ?? []).map((p) => getInitialsServer(p.fullName)),
            createdAt: l.createdAt,
          }));
        return sendJson(res, 200, { lobbies });
      } catch (err) {
        console.error('[FairShare] public-open error:', err);
        return sendJson(res, 500, {
          error: 'Failed to load public lobbies.',
        });
      }
    }

    if (publicAction === 'fare-stats') {
      try {
        const col = await getRidesCollection();
        const docs = await col
          .find({ status: { $ne: 'cancelled' } })
          .project({ stopId: 1, vehicleType: 1, actualFareRm: 1, estimatedFareRm: 1, tollRm: 1 })
          .sort({ createdAt: -1 })
          .limit(300)
          .toArray();

        const buckets = new Map<
          string,
          { stopId: string; vehicleType: VehicleType; sum: number; count: number }
        >();
        for (const d of docs) {
          const base = Number(d.actualFareRm ?? d.estimatedFareRm ?? 0);
          const total = base + Number(d.tollRm ?? 0);
          if (!Number.isFinite(total) || total <= 0) continue;
          const vt: VehicleType = d.vehicleType === 'grab_6' ? 'grab_6' : 'grab_4';
          const key = `${d.stopId}:${vt}`;
          const cur = buckets.get(key) ?? { stopId: String(d.stopId), vehicleType: vt, sum: 0, count: 0 };
          cur.sum += total;
          cur.count += 1;
          buckets.set(key, cur);
        }

        const stats = Array.from(buckets.values()).map((b) => ({
          stopId: b.stopId,
          vehicleType: b.vehicleType,
          rideCount: b.count,
          avgFareRm: Number((b.sum / b.count).toFixed(2)),
        }));
        return sendJson(res, 200, { stats });
      } catch (err) {
        console.error('[FairShare] fare-stats error:', err);
        return sendJson(res, 500, {
          error: 'Failed to load fare stats.',
        });
      }
    }
  }

  const auth = await verifySupabaseProfile(req.headers.authorization);
  if (!auth) {
    return sendJson(res, 401, { error: 'Sign in with your verified APU account to access rides.' });
  }
  const { token, profile } = auth;

  // Per-user rate limit: 90 GETs/min or 35 POST mutations/min
  const isPost = req.method === 'POST';
  const userRate = checkRateLimit(
    `rides:${isPost ? 'post' : 'get'}:${profile.id}`,
    isPost ? 35 : 90,
    60_000
  );
  if (!userRate.allowed) {
    res.setHeader('Retry-After', String(userRate.retryAfterSec ?? 60));
    return sendJson(res, 429, {
      error: `Too many requests. Please wait ${userRate.retryAfterSec ?? 60}s and try again.`,
    });
  }

  try {
    const { rides: col, stopReports, fareQuotes } = await getMongoCollections();

    if (req.method === 'GET') {
      const action = parsedUrl.searchParams.get('action') || 'list';

      if (action === 'stop-reports') {
        const sinceIso = new Date(Date.now() - 10 * 60_000).toISOString();
        const docs = await stopReports
          .find({ createdAt: { $gte: sinceIso } })
          .sort({ createdAt: -1 })
          .limit(100)
          .toArray();
        return sendJson(res, 200, {
          reports: docs.map((r) => ({
            id: r.id || r._id,
            stopId: r.stopId,
            direction: r.direction,
            userId: r.userId,
            status: r.status,
            createdAt: r.createdAt,
          })),
        });
      }

      if (action === 'fare-quotes') {
        const sinceIso = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
        const docs = await fareQuotes
          .find({ createdAt: { $gte: sinceIso } })
          .sort({ createdAt: -1 })
          .limit(150)
          .toArray();
        return sendJson(res, 200, {
          quotes: docs.map((q) => ({
            id: q.id || q._id,
            stopId: q.stopId,
            direction: q.direction,
            rideProvider: normalizeProvider(q.rideProvider),
            vehicleType: q.vehicleType === 'grab_6' ? 'grab_6' : 'grab_4',
            fareRm: Number(q.fareRm),
            userId: q.userId,
            reporterName: q.reporterName || 'APU Student',
            createdAt: q.createdAt,
          })),
        });
      }

      if (action === 'media') {
        const lobbyId = parsedUrl.searchParams.get('lobbyId')?.trim();
        if (!lobbyId) {
          return sendJson(res, 400, { error: 'Missing lobbyId' });
        }
        const lobby = await col.findOne({ _id: lobbyId });
        if (!lobby) {
          return sendJson(res, 404, { error: 'Ride lobby not found.' });
        }

        const isMember =
          lobby.hostId === profile.id ||
          lobby.participants.some((p) => p.userId === profile.id);
        if (!isMember) {
          return sendJson(res, 403, { error: 'You are not a participant of this ride.' });
        }

        const participantIds = lobby.participants.map((p) => p.userId);
        const liveProfiles = await fetchSupabaseProfilesByIds(participantIds, token);

        const hostParticipant = lobby.participants.find((p) => p.isHost);
        const hostProfile = hostParticipant ? liveProfiles.get(hostParticipant.userId) : undefined;
        const hostPaymentHandle =
          String(hostProfile?.payment_handle ?? '') || hostParticipant?.paymentHandle || '';

        const receiptsByUserId: Record<string, string> = {};
        const selfieVerifiedByUserId: Record<string, boolean> = {};
        for (const p of lobby.participants) {
          if (p.paymentReceiptUrl) {
            receiptsByUserId[p.userId] = p.paymentReceiptUrl;
          }
          const lp = liveProfiles.get(p.userId);
          if (
            isPhotoVerifiedValue(
              (lp?.photo_verified as boolean | string | undefined) ??
                (lp?.avatar_url as string | undefined)
            ) ||
            Boolean(p.photoVerified) ||
            Boolean(p.hasSelfieBadge)
          ) {
            selfieVerifiedByUserId[p.userId] = true;
          }
        }

        return sendJson(res, 200, {
          fareScreenshotUrl: lobby.fareScreenshotUrl || '',
          hostPaymentHandle,
          receiptsByUserId,
          selfieVerifiedByUserId,
          lastActivityAt: lobby.lastActivityAt || lobby.createdAt,
        });
      }

      // Default GET: list recent active & completed lobbies (live-hydrate rider stats from Supabase)
      const docs = await col
        .find({ status: { $ne: 'cancelled' } })
        .sort({ createdAt: -1 })
        .limit(80)
        .toArray();

      const mongoUnpaidCounts = new Map<string, number>();
      for (const d of docs) {
        if (d.status !== 'completed') continue;
        for (const p of d.participants ?? []) {
          if (!p.isHost && !p.hasPaid) {
            mongoUnpaidCounts.set(p.userId, (mongoUnpaidCounts.get(p.userId) ?? 0) + 1);
          }
        }
      }

      const activeUserIds = Array.from(
        new Set(
          docs
            .filter((d) => d.status !== 'completed')
            .flatMap((d) => (d.participants ?? []).map((p) => p.userId))
        )
      );
      const liveProfiles =
        activeUserIds.length > 0
          ? await fetchSupabaseProfilesByIds(activeUserIds, token)
          : undefined;

      return sendJson(res, 200, {
        lobbies: docs.map((d) => stripHeavyLobbyFields(d, liveProfiles, mongoUnpaidCounts)),
      });
    }

    if (req.method !== 'POST') {
      res.setHeader('Allow', 'GET, POST');
      return sendJson(res, 405, { error: 'Method not allowed' });
    }

    const parsedBody = await readSafeJsonBody<RidesRequestBody>(req, MAX_RIDES_BODY_BYTES);
    if (!parsedBody.ok || !parsedBody.data) {
      return sendJson(res, parsedBody.status ?? 400, { error: parsedBody.error || 'Invalid request.' });
    }
    const body = parsedBody.data;
    if (!body || typeof body !== 'object' || Array.isArray(body) || typeof body.action !== 'string') {
      return sendJson(res, 400, { error: 'Invalid request payload.' });
    }
    if (
      (body.lobbyId !== undefined && typeof body.lobbyId !== 'string') ||
      (body.targetUserId !== undefined && typeof body.targetUserId !== 'string') ||
      (body.stopId !== undefined && typeof body.stopId !== 'string') ||
      (body.direction !== undefined && typeof body.direction !== 'string') ||
      (body.receiptUrl !== undefined && typeof body.receiptUrl !== 'string') ||
      (body.reason !== undefined && typeof body.reason !== 'string') ||
      (body.pulseStatus !== undefined && typeof body.pulseStatus !== 'string') ||
      (body.field !== undefined && typeof body.field !== 'string') ||
      (body.value !== undefined && typeof body.value !== 'boolean') ||
      (body.amountRm !== undefined && typeof body.amountRm !== 'number') ||
      (body.input !== undefined && (typeof body.input !== 'object' || body.input === null || Array.isArray(body.input))) ||
      (body.updates !== undefined && (typeof body.updates !== 'object' || body.updates === null || Array.isArray(body.updates))) ||
      (body.quote !== undefined && (typeof body.quote !== 'object' || body.quote === null || Array.isArray(body.quote))) ||
      (body.payload !== undefined && (typeof body.payload !== 'object' || body.payload === null || Array.isArray(body.payload)))
    ) {
      return sendJson(res, 400, { error: 'Invalid field type in request payload.' });
    }

    if (body.action === 'create') {
      const createRate = checkRateLimit(`rides:create:${profile.id}`, 5, 60_000);
      if (!createRate.allowed) {
        const retrySec = createRate.retryAfterSec ?? 60;
        res.setHeader('Retry-After', String(retrySec));
        return sendJson(res, 429, {
          error: `You're creating rides too fast. Wait ${retrySec}s and try again.`,
        });
      }
    } else if (body.action === 'join' || body.action === 'leave') {
      const memberRate = checkRateLimit(`rides:membership:${profile.id}`, 12, 60_000);
      if (!memberRate.allowed) {
        const retrySec = memberRate.retryAfterSec ?? 60;
        res.setHeader('Retry-After', String(retrySec));
        return sendJson(res, 429, {
          error: `Too many join/leave attempts. Wait ${retrySec}s and try again.`,
        });
      }
    }

    const nowIso = new Date().toISOString();

    // Server-side onboarding & live selfie gate: nobody can bypass face verification via direct API calls
    if (!profile.photoVerified && body.action !== 'leave' && body.action !== 'cancel') {
      return sendJson(res, 403, {
        error: 'Complete your one-time live selfie verification before using FairShare rides.',
      });
    }

    // Helper: emit server-side Realtime broadcast right before sending a successful POST response
    const sendMutated = async (payload: unknown, affectedLobbyId?: string) => {
      await broadcastRidesChangedServer(
        String(body.action || 'update'),
        affectedLobbyId ?? body.lobbyId?.trim(),
        token
      );
      return sendJson(res, 200, payload);
    };

    switch (body.action) {
      case 'create': {
        const input = body.input;
        const cleanMeeting = cleanBoundedText(input?.meetingPoint, 220);
        const cleanDeparture = cleanBoundedText(input?.departureLabel, 40) || 'Leaving now';
        const validFare = clampFareRm(input?.estimatedFareRm);
        if (
          !input?.stopId ||
          !VALID_STOP_IDS.has(input.stopId) ||
          (input.direction !== 'to_apu' && input.direction !== 'from_apu') ||
          !cleanMeeting ||
          validFare === null
        ) {
          return sendJson(res, 400, { error: 'Invalid or missing ride details.' });
        }
        const unpaidPastForHost = await findUnpaidCompletedRide(col, profile.id);
        if (unpaidPastForHost) {
          return sendJson(res, 403, {
            error: `You have an unpaid share of RM ${unpaidPastForHost.owedRm.toFixed(2)} from ride #${unpaidPastForHost.shortCode}. Settle it in My Rides before hosting a new ride.`,
          });
        }
        if (profile.unpaidFlags > 0) {
          return sendJson(res, 403, {
            error: 'Resolve your unpaid fare flag before hosting a new ride.',
          });
        }
        if (!profile.paymentHandle.trim()) {
          return sendJson(res, 403, {
            error: 'Upload your DuitNow / Touch ’n Go QR in Profile before hosting a ride.',
          });
        }

        // Anti-spam: limit each student to 1 active hosted lobby at a time
        const existingHosted = await col.countDocuments({
          hostId: profile.id,
          status: { $in: ['open', 'ready', 'booked', 'on_the_way'] },
        });
        if (existingHosted >= 1) {
          return sendJson(res, 409, {
            error: 'You already have an active ride lobby open. Complete or cancel it first.',
          });
        }

        const rawId = typeof input.id === 'string' ? input.id.trim() : '';
        const id = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(rawId)
          ? rawId.toLowerCase()
          : crypto.randomUUID();
        const shortCode = await generateUniqueShortCode(col);
        const maxSeats: 4 | 6 = input.vehicleType === 'grab_6' ? 6 : 4;
        const genderPreference: GenderPreference =
          input.genderPreference === 'ladies_only' && profile.gender === 'female'
            ? 'ladies_only'
            : 'any';
        const provider = normalizeProvider(input.rideProvider);

        const hostParticipant: MongoParticipant = {
          userId: profile.id,
          fullName: profile.fullName,
          tpNumber: profile.tpNumber,
          gender: profile.gender,
          photoVerified: profile.photoVerified,
          isHost: true,
          isReady: true,
          hasPaid: true,
          joinedAt: nowIso,
        };

        const hostedFareUrl = toHostedMediaUrl(input.fareScreenshotUrl);
        const doc: MongoRideLobby = {
          _id: id,
          shortCode,
          hostId: profile.id,
          stopId: input.stopId,
          direction: input.direction,
          rideProvider: provider,
          vehicleType: input.vehicleType === 'grab_6' ? 'grab_6' : 'grab_4',
          maxSeats,
          ...(genderPreference === 'ladies_only' ? { genderPreference } : {}),
          departureLabel: cleanDeparture,
          meetingPoint: cleanMeeting,
          status: 'open',
          estimatedFareRm: validFare,
          ...(hostedFareUrl ? { fareScreenshotUrl: hostedFareUrl } : {}),
          createdAt: nowIso,
          lastActivityAt: nowIso,
          participants: [hostParticipant],
        };

        await col.insertOne(doc);

        await Promise.all([
          upsertSupabaseLobbyMember(id, profile.id),
          insertSupabaseSystemMessage(
            id,
            `${profile.fullName} opened a ${PROVIDER_NAMES[provider]} (${maxSeats}-seater) lobby with verified fare proof (RM ${doc.estimatedFareRm.toFixed(2)}).`,
            profile.id,
            token
          ),
        ]);

        return sendMutated({ lobby: stripHeavyLobbyFields(doc) }, id);
      }

      case 'join': {
        const lobbyId = body.lobbyId?.trim();
        if (!lobbyId) return sendJson(res, 400, { error: 'Missing lobbyId.' });

        const lobby = await col.findOne({ _id: lobbyId });
        if (!lobby) return sendJson(res, 404, { error: 'Ride lobby not found.' });

        if (lobby.participants.some((p) => p.userId === profile.id)) {
          return sendJson(res, 200, { ok: true });
        }

        if (!['open', 'ready'].includes(lobby.status)) {
          return sendJson(res, 400, { error: 'This ride is no longer accepting new riders.' });
        }
        if (lobby.genderPreference === 'ladies_only' && profile.gender !== 'female') {
          return sendJson(res, 403, { error: 'This ride lobby is restricted to Ladies-Only APU students.' });
        }
        const unpaidPastForJoin = await findUnpaidCompletedRide(col, profile.id);
        if (unpaidPastForJoin) {
          return sendJson(res, 403, {
            error: `You owe RM ${unpaidPastForJoin.owedRm.toFixed(2)} from ride #${unpaidPastForJoin.shortCode}. Settle your past split in My Rides to unlock new rides.`,
          });
        }
        if (profile.unpaidFlags > 0) {
          return sendJson(res, 403, {
            error: 'You have an unresolved unpaid fare flag. Settle your past split to join new rides.',
          });
        }
        if (profile.joinCooldownUntil) {
          const remMs = new Date(profile.joinCooldownUntil).getTime() - Date.now();
          if (remMs > 0) {
            const mins = Math.max(1, Math.ceil(remMs / 60_000));
            return sendJson(res, 429, {
              error: `You are on a ${mins}-min cooldown after a late cancellation. Please wait before joining another ride.`,
            });
          }
        }

        // Anti-spam: prevent hogging seats across multiple active rides simultaneously
        const activeJoinedCount = await col.countDocuments({
          status: { $in: ['open', 'ready', 'booked', 'on_the_way'] },
          'participants.userId': profile.id,
        });
        if (activeJoinedCount >= 2) {
          return sendJson(res, 409, {
            error: 'You are already in active rides. Leave one before claiming another seat.',
          });
        }

        const newParticipant: MongoParticipant = {
          userId: profile.id,
          fullName: profile.fullName,
          tpNumber: profile.tpNumber,
          gender: profile.gender,
          photoVerified: profile.photoVerified,
          isHost: false,
          isReady: false,
          hasPaid: false,
          joinedAt: nowIso,
        };

        // Atomic seat-cap guard prevents concurrent overbooking
        const updated = await col.findOneAndUpdate(
          {
            _id: lobbyId,
            status: { $in: ['open', 'ready'] },
            'participants.userId': { $ne: profile.id },
            $expr: { $lt: [{ $size: '$participants' }, '$maxSeats'] },
          },
          {
            $push: { participants: newParticipant },
            $set: { lastActivityAt: nowIso },
          },
          { returnDocument: 'after' }
        );

        if (!updated) {
          return sendJson(res, 409, { error: 'This ride lobby is already full.' });
        }

        await Promise.all([
          upsertSupabaseLobbyMember(lobbyId, profile.id),
          insertSupabaseSystemMessage(
            lobbyId,
            `${profile.fullName} (${profile.tpNumber}) joined the ride.`,
            profile.id,
            token
          ),
        ]);

        return sendMutated({ ok: true, lobby: stripHeavyLobbyFields(updated) }, lobbyId);
      }

      case 'leave': {
        const lobbyId = body.lobbyId?.trim();
        if (!lobbyId) return sendJson(res, 400, { error: 'Missing lobbyId.' });

        const lobby = await col.findOne({ _id: lobbyId });
        if (!lobby) return sendJson(res, 404, { error: 'Ride lobby not found.' });

        const me = lobby.participants.find((p) => p.userId === profile.id);
        if (!me) return sendJson(res, 200, { outcome: 'left', lateCancel: false });

        if (!me.isHost && ['booked', 'on_the_way'].includes(lobby.status)) {
          return sendJson(res, 400, {
            error: 'Seats are locked once the ride is booked. Coordinate with your host in chat.',
          });
        }

        const remaining = lobby.participants.filter((p) => p.userId !== profile.id);
        if (remaining.length === 0) {
          await Promise.all([
            col.deleteOne({ _id: lobbyId }),
            purgeContentfulLobbyAssets(lobbyId, collectLobbyMediaUrls(lobby)),
            purgeSupabaseLobbyMessages(lobbyId, token),
            deleteSupabaseLobbyMembers(lobbyId),
          ]);
          return sendMutated({ outcome: 'cancelled', lateCancel: false }, lobbyId);
        }

        const isLateCancel =
          !me.isHost && me.isReady && ['open', 'ready'].includes(lobby.status);
        const cooldownUntil = isLateCancel
          ? new Date(Date.now() + 15 * 60_000).toISOString()
          : null;

        let newHostName: string | undefined;
        let nextHostId = lobby.hostId;
        const nextParticipants = remaining.map((p, idx) => {
          if (me.isHost && idx === 0) {
            newHostName = p.fullName;
            nextHostId = p.userId;
            return { ...p, isHost: true, isReady: true, hasPaid: true };
          }
          return p;
        });

        await col.updateOne(
          { _id: lobbyId },
          {
            $set: {
              hostId: nextHostId,
              participants: nextParticipants,
              lastActivityAt: nowIso,
            },
          }
        );

        if (isLateCancel) {
          await patchSupabaseProfileServer(
            profile.id,
            {
              late_cancels: profile.lateCancels + 1,
              join_cooldown_until: cooldownUntil,
            },
            token,
            profile.id
          );
        }

        const leaveMsg = me.isHost && newHostName
          ? `${profile.fullName} left the lobby. ${newHostName} is now the ride host.`
          : isLateCancel
            ? `${profile.fullName} left after marking Ready (15-min cooldown applied).`
            : `${profile.fullName} left the ride lobby.`;
        await Promise.all([
          deleteSupabaseLobbyMembers(lobbyId, profile.id),
          insertSupabaseSystemMessage(lobbyId, leaveMsg, null, token),
        ]);

        return sendMutated(
          {
            outcome: me.isHost ? 'transferred' : 'left',
            newHostName,
            lateCancel: isLateCancel,
            cooldownUntil,
          },
          lobbyId
        );
      }

      case 'remove-participant': {
        const lobbyId = body.lobbyId?.trim();
        const targetUserId = body.targetUserId?.trim();
        if (!lobbyId || !targetUserId) {
          return sendJson(res, 400, { error: 'Missing lobbyId or targetUserId.' });
        }

        const lobby = await col.findOne({ _id: lobbyId });
        if (!lobby) return sendJson(res, 404, { error: 'Ride lobby not found.' });
        if (lobby.hostId !== profile.id) {
          return sendJson(res, 403, { error: 'Only the ride host can remove a rider.' });
        }
        if (!['open', 'ready'].includes(lobby.status)) {
          return sendJson(res, 400, { error: 'Riders cannot be removed once the ride is booked.' });
        }

        const target = lobby.participants.find((p) => p.userId === targetUserId && !p.isHost);
        if (!target) return sendJson(res, 404, { error: 'Rider not found in this lobby.' });

        await col.updateOne(
          { _id: lobbyId },
          {
            $pull: { participants: { userId: targetUserId } },
            $set: { lastActivityAt: nowIso },
          }
        );

        if (target.isReady) {
          const targetProfiles = await fetchSupabaseProfilesByIds([targetUserId], token);
          const tp = targetProfiles.get(targetUserId);
          await patchSupabaseProfileServer(targetUserId, {
            late_cancels: Number(tp?.late_cancels ?? target.lateCancels ?? 0) + 1,
            join_cooldown_until: new Date(Date.now() + 15 * 60_000).toISOString(),
          });
        }

        const firstName = target.fullName.split(' ')[0];
        await Promise.all([
          deleteSupabaseLobbyMembers(lobbyId, targetUserId),
          insertSupabaseSystemMessage(
            lobbyId,
            `Host removed ${firstName} to keep the ride moving.`,
            profile.id,
            token
          ),
        ]);

        return sendMutated({ ok: true });
      }

      case 'confirm-paid': {
        const lobbyId = body.lobbyId?.trim();
        const targetUserId = body.targetUserId?.trim();
        if (!lobbyId || !targetUserId) {
          return sendJson(res, 400, { error: 'Missing lobbyId or targetUserId.' });
        }
        const lobby = await col.findOne({ _id: lobbyId });
        if (!lobby) return sendJson(res, 404, { error: 'Ride lobby not found.' });
        if (lobby.hostId !== profile.id) {
          return sendJson(res, 403, { error: 'Only the host can confirm payment.' });
        }

        const target = lobby.participants.find((p) => p.userId === targetUserId);
        if (!target) return sendJson(res, 404, { error: 'Rider not found in lobby.' });

        const wasPaid = Boolean(target.hasPaid);
        const wasFlagged = Boolean(target.unpaidFlagged);
        const nextParticipants = lobby.participants.map((p) =>
          p.userId === targetUserId
            ? {
                ...p,
                hasPaid: true,
                unpaidFlagged: false,
                unpaidFlags: wasFlagged ? Math.max(0, (p.unpaidFlags ?? 1) - 1) : p.unpaidFlags,
              }
            : p
        );

        await col.updateOne(
          { _id: lobbyId },
          { $set: { participants: nextParticipants, lastActivityAt: nowIso } }
        );

        if (wasFlagged || (!wasPaid && lobby.status === 'completed')) {
          const profMap = await fetchSupabaseProfilesByIds([targetUserId, lobby.hostId], token);
          const tp = profMap.get(targetUserId);
          const hp = profMap.get(lobby.hostId);
          const perPerson = computePerPersonFare(lobby);
          const riderSavings = computeSavingsPerRider(lobby);
          const targetPatch: Record<string, unknown> = {};
          if (wasFlagged) {
            targetPatch.unpaid_flags = Math.max(0, Number(tp?.unpaid_flags ?? 1) - 1);
          }
          if (!wasPaid && lobby.status === 'completed') {
            targetPatch.rides_completed = Number(tp?.rides_completed ?? 0) + 1;
            targetPatch.total_saved_rm = Number(
              (Number(tp?.total_saved_rm ?? 0) + riderSavings).toFixed(2)
            );
          }
          await Promise.all([
            Object.keys(targetPatch).length > 0
              ? patchSupabaseProfileServer(targetUserId, targetPatch)
              : Promise.resolve(false),
            !wasPaid && lobby.status === 'completed'
              ? patchSupabaseProfileServer(
                  lobby.hostId,
                  {
                    total_saved_rm: Number(
                      (Number(hp?.total_saved_rm ?? 0) + perPerson).toFixed(2)
                    ),
                  },
                  token,
                  profile.id
                )
              : Promise.resolve(false),
          ]);
        }

        if (!['completed', 'cancelled'].includes(lobby.status)) {
          const firstName = target.fullName.split(' ')[0];
          const hostFirst = profile.fullName.split(' ')[0];
          const notice =
            body.amountRm !== undefined
              ? `${hostFirst} confirmed ${firstName}’s payment (RM ${Number(body.amountRm).toFixed(2)}).`
              : `${hostFirst} confirmed ${firstName}’s payment.`;
          await insertSupabaseSystemMessage(lobbyId, notice, profile.id, token);
        }

        return sendMutated({ ok: true });
      }

      case 'flag-unpaid': {
        const lobbyId = body.lobbyId?.trim();
        const targetUserId = body.targetUserId?.trim();
        if (!lobbyId || !targetUserId) {
          return sendJson(res, 400, { error: 'Missing lobbyId or targetUserId.' });
        }
        const lobby = await col.findOne({ _id: lobbyId });
        if (!lobby) return sendJson(res, 404, { error: 'Ride lobby not found.' });
        if (lobby.hostId !== profile.id) {
          return sendJson(res, 403, { error: 'Only the host can report an unpaid seat.' });
        }
        if (!['booked', 'on_the_way', 'completed'].includes(lobby.status)) {
          return sendJson(res, 400, { error: 'Unpaid reports are only allowed after booking.' });
        }

        const target = lobby.participants.find((p) => p.userId === targetUserId && !p.isHost);
        if (!target) return sendJson(res, 404, { error: 'Rider not found in lobby.' });

        const alreadyFlagged = Boolean(target.unpaidFlagged);
        const nextParticipants = lobby.participants.map((p) =>
          p.userId === targetUserId
            ? {
                ...p,
                unpaidFlagged: true,
                unpaidFlags: (p.unpaidFlags ?? 0) + (alreadyFlagged ? 0 : 1),
              }
            : p
        );

        await col.updateOne(
          { _id: lobbyId },
          { $set: { participants: nextParticipants, lastActivityAt: nowIso } }
        );

        if (!alreadyFlagged) {
          const profMap = await fetchSupabaseProfilesByIds([targetUserId], token);
          const tp = profMap.get(targetUserId);
          await patchSupabaseProfileServer(targetUserId, {
            unpaid_flags: Number(tp?.unpaid_flags ?? 0) + 1,
          });
        }

        if (!['completed', 'cancelled'].includes(lobby.status)) {
          const firstName = target.fullName.split(' ')[0];
          const hostFirst = profile.fullName.split(' ')[0];
          const amtText =
            body.amountRm !== undefined ? ` (RM ${Number(body.amountRm).toFixed(2)})` : '';
          await insertSupabaseSystemMessage(
            lobbyId,
            `${hostFirst} reported ${firstName}’s share${amtText} as unpaid. Upload a verified payment receipt to clear this flag.`,
            profile.id,
            token
          );
        }

        return sendMutated({ ok: true });
      }

      case 'toggle-flag': {
        const lobbyId = body.lobbyId?.trim();
        const targetUserId = body.targetUserId?.trim();
        const field = body.field;
        const value = Boolean(body.value);
        if (!lobbyId || !targetUserId || (field !== 'isReady' && field !== 'hasPaid')) {
          return sendJson(res, 400, { error: 'Invalid toggle request.' });
        }

        const lobby = await col.findOne({ _id: lobbyId });
        if (!lobby) return sendJson(res, 404, { error: 'Ride lobby not found.' });
        if (['completed', 'cancelled'].includes(lobby.status)) {
          return sendJson(res, 400, { error: 'This ride has already ended.' });
        }
        // Co-riders cannot bypass receipt verification by flipping `hasPaid` directly via API
        if (field === 'hasPaid' && lobby.hostId !== profile.id) {
          return sendJson(res, 403, {
            error: 'Upload a verified payment receipt to mark your seat as paid.',
          });
        }
        if (profile.id !== targetUserId && lobby.hostId !== profile.id) {
          return sendJson(res, 403, { error: 'Not authorized to update this seat.' });
        }

        const nextParticipants = lobby.participants.map((p) =>
          p.userId === targetUserId ? { ...p, [field]: value } : p
        );

        await col.updateOne(
          { _id: lobbyId },
          { $set: { participants: nextParticipants, lastActivityAt: nowIso } }
        );

        return sendMutated({ ok: true });
      }

      case 'submit-receipt': {
        const lobbyId = body.lobbyId?.trim();
        const targetUserId = body.targetUserId?.trim();
        const receiptUrl = (body.receiptUrl || '').trim();
        if (!lobbyId || !targetUserId || !receiptUrl) {
          return sendJson(res, 400, { error: 'Missing receipt details.' });
        }

        const lobby = await col.findOne({ _id: lobbyId });
        if (!lobby) return sendJson(res, 404, { error: 'Ride lobby not found.' });
        if (profile.id !== targetUserId && lobby.hostId !== profile.id) {
          return sendJson(res, 403, { error: 'Not authorized to submit receipt for this seat.' });
        }

        const target = lobby.participants.find((p) => p.userId === targetUserId);
        if (!target) return sendJson(res, 404, { error: 'Rider not found in lobby.' });

        const wasPaid = Boolean(target.hasPaid);
        const wasFlagged = Boolean(target.unpaidFlagged);
        const previousReceiptUrl = target.paymentReceiptUrl;
        const hostedReceiptUrl = toHostedMediaUrl(receiptUrl);
        const isCompletedLobby = lobby.status === 'completed';
        const nextParticipants = lobby.participants.map((p) =>
          p.userId === targetUserId
            ? {
                ...p,
                hasPaid: true,
                // Keep completed MongoDB rides lean (purge temporary receipt image right after verification)
                ...(!isCompletedLobby && hostedReceiptUrl
                  ? { paymentReceiptUrl: hostedReceiptUrl }
                  : {}),
                ...(wasFlagged ? { unpaidFlagged: false } : {}),
              }
            : p
        );

        await col.updateOne(
          { _id: lobbyId },
          { $set: { participants: nextParticipants, lastActivityAt: nowIso } }
        );

        // Delete superseded or completed-ride temporary receipt asset from Contentful
        if (isCompletedLobby) {
          await purgeContentfulLobbyAssets(null, [previousReceiptUrl, hostedReceiptUrl]);
        } else if (previousReceiptUrl && previousReceiptUrl !== hostedReceiptUrl) {
          await purgeContentfulLobbyAssets(null, [previousReceiptUrl]);
        }

        if (wasFlagged || (!wasPaid && isCompletedLobby)) {
          const profMap = await fetchSupabaseProfilesByIds([targetUserId, lobby.hostId], token);
          const tp = profMap.get(targetUserId);
          const hp = profMap.get(lobby.hostId);
          const perPerson = computePerPersonFare(lobby);
          const riderSavings = computeSavingsPerRider(lobby);
          const targetPatch: Record<string, unknown> = {};
          if (wasFlagged) {
            targetPatch.unpaid_flags = Math.max(0, Number(tp?.unpaid_flags ?? 1) - 1);
          }
          if (!wasPaid && isCompletedLobby) {
            targetPatch.rides_completed = Number(tp?.rides_completed ?? 0) + 1;
            targetPatch.total_saved_rm = Number(
              (Number(tp?.total_saved_rm ?? 0) + riderSavings).toFixed(2)
            );
          }
          await Promise.all([
            Object.keys(targetPatch).length > 0
              ? patchSupabaseProfileServer(targetUserId, targetPatch, token, profile.id)
              : Promise.resolve(false),
            !wasPaid && isCompletedLobby
              ? patchSupabaseProfileServer(lobby.hostId, {
                  total_saved_rm: Number(
                    (Number(hp?.total_saved_rm ?? 0) + perPerson).toFixed(2)
                  ),
                })
              : Promise.resolve(false),
          ]);
        }

        if (!['completed', 'cancelled'].includes(lobby.status)) {
          const firstName = profile.fullName.split(' ')[0];
          const notice =
            body.amountRm !== undefined
              ? `${firstName} uploaded a verified payment receipt (RM ${Number(body.amountRm).toFixed(2)}).`
              : `${firstName} uploaded a verified payment receipt.`;
          await insertSupabaseSystemMessage(lobbyId, notice, profile.id, token);
        }

        return sendMutated({ ok: true });
      }

      case 'update-booking': {
        const lobbyId = body.lobbyId?.trim();
        const updates = body.updates;
        if (!lobbyId || !updates) {
          return sendJson(res, 400, { error: 'Missing lobbyId or updates.' });
        }

        const lobby = await col.findOne({ _id: lobbyId });
        if (!lobby) return sendJson(res, 404, { error: 'Ride lobby not found.' });
        if (lobby.hostId !== profile.id) {
          return sendJson(res, 403, { error: 'Only the host can update booking details.' });
        }

        const prevStatus = lobby.status;
        const nextStatus =
          updates.status && VALID_STATUSES.has(updates.status) ? updates.status : lobby.status;
        const isEndingRide = nextStatus === 'completed' || nextStatus === 'cancelled';

        if (nextStatus === 'cancelled') {
          await Promise.all([
            col.deleteOne({ _id: lobbyId }),
            purgeContentfulLobbyAssets(lobbyId, collectLobbyMediaUrls(lobby)),
            purgeSupabaseLobbyMessages(lobbyId, token),
            deleteSupabaseLobbyMembers(lobbyId),
          ]);
          return sendMutated(
            {
              ok: true,
              isEndingRide: true,
              savingsPerRider: 0,
            },
            lobbyId
          );
        }

        const nextDocPatch: Partial<MongoRideLobby> = {
          status: nextStatus,
        };
        if (updates.rideProvider !== undefined) {
          nextDocPatch.rideProvider = normalizeProvider(updates.rideProvider);
        }
        if (updates.actualFareRm !== undefined) {
          if (updates.actualFareRm === null) {
            nextDocPatch.actualFareRm = null;
          } else {
            const safeFare = clampFareRm(updates.actualFareRm);
            if (safeFare === null) {
              return sendJson(res, 400, { error: 'Fare must be between RM 4 and RM 250.' });
            }
            nextDocPatch.actualFareRm = safeFare;
          }
        }
        if (updates.tollRm !== undefined) {
          nextDocPatch.tollRm = clampTollRm(updates.tollRm);
        }

        let replacedFareUrl: string | undefined;
        if (nextStatus === 'completed') {
          nextDocPatch.completedAt = nowIso;
          nextDocPatch.participants = compactCompletedParticipants(lobby.participants);
        } else {
          nextDocPatch.lastActivityAt = nowIso;
          if (updates.grabPlate !== undefined) {
            nextDocPatch.grabPlate = cleanCarPlate(updates.grabPlate);
          }
          if (updates.grabCarModel !== undefined) {
            nextDocPatch.grabCarModel = cleanBoundedText(updates.grabCarModel, 60);
          }
          if (updates.grabEtaMins !== undefined) {
            const eta = updates.grabEtaMins === null ? null : Math.round(Number(updates.grabEtaMins));
            nextDocPatch.grabEtaMins = eta !== null && Number.isFinite(eta) && eta >= 1 && eta <= 90 ? eta : null;
          }
          if (updates.fareScreenshotUrl !== undefined) {
            const hostedFareUrl = toHostedMediaUrl(updates.fareScreenshotUrl);
            if (hostedFareUrl) {
              if (lobby.fareScreenshotUrl && lobby.fareScreenshotUrl !== hostedFareUrl) {
                replacedFareUrl = lobby.fareScreenshotUrl;
              }
              nextDocPatch.fareScreenshotUrl = hostedFareUrl;
            }
          }
        }

        const mergedLobby: MongoRideLobby = { ...lobby, ...nextDocPatch };
        if (nextStatus === 'completed') {
          // Compact completed ride in MongoDB: keep only necessary trip history & strip temporary fields
          await col.updateOne(
            { _id: lobbyId },
            {
              $set: nextDocPatch,
              $unset: {
                id: '',
                fareScreenshotUrl: '',
                grabPlate: '',
                grabCarModel: '',
                grabEtaMins: '',
                departureLabel: '',
                meetingPoint: '',
                genderPreference: '',
                lastActivityAt: '',
              },
            }
          );
        } else {
          await col.updateOne({ _id: lobbyId }, { $set: nextDocPatch });
        }

        if (replacedFareUrl) {
          await purgeContentfulLobbyAssets(null, [replacedFareUrl]);
        }

        let savingsPerRider = 0;
        if (nextStatus === 'completed' && prevStatus !== 'completed') {
          const perPerson = computePerPersonFare(mergedLobby);
          savingsPerRider = computeSavingsPerRider(mergedLobby);
          const paidCoRidersCount = mergedLobby.participants.filter(
            (p) => !p.isHost && p.hasPaid
          ).length;
          const hostRealizedSavings = Number((paidCoRidersCount * perPerson).toFixed(2));
          const participantIds = mergedLobby.participants.map((p) => p.userId);
          const profMap = await fetchSupabaseProfilesByIds(participantIds, token);

          await Promise.all(
            mergedLobby.participants.map((p) => {
              const pRow = profMap.get(p.userId);
              // Unpaid co-riders get 0 trip/savings credit and are auto-flagged on completion
              if (!p.isHost && !p.hasPaid) {
                const prevParticipant = lobby.participants.find((orig) => orig.userId === p.userId);
                if (prevParticipant?.unpaidFlagged) return Promise.resolve(false);
                return patchSupabaseProfileServer(p.userId, {
                  unpaid_flags: Number(pRow?.unpaid_flags ?? 0) + 1,
                });
              }
              const creditSavings = p.isHost ? hostRealizedSavings : savingsPerRider;
              return patchSupabaseProfileServer(
                p.userId,
                {
                  rides_completed: Number(pRow?.rides_completed ?? 0) + 1,
                  total_saved_rm: Number(
                    (Number(pRow?.total_saved_rm ?? 0) + creditSavings).toFixed(2)
                  ),
                },
                token,
                profile.id
              );
            })
          );
        }

        if (isEndingRide) {
          await Promise.all([
            purgeContentfulLobbyAssets(lobbyId, collectLobbyMediaUrls(lobby)),
            purgeSupabaseLobbyMessages(lobbyId, token),
          ]);
        } else if (updates.status && updates.status !== prevStatus) {
          const provName = PROVIDER_NAMES[mergedLobby.rideProvider];
          const msgMap: Record<string, string> = {
            ready: `All riders ready — host is about to book ${provName}!`,
            booked: `${provName} booked!${mergedLobby.grabPlate ? ` Plate: ${mergedLobby.grabPlate}` : ''}${mergedLobby.grabCarModel ? ` (${mergedLobby.grabCarModel})` : ''}`,
            on_the_way: 'On the way! Remember to settle your split via DuitNow / TnG.',
          };
          if (msgMap[nextStatus]) {
            await insertSupabaseSystemMessage(lobbyId, msgMap[nextStatus], profile.id, token);
          }
        }

        return sendMutated(
          {
            ok: true,
            isEndingRide,
            savingsPerRider,
          },
          lobbyId
        );
      }

      case 'update-fare-proof': {
        const lobbyId = body.lobbyId?.trim();
        const payload = body.payload;
        if (!lobbyId || !payload) {
          return sendJson(res, 400, { error: 'Missing fare proof payload.' });
        }

        const lobby = await col.findOne({ _id: lobbyId });
        if (!lobby || ['completed', 'cancelled'].includes(lobby.status)) {
          return sendJson(res, 400, { error: 'Lobby is no longer active.' });
        }
        const isMember = lobby.participants.some((p) => p.userId === profile.id);
        if (!isMember) {
          return sendJson(res, 403, { error: 'Join the ride before updating fare proof.' });
        }

        const patch: Partial<MongoRideLobby> = { lastActivityAt: nowIso };
        const hostedFareUrl = toHostedMediaUrl(payload.fareScreenshotUrl);
        let replacedFareUrl: string | undefined;
        if (hostedFareUrl) {
          if (lobby.fareScreenshotUrl && lobby.fareScreenshotUrl !== hostedFareUrl) {
            replacedFareUrl = lobby.fareScreenshotUrl;
          }
          patch.fareScreenshotUrl = hostedFareUrl;
        }
        if (payload.actualFareRm !== undefined) {
          // Only allow host (or any rider attaching a verified hosted screenshot) to update the locked fare
          if (lobby.hostId !== profile.id && !hostedFareUrl) {
            return sendJson(res, 403, { error: 'Only the host can adjust fare without a verified screenshot.' });
          }
          const safeFare = clampFareRm(payload.actualFareRm);
          if (safeFare === null) {
            return sendJson(res, 400, { error: 'Fare must be between RM 4 and RM 250.' });
          }
          patch.actualFareRm = safeFare;
        }
        if (payload.rideProvider) patch.rideProvider = normalizeProvider(payload.rideProvider);
        if (payload.grabPlate) patch.grabPlate = cleanCarPlate(payload.grabPlate);
        if (payload.grabCarModel) patch.grabCarModel = cleanBoundedText(payload.grabCarModel, 60);
        if (payload.grabEtaMins !== undefined) {
          const eta = Math.round(Number(payload.grabEtaMins));
          if (Number.isFinite(eta) && eta >= 1 && eta <= 90) {
            patch.grabEtaMins = eta;
          }
        }

        await col.updateOne({ _id: lobbyId }, { $set: patch });

        // Immediately delete superseded fare screenshot from Contentful
        if (replacedFareUrl) {
          await purgeContentfulLobbyAssets(null, [replacedFareUrl]);
        }

        const isDriverOnly =
          !payload.fareScreenshotUrl && Boolean(payload.grabPlate || payload.grabCarModel);
        const parts = [
          isDriverOnly
            ? `${profile.fullName.split(' ')[0]} shared verified driver details`
            : `${profile.fullName.split(' ')[0]} updated the verified fare screenshot`,
        ];
        if (payload.actualFareRm !== undefined) {
          parts.push(`(RM ${Number(payload.actualFareRm).toFixed(2)})`);
        }
        if (payload.grabPlate) parts.push(`· Plate ${payload.grabPlate.toUpperCase()}`);
        if (payload.grabCarModel) parts.push(`(${payload.grabCarModel})`);
        if (payload.grabEtaMins !== undefined) parts.push(`· ETA ${payload.grabEtaMins}m`);

        await insertSupabaseSystemMessage(lobbyId, `${parts.join(' ')}.`, null, token);
        return sendMutated({ ok: true });
      }

      case 'extend-activity': {
        const lobbyId = body.lobbyId?.trim();
        if (!lobbyId) return sendJson(res, 400, { error: 'Missing lobbyId.' });
        const lobby = await col.findOne({ _id: lobbyId });
        if (!lobby) return sendJson(res, 404, { error: 'Ride lobby not found.' });
        if (lobby.hostId !== profile.id) {
          return sendJson(res, 403, { error: 'Only the host can extend lobby activity.' });
        }

        await col.updateOne({ _id: lobbyId }, { $set: { lastActivityAt: nowIso } });
        await insertSupabaseSystemMessage(
          lobbyId,
          `${profile.fullName.split(' ')[0]} kept the ride open for another 15 minutes.`,
          profile.id,
          token
        );
        return sendMutated({ ok: true });
      }

      case 'report-stop': {
        const stopId = body.stopId?.trim();
        const direction = body.direction === 'from_apu' ? 'from_apu' : 'to_apu';
        const status = body.pulseStatus;
        if (
          !stopId ||
          !VALID_STOP_IDS.has(stopId) ||
          !status ||
          !['packed', 'delayed', 'no_bus'].includes(status)
        ) {
          return sendJson(res, 400, { error: 'Invalid bus stop report.' });
        }

        // Server-side 10-minute cooldown per student + stop + direction (cannot be bypassed by clearing localStorage)
        const pulseCooldownSince = new Date(Date.now() - 10 * 60_000).toISOString();
        const recentReport = await stopReports.findOne({
          userId: profile.id,
          stopId,
          direction,
          createdAt: { $gte: pulseCooldownSince },
        });
        if (recentReport) {
          return sendJson(res, 429, {
            error: 'You already shared a bus alert for this stop recently. Try again in a few minutes.',
          });
        }

        const id = crypto.randomUUID();
        const doc: MongoStopReport = {
          _id: id,
          stopId,
          direction,
          userId: profile.id,
          status,
          createdAt: nowIso,
          expiresAt: new Date(Date.now() + 15 * 60_000),
        };
        await stopReports.insertOne(doc);
        return sendMutated({ ok: true, id });
      }

      case 'submit-fare-quote': {
        const q = body.quote;
        const safeFare = clampFareRm(q?.fareRm);
        if (!q?.stopId || !VALID_STOP_IDS.has(q.stopId) || safeFare === null) {
          return sendJson(res, 400, { error: 'Invalid fare quote.' });
        }
        const prov = normalizeProvider(q.rideProvider);
        const dir: Direction = q.direction === 'from_apu' ? 'from_apu' : 'to_apu';

        // Server-side 2-minute anti-spam cooldown per student + stop + ride app
        const quoteCooldownSince = new Date(Date.now() - 2 * 60_000).toISOString();
        const recentQuote = await fareQuotes.findOne({
          userId: profile.id,
          stopId: q.stopId,
          direction: dir,
          rideProvider: prov,
          createdAt: { $gte: quoteCooldownSince },
        });
        if (recentQuote) {
          return sendJson(res, 429, {
            error: 'You just spotted a fare for this app. Please wait 2 minutes before updating again.',
          });
        }

        const id = crypto.randomUUID();
        const doc: MongoFareQuote = {
          _id: id,
          stopId: q.stopId,
          direction: dir,
          rideProvider: prov,
          vehicleType: q.vehicleType === 'grab_6' ? 'grab_6' : 'grab_4',
          fareRm: safeFare,
          userId: profile.id,
          reporterName: profile.fullName,
          createdAt: nowIso,
          expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
        };
        await fareQuotes.insertOne(doc);
        return sendMutated({
          quote: {
            id: doc._id,
            stopId: doc.stopId,
            direction: doc.direction,
            rideProvider: doc.rideProvider,
            vehicleType: doc.vehicleType,
            fareRm: doc.fareRm,
            userId: doc.userId,
            reporterName: doc.reporterName,
            createdAt: doc.createdAt,
          },
        });
      }

      case 'cancel': {
        const lobbyId = body.lobbyId?.trim();
        if (!lobbyId) return sendJson(res, 400, { error: 'Missing lobbyId.' });
        const lobby = await col.findOne({ _id: lobbyId });
        if (!lobby) return sendJson(res, 404, { error: 'Ride lobby not found.' });
        if (lobby.hostId !== profile.id) {
          return sendJson(res, 403, { error: 'Only the host can cancel this ride.' });
        }

        await Promise.all([
          col.deleteOne({ _id: lobbyId }),
          purgeContentfulLobbyAssets(lobbyId, collectLobbyMediaUrls(lobby)),
          purgeSupabaseLobbyMessages(lobbyId, token),
          deleteSupabaseLobbyMembers(lobbyId),
        ]);

        return sendMutated({ ok: true });
      }

      default:
        return sendJson(res, 400, { error: `Unknown rides action: ${String(body.action)}` });
    }
  } catch (err) {
    const rawMessage = err instanceof Error ? err.message : '';
    if (rawMessage === 'MONGODB_NOT_CONFIGURED') {
      return sendJson(res, 503, { error: 'MONGODB_NOT_CONFIGURED' });
    }
    if (/SSL alert number 80|tlsv1 alert internal error/i.test(rawMessage)) {
      globalMongo.__fairshareMongoPromise = undefined;
      console.error('[FairShare] MongoDB TLS alert 80:', err);
      return sendJson(res, 503, {
        error: 'Ride database connection was blocked. Please try again shortly.',
      });
    }
    console.error('[FairShare] /api/rides error:', err);
    return sendJson(res, 500, { error: 'Something went wrong processing your ride request.' });
  }
}
