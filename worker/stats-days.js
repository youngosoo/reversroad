'use strict';

/**
 * 방문 기록(D1 views)을 날짜별로 집계합니다.
 *
 * D1 은 돌려준 행이 아니라 훑은 행을 셉니다(무료 500만 행/일). 지난 날짜의 기록은 더 바뀌지
 * 않으므로 하루에 한 번만 집계해 KV(stats:days)에 담아 두고, 그 뒤로는 오늘 기록만 읽습니다.
 *
 * 방문자 해시에는 날짜가 들어 있어 날짜별 순방문자를 더하면 기간 순방문자와 같습니다.
 */

const DAY = 86400000;
const KST = 9 * 60 * 60 * 1000;
const RETENTION_DAYS = 180;
const CACHE_SECONDS = 600; // 오늘 집계를 다시 쓰는 시간 (10분)
const SETTLE_MS = 10 * 60 * 1000; // 자정 직전 방문이 늦게 기록될 수 있어 10분 뒤에 하루를 마감합니다
const ARCHIVE_KEY = 'stats:days';
const ARCHIVE_VERSION = 2; // 집계 모양을 바꾸면 올립니다 — 지난 날짜를 한 번 다시 집계합니다

const kstDay = (ts) => new Date(ts + KST).toISOString().slice(0, 10);
const num = (value) => Number(value) || 0;

/**
 * from 이상 to 미만 날짜를 집계합니다. 쿼리마다 해당 날짜의 행을 한 번씩만 훑습니다.
 * (+app_id 는 앱 색인 대신 날짜 색인을 쓰게 합니다)
 */
async function queryDays(env, from, to) {
  const all = (sql) => env.STATS.prepare(sql).bind(from, to);
  const range = 'day >= ? AND day < ?';
  const [counts, visitors, apps, envs, sources, paths] = await env.STATS.batch([
    all(`SELECT day, CAST(strftime('%H', ts / 1000, 'unixepoch', '+9 hours') AS INTEGER) AS hour,
                status, ua = 'bot' AS bot, COUNT(*) AS n
         FROM views WHERE ${range} GROUP BY 1, 2, 3, 4`),
    all(`SELECT day, COUNT(DISTINCT visitor) AS v FROM views WHERE ${range} AND ua <> 'bot' GROUP BY day`),
    all(`SELECT day, app_id AS id, SUM(ua <> 'bot') AS n,
                COUNT(DISTINCT CASE WHEN ua <> 'bot' THEN visitor END) AS v, MAX(ts) AS last
         FROM views WHERE ${range} AND +app_id IS NOT NULL GROUP BY day, app_id`),
    all(`SELECT day, device, os, browser, COUNT(*) AS n, COUNT(DISTINCT visitor) AS v
         FROM views WHERE ${range} AND ua <> 'bot' GROUP BY day, device, os, browser`),
    // 없는 주소를 찔러 보는 자동 접속(404)이 많아 유입·지역은 정상으로 열린 방문만 셉니다
    all(`SELECT day, COALESCE(ref, 'direct') AS host, COALESCE(NULLIF(country, ''), 'XX') AS code,
                COALESCE(region, '') AS region, COALESCE(term, '') AS term,
                CASE WHEN COALESCE(ref, 'direct') IN ('direct', 'internal') THEN '' ELSE path END AS landing, COUNT(*) AS n
         FROM views WHERE ${range} AND ua <> 'bot' AND +status < 400 GROUP BY 1, 2, 3, 4, 5, 6`),
    all(`SELECT day, path, COUNT(*) AS n, COUNT(DISTINCT visitor) AS v
         FROM views WHERE ${range} AND ua <> 'bot' AND +status < 400 GROUP BY day, path`),
  ]);

  const days = {};
  for (const r of counts.results) {
    const d = (days[r.day] ||= {
      rows: 0, views: 0, visitors: 0, bots: 0,
      hours: Array(24).fill(0), status: [], apps: [], envs: [], sources: [], paths: [],
    });
    const n = num(r.n);
    d.rows += n;
    if (r.bot) d.bots += n;
    else {
      d.views += n;
      d.hours[num(r.hour)] += n;
    }
    const found = d.status.find((s) => s[0] === num(r.status));
    if (found) found[1] += n;
    else d.status.push([num(r.status), n]);
  }
  for (const r of visitors.results) days[r.day].visitors = num(r.v);
  for (const r of apps.results) days[r.day].apps.push([r.id, num(r.n), num(r.v), num(r.last)]);
  for (const r of envs.results) days[r.day].envs.push([r.device, r.os, r.browser, num(r.n), num(r.v)]);
  for (const r of sources.results) days[r.day].sources.push([r.host, r.code, num(r.n), r.region, r.term, r.landing]);
  for (const r of paths.results) days[r.day].paths.push([r.path, num(r.n), num(r.v)]);
  return days;
}

/** 마감된 날짜의 집계 — KV 에 없는 날짜만 D1 에서 읽어 채웁니다 */
async function closedDays(env, liveFrom, cutoff) {
  let saved = null;
  try {
    saved = env.MYHOME ? await env.MYHOME.get(ARCHIVE_KEY, 'json') : null;
    if (saved && saved.version !== ARCHIVE_VERSION) saved = null;
  } catch { /* 저장본을 못 읽으면 아래에서 다시 집계합니다 */ }

  // until: 이 날짜 전까지는 집계가 끝났습니다 (방문이 없던 날도 다시 읽지 않습니다)
  const until = (saved && saved.until) || cutoff;
  const days = Object.fromEntries(Object.entries((saved && saved.days) || {}).filter(([day]) => day >= cutoff && day < liveFrom));
  if (until >= liveFrom) return days;

  Object.assign(days, await queryDays(env, until, liveFrom));
  try {
    if (env.MYHOME) await env.MYHOME.put(ARCHIVE_KEY, JSON.stringify({ version: ARCHIVE_VERSION, until: liveFrom, days }));
  } catch { /* 저장 실패는 무시 (다음 요청에 다시 집계) */ }
  return days;
}

/** 아직 마감되지 않은 날짜(오늘)의 집계 — Cloudflare 캐시에 10분간 담아 다시 씁니다 */
async function liveDays(env, liveFrom, today, fresh) {
  const cache = typeof caches !== 'undefined' && caches.default ? caches.default : null;
  // 날짜가 바뀌거나 새로 배포하면 키가 달라집니다
  const deploy = (env.CF_VERSION_METADATA && env.CF_VERSION_METADATA.id) || '';
  const key = new Request(`https://stats-cache.local/${liveFrom}/${today}?v=${encodeURIComponent(deploy)}`);
  if (cache && !fresh) {
    try {
      const hit = await cache.match(key);
      if (hit) return await hit.json();
    } catch { /* 캐시를 못 읽으면 D1 에서 읽습니다 */ }
  }
  const value = { days: await queryDays(env, liveFrom, '9999'), generatedAt: new Date().toISOString() };
  if (cache) {
    try {
      await cache.put(key, new Response(JSON.stringify(value), {
        headers: { 'content-type': 'application/json', 'cache-control': `public, max-age=${CACHE_SECONDS}` },
      }));
    } catch { /* 캐시 저장 실패는 무시 (다음 요청에 다시 읽음) */ }
  }
  return value;
}

/**
 * 보관 중인 모든 날짜의 집계를 { 'YYYY-MM-DD': 집계 } 로 돌려줍니다.
 * fresh 면 10분 저장본을 건너뛰고 오늘 기록을 새로 읽습니다.
 */
async function readDays(env, { fresh = false, now = Date.now() } = {}) {
  const liveFrom = kstDay(now - SETTLE_MS);
  const [closed, live] = await Promise.all([
    closedDays(env, liveFrom, kstDay(now - RETENTION_DAYS * DAY)),
    liveDays(env, liveFrom, kstDay(now), fresh),
  ]);
  return { days: { ...closed, ...live.days }, generatedAt: live.generatedAt };
}

module.exports = { readDays, RETENTION_DAYS };
