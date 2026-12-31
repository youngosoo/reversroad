'use strict';

/**
 * 유입 분석 — 방문자가 어디서(검색엔진·SNS·지역) 어느 페이지로 들어왔는지 정리합니다.
 * 배포 서버(worker/stats.js)와 로컬 서버(src/local-stats.js)가 같이 씁니다.
 *
 * 검색어: 구글·네이버·Bing 등은 검색어를 뺀 주소만 넘겨줍니다. 주소에 검색어가 남아 있는
 * 일부 검색엔진과 광고 링크(utm_term, 네이버 광고 n_query)에서 온 것만 알 수 있습니다.
 */

const SEARCH = [
  ['네이버', /^(m\.)?(search|ad\.search)\.naver\.com$/],
  ['구글', /^((www|m)\.)?google\.[a-z.]+$|^com\.google\.android\.googlequicksearchbox$/],
  ['다음', /^(m\.)?search\.daum\.net$/],
  ['Bing', /^([a-z]+\.)?bing\.com$/],
  ['Yahoo', /^([a-z.]+\.)?search\.yahoo\.(com|co\.jp)$/],
  ['ZUM', /^(m\.)?search\.zum\.com$/],
  ['네이트', /^(m\.)?search\.daum\.nate\.com$|^search\.nate\.com$/],
  ['DuckDuckGo', /^(\w+\.)?duckduckgo\.com$/],
  ['Ecosia', /^www\.ecosia\.org$/],
  ['Yandex', /^(www\.)?yandex\.[a-z.]+$/],
  ['Baidu', /^(www|m)\.baidu\.com$/],
];
const SOCIAL = /(^|\.)(facebook\.com|instagram\.com|threads\.(net|com)|t\.co|twitter\.com|x\.com|youtube\.com|youtu\.be|kakao\.com|kakaocorp\.com|band\.us|linkedin\.com|lnkd\.in|reddit\.com|pinterest\.[a-z.]+|tiktok\.com)$|^(blog|m\.blog|cafe|m\.cafe)\.naver\.com$|(^|\.)tistory\.com$/;
const TERM_PARAMS = ['query', 'q', 'p', 'text', 'wd', 'word'];

const REGIONS = {
  11: '서울', 26: '부산', 27: '대구', 28: '인천', 29: '광주', 30: '대전', 31: '울산', 50: '세종',
  41: '경기', 42: '강원', 51: '강원', 43: '충북', 44: '충남', 45: '전북', 52: '전북', 46: '전남', 47: '경북', 48: '경남', 49: '제주',
};

/** 우리 사이트 주소거나, 이 사이트 서버를 IP 로 직접 부른 자동 접속 */
const isOwnHost = (host) => host === 'internal' || /^(.+\.)?reversroad\.com$/.test(host) || /^[\d.]+$/.test(host);

const engineOf = (host) => (SEARCH.find(([, re]) => re.test(host)) || [null])[0];

function channelOf(host) {
  if (!host || host === 'direct') return 'direct';
  if (isOwnHost(host)) return 'internal';
  if (engineOf(host)) return 'search';
  return SOCIAL.test(host) ? 'social' : 'site';
}

/** 검색어 정리 — 이메일이나 긴 숫자(전화번호 등)가 든 검색어는 저장하지 않습니다 */
function cleanTerm(value) {
  const term = String(value || '').normalize('NFC').replace(/[\u0000-\u001f\u007f\ufffd]+/g, ' ').replace(/\s+/g, ' ').trim().toLowerCase();
  if (!term || /@/.test(term) || /\d{6,}/.test(term.replace(/[\s().-]/g, ''))) return null;
  return [...term].slice(0, 60).join('');
}

/** 리퍼러와 방문 주소에서 유입 호스트와 검색어를 꺼냅니다 */
function readSource(referer, search, selfHost) {
  let host = 'direct';
  let term = null;
  try {
    const url = new URL(referer);
    const name = url.hostname.toLowerCase();
    if (name) host = name === String(selfHost || '').toLowerCase() || isOwnHost(name) ? 'internal' : name.slice(0, 80);
    if (engineOf(host)) term = cleanTerm(TERM_PARAMS.map((k) => url.searchParams.get(k)).find(Boolean));
  } catch { /* 리퍼러가 없거나 주소가 아니면 직접 방문입니다 */ }
  if (!term && host !== 'internal') {
    const params = new URLSearchParams(search || '');
    term = cleanTerm(params.get('n_query') || params.get('utm_term'));
  }
  return { host, term };
}

/** 검색어나 앱 이름을 단어로 나눕니다 (한 글자와 숫자만 있는 조각은 뺍니다) */
function wordsOf(text) {
  const words = String(text || '').toLowerCase().match(/[\p{L}\p{N}]+/gu) || [];
  return new Set(words.filter((w) => [...w].length > 1 && !/^\d+$/.test(w)));
}

/** 한국 방문만 시·도 코드를 남깁니다 */
const regionCode = (country, code) => (country === 'KR' && REGIONS[code] ? String(code) : null);

/** 방문 주소가 가리키는 앱 id (/app/<id>, /apps/<id>/…) */
function appIdOf(path) {
  const m = String(path || '').match(/^\/apps?\/([^/]+)/);
  if (!m) return null;
  try { return decodeURIComponent(m[1]); } catch { return m[1]; }
}

/**
 * @param {Array} rows [호스트, 국가, 횟수, 시·도 코드, 검색어, 처음 연 주소] — 정상으로 열린 방문만
 * @param {Array} apps 앱 목록
 */
function buildTraffic(rows, apps = []) {
  const appById = new Map(apps.map((a) => [a.id, a]));
  const maps = { channels: new Map(), hosts: new Map(), engines: new Map(), terms: new Map(), landings: new Map(), keywords: new Map(), regions: new Map(), countries: new Map() };
  const add = (name, key, n) => maps[name].set(key, (maps[name].get(key) || 0) + n);
  const top = (name, limit) => [...maps[name]].map(([key, count]) => ({ key, count }))
    .sort((a, b) => b.count - a.count || String(a.key).localeCompare(String(b.key), 'ko')).slice(0, limit);

  let searchVisits = 0;
  let termVisits = 0;
  for (const [host, code, n, region, term, path] of rows) {
    const channel = channelOf(host);
    if (channel === 'internal') continue; // 사이트 안에서 옮겨 다닌 것은 유입이 아닙니다
    add('channels', channel, n);
    add('hosts', host || 'direct', n);
    add('countries', code || 'XX', n);
    if (code === 'KR') add('regions', REGIONS[region] || '알 수 없음', n);
    if (term) {
      add('terms', term, n);
      for (const word of wordsOf(term)) add('keywords', word, n);
      termVisits += n;
    }
    if (channel !== 'search') continue;
    searchVisits += n;
    add('engines', engineOf(host), n);
    if (!path) continue;
    const app = appById.get(appIdOf(path));
    add('landings', app ? `app:${app.id}` : path, n);
    // 검색어를 모르는 방문은 검색으로 연 앱의 이름으로 키워드를 짐작합니다
    if (app && !term) for (const word of wordsOf(app.name)) add('keywords', word, n);
  }

  return {
    channels: top('channels', 4),
    hosts: top('hosts', 10),
    engines: top('engines', SEARCH.length),
    terms: top('terms', 20),
    keywords: top('keywords', 12),
    landings: top('landings', 10).map(({ key, count }) => {
      const app = key.startsWith('app:') ? appById.get(key.slice(4)) : null;
      return { path: app ? `/app/${app.id}` : key, name: app ? app.name || app.id : null, count };
    }),
    regions: top('regions', 20),
    countries: top('countries', 10).map(({ key, count }) => ({ code: key, count })),
    searchVisits,
    termVisits,
  };
}

module.exports = { readSource, regionCode, channelOf, buildTraffic };
