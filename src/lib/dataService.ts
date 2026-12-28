import type { RealtimeChannel } from '@supabase/supabase-js';
import { isSupabaseConfigured, supabase } from './supabase';
import { createInitialDemoState } from './demoSeed';
import { getRideProvider, normalizeRideProvider } from '../data/providers';
import { cleanupLobbyMedia, uploadFairShareMedia } from './mediaService';
import { mongoRidesGet, mongoRidesPost, mongoRidesPublicGet } from './mongoRidesClient';
import {
  calculateFareBreakdown,
  generateShortCode,
  getInitials,
  isPhotoVerified,
  isValidApuEmail,
  isValidTpNumber,
  normalizeTpNumber,
} from './utils';
import type {
  CreateLobbyInput,
  Direction,
  FareSpotQuote,
  Gender,
  LobbyStatus,
  PublicOpenLobby,
  RideLobby,
  RideMessage,
  RideParticipant,
  RideProvider,
  StopFareStat,
  StopPulseStatus,
  StopReport,
  StudentProfile,
  UpdateLobbyBookingInput,
  VehicleType,
} from '../types';

const DEMO_STORAGE_KEY = 'fairshare_demo_state_v1';
const DEMO_USER_KEY = 'fairshare_demo_user_v1';
const JOIN_COOLDOWN_KEY = 'fairshare_join_cooldown_v1';
const LOCAL_FARE_QUOTES_KEY = 'fairshare_fare_quotes_v1';
const LATE_CANCEL_COOLDOWN_MINS = 15;

function loadLocalFareQuotes(): FareSpotQuote[] {
  try {
    const raw = localStorage.getItem(LOCAL_FARE_QUOTES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as FareSpotQuote[]) : [];
  } catch {
    return [];
  }
}

function saveLocalFareQuotes(quotes: FareSpotQuote[]) {
  try {
    localStorage.setItem(LOCAL_FARE_QUOTES_KEY, JSON.stringify(quotes.slice(0, 120)));
  } catch {
    // Ignore storage quota issues
  }
}

function getLocalCooldownUntil(userId: string): number | null {
  try {
    const raw = localStorage.getItem(JOIN_COOLDOWN_KEY);
    if (!raw) return null;
    const map = JSON.parse(raw) as Record<string, number>;
    const ts = map[userId];
    if (!ts || ts <= Date.now()) return null;
    return ts;
  } catch {
    return null;
  }
}

function setLocalCooldown(userId: string, minutes: number): number {
  const until = Date.now() + minutes * 60_000;
  try {
    const raw = localStorage.getItem(JOIN_COOLDOWN_KEY);
    const map = raw ? (JSON.parse(raw) as Record<string, number>) : {};
    map[userId] = until;
    localStorage.setItem(JOIN_COOLDOWN_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage issues
  }
  return until;
}

export function getActiveJoinCooldownUntil(user: StudentProfile | null | undefined): number | null {
  if (!user) return null;
  const localTs = getLocalCooldownUntil(user.id);
  const remoteTs = user.joinCooldownUntil ? new Date(user.joinCooldownUntil).getTime() : null;
  const now = Date.now();
  const validLocal = localTs && localTs > now ? localTs : null;
  const validRemote = remoteTs && Number.isFinite(remoteTs) && remoteTs > now ? remoteTs : null;
  if (validLocal && validRemote) return Math.max(validLocal, validRemote);
  return validLocal ?? validRemote;
}

interface DemoStore {
  lobbies: RideLobby[];
  messages: Record<string, RideMessage[]>;
  reports: StopReport[];
  fareQuotes?: FareSpotQuote[];
}

type Listener = () => void;
const demoListeners = new Set<Listener>();
let activeLiveChannel: RealtimeChannel | null = null;
let liveBroadcastTimer: ReturnType<typeof setTimeout> | null = null;

function clearLiveBroadcastTimer(): void {
  if (liveBroadcastTimer !== null) {
    clearTimeout(liveBroadcastTimer);
    liveBroadcastTimer = null;
  }
}

function notifyRidesChanged(): void {
  if (!activeLiveChannel) return;
  clearLiveBroadcastTimer();
  liveBroadcastTimer = setTimeout(() => {
    liveBroadcastTimer = null;
    if (!activeLiveChannel) return;
    void activeLiveChannel.send({
      type: 'broadcast',
      event: 'rides_changed',
      payload: { ts: Date.now() },
    });
  }, 300);
}

function notifyDemoListeners() {
  demoListeners.forEach((fn) => fn());
}

function loadDemoStore(): DemoStore {
  try {
    const raw = localStorage.getItem(DEMO_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as DemoStore;
      if (Array.isArray(parsed.lobbies) && parsed.messages && Array.isArray(parsed.reports)) {
        return parsed;
      }
    }
  } catch {
    // Fallback to fresh seed
  }
  const seeded = createInitialDemoState();
  saveDemoStore(seeded);
  return seeded;
}

function saveDemoStore(store: DemoStore) {
  try {
    localStorage.setItem(DEMO_STORAGE_KEY, JSON.stringify(store));
  } catch {
    // Ignore quota issues in private browsing
  }
  notifyDemoListeners();
}

function loadDemoUser(): StudentProfile | null {
  try {
    const raw = localStorage.getItem(DEMO_USER_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StudentProfile>;
    if (!parsed.id || !parsed.email) return null;
    return {
      id: parsed.id,
      email: parsed.email,
      fullName: parsed.fullName ?? 'APU Student',
      tpNumber: parsed.tpNumber ?? 'TP000000',
      gender: parsed.gender ?? 'prefer_not',
      photoVerified: isPhotoVerified(
        parsed.photoVerified ?? (parsed as { avatarUrl?: string }).avatarUrl
      ),
      phoneNumber: parsed.phoneNumber ?? '',
      paymentHandle: parsed.paymentHandle ?? '',
      ridesCompleted: Number(parsed.ridesCompleted ?? 0),
      totalSavedRm: Number(parsed.totalSavedRm ?? 0),
      lateCancels: Number(parsed.lateCancels ?? 0),
      unpaidFlags: Number(parsed.unpaidFlags ?? 0),
      joinCooldownUntil: parsed.joinCooldownUntil ?? null,
    };
  } catch {
    return null;
  }
}

function saveDemoUser(profile: StudentProfile | null) {
  try {
    if (profile) {
      localStorage.setItem(DEMO_USER_KEY, JSON.stringify(profile));
    } else {
      localStorage.removeItem(DEMO_USER_KEY);
    }
  } catch {
    // Ignore storage issues
  }
}

// ============================================================================
// Mapping helpers for Supabase rows
// ============================================================================

interface DbProfile {
  id: string;
  email: string;
  full_name: string;
  tp_number: string;
  gender: Gender;
  photo_verified?: boolean | null;
  avatar_url?: string | null;
  phone_number?: string | null;
  payment_handle: string | null;
  rides_completed: number;
  total_saved_rm: number;
  late_cancels?: number | null;
  unpaid_flags?: number | null;
  join_cooldown_until?: string | null;
}

function mapProfile(row: DbProfile): StudentProfile {
  return {
    id: row.id,
    email: row.email,
    fullName: row.full_name,
    tpNumber: row.tp_number,
    gender: row.gender,
    photoVerified:
      row.photo_verified !== undefined && row.photo_verified !== null
        ? Boolean(row.photo_verified)
        : isPhotoVerified(row.avatar_url),
    phoneNumber: row.phone_number ?? '',
    paymentHandle: row.payment_handle ?? '',
    ridesCompleted: Number(row.rides_completed ?? 0),
    totalSavedRm: Number(row.total_saved_rm ?? 0),
    lateCancels: Number(row.late_cancels ?? 0),
    unpaidFlags: Number(row.unpaid_flags ?? 0),
    joinCooldownUntil: row.join_cooldown_until ?? null,
  };
}

// ============================================================================
// Public Data Service API (works transparently in Live Supabase & Demo Mode)
// ============================================================================

export const dataService = {
  isLiveMode(): boolean {
    return isSupabaseConfigured && supabase !== null;
  },

  async getCurrentUser(): Promise<StudentProfile | null> {
    if (!this.isLiveMode() || !supabase) {
      return loadDemoUser();
    }

    const {
      data: { session },
    } = await supabase.auth.getSession();
    if (!session?.user) return null;

    const { data, error } = await supabase
      .from('profiles')
      .select('*')
      .eq('id', session.user.id)
      .maybeSingle();

    if (error || !data) return null;
    return mapProfile(data as DbProfile);
  },

  async signUpStudent(params: {
    email: string;
    password: string;
    fullName: string;
    tpNumber: string;
    gender: Gender;
    paymentHandle: string;
  }): Promise<{ profile: StudentProfile | null; needsEmailConfirmation?: boolean }> {
    const email = params.email.trim().toLowerCase();
    const tpNumber = normalizeTpNumber(params.tpNumber);
    const fullName = params.fullName.trim();
    const paymentHandle = params.paymentHandle.trim();

    if (!isValidApuEmail(email)) {
      throw new Error('Please use your official APU email (@mail.apu.edu.my or @apu.edu.my).');
    }
    if (!isValidTpNumber(tpNumber)) {
      throw new Error('Enter a valid APU TP number (e.g. TP068412).');
    }
    if (params.password.length < 8) {
      throw new Error('Password must be at least 8 characters.');
    }

    if (!this.isLiveMode() || !supabase) {
      const profile: StudentProfile = {
        id: `demo-user-${Date.now()}`,
        email,
        fullName,
        tpNumber,
        gender: params.gender,
        photoVerified: false,
        phoneNumber: '',
        paymentHandle,
        ridesCompleted: 3,
        totalSavedRm: 27.5,
      };
      saveDemoUser(profile);
      return { profile };
    }

    const { data: authData, error: authError } = await supabase.auth.signUp({
      email,
      password: params.password,
      options: {
        data: {
          full_name: fullName,
          tp_number: tpNumber,
          gender: params.gender,
          payment_handle: paymentHandle,
        },
      },
    });

    if (authError) throw new Error(authError.message);
    if (!authData.user) {
      throw new Error('Could not create account. Please try again.');
    }

    if (!authData.session) {
      return { profile: null, needsEmailConfirmation: true };
    }

    const { data: profileRow, error: profileError } = await supabase
      .from('profiles')
      .upsert({
        id: authData.user.id,
        email,
        full_name: fullName,
        tp_number: tpNumber,
        gender: params.gender,
        payment_handle: paymentHandle,
      })
      .select('*')
      .single();

    if (profileError) throw new Error(profileError.message);
    return { profile: mapProfile(profileRow as DbProfile) };
  },

  async signInStudent(params: {
    email: string;
    password: string;
  }): Promise<StudentProfile> {
    const email = params.email.trim().toLowerCase();
    if (!isValidApuEmail(email)) {
      throw new Error('Only @mail.apu.edu.my or @apu.edu.my emails are allowed.');
    }

    if (!this.isLiveMode() || !supabase) {
      const existing = loadDemoUser();
      if (existing && existing.email.toLowerCase() === email) {
        return existing;
      }
      const tpMatch = email.match(/(tp\d{6})/i);
      const profile: StudentProfile = {
        id: `demo-user-${Date.now()}`,
        email,
        fullName: tpMatch ? `APU Student (${tpMatch[1].toUpperCase()})` : 'APU Student',
        tpNumber: tpMatch ? tpMatch[1].toUpperCase() : 'TP074102',
        gender: 'prefer_not',
        photoVerified: false,
        phoneNumber: '',
        paymentHandle: 'DuitNow: 012-889 4412',
        ridesCompleted: 5,
        totalSavedRm: 44.0,
      };
      saveDemoUser(profile);
      return profile;
    }

    const { data, error } = await supabase.auth.signInWithPassword({
      email,
      password: params.password,
    });
    if (error) throw new Error(error.message);
    if (!data.user) throw new Error('Sign-in failed.');

    const { data: existingProfile } = await supabase
      .from('profiles')
      .select('*')
      .eq('id', data.user.id)
      .maybeSingle();

    if (existingProfile) {
      return mapProfile(existingProfile as DbProfile);
    }

    // Create profile from auth metadata if email confirmation happened earlier
    const meta = data.user.user_metadata ?? {};
    const tpFromEmail = email.match(/(tp\d{6})/i)?.[1]?.toUpperCase() ?? 'TP000000';
    const { data: created, error: createErr } = await supabase
      .from('profiles')
      .insert({
        id: data.user.id,
        email,
        full_name: (meta.full_name as string) || 'APU Student',
        tp_number: normalizeTpNumber((meta.tp_number as string) || tpFromEmail),
        gender: (meta.gender as Gender) || 'prefer_not',
        payment_handle: (meta.payment_handle as string) || '',
      })
      .select('*')
      .single();

    if (createErr) throw new Error(createErr.message);
    return mapProfile(created as DbProfile);
  },

  async signInAsDemoStudent(preset: 'male' | 'female' = 'male'): Promise<StudentProfile> {
    const profile: StudentProfile =
      preset === 'female'
        ? {
            id: 'demo-me-female',
            email: 'tp074820@mail.apu.edu.my',
            fullName: 'Aina Sofea',
            tpNumber: 'TP074820',
            gender: 'female',
            photoVerified: false,
            phoneNumber: '018-774 2219',
            paymentHandle: 'DuitNow / TnG: 018-774 2219',
            ridesCompleted: 8,
            totalSavedRm: 73.5,
          }
        : {
            id: 'demo-me-male',
            email: 'tp074518@mail.apu.edu.my',
            fullName: 'Kaushik Reddy',
            tpNumber: 'TP074518',
            gender: 'male',
            photoVerified: false,
            phoneNumber: '012-604 8819',
            paymentHandle: 'DuitNow / TnG: 012-604 8819',
            ridesCompleted: 12,
            totalSavedRm: 108.75,
          };
    saveDemoUser(profile);
    return profile;
  },

  async signOut(): Promise<void> {
    if (!this.isLiveMode() || !supabase) {
      saveDemoUser(null);
      return;
    }
    await supabase.auth.signOut();
  },

  async updateProfile(
    userId: string,
    updates: Partial<
      Pick<StudentProfile, 'fullName' | 'paymentHandle' | 'photoVerified' | 'phoneNumber'>
    >
  ): Promise<StudentProfile> {
    const nextPhotoVerified =
      updates.photoVerified !== undefined ? Boolean(updates.photoVerified) : undefined;

    if (!this.isLiveMode() || !supabase) {
      const current = loadDemoUser();
      if (!current) throw new Error('Not signed in');
      const next = {
        ...current,
        ...updates,
        ...(nextPhotoVerified !== undefined ? { photoVerified: nextPhotoVerified } : {}),
      };
      saveDemoUser(next);
      // Sync participant display details inside demo lobbies
      const store = loadDemoStore();
      store.lobbies = store.lobbies.map((l) => ({
        ...l,
        participants: l.participants.map((p) =>
          p.userId === userId
            ? {
                ...p,
                fullName: next.fullName,
                paymentHandle: next.paymentHandle,
                photoVerified: Boolean(next.photoVerified),
                phoneNumber: '',
                hasSelfieBadge: Boolean(next.photoVerified),
              }
            : p
        ),
      }));
      saveDemoStore(store);
      return next;
    }

    const paymentHandleToStore =
      updates.paymentHandle && updates.paymentHandle.startsWith('data:image/')
        ? await uploadFairShareMedia(updates.paymentHandle, { kind: 'qr' })
        : updates.paymentHandle;

    const { data, error } = await supabase
      .from('profiles')
      .update({
        ...(updates.fullName !== undefined ? { full_name: updates.fullName } : {}),
        ...(paymentHandleToStore !== undefined
          ? { payment_handle: paymentHandleToStore }
          : {}),
        ...(nextPhotoVerified !== undefined ? { photo_verified: nextPhotoVerified } : {}),
        ...(updates.phoneNumber !== undefined ? { phone_number: updates.phoneNumber } : {}),
      })
      .eq('id', userId)
      .select('*')
      .single();

    if (error) throw new Error(error.message);
    return mapProfile(data as DbProfile);
  },

  async syncProfileRideStats(
    userId: string,
    ridesCompleted: number,
    totalSavedRm: number
  ): Promise<void> {
    const safeTrips = Math.max(0, Math.floor(ridesCompleted));
    const safeSaved = Math.max(0, Number(totalSavedRm.toFixed(2)));
    if (!this.isLiveMode() || !supabase) {
      const current = loadDemoUser();
      if (current && current.id === userId) {
        saveDemoUser({
          ...current,
          ridesCompleted: Math.max(current.ridesCompleted, safeTrips),
          totalSavedRm: Math.max(current.totalSavedRm, safeSaved),
        });
      }
      return;
    }
    try {
      await supabase
        .from('profiles')
        .update({
          rides_completed: safeTrips,
          total_saved_rm: safeSaved,
        })
        .eq('id', userId);
    } catch {
      // Best-effort sync
    }
  },

  async fetchLobbies(): Promise<RideLobby[]> {
    if (!this.isLiveMode() || !supabase) {
      return loadDemoStore().lobbies;
    }

    // Prefer MongoDB (/api/rides) when configured; gracefully fall back to Supabase locally
    const mongoRes = await mongoRidesGet<{ lobbies: RideLobby[] }>('action=list');
    if (mongoRes.available) {
      return mongoRes.data.lobbies;
    }

    // Lightweight metadata query: omit heavy base64 columns & private phone_number from the list feed.
    // Heavy media is loaded on-demand only for the single lobby the user opens via fetchLobbyMedia().
    // Try selecting with optional reliability columns (late_cancels, unpaid_flags, unpaid_flagged);
    // gracefully fall back if the latest SQL migration hasn't been run yet.
    const primaryRes = await supabase
      .from('ride_lobbies')
      .select(
        `
        id,
        short_code,
        host_id,
        stop_id,
        direction,
        ride_provider,
        vehicle_type,
        max_seats,
        gender_preference,
        departure_label,
        meeting_point,
        status,
        estimated_fare_rm,
        actual_fare_rm,
        toll_rm,
        grab_plate,
        grab_car_model,
        grab_eta_mins,
        created_at,
          ride_participants (
            id,
            lobby_id,
            user_id,
            is_host,
            is_ready,
            has_paid,
            unpaid_flagged,
            joined_at
          )
      `
      )
      .in('status', ['open', 'ready', 'booked', 'on_the_way', 'completed'])
      .order('created_at', { ascending: false })
      .limit(30);

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let data: any[] | null = primaryRes.data;
    let error = primaryRes.error;

    if (error) {
      const fallbackRes = await supabase
        .from('ride_lobbies')
        .select(
          `
          id,
          short_code,
          host_id,
          stop_id,
          direction,
          ride_provider,
          vehicle_type,
          max_seats,
          gender_preference,
          departure_label,
          meeting_point,
          status,
          estimated_fare_rm,
          actual_fare_rm,
          toll_rm,
          grab_plate,
          grab_car_model,
          grab_eta_mins,
          created_at,
          ride_participants (
            id,
            lobby_id,
            user_id,
            is_host,
            is_ready,
            has_paid,
            joined_at
          )
        `
        )
        .in('status', ['open', 'ready', 'booked', 'on_the_way', 'completed'])
        .order('created_at', { ascending: false })
        .limit(30);
      data = fallbackRes.data;
      error = fallbackRes.error;
    }

    if (error) throw new Error(error.message);

    const participantUserIds = Array.from(
      new Set(
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        (data ?? []).flatMap((row: any) =>
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          (row.ride_participants ?? []).map((p: any) => p.user_id).filter(Boolean)
        )
      )
    );
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const publicProfilesById = new Map<string, any>();
    if (participantUserIds.length > 0) {
      const { data: pubRows } = await supabase
        .from('profiles_public')
        .select(
          'id, full_name, tp_number, gender, photo_verified, rides_completed, late_cancels, unpaid_flags'
        )
        .in('id', participantUserIds);
      for (const pr of pubRows ?? []) {
        publicProfilesById.set(pr.id, pr);
      }
    }

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return (data ?? []).map((row: any): RideLobby => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const participants: RideParticipant[] = (row.ride_participants ?? []).map((p: any) => {
        const prof = publicProfilesById.get(p.user_id);
        return {
          id: p.id,
          lobbyId: p.lobby_id,
          userId: p.user_id,
          fullName: prof?.full_name ?? 'APU Student',
          tpNumber: prof?.tp_number ?? 'TP000000',
          gender: prof?.gender ?? 'prefer_not',
          photoVerified: Boolean(prof?.photo_verified),
          // Phone numbers are strictly private and never exposed to other riders
          phoneNumber: '',
          paymentHandle: '',
          isHost: Boolean(p.is_host),
          isReady: Boolean(p.is_ready),
          hasPaid: Boolean(p.has_paid),
          paymentReceiptUrl: '',
          ridesCompleted: Number(prof?.rides_completed ?? 0),
          lateCancels: Number(prof?.late_cancels ?? 0),
          unpaidFlags: Number(prof?.unpaid_flags ?? 0),
          unpaidFlagged: Boolean(p.unpaid_flagged),
          joinedAt: p.joined_at,
        };
      });
      participants.sort((a, b) => Number(b.isHost) - Number(a.isHost));

      return {
        id: row.id,
        shortCode: row.short_code,
        hostId: row.host_id,
        stopId: row.stop_id,
        direction: row.direction,
        rideProvider: normalizeRideProvider(row.ride_provider),
        vehicleType: row.vehicle_type,
        maxSeats: row.max_seats,
        genderPreference: row.gender_preference,
        departureLabel: row.departure_label,
        meetingPoint: row.meeting_point,
        status: row.status,
        estimatedFareRm: Number(row.estimated_fare_rm),
        actualFareRm: row.actual_fare_rm !== null ? Number(row.actual_fare_rm) : null,
        tollRm: Number(row.toll_rm ?? 0),
        fareScreenshotUrl: '',
        grabPlate: row.grab_plate ?? '',
        grabCarModel: row.grab_car_model ?? '',
        grabEtaMins: row.grab_eta_mins !== null ? Number(row.grab_eta_mins) : null,
        createdAt: row.created_at,
        lastActivityAt: row.last_activity_at ?? row.created_at,
        participants,
      };
    });
  },

  /**
   * Fetches heavy base64 media (fare screenshot, host payment QR, and participant payment receipts)
   * ONLY for the single lobby the user currently has open.
   */
  async fetchLobbyMedia(lobbyId: string): Promise<{
    fareScreenshotUrl: string;
    hostPaymentHandle: string;
    receiptsByUserId: Record<string, string>;
    selfieVerifiedByUserId: Record<string, boolean>;
    lastActivityAt?: string;
  }> {
    if (!this.isLiveMode() || !supabase) {
      const lobby = loadDemoStore().lobbies.find((l) => l.id === lobbyId);
      if (!lobby) {
        return {
          fareScreenshotUrl: '',
          hostPaymentHandle: '',
          receiptsByUserId: {},
          selfieVerifiedByUserId: {},
        };
      }
      const host = lobby.participants.find((p) => p.isHost);
      const receiptsByUserId: Record<string, string> = {};
      const selfieVerifiedByUserId: Record<string, boolean> = {};
      for (const p of lobby.participants) {
        if (p.paymentReceiptUrl) receiptsByUserId[p.userId] = p.paymentReceiptUrl;
        if (p.hasSelfieBadge || Boolean(p.photoVerified)) {
          selfieVerifiedByUserId[p.userId] = true;
        }
      }
      return {
        fareScreenshotUrl: lobby.fareScreenshotUrl ?? '',
        hostPaymentHandle: host?.paymentHandle ?? '',
        receiptsByUserId,
        selfieVerifiedByUserId,
        lastActivityAt: lobby.lastActivityAt,
      };
    }

    try {
      const mongoRes = await mongoRidesGet<{
        fareScreenshotUrl: string;
        hostPaymentHandle: string;
        receiptsByUserId: Record<string, string>;
        selfieVerifiedByUserId: Record<string, boolean>;
        lastActivityAt?: string;
      }>(`action=media&lobbyId=${encodeURIComponent(lobbyId)}`);
      if (mongoRes.available) {
        return mongoRes.data;
      }
    } catch (err) {
      if (err instanceof Error && /not found/i.test(err.message)) {
        return {
          fareScreenshotUrl: '',
          hostPaymentHandle: '',
          receiptsByUserId: {},
          selfieVerifiedByUserId: {},
        };
      }
      throw err;
    }

    // Try selecting with optional payment_receipt_url & last_activity_at; gracefully fall back if not yet migrated
    let queryRes = await supabase
      .from('ride_lobbies')
      .select(
        `
        fare_screenshot_url,
        host_id,
        last_activity_at,
        ride_participants (
          user_id,
          is_host,
          payment_receipt_url
        )
      `
      )
      .eq('id', lobbyId)
      .maybeSingle();

    if (queryRes.error) {
      queryRes = await supabase
        .from('ride_lobbies')
        .select(
          `
          fare_screenshot_url,
          host_id,
          ride_participants (
            user_id,
            is_host
          )
        `
        )
        .eq('id', lobbyId)
        .maybeSingle();
    }

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const row = queryRes.data as any;
    if (!row) {
      return {
        fareScreenshotUrl: '',
        hostPaymentHandle: '',
        receiptsByUserId: {},
        selfieVerifiedByUserId: {},
      };
    }

    const mediaUserIds = Array.from(
      new Set(
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        (row.ride_participants ?? []).map((p: any) => p.user_id).filter(Boolean)
      )
    );
    const verifiedById = new Map<string, boolean>();
    if (mediaUserIds.length > 0) {
      const { data: pubRows } = await supabase
        .from('profiles_public')
        .select('id, photo_verified')
        .in('id', mediaUserIds);
      for (const pr of pubRows ?? []) {
        verifiedById.set(pr.id, Boolean(pr.photo_verified));
      }
    }

    let hostPaymentHandle = '';
    const {
      data: { session },
    } = await supabase.auth.getSession();
    if (session?.user?.id && session.user.id === row.host_id) {
      const { data: ownHost } = await supabase
        .from('profiles')
        .select('payment_handle')
        .eq('id', session.user.id)
        .maybeSingle();
      hostPaymentHandle = ownHost?.payment_handle ?? '';
    }

    const receiptsByUserId: Record<string, string> = {};
    const selfieVerifiedByUserId: Record<string, boolean> = {};
    for (const p of row.ride_participants ?? []) {
      if (p.payment_receipt_url) {
        receiptsByUserId[p.user_id] = p.payment_receipt_url;
      }
      if (verifiedById.get(p.user_id)) {
        selfieVerifiedByUserId[p.user_id] = true;
      }
    }

    return {
      fareScreenshotUrl: row.fare_screenshot_url ?? '',
      hostPaymentHandle,
      receiptsByUserId,
      selfieVerifiedByUserId,
      lastActivityAt: row.last_activity_at ?? undefined,
    };
  },

  async createLobby(
    user: StudentProfile,
    input: CreateLobbyInput
  ): Promise<RideLobby> {
    const maxSeats = input.vehicleType === 'grab_6' ? 6 : 4;
    const providerMeta = getRideProvider(input.rideProvider);
    if (input.genderPreference === 'ladies_only' && user.gender !== 'female') {
      throw new Error('Only students with Female selected in profile can host a Ladies-Only ride.');
    }

    if (!this.isLiveMode() || !supabase) {
      const store = loadDemoStore();
      const id = `lobby-${Date.now()}`;
      const shortCode = generateShortCode();
      const now = new Date().toISOString();
      const newLobby: RideLobby = {
        id,
        shortCode,
        hostId: user.id,
        stopId: input.stopId,
        direction: input.direction,
        rideProvider: providerMeta.id,
        vehicleType: input.vehicleType,
        maxSeats,
        genderPreference: input.genderPreference,
        departureLabel: input.departureLabel,
        meetingPoint: input.meetingPoint.trim(),
        status: 'open',
        estimatedFareRm: input.estimatedFareRm,
        actualFareRm: null,
        tollRm: 0,
        fareScreenshotUrl: input.fareScreenshotUrl ?? '',
        grabPlate: '',
        grabCarModel: '',
        grabEtaMins: null,
        createdAt: now,
        lastActivityAt: now,
        participants: [
          {
            id: `part-${Date.now()}`,
            lobbyId: id,
            userId: user.id,
            fullName: user.fullName,
            tpNumber: user.tpNumber,
            gender: user.gender,
            photoVerified: false,
            // Phone numbers are strictly private and never exposed on lobby participants
            phoneNumber: '',
            paymentHandle: user.paymentHandle,
            isHost: true,
            isReady: true,
            hasPaid: true,
            ridesCompleted: user.ridesCompleted,
            lateCancels: user.lateCancels ?? 0,
            unpaidFlags: user.unpaidFlags ?? 0,
            unpaidFlagged: false,
            hasSelfieBadge: isPhotoVerified(user.photoVerified),
            joinedAt: now,
          },
        ],
      };
      store.lobbies.unshift(newLobby);
      store.messages[id] = [
        {
          id: `msg-${Date.now()}`,
          lobbyId: id,
          userId: null,
          senderName: 'FairShare',
          body: `${user.fullName} opened a ${maxSeats}-seater ${providerMeta.name} lobby. Share the QR code with students at the bus stop!`,
          isSystem: true,
          createdAt: now,
        },
      ];
      saveDemoStore(store);
      return newLobby;
    }

    // Prefer MongoDB (/api/rides) for ride records + Contentful for fare screenshot
    const preLobbyId =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : undefined;
    const uploadedFareForMongo = input.fareScreenshotUrl
      ? await uploadFairShareMedia(input.fareScreenshotUrl, {
          kind: 'fare',
          lobbyId: preLobbyId,
        })
      : '';
    const mongoCreate = await mongoRidesPost<{ lobby: RideLobby }>({
      action: 'create',
      input: {
        ...input,
        id: preLobbyId,
        rideProvider: providerMeta.id,
        fareScreenshotUrl: uploadedFareForMongo,
      },
    });
    if (mongoCreate.available) {
      notifyRidesChanged();
      return mongoCreate.data.lobby;
    }

    const shortCode = generateShortCode();
    const { data: lobbyRow, error: lobbyErr } = await supabase
      .from('ride_lobbies')
      .insert({
        short_code: shortCode,
        host_id: user.id,
        stop_id: input.stopId,
        direction: input.direction,
        ride_provider: providerMeta.id,
        vehicle_type: input.vehicleType,
        max_seats: maxSeats,
        gender_preference: input.genderPreference,
        departure_label: input.departureLabel,
        meeting_point: input.meetingPoint.trim(),
        estimated_fare_rm: input.estimatedFareRm,
      })
      .select('*')
      .single();

    if (lobbyErr) throw new Error(lobbyErr.message);

    // Upload fare screenshot to Contentful (falls back to compressed data URL if not configured)
    if (input.fareScreenshotUrl) {
      const storedFareUrl = await uploadFairShareMedia(input.fareScreenshotUrl, {
        kind: 'fare',
        lobbyId: lobbyRow.id,
      });
      await supabase
        .from('ride_lobbies')
        .update({ fare_screenshot_url: storedFareUrl })
        .eq('id', lobbyRow.id);
    }

    const { error: partErr } = await supabase.from('ride_participants').insert({
      lobby_id: lobbyRow.id,
      user_id: user.id,
      is_host: true,
      is_ready: true,
      has_paid: true,
    });

    if (partErr) throw new Error(partErr.message);

    await supabase.from('ride_messages').insert({
      lobby_id: lobbyRow.id,
      user_id: user.id,
      sender_name: 'FairShare',
      body: `${user.fullName} opened a ${maxSeats}-seater ${providerMeta.name} lobby. Share the QR code to fill seats fast!`,
      is_system: true,
    });

    const lobbies = await this.fetchLobbies();
    const created = lobbies.find((l) => l.id === lobbyRow.id);
    if (!created) throw new Error('Lobby created but could not be loaded.');
    return created;
  },

  async joinLobby(user: StudentProfile, lobbyId: string): Promise<void> {
    const cooldownUntil = getActiveJoinCooldownUntil(user);
    if (cooldownUntil) {
      const minsLeft = Math.max(1, Math.ceil((cooldownUntil - Date.now()) / 60_000));
      throw new Error(
        `You’re on a ${minsLeft}-min cooldown after a late cancellation. Please wait before joining another ride.`
      );
    }
    if ((user.unpaidFlags ?? 0) > 0) {
      throw new Error(
        'Your account has an unresolved unpaid fare report. Settle your previous split with the host to unlock joining rides.'
      );
    }

    if (!this.isLiveMode() || !supabase) {
      const store = loadDemoStore();
      const lobby = store.lobbies.find((l) => l.id === lobbyId);
      if (!lobby) throw new Error('Ride lobby not found.');
      if (lobby.participants.some((p) => p.userId === user.id)) return;
      if (lobby.participants.length >= lobby.maxSeats) {
        throw new Error('This ride lobby is already full.');
      }
      if (lobby.genderPreference === 'ladies_only' && user.gender !== 'female') {
        throw new Error('This ride is Ladies Only.');
      }
      if (!['open', 'ready'].includes(lobby.status)) {
        throw new Error('This ride is no longer accepting new riders.');
      }

      const now = new Date().toISOString();
      lobby.participants.push({
        id: `part-${Date.now()}`,
        lobbyId: lobby.id,
        userId: user.id,
        fullName: user.fullName,
        tpNumber: user.tpNumber,
        gender: user.gender,
        photoVerified: false,
        phoneNumber: '',
        paymentHandle: user.paymentHandle,
        isHost: false,
        isReady: false,
        hasPaid: false,
        ridesCompleted: user.ridesCompleted,
        lateCancels: user.lateCancels ?? 0,
        unpaidFlags: user.unpaidFlags ?? 0,
        unpaidFlagged: false,
        hasSelfieBadge: isPhotoVerified(user.photoVerified),
        joinedAt: now,
      });

      if (lobby.participants.length === lobby.maxSeats && lobby.status === 'open') {
        lobby.status = 'ready';
      }

      store.messages[lobby.id] = [
        ...(store.messages[lobby.id] ?? []),
        {
          id: `msg-${Date.now()}`,
          lobbyId: lobby.id,
          userId: null,
          senderName: 'FairShare',
          body: `${user.fullName} (${user.tpNumber}) joined seat #${lobby.participants.length}.`,
          isSystem: true,
          createdAt: now,
        },
      ];
      saveDemoStore(store);
      return;
    }

    const mongoJoin = await mongoRidesPost<{ ok: boolean }>({
      action: 'join',
      lobbyId,
    });
    if (mongoJoin.available) {
      notifyRidesChanged();
      return;
    }

    const { error } = await supabase.from('ride_participants').insert({
      lobby_id: lobbyId,
      user_id: user.id,
      is_host: false,
      is_ready: false,
      has_paid: false,
    });
    if (error) {
      if (error.code === '23505') return; // Already joined
      throw new Error(error.message);
    }

    await supabase.from('ride_messages').insert({
      lobby_id: lobbyId,
      user_id: user.id,
      sender_name: 'FairShare',
      body: `${user.fullName} (${user.tpNumber}) joined the ride.`,
      is_system: true,
    });
  },

  async leaveLobby(
    user: StudentProfile,
    lobbyId: string,
    options?: { wasReady?: boolean; hadCoRiders?: boolean; lobbyStatus?: LobbyStatus }
  ): Promise<{ appliedCooldownMins?: number }> {
    const isBookedOrActive =
      options?.lobbyStatus === 'booked' || options?.lobbyStatus === 'on_the_way';

    if (!this.isLiveMode() || !supabase) {
      const store = loadDemoStore();
      const idx = store.lobbies.findIndex((l) => l.id === lobbyId);
      if (idx === -1) return {};
      const lobby = store.lobbies[idx];
      const isHost = lobby.hostId === user.id;

      if (!isHost && (lobby.status === 'booked' || lobby.status === 'on_the_way')) {
        throw new Error(
          'This ride is already booked — your seat is locked. Message the host in lobby chat if you have an emergency.'
        );
      }

      const myPart = lobby.participants.find((p) => p.userId === user.id);
      const isLateCancel =
        Boolean(myPart?.isReady) &&
        lobby.participants.length > 1 &&
        ['open', 'ready'].includes(lobby.status);

      const remaining = lobby.participants
        .filter((p) => p.userId !== user.id)
        .sort((a, b) => new Date(a.joinedAt).getTime() - new Date(b.joinedAt).getTime());

      if (remaining.length === 0) {
        lobby.status = 'cancelled';
        store.lobbies = store.lobbies.filter((l) => l.id !== lobbyId);
      } else if (isHost) {
        const nextHost = remaining[0];
        lobby.hostId = nextHost.userId;
        lobby.participants = remaining.map((p) =>
          p.userId === nextHost.userId
            ? { ...p, isHost: true, isReady: true, hasPaid: true }
            : p
        );
        if (lobby.status === 'ready' && lobby.participants.length < lobby.maxSeats) {
          lobby.status = 'open';
        }
        store.messages[lobby.id] = [
          ...(store.messages[lobby.id] ?? []),
          {
            id: `msg-${Date.now()}`,
            lobbyId: lobby.id,
            userId: null,
            senderName: 'FairShare',
            body: `${user.fullName} left the lobby. ${nextHost.fullName} is now the new lobby host.`,
            isSystem: true,
            createdAt: new Date().toISOString(),
          },
        ];
      } else {
        lobby.participants = remaining;
        if (lobby.status === 'ready' && lobby.participants.length < lobby.maxSeats) {
          lobby.status = 'open';
        }
        store.messages[lobby.id] = [
          ...(store.messages[lobby.id] ?? []),
          {
            id: `msg-${Date.now()}`,
            lobbyId: lobby.id,
            userId: null,
            senderName: 'FairShare',
            body: isLateCancel
              ? `${user.fullName} left after marking Ready (15-min cooldown applied).`
              : `${user.fullName} left the lobby.`,
            isSystem: true,
            createdAt: new Date().toISOString(),
          },
        ];
      }
      saveDemoStore(store);

      if (isLateCancel) {
        const until = setLocalCooldown(user.id, LATE_CANCEL_COOLDOWN_MINS);
        const me = loadDemoUser();
        if (me && me.id === user.id) {
          saveDemoUser({
            ...me,
            lateCancels: (me.lateCancels ?? 0) + 1,
            joinCooldownUntil: new Date(until).toISOString(),
          });
        }
        return { appliedCooldownMins: LATE_CANCEL_COOLDOWN_MINS };
      }
      return {};
    }

    const mongoLeave = await mongoRidesPost<{
      outcome?: string;
      lateCancel?: boolean;
    }>({
      action: 'leave',
      lobbyId,
    });
    if (mongoLeave.available) {
      if (mongoLeave.data.outcome === 'cancelled') {
        void cleanupLobbyMedia(lobbyId);
        void supabase.from('ride_messages').delete().eq('lobby_id', lobbyId);
      }
      notifyRidesChanged();
      const shouldApplyCooldown =
        Boolean(mongoLeave.data.lateCancel) ||
        (!isBookedOrActive && Boolean(options?.wasReady) && Boolean(options?.hadCoRiders));
      if (shouldApplyCooldown) {
        setLocalCooldown(user.id, LATE_CANCEL_COOLDOWN_MINS);
        return { appliedCooldownMins: LATE_CANCEL_COOLDOWN_MINS };
      }
      return {};
    }

    const { data: leaveRes, error } = await supabase.rpc('leave_ride_lobby', {
      p_lobby_id: lobbyId,
    });
    if (error) {
      throw new Error(error.message);
    }
    const resObj = (leaveRes ?? {}) as { outcome?: string; late_cancel?: boolean };
    // If last rider left and the lobby was auto-cancelled, delete its temporary Contentful screenshots
    if (resObj.outcome === 'cancelled') {
      void cleanupLobbyMedia(lobbyId);
    }

    const shouldApplyCooldown =
      Boolean(resObj.late_cancel) ||
      (!isBookedOrActive && Boolean(options?.wasReady) && Boolean(options?.hadCoRiders));
    if (shouldApplyCooldown) {
      setLocalCooldown(user.id, LATE_CANCEL_COOLDOWN_MINS);
      return { appliedCooldownMins: LATE_CANCEL_COOLDOWN_MINS };
    }
    return {};
  },

  /**
   * Host removes an unresponsive / flaking co-rider BEFORE booking so nobody books for a ghost seat.
   */
  async removeParticipant(
    lobbyId: string,
    targetUserId: string,
    targetName: string,
    hostUser: StudentProfile
  ): Promise<void> {
    const firstName = targetName.split(' ')[0];
    const hostFirst = hostUser.fullName.split(' ')[0];

    if (!this.isLiveMode() || !supabase) {
      const store = loadDemoStore();
      const lobby = store.lobbies.find((l) => l.id === lobbyId);
      if (!lobby) return;
      if (lobby.hostId !== hostUser.id) {
        throw new Error('Only the lobby host can remove a rider.');
      }
      if (!['open', 'ready'].includes(lobby.status)) {
        throw new Error('Cannot remove riders after the ride has been booked.');
      }
      lobby.participants = lobby.participants.filter((p) => p.userId !== targetUserId);
      if (lobby.status === 'ready' && lobby.participants.length < lobby.maxSeats) {
        lobby.status = 'open';
      }
      store.messages[lobby.id] = [
        ...(store.messages[lobby.id] ?? []),
        {
          id: `msg-${Date.now()}`,
          lobbyId: lobby.id,
          userId: null,
          senderName: 'FairShare',
          body: `${hostFirst} removed ${firstName} from the lobby before booking.`,
          isSystem: true,
          createdAt: new Date().toISOString(),
        },
      ];
      saveDemoStore(store);
      return;
    }

    const mongoRemove = await mongoRidesPost<{ ok: boolean }>({
      action: 'remove-participant',
      lobbyId,
      targetUserId,
    });
    if (mongoRemove.available) {
      notifyRidesChanged();
      return;
    }

    const { error: rpcErr } = await supabase.rpc('remove_ride_participant', {
      p_lobby_id: lobbyId,
      p_target_user_id: targetUserId,
    });
    if (!rpcErr) return;

    // Fallback if latest SQL RPC isn't installed yet
    const { error } = await supabase
      .from('ride_participants')
      .delete()
      .eq('lobby_id', lobbyId)
      .eq('user_id', targetUserId);
    if (error) {
      throw new Error(
        'Could not remove rider. Run the latest schema.sql in Supabase to enable host seat removal.'
      );
    }

    await supabase.from('ride_messages').insert({
      lobby_id: lobbyId,
      user_id: hostUser.id,
      sender_name: 'FairShare',
      body: `${hostFirst} removed ${firstName} from the lobby before booking.`,
      is_system: true,
    });
  },

  /**
   * Host confirms they directly received payment from a co-rider (e.g. saw TnG/DuitNow transfer)
   * and clears any unpaid flag on that seat.
   */
  async confirmPaymentReceived(
    lobbyId: string,
    targetUserId: string,
    targetName: string,
    hostUser: StudentProfile,
    amountRm?: number
  ): Promise<void> {
    const firstName = targetName.split(' ')[0];
    const hostFirst = hostUser.fullName.split(' ')[0];
    const notice =
      amountRm !== undefined
        ? `${hostFirst} confirmed ${firstName}’s payment (RM ${amountRm.toFixed(2)}).`
        : `${hostFirst} confirmed ${firstName}’s payment.`;

    if (!this.isLiveMode() || !supabase) {
      const store = loadDemoStore();
      const lobby = store.lobbies.find((l) => l.id === lobbyId);
      if (!lobby) return;
      lobby.participants = lobby.participants.map((p) =>
        p.userId === targetUserId
          ? {
              ...p,
              hasPaid: true,
              unpaidFlagged: false,
              unpaidFlags: p.unpaidFlagged ? Math.max(0, (p.unpaidFlags ?? 1) - 1) : p.unpaidFlags,
            }
          : p
      );
      store.messages[lobby.id] = [
        ...(store.messages[lobby.id] ?? []),
        {
          id: `msg-${Date.now()}`,
          lobbyId: lobby.id,
          userId: null,
          senderName: 'FairShare',
          body: notice,
          isSystem: true,
          createdAt: new Date().toISOString(),
        },
      ];
      saveDemoStore(store);
      return;
    }

    const mongoConfirm = await mongoRidesPost<{ ok: boolean }>({
      action: 'confirm-paid',
      lobbyId,
      targetUserId,
      amountRm,
    });
    if (mongoConfirm.available) {
      notifyRidesChanged();
      return;
    }

    const { error: rpcErr } = await supabase.rpc('confirm_rider_paid', {
      p_lobby_id: lobbyId,
      p_target_user_id: targetUserId,
    });
    if (!rpcErr) return;

    // Fallback if RPC isn't migrated yet
    const { error } = await supabase
      .from('ride_participants')
      .update({ has_paid: true })
      .eq('lobby_id', lobbyId)
      .eq('user_id', targetUserId);
    if (error) throw new Error(error.message);

    await supabase.from('ride_messages').insert({
      lobby_id: lobbyId,
      user_id: hostUser.id,
      sender_name: 'FairShare',
      body: notice,
      is_system: true,
    });
  },

  /**
   * Host flags a co-rider who did not pay their share after booking/completion.
   * Tied to their verified APU TP number; restricts joining new rides until settled.
   */
  async flagUnpaidParticipant(
    lobbyId: string,
    targetUserId: string,
    targetName: string,
    hostUser: StudentProfile,
    amountRm?: number
  ): Promise<void> {
    const firstName = targetName.split(' ')[0];
    const hostFirst = hostUser.fullName.split(' ')[0];
    const amtText = amountRm !== undefined ? ` (RM ${amountRm.toFixed(2)})` : '';
    const notice = `${hostFirst} reported ${firstName}’s share${amtText} as unpaid. Upload a verified payment receipt to clear this flag.`;

    if (!this.isLiveMode() || !supabase) {
      const store = loadDemoStore();
      const lobby = store.lobbies.find((l) => l.id === lobbyId);
      if (!lobby) return;
      lobby.participants = lobby.participants.map((p) =>
        p.userId === targetUserId
          ? {
              ...p,
              unpaidFlagged: true,
              unpaidFlags: (p.unpaidFlags ?? 0) + (p.unpaidFlagged ? 0 : 1),
            }
          : p
      );
      store.messages[lobby.id] = [
        ...(store.messages[lobby.id] ?? []),
        {
          id: `msg-${Date.now()}`,
          lobbyId: lobby.id,
          userId: null,
          senderName: 'FairShare',
          body: notice,
          isSystem: true,
          createdAt: new Date().toISOString(),
        },
      ];
      saveDemoStore(store);
      return;
    }

    const mongoFlag = await mongoRidesPost<{ ok: boolean }>({
      action: 'flag-unpaid',
      lobbyId,
      targetUserId,
      amountRm,
    });
    if (mongoFlag.available) {
      notifyRidesChanged();
      return;
    }

    const { error: rpcErr } = await supabase.rpc('flag_unpaid_participant', {
      p_lobby_id: lobbyId,
      p_target_user_id: targetUserId,
      p_amount_rm: amountRm ?? null,
    });
    if (!rpcErr) return;

    // Graceful fallback if SQL migration hasn't been run yet: log audit notice in lobby chat
    await supabase.from('ride_messages').insert({
      lobby_id: lobbyId,
      user_id: hostUser.id,
      sender_name: 'FairShare',
      body: notice,
      is_system: true,
    });
  },

  async toggleParticipantFlag(
    lobbyId: string,
    targetUserId: string,
    field: 'isReady' | 'hasPaid',
    value: boolean
  ): Promise<void> {
    if (!this.isLiveMode() || !supabase) {
      const store = loadDemoStore();
      const lobby = store.lobbies.find((l) => l.id === lobbyId);
      if (!lobby) return;
      lobby.participants = lobby.participants.map((p) =>
        p.userId === targetUserId ? { ...p, [field]: value } : p
      );
      saveDemoStore(store);
      return;
    }

    const mongoToggle = await mongoRidesPost<{ ok: boolean }>({
      action: 'toggle-flag',
      lobbyId,
      targetUserId,
      field,
      value,
    });
    if (mongoToggle.available) {
      notifyRidesChanged();
      return;
    }

    const dbField = field === 'isReady' ? 'is_ready' : 'has_paid';
    const updateBody: Record<string, unknown> = { [dbField]: value };
    const { error } = await supabase
      .from('ride_participants')
      .update(updateBody)
      .eq('lobby_id', lobbyId)
      .eq('user_id', targetUserId);
    if (error) throw new Error(error.message);
  },

  async submitPaymentReceipt(
    lobbyId: string,
    targetUserId: string,
    actor: StudentProfile,
    receiptDataUrl: string,
    amountRm?: number
  ): Promise<void> {
    const nowIso = new Date().toISOString();
    const firstName = actor.fullName.split(' ')[0];
    const notice =
      amountRm !== undefined
        ? `${firstName} uploaded a verified payment receipt (RM ${amountRm.toFixed(2)}).`
        : `${firstName} uploaded a verified payment receipt.`;

    if (!this.isLiveMode() || !supabase) {
      const store = loadDemoStore();
      const lobby = store.lobbies.find((l) => l.id === lobbyId);
      if (!lobby) return;
      lobby.participants = lobby.participants.map((p) =>
        p.userId === targetUserId
          ? {
              ...p,
              hasPaid: true,
              paymentReceiptUrl: receiptDataUrl,
              unpaidFlagged: false,
              unpaidFlags: p.unpaidFlagged ? Math.max(0, (p.unpaidFlags ?? 1) - 1) : p.unpaidFlags,
            }
          : p
      );
      lobby.lastActivityAt = nowIso;
      store.messages[lobby.id] = [
        ...(store.messages[lobby.id] ?? []),
        {
          id: `msg-${Date.now()}`,
          lobbyId: lobby.id,
          userId: null,
          senderName: 'FairShare',
          body: notice,
          isSystem: true,
          createdAt: nowIso,
        },
      ];
      saveDemoStore(store);
      return;
    }

    const storedReceiptUrl = await uploadFairShareMedia(receiptDataUrl, {
      kind: 'receipt',
      lobbyId,
    });

    const mongoReceipt = await mongoRidesPost<{ ok: boolean }>({
      action: 'submit-receipt',
      lobbyId,
      targetUserId,
      receiptUrl: storedReceiptUrl,
      amountRm,
    });
    if (mongoReceipt.available) {
      notifyRidesChanged();
      return;
    }

    const { error } = await supabase
      .from('ride_participants')
      .update({
        has_paid: true,
        payment_receipt_url: storedReceiptUrl,
      })
      .eq('lobby_id', lobbyId)
      .eq('user_id', targetUserId);

    if (error) {
      if (error.message.toLowerCase().includes('payment_receipt_url')) {
        throw new Error(
          'Database missing payment_receipt_url column. Run the latest SQL migration in Supabase.'
        );
      }
      throw new Error(error.message);
    }

    // Best-effort clear any unpaid flag if the rider was previously reported for this ride
    void supabase.rpc('resolve_rider_unpaid_flag', {
      p_lobby_id: lobbyId,
      p_target_user_id: targetUserId,
    });

    await supabase.from('ride_messages').insert({
      lobby_id: lobbyId,
      user_id: actor.id,
      sender_name: 'FairShare',
      body: notice,
      is_system: true,
    });
  },

  async updateLobbyBooking(
    lobbyId: string,
    updates: UpdateLobbyBookingInput,
    currentUser?: StudentProfile
  ): Promise<void> {
    if (!this.isLiveMode() || !supabase) {
      const store = loadDemoStore();
      const lobby = store.lobbies.find((l) => l.id === lobbyId);
      if (!lobby) return;

      const prevStatus = lobby.status;
      Object.assign(lobby, updates);
      lobby.lastActivityAt = new Date().toISOString();

      // Update saved RM stats in demo user profile when ride completes
      if (updates.status === 'completed' && prevStatus !== 'completed' && currentUser) {
        const { savingsCurrent } = calculateFareBreakdown(lobby);
        const me = loadDemoUser();
        if (me && me.id === currentUser.id) {
          saveDemoUser({
            ...me,
            ridesCompleted: me.ridesCompleted + 1,
            totalSavedRm: Number((me.totalSavedRm + savingsCurrent).toFixed(2)),
          });
        }
      }

      if (updates.status === 'completed' || updates.status === 'cancelled') {
        // Delete temporary screenshots, receipts & all chat messages once ride ends
        lobby.fareScreenshotUrl = '';
        lobby.participants = lobby.participants.map((p) => ({
          ...p,
          paymentReceiptUrl: '',
        }));
        delete store.messages[lobby.id];
      } else if (updates.status && updates.status !== prevStatus) {
        const providerName = getRideProvider(lobby.rideProvider).name;
        const statusMsgMap: Record<string, string> = {
          ready: `All riders ready — host is about to book ${providerName}!`,
          booked: `${providerName} booked!${lobby.grabPlate ? ` Plate: ${lobby.grabPlate}` : ''}${lobby.grabCarModel ? ` (${lobby.grabCarModel})` : ''}`,
          on_the_way: 'On the way! Remember to settle your split via DuitNow / TnG.',
        };
        const msg = statusMsgMap[updates.status];
        if (msg) {
          store.messages[lobby.id] = [
            ...(store.messages[lobby.id] ?? []),
            {
              id: `msg-${Date.now()}`,
              lobbyId: lobby.id,
              userId: null,
              senderName: 'FairShare',
              body: msg,
              isSystem: true,
              createdAt: new Date().toISOString(),
            },
          ];
        }
      }

      saveDemoStore(store);
      return;
    }

    const isEndingRide = updates.status === 'completed' || updates.status === 'cancelled';

    const uploadedFareUrl =
      !isEndingRide && updates.fareScreenshotUrl !== undefined
        ? await uploadFairShareMedia(updates.fareScreenshotUrl, {
            kind: 'fare',
            lobbyId,
          })
        : undefined;

    const mongoBooking = await mongoRidesPost<{
      ok: boolean;
      isEndingRide?: boolean;
    }>({
      action: 'update-booking',
      lobbyId,
      updates: {
        ...updates,
        ...(uploadedFareUrl !== undefined ? { fareScreenshotUrl: uploadedFareUrl } : {}),
      },
    });
    if (mongoBooking.available) {
      if (isEndingRide) {
        void cleanupLobbyMedia(lobbyId);
        void supabase.from('ride_messages').delete().eq('lobby_id', lobbyId);
      }
      notifyRidesChanged();
      return;
    }

    const dbUpdates: Record<string, unknown> = {};
    if (updates.status !== undefined) dbUpdates.status = updates.status;
    if (updates.rideProvider !== undefined) dbUpdates.ride_provider = updates.rideProvider;
    if (updates.actualFareRm !== undefined) dbUpdates.actual_fare_rm = updates.actualFareRm;
    if (updates.tollRm !== undefined) dbUpdates.toll_rm = updates.tollRm;
    if (isEndingRide) {
      // Wipe temporary fare screenshot reference once ride ends; keep only structured ride record
      dbUpdates.fare_screenshot_url = '';
    } else if (uploadedFareUrl !== undefined) {
      dbUpdates.fare_screenshot_url = uploadedFareUrl;
    }
    if (updates.grabPlate !== undefined) dbUpdates.grab_plate = updates.grabPlate;
    if (updates.grabCarModel !== undefined) dbUpdates.grab_car_model = updates.grabCarModel;
    if (updates.grabEtaMins !== undefined) dbUpdates.grab_eta_mins = updates.grabEtaMins;

    const { error } = await supabase
      .from('ride_lobbies')
      .update(dbUpdates)
      .eq('id', lobbyId);
    if (error) throw new Error(error.message);

    if (isEndingRide) {
      // Auto-delete all temporary screenshots, receipts & lobby chat messages once ride ends
      void cleanupLobbyMedia(lobbyId);
      void supabase
        .from('ride_participants')
        .update({ payment_receipt_url: '' })
        .eq('lobby_id', lobbyId);
      void supabase.from('ride_messages').delete().eq('lobby_id', lobbyId);
    }

    // Best-effort bump of last_activity_at (safe if column isn't migrated yet)
    void supabase
      .from('ride_lobbies')
      .update({ last_activity_at: new Date().toISOString() })
      .eq('id', lobbyId);
  },

  async updateLobbyFareProof(
    lobbyId: string,
    user: StudentProfile,
    payload: {
      fareScreenshotUrl?: string;
      actualFareRm?: number;
      rideProvider?: RideProvider;
      grabPlate?: string;
      grabCarModel?: string;
      grabEtaMins?: number;
    }
  ): Promise<void> {
    const nowIso = new Date().toISOString();
    const isDriverOnlyUpdate = !payload.fareScreenshotUrl && Boolean(payload.grabPlate || payload.grabCarModel);
    const parts: string[] = [
      isDriverOnlyUpdate
        ? `${user.fullName.split(' ')[0]} shared verified driver details`
        : `${user.fullName.split(' ')[0]} updated the verified fare screenshot`,
    ];
    if (payload.actualFareRm !== undefined) {
      parts.push(`(RM ${payload.actualFareRm.toFixed(2)})`);
    }
    if (payload.grabPlate) {
      parts.push(`· Plate ${payload.grabPlate.toUpperCase()}`);
    }
    if (payload.grabCarModel) {
      parts.push(`(${payload.grabCarModel})`);
    }
    if (payload.grabEtaMins !== undefined) {
      parts.push(`· ETA ${payload.grabEtaMins}m`);
    }
    const notice = `${parts.join(' ')}.`;

    if (!this.isLiveMode() || !supabase) {
      const store = loadDemoStore();
      const lobby = store.lobbies.find((l) => l.id === lobbyId);
      if (!lobby) return;
      if (payload.fareScreenshotUrl) lobby.fareScreenshotUrl = payload.fareScreenshotUrl;
      if (payload.actualFareRm !== undefined) lobby.actualFareRm = payload.actualFareRm;
      if (payload.rideProvider) lobby.rideProvider = payload.rideProvider;
      if (payload.grabPlate) lobby.grabPlate = payload.grabPlate.toUpperCase();
      if (payload.grabCarModel) lobby.grabCarModel = payload.grabCarModel;
      if (payload.grabEtaMins !== undefined) lobby.grabEtaMins = payload.grabEtaMins;
      lobby.lastActivityAt = nowIso;
      store.messages[lobby.id] = [
        ...(store.messages[lobby.id] ?? []),
        {
          id: `msg-${Date.now()}`,
          lobbyId: lobby.id,
          userId: null,
          senderName: 'FairShare',
          body: notice,
          isSystem: true,
          createdAt: nowIso,
        },
      ];
      saveDemoStore(store);
      return;
    }

    const storedFareUrl = payload.fareScreenshotUrl
      ? await uploadFairShareMedia(payload.fareScreenshotUrl, {
          kind: 'fare',
          lobbyId,
        })
      : '';

    const mongoProof = await mongoRidesPost<{ ok: boolean }>({
      action: 'update-fare-proof',
      lobbyId,
      payload: {
        ...payload,
        fareScreenshotUrl: storedFareUrl || undefined,
      },
    });
    if (mongoProof.available) {
      notifyRidesChanged();
      return;
    }

    // Prefer participant-safe RPC so both hosts and co-riders can update verified fare/driver proof
    const { error: rpcErr } = await supabase.rpc('update_lobby_fare_proof', {
      p_lobby_id: lobbyId,
      p_fare_screenshot_url: storedFareUrl,
      p_actual_fare_rm: payload.actualFareRm ?? null,
      p_ride_provider: payload.rideProvider ?? null,
      p_grab_plate: payload.grabPlate ?? null,
      p_grab_car_model: payload.grabCarModel ?? null,
    });

    if (!rpcErr) {
      if (payload.grabEtaMins !== undefined) {
        void supabase
          .from('ride_lobbies')
          .update({ grab_eta_mins: payload.grabEtaMins })
          .eq('id', lobbyId);
      }
      return;
    }

    // Fallback for hosts if the RPC hasn't been installed yet in Supabase
    const dbUpdates: Record<string, unknown> = {};
    if (storedFareUrl) dbUpdates.fare_screenshot_url = storedFareUrl;
    if (payload.actualFareRm !== undefined) dbUpdates.actual_fare_rm = payload.actualFareRm;
    if (payload.rideProvider) dbUpdates.ride_provider = payload.rideProvider;
    if (payload.grabPlate) dbUpdates.grab_plate = payload.grabPlate.toUpperCase();
    if (payload.grabCarModel) dbUpdates.grab_car_model = payload.grabCarModel;
    if (payload.grabEtaMins !== undefined) dbUpdates.grab_eta_mins = payload.grabEtaMins;

    const { error } = await supabase
      .from('ride_lobbies')
      .update(dbUpdates)
      .eq('id', lobbyId);
    if (error) {
      throw new Error(
        'Could not update ride proof. Run the latest schema.sql in Supabase so co-riders can update verified fares.'
      );
    }

    await supabase.from('ride_messages').insert({
      lobby_id: lobbyId,
      user_id: user.id,
      sender_name: 'FairShare',
      body: notice,
      is_system: true,
    });
  },

  async extendLobbyActivity(lobbyId: string, user: StudentProfile): Promise<void> {
    const nowIso = new Date().toISOString();
    const notice = `${user.fullName.split(' ')[0]} extended this ride for another 15 minutes.`;

    if (!this.isLiveMode() || !supabase) {
      const store = loadDemoStore();
      const lobby = store.lobbies.find((l) => l.id === lobbyId);
      if (!lobby) return;
      lobby.lastActivityAt = nowIso;
      store.messages[lobby.id] = [
        ...(store.messages[lobby.id] ?? []),
        {
          id: `msg-${Date.now()}`,
          lobbyId: lobby.id,
          userId: null,
          senderName: 'FairShare',
          body: notice,
          isSystem: true,
          createdAt: nowIso,
        },
      ];
      saveDemoStore(store);
      return;
    }

    const mongoExtend = await mongoRidesPost<{ ok: boolean }>({
      action: 'extend-activity',
      lobbyId,
    });
    if (mongoExtend.available) {
      notifyRidesChanged();
      return;
    }

    // Best-effort update of last_activity_at (works even before optional SQL migration)
    await supabase
      .from('ride_lobbies')
      .update({ last_activity_at: nowIso })
      .eq('id', lobbyId);

    await supabase.from('ride_messages').insert({
      lobby_id: lobbyId,
      user_id: user.id,
      sender_name: 'FairShare',
      body: notice,
      is_system: true,
    });
  },

  async cancelLobby(
    lobbyId: string,
    _user: StudentProfile,
    _reason = 'Ride cancelled due to inactivity.'
  ): Promise<void> {
    const nowIso = new Date().toISOString();

    if (!this.isLiveMode() || !supabase) {
      const store = loadDemoStore();
      const lobby = store.lobbies.find((l) => l.id === lobbyId);
      if (!lobby) return;
      lobby.status = 'cancelled';
      lobby.fareScreenshotUrl = '';
      lobby.participants = lobby.participants.map((p) => ({
        ...p,
        paymentReceiptUrl: '',
      }));
      lobby.lastActivityAt = nowIso;
      // Purge lobby chat messages once ride is cancelled
      delete store.messages[lobby.id];
      saveDemoStore(store);
      return;
    }

    const mongoCancel = await mongoRidesPost<{ ok: boolean }>({
      action: 'cancel',
      lobbyId,
      reason: _reason,
    });
    if (mongoCancel.available) {
      void cleanupLobbyMedia(lobbyId);
      void supabase.from('ride_messages').delete().eq('lobby_id', lobbyId);
      notifyRidesChanged();
      return;
    }

    const { error } = await supabase
      .from('ride_lobbies')
      .update({ status: 'cancelled', fare_screenshot_url: '' })
      .eq('id', lobbyId);
    if (error) throw new Error(error.message);

    // Auto-delete all temporary screenshots, receipts & chat messages once ride is cancelled
    void cleanupLobbyMedia(lobbyId);
    void supabase
      .from('ride_participants')
      .update({ payment_receipt_url: '' })
      .eq('lobby_id', lobbyId);
    void supabase.from('ride_messages').delete().eq('lobby_id', lobbyId);
  },

  async fetchMessages(lobbyId: string): Promise<RideMessage[]> {
    if (!this.isLiveMode() || !supabase) {
      return loadDemoStore().messages[lobbyId] ?? [];
    }

    const { data, error } = await supabase
      .from('ride_messages')
      .select('*')
      .eq('lobby_id', lobbyId)
      .order('created_at', { ascending: true })
      .limit(100);

    if (error) throw new Error(error.message);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return (data ?? []).map((row: any): RideMessage => ({
      id: row.id,
      lobbyId: row.lobby_id,
      userId: row.user_id,
      senderName: row.sender_name,
      body: row.body,
      isSystem: Boolean(row.is_system),
      createdAt: row.created_at,
    }));
  },

  async sendMessage(
    user: StudentProfile,
    lobbyId: string,
    body: string
  ): Promise<void> {
    const trimmed = body.trim();
    if (!trimmed) return;

    if (!this.isLiveMode() || !supabase) {
      const store = loadDemoStore();
      const lobby = store.lobbies.find((l) => l.id === lobbyId);
      if (!lobby || lobby.status === 'completed' || lobby.status === 'cancelled') {
        throw new Error('Chat is closed because this ride has ended.');
      }
      const list = store.messages[lobbyId] ?? [];
      list.push({
        id: `msg-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        lobbyId,
        userId: user.id,
        senderName: user.fullName,
        body: trimmed,
        isSystem: false,
        createdAt: new Date().toISOString(),
      });
      store.messages[lobbyId] = list;
      saveDemoStore(store);
      return;
    }

    const { error } = await supabase.from('ride_messages').insert({
      lobby_id: lobbyId,
      user_id: user.id,
      sender_name: user.fullName,
      body: trimmed,
      is_system: false,
    });
    if (error) throw new Error(error.message);
  },

  async fetchStopReports(): Promise<StopReport[]> {
    const cutoffMs = Date.now() - 10 * 60_000;
    if (!this.isLiveMode() || !supabase) {
      return loadDemoStore().reports.filter(
        (r) => new Date(r.createdAt).getTime() >= cutoffMs
      );
    }

    // Prefer MongoDB (/api/rides) for bus stop pulses; fall back to Supabase only if unset locally
    const mongoRes = await mongoRidesGet<{ reports: StopReport[] }>('action=stop-reports');
    if (mongoRes.available) {
      return mongoRes.data.reports;
    }

    const since = new Date(cutoffMs).toISOString();
    const { data, error } = await supabase
      .from('stop_reports')
      .select('*')
      .gte('created_at', since)
      .order('created_at', { ascending: false })
      .limit(100);

    if (error) return [];
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return (data ?? []).map((r: any): StopReport => ({
      id: r.id,
      stopId: r.stop_id,
      direction: r.direction,
      userId: r.user_id,
      status: r.status,
      createdAt: r.created_at,
    }));
  },

  async fetchFareQuotes(): Promise<FareSpotQuote[]> {
    const cutoffMs = Date.now() - 7 * 24 * 60 * 60 * 1000; // last 7 days
    if (!this.isLiveMode() || !supabase) {
      const store = loadDemoStore();
      const seeded = store.fareQuotes ?? createInitialDemoState().fareQuotes;
      return seeded.filter((q) => new Date(q.createdAt).getTime() >= cutoffMs);
    }

    // Prefer MongoDB (/api/rides) for live fare quotes; fall back to Supabase/local only if unset
    const mongoRes = await mongoRidesGet<{ quotes: FareSpotQuote[] }>('action=fare-quotes');
    if (mongoRes.available) {
      return mongoRes.data.quotes;
    }

    const since = new Date(cutoffMs).toISOString();
    const { data, error } = await supabase
      .from('fare_quotes')
      .select('id, stop_id, direction, ride_provider, vehicle_type, fare_rm, user_id, reporter_name, created_at')
      .gte('created_at', since)
      .order('created_at', { ascending: false })
      .limit(150);

    if (error) {
      // Graceful fallback if fare_quotes SQL table hasn't been created in Supabase yet
      return loadLocalFareQuotes().filter((q) => new Date(q.createdAt).getTime() >= cutoffMs);
    }

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return (data ?? []).map((q: any): FareSpotQuote => ({
      id: q.id,
      stopId: q.stop_id,
      direction: q.direction,
      rideProvider: normalizeRideProvider(q.ride_provider),
      vehicleType: q.vehicle_type === 'grab_6' ? 'grab_6' : 'grab_4',
      fareRm: Number(q.fare_rm),
      userId: q.user_id,
      reporterName: q.reporter_name ?? 'APU Student',
      createdAt: q.created_at,
    }));
  },

  async submitFareQuote(
    user: StudentProfile,
    input: {
      stopId: string;
      direction: Direction;
      rideProvider: RideProvider;
      vehicleType: VehicleType;
      fareRm: number;
    }
  ): Promise<FareSpotQuote> {
    const nowIso = new Date().toISOString();
    const roundedFare = Number(input.fareRm.toFixed(2));
    const localQuote: FareSpotQuote = {
      id: `fq-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      stopId: input.stopId,
      direction: input.direction,
      rideProvider: input.rideProvider,
      vehicleType: input.vehicleType,
      fareRm: roundedFare,
      userId: user.id,
      reporterName: user.fullName,
      createdAt: nowIso,
    };

    if (!this.isLiveMode() || !supabase) {
      const store = loadDemoStore();
      const existing = store.fareQuotes ?? createInitialDemoState().fareQuotes;
      store.fareQuotes = [localQuote, ...existing].slice(0, 120);
      saveDemoStore(store);
      return localQuote;
    }

    const mongoQuote = await mongoRidesPost<{ quote: FareSpotQuote }>({
      action: 'submit-fare-quote',
      quote: {
        stopId: input.stopId,
        direction: input.direction,
        rideProvider: input.rideProvider,
        vehicleType: input.vehicleType,
        fareRm: roundedFare,
      },
    });
    if (mongoQuote.available) {
      notifyRidesChanged();
      return mongoQuote.data.quote;
    }

    const { data, error } = await supabase
      .from('fare_quotes')
      .insert({
        stop_id: input.stopId,
        direction: input.direction,
        ride_provider: input.rideProvider,
        vehicle_type: input.vehicleType,
        fare_rm: roundedFare,
        user_id: user.id,
        reporter_name: user.fullName,
      })
      .select('id, stop_id, direction, ride_provider, vehicle_type, fare_rm, user_id, reporter_name, created_at')
      .single();

    if (error || !data) {
      // Fallback to localStorage if fare_quotes table isn't migrated yet
      const prev = loadLocalFareQuotes();
      saveLocalFareQuotes([localQuote, ...prev]);
      return localQuote;
    }

    return {
      id: data.id,
      stopId: data.stop_id,
      direction: data.direction,
      rideProvider: normalizeRideProvider(data.ride_provider),
      vehicleType: data.vehicle_type === 'grab_6' ? 'grab_6' : 'grab_4',
      fareRm: Number(data.fare_rm),
      userId: data.user_id,
      reporterName: data.reporter_name ?? user.fullName,
      createdAt: data.created_at,
    };
  },

  async fetchPublicStopFareStats(): Promise<StopFareStat[]> {
    const aggregateRows = (
      rows: {
        stop_id: string;
        vehicle_type: string;
        actual_fare_rm: number | null;
        estimated_fare_rm: number;
        toll_rm: number | null;
      }[]
    ): StopFareStat[] => {
      const buckets = new Map<
        string,
        { stopId: string; vehicleType: VehicleType; sum: number; count: number }
      >();
      for (const r of rows) {
        const vt: VehicleType = r.vehicle_type === 'grab_6' ? 'grab_6' : 'grab_4';
        const fare = Number(r.actual_fare_rm ?? r.estimated_fare_rm) + Number(r.toll_rm ?? 0);
        if (!Number.isFinite(fare) || fare <= 0) continue;
        const key = `${r.stop_id}::${vt}`;
        const cur = buckets.get(key) ?? {
          stopId: r.stop_id,
          vehicleType: vt,
          sum: 0,
          count: 0,
        };
        cur.sum += fare;
        cur.count += 1;
        buckets.set(key, cur);
      }
      return Array.from(buckets.values()).map((b) => ({
        stopId: b.stopId,
        vehicleType: b.vehicleType,
        rideCount: b.count,
        avgFareRm: Number((b.sum / b.count).toFixed(2)),
      }));
    };

    if (!this.isLiveMode() || !supabase) {
      const store = loadDemoStore();
      return aggregateRows(
        store.lobbies
          .filter((l) => l.status !== 'cancelled')
          .map((l) => ({
            stop_id: l.stopId,
            vehicle_type: l.vehicleType,
            actual_fare_rm: l.actualFareRm,
            estimated_fare_rm: l.estimatedFareRm,
            toll_rm: l.tollRm,
          }))
      );
    }

    // 0) Prefer MongoDB (/api/rides) anonymized fare stats when configured
    const mongoStats = await mongoRidesPublicGet<{ stats: StopFareStat[] }>('action=fare-stats');
    if (mongoStats.available) {
      return mongoStats.data.stats;
    }

    // 1) Prefer anonymized public RPC (works for both logged-out & logged-in visitors)
    const { data: rpcData, error: rpcError } = await supabase.rpc(
      'get_public_stop_fare_stats'
    );
    if (!rpcError && Array.isArray(rpcData)) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      return rpcData.map((row: any): StopFareStat => ({
        stopId: String(row.stop_id),
        vehicleType: row.vehicle_type === 'grab_6' ? 'grab_6' : 'grab_4',
        rideCount: Number(row.ride_count ?? 0),
        avgFareRm: Number(row.avg_fare_rm ?? 0),
      }));
    }

    // 2) Graceful fallback if RPC isn't installed yet (works whenever authenticated)
    const { data, error } = await supabase
      .from('ride_lobbies')
      .select('stop_id, vehicle_type, actual_fare_rm, estimated_fare_rm, toll_rm')
      .neq('status', 'cancelled')
      .limit(300);

    if (error || !data) return [];
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return aggregateRows(data as any[]);
  },

  async fetchPublicOpenLobbies(): Promise<PublicOpenLobby[]> {
    const mapFromLobbies = (list: RideLobby[]): PublicOpenLobby[] =>
      list
        .filter(
          (l) =>
            ['open', 'ready'].includes(l.status) && l.participants.length < l.maxSeats
        )
        .sort(
          (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
        )
        .slice(0, 20)
        .map((l) => ({
          shortCode: l.shortCode,
          stopId: l.stopId,
          direction: l.direction,
          maxSeats: l.maxSeats,
          seatsFilled: l.participants.length,
          departureLabel: l.departureLabel,
          meetingPoint: l.meetingPoint,
          riderInitials: l.participants.map((p) => getInitials(p.fullName)),
          createdAt: l.createdAt,
        }));

    if (!this.isLiveMode() || !supabase) {
      return mapFromLobbies(loadDemoStore().lobbies);
    }

    // 0) Prefer MongoDB (/api/rides) anonymized public open lobbies when configured
    const mongoPublic = await mongoRidesPublicGet<{ lobbies: PublicOpenLobby[] }>(
      'action=public-open'
    );
    if (mongoPublic.available) {
      return mongoPublic.data.lobbies;
    }

    // 1) Prefer anonymized public RPC (works for both logged-out & logged-in visitors)
    const { data: rpcData, error: rpcError } = await supabase.rpc(
      'get_public_open_lobbies'
    );
    if (!rpcError && Array.isArray(rpcData)) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      return rpcData.map((row: any): PublicOpenLobby => ({
        shortCode: String(row.short_code),
        stopId: String(row.stop_id),
        direction: row.direction === 'from_apu' ? 'from_apu' : 'to_apu',
        maxSeats: Number(row.max_seats) === 6 ? 6 : 4,
        seatsFilled: Number(row.seats_filled ?? 0),
        departureLabel: String(row.departure_label || 'Leaving soon'),
        meetingPoint: String(row.meeting_point || ''),
        riderInitials: Array.isArray(row.rider_initials)
          ? row.rider_initials.map((x: unknown) => String(x).slice(0, 2).toUpperCase())
          : [],
        createdAt: String(row.created_at),
      }));
    }

    // 2) Graceful fallback if RPC isn't installed yet (works when authenticated)
    try {
      const liveLobbies = await this.fetchLobbies();
      return mapFromLobbies(liveLobbies);
    } catch {
      return [];
    }
  },

  async reportStopPulse(
    user: StudentProfile,
    stopId: string,
    direction: Direction,
    status: StopPulseStatus
  ): Promise<void> {
    if (!this.isLiveMode() || !supabase) {
      const store = loadDemoStore();
      store.reports.unshift({
        id: `rep-${Date.now()}`,
        stopId,
        direction,
        userId: user.id,
        status,
        createdAt: new Date().toISOString(),
      });
      saveDemoStore(store);
      return;
    }

    const mongoReport = await mongoRidesPost<{ ok: boolean }>({
      action: 'report-stop',
      stopId,
      direction,
      pulseStatus: status,
    });
    if (mongoReport.available) {
      notifyRidesChanged();
      return;
    }

    const { error } = await supabase.from('stop_reports').insert({
      stop_id: stopId,
      direction,
      user_id: user.id,
      status,
    });
    if (error) throw new Error(error.message);
  },

  subscribeRealtime(onUpdate: () => void): () => void {
    if (!this.isLiveMode() || !supabase) {
      demoListeners.add(onUpdate);
      const onStorage = (e: StorageEvent) => {
        if (e.key === DEMO_STORAGE_KEY) onUpdate();
      };
      window.addEventListener('storage', onStorage);
      return () => {
        demoListeners.delete(onUpdate);
        window.removeEventListener('storage', onStorage);
      };
    }

    // Supabase Realtime Broadcast channel for instant MongoDB ride / pulse / fare-quote updates.
    // Pauses while the tab is hidden to avoid idle Realtime messages, and refreshes when visible or reconnected.
    let channel: RealtimeChannel | null = null;
    let isDisposed = false;

    const connect = (refreshOnFirstSubscribe: boolean) => {
      if (isDisposed || channel || !supabase) return;
      let hasSubscribedOnce = false;
      const nextChannel = supabase
        .channel('fairshare-live', {
          config: { broadcast: { self: false } },
        })
        .on('broadcast', { event: 'rides_changed' }, onUpdate)
        .subscribe((status) => {
          if (status === 'SUBSCRIBED') {
            if (hasSubscribedOnce || refreshOnFirstSubscribe) {
              onUpdate();
            }
            hasSubscribedOnce = true;
          }
        });

      channel = nextChannel;
      activeLiveChannel = nextChannel;
    };

    const disconnect = () => {
      if (!channel) return;
      const prev = channel;
      channel = null;
      if (activeLiveChannel === prev) {
        activeLiveChannel = null;
        clearLiveBroadcastTimer();
      }
      void supabase?.removeChannel(prev);
    };

    const handleVisibilityChange = () => {
      if (document.hidden) {
        disconnect();
      } else {
        connect(true);
      }
    };

    if (typeof document === 'undefined' || !document.hidden) {
      connect(false);
    }
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', handleVisibilityChange);
    }

    return () => {
      isDisposed = true;
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', handleVisibilityChange);
      }
      disconnect();
    };
  },

  /**
   * Scoped Realtime subscription for a single active lobby's chat inserts.
   * Keeps Realtime message volume minimal (no global chat fan-out, no DELETE storms on completion).
   */
  subscribeLobbyMessages(lobbyId: string, onNewMessage: () => void): () => void {
    if (!this.isLiveMode() || !supabase) {
      demoListeners.add(onNewMessage);
      const onStorage = (e: StorageEvent) => {
        if (e.key === DEMO_STORAGE_KEY) onNewMessage();
      };
      window.addEventListener('storage', onStorage);
      return () => {
        demoListeners.delete(onNewMessage);
        window.removeEventListener('storage', onStorage);
      };
    }

    const channel = supabase
      .channel(`fairshare-chat-${lobbyId}`)
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'ride_messages',
          filter: `lobby_id=eq.${lobbyId}`,
        },
        onNewMessage
      )
      .subscribe();

    return () => {
      void supabase?.removeChannel(channel);
    };
  },
};
