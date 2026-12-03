/**
 * Direct client-side Gemini API call for deep Face-On swing + ball flight coaching.
 * Sends 4 keyframe snapshots (Address, Top, Impact, Follow-through) + quantitative metrics
 * + Golfzon ball flight result + optional diff against the user's Best Shot baseline.
 */

function stripDataUrlPrefix(dataUrl) {
  const idx = dataUrl.indexOf(',');
  return idx >= 0 ? dataUrl.slice(idx + 1) : dataUrl;
}

function isVertexExpressKey(apiKey) {
  return typeof apiKey === 'string' && apiKey.trim().startsWith('AQ.');
}

/**
 * Fetch the live list of generateContent-capable Gemini models available for the user's API key.
 * Supports both AI Studio (AIza...) and Vertex AI Express Mode (AQ....) keys.
 */
export async function fetchAvailableGeminiModels(apiKey) {
  if (!apiKey || !apiKey.trim()) {
    throw new Error('먼저 Gemini API Key를 입력해 주세요.');
  }
  const key = apiKey.trim();

  // Vertex AI Express Mode keys (AQ.) do not expose the AI Studio /v1beta/models list endpoint
  if (isVertexExpressKey(key)) {
    return [
      { id: 'gemini-4-argon', displayName: 'Gemini 4 Argon (Vertex Express 추천)' },
      { id: 'gemini-4-neon', displayName: 'Gemini 4 Neon (Vertex Express)' },
      { id: 'gemini-4-carbon', displayName: 'Gemini 4 Carbon (Vertex Express)' },
      { id: 'gemini-3.8-flash', displayName: 'Gemini 3.8 Flash' },
      { id: 'gemini-2.5-flash', displayName: 'Gemini 2.5 Flash (안정판)' },
      { id: 'gemini-2.5-pro', displayName: 'Gemini 2.5 Pro (안정판)' }
    ];
  }

  const url = `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(key)}`;
  const res = await fetch(url);
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`모델 목록 조회 실패 (${res.status}): ${errText.slice(0, 160)}`);
  }
  const data = await res.json();
  const models = (data.models || [])
    .filter(
      (m) =>
        m.name?.startsWith('models/gemini-') &&
        Array.isArray(m.supportedGenerationMethods) &&
        m.supportedGenerationMethods.includes('generateContent') &&
        !/embedding|tts|imagen|aqa|robotics/i.test(m.name)
    )
    .map((m) => ({
      id: m.name.replace(/^models\//, ''),
      displayName: m.displayName || m.name.replace(/^models\//, '')
    }));

  // Sort newest generation first (reverse lexicographical works well for gemini-4 > gemini-3 > gemini-2.5)
  models.sort((a, b) => b.id.localeCompare(a.id, undefined, { numeric: true }));
  return models;
}

export async function requestAiCoaching({ apiKey, model = 'gemini-4-argon', swing, baselineSwing = null }) {
  if (!apiKey || !apiKey.trim()) {
    throw new Error('설정 탭에서 개인 Gemini API 키를 먼저 입력해 주세요.');
  }

  const m = swing.metrics;
  const baselineBlock = baselineSwing
    ? `
[참고: 사용자의 같은 클럽 '⭐ 베스트 샷' 기준 수치]
- 기준 샷 구질: ${baselineSwing.ballFlight} (${baselineSwing.distance ? baselineSwing.distance + 'm' : '비거리 미입력'})
- 머리 스웨이(탑): 기준 ${baselineSwing.metrics.headSwayTopPct}% vs 현재 ${m.headSwayTopPct}% (차이 ${(m.headSwayTopPct - baselineSwing.metrics.headSwayTopPct).toFixed(1)}%)
- 머리 업다운(임팩트): 기준 ${baselineSwing.metrics.headDropImpactPct}% vs 현재 ${m.headDropImpactPct}%
- 임팩트 체중이동: 기준 ${baselineSwing.metrics.hipSlideImpactPct}% vs 현재 ${m.hipSlideImpactPct}%
- 척추 기울기(임팩트): 기준 ${baselineSwing.metrics.spineTiltImpact}° vs 현재 ${m.spineTiltImpact}°
- 핸드퍼스트: 기준 ${baselineSwing.metrics.handFirstPct}% vs 현재 ${m.handFirstPct}%
- 왼팔 펴짐(팔로우스루): 기준 ${baselineSwing.metrics.leadArmFollowDeg}° vs 현재 ${m.leadArmFollowDeg}°
- 템포 비율: 기준 ${baselineSwing.metrics.tempoRatio}:1 vs 현재 ${m.tempoRatio}:1
`
    : '\n(현재 저장된 같은 클럽의 베스트 샷 기준 데이터가 없어 단독 정밀 분석으로 진행합니다.)';

  const prompt = `당신은 PGA 투어 생체역학 데이터에 정통한 한국어 골프 스윙 코치입니다.
아래는 골프존 나스모(NASMO) **정면(Face-On)** 영상에서 추출한 핵심 4구간 스냅샷(어드레스, 백스윙 탑, 임팩트, 팔로우스루)과 MediaPipe 관절 기반 정량 지표, 그리고 사용자가 입력한 골프존 실제 구질 데이터입니다.

정면 영상의 한계(스윙 플레인·배치기는 직접 보이지 않음)를 솔직히 인지하되, **정면에서 확인된 몸의 움직임과 실제 구질 결과를 논리적으로 연결**해서 실질적인 코칭을 제공하세요. 뻔한 교과서식 칭찬은 줄이고 핵심 원인 위주로 명확하게 작성하세요.

[샷 정보]
- 클럽: ${swing.club}
- 골프존 구질: ${swing.ballFlight}
- 샷 평가: ${swing.quality === 'good' ? '베스트 샷' : swing.quality === 'miss' ? '미스 샷' : '보통 샷'}
- 비거리: ${swing.distance ? swing.distance + 'm' : '미입력'} / 볼스피드: ${swing.ballSpeed ? swing.ballSpeed + 'm/s' : '미입력'}
- 스윙 방향: ${swing.handedness === 'left' ? '왼손잡이' : '오른손잡이'}
- 사용자 메모: ${swing.memo || '없음'}

[정면 관절 정량 지표]
- 백스윙 탑 머리 스웨이: ${m.headSwayTopPct}% (어깨너비 대비, +는 뒤로 밀림)
- 임팩트 머리 업다운: ${m.headDropImpactPct}% (+는 내려앉음, -는 헤드업)
- 백스윙 골반 스웨이: ${m.hipSwayTopPct}%
- 임팩트 체중 이동(골반 슬라이드): ${m.hipSlideImpactPct}% (+는 타겟 방향 이동)
- 척추 기울기: 어드레스 ${m.spineTiltAddr}° → 탑 ${m.spineTiltTop}° → 임팩트 ${m.spineTiltImpact}° (-값은 역피벗/상체 덤빔)
- 임팩트 핸드퍼스트: ${m.handFirstPct}% (+는 손이 앞섬, -는 캐스팅/플리핑)
- 왼팔 펴짐 각도: 임팩트 ${m.leadArmImpactDeg}° / 팔로우스루 ${m.leadArmFollowDeg}°
- 스윙 템포: ${m.tempoRatio} : 1 (백스윙 ${m.backswingSec}s / 다운스윙 ${m.downswingSec}s)
${baselineBlock}

아래 4개 섹션 형식으로 간결하고 실전적으로 답변해 주세요:
### 1. 구질과 스윙의 핵심 인과관계
(입력된 구질이 왜 나왔는지 정면 이미지와 수치를 근거로 2~3문장 설명)

### 2. 현재 스윙에서 잘 유지되고 있는 점
(유지해야 할 강점 1~2가지)

### 3. 우선 교정 포인트 (최대 2가지)
(가장 임팩트가 큰 원인 1~2개만 구체적 수치와 함께 제시)

### 4. 다음 연습장(GDR/스크린) 추천 드릴
(바로 따라 할 수 있는 구체적인 체크포인트/드릴 1~2가지)`;

  const parts = [{ text: prompt }];

  const order = ['address', 'top', 'impact', 'follow'];
  const labels = {
    address: '어드레스',
    top: '백스윙 탑',
    impact: '임팩트',
    follow: '팔로우스루'
  };

  if (swing.keyframes) {
    for (const key of order) {
      const img = swing.keyframes[key];
      if (img) {
        parts.push({ text: `[스냅샷: ${labels[key]}]` });
        parts.push({
          inlineData: {
            mimeType: 'image/jpeg',
            data: stripDataUrlPrefix(img)
          }
        });
      }
    }
  }

  const trimmedKey = apiKey.trim();
  const encodedModel = encodeURIComponent(model);
  const endpoint = isVertexExpressKey(trimmedKey)
    ? `https://aiplatform.googleapis.com/v1/publishers/google/models/${encodedModel}:generateContent?key=${encodeURIComponent(trimmedKey)}`
    : `https://generativelanguage.googleapis.com/v1beta/models/${encodedModel}:generateContent?key=${encodeURIComponent(trimmedKey)}`;

  const res = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [{ role: 'user', parts }],
      generationConfig: {
        temperature: 0.4,
        maxOutputTokens: 1600
      }
    })
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    if (res.status === 429) {
      throw new Error(
        `할당량 초과(429): "${model}" 모델은 무료 티어 한도가 없거나 초과되었습니다. 설정 탭에서 flash-lite 또는 2.5-flash 모델로 변경해 보세요.`
      );
    }
    if (res.status === 404) {
      throw new Error(
        `모델 없음(404): "${model}" 모델을 이 API 키에서 사용할 수 없습니다. 설정 탭에서 "최신 모델 불러오기"를 눌러 다른 모델을 선택해 주세요.`
      );
    }
    throw new Error(`Gemini API 오류 (${res.status}): ${errText.slice(0, 180)}`);
  }

  const data = await res.json();
  const text = data?.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('\n').trim();
  if (!text) {
    throw new Error('Gemini 응답에서 텍스트를 받지 못했습니다.');
  }
  return text;
}
