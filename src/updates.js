'use strict';

/**
 * 관리자 "업데이트" 메뉴에 보여 줄 변경 내역.
 *
 * - 사이트 변경: git 커밋 제목·본문을 분류합니다. 로컬 서버는 바로 읽고,
 *   배포 서버는 git 이 없으므로 빌드 때 만든 .generated/updates.json 을 씁니다.
 * - 웹앱 변경: 앱 데이터의 등록일·수정일에서 만듭니다.
 *
 * 분류는 제목의 낱말로 정합니다(위에서부터 먼저 맞는 것). 커밋 본문에
 * "분류: 광고·통계" 처럼 적으면 그 분류를 씁니다.
 */

const APPS = '웹앱';
const OTHER = '기타';
const RULES = [
  ['문의게시판', /문의게시판/],
  ['배너·후원', /배너|후원/],
  ['보안·오류 수정', /API 키|저장 실패|캐시 문제|https|보안/i],
  ['검색 노출', /SEO|RSS|서치어드바이저|사이트맵|사이트 제목/i],
  ['디자인', /홈 화면|히어로|로고 교체|디자인|폰트/],
  ['광고·통계', /광고|애드센스|AdSense|GA4|통계/i],
  [APPS, /앱 노출|앱 목록|분야|카테고리/],
  ['관리자', /관리자/],
];
const CATEGORIES = [...RULES.map(([name]) => name), OTHER];

function classify(title, body = '') {
  const manual = body.match(/^분류:\s*(.+)$/m);
  if (manual && CATEGORIES.includes(manual[1].trim())) return manual[1].trim();
  const rule = RULES.find(([, pattern]) => pattern.test(title));
  return rule ? rule[0] : OTHER;
}

/** 본문에서 서명·분류 표시와 "확인:" 이후의 점검 기록을 뺍니다 */
function cleanBody(body) {
  return body
    .split(/^확인\s*[:：]/m)[0]
    .split('\n')
    .filter((line) => !/^(분류|[a-z-]+-by):/i.test(line))
    .join('\n')
    .trim()
    .slice(0, 3000);
}

/** git log 출력(칸 \x1f, 항목 \x1e 구분) → 변경 내역 */
const GIT_ARGS = ['log', '--no-merges', '-n', '500', '--format=%h%x1f%aI%x1f%s%x1f%b%x1e'];
function parseLog(text) {
  return text.split('\x1e').map((part) => part.trim()).filter(Boolean).map((part) => {
    const [id, date, title, body = ''] = part.split('\x1f');
    return { id, date, category: classify(title, body), title, detail: cleanBody(body) };
  });
}

const dayOf = (iso) => new Date(Date.parse(iso) + 9 * 60 * 60 * 1000).toISOString().slice(0, 10);

function appUpdates(apps) {
  const out = [];
  for (const app of apps) {
    if (app.trashed) continue;
    const created = Date.parse(app.createdAt) ? app.createdAt : null;
    const updated = Date.parse(app.updatedAt) ? app.updatedAt : null;
    if (created) out.push({ id: `${app.id}:new`, date: created, category: APPS, title: `${app.name} 등록`, detail: '' });
    if (updated && (!created || dayOf(updated) !== dayOf(created))) {
      out.push({ id: `${app.id}:edit`, date: updated, category: APPS, title: `${app.name} 수정`, detail: '' });
    }
  }
  return out;
}

/** 분류별로 묶고 각각 최신순으로 정렬합니다 (빈 분류는 뺍니다) */
function buildUpdates(siteUpdates, apps) {
  const all = [...siteUpdates, ...appUpdates(apps)].sort((a, b) => Date.parse(b.date) - Date.parse(a.date));
  return {
    total: all.length,
    latest: all.length ? all[0].date : null,
    groups: CATEGORIES
      .map((name) => ({ name, items: all.filter((item) => item.category === name) }))
      .filter((group) => group.items.length),
  };
}

module.exports = { GIT_ARGS, CATEGORIES, classify, parseLog, buildUpdates };
