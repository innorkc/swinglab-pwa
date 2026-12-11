/**
 * Clean, dark-theme vector golf biomechanics reference diagrams (SVG)
 * for side-by-side comparison against the user's own swing snapshot in AI coaching.
 */

export const DIAGRAMS = {
  driver_upper: {
    title: '모범 자세: 드라이버 어퍼블로우',
    caption: '머리·상체는 공 뒤(척추 우측 기울기 10~28°), 올려치는 임팩트',
    svg: `<svg viewBox="0 0 240 240" xmlns="http://www.w3.org/2000/svg">
      <rect width="240" height="240" fill="#0b131a"/>
      <line x1="20" y1="212" x2="220" y2="212" stroke="#263847" stroke-width="2"/>
      <!-- Reference axis -->
      <line x1="138" y1="36" x2="138" y2="212" stroke="#38bdf8" stroke-width="1.5" stroke-dasharray="4 4" opacity="0.6"/>
      <!-- Golfer body tilted behind ball (target -> right) -->
      <circle cx="108" cy="68" r="14" fill="none" stroke="#e2e8f0" stroke-width="3"/>
      <line x1="112" y1="82" x2="128" y2="142" stroke="#facc15" stroke-width="4" stroke-linecap="round"/>
      <!-- Legs -->
      <line x1="128" y1="142" x2="152" y2="210" stroke="#e2e8f0" stroke-width="3.5" stroke-linecap="round"/>
      <line x1="128" y1="142" x2="96" y2="210" stroke="#e2e8f0" stroke-width="3.5" stroke-linecap="round"/>
      <!-- Arms & Club neutral/upper blow -->
      <line x1="115" y1="98" x2="144" y2="142" stroke="#10b981" stroke-width="3.5" stroke-linecap="round"/>
      <line x1="144" y1="142" x2="150" y2="202" stroke="#38bdf8" stroke-width="3" stroke-linecap="round"/>
      <!-- Tee & Ball -->
      <line x1="158" y1="196" x2="158" y2="212" stroke="#94a3b8" stroke-width="2"/>
      <circle cx="158" cy="192" r="5" fill="#f8fafc"/>
      <!-- Upward attack arrow -->
      <path d="M 122 204 Q 158 202 194 172" fill="none" stroke="#10b981" stroke-width="3" stroke-linecap="round"/>
      <polygon points="198,168 186,170 193,179" fill="#10b981"/>
      <text x="16" y="24" fill="#10b981" font-size="11" font-weight="700">✓ 상체 공 뒤 유지 + 어퍼블로우</text>
      <text x="16" y="40" fill="#94a3b8" font-size="10">척추 우측 측굴 10~28° · 중립 손위치</text>
    </svg>`
  },

  iron_handfirst: {
    title: '모범 자세: 아이언 핸드퍼스트',
    caption: '타겟 쪽 체중이동 + 손이 공보다 앞선 다운블로우 압축',
    svg: `<svg viewBox="0 0 240 240" xmlns="http://www.w3.org/2000/svg">
      <rect width="240" height="240" fill="#0b131a"/>
      <line x1="20" y1="212" x2="220" y2="212" stroke="#263847" stroke-width="2"/>
      <!-- Target shift arrow -->
      <line x1="118" y1="138" x2="152" y2="138" stroke="#10b981" stroke-width="2.5"/>
      <polygon points="156,138 147,133 147,143" fill="#10b981"/>
      <!-- Head & Spine -->
      <circle cx="118" cy="68" r="14" fill="none" stroke="#e2e8f0" stroke-width="3"/>
      <line x1="120" y1="82" x2="134" y2="142" stroke="#facc15" stroke-width="4" stroke-linecap="round"/>
      <!-- Legs -->
      <line x1="134" y1="142" x2="152" y2="210" stroke="#e2e8f0" stroke-width="3.5" stroke-linecap="round"/>
      <line x1="134" y1="142" x2="96" y2="210" stroke="#e2e8f0" stroke-width="3.5" stroke-linecap="round"/>
      <!-- Hands ahead of ball -->
      <line x1="124" y1="98" x2="152" y2="144" stroke="#10b981" stroke-width="3.5" stroke-linecap="round"/>
      <line x1="152" y1="144" x2="136" y2="208" stroke="#38bdf8" stroke-width="3" stroke-linecap="round"/>
      <!-- Ball on ground -->
      <circle cx="136" cy="207" r="5" fill="#f8fafc"/>
      <!-- Down-blow arrow -->
      <path d="M 102 184 Q 134 208 176 206" fill="none" stroke="#10b981" stroke-width="2.5" stroke-dasharray="4 3"/>
      <text x="16" y="24" fill="#10b981" font-size="11" font-weight="700">✓ 손이 공보다 앞선 핸드퍼스트</text>
      <text x="16" y="40" fill="#94a3b8" font-size="10">체중 타겟 이동 + 공 먼저 타격</text>
    </svg>`
  },

  head_axis: {
    title: '모범 자세: 두개골 중심축 유지',
    caption: '고개 회전은 OK · 머리 중심은 박스 안에 안정 유지',
    svg: `<svg viewBox="0 0 240 240" xmlns="http://www.w3.org/2000/svg">
      <rect width="240" height="240" fill="#0b131a"/>
      <line x1="20" y1="212" x2="220" y2="212" stroke="#263847" stroke-width="2"/>
      <!-- Ideal Head Box -->
      <rect x="96" y="48" width="48" height="48" rx="6" fill="rgba(56,189,248,0.08)" stroke="#38bdf8" stroke-width="2" stroke-dasharray="5 4"/>
      <circle cx="120" cy="72" r="14" fill="none" stroke="#10b981" stroke-width="3"/>
      <circle cx="120" cy="72" r="4" fill="#38bdf8"/>
      <!-- Spine & Coil -->
      <line x1="120" y1="86" x2="120" y2="146" stroke="#facc15" stroke-width="4" stroke-linecap="round"/>
      <line x1="120" y1="146" x2="148" y2="210" stroke="#e2e8f0" stroke-width="3.5" stroke-linecap="round"/>
      <line x1="120" y1="146" x2="92" y2="210" stroke="#e2e8f0" stroke-width="3.5" stroke-linecap="round"/>
      <!-- Backswing arms -->
      <line x1="120" y1="100" x2="82" y2="74" stroke="#10b981" stroke-width="3.5" stroke-linecap="round"/>
      <line x1="82" y1="74" x2="132" y2="38" stroke="#38bdf8" stroke-width="2.5" stroke-linecap="round"/>
      <!-- Rotation arc around axis -->
      <path d="M 98 118 Q 120 128 142 118" fill="none" stroke="#10b981" stroke-width="2.5"/>
      <polygon points="145,116 136,115 140,123" fill="#10b981"/>
      <text x="16" y="24" fill="#10b981" font-size="11" font-weight="700">✓ 제자리 회전 (머리 축 유지)</text>
      <text x="16" y="40" fill="#94a3b8" font-size="10">좌우 스웨이 최소화 · 자연 회전 OK</text>
    </svg>`
  },

  release_p8: {
    title: '모범 자세: P8 양팔 신전 릴리스',
    caption: '허리 높이에서 양팔이 타겟 쪽으로 쭉 뻗어지는 삼각형 유지',
    svg: `<svg viewBox="0 0 240 240" xmlns="http://www.w3.org/2000/svg">
      <rect width="240" height="240" fill="#0b131a"/>
      <line x1="20" y1="212" x2="220" y2="212" stroke="#263847" stroke-width="2"/>
      <!-- Body facing target -->
      <circle cx="110" cy="68" r="14" fill="none" stroke="#e2e8f0" stroke-width="3"/>
      <line x1="112" y1="82" x2="122" y2="144" stroke="#facc15" stroke-width="4" stroke-linecap="round"/>
      <line x1="122" y1="144" x2="146" y2="210" stroke="#e2e8f0" stroke-width="3.5" stroke-linecap="round"/>
      <line x1="122" y1="144" x2="94" y2="210" stroke="#e2e8f0" stroke-width="3.5" stroke-linecap="round"/>
      <!-- Straight extended arms at waist height (P8) -->
      <line x1="115" y1="96" x2="174" y2="128" stroke="#10b981" stroke-width="4" stroke-linecap="round"/>
      <line x1="174" y1="128" x2="220" y2="126" stroke="#38bdf8" stroke-width="3" stroke-linecap="round"/>
      <!-- Extension arrow -->
      <line x1="176" y1="144" x2="212" y2="144" stroke="#10b981" stroke-width="2.5"/>
      <polygon points="216,144 207,139 207,149" fill="#10b981"/>
      <text x="16" y="24" fill="#10b981" font-size="11" font-weight="700">✓ 왼팔 155°+ 시원한 아크 신전</text>
      <text x="16" y="40" fill="#94a3b8" font-size="10">허리 높이 릴리스 (치킨윙 방지)</text>
    </svg>`
  },

  dtl_buttline: {
    title: '모범 자세: 후면 엉덩이 선 유지',
    caption: '임팩트까지 엉덩이가 빨간 기준선에 붙어 전경각 유지',
    svg: `<svg viewBox="0 0 240 240" xmlns="http://www.w3.org/2000/svg">
      <rect width="240" height="240" fill="#0b131a"/>
      <line x1="20" y1="212" x2="220" y2="212" stroke="#263847" stroke-width="2"/>
      <!-- Butt Line -->
      <line x1="88" y1="54" x2="88" y2="212" stroke="#ef4444" stroke-width="2" stroke-dasharray="5 4"/>
      <!-- Golfer DTL posture touching butt line -->
      <circle cx="136" cy="76" r="13" fill="none" stroke="#e2e8f0" stroke-width="3"/>
      <line x1="90" y1="136" x2="130" y2="88" stroke="#facc15" stroke-width="4" stroke-linecap="round"/>
      <line x1="90" y1="136" x2="112" y2="174" stroke="#e2e8f0" stroke-width="3.5" stroke-linecap="round"/>
      <line x1="112" y1="174" x2="106" y2="210" stroke="#e2e8f0" stroke-width="3.5" stroke-linecap="round"/>
      <!-- Arms & Club -->
      <line x1="126" y1="98" x2="146" y2="146" stroke="#10b981" stroke-width="3.5" stroke-linecap="round"/>
      <line x1="146" y1="146" x2="174" y2="206" stroke="#38bdf8" stroke-width="3" stroke-linecap="round"/>
      <circle cx="176" cy="208" r="4.5" fill="#f8fafc"/>
      <!-- Check mark at hip -->
      <circle cx="90" cy="136" r="6" fill="#10b981"/>
      <text x="16" y="24" fill="#10b981" font-size="11" font-weight="700">✓ 엉덩이 선(벽) 유지 — 배치기 방지</text>
      <text x="16" y="40" fill="#94a3b8" font-size="10">어드레스 척추 숙임 각도 그대로 임팩트</text>
    </svg>`
  },

  dtl_shallowing: {
    title: '모범 자세: 후면 샬로잉 (인-아웃)',
    caption: '다운스윙 시 손이 백스윙보다 안쪽(몸 쪽)으로 떨어져 진입',
    svg: `<svg viewBox="0 0 240 240" xmlns="http://www.w3.org/2000/svg">
      <rect width="240" height="240" fill="#0b131a"/>
      <line x1="20" y1="212" x2="220" y2="212" stroke="#263847" stroke-width="2"/>
      <!-- Backswing path (cyan) -->
      <path d="M 148 152 Q 112 110 92 64" fill="none" stroke="#38bdf8" stroke-width="2.5" stroke-dasharray="4 4"/>
      <!-- Bad OTT path (red) -->
      <path d="M 92 64 Q 146 92 162 152" fill="none" stroke="#ef4444" stroke-width="2" stroke-dasharray="3 3" opacity="0.65"/>
      <!-- Good Shallowing path (emerald) -->
      <path d="M 92 64 Q 84 118 144 152" fill="none" stroke="#10b981" stroke-width="3.5" stroke-linecap="round"/>
      <polygon points="146,154 136,153 141,145" fill="#10b981"/>
      <!-- Golfer silhouette -->
      <circle cx="134" cy="78" r="12" fill="none" stroke="#94a3b8" stroke-width="2.5"/>
      <line x1="96" y1="138" x2="128" y2="90" stroke="#94a3b8" stroke-width="3" stroke-linecap="round"/>
      <circle cx="176" cy="208" r="4.5" fill="#f8fafc"/>
      <text x="16" y="24" fill="#10b981" font-size="11" font-weight="700">✓ 초록: 안쪽 샬로잉 (인-아웃)</text>
      <text x="16" y="40" fill="#ef4444" font-size="10">✕ 빨강: 바깥쪽 엎어침 (슬라이스 원인)</text>
    </svg>`
  }
};
