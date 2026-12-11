/**
 * SwingLab main application controller.
 */

import { analyzeVideoFile } from './analyzer.js?v=101';
import { computeSwingMetrics, getPhaseLabel, getClubGroupLabel } from './metrics.js?v=133';
import { drawSwingOverlay } from './overlay.js?v=114';
import { SwingComparator } from './compare.js?v=114';
import {
  loadSettings,
  saveSettings,
  saveSwingRecord,
  getAllSwings,
  getSwingById,
  getVideoBlob,
  saveVideoBlob,
  deleteSwing,
  exportAllSwingsJson,
  importSwingsJson
} from './storage.js?v=103';
import {
  isDriveConnected,
  requestDriveAuth,
  uploadSwingToDrive,
  syncAllWithDrive,
  downloadVideoFromDrive
} from './gdrive.js?v=101';
import {
  requestAiCoaching,
  fetchAvailableGeminiModels,
  testGeminiConnection,
  cleanApiKey
} from './gemini.js?v=133';
import { DIAGRAMS } from './diagrams.js?v=130';
import { renderCorrectionGuide } from './correction.js?v=131';

const METRICS_VERSION = '1.2.0';

// --- App State ---
const state = {
  settings: loadSettings(),
  selectedFile: null,
  swings: [],
  currentSwing: null,
  currentVideoUrl: null,
  hasCurrentVideo: false,
  currentFrameIdx: 0,
  playing: false,
  playSpeed: 0.5,
  playTimer: null,
  coachingStyle: 'develop',
  overlays: {
    skeleton: true,
    headBox: true,
    spine: true,
    hipLine: true,
    handPath: true
  }
};

// --- DOM & Security Helpers ---
const $ = (id) => document.getElementById(id);
let comparator = null;
let isStageRendering = false;
let pendingStageRender = false;

function escapeHtml(val) {
  return String(val ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function safeDataImage(src) {
  return typeof src === 'string' && /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(src)
    ? src
    : '';
}

function showToast(msg, durationMs = 2600) {
  const el = $('toast');
  el.textContent = msg;
  el.classList.remove('hidden');
  clearTimeout(el._timer);
  el._timer = setTimeout(() => el.classList.add('hidden'), durationMs);
}

function appendDriveLog(msg) {
  const box = $('gdrive-log');
  box.classList.remove('hidden');
  const time = new Date().toLocaleTimeString('ko-KR', { hour12: false });
  box.textContent += `[${time}] ${msg}\n`;
  box.scrollTop = box.scrollHeight;
}

function updateDriveStatusUI() {
  const connected = isDriveConnected();
  $('drive-status-dot').classList.toggle('connected', connected);
  $('drive-status-text').textContent = connected ? 'Drive 연결됨' : 'Drive 미연결';
  $('settings-drive-badge').textContent = connected ? '연결됨' : '미연결';
  $('settings-drive-badge').classList.toggle('connected', connected);
  $('btn-gdrive-sync').disabled = !connected;
}

// --- Navigation ---
function switchTab(tabName) {
  document.querySelectorAll('.tab-panel').forEach((p) => {
    p.classList.toggle('active', p.id === `tab-${tabName}`);
  });
  document.querySelectorAll('.nav-item').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.tab === tabName);
  });

  if (tabName !== 'analyze') stopPlayback();
  if (tabName !== 'compare' && comparator) comparator.pause();
  if (tabName === 'library') renderLibrary();
  if (tabName === 'compare') refreshCompareSelectors();
}

// --- Keyframe Snapshot Capture ---
async function captureKeyframeSnapshots(videoBlob, width, height, frames, phases, viewType = 'face-on') {
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.setAttribute('playsinline', '');
  video.setAttribute('webkit-playsinline', '');
  video.preload = 'auto';

  const url = URL.createObjectURL(videoBlob);
  video.src = url;
  video.load();

  await new Promise((resolve) => {
    video.addEventListener('loadeddata', resolve, { once: true });
    setTimeout(resolve, 4000);
  });

  const w = 360;
  const h = Math.round(((height || 640) / (width || 480)) * w);
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');

  const keys = ['address', 'top', 'impact', 'follow'];
  const snapshots = {};

  for (const key of keys) {
    const idx = phases[key] ?? 0;
    const t = frames[idx]?.time ?? 0;
    await new Promise((resolve) => {
      const done = () => resolve();
      video.addEventListener('seeked', done, { once: true });
      setTimeout(done, 1000);
      video.currentTime = Math.max(0, Math.min(t, (video.duration || t) - 0.02));
    });

    ctx.fillStyle = '#05080b';
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(video, 0, 0, w, h);
    drawSwingOverlay(ctx, w, h, frames, idx, phases, {
      skeleton: true,
      headBox: true,
      spine: true,
      hipLine: true,
      handPath: true,
      viewType
    });
    snapshots[key] = canvas.toDataURL('image/jpeg', 0.76);
  }

  URL.revokeObjectURL(url);
  return snapshots;
}

// --- Analysis Flow ---
async function handleRunAnalysis() {
  if (!state.selectedFile) return;

  const btn = $('btn-run-analysis');
  const progWrap = $('analysis-progress');
  const progLabel = $('progress-label');
  const progPct = $('progress-pct');
  const progFill = $('progress-fill');

  btn.disabled = true;
  progWrap.classList.remove('hidden');

  const setProgress = (label, pct) => {
    progLabel.textContent = label;
    progPct.textContent = `${pct}%`;
    progFill.style.width = `${pct}%`;
  };

  try {
    const file = state.selectedFile;
    const handedness = $('input-handed').value;
    const requestedView = $('input-view').value || 'auto';
    const rawResult = await analyzeVideoFile(file, {
      fps: 60,
      poseModel: 'heavy',
      onProgress: setProgress
    });

    setProgress('촬영 각도 자동 판별 및 클럽별 지표 계산 중...', 95);
    const club = $('input-club').value;
    const aspect = (rawResult.height || 640) / (rawResult.width || 480);
    const { viewType, autoDetected, phases, metrics, evaluations, normalizedFrames } = computeSwingMetrics(
      rawResult.frames,
      handedness,
      requestedView,
      null,
      club,
      aspect
    );

    setProgress('핵심 4구간 스냅샷 생성 중...', 98);
    const keyframes = await captureKeyframeSnapshots(
      file,
      rawResult.width,
      rawResult.height,
      normalizedFrames,
      phases,
      viewType
    );

    const record = {
      id: `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      createdAt: Date.now(),
      updatedAt: Date.now(),
      fileName: file.name || 'nasmo.mp4',
      viewType,
      club: $('input-club').value,
      ballFlight: $('input-flight').value,
      quality: $('input-quality').value,
      distance: $('input-distance').value ? Number($('input-distance').value) : null,
      ballSpeed: $('input-ballspeed').value ? Number($('input-ballspeed').value) : null,
      handedness,
      memo: $('input-memo').value.trim(),
      duration: rawResult.duration,
      width: rawResult.width,
      height: rawResult.height,
      fps: rawResult.fps,
      frames: normalizedFrames,
      phases,
      metrics,
      evaluations,
      metricsVersion: METRICS_VERSION,
      keyframes,
      aiCoaching: null,
      driveJsonId: null,
      driveVideoId: null,
      syncedAt: null
    };

    await saveSwingRecord(record, file);
    state.swings = await getAllSwings();
    setProgress('분석 완료!', 100);

    await openSwingDetail(record.id);
    const viewKor = viewType === 'dtl' ? '후면(DTL)' : '정면(Face-On)';
    showToast(`${viewKor} 스윙으로 ${requestedView === 'auto' ? '자동 감지·' : ''}분석 완료!`);

    // Auto-upload to Google Drive if already signed in
    if (isDriveConnected()) {
      uploadCurrentToDrive(true);
    }
  } catch (err) {
    console.error(err);
    showToast(`분석 실패: ${err.message}`, 4500);
  } finally {
    btn.disabled = false;
    setTimeout(() => progWrap.classList.add('hidden'), 1000);
  }
}

// --- Detail View & Overlay Player ---
async function openSwingDetail(id) {
  stopPlayback();
  const swing = await getSwingById(id);
  if (!swing) return;

  state.currentSwing = swing;
  $('upload-form-body').classList.add('hidden');
  $('btn-new-upload').classList.remove('hidden');
  $('analysis-result').classList.remove('hidden');

  // Header metadata
  const dateStr = new Date(swing.createdAt).toLocaleDateString('ko-KR', {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
  });
  const viewType = swing.viewType || swing.metrics?.viewType || 'face-on';
  const viewLabel = viewType === 'dtl' ? '후면(DTL)' : '정면';
  $('res-title').textContent = `${swing.club} · ${swing.ballFlight}`;
  const parts = [viewLabel, dateStr];
  if (swing.distance) parts.push(`${swing.distance}m`);
  if (swing.ballSpeed) parts.push(`볼스피드 ${swing.ballSpeed}m/s`);
  if (swing.driveJsonId) parts.push('☁️ Drive 저장됨');
  $('res-meta').textContent = parts.join(' · ');

  $('metrics-heading').textContent = viewType === 'dtl' ? '후면(DTL) 스윙 정량 지표' : '정면(Face-On) 스윙 정량 지표';
  $('metrics-view-badge').textContent = `${getClubGroupLabel(swing.club)} 적용`;

  $('btn-toggle-star').textContent = swing.quality === 'good' ? '⭐' : '☆';

  // Attach video blob (or pull from Drive on demand if connected)
  if (state.currentVideoUrl) {
    URL.revokeObjectURL(state.currentVideoUrl);
    state.currentVideoUrl = null;
  }

  let blob = await getVideoBlob(swing.id);
  if (!blob && swing.driveVideoId && isDriveConnected()) {
    try {
      showToast('구글 드라이브에서 영상을 불러오는 중...');
      blob = await downloadVideoFromDrive(swing.driveVideoId);
      await saveVideoBlob(swing.id, blob, swing.fileName);
    } catch (e) {
      console.warn('Drive video download failed:', e);
    }
  }

  const videoEl = $('analysis-video');
  state.hasCurrentVideo = false;
  if (blob) {
    state.currentVideoUrl = URL.createObjectURL(blob);
    videoEl.src = state.currentVideoUrl;
    videoEl.load();
    await new Promise((resolve) => {
      videoEl.addEventListener('loadeddata', resolve, { once: true });
      setTimeout(resolve, 2500);
    });
    state.hasCurrentVideo = true;
  }

  // Setup slider & phase jump buttons
  const maxIdx = Math.max(0, swing.frames.length - 1);
  $('frame-slider').max = String(maxIdx);
  state.currentFrameIdx = swing.phases?.impact ?? 0;
  $('frame-slider').value = String(state.currentFrameIdx);

  renderPhaseJumpButtons(swing.phases);
  renderKeyframes(swing);
  renderMetrics(swing);
  renderAiCoaching(swing);

  await renderCurrentStageFrame();
  switchTab('analyze');
}

function renderPhaseJumpButtons(phases) {
  const row = $('phase-jump-row');
  const items = [
    ['address', '어드레스'],
    ['takeaway', '테이크백'],
    ['top', '백스윙 탑'],
    ['impact', '임팩트'],
    ['follow', '팔로우스루'],
    ['finish', '피니시']
  ];
  row.innerHTML = items
    .map(
      ([k, label]) =>
        `<button class="phase-btn" data-phase="${k}" data-idx="${phases[k] ?? 0}">${label}</button>`
    )
    .join('');

  row.querySelectorAll('.phase-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      stopPlayback();
      state.currentFrameIdx = Number(btn.dataset.idx);
      $('frame-slider').value = String(state.currentFrameIdx);
      renderCurrentStageFrame();
    });
  });
}

function renderKeyframes(swing) {
  const grid = $('keyframe-grid');
  const items = [
    ['address', '1. 어드레스'],
    ['top', '2. 백스윙 탑'],
    ['impact', '3. 임팩트'],
    ['follow', '4. 팔로우스루']
  ];
  grid.innerHTML = items
    .map(([key, title]) => {
      const src = safeDataImage(swing.keyframes?.[key]);
      const idx = Number(swing.phases?.[key]) || 0;
      const t = Number(swing.frames?.[idx]?.time) || 0;
      return `
        <div class="kf-item" data-idx="${idx}">
          ${src ? `<img src="${src}" alt="${escapeHtml(title)}" />` : ''}
          <div class="kf-caption">
            <span>${escapeHtml(title)}</span>
            <span>${t.toFixed(2)}s</span>
          </div>
        </div>`;
    })
    .join('');

  grid.querySelectorAll('.kf-item').forEach((card) => {
    card.addEventListener('click', () => {
      stopPlayback();
      state.currentFrameIdx = Number(card.dataset.idx);
      $('frame-slider').value = String(state.currentFrameIdx);
      renderCurrentStageFrame();
      $('analysis-canvas').scrollIntoView({ behavior: 'smooth', block: 'center' });
    });
  });
}

function renderMetrics(swing) {
  const grid = $('metrics-grid');
  const validStatus = new Set(['good', 'warn', 'bad']);
  grid.innerHTML = (swing.evaluations || [])
    .map((ev) => {
      const st = validStatus.has(ev.status) ? ev.status : 'warn';
      return `
      <div class="metric-card">
        <div class="metric-label">${escapeHtml(ev.label)}</div>
        <div class="metric-val status-${st}">${escapeHtml(ev.value)}</div>
        <div class="metric-note">${escapeHtml(ev.note)}</div>
      </div>`;
    })
    .join('');
}

function renderAiCoaching(swing) {
  const out = $('ai-output');
  if (swing.aiCoaching) {
    out.innerHTML = formatCoachingRich(swing.aiCoaching, swing);
    out.classList.remove('hidden');
    enhanceCoachingCompareCards(out, swing);
  } else {
    out.classList.add('hidden');
    out.innerHTML = '';
  }
}

async function enhanceCoachingCompareCards(container, swing) {
  const cards = container.querySelectorAll('.ai-compare-card');
  for (const card of cards) {
    const phaseKey = card.dataset.phase;
    const diagKey = card.dataset.diag;
    const origSrc = safeDataImage(swing?.keyframes?.[phaseKey]);
    const origImg = card.querySelector('.ai-orig-img');
    const guideImg = card.querySelector('.ai-guide-img');
    const diag = DIAGRAMS[diagKey];

    let guideSrc = origSrc;
    if (origSrc && guideImg) {
      try {
        guideSrc = await renderCorrectionGuide(origSrc, swing, phaseKey, diagKey);
        guideImg.src = guideSrc;
      } catch (e) {
        console.warn('Correction guide render failed:', e);
      }
    }

    const phaseTitles = {
      address: '어드레스',
      top: '백스윙 탑',
      impact: '임팩트',
      follow: '팔로우스루'
    };
    const titleBase = `${phaseTitles[phaseKey] || phaseKey} — ${diag?.title?.replace('목표 교정: ', '') || '목표 교정축'}`;
    const caption = diag?.caption || '';

    const leftCol = card.querySelector('.ai-compare-col[data-side="orig"]');
    const rightCol = card.querySelector('.ai-compare-col[data-side="guide"]');

    if (leftCol && origSrc) {
      leftCol.addEventListener('click', () => {
        openLightbox({
          title: titleBase,
          caption,
          origUrl: origSrc,
          guideUrl: guideSrc,
          initialMode: 'orig'
        });
      });
    }
    if (rightCol && guideSrc) {
      rightCol.addEventListener('click', () => {
        openLightbox({
          title: titleBase,
          caption,
          origUrl: origSrc,
          guideUrl: guideSrc,
          initialMode: 'guide'
        });
      });
    }
  }
}

// --- Full-Screen Zoomable Image Lightbox ---
const lbState = {
  scale: 1,
  tx: 0,
  ty: 0,
  origUrl: '',
  guideUrl: '',
  mode: 'guide',
  dragging: false,
  dragStartX: 0,
  dragStartY: 0,
  startTx: 0,
  startTy: 0,
  pinchStartDist: 0,
  pinchStartScale: 1,
  lastTapTime: 0
};

function applyLightboxTransform() {
  const img = $('lb-img');
  const valBtn = $('lb-zoom-reset');
  if (!img) return;
  if (lbState.scale <= 1.01) {
    lbState.scale = 1;
    lbState.tx = 0;
    lbState.ty = 0;
  } else {
    const maxPan = 260 * (lbState.scale - 1);
    lbState.tx = Math.max(-maxPan, Math.min(maxPan, lbState.tx));
    lbState.ty = Math.max(-maxPan, Math.min(maxPan, lbState.ty));
  }
  img.style.transform = `translate3d(${lbState.tx}px, ${lbState.ty}px, 0) scale(${lbState.scale})`;
  if (valBtn) valBtn.textContent = `${lbState.scale.toFixed(1)}x`;
}

function setLightboxMode(mode) {
  lbState.mode = mode;
  const img = $('lb-img');
  const src = mode === 'orig' ? lbState.origUrl : lbState.guideUrl || lbState.origUrl;
  if (img && src) img.src = src;
  $('lb-btn-orig')?.classList.toggle('active', mode === 'orig');
  $('lb-btn-guide')?.classList.toggle('active', mode === 'guide');
}

function openLightbox({ title = '스윙 사진 확대', caption = '', origUrl = '', guideUrl = '', initialMode = 'guide' }) {
  lbState.origUrl = origUrl;
  lbState.guideUrl = guideUrl || origUrl;
  lbState.scale = 1;
  lbState.tx = 0;
  lbState.ty = 0;

  $('lb-title').textContent = title;
  $('lb-caption').textContent = caption;
  const switchRow = $('lb-switch-row');
  if (origUrl && guideUrl && origUrl !== guideUrl) {
    switchRow.classList.remove('hidden');
  } else {
    switchRow.classList.add('hidden');
  }

  setLightboxMode(initialMode);
  applyLightboxTransform();
  $('img-lightbox').classList.remove('hidden');
  document.body.style.overflow = 'hidden';
}

function closeLightbox() {
  $('img-lightbox')?.classList.add('hidden');
  document.body.style.overflow = '';
}

function initLightbox() {
  const modal = $('img-lightbox');
  const stage = $('lb-stage');
  if (!modal || !stage) return;

  $('lb-close').addEventListener('click', closeLightbox);
  $('lb-btn-orig').addEventListener('click', () => setLightboxMode('orig'));
  $('lb-btn-guide').addEventListener('click', () => setLightboxMode('guide'));

  $('lb-zoom-in').addEventListener('click', () => {
    lbState.scale = Math.min(4.5, lbState.scale + 0.5);
    applyLightboxTransform();
  });
  $('lb-zoom-out').addEventListener('click', () => {
    lbState.scale = Math.max(1, lbState.scale - 0.5);
    applyLightboxTransform();
  });
  $('lb-zoom-reset').addEventListener('click', () => {
    lbState.scale = 1;
    lbState.tx = 0;
    lbState.ty = 0;
    applyLightboxTransform();
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !modal.classList.contains('hidden')) {
      closeLightbox();
    }
  });

  // Mouse wheel zoom (desktop)
  stage.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault();
      const delta = e.deltaY < 0 ? 0.3 : -0.3;
      lbState.scale = Math.max(1, Math.min(4.5, lbState.scale + delta));
      applyLightboxTransform();
    },
    { passive: false }
  );

  // Double-click zoom toggle (desktop)
  stage.addEventListener('dblclick', () => {
    lbState.scale = lbState.scale > 1.2 ? 1 : 2.5;
    lbState.tx = 0;
    lbState.ty = 0;
    applyLightboxTransform();
  });

  // Mouse drag pan (desktop)
  stage.addEventListener('mousedown', (e) => {
    if (lbState.scale <= 1) return;
    lbState.dragging = true;
    lbState.dragStartX = e.clientX;
    lbState.dragStartY = e.clientY;
    lbState.startTx = lbState.tx;
    lbState.startTy = lbState.ty;
  });
  window.addEventListener('mousemove', (e) => {
    if (!lbState.dragging) return;
    lbState.tx = lbState.startTx + (e.clientX - lbState.dragStartX);
    lbState.ty = lbState.startTy + (e.clientY - lbState.dragStartY);
    applyLightboxTransform();
  });
  window.addEventListener('mouseup', () => {
    lbState.dragging = false;
  });

  // Touch pinch-to-zoom, 1-finger pan, and double-tap zoom (iOS / Android)
  const touchDist = (t1, t2) => Math.hypot(t2.clientX - t1.clientX, t2.clientY - t1.clientY);

  stage.addEventListener(
    'touchstart',
    (e) => {
      if (e.touches.length === 2) {
        lbState.pinchStartDist = touchDist(e.touches[0], e.touches[1]);
        lbState.pinchStartScale = lbState.scale;
        lbState.dragging = false;
      } else if (e.touches.length === 1) {
        const now = Date.now();
        if (now - lbState.lastTapTime < 280) {
          lbState.scale = lbState.scale > 1.2 ? 1 : 2.5;
          lbState.tx = 0;
          lbState.ty = 0;
          applyLightboxTransform();
          lbState.lastTapTime = 0;
          return;
        }
        lbState.lastTapTime = now;
        if (lbState.scale > 1) {
          lbState.dragging = true;
          lbState.dragStartX = e.touches[0].clientX;
          lbState.dragStartY = e.touches[0].clientY;
          lbState.startTx = lbState.tx;
          lbState.startTy = lbState.ty;
        }
      }
    },
    { passive: true }
  );

  stage.addEventListener(
    'touchmove',
    (e) => {
      if (e.touches.length === 2 && lbState.pinchStartDist > 0) {
        e.preventDefault();
        const ratio = touchDist(e.touches[0], e.touches[1]) / lbState.pinchStartDist;
        lbState.scale = Math.max(1, Math.min(4.5, lbState.pinchStartScale * ratio));
        applyLightboxTransform();
      } else if (e.touches.length === 1 && lbState.dragging && lbState.scale > 1) {
        e.preventDefault();
        lbState.tx = lbState.startTx + (e.touches[0].clientX - lbState.dragStartX);
        lbState.ty = lbState.startTy + (e.touches[0].clientY - lbState.dragStartY);
        applyLightboxTransform();
      }
    },
    { passive: false }
  );

  stage.addEventListener('touchend', () => {
    lbState.dragging = false;
    lbState.pinchStartDist = 0;
  });
}

function formatCoachingRich(text, swing) {
  const esc = escapeHtml(text);
  const phaseTitles = {
    address: '어드레스',
    top: '백스윙 탑',
    impact: '임팩트',
    follow: '팔로우스루'
  };

  let html = esc
    .replace(/^###\s+(.+)$/gm, '<h4>$1</h4>')
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');

  // Render Side-by-Side: Left = My Swing Snapshot, Right = Personalized Axis Correction on My Photo
  html = html.replace(/\[\[COMPARE:(address|top|impact|follow):([a-z0-9_]+)\]\]/g, (_, phaseKey, diagKey) => {
    const src = safeDataImage(swing?.keyframes?.[phaseKey]);
    const diag = DIAGRAMS[diagKey];
    if (!diag || !src) return '';
    const leftPane = `<div class="ai-compare-col" data-side="orig"><div class="ai-compare-img-wrap"><img class="ai-orig-img" src="${src}" alt="${phaseTitles[phaseKey]}" /><span class="ai-zoom-hint">🔍 확대</span></div><div class="ai-compare-cap">📸 내 스윙 (${phaseTitles[phaseKey]})</div></div>`;
    const rightPane = `<div class="ai-compare-col" data-side="guide"><div class="ai-compare-img-wrap"><img class="ai-guide-img" src="${src}" alt="${escapeHtml(diag.title)}" /><span class="ai-zoom-hint">🔍 확대</span></div><div class="ai-compare-cap ideal">🎯 ${escapeHtml(diag.title.replace('목표 교정: ', ''))}</div><div class="ai-compare-sub">${escapeHtml(diag.caption)}</div></div>`;
    return `<div class="ai-compare-card" data-phase="${phaseKey}" data-diag="${diagKey}">${leftPane}${rightPane}</div>`;
  });

  // Backward compatibility if an older saved coaching has [[IMG:...]] or [[YT:...]]
  html = html.replace(/\[\[IMG:(address|top|impact|follow)\]\]/g, '');
  html = html.replace(/\[\[YT:[^\]]+\]\]/g, '');

  return html;
}

async function renderCurrentStageFrame() {
  if (isStageRendering) {
    pendingStageRender = true;
    return;
  }
  isStageRendering = true;

  try {
    do {
      pendingStageRender = false;
      const swing = state.currentSwing;
      if (!swing) break;

      const idx = Math.max(0, Math.min(swing.frames.length - 1, state.currentFrameIdx));
      const frame = swing.frames[idx];
      const canvas = $('analysis-canvas');
      const video = $('analysis-video');

      const w = Math.min(540, swing.width || 480);
      const h = Math.round(((swing.height || 640) / (swing.width || 480)) * w);
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }

      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#05080b';
      ctx.fillRect(0, 0, w, h);

      if (state.hasCurrentVideo && video.duration) {
        const targetT = Math.max(0, Math.min(frame.time, video.duration - 0.02));
        if (Math.abs(video.currentTime - targetT) > 0.008) {
          await new Promise((resolve) => {
            const done = () => resolve();
            video.addEventListener('seeked', done, { once: true });
            setTimeout(done, 400);
            video.currentTime = targetT;
          });
        }
        ctx.drawImage(video, 0, 0, w, h);
      }

      drawSwingOverlay(ctx, w, h, swing.frames, idx, swing.phases, {
        ...state.overlays,
        viewType: swing.viewType || swing.metrics?.viewType || 'face-on'
      });

      $('frame-counter').textContent = `프레임 ${idx + 1} / ${swing.frames.length}`;
      $('time-counter').textContent = `${(frame.time ?? 0).toFixed(2)}s`;
      $('current-phase-pill').textContent = getPhaseLabel(idx, swing.phases);

      document.querySelectorAll('#phase-jump-row .phase-btn').forEach((b) => {
        b.classList.toggle('active', Number(b.dataset.idx) === idx);
      });
    } while (pendingStageRender);
  } finally {
    isStageRendering = false;
  }
}

function startPlayback() {
  if (state.playing || !state.currentSwing) return;
  state.playing = true;
  $('btn-play-pause').textContent = '⏸';

  const step = async () => {
    if (!state.playing || !state.currentSwing) return;
    const frames = state.currentSwing.frames;
    const prevTime = frames[state.currentFrameIdx]?.time ?? 0;

    state.currentFrameIdx++;
    if (state.currentFrameIdx >= frames.length) {
      state.currentFrameIdx = 0;
    }
    const nextTime = frames[state.currentFrameIdx]?.time ?? 0;
    const realDtMs = state.currentFrameIdx === 0 ? 120 : Math.max(16, (nextTime - prevTime) * 1000);
    const delayMs = Math.max(20, Math.min(300, Math.round(realDtMs / state.playSpeed)));

    $('frame-slider').value = String(state.currentFrameIdx);
    await renderCurrentStageFrame();

    if (state.playing) {
      state.playTimer = setTimeout(step, delayMs);
    }
  };

  state.playTimer = setTimeout(step, 30);
}

function stopPlayback() {
  state.playing = false;
  $('btn-play-pause').textContent = '▶';
  if (state.playTimer) {
    clearTimeout(state.playTimer);
    state.playTimer = null;
  }
}

// --- AI Coaching Handler ---
async function handleRunAiCoaching() {
  const swing = state.currentSwing;
  if (!swing) return;

  const { aiMode, proxyUrl, accessCode, geminiKey, geminiModel } = state.settings;
  const effectiveMode = aiMode === 'proxy' && proxyUrl ? 'proxy' : geminiKey ? 'personal' : aiMode;

  if (effectiveMode === 'proxy' && (!proxyUrl || !accessCode)) {
    showToast('설정 탭에서 중계 서버 주소와 초대 비밀번호를 먼저 입력해 주세요.', 3200);
    switchTab('settings');
    return;
  }
  if (effectiveMode === 'personal' && !geminiKey) {
    showToast('설정 탭에서 Gemini API 키를 먼저 입력해 주세요.', 3200);
    switchTab('settings');
    return;
  }

  const curView = swing.viewType || swing.metrics?.viewType || 'face-on';
  const baseline = state.swings.find(
    (s) =>
      s.id !== swing.id &&
      s.club === swing.club &&
      s.quality === 'good' &&
      (s.viewType || s.metrics?.viewType || 'face-on') === curView
  );

  const coachingStyle = state.coachingStyle || 'develop';
  $('btn-run-ai').disabled = true;
  $('ai-loading').textContent =
    coachingStyle === 'fix'
      ? '🔧 문제점 집중 교정 관점으로 스윙과 구질을 분석 중...'
      : '✨ 현행 스윙 발전 관점으로 스윙과 구질을 분석 중...';
  $('ai-loading').classList.remove('hidden');

  try {
    const text = await requestAiCoaching({
      aiMode: effectiveMode,
      proxyUrl,
      accessCode,
      apiKey: geminiKey,
      model: geminiModel || 'gemini-4-hydrogen',
      coachingStyle,
      swing,
      baselineSwing: baseline || null,
      onStatus: (msg) => {
        $('ai-loading').textContent = msg;
      }
    });

    const styleTag =
      coachingStyle === 'fix'
        ? `### 🔧 문제점 집중 교정형 코칭 (${swing.club} · ${swing.ballFlight})`
        : `### ✨ 현행 스윙 발전형 코칭 (${swing.club} · ${swing.ballFlight})`;
    swing.aiCoaching = `${styleTag}\n\n${text}`;
    swing.aiCoachingStyle = coachingStyle;
    swing.updatedAt = Date.now();
    await saveSwingRecord(swing);
    state.swings = await getAllSwings();
    renderAiCoaching(swing);
    showToast(baseline ? '베스트 샷 비교 포함 AI 코칭 완료!' : 'AI 구질 코칭 완료!');
  } catch (err) {
    console.error(err);
    showToast(err.message, 4500);
  } finally {
    $('btn-run-ai').disabled = false;
    $('ai-loading').classList.add('hidden');
  }
}

// --- Library ---
async function renderLibrary() {
  state.swings = await getAllSwings();
  const clubF = $('filter-club').value;
  const qualF = $('filter-quality').value;

  const filtered = state.swings.filter((s) => {
    if (clubF !== 'all' && s.club !== clubF) return false;
    if (qualF !== 'all' && s.quality !== qualF) return false;
    return true;
  });

  const listEl = $('library-list');
  if (filtered.length === 0) {
    listEl.innerHTML = `<div class="empty-state">저장된 스윙이 없습니다. 분석 탭에서 나스모 영상을 올려보세요.</div>`;
    return;
  }

  listEl.innerHTML = filtered
    .map((s) => {
      const thumb = safeDataImage(s.keyframes?.impact || s.keyframes?.address);
      const dateStr = new Date(s.createdAt).toLocaleDateString('ko-KR', {
        month: 'short',
        day: 'numeric'
      });
      const qBadge =
        s.quality === 'good'
          ? '<span class="pill good">⭐ 베스트</span>'
          : s.quality === 'miss'
          ? '<span class="pill miss">미스</span>'
          : '';
      const vBadge =
        (s.viewType || s.metrics?.viewType) === 'dtl'
          ? '<span class="pill">후면</span>'
          : '<span class="pill">정면</span>';
      const cBadge = s.driveJsonId ? '<span class="pill cloud">☁️ Drive</span>' : '';
      const distTxt = s.distance ? `${escapeHtml(s.distance)}m` : '';
      const bsTxt = s.ballSpeed ? `${escapeHtml(s.ballSpeed)}m/s` : '';
      const metaSub = [dateStr, distTxt, bsTxt, `템포 ${escapeHtml(s.metrics?.tempoRatio ?? '-')}:1`]
        .filter(Boolean)
        .join(' · ');
      const safeId = escapeHtml(s.id);

      return `
        <div class="lib-item" data-id="${safeId}">
          ${thumb ? `<img class="lib-thumb" src="${thumb}" alt="impact" />` : `<div class="lib-thumb"></div>`}
          <div class="lib-info">
            <div class="lib-title">${escapeHtml(s.club)} · ${escapeHtml(s.ballFlight)}</div>
            <div class="lib-sub">${metaSub}</div>
            <div class="lib-badges">${vBadge}${qBadge}${cBadge}</div>
          </div>
          <button class="lib-del" data-del="${safeId}" title="삭제">✕</button>
        </div>`;
    })
    .join('');

  listEl.querySelectorAll('.lib-item').forEach((item) => {
    item.addEventListener('click', (e) => {
      if (e.target.closest('.lib-del')) return;
      openSwingDetail(item.dataset.id);
    });
  });

  listEl.querySelectorAll('.lib-del').forEach((btn) => {
    btn.addEventListener('click', async (e) => {
      e.stopPropagation();
      if (!confirm('이 스윙 기록을 기기에서 삭제할까요?')) return;
      await deleteSwing(btn.dataset.del);
      if (state.currentSwing?.id === btn.dataset.del) {
        state.currentSwing = null;
        $('analysis-result').classList.add('hidden');
        $('upload-form-body').classList.remove('hidden');
        $('btn-new-upload').classList.add('hidden');
      }
      renderLibrary();
      showToast('삭제되었습니다.');
    });
  });
}

// --- Compare ---
async function refreshCompareSelectors() {
  state.swings = await getAllSwings();
  const selA = $('compare-select-a');
  const selB = $('compare-select-b');

  if (state.swings.length < 2) {
    $('compare-empty').classList.remove('hidden');
    $('compare-body').classList.add('hidden');
    selA.innerHTML = '';
    selB.innerHTML = '';
    return;
  }

  $('compare-empty').classList.add('hidden');
  $('compare-body').classList.remove('hidden');

  const opts = state.swings
    .map((s) => {
      const star = s.quality === 'good' ? '⭐ ' : s.quality === 'miss' ? '⚠️ ' : '';
      const d = new Date(s.createdAt).toLocaleDateString('ko-KR', { month: 'numeric', day: 'numeric' });
      return `<option value="${escapeHtml(s.id)}">${star}${escapeHtml(s.club)} · ${escapeHtml(s.ballFlight)} (${escapeHtml(d)})</option>`;
    })
    .join('');

  selA.innerHTML = opts;
  selB.innerHTML = opts;

  // Smart default: A = Best shot (if any), B = latest Miss shot (if any)
  const good = state.swings.find((s) => s.quality === 'good');
  const miss = state.swings.find((s) => s.quality === 'miss' && s.id !== good?.id);
  selA.value = good ? good.id : state.swings[0].id;
  selB.value = miss ? miss.id : state.swings.find((s) => s.id !== selA.value)?.id || state.swings[1].id;

  await loadSelectedComparison();
}

async function loadSelectedComparison() {
  const a = state.swings.find((s) => s.id === $('compare-select-a').value);
  const b = state.swings.find((s) => s.id === $('compare-select-b').value);
  if (!a || !b) return;
  await comparator.loadPair(a, b);
}

// --- Google Drive Handlers ---
async function handleDriveConnect() {
  const clientId = $('setting-gdrive-client-id').value.trim();
  const folder = $('setting-gdrive-folder').value.trim() || 'SwingLab_NASMO';
  state.settings = saveSettings({ gdriveClientId: clientId, gdriveFolder: folder });

  try {
    await requestDriveAuth(clientId);
    updateDriveStatusUI();
    appendDriveLog(`Google 로그인 성공! 전용 폴더: ${folder}`);
    showToast('구글 드라이브가 연결되었습니다.');
  } catch (err) {
    appendDriveLog(`오류: ${err.message}`);
    showToast(err.message, 4000);
  }
}

async function handleDriveSyncAll() {
  if (!isDriveConnected()) {
    await handleDriveConnect();
    if (!isDriveConnected()) return;
  }
  try {
    showToast('구글 드라이브와 동기화 중...');
    const localSwings = await getAllSwings();
    const res = await syncAllWithDrive({
      folderName: state.settings.gdriveFolder || 'SwingLab_NASMO',
      localSwings,
      getVideoBlob,
      saveSwingRecord,
      onLog: appendDriveLog
    });
    state.swings = await getAllSwings();
    renderLibrary();
    showToast(`동기화 완료 (업로드 ${res.uploaded}, 불러오기 ${res.downloaded})`);
  } catch (err) {
    appendDriveLog(`동기화 오류: ${err.message}`);
    showToast(err.message, 4500);
  }
}

async function uploadCurrentToDrive(silent = false) {
  const swing = state.currentSwing;
  if (!swing) return;
  if (!isDriveConnected()) {
    if (!silent) {
      showToast('설정 탭에서 구글 드라이브를 먼저 연결해 주세요.');
      switchTab('settings');
    }
    return;
  }
  try {
    if (!silent) showToast('구글 드라이브에 저장 중...');
    const blob = await getVideoBlob(swing.id);
    const info = await uploadSwingToDrive(
      swing,
      blob,
      state.settings.gdriveFolder || 'SwingLab_NASMO',
      appendDriveLog
    );
    Object.assign(swing, info);
    await saveSwingRecord(swing);
    state.swings = await getAllSwings();
    if (!silent) showToast('구글 드라이브(SwingLab_NASMO) 저장 완료!');
    const meta = $('res-meta').textContent;
    if (!meta.includes('Drive')) $('res-meta').textContent = `${meta} · ☁️ Drive 저장됨`;
  } catch (err) {
    if (!silent) showToast(err.message, 4000);
  }
}

// --- Initialization ---
function updateAiModeUI(mode) {
  const isProxy = mode === 'proxy';
  $('ai-mode-proxy-fields').classList.toggle('hidden', !isProxy);
  $('ai-mode-personal-fields').classList.toggle('hidden', isProxy);
  $('btn-fetch-models').classList.toggle('hidden', isProxy);
}

function initSettingsUI() {
  $('setting-gdrive-client-id').value = state.settings.gdriveClientId || '';
  $('setting-gdrive-folder').value = state.settings.gdriveFolder || 'SwingLab_NASMO';

  const defaultProxy = 'https://swinglab-ai-proxy.innorkc.workers.dev';
  const savedProxy = state.settings.proxyUrl || defaultProxy;
  const initialMode = state.settings.aiMode || (state.settings.geminiKey ? 'personal' : 'proxy');
  $('setting-ai-mode').value = initialMode;
  $('setting-proxy-url').value = savedProxy;
  $('setting-access-code').value = state.settings.accessCode || '';
  $('setting-gemini-key').value = state.settings.geminiKey || '';
  updateAiModeUI(initialMode);

  const modelSel = $('setting-gemini-model');
  const savedModel = state.settings.geminiModel || 'gemini-4-hydrogen';
  if (![...modelSel.options].some((o) => o.value === savedModel)) {
    const opt = document.createElement('option');
    opt.value = savedModel;
    opt.textContent = savedModel;
    modelSel.prepend(opt);
  }
  modelSel.value = savedModel;
  updateDriveStatusUI();
}

function bindEvents() {
  // Bottom Nav
  document.querySelectorAll('.nav-item').forEach((btn) => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  });

  // Quick Drive button in header
  $('btn-drive-quick').addEventListener('click', () => {
    if (isDriveConnected()) handleDriveSyncAll();
    else switchTab('settings');
  });

  // Video file input (with 150MB memory safety guard for mobile browsers)
  $('video-input').addEventListener('change', (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 150 * 1024 * 1024) {
      showToast('영상 용량이 너무 큽니다(150MB 초과). 스윙 구간(3~8초)만 잘라서 올려주세요.', 4200);
      e.target.value = '';
      return;
    }
    state.selectedFile = file;
    $('file-label').textContent = `선택됨: ${file.name}`;
    $('dropzone').classList.add('has-file');
    $('btn-run-analysis').disabled = false;
  });

  $('btn-run-analysis').addEventListener('click', handleRunAnalysis);

  $('btn-new-upload').addEventListener('click', () => {
    stopPlayback();
    $('upload-form-body').classList.remove('hidden');
    $('btn-new-upload').classList.add('hidden');
    $('upload-card').scrollIntoView({ behavior: 'smooth' });
  });

  // Player controls
  $('btn-play-pause').addEventListener('click', () => {
    if (state.playing) stopPlayback();
    else startPlayback();
  });

  $('btn-step-prev').addEventListener('click', () => {
    stopPlayback();
    if (!state.currentSwing) return;
    state.currentFrameIdx = Math.max(0, state.currentFrameIdx - 1);
    $('frame-slider').value = String(state.currentFrameIdx);
    renderCurrentStageFrame();
  });

  $('btn-step-next').addEventListener('click', () => {
    stopPlayback();
    if (!state.currentSwing) return;
    state.currentFrameIdx = Math.min(state.currentSwing.frames.length - 1, state.currentFrameIdx + 1);
    $('frame-slider').value = String(state.currentFrameIdx);
    renderCurrentStageFrame();
  });

  $('frame-slider').addEventListener('input', (e) => {
    stopPlayback();
    state.currentFrameIdx = Number(e.target.value);
    renderCurrentStageFrame();
  });

  $('btn-speed').addEventListener('click', () => {
    const speeds = [0.25, 0.5, 1.0];
    const nextIdx = (speeds.indexOf(state.playSpeed) + 1) % speeds.length;
    state.playSpeed = speeds[nextIdx];
    $('btn-speed').textContent = `${state.playSpeed}x`;
    if (state.playing) {
      stopPlayback();
      startPlayback();
    }
  });

  // Manual phase pinning (instant metric + snapshot recalculation)
  const pinPhase = async (phaseKey, labelKor) => {
    const swing = state.currentSwing;
    if (!swing) return;
    stopPlayback();
    const lastIdx = swing.frames.length - 1;
    const nextOverride = {
      address: swing.phases.address,
      takeaway: swing.phases.takeaway,
      top: swing.phases.top,
      impact: swing.phases.impact,
      follow: swing.phases.follow,
      finish: swing.phases.finish,
      [phaseKey]: state.currentFrameIdx
    };
    // Keep chronological order valid across all 6 pinned phases
    if (phaseKey === 'address' && nextOverride.top <= nextOverride.address) {
      nextOverride.top = Math.min(lastIdx - 3, nextOverride.address + 3);
    }
    if (phaseKey === 'takeaway') {
      if (nextOverride.takeaway <= nextOverride.address) {
        nextOverride.takeaway = Math.min(lastIdx - 4, nextOverride.address + 1);
      }
      if (nextOverride.top <= nextOverride.takeaway) {
        nextOverride.top = Math.min(lastIdx - 3, nextOverride.takeaway + 2);
      }
    }
    if (phaseKey === 'top' && nextOverride.impact <= nextOverride.top) {
      nextOverride.impact = Math.min(lastIdx - 2, nextOverride.top + 3);
    }
    if (phaseKey === 'impact' && nextOverride.follow <= nextOverride.impact) {
      nextOverride.follow = Math.min(lastIdx, nextOverride.impact + 3);
    }
    if (phaseKey === 'follow') {
      if (nextOverride.follow <= nextOverride.impact) {
        nextOverride.follow = Math.min(lastIdx, nextOverride.impact + 1);
      }
      if (nextOverride.finish < nextOverride.follow) {
        nextOverride.finish = nextOverride.follow;
      }
    }
    if (phaseKey === 'finish' && nextOverride.finish < nextOverride.follow) {
      nextOverride.follow = Math.max(nextOverride.impact + 1, nextOverride.finish);
    }

    const viewType = swing.viewType || swing.metrics?.viewType || 'face-on';
    const aspect = (swing.height || 640) / (swing.width || 480);
    const recalculated = computeSwingMetrics(swing.frames, swing.handedness, viewType, nextOverride, swing.club, aspect);
    swing.phases = recalculated.phases;
    swing.metrics = recalculated.metrics;
    swing.evaluations = recalculated.evaluations;
    swing.metricsVersion = METRICS_VERSION;
    swing.updatedAt = Date.now();

    const blob = await getVideoBlob(swing.id);
    if (blob) {
      swing.keyframes = await captureKeyframeSnapshots(
        blob,
        swing.width,
        swing.height,
        swing.frames,
        swing.phases,
        viewType
      );
    }
    await saveSwingRecord(swing);
    state.swings = await getAllSwings();
    renderPhaseJumpButtons(swing.phases);
    renderKeyframes(swing);
    renderMetrics(swing);
    await renderCurrentStageFrame();
    showToast(`${labelKor} 구간이 보정되어 지표가 즉시 재계산되었습니다!`);
  };

  $('btn-pin-address').addEventListener('click', () => pinPhase('address', '어드레스'));
  $('btn-pin-takeaway').addEventListener('click', () => pinPhase('takeaway', '테이크백'));
  $('btn-pin-top').addEventListener('click', () => pinPhase('top', '백스윙 탑'));
  $('btn-pin-impact').addEventListener('click', () => pinPhase('impact', '임팩트'));
  $('btn-pin-follow').addEventListener('click', () => pinPhase('follow', '팔로우스루'));
  $('btn-pin-finish').addEventListener('click', () => pinPhase('finish', '피니시'));
  $('btn-pin-auto').addEventListener('click', async () => {
    const swing = state.currentSwing;
    if (!swing) return;
    stopPlayback();
    const viewType = swing.viewType || swing.metrics?.viewType || 'face-on';
    const aspect = (swing.height || 640) / (swing.width || 480);
    const recalculated = computeSwingMetrics(swing.frames, swing.handedness, viewType, null, swing.club, aspect);
    swing.phases = recalculated.phases;
    swing.metrics = recalculated.metrics;
    swing.evaluations = recalculated.evaluations;
    swing.metricsVersion = METRICS_VERSION;
    swing.updatedAt = Date.now();

    const blob = await getVideoBlob(swing.id);
    if (blob) {
      swing.keyframes = await captureKeyframeSnapshots(
        blob,
        swing.width,
        swing.height,
        swing.frames,
        swing.phases,
        viewType
      );
    }
    await saveSwingRecord(swing);
    state.swings = await getAllSwings();
    state.currentFrameIdx = swing.phases.impact ?? 0;
    $('frame-slider').value = String(state.currentFrameIdx);
    renderPhaseJumpButtons(swing.phases);
    renderKeyframes(swing);
    renderMetrics(swing);
    await renderCurrentStageFrame();
    showToast('🤖 최신 알고리즘으로 6구간과 지표를 자동 재분석했습니다!');
  });

  // Overlay toggles
  document.querySelectorAll('.overlay-toggles input[data-ov]').forEach((cb) => {
    cb.addEventListener('change', () => {
      state.overlays[cb.dataset.ov] = cb.checked;
      renderCurrentStageFrame();
    });
  });

  // Star toggle (Best Shot marker)
  $('btn-toggle-star').addEventListener('click', async () => {
    if (!state.currentSwing) return;
    state.currentSwing.quality = state.currentSwing.quality === 'good' ? 'normal' : 'good';
    state.currentSwing.updatedAt = Date.now();
    await saveSwingRecord(state.currentSwing);
    $('btn-toggle-star').textContent = state.currentSwing.quality === 'good' ? '⭐' : '☆';
    showToast(
      state.currentSwing.quality === 'good'
        ? '⭐ 베스트 기준 샷으로 지정되었습니다 (AI 코칭 시 자동 비교)'
        : '베스트 샷 지정이 해제되었습니다.'
    );
  });

  $('btn-upload-drive-one').addEventListener('click', () => uploadCurrentToDrive(false));
  $('btn-run-ai').addEventListener('click', handleRunAiCoaching);

  // Coaching style segmented toggle
  document.querySelectorAll('#coaching-style-group .seg-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.coachingStyle = btn.dataset.style || 'develop';
      document.querySelectorAll('#coaching-style-group .seg-btn').forEach((b) => {
        b.classList.toggle('active', b === btn);
      });
      $('ai-hint').innerHTML =
        state.coachingStyle === 'fix'
          ? '🔧 <strong>문제점 집중 교정</strong>: 미스 구질의 핵심 원인과 폼 교정 드릴을 직설적으로 제시합니다.'
          : '✨ <strong>현행 스윙 발전</strong>: 현재 강점을 살려 일관성·리듬을 높이는 실전 코칭을 제시합니다.';
    });
  });

  // Library filters & sync
  $('filter-club').addEventListener('change', renderLibrary);
  $('filter-quality').addEventListener('change', renderLibrary);
  $('btn-sync-library').addEventListener('click', handleDriveSyncAll);

  // Compare selectors
  $('compare-select-a').addEventListener('change', loadSelectedComparison);
  $('compare-select-b').addEventListener('change', loadSelectedComparison);

  // Settings
  $('btn-gdrive-connect').addEventListener('click', handleDriveConnect);
  $('btn-gdrive-sync').addEventListener('click', handleDriveSyncAll);

  // AI Mode toggle & auto-save
  $('setting-ai-mode').addEventListener('change', () => {
    const mode = $('setting-ai-mode').value;
    updateAiModeUI(mode);
    state.settings = saveSettings({ aiMode: mode });
  });

  $('setting-proxy-url').addEventListener('input', () => {
    const val = $('setting-proxy-url').value.trim();
    state.settings = saveSettings({ proxyUrl: val || 'https://swinglab-ai-proxy.innorkc.workers.dev' });
  });

  $('setting-access-code').addEventListener('input', () => {
    state.settings = saveSettings({ accessCode: $('setting-access-code').value.trim() });
  });

  $('btn-toggle-code-vis').addEventListener('click', () => {
    const inp = $('setting-access-code');
    const isHidden = inp.type === 'password';
    inp.type = isHidden ? 'text' : 'password';
    $('btn-toggle-code-vis').textContent = isHidden ? '🙈 숨기기' : '👁️ 보기';
  });

  // Auto-save Gemini key & model immediately on edit/change (prevents stale settings)
  $('setting-gemini-key').addEventListener('input', () => {
    const cleaned = cleanApiKey($('setting-gemini-key').value);
    state.settings = saveSettings({ geminiKey: cleaned });
  });

  $('setting-gemini-model').addEventListener('change', () => {
    state.settings = saveSettings({ geminiModel: $('setting-gemini-model').value });
    showToast(`모델 변경됨: ${state.settings.geminiModel}`);
  });

  $('btn-toggle-key-vis').addEventListener('click', () => {
    const inp = $('setting-gemini-key');
    const isHidden = inp.type === 'password';
    inp.type = isHidden ? 'text' : 'password';
    $('btn-toggle-key-vis').textContent = isHidden ? '🙈 키 숨기기' : '👁️ 키 보기';
  });

  $('btn-test-gemini').addEventListener('click', async () => {
    const aiMode = $('setting-ai-mode').value;
    const proxyUrl = $('setting-proxy-url').value.trim();
    const accessCode = $('setting-access-code').value.trim();
    const cleaned = cleanApiKey($('setting-gemini-key').value);
    $('setting-gemini-key').value = cleaned;
    const model = $('setting-gemini-model').value || 'gemini-4-hydrogen';
    state.settings = saveSettings({ aiMode, proxyUrl, accessCode, geminiKey: cleaned, geminiModel: model });

    const logEl = $('gemini-test-log');
    logEl.classList.remove('hidden');
    logEl.textContent = aiMode === 'proxy' ? '⏳ 중계 서버 및 초대 비밀번호 확인 중...' : '⏳ 무료 사용 가능한 최신 모델 자동 확인 중...';
    $('btn-test-gemini').disabled = true;

    try {
      const res = await testGeminiConnection({
        aiMode,
        proxyUrl,
        accessCode,
        apiKey: cleaned,
        model,
        autoFindFree: true
      });
      const sel = $('setting-gemini-model');
      if (![...sel.options].some((o) => o.value === res.modelUsed)) {
        const opt = document.createElement('option');
        opt.value = res.modelUsed;
        opt.textContent = `${res.modelUsed} (자동 확인됨)`;
        sel.prepend(opt);
      }
      sel.value = res.modelUsed;
      state.settings = saveSettings({ aiMode, proxyUrl, accessCode, geminiKey: cleaned, geminiModel: res.modelUsed });

      logEl.textContent = `✅ 연결 성공!\n• 경로: ${res.endpointUsed}\n• 모델: ${res.modelUsed}\n• 응답: ${res.text}\n이제 분석 탭에서 바로 AI 코칭을 받으실 수 있습니다.`;
      showToast(`✅ 연결 성공! (${res.modelUsed})`);
    } catch (err) {
      logEl.textContent = `❌ 연결 실패 상세 진단:\n${err.message}`;
      showToast('연결 실패 — 아래 상세 진단을 확인해 주세요.', 3500);
    } finally {
      $('btn-test-gemini').disabled = false;
    }
  });

  $('btn-fetch-models').addEventListener('click', async () => {
    const key = cleanApiKey($('setting-gemini-key').value);
    $('setting-gemini-key').value = key;
    const btn = $('btn-fetch-models');
    btn.disabled = true;
    btn.textContent = '불러오는 중...';
    try {
      const models = await fetchAvailableGeminiModels(key);
      if (models.length === 0) {
        showToast('사용 가능한 Gemini 모델을 찾지 못했습니다.');
        return;
      }
      const sel = $('setting-gemini-model');
      sel.innerHTML = models
        .map((m) => `<option value="${escapeHtml(m.id)}">${escapeHtml(m.id)} (${escapeHtml(m.displayName)})</option>`)
        .join('');
      const hasNeon = models.some((m) => m.id === 'gemini-4-neon');
      sel.value = hasNeon ? 'gemini-4-neon' : models[0].id;
      state.settings = saveSettings({ geminiKey: key, geminiModel: sel.value });
      showToast(`모델 ${models.length}개 로드 완료 (선택: ${sel.value})`);
    } catch (err) {
      showToast(err.message, 4000);
    } finally {
      btn.disabled = false;
      btn.textContent = '🔄 최신 모델 불러오기';
    }
  });

  $('btn-save-settings').addEventListener('click', () => {
    const cleanedKey = cleanApiKey($('setting-gemini-key').value);
    $('setting-gemini-key').value = cleanedKey;
    state.settings = saveSettings({
      gdriveClientId: $('setting-gdrive-client-id').value.trim(),
      gdriveFolder: $('setting-gdrive-folder').value.trim() || 'SwingLab_NASMO',
      aiMode: $('setting-ai-mode').value,
      proxyUrl: $('setting-proxy-url').value.trim(),
      accessCode: $('setting-access-code').value.trim(),
      geminiKey: cleanedKey,
      geminiModel: $('setting-gemini-model').value || 'gemini-4-hydrogen',
      poseModel: 'heavy',
      analysisFps: 60
    });
    showToast('설정이 저장되었습니다.');
  });

  $('btn-force-update').addEventListener('click', async () => {
    try {
      if ('caches' in window) {
        const keys = await caches.keys();
        await Promise.all(keys.map((k) => caches.delete(k)));
      }
      if ('serviceWorker' in navigator) {
        const regs = await navigator.serviceWorker.getRegistrations();
        await Promise.all(regs.map((r) => r.unregister()));
      }
    } catch {}
    window.location.href = `${window.location.pathname}?t=${Date.now()}`;
  });

  // Android / Chrome native PWA install prompt
  let deferredInstallPrompt = null;
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredInstallPrompt = e;
    $('btn-install-pwa').classList.remove('hidden');
  });

  $('btn-install-pwa').addEventListener('click', async () => {
    if (!deferredInstallPrompt) return;
    deferredInstallPrompt.prompt();
    const { outcome } = await deferredInstallPrompt.userChoice;
    deferredInstallPrompt = null;
    $('btn-install-pwa').classList.add('hidden');
    if (outcome === 'accepted') {
      showToast('SwingLab 앱이 홈 화면에 설치되었습니다!');
    }
  });

  window.addEventListener('appinstalled', () => {
    deferredInstallPrompt = null;
    $('btn-install-pwa').classList.add('hidden');
  });

  // JSON Export / Import
  $('btn-export-json').addEventListener('click', async () => {
    const json = await exportAllSwingsJson();
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `swinglab_backup_${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    showToast('JSON 백업 파일이 다운로드되었습니다.');
  });

  $('input-import-json').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const txt = await file.text();
      const count = await importSwingsJson(txt);
      state.swings = await getAllSwings();
      showToast(`${count}건의 스윙 기록을 복원했습니다.`);
    } catch (err) {
      showToast(err.message, 4000);
    }
    e.target.value = '';
  });
}

/**
 * Automatically upgrade all existing saved swings when the biomechanics engine updates,
 * preserving each swing's phases (including user-pinned frames) without re-running MediaPipe.
 */
async function autoUpgradeSavedSwings() {
  const swings = await getAllSwings();
  let upgraded = 0;

  for (const s of swings) {
    if (s.metricsVersion === METRICS_VERSION) continue;
    if (!Array.isArray(s.frames) || s.frames.length < 6) continue;
    try {
      const viewType = s.viewType || s.metrics?.viewType || 'face-on';
      const aspect = (s.height || 640) / (s.width || 480);
      const keepPhases = s.phases
        ? {
            address: s.phases.address,
            impact: s.phases.impact,
            finish: s.phases.finish
          }
        : null;
      const recalculated = computeSwingMetrics(
        s.frames,
        s.handedness || 'right',
        viewType,
        keepPhases,
        s.club || '미들아이언(7-8I)',
        aspect
      );
      s.phases = recalculated.phases;
      s.metrics = recalculated.metrics;
      s.evaluations = recalculated.evaluations;
      s.metricsVersion = METRICS_VERSION;
      s.updatedAt = Date.now();
      await saveSwingRecord(s);
      upgraded++;
    } catch (e) {
      console.warn('Auto-upgrade skipped for swing:', s.id, e);
    }
  }

  return upgraded;
}

async function bootstrap() {
  initSettingsUI();
  comparator = new SwingComparator({
    canvasA: $('compare-canvas-a'),
    canvasB: $('compare-canvas-b'),
    tagA: $('compare-tag-a'),
    tagB: $('compare-tag-b'),
    slider: $('cmp-slider'),
    playBtn: $('cmp-play-pause'),
    impactBtn: $('cmp-impact-btn'),
    offsetLabel: $('cmp-offset-label'),
    deltaTable: $('compare-delta-table')
  });

  bindEvents();
  initLightbox();
  const upgradedCount = await autoUpgradeSavedSwings();
  state.swings = await getAllSwings();
  if (upgradedCount > 0) {
    showToast(`기존 스윙 ${upgradedCount}건이 최신 분석 기준으로 자동 업데이트되었습니다!`, 3500);
  }

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }
}

bootstrap();
