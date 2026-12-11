/**
 * Personalized Swing Correction Axis Overlay Renderer.
 * Takes the user's OWN swing snapshot + exact MediaPipe landmarks and draws
 * "Current Axis (Amber)" vs "Target Ideal Axis / Guide (Emerald)" like V1 Golf / TrackMan.
 */

function pt(lm, idx, w, h) {
  const p = lm?.[idx];
  if (!p) return null;
  return { x: p.x * w, y: p.y * h };
}

function mid(a, b) {
  if (!a && !b) return null;
  if (!a) return b;
  if (!b) return a;
  return { x: (a.x + b.x) * 0.5, y: (a.y + b.y) * 0.5 };
}

function dist(a, b) {
  return Math.hypot(b.x - a.x, b.y - a.y);
}

function headCenter(lm, w, h) {
  const le = pt(lm, 7, w, h);
  const re = pt(lm, 8, w, h);
  if (le && re) return mid(le, re);
  return pt(lm, 0, w, h);
}

function drawGlowLine(ctx, x1, y1, x2, y2, color, width, dashed = false) {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.lineCap = 'round';
  ctx.shadowColor = color;
  ctx.shadowBlur = width * 2.2;
  if (dashed) ctx.setLineDash([width * 2.4, width * 1.6]);
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x2, y2);
  ctx.stroke();
  ctx.restore();
}

function drawArrow(ctx, x1, y1, x2, y2, color, width) {
  const len = Math.hypot(x2 - x1, y2 - y1);
  if (len < 6) return;
  const angle = Math.atan2(y2 - y1, x2 - x1);
  const head = Math.max(width * 2.8, Math.min(22, len * 0.35));

  drawGlowLine(ctx, x1, y1, x2, y2, color, width, false);

  ctx.save();
  ctx.fillStyle = color;
  ctx.shadowColor = color;
  ctx.shadowBlur = width * 2;
  ctx.beginPath();
  ctx.moveTo(x2, y2);
  ctx.lineTo(x2 - head * Math.cos(angle - Math.PI / 6), y2 - head * Math.sin(angle - Math.PI / 6));
  ctx.lineTo(x2 - head * Math.cos(angle + Math.PI / 6), y2 - head * Math.sin(angle + Math.PI / 6));
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function drawCurvedArrow(ctx, x1, y1, cx, cy, x2, y2, color, width, dashed = false) {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.lineCap = 'round';
  ctx.shadowColor = color;
  ctx.shadowBlur = width * 2.2;
  if (dashed) ctx.setLineDash([width * 2.2, width * 1.6]);
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.quadraticCurveTo(cx, cy, x2, y2);
  ctx.stroke();

  const angle = Math.atan2(y2 - cy, x2 - cx);
  const head = Math.max(width * 2.8, 16);
  ctx.setLineDash([]);
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(x2, y2);
  ctx.lineTo(x2 - head * Math.cos(angle - Math.PI / 6), y2 - head * Math.sin(angle - Math.PI / 6));
  ctx.lineTo(x2 - head * Math.cos(angle + Math.PI / 6), y2 - head * Math.sin(angle + Math.PI / 6));
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function drawDot(ctx, x, y, r, color) {
  ctx.save();
  ctx.fillStyle = color;
  ctx.shadowColor = color;
  ctx.shadowBlur = r * 2;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function drawLegendPill(ctx, w, text) {
  const padX = Math.round(w * 0.032);
  const fontSize = Math.max(18, Math.round(w * 0.03));
  ctx.save();
  ctx.font = `700 ${fontSize}px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`;
  const tw = ctx.measureText(text).width;
  const bw = Math.min(w - 24, tw + padX * 2);
  const bh = fontSize + 18;
  const bx = (w - bw) / 2;
  const by = 14;

  ctx.fillStyle = 'rgba(7, 13, 20, 0.82)';
  ctx.strokeStyle = 'rgba(16, 185, 129, 0.55)';
  ctx.lineWidth = 1.8;
  ctx.beginPath();
  ctx.roundRect(bx, by, bw, bh, 999);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = '#f1f5f9';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, w / 2, by + bh / 2 + 1, bw - 16);
  ctx.restore();
}

/**
 * Generates a high-resolution personalized correction guide image (data URL)
 * drawn directly on the user's own swing snapshot.
 */
export async function renderCorrectionGuide(snapshotDataUrl, swing, phaseKey, diagKey) {
  if (!snapshotDataUrl) return '';

  const img = await new Promise((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = reject;
    el.src = snapshotDataUrl;
  });

  // Render at crisp high resolution (min 720px wide) so zoom stays razor sharp
  const scale = Math.max(2, 720 / Math.max(1, img.naturalWidth));
  const w = Math.round(img.naturalWidth * scale);
  const h = Math.round(img.naturalHeight * scale);
  const lw = Math.max(4, Math.round(w * 0.0075));

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');

  // Base user photo + subtle dark tint so vector guides pop clearly
  ctx.drawImage(img, 0, 0, w, h);
  ctx.fillStyle = 'rgba(5, 10, 16, 0.24)';
  ctx.fillRect(0, 0, w, h);

  const frames = swing?.frames || [];
  const phases = swing?.phases || {};
  const phaseIdx = typeof phases[phaseKey] === 'number' ? phases[phaseKey] : phases.impact ?? 0;
  const addrIdx = typeof phases.address === 'number' ? phases.address : 0;

  const lm = frames[phaseIdx]?.landmarks || frames[phaseIdx]?.lm;
  const addrLm = frames[addrIdx]?.landmarks || frames[addrIdx]?.lm || lm;
  if (!lm) {
    return canvas.toDataURL('image/jpeg', 0.92);
  }

  const isRighty = (swing?.handedness || 'right') !== 'left';
  const lSh = pt(lm, 11, w, h);
  const rSh = pt(lm, 12, w, h);
  const lEl = pt(lm, 13, w, h);
  const rEl = pt(lm, 14, w, h);
  const lWr = pt(lm, 15, w, h);
  const rWr = pt(lm, 16, w, h);
  const lHip = pt(lm, 23, w, h);
  const rHip = pt(lm, 24, w, h);
  const lAnk = pt(lm, 27, w, h);
  const rAnk = pt(lm, 28, w, h);

  const shMid = mid(lSh, rSh);
  const hipMid = mid(lHip, rHip);
  const handMid = mid(lWr, rWr);
  const head = headCenter(lm, w, h);
  const addrHead = headCenter(addrLm, w, h) || head;
  const addrHipMid = mid(pt(addrLm, 23, w, h), pt(addrLm, 24, w, h)) || hipMid;
  const addrShMid = mid(pt(addrLm, 11, w, h), pt(addrLm, 12, w, h)) || shMid;

  const leadSh = isRighty ? lSh : rSh;
  const leadEl = isRighty ? lEl : rEl;
  const leadWr = isRighty ? lWr : rWr;
  const leadHip = isRighty ? lHip : rHip;
  const trailHip = isRighty ? rHip : lHip;
  const leadAnk = isRighty ? lAnk : rAnk;
  const trailAnk = isRighty ? rAnk : lAnk;

  // Determine Face-On target direction (+1 right, -1 left) from actual lead/trail hips or ankles
  const targetSign =
    leadHip && trailHip && Math.abs(leadHip.x - trailHip.x) > 4
      ? leadHip.x > trailHip.x
        ? 1
        : -1
      : leadAnk && trailAnk
      ? leadAnk.x > trailAnk.x
        ? 1
        : -1
      : isRighty
      ? 1
      : -1;

  // Determine DTL facing direction (+1 facing right, -1 facing left)
  const faceSign = addrShMid && addrHipMid && addrShMid.x >= addrHipMid.x ? 1 : -1;

  const shWidth = lSh && rSh ? Math.max(w * 0.12, dist(lSh, rSh)) : w * 0.18;

  if (diagKey === 'driver_upper' && hipMid && shMid) {
    const spineLen = Math.max(h * 0.18, dist(hipMid, shMid)) * 1.28;
    // Current spine line (Amber)
    const curAng = Math.atan2(shMid.y - hipMid.y, shMid.x - hipMid.x);
    const curTopX = hipMid.x + Math.cos(curAng) * spineLen;
    const curTopY = hipMid.y + Math.sin(curAng) * spineLen;
    drawGlowLine(ctx, hipMid.x, hipMid.y, curTopX, curTopY, '#f59e0b', lw * 1.15, false);

    // Target 18° tilt away from target (-targetSign)
    const idealRad = (18 * Math.PI) / 180;
    const idealTopX = hipMid.x - targetSign * Math.sin(idealRad) * spineLen;
    const idealTopY = hipMid.y - Math.cos(idealRad) * spineLen;
    drawGlowLine(ctx, hipMid.x, hipMid.y, idealTopX, idealTopY, '#10b981', lw * 1.25, true);
    drawDot(ctx, hipMid.x, hipMid.y, lw * 1.3, '#10b981');

    // Correction arrow from current shoulder top to ideal spine top
    if (dist({ x: curTopX, y: curTopY }, { x: idealTopX, y: idealTopY }) > lw * 3) {
      drawArrow(ctx, curTopX, curTopY, idealTopX, idealTopY, '#10b981', lw);
    }

    // Upper-blow curved arrow near feet/ball
    const footY = leadAnk ? leadAnk.y : h * 0.86;
    const ballX = leadAnk ? leadAnk.x : hipMid.x + targetSign * shWidth * 0.6;
    drawCurvedArrow(
      ctx,
      ballX - targetSign * shWidth * 0.9,
      footY - h * 0.02,
      ballX,
      footY + h * 0.01,
      ballX + targetSign * shWidth * 0.95,
      footY - h * 0.12,
      '#10b981',
      lw * 1.1
    );
    drawLegendPill(ctx, w, '주황: 현재 척추  |  초록: 목표 18° 기울기·어퍼블로우');
  } else if (diagKey === 'iron_handfirst' && handMid && hipMid) {
    const lineTop = shMid ? shMid.y : h * 0.3;
    const lineBot = leadAnk ? leadAnk.y : h * 0.88;
    // Current hand vertical line (Amber)
    drawGlowLine(ctx, handMid.x, lineTop, handMid.x, lineBot, '#f59e0b', lw, true);
    drawDot(ctx, handMid.x, handMid.y, lw * 1.4, '#f59e0b');

    // Target hand-first vertical line (Emerald, ahead toward target)
    const targetHandX = Math.max(
      w * 0.08,
      Math.min(w * 0.92, (leadHip ? leadHip.x : hipMid.x + targetSign * shWidth * 0.3) + targetSign * shWidth * 0.12)
    );
    drawGlowLine(ctx, targetHandX, lineTop, targetHandX, lineBot, '#10b981', lw * 1.15, true);
    if (Math.abs(targetHandX - handMid.x) > lw * 2.5) {
      drawArrow(ctx, handMid.x, handMid.y, targetHandX, handMid.y, '#10b981', lw * 1.05);
    }

    // Hip weight-shift arrow toward target
    drawArrow(
      ctx,
      hipMid.x,
      hipMid.y,
      hipMid.x + targetSign * shWidth * 0.72,
      hipMid.y,
      '#38bdf8',
      lw * 1.05
    );
    drawLegendPill(ctx, w, '주황: 현재 손  |  초록: 목표 핸드퍼스트  |  파랑: 체중이동');
  } else if (diagKey === 'head_axis' && head && addrHead) {
    const boxR = Math.max(w * 0.065, shWidth * 0.38);
    // Ideal Address Head Box (Emerald/Cyan dashed)
    ctx.save();
    ctx.strokeStyle = '#10b981';
    ctx.fillStyle = 'rgba(16, 185, 129, 0.12)';
    ctx.lineWidth = lw;
    ctx.setLineDash([lw * 2, lw * 1.5]);
    ctx.shadowColor = '#10b981';
    ctx.shadowBlur = lw * 2;
    ctx.beginPath();
    ctx.roundRect(addrHead.x - boxR, addrHead.y - boxR, boxR * 2, boxR * 2, 12);
    ctx.fill();
    ctx.stroke();
    ctx.restore();

    // Vertical axis through address head
    drawGlowLine(ctx, addrHead.x, Math.max(54, addrHead.y - boxR * 1.6), addrHead.x, hipMid ? hipMid.y : h * 0.65, '#38bdf8', lw * 0.85, true);
    drawDot(ctx, addrHead.x, addrHead.y, lw * 1.2, '#10b981');
    drawDot(ctx, head.x, head.y, lw * 1.4, '#f59e0b');

    if (dist(head, addrHead) > lw * 2.2) {
      drawArrow(ctx, head.x, head.y, addrHead.x, addrHead.y, '#10b981', lw);
    }
    drawLegendPill(ctx, w, '초록 박스: 어드레스 기준  |  주황: 현재 머리 중심');
  } else if (diagKey === 'release_p8' && leadSh && leadEl && leadWr) {
    // Current lead arm (Amber)
    drawGlowLine(ctx, leadSh.x, leadSh.y, leadEl.x, leadEl.y, '#f59e0b', lw * 1.15, false);
    drawGlowLine(ctx, leadEl.x, leadEl.y, leadWr.x, leadWr.y, '#f59e0b', lw * 1.15, false);
    drawDot(ctx, leadEl.x, leadEl.y, lw * 1.2, '#f59e0b');

    // Target straight 170° extended lead arm toward target (Emerald dashed)
    const armLen = dist(leadSh, leadEl) + dist(leadEl, leadWr);
    const dirAng = Math.atan2(leadWr.y - leadSh.y, leadWr.x - leadSh.x);
    const idealWrX = leadSh.x + Math.cos(dirAng) * armLen;
    const idealWrY = leadSh.y + Math.sin(dirAng) * armLen;
    drawGlowLine(ctx, leadSh.x, leadSh.y, idealWrX, idealWrY, '#10b981', lw * 1.2, true);
    drawArrow(
      ctx,
      idealWrX,
      idealWrY,
      idealWrX + Math.cos(dirAng) * shWidth * 0.55,
      idealWrY + Math.sin(dirAng) * shWidth * 0.55,
      '#10b981',
      lw
    );
    drawLegendPill(ctx, w, '주황: 현재 왼팔  |  초록: 목표 일직선 신전 아크');
  } else if (diagKey === 'dtl_buttline' && hipMid && shMid) {
    // Red vertical butt line from address hip
    const buttX = addrHipMid.x - faceSign * w * 0.032;
    drawGlowLine(ctx, buttX, Math.max(54, addrShMid.y - h * 0.1), buttX, h * 0.9, '#ef4444', lw * 1.15, true);

    // Address original spine angle (Emerald dashed)
    const spineLen = dist(addrHipMid, addrShMid) * 1.22;
    const addrAng = Math.atan2(addrShMid.y - addrHipMid.y, addrShMid.x - addrHipMid.x);
    drawGlowLine(
      ctx,
      addrHipMid.x,
      addrHipMid.y,
      addrHipMid.x + Math.cos(addrAng) * spineLen,
      addrHipMid.y + Math.sin(addrAng) * spineLen,
      '#10b981',
      lw * 1.2,
      true
    );

    // Current spine angle (Amber solid)
    const curAng = Math.atan2(shMid.y - hipMid.y, shMid.x - hipMid.x);
    drawGlowLine(
      ctx,
      hipMid.x,
      hipMid.y,
      hipMid.x + Math.cos(curAng) * spineLen,
      hipMid.y + Math.sin(curAng) * spineLen,
      '#f59e0b',
      lw * 1.15,
      false
    );

    // Hip back-to-wall arrow if drifted forward
    if (Math.abs(hipMid.x - addrHipMid.x) > lw * 2) {
      drawArrow(ctx, hipMid.x, hipMid.y, buttX, hipMid.y, '#10b981', lw);
    }
    drawLegendPill(ctx, w, '빨강: 엉덩이 벽  |  초록: 어드레스 척추각  |  주황: 현재');
  } else if (diagKey === 'dtl_shallowing') {
    const topIdx = typeof phases.top === 'number' ? phases.top : Math.max(0, phaseIdx - 8);
    const impIdx = typeof phases.impact === 'number' ? phases.impact : phaseIdx;

    // Draw actual downswing hand path (Amber)
    const pts = [];
    for (let i = topIdx; i <= impIdx; i++) {
      const flm = frames[i]?.landmarks || frames[i]?.lm;
      if (!flm) continue;
      const hm = mid(pt(flm, 15, w, h), pt(flm, 16, w, h));
      if (hm) pts.push(hm);
    }
    if (pts.length >= 2) {
      ctx.save();
      ctx.strokeStyle = '#f59e0b';
      ctx.lineWidth = lw * 1.1;
      ctx.lineCap = 'round';
      ctx.shadowColor = '#f59e0b';
      ctx.shadowBlur = lw * 2;
      ctx.beginPath();
      ctx.moveTo(pts[0].x, pts[0].y);
      for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
      ctx.stroke();
      ctx.restore();

      const start = pts[0];
      const end = pts[pts.length - 1];
      // Ideal shallowing curve drops closer to golfer's back (-faceSign) & lower before entering impact
      const ctrlX = (start.x + end.x) * 0.5 - faceSign * w * 0.11;
      const ctrlY = (start.y + end.y) * 0.5 + h * 0.06;
      drawCurvedArrow(ctx, start.x, start.y, ctrlX, ctrlY, end.x, end.y, '#10b981', lw * 1.25, false);
    } else if (shMid && hipMid && handMid) {
      drawCurvedArrow(
        ctx,
        shMid.x - faceSign * w * 0.08,
        shMid.y - h * 0.06,
        hipMid.x - faceSign * w * 0.05,
        hipMid.y,
        handMid.x + faceSign * w * 0.06,
        handMid.y + h * 0.04,
        '#10b981',
        lw * 1.25
      );
    }
    drawLegendPill(ctx, w, '주황: 현재 다운스윙  |  초록: 목표 안쪽 샬로잉');
  } else {
    drawLegendPill(ctx, w, '목표 자세 교정 가이드');
  }

  return canvas.toDataURL('image/jpeg', 0.92);
}
