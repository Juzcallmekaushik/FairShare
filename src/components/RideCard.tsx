import {
  ArrowRight,
  ChevronRight,
  Clock,
  MapPin,
  ShieldCheck,
  Users,
} from 'lucide-react';
import { getRideProvider } from '../data/providers';
import {
  calculateFareBreakdown,
  formatRm,
  getRouteEndpoints,
  parseMeetingPoint,
  timeAgo,
} from '../lib/utils';
import { RiderAvatar } from './RiderAvatar';
import type { RideLobby, StudentProfile } from '../types';

interface RideCardProps {
  lobby: RideLobby;
  currentUser: StudentProfile;
  onJoin: (lobby: RideLobby) => void;
  onOpen: (lobby: RideLobby) => void;
  joiningId: string | null;
}

export function RideCard({
  lobby,
  currentUser,
  onJoin,
  onOpen,
  joiningId,
}: RideCardProps) {
  const breakdown = calculateFareBreakdown(lobby);
  const provider = getRideProvider(lobby.rideProvider);
  const route = getRouteEndpoints(lobby.stopId, lobby.direction, lobby.meetingPoint);
  const parsedMeeting = parseMeetingPoint(lobby.meetingPoint);
  const isJoined = lobby.participants.some((p) => p.userId === currentUser.id);
  const seatsFilled = lobby.participants.length;
  const seatsLeft = Math.max(0, lobby.maxSeats - seatsFilled);
  const isFull = seatsLeft === 0;
  const isLadiesBlocked =
    lobby.genderPreference === 'ladies_only' &&
    currentUser.gender !== 'female' &&
    !isJoined;
  const isJoining = joiningId === lobby.id;

  const statusBadge =
    lobby.status === 'booked'
      ? { label: `${provider.name} Booked`, bg: 'var(--brand-soft)', fg: 'var(--brand)' }
      : lobby.status === 'on_the_way'
        ? { label: 'On the Way', bg: 'var(--brand-soft)', fg: 'var(--brand)' }
        : isFull
          ? { label: 'Car Full', bg: 'var(--amber-soft)', fg: 'var(--amber)' }
          : {
              label: `${seatsLeft} ${seatsLeft === 1 ? 'seat' : 'seats'} left`,
              bg: 'var(--brand-soft)',
              fg: 'var(--brand)',
            };

  return (
    <article
      className="fs-card rounded-[1.5rem] p-4 transition-all"
      style={
        isJoined
          ? {
              borderColor: 'color-mix(in srgb, var(--brand) 38%, var(--border-subtle))',
            }
          : undefined
      }
    >
      {/* Top Meta Row */}
      <div className="flex items-center justify-between gap-2 mb-3">
        <div className="flex items-center flex-wrap gap-1.5">
          <span
            className="text-[11px] font-extrabold px-2.5 py-0.5 rounded-full"
            style={{ backgroundColor: provider.badgeBg, color: provider.badgeFg }}
          >
            {provider.name}
          </span>

          <span
            className="inline-flex items-center gap-1 text-[11px] font-bold px-2.5 py-0.5 rounded-full"
            style={{ backgroundColor: statusBadge.bg, color: statusBadge.fg }}
          >
            <Clock className="w-3 h-3" aria-hidden="true" />
            {lobby.departureLabel}
          </span>

          <span
            className="text-[11px] font-semibold px-2.5 py-0.5 rounded-full"
            style={{
              backgroundColor: 'var(--bg-elevated)',
              color: 'var(--text-secondary)',
            }}
          >
            {lobby.vehicleType === 'grab_6'
              ? provider.sixSeatLabel
              : provider.fourSeatLabel.toLowerCase() === provider.name.toLowerCase()
                ? `${lobby.maxSeats}-Seater`
                : provider.fourSeatLabel}
          </span>

          {isJoined && (
            <span
              className="text-[11px] font-bold px-2 py-0.5 rounded-full"
              style={{ backgroundColor: 'var(--brand-soft)', color: 'var(--brand)' }}
            >
              Joined
            </span>
          )}

          {lobby.genderPreference === 'ladies_only' && (
            <span
              className="inline-flex items-center gap-1 text-[11px] font-bold px-2.5 py-0.5 rounded-full"
              style={{ backgroundColor: 'var(--rose-soft)', color: 'var(--rose)' }}
            >
              <ShieldCheck className="w-3 h-3" aria-hidden="true" />
              Ladies Only
            </span>
          )}
        </div>

        <span
          className="text-[11px] font-mono-num font-medium shrink-0"
          style={{ color: 'var(--text-muted)' }}
        >
          {timeAgo(lobby.createdAt)}
        </span>
      </div>

      {/* Route & Fare Row */}
      <div className="flex items-start justify-between gap-3 mb-3.5">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 text-[14.5px] font-extrabold tracking-tight">
            <span className="truncate">{route.pickup}</span>
            <ArrowRight
              className="w-3.5 h-3.5 shrink-0"
              style={{ color: 'var(--brand)' }}
              aria-hidden="true"
            />
            <span className="truncate">{route.dropoff}</span>
          </div>
          <p
            className="text-xs mt-1 mb-0 flex items-center gap-1 truncate"
            style={{ color: 'var(--text-secondary)' }}
          >
            <MapPin className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--text-muted)' }} aria-hidden="true" />
            <span className="truncate">{parsedMeeting.display}</span>
          </p>
        </div>

        <div className="text-right shrink-0">
          <div
            className="text-[19px] font-extrabold font-mono-num leading-none tracking-tight"
            style={{ color: 'var(--text-primary)' }}
          >
            {formatRm(breakdown.perPersonFull)}
          </div>
          <div
            className="text-[10.5px] font-bold mt-1"
            style={{ color: 'var(--brand)' }}
          >
            /pax full · Save {breakdown.savingsPercentFull}%
          </div>
          {seatsFilled >= 2 && !isFull && ['open', 'ready'].includes(lobby.status) && (
            <div
              className="text-[10px] font-semibold font-mono-num mt-0.5"
              style={{ color: 'var(--text-muted)' }}
            >
              or {formatRm(breakdown.totalFare / (seatsFilled + 1))} if go w/ {seatsFilled + 1}
            </div>
          )}
        </div>
      </div>

      {/* Clean Seat Strip */}
      <div
        className="rounded-2xl px-3 py-2.5 mb-3.5 flex items-center justify-between gap-3"
        style={{
          backgroundColor: 'color-mix(in srgb, var(--bg-elevated) 75%, var(--bg-surface))',
        }}
      >
        <div className="flex items-center gap-1.5">
          {Array.from({ length: lobby.maxSeats }).map((_, index) => {
            const rider = lobby.participants[index];
            return rider ? (
              <div
                key={rider.id}
                title={`${rider.fullName} (${rider.tpNumber})`}
                className="w-8 h-8 rounded-full border relative shrink-0"
                style={{
                  borderColor: rider.isHost ? 'var(--brand)' : 'var(--border-subtle)',
                }}
              >
                <RiderAvatar
                  fullName={rider.fullName}
                  isHost={rider.isHost}
                  size="sm"
                  className="!w-full !h-full !text-[11px]"
                />
                {rider.isHost && (
                  <span
                    className="absolute -bottom-0.5 -right-0.5 w-3.5 h-3.5 rounded-full text-[8px] flex items-center justify-center font-black"
                    style={{
                      backgroundColor: 'var(--bg-surface)',
                      color: 'var(--brand)',
                      border: '1.5px solid var(--brand)',
                    }}
                    title="Ride Host"
                  >
                    H
                  </span>
                )}
              </div>
            ) : (
              <div
                key={`empty-${index}`}
                className="w-8 h-8 rounded-full flex items-center justify-center text-[11px] font-bold border border-dashed"
                style={{
                  borderColor: 'var(--border-strong)',
                  color: 'var(--text-muted)',
                }}
                aria-label="Open seat"
              >
                +
              </div>
            );
          })}
        </div>

        <div className="text-right">
          <div className="text-xs font-extrabold font-mono-num flex items-center justify-end gap-1">
            <Users className="w-3.5 h-3.5" style={{ color: 'var(--text-muted)' }} aria-hidden="true" />
            <span>
              {seatsFilled}/{lobby.maxSeats}
            </span>
          </div>
          <div className="text-[10.5px] font-medium" style={{ color: 'var(--text-muted)' }}>
            {isFull ? 'Full' : `${seatsLeft} open`}
          </div>
        </div>
      </div>

      {/* Action Footer */}
      <div className="flex items-center justify-between gap-3">
        <div className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
          Est.{' '}
          <span className="font-mono-num font-bold" style={{ color: 'var(--text-secondary)' }}>
            {formatRm(breakdown.totalFare)}
          </span>{' '}
          · <span className="font-mono-num font-semibold">#{lobby.shortCode}</span>
        </div>

        {isJoined ? (
          <button
            type="button"
            onClick={() => onOpen(lobby)}
            className="px-4 py-2 rounded-full text-xs font-bold inline-flex items-center gap-1 transition-transform active:scale-[0.97] cursor-pointer border-0 fs-focus-ring"
            style={{
              backgroundColor: 'var(--text-primary)',
              color: 'var(--bg-surface)',
            }}
          >
            <span>Open Lobby</span>
            <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
        ) : (
          <button
            type="button"
            disabled={isFull || isLadiesBlocked || isJoining || !['open', 'ready'].includes(lobby.status)}
            onClick={() => onJoin(lobby)}
            className="px-4 py-2 rounded-full text-xs font-bold transition-transform active:scale-[0.97] cursor-pointer border-0 disabled:opacity-45 disabled:cursor-not-allowed fs-focus-ring"
            style={{
              backgroundColor:
                isFull || isLadiesBlocked ? 'var(--bg-elevated)' : 'var(--brand)',
              color:
                isFull || isLadiesBlocked
                  ? 'var(--text-muted)'
                  : 'var(--brand-text)',
            }}
          >
            {isJoining
              ? 'Joining...'
              : isLadiesBlocked
                ? 'Ladies Only'
                : isFull
                  ? 'Car Full'
                  : `Grab Seat #${seatsFilled + 1}`}
          </button>
        )}
      </div>
    </article>
  );
}
