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
  // Both modern Google AI Studio Auth Keys (AQ.) and legacy keys (AIza...)
  // use generativelanguage.googleapis.com first (supports free tier!).
  // Only fall back to Vertex AI Express if AI Studio returns 404.
  const list = [
    {
      label: 'Google AI Studio (v1beta)',
      url: `https://generativelanguage.googleapis.com/v1beta/models/${m}:generateContent`
    },
    {
      label: 'Google AI Studio (v1alpha)',
      url: `https://generativelanguage.googleapis.com/v1alpha/models/${m}:generateContent`
    }
  ];
  return list;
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

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function callGenerateContent({
  apiKey,
  proxyUrl = '',
  accessCode = '',
  aiMode = 'personal',
  model,
  contents,
  maxOutputTokens = 6144,
  temperature = 0.4,
  thinkingLevel = 'medium',
  onStatus = null
}) {
  const useProxy = aiMode === 'proxy' && proxyUrl && proxyUrl.trim();
  const key = cleanApiKey(apiKey);
  const modelId = normalizeModelId(model);
  const isGemini4 = /^gemini-4-/i.test(modelId);
  const effectiveThinkingLevel = isGemini4 && ['low', 'medium', 'high', 'xhigh'].includes(thinkingLevel)
    ? thinkingLevel
    : null;

  if (useProxy) {
    const cleanProxy = proxyUrl.trim();
    if (!/^https:\/\/[^\s]+$/i.test(cleanProxy) && !/^http:\/\/localhost/i.test(cleanProxy)) {
      throw new Error('올바른 HTTPS 중계 서버 주소를 입력해 주세요. (예: https://swinglab-ai-proxy.xxxx.workers.dev)');
    }
    if (!accessCode || !accessCode.trim()) {
      throw new Error('설정 탭에서 초대 비밀번호를 먼저 입력해 주세요.');
    }

    let lastErrorMsg = '';
    let lastStatus = 0;

    for (let attempt = 1; attempt <= 4; attempt++) {
      const proxyPayload = {
        model: modelId,
        contents,
        temperature,
        maxOutputTokens
      };
      if (effectiveThinkingLevel) {
        proxyPayload.thinkingLevel = effectiveThinkingLevel;
      }
      const res = await fetch(cleanProxy, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-SwingLab-Code': accessCode.trim()
        },
        body: JSON.stringify(proxyPayload)
      });

      if (res.ok) {
        const data = await res.json();
        const cand = data?.candidates?.[0];
        const parts = cand?.content?.parts || [];
        const visibleText = parts
          .filter((p) => !p.thought && typeof p.text === 'string')
          .map((p) => p.text)
          .join('\n')
          .trim();
        const fallbackText = parts
          .filter((p) => typeof p.text === 'string')
          .map((p) => p.text)
          .join('\n')
          .trim();
        const text = visibleText || fallbackText;
        if (!text) {
          const reason = cand?.finishReason || data?.promptFeedback?.blockReason || 'UNKNOWN';
          throw new Error(`응답은 성공했으나 텍스트가 비어 있습니다 (사유: ${reason}).`);
        }
        const usedModel = res.headers.get('X-SwingLab-Model') || modelId;
        const tier = res.headers.get('X-SwingLab-Tier') || 'free';
        return { text, endpointUsed: `중계 서버 (${tier === 'pro' ? 'Pro' : 'Free'})`, modelUsed: usedModel };
      }

      lastStatus = res.status;
      const rawText = await res.text().catch(() => '');
      let errJson = null;
      try { errJson = JSON.parse(rawText); } catch {}
      const msg = errJson?.error?.message || rawText.slice(0, 180);

      if (res.status === 401) {
        throw new Error(`초대 비밀번호가 일치하지 않습니다: ${msg}`);
      }
      if ((res.status === 503 || res.status === 500 || res.status === 504) && attempt < 4) {
        const waitMs = attempt * 1500;
        onStatus?.(`${modelId} 서버 일시 혼잡(${res.status}) — ${(waitMs / 1000).toFixed(1)}초 후 자동 재시도 (${attempt}/3)...`);
        await sleep(waitMs);
        continue;
      }
      lastErrorMsg = `[중계 서버 오류 ${res.status}] ${msg}`;
      break;
    }

    const err = new Error(lastErrorMsg || '중계 서버 호출 실패');
    err.status = lastStatus;
    throw err;
  }

  if (!key) {
    throw new Error('설정 탭에서 초대 비밀번호(중계 모드) 또는 개인 Gemini API 키를 먼저 입력해 주세요.');
  }

  const candidates = buildCandidateEndpoints(key, modelId);
  const keyTypeLabel = isVertexExpressKey(key) ? 'Vertex Express(AQ.)' : 'AI Studio(AIza)';

  let lastErrorMsg = '';
  let lastStatus = 0;

  for (const ep of candidates) {
    // Up to 3 attempts on temporary 503/500/504 server overload with backoff
    for (let attempt = 1; attempt <= 3; attempt++) {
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
            maxOutputTokens,
            ...(effectiveThinkingLevel ? { thinkingConfig: { thinkingLevel: effectiveThinkingLevel } } : {})
          }
        })
      });

      if (res.ok) {
        const data = await res.json();
        const cand = data?.candidates?.[0];
        const parts = cand?.content?.parts || [];
        const visibleText = parts
          .filter((p) => !p.thought && typeof p.text === 'string')
          .map((p) => p.text)
          .join('\n')
          .trim();
        const fallbackText = parts
          .filter((p) => typeof p.text === 'string')
          .map((p) => p.text)
          .join('\n')
          .trim();
        const text = visibleText || fallbackText;
        if (!text) {
          const reason = cand?.finishReason || data?.promptFeedback?.blockReason || 'UNKNOWN';
          throw new Error(`응답은 성공했으나 텍스트가 비어 있습니다 (사유: ${reason}). 다시 시도하거나 다른 모델을 선택해 주세요.`);
        }
        return { text, endpointUsed: ep.label, modelUsed: modelId };
      }

      lastStatus = res.status;
      const rawText = await res.text().catch(() => '');
      let errJson = null;
      try {
        errJson = JSON.parse(rawText);
      } catch {}

      lastErrorMsg = explainGoogleError(res.status, errJson, rawText, ep.label, modelId);

      // Temporary overload (503/500/504): wait and retry automatically
      if ((res.status === 503 || res.status === 500 || res.status === 504) && attempt < 3) {
        const waitMs = attempt === 1 ? 1600 : 3200;
        onStatus?.(`Google 서버 일시 혼잡(${res.status}) — ${(waitMs / 1000).toFixed(1)}초 후 자동 재시도 (${attempt}/2)...`);
        await sleep(waitMs);
        continue;
      }
      break;
    }

    // Retry next endpoint version only on 404 or 403
    if (lastStatus !== 404 && lastStatus !== 403) {
      break;
    }
  }

  const err = new Error(lastErrorMsg || `${keyTypeLabel} 호출 실패`);
  err.status = lastStatus;
  throw err;
}

/**
 * Quick connection test for Settings tab.
 * Works with modern Google AI Studio Auth Keys (AQ.) and legacy keys (AIza...).
 * Automatically probes free-tier candidate models and returns the first working one.
 */
export async function testGeminiConnection({
  apiKey,
  proxyUrl = '',
  accessCode = '',
  aiMode = 'personal',
  model = 'gemini-4-hydrogen',
  autoFindFree = true
}) {
  if (aiMode === 'proxy') {
    return callGenerateContent({
      aiMode: 'proxy',
      proxyUrl,
      accessCode,
      model,
      contents: [{ role: 'user', parts: [{ text: '연결 테스트입니다. "OK"라고만 답하세요.' }] }],
      maxOutputTokens: 512,
      temperature: 0
    });
  }

  const key = cleanApiKey(apiKey);
  if (!key) {
    throw new Error('설정 탭에서 Gemini API 키를 먼저 입력해 주세요.');
  }

  const preferred = normalizeModelId(model);
  const freeCandidates = [
    preferred,
    'gemini-4-hydrogen',
    'gemini-3.8-flash',
    'gemini-3.6-flash',
    'gemini-3.5-flash-lite',
    'gemini-4-argon',
    'gemini-4-neon'
  ].filter((v, idx, arr) => v && arr.indexOf(v) === idx);

  const targets = autoFindFree ? freeCandidates : [preferred];
  let lastErr = null;

  for (const candidate of targets) {
    try {
      const result = await callGenerateContent({
        apiKey: key,
        model: candidate,
        contents: [{ role: 'user', parts: [{ text: '연결 테스트입니다. "OK"라고만 답하세요.' }] }],
        maxOutputTokens: 512,
        temperature: 0
      });
      return result;
    } catch (err) {
      lastErr = err;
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

export async function requestAiCoaching({
  apiKey,
  proxyUrl = '',
  accessCode = '',
  aiMode = 'personal',
  model = 'gemini-4-hydrogen',
  coachingStyle = 'develop',
  swing,
  baselineSwing = null,
  onStatus = null
}) {
  const m = swing.metrics;
  const isDtl = (swing.viewType || m.viewType) === 'dtl';
  const viewName = isDtl ? '후면(Down-the-Line)' : '정면(Face-On)';

  const baselineBlock = baselineSwing && (baselineSwing.viewType || baselineSwing.metrics?.viewType || 'face-on') === (isDtl ? 'dtl' : 'face-on')
    ? isDtl
      ? `
[참고: 사용자의 같은 클럽 '⭐ 베스트 샷' 후면(DTL) 기준 수치]
- 기준 샷 구질: ${baselineSwing.ballFlight} (${baselineSwing.distance ? baselineSwing.distance + 'm' : '비거리 미입력'})
- 배치기(얼리 익스텐션): 기준 ${baselineSwing.metrics.earlyExtensionPct}% vs 현재 ${m.earlyExtensionPct}%
- 척추 숙임 각도 변화: 기준 ${baselineSwing.metrics.spineLossDeg}° vs 현재 ${m.spineLossDeg}°
- 엎어침(OTT)/샬로잉: 기준 ${baselineSwing.metrics.ottShiftPct}% vs 현재 ${m.ottShiftPct}%
- 임팩트 손 들림: 기준 ${baselineSwing.metrics.impactHandRisePct}% vs 현재 ${m.impactHandRisePct}%
- 템포 비율: 기준 ${baselineSwing.metrics.tempoRatio}:1 vs 현재 ${m.tempoRatio}:1
`
      : `
[참고: 사용자의 같은 클럽 '⭐ 베스트 샷' 정면(Face-On) 기준 수치]
- 기준 샷 구질: ${baselineSwing.ballFlight} (${baselineSwing.distance ? baselineSwing.distance + 'm' : '비거리 미입력'})
- 머리 스웨이(탑): 기준 ${baselineSwing.metrics.headSwayTopPct}% vs 현재 ${m.headSwayTopPct}% (차이 ${(m.headSwayTopPct - baselineSwing.metrics.headSwayTopPct).toFixed(1)}%)
- 머리 업다운(임팩트): 기준 ${baselineSwing.metrics.headDropImpactPct}% vs 현재 ${m.headDropImpactPct}%
- 임팩트 체중이동: 기준 ${baselineSwing.metrics.hipSlideImpactPct}% vs 현재 ${m.hipSlideImpactPct}%
- 척추 기울기(임팩트): 기준 ${baselineSwing.metrics.spineTiltImpact}° vs 현재 ${m.spineTiltImpact}°
- 핸드퍼스트: 기준 ${baselineSwing.metrics.handFirstPct}% vs 현재 ${m.handFirstPct}%
- 왼팔 펴짐(팔로우스루): 기준 ${baselineSwing.metrics.leadArmFollowDeg}° vs 현재 ${m.leadArmFollowDeg}°
- 템포 비율: 기준 ${baselineSwing.metrics.tempoRatio}:1 vs 현재 ${m.tempoRatio}:1
`
    : '\n(현재 저장된 같은 클럽·같은 각도의 베스트 샷 기준 데이터가 없어 단독 정밀 분석으로 진행합니다.)';

  const statusKo = { good: '정상', warn: '주의', bad: '교정필요' };
  const evalSummaryBlock =
    Array.isArray(swing.evaluations) && swing.evaluations.length > 0
      ? swing.evaluations
          .map((ev) => `- ${ev.label}: ${ev.value} [판정: ${statusKo[ev.status] || '참고'}] (${ev.note})`)
          .join('\n')
      : '';

  const metricsBlock = evalSummaryBlock
    ? `[${viewName} 개별 정량 지표 및 클럽(${swing.club}) 맞춤 판정]
${evalSummaryBlock}
(보조 수치: 어드레스→임팩트 척추각 ${
        isDtl
          ? `${m.spinePostureAddr}° → ${m.spinePostureImpact}°`
          : `${m.spineTiltAddr}° → 탑 ${m.spineTiltTop}° → 임팩트 ${m.spineTiltImpact}°`
      })`
    : isDtl
    ? `[후면(Down-the-Line) 관절 정량 지표]
- 배치기(얼리 익스텐션): ${m.earlyExtensionPct}%
- 척추 숙임 각도: 어드레스 ${m.spinePostureAddr}° → 임팩트 ${m.spinePostureImpact}° (변화 ${m.spineLossDeg}°)
- 엎어침(OTT) vs 샬로잉: ${m.ottShiftPct}%
- 백스윙 탑 손 깊이: ${m.topHandDepthPct}%
- 임팩트 손 들림: ${m.impactHandRisePct}%
- 임팩트 머리 앞뒤: ${m.headForwardPct}% / 업다운: ${m.headDropImpactPct}%
- 스윙 템포: ${m.tempoRatio} : 1`
    : `[정면(Face-On) 관절 정량 지표]
- 백스윙 탑 머리 스웨이(두개골 중심): ${m.headSwayTopPct}%
- 임팩트 머리 업다운: ${m.headDropImpactPct}%
- 백스윙 골반 스웨이: ${m.hipSwayTopPct}%
- 임팩트 체중 이동: ${m.hipSlideImpactPct}%
- 척추 기울기: 어드레스 ${m.spineTiltAddr}° → 탑 ${m.spineTiltTop}° → 임팩트 ${m.spineTiltImpact}°
- 임팩트 핸드퍼스트: ${m.handFirstPct}%
- 왼팔 펴짐: 임팩트 ${m.leadArmImpactDeg}° / 팔로우스루 ${m.leadArmFollowDeg}°
- 스윙 템포: ${m.tempoRatio} : 1`;

  const viewCaveat = isDtl
    ? '후면(DTL) 영상이므로 배치기(얼리 익스텐션), 척추 숙임 각도 유지, 엎어침(아웃-인)/샬로잉(인-아웃), 탑 손 깊이, 임팩트 손 들림을 중심으로 분석하고, 체중이동/핸드퍼스트처럼 정면에서만 보이는 항목은 추측하지 마세요.'
    : '정면(Face-On) 영상의 한계(스윙 플레인·배치기는 직접 보이지 않음)를 솔직히 인지하되, 정면에서 확인된 몸의 움직임과 실제 구질 결과를 논리적으로 연결해서 코칭하세요.';

  const isDriver = /드라이버|우드|유틸/.test(swing.club || '');
  const isWedge = /웨지/.test(swing.club || '');
  const clubRule = isDriver
    ? '클럽 원칙(드라이버·우드): 티샷/어퍼블로우 클럽입니다. 절대로 "핸드퍼스트로 공을 눌러쳐라"거나 "다운블로우"를 지시하지 마세요. 공 뒤에서 척추 기울기(10~28°)를 유지하며 올려치는 관점으로 코칭하세요.'
    : isWedge
    ? '클럽 원칙(웨지): 좁은 스탠스에서의 머리 축 고정(±10% 이내)과 확실한 핸드퍼스트(+6% 이상)로 컨택과 거리 컨트롤을 만드는 관점으로 코칭하세요.'
    : '클럽 원칙(아이언): 다운블로우 클럽입니다. 타겟 방향 체중 이동과 적절한 핸드퍼스트(+4% 이상)로 공을 먼저 맞히는 압축 임팩트 관점으로 코칭하세요.';

  const amateurRule = `아마추어 실전 코칭 원칙 (필수 준수):
1. [판정: 정상]으로 표시된 지표는 투어 평균·클럽별 기준·압축 동작을 이미 통과한 것이므로 절대 결함으로 지적하지 마세요.
2. 2D 영상 오차(±3~5°)와 일반인의 유연성 한계를 감안해, 경미한 차이는 허용하고 [교정필요] 또는 [주의] 항목 중 실제 구질과 직결된 핵심 1~2가지만 집중 코칭하세요.
3. 사용자가 입력한 구질이 정타(스트레이트/베스트 샷)라면 억지로 폼을 뜯어고치려 하지 말고 현재의 좋은 감각을 유지하는 방향 위주로 조언하세요.
4. 복잡한 수치 나열보다 연습장에서 바로 몸으로 느낄 수 있는 쉽고 직관적인 감각으로 설명하세요.
5. 치킨윙(왼팔 접힘) 이중 확인: 어두운 옷(팔꿈치 가림)·2D 정면 원근 착시·스트롱(훅) 그립의 정상적인 몸통 회전(홀드오프 릴리스) 때문에 팔로우스루 왼팔 각도 수치만 낮게 나올 수 있습니다. 반드시 첨부된 팔로우스루 스냅샷 사진을 육안으로 직접 확인해, 양팔이 자연스럽게 뻗어지거나 몸통이 잘 열리고 있다면 절대 치킨윙으로 단정 짓지 마세요.`;

  const isFixMode = coachingStyle === 'fix';
  const styleRule = isFixMode
    ? `코칭 스타일 [🔧 문제점 집중 교정형]:
- 현재 스윙에서 미스 구질이나 비효율을 만드는 생체역학 결함([교정필요]·[주의] 항목과 스냅샷상의 폼 문제)을 회피하지 말고 직설적이고 명확하게 짚어주세요.
- 폼을 교정하기 위한 핵심 원인 2가지와 구체적인 교정 드릴을 중심으로 코칭하세요.`
    : `코칭 스타일 [✨ 현행 스윙 발전형]:
- 사용자의 현재 스윙 개성과 큰 틀을 억지로 뜯어고치지 말고, 이미 잘 되고 있는 강점([정상] 항목)을 살리면서 일관성·리듬·비거리를 한 단계 끌어올리는 방향으로 코칭하세요.
- 폼 대수술 대신, 지금 스윙에서 최소한의 조정(1가지 핵심 포인트)으로 미스를 줄이고 장점을 극대화하는 실전 팁과 드릴을 제시하세요.`;

  const prompt = `당신은 현대 PGA/LPGA 투어 생체역학(GEARS 3D·TPI)을 아마추어 눈높이에 맞춰 쉽게 전달하는 한국어 골프 스윙 코치입니다.
아래는 **${viewName}** 스윙 영상에서 추출한 핵심 4구간 스냅샷(어드레스, 백스윙 탑, 임팩트, 팔로우스루)과 클럽별 맞춤 판정이 완료된 개별 정량 지표, 그리고 사용자가 입력한 실제 구질 데이터입니다.

${viewCaveat}
${clubRule}
${amateurRule}
${styleRule}
뻔한 교과서식 칭찬은 줄이고 핵심 원인 위주로 명확하게 작성하세요.

[샷 정보]
- 촬영 각도: ${viewName}
- 클럽: ${swing.club}
- 구질: ${swing.ballFlight}
- 샷 평가: ${swing.quality === 'good' ? '베스트 샷' : swing.quality === 'miss' ? '미스 샷' : '보통 샷'}
- 비거리: ${swing.distance ? swing.distance + 'm' : '미입력'} / 볼스피드: ${swing.ballSpeed ? swing.ballSpeed + 'm/s' : '미입력'}
- 스윙 방향: ${swing.handedness === 'left' ? '왼손잡이' : '오른손잡이'}
- 사용자 메모: ${swing.memo || '없음'}

${metricsBlock}
${baselineBlock}

아래 4개 섹션 형식으로 간결하고 실전적으로 답변해 주세요.
(시각 비교 규칙 — 반드시 준수:
- 내 스윙과 모범 자세를 나란히 비교할 수 있도록 가장 중요한 1~2곳에 [[COMPARE:내스윙키:모범도해키]] 태그를 별도 줄에 넣어주세요.
- 내스윙키 선택지: address, top, impact, follow
- 모범도해키 선택지:
  * driver_upper (드라이버 어퍼블로우 임팩트)
  * iron_handfirst (아이언·웨지 핸드퍼스트 임팩트)
  * head_axis (백스윙 탑 머리 중심축 유지)
  * release_p8 (팔로우스루 P8 양팔 신전 / 치킨윙 방지)
  * dtl_buttline (후면 엉덩이 선 유지 / 배치기 방지)
  * dtl_shallowing (후면 샬로잉 인-아웃 vs 엎어침)
- 예시: [[COMPARE:impact:driver_upper]] 또는 [[COMPARE:top:head_axis]]
- 외부 URL이나 유튜브 링크는 절대 쓰지 마세요.)

### 1. 구질과 스윙의 핵심 인과관계
(입력된 구질이 왜 나왔는지 이미지와 수치를 근거로 2~3문장 설명 + 관련 [[COMPARE:...]] 태그 1개)

### 2. 현재 스윙에서 잘 유지되고 있는 점
(유지해야 할 강점 1~2가지)

### 3. 우선 교정 포인트 (최대 2가지)
(가장 임팩트가 큰 원인 1~2개만 구체적 수치와 함께 제시 + 필요 시 [[COMPARE:...]] 태그)

### 4. 다음 연습장 추천 드릴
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

  // Stay strictly on the selected model (default: gemini-4-hydrogen) with automatic 503 retries
  const primary = normalizeModelId(model || 'gemini-4-hydrogen');
  const res = await callGenerateContent({
    apiKey,
    proxyUrl,
    accessCode,
    aiMode,
    model: primary,
    contents: [{ role: 'user', parts }],
    maxOutputTokens: 6144,
    temperature: 0.4,
    onStatus
  });
  return res.text;
}
