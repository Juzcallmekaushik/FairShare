import { useId, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  AlertCircle,
  Bell,
  CheckCircle2,
  ImagePlus,
  Loader2,
  Lock,
  LogOut,
  MapPin,
  Moon,
  Phone,
  QrCode,
  RefreshCw,
  ShieldCheck,
  Sun,
  Monitor,
  UserCheck,
  Wallet,
} from 'lucide-react';
import { dataService } from '../lib/dataService';
import {
  analyzeAndCropPaymentQr,
  type QrAnalysisResult,
} from '../lib/qrVerification';
import type { BrowserNotificationPermission } from '../lib/stopProximityAlerts';
import {
  formatMalaysiaPhone,
  formatRm,
  getRiderReliability,
  isPaymentQrImage,
  isProfilePhotoImage,
  isValidMalaysiaPhone,
} from '../lib/utils';
import { RiderAvatar } from './RiderAvatar';
import type { StudentProfile, ThemePreference } from '../types';

interface ProfileViewProps {
  profile: StudentProfile;
  theme: ThemePreference;
  onChangeTheme: (theme: ThemePreference) => void;
  onProfileUpdated: (next: StudentProfile) => void;
  onSignOut: () => void;
  onResetDemo?: () => void;
  stopAlertsEnabled?: boolean;
  notificationPermission?: BrowserNotificationPermission;
  locationAlertStatus?: 'idle' | 'watching' | 'denied' | 'unsupported';
  onToggleStopAlerts?: (nextEnabled: boolean) => void;
  onTestStopAlert?: () => void;
}

export function ProfileView({
  profile,
  theme,
  onChangeTheme,
  onProfileUpdated,
  onSignOut,
  stopAlertsEnabled = false,
  notificationPermission = 'default',
  locationAlertStatus = 'idle',
  onToggleStopAlerts,
  onTestStopAlert,
}: ProfileViewProps) {
  const [fullName, setFullName] = useState(profile.fullName);
  const [phoneNumber, setPhoneNumber] = useState(profile.phoneNumber);
  const [paymentHandle, setPaymentHandle] = useState(profile.paymentHandle);
  const [saving, setSaving] = useState(false);
  const [uploadingQr, setUploadingQr] = useState(false);
  const [qrAnalysis, setQrAnalysis] = useState<QrAnalysisResult | null>(null);
  const [mediaError, setMediaError] = useState<string | null>(null);
  const [savedNotice, setSavedNotice] = useState(false);
  const qrInputId = useId();
  const hasSelfieBadge = isProfilePhotoImage(profile.avatarUrl);
  const reliability = getRiderReliability(profile);

  const handleQrUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setMediaError(null);
    setUploadingQr(true);
    try {
      const analysis = await analyzeAndCropPaymentQr(file);
      setQrAnalysis(analysis);
      if (!analysis.ok || !analysis.dataUrl) {
        setMediaError(
          analysis.reason ||
            'Please upload a valid Malaysian DuitNow or Touch ’n Go payment QR screenshot.'
        );
        return;
      }
      setPaymentHandle(analysis.dataUrl);
      const updated = await dataService.updateProfile(profile.id, {
        paymentHandle: analysis.dataUrl,
      });
      onProfileUpdated(updated);
      setSavedNotice(true);
      setTimeout(() => setSavedNotice(false), 2000);
    } catch (err) {
      setMediaError(err instanceof Error ? err.message : 'Could not update QR image.');
    } finally {
      setUploadingQr(false);
      e.target.value = '';
    }
  };

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    setMediaError(null);
    if (phoneNumber.trim() && !isValidMalaysiaPhone(phoneNumber)) {
      setMediaError('Enter a valid Malaysian mobile number (e.g. 012-345 6789).');
      return;
    }
    setSaving(true);
    try {
      const updated = await dataService.updateProfile(profile.id, {
        fullName: fullName.trim() || profile.fullName,
        phoneNumber: phoneNumber.trim() ? formatMalaysiaPhone(phoneNumber) : '',
        paymentHandle: paymentHandle.trim(),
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
          <RiderAvatar
            fullName={profile.fullName}
            size="lg"
            variant="inverse"
            className="ring-2 ring-white/30"
          />
          <div className="min-w-0">
            <h1 className="text-lg font-extrabold m-0 truncate">{profile.fullName}</h1>
            <p className="text-xs opacity-85 m-0 truncate">{profile.email}</p>
            <div className="flex items-center gap-1.5 flex-wrap mt-1.5">
              {hasSelfieBadge && (
                <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full bg-white/18 text-white">
                  <UserCheck className="w-3 h-3" aria-hidden="true" />
                  Selfie Verified
                </span>
              )}
              <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full bg-black/20 text-emerald-100">
                {reliability.label}
              </span>
            </div>
          </div>
        </div>

        <div className="grid grid-cols-3 gap-2 mt-5">
          <div className="rounded-2xl p-2.5 bg-white/12">
            <div className="text-[10.5px] opacity-80 font-semibold">Saved</div>
            <div className="text-lg font-black font-mono-num mt-0.5">
              {formatRm(profile.totalSavedRm)}
            </div>
          </div>
          <div className="rounded-2xl p-2.5 bg-white/12">
            <div className="text-[10.5px] opacity-80 font-semibold">Trips</div>
            <div className="text-lg font-black font-mono-num mt-0.5">
              {profile.ridesCompleted}
            </div>
          </div>
          <div className="rounded-2xl p-2.5 bg-white/12">
            <div className="text-[10.5px] opacity-80 font-semibold">Late / Unpaid</div>
            <div className="text-lg font-black font-mono-num mt-0.5">
              {profile.lateCancels ?? 0} / {profile.unpaidFlags ?? 0}
            </div>
          </div>
        </div>
      </section>

      {/* Bus Stop Arrival Alerts Card */}
      {onToggleStopAlerts && (
        <section
          className="rounded-3xl p-4 border space-y-3"
          style={{
            backgroundColor: 'var(--bg-surface)',
            borderColor: 'var(--border-subtle)',
          }}
        >
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <Bell className="w-4 h-4 shrink-0" style={{ color: 'var(--brand)' }} aria-hidden="true" />
                <h2 className="text-sm font-extrabold m-0">Bus Stop Arrival Alerts</h2>
              </div>
              <p className="text-[11px] m-0 mt-1 leading-relaxed" style={{ color: 'var(--text-muted)' }}>
                Automatically nudges you within 200m of any APU bus stop so you never forget FairShare when the queue is long.
              </p>
            </div>

            <button
              type="button"
              role="switch"
              aria-checked={stopAlertsEnabled}
              onClick={() => onToggleStopAlerts(!stopAlertsEnabled)}
              className="px-3 py-1.5 rounded-full text-xs font-extrabold border-0 cursor-pointer shrink-0 fs-focus-ring transition-colors"
              style={
                stopAlertsEnabled
                  ? { backgroundColor: 'var(--brand)', color: 'var(--brand-text)' }
                  : { backgroundColor: 'var(--bg-elevated)', color: 'var(--text-secondary)' }
              }
            >
              {stopAlertsEnabled ? 'On' : 'Off'}
            </button>
          </div>

          <div className="flex items-center gap-1.5 flex-wrap text-[10.5px] font-bold">
            <span
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full"
              style={
                notificationPermission === 'granted'
                  ? { backgroundColor: 'var(--brand-soft)', color: 'var(--brand)' }
                  : notificationPermission === 'denied'
                    ? { backgroundColor: 'var(--danger-soft)', color: 'var(--danger)' }
                    : { backgroundColor: 'var(--bg-elevated)', color: 'var(--text-muted)' }
              }
            >
              <Bell className="w-3 h-3" aria-hidden="true" />
              {notificationPermission === 'granted'
                ? 'Notifications Allowed'
                : notificationPermission === 'denied'
                  ? 'Notifications Blocked'
                  : notificationPermission === 'unsupported'
                    ? 'In-App Alerts Only'
                    : 'Notifications Not Set'}
            </span>
            <span
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full"
              style={
                locationAlertStatus === 'watching'
                  ? { backgroundColor: 'var(--brand-soft)', color: 'var(--brand)' }
                  : locationAlertStatus === 'denied'
                    ? { backgroundColor: 'var(--danger-soft)', color: 'var(--danger)' }
                    : { backgroundColor: 'var(--bg-elevated)', color: 'var(--text-muted)' }
              }
            >
              <MapPin className="w-3 h-3" aria-hidden="true" />
              {locationAlertStatus === 'watching'
                ? 'GPS Active · 200m'
                : locationAlertStatus === 'denied'
                  ? 'Location Blocked'
                  : 'GPS Paused'}
            </span>
          </div>

          <div
            className="rounded-2xl p-3 text-[11px] leading-relaxed space-y-1"
            style={{
              backgroundColor: 'var(--bg-elevated)',
              color: 'var(--text-secondary)',
            }}
          >
            <div>
              <strong style={{ color: 'var(--text-primary)' }}>When a lobby is open:</strong>{' '}
              “Queue too long? Don’t worry, there is a lobby open waiting for people. Join Now!”
            </div>
            <div>
              <strong style={{ color: 'var(--text-primary)' }}>When no lobby exists yet:</strong>{' '}
              “Queue too long? Be the first to start a lobby!”
            </div>
          </div>

          {onTestStopAlert && (
            <button
              type="button"
              onClick={onTestStopAlert}
              className="w-full py-2.5 px-3.5 rounded-2xl text-xs font-extrabold border flex items-center justify-center gap-1.5 cursor-pointer fs-focus-ring"
              style={{
                backgroundColor: 'var(--brand-soft)',
                borderColor: 'color-mix(in srgb, var(--brand) 30%, transparent)',
                color: 'var(--brand)',
              }}
            >
              <Bell className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Test Bus-Stop Notification Now</span>
            </button>
          )}
        </section>
      )}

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

        {mediaError && (
          <div
            role="alert"
            className="rounded-xl p-2.5 text-xs font-semibold flex items-start gap-2"
            style={{ backgroundColor: 'var(--danger-soft)', color: 'var(--danger)' }}
          >
            <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" aria-hidden="true" />
            <span>{mediaError}</span>
          </div>
        )}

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

        <div>
          <label htmlFor="prof-phone" className="text-xs font-bold mb-1 flex items-center gap-1.5">
            Mobile Number
            <span
              className="text-[10px] font-bold px-2 py-0.5 rounded-full"
              style={{ backgroundColor: 'var(--brand-soft)', color: 'var(--brand)' }}
            >
              Private
            </span>
          </label>
          <span
            id="prof-phone-hint"
            className="block text-[11px] mb-1.5"
            style={{ color: 'var(--text-muted)' }}
          >
            Kept private for account verification only — never shown to other riders.
          </span>
          <div className="fs-input-wrap relative">
            <Phone
              className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
              style={{ color: 'var(--text-muted)' }}
              aria-hidden="true"
            />
            <input
              id="prof-phone"
              type="tel"
              inputMode="tel"
              placeholder="012-345 6789"
              value={phoneNumber}
              onChange={(e) => setPhoneNumber(e.target.value)}
              aria-describedby="prof-phone-hint"
              className="fs-input fs-input-with-icon font-mono-num"
            />
          </div>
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

          {isPaymentQrImage(paymentHandle) ? (
            <div
              className="rounded-2xl p-3 border flex items-center justify-between gap-3"
              style={{
                backgroundColor: 'var(--bg-elevated)',
                borderColor:
                  qrAnalysis && !qrAnalysis.ok
                    ? 'color-mix(in srgb, var(--danger) 45%, var(--border-subtle))'
                    : 'var(--border-subtle)',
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
                  <div className="text-xs font-bold flex items-center gap-1">
                    {uploadingQr ? (
                      <>
                        <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" aria-hidden="true" />
                        <span>Verifying QR...</span>
                      </>
                    ) : (
                      'DuitNow QR verified'
                    )}
                  </div>
                  <div className="text-[11px] mt-0.5 truncate" style={{ color: 'var(--text-muted)' }}>
                    {uploadingQr
                      ? 'Verifying DuitNow QR...'
                      : qrAnalysis?.ok && qrAnalysis.recipientName
                        ? qrAnalysis.recipientName
                        : 'Ready for lobby fare splits'}
                  </div>
                </div>
              </div>

              <label
                htmlFor={qrInputId}
                className="fs-file-trigger px-3 py-2 rounded-xl text-xs font-bold border inline-flex items-center gap-1.5 cursor-pointer shrink-0"
                style={{
                  backgroundColor: 'var(--bg-surface)',
                  borderColor: 'var(--border-subtle)',
                  color: 'var(--text-primary)',
                }}
              >
                <input
                  id={qrInputId}
                  type="file"
                  accept="image/*"
                  onChange={handleQrUpload}
                  disabled={uploadingQr}
                  className="visually-hidden"
                />
                <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                {uploadingQr ? 'Checking...' : 'Replace'}
              </label>
            </div>
          ) : (
            <label
              htmlFor={qrInputId}
              className="fs-file-trigger rounded-2xl border-2 border-dashed p-4 flex items-center justify-center gap-2 text-xs font-bold cursor-pointer"
              style={{
                backgroundColor: 'var(--bg-elevated)',
                borderColor: 'var(--border-strong)',
                color: 'var(--text-primary)',
              }}
            >
              <input
                id={qrInputId}
                type="file"
                accept="image/*"
                onChange={handleQrUpload}
                disabled={uploadingQr}
                className="visually-hidden"
              />
              <ImagePlus className="w-4 h-4" style={{ color: 'var(--brand)' }} aria-hidden="true" />
              <span>{uploadingQr ? 'Verifying QR...' : 'Upload DuitNow / TnG QR Image'}</span>
            </label>
          )}
        </div>

        <div
          className="rounded-2xl p-3 border flex items-center justify-between gap-3"
          style={{
            backgroundColor: 'var(--bg-elevated)',
            borderColor: 'var(--border-subtle)',
          }}
        >
          <div className="min-w-0">
            <div className="text-xs font-bold flex items-center gap-1.5">
              <Lock className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--text-muted)' }} aria-hidden="true" />
              <span>Gender (Safety Filter)</span>
            </div>
            <div className="text-[11px] mt-0.5" style={{ color: 'var(--text-muted)' }}>
              {profile.gender === 'female'
                ? 'Female · Eligible for Ladies-Only rides (set at sign-up)'
                : profile.gender === 'male'
                  ? 'Male · Set at sign-up'
                  : 'Set during account sign-up'}
            </div>
          </div>
          <span
            className="text-[11px] font-bold px-2.5 py-1 rounded-full shrink-0"
            style={{
              backgroundColor:
                profile.gender === 'female' ? 'var(--rose-soft)' : 'var(--bg-surface)',
              color: profile.gender === 'female' ? 'var(--rose)' : 'var(--text-secondary)',
            }}
          >
            {profile.gender === 'female'
              ? 'Female'
              : profile.gender === 'male'
                ? 'Male'
                : 'Locked'}
          </span>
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
