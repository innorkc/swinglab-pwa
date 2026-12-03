/**
 * Face-On (정면) golf swing phase detection & quantitative biomechanics engine.
 * Works for both right-handed and left-handed golfers, automatically handling mirrored video.
 */

// MediaPipe Pose landmark indices
export const LM = {
  NOSE: 0,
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

function smoothSeries(arr, radius = 1) {
  return arr.map((_, i) => {
    let sum = 0;
    let count = 0;
    for (let k = -radius; k <= radius; k++) {
      const idx = i + k;
      if (idx >= 0 && idx < arr.length && arr[idx] != null) {
        sum += arr[idx];
        count++;
      }
    }
    return count ? sum / count : arr[i];
  });
}

/**
 * Build an occlusion-resistant, outlier-filtered, smoothed hand trajectory.
 * Prevents wild spikes when hands pass behind the head or torso in Face-On view.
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

    let x, y;
    let occluded = false;

    if (lv >= 0.45 && rv >= 0.45) {
      // Both wrists visible: confidence-weighted average
      const wSum = lv + rv;
      x = (lw.x * lv + rw.x * rv) / wSum;
      y = (lw.y * lv + rw.y * rv) / wSum;
    } else if (lv >= 0.45) {
      x = lw.x;
      y = lw.y;
    } else if (rv >= 0.45) {
      x = rw.x;
      y = rw.y;
    } else {
      // Both occluded (e.g. behind head): keep weighted avg but mark occluded for outlier check
      x = (lw.x + rw.x) / 2;
      y = (lw.y + rw.y) / 2;
      occluded = true;
    }

    pts.push({ x, y, occluded });
  }

  // Outlier spike rejection (2 passes): if a point jumps abnormally far from its neighbors, interpolate it
  const maxStep = 0.14;
  for (let pass = 0; pass < 2; pass++) {
    for (let i = 1; i < n - 1; i++) {
      const prev = pts[i - 1];
      const cur = pts[i];
      const next = pts[i + 1];
      const dPrev = Math.hypot(cur.x - prev.x, cur.y - prev.y);
      const dNext = Math.hypot(cur.x - next.x, cur.y - next.y);
      const dSpan = Math.hypot(next.x - prev.x, next.y - prev.y);

      if ((dPrev > maxStep && dNext > maxStep) || (cur.occluded && dPrev > 0.08 && dSpan < dPrev)) {
        pts[i] = {
          x: (prev.x + next.x) / 2,
          y: (prev.y + next.y) / 2,
          occluded: cur.occluded
        };
      }
    }
  }

  // Weighted smoothing pass (0.25, 0.5, 0.25)
  const smoothed = pts.map((p, i) => {
    if (i === 0 || i === n - 1) return p;
    return {
      x: pts[i - 1].x * 0.25 + p.x * 0.5 + pts[i + 1].x * 0.25,
      y: pts[i - 1].y * 0.25 + p.y * 0.5 + pts[i + 1].y * 0.25,
      occluded: p.occluded
    };
  });

  return smoothed;
}

function round1(n) {
  return Math.round(n * 10) / 10;
}

/**
 * Fill missing frames and apply temporal stabilization (outlier rejection + adaptive smoothing)
 * across all golf-critical joints so low-resolution / compressed NASMO videos stay accurate.
 */
function normalizeFrames(frames) {
  const validIndices = frames
    .map((f, i) => (f.landmarks && f.landmarks.length >= 29 ? i : -1))
    .filter((i) => i >= 0);

  if (validIndices.length < 6) {
    throw new Error('영상에서 골퍼의 관절을 충분히 인식하지 못했습니다. 전신이 잘 보이는 정면 영상을 사용해 주세요.');
  }

  const filled = frames.map((f, i) => {
    if (f.landmarks && f.landmarks.length >= 29) {
      return { ...f, landmarks: f.landmarks.map((p) => ({ ...p })) };
    }
    let nearest = validIndices[0];
    let bestD = Math.abs(i - nearest);
    for (const vi of validIndices) {
      const d = Math.abs(i - vi);
      if (d < bestD) {
        bestD = d;
        nearest = vi;
      }
    }
    return { ...f, landmarks: frames[nearest].landmarks.map((p) => ({ ...p, v: Math.min(p.v ?? 0.5, 0.3) })) };
  });

  // Temporal stabilization for all key joints (reduces jitter on blurry/low-res clips)
  const keyJoints = Object.values(LM);
  const n = filled.length;

  for (const j of keyJoints) {
    // 1. Reject single-frame outlier spikes & low-visibility glitches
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

    // 2. Speed-adaptive 3-point smoothing (stronger when still, lighter during fast downswing)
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
 * Compute swing phases and Face-On metrics from analyzed frame landmarks.
 */
export function computeFaceOnMetrics(rawFrames, handedness = 'right') {
  const frames = normalizeFrames(rawFrames);
  const n = frames.length;

  const isRight = handedness !== 'left';
  const leadSh = isRight ? LM.L_SHOULDER : LM.R_SHOULDER;
  const trailSh = isRight ? LM.R_SHOULDER : LM.L_SHOULDER;
  const leadEl = isRight ? LM.L_ELBOW : LM.R_ELBOW;
  const leadWr = isRight ? LM.L_WRIST : LM.R_WRIST;

  // Occlusion-resistant, smoothed hand midpoint trajectory
  const cleanHands = buildCleanHandPath(frames);
  const handX = cleanHands.map((p) => p.x);
  const handY = cleanHands.map((p) => p.y);

  // Hand speed per frame
  const handSpeed = frames.map((_, i) => {
    if (i === 0) return 0;
    return Math.hypot(handX[i] - handX[i - 1], handY[i] - handY[i - 1]);
  });

  // 1. Address frame: calmest frame in the first 25% of the video
  const addrWindowEnd = Math.max(2, Math.floor(n * 0.25));
  let addressIdx = 0;
  let minSpd = Infinity;
  for (let i = 1; i <= addrWindowEnd; i++) {
    if (handSpeed[i] < minSpd) {
      minSpd = handSpeed[i];
      addressIdx = i;
    }
  }

  const addrLm = frames[addressIdx].landmarks;
  // Auto-detect target direction (+1 or -1 in X) from lead vs trail shoulder at address
  const targetDir = addrLm[leadSh].x >= addrLm[trailSh].x ? 1 : -1;
  const refScale = Math.max(0.05, dist(addrLm[LM.L_SHOULDER], addrLm[LM.R_SHOULDER]));

  // 2. Top of Backswing: highest hands + away from target after address
  const topSearchStart = Math.min(n - 4, addressIdx + 2);
  const topSearchEnd = Math.min(n - 3, Math.floor(n * 0.78));
  let topIdx = topSearchStart;
  let bestTopScore = -Infinity;
  for (let i = topSearchStart; i <= topSearchEnd; i++) {
    const heightGain = (handY[addressIdx] - handY[i]) / refScale; // positive = higher
    const backMove = ((handX[addressIdx] - handX[i]) * targetDir) / refScale; // positive = away from target
    const score = heightGain * 1.1 + backMove * 0.65;
    if (score > bestTopScore) {
      bestTopScore = score;
      topIdx = i;
    }
  }

  // 3. Start of backswing (for tempo calculation)
  let startMoveIdx = addressIdx;
  const moveThresh = refScale * 0.14;
  for (let i = addressIdx; i < topIdx; i++) {
    const moved = Math.hypot(handX[i] - handX[addressIdx], handY[i] - handY[addressIdx]);
    if (moved > moveThresh) {
      startMoveIdx = Math.max(addressIdx, i - 1);
      break;
    }
  }

  // 4. Takeaway frame: roughly 35% of the way from startMove to top
  const takeawayIdx = Math.min(
    topIdx - 1,
    Math.max(addressIdx + 1, Math.round(startMoveIdx + (topIdx - startMoveIdx) * 0.35))
  );

  // 5. Impact frame: after top, hands drop back to address height & cross address X at high speed
  const backswingFrames = Math.max(3, topIdx - startMoveIdx);
  const impSearchStart = Math.min(n - 2, topIdx + 2);
  const impSearchEnd = Math.min(n - 2, Math.max(topIdx + 6, Math.round(topIdx + backswingFrames * 1.3)));
  let impactIdx = Math.min(n - 2, topIdx + Math.max(2, Math.round(backswingFrames * 0.35)));
  let bestImpScore = -Infinity;

  for (let i = impSearchStart; i <= impSearchEnd; i++) {
    const dyFromAddr = Math.abs(handY[i] - handY[addressIdx]) / refScale;
    const dxFromAddr = Math.abs(handX[i] - handX[addressIdx]) / refScale;
    const fwdVel = ((handX[i] - handX[Math.max(0, i - 1)]) * targetDir) / refScale;
    const lowBonus = handY[i] / refScale; // lower hands = larger Y
    const score = lowBonus * 0.7 - dyFromAddr * 1.2 - dxFromAddr * 0.8 + fwdVel * 1.1;
    if (score > bestImpScore) {
      bestImpScore = score;
      impactIdx = i;
    }
  }

  // 6. Follow-through: ~30% after impact toward finish
  const followIdx = Math.min(n - 1, impactIdx + Math.max(2, Math.round((impactIdx - topIdx) * 0.7)));

  // 7. Finish: highest hands on target side after follow-through
  let finishIdx = n - 1;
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

  const phases = {
    address: addressIdx,
    takeaway: takeawayIdx,
    top: topIdx,
    impact: impactIdx,
    follow: followIdx,
    finish: finishIdx
  };

  // --- Biomechanical Metrics ---
  const lmAddr = frames[addressIdx].landmarks;
  const lmTop = frames[topIdx].landmarks;
  const lmImp = frames[impactIdx].landmarks;
  const lmFol = frames[followIdx].landmarks;

  const headAddr = lmAddr[LM.NOSE];
  const headTop = lmTop[LM.NOSE];
  const headImp = lmImp[LM.NOSE];

  const hipAddr = mid(lmAddr[LM.L_HIP], lmAddr[LM.R_HIP]);
  const hipTop = mid(lmTop[LM.L_HIP], lmTop[LM.R_HIP]);
  const hipImp = mid(lmImp[LM.L_HIP], lmImp[LM.R_HIP]);

  const shAddr = mid(lmAddr[LM.L_SHOULDER], lmAddr[LM.R_SHOULDER]);
  const shTop = mid(lmTop[LM.L_SHOULDER], lmTop[LM.R_SHOULDER]);
  const shImp = mid(lmImp[LM.L_SHOULDER], lmImp[LM.R_SHOULDER]);

  // Spine lateral tilt: positive = upper body tilted AWAY from target (secondary axis tilt)
  const spineTiltDeg = (hip, sh) => {
    const dxAway = (hip.x - sh.x) * targetDir; // positive when shoulder is behind hip (away from target)
    const dyUp = Math.max(0.01, hip.y - sh.y); // positive upward
    return (Math.atan2(dxAway, dyUp) * 180) / Math.PI;
  };

  // 1. Head Sway at Top (% of shoulder width; positive = swayed away from target)
  const headSwayTopPct = round1((((headTop.x - headAddr.x) * (-targetDir)) / refScale) * 100);
  // 2. Head Up/Down at Impact (% of shoulder width; positive = dropped down, negative = head up)
  const headDropImpactPct = round1(((headImp.y - headAddr.y) / refScale) * 100);
  // 3. Hip Sway at Top (% of shoulder width away from target)
  const hipSwayTopPct = round1((((hipTop.x - hipAddr.x) * (-targetDir)) / refScale) * 100);
  // 4. Hip Slide at Impact (% of shoulder width toward target)
  const hipSlideImpactPct = round1((((hipImp.x - hipAddr.x) * targetDir) / refScale) * 100);
  // 5. Spine Tilt (Address, Top, Impact)
  const spineTiltAddr = round1(spineTiltDeg(hipAddr, shAddr));
  const spineTiltTop = round1(spineTiltDeg(hipTop, shTop));
  const spineTiltImpact = round1(spineTiltDeg(hipImp, shImp));
  // 6. Impact Hand-First (% of shoulder width ahead of address hand X toward target)
  const handFirstPct = round1((((handX[impactIdx] - handX[addressIdx]) * targetDir) / refScale) * 100);
  // 7. Lead Arm Extension (Impact & Follow-through elbow angle in degrees)
  const leadArmImpactDeg = round1(angleDeg(lmImp[leadSh], lmImp[leadEl], lmImp[leadWr]));
  const leadArmFollowDeg = round1(angleDeg(lmFol[leadSh], lmFol[leadEl], lmFol[leadWr]));
  // 8. Swing Tempo Ratio (Backswing time / Downswing time)
  const backTime = Math.max(0.05, frames[topIdx].time - frames[startMoveIdx].time);
  const downTime = Math.max(0.05, frames[impactIdx].time - frames[topIdx].time);
  const tempoRatio = round1(backTime / downTime);

  const metrics = {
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

  const evaluations = buildEvaluations(metrics);

  return { phases, metrics, evaluations, normalizedFrames: frames };
}

/**
 * Evaluate each metric into user-friendly Korean diagnostic cards.
 */
export function buildEvaluations(m) {
  return [
    {
      key: 'headSwayTopPct',
      label: '머리 스웨이 (탑)',
      value: `${m.headSwayTopPct > 0 ? '+' : ''}${m.headSwayTopPct}%`,
      raw: m.headSwayTopPct,
      unit: '%',
      status:
        Math.abs(m.headSwayTopPct) <= 14 ? 'good' : Math.abs(m.headSwayTopPct) <= 24 ? 'warn' : 'bad',
      note:
        m.headSwayTopPct > 14
          ? '백스윙 시 머리가 뒤로 밀림 (뒷땅·슬라이스 유발)'
          : m.headSwayTopPct < -10
          ? '백스윙 시 머리가 타겟 쪽으로 쏠림 (역피벗 주의)'
          : '안정적인 머리 축 유지'
    },
    {
      key: 'headDropImpactPct',
      label: '머리 업다운 (임팩트)',
      value: `${m.headDropImpactPct > 0 ? '↓' : '↑'}${Math.abs(m.headDropImpactPct)}%`,
      raw: m.headDropImpactPct,
      unit: '%',
      status:
        m.headDropImpactPct >= -6 && m.headDropImpactPct <= 14
          ? 'good'
          : m.headDropImpactPct < -10 || m.headDropImpactPct > 22
          ? 'bad'
          : 'warn',
      note:
        m.headDropImpactPct < -6
          ? '임팩트 시 헤드업(상체 들림) 경향 — 탑핑/슬라이스 주의'
          : m.headDropImpactPct > 14
          ? '다운스윙 시 머리가 과하게 내려앉음 — 뒷땅 주의'
          : '적절한 임팩트 높이 유지'
    },
    {
      key: 'hipSlideImpactPct',
      label: '임팩트 체중 이동',
      value: `${m.hipSlideImpactPct > 0 ? '+' : ''}${m.hipSlideImpactPct}%`,
      raw: m.hipSlideImpactPct,
      unit: '%',
      status:
        m.hipSlideImpactPct >= 8 && m.hipSlideImpactPct <= 32
          ? 'good'
          : m.hipSlideImpactPct < 2
          ? 'bad'
          : 'warn',
      note:
        m.hipSlideImpactPct < 8
          ? '하체 체중 이동 부족 (체중이 뒤에 남음 — 훅/뒷땅 유발)'
          : m.hipSlideImpactPct > 32
          ? '골반이 타겟 쪽으로 과하게 밀림 (슬라이드)'
          : '이상적인 타겟 방향 체중 이동'
    },
    {
      key: 'spineTiltImpact',
      label: '척추 기울기 (임팩트)',
      value: `${m.spineTiltImpact}°`,
      raw: m.spineTiltImpact,
      unit: '°',
      status:
        m.spineTiltImpact >= 5 && m.spineTiltImpact <= 24
          ? 'good'
          : m.spineTiltImpact < 0
          ? 'bad'
          : 'warn',
      note:
        m.spineTiltTop < -3
          ? `백스윙 탑 역피벗(${m.spineTiltTop}°) 감지`
          : m.spineTiltImpact < 5
          ? '상체가 타겟 쪽으로 덤비는 경향 (아웃-인 슬라이스 주의)'
          : '공 뒤에서 안정적인 임팩트 각도 유지'
    },
    {
      key: 'handFirstPct',
      label: '핸드퍼스트 (임팩트)',
      value: `${m.handFirstPct > 0 ? '+' : ''}${m.handFirstPct}%`,
      raw: m.handFirstPct,
      unit: '%',
      status: m.handFirstPct >= 3 ? 'good' : m.handFirstPct >= -5 ? 'warn' : 'bad',
      note:
        m.handFirstPct < -5
          ? '손이 공보다 뒤에 있음 (캐스팅/플리핑 경향)'
          : m.handFirstPct < 3
          ? '핸드퍼스트가 다소 약함'
          : '손이 공을 리드하는 좋은 임팩트'
    },
    {
      key: 'leadArmFollowDeg',
      label: '왼팔 펴짐 (팔로우스루)',
      value: `${m.leadArmFollowDeg}°`,
      raw: m.leadArmFollowDeg,
      unit: '°',
      status: m.leadArmFollowDeg >= 152 ? 'good' : m.leadArmFollowDeg >= 138 ? 'warn' : 'bad',
      note:
        m.leadArmFollowDeg < 138
          ? '치킨윙(왼팔 접힘) 경향 — 슬라이스·비거리 손실 원인'
          : m.leadArmFollowDeg < 152
          ? '팔로우스루 시 왼팔이 약간 접힘'
          : '시원하게 뻗어지는 릴리스 아크'
    },
    {
      key: 'hipSwayTopPct',
      label: '백스윙 골반 스웨이',
      value: `${m.hipSwayTopPct > 0 ? '+' : ''}${m.hipSwayTopPct}%`,
      raw: m.hipSwayTopPct,
      unit: '%',
      status: Math.abs(m.hipSwayTopPct) <= 16 ? 'good' : Math.abs(m.hipSwayTopPct) <= 26 ? 'warn' : 'bad',
      note:
        m.hipSwayTopPct > 16
          ? '백스윙 시 골반이 우측으로 밀림 (회전 대신 스웨이)'
          : '제자리에서 안정적인 골반 회전'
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
