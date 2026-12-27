import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Bell,
  Bus,
  ChevronDown,
  ChevronRight,
  Clock,
  ExternalLink,
  KeyRound,
  MapPin,
  Plus,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import {
  APSPACE_URL,
  SCHEDULE_VERSION,
  formatTime12h,
  getLiveShuttleStatus,
} from '../data/busSchedule';
import { APU_CAMPUS, BUKIT_JALIL_STOPS, getStopById } from '../data/stops';
import { getActiveJoinCooldownUntil } from '../lib/dataService';
import {
  calcDistanceKm,
  estimateCustomFareRange,
  parseMeetingPoint,
} from '../lib/utils';
import { LiveFareCompareCard } from './LiveFareCompareCard';
import { LocationMapPicker, preloadOpenFreeMap } from './LocationMapPicker';
import { PwaInstallTip } from './PwaInstallTip';
import { RideCard } from './RideCard';
import type {
  CustomSpotLocation,
  Direction,
  FareSpotQuote,
  RideLobby,
  RideProvider,
  StopPulseStatus,
  StopReport,
  StudentProfile,
  VehicleType,
} from '../types';

interface StopFeedViewProps {
  currentUser: StudentProfile;
  lobbies: RideLobby[];
  reports: StopReport[];
  fareQuotes: FareSpotQuote[];
  selectedStopId: string;
  direction: Direction;
  customSpot: CustomSpotLocation | null;
  onChangeCustomSpot: (spot: CustomSpotLocation) => void;
  onSelectStop: (stopId: string) => void;
  onChangeDirection: (dir: Direction) => void;
  onJoinLobby: (lobby: RideLobby) => void;
  onOpenLobby: (lobby: RideLobby) => void;
  onOpenCreate: () => void;
  onOpenJoinCode: () => void;
  onReportPulse: (status: StopPulseStatus) => void;
  onSpotFare: (input: {
    stopId: string;
    direction: Direction;
    rideProvider: RideProvider;
    vehicleType: VehicleType;
    fareRm: number;
  }) => Promise<void>;
  onRefresh: () => void;
  joiningId: string | null;
  pulseCooldownUntil: number | null;
  stopAlertsEnabled?: boolean;
  onEnableStopAlerts?: () => void;
}

const STOP_REPORT_TIMEOUT_MS = 10 * 60_000;

export function StopFeedView({
  currentUser,
  lobbies,
  reports,
  fareQuotes,
  selectedStopId,
  direction,
  customSpot,
  onChangeCustomSpot,
  onSelectStop,
  onChangeDirection,
  onJoinLobby,
  onOpenLobby,
  onOpenCreate,
  onOpenJoinCode,
  onReportPulse,
  onSpotFare,
  onRefresh,
  joiningId,
  pulseCooldownUntil,
  stopAlertsEnabled = false,
  onEnableStopAlerts,
}: StopFeedViewProps) {
  const [filter, setFilter] = useState<'all' | 'open' | 'ladies'>('all');
  const [showSchedule, setShowSchedule] = useState(false);
  const [clockTick, setClockTick] = useState(() => Date.now());
  const selectedStop = getStopById(selectedStopId);

  // Refresh live Malaysia-time shuttle countdown every 30s & warm up OpenFreeMap style on idle
  useEffect(() => {
    preloadOpenFreeMap();
    const id = window.setInterval(() => setClockTick(Date.now()), 30_000);
    return () => window.clearInterval(id);
  }, []);

  // Collapse expanded timetable when switching stop or direction
  useEffect(() => {
    setShowSchedule(false);
  }, [selectedStopId, direction]);

  const shuttleStatus = useMemo(
    () => getLiveShuttleStatus(selectedStopId, direction, new Date(clockTick)),
    [selectedStopId, direction, clockTick]
  );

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
    const cutoff = clockTick - STOP_REPORT_TIMEOUT_MS;
    return reports.filter(
      (r) =>
        r.stopId === selectedStopId &&
        r.direction === direction &&
        new Date(r.createdAt).getTime() >= cutoff
    );
  }, [reports, selectedStopId, direction, clockTick]);

  const uniqueReporterCount = useMemo(
    () => new Set(stopReports.map((r) => r.userId)).size,
    [stopReports]
  );

  // Active 10-minute cooldown for the current user at this stop + direction
  const pulseCooldownRemainingMin = useMemo(() => {
    const myLatestReportMs = stopReports
      .filter((r) => r.userId === currentUser.id)
      .reduce((max, r) => Math.max(max, new Date(r.createdAt).getTime()), 0);
    const serverUntil = myLatestReportMs ? myLatestReportMs + STOP_REPORT_TIMEOUT_MS : 0;
    const until = Math.max(pulseCooldownUntil ?? 0, serverUntil);
    const remaining = until - clockTick;
    if (remaining <= 0) return 0;
    return Math.max(1, Math.ceil(remaining / 60_000));
  }, [stopReports, currentUser.id, pulseCooldownUntil, clockTick]);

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

  const isOtherSpot = selectedStopId === 'other-nearby';
  const activeDistanceKm =
    isOtherSpot && customSpot
      ? calcDistanceKm(customSpot.lat, customSpot.lng, APU_CAMPUS.lat, APU_CAMPUS.lng)
      : selectedStop.distanceKm;
  const activeFareRange =
    isOtherSpot && customSpot
      ? estimateCustomFareRange(activeDistanceKm)
      : { min: selectedStop.typicalFareMin, max: selectedStop.typicalFareMax };
  const estSplitMin = (activeFareRange.min / 4).toFixed(2);
  const estSplitMax = (activeFareRange.max / 4).toFixed(2);
  const activeStopTitle =
    isOtherSpot && customSpot?.name.trim()
      ? customSpot.name.trim()
      : selectedStop.name;
  const activeStopShort =
    isOtherSpot && customSpot?.name.trim()
      ? customSpot.name.trim()
      : selectedStop.shortName;

  const myUnpaidLobby = useMemo(
    () =>
      lobbies.find(
        (l) =>
          l.status === 'completed' &&
          l.participants.some((p) => p.userId === currentUser.id && !p.isHost && !p.hasPaid)
      ) ?? null,
    [lobbies, currentUser.id]
  );
  const myActiveHostedLobby = useMemo(
    () => activeLobbies.find((l) => l.hostId === currentUser.id) ?? null,
    [activeLobbies, currentUser.id]
  );

  const joinCooldownUntil = getActiveJoinCooldownUntil(currentUser);
  const joinCooldownMins = joinCooldownUntil
    ? Math.max(1, Math.ceil((joinCooldownUntil - clockTick) / 60_000))
    : 0;
  const hasUnpaidFlag = (currentUser.unpaidFlags ?? 0) > 0 || Boolean(myUnpaidLobby);
  const isAccountRestricted = hasUnpaidFlag || joinCooldownMins > 0;
  const canStartRide = !isAccountRestricted && !myActiveHostedLobby;

  return (
    <div className="px-4 pt-2.5 pb-28 space-y-3">
      {/* Compact Dismissible PWA "Add to Home Screen" Tip (first-time browser visitors only) */}
      <PwaInstallTip />

      {/* Account Accountability Notice (Unpaid Flag or Late-Cancel Cooldown) */}
      {(hasUnpaidFlag || joinCooldownMins > 0) && (
        <div
          role="alert"
          className="rounded-2xl p-3.5 border flex items-center justify-between gap-2.5 text-xs"
          style={{
            backgroundColor: hasUnpaidFlag ? 'var(--danger-soft)' : 'var(--amber-soft)',
            borderColor: hasUnpaidFlag
              ? 'color-mix(in srgb, var(--danger) 35%, transparent)'
              : 'color-mix(in srgb, var(--amber) 35%, transparent)',
            color: hasUnpaidFlag ? 'var(--danger)' : 'var(--amber)',
          }}
        >
          <div className="flex items-start gap-2.5 min-w-0">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
            <div className="leading-snug min-w-0">
              {hasUnpaidFlag ? (
                <>
                  <strong>Account restricted — unpaid ride.</strong> Settle your pending split and
                  upload your receipt to unlock new rides.
                </>
              ) : (
                <>
                  <strong>Late-cancel cooldown active ({joinCooldownMins}m left).</strong> You left a
                  lobby after marking Ready — you can join a new ride once the cooldown ends.
                </>
              )}
            </div>
          </div>
          {hasUnpaidFlag && myUnpaidLobby && (
            <button
              type="button"
              onClick={() => onOpenLobby(myUnpaidLobby)}
              className="px-3 py-1.5 rounded-xl text-[11px] font-extrabold border-0 cursor-pointer shrink-0 whitespace-nowrap fs-focus-ring"
              style={{ backgroundColor: 'var(--danger)', color: '#ffffff' }}
            >
              Settle
            </button>
          )}
        </div>
      )}

      {/* Live Activity-style Active Ride Pill */}
      {myActiveLobby && (
        <button
          type="button"
          onClick={() => onOpenLobby(myActiveLobby)}
          className="w-full rounded-[1.35rem] px-4 py-3.5 flex items-center justify-between gap-3 text-left transition-transform active:scale-[0.985] cursor-pointer border-0 fs-focus-ring"
          style={{
            background: 'linear-gradient(135deg, #0d291e 0%, #071913 100%)',
            color: '#ffffff',
            boxShadow: '0 12px 28px -12px rgba(6, 78, 59, 0.5)',
          }}
        >
          <div className="min-w-0">
            <div className="text-[10.5px] font-bold uppercase tracking-wider text-emerald-300 flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse shrink-0" />
              <span>Active Ride · #{myActiveLobby.shortCode}</span>
            </div>
            <div className="text-[13.5px] font-bold truncate mt-1 text-white">
              {myActiveLobby.participants.length}/{myActiveLobby.maxSeats} riders ·{' '}
              {(myActiveLobby.stopId === 'other-nearby'
                ? parseMeetingPoint(myActiveLobby.meetingPoint).spotName
                : null) ?? getStopById(myActiveLobby.stopId).shortName}{' '}
              {myActiveLobby.direction === 'to_apu' ? '→ APU' : '← APU'}
            </div>
          </div>
          <span className="inline-flex items-center gap-0.5 text-xs font-bold px-3 py-1.5 rounded-full bg-emerald-500/20 text-emerald-200 border border-emerald-400/25 shrink-0">
            Open
            <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
          </span>
        </button>
      )}

      {/* Recessed Modern Segmented Direction Control */}
      <div
        className="grid grid-cols-2 gap-1 p-1 rounded-2xl"
        style={{
          backgroundColor: 'var(--bg-elevated)',
        }}
        role="tablist"
        aria-label="Trip direction"
      >
        <button
          type="button"
          role="tab"
          aria-selected={direction === 'to_apu'}
          onClick={() => onChangeDirection('to_apu')}
          className="py-2.5 px-3 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 transition-all cursor-pointer border-0 fs-focus-ring"
          style={
            direction === 'to_apu'
              ? {
                  backgroundColor: 'var(--bg-surface)',
                  color: 'var(--text-primary)',
                  boxShadow:
                    '0 1px 3px rgba(15, 31, 24, 0.08), 0 4px 10px -4px rgba(15, 31, 24, 0.1)',
                }
              : {
                  backgroundColor: 'transparent',
                  color: 'var(--text-muted)',
                }
          }
        >
          <span>Stop</span>
          <ArrowRight
            className="w-3.5 h-3.5 shrink-0"
            style={{ color: direction === 'to_apu' ? 'var(--brand)' : 'currentColor' }}
            aria-hidden="true"
          />
          <span>APU Campus</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={direction === 'from_apu'}
          onClick={() => onChangeDirection('from_apu')}
          className="py-2.5 px-3 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 transition-all cursor-pointer border-0 fs-focus-ring"
          style={
            direction === 'from_apu'
              ? {
                  backgroundColor: 'var(--bg-surface)',
                  color: 'var(--text-primary)',
                  boxShadow:
                    '0 1px 3px rgba(15, 31, 24, 0.08), 0 4px 10px -4px rgba(15, 31, 24, 0.1)',
                }
              : {
                  backgroundColor: 'transparent',
                  color: 'var(--text-muted)',
                }
          }
        >
          <span>APU Campus</span>
          <ArrowRight
            className="w-3.5 h-3.5 shrink-0"
            style={{ color: direction === 'from_apu' ? 'var(--brand)' : 'currentColor' }}
            aria-hidden="true"
          />
          <span>Stop</span>
        </button>
      </div>

      {/* Bus Stop Proximity Notification Banner (disappears once enabled; manageable in Profile) */}
      {!stopAlertsEnabled && onEnableStopAlerts && (
        <section
          className="rounded-2xl px-3 py-2 border flex items-center justify-between gap-2.5"
          style={{
            backgroundColor: 'var(--bg-surface)',
            borderColor: 'var(--border-subtle)',
          }}
        >
          <div className="flex items-center gap-2 min-w-0">
            <div
              className="w-7 h-7 rounded-lg flex items-center justify-center shrink-0"
              style={{
                backgroundColor: 'var(--brand-soft)',
                color: 'var(--brand)',
              }}
            >
              <Bell className="w-3.5 h-3.5" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <div className="text-[11.5px] font-extrabold truncate leading-tight">
                Remind me at the bus stop
              </div>
              <div className="text-[10.5px] truncate leading-tight mt-0.5" style={{ color: 'var(--text-muted)' }}>
                Phone notification if you wait &gt;3 mins at a stop
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={onEnableStopAlerts}
            className="shrink-0 px-2.5 py-1 rounded-full text-[10.5px] font-extrabold border-0 cursor-pointer fs-focus-ring"
            style={{
              backgroundColor: 'var(--brand)',
              color: 'var(--brand-text)',
            }}
          >
            Turn On
          </button>
        </section>
      )}

      {/* Horizontal Bus Stop Selector */}
      <div>
        <div className="flex items-center justify-between mb-2">
          <span
            className="text-[11px] font-bold uppercase tracking-wider"
            style={{ color: 'var(--text-muted)' }}
          >
            Nearby Stops
          </span>
          <button
            type="button"
            onClick={onOpenJoinCode}
            className="text-xs font-bold inline-flex items-center gap-1 px-2.5 py-1 rounded-full cursor-pointer border-0 transition-colors fs-focus-ring"
            style={{
              backgroundColor: 'var(--brand-soft)',
              color: 'var(--brand)',
            }}
          >
            <KeyRound className="w-3 h-3" aria-hidden="true" />
            Join by code
          </button>
        </div>

        <div className="flex gap-2 overflow-x-auto no-scrollbar py-2.5 -my-2 -mx-4 px-4">
          {BUKIT_JALIL_STOPS.map((stop) => {
            const active = stop.id === selectedStopId;
            const count = countByStop[stop.id] ?? 0;
            return (
              <button
                key={stop.id}
                type="button"
                onClick={() => onSelectStop(stop.id)}
                className="shrink-0 px-3.5 py-2 rounded-full text-xs font-bold border flex items-center gap-1.5 transition-all cursor-pointer fs-focus-ring"
                style={
                  active
                    ? {
                        backgroundColor: 'var(--text-primary)',
                        color: 'var(--bg-surface)',
                        borderColor: 'var(--text-primary)',
                        boxShadow: '0 4px 12px -4px rgba(15, 31, 24, 0.28)',
                      }
                    : {
                        backgroundColor: 'var(--bg-surface)',
                        color: 'var(--text-secondary)',
                        borderColor: 'var(--border-subtle)',
                      }
                }
              >
                <span>{stop.shortName}</span>
                {count > 0 && (
                  <span
                    className="min-w-4.5 h-4.5 px-1 rounded-full text-[10px] font-extrabold font-mono-num flex items-center justify-center"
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

      {/* Selected Stop Overview Card + Primary Start Action */}
      <section className="fs-card rounded-[1.35rem] p-3.5 space-y-2.5">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-[16px] font-extrabold tracking-tight m-0 truncate">
              {activeStopTitle}
            </h2>
            <p
              className="text-[11.5px] mt-0.5 mb-0 flex items-center gap-1 truncate"
              style={{ color: 'var(--text-secondary)' }}
            >
              <MapPin className="w-3 h-3 shrink-0" style={{ color: 'var(--text-muted)' }} aria-hidden="true" />
              <span className="truncate">
                {isOtherSpot
                  ? customSpot?.address ||
                    (direction === 'to_apu'
                      ? 'Search or tap the map to pin your pickup spot'
                      : 'Search or tap the map to pin your drop-off spot')
                  : direction === 'to_apu'
                    ? `${selectedStop.landmark} · ${activeDistanceKm} km`
                    : `${selectedStop.campusPickupPoint} · ${activeDistanceKm} km`}
              </span>
            </p>
          </div>

          <div className="text-right shrink-0">
            <div
              className="text-[13.5px] font-extrabold font-mono-num tracking-tight"
              style={{ color: 'var(--brand)' }}
            >
              RM {estSplitMin}–{estSplitMax}
            </div>
            <div
              className="text-[10px] font-semibold"
              style={{ color: 'var(--text-muted)' }}
            >
              est. / pax (4-way)
            </div>
          </div>
        </div>

        {isOtherSpot ? (
          <LocationMapPicker
            value={customSpot}
            direction={direction}
            onChange={onChangeCustomSpot}
          />
        ) : (
          <div
            className="pt-2.5 border-t flex flex-col gap-2"
            style={{ borderColor: 'var(--border-subtle)' }}
          >
            {/* Crowd Shuttle Delay Alert Banner */}
            {uniqueReporterCount > 0 && (
              <div
                className="rounded-xl px-2.5 py-1.5 flex items-center gap-1.5 text-[11.5px] font-bold"
                style={{
                  backgroundColor: 'var(--amber-soft)',
                  color: 'var(--amber)',
                }}
              >
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span>
                  {uniqueReporterCount} student{uniqueReporterCount > 1 ? 's' : ''} reported shuttle delay
                </span>
              </div>
            )}

            {/* Live Shuttle Countdown + Times Toggle */}
            <div className="flex items-center justify-between gap-2">
              <div
                className="inline-flex items-center gap-1.5 text-[11.5px] font-bold min-w-0"
                style={{
                  color:
                    shuttleStatus.status === 'upcoming' ||
                    shuttleStatus.status === 'peak_loop'
                      ? 'var(--text-primary)'
                      : 'var(--text-secondary)',
                }}
              >
                <Bus
                  className="w-3.5 h-3.5 shrink-0"
                  style={{
                    color: shuttleStatus.hasShuttleRoute
                      ? 'var(--brand)'
                      : 'var(--text-muted)',
                  }}
                  aria-hidden="true"
                />
                <span className="truncate">
                  {shuttleStatus.hasShuttleRoute
                    ? shuttleStatus.headline
                    : `No APU shuttle route · ${activeDistanceKm} km ride`}
                </span>
              </div>

              {shuttleStatus.hasShuttleRoute && (
                <button
                  type="button"
                  onClick={() => setShowSchedule((prev) => !prev)}
                  aria-expanded={showSchedule}
                  className="shrink-0 py-0.5 px-2 rounded-full text-[10.5px] font-bold inline-flex items-center gap-1 border-0 cursor-pointer fs-focus-ring"
                  style={{
                    backgroundColor: showSchedule ? 'var(--brand-soft)' : 'var(--bg-elevated)',
                    color: showSchedule ? 'var(--brand)' : 'var(--text-secondary)',
                  }}
                >
                  <Clock className="w-3 h-3" aria-hidden="true" />
                  <span>Times</span>
                  <ChevronDown
                    className={`w-3 h-3 transition-transform ${showSchedule ? 'rotate-180' : ''}`}
                    aria-hidden="true"
                  />
                </button>
              )}
            </div>

            {/* Expandable Official APU Campus Connect Timetable */}
            {showSchedule && shuttleStatus.schedule && (
              <div
                className="rounded-2xl p-3 border space-y-2.5"
                style={{
                  backgroundColor: 'color-mix(in srgb, var(--bg-elevated) 65%, var(--bg-surface))',
                  borderColor: 'var(--border-subtle)',
                }}
              >
                {shuttleStatus.upcoming.length > 0 && (
                  <div className="flex items-center flex-wrap gap-1.5">
                    {shuttleStatus.upcoming.slice(0, 3).map((dep, idx) => (
                      <span
                        key={`${dep.time}-${idx}`}
                        className="text-[11px] font-mono-num font-bold px-2 py-0.5 rounded-lg"
                        style={
                          idx === 0 && shuttleStatus.status === 'upcoming'
                            ? {
                                backgroundColor: 'var(--brand-soft)',
                                color: 'var(--brand)',
                              }
                            : {
                                backgroundColor: 'var(--bg-surface)',
                                color: 'var(--text-secondary)',
                              }
                        }
                      >
                        {formatTime12h(dep.time)}
                        {dep.limitedSpace ? '**' : ''}
                      </span>
                    ))}
                  </div>
                )}
                <div className="flex items-center justify-between gap-2 text-[11px]">
                  <span className="font-bold" style={{ color: 'var(--text-primary)' }}>
                    Mon–Fri ·{' '}
                    {direction === 'to_apu'
                      ? `${shuttleStatus.schedule.routeName} → APU`
                      : `APU → ${shuttleStatus.schedule.routeName}`}
                  </span>
                  <a
                    href={APSPACE_URL}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 font-bold no-underline"
                    style={{ color: 'var(--brand)' }}
                  >
                    APSpace
                    <ExternalLink className="w-3 h-3" aria-hidden="true" />
                  </a>
                </div>

                {direction === 'to_apu' && shuttleStatus.schedule.peakLoopToApu && (
                  <div
                    className="text-[11px] font-semibold px-2.5 py-1.5 rounded-xl"
                    style={{
                      backgroundColor: 'var(--brand-soft)',
                      color: 'var(--brand)',
                    }}
                  >
                    Peak {shuttleStatus.schedule.peakLoopToApu.label}: continuous bus loop (departs once full)
                  </div>
                )}

                <div className="grid grid-cols-4 gap-1.5">
                  {shuttleStatus.allDepartures.map((dep, idx) => {
                    const isNext = idx === shuttleStatus.nextIndex;
                    const isPast =
                      shuttleStatus.nextIndex !== -1 && idx < shuttleStatus.nextIndex;
                    return (
                      <div
                        key={`${dep.time}-${idx}`}
                        title={
                          dep.note
                            ? dep.note
                            : dep.limitedSpace
                              ? 'Limited space only'
                              : undefined
                        }
                        className="px-1.5 py-1 rounded-lg text-center font-mono-num text-[10.5px] font-bold"
                        style={
                          isNext
                            ? {
                                backgroundColor: 'var(--brand)',
                                color: 'var(--brand-text)',
                              }
                            : {
                                backgroundColor: 'var(--bg-surface)',
                                color: isPast ? 'var(--text-muted)' : 'var(--text-primary)',
                                opacity: isPast ? 0.5 : 1,
                              }
                        }
                      >
                        {dep.time}
                        {dep.limitedSpace ? '**' : dep.note ? '*' : ''}
                      </div>
                    );
                  })}
                </div>

                <div
                  className="flex items-center justify-between gap-2 text-[10px] pt-1 border-t flex-wrap"
                  style={{
                    borderColor: 'var(--border-subtle)',
                    color: 'var(--text-muted)',
                  }}
                >
                  <span>
                    {shuttleStatus.schedule.passNote} · {SCHEDULE_VERSION}
                  </span>
                  {shuttleStatus.allDepartures.some((d) => d.limitedSpace) && (
                    <span>** Limited space</span>
                  )}
                  {shuttleStatus.allDepartures.some((d) => d.note) && (
                    <span>* One South only</span>
                  )}
                </div>
              </div>
            )}

            {/* Quick Crowd-Report Pills (10-minute cooldown per student per stop) */}
            {shuttleStatus.hasShuttleRoute && (
              <div className="flex items-center gap-1.5 flex-wrap">
                {pulseCooldownRemainingMin > 0 ? (
                  <span
                    className="inline-flex items-center gap-1.5 py-1 px-2.5 rounded-full text-[11px] font-bold"
                    style={{
                      backgroundColor: 'var(--brand-soft)',
                      color: 'var(--brand)',
                    }}
                  >
                    <Clock className="w-3 h-3" aria-hidden="true" />
                    Alert shared · retry in {pulseCooldownRemainingMin}m
                  </span>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={() => onReportPulse('packed')}
                      className="py-1 px-2.5 rounded-full text-[11px] font-bold border-0 cursor-pointer transition-opacity fs-focus-ring"
                      style={{
                        backgroundColor: 'var(--bg-elevated)',
                        color: 'var(--text-secondary)',
                      }}
                    >
                      Report Packed Queue
                    </button>
                    <button
                      type="button"
                      onClick={() => onReportPulse('no_bus')}
                      className="py-1 px-2.5 rounded-full text-[11px] font-bold border-0 cursor-pointer transition-opacity fs-focus-ring"
                      style={{
                        backgroundColor: 'var(--bg-elevated)',
                        color: 'var(--text-secondary)',
                      }}
                    >
                      No bus 15m+
                    </button>
                  </>
                )}
              </div>
            )}
          </div>
        )}

        {/* Primary CTA cleanly docked inside Stop Card (hidden when restricted or already hosting a lobby) */}
        {canStartRide && (
          <button
            type="button"
            onClick={onOpenCreate}
            className="w-full py-2.5 px-4 rounded-xl text-[12.5px] font-bold flex items-center justify-center gap-1.5 transition-transform active:scale-[0.985] cursor-pointer border-0 fs-focus-ring"
            style={{
              background: 'linear-gradient(135deg, #059669 0%, #047857 100%)',
              color: '#ffffff',
              boxShadow: '0 8px 20px -8px rgba(5, 150, 105, 0.55)',
            }}
          >
            <Plus className="w-4 h-4 stroke-[2.5]" aria-hidden="true" />
            <span>Start Ride Share from {activeStopShort}</span>
          </button>
        )}
      </section>

      {/* Compact Collapsible Live Fares Strip */}
      {!isOtherSpot && (
        <LiveFareCompareCard
          stopId={selectedStopId}
          direction={direction}
          lobbies={lobbies}
          fareQuotes={fareQuotes}
          clockTick={clockTick}
          onSpotFare={onSpotFare}
        />
      )}

      {/* Filter & Refresh Row (Open Lobbies shown FIRST above the fold!) */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
          {(
            [
              { id: 'all', label: 'All Rides' },
              { id: 'open', label: 'Open Seats' },
              { id: 'ladies', label: 'Ladies Only' },
            ] as const
          ).map((chip) => {
            const active = filter === chip.id;
            return (
              <button
                key={chip.id}
                type="button"
                onClick={() => setFilter(chip.id)}
                className="px-3 py-1.5 rounded-full text-xs font-bold transition-all cursor-pointer flex items-center gap-1 shrink-0 fs-focus-ring"
                style={
                  active
                    ? {
                        backgroundColor:
                          chip.id === 'ladies' ? 'var(--rose)' : 'var(--text-primary)',
                        color: chip.id === 'ladies' ? '#ffffff' : 'var(--bg-surface)',
                        border: '1px solid transparent',
                      }
                    : {
                        backgroundColor: 'var(--bg-surface)',
                        color: 'var(--text-secondary)',
                        border: '1px solid var(--border-subtle)',
                      }
                }
              >
                {chip.id === 'ladies' && <ShieldCheck className="w-3 h-3" aria-hidden="true" />}
                {chip.label}
              </button>
            );
          })}
        </div>

        <button
          type="button"
          onClick={onRefresh}
          aria-label="Refresh ride lobbies"
          className="w-8 h-8 rounded-full flex items-center justify-center border cursor-pointer shrink-0 transition-transform active:scale-95 fs-focus-ring"
          style={{
            backgroundColor: 'var(--bg-surface)',
            borderColor: 'var(--border-subtle)',
            color: 'var(--text-secondary)',
          }}
        >
          <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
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
            className="fs-card rounded-[1.5rem] p-7 text-center space-y-3"
          >
            <div
              className="w-11 h-11 rounded-2xl mx-auto flex items-center justify-center"
              style={{ backgroundColor: 'var(--brand-soft)', color: 'var(--brand)' }}
            >
              <Plus className="w-5 h-5" aria-hidden="true" />
            </div>
            <div>
              <h3 className="text-sm font-extrabold m-0">
                No rides waiting at {activeStopShort} yet
              </h3>
              <p
                className="text-xs mt-1 mb-0 leading-relaxed"
                style={{ color: 'var(--text-secondary)' }}
              >
                Start a Grab, Bolt, inDrive, AirAsia Move, or Maxim lobby and share the code with students beside you.
              </p>
            </div>
            {canStartRide && (
              <button
                type="button"
                onClick={onOpenCreate}
                className="px-5 py-2.5 rounded-full text-xs font-bold cursor-pointer border-0 fs-focus-ring"
                style={{
                  backgroundColor: 'var(--brand-soft)',
                  color: 'var(--brand)',
                }}
              >
                Start Ride at {activeStopShort}
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
