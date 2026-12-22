import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Car, ShieldCheck } from 'lucide-react';
import { BUKIT_JALIL_STOPS, DEPARTURE_OPTIONS, getStopById } from '../data/stops';
import { formatRm } from '../lib/utils';
import { ModalDialog } from './ModalDialog';
import { useFormAriaSync } from '../hooks/useFormAriaSync';
import type {
  CreateLobbyInput,
  Direction,
  GenderPreference,
  StudentProfile,
  VehicleType,
} from '../types';

interface CreateRideModalProps {
  open: boolean;
  onClose: () => void;
  currentUser: StudentProfile;
  defaultStopId: string;
  defaultDirection: Direction;
  onCreate: (input: CreateLobbyInput) => Promise<void>;
}

export function CreateRideModal({
  open,
  onClose,
  currentUser,
  defaultStopId,
  defaultDirection,
  onCreate,
}: CreateRideModalProps) {
  const [stopId, setStopId] = useState(defaultStopId);
  const [direction, setDirection] = useState<Direction>(defaultDirection);
  const [vehicleType, setVehicleType] = useState<VehicleType>('grab_4');
  const [genderPreference, setGenderPreference] = useState<GenderPreference>('any');
  const [departureLabel, setDepartureLabel] = useState(DEPARTURE_OPTIONS[0]);
  const [estimatedFareRm, setEstimatedFareRm] = useState(12);
  const [meetingPoint, setMeetingPoint] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const formRef = useRef<HTMLFormElement>(null);
  useFormAriaSync(formRef);

  useEffect(() => {
    if (open) {
      const stop = getStopById(defaultStopId);
      setStopId(defaultStopId);
      setDirection(defaultDirection);
      setVehicleType('grab_4');
      setGenderPreference('any');
      setDepartureLabel(DEPARTURE_OPTIONS[0]);
      setEstimatedFareRm(
        Math.round((stop.typicalFareMin + stop.typicalFareMax) / 2)
      );
      setMeetingPoint(
        defaultDirection === 'to_apu'
          ? stop.defaultMeetingPoint
          : stop.campusPickupPoint
      );
      setError(null);
    }
  }, [open, defaultStopId, defaultDirection]);

  const handleStopOrDirChange = (nextStopId: string, nextDir: Direction) => {
    const stop = getStopById(nextStopId);
    setStopId(nextStopId);
    setDirection(nextDir);
    const baseAvg = Math.round((stop.typicalFareMin + stop.typicalFareMax) / 2);
    setEstimatedFareRm(vehicleType === 'grab_6' ? baseAvg + 6 : baseAvg);
    setMeetingPoint(
      nextDir === 'to_apu' ? stop.defaultMeetingPoint : stop.campusPickupPoint
    );
  };

  const maxSeats = vehicleType === 'grab_6' ? 6 : 4;
  const splitPerPerson = estimatedFareRm / maxSeats;

  const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setError(null);
    if (!e.currentTarget.checkValidity()) {
      e.currentTarget.reportValidity();
      return;
    }

    setSubmitting(true);
    try {
      await onCreate({
        stopId,
        direction,
        vehicleType,
        genderPreference,
        departureLabel,
        meetingPoint,
        estimatedFareRm,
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
      title="Start a Grab Share"
      subtitle="Host a lobby & split the fare with verified APU riders"
    >
      <form ref={formRef} onSubmit={handleSubmit} className="space-y-4" noValidate>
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
              className="py-2 rounded-xl text-xs font-extrabold cursor-pointer"
              style={
                direction === d.id
                  ? { backgroundColor: 'var(--bg-surface)', color: 'var(--text-primary)' }
                  : { color: 'var(--text-secondary)' }
              }
            >
              {d.label}
            </button>
          ))}
        </div>

        {/* Stop Selector */}
        <div>
          <label htmlFor="create-stop" className="block text-xs font-bold mb-1.5">
            {direction === 'to_apu' ? 'Pickup Bus Stop' : 'Drop-off Stop'}
          </label>
          <select
            id="create-stop"
            value={stopId}
            onChange={(e) => handleStopOrDirChange(e.target.value, direction)}
            className="fs-input fs-select"
          >
            {BUKIT_JALIL_STOPS.map((s) => (
              <option key={s.id} value={s.id}>
                {s.code} · {s.name}
                {s.area ? ` — ${s.area}` : ''}
              </option>
            ))}
          </select>
        </div>

        {/* Vehicle & Departure */}
        <div className="grid grid-cols-2 gap-3">
          <div>
            <span className="block text-xs font-bold mb-1.5">Grab Vehicle</span>
            <div className="grid grid-cols-2 gap-1.5">
              {(
                [
                  { id: 'grab_4', label: '4-Seat' },
                  { id: 'grab_6', label: '6-Seat' },
                ] as const
              ).map((v) => (
                <button
                  key={v.id}
                  type="button"
                  onClick={() => {
                    setVehicleType(v.id);
                    const stop = getStopById(stopId);
                    const baseAvg = Math.round(
                      (stop.typicalFareMin + stop.typicalFareMax) / 2
                    );
                    setEstimatedFareRm(v.id === 'grab_6' ? baseAvg + 6 : baseAvg);
                  }}
                  className="py-2.5 rounded-xl text-xs font-extrabold border cursor-pointer"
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
                          borderColor: 'transparent',
                        }
                  }
                >
                  {v.label}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label htmlFor="create-depart" className="block text-xs font-bold mb-1.5">
              Departure
            </label>
            <select
              id="create-depart"
              value={departureLabel}
              onChange={(e) => setDepartureLabel(e.target.value)}
              className="fs-input fs-select"
            >
              {DEPARTURE_OPTIONS.map((opt) => (
                <option key={opt} value={opt}>
                  {opt}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Safety Preference */}
        <div>
          <span className="block text-xs font-bold mb-1.5">Rider Preference</span>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => setGenderPreference('any')}
              className="py-2.5 px-3 rounded-xl text-xs font-bold border cursor-pointer"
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
                      borderColor: 'transparent',
                    }
              }
            >
              Any APU Student
            </button>
            <button
              type="button"
              disabled={currentUser.gender !== 'female'}
              onClick={() => setGenderPreference('ladies_only')}
              className="py-2.5 px-3 rounded-xl text-xs font-bold border flex items-center justify-center gap-1 cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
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
                      borderColor: 'transparent',
                    }
              }
              title={
                currentUser.gender !== 'female'
                  ? 'Available for profiles set to Female'
                  : 'Restrict lobby to female APU students'
              }
            >
              <ShieldCheck className="w-3.5 h-3.5" />
              Ladies Only
            </button>
          </div>
        </div>

        {/* Estimated Grab Fare */}
        <div
          className="rounded-2xl p-3.5 border"
          style={{
            backgroundColor: 'var(--bg-elevated)',
            borderColor: 'var(--border-subtle)',
          }}
        >
          <div className="flex items-center justify-between mb-2">
            <label htmlFor="create-fare" className="text-xs font-bold">
              Est. Grab Fare (Check Grab app)
            </label>
            <span className="text-sm font-extrabold font-mono-num">
              {formatRm(estimatedFareRm)}
            </span>
          </div>
          <input
            id="create-fare"
            type="range"
            min={6}
            max={35}
            step={1}
            value={estimatedFareRm}
            onChange={(e) => setEstimatedFareRm(Number(e.target.value))}
            className="w-full cursor-pointer"
          />
          <div className="flex items-center justify-between text-[11px] mt-1.5">
            <span style={{ color: 'var(--text-muted)' }}>Split {maxSeats} ways:</span>
            <span
              className="font-extrabold font-mono-num"
              style={{ color: 'var(--brand)' }}
            >
              {formatRm(splitPerPerson)} / person
            </span>
          </div>
        </div>

        {/* Meeting Point */}
        <div>
          <label htmlFor="create-meet" className="block text-xs font-bold mb-1">
            Exact Meeting Point
          </label>
          <span
            id="create-meet-hint"
            className="block text-[11px] mb-1.5"
            style={{ color: 'var(--text-muted)' }}
          >
            Help riders spot you quickly at the stop
          </span>
          <input
            id="create-meet"
            type="text"
            required
            minLength={4}
            value={meetingPoint}
            onChange={(e) => setMeetingPoint(e.target.value)}
            placeholder="e.g. Under LRT shelter wearing a black backpack"
            aria-describedby="create-meet-hint"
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
          {submitting ? 'Opening Lobby...' : `Open ${maxSeats}-Seater Lobby`}
        </button>
      </form>
    </ModalDialog>
  );
}
