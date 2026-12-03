/**
 * Canvas renderer for Face-On golf swing overlays:
 * Skeleton, Head Box (address reference), Spine Axis, Hip Guide Line, Hand Path Trajectory.
 */

import { LM, buildCleanHandPath } from './metrics.js';

const BONES = [
  [LM.L_SHOULDER, LM.R_SHOULDER],
  [LM.L_SHOULDER, LM.L_ELBOW],
  [LM.L_ELBOW, LM.L_WRIST],
  [LM.R_SHOULDER, LM.R_ELBOW],
  [LM.R_ELBOW, LM.R_WRIST],
  [LM.L_SHOULDER, LM.L_HIP],
  [LM.R_SHOULDER, LM.R_HIP],
  [LM.L_HIP, LM.R_HIP],
  [LM.L_HIP, LM.L_KNEE],
  [LM.L_KNEE, LM.L_ANKLE],
  [LM.R_HIP, LM.R_KNEE],
  [LM.R_KNEE, LM.R_ANKLE]
];

export function drawSwingOverlay(ctx, w, h, frames, frameIdx, phases, options = {}) {
  const {
    skeleton = true,
    headBox = true,
    spine = true,
    hipLine = true,
    handPath = true
  } = options;

  const cur = frames[frameIdx]?.landmarks;
  const addr = frames[phases?.address ?? 0]?.landmarks;
  if (!cur || !addr) return;

  ctx.save();

  // 1. Address Head Reference Box
  if (headBox) {
    const ah = addr[LM.NOSE];
    const shW = Math.hypot(
      (addr[LM.L_SHOULDER].x - addr[LM.R_SHOULDER].x) * w,
      (addr[LM.L_SHOULDER].y - addr[LM.R_SHOULDER].y) * h
    );
    const r = Math.max(16, shW * 0.28);
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.85)';
    ctx.lineWidth = 2;
    ctx.setLineDash([5, 4]);
    ctx.strokeRect(ah.x * w - r, ah.y * h - r, r * 2, r * 2);
    ctx.setLineDash([]);

    // Current head dot
    const ch = cur[LM.NOSE];
    ctx.fillStyle = '#38bdf8';
    ctx.beginPath();
    ctx.arc(ch.x * w, ch.y * h, 5, 0, Math.PI * 2);
    ctx.fill();
  }

  // 2. Address Vertical Hip Reference Line (checks sway & slide)
  if (hipLine) {
    const aHipX = ((addr[LM.L_HIP].x + addr[LM.R_HIP].x) / 2) * w;
    const aHipY = ((addr[LM.L_HIP].y + addr[LM.R_HIP].y) / 2) * h;
    ctx.strokeStyle = 'rgba(245, 158, 11, 0.75)';
    ctx.lineWidth = 1.8;
    ctx.setLineDash([6, 5]);
    ctx.beginPath();
    ctx.moveTo(aHipX, aHipY - h * 0.16);
    ctx.lineTo(aHipX, aHipY + h * 0.22);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  // 3. Hand Path Trajectory (occlusion-filtered & smooth quadratic curves)
  if (handPath) {
    const startIdx = phases?.address ?? 0;
    const endIdx = Math.min(frameIdx, frames.length - 1);
    const topIdx = phases?.top ?? endIdx;

    if (endIdx > startIdx) {
      const cleanHands = buildCleanHandPath(frames);
      const drawSmoothSegment = (from, to, color) => {
        if (to <= from) return;
        ctx.strokeStyle = color;
        ctx.lineWidth = 2.8;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.beginPath();
        ctx.moveTo(cleanHands[from].x * w, cleanHands[from].y * h);
        for (let i = from + 1; i < to; i++) {
          const xc = ((cleanHands[i].x + cleanHands[i + 1].x) / 2) * w;
          const yc = ((cleanHands[i].y + cleanHands[i + 1].y) / 2) * h;
          ctx.quadraticCurveTo(cleanHands[i].x * w, cleanHands[i].y * h, xc, yc);
        }
        ctx.lineTo(cleanHands[to].x * w, cleanHands[to].y * h);
        ctx.stroke();
      };

      // Backswing path (cyan)
      drawSmoothSegment(startIdx, Math.min(endIdx, topIdx), 'rgba(56, 189, 248, 0.8)');

      // Downswing + follow path (emerald)
      if (endIdx > topIdx) {
        drawSmoothSegment(topIdx, endIdx, 'rgba(16, 185, 129, 0.92)');
      }

      // Current hand marker dot
      const curH = cleanHands[endIdx];
      ctx.fillStyle = curH.occluded ? 'rgba(245, 158, 11, 0.85)' : '#10b981';
      ctx.beginPath();
      ctx.arc(curH.x * w, curH.y * h, 4.5, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // 4. Spine Axis (Hip mid -> Shoulder mid)
  if (spine) {
    const hipX = ((cur[LM.L_HIP].x + cur[LM.R_HIP].x) / 2) * w;
    const hipY = ((cur[LM.L_HIP].y + cur[LM.R_HIP].y) / 2) * h;
    const shX = ((cur[LM.L_SHOULDER].x + cur[LM.R_SHOULDER].x) / 2) * w;
    const shY = ((cur[LM.L_SHOULDER].y + cur[LM.R_SHOULDER].y) / 2) * h;

    ctx.strokeStyle = '#facc15';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(hipX, hipY);
    ctx.lineTo(shX, shY);
    ctx.stroke();
  }

  // 5. Pose Skeleton
  if (skeleton) {
    ctx.strokeStyle = 'rgba(16, 185, 129, 0.85)';
    ctx.lineWidth = 2.5;
    ctx.lineCap = 'round';
    for (const [a, b] of BONES) {
      const pa = cur[a];
      const pb = cur[b];
      if (!pa || !pb) continue;
      ctx.beginPath();
      ctx.moveTo(pa.x * w, pa.y * h);
      ctx.lineTo(pb.x * w, pb.y * h);
      ctx.stroke();
    }

    ctx.fillStyle = '#ffffff';
    const joints = [
      LM.L_SHOULDER, LM.R_SHOULDER, LM.L_ELBOW, LM.R_ELBOW,
      LM.L_WRIST, LM.R_WRIST, LM.L_HIP, LM.R_HIP,
      LM.L_KNEE, LM.R_KNEE, LM.L_ANKLE, LM.R_ANKLE
    ];
    for (const j of joints) {
      const p = cur[j];
      if (!p) continue;
      ctx.beginPath();
      ctx.arc(p.x * w, p.y * h, 3.5, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  ctx.restore();
}
