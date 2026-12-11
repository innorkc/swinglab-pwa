/**
 * Dual-view (Face-On & Down-the-Line) golf swing phase detection,
 * automatic camera-angle classification, and quantitative biomechanics engine.
 */

export const LM = {
  NOSE: 0,
  L_EAR: 7,
  R_EAR: 8,
  L_SHOULDER: 11,
  R_SHOULDER: 12,
  L_ELBOW: 13,
  R_ELBOW: 14,
  L_WRIST: 15,
  R_WRIST: 16,
  L_HIP: 23,
  R_HIP: 24,
  L_KNEE: 25,
  R_KNEE: 26,
  L_ANKLE: 27,
  R_ANKLE: 28
};

/**
 * Compute true skull center (cervical pivot axis) from Left & Right Ear midpoint.
 * Unlike Nose (0), ear midpoint does NOT shift laterally when the golfer rotates their head!
 */
export function headCenter(lm) {
  const le = lm[LM.L_EAR];
  const re = lm[LM.R_EAR];
  if (le && re) {
    return { x: (le.x + re.x) / 2, y: (le.y + re.y) / 2 };
  }
  return lm[LM.NOSE];
}

function mid(a, b) {
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}

function dist(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function angleDeg(a, b, c) {
  const abx = a.x - b.x;
  const aby = a.y - b.y;
  const cbx = c.x - b.x;
  const cby = c.y - b.y;
  const dot = abx * cbx + aby * cby;
  const mag = Math.hypot(abx, aby) * Math.hypot(cbx, cby);
  if (mag < 1e-6) return 180;
  const cos = Math.max(-1, Math.min(1, dot / mag));
  return (Math.acos(cos) * 180) / Math.PI;
}

function round1(n) {
  return Math.round(n * 10) / 10;
}

/**
 * Build an occlusion-resistant, multi-frame gap-interpolated, smoothly filtered hand trajectory.
 * Prevents distorted/jagged hand paths when wrists pass behind the head, shoulders, or body.
 */
export function buildCleanHandPath(frames) {
  const n = frames.length;
  const pts = [];

  for (let i = 0; i < n; i++) {
    const lm = frames[i]?.landmarks;
    if (!lm || lm.length < 17) {
      pts.push(pts.length ? { ...pts[pts.length - 1], occluded: true } : { x: 0.5, y: 0.5, occluded: true });
      continue;
    }
    const lw = lm[LM.L_WRIST];
    const rw = lm[LM.R_WRIST];
    const lv = lw.v ?? 1;
    const rv = rw.v ?? 1;
    const wristDist = Math.hypot(lw.x - rw.x, lw.y - rw.y);
    const shWidth = Math.max(0.05, Math.hypot(lm[LM.L_SHOULDER].x - lm[LM.R_SHOULDER].x, lm[LM.L_SHOULDER].y - lm[LM.R_SHOULDER].y));

    let x, y;
    let occluded = false;

    // In golf, both hands grip the club together; if detected wrists split far apart (> 1.15x shoulder width),
    // one wrist is almost certainly hallucinated behind the body -> trust the higher-visibility wrist!
    if (wristDist > shWidth * 1.15) {
      if (lv >= rv && lv >= 0.4) {
        x = lw.x;
        y = lw.y;
      } else if (rv > lv && rv >= 0.4) {
        x = rw.x;
        y = rw.y;
      } else {
        x = (lw.x + rw.x) / 2;
        y = (lw.y + rw.y) / 2;
        occluded = true;
      }
    } else if (lv >= 0.5 && rv >= 0.5) {
      const wSum = lv + rv;
      x = (lw.x * lv + rw.x * rv) / wSum;
      y = (lw.y * lv + rw.y * rv) / wSum;
    } else if (lv >= 0.5) {
      x = lw.x;
      y = lw.y;
    } else if (rv >= 0.5) {
      x = rw.x;
      y = rw.y;
    } else {
      x = (lw.x + rw.x) / 2;
      y = (lw.y + rw.y) / 2;
      occluded = true;
    }

    pts.push({ x, y, occluded });
  }

  // 1. Multi-frame occluded gap interpolation (smoothly bridges hands hidden behind head/body)
  let i = 0;
  while (i < n) {
    if (!pts[i].occluded) {
      i++;
      continue;
    }
    const start = i;
    while (i < n && pts[i].occluded) i++;
    const end = i - 1;
    const prevIdx = start - 1;
    const nextIdx = i < n ? i : -1;

    if (prevIdx >= 0 && nextIdx >= 0 && end - start <= 18) {
      for (let k = start; k <= end; k++) {
        const t = (k - prevIdx) / (nextIdx - prevIdx);
        // Blend 75% smooth bridge + 25% raw hint so it follows the natural arc without collapsing inward
        const bx = pts[prevIdx].x * (1 - t) + pts[nextIdx].x * t;
        const by = pts[prevIdx].y * (1 - t) + pts[nextIdx].y * t;
        pts[k] = {
          x: bx * 0.78 + pts[k].x * 0.22,
          y: by * 0.78 + pts[k].y * 0.22,
          occluded: true
        };
      }
    }
  }

  // 2. Outlier spike rejection (2 passes)
  const maxStep = 0.11;
  for (let pass = 0; pass < 2; pass++) {
    for (let k = 1; k < n - 1; k++) {
      const prev = pts[k - 1];
      const cur = pts[k];
      const next = pts[k + 1];
      const dPrev = Math.hypot(cur.x - prev.x, cur.y - prev.y);
      const dNext = Math.hypot(cur.x - next.x, cur.y - next.y);
      const dSpan = Math.hypot(next.x - prev.x, next.y - prev.y);
      if ((dPrev > maxStep && dNext > maxStep) || (dPrev > 0.06 && dNext > 0.06 && dSpan < dPrev * 0.9)) {
        pts[k] = {
          x: (prev.x + next.x) / 2,
          y: (prev.y + next.y) / 2,
          occluded: cur.occluded
        };
      }
    }
  }

  // 3. 5-point Gaussian smoothing [0.12, 0.22, 0.32, 0.22, 0.12] for a clean, pro-grade hand arc
  return pts.map((p, idx) => {
    if (idx < 2 || idx > n - 3) {
      if (idx === 0 || idx === n - 1) return p;
      return {
        x: pts[idx - 1].x * 0.25 + p.x * 0.5 + pts[idx + 1].x * 0.25,
        y: pts[idx - 1].y * 0.25 + p.y * 0.5 + pts[idx + 1].y * 0.25,
        occluded: p.occluded
      };
    }
    return {
      x:
        pts[idx - 2].x * 0.12 +
        pts[idx - 1].x * 0.22 +
        p.x * 0.32 +
        pts[idx + 1].x * 0.22 +
        pts[idx + 2].x * 0.12,
      y:
        pts[idx - 2].y * 0.12 +
        pts[idx - 1].y * 0.22 +
        p.y * 0.32 +
        pts[idx + 1].y * 0.22 +
        pts[idx + 2].y * 0.12,
      occluded: p.occluded
    };
  });
}

/**
 * Fill missing frames and apply temporal stabilization across all golf-critical joints.
 */
function normalizeFrames(frames) {
  const validIndices = frames
    .map((f, i) => (f.landmarks && f.landmarks.length >= 29 ? i : -1))
    .filter((i) => i >= 0);

  if (validIndices.length < 6) {
    throw new Error('영상에서 골퍼의 관절을 충분히 인식하지 못했습니다. 전신이 잘 보이는 영상을 사용해 주세요.');
  }

  const filled = frames.map((f, i) => {
    if (f.landmarks && f.landmarks.length >= 29) {
      return { ...f, landmarks: f.landmarks.map((p) => ({ ...p })) };
    }
    // Linearly interpolate between nearest previous & next valid frames to avoid frozen skeleton
    let prevIdx = -1;
    let nextIdx = -1;
    for (const vi of validIndices) {
      if (vi < i) prevIdx = vi;
      else if (vi > i && nextIdx === -1) {
        nextIdx = vi;
        break;
      }
    }
    if (prevIdx >= 0 && nextIdx >= 0) {
      const t = (i - prevIdx) / (nextIdx - prevIdx);
      const a = frames[prevIdx].landmarks;
      const b = frames[nextIdx].landmarks;
      return {
        ...f,
        landmarks: a.map((pa, k) => ({
          x: Math.round((pa.x * (1 - t) + b[k].x * t) * 10000) / 10000,
          y: Math.round((pa.y * (1 - t) + b[k].y * t) * 10000) / 10000,
          v: 0.35
        }))
      };
    }
    const fallbackIdx = prevIdx >= 0 ? prevIdx : nextIdx;
    return { ...f, landmarks: frames[fallbackIdx].landmarks.map((p) => ({ ...p, v: Math.min(p.v ?? 0.5, 0.3) })) };
  });

  const keyJoints = Object.values(LM);
  const n = filled.length;

  for (const j of keyJoints) {
    const isWrist = j === LM.L_WRIST || j === LM.R_WRIST;
    const maxJump = isWrist ? 0.16 : 0.09;

    for (let i = 1; i < n - 1; i++) {
      const prev = filled[i - 1].landmarks[j];
      const cur = filled[i].landmarks[j];
      const next = filled[i + 1].landmarks[j];
      const dPrev = Math.hypot(cur.x - prev.x, cur.y - prev.y);
      const dNext = Math.hypot(cur.x - next.x, cur.y - next.y);
      const lowVis = (cur.v ?? 1) < 0.35 && (prev.v ?? 1) >= 0.45 && (next.v ?? 1) >= 0.45;

      if ((dPrev > maxJump && dNext > maxJump) || lowVis) {
        cur.x = Math.round(((prev.x + next.x) / 2) * 10000) / 10000;
        cur.y = Math.round(((prev.y + next.y) / 2) * 10000) / 10000;
      }
    }

    const origX = filled.map((f) => f.landmarks[j].x);
    const origY = filled.map((f) => f.landmarks[j].y);
    for (let i = 1; i < n - 1; i++) {
      const speed = Math.hypot(origX[i + 1] - origX[i - 1], origY[i + 1] - origY[i - 1]);
      const wCenter = speed > 0.08 ? 0.72 : 0.5;
      const wSide = (1 - wCenter) / 2;
      filled[i].landmarks[j].x =
        Math.round((origX[i - 1] * wSide + origX[i] * wCenter + origX[i + 1] * wSide) * 10000) / 10000;
      filled[i].landmarks[j].y =
        Math.round((origY[i - 1] * wSide + origY[i] * wCenter + origY[i + 1] * wSide) * 10000) / 10000;
    }
  }

  return filled;
}

/**
 * Automatically detect whether the video is Face-On (정면) or Down-the-Line (후면/DTL)
 * using horizontal shoulder/hip/stance widths relative to torso height at Address.
 */
export function detectCameraView(frames, addressIdx = 0) {
  const lm = frames[addressIdx]?.landmarks;
  if (!lm) return { viewType: 'face-on', confidence: 0.5 };

  const shMid = mid(lm[LM.L_SHOULDER], lm[LM.R_SHOULDER]);
  const hipMid = mid(lm[LM.L_HIP], lm[LM.R_HIP]);
  const wristMid = mid(lm[LM.L_WRIST], lm[LM.R_WRIST]);
  const torsoLen = Math.max(0.05, dist(shMid, hipMid));

  const shWidthX = Math.abs(lm[LM.L_SHOULDER].x - lm[LM.R_SHOULDER].x);
  const hipWidthX = Math.abs(lm[LM.L_HIP].x - lm[LM.R_HIP].x);
  const ankleWidthX = Math.abs(lm[LM.L_ANKLE].x - lm[LM.R_ANKLE].x);

  // In Face-On, shoulders/hips/ankles are spread horizontally across the frame.
  // In DTL (side/rear view), left & right joints overlap horizontally and hands/head extend forward.
  const spreadScore = (shWidthX + hipWidthX + ankleWidthX * 0.55) / torsoLen;
  const forwardReach = Math.abs(wristMid.x - hipMid.x) / torsoLen;
  const headOffset = Math.abs(lm[LM.NOSE].x - hipMid.x) / torsoLen;

  // Empirically: Face-On spreadScore ~ 1.15 - 2.3; DTL spreadScore ~ 0.15 - 0.75
  const isDtl = spreadScore < 0.88 && (spreadScore < 0.68 || forwardReach > 0.32 || headOffset > 0.28);

  return {
    viewType: isDtl ? 'dtl' : 'face-on',
    spreadScore: round1(spreadScore)
  };
}

function getClubGroup(club = '') {
  if (/드라이버|우드|유틸/.test(club)) return 'driver';
  if (/웨지/.test(club)) return 'wedge';
  return 'iron';
}

export function getClubGroupLabel(club = '') {
  const g = getClubGroup(club);
  if (g === 'driver') return '드라이버·우드 기준';
  if (g === 'wedge') return '웨지 기준';
  return '아이언 기준';
}

/**
 * Unified swing analysis entrypoint supporting both Face-On and Down-the-Line views,
 * with club-specific biomechanics evaluation thresholds.
 */
export function computeSwingMetrics(
  rawFrames,
  handedness = 'right',
  requestedView = 'auto',
  overridePhases = null,
  club = '미들아이언(7-8I)',
  aspect = 1
) {
  const frames = normalizeFrames(rawFrames);
  const safeAspect = Number.isFinite(aspect) && aspect > 0.2 && aspect < 5 ? aspect : 1;

  // Convert normalized [0..1] coords into true square-pixel metric space (x, y * aspect)
  // so angles (°) and vertical/horizontal distances (%) are 100% invariant across 9:16, 16:9, 4:3, 1:1 videos.
  // Original `frames` remain untouched for canvas overlay rendering.
  const metricFrames = frames.map((f) => ({
    ...f,
    landmarks: f.landmarks.map((p) => ({
      x: p.x,
      y: p.y * safeAspect,
      v: p.v
    }))
  }));

  const n = metricFrames.length;
  const cleanHands = buildCleanHandPath(metricFrames);
  const handX = cleanHands.map((p) => p.x);
  const handY = cleanHands.map((p) => p.y);

  const handSpeed = metricFrames.map((_, i) =>
    i === 0 ? 0 : Math.hypot(handX[i] - handX[i - 1], handY[i] - handY[i - 1])
  );

  // 1. Address frame: calmest frame in first 25% (or user override)
  let addressIdx = 0;
  if (overridePhases?.address != null) {
    addressIdx = Math.max(0, Math.min(n - 4, overridePhases.address));
  } else {
    const addrWindowEnd = Math.max(2, Math.floor(n * 0.25));
    let minSpd = Infinity;
    for (let i = 1; i <= addrWindowEnd; i++) {
      if (handSpeed[i] < minSpd) {
        minSpd = handSpeed[i];
        addressIdx = i;
      }
    }
  }

  const detected = detectCameraView(metricFrames, addressIdx);
  const viewType = requestedView === 'face-on' || requestedView === 'dtl' ? requestedView : detected.viewType;
  const clubGroup = getClubGroup(club);

  const result =
    viewType === 'dtl'
      ? computeDtlMetrics(metricFrames, addressIdx, handX, handY, handedness, detected.viewType === 'dtl', overridePhases, clubGroup)
      : computeFaceOnInternal(metricFrames, addressIdx, handX, handY, handedness, detected.viewType === 'face-on', overridePhases, clubGroup);

  // Return original [0..1] normalizedFrames for overlay rendering
  return { ...result, normalizedFrames: frames };
}

// Keep backward-compatible alias
export function computeFaceOnMetrics(rawFrames, handedness = 'right') {
  return computeSwingMetrics(rawFrames, handedness, 'face-on');
}

/**
 * Face-On (정면) phase detection & metrics.
 * Strictly requires Backswing Top to be on the trail (away-from-target) side BEFORE crossing into Finish.
 */
function computeFaceOnInternal(frames, addressIdx, handX, handY, handedness, autoDetected, overridePhases = null, clubGroup = 'iron') {
  const n = frames.length;
  const isRight = handedness !== 'left';
  const leadSh = isRight ? LM.L_SHOULDER : LM.R_SHOULDER;
  const trailSh = isRight ? LM.R_SHOULDER : LM.L_SHOULDER;
  const leadEl = isRight ? LM.L_ELBOW : LM.R_ELBOW;
  const leadWr = isRight ? LM.L_WRIST : LM.R_WRIST;

  const addrLm = frames[addressIdx].landmarks;
  const targetDir = addrLm[leadSh].x >= addrLm[trailSh].x ? 1 : -1;
  const refScale = Math.max(0.05, dist(addrLm[LM.L_SHOULDER], addrLm[LM.R_SHOULDER]));

  // Detect first crossing past address toward target AFTER a real backswing (prevents picking Finish as Top!)
  let backswingStarted = false;
  let maxBackMove = 0;
  let topSearchEnd = Math.min(n - 3, Math.floor(n * 0.8));

  for (let i = addressIdx + 1; i < n - 2; i++) {
    const backMove = ((handX[addressIdx] - handX[i]) * targetDir) / refScale;
    if (backMove > 0.25) {
      backswingStarted = true;
      if (backMove > maxBackMove) maxBackMove = backMove;
    }
    // Once hands return past address toward the target side after a backswing, downswing/follow-through has begun
    if (backswingStarted && maxBackMove > 0.35 && backMove < -0.1) {
      topSearchEnd = Math.max(addressIdx + 2, i - 1);
      break;
    }
  }

  let topIdx = overridePhases?.top != null ? Math.max(addressIdx + 1, Math.min(n - 3, overridePhases.top)) : addressIdx + 2;
  if (overridePhases?.top == null) {
    const topSearchStart = Math.min(topSearchEnd, addressIdx + 2);
    let bestTopScore = -Infinity;
    for (let i = topSearchStart; i <= topSearchEnd; i++) {
      const heightGain = (handY[addressIdx] - handY[i]) / refScale;
      const backMove = ((handX[addressIdx] - handX[i]) * targetDir) / refScale;
      // Strongly penalize target-side frames so Finish can never win,
      // but keep backMove weight tiny (0.12) so P3 mid-backswing never beats true P4 apex!
      const sidePenalty = backMove < 0 ? -5.0 : 0;
      const score = heightGain * 1.4 + Math.max(0, backMove) * 0.12 + sidePenalty;
      if (score > bestTopScore) {
        bestTopScore = score;
        topIdx = i;
      }
    }
    // Clubhead-lag turnaround refinement: stay on the apex plateau (within 3.5% of peak height)
    // up to the last frame right before hands begin accelerating downward.
    const peakY = handY[topIdx];
    const plateauTol = refScale * 0.04;
    while (
      topIdx + 1 <= topSearchEnd &&
      handY[topIdx + 1] - peakY <= plateauTol &&
      ((handX[addressIdx] - handX[topIdx + 1]) * targetDir) / refScale > 0
    ) {
      topIdx++;
    }
  }

  let startMoveIdx = addressIdx;
  const moveThresh = refScale * 0.14;
  for (let i = addressIdx; i < topIdx; i++) {
    if (Math.hypot(handX[i] - handX[addressIdx], handY[i] - handY[addressIdx]) > moveThresh) {
      startMoveIdx = Math.max(addressIdx, i - 1);
      break;
    }
  }

  const takeawayIdx =
    overridePhases?.takeaway != null
      ? Math.max(addressIdx + 1, Math.min(topIdx - 1, overridePhases.takeaway))
      : Math.min(topIdx - 1, Math.max(addressIdx + 1, Math.round(startMoveIdx + (topIdx - startMoveIdx) * 0.35)));

  const backswingTime = Math.max(0.15, frames[topIdx].time - frames[startMoveIdx].time);
  let impactIdx = overridePhases?.impact != null ? Math.max(topIdx + 1, Math.min(n - 2, overridePhases.impact)) : Math.min(n - 2, topIdx + 3);
  if (overridePhases?.impact == null) {
    // Use TIME-based search window (works accurately even with variable 20fps + 60fps timestamps!)
    const maxImpTime = frames[topIdx].time + Math.max(0.55, backswingTime * 0.95);
    const impSearchStart = Math.min(n - 2, topIdx + 2);
    let impSearchEnd = impSearchStart;
    while (impSearchEnd < n - 2 && frames[impSearchEnd].time <= maxImpTime) impSearchEnd++;

    // Find the bottom of the hand arc (max handY) after Top, refined by address-X crossing & forward speed
    let bestImpScore = -Infinity;
    for (let i = impSearchStart; i <= impSearchEnd; i++) {
      const dtStep = Math.max(0.01, frames[i].time - frames[i - 1].time);
      const fwdSpeed = ((handX[i] - handX[i - 1]) * targetDir) / (refScale * dtStep);
      const dyFromAddr = Math.abs(handY[i] - handY[addressIdx]) / refScale;
      const dxFromAddr = Math.abs(handX[i] - handX[addressIdx]) / refScale;
      const lowArc = (handY[i] - handY[topIdx]) / refScale;
      // Strongly prefer bottom of arc near address X & Y while moving toward target
      const score = lowArc * 1.4 - dyFromAddr * 1.5 - dxFromAddr * 1.2 + Math.min(4, Math.max(0, fwdSpeed)) * 0.35;
      if (score > bestImpScore) {
        bestImpScore = score;
        impactIdx = i;
      }
    }
  }

  // Follow-through (P8 Release): ~28%-45% of downswing time after Impact,
  // when hands reach hip/waist height and extend furthest toward the target.
  let followIdx =
    overridePhases?.follow != null
      ? Math.max(impactIdx + 1, Math.min(n - 1, overridePhases.follow))
      : Math.min(n - 1, impactIdx + 2);
  if (overridePhases?.follow == null) {
    const downDur = Math.max(0.12, frames[impactIdx].time - frames[topIdx].time);
    const minFolTime = frames[impactIdx].time + Math.max(0.035, downDur * 0.22);
    const maxFolTime = frames[impactIdx].time + Math.max(0.11, downDur * 0.48);
    const hipYAddr = (addrLm[LM.L_HIP].y + addrLm[LM.R_HIP].y) / 2;
    let bestFolScore = -Infinity;
    for (let i = impactIdx + 1; i < n; i++) {
      const t = frames[i].time;
      if (t < minFolTime) continue;
      if (t > maxFolTime) break;
      const extOut = ((handX[i] - handX[impactIdx]) * targetDir) / refScale;
      const distToWaist = Math.abs(handY[i] - hipYAddr) / refScale;
      const score = extOut * 1.1 - distToWaist * 1.2;
      if (score > bestFolScore) {
        bestFolScore = score;
        followIdx = i;
      }
    }
  }
  let finishIdx =
    overridePhases?.finish != null ? Math.max(followIdx, Math.min(n - 1, overridePhases.finish)) : n - 1;
  if (overridePhases?.finish == null) {
    let bestFinScore = -Infinity;
    for (let i = followIdx; i < n; i++) {
      const heightGain = (handY[addressIdx] - handY[i]) / refScale;
      const targetMove = ((handX[i] - handX[addressIdx]) * targetDir) / refScale;
      const score = heightGain * 1.0 + targetMove * 0.4;
      if (score > bestFinScore) {
        bestFinScore = score;
        finishIdx = i;
      }
    }
  }

  const phases = { address: addressIdx, takeaway: takeawayIdx, top: topIdx, impact: impactIdx, follow: followIdx, finish: finishIdx };

  const lmAddr = frames[addressIdx].landmarks;
  const lmTop = frames[topIdx].landmarks;
  const lmImp = frames[impactIdx].landmarks;
  const lmFol = frames[followIdx].landmarks;

  const headAddr = headCenter(lmAddr);
  const headTop = headCenter(lmTop);
  const headImp = headCenter(lmImp);

  const hipAddr = mid(lmAddr[LM.L_HIP], lmAddr[LM.R_HIP]);
  const hipTop = mid(lmTop[LM.L_HIP], lmTop[LM.R_HIP]);
  const hipImp = mid(lmImp[LM.L_HIP], lmImp[LM.R_HIP]);

  const shAddr = mid(lmAddr[LM.L_SHOULDER], lmAddr[LM.R_SHOULDER]);
  const shTop = mid(lmTop[LM.L_SHOULDER], lmTop[LM.R_SHOULDER]);
  const shImp = mid(lmImp[LM.L_SHOULDER], lmImp[LM.R_SHOULDER]);

  const spineTiltDeg = (hip, sh) => {
    const dxAway = (hip.x - sh.x) * targetDir;
    const dyUp = Math.max(0.01, hip.y - sh.y);
    return (Math.atan2(dxAway, dyUp) * 180) / Math.PI;
  };

  const headSwayTopPct = round1((((headTop.x - headAddr.x) * (-targetDir)) / refScale) * 100);
  const headDropImpactPct = round1(((headImp.y - headAddr.y) / refScale) * 100);
  const hipSwayTopPct = round1((((hipTop.x - hipAddr.x) * (-targetDir)) / refScale) * 100);
  const hipSlideImpactPct = round1((((hipImp.x - hipAddr.x) * targetDir) / refScale) * 100);
  const spineTiltAddr = round1(spineTiltDeg(hipAddr, shAddr));
  const spineTiltTop = round1(spineTiltDeg(hipTop, shTop));
  const spineTiltImpact = round1(spineTiltDeg(hipImp, shImp));
  const handFirstPct = round1((((handX[impactIdx] - handX[addressIdx]) * targetDir) / refScale) * 100);
  const leadArmImpactDeg = round1(angleDeg(lmImp[leadSh], lmImp[leadEl], lmImp[leadWr]));
  // Reference lead-arm full length from calm Address frame (shoulder -> wrist + elbow sum)
  const addrLeadReach = dist(lmAddr[leadSh], lmAddr[leadWr]);
  const addrLeadSegSum = dist(lmAddr[leadSh], lmAddr[leadEl]) + dist(lmAddr[leadEl], lmAddr[leadWr]);
  const fullLeadArmLen = Math.max(0.08, Math.max(addrLeadReach, addrLeadSegSum * 0.96));

  // Measure peak lead-arm extension across post-impact release zone (impact+1 .. followIdx),
  // cross-verified with Euclidean shoulder-to-wrist reach lower bound so dark clothing
  // elbow occlusion never produces a false chicken-wing angle.
  const calcVerifiedArmDeg = (flm) => {
    const rawDeg = angleDeg(flm[leadSh], flm[leadEl], flm[leadWr]);
    const reach = dist(flm[leadSh], flm[leadWr]);
    const reachRatio = Math.max(0, Math.min(0.995, reach / fullLeadArmLen));
    // Strict geometric lower bound: two segments of total length L spanning distance d
    // cannot form an interior angle smaller than 2 * asin(d / L).
    const geomFloorDeg = (2 * Math.asin(reachRatio) * 180) / Math.PI;
    return Math.max(rawDeg, geomFloorDeg);
  };

  let maxFollowArm = calcVerifiedArmDeg(lmFol);
  const relStart = Math.min(followIdx, impactIdx + 1);
  for (let i = relStart; i <= followIdx; i++) {
    const flm = frames[i]?.landmarks;
    if (!flm) continue;
    const deg = calcVerifiedArmDeg(flm);
    if (deg > maxFollowArm) maxFollowArm = deg;
  }
  const leadArmFollowDeg = round1(maxFollowArm);
  const backTime = Math.max(0.05, frames[topIdx].time - frames[startMoveIdx].time);
  const downTime = Math.max(0.05, frames[impactIdx].time - frames[topIdx].time);
  const tempoRatio = round1(backTime / downTime);

  const metrics = {
    viewType: 'face-on',
    targetDir,
    refScale: Math.round(refScale * 10000) / 10000,
    headSwayTopPct,
    headDropImpactPct,
    hipSwayTopPct,
    hipSlideImpactPct,
    spineTiltAddr,
    spineTiltTop,
    spineTiltImpact,
    handFirstPct,
    leadArmImpactDeg,
    leadArmFollowDeg,
    tempoRatio,
    backswingSec: round1(backTime),
    downswingSec: round1(downTime)
  };

  return {
    viewType: 'face-on',
    clubGroup,
    autoDetected,
    phases,
    metrics,
    evaluations: buildFaceOnEvaluations(metrics, clubGroup),
    normalizedFrames: frames
  };
}

/**
 * Down-the-Line (후면/DTL) phase detection & biomechanics metrics:
 * Early Extension (배치기), Spine Posture Retention, OTT vs Shallowing, Hand Depth, Head Forward/Drop.
 */
function computeDtlMetrics(frames, addressIdx, handX, handY, handedness, autoDetected, overridePhases = null, clubGroup = 'iron') {
  const n = frames.length;
  const addrLm = frames[addressIdx].landmarks;

  const hipAddr = mid(addrLm[LM.L_HIP], addrLm[LM.R_HIP]);
  const shAddr = mid(addrLm[LM.L_SHOULDER], addrLm[LM.R_SHOULDER]);
  const torsoScale = Math.max(0.06, dist(shAddr, hipAddr));

  // Facing direction (+1 if golfer faces right toward the ball, -1 if facing left)
  const facingDir = handX[addressIdx] >= hipAddr.x ? 1 : -1;

  // Top of Backswing (DTL): find the FIRST high-hand peak BEFORE hands drop back down for impact!
  // This guarantees Finish (the second high peak) is never confused with Backswing Top.
  let topIdx = overridePhases?.top != null ? Math.max(addressIdx + 1, Math.min(n - 3, overridePhases.top)) : addressIdx + 2;
  if (overridePhases?.top == null) {
    let peakReached = false;
    let peakHeight = 0;
    let bestTopScore = -Infinity;
    const searchLimit = Math.min(n - 3, Math.floor(n * 0.8));

    for (let i = addressIdx + 2; i <= searchLimit; i++) {
      const heightGain = (handY[addressIdx] - handY[i]) / torsoScale;
      const depthGain = ((handX[addressIdx] - handX[i]) * facingDir) / torsoScale;
      if (heightGain > 0.45) {
        peakReached = true;
        if (heightGain > peakHeight) peakHeight = heightGain;
      }
      // Once hands drop significantly from the first peak, downswing has started -> stop searching for Top
      if (peakReached && heightGain < peakHeight * 0.45) {
        break;
      }
      const score = heightGain * 1.4 + depthGain * 0.12;
      if (score > bestTopScore) {
        bestTopScore = score;
        topIdx = i;
      }
    }
    // Clubhead-lag turnaround refinement on DTL apex plateau
    const peakY = handY[topIdx];
    const plateauTol = torsoScale * 0.035;
    while (topIdx + 1 <= searchLimit && handY[topIdx + 1] - peakY <= plateauTol) {
      topIdx++;
    }
  }

  let startMoveIdx = addressIdx;
  const moveThresh = torsoScale * 0.1;
  for (let i = addressIdx; i < topIdx; i++) {
    if (Math.hypot(handX[i] - handX[addressIdx], handY[i] - handY[addressIdx]) > moveThresh) {
      startMoveIdx = Math.max(addressIdx, i - 1);
      break;
    }
  }

  const takeawayIdx =
    overridePhases?.takeaway != null
      ? Math.max(addressIdx + 1, Math.min(topIdx - 1, overridePhases.takeaway))
      : Math.min(topIdx - 1, Math.max(addressIdx + 1, Math.round(startMoveIdx + (topIdx - startMoveIdx) * 0.35)));

  // Impact (DTL): time-based search for bottom of hand arc (max handY) after Top
  const backswingTime = Math.max(0.15, frames[topIdx].time - frames[startMoveIdx].time);
  let impactIdx = overridePhases?.impact != null ? Math.max(topIdx + 1, Math.min(n - 2, overridePhases.impact)) : Math.min(n - 2, topIdx + 3);
  if (overridePhases?.impact == null) {
    const maxImpTime = frames[topIdx].time + Math.max(0.55, backswingTime * 0.95);
    const impSearchStart = Math.min(n - 2, topIdx + 2);
    let impSearchEnd = impSearchStart;
    while (impSearchEnd < n - 2 && frames[impSearchEnd].time <= maxImpTime) impSearchEnd++;

    let bestImpScore = -Infinity;
    for (let i = impSearchStart; i <= impSearchEnd; i++) {
      const dyFromAddr = Math.abs(handY[i] - handY[addressIdx]) / torsoScale;
      const lowArc = (handY[i] - handY[topIdx]) / torsoScale;
      const score = lowArc * 1.5 - dyFromAddr * 1.4;
      if (score > bestImpScore) {
        bestImpScore = score;
        impactIdx = i;
      }
    }
  }

  // Follow-through (P8 Release on DTL): ~22%-48% of downswing time after Impact at waist height
  let followIdx =
    overridePhases?.follow != null
      ? Math.max(impactIdx + 1, Math.min(n - 1, overridePhases.follow))
      : Math.min(n - 1, impactIdx + 2);
  if (overridePhases?.follow == null) {
    const downDur = Math.max(0.12, frames[impactIdx].time - frames[topIdx].time);
    const minFolTime = frames[impactIdx].time + Math.max(0.035, downDur * 0.22);
    const maxFolTime = frames[impactIdx].time + Math.max(0.11, downDur * 0.48);
    let bestFolScore = -Infinity;
    for (let i = impactIdx + 1; i < n; i++) {
      const t = frames[i].time;
      if (t < minFolTime) continue;
      if (t > maxFolTime) break;
      const distToWaist = Math.abs(handY[i] - hipAddr.y) / torsoScale;
      const score = -distToWaist;
      if (score > bestFolScore) {
        bestFolScore = score;
        followIdx = i;
      }
    }
  }
  let finishIdx =
    overridePhases?.finish != null ? Math.max(followIdx, Math.min(n - 1, overridePhases.finish)) : n - 1;
  if (overridePhases?.finish == null) {
    let bestFinScore = -Infinity;
    for (let i = followIdx; i < n; i++) {
      const heightGain = (handY[addressIdx] - handY[i]) / torsoScale;
      if (heightGain > bestFinScore) {
        bestFinScore = heightGain;
        finishIdx = i;
      }
    }
  }

  const phases = { address: addressIdx, takeaway: takeawayIdx, top: topIdx, impact: impactIdx, follow: followIdx, finish: finishIdx };

  const lmAddr = frames[addressIdx].landmarks;
  const lmImp = frames[impactIdx].landmarks;

  const headAddr = headCenter(lmAddr);
  const headImp = headCenter(lmImp);
  const hipImp = mid(lmImp[LM.L_HIP], lmImp[LM.R_HIP]);
  const shImp = mid(lmImp[LM.L_SHOULDER], lmImp[LM.R_SHOULDER]);

  // Forward bend posture angle from vertical (degrees; typical golf address 28° - 42°)
  const postureDeg = (hip, sh) => {
    const dxFwd = (sh.x - hip.x) * facingDir;
    const dyUp = Math.max(0.01, hip.y - sh.y);
    return (Math.atan2(dxFwd, dyUp) * 180) / Math.PI;
  };

  const spinePostureAddr = round1(postureDeg(hipAddr, shAddr));
  const spinePostureImpact = round1(postureDeg(hipImp, shImp));
  // Positive = stood up / lost posture (배치기·상체 들림)
  const spineLossDeg = round1(spinePostureAddr - spinePostureImpact);

  // 1. Early Extension (배치기): how far pelvis moved toward ball at impact (% of torso length)
  const earlyExtensionPct = round1((((hipImp.x - hipAddr.x) * facingDir) / torsoScale) * 100);

  // 2. OTT vs Shallowing: compare mid-downswing hand X vs mid-backswing hand X
  // Positive = hands shifted toward ball (Over-the-Top / 엎어침), Negative = dropped inside (Shallowing)
  const midBackIdx = Math.round((takeawayIdx + topIdx) / 2);
  const midDownIdx = Math.round((topIdx + impactIdx) / 2);
  const ottShiftPct = round1((((handX[midDownIdx] - handX[midBackIdx]) * facingDir) / torsoScale) * 100);

  // 3. Top Hand Depth: how far behind the trail hip/butt line hands reached at top (% of torso)
  const topHandDepthPct = round1((((hipAddr.x - handX[topIdx]) * facingDir) / torsoScale) * 100);

  // 4. Impact Hand Elevation: hands higher at impact than at address (% of torso; + = raised)
  const impactHandRisePct = round1(((handY[addressIdx] - handY[impactIdx]) / torsoScale) * 100);

  // 5. Head Forward / Back at Impact (+ = lunged toward ball)
  const headForwardPct = round1((((headImp.x - headAddr.x) * facingDir) / torsoScale) * 100);

  // 6. Head Up/Down at Impact (+ = dropped down, - = head up)
  const headDropImpactPct = round1(((headImp.y - headAddr.y) / torsoScale) * 100);

  // 7. Tempo Ratio
  const backTime = Math.max(0.05, frames[topIdx].time - frames[startMoveIdx].time);
  const downTime = Math.max(0.05, frames[impactIdx].time - frames[topIdx].time);
  const tempoRatio = round1(backTime / downTime);

  const metrics = {
    viewType: 'dtl',
    facingDir,
    refScale: Math.round(torsoScale * 10000) / 10000,
    earlyExtensionPct,
    spinePostureAddr,
    spinePostureImpact,
    spineLossDeg,
    ottShiftPct,
    topHandDepthPct,
    impactHandRisePct,
    headForwardPct,
    headDropImpactPct,
    tempoRatio,
    backswingSec: round1(backTime),
    downswingSec: round1(downTime)
  };

  return {
    viewType: 'dtl',
    clubGroup,
    autoDetected,
    phases,
    metrics,
    evaluations: buildDtlEvaluations(metrics, clubGroup),
    normalizedFrames: frames
  };
}

export function buildFaceOnEvaluations(m, clubGroup = 'iron') {
  const isDriver = clubGroup === 'driver';
  const isWedge = clubGroup === 'wedge';

  const swayGood = isWedge ? 10 : isDriver ? 16 : 14;
  const swayWarn = isWedge ? 18 : 24;

  const slideMin = isWedge ? 4 : isDriver ? 6 : 10;
  const slideMax = isWedge ? 24 : isDriver ? 28 : 32;

  const spineMin = isDriver ? 10 : 5;
  const spineMax = isDriver ? 28 : 22;

  const hfGood = isDriver ? -3 : isWedge ? 6 : 4;
  const hfWarn = isDriver ? -10 : isWedge ? 0 : -3;

  const tempoMin = isWedge ? 2.0 : 2.2;
  const tempoMax = isWedge ? 4.0 : 3.8;

  return [
    {
      key: 'headSwayTopPct',
      label: '머리 스웨이 (탑)',
      value: `${m.headSwayTopPct > 0 ? '+' : ''}${m.headSwayTopPct}%`,
      raw: m.headSwayTopPct,
      unit: '%',
      status: Math.abs(m.headSwayTopPct) <= swayGood ? 'good' : Math.abs(m.headSwayTopPct) <= swayWarn ? 'warn' : 'bad',
      note:
        m.headSwayTopPct > swayGood
          ? `백스윙 시 머리가 뒤로 밀림 (기준 ±${swayGood}% 이내)`
          : m.headSwayTopPct < -swayGood
          ? '백스윙 시 머리가 타겟 쪽으로 쏠림 (역피벗 주의)'
          : `안정적인 머리 축 유지 (기준 ±${swayGood}%)`
    },
    {
      key: 'headDropImpactPct',
      label: '머리 업다운 (임팩트)',
      value: `${m.headDropImpactPct > 0 ? '↓' : '↑'}${Math.abs(m.headDropImpactPct)}%`,
      raw: m.headDropImpactPct,
      unit: '%',
      status:
        m.headDropImpactPct >= -5 && m.headDropImpactPct <= 24
          ? 'good'
          : m.headDropImpactPct < -12 || m.headDropImpactPct > 34
          ? 'bad'
          : 'warn',
      note:
        m.headDropImpactPct < -5
          ? '임팩트 시 헤드업(상체 들림) 경향 — 탑핑/슬라이스 주의'
          : m.headDropImpactPct > 34
          ? '임팩트 시 머리가 과도하게 주저앉음 — 뒷땅 주의'
          : m.headDropImpactPct > 24
          ? '하강 폭이 다소 큼 (뒷땅이 잦다면 하강량 조절 권장)'
          : '자연스러운 임팩트 압축 및 높이 유지 (정상 ↓0~24%)'
    },
    {
      key: 'hipSlideImpactPct',
      label: '임팩트 체중 이동',
      value: `${m.hipSlideImpactPct > 0 ? '+' : ''}${m.hipSlideImpactPct}%`,
      raw: m.hipSlideImpactPct,
      unit: '%',
      status: m.hipSlideImpactPct >= slideMin && m.hipSlideImpactPct <= slideMax ? 'good' : m.hipSlideImpactPct < 2 ? 'bad' : 'warn',
      note:
        m.hipSlideImpactPct < slideMin
          ? `하체 체중 이동 부족 (권장 +${slideMin}~+${slideMax}%)`
          : m.hipSlideImpactPct > slideMax
          ? '골반이 타겟 쪽으로 과하게 밀림 (슬라이드 주의)'
          : `적절한 타겟 방향 체중 이동 (권장 +${slideMin}~+${slideMax}%)`
    },
    {
      key: 'spineTiltImpact',
      label: '척추 기울기 (임팩트)',
      value: `${m.spineTiltImpact}°`,
      raw: m.spineTiltImpact,
      unit: '°',
      status: m.spineTiltImpact >= spineMin && m.spineTiltImpact <= spineMax ? 'good' : m.spineTiltImpact < (isDriver ? 4 : 0) ? 'bad' : 'warn',
      note:
        m.spineTiltTop < -3
          ? `백스윙 탑 역피벗(${m.spineTiltTop}°) 감지`
          : m.spineTiltImpact < spineMin
          ? isDriver
            ? `드라이버 기준 상체가 타겟 쪽으로 덤빔 (권장 ${spineMin}~${spineMax}°)`
            : `상체가 타겟 쪽으로 덤비는 경향 (권장 ${spineMin}~${spineMax}°)`
          : `공 뒤에서 안정적인 임팩트 각도 (권장 ${spineMin}~${spineMax}°)`
    },
    {
      key: 'handFirstPct',
      label: '핸드퍼스트 (임팩트)',
      value: `${m.handFirstPct > 0 ? '+' : ''}${m.handFirstPct}%`,
      raw: m.handFirstPct,
      unit: '%',
      status: m.handFirstPct >= hfGood ? 'good' : m.handFirstPct >= hfWarn ? 'warn' : 'bad',
      note:
        m.handFirstPct < hfWarn
          ? '손이 공보다 뒤에 있음 (캐스팅/플리핑 경향)'
          : m.handFirstPct < hfGood
          ? `핸드퍼스트가 다소 약함 (기준 +${hfGood}% 이상)`
          : isDriver
          ? '드라이버 어퍼블로우에 적합한 정상 손 위치'
          : `손이 공을 리드하는 좋은 임팩트 (기준 +${hfGood}% 이상)`
    },
    {
      key: 'leadArmFollowDeg',
      label: '왼팔 펴짐 (팔로우스루)',
      value: `${m.leadArmFollowDeg}°`,
      raw: m.leadArmFollowDeg,
      unit: '°',
      status: m.leadArmFollowDeg >= 148 ? 'good' : m.leadArmFollowDeg >= 128 ? 'warn' : 'bad',
      note:
        m.leadArmFollowDeg < 128
          ? '치킨윙(왼팔 접힘) 경향 — 단, 훅그립 로테이션·2D 원근 착시 여부 함께 확인'
          : m.leadArmFollowDeg < 148
          ? '팔로우스루 왼팔 약간 접힘 (훅그립·몸통 회전 시 정상 범위 가능)'
          : '시원하게 뻗어지는 릴리스 아크'
    },
    {
      key: 'hipSwayTopPct',
      label: '백스윙 골반 스웨이',
      value: `${m.hipSwayTopPct > 0 ? '+' : ''}${m.hipSwayTopPct}%`,
      raw: m.hipSwayTopPct,
      unit: '%',
      status: Math.abs(m.hipSwayTopPct) <= (isWedge ? 12 : 16) ? 'good' : Math.abs(m.hipSwayTopPct) <= 26 ? 'warn' : 'bad',
      note: m.hipSwayTopPct > (isWedge ? 12 : 16) ? '백스윙 시 골반이 우측으로 밀림 (회전 대신 스웨이)' : '제자리에서 안정적인 골반 회전'
    },
    {
      key: 'tempoRatio',
      label: '스윙 템포 비율',
      value: `${m.tempoRatio} : 1`,
      raw: m.tempoRatio,
      unit: ':1',
      status: m.tempoRatio >= tempoMin && m.tempoRatio <= tempoMax ? 'good' : 'warn',
      note: `백스윙 ${m.backswingSec}s / 다운스윙 ${m.downswingSec}s (권장 2.5~3.5:1)`
    }
  ];
}

export function buildDtlEvaluations(m, clubGroup = 'iron') {
  const isDriver = clubGroup === 'driver';
  const isWedge = clubGroup === 'wedge';

  const eeGood = isDriver ? 12 : isWedge ? 9 : 10;
  const spineGood = isDriver ? 7 : 6;
  const depthMin = isDriver ? -8 : -5;

  return [
    {
      key: 'earlyExtensionPct',
      label: '배치기 (얼리 익스텐션)',
      value: `${m.earlyExtensionPct > 0 ? '+' : ''}${m.earlyExtensionPct}%`,
      raw: m.earlyExtensionPct,
      unit: '%',
      status: m.earlyExtensionPct <= eeGood ? 'good' : m.earlyExtensionPct <= eeGood + 10 ? 'warn' : 'bad',
      note:
        m.earlyExtensionPct > eeGood + 10
          ? '임팩트 시 골반이 공 쪽으로 크게 튀어나옴 (배치기 — 생크·푸시·훅 원인)'
          : m.earlyExtensionPct > eeGood
          ? `골반이 약간 앞으로 밀림 (기준 ${eeGood}% 이하)`
          : `어드레스 엉덩이 선을 잘 유지 (기준 ${eeGood}% 이하)`
    },
    {
      key: 'spineLossDeg',
      label: '척추 숙임 각도 변화',
      value: `${m.spineLossDeg > 0 ? '↑' : '↓'}${Math.abs(m.spineLossDeg)}°`,
      raw: m.spineLossDeg,
      unit: '°',
      status: Math.abs(m.spineLossDeg) <= spineGood ? 'good' : Math.abs(m.spineLossDeg) <= 12 ? 'warn' : 'bad',
      note:
        m.spineLossDeg > spineGood
          ? `어드레스(${m.spinePostureAddr}°) 대비 임팩트(${m.spinePostureImpact}°) 상체 들림`
          : `전경각 안정 유지 (어드레스 ${m.spinePostureAddr}° → 임팩트 ${m.spinePostureImpact}°)`
    },
    {
      key: 'ottShiftPct',
      label: '엎어침(OTT) vs 샬로잉',
      value: `${m.ottShiftPct > 0 ? '+' : ''}${m.ottShiftPct}%`,
      raw: m.ottShiftPct,
      unit: '%',
      status: m.ottShiftPct <= 8 ? 'good' : m.ottShiftPct <= 18 ? 'warn' : 'bad',
      note:
        m.ottShiftPct > 12
          ? '다운스윙 시 손이 바깥(공 쪽)으로 엎어짐 (아웃-인 슬라이스/풀 원인)'
          : m.ottShiftPct < -5
          ? '백스윙보다 안쪽으로 떨어지는 좋은 샬로잉 궤도'
          : '백스윙과 유사한 안정적 온플레인 다운스윙'
    },
    {
      key: 'topHandDepthPct',
      label: '백스윙 탑 손 깊이',
      value: `${m.topHandDepthPct > 0 ? '+' : ''}${m.topHandDepthPct}%`,
      raw: m.topHandDepthPct,
      unit: '%',
      status: m.topHandDepthPct >= depthMin && m.topHandDepthPct <= 38 ? 'good' : 'warn',
      note:
        m.topHandDepthPct < depthMin
          ? '탑에서 손이 몸 앞쪽에 있음 (깊이 부족 — 가파른 다운스윙 유발)'
          : '충분한 어깨 회전으로 확보된 탑 손 깊이'
    },
    {
      key: 'impactHandRisePct',
      label: '임팩트 손 들림',
      value: `${m.impactHandRisePct > 0 ? '+' : ''}${m.impactHandRisePct}%`,
      raw: m.impactHandRisePct,
      unit: '%',
      status: m.impactHandRisePct <= (isDriver ? 15 : 12) ? 'good' : m.impactHandRisePct <= 22 ? 'warn' : 'bad',
      note:
        m.impactHandRisePct > 18
          ? '임팩트 시 손이 어드레스보다 많이 들림 (토우 히트·슬라이스 주의)'
          : '어드레스 손 높이에 가깝게 복귀'
    },
    {
      key: 'headForwardPct',
      label: '머리 앞뒤 움직임',
      value: `${m.headForwardPct > 0 ? '+' : ''}${m.headForwardPct}%`,
      raw: m.headForwardPct,
      unit: '%',
      status: Math.abs(m.headForwardPct) <= 10 ? 'good' : Math.abs(m.headForwardPct) <= 18 ? 'warn' : 'bad',
      note:
        m.headForwardPct > 10
          ? '다운스윙 시 머리가 공 쪽으로 쏠림'
          : m.headForwardPct < -10
          ? '임팩트 시 머리가 뒤로 빠짐'
          : '전후 흔들림 없이 안정적인 머리 위치'
    },
    {
      key: 'headDropImpactPct',
      label: '머리 업다운 (임팩트)',
      value: `${m.headDropImpactPct > 0 ? '↓' : '↑'}${Math.abs(m.headDropImpactPct)}%`,
      raw: m.headDropImpactPct,
      unit: '%',
      status:
        m.headDropImpactPct >= -5 && m.headDropImpactPct <= 24
          ? 'good'
          : m.headDropImpactPct < -12 || m.headDropImpactPct > 34
          ? 'bad'
          : 'warn',
      note:
        m.headDropImpactPct < -5
          ? '임팩트 시 헤드업 경향 — 상체 들림 주의'
          : m.headDropImpactPct > 34
          ? '임팩트 시 머리 과도한 하강 — 뒷땅 주의'
          : m.headDropImpactPct > 24
          ? '하강 폭이 다소 큼 (뒷땅 시 체크)'
          : '자연스러운 임팩트 압축 및 높이 유지 (정상 ↓0~24%)'
    },
    {
      key: 'tempoRatio',
      label: '스윙 템포 비율',
      value: `${m.tempoRatio} : 1`,
      raw: m.tempoRatio,
      unit: ':1',
      status: m.tempoRatio >= 2.2 && m.tempoRatio <= 3.8 ? 'good' : 'warn',
      note: `백스윙 ${m.backswingSec}s / 다운스윙 ${m.downswingSec}s (권장 2.5~3.5:1)`
    }
  ];
}

export function getPhaseLabel(frameIdx, phases) {
  if (!phases) return '';
  if (frameIdx <= phases.address) return '어드레스';
  if (frameIdx < phases.top) return frameIdx <= phases.takeaway + 1 ? '테이크백' : '백스윙';
  if (frameIdx === phases.top) return '백스윙 탑';
  if (frameIdx < phases.impact) return '다운스윙';
  if (frameIdx === phases.impact) return '임팩트';
  if (frameIdx <= phases.follow) return '팔로우스루';
  return '피니시';
}
