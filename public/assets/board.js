/* 문의게시판 화면. 주소의 # 뒤 값으로 목록(#), 글쓰기(#write), 글(#12)을 전환합니다. */
(function () {
  'use strict';

  const root = document.getElementById('board');
  if (!root) return;
  const list = document.getElementById('boardList');
  const writeView = document.getElementById('boardWrite');
  const post = document.getElementById('boardPost');
  const form = document.getElementById('boardForm');
  const status = document.getElementById('boardStatus');
  let page = 1;
  let turn = 0; // 늦게 도착한 이전 화면의 응답을 버리기 위한 번호

  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const date = (ts) => new Date(ts).toLocaleDateString('ko-KR', { year: 'numeric', month: '2-digit', day: '2-digit' });
  const state = (done) => `<span class="board-state${done ? ' is-done' : ''}">${done ? '답변 완료' : '답변 대기'}</span>`;
  const lock = '<svg class="board-lock" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/></svg>';

  let nextNotice = ''; // 등록·삭제 뒤 목록으로 돌아가서 보여 줄 안내
  const say = (text) => { status.textContent = text; };

  async function call(url, body) {
    let res;
    try {
      res = await fetch(url, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : undefined);
    } catch {
      throw new Error('서버에 연결하지 못했습니다. 인터넷 연결을 확인하고 다시 시도해 주세요');
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || '요청을 처리하지 못했습니다. 잠시 뒤 다시 시도해 주세요');
    return data;
  }

  /** 처리 중에는 버튼을 잠가 두 번 보내지 않게 합니다 */
  async function busy(button, work) {
    button.disabled = true;
    try {
      await work();
    } finally {
      button.disabled = false;
    }
  }

  function show(view, focus) {
    list.hidden = view !== list;
    writeView.hidden = view !== writeView;
    post.hidden = view !== post;
    if (focus) {
      const heading = view.querySelector('h2');
      if (heading) heading.focus({ preventScroll: true });
      // 위에 붙어 있는 헤더에 안내 문구가 가려지지 않게 합니다
      const covered = document.querySelector('.site-top').getBoundingClientRect().bottom + 16;
      root.style.scrollMarginTop = `${covered}px`;
      if (root.getBoundingClientRect().top < covered) root.scrollIntoView();
    }
  }

  /* ---------------- 목록 */

  async function openList(focus) {
    const mine = ++turn;
    show(list, focus);
    const box = document.getElementById('boardRows');
    const pager = document.getElementById('boardPager');
    try {
      const data = await call(`/api/board?page=${page}`);
      if (mine !== turn) return;
      page = data.page;
      document.getElementById('boardCount').textContent = data.total;
      box.innerHTML = data.items.length
        ? data.items.map((item) => `
          <li><a href="#${item.id}">
            <span class="board-cat">${esc(item.category)}</span>
            <span class="board-title">${item.secret ? `${lock}비밀글입니다` : esc(item.title)}</span>
            <span class="board-meta">${esc(item.name)} · ${date(item.createdAt)}</span>
            ${state(item.answered)}
          </a></li>`).join('')
        : '<li class="board-empty">아직 문의가 없습니다. 첫 문의를 남겨 주세요.</li>';
      pager.hidden = data.pages < 2;
      pager.innerHTML = `
        <button class="btn" type="button" data-page="${page - 1}"${page <= 1 ? ' disabled' : ''}>이전</button>
        <span>${page} / ${data.pages}</span>
        <button class="btn" type="button" data-page="${page + 1}"${page >= data.pages ? ' disabled' : ''}>다음</button>`;
    } catch (err) {
      if (mine !== turn) return;
      pager.hidden = true;
      box.innerHTML = `<li class="board-empty">${esc(err.message)}</li>`;
    }
  }

  document.getElementById('boardPager').addEventListener('click', (e) => {
    const button = e.target.closest('[data-page]');
    if (!button) return;
    page = Number(button.dataset.page);
    openList(true);
  });

  /* ---------------- 글 보기 */

  const back = '<a class="btn" href="#list">목록으로</a>';

  function renderPost(item, password) {
    post.innerHTML = `
      <article class="card board-article">
        <p class="board-head"><span class="board-cat">${esc(item.category)}</span>${state(item.repliedAt)}${item.secret ? `<span class="board-secret">${lock}비밀글</span>` : ''}</p>
        <h2 tabindex="-1">${esc(item.title)}</h2>
        <p class="board-meta">${esc(item.name)} · ${date(item.createdAt)}</p>
        ${item.phone || item.email ? `<p class="board-meta">남긴 연락처: ${esc([item.phone, item.email].filter(Boolean).join(' · '))}</p>` : ''}
        <div class="board-text">${esc(item.content)}</div>
        ${item.reply ? `<section class="board-reply"><h3>운영자 답변 <span class="board-meta">${date(item.repliedAt)}</span></h3><div class="board-text">${esc(item.reply)}</div></section>` : ''}
      </article>
      <div class="board-actions">${back}<button class="btn danger" type="button" id="boardDelete">삭제</button></div>
      <form class="card board-pass" id="boardDeleteForm" hidden>
        <p>삭제하면 되돌릴 수 없습니다.${password ? '' : ' 글을 쓸 때 정한 비밀번호를 입력해 주세요.'}</p>
        ${password ? '' : '<div class="field"><label for="boardDeletePass">비밀번호</label><input id="boardDeletePass" type="password" autocomplete="off" maxlength="64" required /></div>'}
        <p class="board-error" role="alert"></p>
        <button class="btn danger" type="submit">삭제하기</button>
      </form>`;
    const remove = document.getElementById('boardDeleteForm');
    document.getElementById('boardDelete').addEventListener('click', () => {
      remove.hidden = !remove.hidden;
      if (!remove.hidden) remove.querySelector('input, button').focus();
    });
    remove.addEventListener('submit', (e) => {
      e.preventDefault();
      const error = remove.querySelector('.board-error');
      error.textContent = '';
      busy(remove.querySelector('button'), async () => {
        try {
          await call(`/api/board/${item.id}/delete`, { password: password || remove.querySelector('input').value });
          nextNotice = '문의를 삭제했습니다.';
          location.hash = 'list';
        } catch (err) {
          error.textContent = err.message;
        }
      });
    });
  }

  function renderLocked(item) {
    const mine = turn;
    post.innerHTML = `
      <form class="card board-pass" id="boardOpenForm">
        <p class="board-head"><span class="board-cat">${esc(item.category)}</span>${state(item.answered)}</p>
        <h2 tabindex="-1">비밀글입니다</h2>
        <p>글을 쓸 때 정한 비밀번호를 입력하면 내용과 답변을 볼 수 있습니다.</p>
        <div class="field"><label for="boardOpenPass">비밀번호</label><input id="boardOpenPass" type="password" autocomplete="off" maxlength="64" required /></div>
        <p class="board-error" role="alert"></p>
        <div class="board-actions"><button class="btn primary" type="submit">열기</button>${back}</div>
      </form>`;
    const open = document.getElementById('boardOpenForm');
    open.addEventListener('submit', (e) => {
      e.preventDefault();
      const error = open.querySelector('.board-error');
      const password = open.querySelector('input').value;
      error.textContent = '';
      busy(open.querySelector('button'), async () => {
        try {
          const data = await call(`/api/board/${item.id}/open`, { password });
          if (mine !== turn) return;
          renderPost(data.item, password);
          show(post, true);
        } catch (err) {
          error.textContent = err.message;
        }
      });
    });
  }

  async function openPost(id) {
    const mine = ++turn;
    post.innerHTML = '<h2 tabindex="-1" class="board-loading">불러오는 중…</h2>';
    show(post, true);
    try {
      const { item } = await call(`/api/board/${id}`);
      if (mine !== turn) return;
      if (item.locked) renderLocked(item);
      else renderPost(item);
    } catch (err) {
      if (mine !== turn) return;
      post.innerHTML = `<div class="card board-pass"><h2 tabindex="-1">문의를 열 수 없습니다</h2><p>${esc(err.message)}</p><div class="board-actions">${back}</div></div>`;
    }
    show(post, true);
  }

  /* ---------------- 글쓰기 */

  const category = form.elements.category;
  const secret = form.elements.secret;
  const content = form.elements.content;
  const phone = form.elements.phone;

  function syncSecret() {
    const forced = category.value === '개인정보';
    if (forced) secret.checked = true;
    secret.disabled = forced;
    document.getElementById('boardSecretHint').textContent = forced
      ? '개인정보 문의는 항상 비밀글로 등록됩니다.'
      : '끄면 누구나 제목과 내용을 볼 수 있습니다.';
  }
  category.addEventListener('change', syncSecret);
  content.addEventListener('input', () => {
    document.getElementById('boardLength').textContent = `${[...content.value].length}/${content.maxLength}자`;
  });

  // 숫자만 눌러도 010-1234-5678 꼴이 되게 합니다 (중간을 고치는 중에는 건드리지 않음)
  phone.addEventListener('input', () => {
    if (phone.selectionStart !== phone.value.length) return;
    const digits = phone.value.replace(/\D/g, '').slice(0, 11);
    const head = digits.startsWith('02') ? 2 : 3;
    const rest = digits.slice(head, head === 2 ? 10 : 11);
    const mid = rest.length > 7 ? 4 : 3;
    phone.value = [digits.slice(0, head), rest.slice(0, mid), rest.slice(mid)].filter(Boolean).join('-');
  });

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const error = form.querySelector('.board-error');
    error.textContent = '';
    busy(form.querySelector('[type=submit]'), async () => {
      try {
        const saved = await call('/api/board', {
          category: category.value,
          name: form.elements.name.value,
          phone: phone.value,
          email: form.elements.email.value,
          password: form.elements.password.value,
          title: form.elements.title.value,
          content: content.value,
          secret: secret.checked,
          agree: form.elements.agree.checked,
          website: form.elements.website.value,
        });
        form.reset();
        content.dispatchEvent(new Event('input'));
        syncSecret();
        page = 1;
        nextNotice = saved.secret
          ? '문의를 등록했습니다. 답변은 목록에서 이 글을 열고 비밀번호를 입력하면 볼 수 있습니다.'
          : '문의를 등록했습니다. 답변이 달리면 목록에 표시됩니다.';
        location.hash = 'list';
      } catch (err) {
        error.textContent = err.message;
      }
    });
  });

  /* ---------------- 화면 전환 */

  function route(focus) {
    const key = location.hash.slice(1);
    say(nextNotice);
    nextNotice = '';
    if (/^\d+$/.test(key)) return openPost(key);
    if (key === 'write') {
      turn += 1;
      return show(writeView, focus);
    }
    return openList(focus);
  }

  window.addEventListener('hashchange', () => route(true));
  syncSecret();
  route(false);
})();
