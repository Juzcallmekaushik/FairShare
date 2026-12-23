import { useEffect, useId, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Camera,
  Check,
  CheckCircle2,
  Loader2,
  LogOut,
  Phone,
  QrCode,
  RefreshCw,
  ShieldCheck,
  UserCheck,
  XCircle,
} from 'lucide-react';
import { dataService } from '../lib/dataService';
import {
  preloadFaceLandmarker,
  type LiveSelfieResult,
} from '../lib/faceLiveness';
import {
  analyzeAndCropPaymentQr,
  type QrAnalysisResult,
} from '../lib/qrVerification';
import {
  formatMalaysiaPhone,
  getOnboardingStatus,
  isPaymentQrImage,
  isProfilePhotoImage,
  isValidMalaysiaPhone,
} from '../lib/utils';
import { useFormAriaSync } from '../hooks/useFormAriaSync';
import { BrandMark } from './BrandMark';
import { LiveSelfieCamera } from './LiveSelfieCamera';
import type { StudentProfile } from '../types';

interface OnboardingViewProps {
  profile: StudentProfile;
  onProfileUpdated: (updated: StudentProfile) => void;
  onCompleted: (updated: StudentProfile) => void;
  onSignOut: () => void;
}

type StepKey = 'face' | 'qr' | 'safety';

const STEP_META: { key: StepKey; label: string; shortLabel: string }[] = [
  { key: 'face', label: 'Live Verification', shortLabel: 'Live Verify' },
  { key: 'qr', label: 'DuitNow / TnG QR', shortLabel: 'DuitNow QR' },
  { key: 'safety', label: 'Contact & Pledge', shortLabel: 'Safety' },
];

function getInitialStep(profile: StudentProfile): StepKey {
  const status = getOnboardingStatus(profile);
  if (!status.hasFacePhoto) return 'face';
  if (!status.hasPaymentQr) return 'qr';
  return 'safety';
}

export function OnboardingView({
  profile,
  onProfileUpdated,
  onCompleted,
  onSignOut,
}: OnboardingViewProps) {
  const [step, setStep] = useState<StepKey>(() => getInitialStep(profile));

  // Step 1: Live passport face photo
  const [avatarUrl, setAvatarUrl] = useState<string>(
    isProfilePhotoImage(profile.avatarUrl) ? profile.avatarUrl : ''
  );
  const [cameraOpen, setCameraOpen] = useState(false);
  const [liveCapture, setLiveCapture] = useState<LiveSelfieResult | null>(null);

  // Step 2: DuitNow QR
  const [qrDataUrl, setQrDataUrl] = useState<string>(
    isPaymentQrImage(profile.paymentHandle) ? profile.paymentHandle : ''
  );
  const [processingQr, setProcessingQr] = useState(false);
  const [qrAnalysis, setQrAnalysis] = useState<QrAnalysisResult | null>(null);

  // Step 3: Contact + Safety Pledge
  const [phoneNumber, setPhoneNumber] = useState<string>(profile.phoneNumber || '');
  const [pledgeAccepted, setPledgeAccepted] = useState(false);

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const qrInputId = useId();
  const headingId = useId();
  const safetyFormRef = useRef<HTMLFormElement>(null);
  useFormAriaSync(safetyFormRef);

  useEffect(() => {
    if (step === 'face') {
      preloadFaceLandmarker();
    } else {
      setCameraOpen(false);
    }
  }, [step]);

  const stepIndex = STEP_META.findIndex((s) => s.key === step);
  const hasAnyExistingProgress =
    isProfilePhotoImage(profile.avatarUrl) ||
    isPaymentQrImage(profile.paymentHandle) ||
    isValidMalaysiaPhone(profile.phoneNumber);

  const hasVerifiedFace = isProfilePhotoImage(avatarUrl);
  const hasVerifiedQr =
    isPaymentQrImage(qrDataUrl) && (!qrAnalysis || qrAnalysis.ok);

  const isStepComplete = (key: StepKey) => {
    if (key === 'face') return hasVerifiedFace;
    if (key === 'qr') return hasVerifiedQr;
    return isValidMalaysiaPhone(phoneNumber) && pledgeAccepted;
  };

  const handleLiveSelfieCaptured = (result: LiveSelfieResult) => {
    setError(null);
    setAvatarUrl(result.dataUrl);
    setLiveCapture(result);
    setCameraOpen(false);
  };

  const handleQrFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
    setProcessingQr(true);
    try {
      const analysis = await analyzeAndCropPaymentQr(file);
      setQrAnalysis(analysis);
      if (analysis.ok && analysis.dataUrl) {
        setQrDataUrl(analysis.dataUrl);
      } else {
        setError(
          analysis.reason ||
            'Please upload a valid Malaysian DuitNow or Touch ’n Go payment QR screenshot.'
        );
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not verify QR image.');
    } finally {
      setProcessingQr(false);
      e.target.value = '';
    }
  };

  const handleSaveFaceAndNext = async () => {
    if (!hasVerifiedFace) {
      setError('Please take a live selfie with your camera to continue.');
      return;
    }
    setError(null);
    setSaving(true);
    try {
      if (avatarUrl !== profile.avatarUrl) {
        const updated = await dataService.updateProfile(profile.id, { avatarUrl });
        onProfileUpdated(updated);
      }
      setStep('qr');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save your face photo.');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveQrAndNext = async () => {
    if (!hasVerifiedQr) {
      setError(
        qrAnalysis && !qrAnalysis.ok && qrAnalysis.reason
          ? qrAnalysis.reason
          : 'Please upload a valid Malaysian DuitNow or Touch ’n Go payment QR to continue.'
      );
      return;
    }
    setError(null);
    setSaving(true);
    try {
      if (qrDataUrl !== profile.paymentHandle) {
        const updated = await dataService.updateProfile(profile.id, {
          paymentHandle: qrDataUrl,
        });
        onProfileUpdated(updated);
      }
      setStep('safety');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save your DuitNow QR.');
    } finally {
      setSaving(false);
    }
  };

  const handleCompleteOnboarding = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setError(null);

    if (!hasVerifiedFace) {
      setStep('face');
      setError('Please take a verified live selfie first.');
      return;
    }
    if (!hasVerifiedQr) {
      setStep('qr');
      setError(
        qrAnalysis && !qrAnalysis.ok && qrAnalysis.reason
          ? qrAnalysis.reason
          : 'Please upload a valid DuitNow QR first.'
      );
      return;
    }
    if (!isValidMalaysiaPhone(phoneNumber)) {
      setError('Enter a valid Malaysian mobile number (e.g. 012-345 6789).');
      return;
    }
    if (!pledgeAccepted) {
      setError('Please agree to the FairShare Campus Ride Pledge to continue.');
      return;
    }

    setSaving(true);
    try {
      const updated = await dataService.updateProfile(profile.id, {
        avatarUrl,
        paymentHandle: qrDataUrl,
        phoneNumber: formatMalaysiaPhone(phoneNumber),
      });
      onCompleted(updated);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Could not complete setup. Please try again.'
      );
    } finally {
      setSaving(false);
    }
  };

  const headerCopy: Record<StepKey, { title: string; subtitle: string }> = {
    face: {
      title: 'Quick live verification',
      subtitle:
        'Confirm you’re a real APU student with a quick live camera check. Used for verification only — never shown as a profile picture.',
    },
    qr: {
      title: 'Upload your DuitNow QR',
      subtitle:
        'Add your DuitNow or Touch ’n Go QR screenshot so co-riders can scan and settle Grab splits in seconds.',
    },
    safety: {
      title: 'Final safety check',
      subtitle:
        'Add your WhatsApp number for pickup coordination and confirm the FairShare Campus Ride Pledge.',
    },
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

        <div className="relative z-10 flex flex-col gap-5">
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

          {/* 3-Step Interactive Progress Pills */}
          <div className="grid grid-cols-3 gap-2" role="list" aria-label="Onboarding steps">
            {STEP_META.map((item, idx) => {
              const active = item.key === step;
              const done = isStepComplete(item.key);
              return (
                <button
                  key={item.key}
                  type="button"
                  role="listitem"
                  onClick={() => {
                    setError(null);
                    setStep(item.key);
                  }}
                  className="text-left rounded-2xl px-2.5 py-2 border transition-all cursor-pointer fs-focus-ring"
                  style={{
                    backgroundColor: active
                      ? 'rgba(255,255,255,0.22)'
                      : done
                        ? 'rgba(255,255,255,0.12)'
                        : 'rgba(0,0,0,0.16)',
                    borderColor: active
                      ? 'rgba(255,255,255,0.55)'
                      : 'rgba(255,255,255,0.14)',
                    color: '#ffffff',
                  }}
                >
                  <div className="flex items-center justify-between gap-1">
                    <span className="text-[10px] font-bold uppercase tracking-wider opacity-85">
                      Step {idx + 1}
                    </span>
                    {done && (
                      <span className="w-4 h-4 rounded-full bg-white text-emerald-700 flex items-center justify-center shrink-0">
                        <Check className="w-2.5 h-2.5 stroke-[3]" aria-hidden="true" />
                      </span>
                    )}
                  </div>
                  <div className="text-[11px] font-extrabold truncate mt-0.5">
                    {item.shortLabel}
                  </div>
                </button>
              );
            })}
          </div>

          <div className="flex flex-col gap-1.5 pb-1">
            <div className="text-[11px] font-bold uppercase tracking-wider text-emerald-100/90">
              {hasAnyExistingProgress
                ? `Complete remaining setup · Step ${stepIndex + 1} of 3`
                : `Rider Verification · Step ${stepIndex + 1} of 3`}
            </div>
            <h1
              id={headingId}
              className="text-[1.55rem] font-bold tracking-[-0.02em] leading-tight m-0 text-white"
            >
              {headerCopy[step].title}
            </h1>
            <p className="text-[13px] leading-relaxed m-0 text-emerald-50/85">
              {headerCopy[step].subtitle}
            </p>
          </div>
        </div>
      </div>

      {/* Curved White Sheet */}
      <main
        className="relative z-10 -mt-6 flex-1 rounded-t-[2rem] px-6 pt-6 pb-7 flex flex-col justify-between gap-5"
        style={{
          backgroundColor: 'var(--bg-surface)',
          boxShadow: '0 -10px 30px -10px rgba(6, 78, 59, 0.16)',
        }}
      >
        <div className="flex flex-col gap-4">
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

          {/* STEP 1: LIVE PASSPORT-STYLE FACE PHOTO */}
          {step === 'face' && (
            <div className="flex flex-col gap-4">
              {/* Passport Frame Preview / Live Camera */}
              <div
                className="rounded-3xl p-5 border flex flex-col items-center gap-3.5"
                style={{
                  backgroundColor: 'var(--bg-elevated)',
                  borderColor: 'var(--border-subtle)',
                }}
              >
                {cameraOpen ? (
                  <LiveSelfieCamera
                    onCaptured={handleLiveSelfieCaptured}
                    onCancel={() => setCameraOpen(false)}
                  />
                ) : avatarUrl ? (
                  <>
                    <div
                      className="p-1.5 rounded-[1.35rem] bg-white shadow-sm border"
                      style={{ borderColor: 'var(--brand)' }}
                    >
                      <img
                        src={avatarUrl}
                        alt="Preview of your verified live passport-style selfie"
                        className="w-40 h-50 object-cover object-top rounded-2xl block"
                      />
                    </div>
                    <span
                      role="status"
                      aria-live="polite"
                      className="inline-flex items-center gap-1.5 text-xs font-bold"
                      style={{ color: 'var(--brand)' }}
                    >
                      <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
                      {liveCapture ? liveCapture.summary : 'Saved face photo ready'}
                    </span>

                    {liveCapture && (
                      <div
                        className="grid grid-cols-2 gap-1.5 w-full"
                        aria-label="Live selfie verification checks"
                      >
                        {liveCapture.checks.map((item) => (
                          <div
                            key={item.id}
                            className="rounded-xl px-2.5 py-1.5 border flex items-start gap-1.5 text-left"
                            style={{
                              backgroundColor: 'var(--brand-soft)',
                              borderColor: 'color-mix(in srgb, var(--brand) 28%, transparent)',
                            }}
                          >
                            <CheckCircle2
                              className="w-3.5 h-3.5 shrink-0 mt-0.5"
                              style={{ color: 'var(--brand)' }}
                              aria-hidden="true"
                            />
                            <div className="min-w-0 leading-tight">
                              <div
                                className="text-[11px] font-bold truncate"
                                style={{ color: 'var(--brand)' }}
                              >
                                {item.label}
                              </div>
                              <div
                                className="text-[10px] truncate mt-0.5"
                                style={{ color: 'var(--text-secondary)' }}
                              >
                                {item.detail}
                              </div>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}

                    <button
                      type="button"
                      onClick={() => {
                        setError(null);
                        setCameraOpen(true);
                      }}
                      className="w-full py-2.5 px-4 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer fs-focus-ring border-0"
                      style={{
                        backgroundColor: 'var(--brand-soft)',
                        color: 'var(--brand)',
                      }}
                    >
                      <Camera className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Retake Live Selfie</span>
                    </button>
                  </>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        setError(null);
                        setCameraOpen(true);
                      }}
                      className="w-40 h-50 rounded-2xl border-2 border-dashed flex flex-col items-center justify-center gap-2 cursor-pointer relative overflow-hidden fs-focus-ring"
                      style={{
                        backgroundColor: 'var(--bg-surface)',
                        borderColor: 'var(--border-strong)',
                      }}
                      aria-label="Open live front camera to take passport selfie"
                    >
                      {/* Subtle passport head-and-shoulders guide */}
                      <svg
                        viewBox="0 0 120 150"
                        className="w-28 h-36 opacity-35"
                        fill="none"
                        aria-hidden="true"
                      >
                        <ellipse
                          cx="60"
                          cy="52"
                          rx="24"
                          ry="30"
                          stroke="currentColor"
                          strokeWidth="2.2"
                          strokeDasharray="5 4"
                        />
                        <path
                          d="M16 142 C18 106, 36 92, 60 92 C84 92, 102 106, 104 142"
                          stroke="currentColor"
                          strokeWidth="2.2"
                          strokeDasharray="5 4"
                        />
                      </svg>
                      <span
                        className="absolute bottom-2.5 text-[11px] font-bold px-2.5 py-1 rounded-full"
                        style={{
                          backgroundColor: 'var(--brand-soft)',
                          color: 'var(--brand)',
                        }}
                      >
                        Tap to Start Camera
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setError(null);
                        setCameraOpen(true);
                      }}
                      className="w-full py-2.5 px-4 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer fs-focus-ring border-0"
                      style={{
                        backgroundColor: 'var(--brand-soft)',
                        color: 'var(--brand)',
                      }}
                    >
                      <Camera className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Open Live Camera</span>
                    </button>
                  </>
                )}
              </div>

              {/* Passport Photo Tips */}
              <div
                className="rounded-2xl p-3.5 border space-y-1.5 text-xs"
                style={{
                  backgroundColor: 'var(--bg-surface)',
                  borderColor: 'var(--border-subtle)',
                  color: 'var(--text-secondary)',
                }}
              >
                <div className="font-bold flex items-center gap-1.5" style={{ color: 'var(--text-primary)' }}>
                  <UserCheck className="w-3.5 h-3.5" style={{ color: 'var(--brand)' }} aria-hidden="true" />
                  Live selfie verification
                </div>
                <ul className="m-0 pl-4 space-y-1 text-[11.5px] leading-relaxed">
                  <li>Live front camera only — gallery uploads and AI portraits are disabled</li>
                  <li>Center your face inside the oval with good lighting and blink once</li>
                  <li>Used for identity verification only — never shown as a profile picture</li>
                </ul>
              </div>

              <button
                type="button"
                disabled={saving || cameraOpen}
                onClick={handleSaveFaceAndNext}
                className="w-full min-h-[52px] py-3.5 px-5 rounded-2xl text-[15px] font-semibold flex items-center justify-center gap-2 transition-transform active:scale-[0.98] cursor-pointer fs-focus-ring"
                style={{
                  background: 'linear-gradient(135deg, #059669 0%, #047857 100%)',
                  color: '#ffffff',
                  boxShadow: '0 10px 24px -6px rgba(5, 150, 105, 0.42)',
                  opacity: saving || cameraOpen ? 0.72 : 1,
                }}
              >
                <span>
                  {cameraOpen
                    ? 'Complete live selfie above...'
                    : saving
                      ? 'Saving photo...'
                      : 'Continue to DuitNow QR'}
                </span>
                {!saving && !cameraOpen && (
                  <ArrowRight className="w-4 h-4" aria-hidden="true" />
                )}
              </button>
            </div>
          )}

          {/* STEP 2: DUITNOW / TNG PAYMENT QR */}
          {step === 'qr' && (
            <div className="flex flex-col gap-4">
              {(() => {
                const isRejected = Boolean(qrAnalysis && !qrAnalysis.ok);
                const displayQr = isRejected ? qrAnalysis?.previewUrl || '' : qrDataUrl;

                if (displayQr) {
                  return (
                    <div className="flex flex-col items-center gap-3.5">
                      <div
                        className="w-full rounded-3xl p-4 border flex flex-col items-center gap-3"
                        style={{
                          backgroundColor: 'var(--bg-elevated)',
                          borderColor: isRejected
                            ? 'color-mix(in srgb, var(--danger) 45%, var(--border-subtle))'
                            : 'var(--border-subtle)',
                        }}
                      >
                        <div
                          className="relative p-2.5 rounded-2xl bg-white shadow-sm border"
                          style={{
                            borderColor: isRejected ? 'var(--danger)' : 'var(--brand)',
                          }}
                        >
                          <img
                            src={displayQr}
                            alt={
                              isRejected
                                ? 'Uploaded image that did not pass DuitNow QR verification'
                                : 'Preview of your verified DuitNow or Touch ’n Go payment QR'
                            }
                            className={`w-52 h-52 object-contain rounded-xl block transition-opacity ${
                              processingQr ? 'opacity-45' : isRejected ? 'opacity-80' : ''
                            }`}
                          />
                          {processingQr && (
                            <div
                              role="status"
                              aria-live="polite"
                              className="absolute inset-2.5 rounded-xl bg-black/55 backdrop-blur-[2px] text-white flex flex-col items-center justify-center gap-2 px-3 text-center"
                            >
                              <Loader2 className="w-6 h-6 animate-spin" aria-hidden="true" />
                              <span className="text-[11px] font-bold leading-tight">
                                Scanning & verifying QR...
                              </span>
                            </div>
                          )}
                        </div>

                        {processingQr ? (
                          <span
                            role="status"
                            aria-live="polite"
                            className="inline-flex items-center gap-1.5 text-xs font-bold"
                            style={{ color: 'var(--text-secondary)' }}
                          >
                            <QrCode className="w-3.5 h-3.5" aria-hidden="true" />
                            Checking DuitNow QR & checksum...
                          </span>
                        ) : isRejected ? (
                          <div className="flex flex-col items-center gap-1.5 text-center">
                            <span
                              role="status"
                              aria-live="polite"
                              className="inline-flex items-center gap-1.5 text-xs font-bold"
                              style={{ color: 'var(--danger)' }}
                            >
                              <XCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
                              {qrAnalysis?.summary || 'Not a valid DuitNow QR'}
                            </span>
                            {isPaymentQrImage(qrDataUrl) && (
                              <button
                                type="button"
                                onClick={() => {
                                  setQrAnalysis(null);
                                  setError(null);
                                }}
                                className="text-[11px] font-semibold underline bg-transparent border-0 cursor-pointer fs-focus-ring"
                                style={{ color: 'var(--text-secondary)' }}
                              >
                                Keep my previously saved QR
                              </button>
                            )}
                          </div>
                        ) : (
                          <span
                            role="status"
                            aria-live="polite"
                            className="inline-flex items-center gap-1.5 text-xs font-bold text-center"
                            style={{ color: 'var(--brand)' }}
                          >
                            <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                            <span>
                              {qrAnalysis?.ok
                                ? qrAnalysis.summary
                                : 'Saved DuitNow QR ready to scan'}
                            </span>
                          </span>
                        )}

                        {qrAnalysis && !processingQr && (
                          <div
                            className="grid grid-cols-2 gap-1.5 w-full"
                            aria-label="Payment QR verification checks"
                          >
                            {qrAnalysis.checks.map((item) => (
                              <div
                                key={item.id}
                                className="rounded-xl px-2.5 py-1.5 border flex items-start gap-1.5 text-left"
                                style={{
                                  backgroundColor: item.passed
                                    ? 'var(--brand-soft)'
                                    : 'var(--danger-soft)',
                                  borderColor: item.passed
                                    ? 'color-mix(in srgb, var(--brand) 28%, transparent)'
                                    : 'color-mix(in srgb, var(--danger) 30%, transparent)',
                                }}
                              >
                                {item.passed ? (
                                  <CheckCircle2
                                    className="w-3.5 h-3.5 shrink-0 mt-0.5"
                                    style={{ color: 'var(--brand)' }}
                                    aria-hidden="true"
                                  />
                                ) : (
                                  <XCircle
                                    className="w-3.5 h-3.5 shrink-0 mt-0.5"
                                    style={{ color: 'var(--danger)' }}
                                    aria-hidden="true"
                                  />
                                )}
                                <div className="min-w-0 leading-tight">
                                  <div
                                    className="text-[11px] font-bold truncate"
                                    style={{
                                      color: item.passed ? 'var(--brand)' : 'var(--danger)',
                                    }}
                                  >
                                    {item.label}
                                  </div>
                                  <div
                                    className="text-[10px] truncate mt-0.5"
                                    style={{ color: 'var(--text-secondary)' }}
                                  >
                                    {item.detail}
                                  </div>
                                </div>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>

                      <label
                        htmlFor={qrInputId}
                        className="fs-file-trigger inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl text-xs font-semibold border cursor-pointer"
                        style={{
                          backgroundColor: 'var(--bg-elevated)',
                          borderColor: 'var(--border-subtle)',
                          color: 'var(--text-primary)',
                        }}
                      >
                        <input
                          id={qrInputId}
                          type="file"
                          accept="image/*"
                          onChange={handleQrFile}
                          disabled={processingQr}
                          className="visually-hidden"
                        />
                        <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                        {processingQr ? 'Verifying QR...' : 'Choose a different QR image'}
                      </label>
                    </div>
                  );
                }

                return (
                  <label
                    htmlFor={qrInputId}
                    className="fs-file-trigger rounded-3xl border-2 border-dashed p-8 flex flex-col items-center justify-center text-center gap-3 cursor-pointer transition-colors"
                    style={{
                      backgroundColor: 'var(--bg-elevated)',
                      borderColor: 'var(--border-strong)',
                    }}
                  >
                    <input
                      id={qrInputId}
                      type="file"
                      accept="image/*"
                      onChange={handleQrFile}
                      disabled={processingQr}
                      className="visually-hidden"
                    />
                    <div
                      className="w-12 h-12 rounded-2xl flex items-center justify-center"
                      style={{
                        backgroundColor: 'var(--brand-soft)',
                        color: 'var(--brand)',
                      }}
                    >
                      {processingQr ? (
                        <Loader2 className="w-6 h-6 animate-spin" aria-hidden="true" />
                      ) : (
                        <QrCode className="w-6 h-6" aria-hidden="true" />
                      )}
                    </div>
                    <div className="flex flex-col gap-1">
                      <span className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
                        {processingQr ? 'Verifying DuitNow QR...' : 'Tap to upload DuitNow / TnG QR'}
                      </span>
                      <span className="text-xs leading-normal" style={{ color: 'var(--text-muted)' }}>
                        Screenshot from MAE, Touch ’n Go eWallet, CIMB OCTO, RHB, GXBank, or any Malaysian bank
                      </span>
                    </div>
                  </label>
                );
              })()}

              <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => {
                    setError(null);
                    setStep('face');
                  }}
                  className="min-h-[52px] px-4 rounded-2xl text-xs font-bold border inline-flex items-center justify-center gap-1 cursor-pointer fs-focus-ring"
                  style={{
                    backgroundColor: 'var(--bg-elevated)',
                    borderColor: 'var(--border-subtle)',
                    color: 'var(--text-primary)',
                  }}
                >
                  <ArrowLeft className="w-4 h-4" aria-hidden="true" />
                  Back
                </button>

                <button
                  type="button"
                  disabled={saving || processingQr}
                  onClick={handleSaveQrAndNext}
                  className="flex-1 min-h-[52px] py-3.5 px-5 rounded-2xl text-[15px] font-semibold flex items-center justify-center gap-2 transition-transform active:scale-[0.98] cursor-pointer fs-focus-ring"
                  style={{
                    background: 'linear-gradient(135deg, #059669 0%, #047857 100%)',
                    color: '#ffffff',
                    boxShadow: '0 10px 24px -6px rgba(5, 150, 105, 0.42)',
                    opacity: saving || processingQr ? 0.72 : 1,
                  }}
                >
                  <span>{saving ? 'Saving QR...' : 'Continue to Safety Check'}</span>
                  {!saving && <ArrowRight className="w-4 h-4" aria-hidden="true" />}
                </button>
              </div>
            </div>
          )}

          {/* STEP 3: WHATSAPP CONTACT & SAFETY PLEDGE */}
          {step === 'safety' && (
            <form
              ref={safetyFormRef}
              onSubmit={handleCompleteOnboarding}
              className="flex flex-col gap-4"
              noValidate
            >
              {/* Malaysian Mobile / WhatsApp */}
              <div className="flex flex-col gap-1">
                <label htmlFor="onboard-phone" className="text-[13px] font-semibold">
                  WhatsApp / Mobile Number (Malaysia)
                </label>
                <span
                  id="onboard-phone-hint"
                  className="text-xs leading-normal mb-1"
                  style={{ color: 'var(--text-muted)' }}
                >
                  Shared only inside your active ride lobby for pickup calls (e.g. 012-345 6789)
                </span>
                <div className="fs-input-wrap relative">
                  <Phone
                    className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                    style={{ color: 'var(--text-muted)' }}
                    aria-hidden="true"
                  />
                  <input
                    id="onboard-phone"
                    name="phone"
                    type="tel"
                    inputMode="tel"
                    required
                    autoComplete="tel"
                    pattern="^(\+?60|0)1[0-9][\s\-]?[0-9]{3,4}[\s\-]?[0-9]{4}$"
                    placeholder="012-345 6789"
                    value={phoneNumber}
                    onChange={(e) => setPhoneNumber(e.target.value)}
                    aria-describedby="onboard-phone-hint"
                    data-error="onboard-phone-error"
                    className="fs-input fs-input-with-icon font-mono-num"
                  />
                </div>
                <div id="onboard-phone-error" className="fs-error-msg">
                  <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" aria-hidden="true" />
                  <span>Enter a valid Malaysian mobile number (e.g. 012-345 6789).</span>
                </div>
              </div>

              {/* Campus Ride Pledge */}
              <div
                className="rounded-2xl p-4 border space-y-2.5"
                style={{
                  backgroundColor: 'var(--bg-elevated)',
                  borderColor: 'var(--border-subtle)',
                }}
              >
                <div className="text-xs font-extrabold flex items-center gap-1.5">
                  <ShieldCheck className="w-4 h-4" style={{ color: 'var(--brand)' }} aria-hidden="true" />
                  FairShare Campus Ride Pledge
                </div>
                <ul
                  className="m-0 pl-4 space-y-1 text-[11.5px] leading-relaxed"
                  style={{ color: 'var(--text-secondary)' }}
                >
                  <li>Be at the pickup point on time and leave the lobby if plans change.</li>
                  <li>Pay your exact Grab fare split promptly via DuitNow / Touch ’n Go.</li>
                  <li>Confirm TP numbers & pickup details before boarding and respect co-riders.</li>
                </ul>
                <label className="flex items-start gap-2.5 pt-1.5 cursor-pointer text-xs font-semibold">
                  <input
                    type="checkbox"
                    checked={pledgeAccepted}
                    onChange={(e) => setPledgeAccepted(e.target.checked)}
                    className="mt-0.5 w-4 h-4 shrink-0 cursor-pointer"
                  />
                  <span>I agree to the FairShare Campus Ride Pledge</span>
                </label>
              </div>

              <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => {
                    setError(null);
                    setStep('qr');
                  }}
                  className="min-h-[52px] px-4 rounded-2xl text-xs font-bold border inline-flex items-center justify-center gap-1 cursor-pointer fs-focus-ring"
                  style={{
                    backgroundColor: 'var(--bg-elevated)',
                    borderColor: 'var(--border-subtle)',
                    color: 'var(--text-primary)',
                  }}
                >
                  <ArrowLeft className="w-4 h-4" aria-hidden="true" />
                  Back
                </button>

                <button
                  type="submit"
                  disabled={saving}
                  className="flex-1 min-h-[52px] py-3.5 px-5 rounded-2xl text-[15px] font-semibold flex items-center justify-center gap-2 transition-transform active:scale-[0.98] cursor-pointer fs-focus-ring"
                  style={{
                    background: 'linear-gradient(135deg, #059669 0%, #047857 100%)',
                    color: '#ffffff',
                    boxShadow: '0 10px 24px -6px rgba(5, 150, 105, 0.42)',
                    opacity: saving ? 0.72 : 1,
                  }}
                >
                  <span>{saving ? 'Finishing setup...' : 'Finish & Start Riding'}</span>
                  {!saving && <ArrowRight className="w-4 h-4" aria-hidden="true" />}
                </button>
              </div>
            </form>
          )}
        </div>

        <footer
          className="w-full rounded-2xl px-3.5 py-2.5 flex items-center justify-center gap-2 text-xs font-medium"
          style={{
            backgroundColor: 'var(--bg-elevated)',
            color: 'var(--text-secondary)',
          }}
        >
          <ShieldCheck className="w-4 h-4 shrink-0" style={{ color: 'var(--brand)' }} aria-hidden="true" />
          <span>Your photo, QR & phone stay private to verified APU students</span>
        </footer>
      </main>
    </div>
  );
}
