/**
 * Direct client-side Gemini 4 API integration.
 * Supports both Google AI Studio keys (AIza...) and Vertex AI Express Mode keys (AQ....),
 * authenticates via `x-goog-api-key` header, and auto-retries across API versions (v1beta/v1alpha & v1beta1/v1).
 */

function stripDataUrlPrefix(dataUrl) {
  const idx = dataUrl.indexOf(',');
  return idx >= 0 ? dataUrl.slice(idx + 1) : dataUrl;
}

export function cleanApiKey(rawKey) {
  return (rawKey || '').replace(/\s+/g, '');
}

export function isVertexExpressKey(apiKey) {
  return cleanApiKey(apiKey).startsWith('AQ.');
}

function normalizeModelId(model) {
  return (model || 'gemini-4-neon').trim().replace(/^models\//, '').replace(/^publishers\/google\/models\//, '');
}

function buildCandidateEndpoints(apiKey, modelId) {
  const m = encodeURIComponent(normalizeModelId(modelId));
  if (isVertexExpressKey(apiKey)) {
    return [
      {
        label: 'Vertex Express (v1beta1)',
        url: `https://aiplatform.googleapis.com/v1beta1/publishers/google/models/${m}:generateContent`
      },
      {
        label: 'Vertex Express (v1)',
        url: `https://aiplatform.googleapis.com/v1/publishers/google/models/${m}:generateContent`
      }
    ];
  }
  return [
    {
      label: 'AI Studio (v1beta)',
      url: `https://generativelanguage.googleapis.com/v1beta/models/${m}:generateContent`
    },
    {
      label: 'AI Studio (v1alpha)',
      url: `https://generativelanguage.googleapis.com/v1alpha/models/${m}:generateContent`
    }
  ];
}

function explainGoogleError(status, errJson, rawText, keyTypeLabel, modelId) {
  const errObj = errJson?.error || {};
  const msg = errObj.message || rawText.slice(0, 220);
  const details = Array.isArray(errObj.details) ? errObj.details : [];
  const reason = details.find((d) => d.reason)?.reason || errObj.status || '';

  if (status === 403) {
    if (/SERVICE_DISABLED|has not been used in project/i.test(msg + ' ' + reason)) {
      return `[403 API 미활성화] 이 키의 Google Cloud 프로젝트에서 Generative Language API(또는 Vertex AI API)가 꺼져 있습니다. Google AI Studio에서 "새 프로젝트에 API 키 만들기"로 새로 발급하거나 Cloud Console에서 해당 API를 사용(Enable) 설정해 주세요.\n원문: ${msg}`;
    }
    if (/BILLING|billing|quota|tier|paid/i.test(msg + ' ' + reason)) {
      return `[403 결제/티어 권한 필요] 현재 프로젝트는 무료 티어 상태라 "${modelId}" 호출 권한이 막혀 있습니다. Google AI Studio(aistudio.google.com/apikey)에서 결제 계정이 연결된(Pay-as-you-go / Tier 1) 프로젝트의 키를 사용하시면 gemini-4-neon을 바로 쓸 수 있습니다.\n원문: ${msg}`;
    }
    if (/API_KEY_HTTP_REFERRER_BLOCKED|referer/i.test(msg + ' ' + reason)) {
      return `[403 웹사이트 제한 차단] API 키의 HTTP 리퍼러 제한에 https://innorkc.github.io/* 가 빠져 있습니다. 키 제한을 해제하거나 해당 주소를 추가해 주세요.\n원문: ${msg}`;
    }
    if (/API_KEY_SERVICE_BLOCKED/i.test(msg + ' ' + reason)) {
      return `[403 API 제한 차단] 이 API 키에 걸린 "API 제한사항"에서 Generative Language API가 허용되지 않았습니다. 키 제한사항을 "키 제한 안함"으로 바꾸거나 Generative Language API를 체크해 주세요.\n원문: ${msg}`;
    }
    return `[403 권한 거부 · ${keyTypeLabel}] "${modelId}" 모델 호출이 거부되었습니다 (${reason || 'PERMISSION_DENIED'}).\n• AI Studio에서 "새 프로젝트에 API 키 만들기"로 발급한 키(AIza...)인지, 그리고 Gemini 4 Neon 사용을 위한 프로젝트 권한/결제 연결 여부를 확인해 주세요.\n원문: ${msg}`;
  }

  if (status === 429) {
    return `[429 할당량 초과] "${modelId}" 모델의 현재 프로젝트 무료 한도가 0이거나 요청 한도를 초과했습니다.\n원문: ${msg}`;
  }

  if (status === 400 && /API_KEY_INVALID|key not valid/i.test(msg + ' ' + reason)) {
    return `[400 유효하지 않은 키] 입력한 API 키 문자열이 올바르지 않습니다. "👁️ 키 보기"를 눌러 앞뒤 글자가 잘리지 않았는지 확인해 주세요.\n원문: ${msg}`;
  }

  return `[오류 ${status} · ${keyTypeLabel}] ${msg}`;
}

async function callGenerateContent({ apiKey, model, contents, maxOutputTokens = 1600, temperature = 0.4 }) {
  const key = cleanApiKey(apiKey);
  if (!key) {
    throw new Error('설정 탭에서 Gemini API 키를 먼저 입력해 주세요.');
  }

  const modelId = normalizeModelId(model);
  const candidates = buildCandidateEndpoints(key, modelId);
  const keyTypeLabel = isVertexExpressKey(key) ? 'Vertex Express(AQ.)' : 'AI Studio(AIza)';

  let lastErrorMsg = '';

  for (const ep of candidates) {
    const res = await fetch(ep.url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': key
      },
      body: JSON.stringify({
        contents,
        generationConfig: {
          temperature,
          maxOutputTokens
        }
      })
    });

    if (res.ok) {
      const data = await res.json();
      const text = data?.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('\n').trim();
      if (!text) {
        throw new Error('응답은 성공했으나 텍스트가 비어 있습니다.');
      }
      return { text, endpointUsed: ep.label, modelUsed: modelId };
    }

    const rawText = await res.text().catch(() => '');
    let errJson = null;
    try {
      errJson = JSON.parse(rawText);
    } catch {}

    lastErrorMsg = explainGoogleError(res.status, errJson, rawText, ep.label, modelId);

    // Retry next endpoint version only on 404 or 403
    if (res.status !== 404 && res.status !== 403) {
      break;
    }
  }

  throw new Error(lastErrorMsg || `${keyTypeLabel} 호출 실패`);
}

/**
 * Quick connection test for Settings tab.
 * If the selected model is blocked by free-tier limits (403/404/429) on an AIza... key,
 * automatically probes free-tier candidate models and returns the first working one!
 */
export async function testGeminiConnection({ apiKey, model = 'gemini-4-neon', autoFindFree = true }) {
  const key = cleanApiKey(apiKey);
  if (!key) {
    throw new Error('설정 탭에서 Gemini API 키를 먼저 입력해 주세요.');
  }

  if (isVertexExpressKey(key)) {
    throw new Error(
      '현재 입력된 키는 "AQ."로 시작하는 Vertex AI(유료 결제 필수) 키입니다.\n무료로 사용하시려면 https://aistudio.google.com/app/apikey 에서 "AIza..."로 시작하는 일반 Gemini API 키를 발급해 붙여넣어 주세요.'
    );
  }

  const preferred = normalizeModelId(model);
  const freeCandidates = [
    preferred,
    'gemini-4-hydrogen',
    'gemini-3.8-flash',
    'gemini-3.6-flash',
    'gemini-3.5-flash-lite',
    'gemini-3-flash-preview'
  ].filter((v, idx, arr) => v && arr.indexOf(v) === idx);

  const targets = autoFindFree ? freeCandidates : [preferred];
  let lastErr = null;

  for (const candidate of targets) {
    try {
      const result = await callGenerateContent({
        apiKey: key,
        model: candidate,
        contents: [{ role: 'user', parts: [{ text: '연결 테스트입니다. "OK"라고만 답하세요.' }] }],
        maxOutputTokens: 32,
        temperature: 0
      });
      return result;
    } catch (err) {
      lastErr = err;
      // Stop immediately on invalid API key (400)
      if (/\[400 유효하지 않은 키\]/.test(err.message)) {
        throw err;
      }
    }
  }

  throw lastErr || new Error('사용 가능한 무료 모델을 찾지 못했습니다.');
}

/**
 * Fetch the live list of generateContent-capable Gemini models available for the user's API key.
 */
export async function fetchAvailableGeminiModels(apiKey) {
  const key = cleanApiKey(apiKey);
  if (!key) {
    throw new Error('먼저 Gemini API Key를 입력해 주세요.');
  }

  if (isVertexExpressKey(key)) {
    return [
      { id: 'gemini-4-neon', displayName: 'Gemini 4 Neon (기본)' },
      { id: 'gemini-4-argon', displayName: 'Gemini 4 Argon' },
      { id: 'gemini-4-carbon', displayName: 'Gemini 4 Carbon' },
      { id: 'gemini-4-hydrogen', displayName: 'Gemini 4 Hydrogen' },
      { id: 'gemini-3.8-flash', displayName: 'Gemini 3.8 Flash' }
    ];
  }

  const res = await fetch('https://generativelanguage.googleapis.com/v1beta/models', {
    headers: { 'x-goog-api-key': key }
  });
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`모델 목록 조회 실패 (${res.status}): ${errText.slice(0, 180)}`);
  }
  const data = await res.json();
  const models = (data.models || [])
    .filter(
      (m) =>
        m.name &&
        Array.isArray(m.supportedGenerationMethods) &&
        m.supportedGenerationMethods.includes('generateContent') &&
        !/embedding|tts|imagen|aqa|robotics/i.test(m.name)
    )
    .map((m) => ({
      id: m.name.replace(/^models\//, ''),
      displayName: m.displayName || m.name.replace(/^models\//, '')
    }));

  // Ensure gemini-4-neon is prioritized at the top if available
  models.sort((a, b) => {
    if (a.id === 'gemini-4-neon') return -1;
    if (b.id === 'gemini-4-neon') return 1;
    return b.id.localeCompare(a.id, undefined, { numeric: true });
  });
  return models;
}

export async function requestAiCoaching({ apiKey, model = 'gemini-4-neon', swing, baselineSwing = null }) {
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

  const res = await callGenerateContent({
    apiKey,
    model,
    contents: [{ role: 'user', parts }],
    maxOutputTokens: 1600,
    temperature: 0.4
  });

  return res.text;
}
