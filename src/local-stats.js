'use strict';

/**
 * 로컬 서버용 방문 통계 (data/views.jsonl).
 *
 * 배포 서버는 Cloudflare D1(worker/stats.js)을 쓰고, 로컬 미리보기에서는
 * 같은 모양의 /api/stats 응답을 만들기 위해 이 파일에 한 줄씩 기록합니다.
 */

const path = require('path');
const fsp = require('fs/promises');
const crypto = require('crypto');

const ROOT = path.join(__dirname, '..');
const FILE = path.join(ROOT, 'data', 'views.jsonl');
const TIMEZONE_OFFSET_MS = 9 * 60 * 60 * 1000;
const SALT = 'reversroad-stats-v1';
const BOT_RE = /bot|crawl|spider|slurp|preview|headless|curl|wget|python-requests|python-urllib|axios|go-http-client|facebookexternalhit|embedly|pinterest|whatsapp|telegrambot|discordbot|bingpreview|yandex|baidu/i;
const SKIP_PREFIXES = ['/api/', '/auth/', '/assets/', '/admin', '/login'];
const SKIP_PATHS = new Set(['/robots.txt', '/sitemap.xml', '/ads.txt', '/favicon.ico', '/manifest.webmanifest', '/sw.js']);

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

function refHost(req) {
  const raw = req.get('referer') || '';
  if (!raw) return 'direct';
  try {
    const host = new URL(raw).hostname.toLowerCase();
    const self = String(req.hostname || '').toLowerCase();
    if (!host || host === self || host === `www.${self}`) return 'direct';
    return host.slice(0, 80);
  } catch {
    return 'direct';
  }
}

function shouldRecord(req, res) {
  if (req.method !== 'GET') return false;
  const p = req.path || '/';
  if (SKIP_PATHS.has(p)) return false;
  if (SKIP_PREFIXES.some((prefix) => p.startsWith(prefix))) return false;
  if (res.statusCode === 304 || res.statusCode === 204) return false;
  const type = String(res.getHeader('content-type') || '');
  if (/^text\/html/i.test(type)) return true;
  return res.statusCode === 404 || res.statusCode === 410;
}

function visitorHash(req, day) {
  const ip = req.ip || (req.socket && req.socket.remoteAddress) || '';
  const ua = req.get('user-agent') || '';
  return crypto.createHash('sha256').update(`${day}|${ip}|${ua}|${SALT}`).digest('hex').slice(0, 16);
}

/** 응답이 끝난 뒤 한 줄 기록합니다 (실패해도 서버 응답에는 영향 없음). */
function record(req, res) {
  try {
    if (!shouldRecord(req, res)) return;
    const now = Date.now();
    const day = kstDay(now);
    const appId = appIdFromPath(req.path);
    const ua = req.get('user-agent') || '';
    const device = classifyDevice(ua);
    const row = {
      ts: now,
      day,
      path: String(req.path || '/').slice(0, 200),
      app_id: appId,
      kind: appId ? 'app' : 'page',
      status: res.statusCode,
      visitor: visitorHash(req, day),
      country: req.get('cf-ipcountry') || null,
      ref: refHost(req),
      ua: device === 'bot' ? 'bot' : device,
      device,
      os: classifyOs(ua),
      browser: classifyBrowser(ua),
    };
    fsp
      .mkdir(path.dirname(FILE), { recursive: true })
      .then(() => fsp.appendFile(FILE, `${JSON.stringify(row)}\n`))
      .catch(() => {});
  } catch {
    /* ignore */
  }
}

async function readRows() {
  let text = '';
  try {
    text = await fsp.readFile(FILE, 'utf8');
  } catch {
    return [];
  }
  const rows = [];
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    try {
      const row = JSON.parse(line);
      if (row && row.day && row.ts) rows.push(row);
    } catch {
      /* 깨진 줄은 건너뜁니다 */
    }
  }
  return rows;
}

function fillDaily(map, start, days) {
  const out = [];
  for (let i = 0; i < days; i += 1) {
    const day = kstDay(Date.parse(`${start}T00:00:00Z`) + i * 86400000);
    const found = map.get(day);
    out.push({
      day,
      views: found ? found.views : 0,
      visitors: found ? found.visitors : 0,
      bots: found ? found.bots : 0,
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

function rowDevice(row) {
  if (row.device) return row.device;
  return row.ua === 'bot' ? 'bot' : row.ua === 'mobile' ? 'mobile' : 'desktop';
}

async function readStats({ days = 30, apps = [], site = null } = {}) {
  const span = Math.max(1, Math.min(90, Number(days) || 30));
  const fetchDays = Math.max(span, 30);
  const start = kstDay(Date.now() - (fetchDays - 1) * 86400000);
  const spanStart = kstDay(Date.now() - (span - 1) * 86400000);
  const weekStart = kstDay(Date.now() - 6 * 86400000);
  const rows = await readRows();

  const dailyMap = new Map();
  const appMap = new Map();
  const appLast = new Map();
  const statusMap = new Map();
  const refMap = new Map();
  const deviceMap = new Map();
  const osMap = new Map();
  const browserMap = new Map();
  const countryMap = new Map();
  const pathMap = new Map();
  const errorsMap = new Map();
  const heatMap = new Map();
  let botCount = 0;

  for (const row of rows) {
    if (row.app_id && row.ts) {
      const prev = appLast.get(row.app_id) || 0;
      if (row.ts > prev) appLast.set(row.app_id, row.ts);
    }
    if (row.day < start) continue;

    const isBotRow = row.ua === 'bot';
    const d = dailyMap.get(row.day) || { views: 0, visitors: new Set(), bots: 0 };
    if (isBotRow) {
      d.bots += 1;
      botCount += 1;
    } else {
      d.views += 1;
      if (row.visitor) d.visitors.add(row.visitor);
    }
    dailyMap.set(row.day, d);
    if (row.day < spanStart) continue; // 아래 항목은 고른 기간만 셉니다

    if (row.app_id) {
      const a = appMap.get(row.app_id) || { views: 0, visitors: new Set() };
      if (!isBotRow) {
        a.views += 1;
        if (row.visitor) a.visitors.add(row.visitor);
      }
      appMap.set(row.app_id, a);
    }

    const status = Number(row.status) || 0;
    statusMap.set(status, (statusMap.get(status) || 0) + 1);

    if (!isBotRow) {
      refMap.set(row.ref || 'direct', (refMap.get(row.ref || 'direct') || 0) + 1);
      const device = rowDevice(row);
      deviceMap.set(device, (deviceMap.get(device) || 0) + 1);
      osMap.set(row.os || '기타', (osMap.get(row.os || '기타') || 0) + 1);
      browserMap.set(row.browser || '기타', (browserMap.get(row.browser || '기타') || 0) + 1);
      countryMap.set(row.country || 'XX', (countryMap.get(row.country || 'XX') || 0) + 1);
      if (status < 400 && row.path) {
        const p = pathMap.get(row.path) || { count: 0, visitors: new Set() };
        p.count += 1;
        if (row.visitor) p.visitors.add(row.visitor);
        pathMap.set(row.path, p);
      }
      if (row.day >= weekStart) {
        const h = new Date(row.ts + TIMEZONE_OFFSET_MS).getUTCHours();
        heatMap.set(`${row.day}|${h}`, (heatMap.get(`${row.day}|${h}`) || 0) + 1);
      }
    }

    if (status >= 400) errorsMap.set(row.day, (errorsMap.get(row.day) || 0) + 1);
  }

  const dailyAll = fillDaily(
    new Map([...dailyMap].map(([day, v]) => [day, { views: v.views, visitors: v.visitors.size, bots: v.bots }])),
    start,
    fetchDays
  );
  const daily = dailyAll.slice(-span);

  const periodMap = new Map(
    [...appMap].map(([id, v]) => [id, { views: v.views, visitors: v.visitors.size }])
  );
  let totalAppViews = 0;
  const appUsage = (apps || [])
    .filter((a) => !a.trashed)
    .map((a) => {
      const p = periodMap.get(a.id) || { views: 0, visitors: 0 };
      totalAppViews += p.views;
      const lastTs = appLast.get(a.id);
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

  const shareList = (map) => {
    const sum = [...map.values()].reduce((a, b) => a + b, 0);
    return [...map]
      .map(([key, views]) => ({
        key,
        views,
        visitors: 0,
        share: sum > 0 ? Math.round((views / sum) * 1000) / 10 : 0,
      }))
      .sort((a, b) => b.views - a.views);
  };

  const humanViews = daily.reduce((a, d) => a + d.views, 0);
  const bots = daily.reduce((a, d) => a + d.bots, 0);
  const last7 = sumWindow(dailyAll, 7).views;
  const prev7 = dailyAll.slice(-14, -7).reduce((a, d) => a + d.views, 0);
  const trend = prev7 > 0 ? Math.round(((last7 - prev7) / prev7) * 100) : last7 > 0 ? 100 : 0;

  const heatmap = [];
  for (let i = 0; i < 7; i += 1) {
    const day = kstDay(Date.now() - (6 - i) * 86400000);
    for (let hour = 0; hour < 24; hour += 1) {
      heatmap.push({ day, hour, count: heatMap.get(`${day}|${hour}`) || 0 });
    }
  }
  const hourly = Array.from({ length: 24 }, (_, hour) => ({
    hour,
    count: heatmap.filter((c) => c.hour === hour).reduce((a, c) => a + c.count, 0),
  }));

  const daysSorted = rows.map((r) => r.day).sort();
  const errorsDaily = daily.map((d) => ({ day: d.day, count: errorsMap.get(d.day) || 0 }));
  return {
    available: true,
    days: span,
    timezone: 'Asia/Seoul',
    generatedAt: new Date().toISOString(),
    totals: {
      today: sumWindow(dailyAll, 1),
      week: sumWindow(dailyAll, 7),
      month: sumWindow(dailyAll, 30),
    },
    daily,
    apps: appUsage,
    appUsage,
    devices: shareList(deviceMap),
    os: shareList(osMap),
    browsers: shareList(browserMap),
    countries: [...countryMap].map(([code, count]) => ({ code, count })).sort((a, b) => b.count - a.count).slice(0, 10),
    topPaths: [...pathMap]
      .map(([p, v]) => ({ path: p, count: v.count, visitors: v.visitors.size }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 10),
    heatmap,
    status: [...statusMap].map(([status, count]) => ({ status, count })).sort((a, b) => b.count - a.count),
    referrers: [...refMap].map(([host, count]) => ({ host, count })).sort((a, b) => b.count - a.count).slice(0, 10),
    hourly,
    errorsDaily,
    checks: {
      rows: rows.length,
      firstDay: daysSorted[0] || null,
      lastDay: daysSorted[daysSorted.length - 1] || null,
      botShare: humanViews + bots > 0 ? Math.round((bots / (humanViews + bots)) * 100) : 0,
      trend,
      appRuns: totalAppViews,
      appShare: humanViews > 0 ? Math.round((totalAppViews / humanViews) * 1000) / 10 : 0,
      unusedApps: appUsage
        .filter((a) => !a.hidden && a.views === 0)
        .map((a) => ({ id: a.id, name: a.name, icon: a.icon, lastSeen: a.lastSeen })),
      notFound: errorsDaily.filter((d) => d.count > 0).slice(-12).reverse(),
      settings: settingsChecks(site),
      local: true,
    },
  };
}

/** 관리자 "DB관리"용 원본 값 — 용량은 로컬 데이터 파일 두 개의 크기입니다 */
async function readUsage() {
  const counts = new Map();
  for (const row of await readRows()) counts.set(row.day, (counts.get(row.day) || 0) + 1);
  const sizes = await Promise.all(
    [FILE, path.join(ROOT, 'data', 'board.sqlite')].map((file) => fsp.stat(file).then((s) => s.size, () => 0))
  );
  return {
    bytes: sizes[0] + sizes[1],
    daily: [...counts].map(([day, count]) => ({ day, count })),
    retentionDays: 180,
  };
}

module.exports = { record, readStats, readUsage };
