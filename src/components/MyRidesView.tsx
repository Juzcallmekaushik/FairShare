import { ArrowRight, CheckCircle2, Clock } from 'lucide-react';
import {
  calculateFareBreakdown,
  formatRm,
  getRouteEndpoints,
  timeAgo,
} from '../lib/utils';
import type { RideLobby, StudentProfile } from '../types';

interface MyRidesViewProps {
  currentUser: StudentProfile;
  lobbies: RideLobby[];
  onOpenLobby: (lobby: RideLobby) => void;
  onGoToStops: () => void;
}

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

  return (
    <div className="px-4 pt-3 pb-28 space-y-5">
      <section className="space-y-3">
        <h2
          className="text-xs font-extrabold uppercase tracking-wider m-0"
          style={{ color: 'var(--text-muted)' }}
        >
          Active Rides ({active.length})
        </h2>

        {active.length > 0 ? (
          active.map((lobby) => {
            const route = getRouteEndpoints(lobby.stopId, lobby.direction);
            const breakdown = calculateFareBreakdown(lobby);
            return (
              <button
                key={lobby.id}
                type="button"
                onClick={() => onOpenLobby(lobby)}
                className="w-full text-left rounded-3xl p-4 border space-y-2.5 cursor-pointer transition-transform active:scale-[0.98]"
                style={{
                  backgroundColor: 'var(--bg-surface)',
                  borderColor: 'var(--brand)',
                }}
              >
                <div className="flex items-center justify-between gap-2">
                  <span
                    className="text-[11px] font-extrabold px-2.5 py-1 rounded-full inline-flex items-center gap-1"
                    style={{ backgroundColor: 'var(--brand-soft)', color: 'var(--brand)' }}
                  >
                    <Clock className="w-3 h-3" />
                    {lobby.status.replace('_', ' ').toUpperCase()}
                  </span>
                  <span
                    className="text-xs font-mono-num font-bold"
                    style={{ color: 'var(--text-muted)' }}
                  >
                    #{lobby.shortCode}
                  </span>
                </div>

                <div className="text-sm font-extrabold flex items-center gap-1.5">
                  <span className="truncate">{route.pickup}</span>
                  <ArrowRight className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--brand)' }} />
                  <span className="truncate">{route.dropoff}</span>
                </div>

                <div className="flex items-center justify-between text-xs">
                  <span style={{ color: 'var(--text-secondary)' }}>
                    {lobby.participants.length}/{lobby.maxSeats} riders · {lobby.departureLabel}
                  </span>
                  <span
                    className="font-mono-num font-extrabold"
                    style={{ color: 'var(--brand)' }}
                  >
                    {formatRm(breakdown.perPersonCurrent)} / pax
                  </span>
                </div>
              </button>
            );
          })
        ) : (
          <div
            className="rounded-3xl p-6 text-center border border-dashed space-y-3"
            style={{
              backgroundColor: 'var(--bg-surface)',
              borderColor: 'var(--border-strong)',
            }}
          >
            <div
              className="w-12 h-12 rounded-2xl mx-auto flex items-center justify-center p-1.5"
              style={{ backgroundColor: 'var(--bg-elevated)' }}
            >
              <img
                src="/logo.png?v=3"
                alt=""
                width={36}
                height={36}
                className="w-full h-full object-contain opacity-85"
                aria-hidden="true"
              />
            </div>
            <div>
              <h3 className="text-sm font-extrabold m-0">No active ride right now</h3>
              <p className="text-xs mt-1 mb-0" style={{ color: 'var(--text-secondary)' }}>
                Join an open Grab lobby at your bus stop to start splitting fares.
              </p>
            </div>
            <button
              type="button"
              onClick={onGoToStops}
              className="px-4 py-2 rounded-2xl text-xs font-extrabold cursor-pointer"
              style={{
                backgroundColor: 'var(--brand)',
                color: 'var(--brand-text)',
              }}
            >
              Browse Bus Stops
            </button>
          </div>
        )}
      </section>

      {completed.length > 0 && (
        <section className="space-y-3">
          <h2
            className="text-xs font-extrabold uppercase tracking-wider m-0"
            style={{ color: 'var(--text-muted)' }}
          >
            Completed Trips ({completed.length})
          </h2>

          {completed.map((lobby) => {
            const route = getRouteEndpoints(lobby.stopId, lobby.direction);
            const breakdown = calculateFareBreakdown(lobby);
            return (
              <button
                key={lobby.id}
                type="button"
                onClick={() => onOpenLobby(lobby)}
                className="w-full text-left rounded-3xl p-4 border space-y-2 cursor-pointer"
                style={{
                  backgroundColor: 'var(--bg-surface)',
                  borderColor: 'var(--border-subtle)',
                }}
              >
                <div className="flex items-center justify-between text-xs">
                  <span
                    className="font-bold flex items-center gap-1"
                    style={{ color: 'var(--brand)' }}
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    Completed
                  </span>
                  <span style={{ color: 'var(--text-muted)' }}>
                    {timeAgo(lobby.createdAt)}
                  </span>
                </div>
                <div className="text-sm font-bold flex items-center gap-1.5">
                  <span className="truncate">{route.pickup}</span>
                  <ArrowRight className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">{route.dropoff}</span>
                </div>
                <div className="flex items-center justify-between text-xs">
                  <span style={{ color: 'var(--text-secondary)' }}>
                    Paid {formatRm(breakdown.perPersonCurrent)} ({breakdown.currentRiders} riders)
                  </span>
                  <span className="font-mono-num font-bold" style={{ color: 'var(--brand)' }}>
                    Saved {formatRm(breakdown.savingsCurrent)}
                  </span>
                </div>
              </button>
            );
          })}
        </section>
      )}
    </div>
  );
}
