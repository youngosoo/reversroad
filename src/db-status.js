'use strict';

/**
 * 관리자 "DB관리" 메뉴에 보여 줄 현황을 만듭니다.
 * 배포 서버(D1·KV)와 로컬 서버(data 폴더)가 읽은 값을 같은 모양으로 정리합니다.
 */

const DAY = 86400000;
const KST = 9 * 60 * 60 * 1000;
const CHART_DAYS = 30;
const D1_FREE_BYTES = 500 * 1000 * 1000; // D1 무료 플랜의 DB 하나당 최대 용량

const kstDay = (ts) => new Date(ts + KST).toISOString().slice(0, 10);

/** KV 키 앞부분별 이름 (worker/store.js 의 키 구조와 맞춥니다) */
const KV_KINDS = [
  ['file', '웹앱 파일'],
  ['data', '앱 목록·설정'],
  ['asset', '로고·배너 이미지'],
  ['gone', '삭제한 앱 표시'],
  ['page', '예전 방식으로 저장된 페이지'],
  ['rl', '로그인 시도 기록 (자동 삭제)'],
  ['stats', '방문 통계 집계'],
  ['meta', '시스템 정보'],
];

/** 지금 코드가 읽지 않는 키: 예전 페이지, 앱 목록에 없는 앱의 파일 */
function isUnusedKey(key, appIds) {
  if (key.startsWith('page:')) return true;
  return key.startsWith('file:') && !appIds.has(key.slice('file:'.length).split('/')[0]);
}

function summarizeKv(keys, appIds) {
  const counts = new Map();
  for (const key of keys) {
    const prefix = key.split(':')[0];
    const kind = KV_KINDS.some(([k]) => k === prefix) ? prefix : 'etc';
    counts.set(kind, (counts.get(kind) || 0) + 1);
  }
  return {
    total: keys.length,
    unused: keys.filter((key) => isUnusedKey(key, appIds)).length,
    kinds: [...KV_KINDS, ['etc', '기타']]
      .filter(([k]) => counts.has(k))
      .map(([k, label]) => ({ label, count: counts.get(k) }))
      .sort((a, b) => b.count - a.count),
  };
}

/**
 * @param {object} raw
 * @param {number} raw.bytes        DB 용량
 * @param {{day:string,count:number}[]} raw.daily  날짜별 방문 기록 행 수 (전체 기간)
 * @param {number} raw.inquiries    문의 글 수
 * @param {number} raw.attempts     게시판 시도 기록 수
 * @param {string[]|null} raw.kvKeys  KV 키 목록 (KV 가 없으면 null)
 * @param {string[]} raw.appIds     앱 목록의 id (휴지통 포함)
 * @param {number} raw.retentionDays
 */
function buildDbStatus({ bytes, daily, inquiries, attempts, kvKeys, appIds, retentionDays, now = Date.now() }) {
  const byDay = new Map(daily.map((d) => [d.day, Number(d.count) || 0]));
  const days = [...byDay.keys()].sort();
  const views = [...byDay.values()].reduce((a, n) => a + n, 0);
  const rows = views + inquiries + attempts;
  const today = kstDay(now);

  // 하루 평균은 아직 끝나지 않은 오늘을 빼고, 기록이 시작된 뒤의 최근 7일로 셉니다
  const recent = [];
  for (let i = 1; i <= 7; i += 1) {
    const day = kstDay(now - i * DAY);
    if (days.length && day >= days[0]) recent.push(byDay.get(day) || 0);
  }
  const perDay = recent.length ? recent.reduce((a, n) => a + n, 0) / recent.length : 0;

  return {
    generatedAt: new Date(now).toISOString(),
    bytes,
    limitBytes: D1_FREE_BYTES,
    projectedBytes: rows && perDay ? Math.round((bytes / rows) * perDay * retentionDays) : null,
    rows,
    today: byDay.get(today) || 0,
    perDay: Math.round(perDay),
    retentionDays,
    firstDay: days[0] || null,
    lastDay: days[days.length - 1] || null,
    tables: [
      { name: 'views', label: '방문 통계', rows: views },
      { name: 'inquiries', label: '문의 글', rows: inquiries },
      { name: 'board_attempts', label: '게시판 도배 방지 기록', rows: attempts },
    ],
    daily: Array.from({ length: CHART_DAYS }, (_, i) => {
      const day = kstDay(now - (CHART_DAYS - 1 - i) * DAY);
      return { day, count: byDay.get(day) || 0 };
    }),
    kv: kvKeys ? summarizeKv(kvKeys, new Set(appIds)) : null,
  };
}

module.exports = { buildDbStatus };
