/**
 * Canvas renderer for Face-On golf swing overlays:
 * Skeleton, Head Box (address reference), Spine Axis, Hip Guide Line, Hand Path Trajectory.
 */

import { LM, buildCleanHandPath, headCenter } from './metrics.js?v=114';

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
    handPath = true,
    viewType = 'face-on'
  } = options;

  const cur = frames[frameIdx]?.landmarks;
  const addr = frames[phases?.address ?? 0]?.landmarks;
  if (!cur || !addr) return;

  ctx.save();

  // 1. Address Head Reference Box (anchored on skull center / ear midpoint, not nose)
  if (headBox) {
    const ah = headCenter(addr);
    const shMid = {
      x: ((addr[LM.L_SHOULDER].x + addr[LM.R_SHOULDER].x) / 2) * w,
      y: ((addr[LM.L_SHOULDER].y + addr[LM.R_SHOULDER].y) / 2) * h
    };
    const hipMid = {
      x: ((addr[LM.L_HIP].x + addr[LM.R_HIP].x) / 2) * w,
      y: ((addr[LM.L_HIP].y + addr[LM.R_HIP].y) / 2) * h
    };
    const torsoPx = Math.hypot(shMid.x - hipMid.x, shMid.y - hipMid.y);
    const r = Math.max(15, torsoPx * 0.16);
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.85)';
    ctx.lineWidth = 2;
    ctx.setLineDash([5, 4]);
    ctx.strokeRect(ah.x * w - r, ah.y * h - r, r * 2, r * 2);
    ctx.setLineDash([]);

    const ch = headCenter(cur);
    ctx.fillStyle = '#38bdf8';
    ctx.beginPath();
    ctx.arc(ch.x * w, ch.y * h, 5, 0, Math.PI * 2);
    ctx.fill();
  }

  // 2. Hip Reference Line (Face-On: Sway/Slide center line | DTL: Butt Line for Early Extension)
  if (hipLine) {
    const aHipX = ((addr[LM.L_HIP].x + addr[LM.R_HIP].x) / 2) * w;
    const aHipY = ((addr[LM.L_HIP].y + addr[LM.R_HIP].y) / 2) * h;
    ctx.strokeStyle = viewType === 'dtl' ? 'rgba(239, 68, 68, 0.85)' : 'rgba(245, 158, 11, 0.75)';
    ctx.lineWidth = viewType === 'dtl' ? 2.2 : 1.8;
    ctx.setLineDash([6, 5]);
    ctx.beginPath();
    ctx.moveTo(aHipX, aHipY - h * 0.22);
    ctx.lineTo(aHipX, aHipY + h * 0.28);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  // 3. Hand Path Trajectory (occlusion-filtered & smooth quadratic curves, capped at Finish)
  if (handPath) {
    const startIdx = phases?.address ?? 0;
    const finishCap = phases?.finish ?? frames.length - 1;
    const endIdx = Math.min(frameIdx, finishCap, frames.length - 1);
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

  // 4. Spine Axis (On DTL, also draw dashed address posture line to visualize posture loss)
  if (spine) {
    if (viewType === 'dtl') {
      const aHipX = ((addr[LM.L_HIP].x + addr[LM.R_HIP].x) / 2) * w;
      const aHipY = ((addr[LM.L_HIP].y + addr[LM.R_HIP].y) / 2) * h;
      const aShX = ((addr[LM.L_SHOULDER].x + addr[LM.R_SHOULDER].x) / 2) * w;
      const aShY = ((addr[LM.L_SHOULDER].y + addr[LM.R_SHOULDER].y) / 2) * h;
      ctx.strokeStyle = 'rgba(250, 204, 21, 0.45)';
      ctx.lineWidth = 2;
      ctx.setLineDash([5, 4]);
      ctx.beginPath();
      ctx.moveTo(aHipX, aHipY);
      ctx.lineTo(aShX, aShY);
      ctx.stroke();
      ctx.setLineDash([]);
    }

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
