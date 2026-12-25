'use strict';

/** Worker 에서의 앱 관리(추가·수정·삭제·이름 변경) — KV 저장소 사용 */

const analyze = require('../src/analyze');
const secrets = require('../src/secrets');
const meta = require('../src/meta');
const { extractZipFiles, createZip } = require('./zip');
const store = require('./store');

const { HttpError, isValidSlug, normalizeMeta, normalizeHidden, normalizeManual, STARTER_HTML } = meta;
const MAX_UPLOAD = 20 * 1024 * 1024;

function looksLikeZip(buffer) {
  return buffer && buffer.length > 4 && buffer[0] === 0x50 && buffer[1] === 0x4b;
}

function safeAnalyze(buffer, fileName) {
  try {
    return analyze.analyzeBuffer(Buffer.from(buffer), fileName);
  } catch {
    return null;
  }
}

function uniqueSlug(apps, base) {
  let candidate = base;
  let n = 2;
  while (apps.some((a) => a.id === candidate)) candidate = `${base}-${n++}`;
  return candidate;
}

/**
 * 업로드(파일 또는 zip)에서 앱 파일 목록을 만듭니다.
 * HTML 안에 들어 있는 API 키·토큰은 여기서 제거합니다 (비밀값은 서버에 저장하지 않음).
 */
function filesFromUpload({ file, name }) {
  if (!file) {
    return {
      files: [{ path: 'index.html', body: Buffer.from(STARTER_HTML(String(name || '새 앱').trim()), 'utf8') }],
      secrets: [],
      removedBlocks: [],
    };
  }
  const buffer = file.body;
  if (buffer.length > MAX_UPLOAD) throw new HttpError(413, '파일이 너무 큽니다 (20MB 이하)');
  const isZip = looksLikeZip(buffer) || /\.zip$/i.test(file.name || '');
  const raw = isZip ? extractZipFiles(buffer) : [{ path: 'index.html', body: Buffer.from(buffer) }];

  const findings = [];
  const removedBlocks = [];
  const files = raw.map((entry) => {
    if (!/\.html?$/i.test(entry.path)) return entry;
    const { html, findings: found, removed } = secrets.cleanHtml(Buffer.from(entry.body).toString('utf8'));
    findings.push(...found.map((f) => ({ ...f, file: entry.path })));
    removedBlocks.push(...removed);
    return { path: entry.path, body: Buffer.from(html, 'utf8') };
  });
  return { files, secrets: findings, removedBlocks };
}

/** 이미 등록된 앱의 파일만 교체합니다 (index.html 등) */
async function replaceFiles(env, id, file) {
  const apps = await store.readApps(env);
  const app = apps.find((a) => a.id === id);
  if (!app) throw new HttpError(404, '앱을 찾을 수 없습니다');
  const { files, secrets: found, removedBlocks } = filesFromUpload({ file, name: app.name });
  const before = await store.listFiles(env, id);
  await Promise.all(before.map((f) => env.MYHOME.delete(store.fileKey(id, f.path))));
  await store.putFiles(env, id, files);
  app.files = files.map((f) => f.path);
  app.updatedAt = new Date().toISOString();
  const saved = await store.writeApps(env, apps);
  await store.rebuild(env, { apps: saved });
  return { app, secrets: found, removedBlocks };
}

async function addApp(env, { slug, name, desc, icon, tags, howto, category, pricing, paidUrl, file }) {
  const apps = await store.readApps(env);
  const key = String(slug || '').trim().toLowerCase();
  if (key && !isValidSlug(key)) throw new HttpError(400, 'id 는 영소문자·숫자·하이픈만 쓸 수 있습니다 (40자 이하)');
  if (key && apps.some((a) => a.id === key)) throw new HttpError(409, `앱 "${key}" 이(가) 이미 있습니다`);

  const upload = filesFromUpload({ file, name });
  const files = upload.files;
  const entry = files.find((f) => f.path === 'index.html');
  const analysis = entry ? safeAnalyze(entry.body, (file && file.name) || 'index.html') : null;
  const guess = (analysis && analysis.guess) || {};

  const meta = normalizeMeta({ name, desc, icon, tags, howto, category, pricing, paidUrl }, guess);

  let finalSlug = key;
  if (!finalSlug) {
    const suggested = analyze.suggestSlug({
      name: meta.name,
      category: guess.siteCategory,
      fileName: file && file.name,
    });
    finalSlug = isValidSlug(suggested) ? suggested : `app-${Date.now().toString(36)}`;
    finalSlug = uniqueSlug(apps, finalSlug);
  }

  await store.putFiles(env, finalSlug, files);
  const now = new Date().toISOString();
  const online = Boolean(analysis && (analysis.details?.externalResources || []).length);
  const app = {
    id: finalSlug,
    ...meta,
    hidden: normalizeHidden(file && file.hidden, false),
    ...(online ? { online: true } : {}),
    path: `apps/${finalSlug}/`,
    entry: 'index.html',
    files: files.map((f) => f.path),
    createdAt: now,
    updatedAt: now,
  };
  apps.push(app);
  const saved = await store.writeApps(env, apps);
  const rebuild = await store.rebuild(env, { apps: saved });
  return { app, analysis, rebuild, secrets: upload.secrets, removedBlocks: upload.removedBlocks };
}

async function updateApp(env, id, patch) {
  const apps = await store.readApps(env);
  const app = apps.find((a) => a.id === id);
  if (!app) throw new HttpError(404, '앱을 찾을 수 없습니다');
  const meta = normalizeMeta({
    name: patch.name ?? app.name,
    desc: patch.desc ?? app.desc,
    icon: patch.icon ?? app.icon,
    tags: patch.tags ?? app.tags,
    howto: patch.howto ?? app.howto,
    category: patch.category || app.category,
    pricing: patch.pricing ?? app.pricing,
    paidUrl: patch.paidUrl ?? app.paidUrl,
  });
  const hidden = normalizeHidden(patch.hidden, app.hidden);
  const manual = normalizeManual(patch.manual);
  Object.assign(app, meta, { hidden, updatedAt: new Date().toISOString() });
  if (manual !== undefined) app.manual = manual; // undefined = 변경 없음, '' = 삭제
  const saved = await store.writeApps(env, apps);
  await store.rebuild(env, { apps: saved });
  return app;
}

async function renameApp(env, id, nextIdRaw) {
  const next = String(nextIdRaw || '').trim().toLowerCase();
  if (!isValidSlug(next)) throw new HttpError(400, 'id 는 영소문자·숫자·하이픈만 쓸 수 있습니다 (40자 이하)');
  if (next === id) return store.getApp(env, id);
  const apps = await store.readApps(env);
  const app = apps.find((a) => a.id === id);
  if (!app) throw new HttpError(404, '앱을 찾을 수 없습니다');
  if (apps.some((a) => a.id === next)) throw new HttpError(409, `앱 "${next}" 이(가) 이미 있습니다`);

  const files = await store.readFiles(env, id);
  if (files.length) await store.putFiles(env, next, files);
  await store.deleteAppFiles(env, id);

  // 옛 주소로 들어오는 요청과 이미 색인된 링크가 끊기지 않게 이전 id 를 남겨 둡니다 (301 로 연결)
  const former = Array.isArray(app.formerIds) ? app.formerIds.filter((x) => x && x !== next) : [];
  app.formerIds = [...new Set([...former, id])].slice(-10);
  app.id = next;
  app.path = `apps/${next}/`;
  app.updatedAt = new Date().toISOString();
  const saved = await store.writeApps(env, apps);
  await store.rebuild(env, { apps: saved });
  return app;
}

async function removeApp(env, id, { permanent = false } = {}) {
  const apps = await store.readApps(env);
  const app = apps.find((a) => a.id === id);
  if (!app) throw new HttpError(404, '앱을 찾을 수 없습니다');

  // 목록에서 빼고 페이지를 다시 만듭니다. 정적 배포본에 남은 파일은 gone 표시로 가립니다.
  await store.markGone(env, id);
  if (permanent) await store.deleteAppFiles(env, id);

  const saved = await store.writeApps(env, apps.filter((a) => a.id !== id));
  await store.rebuild(env, { apps: saved });
  return app;
}

/** 사용설명서(.md) 저장 ('' 이면 삭제) */
async function setManual(env, id, markdown) {
  const apps = await store.readApps(env);
  const app = apps.find((a) => a.id === id);
  if (!app) throw new HttpError(404, '앱을 찾을 수 없습니다');
  const manual = normalizeManual(markdown === undefined || markdown === null ? '' : markdown);
  if (manual) app.manual = manual;
  else delete app.manual;
  app.updatedAt = new Date().toISOString();
  const saved = await store.writeApps(env, apps);
  await store.rebuild(env, { apps: saved });
  return { app: { id: app.id, name: app.name, manualChars: manual ? manual.length : 0 } };
}

async function analyzeApp(env, id) {
  const app = await store.getApp(env, id);
  if (!app) throw new HttpError(404, '앱을 찾을 수 없습니다');
  const body = await store.getFile(env, id, app.entry || 'index.html');
  if (!body) throw new HttpError(404, '앱의 index.html 을 찾을 수 없습니다');
  const analysis = analyze.analyzeBuffer(Buffer.from(body), `${id}/index.html`);
  // 인터넷이 필요한 앱인지(외부 리소스 사용) 다시 판정해 저장합니다 — 상세 페이지에 안내가 나갑니다
  const apps = await store.readApps(env);
  const target = apps.find((a) => a.id === id);
  if (target) {
    const online = Boolean(analysis && (analysis.details?.externalResources || []).length);
    if (online) target.online = true;
    else delete target.online;
    target.updatedAt = new Date().toISOString();
    const saved = await store.writeApps(env, apps);
    await store.rebuild(env, { apps: saved });
  }
  return { app: { id: app.id, name: app.name }, analysis };
}

async function downloadApp(env, id) {
  const app = await store.getApp(env, id);
  if (!app) throw new HttpError(404, '앱을 찾을 수 없습니다');
  const files = await store.readFiles(env, id);
  if (!files.length) throw new HttpError(404, '앱 파일이 없습니다');
  return { buffer: createZip(files, id), name: app.name };
}

module.exports = { addApp, updateApp, renameApp, removeApp, analyzeApp, downloadApp, setManual, replaceFiles, safeAnalyze };
