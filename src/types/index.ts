export type Direction = 'to_apu' | 'from_apu';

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
  paymentHandle: string;
  ridesCompleted: number;
  totalSavedRm: number;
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
  paymentHandle: string;
  isHost: boolean;
  isReady: boolean;
  hasPaid: boolean;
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
  vehicleType: VehicleType;
  maxSeats: 4 | 6;
  genderPreference: GenderPreference;
  departureLabel: string;
  meetingPoint: string;
  status: LobbyStatus;
  estimatedFareRm: number;
  actualFareRm: number | null;
  tollRm: number;
  grabPlate: string;
  grabCarModel: string;
  grabEtaMins: number | null;
  createdAt: string;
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

export interface CreateLobbyInput {
  stopId: string;
  direction: Direction;
  vehicleType: VehicleType;
  genderPreference: GenderPreference;
  departureLabel: string;
  meetingPoint: string;
  estimatedFareRm: number;
}

export interface UpdateLobbyBookingInput {
  status?: LobbyStatus;
  actualFareRm?: number | null;
  tollRm?: number;
  grabPlate?: string;
  grabCarModel?: string;
  grabEtaMins?: number | null;
}

export type ThemePreference = 'system' | 'light' | 'dark';
