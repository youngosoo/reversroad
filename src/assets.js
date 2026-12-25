'use strict';

/**
 * 로고 파일 경로를 정합니다.
 * public/assets/logo.png (또는 .jpg/.jpeg/.webp/.svg) 중 실제로 존재하는 파일을 쓰고,
 * 원본 이미지를 그 이름으로 넣으면 그대로 우선 사용됩니다.
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

// Cloudflare Worker 번들에는 __dirname 이 없습니다. 있을 때만 경로를 계산합니다.
const HAS_FS = typeof __dirname !== 'undefined';
// Worker(배포)에는 파일 해시가 없으므로 CSS 등을 수정할 때 이 값을 올려 캐시를 갱신합니다.
const WORKER_ASSET_VERSION = '20261226c';
const ASSETS_DIR = HAS_FS ? path.join(__dirname, '..', 'public', 'assets') : '';
const CANDIDATES = ['logo.png', 'logo.jpg', 'logo.jpeg', 'logo.webp', 'logo.svg'];
const TTL_MS = 5000;

let cache = { at: 0, name: null };

function resolveLogoName() {
  if (!HAS_FS) return CANDIDATES[0];
  const now = Date.now();
  if (cache.name && now - cache.at < TTL_MS) return cache.name;
  let found = CANDIDATES[CANDIDATES.length - 1];
  for (const name of CANDIDATES) {
    if (fs.existsSync(path.join(ASSETS_DIR, name))) {
      found = name;
      break;
    }
  }
  cache = { at: now, name: found };
  return found;
}

const BANNER_CANDIDATES = ['banner.png', 'banner.jpg', 'banner.jpeg', 'banner.webp', 'banner.gif'];

/** 업로드한 상단 배너 파일 (없으면 기본 이름) */
function resolveBannerName() {
  if (!HAS_FS) return BANNER_CANDIDATES[0];
  return BANNER_CANDIDATES.find((name) => fs.existsSync(path.join(ASSETS_DIR, name))) || BANNER_CANDIDATES[0];
}

/** 상단 배너 경로 (업로드본이 있으면 ?v= 내용 해시) */
function bannerUrl(site) {
  const name = resolveBannerName();
  const version = site && site.banner && site.banner.version ? String(site.banner.version) : '';
  return version ? `/assets/${name}?v=${encodeURIComponent(version)}` : `/assets/${name}`;
}

/** 브라우저에서 쓸 수 있는 경로 (예: /assets/logo.png) */
function logoPath() {
  return `/assets/${resolveLogoName()}`;
}

/**
 * 로고 주소.
 * 관리자가 로고를 올렸으면 그 내용 해시(site.logoVersion)를 붙여 즉시 반영되게 하고,
 * 아니면 파일 내용 해시(assetUrl)를 씁니다.
 */
function logoUrl(site) {
  const name = resolveLogoName();
  const version = site && site.logoVersion ? String(site.logoVersion) : '';
  return version ? `/assets/${name}?v=${encodeURIComponent(version)}` : assetUrl(name);
}

/**
 * 파일 내용 해시를 붙인 자산 주소 (예: /assets/style.css?v=ab12cd34).
 * 자산을 오래 캐시해도 내용이 바뀌면 새 주소가 되어 즉시 반영됩니다.
 */
const versionCache = new Map();
const VERSION_TTL_MS = 3000;

function assetUrl(name) {
  if (!HAS_FS) return `/assets/${name}?v=${WORKER_ASSET_VERSION}`;
  const file = path.join(ASSETS_DIR, name);
  let stat;
  try {
    stat = fs.statSync(file);
  } catch {
    return `/assets/${name}`;
  }
  const key = `${stat.size}:${stat.mtimeMs}`;
  const cached = versionCache.get(name);
  if (cached && cached.key === key && Date.now() - cached.at < VERSION_TTL_MS) {
    return `/assets/${name}?v=${cached.hash}`;
  }
  let hash;
  try {
    hash = crypto.createHash('sha1').update(fs.readFileSync(file)).digest('hex').slice(0, 8);
  } catch {
    hash = String(Math.round(stat.mtimeMs)).slice(-8);
  }
  versionCache.set(name, { key, hash, at: Date.now() });
  return `/assets/${name}?v=${hash}`;
}

module.exports = { logoPath, logoUrl, assetUrl, resolveLogoName, resolveBannerName, bannerUrl };
