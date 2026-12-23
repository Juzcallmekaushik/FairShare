import { useId, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  ImagePlus,
  LogOut,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import { dataService } from '../lib/dataService';
import { analyzeAndCropPaymentQr } from '../lib/qrVerification';
import { BrandMark } from './BrandMark';
import type { StudentProfile } from '../types';

interface PaymentQrSetupViewProps {
  profile: StudentProfile;
  onCompleted: (updated: StudentProfile) => void;
  onSignOut: () => void;
}

export function PaymentQrSetupView({
  profile,
  onCompleted,
  onSignOut,
}: PaymentQrSetupViewProps) {
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [processing, setProcessing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const inputId = useId();
  const headingId = useId();

  const handleFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
    setProcessing(true);
    try {
      const analysis = await analyzeAndCropPaymentQr(file);
      if (!analysis.ok || !analysis.dataUrl) {
        setQrDataUrl('');
        setError(
          analysis.reason ||
            'Please upload a valid Malaysian DuitNow or Touch ’n Go payment QR screenshot.'
        );
        return;
      }
      setQrDataUrl(analysis.dataUrl);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not verify QR image.');
    } finally {
      setProcessing(false);
      e.target.value = '';
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!qrDataUrl) {
      setError('Please upload a picture of your DuitNow or Touch ’n Go QR code to continue.');
      fileInputRef.current?.focus();
      return;
    }

    setError(null);
    setSaving(true);
    try {
      const updated = await dataService.updateProfile(profile.id, {
        paymentHandle: qrDataUrl,
      });
      onCompleted(updated);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Failed to save your Payment QR. Please try again.'
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="min-h-[100dvh] flex flex-col relative overflow-x-clip"
      style={{ backgroundColor: 'var(--bg-surface)' }}
    >
      {/* Matching Emerald Brand Header */}
      <div
        className="relative px-6 pt-5 pb-12 text-white overflow-hidden"
        style={{
          background: 'linear-gradient(155deg, #059669 0%, #047857 58%, #064e3b 100%)',
        }}
      >
        <div
          className="absolute -top-16 -right-12 w-56 h-56 rounded-full blur-3xl opacity-35 pointer-events-none"
          style={{ background: 'radial-gradient(circle, #34d399, transparent 70%)' }}
          aria-hidden="true"
        />
        <div
          className="absolute inset-0 opacity-20 pointer-events-none"
          style={{
            backgroundImage: 'radial-gradient(rgba(255,255,255,0.65) 1px, transparent 1px)',
            backgroundSize: '20px 20px',
          }}
          aria-hidden="true"
        />

        <div className="relative z-10 flex flex-col gap-6">
          <header className="flex items-center justify-between gap-3">
            <BrandMark size="sm" variant="inverse" subtitle={profile.tpNumber} />

            <button
              type="button"
              onClick={onSignOut}
              className="inline-flex items-center gap-1.5 text-xs font-semibold bg-white/14 text-white border-0 px-3 py-1.5 rounded-full cursor-pointer fs-focus-ring hover:bg-white/20"
            >
              <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Sign out</span>
            </button>
          </header>

          <div className="flex flex-col gap-1.5 pb-1">
            <h1
              id={headingId}
              className="text-[1.6rem] font-bold tracking-[-0.02em] leading-tight m-0 text-white"
            >
              Upload your Payment QR
            </h1>
            <p className="text-[13.5px] leading-relaxed m-0 text-emerald-50/85">
              Add your DuitNow or Touch ’n Go QR screenshot so co-riders can scan and pay you
              instantly when you book a Grab.
            </p>
          </div>
        </div>
      </div>

      {/* Curved White Sheet */}
      <main
        className="relative z-10 -mt-6 flex-1 rounded-t-[2rem] px-6 pt-6 pb-7 flex flex-col justify-between gap-6"
        style={{
          backgroundColor: 'var(--bg-surface)',
          boxShadow: '0 -10px 30px -10px rgba(6, 78, 59, 0.16)',
        }}
      >
        <form
          onSubmit={handleSubmit}
          aria-labelledby={headingId}
          className="flex flex-col gap-4"
        >
          {error && (
            <div
              role="alert"
              className="rounded-2xl p-3.5 text-xs font-semibold flex items-start gap-2.5"
              style={{ backgroundColor: 'var(--danger-soft)', color: 'var(--danger)' }}
            >
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
              <span>{error}</span>
            </div>
          )}

          <input
            ref={fileInputRef}
            id={inputId}
            type="file"
            accept="image/*"
            onChange={handleFileChange}
            className="visually-hidden"
          />

          {qrDataUrl ? (
            <div className="flex flex-col items-center gap-3.5">
              <div
                className="w-full rounded-2xl p-4 border flex flex-col items-center gap-2.5"
                style={{
                  backgroundColor: 'var(--bg-elevated)',
                  borderColor: 'var(--border-subtle)',
                }}
              >
                <div
                  className="p-2.5 rounded-2xl bg-white shadow-sm border"
                  style={{ borderColor: 'var(--border-subtle)' }}
                >
                  <img
                    src={qrDataUrl}
                    alt="Preview of your uploaded DuitNow or Touch 'n Go payment QR"
                    className="w-56 h-56 object-contain rounded-xl block"
                  />
                </div>
                <span
                  className="inline-flex items-center gap-1.5 text-xs font-semibold"
                  style={{ color: 'var(--brand)' }}
                >
                  <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                  QR ready to scan
                </span>
              </div>

              <label
                htmlFor={inputId}
                className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl text-xs font-semibold border cursor-pointer fs-focus-ring"
                style={{
                  backgroundColor: 'var(--bg-elevated)',
                  borderColor: 'var(--border-subtle)',
                  color: 'var(--text-primary)',
                }}
              >
                <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                Choose a different image
              </label>
            </div>
          ) : (
            <label
              htmlFor={inputId}
              className="rounded-2xl border-2 border-dashed p-8 flex flex-col items-center justify-center text-center gap-3 cursor-pointer transition-colors"
              style={{
                backgroundColor: 'var(--bg-elevated)',
                borderColor: 'var(--border-strong)',
              }}
            >
              <div
                className="w-12 h-12 rounded-2xl flex items-center justify-center"
                style={{
                  backgroundColor: 'var(--brand-soft)',
                  color: 'var(--brand)',
                }}
              >
                <ImagePlus className="w-6 h-6" aria-hidden="true" />
              </div>
              <div className="flex flex-col gap-1">
                <span className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
                  {processing ? 'Processing QR image...' : 'Tap to upload DuitNow / TnG QR'}
                </span>
                <span className="text-xs leading-normal" style={{ color: 'var(--text-muted)' }}>
                  PNG, JPG, or screenshot from MAE, TnG eWallet, CIMB, or any Malaysian bank
                </span>
              </div>
            </label>
          )}

          <button
            type="submit"
            disabled={saving || processing}
            className="w-full min-h-[52px] py-3.5 px-5 rounded-2xl text-[15px] font-semibold flex items-center justify-center gap-2 transition-transform active:scale-[0.98] cursor-pointer fs-focus-ring mt-1"
            style={{
              background: 'linear-gradient(135deg, #059669 0%, #047857 100%)',
              color: '#ffffff',
              boxShadow: '0 10px 24px -6px rgba(5, 150, 105, 0.42)',
              opacity: saving || processing ? 0.72 : 1,
            }}
          >
            <span>{saving ? 'Saving QR...' : 'Save Payment QR & Continue'}</span>
            {!saving && <ArrowRight className="w-4 h-4" aria-hidden="true" />}
          </button>
        </form>

        <footer
          className="w-full rounded-2xl px-3.5 py-2.5 flex items-center justify-center gap-2 text-xs font-medium"
          style={{
            backgroundColor: 'var(--bg-elevated)',
            color: 'var(--text-secondary)',
          }}
        >
          <ShieldCheck className="w-4 h-4 shrink-0" style={{ color: 'var(--brand)' }} aria-hidden="true" />
          <span>Only visible to verified APU riders inside your active lobby</span>
        </footer>
      </main>
    </div>
  );
}
