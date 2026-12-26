import {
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
      className="fs-card fs-ride-card rounded-[1.5rem] p-3.5 sm:p-4 transition-all"
      style={
        isJoined
          ? {
              borderColor: 'color-mix(in srgb, var(--brand) 42%, var(--border-subtle))',
            }
          : undefined
      }
    >
      {/* Top Meta Row — single crisp line, never wraps */}
      <div className="flex items-center justify-between gap-2 mb-3 flex-nowrap">
        <div className="flex items-center gap-1.5 min-w-0 overflow-hidden">
          <span
            className="fs-rc-badge font-extrabold px-2 py-0.5 rounded-full shrink-0 leading-snug"
            style={{ backgroundColor: provider.badgeBg, color: provider.badgeFg }}
          >
            {provider.name}
          </span>

          <span
            className="fs-rc-badge inline-flex items-center gap-1 font-bold px-2 py-0.5 rounded-full shrink-0 leading-snug"
            style={{ backgroundColor: statusBadge.bg, color: statusBadge.fg }}
          >
            <Clock className="w-3 h-3 shrink-0" aria-hidden="true" />
            <span>{lobby.departureLabel}</span>
          </span>

          {lobby.vehicleType === 'grab_6' && (
            <span
              className="fs-rc-badge font-semibold px-2 py-0.5 rounded-full shrink-0 leading-snug"
              style={{
                backgroundColor: 'var(--bg-elevated)',
                color: 'var(--text-secondary)',
              }}
            >
              6-Seat
            </span>
          )}

          {lobby.genderPreference === 'ladies_only' && (
            <span
              className="fs-rc-badge inline-flex items-center gap-1 font-bold px-2 py-0.5 rounded-full shrink-0 leading-snug"
              style={{ backgroundColor: 'var(--rose-soft)', color: 'var(--rose)' }}
            >
              <ShieldCheck className="w-3 h-3 shrink-0" aria-hidden="true" />
              <span>Ladies</span>
            </span>
          )}
        </div>

        <span
          className="fs-rc-badge font-mono-num font-medium shrink-0"
          style={{ color: 'var(--text-muted)' }}
        >
          {timeAgo(lobby.createdAt)}
        </span>
      </div>

      {/* Route & Fare Row — vertical pickup/dropoff so neither name clips mid-word */}
      <div className="flex items-start justify-between gap-3 mb-2">
        <div className="flex items-stretch gap-2 min-w-0 flex-1">
          {/* Minimal Route Rail */}
          <div className="flex flex-col items-center py-1 shrink-0" aria-hidden="true">
            <span
              className="w-2 h-2 rounded-full shrink-0"
              style={{ backgroundColor: 'var(--brand)' }}
            />
            <span
              className="w-px flex-1 my-0.5 min-h-[12px]"
              style={{ backgroundColor: 'var(--border-strong)' }}
            />
            <span
              className="w-2 h-2 rounded-[3px] shrink-0"
              style={{ backgroundColor: 'var(--text-primary)' }}
            />
          </div>

          <div className="min-w-0 flex-1 flex flex-col justify-between gap-1">
            <div
              className="fs-rc-stop font-extrabold tracking-tight truncate leading-tight"
              style={{ color: 'var(--text-primary)' }}
            >
              {route.pickup}
            </div>
            <div
              className="fs-rc-stop font-bold tracking-tight truncate leading-tight"
              style={{ color: 'var(--text-secondary)' }}
            >
              {route.dropoff}
            </div>
          </div>
        </div>

        <div className="text-right shrink-0">
          <div
            className="fs-rc-price font-extrabold font-mono-num leading-none tracking-tight"
            style={{ color: 'var(--text-primary)' }}
          >
            {formatRm(breakdown.perPersonFull)}
          </div>
          <div
            className="fs-rc-sub font-bold mt-1 leading-none"
            style={{ color: 'var(--brand)' }}
          >
            /pax · -{breakdown.savingsPercentFull}%
          </div>
          {seatsFilled >= 2 && !isFull && ['open', 'ready'].includes(lobby.status) && (
            <div
              className="text-[10px] font-semibold font-mono-num mt-1 leading-none whitespace-nowrap"
              style={{ color: 'var(--text-muted)' }}
            >
              {formatRm(breakdown.totalFare / (seatsFilled + 1))} w/ {seatsFilled + 1}
            </div>
          )}
        </div>
      </div>

      {/* Full-width Meeting Point */}
      <p
        className="fs-rc-sub mt-0 mb-3 flex items-center gap-1.5 min-w-0"
        style={{ color: 'var(--text-muted)' }}
      >
        <MapPin className="w-3 h-3 shrink-0" aria-hidden="true" />
        <span className="truncate">{parsedMeeting.display}</span>
      </p>

      {/* Clean Seat Strip */}
      <div
        className="rounded-2xl px-2.5 sm:px-3 py-2 mb-3 flex items-center justify-between gap-2"
        style={{
          backgroundColor: 'color-mix(in srgb, var(--bg-elevated) 78%, var(--bg-surface))',
        }}
      >
        <div className="flex items-center gap-1.5 min-w-0">
          {Array.from({ length: lobby.maxSeats }).map((_, index) => {
            const rider = lobby.participants[index];
            const avatarDim = lobby.maxSeats > 4 ? 'w-7 h-7' : 'w-7 h-7 sm:w-8 sm:h-8';
            return rider ? (
              <div
                key={rider.id}
                title={`${rider.fullName} (${rider.tpNumber})`}
                className={`${avatarDim} rounded-full border relative shrink-0`}
                style={{
                  borderColor: rider.isHost ? 'var(--brand)' : 'var(--border-subtle)',
                }}
              >
                <RiderAvatar
                  fullName={rider.fullName}
                  isHost={rider.isHost}
                  size="sm"
                  className="!w-full !h-full !text-[10.5px]"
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
                className={`${avatarDim} rounded-full flex items-center justify-center text-[11px] font-bold border border-dashed shrink-0`}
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

        <div className="text-right shrink-0">
          <div className="fs-rc-badge font-extrabold font-mono-num flex items-center justify-end gap-1 leading-tight">
            <Users className="w-3 h-3 shrink-0" style={{ color: 'var(--text-muted)' }} aria-hidden="true" />
            <span>
              {seatsFilled}/{lobby.maxSeats}
            </span>
          </div>
          <div
            className="text-[10px] font-semibold leading-tight mt-0.5 whitespace-nowrap"
            style={{ color: isFull ? 'var(--amber)' : 'var(--text-muted)' }}
          >
            {isFull ? 'Full' : `${seatsLeft} open`}
          </div>
        </div>
      </div>

      {/* Action Footer */}
      <div className="flex items-center justify-between gap-2 flex-nowrap">
        <div
          className="fs-rc-sub flex items-center gap-1.5 min-w-0 truncate"
          style={{ color: 'var(--text-muted)' }}
        >
          <span>
            Est.{' '}
            <span className="font-mono-num font-bold" style={{ color: 'var(--text-secondary)' }}>
              {formatRm(breakdown.totalFare)}
            </span>
          </span>
          <span aria-hidden="true">·</span>
          <span className="font-mono-num font-semibold">#{lobby.shortCode}</span>
          {isJoined && (
            <>
              <span aria-hidden="true">·</span>
              <span className="font-bold" style={{ color: 'var(--brand)' }}>
                Joined
              </span>
            </>
          )}
        </div>

        {isJoined ? (
          <button
            type="button"
            onClick={() => onOpen(lobby)}
            className="fs-rc-cta rounded-full font-bold inline-flex items-center gap-1 transition-transform active:scale-[0.97] cursor-pointer border-0 shrink-0 fs-focus-ring"
            style={{
              backgroundColor: 'var(--text-primary)',
              color: 'var(--bg-surface)',
            }}
          >
            <span>Open Lobby</span>
            <ChevronRight className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          </button>
        ) : (
          <button
            type="button"
            disabled={isFull || isLadiesBlocked || isJoining || !['open', 'ready'].includes(lobby.status)}
            onClick={() => onJoin(lobby)}
            className="fs-rc-cta rounded-full font-bold transition-transform active:scale-[0.97] cursor-pointer border-0 shrink-0 disabled:opacity-45 disabled:cursor-not-allowed fs-focus-ring"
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
