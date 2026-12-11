/**
 * SwingLab AI Proxy — Cloudflare Worker (Free Tier)
 *
 * Keeps your Gemini API key safely encrypted in Cloudflare Secrets,
 * restricts access via invite password (and future paid subscriber tier),
 * and locks CORS to https://innorkc.github.io.
 *
 * [Cloudflare Dashboard -> Settings -> Variables and Secrets]
 * 1. GEMINI_API_KEY   (Secret) : Your Google AI Studio API key (AQ.... or AIza...)
 * 2. ACCESS_CODE      (Secret) : Invite password for friends (e.g. golf2026) -> Free models
 * 3. PRO_ACCESS_CODE  (Secret, optional) : Future paid/pro password -> Unlocks Gemini 4 Neon/Carbon
 */

const ALLOWED_ORIGINS = new Set([
  'https://innorkc.github.io',
  'http://localhost:8080',
  'http://127.0.0.1:8080'
]);

const FREE_MODELS = new Set([
  'gemini-4-hydrogen',
  'gemini-3.8-flash',
  'gemini-3.6-flash',
  'gemini-3.5-flash-lite'
]);

const PRO_MODELS = new Set([
  ...FREE_MODELS,
  'gemini-4-neon',
  'gemini-4-argon',
  'gemini-4-carbon'
]);

function corsHeaders(origin) {
  const allowed = ALLOWED_ORIGINS.has(origin) ? origin : 'https://innorkc.github.io';
  return {
    'Access-Control-Allow-Origin': allowed,
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, X-SwingLab-Code',
    'Access-Control-Max-Age': '86400'
  };
}

function timingSafeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

function jsonResponse(obj, status, origin) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      ...corsHeaders(origin)
    }
  });
}

export default {
  async fetch(request, env) {
    const origin = request.headers.get('Origin') || '';

    // 1. CORS Preflight
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: corsHeaders(origin) });
    }

    if (request.method !== 'POST') {
      return jsonResponse({ error: { message: 'Method Not Allowed' } }, 405, origin);
    }

    // 2. Origin Check
    if (origin && !ALLOWED_ORIGINS.has(origin)) {
      return jsonResponse({ error: { message: '허용되지 않은 도메인 요청입니다.' } }, 403, origin);
    }

    // 3. Server Secrets Sanity Check
    const apiKey = (env.GEMINI_API_KEY || '').trim();
    const freeCode = (env.ACCESS_CODE || '').trim();
    const proCode = (env.PRO_ACCESS_CODE || '').trim();

    if (!apiKey || !freeCode) {
      return jsonResponse(
        { error: { message: '중계 서버에 GEMINI_API_KEY 또는 ACCESS_CODE 시크릿이 설정되지 않았습니다.' } },
        500,
        origin
      );
    }

    // 4. Access Code Verification (Free vs Future Pro Tier)
    const userCode = (request.headers.get('X-SwingLab-Code') || '').trim();
    let tier = null;
    if (proCode && timingSafeEqual(userCode, proCode)) {
      tier = 'pro';
    } else if (timingSafeEqual(userCode, freeCode)) {
      tier = 'free';
    }

    if (!tier) {
      return jsonResponse(
        { error: { message: '초대 비밀번호가 올바르지 않습니다. 운영자에게 비밀번호를 확인해 주세요.' } },
        401,
        origin
      );
    }

    // 5. Parse & Validate Payload
    let body;
    try {
      body = await request.json();
    } catch {
      return jsonResponse({ error: { message: '잘못된 JSON 요청입니다.' } }, 400, origin);
    }

    const requestedModel = String(body.model || 'gemini-4-hydrogen')
      .trim()
      .replace(/^models\//, '');
    const allowedSet = tier === 'pro' ? PRO_MODELS : FREE_MODELS;
    const targetModel = allowedSet.has(requestedModel)
      ? requestedModel
      : tier === 'pro'
      ? 'gemini-4-neon'
      : 'gemini-4-hydrogen';

    if (!Array.isArray(body.contents) || body.contents.length === 0) {
      return jsonResponse({ error: { message: 'contents가 비어 있습니다.' } }, 400, origin);
    }

    // 6. Forward to Vertex AI (uses GCP credits directly) with fallback to AI Studio
    const normalizedContents = body.contents.map((c) => ({
      role: c && c.role ? c.role : 'user',
      parts: c && Array.isArray(c.parts) ? c.parts : []
    }));

    const generationConfig = {
      temperature: typeof body.temperature === 'number' ? body.temperature : 0.4,
      maxOutputTokens: Math.min(6144, Number(body.maxOutputTokens) || 6144)
    };
    if (/^gemini-4-/i.test(targetModel)) {
      const validLevels = new Set(['low', 'medium', 'high', 'xhigh']);
      const thinkingLevel = validLevels.has(body.thinkingLevel) ? body.thinkingLevel : 'medium';
      generationConfig.thinkingConfig = { thinkingLevel };
    }

    const reqPayload = JSON.stringify({
      contents: normalizedContents,
      generationConfig
    });

    const vertexUrl = `https://aiplatform.googleapis.com/v1/publishers/google/models/${encodeURIComponent(
      targetModel
    )}:generateContent`;
    const studioUrl = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
      targetModel
    )}:generateContent`;

    let googleRes = await fetch(vertexUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey
      },
      body: reqPayload
    });
    let endpointTag = 'vertex-gcp';

    // If Vertex AI is not enabled or rejects the key, try AI Studio as fallback
    if (googleRes.status === 401 || googleRes.status === 403 || googleRes.status === 404) {
      const fallbackRes = await fetch(studioUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': apiKey
        },
        body: reqPayload
      });
      if (fallbackRes.ok) {
        googleRes = fallbackRes;
        endpointTag = 'ai-studio';
      }
    }

    const respText = await googleRes.text();
    return new Response(respText, {
      status: googleRes.status,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'X-SwingLab-Tier': tier,
        'X-SwingLab-Model': targetModel,
        'X-SwingLab-Endpoint': endpointTag,
        ...corsHeaders(origin)
      }
    });
  }
};
