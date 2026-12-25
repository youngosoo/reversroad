'use strict';

/**
 * 앱 메타데이터 검증·정규화 (파일 시스템을 쓰지 않는 순수 모듈).
 * Node 서버(src/manifest.js)와 Cloudflare Worker(worker/apps.js)가 함께 사용합니다.
 */

const { isValidCategory, DEFAULT_SLUG } = require('./categories');

const HOWTO_MAX = 4000; // 설명·사용법 길이 상한
const SLUG_RE = /^[a-z0-9][a-z0-9-]{0,39}$/;

function isValidSlug(slug) {
  return typeof slug === 'string' && SLUG_RE.test(slug);
}

function parseTags(value) {
  if (Array.isArray(value)) return value.map((t) => String(t).trim()).filter(Boolean).slice(0, 10);
  return String(value || '')
    .split(',')
    .map((t) => t.trim())
    .filter(Boolean)
    .slice(0, 10);
}

function normalizeMeta(input, fallback = {}) {
  const name = String(input.name || '').trim() || String(fallback.name || '').trim();
  if (!name) throw new HttpError(400, 'name is required');
  const desc = (String(input.desc || '').trim() || String(fallback.desc || '').trim()).slice(0, 300);
  const icon = String(input.icon || '').trim().slice(0, 8) || String(fallback.icon || '').trim() || '📦';
  const tags = parseTags(input.tags);
  const finalTags = tags.length ? tags : parseTags(fallback.tags);
  const howto = (String(input.howto || '').trim() || String(fallback.howto || '').trim()).slice(0, HOWTO_MAX);
  const requested = String(input.category || '').trim();
  const category = isValidCategory(requested)
    ? requested
    : (isValidCategory(fallback.category)
      ? fallback.category
      : (isValidCategory(fallback.siteCategory) ? fallback.siteCategory : DEFAULT_SLUG));
  const pricing = normalizePricing(input.pricing ?? input.paid, fallback.pricing);
  const paidUrl = normalizePaidUrl(input.paidUrl ?? fallback.paidUrl);
  return { name, desc, icon, tags: finalTags, howto, category, pricing, paidUrl };
}

/** Best-effort static analysis of a file that was just uploaded (never throws). */
function safeAnalyze(buffer, fileName) {
  try {
    const { analyzeBuffer } = require('./analyze');
    return analyzeBuffer(buffer, fileName);
  } catch {
    return null;
  }
}

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}


const STARTER_HTML = (name) => `<!doctype html>
<html lang="ko">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${name}</title>
<style>
  :root { color-scheme: light dark; }
  body { margin: 0; min-height: 100vh; display: grid; place-items: center;
         font: 16px/1.6 system-ui, -apple-system, "Segoe UI", sans-serif; }
  main { text-align: center; padding: 2rem; }
  a { color: inherit; }
</style>
</head>
<body>
  <main>
    <h1>${name}</h1>
    <p>이 파일은 <code>apps/&lt;id&gt;/index.html</code> 입니다. 단독 실행 가능합니다.</p>
    <p><a href="/">&larr; 홈으로</a></p>
  </main>
</body>
</html>
`;

/** 공개 목록에 보일 앱만 (관리자에서 '비노출'로 둔 앱은 제외) */
function filterVisible(apps) {
  return (apps || []).filter((app) => !app.hidden && !app.trashed);
}

/** 비노출 상태를 반영해 메타를 갱신합니다 */
function normalizeHidden(value, fallback = false) {
  if (value === undefined || value === null || value === '') return Boolean(fallback);
  if (typeof value === 'boolean') return value;
  const text = String(value).trim().toLowerCase();
  return text === 'true' || text === '1' || text === 'on' || text === 'yes';
}

/** 앱 이용 구분: free | paid (기존 데이터는 free 로 취급) */
function normalizePricing(value, fallback = 'free') {
  const base = fallback === 'paid' ? 'paid' : 'free';
  if (value === undefined || value === null) return base;
  const text = String(value).trim().toLowerCase();
  if (!text) return base;
  if (text === 'paid' || text === '유료' || text === 'true' || text === '1' || text === 'on' || text === 'yes') {
    return 'paid';
  }
  if (text === 'free' || text === '무료' || text === 'false' || text === '0' || text === 'off' || text === 'no') {
    return 'free';
  }
  return base;
}

/** 유료 앱 이용 링크 (http/https만 허용). 빈 값이면 '' */
function normalizePaidUrl(value) {
  const text = String(value ?? '').trim().slice(0, 500);
  if (!text) return '';
  let url;
  try {
    url = new URL(text);
  } catch {
    throw new HttpError(400, '유료 이용 링크는 http(s) 주소여야 합니다');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new HttpError(400, '유료 이용 링크는 http(s) 주소여야 합니다');
  }
  return url.toString().slice(0, 500);
}

/**
 * 사용설명서(.md) 정규화.
 * - 빈 값이면 빈 문자열
 * - 길이 상한 100,000자
 * - 앞뒤 공백 제거
 */
const MANUAL_MAX = 100000;

function normalizeManual(value) {
  if (value === undefined || value === null) return undefined; // 변경 없음
  const text = String(value).replace(/\r\n?/g, '\n').trim();
  if (!text) return '';
  if (text.length > MANUAL_MAX) {
    const err = new HttpError(400, `사용설명서가 너무 깁니다 (최대 ${Math.round(MANUAL_MAX / 1000)}천 자)`);
    throw err;
  }
  return text;
}

/** 목록 응답에서는 설명서 본문을 빼고 길이만 알려 줍니다 (응답 크기 절약) */
function stripManual(apps) {
  return (apps || []).map((app) => {
    const { manual, ...rest } = app;
    return { ...rest, manualChars: manual ? manual.length : 0 };
  });
}

module.exports = {
  STARTER_HTML,
  safeAnalyze,
  HOWTO_MAX,
  isValidSlug,
  parseTags,
  normalizeMeta,
  normalizePricing,
  normalizePaidUrl,
  filterVisible,
  normalizeHidden,
  normalizeManual,
  stripManual,
  MANUAL_MAX,
  HttpError,
};
