'use strict';

/**
 * 방문 통계 (Cloudflare D1).
 *
 * - 페이지 요청마다 1행을 비동기로 기록합니다(ctx.waitUntil) — 응답 지연 없음.
 * - IP 는 저장하지 않고, 날짜별 해시(visitor)만 저장해 순방문자를 셉니다.
 * - 기기(모바일/PC/태블릿)·OS·브라우저·유입 경로·국가·앱 사용량을 집계합니다.
 */

const TIMEZONE_OFFSET_MS = 9 * 60 * 60 * 1000; // Asia/Seoul
const SALT = 'reversroad-stats-v1';
const RETENTION_DAYS = 180;
const CACHE_SECONDS = 600; // 대시보드 집계를 다시 쓰는 시간 (10분)

const SKIP_PREFIXES = ['/api/', '/auth/', '/assets/', '/admin', '/login'];
const SKIP_PATHS = new Set([
  '/robots.txt',
  '/sitemap.xml',
  '/ads.txt',
  '/favicon.ico',
  '/manifest.webmanifest',
  '/sw.js',
]);

const BOT_RE = /bot|crawl|spider|slurp|preview|headless|curl|wget|python-requests|python-urllib|axios|go-http-client|facebookexternalhit|embedly|pinterest|whatsapp|telegrambot|discordbot|bingpreview|yandex|baidu/i;

function kstDay(ts) {
  return new Date(ts + TIMEZONE_OFFSET_MS).toISOString().slice(0, 10);
}

function isBot(ua) {
  return BOT_RE.test(ua);
}

function classifyDevice(ua) {
  if (isBot(ua)) return 'bot';
  if (/iPad|Tablet|PlayBook|Silk|Kindle/i.test(ua) || (/Android/i.test(ua) && !/Mobile/i.test(ua))) return 'tablet';
  if (/Mobile|iPhone|iPod|Windows Phone|Android/i.test(ua)) return 'mobile';
  return 'desktop';
}

function classifyOs(ua) {
  if (isBot(ua)) return '기타';
  if (/Windows Phone/i.test(ua)) return 'Windows Phone';
  if (/iPhone|iPad|iPod/i.test(ua)) return 'iOS';
  if (/Android/i.test(ua)) return 'Android';
  if (/Windows NT/i.test(ua)) return 'Windows';
  if (/CrOS/i.test(ua)) return 'ChromeOS';
  if (/Macintosh|Mac OS X/i.test(ua)) return 'macOS';
  if (/Linux/i.test(ua)) return 'Linux';
  return '기타';
}

function classifyBrowser(ua) {
  if (isBot(ua)) return '기타';
  if (/EdgA?\//i.test(ua)) return 'Edge';
  if (/SamsungBrowser/i.test(ua)) return 'Samsung';
  if (/OPR\/|Opera/i.test(ua)) return 'Opera';
  if (/Firefox\/|FxiOS/i.test(ua)) return 'Firefox';
  if (/Chrome\/|CriOS/i.test(ua)) return 'Chrome';
  if (/Safari\//i.test(ua)) return 'Safari';
  return '기타';
}

function refHost(request, url) {
  const raw = request.headers.get('referer') || '';
  if (!raw) return 'direct';
  try {
    const host = new URL(raw).hostname.toLowerCase();
    if (!host || host === url.hostname || host === `www.${url.hostname}` || host.endsWith('.reversroad.com')) {
      return 'direct';
    }
    return host.slice(0, 80);
  } catch {
    return 'direct';
  }
}

function appIdFromPath(pathname) {
  const m = String(pathname || '').match(/^\/apps\/([^/]+)(?:\/|$)/);
  if (!m) return null;
  let id = m[1];
  try {
    id = decodeURIComponent(id);
  } catch {
    /* 그대로 사용 */
  }
  if (!id || id === 'index.html') return null;
  return id.slice(0, 80);
}

function shouldRecord(request, response, url) {
  if (request.method !== 'GET') return false;
  const path = url.pathname;
  if (SKIP_PATHS.has(path)) return false;
  if (SKIP_PREFIXES.some((p) => path.startsWith(p))) return false;

  const status = response.status;
  if (status === 304 || status === 204) return false;
  const type = response.headers.get('content-type') || '';
  if (/^text\/html/i.test(type)) return true;
  return status === 404 || status === 410;
}

async function visitorHash(request, day) {
  const ip = request.headers.get('cf-connecting-ip') || request.headers.get('x-forwarded-for') || '';
  const ua = request.headers.get('user-agent') || '';
  const data = new TextEncoder().encode(`${day}|${ip}|${ua}|${SALT}`);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return [...new Uint8Array(digest)].slice(0, 8).map((b) => b.toString(16).padStart(2, '0')).join('');
}

function recordView(env, ctx, request, response, url) {
  if (!env || !env.STATS || !response) return;
  let record = false;
  try {
    record = shouldRecord(request, response, url);
  } catch {
    record = false;
  }
  if (!record) return;

  const work = (async () => {
    try {
      const now = Date.now();
      const day = kstDay(now);
      const appId = appIdFromPath(url.pathname);
      const ua = request.headers.get('user-agent') || '';
      const visitor = await visitorHash(request, day);
      const country = (request.cf && request.cf.country) || null;
      const device = classifyDevice(ua);
      await env.STATS.prepare(
        `INSERT INTO views
           (ts, day, path, app_id, kind, status, visitor, country, ref, ua, device, os, browser)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
        .bind(
          now,
          day,
          url.pathname.slice(0, 200),
          appId,
          appId ? 'app' : 'page',
          response.status,
          visitor,
          country,
          refHost(request, url),
          device === 'bot' ? 'bot' : device,
          device,
          classifyOs(ua),
          classifyBrowser(ua)
        )
        .run();
    } catch {
      /* 통계 기록 실패는 사이트 응답에 영향을 주지 않습니다 */
    }
  })();

  if (ctx && typeof ctx.waitUntil === 'function') ctx.waitUntil(work);
  else work.catch(() => {});
}

async function pruneStats(env) {
  if (!env || !env.STATS) return { pruned: false };
  const cutoff = kstDay(Date.now() - RETENTION_DAYS * 86400000);
  try {
    const res = await env.STATS.prepare('DELETE FROM views WHERE day < ?').bind(cutoff).run();
    return { pruned: true, cutoff, changes: (res.meta && res.meta.changes) || 0 };
  } catch {
    return { pruned: false };
  }
}

/** 관리자 "DB관리"용 원본 값 — 방문 기록은 날짜 색인을 한 번만 훑어 모두 구합니다 */
async function readDbUsage(env) {
  if (!env || !env.STATS) throw new Error('D1(STATS) 바인딩이 없습니다');
  const [daily, counts] = await env.STATS.batch([
    env.STATS.prepare('SELECT day, COUNT(*) AS count FROM views GROUP BY day ORDER BY day'),
    env.STATS.prepare('SELECT (SELECT COUNT(*) FROM inquiries) AS inquiries, (SELECT COUNT(*) FROM board_attempts) AS attempts'),
  ]);
  return {
    bytes: Number(counts.meta && counts.meta.size_after) || 0,
    daily: daily.results || [],
    ...counts.results[0],
    retentionDays: RETENTION_DAYS,
  };
}

/* ------------------------------------------------ 집계 */

function emptyStats(days, reason) {
  return {
    available: false,
    reason: reason || '아직 통계 데이터가 없습니다',
    days,
    timezone: 'Asia/Seoul',
    generatedAt: new Date().toISOString(),
    totals: { today: { views: 0, visitors: 0 }, week: { views: 0, visitors: 0 }, month: { views: 0, visitors: 0 } },
    daily: [],
    apps: [],
    appUsage: [],
    devices: [],
    os: [],
    browsers: [],
    countries: [],
    topPaths: [],
    heatmap: [],
    status: [],
    referrers: [],
    hourly: [],
    errorsDaily: [],
    checks: { rows: 0, firstDay: null, lastDay: null, botShare: 0, trend: 0, unusedApps: [], notFound: [], settings: [] },
  };
}

function fillDaily(rows, fromDay, days) {
  const map = new Map(rows.map((r) => [r.day, r]));
  const out = [];
  for (let i = 0; i < days; i += 1) {
    const day = kstDay(Date.parse(`${fromDay}T00:00:00Z`) + i * 86400000);
    const found = map.get(day);
    out.push({
      day,
      views: found ? Number(found.views) || 0 : 0,
      visitors: found ? Number(found.visitors) || 0 : 0,
      bots: found ? Number(found.bots) || 0 : 0,
    });
  }
  return out;
}

function sumWindow(daily, n) {
  const slice = daily.slice(-n);
  return {
    views: slice.reduce((a, d) => a + d.views, 0),
    visitors: slice.reduce((a, d) => a + d.visitors, 0),
  };
}

function settingsChecks(site) {
  if (!site) return [];
  const client = String((site.adsense && site.adsense.client) || '');
  return [
    { key: 'ga4', label: 'GA4 측정 ID', ok: Boolean(site.analytics && site.analytics.ga4) },
    { key: 'adsense', label: 'AdSense 게시자 ID', ok: /^ca-pub-\d{10,}$/.test(client) },
    { key: 'email', label: '문의 이메일', ok: Boolean(site.email) && !/example\.(com|org|net)$/i.test(site.email) },
    { key: 'domain', label: 'HTTPS 도메인', ok: /^https:\/\//.test(String(site.domain || '')) },
  ];
}

/** 대시보드 집계 쿼리 전체 — 한 번에 방문 기록을 십여 번 훑으므로 queryStatsCached 를 거쳐 부릅니다 */
function queryStats(env, start, weekStart) {
  return Promise.all([
    env.STATS.prepare(
      `SELECT day,
              SUM(CASE WHEN ua <> 'bot' THEN 1 ELSE 0 END) AS views,
              COUNT(DISTINCT CASE WHEN ua <> 'bot' THEN visitor END) AS visitors,
              SUM(CASE WHEN ua = 'bot' THEN 1 ELSE 0 END) AS bots
       FROM views WHERE day >= ? GROUP BY day ORDER BY day`
    )
      .bind(start)
      .all(),
    env.STATS.prepare(
      `SELECT app_id AS id,
              SUM(CASE WHEN ua <> 'bot' THEN 1 ELSE 0 END) AS views,
              COUNT(DISTINCT CASE WHEN ua <> 'bot' THEN visitor END) AS visitors
       FROM views WHERE day >= ? AND app_id IS NOT NULL
       GROUP BY app_id ORDER BY views DESC`
    )
      .bind(start)
      .all(),
    env.STATS.prepare(
      'SELECT app_id AS id, MAX(ts) AS lastTs FROM views WHERE app_id IS NOT NULL GROUP BY app_id'
    )
      .all(),
    env.STATS.prepare(
      `SELECT status, COUNT(*) AS count FROM views WHERE day >= ?
       GROUP BY status ORDER BY count DESC`
    )
      .bind(start)
      .all(),
    env.STATS.prepare(
      `SELECT COALESCE(ref, 'direct') AS host, COUNT(*) AS count
       FROM views WHERE day >= ? AND ua <> 'bot'
       GROUP BY host ORDER BY count DESC LIMIT 10`
    )
      .bind(start)
      .all(),
    env.STATS.prepare(
      `SELECT day,
              CAST(strftime('%H', ts / 1000, 'unixepoch', '+9 hours') AS INTEGER) AS h,
              COUNT(*) AS count
       FROM views WHERE day >= ? AND ua <> 'bot'
       GROUP BY day, h ORDER BY day, h`
    )
      .bind(weekStart)
      .all(),
    env.STATS.prepare(
      `SELECT device, COUNT(*) AS count, COUNT(DISTINCT visitor) AS visitors
       FROM views WHERE day >= ? AND ua <> 'bot'
       GROUP BY device ORDER BY count DESC`
    )
      .bind(start)
      .all(),
    env.STATS.prepare(
      `SELECT os, COUNT(*) AS count, COUNT(DISTINCT visitor) AS visitors
       FROM views WHERE day >= ? AND ua <> 'bot'
       GROUP BY os ORDER BY count DESC`
    )
      .bind(start)
      .all(),
    env.STATS.prepare(
      `SELECT browser, COUNT(*) AS count, COUNT(DISTINCT visitor) AS visitors
       FROM views WHERE day >= ? AND ua <> 'bot'
       GROUP BY browser ORDER BY count DESC`
    )
      .bind(start)
      .all(),
    env.STATS.prepare(
      `SELECT COALESCE(NULLIF(country, ''), 'XX') AS code, COUNT(*) AS count
       FROM views WHERE day >= ? AND ua <> 'bot'
       GROUP BY code ORDER BY count DESC LIMIT 10`
    )
      .bind(start)
      .all(),
    env.STATS.prepare(
      `SELECT path, COUNT(*) AS count, COUNT(DISTINCT visitor) AS visitors
       FROM views WHERE day >= ? AND ua <> 'bot' AND status < 400
       GROUP BY path ORDER BY count DESC LIMIT 10`
    )
      .bind(start)
      .all(),
    env.STATS.prepare(
      `SELECT day, COUNT(*) AS count FROM views
       WHERE day >= ? AND status >= 400 GROUP BY day ORDER BY day`
    )
      .bind(start)
      .all(),
    env.STATS.prepare('SELECT COUNT(*) AS rows, MIN(day) AS firstDay, MAX(day) AS lastDay FROM views').all(),
  ]);
}

/**
 * 집계 결과를 Cloudflare 캐시에 10분간 담아 D1 읽기를 아낍니다.
 * 앱 이름·사이트 설정은 담지 않으므로 바꾸면 바로 보입니다. fresh 면 다시 읽고 새로 담습니다.
 */
async function queryStatsCached(env, start, today, weekStart, fresh) {
  const cache = typeof caches !== 'undefined' && caches.default ? caches.default : null;
  // 날짜가 바뀌거나 새로 배포하면 키가 달라집니다
  const deploy = (env.CF_VERSION_METADATA && env.CF_VERSION_METADATA.id) || '';
  const key = new Request(`https://stats-cache.local/${start}/${today}?v=${encodeURIComponent(deploy)}`);
  if (cache && !fresh) {
    try {
      const hit = await cache.match(key);
      if (hit) return await hit.json();
    } catch { /* 캐시를 못 읽으면 D1 에서 읽습니다 */ }
  }
  const results = (await queryStats(env, start, weekStart)).map((r) => ({ results: r.results || [] }));
  const value = { generatedAt: new Date().toISOString(), results };
  if (cache) {
    try {
      await cache.put(key, new Response(JSON.stringify(value), {
        headers: { 'content-type': 'application/json', 'cache-control': `public, max-age=${CACHE_SECONDS}` },
      }));
    } catch { /* 캐시 저장 실패는 무시 (다음 요청에 다시 읽음) */ }
  }
  return value;
}

async function readStats(env, { days = 30, apps = [], site = null, fresh = false } = {}) {
  if (!env || !env.STATS) return emptyStats(days, 'D1(STATS) 바인딩이 없습니다');
  const span = Math.max(1, Math.min(90, Number(days) || 30));
  const fetchDays = Math.max(span, 30);
  const today = kstDay(Date.now());
  const start = kstDay(Date.now() - (fetchDays - 1) * 86400000);
  const weekStart = kstDay(Date.now() - 6 * 86400000);

  try {
    const { generatedAt, results } = await queryStatsCached(env, start, today, weekStart, fresh);
    const [
      dailyRes,
      appPeriodRes,
      appLastRes,
      statusRes,
      refsRes,
      heatmapRes,
      deviceRes,
      osRes,
      browserRes,
      countryRes,
      pathRes,
      errorsRes,
      totalsRes,
    ] = results;

    const dailyAll = fillDaily(dailyRes.results || [], start, fetchDays);
    const daily = dailyAll.slice(-span);

    const periodMap = new Map(
      (appPeriodRes.results || []).map((r) => [r.id, { views: Number(r.views) || 0, visitors: Number(r.visitors) || 0 }])
    );
    const lastMap = new Map((appLastRes.results || []).map((r) => [r.id, Number(r.lastTs) || null]));
    let totalAppViews = 0;
    const appUsage = (apps || [])
      .filter((a) => !a.trashed)
      .map((a) => {
        const p = periodMap.get(a.id) || { views: 0, visitors: 0 };
        totalAppViews += p.views;
        const lastTs = lastMap.get(a.id);
        return {
          id: a.id,
          name: a.name || a.id,
          icon: a.icon || '📦',
          hidden: Boolean(a.hidden),
          views: p.views,
          visitors: p.visitors,
          lastSeen: lastTs ? new Date(lastTs).toISOString() : null,
          share: 0,
        };
      })
      .sort((a, b) => b.views - a.views || String(a.name).localeCompare(String(b.name), 'ko'));
    for (const app of appUsage) {
      app.share = totalAppViews > 0 ? Math.round((app.views / totalAppViews) * 1000) / 10 : 0;
    }

    const humanViews = daily.reduce((a, d) => a + d.views, 0);
    const botViews = daily.reduce((a, d) => a + d.bots, 0);
    const last7 = sumWindow(dailyAll, 7).views;
    const prev7 = dailyAll.slice(-14, -7).reduce((a, d) => a + d.views, 0);
    const trend = prev7 > 0 ? Math.round(((last7 - prev7) / prev7) * 100) : last7 > 0 ? 100 : 0;

    const totalsRow = (totalsRes.results || [])[0] || {};
    const errMap = new Map((errorsRes.results || []).map((r) => [r.day, Number(r.count) || 0]));
    const errorsDaily = daily.map((d) => ({ day: d.day, count: errMap.get(d.day) || 0 }));

    const shareList = (rows, key) => {
      const list = rows.map((r) => ({
        key: r[key] || '기타',
        views: Number(r.count) || 0,
        visitors: Number(r.visitors) || 0,
      }));
      const sum = list.reduce((a, r) => a + r.views, 0);
      return list.map((r) => ({ ...r, share: sum > 0 ? Math.round((r.views / sum) * 1000) / 10 : 0 }));
    };

    const heatRows = heatmapRes.results || [];
    const heatmap = [];
    for (let i = 0; i < 7; i += 1) {
      const day = kstDay(Date.now() - (6 - i) * 86400000);
      const cells = Array.from({ length: 24 }, (_, hour) => {
        const found = heatRows.find((r) => r.day === day && Number(r.h) === hour);
        return { day, hour, count: found ? Number(found.count) || 0 : 0 };
      });
      heatmap.push(...cells);
    }
    const hourly = Array.from({ length: 24 }, (_, hour) => ({
      hour,
      count: heatmap.filter((c) => c.hour === hour).reduce((a, c) => a + c.count, 0),
    }));

    return {
      available: true,
      days: span,
      timezone: 'Asia/Seoul',
      generatedAt,
      totals: {
        today: sumWindow(dailyAll, 1),
        week: sumWindow(dailyAll, 7),
        month: sumWindow(dailyAll, 30),
      },
      daily,
      apps: appUsage,
      appUsage,
      devices: shareList(deviceRes.results || [], 'device'),
      os: shareList(osRes.results || [], 'os'),
      browsers: shareList(browserRes.results || [], 'browser'),
      countries: (countryRes.results || []).map((r) => ({ code: r.code || 'XX', count: Number(r.count) || 0 })),
      topPaths: (pathRes.results || []).map((r) => ({
        path: r.path,
        count: Number(r.count) || 0,
        visitors: Number(r.visitors) || 0,
      })),
      heatmap,
      status: (statusRes.results || []).map((r) => ({ status: Number(r.status), count: Number(r.count) || 0 })),
      referrers: (refsRes.results || []).map((r) => ({ host: r.host || 'direct', count: Number(r.count) || 0 })),
      hourly,
      errorsDaily,
      checks: {
        rows: Number(totalsRow.rows) || 0,
        firstDay: totalsRow.firstDay || null,
        lastDay: totalsRow.lastDay || null,
        botShare: humanViews + botViews > 0 ? Math.round((botViews / (humanViews + botViews)) * 100) : 0,
        trend,
        appRuns: totalAppViews,
        appShare: humanViews > 0 ? Math.round((totalAppViews / humanViews) * 1000) / 10 : 0,
        unusedApps: appUsage.filter((a) => !a.hidden && a.views === 0).map((a) => ({ id: a.id, name: a.name, icon: a.icon, lastSeen: a.lastSeen })),
        notFound: errorsDaily.filter((d) => d.count > 0).slice(-12).reverse(),
        settings: settingsChecks(site),
      },
    };
  } catch (err) {
    return emptyStats(days, `통계를 읽지 못했습니다: ${(err && err.message) || '알 수 없는 오류'}`);
  }
}

module.exports = { recordView, pruneStats, readStats, readDbUsage, kstDay };
