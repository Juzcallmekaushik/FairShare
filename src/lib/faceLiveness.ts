import type { FaceLandmarker, FaceLandmarkerResult, NormalizedLandmark } from '@mediapipe/tasks-vision';

export interface LiveSelfieCheckItem {
  id: 'liveness' | 'framing' | 'lighting' | 'sharpness';
  label: string;
  passed: boolean;
  detail: string;
}

export interface LiveSelfieResult {
  dataUrl: string;
  method: 'blink' | 'head_turn';
  summary: string;
  checks: LiveSelfieCheckItem[];
}

export type LivePhase =
  | 'initializing'
  | 'align'
  | 'challenge'
  | 'capturing'
  | 'error';

export interface FrameEvaluation {
  aligned: boolean;
  faceCount: number;
  guidance: string;
  tone: 'neutral' | 'warn' | 'good';
  blinkScore: number;
  yawRatio: number; // ~0.50 straight, <0.28 or >0.72 turned
  lightingOk: boolean;
  sharpnessOk: boolean;
  bounds: { minX: number; minY: number; maxX: number; maxY: number } | null;
}

const WASM_CDN_URLS = [
  'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.5.0/wasm',
  undefined,
] as const;

const LANDMARKER_MODEL_PATHS = [
  '/models/face_landmarker.task',
  'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task',
] as const;

let landmarkerPromise: Promise<FaceLandmarker> | null = null;
let lastGlobalDetectTimestamp = 0;

/** Returns a strictly monotonic timestamp safe for MediaPipe VIDEO mode across camera reopens. */
export function getMonotonicVideoTimestamp(): number {
  const now = performance.now();
  const next = now > lastGlobalDetectTimestamp ? now : lastGlobalDetectTimestamp + 1;
  lastGlobalDetectTimestamp = next;
  return next;
}

/**
 * Lazily initializes and caches MediaPipe FaceLandmarker (VIDEO mode) with
 * blendshapes enabled for real-time on-device blink & head-pose liveness.
 */
export async function getFaceLandmarker(): Promise<FaceLandmarker> {
  if (landmarkerPromise) return landmarkerPromise;

  landmarkerPromise = (async () => {
    const { FaceLandmarker: MpFaceLandmarker, FilesetResolver } = await import(
      '@mediapipe/tasks-vision'
    );

    let lastError: unknown = null;

    for (const wasmBasePath of WASM_CDN_URLS) {
      let vision;
      try {
        vision = wasmBasePath
          ? await FilesetResolver.forVisionTasks(wasmBasePath)
          : await FilesetResolver.forVisionTasks();
      } catch (err) {
        lastError = err;
        continue;
      }

      for (const modelAssetPath of LANDMARKER_MODEL_PATHS) {
        try {
          return await MpFaceLandmarker.createFromOptions(vision, {
            baseOptions: {
              modelAssetPath,
              delegate: 'CPU',
            },
            runningMode: 'VIDEO',
            numFaces: 2,
            minFaceDetectionConfidence: 0.58,
            minFacePresenceConfidence: 0.58,
            minTrackingConfidence: 0.5,
            outputFaceBlendshapes: true,
          });
        } catch (err) {
          lastError = err;
        }
      }
    }

    throw lastError instanceof Error
      ? lastError
      : new Error('Could not load live face verification model.');
  })().catch((err) => {
    landmarkerPromise = null;
    throw err;
  });

  return landmarkerPromise;
}

/** Pre-warms FaceLandmarker in the background so the live camera opens faster. */
export function preloadFaceLandmarker(): void {
  if (typeof window === 'undefined') return;
  void getFaceLandmarker().catch(() => {
    // Silent preload; errors surface only when user actually opens the camera.
  });
}

function getBlendshapeScore(result: FaceLandmarkerResult, name: string): number {
  const categories = result.faceBlendshapes?.[0]?.categories;
  if (!categories) return 0;
  for (let i = 0; i < categories.length; i++) {
    if (categories[i].categoryName === name) {
      return categories[i].score;
    }
  }
  return 0;
}

function computeLandmarkBounds(landmarks: NormalizedLandmark[]) {
  let minX = 1;
  let minY = 1;
  let maxX = 0;
  let maxY = 0;
  for (let i = 0; i < landmarks.length; i++) {
    const p = landmarks[i];
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }
  return { minX, minY, maxX, maxY };
}

interface QualitySample {
  meanBrightness: number;
  contrastStd: number;
  darkClipRatio: number;
  brightClipRatio: number;
  laplacianVariance: number;
}

/** Measures brightness, contrast, and Laplacian sharpness inside the normalized face box. */
function measureVideoFaceQuality(
  video: HTMLVideoElement,
  bounds: { minX: number; minY: number; maxX: number; maxY: number },
  scratchCanvas: HTMLCanvasElement
): QualitySample {
  const size = 96;
  if (scratchCanvas.width !== size || scratchCanvas.height !== size) {
    scratchCanvas.width = size;
    scratchCanvas.height = size;
  }
  const ctx = scratchCanvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) {
    return {
      meanBrightness: 128,
      contrastStd: 40,
      darkClipRatio: 0,
      brightClipRatio: 0,
      laplacianVariance: 90,
    };
  }

  const vw = video.videoWidth;
  const vh = video.videoHeight;
  const sx = Math.max(0, Math.floor(bounds.minX * vw));
  const sy = Math.max(0, Math.floor(bounds.minY * vh));
  const sw = Math.max(1, Math.min(vw - sx, Math.ceil((bounds.maxX - bounds.minX) * vw)));
  const sh = Math.max(1, Math.min(vh - sy, Math.ceil((bounds.maxY - bounds.minY) * vh)));

  ctx.drawImage(video, sx, sy, sw, sh, 0, 0, size, size);
  const { data } = ctx.getImageData(0, 0, size, size);

  const lum = new Float32Array(size * size);
  const cx = size / 2;
  const cy = size / 2;
  const r2Max = (size * 0.42) ** 2;

  let count = 0;
  let sum = 0;
  let sumSq = 0;
  let dark = 0;
  let bright = 0;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const idx = y * size + x;
      const p = idx * 4;
      const yVal = 0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2];
      lum[idx] = yVal;

      const dx = x - cx;
      const dy = y - cy;
      if (dx * dx + dy * dy <= r2Max) {
        count++;
        sum += yVal;
        sumSq += yVal * yVal;
        if (yVal < 26) dark++;
        if (yVal > 246) bright++;
      }
    }
  }

  const meanBrightness = count > 0 ? sum / count : 128;
  const contrastStd = Math.sqrt(
    count > 0 ? Math.max(0, sumSq / count - meanBrightness * meanBrightness) : 0
  );

  const margin = 12;
  let lapCount = 0;
  let lapSum = 0;
  let lapSumSq = 0;
  for (let y = margin; y < size - margin; y++) {
    for (let x = margin; x < size - margin; x++) {
      const idx = y * size + x;
      const lap =
        4 * lum[idx] -
        lum[idx - 1] -
        lum[idx + 1] -
        lum[idx - size] -
        lum[idx + size];
      lapCount++;
      lapSum += lap;
      lapSumSq += lap * lap;
    }
  }
  const lapMean = lapCount > 0 ? lapSum / lapCount : 0;
  const laplacianVariance =
    lapCount > 0 ? Math.max(0, lapSumSq / lapCount - lapMean * lapMean) : 0;

  return {
    meanBrightness,
    contrastStd,
    darkClipRatio: count > 0 ? dark / count : 0,
    brightClipRatio: count > 0 ? bright / count : 0,
    laplacianVariance,
  };
}

/**
 * Evaluates a single live webcam frame for framing, head pose, lighting,
 * sharpness, and blink score.
 */
export function evaluateLiveFrame(
  video: HTMLVideoElement,
  result: FaceLandmarkerResult,
  scratchCanvas: HTMLCanvasElement,
  measureQuality: boolean,
  lastQuality: { lightingOk: boolean; sharpnessOk: boolean; lightingMsg: string | null }
): FrameEvaluation {
  const faces = result.faceLandmarks ?? [];
  const faceCount = faces.length;

  if (faceCount === 0) {
    return {
      aligned: false,
      faceCount: 0,
      guidance: 'Position your face inside the oval',
      tone: 'neutral',
      blinkScore: 0,
      yawRatio: 0.5,
      lightingOk: false,
      sharpnessOk: false,
      bounds: null,
    };
  }

  if (faceCount > 1) {
    return {
      aligned: false,
      faceCount,
      guidance: 'Only one person in the frame, please',
      tone: 'warn',
      blinkScore: 0,
      yawRatio: 0.5,
      lightingOk: false,
      sharpnessOk: false,
      bounds: null,
    };
  }

  const lm = faces[0];
  const bounds = computeLandmarkBounds(lm);
  const boxW = bounds.maxX - bounds.minX;
  const boxH = bounds.maxY - bounds.minY;
  const centerX = (bounds.minX + bounds.maxX) / 2;
  const centerY = (bounds.minY + bounds.maxY) / 2;

  const blinkLeft = getBlendshapeScore(result, 'eyeBlinkLeft');
  const blinkRight = getBlendshapeScore(result, 'eyeBlinkRight');
  const blinkScore = Math.max((blinkLeft + blinkRight) / 2, Math.min(blinkLeft, blinkRight) * 1.1);

  // Compute yaw ratio from nose tip (1) between left (234) and right (454) cheek edges
  const nose = lm[1];
  const leftEdge = lm[234];
  const rightEdge = lm[454];
  const leftEye = lm[33];
  const rightEye = lm[263];

  const minCheekX = Math.min(leftEdge.x, rightEdge.x);
  const maxCheekX = Math.max(leftEdge.x, rightEdge.x);
  const cheekSpan = Math.max(0.001, maxCheekX - minCheekX);
  const yawRatio = (nose.x - minCheekX) / cheekSpan;

  const eyeDx = Math.abs(rightEye.x - leftEye.x) * video.videoWidth;
  const eyeDy = Math.abs(rightEye.y - leftEye.y) * video.videoHeight;
  const rollRatio = eyeDx > 1 ? eyeDy / eyeDx : 1;

  // Periodically sample lighting & sharpness to keep frame loop butter-smooth
  let lightingOk = lastQuality.lightingOk;
  let sharpnessOk = lastQuality.sharpnessOk;
  let lightingMsg = lastQuality.lightingMsg;

  if (measureQuality) {
    const q = measureVideoFaceQuality(video, bounds, scratchCanvas);
    if (q.meanBrightness < 34 || q.darkClipRatio > 0.55) {
      lightingOk = false;
      lightingMsg = 'Too dark — face a brighter light source';
    } else if (q.meanBrightness > 238 || q.brightClipRatio > 0.5) {
      lightingOk = false;
      lightingMsg = 'Too bright / glare — step away from harsh light';
    } else if (q.contrastStd < 12) {
      lightingOk = false;
      lightingMsg = 'Low contrast — use clearer lighting on your face';
    } else {
      lightingOk = true;
      lightingMsg = null;
    }
    sharpnessOk = q.laplacianVariance >= 14;
    lastQuality.lightingOk = lightingOk;
    lastQuality.sharpnessOk = sharpnessOk;
    lastQuality.lightingMsg = lightingMsg;
  }

  // Edge / size / centering / orientation checks
  if (
    bounds.minX < 0.03 ||
    bounds.maxX > 0.97 ||
    bounds.minY < 0.03 ||
    bounds.maxY > 0.97
  ) {
    return {
      aligned: false,
      faceCount: 1,
      guidance: 'Center your full face inside the oval',
      tone: 'warn',
      blinkScore,
      yawRatio,
      lightingOk,
      sharpnessOk,
      bounds,
    };
  }

  if (boxH < 0.24 || boxW < 0.16) {
    return {
      aligned: false,
      faceCount: 1,
      guidance: 'Move closer so your face fills the oval',
      tone: 'warn',
      blinkScore,
      yawRatio,
      lightingOk,
      sharpnessOk,
      bounds,
    };
  }

  if (boxH > 0.84 || boxW > 0.82) {
    return {
      aligned: false,
      faceCount: 1,
      guidance: 'Move slightly back from the camera',
      tone: 'warn',
      blinkScore,
      yawRatio,
      lightingOk,
      sharpnessOk,
      bounds,
    };
  }

  if (Math.abs(centerX - 0.5) > 0.19 || Math.abs(centerY - 0.47) > 0.2) {
    return {
      aligned: false,
      faceCount: 1,
      guidance: 'Center your face inside the oval',
      tone: 'warn',
      blinkScore,
      yawRatio,
      lightingOk,
      sharpnessOk,
      bounds,
    };
  }

  if (rollRatio > 0.28) {
    return {
      aligned: false,
      faceCount: 1,
      guidance: 'Keep your head upright and level',
      tone: 'warn',
      blinkScore,
      yawRatio,
      lightingOk,
      sharpnessOk,
      bounds,
    };
  }

  if (!lightingOk && lightingMsg) {
    return {
      aligned: false,
      faceCount: 1,
      guidance: lightingMsg,
      tone: 'warn',
      blinkScore,
      yawRatio,
      lightingOk,
      sharpnessOk,
      bounds,
    };
  }

  if (!sharpnessOk) {
    return {
      aligned: false,
      faceCount: 1,
      guidance: 'Hold steady — image looks blurry',
      tone: 'warn',
      blinkScore,
      yawRatio,
      lightingOk,
      sharpnessOk,
      bounds,
    };
  }

  const lookingStraight = yawRatio >= 0.34 && yawRatio <= 0.66;
  if (!lookingStraight) {
    return {
      aligned: false,
      faceCount: 1,
      guidance: 'Look straight into the camera',
      tone: 'warn',
      blinkScore,
      yawRatio,
      lightingOk,
      sharpnessOk,
      bounds,
    };
  }

  return {
    aligned: true,
    faceCount: 1,
    guidance: 'Face aligned',
    tone: 'good',
    blinkScore,
    yawRatio,
    lightingOk,
    sharpnessOk,
    bounds,
  };
}

/**
 * Captures a crisp, mirrored 4:5 (400x500) passport portrait directly from the
 * live webcam frame, centered cleanly around the verified face landmarks.
 */
export function capturePassportFromVideo(
  video: HTMLVideoElement,
  bounds: { minX: number; minY: number; maxX: number; maxY: number },
  method: 'blink' | 'head_turn'
): LiveSelfieResult {
  const vw = video.videoWidth;
  const vh = video.videoHeight;

  // Draw mirrored full frame first so saved selfie matches the natural mirror preview
  const fullCanvas = document.createElement('canvas');
  fullCanvas.width = vw;
  fullCanvas.height = vh;
  const fullCtx = fullCanvas.getContext('2d');
  if (!fullCtx) {
    throw new Error('Could not capture camera frame.');
  }
  fullCtx.translate(vw, 0);
  fullCtx.scale(-1, 1);
  fullCtx.drawImage(video, 0, 0, vw, vh);

  // Convert normalized bounds to mirrored pixel coordinates
  const faceMinX = (1 - bounds.maxX) * vw;
  const faceMaxX = (1 - bounds.minX) * vw;
  const faceMinY = bounds.minY * vh;
  const faceMaxY = bounds.maxY * vh;

  const faceW = Math.max(1, faceMaxX - faceMinX);
  const faceH = Math.max(1, faceMaxY - faceMinY);
  const faceCenterX = (faceMinX + faceMaxX) / 2;
  const faceCenterY = (faceMinY + faceMaxY) / 2;

  const targetW = 400;
  const targetH = 500;
  const targetRatio = targetW / targetH; // 0.8

  // Frame head + shoulders naturally (passport crop height ~2.05x face mesh height)
  let cropH = Math.max(faceH * 2.05, (faceW * 1.9) / targetRatio);
  let cropW = cropH * targetRatio;

  if (cropW > vw) {
    cropW = vw;
    cropH = cropW / targetRatio;
  }
  if (cropH > vh) {
    cropH = vh;
    cropW = cropH * targetRatio;
  }

  let sx = faceCenterX - cropW / 2;
  let sy = faceCenterY - cropH * 0.44;
  sx = Math.max(0, Math.min(vw - cropW, sx));
  sy = Math.max(0, Math.min(vh - cropH, sy));

  const outCanvas = document.createElement('canvas');
  outCanvas.width = targetW;
  outCanvas.height = targetH;
  const outCtx = outCanvas.getContext('2d');
  if (!outCtx) {
    throw new Error('Could not process captured selfie.');
  }
  outCtx.fillStyle = '#f3f6f4';
  outCtx.fillRect(0, 0, targetW, targetH);
  outCtx.drawImage(fullCanvas, sx, sy, cropW, cropH, 0, 0, targetW, targetH);

  const dataUrl = outCanvas.toDataURL('image/jpeg', 0.88);

  const checks: LiveSelfieCheckItem[] = [
    {
      id: 'liveness',
      label: 'Live camera',
      passed: true,
      detail: method === 'blink' ? 'Blink verified' : 'Head-turn verified',
    },
    {
      id: 'framing',
      label: 'Front & framed',
      passed: true,
      detail: 'Centered & upright',
    },
    {
      id: 'lighting',
      label: 'Lighting',
      passed: true,
      detail: 'Good lighting',
    },
    {
      id: 'sharpness',
      label: 'Sharpness',
      passed: true,
      detail: 'Sharp & clear',
    },
  ];

  return {
    dataUrl,
    method,
    summary: 'Live selfie verified & ready',
    checks,
  };
}
