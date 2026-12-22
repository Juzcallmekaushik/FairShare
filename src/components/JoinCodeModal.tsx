import { useRef, useState, type FormEvent } from 'react';
import { KeyRound } from 'lucide-react';
import { ModalDialog } from './ModalDialog';
import { useFormAriaSync } from '../hooks/useFormAriaSync';

interface JoinCodeModalProps {
  open: boolean;
  onClose: () => void;
  onJoinByCode: (code: string) => Promise<void>;
}

export function JoinCodeModal({
  open,
  onClose,
  onJoinByCode,
}: JoinCodeModalProps) {
  const [code, setCode] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const formRef = useRef<HTMLFormElement>(null);
  useFormAriaSync(formRef);

  const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setError(null);
    if (!e.currentTarget.checkValidity()) {
      e.currentTarget.reportValidity();
      return;
    }

    setLoading(true);
    try {
      await onJoinByCode(code.trim().toUpperCase());
      setCode('');
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Lobby code not found.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <ModalDialog
      open={open}
      onClose={onClose}
      title="Join Ride by Code"
      subtitle="Enter the 6-character code from a friend's screen"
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

        <div>
          <label htmlFor="join-code-input" className="block text-xs font-bold mb-1">
            Lobby Code
          </label>
          <span
            id="join-code-hint"
            className="block text-[11px] mb-1.5"
            style={{ color: 'var(--text-muted)' }}
          >
            Example: BJ482K (6 letters/numbers)
          </span>
          <input
            id="join-code-input"
            type="text"
            required
            pattern="^[A-Za-z0-9]{6}$"
            maxLength={6}
            placeholder="BJ482K"
            value={code}
            onChange={(e) => setCode(e.target.value.toUpperCase())}
            aria-describedby="join-code-hint"
            data-error="join-code-error"
            className="fs-input font-mono-num text-center text-lg font-extrabold tracking-[0.25em] uppercase"
          />
          <div id="join-code-error" className="fs-error-msg">
            <span role="img" aria-label="Error">
              !
            </span>
            Enter a valid 6-character ride code.
          </div>
        </div>

        <button
          type="submit"
          disabled={loading}
          className="w-full py-3.5 rounded-2xl text-sm font-extrabold flex items-center justify-center gap-2 cursor-pointer"
          style={{
            backgroundColor: 'var(--brand)',
            color: 'var(--brand-text)',
            opacity: loading ? 0.7 : 1,
          }}
        >
          <KeyRound className="w-4 h-4" />
          {loading ? 'Finding Ride...' : 'Join Ride Lobby'}
        </button>
      </form>
    </ModalDialog>
  );
}
