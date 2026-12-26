'use strict';

/**
 * Cloudflare KV 저장소.
 *
 * 키 구조
 *   data:apps          앱 목록(JSON)
 *   data:site          사이트 설정(JSON)
 *   data:password      관리자 비밀번호 해시
 *   meta:generatedAt   마지막으로 페이지를 만든 시각 (있으면 KV 페이지가 우선)
 *   meta:sessionSecret 세션 쿠키 서명 키 (자동 생성)
 *   page:<경로>        렌더링된 페이지 (index.html, apps/index.html …)
 *   file:<id>/<경로>   앱 파일 (index.html 등)
 *   gone:<id>          삭제된 앱 표시 (정적 배포본에 남은 파일을 가리기 위함)
 *   rl:<ip>            로그인 시도 횟수
 *   stats:days         지난 날짜의 방문 집계 (worker/stats-days.js)
 *   asset:logo         관리자가 올린 로고 이미지(원본 바이트)
 *   asset:logo-meta    올린 로고 정보(형식·크기·해시)
 */

const { renderSite } = require('../src/build');
const siteStore = require('../src/site-config');

const KEY = {
  apps: 'data:apps',
  site: 'data:site',
  password: 'data:password',
  generatedAt: 'meta:generatedAt',
  sessionSecret: 'meta:sessionSecret',
};

const LOGO_KEY = 'asset:logo';
const LOGO_META_KEY = 'asset:logo-meta';
const BANNER_KEY = 'asset:banner';
const BANNER_META_KEY = 'asset:banner-meta';

const fileKey = (id, rel) => `file:${id}/${rel}`;
const pageKey = (rel) => `page:${rel}`;
const goneKey = (id) => `gone:${id}`;

function kv(env) {
  if (!env || !env.MYHOME) throw new Error('KV 바인딩(MYHOME)이 없습니다');
  return env.MYHOME;
}

async function readJson(env, key, fallback) {
  const raw = await kv(env).get(key, 'text');
  if (raw === null) return fallback;
  try {
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

/* ------------------------------------------------ 앱 목록 */

/** 무료 앱을 먼저, 유료 앱을 뒤에 둡니다. 같은 그룹 안에서는 이름순입니다. */
function compareApps(a, b) {
  const rank = (app) => (app.pricing === 'paid' ? 1 : 0);
  return rank(a) - rank(b) || String(a.name).localeCompare(String(b.name), 'ko');
}

async function readApps(env) {
  const apps = await readJson(env, KEY.apps, []);
  return Array.isArray(apps) ? [...apps].sort(compareApps) : [];
}

async function writeApps(env, apps) {
  const sorted = [...apps].sort(compareApps);
  await kv(env).put(KEY.apps, JSON.stringify(sorted));
  return sorted;
}

async function getApp(env, id) {
  const apps = await readApps(env);
  return apps.find((a) => a.id === id) || null;
}

/* ------------------------------------------------ 사이트 설정 */

async function readSite(env) {
  const stored = await readJson(env, KEY.site, null);
  return stored ? siteStore.merge(siteStore.DEFAULTS, stored) : { ...siteStore.DEFAULTS };
}

async function writeSite(env, patch) {
  const current = await readSite(env);
  const next = siteStore.merge(current, patch || {});
  next.adsense = { ...next.adsense, client: siteStore.normalizeAdsClient(next.adsense?.client) };
  next.support = siteStore.normalizeSupport(next.support);
  next.updatedAt = new Date().toISOString();
  await kv(env).put(KEY.site, JSON.stringify(next));
  return next;
}

function publicSite(site, host) {
  return siteStore.publicSite(site, host ? `https://${host}` : '');
}

/* ------------------------------------------------ 앱 파일 */

async function putFiles(env, id, files) {
  await Promise.all(files.map((f) => kv(env).put(fileKey(id, f.path), f.body)));
  await kv(env).delete(goneKey(id));
}

async function listFiles(env, id) {
  const listed = await kv(env).list({ prefix: `file:${id}/` });
  const out = [];
  for (const item of listed.keys) {
    const rel = item.name.slice(`file:${id}/`.length);
    out.push({ path: rel });
  }
  return out;
}

/** 저장소의 모든 키 이름 (관리자 "DB관리"용) */
async function listKeys(env) {
  const names = [];
  let cursor;
  do {
    const page = await kv(env).list({ cursor });
    names.push(...page.keys.map((k) => k.name));
    cursor = page.list_complete ? null : page.cursor;
  } while (cursor);
  return names;
}

async function getFile(env, id, rel) {
  return kv(env).get(fileKey(id, rel), 'arrayBuffer');
}

async function readFiles(env, id) {
  const list = await listFiles(env, id);
  const out = [];
  for (const item of list) {
    const body = await getFile(env, id, item.path);
    if (body) out.push({ path: item.path, body });
  }
  return out;
}

async function deleteAppFiles(env, id) {
  const list = await listFiles(env, id);
  await Promise.all(list.map((f) => kv(env).delete(fileKey(id, f.path))));
  // 정적 배포본(dist)에 남아 있는 같은 이름의 파일을 가립니다
  await kv(env).put(goneKey(id), '1');
}

async function markGone(env, id) {
  await kv(env).put(goneKey(id), '1');
}

async function isGone(env, id) {
  return (await kv(env).get(goneKey(id))) !== null;
}

/* ------------------------------------------------ 페이지 */

async function writePages(env, rendered) {
  const wanted = new Set(Object.keys(rendered));
  const existing = await kv(env).list({ prefix: 'page:', limit: 1000 });
  const stale = existing.keys
    .map((k) => k.name.slice('page:'.length))
    .filter((rel) => !wanted.has(rel));

  await Promise.all(Object.entries(rendered).map(([rel, html]) => kv(env).put(pageKey(rel), html)));
  await Promise.all(stale.map((rel) => kv(env).delete(pageKey(rel))));
  await kv(env).put(KEY.generatedAt, new Date().toISOString());
  return { written: wanted.size, removed: stale.length };
}

async function getPage(env, rel) {
  return kv(env).get(pageKey(rel), 'text');
}

async function isGenerated(env) {
  return (await kv(env).get(KEY.generatedAt)) !== null;
}

/**
 * 관리자 변경 후 호출되는 자리 — 이제 아무것도 저장하지 않습니다.
 *
 * 페이지는 요청이 들어올 때 즉시 렌더링해 Cloudflare 캐시에 담아 둡니다(무료·무제한).
 * 예전에는 변경마다 40여 개 페이지를 KV 에 썼는데, 그 때문에 무료 플랜의
 * 일일 쓰기 한도(1,000건)를 넘겨 앱 등록·설정 저장이 실패했습니다.
 */
async function rebuild() {
  return { written: 0, removed: 0, mode: 'on-demand' };
}

/* ------------------------------------------------ 로고 (관리자 업로드) */

/** 관리자가 올린 로고 — 없으면 null (이때는 배포된 기본 로고 파일을 씁니다) */
async function readLogo(env) {
  const body = await kv(env).get(LOGO_KEY, 'arrayBuffer');
  if (!body) return null;
  const meta = await readJson(env, LOGO_META_KEY, null);
  return { body, meta: meta || {} };
}

async function writeLogo(env, { body, meta }) {
  await kv(env).put(LOGO_KEY, body);
  await kv(env).put(LOGO_META_KEY, JSON.stringify(meta || {}));
  return meta;
}

async function deleteLogo(env) {
  await kv(env).delete(LOGO_KEY);
  await kv(env).delete(LOGO_META_KEY);
}

/** 관리자가 올린 상단 배너 이미지 — 없으면 null (글자 배너를 씁니다) */
async function readBanner(env) {
  const body = await kv(env).get(BANNER_KEY, 'arrayBuffer');
  if (!body) return null;
  const meta = await readJson(env, BANNER_META_KEY, null);
  return { body, meta: meta || {} };
}

async function writeBanner(env, { body, meta }) {
  await kv(env).put(BANNER_KEY, body);
  await kv(env).put(BANNER_META_KEY, JSON.stringify(meta || {}));
  return meta;
}

async function deleteBanner(env) {
  await kv(env).delete(BANNER_KEY);
  await kv(env).delete(BANNER_META_KEY);
}

/* ------------------------------------------------ 세션 키 */

async function sessionSecret(env) {
  if (env.SESSION_SECRET && String(env.SESSION_SECRET).trim()) return String(env.SESSION_SECRET).trim();
  let stored = await kv(env).get(KEY.sessionSecret);
  if (stored) return stored;
  stored = [...crypto.getRandomValues(new Uint8Array(32))].map((b) => b.toString(16).padStart(2, '0')).join('');
  await kv(env).put(KEY.sessionSecret, stored);
  return stored;
}

module.exports = {
  KEY,
  LOGO_KEY,
  LOGO_META_KEY,
  BANNER_KEY,
  BANNER_META_KEY,
  readLogo,
  writeLogo,
  deleteLogo,
  readBanner,
  writeBanner,
  deleteBanner,
  readJson,
  fileKey,
  pageKey,
  goneKey,
  readApps,
  writeApps,
  getApp,
  readSite,
  writeSite,
  publicSite,
  putFiles,
  listFiles,
  readFiles,
  getFile,
  deleteAppFiles,
  markGone,
  isGone,
  writePages,
  getPage,
  isGenerated,
  listKeys,
  rebuild,
  sessionSecret,
};
