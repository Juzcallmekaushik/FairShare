import { isSupabaseConfigured, supabase } from './supabase';
import { createInitialDemoState, DEMO_BOT_STUDENTS } from './demoSeed';
import {
  calculateFareBreakdown,
  generateShortCode,
  isValidApuEmail,
  isValidTpNumber,
  normalizeTpNumber,
} from './utils';
import type {
  CreateLobbyInput,
  Direction,
  Gender,
  RideLobby,
  RideMessage,
  RideParticipant,
  StopPulseStatus,
  StopReport,
  StudentProfile,
  UpdateLobbyBookingInput,
} from '../types';

const DEMO_STORAGE_KEY = 'fairshare_demo_state_v1';
const DEMO_USER_KEY = 'fairshare_demo_user_v1';

interface DemoStore {
  lobbies: RideLobby[];
  messages: Record<string, RideMessage[]>;
  reports: StopReport[];
}

type Listener = () => void;
const demoListeners = new Set<Listener>();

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
    return raw ? (JSON.parse(raw) as StudentProfile) : null;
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
  payment_handle: string | null;
  rides_completed: number;
  total_saved_rm: number;
}

function mapProfile(row: DbProfile): StudentProfile {
  return {
    id: row.id,
    email: row.email,
    fullName: row.full_name,
    tpNumber: row.tp_number,
    gender: row.gender,
    paymentHandle: row.payment_handle ?? '',
    ridesCompleted: Number(row.rides_completed ?? 0),
    totalSavedRm: Number(row.total_saved_rm ?? 0),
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
    updates: Partial<Pick<StudentProfile, 'fullName' | 'paymentHandle' | 'gender'>>
  ): Promise<StudentProfile> {
    if (!this.isLiveMode() || !supabase) {
      const current = loadDemoUser();
      if (!current) throw new Error('Not signed in');
      const next = { ...current, ...updates };
      saveDemoUser(next);
      // Sync participant display names inside demo lobbies
      const store = loadDemoStore();
      store.lobbies = store.lobbies.map((l) => ({
        ...l,
        participants: l.participants.map((p) =>
          p.userId === userId
            ? {
                ...p,
                fullName: next.fullName,
                paymentHandle: next.paymentHandle,
                gender: next.gender,
              }
            : p
        ),
      }));
      saveDemoStore(store);
      return next;
    }

    const { data, error } = await supabase
      .from('profiles')
      .update({
        ...(updates.fullName !== undefined ? { full_name: updates.fullName } : {}),
        ...(updates.paymentHandle !== undefined
          ? { payment_handle: updates.paymentHandle }
          : {}),
        ...(updates.gender !== undefined ? { gender: updates.gender } : {}),
      })
      .eq('id', userId)
      .select('*')
      .single();

    if (error) throw new Error(error.message);
    return mapProfile(data as DbProfile);
  },

  async fetchLobbies(): Promise<RideLobby[]> {
    if (!this.isLiveMode() || !supabase) {
      return loadDemoStore().lobbies;
    }

    const { data, error } = await supabase
      .from('ride_lobbies')
      .select(
        `
        *,
        ride_participants (
          id,
          lobby_id,
          user_id,
          is_host,
          is_ready,
          has_paid,
          joined_at,
          profiles (
            full_name,
            tp_number,
            gender,
            payment_handle
          )
        )
      `
      )
      .in('status', ['open', 'ready', 'booked', 'on_the_way', 'completed'])
      .order('created_at', { ascending: false })
      .limit(60);

    if (error) throw new Error(error.message);

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return (data ?? []).map((row: any): RideLobby => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const participants: RideParticipant[] = (row.ride_participants ?? []).map((p: any) => ({
        id: p.id,
        lobbyId: p.lobby_id,
        userId: p.user_id,
        fullName: p.profiles?.full_name ?? 'APU Student',
        tpNumber: p.profiles?.tp_number ?? 'TP000000',
        gender: p.profiles?.gender ?? 'prefer_not',
        paymentHandle: p.profiles?.payment_handle ?? '',
        isHost: Boolean(p.is_host),
        isReady: Boolean(p.is_ready),
        hasPaid: Boolean(p.has_paid),
        joinedAt: p.joined_at,
      }));
      participants.sort((a, b) => Number(b.isHost) - Number(a.isHost));

      return {
        id: row.id,
        shortCode: row.short_code,
        hostId: row.host_id,
        stopId: row.stop_id,
        direction: row.direction,
        vehicleType: row.vehicle_type,
        maxSeats: row.max_seats,
        genderPreference: row.gender_preference,
        departureLabel: row.departure_label,
        meetingPoint: row.meeting_point,
        status: row.status,
        estimatedFareRm: Number(row.estimated_fare_rm),
        actualFareRm: row.actual_fare_rm !== null ? Number(row.actual_fare_rm) : null,
        tollRm: Number(row.toll_rm ?? 0),
        grabPlate: row.grab_plate ?? '',
        grabCarModel: row.grab_car_model ?? '',
        grabEtaMins: row.grab_eta_mins !== null ? Number(row.grab_eta_mins) : null,
        createdAt: row.created_at,
        participants,
      };
    });
  },

  async createLobby(
    user: StudentProfile,
    input: CreateLobbyInput
  ): Promise<RideLobby> {
    const maxSeats = input.vehicleType === 'grab_6' ? 6 : 4;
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
        vehicleType: input.vehicleType,
        maxSeats,
        genderPreference: input.genderPreference,
        departureLabel: input.departureLabel,
        meetingPoint: input.meetingPoint.trim(),
        status: 'open',
        estimatedFareRm: input.estimatedFareRm,
        actualFareRm: null,
        tollRm: 0,
        grabPlate: '',
        grabCarModel: '',
        grabEtaMins: null,
        createdAt: now,
        participants: [
          {
            id: `part-${Date.now()}`,
            lobbyId: id,
            userId: user.id,
            fullName: user.fullName,
            tpNumber: user.tpNumber,
            gender: user.gender,
            paymentHandle: user.paymentHandle,
            isHost: true,
            isReady: true,
            hasPaid: true,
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
          body: `${user.fullName} opened a ${maxSeats}-seater Grab lobby. Share the QR code with students at the bus stop!`,
          isSystem: true,
          createdAt: now,
        },
      ];
      saveDemoStore(store);
      return newLobby;
    }

    const shortCode = generateShortCode();
    const { data: lobbyRow, error: lobbyErr } = await supabase
      .from('ride_lobbies')
      .insert({
        short_code: shortCode,
        host_id: user.id,
        stop_id: input.stopId,
        direction: input.direction,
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
      body: `${user.fullName} opened a ${maxSeats}-seater Grab lobby. Share the QR code to fill seats fast!`,
      is_system: true,
    });

    const lobbies = await this.fetchLobbies();
    const created = lobbies.find((l) => l.id === lobbyRow.id);
    if (!created) throw new Error('Lobby created but could not be loaded.');
    return created;
  },

  async joinLobby(user: StudentProfile, lobbyId: string): Promise<void> {
    if (!this.isLiveMode() || !supabase) {
      const store = loadDemoStore();
      const lobby = store.lobbies.find((l) => l.id === lobbyId);
      if (!lobby) throw new Error('Ride lobby not found.');
      if (lobby.participants.some((p) => p.userId === user.id)) return;
      if (lobby.participants.length >= lobby.maxSeats) {
        throw new Error('This Grab car is already full.');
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
        paymentHandle: user.paymentHandle,
        isHost: false,
        isReady: false,
        hasPaid: false,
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

  async leaveLobby(user: StudentProfile, lobbyId: string): Promise<void> {
    if (!this.isLiveMode() || !supabase) {
      const store = loadDemoStore();
      const idx = store.lobbies.findIndex((l) => l.id === lobbyId);
      if (idx === -1) return;
      const lobby = store.lobbies[idx];
      const isHost = lobby.hostId === user.id;

      if (isHost) {
        lobby.status = 'cancelled';
        store.lobbies = store.lobbies.filter((l) => l.id !== lobbyId);
      } else {
        lobby.participants = lobby.participants.filter((p) => p.userId !== user.id);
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
            body: `${user.fullName} left the lobby.`,
            isSystem: true,
            createdAt: new Date().toISOString(),
          },
        ];
      }
      saveDemoStore(store);
      return;
    }

    const { data: lobby } = await supabase
      .from('ride_lobbies')
      .select('host_id')
      .eq('id', lobbyId)
      .single();

    if (lobby?.host_id === user.id) {
      await supabase
        .from('ride_lobbies')
        .update({ status: 'cancelled' })
        .eq('id', lobbyId);
    } else {
      await supabase.from('ride_messages').insert({
        lobby_id: lobbyId,
        user_id: user.id,
        sender_name: 'FairShare',
        body: `${user.fullName} left the lobby.`,
        is_system: true,
      });
      await supabase
        .from('ride_participants')
        .delete()
        .eq('lobby_id', lobbyId)
        .eq('user_id', user.id);
    }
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

    const dbField = field === 'isReady' ? 'is_ready' : 'has_paid';
    const { error } = await supabase
      .from('ride_participants')
      .update({ [dbField]: value })
      .eq('lobby_id', lobbyId)
      .eq('user_id', targetUserId);
    if (error) throw new Error(error.message);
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

      if (updates.status && updates.status !== prevStatus) {
        const statusMsgMap: Record<string, string> = {
          ready: 'All riders ready — host is about to book Grab!',
          booked: `Grab booked!${lobby.grabPlate ? ` Plate: ${lobby.grabPlate}` : ''}${lobby.grabCarModel ? ` (${lobby.grabCarModel})` : ''}`,
          on_the_way: 'On the way! Remember to settle your split via DuitNow / TnG.',
          completed: 'Arrived safely! Thanks for splitting fairly with FairShare.',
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

    const dbUpdates: Record<string, unknown> = {};
    if (updates.status !== undefined) dbUpdates.status = updates.status;
    if (updates.actualFareRm !== undefined) dbUpdates.actual_fare_rm = updates.actualFareRm;
    if (updates.tollRm !== undefined) dbUpdates.toll_rm = updates.tollRm;
    if (updates.grabPlate !== undefined) dbUpdates.grab_plate = updates.grabPlate;
    if (updates.grabCarModel !== undefined) dbUpdates.grab_car_model = updates.grabCarModel;
    if (updates.grabEtaMins !== undefined) dbUpdates.grab_eta_mins = updates.grabEtaMins;

    const { error } = await supabase
      .from('ride_lobbies')
      .update(dbUpdates)
      .eq('id', lobbyId);
    if (error) throw new Error(error.message);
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
    if (!this.isLiveMode() || !supabase) {
      return loadDemoStore().reports;
    }

    const since = new Date(Date.now() - 45 * 60_000).toISOString();
    const { data, error } = await supabase
      .from('stop_reports')
      .select('*')
      .gte('created_at', since)
      .order('created_at', { ascending: false })
      .limit(100);

    if (error) throw new Error(error.message);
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

    const { error } = await supabase.from('stop_reports').insert({
      stop_id: stopId,
      direction,
      user_id: user.id,
      status,
    });
    if (error) throw new Error(error.message);
  },

  /** Demo-only helper so testers can see a car fill up to 4 seats live */
  async simulateDemoRiderJoin(lobbyId: string): Promise<string | null> {
    if (this.isLiveMode()) return null;
    const store = loadDemoStore();
    const lobby = store.lobbies.find((l) => l.id === lobbyId);
    if (!lobby) return null;
    if (lobby.participants.length >= lobby.maxSeats) return null;

    const existingIds = new Set(lobby.participants.map((p) => p.userId));
    const candidate = DEMO_BOT_STUDENTS.find(
      (s) =>
        !existingIds.has(s.id) &&
        (lobby.genderPreference !== 'ladies_only' || s.gender === 'female')
    );
    if (!candidate) return null;

    const now = new Date().toISOString();
    lobby.participants.push({
      id: `part-sim-${Date.now()}`,
      lobbyId: lobby.id,
      userId: candidate.id,
      fullName: candidate.fullName,
      tpNumber: candidate.tpNumber,
      gender: candidate.gender,
      paymentHandle: candidate.paymentHandle,
      isHost: false,
      isReady: true,
      hasPaid: false,
      joinedAt: now,
    });

    if (lobby.participants.length === lobby.maxSeats && lobby.status === 'open') {
      lobby.status = 'ready';
    }

    store.messages[lobby.id] = [
      ...(store.messages[lobby.id] ?? []),
      {
        id: `msg-sim-${Date.now()}`,
        lobbyId: lobby.id,
        userId: null,
        senderName: 'FairShare',
        body: `${candidate.fullName} (${candidate.tpNumber}) joined seat #${lobby.participants.length}.`,
        isSystem: true,
        createdAt: now,
      },
      {
        id: `msg-sim-hi-${Date.now() + 1}`,
        lobbyId: lobby.id,
        userId: candidate.id,
        senderName: candidate.fullName,
        body:
          lobby.participants.length === lobby.maxSeats
            ? "Just grabbed the last seat! I'm right here at the stop, ready to book 🙌"
            : "Hey everyone! Walking to the meeting point now, I'm ready.",
        isSystem: false,
        createdAt: new Date(Date.now() + 200).toISOString(),
      },
    ];

    saveDemoStore(store);
    return candidate.fullName;
  },

  resetDemoData(): void {
    if (this.isLiveMode()) return;
    const seeded = createInitialDemoState();
    saveDemoStore(seeded);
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

    const channel = supabase
      .channel('fairshare-live')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'ride_lobbies' },
        onUpdate
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'ride_participants' },
        onUpdate
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'ride_messages' },
        onUpdate
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'stop_reports' },
        onUpdate
      )
      .subscribe();

    return () => {
      void supabase?.removeChannel(channel);
    };
  },
};
