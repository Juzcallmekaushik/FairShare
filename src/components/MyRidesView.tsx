import {
  AlertTriangle,
  Car,
  CheckCircle2,
  ChevronRight,
  Clock,
  Compass,
  Lock,
  MapPin,
  Sparkles,
  Users,
} from 'lucide-react';
import { getRideProvider } from '../data/providers';
import {
  calculateFareBreakdown,
  formatRm,
  getCompletedTripSettlement,
  getRouteEndpoints,
  parseMeetingPoint,
  timeAgo,
} from '../lib/utils';
import { RiderAvatar } from './RiderAvatar';
import type { RideLobby, StudentProfile } from '../types';

interface MyRidesViewProps {
  currentUser: StudentProfile;
  lobbies: RideLobby[];
  onOpenLobby: (lobby: RideLobby) => void;
  onGoToStops: () => void;
}

const STATUS_META: Record<
  string,
  { label: string; bg: string; fg: string; pulse?: boolean }
> = {
  open: { label: 'Open', bg: 'var(--brand-soft)', fg: 'var(--brand)', pulse: true },
  ready: { label: 'Ready', bg: 'var(--amber-soft)', fg: 'var(--amber)', pulse: true },
  booked: { label: 'Booked', bg: 'var(--brand-soft)', fg: 'var(--brand)', pulse: true },
  on_the_way: { label: 'On the Way', bg: 'var(--brand-soft)', fg: 'var(--brand)', pulse: true },
};

export function MyRidesView({
  currentUser,
  lobbies,
  onOpenLobby,
  onGoToStops,
}: MyRidesViewProps) {
  const myLobbies = lobbies.filter((l) =>
    l.participants.some((p) => p.userId === currentUser.id)
  );
  const active = myLobbies.filter((l) =>
    ['open', 'ready', 'booked', 'on_the_way'].includes(l.status)
  );
  const completed = myLobbies.filter((l) => l.status === 'completed');

  const completedWithSettlement = completed.map((lobby) => ({
    lobby,
    settlement: getCompletedTripSettlement(lobby, currentUser.id),
  }));
  const myUnpaidTrips = completedWithSettlement.filter((item) => item.settlement.userUnpaid);
  const hostOwedTrips = completedWithSettlement.filter(
    (item) => item.settlement.isHost && item.settlement.unpaidCoRiderCount > 0
  );
  const totalUserOwedRm = myUnpaidTrips.reduce((sum, item) => sum + item.settlement.owedRm, 0);
  const totalHostOwedRm = hostOwedTrips.reduce((sum, item) => sum + item.settlement.owedRm, 0);

  const computedSaved = completedWithSettlement.reduce(
    (sum, item) => sum + item.settlement.realizedSavedRm,
    0
  );
  const settledTripsCount = completedWithSettlement.filter((item) => !item.settlement.userUnpaid).length;
  const totalSavedRm = computedSaved;
  const totalTrips = Math.max(currentUser.ridesCompleted ?? 0, settledTripsCount);

  return (
    <div className="px-4 pt-3 pb-28 flex flex-col gap-5">
      {/* Urgent Unpaid Share Banner — Co-rider owes money & account is locked */}
      {myUnpaidTrips.length > 0 && (
        <div
          className="rounded-[1.4rem] p-4 border flex flex-col gap-3"
          style={{
            backgroundColor: 'var(--danger-soft)',
            borderColor: 'color-mix(in srgb, var(--danger) 35%, transparent)',
          }}
        >
          <div className="flex items-start gap-2.5">
            <div
              className="w-9 h-9 rounded-xl flex items-center justify-center shrink-0 mt-0.5"
              style={{ backgroundColor: 'var(--danger)', color: '#ffffff' }}
            >
              <Lock className="w-4 h-4" aria-hidden="true" />
            </div>
            <div className="min-w-0 flex-1">
              <div className="text-xs font-extrabold" style={{ color: 'var(--danger)' }}>
                Unpaid Ride — Account Restricted
              </div>
              <p className="text-[11.5px] leading-snug mt-0.5 m-0" style={{ color: 'var(--text-primary)' }}>
                You still owe{' '}
                <strong className="font-mono-num">{formatRm(totalUserOwedRm)}</strong> across{' '}
                {myUnpaidTrips.length} {myUnpaidTrips.length === 1 ? 'ride' : 'rides'}. Joining or
                starting new rides is locked until settled.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => onOpenLobby(myUnpaidTrips[0].lobby)}
            className="w-full py-2.5 px-3 rounded-xl text-xs font-extrabold border-0 cursor-pointer fs-focus-ring"
            style={{ backgroundColor: 'var(--danger)', color: '#ffffff' }}
          >
            Settle {formatRm(myUnpaidTrips[0].settlement.owedRm)} Now →
          </button>
        </div>
      )}

      {/* Host Pending Settlement Alert — Co-rider(s) owe the booker */}
      {myUnpaidTrips.length === 0 && hostOwedTrips.length > 0 && (
        <div
          className="rounded-[1.35rem] px-3.5 py-3 border flex items-center justify-between gap-3"
          style={{
            backgroundColor: 'var(--amber-soft)',
            borderColor: 'color-mix(in srgb, var(--amber) 35%, transparent)',
          }}
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <AlertTriangle className="w-4 h-4 shrink-0" style={{ color: 'var(--amber)' }} aria-hidden="true" />
            <div className="min-w-0">
              <div className="text-xs font-extrabold" style={{ color: 'var(--amber)' }}>
                Pending Settlement · {formatRm(totalHostOwedRm)} owed
              </div>
              <div className="text-[11px] truncate" style={{ color: 'var(--text-secondary)' }}>
                Unpaid riders are locked from new rides until they pay you.
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={() => onOpenLobby(hostOwedTrips[0].lobby)}
            className="text-[11px] font-extrabold px-2.5 py-1.5 rounded-xl border-0 cursor-pointer shrink-0 fs-focus-ring"
            style={{ backgroundColor: 'var(--amber)', color: '#ffffff' }}
          >
            Review
          </button>
        </div>
      )}
      {/* Compact Savings & Trips Hero Strip */}
      {totalTrips > 0 && (
        <div className="grid grid-cols-2 gap-2.5">
          <div
            className="fs-card rounded-[1.35rem] p-3.5 flex flex-col gap-1"
            style={{
              background:
                'linear-gradient(135deg, color-mix(in srgb, var(--brand-soft) 72%, var(--bg-surface)) 0%, var(--bg-surface) 100%)',
            }}
          >
            <span
              className="text-[10.5px] font-bold uppercase tracking-wider flex items-center gap-1"
              style={{ color: 'var(--brand)' }}
            >
              <Sparkles className="w-3 h-3" aria-hidden="true" />
              Total Saved
            </span>
            <span
              className="text-xl font-black font-mono-num tracking-tight"
              style={{ color: 'var(--brand)' }}
            >
              {formatRm(totalSavedRm)}
            </span>
          </div>

          <div className="fs-card rounded-[1.35rem] p-3.5 flex flex-col gap-1">
            <span
              className="text-[10.5px] font-bold uppercase tracking-wider flex items-center gap-1"
              style={{ color: 'var(--text-muted)' }}
            >
              <Car className="w-3 h-3" aria-hidden="true" />
              Shared Trips
            </span>
            <span className="text-xl font-black font-mono-num tracking-tight">
              {totalTrips}{' '}
              <span className="text-xs font-bold" style={{ color: 'var(--text-muted)' }}>
                {totalTrips === 1 ? 'ride' : 'rides'}
              </span>
            </span>
          </div>
        </div>
      )}

      {/* Active Rides Section */}
      <section className="flex flex-col gap-2.5">
        <div className="flex items-center justify-between px-0.5">
          <h2
            className="text-[11px] font-extrabold uppercase tracking-wider m-0"
            style={{ color: 'var(--text-muted)' }}
          >
            Active Rides
          </h2>
          <span
            className="text-[11px] font-bold font-mono-num px-2 py-0.5 rounded-full"
            style={{
              backgroundColor: active.length > 0 ? 'var(--brand-soft)' : 'var(--bg-elevated)',
              color: active.length > 0 ? 'var(--brand)' : 'var(--text-muted)',
            }}
          >
            {active.length}
          </span>
        </div>

        {active.length > 0 ? (
          <div className="flex flex-col gap-3">
            {active.map((lobby) => {
              const route = getRouteEndpoints(lobby.stopId, lobby.direction, lobby.meetingPoint);
              const parsedMeeting = parseMeetingPoint(lobby.meetingPoint);
              const breakdown = calculateFareBreakdown(lobby);
              const provider = getRideProvider(lobby.rideProvider);
              const statusMeta = STATUS_META[lobby.status] ?? STATUS_META.open;
              const seatsFilled = lobby.participants.length;
              const seatsLeft = Math.max(0, lobby.maxSeats - seatsFilled);

              return (
                <button
                  key={lobby.id}
                  type="button"
                  onClick={() => onOpenLobby(lobby)}
                  className="fs-card fs-ride-card w-full text-left rounded-[1.5rem] p-3.5 sm:p-4 flex flex-col gap-3 cursor-pointer transition-all active:scale-[0.985] fs-focus-ring"
                  style={{
                    borderColor: 'color-mix(in srgb, var(--brand) 42%, var(--border-subtle))',
                  }}
                >
                  {/* Top Pill Row — crisp single line */}
                  <div className="flex items-center justify-between gap-2 flex-nowrap">
                    <div className="flex items-center gap-1.5 min-w-0 overflow-hidden">
                      <span
                        className="fs-rc-badge font-extrabold px-2.5 py-0.5 rounded-full inline-flex items-center gap-1.5 shrink-0 leading-snug"
                        style={{ backgroundColor: statusMeta.bg, color: statusMeta.fg }}
                      >
                        {statusMeta.pulse && (
                          <span
                            className="w-1.5 h-1.5 rounded-full animate-pulse shrink-0"
                            style={{ backgroundColor: statusMeta.fg }}
                          />
                        )}
                        <span>{statusMeta.label}</span>
                      </span>
                      <span
                        className="fs-rc-badge font-extrabold px-2 py-0.5 rounded-full shrink-0 leading-snug"
                        style={{ backgroundColor: provider.badgeBg, color: provider.badgeFg }}
                      >
                        {provider.name}
                      </span>
                      {lobby.grabPlate ? (
                        <span
                          className="fs-rc-badge font-extrabold font-mono-num px-2 py-0.5 rounded-full shrink-0 leading-snug"
                          style={{
                            backgroundColor: 'var(--bg-elevated)',
                            color: 'var(--text-primary)',
                          }}
                        >
                          {lobby.grabPlate}
                        </span>
                      ) : (
                        <span
                          className="fs-rc-badge inline-flex items-center gap-1 font-semibold shrink-0 leading-snug"
                          style={{ color: 'var(--text-muted)' }}
                        >
                          <Clock className="w-3 h-3 shrink-0" aria-hidden="true" />
                          <span>{lobby.departureLabel}</span>
                        </span>
                      )}
                    </div>
                    <span
                      className="fs-rc-badge font-mono-num font-bold shrink-0"
                      style={{ color: 'var(--text-muted)' }}
                    >
                      #{lobby.shortCode}
                    </span>
                  </div>

                  {/* Vertical Route Rail + Per-Person Fare */}
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-stretch gap-2 min-w-0 flex-1">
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
                        {formatRm(breakdown.perPersonCurrent)}
                      </div>
                      <div
                        className="fs-rc-sub font-bold mt-1 leading-none"
                        style={{ color: 'var(--brand)' }}
                      >
                        {seatsLeft > 0
                          ? `now · ${formatRm(breakdown.perPersonFull)} full`
                          : '/pax split'}
                      </div>
                    </div>
                  </div>

                  {/* Meeting Point Line */}
                  <div
                    className="fs-rc-sub -mt-1 flex items-center gap-1.5 min-w-0"
                    style={{ color: 'var(--text-muted)' }}
                  >
                    <MapPin className="w-3 h-3 shrink-0" aria-hidden="true" />
                    <span className="truncate">{parsedMeeting.display}</span>
                  </div>

                  {/* Seat Strip + Action Pill */}
                  <div
                    className="rounded-2xl px-2.5 sm:px-3 py-2 flex items-center justify-between gap-2"
                    style={{
                      backgroundColor:
                        'color-mix(in srgb, var(--bg-elevated) 78%, var(--bg-surface))',
                    }}
                  >
                    <div className="flex items-center gap-1.5 min-w-0">
                      {Array.from({ length: lobby.maxSeats }).map((_, index) => {
                        const rider = lobby.participants[index];
                        const avatarDim = lobby.maxSeats > 4 ? 'w-6 h-6' : 'w-7 h-7';
                        return rider ? (
                          <div
                            key={rider.id}
                            className={`${avatarDim} rounded-full border relative shrink-0`}
                            style={{
                              borderColor: rider.isHost ? 'var(--brand)' : 'var(--border-subtle)',
                            }}
                          >
                            <RiderAvatar
                              fullName={rider.fullName}
                              isHost={rider.isHost}
                              size="sm"
                              className="!w-full !h-full !text-[10px]"
                            />
                          </div>
                        ) : (
                          <div
                            key={`open-${index}`}
                            className={`${avatarDim} rounded-full flex items-center justify-center text-[10px] font-bold border border-dashed shrink-0`}
                            style={{
                              borderColor: 'var(--border-strong)',
                              color: 'var(--text-muted)',
                            }}
                            aria-hidden="true"
                          >
                            +
                          </div>
                        );
                      })}
                      <span
                        className="fs-rc-sub font-mono-num font-bold ml-1 shrink-0"
                        style={{ color: 'var(--text-secondary)' }}
                      >
                        {seatsFilled}/{lobby.maxSeats}
                      </span>
                    </div>

                    <span
                      className="fs-rc-cta rounded-full font-bold inline-flex items-center gap-0.5 shrink-0"
                      style={{
                        backgroundColor: 'var(--text-primary)',
                        color: 'var(--bg-surface)',
                      }}
                    >
                      <span>Open Lobby</span>
                      <ChevronRight className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        ) : (
          <div className="fs-card rounded-[1.5rem] p-5 flex flex-col items-center text-center gap-3.5">
            <div
              className="w-12 h-12 rounded-2xl flex items-center justify-center p-2"
              style={{
                background:
                  'linear-gradient(135deg, var(--brand-soft) 0%, var(--bg-elevated) 100%)',
              }}
            >
              <img
                src="/logo.png?v=3"
                alt=""
                width={32}
                height={32}
                className="w-full h-full object-contain"
                aria-hidden="true"
              />
            </div>

            <div className="space-y-1 max-w-[260px]">
              <h3 className="text-[15px] font-extrabold tracking-tight m-0">
                No active ride right now
              </h3>
              <p
                className="text-xs leading-relaxed m-0"
                style={{ color: 'var(--text-secondary)' }}
              >
                Join or start a ride lobby at your stop to split Grab, Bolt, inDrive, AirAsia Move & Maxim
                fares.
              </p>
            </div>

            <button
              type="button"
              onClick={onGoToStops}
              className="w-full py-3 px-4 rounded-2xl text-xs font-extrabold flex items-center justify-center gap-1.5 cursor-pointer border-0 transition-transform active:scale-[0.985] fs-focus-ring"
              style={{
                background: 'linear-gradient(135deg, #059669 0%, #047857 100%)',
                color: '#ffffff',
                boxShadow: '0 8px 18px -8px rgba(5, 150, 105, 0.5)',
              }}
            >
              <Compass className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Browse Bus Stops</span>
            </button>
          </div>
        )}
      </section>

      {/* Completed Trips Section */}
      {completed.length > 0 && (
        <section className="flex flex-col gap-2.5">
          <div className="flex items-center justify-between px-0.5">
            <h2
              className="text-[11px] font-extrabold uppercase tracking-wider m-0"
              style={{ color: 'var(--text-muted)' }}
            >
              Completed Trips
            </h2>
            <span
              className="text-[11px] font-bold font-mono-num px-2 py-0.5 rounded-full"
              style={{
                backgroundColor: 'var(--bg-elevated)',
                color: 'var(--text-muted)',
              }}
            >
              {completed.length}
            </span>
          </div>

          <div className="flex flex-col gap-2.5">
            {completedWithSettlement.map(({ lobby, settlement }) => {
              const route = getRouteEndpoints(lobby.stopId, lobby.direction, lobby.meetingPoint);
              const breakdown = calculateFareBreakdown(lobby);
              const provider = getRideProvider(lobby.rideProvider);
              const riderCountLabel = `${breakdown.currentRiders} ${breakdown.currentRiders === 1 ? 'rider' : 'riders'}`;

              return (
                <button
                  key={lobby.id}
                  type="button"
                  onClick={() => onOpenLobby(lobby)}
                  className="fs-card fs-ride-card w-full text-left rounded-[1.4rem] p-3.5 sm:p-4 flex flex-col gap-3 cursor-pointer transition-transform active:scale-[0.985] fs-focus-ring"
                  style={
                    settlement.userUnpaid
                      ? {
                          borderColor: 'color-mix(in srgb, var(--danger) 48%, var(--border-subtle))',
                        }
                      : settlement.isHost && settlement.unpaidCoRiderCount > 0
                        ? {
                            borderColor: 'color-mix(in srgb, var(--amber) 48%, var(--border-subtle))',
                          }
                        : undefined
                  }
                >
                  {/* Top Row: Honest Payment Status chip + Provider + Time */}
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      {settlement.userUnpaid ? (
                        <span
                          className="inline-flex items-center gap-1 text-[10.5px] font-extrabold px-2 py-0.5 rounded-full"
                          style={{ backgroundColor: 'var(--danger-soft)', color: 'var(--danger)' }}
                        >
                          <AlertTriangle className="w-3 h-3" aria-hidden="true" />
                          Unpaid
                        </span>
                      ) : settlement.isHost && settlement.unpaidCoRiderCount > 0 ? (
                        <span
                          className="inline-flex items-center gap-1 text-[10.5px] font-extrabold px-2 py-0.5 rounded-full"
                          style={{ backgroundColor: 'var(--amber-soft)', color: 'var(--amber)' }}
                        >
                          <AlertTriangle className="w-3 h-3" aria-hidden="true" />
                          {settlement.unpaidCoRiderCount} Unpaid
                        </span>
                      ) : (
                        <span
                          className="inline-flex items-center gap-1 text-[10.5px] font-extrabold px-2 py-0.5 rounded-full"
                          style={{ backgroundColor: 'var(--brand-soft)', color: 'var(--brand)' }}
                        >
                          <CheckCircle2 className="w-3 h-3" aria-hidden="true" />
                          Settled
                        </span>
                      )}
                      <span
                        className="text-[10.5px] font-extrabold px-2 py-0.5 rounded-full"
                        style={{ backgroundColor: provider.badgeBg, color: provider.badgeFg }}
                      >
                        {provider.name}
                      </span>
                    </div>
                    <span
                      className="text-[11px] font-medium shrink-0"
                      style={{ color: 'var(--text-muted)' }}
                    >
                      {timeAgo(lobby.createdAt)}
                    </span>
                  </div>

                  {/* Vertical Route Rail */}
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex items-stretch gap-2 min-w-0 flex-1">
                      <div className="flex flex-col items-center py-1 shrink-0" aria-hidden="true">
                        <span
                          className="w-2 h-2 rounded-full shrink-0"
                          style={{
                            backgroundColor: settlement.userUnpaid
                              ? 'var(--danger)'
                              : settlement.isHost && settlement.unpaidCoRiderCount > 0
                                ? 'var(--amber)'
                                : 'var(--brand)',
                          }}
                        />
                        <span
                          className="w-px flex-1 my-0.5 min-h-[10px]"
                          style={{ backgroundColor: 'var(--border-strong)' }}
                        />
                        <span
                          className="w-2 h-2 rounded-[3px] shrink-0"
                          style={{ backgroundColor: 'var(--text-primary)' }}
                        />
                      </div>
                      <div className="min-w-0 flex-1 flex flex-col justify-between gap-1">
                        <div className="fs-rc-stop font-extrabold truncate leading-tight">
                          {route.pickup}
                        </div>
                        <div
                          className="fs-rc-stop font-bold truncate leading-tight"
                          style={{ color: 'var(--text-secondary)' }}
                        >
                          {route.dropoff}
                        </div>
                      </div>
                    </div>
                    <ChevronRight
                      className="w-4 h-4 shrink-0"
                      style={{ color: 'var(--text-muted)' }}
                      aria-hidden="true"
                    />
                  </div>

                  {/* Honest Receipt / Settlement Summary Strip */}
                  {settlement.userUnpaid ? (
                    <div
                      className="rounded-xl px-3 py-2 flex items-center justify-between gap-2 text-xs"
                      style={{ backgroundColor: 'var(--danger-soft)' }}
                    >
                      <span
                        className="inline-flex items-center gap-1.5 font-bold"
                        style={{ color: 'var(--danger)' }}
                      >
                        <Lock className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                        <span>
                          Unpaid{' '}
                          <strong className="font-mono-num">{formatRm(settlement.owedRm)}</strong>{' '}
                          ({riderCountLabel})
                        </span>
                      </span>
                      <span
                        className="text-[11px] font-extrabold px-2.5 py-0.5 rounded-full shrink-0"
                        style={{ backgroundColor: 'var(--danger)', color: '#ffffff' }}
                      >
                        Settle Now
                      </span>
                    </div>
                  ) : settlement.isHost && settlement.unpaidCoRiderCount > 0 ? (
                    <div
                      className="rounded-xl px-3 py-2 flex items-center justify-between gap-2 text-xs"
                      style={{ backgroundColor: 'var(--amber-soft)' }}
                    >
                      <span
                        className="inline-flex items-center gap-1.5 font-semibold"
                        style={{ color: 'var(--text-primary)' }}
                      >
                        <Users className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--amber)' }} />
                        <span>
                          Owed{' '}
                          <strong className="font-mono-num" style={{ color: 'var(--amber)' }}>
                            {formatRm(settlement.owedRm)}
                          </strong>{' '}
                          ({settlement.unpaidCoRiderCount}/{settlement.totalCoRiders} unpaid)
                        </span>
                      </span>
                      <span
                        className="text-[11px] font-extrabold px-2 py-0.5 rounded-full shrink-0"
                        style={{ backgroundColor: 'var(--amber)', color: '#ffffff' }}
                      >
                        Pending
                      </span>
                    </div>
                  ) : (
                    <div
                      className="rounded-xl px-3 py-2 flex items-center justify-between gap-2 text-xs"
                      style={{ backgroundColor: 'var(--bg-elevated)' }}
                    >
                      <span
                        className="inline-flex items-center gap-1.5 font-semibold"
                        style={{ color: 'var(--text-secondary)' }}
                      >
                        <Users className="w-3.5 h-3.5" style={{ color: 'var(--text-muted)' }} />
                        <span>
                          Paid{' '}
                          <strong className="font-mono-num" style={{ color: 'var(--text-primary)' }}>
                            {formatRm(settlement.netPaidRm)}
                          </strong>{' '}
                          ({riderCountLabel})
                        </span>
                      </span>
                      <span
                        className="text-[11px] font-mono-num font-extrabold px-2 py-0.5 rounded-full shrink-0"
                        style={{ backgroundColor: 'var(--brand-soft)', color: 'var(--brand)' }}
                      >
                        Saved {formatRm(settlement.realizedSavedRm)}
                      </span>
                    </div>
                  )}
                </button>
              );
            })}
          </div>
        </section>
      )}
    </div>
  );
}

