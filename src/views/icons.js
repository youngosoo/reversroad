'use strict';

/**
 * 홈 화면용 선 아이콘(24×24, currentColor).
 *
 * 앱마다 관리자가 넣은 이모지는 운영체제마다 모양이 달라 한 화면에 모으면 어수선합니다.
 * 홈에서는 앱 이름 → 분야 순서로 어울리는 선 아이콘을 골라 씁니다.
 */

const PATHS = {
  search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/>',
  arrow: '<path d="M7 17 17 7"/><path d="M8 7h9v9"/>',
  mic: '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0"/><path d="M12 18v3"/>',
  video: '<rect x="3" y="6" width="12" height="12" rx="2"/><path d="m15 11 6-3.5v9L15 13"/>',
  image: '<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="10" r="1.75"/><path d="m4 18 5-4 3 2 4-4 5 4.5"/>',
  bag: '<path d="M5 8h14l1 12H4z"/><path d="M9 10V7a3 3 0 0 1 6 0v3"/>',
  receipt: '<path d="M6 3h12v18l-3-2-3 2-3-2-3 2z"/><path d="M9.5 8h5M9.5 12h5"/>',
  timer: '<circle cx="12" cy="13" r="8"/><path d="M12 9v4l2.5 1.5M9.5 2.5h5"/>',
  flask: '<path d="M10 3v6l-5 9a2 2 0 0 0 1.8 3h10.4a2 2 0 0 0 1.8-3l-5-9V3"/><path d="M8.5 3h7M7.5 15h9"/>',
  music: '<circle cx="7" cy="18" r="2.5"/><circle cx="17" cy="16" r="2.5"/><path d="M9.5 18V6l10-2v12"/>',
  qr: '<rect x="4" y="4" width="6" height="6" rx="1"/><rect x="14" y="4" width="6" height="6" rx="1"/><rect x="4" y="14" width="6" height="6" rx="1"/><path d="M14 14h2.5v2.5M20 14v2M14 20h2M19 20h1"/>',
  map: '<path d="M12 21s7-6.2 7-11.5a7 7 0 0 0-14 0C5 14.8 12 21 12 21z"/><circle cx="12" cy="9.5" r="2.5"/>',
  chart: '<path d="M4 4v16h16"/><path d="m8 14 3.5-4 3 2.5L20 7"/>',
  calc: '<rect x="5" y="3" width="14" height="18" rx="2"/><path d="M8.5 7h7M8.5 12h.01M12 12h.01M15.5 12h.01M8.5 16.5h.01M12 16.5h.01M15.5 16.5h.01"/>',
  check: '<rect x="4" y="4" width="16" height="16" rx="2"/><path d="m8 12 3 3 5-6"/>',
  doc: '<path d="M6 3h8l4 4v14H6z"/><path d="M14 3v4h4M9 12h6M9 16h6"/>',
  pen: '<path d="m4 20 1-4L16 5l3 3L8 19z"/><path d="m14 7 3 3"/>',
  swap: '<path d="M4 8h14l-3.5-3.5M20 16H6l3.5 3.5"/>',
  briefcase: '<rect x="3" y="7" width="18" height="13" rx="2"/><path d="M9 7V4h6v3M3 13h18"/>',
  book: '<path d="M12 6c-2-1.5-5-2-8-2v14c3 0 6 .5 8 2 2-1.5 5-2 8-2V4c-3 0-6 .5-8 2z"/><path d="M12 6v14"/>',
  home: '<path d="m4 11 8-7 8 7v9H4z"/><path d="M10 20v-6h4v6"/>',
  box: '<path d="m12 3 8 4.5v9L12 21l-8-4.5v-9z"/><path d="m4 7.5 8 4.5 8-4.5M12 12v9"/>',
};

const BY_NAME = [
  [/qr|바코드/i, 'qr'],
  [/텔레프롬프터|녹음|음성/, 'mic'],
  [/wav|mp3|음악|오디오/i, 'music'],
  [/지도|map|상권/i, 'map'],
  [/영수증/, 'receipt'],
  [/타이머|timer/i, 'timer'],
  [/체크리스트|언팩/, 'check'],
  [/복리|시뮬레이션|손익|투자/, 'chart'],
  [/계산/, 'calc'],
  [/원소|실험/, 'flask'],
  [/여행.*(플래너|일정|스케줄)/, 'map'],
  [/쇼핑|쿠팡|상품/, 'bag'],
  [/사진|이미지|그리드/, 'image'],
  [/영상|쇼츠|유튜브|숏폼|릴스/, 'video'],
  [/서류|문서|스캐너|마크다운/, 'doc'],
];

const BY_CATEGORY = {
  content: 'pen', business: 'briefcase', finance: 'calc', document: 'doc',
  text: 'pen', study: 'book', life: 'home', data: 'swap',
};

function icon(name) {
  return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${PATHS[name] || PATHS.box}</svg>`;
}

function appIcon(app) {
  const hit = BY_NAME.find(([re]) => re.test(String(app.name || '')));
  return icon(hit ? hit[1] : BY_CATEGORY[app.category]);
}

module.exports = { icon, appIcon };
