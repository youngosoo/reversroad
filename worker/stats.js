'use strict';

/**
 * 방문 통계 (Cloudflare D1).
 *
 * - 페이지 요청마다 1행을 비동기로 기록합니다(ctx.waitUntil) — 응답 지연 없음.
 * - IP 는 저장하지 않고, 날짜별 해시(visitor)만 저장해 순방문자를 셉니다.
 * - 기기(모바일/PC/태블릿)·OS·브라우저·유입 경로·국가·앱 사용량을 집계합니다.
 */

const { readDays, RETENTION_DAYS } = require('./stats-days');

const TIMEZONE_OFFSET_MS = 9 * 60 * 60 * 1000; // Asia/Seoul
const SALT = 'reversroad-stats-v1';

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

/** 하루 한 번(크론) 어제까지의 집계를 저장해 둡니다 — 대시보드를 오래 안 열어도 밀리지 않게 합니다 */
async function closeStats(env) {
  if (!env || !env.STATS) return;
  try {
    await readDays(env);
  } catch { /* 실패하면 다음 크론이나 대시보드 조회 때 다시 집계합니다 */ }
}

/** 관리자 "DB관리"용 원본 값 — 날짜별 행 수는 대시보드와 같은 집계를 씁니다 */
async function readDbUsage(env) {
  if (!env || !env.STATS) throw new Error('D1(STATS) 바인딩이 없습니다');
  const [{ days }, counts] = await Promise.all([
    readDays(env, { fresh: true }),
    env.STATS.prepare('SELECT (SELECT COUNT(*) FROM inquiries) AS inquiries, (SELECT COUNT(*) FROM board_attempts) AS attempts').all(),
  ]);
  return {
    bytes: Number(counts.meta && counts.meta.size_after) || 0,
    daily: Object.entries(days).map(([day, d]) => ({ day, count: d.rows })),
    ...counts.results[0],
    retentionDays: RETENTION_DAYS,
  };
}

/** D1 오류를 방문자에게 보여도 되는 한국어 안내로 바꿉니다 (D1 오류가 아니면 null) */
function dbErrorMessage(err) {
  const message = String((err && err.message) || '');
  if (/daily row (read|write) limit|exceeded D1/i.test(message)) {
    return '오늘 이용량이 많아 잠시 쉬고 있습니다. 다음 오전 9시(한국 시간)부터 다시 이용할 수 있습니다.';
  }
  return /D1_|D1 DB/.test(message) ? '지금은 내용을 불러올 수 없습니다. 잠시 후 다시 시도해 주세요.' : null;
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

/** 날짜별 목록 [키…, 횟수, 방문자] 을 키별로 더해 횟수가 많은 순으로 돌려줍니다 */
function sumBy(windowDays, field, keyAt, countAt, visitorsAt) {
  const map = new Map();
  for (const d of windowDays) {
    for (const row of d[field]) {
      const item = map.get(row[keyAt]) || { key: row[keyAt], count: 0, visitors: 0 };
      item.count += row[countAt];
      if (visitorsAt) item.visitors += row[visitorsAt];
      map.set(row[keyAt], item);
    }
  }
  return [...map.values()].sort((a, b) => b.count - a.count);
}

async function readStats(env, { days = 30, apps = [], site = null, fresh = false } = {}) {
  if (!env || !env.STATS) return emptyStats(days, 'D1(STATS) 바인딩이 없습니다');
  const span = Math.max(1, Math.min(90, Number(days) || 30));
  const fetchDays = Math.max(span, 30);
  const start = kstDay(Date.now() - (fetchDays - 1) * 86400000);

  try {
    const { days: byDay, generatedAt } = await readDays(env, { fresh });
    const allDays = Object.keys(byDay).sort();
    const spanStart = kstDay(Date.now() - (span - 1) * 86400000);
    const windowDays = allDays.filter((day) => day >= spanStart).map((day) => byDay[day]);

    const dailyAll = fillDaily(allDays.map((day) => ({ day, ...byDay[day] })), start, fetchDays);
    const daily = dailyAll.slice(-span);

    const periodMap = new Map(sumBy(windowDays, 'apps', 0, 1, 2).map((a) => [a.key, { views: a.count, visitors: a.visitors }]));
    const lastMap = new Map();
    for (const day of allDays) for (const [id, , , last] of byDay[day].apps) lastMap.set(id, Math.max(last, lastMap.get(id) || 0));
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

    const errorsDaily = daily.map(({ day }) => ({
      day,
      count: (byDay[day] ? byDay[day].status : []).reduce((a, [status, n]) => a + (status >= 400 ? n : 0), 0),
    }));

    const shareList = (keyAt) => {
      const list = sumBy(windowDays, 'envs', keyAt, 3, 4);
      const sum = list.reduce((a, r) => a + r.count, 0);
      return list.map((r) => ({
        key: r.key || '기타',
        views: r.count,
        visitors: r.visitors,
        share: sum > 0 ? Math.round((r.count / sum) * 1000) / 10 : 0,
      }));
    };

    const heatmap = [];
    for (let i = 0; i < 7; i += 1) {
      const day = kstDay(Date.now() - (6 - i) * 86400000);
      const hours = byDay[day] ? byDay[day].hours : [];
      const cells = Array.from({ length: 24 }, (_, hour) => ({ day, hour, count: hours[hour] || 0 }));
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
      devices: shareList(0),
      os: shareList(1),
      browsers: shareList(2),
      countries: sumBy(windowDays, 'sources', 1, 2).slice(0, 10).map((r) => ({ code: r.key, count: r.count })),
      topPaths: sumBy(windowDays, 'paths', 0, 1, 2).slice(0, 10).map((r) => ({ path: r.key, count: r.count, visitors: r.visitors })),
      heatmap,
      status: sumBy(windowDays, 'status', 0, 1).map((r) => ({ status: r.key, count: r.count })),
      referrers: sumBy(windowDays, 'sources', 0, 2).slice(0, 10).map((r) => ({ host: r.key, count: r.count })),
      hourly,
      errorsDaily,
      checks: {
        rows: allDays.reduce((a, day) => a + byDay[day].rows, 0),
        firstDay: allDays[0] || null,
        lastDay: allDays[allDays.length - 1] || null,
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
    return emptyStats(days, `통계를 읽지 못했습니다: ${dbErrorMessage(err) || (err && err.message) || '알 수 없는 오류'}`);
  }
}

module.exports = { recordView, pruneStats, closeStats, readStats, readDbUsage, dbErrorMessage, kstDay };
