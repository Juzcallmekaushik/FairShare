import { useEffect, useId, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { Car, CheckCircle2, Clock, ImagePlus, Loader2, Lock, RefreshCw, ShieldCheck, Trash2 } from 'lucide-react';
import { getProviderTierLabel, getRideProvider, RIDE_PROVIDERS } from '../data/providers';
import { APU_CAMPUS, BUKIT_JALIL_STOPS, DEPARTURE_OPTIONS, getStopById } from '../data/stops';
import {
  analyzeFareScreenshot,
  preloadFareOcr,
  type FareAnalysisResult,
} from '../lib/fareVerification';
import { notifyInApp } from '../lib/inAppNotification';
import {
  calcDistanceKm,
  encodeCustomMeetingPoint,
  estimateCustomFareRange,
  formatRm,
} from '../lib/utils';
import { LocationMapPicker } from './LocationMapPicker';
import { ModalDialog } from './ModalDialog';
import { useFormAriaSync } from '../hooks/useFormAriaSync';
import type {
  CreateLobbyInput,
  CustomSpotLocation,
  Direction,
  GenderPreference,
  RideProvider,
  StudentProfile,
  VehicleType,
} from '../types';

interface CreateRideModalProps {
  open: boolean;
  onClose: () => void;
  currentUser: StudentProfile;
  defaultStopId: string;
  defaultDirection: Direction;
  customSpot: CustomSpotLocation | null;
  onChangeCustomSpot: (spot: CustomSpotLocation) => void;
  onCreate: (input: CreateLobbyInput) => Promise<void>;
}

const SCHEDULE_TIME_VALUE = '__schedule_time__';

function getDefaultScheduleTimeValue(): string {
  const d = new Date(Date.now() + 45 * 60_000);
  const roundedMins = Math.ceil(d.getMinutes() / 15) * 15;
  d.setMinutes(roundedMins, 0, 0);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

function formatScheduledTimeLabel(hhmm: string): string {
  const [hStr, mStr] = hhmm.split(':');
  const h24 = Number(hStr);
  const m = Number(mStr);
  if (!Number.isFinite(h24) || !Number.isFinite(m)) return 'In 30 mins';
  const meridiem = h24 >= 12 ? 'PM' : 'AM';
  const h12 = h24 % 12 || 12;
  return `At ${h12}:${String(m).padStart(2, '0')} ${meridiem}`;
}

export function CreateRideModal({
  open,
  onClose,
  currentUser,
  defaultStopId,
  defaultDirection,
  customSpot,
  onChangeCustomSpot,
  onCreate,
}: CreateRideModalProps) {
  const [stopId, setStopId] = useState(defaultStopId);
  const [direction, setDirection] = useState<Direction>(defaultDirection);
  const [rideProvider, setRideProvider] = useState<RideProvider>('grab');
  const [vehicleType, setVehicleType] = useState<VehicleType>('grab_4');
  const [genderPreference, setGenderPreference] = useState<GenderPreference>('any');
  const [departureLabel, setDepartureLabel] = useState(DEPARTURE_OPTIONS[0]);
  const [scheduledTime, setScheduledTime] = useState(getDefaultScheduleTimeValue);
  const [estimatedFareRm, setEstimatedFareRm] = useState(12);
  const [fareScreenshotUrl, setFareScreenshotUrl] = useState('');
  const [fareAnalysis, setFareAnalysis] = useState<FareAnalysisResult | null>(null);
  const [uploadingFareShot, setUploadingFareShot] = useState(false);
  const [meetingPoint, setMeetingPoint] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fareShotInputId = useId();
  const formRef = useRef<HTMLFormElement>(null);
  useFormAriaSync(formRef);

  const isOtherSpot = stopId === 'other-nearby';

  const calcBaseFareForStop = (targetStopId: string, spot: CustomSpotLocation | null) => {
    if (targetStopId === 'other-nearby' && spot) {
      const km = calcDistanceKm(spot.lat, spot.lng, APU_CAMPUS.lat, APU_CAMPUS.lng);
      const range = estimateCustomFareRange(km);
      return Math.round((range.min + range.max) / 2);
    }
    const stop = getStopById(targetStopId);
    return Math.round((stop.typicalFareMin + stop.typicalFareMax) / 2);
  };

  useEffect(() => {
    if (open) {
      const stop = getStopById(defaultStopId);
      setStopId(defaultStopId);
      setDirection(defaultDirection);
      setRideProvider('grab');
      setVehicleType('grab_4');
      setGenderPreference('any');
      setDepartureLabel(DEPARTURE_OPTIONS[0]);
      setScheduledTime(getDefaultScheduleTimeValue());
      setEstimatedFareRm(calcBaseFareForStop(defaultStopId, customSpot));
      setFareScreenshotUrl('');
      setFareAnalysis(null);
      preloadFareOcr();
      setMeetingPoint(
        defaultStopId === 'other-nearby'
          ? defaultDirection === 'from_apu'
            ? stop.campusPickupPoint
            : ''
          : defaultDirection === 'to_apu'
            ? stop.defaultMeetingPoint
            : stop.campusPickupPoint
      );
      setError(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, defaultStopId, defaultDirection]);

  const handleStopOrDirChange = (nextStopId: string, nextDir: Direction) => {
    const stop = getStopById(nextStopId);
    setStopId(nextStopId);
    setDirection(nextDir);
    const baseAvg = calcBaseFareForStop(nextStopId, customSpot);
    setEstimatedFareRm(vehicleType === 'grab_6' ? baseAvg + 6 : baseAvg);
    setMeetingPoint(
      nextStopId === 'other-nearby'
        ? nextDir === 'from_apu'
          ? stop.campusPickupPoint
          : ''
        : nextDir === 'to_apu'
          ? stop.defaultMeetingPoint
          : stop.campusPickupPoint
    );
  };

  const handleCustomSpotChange = (spot: CustomSpotLocation) => {
    onChangeCustomSpot(spot);
    const baseAvg = calcBaseFareForStop('other-nearby', spot);
    setEstimatedFareRm(vehicleType === 'grab_6' ? baseAvg + 6 : baseAvg);
  };

  const handleFareScreenshotFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
    setUploadingFareShot(true);
    try {
      const analysis = await analyzeFareScreenshot(file, vehicleType);
      if (analysis.ok && analysis.dataUrl) {
        setFareAnalysis(analysis);
        setFareScreenshotUrl(analysis.dataUrl);
        if (analysis.detectedProvider) {
          setRideProvider(analysis.detectedProvider);
        }
        if (analysis.detectedFareRm !== undefined) {
          setEstimatedFareRm(analysis.detectedFareRm);
          const matchedOpt = analysis.fareOptions.find(
            (o) => Math.abs(o.amount - analysis.detectedFareRm!) < 0.01
          );
          if (matchedOpt) {
            setVehicleType(matchedOpt.isSixSeater ? 'grab_6' : 'grab_4');
          }
        }
        notifyInApp({
          tone: 'success',
          title: analysis.summary,
        });
      } else {
        setFareAnalysis(null);
        setFareScreenshotUrl('');
        notifyInApp({
          tone: 'error',
          title: analysis.summary || 'Screenshot rejected',
          message:
            analysis.reason ||
            'Please upload a fresh (<10 mins) Grab, Bolt, inDrive, AirAsia Move, or Maxim fare screenshot.',
        });
      }
    } catch (err) {
      notifyInApp({
        tone: 'error',
        title: 'Could not verify fare screenshot',
        message: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setUploadingFareShot(false);
      e.target.value = '';
    }
  };

  const activeProvider = getRideProvider(rideProvider);
  const activeTierLabel = getProviderTierLabel(rideProvider, vehicleType);
  const maxSeats = vehicleType === 'grab_6' ? 6 : 4;
  const splitPerPerson = estimatedFareRm / maxSeats;

  const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setError(null);
    if (isOtherSpot && !customSpot?.name.trim()) {
      setError('Please type your location or tap the map to pin your spot.');
      return;
    }
    if (!fareScreenshotUrl) {
      setError(`Please upload a ${activeProvider.name} app fare screenshot so co-riders can verify the fare.`);
      return;
    }
    if (!e.currentTarget.checkValidity()) {
      e.currentTarget.reportValidity();
      return;
    }

    const finalMeetingPoint =
      isOtherSpot && customSpot
        ? encodeCustomMeetingPoint(customSpot, meetingPoint)
        : meetingPoint;

    const finalDepartureLabel =
      departureLabel === SCHEDULE_TIME_VALUE
        ? formatScheduledTimeLabel(scheduledTime)
        : departureLabel;

    setSubmitting(true);
    try {
      await onCreate({
        stopId,
        direction,
        rideProvider,
        vehicleType,
        genderPreference,
        departureLabel: finalDepartureLabel,
        meetingPoint: finalMeetingPoint,
        estimatedFareRm,
        fareScreenshotUrl,
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create lobby.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <ModalDialog
      open={open}
      onClose={onClose}
      title="Start a Ride Share"
      subtitle="Split fares with verified APU students"
    >
      <form ref={formRef} onSubmit={handleSubmit} className="space-y-3.5" noValidate>
        {error && (
          <div
            role="alert"
            className="rounded-2xl p-3 text-xs font-semibold"
            style={{ backgroundColor: 'var(--danger-soft)', color: 'var(--danger)' }}
          >
            {error}
          </div>
        )}

        {/* Direction */}
        <div
          className="grid grid-cols-2 p-1 rounded-2xl"
          style={{ backgroundColor: 'var(--bg-elevated)' }}
        >
          {(
            [
              { id: 'to_apu', label: 'Stop → APU' },
              { id: 'from_apu', label: 'APU → Stop' },
            ] as const
          ).map((d) => (
            <button
              key={d.id}
              type="button"
              onClick={() => handleStopOrDirChange(stopId, d.id)}
              className="py-2 rounded-xl text-xs font-extrabold cursor-pointer transition-colors"
              style={
                direction === d.id
                  ? {
                      backgroundColor: 'var(--bg-surface)',
                      color: 'var(--text-primary)',
                      boxShadow: '0 1px 3px rgba(15, 23, 42, 0.06)',
                    }
                  : { color: 'var(--text-secondary)' }
              }
            >
              {d.label}
            </button>
          ))}
        </div>

        {/* Stop & Departure paired with identical single-line select geometry */}
        <div className="grid grid-cols-[1.25fr_1fr] gap-2.5 items-end">
          <div className="min-w-0">
            <label htmlFor="create-stop" className="block text-xs font-bold mb-1">
              {direction === 'to_apu' ? 'Pickup Stop' : 'Drop-off Stop'}
            </label>
            <select
              id="create-stop"
              value={stopId}
              onChange={(e) => handleStopOrDirChange(e.target.value, direction)}
              className="fs-input fs-select !min-h-[44px] h-[44px] truncate"
            >
              {BUKIT_JALIL_STOPS.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.id === 'other-nearby' && customSpot?.name.trim()
                    ? customSpot.name.trim()
                    : s.shortName}
                </option>
              ))}
            </select>
          </div>

          <div className="min-w-0">
            <label htmlFor="create-depart" className="block text-xs font-bold mb-1">
              Departure
            </label>
            <select
              id="create-depart"
              value={departureLabel}
              onChange={(e) => setDepartureLabel(e.target.value)}
              className="fs-input fs-select !min-h-[44px] h-[44px] truncate"
            >
              {DEPARTURE_OPTIONS.map((opt) => (
                <option key={opt} value={opt}>
                  {opt}
                </option>
              ))}
              <option value={SCHEDULE_TIME_VALUE}>Schedule time...</option>
            </select>
          </div>
        </div>

        {/* Custom Scheduled Time Picker (e.g., "Leaving after class at 5:30 PM") */}
        {departureLabel === SCHEDULE_TIME_VALUE && (
          <div
            className="rounded-2xl px-3 py-2 border flex items-center justify-between gap-2.5"
            style={{
              backgroundColor: 'var(--bg-elevated)',
              borderColor: 'color-mix(in srgb, var(--brand) 30%, var(--border-subtle))',
            }}
          >
            <label
              htmlFor="create-schedule-time"
              className="flex items-center gap-1.5 text-xs font-bold shrink-0"
              style={{ color: 'var(--text-primary)' }}
            >
              <Clock className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--brand)' }} aria-hidden="true" />
              <span>Pickup time</span>
            </label>
            <div className="flex items-center gap-2 min-w-0">
              <input
                id="create-schedule-time"
                type="time"
                required
                value={scheduledTime}
                onChange={(e) => setScheduledTime(e.target.value)}
                className="fs-input font-mono-num text-xs font-bold !py-1.5 !px-2.5 !min-h-[34px] h-[34px]"
              />
              <span
                className="text-[11px] font-extrabold px-2 py-1 rounded-lg whitespace-nowrap shrink-0"
                style={{ backgroundColor: 'var(--brand-soft)', color: 'var(--brand)' }}
              >
                {formatScheduledTimeLabel(scheduledTime)}
              </span>
            </div>
          </div>
        )}

        {/* Interactive Map & Search when Other Spot is selected */}
        {isOtherSpot && (
          <div>
            <span className="block text-xs font-bold mb-1.5">
              {direction === 'to_apu' ? 'Pin or Type Pickup Location' : 'Pin or Type Drop-off Location'}
            </span>
            <LocationMapPicker
              value={customSpot}
              direction={direction}
              onChange={handleCustomSpotChange}
              compact
            />
          </div>
        )}

        {/* E-Hailing App Provider (clean single-row horizontal pill rail) */}
        <div>
          <span className="block text-xs font-bold mb-1.5">Ride App</span>
          <div className="flex gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
            {RIDE_PROVIDERS.map((p) => {
              const active = rideProvider === p.id;
              return (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => {
                    setRideProvider(p.id);
                    if (
                      fareAnalysis?.ok &&
                      fareAnalysis.detectedProvider &&
                      fareAnalysis.detectedProvider !== p.id
                    ) {
                      setFareScreenshotUrl('');
                      setFareAnalysis(null);
                      setError(
                        `Switched to ${p.name}. Upload a fresh ${p.name} fare screenshot to lock the fare.`
                      );
                    }
                  }}
                  className="shrink-0 h-9 px-3 rounded-xl text-xs font-extrabold border transition-all cursor-pointer fs-focus-ring flex items-center justify-center gap-1.5"
                  style={
                    active
                      ? {
                          backgroundColor: p.badgeBg,
                          color: p.badgeFg,
                          borderColor: p.accent,
                          boxShadow: `0 1px 4px color-mix(in srgb, ${p.accent} 18%, transparent)`,
                        }
                      : {
                          backgroundColor: 'var(--bg-elevated)',
                          color: 'var(--text-secondary)',
                          borderColor: 'var(--border-subtle)',
                        }
                  }
                >
                  <span
                    className="w-1.5 h-1.5 rounded-full shrink-0"
                    style={{
                      backgroundColor: active ? p.accent : 'var(--text-muted)',
                      opacity: active ? 1 : 0.35,
                    }}
                    aria-hidden="true"
                  />
                  <span>{p.shortName}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Ride Type (full-width 2-column selector for clean breathing room) */}
        <div>
          <span className="block text-xs font-bold mb-1.5">Ride Type</span>
          <div className="grid grid-cols-2 gap-2">
            {(
              [
                { id: 'grab_4', label: activeProvider.fourSeatLabel, seats: 4 },
                { id: 'grab_6', label: activeProvider.sixSeatLabel, seats: 6 },
              ] as const
            ).map((v) => (
              <button
                key={v.id}
                type="button"
                onClick={() => {
                  setVehicleType(v.id);
                  if (fareAnalysis?.ok && fareAnalysis.fareOptions.length > 0) {
                    const matchingOpt = fareAnalysis.fareOptions.find((f) =>
                      v.id === 'grab_6' ? f.isSixSeater : !f.isSixSeater
                    );
                    if (matchingOpt) {
                      setEstimatedFareRm(matchingOpt.amount);
                      setError(null);
                    } else {
                      setFareScreenshotUrl('');
                      setFareAnalysis(null);
                      setError(
                        `Your uploaded screenshot did not show a ${v.label} fare. Upload a fresh screenshot showing ${v.label}.`
                      );
                    }
                  } else {
                    const baseAvg = calcBaseFareForStop(stopId, customSpot);
                    setEstimatedFareRm(v.id === 'grab_6' ? baseAvg + 6 : baseAvg);
                  }
                }}
                className="py-2.5 px-3.5 rounded-xl border cursor-pointer flex items-center justify-between gap-2 transition-all fs-focus-ring"
                style={
                  vehicleType === v.id
                    ? {
                        backgroundColor: 'var(--brand-soft)',
                        color: 'var(--brand)',
                        borderColor: 'var(--brand)',
                      }
                    : {
                        backgroundColor: 'var(--bg-elevated)',
                        color: 'var(--text-secondary)',
                        borderColor: 'var(--border-subtle)',
                      }
                }
              >
                <span className="text-xs font-extrabold truncate">{v.label}</span>
                <span className="text-[11px] font-semibold opacity-75 shrink-0">
                  {v.seats} seats
                </span>
              </button>
            ))}
          </div>
        </div>

        {/* Safety Preference (only shown for Female accounts who can toggle Ladies Only) */}
        {currentUser.gender === 'female' && (
          <div>
            <span className="block text-xs font-bold mb-1.5">Rider Preference</span>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setGenderPreference('any')}
                className="py-2.5 px-3 rounded-xl text-xs font-bold border cursor-pointer transition-all"
                style={
                  genderPreference === 'any'
                    ? {
                        backgroundColor: 'var(--brand-soft)',
                        color: 'var(--brand)',
                        borderColor: 'var(--brand)',
                      }
                    : {
                        backgroundColor: 'var(--bg-elevated)',
                        color: 'var(--text-secondary)',
                        borderColor: 'var(--border-subtle)',
                      }
                }
              >
                Any APU Student
              </button>
              <button
                type="button"
                onClick={() => setGenderPreference('ladies_only')}
                className="py-2.5 px-3 rounded-xl text-xs font-bold border flex items-center justify-center gap-1 cursor-pointer transition-all"
                style={
                  genderPreference === 'ladies_only'
                    ? {
                        backgroundColor: 'var(--rose-soft)',
                        color: 'var(--rose)',
                        borderColor: 'var(--rose)',
                      }
                    : {
                        backgroundColor: 'var(--bg-elevated)',
                        color: 'var(--text-secondary)',
                        borderColor: 'var(--border-subtle)',
                      }
                }
              >
                <ShieldCheck className="w-3.5 h-3.5" />
                Ladies Only
              </button>
            </div>
          </div>
        )}

        {/* Fare & Screenshot Verification Card (Fare strictly locked from verified screenshot) */}
        <div
          className="rounded-2xl p-3 border space-y-2.5"
          style={{
            backgroundColor: 'var(--bg-elevated)',
            borderColor: 'var(--border-subtle)',
          }}
        >
          {/* Fare Hero Summary */}
          <div className="flex items-start justify-between gap-2">
            <div>
              <div className="flex items-center gap-1.5">
                <span className="text-xs font-bold">{activeProvider.name} Fare</span>
                {fareAnalysis?.ok && fareScreenshotUrl ? (
                  <span
                    className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[10px] font-bold"
                    style={{
                      backgroundColor: 'var(--brand-soft)',
                      color: 'var(--brand)',
                    }}
                  >
                    <Lock className="w-2.5 h-2.5" aria-hidden="true" />
                    Locked
                  </span>
                ) : (
                  <span
                    className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[10px] font-semibold"
                    style={{
                      backgroundColor: 'var(--bg-surface)',
                      color: 'var(--text-muted)',
                    }}
                  >
                    Screenshot required
                  </span>
                )}
              </div>
              <div className="text-[11px] mt-0.5" style={{ color: 'var(--text-muted)' }}>
                {fareAnalysis?.ok && fareScreenshotUrl ? (
                  <>
                    Split {maxSeats} ways ·{' '}
                    <span
                      className="font-extrabold font-mono-num"
                      style={{ color: 'var(--brand)' }}
                    >
                      {formatRm(splitPerPerson)} / pax
                    </span>
                  </>
                ) : (
                  'Fare auto-fills & locks from a fresh screenshot (<10 mins)'
                )}
              </div>
            </div>

            <div className="text-right shrink-0">
              <div
                className="text-lg font-extrabold font-mono-num leading-none"
                style={{
                  color:
                    fareAnalysis?.ok && fareScreenshotUrl
                      ? 'var(--text-primary)'
                      : 'var(--text-muted)',
                }}
              >
                {fareAnalysis?.ok && fareScreenshotUrl ? formatRm(estimatedFareRm) : 'RM —'}
              </div>
            </div>
          </div>

          {/* Ride Fare Screenshot Proof (Verified via on-device OCR + 10-min freshness check) */}
          <div
            className="pt-2.5 border-t space-y-2"
            style={{ borderColor: 'var(--border-subtle)' }}
          >
            {uploadingFareShot ? (
              <div
                role="status"
                aria-live="polite"
                className="rounded-xl p-3.5 border flex items-center justify-center gap-2 text-xs font-bold"
                style={{
                  backgroundColor: 'var(--bg-surface)',
                  borderColor: 'var(--border-subtle)',
                  color: 'var(--text-secondary)',
                }}
              >
                <Loader2
                  className="w-4 h-4 animate-spin"
                  style={{ color: 'var(--brand)' }}
                  aria-hidden="true"
                />
                <span>Checking screenshot time, app & RM fare...</span>
              </div>
            ) : fareScreenshotUrl ? (
              <div className="space-y-2.5">
                <div
                  className="rounded-2xl p-3.5 border space-y-3"
                  style={{
                    backgroundColor: 'var(--bg-surface)',
                    borderColor: 'color-mix(in srgb, var(--brand) 30%, transparent)',
                  }}
                >
                  {/* Top Row: Thumbnail + Crisp Status + Dismiss */}
                  <div className="flex items-center gap-3">
                    <img
                      src={fareScreenshotUrl}
                      alt="Preview of uploaded ride fare screenshot"
                      className="w-11 h-14 object-cover rounded-xl border shrink-0 block"
                      style={{ borderColor: 'var(--border-subtle)' }}
                    />

                    <div className="flex-1 min-w-0">
                      <div
                        className="text-[13px] font-extrabold flex items-center gap-1.5 leading-tight"
                        style={{ color: 'var(--brand)' }}
                      >
                        <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
                        <span className="truncate">{activeProvider.name} fare verified</span>
                      </div>
                      <p
                        className="text-[11px] mt-1 m-0 leading-snug"
                        style={{ color: 'var(--text-secondary)' }}
                      >
                        Fare locked from screenshot for co-riders
                      </p>
                    </div>

                    <button
                      type="button"
                      onClick={() => {
                        setFareScreenshotUrl('');
                        setFareAnalysis(null);
                        setError(null);
                      }}
                      aria-label="Remove screenshot"
                      className="w-8 h-8 rounded-xl border-0 inline-flex items-center justify-center shrink-0 cursor-pointer fs-focus-ring transition-opacity hover:opacity-80"
                      style={{
                        backgroundColor: 'var(--bg-elevated)',
                        color: 'var(--text-muted)',
                      }}
                    >
                      <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                    </button>
                  </div>

                  {/* Full-width Replace Upload Bar */}
                  <label
                    htmlFor={fareShotInputId}
                    className="fs-file-trigger w-full py-2 px-3 rounded-xl text-xs font-bold border inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
                    style={{
                      backgroundColor: 'var(--bg-elevated)',
                      borderColor: 'var(--border-subtle)',
                      color: 'var(--text-primary)',
                    }}
                  >
                    <input
                      id={fareShotInputId}
                      type="file"
                      accept="image/*"
                      onChange={handleFareScreenshotFile}
                      disabled={uploadingFareShot}
                      className="visually-hidden"
                    />
                    <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Replace Screenshot</span>
                  </label>
                </div>

                {/* One-tap detected fare tiers (e.g. Standard vs 6-Seater, Bolt vs XL, Anyride vs Xtra) */}
                {fareAnalysis?.ok && fareAnalysis.fareOptions.length > 1 && (
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <span
                      className="text-[11px] font-bold"
                      style={{ color: 'var(--text-secondary)' }}
                    >
                      Detected tiers
                    </span>
                    <div className="flex items-center gap-1.5 flex-wrap">
                      {fareAnalysis.fareOptions.map((opt) => {
                        const selected = Math.abs(estimatedFareRm - opt.amount) < 0.01;
                        return (
                          <button
                            key={`${opt.label}-${opt.amount}`}
                            type="button"
                            onClick={() => {
                              setEstimatedFareRm(opt.amount);
                              setVehicleType(opt.isSixSeater ? 'grab_6' : 'grab_4');
                            }}
                            className="px-2.5 py-1 rounded-full text-[11px] font-bold font-mono-num border cursor-pointer fs-focus-ring transition-all"
                            style={
                              selected
                                ? {
                                    backgroundColor: 'var(--brand)',
                                    color: 'var(--brand-text)',
                                    borderColor: 'var(--brand)',
                                  }
                                : {
                                    backgroundColor: 'var(--bg-surface)',
                                    color: 'var(--text-primary)',
                                    borderColor: 'var(--border-subtle)',
                                  }
                            }
                          >
                            {opt.label} · RM {opt.amount.toFixed(2)}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <label
                htmlFor={fareShotInputId}
                className="fs-file-trigger w-full py-2.5 px-3 rounded-xl border border-dashed flex items-center justify-center gap-2 cursor-pointer transition-colors"
                style={{
                  backgroundColor: 'var(--bg-surface)',
                  borderColor: error?.toLowerCase().includes('screenshot')
                    ? 'var(--danger)'
                    : 'var(--border-strong)',
                  color: 'var(--text-primary)',
                }}
              >
                <input
                  id={fareShotInputId}
                  type="file"
                  accept="image/*"
                  onChange={handleFareScreenshotFile}
                  disabled={uploadingFareShot}
                  className="visually-hidden"
                />
                <ImagePlus
                  className="w-4 h-4 shrink-0"
                  style={{ color: 'var(--brand)' }}
                  aria-hidden="true"
                />
                <div className="text-left">
                  <div className="text-xs font-bold leading-tight">
                    Upload {activeProvider.name} fare screenshot *
                  </div>
                  <div className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                    Taken within 10 mins · locks exact RM fare
                  </div>
                </div>
              </label>
            )}
          </div>
        </div>

        {/* Meeting Point */}
        <div>
          <label htmlFor="create-meet" className="block text-xs font-bold mb-1.5">
            {isOtherSpot ? 'Pickup Note (Optional)' : 'Meeting Point'}
          </label>
          <input
            id="create-meet"
            type="text"
            required={!isOtherSpot}
            minLength={isOtherSpot ? undefined : 4}
            value={meetingPoint}
            onChange={(e) => setMeetingPoint(e.target.value)}
            placeholder={
              isOtherSpot
                ? 'e.g. Lobby B guardhouse, wearing black hoodie'
                : 'e.g. Under LRT shelter, wearing black backpack'
            }
            data-error="create-meet-error"
            className="fs-input"
          />
          <div id="create-meet-error" className="fs-error-msg">
            <span role="img" aria-label="Error">
              !
            </span>
            Add a brief meeting point so riders can find you.
          </div>
        </div>

        <button
          type="submit"
          disabled={submitting}
          className="w-full py-3.5 rounded-2xl text-sm font-extrabold flex items-center justify-center gap-2 cursor-pointer transition-transform active:scale-[0.98]"
          style={{
            backgroundColor: 'var(--brand)',
            color: 'var(--brand-text)',
            opacity: submitting ? 0.7 : 1,
          }}
        >
          <Car className="w-4 h-4" />
          {submitting
            ? 'Opening Lobby...'
            : activeTierLabel.toLowerCase() === activeProvider.name.toLowerCase()
              ? `Open ${activeProvider.name} (4 seats)`
              : `Open ${activeProvider.name} ${activeTierLabel}`}
        </button>
      </form>
    </ModalDialog>
  );
}
