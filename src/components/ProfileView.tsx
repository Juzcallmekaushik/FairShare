import { useId, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Award,
  BadgeCheck,
  Bell,
  CheckCircle2,
  ExternalLink,
  ImagePlus,
  Leaf,
  Loader2,
  Lock,
  LogOut,
  MapPin,
  MessageCircle,
  Moon,
  Phone,
  QrCode,
  RefreshCw,
  ShieldCheck,
  Sun,
  Monitor,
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
  getCompletedTripSettlement,
  getRiderReliability,
  isPaymentQrImage,
  isPhotoVerified,
  isValidMalaysiaPhone,
} from '../lib/utils';
import { RiderAvatar } from './RiderAvatar';
import type { RideLobby, StudentProfile, ThemePreference } from '../types';

interface ProfileViewProps {
  profile: StudentProfile;
  lobbies?: RideLobby[];
  theme: ThemePreference;
  onChangeTheme: (theme: ThemePreference) => void;
  onProfileUpdated: (next: StudentProfile) => void;
  onSignOut: () => void;
  stopAlertsEnabled?: boolean;
  notificationPermission?: BrowserNotificationPermission;
  locationAlertStatus?: 'idle' | 'watching' | 'denied' | 'unsupported';
  onToggleStopAlerts?: (nextEnabled: boolean) => void;
}

export function ProfileView({
  profile,
  lobbies = [],
  theme,
  onChangeTheme,
  onProfileUpdated,
  onSignOut,
  stopAlertsEnabled = false,
  notificationPermission = 'default',
  locationAlertStatus = 'idle',
  onToggleStopAlerts,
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
  const selfiePopoverId = useId();
  const tierPopoverId = useId();
  const selfiePopoverRef = useRef<HTMLDivElement>(null);
  const tierPopoverRef = useRef<HTMLDivElement>(null);
  const hasSelfieBadge = isPhotoVerified(profile.photoVerified);
  const completedLobbies = lobbies.filter(
    (l) => l.status === 'completed' && l.participants.some((p) => p.userId === profile.id)
  );
  const completedSettlements = completedLobbies.map((lobby) =>
    getCompletedTripSettlement(lobby, profile.id)
  );
  const computedSavedRm = completedSettlements.reduce((sum, s) => sum + s.realizedSavedRm, 0);
  const settledTripsCount = completedSettlements.filter((s) => !s.userUnpaid).length;
  const mongoUnpaidCount = completedSettlements.filter((s) => s.userUnpaid).length;
  const effectiveUnpaidFlags = Math.max(profile.unpaidFlags ?? 0, mongoUnpaidCount);
  const displaySavedRm = computedSavedRm;
  const displayTrips = Math.max(profile.ridesCompleted ?? 0, settledTripsCount);
  const reliability = getRiderReliability({
    ...profile,
    ridesCompleted: displayTrips,
    unpaidFlags: effectiveUnpaidFlags,
  });

  const positionPopoverFallback = (
    triggerEl: HTMLButtonElement,
    popoverEl: HTMLDivElement | null
  ) => {
    if (!popoverEl) return;
    const supportsAnchorArea =
      typeof CSS !== 'undefined' &&
      CSS.supports?.('anchor-name', '--fs-a') &&
      CSS.supports?.('position-area', 'block-end span-all');
    if (supportsAnchorArea) return;

    const rect = triggerEl.getBoundingClientRect();
    const popWidth = Math.min(236, window.innerWidth - 32);
    const left = Math.max(
      16,
      Math.min(rect.left + rect.width / 2 - popWidth / 2, window.innerWidth - popWidth - 16)
    );
    popoverEl.style.top = `${Math.round(rect.bottom + 8)}px`;
    popoverEl.style.left = `${Math.round(left)}px`;
    popoverEl.style.right = 'auto';
    popoverEl.style.bottom = 'auto';
  };

  const TierIcon =
    reliability.tone === 'danger'
      ? AlertCircle
      : reliability.tone === 'amber'
        ? AlertTriangle
        : reliability.tone === 'brand'
          ? Award
          : Leaf;

  const tierIconColor =
    reliability.tone === 'danger'
      ? '#fda4af'
      : reliability.tone === 'amber'
        ? '#fcd34d'
        : reliability.tone === 'brand'
          ? '#fde68a'
          : '#86efac';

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
      <section className="fs-profile-pass rounded-3xl text-white relative overflow-hidden">
        {/* Subtle decorative pass watermark arc */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -right-10 -top-10 w-40 h-40 rounded-full"
          style={{
            background:
              'radial-gradient(circle, rgba(255,255,255,0.16) 0%, rgba(255,255,255,0) 70%)',
          }}
        />

        {/* Pass Header */}
        <div className="relative flex items-center justify-between gap-2 pb-3.5 mb-3.5 border-b border-white/12 flex-nowrap">
          <div className="flex items-center gap-2 min-w-0">
            <span className="fs-pass-logo rounded-xl bg-white p-1 flex items-center justify-center shadow-sm shrink-0">
              <img
                src="/logo.png?v=3"
                alt=""
                width={20}
                height={20}
                className="w-full h-full object-contain"
                aria-hidden="true"
              />
            </span>
            <span className="fs-pass-verified inline-flex items-center gap-1 font-extrabold uppercase tracking-[0.08em] text-emerald-50">
              <ShieldCheck className="w-3.5 h-3.5 shrink-0 text-emerald-200" aria-hidden="true" />
              APU Student Pass
            </span>
          </div>
          <span className="fs-pass-tp font-mono-num font-extrabold tracking-wider bg-black/25 border border-white/15 rounded-full shrink-0 text-white">
            {profile.tpNumber}
          </span>
        </div>

        {/* Student Identity */}
        <div className="relative flex items-center gap-3.5">
          <RiderAvatar
            fullName={profile.fullName}
            size="lg"
            variant="inverse"
            className="fs-pass-avatar ring-1 ring-white/30 shadow-inner"
          />
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2 min-w-0">
              <h1 className="fs-pass-name font-extrabold tracking-tight m-0 truncate leading-none">
                {profile.fullName}
              </h1>
              <div className="flex items-center gap-1 shrink-0 translate-y-[0.5px]">
                {hasSelfieBadge && (
                  <button
                    type="button"
                    popoverTarget={selfiePopoverId}
                    onClick={(e) =>
                      positionPopoverFallback(e.currentTarget, selfiePopoverRef.current)
                    }
                    aria-label="Selfie Verified badge info"
                    className="fs-pass-icon-badge border flex items-center justify-center cursor-pointer transition-transform duration-150 hover:scale-105 active:scale-90 fs-focus-ring"
                    style={{
                      backgroundColor: 'rgba(255, 255, 255, 0.14)',
                      borderColor: 'rgba(255, 255, 255, 0.22)',
                      color: '#ffffff',
                    }}
                  >
                    <BadgeCheck className="w-[10.5px] h-[10.5px]" strokeWidth={2.4} aria-hidden="true" />
                  </button>
                )}
                <button
                  type="button"
                  popoverTarget={tierPopoverId}
                  onClick={(e) =>
                    positionPopoverFallback(e.currentTarget, tierPopoverRef.current)
                  }
                  aria-label={`${reliability.label} badge info`}
                  className="fs-pass-icon-badge border flex items-center justify-center cursor-pointer transition-transform duration-150 hover:scale-105 active:scale-90 fs-focus-ring"
                  style={{
                    backgroundColor: 'rgba(255, 255, 255, 0.14)',
                    borderColor: 'rgba(255, 255, 255, 0.22)',
                    color: tierIconColor,
                  }}
                >
                  <TierIcon className="w-[10.5px] h-[10.5px]" strokeWidth={2.4} aria-hidden="true" />
                </button>
              </div>
            </div>
            <p className="fs-pass-email text-emerald-100/80 m-0 truncate mt-1 leading-tight">
              {profile.email}
            </p>
          </div>
        </div>

        {/* Floating Badge Popovers (kept outside flex row so gaps stay exact) */}
        {hasSelfieBadge && (
          <div
            ref={selfiePopoverRef}
            id={selfiePopoverId}
            popover="auto"
            className="fs-badge-popover"
          >
            <div className="flex items-start gap-2">
              <span
                className="w-5 h-5 rounded-[6px] border flex items-center justify-center shrink-0 mt-0.5"
                style={{
                  backgroundColor: 'rgba(16, 185, 129, 0.18)',
                  borderColor: 'rgba(110, 231, 183, 0.3)',
                  color: '#6ee7b7',
                }}
              >
                <BadgeCheck className="w-3 h-3" strokeWidth={2.3} aria-hidden="true" />
              </span>
              <div className="min-w-0">
                <div className="text-[11.5px] font-extrabold leading-tight text-white">
                  Selfie Verified
                </div>
                <p className="text-[10.5px] leading-snug text-emerald-100/80 m-0 mt-0.5">
                  One-time live face check passed to verify you’re a real APU student. Photo is never stored.
                </p>
              </div>
            </div>
          </div>
        )}
        <div
          ref={tierPopoverRef}
          id={tierPopoverId}
          popover="auto"
          className="fs-badge-popover"
        >
          <div className="flex items-start gap-2">
            <span
              className="w-5 h-5 rounded-[6px] border flex items-center justify-center shrink-0 mt-0.5"
              style={{
                backgroundColor: 'rgba(255, 255, 255, 0.08)',
                borderColor: 'rgba(255, 255, 255, 0.16)',
                color: tierIconColor,
              }}
            >
              <TierIcon className="w-3 h-3" strokeWidth={2.3} aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <div className="text-[11.5px] font-extrabold leading-tight text-white">
                {reliability.label}
              </div>
              <p className="text-[10.5px] leading-snug text-emerald-100/80 m-0 mt-0.5">
                {reliability.detail}
              </p>
            </div>
          </div>
        </div>

        {/* Unified Frosted Glass Metrics Bar */}
        <div className="fs-pass-stats relative rounded-2xl bg-black/20 border border-white/12 grid grid-cols-3 divide-x divide-white/12 overflow-hidden">
          <div className="fs-pass-stat text-center">
            <div className="fs-pass-stat-label uppercase tracking-wider text-emerald-100/70 font-bold">
              Saved
            </div>
            <div className="fs-pass-stat-value font-black font-mono-num mt-0.5 leading-tight text-white">
              {formatRm(displaySavedRm)}
            </div>
          </div>
          <div className="fs-pass-stat text-center">
            <div className="fs-pass-stat-label uppercase tracking-wider text-emerald-100/70 font-bold">
              Trips
            </div>
            <div className="fs-pass-stat-value font-black font-mono-num mt-0.5 leading-tight text-white">
              {displayTrips}
            </div>
          </div>
          <div className="fs-pass-stat text-center">
            <div className="fs-pass-stat-label uppercase tracking-wider text-emerald-100/70 font-bold">
              Late / Unpaid
            </div>
            <div className="fs-pass-stat-value font-black font-mono-num mt-0.5 leading-tight text-white">
              {profile.lateCancels ?? 0} / {profile.unpaidFlags ?? 0}
            </div>
          </div>
        </div>
      </section>

      {/* Bus Stop Arrival Alerts Card */}
      {onToggleStopAlerts && (
        <section
          className="fs-profile-card rounded-3xl p-4 border space-y-3"
          style={{
            backgroundColor: 'var(--bg-surface)',
            borderColor: 'var(--border-subtle)',
          }}
        >
          <div className="flex items-start justify-between gap-2.5">
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5">
                <Bell className="w-4 h-4 shrink-0" style={{ color: 'var(--brand)' }} aria-hidden="true" />
                <h2 className="fs-card-heading font-extrabold m-0 truncate">
                  Bus Stop Arrival Alerts
                </h2>
              </div>
              <p className="text-[11px] m-0 mt-1 leading-relaxed" style={{ color: 'var(--text-muted)' }}>
                Sends a phone notification if you wait &gt;3 mins at a bus stop, with a follow-up every 10 mins if you’re still stuck waiting.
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

          <div className="grid grid-cols-2 gap-1.5 font-bold">
            <span
              className="fs-status-pill inline-flex items-center justify-center gap-1 rounded-full min-w-0"
              style={
                notificationPermission === 'granted'
                  ? { backgroundColor: 'var(--brand-soft)', color: 'var(--brand)' }
                  : notificationPermission === 'denied'
                    ? { backgroundColor: 'var(--danger-soft)', color: 'var(--danger)' }
                    : { backgroundColor: 'var(--bg-elevated)', color: 'var(--text-muted)' }
              }
            >
              <Bell className="w-3 h-3 shrink-0" aria-hidden="true" />
              <span className="truncate">
                {notificationPermission === 'granted'
                  ? 'Notifications Allowed'
                  : notificationPermission === 'denied'
                    ? 'Notifications Blocked'
                    : notificationPermission === 'unsupported'
                      ? 'In-App Alerts Only'
                      : 'Notifications Not Set'}
              </span>
            </span>
            <span
              className="fs-status-pill inline-flex items-center justify-center gap-1 rounded-full min-w-0"
              style={
                locationAlertStatus === 'watching'
                  ? { backgroundColor: 'var(--brand-soft)', color: 'var(--brand)' }
                  : locationAlertStatus === 'denied'
                    ? { backgroundColor: 'var(--danger-soft)', color: 'var(--danger)' }
                    : { backgroundColor: 'var(--bg-elevated)', color: 'var(--text-muted)' }
              }
            >
              <MapPin className="w-3 h-3 shrink-0" aria-hidden="true" />
              <span className="truncate">
                {locationAlertStatus === 'watching'
                  ? 'GPS Active · 3m dwell'
                  : locationAlertStatus === 'denied'
                    ? 'Location Blocked'
                    : 'GPS Paused'}
              </span>
            </span>
          </div>
        </section>
      )}

      {/* Edit Profile & DuitNow Settings */}
      <form
        onSubmit={handleSave}
        className="fs-profile-card rounded-3xl p-4 border space-y-3.5"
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
              className="rounded-2xl p-2.5 sm:p-3 border flex items-center justify-between gap-2.5"
              style={{
                backgroundColor: 'var(--bg-elevated)',
                borderColor:
                  qrAnalysis && !qrAnalysis.ok
                    ? 'color-mix(in srgb, var(--danger) 45%, var(--border-subtle))'
                    : 'var(--border-subtle)',
              }}
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <div
                  className="w-14 h-14 p-1 rounded-xl bg-white border shrink-0"
                  style={{ borderColor: 'var(--border-subtle)' }}
                >
                  <img
                    src={paymentHandle}
                    alt="Your saved DuitNow / Touch 'n Go payment QR"
                    className="w-full h-full object-contain rounded-lg block"
                  />
                </div>
                <div className="min-w-0">
                  <div className="text-xs font-bold flex items-center gap-1 whitespace-nowrap">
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
                className="fs-file-trigger px-2.5 py-2 rounded-xl text-xs font-bold border inline-flex items-center gap-1 cursor-pointer shrink-0 whitespace-nowrap"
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
                <RefreshCw className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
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
        className="fs-profile-card rounded-3xl p-4 border flex flex-col gap-3"
        style={{
          backgroundColor: 'var(--bg-surface)',
          borderColor: 'var(--border-subtle)',
        }}
      >
        <div className="flex items-center justify-between gap-2">
          <h2 className="fs-card-heading font-extrabold m-0 flex items-center gap-1.5">
            {theme === 'dark' ? (
              <Moon className="w-4 h-4 shrink-0" style={{ color: 'var(--brand)' }} aria-hidden="true" />
            ) : theme === 'light' ? (
              <Sun className="w-4 h-4 shrink-0" style={{ color: 'var(--brand)' }} aria-hidden="true" />
            ) : (
              <Monitor className="w-4 h-4 shrink-0" style={{ color: 'var(--brand)' }} aria-hidden="true" />
            )}
            <span>Appearance</span>
          </h2>
          <span className="text-[11px] font-semibold" style={{ color: 'var(--text-muted)' }}>
            {theme === 'system'
              ? 'Matches device'
              : theme === 'light'
                ? 'Light mode'
                : 'Dark mode'}
          </span>
        </div>

        <div
          role="radiogroup"
          aria-label="Appearance theme"
          className="grid grid-cols-3 gap-1 p-1 rounded-2xl border"
          style={{
            backgroundColor: 'var(--bg-elevated)',
            borderColor: 'var(--border-subtle)',
          }}
        >
          {(
            [
              { id: 'system', label: 'System', Icon: Monitor },
              { id: 'light', label: 'Light', Icon: Sun },
              { id: 'dark', label: 'Dark', Icon: Moon },
            ] as const
          ).map(({ id, label, Icon }) => {
            const active = theme === id;
            return (
              <button
                key={id}
                type="button"
                role="radio"
                aria-checked={active}
                onClick={() => onChangeTheme(id)}
                className="py-2.5 px-2 rounded-xl text-xs flex items-center justify-center gap-1.5 border cursor-pointer whitespace-nowrap transition-all active:scale-[0.98] fs-focus-ring"
                style={
                  active
                    ? {
                        backgroundColor: 'var(--bg-surface)',
                        color: 'var(--text-primary)',
                        borderColor: 'var(--border-subtle)',
                        fontWeight: 800,
                        boxShadow:
                          '0 2px 6px -1px rgba(15, 31, 24, 0.1), 0 1px 2px rgba(15, 31, 24, 0.06)',
                      }
                    : {
                        backgroundColor: 'transparent',
                        color: 'var(--text-secondary)',
                        borderColor: 'transparent',
                        fontWeight: 600,
                      }
                }
              >
                <Icon
                  className="w-3.5 h-3.5 shrink-0"
                  style={active ? { color: 'var(--brand)' } : undefined}
                  aria-hidden="true"
                />
                <span>{label}</span>
              </button>
            );
          })}
        </div>
      </section>

      {/* Quick Report / Feedback Card */}
      <a
        href="https://www.instagram.com/fairshare_apu/"
        target="_blank"
        rel="noreferrer"
        className="fs-profile-card rounded-3xl p-3.5 sm:p-4 border flex items-center gap-3 no-underline transition-transform active:scale-[0.985] fs-focus-ring"
        style={{
          backgroundColor: 'var(--bg-surface)',
          borderColor: 'var(--border-subtle)',
          color: 'var(--text-primary)',
        }}
      >
        <span
          className="w-10 h-10 rounded-2xl flex items-center justify-center shrink-0"
          style={{ backgroundColor: 'var(--brand-soft)', color: 'var(--brand)' }}
          aria-hidden="true"
        >
          <MessageCircle className="w-[18px] h-[18px]" />
        </span>

        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5 min-w-0">
            <span className="fs-card-heading font-extrabold leading-tight truncate">
              Feedback &amp; Support
            </span>
            <span
              className="text-[10.5px] font-bold px-2 py-0.5 rounded-full shrink-0 leading-none"
              style={{ backgroundColor: 'var(--brand-soft)', color: 'var(--brand)' }}
            >
              @fairshare_apu
            </span>
          </div>
          <div
            className="text-[11.5px] mt-1 leading-snug"
            style={{ color: 'var(--text-secondary)' }}
          >
            Report a bug, missing bus stop, or feature idea
          </div>
        </div>

        <ExternalLink
          className="w-4 h-4 shrink-0"
          style={{ color: 'var(--text-muted)' }}
          aria-hidden="true"
        />
      </a>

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
