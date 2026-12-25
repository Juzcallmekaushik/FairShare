import {
  ArrowRight,
  Car,
  CheckCircle2,
  ChevronRight,
  Clock,
  Compass,
  Sparkles,
  Users,
} from 'lucide-react';
import { getRideProvider } from '../data/providers';
import {
  calculateFareBreakdown,
  formatRm,
  getRouteEndpoints,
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

  const computedSaved = completed.reduce(
    (sum, lobby) => sum + calculateFareBreakdown(lobby).savingsCurrent,
    0
  );
  const totalSavedRm = Math.max(currentUser.totalSavedRm ?? 0, computedSaved);
  const totalTrips = Math.max(currentUser.ridesCompleted ?? 0, completed.length);

  return (
    <div className="px-4 pt-3 pb-28 flex flex-col gap-5">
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
              const breakdown = calculateFareBreakdown(lobby);
              const provider = getRideProvider(lobby.rideProvider);
              const statusMeta = STATUS_META[lobby.status] ?? STATUS_META.open;

              return (
                <button
                  key={lobby.id}
                  type="button"
                  onClick={() => onOpenLobby(lobby)}
                  className="fs-card w-full text-left rounded-[1.5rem] p-4 flex flex-col gap-3 cursor-pointer transition-transform active:scale-[0.985] fs-focus-ring"
                  style={{
                    borderColor: 'color-mix(in srgb, var(--brand) 38%, transparent)',
                  }}
                >
                  {/* Top Pill Row */}
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span
                        className="text-[10.5px] font-extrabold px-2.5 py-0.5 rounded-full inline-flex items-center gap-1.5"
                        style={{ backgroundColor: statusMeta.bg, color: statusMeta.fg }}
                      >
                        {statusMeta.pulse && (
                          <span
                            className="w-1.5 h-1.5 rounded-full animate-pulse"
                            style={{ backgroundColor: statusMeta.fg }}
                          />
                        )}
                        {statusMeta.label}
                      </span>
                      <span
                        className="text-[10.5px] font-extrabold px-2 py-0.5 rounded-full"
                        style={{ backgroundColor: provider.badgeBg, color: provider.badgeFg }}
                      >
                        {provider.name}
                      </span>
                      {lobby.grabPlate && (
                        <span
                          className="text-[10.5px] font-extrabold font-mono-num px-2 py-0.5 rounded-full"
                          style={{
                            backgroundColor: 'var(--bg-elevated)',
                            color: 'var(--text-primary)',
                          }}
                        >
                          {lobby.grabPlate}
                        </span>
                      )}
                    </div>
                    <span
                      className="text-[11px] font-mono-num font-bold shrink-0"
                      style={{ color: 'var(--text-muted)' }}
                    >
                      #{lobby.shortCode}
                    </span>
                  </div>

                  {/* Route + Fare Split */}
                  <div className="flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="text-[14px] font-extrabold flex items-center gap-1.5">
                        <span className="truncate">{route.pickup}</span>
                        <ArrowRight
                          className="w-3.5 h-3.5 shrink-0"
                          style={{ color: 'var(--brand)' }}
                          aria-hidden="true"
                        />
                        <span className="truncate">{route.dropoff}</span>
                      </div>
                      <div
                        className="text-[11px] mt-1 flex items-center gap-1.5"
                        style={{ color: 'var(--text-secondary)' }}
                      >
                        <Clock className="w-3 h-3 shrink-0" style={{ color: 'var(--text-muted)' }} />
                        <span>{lobby.departureLabel}</span>
                        <span>·</span>
                        <span>
                          {lobby.participants.length}/{lobby.maxSeats} riders
                        </span>
                      </div>
                    </div>

                    <div className="text-right shrink-0">
                      <div
                        className="text-base font-black font-mono-num leading-none"
                        style={{ color: 'var(--brand)' }}
                      >
                        {formatRm(breakdown.perPersonCurrent)}
                      </div>
                      <div
                        className="text-[10px] font-semibold mt-1"
                        style={{ color: 'var(--text-muted)' }}
                      >
                        / pax now
                      </div>
                    </div>
                  </div>

                  {/* Bottom Avatars + Open Cue */}
                  <div
                    className="pt-2.5 border-t flex items-center justify-between gap-2"
                    style={{ borderColor: 'var(--border-subtle)' }}
                  >
                    <div className="flex items-center -space-x-1.5">
                      {lobby.participants.slice(0, 4).map((p) => (
                        <RiderAvatar
                          key={p.id}
                          fullName={p.fullName}
                          isHost={p.isHost}
                          size="sm"
                          className="ring-2 ring-[var(--bg-surface)]"
                        />
                      ))}
                    </div>
                    <span
                      className="text-xs font-extrabold inline-flex items-center gap-0.5"
                      style={{ color: 'var(--brand)' }}
                    >
                      Open Lobby
                      <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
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
            {completed.map((lobby) => {
              const route = getRouteEndpoints(lobby.stopId, lobby.direction, lobby.meetingPoint);
              const breakdown = calculateFareBreakdown(lobby);
              const provider = getRideProvider(lobby.rideProvider);

              return (
                <button
                  key={lobby.id}
                  type="button"
                  onClick={() => onOpenLobby(lobby)}
                  className="fs-card w-full text-left rounded-[1.4rem] p-4 flex flex-col gap-3 cursor-pointer transition-transform active:scale-[0.985] fs-focus-ring"
                >
                  {/* Top Row: Completed chip + Provider + Time */}
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5">
                      <span
                        className="inline-flex items-center gap-1 text-[10.5px] font-extrabold px-2 py-0.5 rounded-full"
                        style={{ backgroundColor: 'var(--brand-soft)', color: 'var(--brand)' }}
                      >
                        <CheckCircle2 className="w-3 h-3" aria-hidden="true" />
                        Completed
                      </span>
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

                  {/* Route Title */}
                  <div className="flex items-center justify-between gap-2">
                    <div className="text-[14px] font-extrabold flex items-center gap-1.5 min-w-0">
                      <span className="truncate">{route.pickup}</span>
                      <ArrowRight
                        className="w-3.5 h-3.5 shrink-0"
                        style={{ color: 'var(--text-muted)' }}
                        aria-hidden="true"
                      />
                      <span className="truncate">{route.dropoff}</span>
                    </div>
                    <ChevronRight
                      className="w-4 h-4 shrink-0"
                      style={{ color: 'var(--text-muted)' }}
                      aria-hidden="true"
                    />
                  </div>

                  {/* Clean Receipt Summary Strip */}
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
                          {formatRm(breakdown.perPersonCurrent)}
                        </strong>{' '}
                        ({breakdown.currentRiders} riders)
                      </span>
                    </span>
                    <span
                      className="text-[11px] font-mono-num font-extrabold px-2 py-0.5 rounded-full shrink-0"
                      style={{ backgroundColor: 'var(--brand-soft)', color: 'var(--brand)' }}
                    >
                      Saved {formatRm(breakdown.savingsCurrent)}
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        </section>
      )}
    </div>
  );
}

