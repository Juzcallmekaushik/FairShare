import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeftRight,
  Bus,
  KeyRound,
  Plus,
  RefreshCw,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import { BUKIT_JALIL_STOPS, getStopById } from '../data/stops';
import { RideCard } from './RideCard';
import type {
  Direction,
  RideLobby,
  StopPulseStatus,
  StopReport,
  StudentProfile,
} from '../types';

interface StopFeedViewProps {
  currentUser: StudentProfile;
  lobbies: RideLobby[];
  reports: StopReport[];
  selectedStopId: string;
  direction: Direction;
  onSelectStop: (stopId: string) => void;
  onChangeDirection: (dir: Direction) => void;
  onJoinLobby: (lobby: RideLobby) => void;
  onOpenLobby: (lobby: RideLobby) => void;
  onOpenCreate: () => void;
  onOpenJoinCode: () => void;
  onReportPulse: (status: StopPulseStatus) => void;
  onRefresh: () => void;
  joiningId: string | null;
  pulseJustSent: boolean;
}

export function StopFeedView({
  currentUser,
  lobbies,
  reports,
  selectedStopId,
  direction,
  onSelectStop,
  onChangeDirection,
  onJoinLobby,
  onOpenLobby,
  onOpenCreate,
  onOpenJoinCode,
  onReportPulse,
  onRefresh,
  joiningId,
  pulseJustSent,
}: StopFeedViewProps) {
  const [filter, setFilter] = useState<'all' | 'open' | 'ladies'>('all');
  const selectedStop = getStopById(selectedStopId);

  const activeLobbies = useMemo(
    () => lobbies.filter((l) => !['completed', 'cancelled'].includes(l.status)),
    [lobbies]
  );

  // User's active lobby banner if currently inside one
  const myActiveLobby = useMemo(
    () =>
      activeLobbies.find((l) =>
        l.participants.some((p) => p.userId === currentUser.id)
      ),
    [activeLobbies, currentUser.id]
  );

  const countByStop = useMemo(() => {
    const map: Record<string, number> = {};
    for (const l of activeLobbies) {
      if (l.direction === direction) {
        map[l.stopId] = (map[l.stopId] ?? 0) + 1;
      }
    }
    return map;
  }, [activeLobbies, direction]);

  const stopReports = useMemo(() => {
    const cutoff = Date.now() - 45 * 60_000;
    return reports.filter(
      (r) =>
        r.stopId === selectedStopId &&
        r.direction === direction &&
        new Date(r.createdAt).getTime() >= cutoff
    );
  }, [reports, selectedStopId, direction]);

  const filteredLobbies = useMemo(() => {
    return activeLobbies.filter((l) => {
      if (l.stopId !== selectedStopId || l.direction !== direction) return false;
      if (filter === 'open') {
        return l.participants.length < l.maxSeats && ['open', 'ready'].includes(l.status);
      }
      if (filter === 'ladies') {
        return l.genderPreference === 'ladies_only';
      }
      return true;
    });
  }, [activeLobbies, selectedStopId, direction, filter]);

  const estSplitMin = (selectedStop.typicalFareMin / 4).toFixed(2);
  const estSplitMax = (selectedStop.typicalFareMax / 4).toFixed(2);

  return (
    <div className="px-4 pt-3 pb-28 space-y-4">
      {/* Return to active ride banner */}
      {myActiveLobby && (
        <button
          type="button"
          onClick={() => onOpenLobby(myActiveLobby)}
          className="w-full rounded-2xl p-3.5 flex items-center justify-between gap-3 text-left transition-transform active:scale-[0.98] cursor-pointer"
          style={{
            background: 'linear-gradient(135deg, #059669, #047857)',
            color: '#ffffff',
          }}
        >
          <div className="min-w-0">
            <div className="text-[11px] font-bold uppercase tracking-wider opacity-85 flex items-center gap-1">
              <Sparkles className="w-3 h-3" /> Your Active Ride · #{myActiveLobby.shortCode}
            </div>
            <div className="text-sm font-extrabold truncate mt-0.5">
              {myActiveLobby.participants.length}/{myActiveLobby.maxSeats} riders ·{' '}
              {getStopById(myActiveLobby.stopId).shortName}{' '}
              {myActiveLobby.direction === 'to_apu' ? '→ APU' : '← APU'}
            </div>
          </div>
          <span className="text-xs font-extrabold px-3 py-1.5 rounded-xl bg-white/20 shrink-0">
            Open
          </span>
        </button>
      )}

      {/* Direction Switcher */}
      <div
        className="grid grid-cols-2 p-1 rounded-2xl border"
        style={{
          backgroundColor: 'var(--bg-surface)',
          borderColor: 'var(--border-subtle)',
        }}
        role="tablist"
        aria-label="Trip direction"
      >
        <button
          type="button"
          role="tab"
          aria-selected={direction === 'to_apu'}
          onClick={() => onChangeDirection('to_apu')}
          className="py-2.5 px-3 rounded-xl text-xs font-extrabold flex items-center justify-center gap-1.5 transition-all cursor-pointer"
          style={
            direction === 'to_apu'
              ? { backgroundColor: 'var(--brand)', color: 'var(--brand-text)' }
              : { color: 'var(--text-secondary)' }
          }
        >
          <span>Stop → APU Campus</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={direction === 'from_apu'}
          onClick={() => onChangeDirection('from_apu')}
          className="py-2.5 px-3 rounded-xl text-xs font-extrabold flex items-center justify-center gap-1.5 transition-all cursor-pointer"
          style={
            direction === 'from_apu'
              ? { backgroundColor: 'var(--brand)', color: 'var(--brand-text)' }
              : { color: 'var(--text-secondary)' }
          }
        >
          <ArrowLeftRight className="w-3.5 h-3.5" />
          <span>APU Campus → Stop</span>
        </button>
      </div>

      {/* Horizontal Bus Stop Selector */}
      <div>
        <div className="flex items-center justify-between mb-2">
          <span
            className="text-xs font-bold uppercase tracking-wider"
            style={{ color: 'var(--text-muted)' }}
          >
            APU & Nearby Stops
          </span>
          <button
            type="button"
            onClick={onOpenJoinCode}
            className="text-xs font-bold flex items-center gap-1 cursor-pointer"
            style={{ color: 'var(--brand)' }}
          >
            <KeyRound className="w-3.5 h-3.5" />
            Join by code
          </button>
        </div>

        <div className="flex gap-2 overflow-x-auto no-scrollbar pb-1 -mx-4 px-4">
          {BUKIT_JALIL_STOPS.map((stop) => {
            const active = stop.id === selectedStopId;
            const count = countByStop[stop.id] ?? 0;
            return (
              <button
                key={stop.id}
                type="button"
                onClick={() => onSelectStop(stop.id)}
                className="shrink-0 px-3.5 py-2 rounded-2xl text-xs font-bold border flex items-center gap-2 transition-all cursor-pointer"
                style={
                  active
                    ? {
                        backgroundColor: 'var(--text-primary)',
                        color: 'var(--bg-surface)',
                        borderColor: 'var(--text-primary)',
                      }
                    : {
                        backgroundColor: 'var(--bg-surface)',
                        color: 'var(--text-primary)',
                        borderColor: 'var(--border-subtle)',
                      }
                }
              >
                <span>{stop.shortName}</span>
                {count > 0 && (
                  <span
                    className="w-5 h-5 rounded-full text-[10px] font-extrabold font-mono-num flex items-center justify-center"
                    style={{
                      backgroundColor: active ? 'var(--brand)' : 'var(--brand-soft)',
                      color: active ? '#fff' : 'var(--brand)',
                    }}
                  >
                    {count}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* Selected Stop Hero + Live Bus Delay Pulse */}
      <section
        className="rounded-3xl p-4 border space-y-3"
        style={{
          backgroundColor: 'var(--bg-surface)',
          borderColor: 'var(--border-subtle)',
        }}
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="text-base font-extrabold tracking-tight m-0">
              {selectedStop.name}
            </h2>
            <p
              className="text-xs mt-0.5 mb-0"
              style={{ color: 'var(--text-secondary)' }}
            >
              {direction === 'to_apu'
                ? selectedStop.landmark
                : `Pickup: ${selectedStop.campusPickupPoint}`}
            </p>
          </div>
          <div
            className="text-right px-2.5 py-1.5 rounded-2xl shrink-0"
            style={{ backgroundColor: 'var(--brand-soft)' }}
          >
            <div
              className="text-xs font-extrabold font-mono-num"
              style={{ color: 'var(--brand)' }}
            >
              RM {estSplitMin}–{estSplitMax}
            </div>
            <div
              className="text-[10px] font-bold"
              style={{ color: 'var(--text-secondary)' }}
            >
              per pax (4-way)
            </div>
          </div>
        </div>

        {/* Bus Pulse Bar */}
        <div
          className="rounded-2xl p-3 flex flex-col gap-2.5"
          style={{
            backgroundColor:
              stopReports.length > 0 ? 'var(--amber-soft)' : 'var(--bg-elevated)',
          }}
        >
          <div className="flex items-center justify-between gap-2">
            <div
              className="flex items-center gap-2 text-xs font-bold"
              style={{
                color: stopReports.length > 0 ? 'var(--amber)' : 'var(--text-secondary)',
              }}
            >
              {stopReports.length > 0 ? (
                <AlertTriangle className="w-4 h-4 shrink-0" />
              ) : (
                <Bus className="w-4 h-4 shrink-0" />
              )}
              <span>
                {stopReports.length > 0
                  ? `${stopReports.length} student${stopReports.length > 1 ? 's' : ''} reported bus delay / packed stop`
                  : `Avg shuttle wait ~${selectedStop.typicalBusWaitMins}m · Grab is ${selectedStop.distanceKm}km`}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={pulseJustSent}
              onClick={() => onReportPulse('packed')}
              className="flex-1 py-1.5 px-2.5 rounded-xl text-[11px] font-bold border cursor-pointer transition-opacity disabled:opacity-60"
              style={{
                backgroundColor: 'var(--bg-surface)',
                borderColor: 'var(--border-subtle)',
                color: 'var(--text-primary)',
              }}
            >
              {pulseJustSent ? 'Alert Shared!' : 'Report Packed Queue'}
            </button>
            <button
              type="button"
              disabled={pulseJustSent}
              onClick={() => onReportPulse('no_bus')}
              className="flex-1 py-1.5 px-2.5 rounded-xl text-[11px] font-bold border cursor-pointer transition-opacity disabled:opacity-60"
              style={{
                backgroundColor: 'var(--bg-surface)',
                borderColor: 'var(--border-subtle)',
                color: 'var(--text-primary)',
              }}
            >
              {pulseJustSent ? 'Thanks!' : 'No Bus 15m+'}
            </button>
          </div>
        </div>
      </section>

      {/* Filter & Refresh Row */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          {(
            [
              { id: 'all', label: 'All Rides' },
              { id: 'open', label: 'Open Seats' },
              { id: 'ladies', label: 'Ladies Only' },
            ] as const
          ).map((chip) => (
            <button
              key={chip.id}
              type="button"
              onClick={() => setFilter(chip.id)}
              className="px-3 py-1.5 rounded-full text-xs font-bold transition-colors cursor-pointer flex items-center gap-1"
              style={
                filter === chip.id
                  ? {
                      backgroundColor:
                        chip.id === 'ladies' ? 'var(--rose)' : 'var(--brand)',
                      color: '#fff',
                    }
                  : {
                      backgroundColor: 'var(--bg-surface)',
                      color: 'var(--text-secondary)',
                      border: '1px solid var(--border-subtle)',
                    }
              }
            >
              {chip.id === 'ladies' && <ShieldCheck className="w-3 h-3" />}
              {chip.label}
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={onRefresh}
          aria-label="Refresh ride lobbies"
          className="w-8 h-8 rounded-full flex items-center justify-center border cursor-pointer"
          style={{
            backgroundColor: 'var(--bg-surface)',
            borderColor: 'var(--border-subtle)',
            color: 'var(--text-secondary)',
          }}
        >
          <RefreshCw className="w-3.5 h-3.5" />
        </button>
      </div>

      {/* Lobbies List */}
      <div className="space-y-3">
        {filteredLobbies.length > 0 ? (
          filteredLobbies.map((lobby) => (
            <RideCard
              key={lobby.id}
              lobby={lobby}
              currentUser={currentUser}
              onJoin={onJoinLobby}
              onOpen={onOpenLobby}
              joiningId={joiningId}
            />
          ))
        ) : (
          <div
            className="rounded-3xl p-7 text-center border border-dashed space-y-3"
            style={{
              backgroundColor: 'var(--bg-surface)',
              borderColor: 'var(--border-strong)',
            }}
          >
            <div
              className="w-12 h-12 rounded-2xl mx-auto flex items-center justify-center"
              style={{ backgroundColor: 'var(--brand-soft)', color: 'var(--brand)' }}
            >
              <Plus className="w-6 h-6" />
            </div>
            <div>
              <h3 className="text-sm font-extrabold m-0">
                No rides waiting at {selectedStop.shortName} yet
              </h3>
              <p
                className="text-xs mt-1 mb-0"
                style={{ color: 'var(--text-secondary)' }}
              >
                Start a 4-seater Grab lobby and show the QR code to 3 students beside you.
              </p>
            </div>
            <button
              type="button"
              onClick={onOpenCreate}
              className="px-5 py-2.5 rounded-2xl text-xs font-extrabold cursor-pointer"
              style={{
                backgroundColor: 'var(--brand)',
                color: 'var(--brand-text)',
              }}
            >
              Start Ride at {selectedStop.shortName}
            </button>
          </div>
        )}
      </div>

      {/* Floating Primary Action */}
      <div className="fixed bottom-20 left-1/2 -translate-x-1/2 w-full max-w-[440px] px-4 pointer-events-none z-20">
        <div className="flex justify-end">
          <button
            type="button"
            onClick={onOpenCreate}
            className="pointer-events-auto shadow-lg px-4 py-3 rounded-2xl text-xs font-extrabold flex items-center gap-2 transition-transform active:scale-[0.96] cursor-pointer"
            style={{
              backgroundColor: 'var(--brand)',
              color: 'var(--brand-text)',
              boxShadow: '0 10px 28px rgba(5, 150, 105, 0.38)',
            }}
          >
            <Plus className="w-4 h-4 stroke-[2.5]" />
            Start Grab Share
          </button>
        </div>
      </div>
    </div>
  );
}
