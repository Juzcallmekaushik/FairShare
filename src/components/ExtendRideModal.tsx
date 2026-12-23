import { Clock, RefreshCw, XCircle } from 'lucide-react';
import { getRideProvider } from '../data/providers';
import { getStopById } from '../data/stops';
import { formatCountdownMmSs } from '../lib/lobbyActivity';
import { ModalDialog } from './ModalDialog';
import type { RideLobby } from '../types';

interface ExtendRideModalProps {
  lobby: RideLobby | null;
  open: boolean;
  remainingGraceMs: number;
  busy: boolean;
  onExtend: () => void;
  onCancelRide: () => void;
  onDismiss: () => void;
}

export function ExtendRideModal({
  lobby,
  open,
  remainingGraceMs,
  busy,
  onExtend,
  onCancelRide,
  onDismiss,
}: ExtendRideModalProps) {
  if (!lobby) return null;

  const stop = getStopById(lobby.stopId);
  const provider = getRideProvider(lobby.rideProvider);
  const routeLabel =
    lobby.direction === 'to_apu'
      ? `${stop.shortName} → APU`
      : `APU → ${stop.shortName}`;

  return (
    <ModalDialog
      open={open}
      onClose={onDismiss}
      title="Extend this ride?"
      subtitle={`No update on #${lobby.shortCode} for 15 mins`}
    >
      <div className="space-y-4">
        {/* Ride Summary + Live Countdown */}
        <div
          className="rounded-2xl p-4 border space-y-3"
          style={{
            backgroundColor: 'var(--bg-elevated)',
            borderColor: 'var(--border-subtle)',
          }}
        >
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="text-sm font-extrabold truncate">{routeLabel}</div>
              <div className="text-xs mt-0.5" style={{ color: 'var(--text-secondary)' }}>
                {provider.name} · {lobby.participants.length}/{lobby.maxSeats} riders · #{lobby.shortCode}
              </div>
            </div>
            <span
              className="shrink-0 inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-extrabold font-mono-num"
              style={{
                backgroundColor: 'var(--amber-soft)',
                color: 'var(--amber)',
              }}
            >
              <Clock className="w-3.5 h-3.5" aria-hidden="true" />
              {formatCountdownMmSs(remainingGraceMs)}
            </span>
          </div>

          <p
            className="text-xs leading-relaxed m-0"
            style={{ color: 'var(--text-secondary)' }}
          >
            Do you want to keep this ride open for another <strong>15 minutes</strong>? If there is
            no response before the timer ends, the ride will be cancelled automatically.
          </p>
        </div>

        {/* Actions */}
        <div className="grid grid-cols-1 gap-2.5">
          <button
            type="button"
            disabled={busy}
            onClick={onExtend}
            className="w-full py-3.5 px-4 rounded-2xl text-sm font-extrabold flex items-center justify-center gap-2 cursor-pointer border-0 transition-transform active:scale-[0.98] disabled:opacity-60 fs-focus-ring"
            style={{
              backgroundColor: 'var(--brand)',
              color: 'var(--brand-text)',
            }}
          >
            <RefreshCw className="w-4 h-4" aria-hidden="true" />
            <span>{busy ? 'Extending...' : 'Yes, Extend 15 Mins'}</span>
          </button>

          <button
            type="button"
            disabled={busy}
            onClick={onCancelRide}
            className="w-full py-3 px-4 rounded-2xl text-xs font-extrabold flex items-center justify-center gap-1.5 cursor-pointer border-0 transition-opacity disabled:opacity-60 fs-focus-ring"
            style={{
              backgroundColor: 'var(--danger-soft)',
              color: 'var(--danger)',
            }}
          >
            <XCircle className="w-4 h-4" aria-hidden="true" />
            <span>No, Cancel Ride</span>
          </button>
        </div>
      </div>
    </ModalDialog>
  );
}
