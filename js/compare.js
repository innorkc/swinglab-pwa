/**
 * Side-by-side synchronized swing comparator aligned at each shot's Impact frame.
 */

import { drawSwingOverlay } from './overlay.js?v=101';
import { getVideoBlob } from './storage.js?v=101';

export class SwingComparator {
  constructor(els) {
    this.els = els;
    this.swingA = null;
    this.swingB = null;
    this.videoA = this._makeVideo();
    this.videoB = this._makeVideo();
    this.urlA = null;
    this.urlB = null;
    this.hasVideoA = false;
    this.hasVideoB = false;
    this.offset = 0; // relative to impact frame
    this.minOffset = -25;
    this.maxOffset = 18;
    this.playing = false;
    this.timer = null;

    this.els.slider.addEventListener('input', () => {
      this.pause();
      this.offset = Number(this.els.slider.value);
      this.renderCurrent();
    });

    this.els.playBtn.addEventListener('click', () => {
      if (this.playing) this.pause();
      else this.play();
    });

    this.els.impactBtn.addEventListener('click', () => {
      this.pause();
      this.offset = 0;
      this.els.slider.value = '0';
      this.renderCurrent();
    });
  }

  _makeVideo() {
    const v = document.createElement('video');
    v.muted = true;
    v.playsInline = true;
    v.setAttribute('playsinline', '');
    v.setAttribute('webkit-playsinline', '');
    v.preload = 'auto';
    return v;
  }

  async loadPair(swingA, swingB) {
    this.pause();
    this.swingA = swingA;
    this.swingB = swingB;

    if (this.urlA) URL.revokeObjectURL(this.urlA);
    if (this.urlB) URL.revokeObjectURL(this.urlB);
    this.urlA = null;
    this.urlB = null;

    const [blobA, blobB] = await Promise.all([
      getVideoBlob(swingA.id),
      getVideoBlob(swingB.id)
    ]);

    this.hasVideoA = await this._attachVideo(this.videoA, blobA, 'urlA');
    this.hasVideoB = await this._attachVideo(this.videoB, blobB, 'urlB');

    const impA = swingA.phases?.impact ?? 0;
    const impB = swingB.phases?.impact ?? 0;
    const maxBefore = Math.max(impA, impB);
    const maxAfter = Math.max(
      swingA.frames.length - 1 - impA,
      swingB.frames.length - 1 - impB
    );

    this.minOffset = -Math.max(5, maxBefore);
    this.maxOffset = Math.max(5, maxAfter);
    this.els.slider.min = String(this.minOffset);
    this.els.slider.max = String(this.maxOffset);
    this.offset = 0;
    this.els.slider.value = '0';

    this.els.tagA.textContent = `A: ${swingA.club} · ${swingA.ballFlight}`;
    this.els.tagB.textContent = `B: ${swingB.club} · ${swingB.ballFlight}`;

    this._renderDeltaTable();
    await this.renderCurrent();
  }

  async _attachVideo(videoEl, blob, urlKey) {
    if (!blob) return false;
    const url = URL.createObjectURL(blob);
    this[urlKey] = url;
    videoEl.src = url;
    videoEl.load();
    await new Promise((resolve) => {
      const done = () => resolve();
      videoEl.addEventListener('loadeddata', done, { once: true });
      setTimeout(done, 2500);
    });
    return true;
  }

  async _seek(videoEl, timeSec) {
    if (!videoEl.duration) return;
    const t = Math.max(0, Math.min(timeSec, videoEl.duration - 0.02));
    if (Math.abs(videoEl.currentTime - t) < 0.008) return;
    await new Promise((resolve) => {
      const done = () => resolve();
      videoEl.addEventListener('seeked', done, { once: true });
      setTimeout(done, 400);
      videoEl.currentTime = t;
    });
  }

  async renderCurrent() {
    if (!this.swingA || !this.swingB) return;

    const idxA = Math.max(
      0,
      Math.min(this.swingA.frames.length - 1, (this.swingA.phases?.impact ?? 0) + this.offset)
    );
    const idxB = Math.max(
      0,
      Math.min(this.swingB.frames.length - 1, (this.swingB.phases?.impact ?? 0) + this.offset)
    );

    this.els.offsetLabel.textContent =
      this.offset === 0
        ? '임팩트 기준 오프셋: 0 (정확한 임팩트 동기화)'
        : `임팩트 기준 오프셋: ${this.offset > 0 ? '+' : ''}${this.offset} 프레임`;

    await Promise.all([
      this._drawPane(this.els.canvasA, this.videoA, this.hasVideoA, this.swingA, idxA),
      this._drawPane(this.els.canvasB, this.videoB, this.hasVideoB, this.swingB, idxB)
    ]);
  }

  async _drawPane(canvas, video, hasVideo, swing, idx) {
    const w = 360;
    const h = Math.round(((swing.height || 640) / (swing.width || 480)) * w);
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#05080b';
    ctx.fillRect(0, 0, w, h);

    if (hasVideo) {
      const t = swing.frames[idx]?.time ?? 0;
      await this._seek(video, t);
      ctx.drawImage(video, 0, 0, w, h);
    }

    drawSwingOverlay(ctx, w, h, swing.frames, idx, swing.phases, {
      skeleton: true,
      headBox: true,
      spine: true,
      hipLine: true,
      handPath: true,
      viewType: swing.viewType || swing.metrics?.viewType || 'face-on'
    });
  }

  play() {
    if (this.playing || !this.swingA || !this.swingB) return;
    this.playing = true;
    this.els.playBtn.textContent = '⏸';
    if (this.offset >= this.maxOffset) this.offset = this.minOffset;

    const step = async () => {
      if (!this.playing || !this.swingA || !this.swingB) return;
      this.offset++;
      if (this.offset > this.maxOffset) {
        this.offset = this.minOffset;
      }
      this.els.slider.value = String(this.offset);
      await this.renderCurrent();
      if (this.playing) {
        this.timer = setTimeout(step, 95);
      }
    };
    this.timer = setTimeout(step, 95);
  }

  pause() {
    this.playing = false;
    this.els.playBtn.textContent = '▶';
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }

  _renderDeltaTable() {
    const a = this.swingA.metrics;
    const b = this.swingB.metrics;
    const viewA = this.swingA.viewType || a.viewType || 'face-on';
    const viewB = this.swingB.viewType || b.viewType || 'face-on';

    if (viewA !== viewB) {
      this.els.deltaTable.innerHTML = `<div class="empty-state">샷 A(${viewA === 'dtl' ? '후면' : '정면'})와 샷 B(${viewB === 'dtl' ? '후면' : '정면'})의 촬영 각도가 다릅니다. 같은 각도의 샷끼리 선택하면 정량 차이표가 표시됩니다.</div>`;
      return;
    }

    const rows =
      viewA === 'dtl'
        ? [
            { label: '배치기 (얼리 익스텐션)', va: a.earlyExtensionPct, vb: b.earlyExtensionPct, unit: '%', warnDiff: 7 },
            { label: '척추 숙임 변화', va: a.spineLossDeg, vb: b.spineLossDeg, unit: '°', warnDiff: 5 },
            { label: '엎어침 vs 샬로잉', va: a.ottShiftPct, vb: b.ottShiftPct, unit: '%', warnDiff: 8 },
            { label: '백스윙 탑 손 깊이', va: a.topHandDepthPct, vb: b.topHandDepthPct, unit: '%', warnDiff: 8 },
            { label: '임팩트 손 들림', va: a.impactHandRisePct, vb: b.impactHandRisePct, unit: '%', warnDiff: 7 },
            { label: '머리 앞뒤 움직임', va: a.headForwardPct, vb: b.headForwardPct, unit: '%', warnDiff: 7 },
            { label: '머리 업다운 (임팩트)', va: a.headDropImpactPct, vb: b.headDropImpactPct, unit: '%', warnDiff: 7 },
            { label: '스윙 템포 비율', va: a.tempoRatio, vb: b.tempoRatio, unit: ':1', warnDiff: 0.6 }
          ]
        : [
            { label: '머리 스웨이 (탑)', va: a.headSwayTopPct, vb: b.headSwayTopPct, unit: '%', warnDiff: 8 },
            { label: '머리 업다운 (임팩트)', va: a.headDropImpactPct, vb: b.headDropImpactPct, unit: '%', warnDiff: 7 },
            { label: '임팩트 체중이동', va: a.hipSlideImpactPct, vb: b.hipSlideImpactPct, unit: '%', warnDiff: 8 },
            { label: '척추 기울기 (임팩트)', va: a.spineTiltImpact, vb: b.spineTiltImpact, unit: '°', warnDiff: 5 },
            { label: '핸드퍼스트', va: a.handFirstPct, vb: b.handFirstPct, unit: '%', warnDiff: 6 },
            { label: '왼팔 펴짐 (팔로우)', va: a.leadArmFollowDeg, vb: b.leadArmFollowDeg, unit: '°', warnDiff: 10 },
            { label: '백스윙 골반 스웨이', va: a.hipSwayTopPct, vb: b.hipSwayTopPct, unit: '%', warnDiff: 8 },
            { label: '스윙 템포 비율', va: a.tempoRatio, vb: b.tempoRatio, unit: ':1', warnDiff: 0.6 }
          ];

    const header = `
      <div class="delta-row header">
        <span>지표</span><span>샷 A</span><span>샷 B</span><span>차이 (B−A)</span>
      </div>`;

    const body = rows
      .map((r) => {
        const diff = Math.round((r.vb - r.va) * 10) / 10;
        const sign = diff > 0 ? '+' : '';
        const cls = Math.abs(diff) >= r.warnDiff ? 'status-warn' : 'status-good';
        return `
          <div class="delta-row">
            <span>${r.label}</span>
            <span>${r.va}${r.unit}</span>
            <span>${r.vb}${r.unit}</span>
            <span class="${cls}"><strong>${sign}${diff}${r.unit}</strong></span>
          </div>`;
      })
      .join('');

    this.els.deltaTable.innerHTML = header + body;
  }
}
