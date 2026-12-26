export type Direction = 'to_apu' | 'from_apu';

export type RideProvider = 'grab' | 'bolt' | 'indrive' | 'airasia' | 'maxim';

export type VehicleType = 'grab_4' | 'grab_6';

export type Gender = 'female' | 'male' | 'other' | 'prefer_not';

export type GenderPreference = 'any' | 'ladies_only';

export type LobbyStatus =
  | 'open'
  | 'ready'
  | 'booked'
  | 'on_the_way'
  | 'completed'
  | 'cancelled';

export type StopPulseStatus = 'packed' | 'delayed' | 'no_bus';

export interface StudentProfile {
  id: string;
  email: string;
  fullName: string;
  tpNumber: string;
  gender: Gender;
  photoVerified: boolean;
  phoneNumber: string;
  paymentHandle: string;
  ridesCompleted: number;
  totalSavedRm: number;
  lateCancels?: number;
  unpaidFlags?: number;
  joinCooldownUntil?: string | null;
}

export interface StopLocation {
  id: string;
  code: string;
  name: string;
  shortName: string;
  area?: string;
  landmark: string;
  defaultMeetingPoint: string;
  campusPickupPoint: string;
  distanceKm: number;
  typicalFareMin: number;
  typicalFareMax: number;
  typicalBusWaitMins: number;
  lat: number;
  lng: number;
}

export interface RideParticipant {
  id: string;
  lobbyId: string;
  userId: string;
  fullName: string;
  tpNumber: string;
  gender: Gender;
  photoVerified: boolean;
  phoneNumber: string;
  paymentHandle: string;
  isHost: boolean;
  isReady: boolean;
  hasPaid: boolean;
  paymentReceiptUrl?: string;
  ridesCompleted?: number;
  lateCancels?: number;
  unpaidFlags?: number;
  unpaidFlagged?: boolean;
  hasSelfieBadge?: boolean;
  joinedAt: string;
}

export interface RideMessage {
  id: string;
  lobbyId: string;
  userId: string | null;
  senderName: string;
  body: string;
  isSystem: boolean;
  createdAt: string;
}

export interface RideLobby {
  id: string;
  shortCode: string;
  hostId: string;
  stopId: string;
  direction: Direction;
  rideProvider: RideProvider;
  vehicleType: VehicleType;
  maxSeats: 4 | 6;
  genderPreference: GenderPreference;
  departureLabel: string;
  meetingPoint: string;
  status: LobbyStatus;
  estimatedFareRm: number;
  actualFareRm: number | null;
  tollRm: number;
  fareScreenshotUrl?: string;
  grabPlate: string;
  grabCarModel: string;
  grabEtaMins: number | null;
  createdAt: string;
  lastActivityAt?: string;
  participants: RideParticipant[];
}

export interface StopReport {
  id: string;
  stopId: string;
  direction: Direction;
  userId: string;
  status: StopPulseStatus;
  createdAt: string;
}

export interface FareSpotQuote {
  id: string;
  stopId: string;
  direction: Direction;
  rideProvider: RideProvider;
  vehicleType: VehicleType;
  fareRm: number;
  userId: string;
  reporterName: string;
  createdAt: string;
}

export interface CreateLobbyInput {
  stopId: string;
  direction: Direction;
  rideProvider: RideProvider;
  vehicleType: VehicleType;
  genderPreference: GenderPreference;
  departureLabel: string;
  meetingPoint: string;
  estimatedFareRm: number;
  fareScreenshotUrl: string;
}

export interface UpdateLobbyBookingInput {
  status?: LobbyStatus;
  rideProvider?: RideProvider;
  actualFareRm?: number | null;
  tollRm?: number;
  fareScreenshotUrl?: string;
  grabPlate?: string;
  grabCarModel?: string;
  grabEtaMins?: number | null;
}

export interface CustomSpotLocation {
  name: string;
  address?: string;
  lat: number;
  lng: number;
}

export interface StopFareStat {
  stopId: string;
  vehicleType: VehicleType;
  rideCount: number;
  avgFareRm: number;
}

export interface PublicOpenLobby {
  shortCode: string;
  stopId: string;
  direction: Direction;
  maxSeats: 4 | 6;
  seatsFilled: number;
  departureLabel: string;
  meetingPoint: string;
  riderInitials: string[];
  createdAt: string;
}

export type ThemePreference = 'system' | 'light' | 'dark';
