import {
  ArrowRight,
  Clock,
  MapPin,
  ShieldCheck,
  Sparkles,
  Users,
} from 'lucide-react';
import {
  calculateFareBreakdown,
  formatRm,
  getInitials,
  getRouteEndpoints,
  timeAgo,
} from '../lib/utils';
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
  const route = getRouteEndpoints(lobby.stopId, lobby.direction);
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
      ? { label: 'Grab Booked', bg: 'var(--brand-soft)', fg: 'var(--brand)' }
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
      className="rounded-3xl p-4 border transition-all"
      style={{
        backgroundColor: 'var(--bg-surface)',
        borderColor: isJoined ? 'var(--brand)' : 'var(--border-subtle)',
      }}
    >
      {/* Top Badges Row */}
      <div className="flex items-center justify-between gap-2 mb-3">
        <div className="flex items-center flex-wrap gap-1.5">
          <span
            className="inline-flex items-center gap-1 text-[11px] font-extrabold px-2.5 py-1 rounded-full"
            style={{ backgroundColor: statusBadge.bg, color: statusBadge.fg }}
          >
            <Clock className="w-3 h-3" />
            {lobby.departureLabel}
          </span>

          <span
            className="text-[11px] font-bold px-2.5 py-1 rounded-full"
            style={{
              backgroundColor: 'var(--bg-elevated)',
              color: 'var(--text-secondary)',
            }}
          >
            {lobby.maxSeats}-Seater
          </span>

          {lobby.genderPreference === 'ladies_only' && (
            <span
              className="inline-flex items-center gap-1 text-[11px] font-bold px-2.5 py-1 rounded-full"
              style={{ backgroundColor: 'var(--rose-soft)', color: 'var(--rose)' }}
            >
              <ShieldCheck className="w-3 h-3" />
              Ladies Only
            </span>
          )}
        </div>

        <span
          className="text-[11px] font-mono-num font-semibold shrink-0"
          style={{ color: 'var(--text-muted)' }}
        >
          {timeAgo(lobby.createdAt)}
        </span>
      </div>

      {/* Route & Price Row */}
      <div className="flex items-start justify-between gap-3 mb-3.5">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 text-sm font-extrabold tracking-tight">
            <span className="truncate">{route.pickup}</span>
            <ArrowRight
              className="w-3.5 h-3.5 shrink-0"
              style={{ color: 'var(--brand)' }}
            />
            <span className="truncate">{route.dropoff}</span>
          </div>
          <p
            className="text-xs mt-1 mb-0 flex items-center gap-1 truncate"
            style={{ color: 'var(--text-secondary)' }}
          >
            <MapPin className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--text-muted)' }} />
            <span className="truncate">{lobby.meetingPoint}</span>
          </p>
        </div>

        <div className="text-right shrink-0">
          <div
            className="text-lg font-extrabold font-mono-num leading-none"
            style={{ color: 'var(--brand)' }}
          >
            {formatRm(breakdown.perPersonFull)}
          </div>
          <div
            className="text-[11px] font-semibold mt-0.5"
            style={{ color: 'var(--text-muted)' }}
          >
            /pax if full
          </div>
        </div>
      </div>

      {/* Visual Car Seat Slots */}
      <div
        className="rounded-2xl p-3 mb-3.5 flex items-center justify-between gap-3"
        style={{ backgroundColor: 'var(--bg-elevated)' }}
      >
        <div className="flex items-center gap-2">
          {Array.from({ length: lobby.maxSeats }).map((_, index) => {
            const rider = lobby.participants[index];
            return rider ? (
              <div
                key={rider.id}
                title={`${rider.fullName} (${rider.tpNumber})`}
                className="w-9 h-9 rounded-full flex items-center justify-center text-xs font-extrabold border-2 relative"
                style={{
                  backgroundColor: rider.isHost ? 'var(--brand)' : 'var(--bg-surface)',
                  color: rider.isHost ? 'var(--brand-text)' : 'var(--text-primary)',
                  borderColor: rider.isHost ? 'var(--brand)' : 'var(--border-strong)',
                }}
              >
                {getInitials(rider.fullName)}
                {rider.isHost && (
                  <span
                    className="absolute -bottom-1 -right-1 w-4 h-4 rounded-full text-[9px] flex items-center justify-center font-black"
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
                className="w-9 h-9 rounded-full flex items-center justify-center text-[11px] font-bold border-2 border-dashed"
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
            <Users className="w-3.5 h-3.5" style={{ color: 'var(--brand)' }} />
            {seatsFilled}/{lobby.maxSeats}
          </div>
          <div
            className="text-[11px] font-semibold"
            style={{ color: 'var(--brand)' }}
          >
            Save {breakdown.savingsPercentFull}%
          </div>
        </div>
      </div>

      {/* Action Footer */}
      <div className="flex items-center justify-between gap-3">
        <div className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
          Est. Grab{' '}
          <span className="font-mono-num font-bold" style={{ color: 'var(--text-secondary)' }}>
            {formatRm(breakdown.totalFare)}
          </span>{' '}
          · Code <span className="font-mono-num font-bold">{lobby.shortCode}</span>
        </div>

        {isJoined ? (
          <button
            type="button"
            onClick={() => onOpen(lobby)}
            className="px-4 py-2.5 rounded-2xl text-xs font-extrabold flex items-center gap-1.5 transition-transform active:scale-[0.97] cursor-pointer"
            style={{
              backgroundColor: 'var(--brand)',
              color: 'var(--brand-text)',
            }}
          >
            <Sparkles className="w-3.5 h-3.5" />
            Open Lobby
          </button>
        ) : (
          <button
            type="button"
            disabled={isFull || isLadiesBlocked || isJoining || !['open', 'ready'].includes(lobby.status)}
            onClick={() => onJoin(lobby)}
            className="px-4 py-2.5 rounded-2xl text-xs font-extrabold transition-transform active:scale-[0.97] cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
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
