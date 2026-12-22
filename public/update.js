'use strict';
// ---------- 업데이트 창 ----------
// 창을 열면 서버가 새 버전을 확인하고 설치 파일까지 받아 둔다. 준비되면 여기서 묻고, 누르면 저장한 뒤 설치한다.
// 기기 연동 가림막에 멈춘 창에서도 업데이트할 수 있게 그 위에 띄운다.
function watchUpdates() {
  const id = uid(), url = '/api/update/window?id=' + id, opened = Date.now();
  const LATER = 'js-update-later';
  let timer, enabled = true, tag = null, box = null, installing = false;

  async function report() {
    clearTimeout(timer);
    let wait = 30000;
    try {
      const res = await fetch(url, { method: 'POST' });
      if (res.ok) {
        const state = await res.json();
        enabled = state.enabled;
        if (state.checking) wait = 1500;
        tag = state.pending;
        notice(state.failed);
        // 쓰는 도중에 끼어들지 않는다. 그때는 왼쪽 아래 버튼으로만 알린다.
        if (tag && !state.failed && !box && Date.now() - opened < 120000 && sessionStorage.getItem(LATER) !== tag && !working()) ask();
      }
    } catch { /* 일시적인 연결 실패는 다음 확인 때 재시도 */ }
    if (enabled && !installing) timer = setTimeout(report, wait);
  }

  const working = () => $('#modal-root').children.length > 0 ||
    !!document.activeElement?.closest?.('input, textarea, select, [contenteditable="true"]');
  const version = () => esc(tag.replace(/^v/, ''));

  function notice(failed) {
    S.updateNotice = tag ? tag.replace(/^v/, '') + (failed ? ' 업데이트 다시 시도' : ' 업데이트') : '';
    const button = $('#update-notice');
    if (button) {
      if (!button.classList.contains('compact')) button.textContent = S.updateNotice;
      button.title = S.updateNotice;
      button.hidden = !S.updateNotice;
    }
  }

  function show(body, acts = '') {
    if (!box) {
      box = document.createElement('div');
      box.className = 'sywall upd-wall';
      box.addEventListener('click', e => {
        const act = e.target.closest('button')?.dataset.upd;
        if (act === 'now') install();
        else if (act === 'later') { sessionStorage.setItem(LATER, tag); hide(); }
        else if (act === 'reload') location.reload();
      });
      box.addEventListener('keydown', e => {
        e.stopPropagation(); // 뒤에 있는 화면의 단축키가 눌리지 않게
        if (e.key === 'Escape') $('[data-upd="later"]', box)?.click();
      });
      document.body.appendChild(box);
      $('#app').inert = true;
    }
    box.innerHTML = `<div class="sywall-card" role="dialog" aria-modal="true" aria-labelledby="upd-title" tabindex="-1">
      <img class="upd-icon" src="/icon.svg" alt="">${body}${acts ? `<div class="sy-acts">${acts}</div>` : ''}</div>`;
    ($('.btn.primary', box) || $('.sywall-card', box)).focus({ preventScroll: true });
  }
  function hide() {
    box?.remove();
    box = null;
    $('#app').inert = $('#modal-root').children.length > 0;
  }

  function ask() {
    show(`<h2 id="upd-title">새 버전이 나왔어요</h2><p>${esc(APP_VERSION)} → <b>${version()}</b></p>`,
      '<button class="btn ghost" data-upd="later">나중에</button><button class="btn primary" data-upd="now">지금 업데이트</button>');
  }
  const progress = text => show(`<h2 id="upd-title">업데이트하고 있어요</h2><div class="sy-live" role="status"><i></i>${text}</div>`);
  function fail(message) {
    installing = false;
    show(`<h2 id="upd-title">업데이트하지 못했어요</h2><p>${esc(message)}</p>`,
      '<button class="btn ghost" data-upd="later">지금 버전으로 계속 쓰기</button><button class="btn primary" data-upd="now">다시 시도</button>');
    report();
  }

  const ping = async () => {
    try { return await (await fetch('/api/ping', { signal: AbortSignal.timeout(3000) })).json(); } catch { return null; }
  };

  async function install() {
    if (installing) return;
    installing = true;
    clearTimeout(timer);
    progress('쓰던 글을 저장하는 중');
    try {
      if ([...aiSessions.values()].some(s => s.busy)) throw new Error('ChatGPT 답변을 받는 중이에요. 끝난 뒤 다시 눌러 주세요.');
      // 저장하지 못한 글이 하나라도 있으면 서버를 끄지 않는다.
      if (hasPendingWrites()) await saveAll();
      if (S.conflict || hasPendingWrites()) throw new Error('아직 저장하지 못한 글이 있어 멈췄어요. 저장된 뒤 다시 눌러 주세요.');
      const before = await ping();
      const res = await fetch('/api/update/apply?id=' + id, { method: 'POST' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      progress('설치하는 중 · 끝나면 자동으로 다시 열려요');
      await finish(before?.boot);
    } catch (e) {
      fail(e instanceof TypeError ? '자소설 서버에 연결하지 못했어요.' : e.message);
    }
  }

  // 서버가 꺼졌다가 다른 서버로 다시 켜질 때까지 기다린다.
  async function finish(boot) {
    const end = Date.now() + 4 * 60 * 1000;
    while (Date.now() < end) {
      await new Promise(resolve => setTimeout(resolve, 1000));
      const now = await ping();
      if (!now || now.boot === boot) continue;
      if (now.version !== APP_VERSION) { location.reload(); return; }
      const res = await (await fetch(url, { method: 'POST' })).json();
      throw new Error('설치가 끝나지 않아 쓰던 버전으로 다시 켰어요.' + (res.failed ? ` (${res.failed})` : ''));
    }
    show('<h2 id="upd-title">업데이트가 오래 걸리고 있어요</h2><p>자소설을 껐다 켠 뒤 확인해 주세요.</p>',
      '<button class="btn primary" data-upd="reload">새로고침</button>');
  }

  ACTIONS['update-open'] = () => { if (tag && !box) ask(); };
  window.addEventListener('pagehide', () => {
    clearTimeout(timer);
    navigator.sendBeacon(url + '&closed');
  });
  window.addEventListener('pageshow', e => { if (e.persisted) report(); });
  report();
}
