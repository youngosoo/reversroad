'use strict';

const { logoUrl, assetUrl } = require('../assets');
const { layout, esc, attr, safeJson, formatDate, appCard, adSlot, breadcrumbs, prose } = require('./layout');
const { CATEGORIES: BOARD_CATEGORIES, LIMITS: BOARD_LIMITS } = require('../board');
const { icon, appIcon } = require('./icons');
const { GUIDES, findGuide } = require('../content/guides');
const { CATEGORIES, getCategory, listCategories } = require('../categories');
const { renderMarkdown } = require('../markdown');
const { privacyPolicy, termsOfService, disclaimer } = require('../content/legal');

const FAQ = [
  {
    q: '앱을 쓰는 데 비용이 드나요?',
    a: '앱마다 무료·유료가 표시됩니다. 무료 앱은 비용 없이 쓸 수 있고, 유료 앱은 앱 안내에 적힌 조건을 따릅니다. 회원가입은 없습니다. 사이트 운영 비용은 페이지에 게재되는 광고로 충당합니다.',
  },
  {
    q: '설치해야 하나요?',
    a: '설치하지 않습니다. 목록에서 앱을 누르면 브라우저에서 바로 실행됩니다. 주소를 북마크해 두면 다음부터는 바로 열 수 있습니다.',
  },
  {
    q: '인터넷이 없어도 쓸 수 있나요?',
    a: '앱 자체는 인터넷 없이 동작합니다. 다만 이 사이트에 접속해 처음 여는 순간에는 연결이 필요하고, 완전히 오프라인에서 쓰려면 상세 페이지의 안내에 따라 앱 폴더를 내려받아 두면 됩니다.',
  },
  {
    q: '입력한 내용은 어디에 저장되나요?',
    a: '이용자의 브라우저 안에만 저장되며 서버로 전송되지 않습니다. 운영자도 내용을 볼 수 없습니다. 대신 브라우저 데이터를 지우면 함께 사라지므로 중요한 기록은 내보내기 기능으로 백업해 주세요.',
  },
  {
    q: '앱 화면이 깨지거나 열리지 않아요.',
    a: '브라우저를 최신 버전으로 업데이트한 뒤 새로고침해 보세요. 시크릿 모드에서는 저장 기능이 동작하지 않으니 일반 창에서 열어야 합니다. 그래도 문제가 있으면 어떤 앱에서 어떤 상황이었는지 문의 페이지의 이메일로 알려 주세요.',
  },
  {
    q: '원하는 앱을 만들어 달라고 요청할 수 있나요?',
    a: '제안은 환영합니다. 다만 이 사이트에는 운영자가 직접 만들고 점검한 앱만 등록하기 때문에 모든 요청이 반영되지는 않습니다.',
  },
  {
    q: '앱 주소가 바뀌었어요.',
    a: '앱을 다듬는 과정에서 주소(경로)가 바뀔 수 있습니다. 기존 북마크가 열리지 않으면 앱 목록에서 같은 앱을 찾아 주소를 다시 저장해 주세요.',
  },
  {
    q: '광고가 보이지 않습니다.',
    a: '광고 차단 프로그램을 쓰거나, 지역·브라우저 설정에 따라 광고가 표시되지 않을 수 있습니다. 광고가 보이지 않아도 앱 이용에는 아무런 제한이 없습니다.',
  },
];

/** 카테고리별 앱 개수 (앱이 있는 카테고리만) */
function categoryCounts(apps) {
  const counts = new Map();
  for (const app of apps) {
    const slug = app.category && getCategory(app.category) ? app.category : 'etc';
    counts.set(slug, (counts.get(slug) || 0) + 1);
  }
  return [...CATEGORIES]
    .map((c) => ({ ...c, count: counts.get(c.slug) || 0 }))
    .filter((c) => c.count > 0);
}

/** 홈·목록 상단의 카테고리 이동 칩 */
function categoryChips(apps, { active = '' } = {}) {
  const items = categoryCounts(apps);
  if (!items.length) return '';
  return `
    <nav class="chips" aria-label="분야별 보기">
      <a class="chip${active ? '' : ' active'}" href="/apps">전체 <span>${apps.length}</span></a>
      ${items.map((c) => `<a class="chip${active === c.slug ? ' active' : ''}" href="/category/${attr(c.slug)}"><span aria-hidden="true">${esc(c.icon)}</span> ${esc(c.label)} <span>${c.count}</span></a>`).join('')}
    </nav>`;
}

function websiteJsonLd(site) {
  return {
    '@context': 'https://schema.org',
    '@type': 'WebSite',
    name: site.name,
    description: site.description,
    inLanguage: site.locale || 'ko',
    ...(site.domain ? { url: site.domain } : {}),
    publisher: {
      '@type': 'Organization',
      name: site.name,
      ...(site.email ? { email: site.email } : {}),
      ...(site.domain ? { url: site.domain } : {}),
      logo: {
        '@type': 'ImageObject',
        url: `${site.domain || ''}${logoUrl(site)}`,
        width: (site.logoMeta && site.logoMeta.width) || 512,
        height: (site.logoMeta && site.logoMeta.height) || 512,
      },
    },
  };
}

function faqJsonLd() {
  return {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    mainEntity: FAQ.map((item) => ({
      '@type': 'Question',
      name: item.q,
      acceptedAnswer: { '@type': 'Answer', text: item.a },
    })),
  };
}

/** 홈/목록에서 쓰는 검색·정렬 스크립트(서버가 그린 카드를 그대로 걸러냅니다). */
const FILTER_SCRIPT = `<script>
(function () {
  var grid = document.getElementById('appGrid');
  if (!grid) return;
  var cards = [].slice.call(grid.querySelectorAll('[data-app]'));
  var inputs = [].slice.call(document.querySelectorAll('[data-q]'));
  var filters = [].slice.call(document.querySelectorAll('[data-filter]'));
  var term = '';
  var cat = '';
  var sort = document.getElementById('sort');
  var empty = document.getElementById('gridEmpty');
  var counter = document.getElementById('gridCount');

  function text(card) { return card.getAttribute('data-search') || ''; }

  function apply() {
    var words = term.trim().toLowerCase().split(/\\s+/).filter(Boolean);
    var shown = 0;
    cards.forEach(function (card) {
      var hay = text(card);
      var hit = (!cat || card.getAttribute('data-cat') === cat)
        && words.every(function (w) { return hay.indexOf(w) !== -1; });
      card.hidden = !hit;
      if (hit) shown++;
    });
    if (empty) empty.hidden = shown !== 0;
    if (counter) counter.textContent = shown;
  }

  function sortCards() {
    if (!sort) return;
    var mode = sort.value;
    var key = { name: 'data-name', created: 'data-created', updated: 'data-updated' }[mode] || 'data-name';
    var desc = mode !== 'name';
    var sorted = cards.slice().sort(function (a, b) {
      var paidOrder = (a.classList.contains('is-paid') ? 1 : 0) - (b.classList.contains('is-paid') ? 1 : 0);
      if (paidOrder) return paidOrder;
      var av = a.getAttribute(key) || '';
      var bv = b.getAttribute(key) || '';
      if (mode === 'name') return av.localeCompare(bv, 'ko');
      return desc ? bv.localeCompare(av) : av.localeCompare(bv);
    });
    sorted.forEach(function (card) { grid.appendChild(card); });
  }

  function setTerm(value, from) {
    term = value || '';
    inputs.forEach(function (el) { if (el !== from) el.value = term; });
    apply();
  }
  function setCat(value) {
    cat = value || '';
    filters.forEach(function (b) { b.setAttribute('aria-pressed', b.getAttribute('data-filter') === cat ? 'true' : 'false'); });
    apply();
  }
  inputs.forEach(function (el) { el.addEventListener('input', function () { setTerm(el.value, el); }); });
  filters.forEach(function (b) { b.addEventListener('click', function () { setCat(b.getAttribute('data-filter')); }); });
  [].forEach.call(document.querySelectorAll('[data-reset]'), function (b) {
    b.addEventListener('click', function () { setTerm(''); setCat(''); if (inputs.length) inputs[inputs.length - 1].focus(); });
  });
  // 첫 화면 검색창: 결과가 있는 목록으로 내려갑니다 (한글 조합 중 Enter 는 submit 이 일어나지 않음)
  var form = document.querySelector('[data-search-form]');
  var target = document.getElementById('apps');
  if (form && target) form.addEventListener('submit', function (e) {
    e.preventDefault();
    setCat('');
    target.scrollIntoView();
    var next = document.getElementById('q');
    if (next) next.focus({ preventScroll: true });
  });
  try {
    var initial = new URLSearchParams(location.search).get('q');
    if (initial) setTerm(initial);
  } catch (e) { /* 구형 브라우저 */ }
  if (sort) sort.addEventListener('change', function () { sortCards(); apply(); });
  sortCards();
  apply();
})();
</script>`;

/** 원 단위 금액 표기: 1234567 → 1,234,567 */
function won(amount) {
  return String(Math.round(Number(amount) || 0)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

/** 2026-10 → 2026년 10월 / 2026-10-13 → 2026.10.13 */
const monthLabel = (ym) => `${ym.slice(0, 4)}년 ${Number(ym.slice(5, 7))}월`;
const dayLabel = (date) => (date ? date.replace(/-/g, '.') : '');
/** 한국 시간 기준 이번 달 (YYYY-MM) */
const kstMonth = () => new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 7);

/**
 * 후원 내역 — 누적 합계금액(크게) · 월별 누적금액 · 후원자 명단.
 * 관리자에서 성명(닉네임)·후원금·날짜를 입력하면 자동으로 계산됩니다.
 */
function supportLedger(support) {
  if (support.donorsEnabled === false) return '';
  const donors = Array.isArray(support.donors) ? support.donors : [];
  const total = donors.reduce((sum, d) => sum + (Number(d.amount) || 0), 0);

  const byMonth = new Map();
  for (const d of donors) {
    if (!d.date) continue;
    const ym = d.date.slice(0, 7);
    byMonth.set(ym, (byMonth.get(ym) || 0) + (Number(d.amount) || 0));
  }
  const months = [...byMonth.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  const thisMonth = kstMonth();
  const maxMonth = Math.max(1, ...months.map(([, amount]) => amount));
  let running = 0;
  const monthRows = months.map(([ym, amount]) => {
    running += amount;
    const width = Math.max(4, Math.round((amount / maxMonth) * 100));
    const isCurrent = ym === thisMonth;
    return `
              <li${isCurrent ? ' class="current"' : ''}>
                <span class="lm-month">${esc(monthLabel(ym))}${isCurrent ? '<span class="lm-now">이번 달</span>' : ''}</span>
                <span class="lm-bar" aria-hidden="true"><i style="width:${width}%"></i></span>
                <span class="lm-amount">${won(amount)}원</span>
                <span class="lm-cum">누적 ${won(running)}원</span>
              </li>`;
  }).join('');

  const rows = [...donors]
    .sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')))
    .map((d) => `
              <tr>
                <td>
                  <span class="donor-name">
                    <span class="donor-avatar" aria-hidden="true">${esc((d.name || '익').slice(0, 1))}</span>
                    ${esc(d.name || '익명')}
                  </span>
                </td>
                <td class="num">${won(d.amount)}원</td>
                <td class="muted mono-date">${esc(dayLabel(d.date) || '—')}</td>
              </tr>`).join('');

  return `
        <div class="support-ledger">
          <div class="ledger-total-card">
            <p class="viz-kicker">누적 후원 합계</p>
            <p class="ledger-total"><strong>${won(total)}</strong><span>원</span></p>
            <ul class="ledger-chips">
              <li>후원자 <b>${donors.length}</b>명</li>
              ${months.length ? `<li>기간 <b>${months.length}</b>개월</li>` : ''}
              ${byMonth.get(thisMonth) ? `<li>이번 달 <b>${won(byMonth.get(thisMonth))}</b>원</li>` : ''}
            </ul>
          </div>
          <div class="ledger-panels">
            ${months.length ? `
            <section class="ledger-panel">
              <p class="viz-kicker">월별 누적금액</p>
              <ul class="ledger-months">${monthRows}
              </ul>
            </section>` : ''}
            <section class="ledger-panel">
              <p class="viz-kicker">후원자 명단 <span class="muted">${donors.length}명</span></p>
              ${donors.length
                ? `<div class="ledger-list">
                <table class="ledger-table">
                  <caption class="sr-only">후원자 명단</caption>
                  <thead><tr><th scope="col">성명(닉네임)</th><th scope="col">후원금</th><th scope="col">날짜</th></tr></thead>
                  <tbody>${rows}
                  </tbody>
                </table>
              </div>`
                : `<p class="ledger-empty">아직 후원 내역이 없습니다.<br /><span class="muted">첫 후원이 들어오면 합계·월별 누적과 함께 이곳에 빠짐없이 기록합니다.</span></p>`}
            </section>
          </div>
        </div>`;
}

/** 후원 안내 — 관리자에서 켜고 내용을 고칩니다 (메인 페이지) */
function supportSection(site) {
  const support = site.support || {};
  if (!support.enabled) return '';
  const accounts = (support.accounts || []).filter((a) => a && (a.bank || a.account));
  const message = String(support.message || '').split(/\n+/).map((line) => line.trim()).filter(Boolean);
  if (!accounts.length && !message.length) return '';
  return `
    <section class="section support" id="support">
      <div class="support-band">
        <div class="support-main">
        <div class="support-copy">
          <p class="eyebrow">💛 함께 만들어 주세요</p>
          <h2>${esc(support.title || '후원 안내')}</h2>
          ${message.map((line) => `<p>${esc(line)}</p>`).join('')}
          ${support.note ? `<p class="muted small">${esc(support.note)}</p>` : ''}
        </div>
        <ul class="support-accounts">
          ${accounts.map((a) => `
            <li>
              ${a.bank ? `<p class="sa-bank">${esc(a.bank)}</p>` : ''}
              ${a.account ? `<p class="sa-account">${esc(a.account)}</p>` : ''}
              ${a.holder ? `<p class="sa-holder">예금주 ${esc(a.holder)}</p>` : ''}
              ${a.account ? `<button class="btn small" type="button" data-copy="${attr(a.account)}">계좌번호 복사</button>` : ''}
            </li>`).join('')}
        </ul>
        </div>
      </div>
    </section>`;
}

/** 후원 계좌 복사 버튼 (이 섹션이 있을 때만 넣습니다) */
const SUPPORT_SCRIPT = `<script>
(function () {
  function fallback(text, done) {
    var ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'absolute';
    ta.style.left = '-9999px';
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand('copy'); done(); } catch (e) { /* 무시 */ }
    document.body.removeChild(ta);
  }
  document.querySelectorAll('[data-copy]').forEach(function (btn) {
    btn.addEventListener('click', function () {
      var text = btn.getAttribute('data-copy') || '';
      var label = btn.textContent;
      var done = function () {
        btn.textContent = '복사했어요 ✓';
        btn.disabled = true;
        setTimeout(function () { btn.textContent = label; btn.disabled = false; }, 1800);
      };
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).then(done, function () { fallback(text, done); });
      } else {
        fallback(text, done);
      }
    });
  });
})();
</script>`;

/** 홈의 앱 한 칸. 이름을 누르면 사용법, 버튼을 누르면 바로 실행됩니다. */
function appTile(app) {
  const category = getCategory(app.category);
  const { paid, href, label, rel } = launchInfo(app);
  const haystack = [app.name, app.desc, app.id, category && category.label, ...(app.tags || [])].filter(Boolean).join(' ').toLowerCase();
  return `
    <li class="tile${paid ? ' is-paid' : ''}" data-app data-cat="${attr(category ? category.slug : 'etc')}" data-search="${attr(haystack)}" data-name="${attr(String(app.name || '').toLowerCase())}" data-created="${attr(app.createdAt || '')}" data-updated="${attr(app.updatedAt || '')}">
      <span class="tile-icon">${appIcon(app)}</span>
      <h3><a href="/app/${attr(app.id)}">${esc(app.name)}</a></h3>
      <p class="tile-desc">${esc(app.desc || '설명이 아직 등록되지 않았습니다.')}</p>
      <div class="tile-foot">
        <span class="tile-meta">${category ? `<a href="/category/${attr(category.slug)}">${esc(category.label)}</a>` : ''}<span>${paid ? '유료' : '무료'}</span></span>
        <span class="tile-actions"><a class="tile-help" href="/app/${attr(app.id)}" aria-label="${attr(`${app.name} 사용법`)}">사용법</a>
        <a class="tile-open" href="${attr(href)}" target="_blank" rel="${rel}" aria-label="${attr(`${app.name} ${label} (새 창)`)}">${label}${icon('arrow')}</a></span>
      </div>
    </li>`;
}

function launchInfo(app) {
  const paid = app.pricing === 'paid';
  const paidUrl = paid && app.paidUrl ? String(app.paidUrl).trim() : '';
  return {
    paid,
    href: paidUrl || `/${app.path || `apps/${app.id}/`}`,
    label: paidUrl ? '이용하기' : '열기',
    rel: `noopener${paidUrl ? ' nofollow' : ''}`,
  };
}

/** 첫 화면 오른쪽 — 최근 손본 앱 네 개를 바로 실행합니다 */
function recentApps(apps, limit = 4) {
  const recent = apps
    .filter((a) => a.updatedAt || a.createdAt)
    .sort((a, b) => String(b.updatedAt || b.createdAt).localeCompare(String(a.updatedAt || a.createdAt)))
    .slice(0, limit);
  if (!recent.length) return '';
  return `
        <aside class="recent" aria-labelledby="recentTitle">
          <h2 id="recentTitle">최근 업데이트</h2>
          <ul>
            ${recent.map((app) => {
              const { href, label, rel } = launchInfo(app);
              const category = getCategory(app.category);
              return `<li><a href="${attr(href)}" target="_blank" rel="${rel}"><span class="tile-icon">${appIcon(app)}</span><span class="recent-name"><b>${esc(app.name)}</b>${category ? `<span>${esc(category.label)}</span>` : ''}</span><span class="sr-only">${label} (새 창)</span>${icon('arrow')}</a></li>`;
            }).join('')}
          </ul>
        </aside>`;
}

function homePage({ site, apps, guides = GUIDES }) {
  const cats = categoryCounts(apps);
  const body = `
  <section class="home-hero">
    <div class="shell home-hero-grid">
      <div>
        <h1>${esc(site.homeHeading || site.name)}</h1>
        <p class="home-lead">${esc(site.description || site.tagline)}</p>
        <form class="home-search" action="/apps" method="get" role="search" data-search-form>
          <label class="sr-only" for="heroQ">앱 검색</label>
          ${icon('search')}
          <input id="heroQ" name="q" data-q type="search" placeholder="예: 영수증, QR, 대본" autocomplete="off" enterkeyhint="search" />
          <button type="submit">찾기</button>
        </form>
        <p class="home-facts"><span>웹앱 ${apps.length}개</span><span>회원가입 없음</span><span>내 브라우저에 저장</span></p>
      </div>
      ${recentApps(apps)}
    </div>
  </section>

  <div class="shell">
    <section class="section" id="apps">
      <div class="home-head">
        <h2>웹앱 <span class="count" id="gridCount" aria-live="polite">${apps.length}</span></h2>
        <div class="home-tools">
          <label class="sr-only" for="q">앱 이름·설명으로 거르기</label>
          <input class="search" id="q" data-q type="search" placeholder="앱 검색" autocomplete="off" />
          <label class="sr-only" for="sort">정렬</label>
          <select id="sort">
            <option value="name">이름순</option>
            <option value="created">최신 등록순</option>
            <option value="updated">최근 수정순</option>
          </select>
        </div>
      </div>
      ${cats.length ? `<div class="home-filters" role="group" aria-label="분야로 거르기">
        <button type="button" data-filter="" aria-pressed="true">전체</button>
        ${cats.map((c) => `<button type="button" data-filter="${attr(c.slug)}" aria-pressed="false">${esc(c.label)} <span>${c.count}</span></button>`).join('')}
      </div>` : ''}
      ${apps.length
        ? `<ul class="tiles" id="appGrid">${apps.map((a) => appTile(a)).join('')}</ul>
           <div class="home-empty" id="gridEmpty" hidden>
             <p>조건에 맞는 앱이 없습니다. 더 짧은 단어로 찾거나 분야를 바꿔 보세요.</p>
             <button class="btn" type="button" data-reset>전체 앱 보기</button>
           </div>`
        : '<p class="empty">아직 등록된 앱이 없습니다. 곧 정리해서 올리겠습니다.</p>'}
      ${adSlot(site, { slot: site.adsense?.slotInline, className: 'ad-inline ad-after-apps' })}
    </section>

    <section class="section home-split">
      <h2>이 사이트는 무엇인가요</h2>
      <div class="home-about">
        <p>설치도, 회원가입도 없이 브라우저에서 바로 쓰는 작은 도구들을 모아 둔 개인 사이트입니다. 파일 하나로 완결되는 웹앱만 올리기 때문에, 앱마다 주소 하나만 있으면 언제든 다시 열 수 있습니다.</p>
        <p>앱에 입력한 내용은 서버가 아니라 <strong>이용자의 브라우저에만</strong> 저장됩니다. 운영자를 포함해 누구도 그 내용을 볼 수 없고, 대신 기기를 바꾸면 자동으로 따라오지 않습니다. 중요한 기록은 각 앱의 내보내기 기능으로 백업하는 습관을 권합니다.</p>
        <h3>이런 앱을 올립니다</h3>
        <ul class="home-criteria">
          <li>하루에 몇 번씩 쓰는 계산·정리 도구</li>
          <li>인터넷이 없어도 동작하는 단일 파일 앱</li>
          <li>입력한 값이 브라우저 밖으로 나가지 않는 앱</li>
          <li>휴대폰 화면에서도 쓸 수 있는 반응형 앱</li>
        </ul>
        <p class="muted">직접 만들고 점검한 앱만 등록합니다. 저작권이 불분명한 자료는 쓰지 않습니다. 운영 방식과 앱을 만드는 기준은 <a href="/about">사이트 소개</a>에, 데이터 처리에 대한 설명은 <a href="/privacy">개인정보처리방침</a>에 정리해 두었습니다.</p>
      </div>
    </section>

    ${adSlot(site, { slot: site.adsense?.slotInline, className: 'ad-inline ad-after-about' })}

    <section class="section">
      <div class="home-head">
        <h2>읽어볼 만한 안내</h2>
        <a class="home-more" href="/guide">가이드 전체 보기</a>
      </div>
      <ul class="home-guides">
        ${guides.map((g) => `
          <li>
            <h3><a href="/guide/${attr(g.slug)}">${esc(g.title)}</a></h3>
            <p>${esc(g.summary)}</p>
            <p class="home-date">${esc(formatDate(g.date))}, ${g.minutes}분 분량</p>
          </li>`).join('')}
      </ul>
    </section>

    <section class="section home-split">
      <h2>자주 묻는 질문</h2>
      <div class="home-faq">
        ${FAQ.map((item) => `<details><summary>${esc(item.q)}</summary><p>${esc(item.a)}</p></details>`).join('')}
      </div>
    </section>
    ${adSlot(site, { slot: site.adsense?.slotInline, className: 'ad-inline ad-after-faq' })}

    ${supportSection(site)}

    <section class="section home-contact">
      <div>
        <h2>앱에서 문제를 발견하셨나요?</h2>
        <p>어떤 앱의 어느 화면에서 무슨 일이 있었는지 알려 주시면 확인 후 반영합니다. 앱 제안도 환영합니다.</p>
      </div>
      <a class="btn primary" href="/board">문의게시판</a>
    </section>
  </div>
  ${FILTER_SCRIPT}
  ${site.support && site.support.enabled ? SUPPORT_SCRIPT : ''}`;

  const homeDescription = String(site.homeDescription || site.description || '')
    .replace(/\{count\}/g, String(apps.length));

  return layout({
    site,
    title: null,
    description: homeDescription,
    path: '/',
    body,
    nav: '',
    bodyClass: 'home',
    ogImage: '/assets/og-home.png',
    jsonLd: [
      websiteJsonLd(site),
      faqJsonLd(),
      {
        '@context': 'https://schema.org',
        '@type': 'ItemList',
        name: `${site.name} 웹앱 목록`,
        numberOfItems: apps.length,
        itemListElement: apps.map((a, i) => ({
          '@type': 'ListItem',
          position: i + 1,
          name: a.name,
          ...(site.domain ? { url: `${site.domain}/app/${a.id}` } : {}),
        })),
      },
    ],
  });
}

function appsPage({ site, apps }) {
  const crumbs = breadcrumbs([
    { label: '홈', href: '/', url: site.domain ? `${site.domain}/` : undefined },
    { label: '앱 목록', href: '/apps' },
  ]);
  const body = `
  <div class="shell">
    ${crumbs.html}
    <header class="page-head">
      <h1>앱 목록</h1>
      <p class="lead">설치 없이 실행되는 단일 파일 웹앱 ${apps.length}개입니다. 분야별로 묶어 두었으니 아래에서 골라 보세요. 이름을 누르면 사용법을 볼 수 있고, “앱 열기”를 누르면 바로 실행됩니다.</p>
    </header>
    ${categoryChips(apps)}
    <div class="toolbar">
      <label class="sr-only" for="q">앱 검색</label>
      <input class="search" id="q" data-q type="search" placeholder="앱 이름·설명·태그로 검색" autocomplete="off" />
      <label class="sr-only" for="sort">정렬</label>
      <select id="sort">
        <option value="name">이름순</option>
        <option value="created">최신 등록순</option>
        <option value="updated">최근 수정순</option>
      </select>
    </div>
    ${apps.length
      ? `<div class="grid" id="appGrid">${apps.map((a) => appCard(a, { site })).join('')}</div>
         <p class="empty" id="gridEmpty" hidden>검색 조건에 맞는 앱이 없습니다.</p>`
      : '<div class="card empty">아직 등록된 앱이 없습니다.</div>'}
    ${adSlot(site, { slot: site.adsense?.slotInline, className: 'ad-inline ad-after-grid' })}
    <section class="section prose">
      <h2>앱을 고르는 기준</h2>
      <p>모든 앱은 운영자가 직접 만들었고, 등록 전에 휴대폰 화면에서의 사용성과 실행 여부를 확인합니다. 외부 서버에서 자료를 불러오지 않는 앱을 우선하기 때문에, 인터넷이 느리거나 끊긴 환경에서도 대부분 그대로 동작합니다. 다만 AI 분석이나 영상 렌더링처럼 외부 서비스가 필요한 앱은 인터넷 연결이 필요하며, 그 사실을 상세 페이지에 적어 두었습니다.</p>
      <p>각 앱의 상세 페이지에는 입력 순서, 데이터가 저장되는 위치, 백업 방법, 그리고 실제로 써 보며 알게 된 사용 팁이 함께 적혀 있습니다. 처음 쓰는 앱이라면 상세 페이지를 먼저 읽어 보시길 권합니다.</p>
      <h2>앱을 고를 때 확인하면 좋은 것</h2>
      <ul>
        <li><strong>데이터가 어디에 저장되는지</strong> — 이 사이트의 앱은 모두 브라우저에만 저장합니다. 기기를 바꾸면 이어지지 않으므로 중요한 기록은 내보내기로 백업하세요.</li>
        <li><strong>인터넷이 필요한지</strong> — 외부 API를 쓰는 앱은 연결이 필요합니다.</li>
        <li><strong>결과를 그대로 믿어도 되는지</strong> — 자동 분석·계산 결과는 참고용입니다. 정산이나 게시 전에는 원본과 대조하세요.</li>
      </ul>
      <h2>앱이 열리지 않을 때</h2>
      <p>브라우저를 최신 버전으로 업데이트한 뒤 새로고침해 보시고, 시크릿 모드에서는 저장 기능이 동작하지 않으니 일반 창에서 열어 주세요. 그래도 문제가 있으면 <a href="/contact">문의 페이지</a>로 알려 주시면 확인 후 반영합니다.</p>
    </section>
    ${adSlot(site, { slot: site.adsense?.slotInline, className: 'ad-inline ad-end' })}
  </div>
  ${FILTER_SCRIPT}`;

  return layout({
    site,
    title: '앱 목록',
    description: `설치 없이 브라우저에서 실행되는 웹앱 ${apps.length}개를 한눈에 봅니다. 각 앱의 사용법과 백업 방법도 함께 안내합니다.`,
    path: '/apps',
    body,
    nav: 'apps',
    jsonLd: [
      {
        '@context': 'https://schema.org',
        '@type': 'ItemList',
        name: `${site.name} 앱 목록`,
        numberOfItems: apps.length,
        itemListElement: apps.map((a, i) => ({
          '@type': 'ListItem',
          position: i + 1,
          name: a.name,
          ...(site.domain ? { url: `${site.domain}/app/${a.id}` } : {}),
        })),
      },
    ],
  });
}

function relatedApps(app, apps, limit = 3) {
  const tags = new Set(app.tags || []);
  return apps
    .filter((a) => a.id !== app.id)
    .map((a) => ({ app: a, score: (a.tags || []).filter((t) => tags.has(t)).length }))
    .sort((a, b) => b.score - a.score || String(b.app.createdAt).localeCompare(String(a.app.createdAt)))
    .slice(0, limit)
    .map((x) => x.app);
}

function appDetailPage({ site, app, apps }) {
  const openHref = `/${app.path || `apps/${app.id}/`}`;
  const paid = app.pricing === 'paid';
  const paidUrl = paid && app.paidUrl ? String(app.paidUrl).trim() : '';
  const actionHref = paidUrl || openHref;
  const actionLabel = paidUrl ? '이용하기' : '앱 열기';
  const crumbs = breadcrumbs([
    { label: '홈', href: '/', url: site.domain ? `${site.domain}/` : undefined },
    { label: '앱 목록', href: '/apps', url: site.domain ? `${site.domain}/apps` : undefined },
    { label: app.name, href: `/app/${app.id}` },
  ]);
  const related = relatedApps(app, apps);
  const howto = String(app.howto || '').trim();
  const tips = Array.isArray(app.tips) ? app.tips.filter(Boolean) : [];
  const manualMd = String(app.manual || '').trim();
  const manualHtml = manualMd ? renderMarkdown(manualMd) : '';
  const relatedGuides = GUIDES.filter((g) => (g.related || []).includes(app.id));
  const meta = [
    ['실행 주소', openHref],
    ['이용', app.pricing === 'paid' ? '유료' : '무료'],
    ['등록일', formatDate(app.createdAt)],
    ['최근 수정', formatDate(app.updatedAt)],
    ['분류', app.category && getCategory(app.category) ? `${getCategory(app.category).icon} ${getCategory(app.category).label}` : '기타 도구'],
    ['특성', (app.tags || []).join(' · ') || '—'],
    ['사용설명서', manualMd ? `있음 (${manualMd.length.toLocaleString()}자)` : '없음'],
    ['실행 환경', '웹 브라우저 (모바일·데스크톱)'],
  ];
  if (paidUrl) meta.push(['이용 링크', paidUrl]);

  const body = `
  <div class="shell">
    ${crumbs.html}
    <article class="app-detail">
      <header class="app-detail-head">
        <span class="icon big" aria-hidden="true">${esc(app.icon || '📦')}</span>
        <div>
          <h1>${esc(app.name)}</h1>
          <div class="tags">
            <span class="price-badge ${app.pricing === 'paid' ? 'paid' : 'free'}">${app.pricing === 'paid' ? '유료' : '무료'}</span>
            ${(app.tags || []).map((t) => `<span class="tag">${esc(t)}</span>`).join('')}
          </div>
        </div>
      </header>
      ${app.hidden ? '<p class="notice info" style="display:block">이 앱은 <b>비노출</b> 상태입니다. 목록·분야·sitemap에 나타나지 않으며, 주소를 아는 사람만 열 수 있습니다.</p>' : ''}
      <p class="lead">${esc(app.desc || '설명이 아직 등록되지 않았습니다.')}</p>
      ${paidUrl ? '<p class="notice info" style="display:block">유료 앱입니다. ‘이용하기’를 누르면 등록된 이용 링크로 이동합니다.</p>' : ''}
      <div class="actions">
        <a class="btn primary" href="${attr(actionHref)}" target="_blank" rel="noopener${paidUrl ? ' nofollow' : ''}">${actionLabel}</a>
        <a class="btn" href="/apps">다른 앱 보기</a>
        <button class="btn" type="button" id="copyLink" data-href="${attr(actionHref)}">주소 복사</button>
      </div>

      <div class="detail-columns">
        <div>
          <section class="section prose">
            <h2>사용 방법</h2>
            ${howto
              ? `<div class="howto">${esc(howto)}</div>`
              : `<p>이 앱은 화면의 안내에 따라 바로 사용할 수 있습니다. 입력한 값은 브라우저에만 저장되며 서버로 전송되지 않습니다.</p>`}
          </section>
          ${manualHtml ? `
          <section class="section prose manual">
            <h2>사용설명서</h2>
            <div class="manual-body">${manualHtml}</div>
            <p class="muted small">설명서 원문(.md) 내려받기: <a href="/apps/${attr(app.id)}/manual.md" download>manual.md</a></p>
          </section>` : ''}
          ${tips.length ? `
          <section class="section prose">
            <h2>이럴 때 유용합니다 — 사용 팁</h2>
            <ul class="tips">
              ${tips.map((t) => `<li>${esc(t)}</li>`).join('')}
            </ul>
          </section>` : ''}
          <section class="section prose">
            <h2>사용 전에 알아두세요</h2>
            <ul>
              <li>입력한 내용은 <strong>이 브라우저에만</strong> 저장됩니다. 다른 기기에서는 이어지지 않습니다.</li>
              <li>브라우저의 사이트 데이터를 삭제하거나 시크릿 모드로 열면 기록이 남지 않습니다.</li>
              <li>중요한 기록은 앱의 내보내기(내려받기) 기능으로 파일로 백업해 두세요.</li>
              <li>계산·분석 결과는 참고용입니다. 중요한 결정에는 공식 자료나 전문가의 확인을 거치세요.</li>
              ${app.online ? '<li>이 앱은 외부 서비스(API·라이브러리)를 사용하므로 인터넷 연결이 필요합니다.</li>' : ''}
            </ul>
            <p class="muted small">자세한 내용은 <a href="/privacy">개인정보처리방침</a>, <a href="/terms">이용약관</a>, <a href="/disclaimer">책임 한계·광고 고지</a>를 확인하세요.</p>
          </section>
          ${relatedGuides.length ? `
          <section class="section prose">
            <h2>함께 읽으면 좋은 안내</h2>
            <ul class="related-list">
              ${relatedGuides.map((g) => `<li><a href="/guide/${attr(g.slug)}">${esc(g.title)}</a> — <span class="muted">${esc(g.summary)}</span></li>`).join('')}
            </ul>
          </section>` : ''}
          ${adSlot(site, { slot: site.adsense?.slotDisplay, name: '디스플레이 반응형 광고', className: 'ad-inline ad-app-mid' })}
          ${adSlot(site, { slot: site.adsense?.slotDisplay, name: '디스플레이 반응형 광고', className: 'ad-inline ad-app-bottom' })}
        </div>
        <aside class="detail-side">
          <div class="card info-card">
            <h2>앱 정보</h2>
            <dl class="kv">
              ${meta.map(([k, v]) => {
                if (k === '실행 주소') return `<dt>${esc(k)}</dt><dd><span class="mono">${esc(v)}</span></dd>`;
                if (k === '분류' && app.category && getCategory(app.category)) {
                  const c = getCategory(app.category);
                  return `<dt>${esc(k)}</dt><dd><a href="/category/${attr(c.slug)}">${esc(c.icon)} ${esc(c.label)}</a></dd>`;
                }
                return `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`;
              }).join('')}
            </dl>
          </div>
          ${related.length ? `
          <div class="card info-card">
            <h2>함께 쓰면 좋은 앱</h2>
            <ul class="related">
              ${related.map((a) => `<li><a href="/app/${attr(a.id)}"><span aria-hidden="true">${esc(a.icon || '📦')}</span> ${esc(a.name)}</a><p class="muted small">${esc(a.desc || '')}</p></li>`).join('')}
            </ul>
          </div>` : ''}
          <div class="card info-card">
            <h2>오프라인에서 쓰기</h2>
            <p class="muted small">앱 주소를 북마크해 두거나, 관리자에게 앱 폴더를 zip으로 요청해 내려받아 두면 인터넷 없이도 실행할 수 있습니다.</p>
            <a class="more" href="/guide/single-file-webapp">자세히 보기 →</a>
          </div>
        </aside>
      </div>
    </article>
  </div>
  <script>
  (function () {
    var btn = document.getElementById('copyLink');
    if (!btn) return;
    btn.addEventListener('click', async function () {
      var url = new URL(btn.getAttribute('data-href'), location.origin).href;
      try { await navigator.clipboard.writeText(url); btn.textContent = '복사되었습니다'; }
      catch (e) { prompt('주소를 복사하세요', url); }
      setTimeout(function () { btn.textContent = '주소 복사'; }, 2000);
    });
  })();
  </script>`;

  return layout({
    site,
    title: app.name,
    description: `${app.name} — ${(app.desc || '단일 파일 웹앱').slice(0, 140)}`,
    path: `/app/${app.id}`,
    body,
    nav: 'apps',
    ogImage: '/assets/og-app.png',
    noIndex: Boolean(app.hidden), // 비노출 앱은 검색엔진에 싣지 않습니다
    jsonLd: [
      crumbs.jsonLd,
      {
        '@context': 'https://schema.org',
        '@type': 'WebApplication',
        name: app.name,
        description: app.desc || '',
        ...(site.domain ? { url: `${site.domain}/app/${app.id}` } : {}),
        applicationCategory: 'UtilityApplication',
        operatingSystem: '웹 브라우저(Chrome, Safari, Edge, Firefox)',
        browserRequirements: 'JavaScript',
        inLanguage: site.locale || 'ko',
        isAccessibleForFree: app.pricing !== 'paid',
        ...(app.tags?.length ? { keywords: app.tags.join(', ') } : {}),
        ...(app.createdAt ? { datePublished: app.createdAt.slice(0, 10) } : {}),
        ...(app.updatedAt ? { dateModified: app.updatedAt.slice(0, 10) } : {}),
      },
    ],
  });
}

function aboutPage({ site, apps, guides = GUIDES }) {
  const crumbs = breadcrumbs([
    { label: '홈', href: '/', url: site.domain ? `${site.domain}/` : undefined },
    { label: '사이트 소개', href: '/about' },
  ]);
  const recent = [...apps].sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt))).slice(0, 5);
  const body = `
  <div class="shell">
    ${crumbs.html}
    <header class="page-head">
      <h1>사이트 소개</h1>
      <p class="lead">${esc(site.name)}는 직접 만든 단일 파일 웹앱을 모아 두고, 필요할 때 바로 꺼내 쓰기 위해 만든 개인 사이트입니다.</p>
    </header>
    <div class="prose narrow">
      <section class="prose-block">
        <h2>왜 이런 사이트를 만들었나요</h2>
        <p>작은 도구들은 설치까지 하기는 번거롭고, 그렇다고 어디에 두지 않으면 다시 찾기 어렵습니다. 브라우저 탭 하나로 열리는 앱이라면 북마크처럼 모아 둘 수 있다는 점에 착안해, 파일 하나로 완결되는 앱만 모아 정리하고 있습니다.</p>
        <p>앱은 모두 운영자가 직접 작성합니다. 외부에서 받은 코드를 그대로 올리지 않고, 저작권이 불분명한 이미지나 자료를 쓰지 않습니다.</p>
      </section>
      <section class="prose-block">
        <h2>제공하는 것</h2>
        <ul>
          <li>설치 없이 실행되는 웹앱 ${apps.length}개 (${apps.slice(0, 4).map((a) => esc(a.name)).join(', ')}${apps.length > 4 ? ' 등' : ''})</li>
          <li>앱마다의 사용 방법과 데이터 저장 위치 안내</li>
          <li>웹앱을 안전하게 쓰고 백업하는 방법을 다룬 안내 글 ${guides.length}편</li>
        </ul>
      </section>
      <section class="prose-block">
        <h2>운영 방식</h2>
        <p>새 앱을 만들면 브라우저에서 직접 열어 휴대폰 화면과 키보드 조작까지 확인한 뒤 등록합니다. 등록된 앱은 독립된 주소(${'/apps/이름/'})로도 열리기 때문에, 이 사이트가 아닌 곳에서도 그대로 사용할 수 있습니다.</p>
        <p>사이트 운영 비용은 페이지에 게재되는 광고로 충당합니다. 광고는 앱의 동작이나 저장된 데이터에 영향을 주지 않습니다.</p>
      </section>
      <section class="prose-block">
        <h2>데이터에 대해</h2>
        <p>이 사이트의 앱은 서버에 데이터를 보내지 않습니다. 입력한 값은 이용자의 브라우저 저장소에만 남고, 운영자는 그것을 볼 수 없습니다. 대신 기기 간 동기화는 되지 않으므로, 오래 보관할 기록은 앱의 내보내기 기능으로 백업해 두시길 권합니다. 자세한 처리는 <a href="/privacy">개인정보처리방침</a>에 적어 두었습니다.</p>
      </section>
      <section class="prose-block">
        <h2>업데이트 원칙</h2>
        <p>새 앱은 만들고 점검한 뒤에 올리고, 기존 앱은 브라우저 동작이 바뀌거나 사용 중 불편이 확인되면 고칩니다. 고칠 때는 상세 페이지의 “최근 수정” 날짜와 사용법이 함께 갱신되므로, 어느 앱이 최신인지 이 페이지에서 바로 확인할 수 있습니다.</p>
        <p>앱을 정리해 목록에서 내리는 경우도 있습니다. 주소가 바뀌면 기존 북마크가 열리지 않을 수 있으니, 자주 쓰는 앱은 <a href="/apps">앱 목록</a>에서 다시 확인해 주세요.</p>
      </section>
      <section class="prose-block">
        <h2>최근 등록한 앱</h2>
        ${recent.length
          ? `<ul class="timeline">${recent.map((a) => `<li><span class="muted small">${esc(formatDate(a.createdAt))}</span> <a href="/app/${attr(a.id)}">${esc(a.name)}</a> — ${esc(a.desc || '')}</li>`).join('')}</ul>`
          : '<p>아직 등록된 앱이 없습니다.</p>'}
      </section>
      ${adSlot(site, { slot: site.adsense?.slotInline, className: 'ad-inline ad-about' })}
      <section class="prose-block">
        <h2>연락처</h2>
        <p>운영자: ${esc(site.owner)}${site.email ? ` · 이메일: <a href="mailto:${attr(site.email)}">${esc(site.email)}</a>` : ''}</p>
        <p>앱 오류 제보, 콘텐츠 정정 요청, 개인정보 관련 문의는 <a href="/contact">문의 페이지</a>를 참고해 주세요.</p>
      </section>
    </div>
  </div>`;

  return layout({
    site,
    title: '사이트 소개',
    description: `${site.name}가 무엇을 제공하는지, 앱을 어떤 기준으로 만들고 등록하는지, 데이터가 어떻게 처리되는지 안내합니다.`,
    path: '/about',
    body,
    nav: 'about',
    jsonLd: [
      crumbs.jsonLd,
      {
        '@context': 'https://schema.org',
        '@type': 'AboutPage',
        name: `${site.name} 소개`,
        description: site.description,
      },
    ],
  });
}

/** 문의게시판. 글 목록·글쓰기·글 보기는 /assets/board.js 가 API 로 채웁니다. */
function boardPage({ site }) {
  const crumbs = breadcrumbs([
    { label: '홈', href: '/', url: site.domain ? `${site.domain}/` : undefined },
    { label: '문의게시판', href: '/board' },
  ]);
  const body = `
  <div class="shell">
    ${crumbs.html}
    <header class="page-head">
      <h1>문의게시판</h1>
      <p class="lead">앱 오류, 정정 요청, 만들었으면 하는 앱을 남겨 주세요. 회원가입 없이 쓰고, 답변도 여기서 확인합니다.</p>
    </header>
    <div class="board" id="board">
      <p class="notice ok" id="boardStatus" role="status"></p>
      <noscript><p class="notice err">문의게시판은 자바스크립트가 켜져 있어야 동작합니다. <a href="/contact">이메일로 문의하기</a></p></noscript>

      <section id="boardList">
        <div class="board-bar">
          <h2 tabindex="-1">문의 <span class="board-num" id="boardCount"></span></h2>
          <a class="btn primary" href="#write">글쓰기</a>
        </div>
        <ul class="board-rows" id="boardRows"><li class="board-empty">불러오는 중…</li></ul>
        <div class="board-pager" id="boardPager" hidden></div>
        <p class="muted small">이메일이 편하시면 <a href="/contact">이메일 문의</a>를 이용해 주세요.</p>
      </section>

      <section id="boardWrite" hidden>
        <form class="card board-form" id="boardForm">
          <h2 tabindex="-1">문의 쓰기</h2>
          <div class="form-grid">
            <div class="field">
              <label for="bf_category">문의 종류</label>
              <select id="bf_category" name="category" required>
                <option value="">골라 주세요</option>
                ${BOARD_CATEGORIES.map((c) => `<option>${esc(c)}</option>`).join('')}
              </select>
            </div>
            <div class="field">
              <label for="bf_name">이름 또는 별명</label>
              <input id="bf_name" name="name" type="text" maxlength="${BOARD_LIMITS.name}" autocomplete="nickname" required />
            </div>
            <div class="field">
              <label for="bf_password">글 비밀번호</label>
              <input id="bf_password" name="password" type="password" minlength="${BOARD_LIMITS.passwordMin}" maxlength="${BOARD_LIMITS.passwordMax}" autocomplete="new-password" aria-describedby="bf_passwordHint" required />
            </div>
            <p class="muted small field full" id="bf_passwordHint">비밀번호는 ${BOARD_LIMITS.passwordMin}자 이상입니다. 비밀글을 열거나 글을 지울 때 필요하며, 잊으면 찾을 수 없습니다.</p>
            <div class="field">
              <label for="bf_phone">전화번호 <span class="muted">(선택)</span></label>
              <input id="bf_phone" name="phone" type="tel" inputmode="tel" maxlength="13" placeholder="010-1234-5678" autocomplete="tel-national" aria-describedby="bf_contactHint" />
            </div>
            <div class="field">
              <label for="bf_email">이메일 <span class="muted">(선택)</span></label>
              <input id="bf_email" name="email" type="email" maxlength="${BOARD_LIMITS.email}" placeholder="name@example.com" autocomplete="email" aria-describedby="bf_contactHint" />
            </div>
            <p class="muted small field full" id="bf_contactHint">전화번호와 이메일은 공개 글에서도 다른 방문자에게 보이지 않고, 운영자만 확인합니다.</p>
            <div class="field full">
              <label for="bf_title">제목</label>
              <input id="bf_title" name="title" type="text" maxlength="${BOARD_LIMITS.title}" required />
            </div>
            <div class="field full">
              <label for="bf_content">내용</label>
              <textarea id="bf_content" name="content" rows="9" maxlength="${BOARD_LIMITS.content}" aria-describedby="bf_contentHint" required></textarea>
              <p class="muted small board-hint" id="bf_contentHint"><span>앱 오류는 앱 이름, 기기와 브라우저, 문제가 생긴 순서를 적어 주세요.</span><span id="boardLength">0/${BOARD_LIMITS.content}자</span></p>
            </div>
          </div>
          <label class="board-check"><input type="checkbox" name="secret" checked aria-describedby="boardSecretHint" /> 비밀글로 남기기</label>
          <p class="muted small board-check-hint" id="boardSecretHint"></p>
          <label class="board-check"><input type="checkbox" name="agree" required /> 개인정보 수집·이용에 동의합니다 (필수)</label>
          <p class="muted small board-check-hint">답변을 위해 이름, 글 비밀번호, 문의 내용과 선택해서 적은 전화번호·이메일을 글이 삭제될 때까지 보관합니다. 동의하지 않으면 게시판에 글을 쓸 수 없습니다. <a href="/privacy" target="_blank" rel="noopener">개인정보처리방침</a></p>
          <div class="board-trap" aria-hidden="true"><label>비워 두세요 <input type="text" name="website" tabindex="-1" autocomplete="off" /></label></div>
          <p class="board-error" role="alert"></p>
          <div class="board-actions"><button class="btn primary" type="submit">등록하기</button><a class="btn" href="#list">취소</a></div>
        </form>
      </section>

      <section id="boardPost" hidden></section>
    </div>
  </div>
  <script src="${attr(assetUrl('board.js'))}" defer></script>`;

  return layout({
    site,
    title: '문의게시판',
    description: '회원가입 없이 앱 오류, 정정 요청, 앱 제안을 남기고 답변을 확인하는 게시판입니다.',
    path: '/board',
    body,
    nav: 'contact',
    noIndex: true, // 이용자가 쓴 글이라 검색 결과에 올리지 않습니다
    noAds: true, // 자동 광고가 글 목록을 첫 화면 밖으로 밀어냅니다
  });
}

function contactPage({ site }) {
  const crumbs = breadcrumbs([
    { label: '홈', href: '/', url: site.domain ? `${site.domain}/` : undefined },
    { label: '문의', href: '/contact' },
  ]);
  const mail = site.email || '';
  const body = `
  <div class="shell">
    ${crumbs.html}
    <header class="page-head">
      <h1>문의하기</h1>
      <p class="lead">앱 오류 제보, 콘텐츠 정정, 광고·제휴, 개인정보 관련 요청을 이메일로 받습니다. 공개된 곳에서 답변을 확인하고 싶거나 이메일이 번거로우면 <a href="/board">문의게시판</a>을 이용해 주세요.</p>
    </header>
    <div class="contact-grid">
      <div class="card contact-card">
        <h2>이메일</h2>
        ${mail
          ? `<p class="mail"><a href="mailto:${attr(mail)}">${esc(mail)}</a></p>`
          : '<p class="notice err">운영자 이메일이 아직 설정되지 않았습니다. 관리자 화면의 “기본 정보”에서 입력해 주세요.</p>'}
        <p class="muted small">스팸 필터를 피하기 위해 제목에 문의 종류를 적어 주시면 확인이 빠릅니다. 예: <span class="mono">[앱 오류] 계산기 결과가 이상합니다</span></p>
      </div>
      <div class="card contact-card">
        <h2>이런 내용을 알려 주세요</h2>
        <ul class="checklist">
          <li><strong>앱 오류</strong> — 앱 이름, 사용한 기기와 브라우저, 문제가 생긴 순서</li>
          <li><strong>결과의 오류</strong> — 입력한 값과 기대한 값</li>
          <li><strong>콘텐츠 정정</strong> — 해당 페이지 주소와 정정할 내용</li>
          <li><strong>광고·제휴</strong> — 회사명과 제안 내용</li>
          <li><strong>개인정보</strong> — 열람·삭제 요청 (이메일 제목: [개인정보])</li>
        </ul>
      </div>
    </div>
    ${adSlot(site, { slot: site.adsense?.slotInline, className: 'ad-inline ad-contact' })}
    <div class="prose narrow">
      <section class="prose-block">
        <h2>답변 안내</h2>
        <p>개인이 운영하는 사이트라 모든 메일을 바로 확인하기 어렵습니다. 접수 순서대로 확인하며, 보통 영업일 기준 2~3일 안에 답변드립니다. 다만 모든 제안이 반영되지는 않습니다.</p>
        <p>앱은 운영자가 직접 만들고 점검하지만, 브라우저·기기·사용 환경에 따라 다르게 동작할 수 있습니다. 문제를 알려 주실 때는 위의 네 가지만 적어 주시면 원인을 훨씬 빠르게 좁힐 수 있습니다.</p>
      </section>
      <section class="prose-block">
        <h2>이런 문의는 답변이 어렵습니다</h2>
        <ul>
          <li>특정 상품·업체의 홍보나 순위 조정 요청 — 이 사이트는 광고성 콘텐츠를 싣지 않습니다.</li>
          <li>다른 사람의 저작물을 대신 올려 달라는 요청 — 권리 관계를 확인할 수 없어 받지 않습니다.</li>
          <li>앱을 대신 만들어 달라는 요청 — 제안은 읽지만 제작 일정을 약속드리지는 않습니다.</li>
        </ul>
      </section>
      <section class="prose-block">
        <h2>광고·제휴 문의</h2>
        <p>페이지에 게재되는 광고는 Google AdSense를 통해 자동으로 집행되며, 운영자가 개별 광고를 직접 판매하거나 중개하지 않습니다. 다만 콘텐츠 협업 제안은 위 이메일로 보내 주시면 검토하겠습니다.</p>
      </section>
      <section class="prose-block">
        <h2>개인정보 관련 요청</h2>
        <p>사이트는 회원 정보를 보관하지 않으며, 앱에 입력한 내용은 서버로 전송되지 않습니다. 문의 과정에서 남은 이메일과 문의 내용의 삭제를 원하시면 같은 주소로 요청해 주세요. 문의게시판에 쓴 글은 글 비밀번호로 직접 지울 수 있습니다. 자세한 내용은 <a href="/privacy">개인정보처리방침</a>을 확인하세요.</p>
      </section>
    </div>
  </div>`;

  return layout({
    site,
    title: '문의하기',
    description: `웹앱 오류 제보, 콘텐츠 정정 요청, 광고·제휴 문의, 개인정보 관련 요청을 받는 방법과 문의할 때 함께 알려 주시면 좋은 내용을 정리했습니다.`,
    path: '/contact',
    body,
    nav: 'contact',
    jsonLd: [
      crumbs.jsonLd,
      {
        '@context': 'https://schema.org',
        '@type': 'ContactPage',
        name: `${site.name} 문의`,
        ...(mail ? { description: `이메일: ${mail}` } : {}),
      },
    ],
  });
}

function guideIndexPage({ site, apps, guides = GUIDES }) {
  const crumbs = breadcrumbs([
    { label: '홈', href: '/', url: site.domain ? `${site.domain}/` : undefined },
    { label: '가이드', href: '/guide' },
  ]);
  const body = `
  <div class="shell">
    ${crumbs.html}
    <header class="page-head">
      <h1>가이드</h1>
      <p class="lead">이 사이트의 앱을 오래, 안전하게 쓰는 방법을 정리한 글 모음입니다. 도구의 사용법뿐 아니라 데이터를 어디에 두고 어떻게 백업할지, AI API 키를 어떻게 다룰지까지 함께 다룹니다.</p>
      <p class="muted">처음 방문했다면 <a href="/guide/single-file-webapp">단일 파일 웹앱이란 무엇인가</a>부터, 앱을 이미 쓰고 있다면 <a href="/guide/api-key-safety">AI API 키 관리</a>를 먼저 읽어 보시길 권합니다.</p>
    </header>
    <div class="grid guide-grid">
      ${guides.map((g) => `
        <article class="card guide-card">
          <p class="muted small">${esc(formatDate(g.date))} · ${g.minutes}분 분량</p>
          <h2><a href="/guide/${attr(g.slug)}">${esc(g.title)}</a></h2>
          <p>${esc(g.summary)}</p>
          <div class="tags">${(g.tags || []).map((t) => `<span class="tag">${esc(t)}</span>`).join('')}</div>
          <a class="more" href="/guide/${attr(g.slug)}">읽기 →</a>
        </article>`).join('')}
    </div>
    ${adSlot(site, { slot: site.adsense?.slotInline, className: 'ad-inline ad-after-guides' })}
    <section class="section prose narrow">
      <h2>앱 목록으로 돌아가기</h2>
      <p>바로 앱을 써 보고 싶다면 <a href="/apps">앱 목록</a>에서 원하는 도구를 고르세요. 현재 ${apps.length}개의 앱이 등록되어 있습니다.</p>
    </section>
    ${adSlot(site, { slot: site.adsense?.slotInline, className: 'ad-inline ad-end' })}
  </div>`;

  return layout({
    site,
    title: '가이드',
    description: '단일 파일 웹앱의 개념, 브라우저 저장소와 백업, 사진·영상·오디오 다루는 법, API 키 보안까지 — 이 사이트의 앱을 제대로 쓰는 방법을 정리한 안내 글을 모았습니다.',
    path: '/guide',
    body,
    nav: 'guide',
    jsonLd: [
      crumbs.jsonLd,
      {
        '@context': 'https://schema.org',
        '@type': 'CollectionPage',
        name: `${site.name} 가이드`,
        hasPart: guides.map((g) => ({
          '@type': 'Article',
          headline: g.title,
          description: g.summary,
          datePublished: g.date,
          ...(site.domain ? { url: `${site.domain}/guide/${g.slug}` } : {}),
        })),
      },
    ],
  });
}

function guideDetailPage({ site, guide, apps = [] }) {
  const crumbs = breadcrumbs([
    { label: '홈', href: '/', url: site.domain ? `${site.domain}/` : undefined },
    { label: '가이드', href: '/guide', url: site.domain ? `${site.domain}/guide` : undefined },
    { label: guide.title, href: `/guide/${guide.slug}` },
  ]);
  const others = GUIDES.filter((g) => g.slug !== guide.slug).slice(0, 2);
  const relatedAppList = (guide.related || [])
    .map((id) => apps.find((a) => a.id === id))
    .filter(Boolean);
  const body = `
  <div class="shell">
    ${crumbs.html}
    <article class="article">
      <header class="page-head">
        <p class="eyebrow">${esc((guide.tags || []).join(' · '))}</p>
        <h1>${esc(guide.title)}</h1>
        <p class="lead">${esc(guide.summary)}</p>
        <p class="muted small">${esc(formatDate(guide.date))} · 약 ${guide.minutes}분 분량</p>
      </header>
      <nav class="toc" aria-label="목차">
        <h2>목차</h2>
        <ol>
          ${guide.sections.filter((s) => s.h).map((s) => `<li><a href="#${attr(slugifyHeading(s.h))}">${esc(s.h)}</a></li>`).join('')}
        </ol>
      </nav>
      <div class="prose">
        ${guide.sections.map((s) => {
          const inner = [
            s.p?.length ? s.p.map((t) => `<p>${esc(t)}</p>`).join('') : '',
            s.list?.length ? `<ul>${s.list.map((i) => `<li>${esc(i)}</li>`).join('')}</ul>` : '',
          ].join('');
          return s.h ? `<section class="prose-block"><h2 id="${attr(slugifyHeading(s.h))}">${esc(s.h)}</h2>${inner}</section>` : inner;
        }).join('')}
      </div>
      ${adSlot(site, { slot: site.adsense?.slotDisplay, name: '디스플레이 반응형 광고', className: 'ad-inline ad-guide-mid' })}
      ${adSlot(site, { slot: site.adsense?.slotDisplay, name: '디스플레이 반응형 광고', className: 'ad-inline ad-guide-bottom' })}
      ${relatedAppList.length ? `
      <section class="section">
        <h2>이 글과 관련된 앱</h2>
        <div class="grid">
          ${relatedAppList.map((a) => appCard(a, { site })).join('')}
        </div>
      </section>` : ''}
      <section class="section">
        <h2>이어서 읽기</h2>
        <div class="grid guide-grid">
          ${others.map((g) => `
            <article class="card guide-card">
              <h3><a href="/guide/${attr(g.slug)}">${esc(g.title)}</a></h3>
              <p>${esc(g.summary)}</p>
              <a class="more" href="/guide/${attr(g.slug)}">읽기 →</a>
            </article>`).join('')}
        </div>
      </section>
      <p class="muted small">이 글은 ${esc(site.name)} 운영자가 작성했습니다. 내용에 대한 정정 요청은 <a href="/contact">문의 페이지</a>로 보내 주세요.</p>
    </article>
  </div>`;

  return layout({
    site,
    title: guide.title,
    description: guide.summary,
    path: `/guide/${guide.slug}`,
    body,
    nav: 'guide',
    jsonLd: [
      crumbs.jsonLd,
      {
        '@context': 'https://schema.org',
        '@type': 'Article',
        headline: guide.title,
        description: guide.summary,
        datePublished: guide.date,
        dateModified: guide.date,
        inLanguage: site.locale || 'ko',
        author: { '@type': 'Organization', name: site.owner || site.name },
        publisher: { '@type': 'Organization', name: site.name },
        ...(site.domain ? { mainEntityOfPage: `${site.domain}/guide/${guide.slug}` } : {}),
      },
    ],
  });
}

function slugifyHeading(text) {
  return String(text)
    .toLowerCase()
    .replace(/[^\w가-힣]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60) || `section`;
}

function categoriesPage({ site, apps }) {
  const crumbs = breadcrumbs([
    { label: '홈', href: '/', url: site.domain ? `${site.domain}/` : undefined },
    { label: '분야별 보기', href: '/categories' },
  ]);
  const items = categoryCounts(apps);
  const etcLink = items.some((c) => c.slug === 'etc')
    ? '<a href="/category/etc">기타 도구</a>'
    : '기타 도구';
  const body = `
  <div class="shell">
    ${crumbs.html}
    <header class="page-head">
      <h1>분야별로 앱 찾기</h1>
      <p class="lead">등록된 웹앱 ${apps.length}개를 쓰임새별로 묶었습니다. 분야를 고르면 그 분야의 앱과 사용법을 한 번에 볼 수 있습니다.</p>
    </header>
    <div class="grid cat-grid">
      ${items.map((c) => `
        <a class="card cat-card" href="/category/${attr(c.slug)}">
          <span class="cat-icon" aria-hidden="true">${esc(c.icon)}</span>
          <h2>${esc(c.label)}</h2>
          <p>${esc(c.blurb)}</p>
          <span class="cat-count">앱 ${c.count}개</span>
        </a>`).join('')}
    </div>
    <section class="section prose">
      <h2>분야별 앱 수</h2>
      <p>지금 올라와 있는 앱을 분야별로 세어 보면 아래와 같습니다. 앱이 하나도 없는 분야는 목록에서 빠지고, 새로운 앱이 등록되면 그때 자동으로 생깁니다.</p>
      <table class="cat-table">
        <thead><tr><th>분야</th><th>앱 수</th><th>이런 앱이 들어갑니다</th></tr></thead>
        <tbody>
          ${items.map((c) => `<tr><td><a href="/category/${attr(c.slug)}">${esc(c.icon)} ${esc(c.label)}</a></td><td>${c.count}개</td><td class="muted">${esc(c.blurb)}</td></tr>`).join('')}
        </tbody>
      </table>
    </section>
    <section class="section prose narrow">
      <h2>분야는 이렇게 정합니다</h2>
      <p>앱 파일을 읽어 제목·설명·화면 라벨에 나타난 낱말로 자동 분류하고, 운영자가 등록 전에 한 번 더 확인합니다. 화면에 보이는 글을 우선하고 코드에 섞여 있는 라이브러리 이름은 가중치를 낮게 보기 때문에, “이미지 파일을 다루는 계산기”처럼 겹치는 앱도 실제 쓰임새 쪽으로 묶입니다.</p>
      <p>그래서 같은 앱이라도 기능이 바뀌면 분야가 옮겨질 수 있습니다. 앱을 고칠 때 분야도 함께 다시 확인하기 때문입니다.</p>
      <p>분야가 애매한 도구는 ${etcLink} 에 모아 두고, 쓰임새가 분명해지면 알맞은 분야로 옮깁니다. 원하는 분야가 없거나 잘못 묶인 앱이 보이면 <a href="/contact">문의 페이지</a>로 알려 주세요. 확인 후 반영합니다.</p>
    </section>
    <section class="section prose narrow">
      <h2>분야별로 찾는 방법</h2>
      <ul>
        <li>홈과 <a href="/apps">앱 목록</a> 위쪽의 분야 버튼을 누르면 그 분야의 앱만 모아 볼 수 있습니다.</li>
        <li>앱 상세 페이지의 “분류” 항목을 누르면 같은 분야의 다른 앱으로 이동합니다.</li>
        <li>분야 페이지마다 그 분야에서 자주 필요한 안내 글을 함께 걸어 두었습니다.</li>
      </ul>
    </section>
  </div>`;
  return layout({
    site,
    title: '분야별로 앱 찾기',
    description: `등록된 웹앱 ${apps.length}개를 콘텐츠 제작·업무·금융·문서·이미지·텍스트·학습·생활·데이터·게임 분야로 나눠 소개합니다.`,
    path: '/categories',
    body,
    nav: 'apps',
    jsonLd: [
      crumbs.jsonLd,
      {
        '@context': 'https://schema.org',
        '@type': 'CollectionPage',
        name: `${site.name} 분야별 앱 목록`,
        hasPart: items.map((c) => ({
          '@type': 'CollectionPage',
          name: c.label,
          description: c.blurb,
          ...(site.domain ? { url: `${site.domain}/category/${c.slug}` } : {}),
        })),
      },
    ],
  });
}

function categoryPage({ site, apps, category }) {
  const items = apps.filter((a) => (a.category && getCategory(a.category) ? a.category : 'etc') === category.slug);
  const others = categoryCounts(apps).filter((c) => c.slug !== category.slug);
  const crumbs = breadcrumbs([
    { label: '홈', href: '/', url: site.domain ? `${site.domain}/` : undefined },
    { label: '분야별 보기', href: '/categories', url: site.domain ? `${site.domain}/categories` : undefined },
    { label: category.label, href: `/category/${category.slug}` },
  ]);
  const relatedGuides = GUIDES.filter((g) => (g.related || []).some((id) => items.some((a) => a.id === id))).slice(0, 3);
  const body = `
  <div class="shell">
    ${crumbs.html}
    <header class="page-head">
      <p class="eyebrow">${esc(category.icon)} 분야</p>
      <h1>${esc(category.label)} 앱 <span class="count">(${items.length})</span></h1>
      <p class="lead">${esc(category.blurb)}</p>
    </header>
    ${categoryChips(apps, { active: category.slug })}
    ${items.length
      ? `<div class="grid">${items.map((a) => appCard(a, { site })).join('')}</div>`
      : '<div class="card empty">이 분야에는 아직 앱이 없습니다. 다른 분야를 살펴보세요.</div>'}
    <section class="section prose narrow">
      ${(category.tips || []).length ? `
      <h2>이 분야 앱을 쓸 때 기억할 것</h2>
      <ul class="tips">
        ${category.tips.map((tip) => `<li>${esc(tip)}</li>`).join('')}
      </ul>
      <h2>이 분야는 어떤 곳인가요</h2>` : ''}
      ${(category.intro || []).map((t) => `<p>${esc(t)}</p>`).join('')}
      <p>분야가 잘못 묶였다고 생각되면 <a href="/contact">문의 페이지</a>로 알려 주세요. 확인 후 옮기겠습니다.</p>
    </section>
    ${relatedGuides.length ? `
    <section class="section">
      <h2>이 분야와 함께 읽을 안내</h2>
      <div class="grid guide-grid">
        ${relatedGuides.map((g) => `
          <article class="card guide-card">
            <h3><a href="/guide/${attr(g.slug)}">${esc(g.title)}</a></h3>
            <p>${esc(g.summary)}</p>
            <a class="more" href="/guide/${attr(g.slug)}">읽기 →</a>
          </article>`).join('')}
      </div>
    </section>` : ''}
    ${adSlot(site, { slot: site.adsense?.slotDisplay, name: '디스플레이 반응형 광고', className: 'ad-inline ad-category' })}
    ${others.length ? `
    <section class="section">
      <h2>다른 분야</h2>
      <nav class="chips" aria-label="다른 분야">
        ${others.map((c) => `<a class="chip" href="/category/${attr(c.slug)}"><span aria-hidden="true">${esc(c.icon)}</span> ${esc(c.label)} <span>${c.count}</span></a>`).join('')}
      </nav>
    </section>` : ''}
  </div>`;
  return layout({
    site,
    title: `${category.label} 앱`,
    description: `${category.blurb} 현재 ${items.length}개의 앱을 소개합니다. 각 앱의 사용법과 데이터 저장 방식도 함께 안내합니다.`,
    path: `/category/${category.slug}`,
    body,
    nav: 'apps',
    jsonLd: [
      crumbs.jsonLd,
      {
        '@context': 'https://schema.org',
        '@type': 'CollectionPage',
        name: `${category.label} 앱 모음`,
        description: category.blurb,
        ...(items.length ? {
          hasPart: items.map((a) => ({
            '@type': 'WebApplication',
            name: a.name,
            description: a.desc || '',
            ...(site.domain ? { url: `${site.domain}/app/${a.id}` } : {}),
          })),
        } : {}),
      },
    ],
  });
}

function policyPage({ site, doc }) {
  const crumbs = breadcrumbs([
    { label: '홈', href: '/', url: site.domain ? `${site.domain}/` : undefined },
    { label: doc.title, href: `/${doc.slug}` },
  ]);
  const body = `
  <div class="shell">
    ${crumbs.html}
    <header class="page-head">
      <h1>${esc(doc.title)}</h1>
      <p class="lead">${esc(doc.summary)}</p>
      <p class="muted small">최종 수정: ${esc(formatDate(doc.updated) || doc.updated)}</p>
    </header>
    <div class="prose narrow">
      ${prose(doc.sections)}
      <section class="prose-block">
        <h2>문의</h2>
        <p>${site.email
          ? `내용에 대한 문의는 <a href="mailto:${attr(site.email)}">${esc(site.email)}</a> 로 보내 주세요.`
          : '내용에 대한 문의는 사이트의 <a href="/contact">문의 페이지</a>를 이용해 주세요.'}</p>
        <p>운영자: ${esc(site.owner)} · 사이트: <a href="/">${esc(site.name)}</a></p>
      </section>
    </div>
  </div>`;

  return layout({
    site,
    title: doc.title,
    description: doc.summary,
    path: `/${doc.slug}`,
    body,
    jsonLd: [crumbs.jsonLd],
  });
}

function notFoundPage({ site }) {
  const body = `
  <div class="shell">
    <div class="card notfound">
      <p class="eyebrow">404</p>
      <h1>페이지를 찾을 수 없습니다</h1>
      <p>주소가 바뀌었거나 삭제된 앱일 수 있습니다. 아래에서 다시 찾아보세요.</p>
      <div class="actions">
        <a class="btn primary" href="/">홈으로</a>
        <a class="btn" href="/apps">앱 목록</a>
        <a class="btn" href="/contact">문의하기</a>
      </div>
    </div>
  </div>`;
  return layout({
    site,
    title: '페이지를 찾을 수 없습니다',
    description: '요청한 페이지를 찾을 수 없습니다.',
    path: '/404',
    body,
    noIndex: true,
  });
}

module.exports = {
  FAQ,
  homePage,
  appsPage,
  appDetailPage,
  aboutPage,
  boardPage,
  contactPage,
  guideIndexPage,
  guideDetailPage,
  policyPage,
  categoriesPage,
  categoryPage,
  categoryCounts,
  categoryChips,
  notFoundPage,
  privacyPolicy,
  termsOfService,
  disclaimer,
  findGuide,
  GUIDES,
};
