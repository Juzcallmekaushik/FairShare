import { useId, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Database,
  ImagePlus,
  LogOut,
  Moon,
  QrCode,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Sun,
  Monitor,
  Wallet,
} from 'lucide-react';
import { dataService } from '../lib/dataService';
import { compressQrImage, formatRm, getInitials, isPaymentQrImage } from '../lib/utils';
import type { Gender, StudentProfile, ThemePreference } from '../types';

interface ProfileViewProps {
  profile: StudentProfile;
  theme: ThemePreference;
  onChangeTheme: (theme: ThemePreference) => void;
  onProfileUpdated: (next: StudentProfile) => void;
  onSignOut: () => void;
  onResetDemo: () => void;
}

export function ProfileView({
  profile,
  theme,
  onChangeTheme,
  onProfileUpdated,
  onSignOut,
  onResetDemo,
}: ProfileViewProps) {
  const [fullName, setFullName] = useState(profile.fullName);
  const [paymentHandle, setPaymentHandle] = useState(profile.paymentHandle);
  const [gender, setGender] = useState<Gender>(profile.gender);
  const [saving, setSaving] = useState(false);
  const [uploadingQr, setUploadingQr] = useState(false);
  const [qrError, setQrError] = useState<string | null>(null);
  const [savedNotice, setSavedNotice] = useState(false);
  const qrInputId = useId();

  const isLive = dataService.isLiveMode();

  const handleQrUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setQrError(null);
    setUploadingQr(true);
    try {
      const compressed = await compressQrImage(file);
      setPaymentHandle(compressed);
      const updated = await dataService.updateProfile(profile.id, {
        paymentHandle: compressed,
      });
      onProfileUpdated(updated);
      setSavedNotice(true);
      setTimeout(() => setSavedNotice(false), 2000);
    } catch (err) {
      setQrError(err instanceof Error ? err.message : 'Could not update QR image.');
    } finally {
      setUploadingQr(false);
      e.target.value = '';
    }
  };

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const updated = await dataService.updateProfile(profile.id, {
        fullName: fullName.trim() || profile.fullName,
        paymentHandle: paymentHandle.trim(),
        gender,
      });
      onProfileUpdated(updated);
      setSavedNotice(true);
      setTimeout(() => setSavedNotice(false), 2000);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="px-4 pt-3 pb-28 space-y-4">
      {/* Verified APU Student Pass Card */}
      <section
        className="rounded-3xl p-5 text-white relative overflow-hidden"
        style={{
          background: 'linear-gradient(135deg, #059669 0%, #047857 55%, #064e3b 100%)',
        }}
      >
        <div className="flex items-center justify-between mb-4">
          <div className="flex items-center gap-2">
            <span className="w-7 h-7 rounded-lg bg-white p-1 flex items-center justify-center shadow-sm shrink-0">
              <img
                src="/logo.png?v=3"
                alt=""
                width={20}
                height={20}
                className="w-full h-full object-contain"
                aria-hidden="true"
              />
            </span>
            <span className="inline-flex items-center gap-1.5 text-[11px] font-extrabold uppercase tracking-wider px-2.5 py-1 rounded-full bg-white/15">
              <ShieldCheck className="w-3.5 h-3.5" />
              Verified APU Student
            </span>
          </div>
          <span className="font-mono-num text-xs font-extrabold tracking-wider bg-black/20 px-2.5 py-1 rounded-lg">
            {profile.tpNumber}
          </span>
        </div>

        <div className="flex items-center gap-3.5">
          <div className="w-14 h-14 rounded-2xl bg-white/20 flex items-center justify-center text-lg font-black">
            {getInitials(profile.fullName)}
          </div>
          <div className="min-w-0">
            <h1 className="text-lg font-extrabold m-0 truncate">{profile.fullName}</h1>
            <p className="text-xs opacity-85 m-0 truncate">{profile.email}</p>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2.5 mt-5">
          <div className="rounded-2xl p-3 bg-white/12">
            <div className="text-[11px] opacity-80 font-semibold">Saved This Month</div>
            <div className="text-xl font-black font-mono-num mt-0.5">
              {formatRm(profile.totalSavedRm)}
            </div>
          </div>
          <div className="rounded-2xl p-3 bg-white/12">
            <div className="text-[11px] opacity-80 font-semibold">Shared Rides</div>
            <div className="text-xl font-black font-mono-num mt-0.5">
              {profile.ridesCompleted} trips
            </div>
          </div>
        </div>
      </section>

      {/* Edit Profile & DuitNow Settings */}
      <form
        onSubmit={handleSave}
        className="rounded-3xl p-4 border space-y-3.5"
        style={{
          backgroundColor: 'var(--bg-surface)',
          borderColor: 'var(--border-subtle)',
        }}
      >
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-extrabold m-0 flex items-center gap-1.5">
            <Wallet className="w-4 h-4" style={{ color: 'var(--brand)' }} />
            Rider & Payment Details
          </h2>
          {savedNotice && (
            <span
              className="text-xs font-bold flex items-center gap-1"
              style={{ color: 'var(--brand)' }}
            >
              <CheckCircle2 className="w-3.5 h-3.5" />
              Saved
            </span>
          )}
        </div>

        <div>
          <label htmlFor="prof-name" className="block text-xs font-bold mb-1">
            Display Name
          </label>
          <input
            id="prof-name"
            type="text"
            required
            minLength={2}
            value={fullName}
            onChange={(e) => setFullName(e.target.value)}
            className="fs-input"
          />
        </div>

        <div className="flex flex-col gap-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold flex items-center gap-1.5">
              <QrCode className="w-3.5 h-3.5" style={{ color: 'var(--brand)' }} aria-hidden="true" />
              DuitNow / Touch 'n Go Payment QR
            </span>
          </div>
          <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
            Shown to co-riders inside your Grab lobby for instant scan-to-pay
          </span>

          {qrError && (
            <div
              role="alert"
              className="rounded-xl p-2.5 text-xs font-semibold flex items-start gap-2"
              style={{ backgroundColor: 'var(--danger-soft)', color: 'var(--danger)' }}
            >
              <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" aria-hidden="true" />
              <span>{qrError}</span>
            </div>
          )}

          <input
            id={qrInputId}
            type="file"
            accept="image/*"
            onChange={handleQrUpload}
            className="visually-hidden"
          />

          {isPaymentQrImage(paymentHandle) ? (
            <div
              className="rounded-2xl p-3 border flex items-center justify-between gap-3"
              style={{
                backgroundColor: 'var(--bg-elevated)',
                borderColor: 'var(--border-subtle)',
              }}
            >
              <div className="flex items-center gap-3 min-w-0">
                <div
                  className="w-16 h-16 p-1 rounded-xl bg-white border shrink-0"
                  style={{ borderColor: 'var(--border-subtle)' }}
                >
                  <img
                    src={paymentHandle}
                    alt="Your saved DuitNow / Touch 'n Go payment QR"
                    className="w-full h-full object-contain rounded-lg block"
                  />
                </div>
                <div className="min-w-0">
                  <div className="text-xs font-bold">Payment QR uploaded</div>
                  <div className="text-[11px] mt-0.5" style={{ color: 'var(--text-muted)' }}>
                    Ready for lobby fare splits
                  </div>
                </div>
              </div>

              <label
                htmlFor={qrInputId}
                className="px-3 py-2 rounded-xl text-xs font-bold border inline-flex items-center gap-1.5 cursor-pointer shrink-0 fs-focus-ring"
                style={{
                  backgroundColor: 'var(--bg-surface)',
                  borderColor: 'var(--border-subtle)',
                  color: 'var(--text-primary)',
                }}
              >
                <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                {uploadingQr ? 'Saving...' : 'Replace'}
              </label>
            </div>
          ) : (
            <label
              htmlFor={qrInputId}
              className="rounded-2xl border-2 border-dashed p-4 flex items-center justify-center gap-2 text-xs font-bold cursor-pointer"
              style={{
                backgroundColor: 'var(--bg-elevated)',
                borderColor: 'var(--border-strong)',
                color: 'var(--text-primary)',
              }}
            >
              <ImagePlus className="w-4 h-4" style={{ color: 'var(--brand)' }} aria-hidden="true" />
              <span>{uploadingQr ? 'Uploading QR...' : 'Upload DuitNow / TnG QR Image'}</span>
            </label>
          )}
        </div>

        <div>
          <label htmlFor="prof-gender" className="block text-xs font-bold mb-1">
            Gender (Safety Filter)
          </label>
          <select
            id="prof-gender"
            value={gender === 'female' || gender === 'male' ? gender : 'male'}
            onChange={(e) => setGender(e.target.value as Gender)}
            className="fs-input fs-select"
          >
            <option value="female">Female (Unlocks Ladies-Only rides)</option>
            <option value="male">Male</option>
          </select>
        </div>

        <button
          type="submit"
          disabled={saving}
          className="w-full py-3 rounded-2xl text-xs font-extrabold cursor-pointer"
          style={{
            backgroundColor: 'var(--brand)',
            color: 'var(--brand-text)',
            opacity: saving ? 0.7 : 1,
          }}
        >
          {saving ? 'Saving...' : 'Save Rider Profile'}
        </button>
      </form>

      {/* Appearance Theme Switcher */}
      <section
        className="rounded-3xl p-4 border space-y-3"
        style={{
          backgroundColor: 'var(--bg-surface)',
          borderColor: 'var(--border-subtle)',
        }}
      >
        <h2 className="text-sm font-extrabold m-0">Appearance</h2>
        <div
          className="grid grid-cols-3 p-1 rounded-2xl"
          style={{ backgroundColor: 'var(--bg-elevated)' }}
        >
          {(
            [
              { id: 'system', label: 'System', Icon: Monitor },
              { id: 'light', label: 'Light', Icon: Sun },
              { id: 'dark', label: 'Dark', Icon: Moon },
            ] as const
          ).map(({ id, label, Icon }) => (
            <button
              key={id}
              type="button"
              onClick={() => onChangeTheme(id)}
              className="py-2 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
              style={
                theme === id
                  ? { backgroundColor: 'var(--bg-surface)', color: 'var(--text-primary)' }
                  : { color: 'var(--text-secondary)' }
              }
            >
              <Icon className="w-3.5 h-3.5" />
              {label}
            </button>
          ))}
        </div>
      </section>

      {/* Backend Mode Status */}
      <section
        className="rounded-3xl p-4 border space-y-2.5"
        style={{
          backgroundColor: 'var(--bg-surface)',
          borderColor: 'var(--border-subtle)',
        }}
      >
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Database className="w-4 h-4" style={{ color: 'var(--brand)' }} />
            <span className="text-sm font-extrabold">Backend Connection</span>
          </div>
          <span
            className="text-[11px] font-bold px-2.5 py-0.5 rounded-full"
            style={{
              backgroundColor: isLive ? 'var(--brand-soft)' : 'var(--amber-soft)',
              color: isLive ? 'var(--brand)' : 'var(--amber)',
            }}
          >
            {isLive ? 'Supabase Realtime' : 'Interactive Demo'}
          </span>
        </div>
        <p className="text-xs m-0 leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
          {isLive
            ? 'Connected to Supabase Postgres & Realtime channels for live campus matching.'
            : 'Running locally with simulated APU students. Add VITE_SUPABASE_URL & VITE_SUPABASE_ANON_KEY to .env and run supabase/schema.sql to go live.'}
        </p>

        {!isLive && (
          <button
            type="button"
            onClick={onResetDemo}
            className="w-full py-2.5 rounded-2xl text-xs font-bold border flex items-center justify-center gap-1.5 cursor-pointer"
            style={{
              backgroundColor: 'var(--bg-elevated)',
              borderColor: 'var(--border-subtle)',
              color: 'var(--text-primary)',
            }}
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Reset Demo Lobbies
          </button>
        )}
      </section>

      {/* Sign Out */}
      <button
        type="button"
        onClick={onSignOut}
        className="w-full py-3.5 rounded-2xl text-xs font-extrabold flex items-center justify-center gap-1.5 cursor-pointer"
        style={{
          backgroundColor: 'var(--danger-soft)',
          color: 'var(--danger)',
        }}
      >
        <LogOut className="w-4 h-4" />
        Sign Out
      </button>
    </div>
  );
}
