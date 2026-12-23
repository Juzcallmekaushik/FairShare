import { useCallback, useEffect, useId, useRef, useState } from 'react';
import {
  AlertCircle,
  Camera,
  CheckCircle2,
  Eye,
  Loader2,
  RefreshCw,
  ShieldCheck,
  X,
} from 'lucide-react';
import {
  capturePassportFromVideo,
  evaluateLiveFrame,
  getFaceLandmarker,
  getMonotonicVideoTimestamp,
  type LivePhase,
  type LiveSelfieResult,
} from '../lib/faceLiveness';

interface LiveSelfieCameraProps {
  onCaptured: (result: LiveSelfieResult) => void;
  onCancel: () => void;
  compact?: boolean;
}

/**
 * Computes a tiny 64-byte grayscale fingerprint of the live video frame to
 * confirm real camera motion (helps prevent frozen/static virtual feeds).
 */
function sampleMotionSignature(
  video: HTMLVideoElement,
  canvas: HTMLCanvasElement
): Uint8Array | null {
  if (canvas.width !== 8 || canvas.height !== 8) {
    canvas.width = 8;
    canvas.height = 8;
  }
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx || video.videoWidth === 0 || video.videoHeight === 0) return null;
  ctx.drawImage(video, 0, 0, 8, 8);
  const { data } = ctx.getImageData(0, 0, 8, 8);
  const out = new Uint8Array(64);
  for (let i = 0; i < 64; i++) {
    const p = i * 4;
    out[i] = Math.round(0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2]);
  }
  return out;
}

function meanSignatureDiff(a: Uint8Array, b: Uint8Array): number {
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff += Math.abs(a[i] - b[i]);
  }
  return diff / a.length;
}

export function LiveSelfieCamera({
  onCaptured,
  onCancel,
  compact = false,
}: LiveSelfieCameraProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef<number | null>(null);
  const lastFrameRunRef = useRef<number>(0);
  const onCapturedRef = useRef(onCaptured);
  onCapturedRef.current = onCaptured;

  const [phase, setPhase] = useState<LivePhase>('initializing');
  const [guidance, setGuidance] = useState<string>('Starting front camera...');
  const [tone, setTone] = useState<'neutral' | 'warn' | 'good'>('neutral');
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [attemptKey, setAttemptKey] = useState(0);
  const ovalMaskId = useId();

  const stopCamera = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    const scratchQualityCanvas = document.createElement('canvas');
    const scratchMotionCanvas = document.createElement('canvas');

    const lastQuality = {
      lightingOk: true,
      sharpnessOk: true,
      lightingMsg: null as string | null,
    };

    // Liveness state machine kept in closure for zero unnecessary React re-renders
    let currentPhase: LivePhase = 'initializing';
    let currentGuidance = 'Starting front camera...';
    let currentTone: 'neutral' | 'warn' | 'good' = 'neutral';
    let alignedStreak = 0;
    let lostFaceFrames = 0;
    let sawEyesOpenBeforeBlink = false;
    let sawBlinkPeak = false;
    let sawHeadTurn = false;
    let confirmedMethod: 'blink' | 'head_turn' | null = null;
    let captureReadyStreak = 0;
    let frameIndex = 0;
    let prevMotionSig: Uint8Array | null = null;
    let motionDetectedFrames = 0;

    const updateUi = (
      nextPhase: LivePhase,
      nextGuidance: string,
      nextTone: 'neutral' | 'warn' | 'good'
    ) => {
      if (nextPhase !== currentPhase) {
        currentPhase = nextPhase;
        setPhase(nextPhase);
      }
      if (nextGuidance !== currentGuidance) {
        currentGuidance = nextGuidance;
        setGuidance(nextGuidance);
      }
      if (nextTone !== currentTone) {
        currentTone = nextTone;
        setTone(nextTone);
      }
    };

    async function boot() {
      setCameraError(null);
      updateUi('initializing', 'Starting front camera & liveness check...', 'neutral');

      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        if (!cancelled) {
          setCameraError(
            'Live camera access is unavailable in this browser context. Please open FairShare over HTTPS (or localhost) on a device with a front camera.'
          );
          updateUi('error', 'Camera unavailable', 'warn');
        }
        return;
      }

      try {
        const [stream, landmarker] = await Promise.all([
          navigator.mediaDevices.getUserMedia({
            video: {
              facingMode: { ideal: 'user' },
              width: { ideal: 720 },
              height: { ideal: 960 },
            },
            audio: false,
          }),
          getFaceLandmarker(),
        ]);

        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }

        streamRef.current = stream;
        const video = videoRef.current;
        if (!video) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }

        video.srcObject = stream;
        await video.play();

        if (cancelled) {
          stopCamera();
          return;
        }

        updateUi('align', 'Center your face inside the oval', 'neutral');

        const tick = () => {
          if (cancelled) return;
          const v = videoRef.current;
          if (!v || v.readyState < 2 || v.videoWidth === 0 || v.videoHeight === 0) {
            rafRef.current = requestAnimationFrame(tick);
            return;
          }

          // Throttle inference (~60ms) to keep battery & CPU smooth
          const now = performance.now();
          if (now - lastFrameRunRef.current < 60) {
            rafRef.current = requestAnimationFrame(tick);
            return;
          }
          lastFrameRunRef.current = now;
          const ts = getMonotonicVideoTimestamp();
          frameIndex++;

          let result;
          try {
            result = landmarker.detectForVideo(v, ts);
          } catch {
            rafRef.current = requestAnimationFrame(tick);
            return;
          }

          // Sample subtle motion across frames to ensure live video feed
          if (frameIndex % 3 === 0) {
            const sig = sampleMotionSignature(v, scratchMotionCanvas);
            if (sig && prevMotionSig && meanSignatureDiff(sig, prevMotionSig) >= 0.25) {
              motionDetectedFrames++;
            }
            if (sig) prevMotionSig = sig;
          }

          const evalResult = evaluateLiveFrame(
            v,
            result,
            scratchQualityCanvas,
            frameIndex % 4 === 1,
            lastQuality
          );

          // Grace period (~10 frames) so a quick head turn or blink never glitches back to start
          if (evalResult.faceCount !== 1 || !evalResult.bounds) {
            lostFaceFrames++;
            if (evalResult.faceCount > 1 || lostFaceFrames >= 10) {
              alignedStreak = 0;
              if (currentPhase !== 'align') {
                sawEyesOpenBeforeBlink = false;
                sawBlinkPeak = false;
                sawHeadTurn = false;
                confirmedMethod = null;
                captureReadyStreak = 0;
              }
              updateUi('align', evalResult.guidance, evalResult.tone);
            }
            rafRef.current = requestAnimationFrame(tick);
            return;
          }
          lostFaceFrames = 0;

          // PHASE 1: Align face straight inside the oval
          if (currentPhase === 'align') {
            if (evalResult.aligned) {
              alignedStreak++;
              if (alignedStreak >= 4) {
                sawEyesOpenBeforeBlink = evalResult.blinkScore < 0.3;
                sawBlinkPeak = false;
                sawHeadTurn = false;
                updateUi('challenge', 'Blink once naturally (or turn head slightly)', 'good');
              } else {
                updateUi('align', 'Hold still...', 'good');
              }
            } else {
              alignedStreak = 0;
              updateUi('align', evalResult.guidance, evalResult.tone);
            }
            rafRef.current = requestAnimationFrame(tick);
            return;
          }

          // PHASE 2: Active Liveness Challenge (Blink OR slight Head Turn)
          if (currentPhase === 'challenge') {
            // Track natural blink (open -> closed -> open; glasses-friendly threshold)
            if (evalResult.blinkScore < 0.28) {
              if (sawBlinkPeak) {
                confirmedMethod = 'blink';
              } else {
                sawEyesOpenBeforeBlink = true;
              }
            } else if (sawEyesOpenBeforeBlink && evalResult.blinkScore >= 0.32) {
              sawBlinkPeak = true;
            }

            // Track gentle head turn (left/right -> back to center)
            if (evalResult.yawRatio < 0.32 || evalResult.yawRatio > 0.68) {
              sawHeadTurn = true;
            } else if (
              sawHeadTurn &&
              evalResult.yawRatio >= 0.36 &&
              evalResult.yawRatio <= 0.64
            ) {
              confirmedMethod = 'head_turn';
            }

            if (confirmedMethod && (motionDetectedFrames >= 1 || frameIndex > 12)) {
              captureReadyStreak = 0;
              updateUi('capturing', 'Verified! Hold straight to capture...', 'good');
            } else if (sawBlinkPeak) {
              updateUi('challenge', 'Great — open your eyes & look straight', 'good');
            } else if (sawHeadTurn) {
              updateUi('challenge', 'Great — now look straight at the camera', 'good');
            } else {
              updateUi('challenge', 'Blink once naturally (or turn head slightly)', 'good');
            }

            rafRef.current = requestAnimationFrame(tick);
            return;
          }

          // PHASE 3: Auto-capture crisp front-facing eyes-open frame
          if (currentPhase === 'capturing' && confirmedMethod) {
            const eyesOpen = evalResult.blinkScore < 0.29;
            const lookingStraight = evalResult.yawRatio >= 0.33 && evalResult.yawRatio <= 0.67;
            if (lookingStraight && eyesOpen && evalResult.lightingOk && evalResult.sharpnessOk) {
              captureReadyStreak++;
              if (captureReadyStreak >= 2) {
                try {
                  const captured = capturePassportFromVideo(
                    v,
                    evalResult.bounds,
                    confirmedMethod
                  );
                  stopCamera();
                  onCapturedRef.current(captured);
                  return;
                } catch (err) {
                  setCameraError(
                    err instanceof Error ? err.message : 'Could not capture your live selfie.'
                  );
                  updateUi('error', 'Capture failed', 'warn');
                  stopCamera();
                  return;
                }
              }
            } else {
              captureReadyStreak = 0;
              updateUi(
                'capturing',
                !eyesOpen
                  ? 'Open your eyes & look straight'
                  : !lookingStraight
                    ? 'Look straight at the camera'
                    : evalResult.guidance,
                'warn'
              );
            }
          }

          rafRef.current = requestAnimationFrame(tick);
        };

        rafRef.current = requestAnimationFrame(tick);
      } catch (err) {
        if (cancelled) return;
        const domErr = err as { name?: string; message?: string };
        if (domErr?.name === 'NotAllowedError' || domErr?.name === 'PermissionDeniedError') {
          setCameraError(
            'Camera permission was denied. Please allow camera access in your browser address bar, then tap Try Again.'
          );
        } else if (domErr?.name === 'NotFoundError' || domErr?.name === 'DevicesNotFoundError') {
          setCameraError(
            'No camera was found on this device. A live front camera is required to verify your student photo.'
          );
        } else {
          setCameraError(
            domErr?.message || 'Could not start the live camera. Please close other apps using your camera and try again.'
          );
        }
        updateUi('error', 'Camera could not start', 'warn');
      }
    }

    void boot();

    return () => {
      cancelled = true;
      stopCamera();
    };
  }, [attemptKey, stopCamera]);

  const ovalStroke =
    tone === 'good'
      ? '#34d399'
      : tone === 'warn'
        ? '#fbbf24'
        : 'rgba(255,255,255,0.75)';

  return (
    <div className="w-full flex flex-col items-center gap-3">
      {/* Live Step Pills */}
      <div className="flex items-center justify-center gap-2 text-[11px] font-bold w-full">
        <span
          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full"
          style={{
            backgroundColor:
              phase === 'challenge' || phase === 'capturing'
                ? 'var(--brand-soft)'
                : 'var(--bg-surface)',
            color:
              phase === 'challenge' || phase === 'capturing'
                ? 'var(--brand)'
                : 'var(--text-primary)',
          }}
        >
          {phase === 'challenge' || phase === 'capturing' ? (
            <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
          ) : (
            <Camera className="w-3.5 h-3.5" aria-hidden="true" />
          )}
          1. Align face
        </span>

        <span
          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full"
          style={{
            backgroundColor:
              phase === 'capturing'
                ? 'var(--brand-soft)'
                : phase === 'challenge'
                  ? 'var(--brand-soft)'
                  : 'var(--bg-surface)',
            color:
              phase === 'challenge' || phase === 'capturing'
                ? 'var(--brand)'
                : 'var(--text-muted)',
          }}
        >
          {phase === 'capturing' ? (
            <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
          ) : (
            <Eye className="w-3.5 h-3.5" aria-hidden="true" />
          )}
          2. Blink to verify
        </span>
      </div>

      {/* Camera Viewfinder (4:5 Passport Ratio) */}
      {phase === 'error' && cameraError ? (
        <div
          role="alert"
          className="w-full rounded-2xl p-4 border flex flex-col items-center text-center gap-3"
          style={{
            backgroundColor: 'var(--danger-soft)',
            borderColor: 'color-mix(in srgb, var(--danger) 35%, transparent)',
            color: 'var(--danger)',
          }}
        >
          <AlertCircle className="w-7 h-7" aria-hidden="true" />
          <p className="text-xs font-semibold leading-relaxed m-0">{cameraError}</p>
          <div className="flex items-center gap-2 w-full">
            <button
              type="button"
              onClick={() => setAttemptKey((k) => k + 1)}
              className="flex-1 py-2.5 px-3 rounded-xl text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer fs-focus-ring border-0"
              style={{ backgroundColor: 'var(--brand)', color: '#ffffff' }}
            >
              <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
              Try Camera Again
            </button>
            <button
              type="button"
              onClick={() => {
                stopCamera();
                onCancel();
              }}
              className="py-2.5 px-3.5 rounded-xl text-xs font-bold border cursor-pointer fs-focus-ring"
              style={{
                backgroundColor: 'var(--bg-surface)',
                borderColor: 'var(--border-subtle)',
                color: 'var(--text-primary)',
              }}
            >
              Cancel
            </button>
          </div>
        </div>
      ) : (
        <div
          className={`relative ${
            compact ? 'w-56 h-70' : 'w-64 h-80'
          } rounded-[1.5rem] overflow-hidden bg-slate-950 shadow-md border-2`}
          style={{ borderColor: ovalStroke }}
        >
          <video
            ref={videoRef}
            autoPlay
            playsInline
            muted
            className="w-full h-full object-cover"
            style={{ transform: 'scaleX(-1)' }}
          />

          {/* Passport Head-and-Shoulders Oval Mask Overlay */}
          <svg
            viewBox="0 0 240 300"
            className="absolute inset-0 w-full h-full pointer-events-none"
            aria-hidden="true"
          >
            <defs>
              <mask id={ovalMaskId}>
                <rect width="240" height="300" fill="white" />
                <ellipse cx="120" cy="134" rx="72" ry="94" fill="black" />
              </mask>
            </defs>
            <rect
              width="240"
              height="300"
              fill="rgba(5, 16, 12, 0.45)"
              mask={`url(#${ovalMaskId})`}
            />
            <ellipse
              cx="120"
              cy="134"
              rx="72"
              ry="94"
              fill="none"
              stroke={ovalStroke}
              strokeWidth="3"
              strokeDasharray={phase === 'challenge' ? '8 5' : undefined}
            />
          </svg>

          {/* Top Live Badge */}
          <div className="absolute top-2.5 inset-x-2.5 flex items-center justify-between pointer-events-none">
            <span className="inline-flex items-center gap-1.5 text-[10px] font-extrabold uppercase tracking-wider px-2.5 py-1 rounded-full bg-black/55 text-white backdrop-blur-sm">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
              Live Camera
            </span>
            <button
              type="button"
              onClick={() => {
                stopCamera();
                onCancel();
              }}
              aria-label="Close live camera"
              className="pointer-events-auto w-7 h-7 rounded-full bg-black/55 text-white border-0 flex items-center justify-center cursor-pointer hover:bg-black/75 fs-focus-ring"
            >
              <X className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>

          {/* Loading Overlay */}
          {phase === 'initializing' && (
            <div className="absolute inset-0 bg-slate-950/75 text-white flex flex-col items-center justify-center gap-2.5 px-4 text-center">
              <Loader2 className="w-7 h-7 animate-spin text-emerald-400" aria-hidden="true" />
              <span className="text-xs font-bold leading-snug">{guidance}</span>
            </div>
          )}

          {/* Bottom Real-Time Guidance Banner */}
          {phase !== 'initializing' && (
            <div
              role="status"
              aria-live="polite"
              className="absolute bottom-2.5 inset-x-2.5 rounded-xl px-3 py-2 text-center backdrop-blur-md text-[11.5px] font-bold leading-snug"
              style={{
                backgroundColor:
                  tone === 'good'
                    ? 'rgba(4, 120, 87, 0.88)'
                    : tone === 'warn'
                      ? 'rgba(180, 83, 9, 0.9)'
                      : 'rgba(15, 23, 42, 0.82)',
                color: '#ffffff',
              }}
            >
              {guidance}
            </div>
          )}
        </div>
      )}

      {phase !== 'error' && (
        <div
          className="text-[11px] font-medium flex items-center gap-1.5 text-center"
          style={{ color: 'var(--text-muted)' }}
        >
          <ShieldCheck className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--brand)' }} aria-hidden="true" />
          <span>Auto-captures once your live blink is verified · stays private on-device</span>
        </div>
      )}
    </div>
  );
}
