'use strict';

/**
 * zip 안의 파일 경로를 "앱 루트에 바로 서빙할 수 있는" 형태로 정리합니다.
 *
 *  - __MACOSX, ._*, .DS_Store, node_modules, .git, 숨김 파일은 버립니다.
 *  - 폴더째 압축한 경우(예: todo/index.html) 최상위 폴더를 벗깁니다.
 *  - 진입 HTML 이 하위 폴더에 있으면(예: threads-local/public/index.html)
 *    그 폴더의 내용을 앱 루트로 올립니다.
 *  - 진입 HTML 은 항상 index.html 로 이름을 바꿉니다.
 *
 * 이 모듈은 순수 함수만 두어 Node(로컬 서버)와 Cloudflare Worker 가 함께 씁니다.
 */

const JUNK_DIRS = new Set(['__MACOSX', 'node_modules', '.git', '.svn', '.hg']);
const JUNK_FILES = new Set(['.DS_Store', 'Thumbs.db', 'desktop.ini']);

function normalizeName(name) {
  return String(name == null ? '' : name).replace(/\\/g, '/').replace(/^\/+/, '');
}

function isJunkName(name) {
  const parts = normalizeName(name).split('/').filter(Boolean);
  if (!parts.length) return true;
  const base = parts[parts.length - 1];
  if (JUNK_FILES.has(base)) return true;
  if (base.startsWith('._')) return true;
  return parts.some((seg) => JUNK_DIRS.has(seg) || seg.startsWith('.'));
}

function isUnsafeRel(rel) {
  if (!rel || rel.startsWith('/') || rel.includes('\0')) return true;
  return rel.split('/').some((seg) => seg === '..');
}

function depthOf(name) {
  return name.split('/').length;
}

/**
 * @param {string[]} rawNames 압축 안 파일 경로들 (디렉터리 제외)
 * @returns {{ name: string, out: string }[]} name=압축 안 원래 경로, out=앱 루트 기준 경로
 */
function planArchive(rawNames) {
  const names = [...new Set((rawNames || []).map(normalizeName).filter((n) => n && !isJunkName(n)))];
  if (!names.length) throw new Error('EMPTY_ARCHIVE');

  // 1) 폴더째 압축된 경우 최상위 폴더 하나를 벗깁니다.
  let prefix = '';
  const hasRootIndex = names.some((n) => n === 'index.html' || n === 'index.htm');
  if (!hasRootIndex) {
    const first = names[0].split('/')[0];
    if (
      first &&
      names.every((n) => n === first || n.startsWith(`${first}/`)) &&
      names.some((n) => n.startsWith(`${first}/`))
    ) {
      prefix = `${first}/`;
    }
  }

  const rel = names
    .map((name) => ({ name, rel: name.slice(prefix.length) }))
    .filter((e) => e.rel);

  // 2) 진입 HTML 을 고릅니다: index.html 우선, 없으면 가장 얕은 html.
  const html = rel.filter((e) => /\.html?$/i.test(e.rel));
  if (!html.length) throw new Error('NO_HTML');

  const indexish = html.filter((e) => /(^|\/)index\.html?$/i.test(e.rel));
  const pool = (indexish.length ? indexish : html)
    .slice()
    .sort((a, b) => depthOf(a.rel) - depthOf(b.rel) || a.rel.localeCompare(b.rel));
  const entry = pool[0];

  // 3) 진입 HTML 이 들어 있는 폴더를 앱 루트로 삼습니다.
  const base = entry.rel.includes('/') ? entry.rel.slice(0, entry.rel.lastIndexOf('/') + 1) : '';

  const outside = [];
  const inside = [];
  for (const item of rel) {
    const inBase = Boolean(base) && item.rel.startsWith(base);
    const out = inBase ? item.rel.slice(base.length) : item.rel;
    if (isUnsafeRel(out)) continue;
    (inBase ? inside : outside).push({ name: item.name, out });
  }

  // 진입 HTML 이 하위 폴더에 있으면 그 폴더만 정적 앱으로 서빙합니다
  // (server.mjs·package.json 같은 개발 파일이 공개되지 않도록).
  // 같은 경로가 겹치면 나중에 넣은 항목이 이깁니다.
  const map = new Map();
  if (base) {
    for (const item of inside) map.set(item.out, item);
  } else {
    for (const item of outside) map.set(item.out, item);
  }

  const entryOut = base && entry.rel.startsWith(base) ? entry.rel.slice(base.length) : entry.rel;
  const entryItem = map.get(entryOut);
  if (!entryItem) throw new Error('NO_ENTRY');
  if (entryOut !== 'index.html') {
    map.delete(entryOut);
    map.set('index.html', { name: entryItem.name, out: 'index.html' });
  }

  return [...map.values()];
}

module.exports = { normalizeName, isJunkName, planArchive };
