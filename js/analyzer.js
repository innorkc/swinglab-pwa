/**
 * On-device MediaPipe Pose Landmarker analyzer optimized for iPhone (iOS Safari).
 * Uses IMAGE mode with offscreen canvas frame extraction so video seeking works reliably on iOS.
 */

const MEDIAPIPE_CDN = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.18';
const MODEL_URLS = {
  full: 'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_full/float16/1/pose_landmarker_full.task',
  heavy: 'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_heavy/float16/1/pose_landmarker_heavy.task'
};

let poseLandmarker = null;
let loadedModelType = null;
let loadPromise = null;

export async function initPoseLandmarker(onProgress, modelType = 'full') {
  const targetType = MODEL_URLS[modelType] ? modelType : 'full';
  if (poseLandmarker && loadedModelType === targetType) return poseLandmarker;
  if (loadPromise && loadedModelType === targetType) return loadPromise;

  if (poseLandmarker && loadedModelType !== targetType) {
    try { poseLandmarker.close(); } catch {}
    poseLandmarker = null;
  }

  loadedModelType = targetType;
  const modelUrl = MODEL_URLS[targetType];
  const modelLabel = targetType === 'heavy' ? 'Heavy 최고정밀' : 'Full 고정밀';

  loadPromise = (async () => {
    onProgress?.('MediaPipe 비전 엔진 로드 중...', 5);
    const vision = await import(`${MEDIAPIPE_CDN}/vision_bundle.mjs`);
    const { FilesetResolver, PoseLandmarker } = vision;

    onProgress?.('WASM 런타임 준비 중...', 12);
    const filesetResolver = await FilesetResolver.forVisionTasks(`${MEDIAPIPE_CDN}/wasm`);

    onProgress?.(`포즈 모델(${modelLabel}) 초기화 중...`, 18);
    // Try GPU first, gracefully fall back to CPU for older iOS Safari WebGL contexts
    // Slightly lower confidence floor (0.3) helps retain detections on blurry/low-res NASMO clips
    const commonOpts = {
      runningMode: 'IMAGE',
      numPoses: 1,
      minPoseDetectionConfidence: 0.3,
      minPosePresenceConfidence: 0.3,
      minTrackingConfidence: 0.3
    };
    try {
      poseLandmarker = await PoseLandmarker.createFromOptions(filesetResolver, {
        baseOptions: { modelAssetPath: modelUrl, delegate: 'GPU' },
        ...commonOpts
      });
    } catch (gpuErr) {
      console.warn('GPU delegate failed, falling back to CPU:', gpuErr);
      poseLandmarker = await PoseLandmarker.createFromOptions(filesetResolver, {
        baseOptions: { modelAssetPath: modelUrl, delegate: 'CPU' },
        ...commonOpts
      });
    }
    return poseLandmarker;
  })();

  try {
    return await loadPromise;
  } catch (err) {
    loadPromise = null;
    loadedModelType = null;
    throw err;
  }
}

function waitForEvent(el, eventName, timeoutMs = 4000) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        cleanup();
        resolve(); // Resolve on timeout so iOS Safari doesn't hang forever
      }
    }, timeoutMs);

    const onEvent = () => {
      if (!settled) {
        settled = true;
        cleanup();
        resolve();
      }
    };
    const onError = (e) => {
      if (!settled) {
        settled = true;
        cleanup();
        reject(e);
      }
    };
    const cleanup = () => {
      clearTimeout(timer);
      el.removeEventListener(eventName, onEvent);
      el.removeEventListener('error', onError);
    };
    el.addEventListener(eventName, onEvent, { once: true });
    el.addEventListener('error', onError, { once: true });
  });
}

async function seekVideo(video, timeSec) {
  const clamped = Math.max(0, Math.min(timeSec, Math.max(0, video.duration - 0.02)));
  if (Math.abs(video.currentTime - clamped) < 0.005) return;
  const p = waitForEvent(video, 'seeked', 2500);
  video.currentTime = clamped;
  await p;
}

/**
 * Analyze a video Blob/File frame-by-frame and return compact landmarks per frame.
 * @param {Blob|File} videoBlob
 * @param {object} options - { fps: 20, maxDuration: 8, onProgress }
 */
export async function analyzeVideoFile(videoBlob, options = {}) {
  const fps = Number(options.fps) || 30;
  // Allow up to ~6 seconds at chosen FPS (capped at 360 frames for mobile memory safety)
  const maxFrames = options.maxFrames || Math.min(360, Math.max(140, fps * 6));
  const modelType = options.poseModel || 'full';
  const onProgress = options.onProgress;

  const landmarker = await initPoseLandmarker(onProgress, modelType);

  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.setAttribute('playsinline', '');
  video.setAttribute('webkit-playsinline', '');
  video.preload = 'auto';

  const url = URL.createObjectURL(videoBlob);
  video.src = url;
  video.load();

  onProgress?.('영상 메타데이터 읽는 중...', 22);
  await waitForEvent(video, 'loadeddata', 6000);

  // iOS Safari primer: brief play/pause ensures frames decode cleanly on seek
  try {
    await video.play();
    video.pause();
  } catch {
    // Ignore autoplay restriction; user gesture already triggered analysis
  }

  const duration = video.duration || 3;
  const width = video.videoWidth || 480;
  const height = video.videoHeight || 640;

  // Normalize offscreen inference canvas to 512px width (upscales tiny low-res NASMO clips,
  // downscales 4K clips) and apply gentle contrast/brightness lift for dim screen-golf rooms.
  const targetW = 512;
  const targetH = Math.round((height / width) * targetW);
  const workCanvas = document.createElement('canvas');
  workCanvas.width = targetW;
  workCanvas.height = targetH;
  const ctx = workCanvas.getContext('2d', { willReadFrequently: true });
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';

  const totalDesired = Math.min(maxFrames, Math.max(12, Math.floor(duration * fps)));
  const dt = duration / totalDesired;

  const frames = [];
  for (let i = 0; i < totalDesired; i++) {
    const t = i * dt;
    await seekVideo(video, t);
    if ('filter' in ctx) {
      ctx.filter = 'contrast(1.18) brightness(1.08)';
    }
    ctx.drawImage(video, 0, 0, targetW, targetH);
    if ('filter' in ctx) {
      ctx.filter = 'none';
    }

    const res = landmarker.detect(workCanvas);
    const rawLm = res?.landmarks?.[0] || null;
    // Compress landmarks to 4 decimals for compact storage & Drive sync
    const landmarks = rawLm
      ? rawLm.map((p) => ({
          x: Math.round(p.x * 10000) / 10000,
          y: Math.round(p.y * 10000) / 10000,
          v: Math.round((p.visibility ?? 1) * 100) / 100
        }))
      : null;

    frames.push({ index: i, time: Math.round(t * 1000) / 1000, landmarks });

    const pct = 24 + Math.round(((i + 1) / totalDesired) * 70);
    onProgress?.(`관절 분석 중... (${i + 1}/${totalDesired} 프레임)`, pct);

    // Yield occasionally so iOS Safari UI stays responsive
    if (i % 5 === 0) {
      await new Promise((r) => setTimeout(r, 0));
    }
  }

  URL.revokeObjectURL(url);
  video.removeAttribute('src');
  video.load();

  return {
    duration: Math.round(duration * 1000) / 1000,
    width,
    height,
    fps: Math.round((totalDesired / duration) * 10) / 10,
    frames
  };
}
