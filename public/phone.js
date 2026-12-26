'use strict';

// 핸드폰에서 고친 글. 서버가 원본에 넣은 글을 화면에 반영하고, 양쪽에서 고친 글은 두 글을 나란히 보여 주고 고르게 한다.
// 기기 연동 중이고 창을 쓰는 동안에만 틈틈이 묻는다. 자리를 비운 창이 자료 폴더를 붙잡지 않게 한다.
const PhoneNotes = (() => {
  const EVERY = 15000, AWAY = 5 * 60 * 1000;
  const SEEN = 'js-phone-seen', LATER = 'js-phone-later'; // 알린 글의 시각, 나중에 고르기로 한 글
  const NAMES = {
    project: { name: '기관 · 회사명', role: '지원 직종', deadline: '마감', url: '지원 페이지 링크', memo: '지원서 메모', status: '지원서 상태', defaultLimit: '기본 분량' },
    question: { title: '문항 제목', prompt: '질문 원문', memo: '문항 메모', limit: '분량', materialIds: '연결한 소재' },
    material: { title: '제목', period: '기간', role: '역할', notes: '메모', tags: '태그', ...Object.fromEntries(MAT_FIELDS) },
    spec: { kind: '종류', notes: '메모' },
  };
  let state = { asks: [], recent: [], unread: 0 };
  let timer, checking = false, active = Date.now(), loaded = 0; // loaded: 이 창에 반영된 마지막 글의 시각

  // ---------- 글의 이름과 값 ----------
  const itemOf = e => S[e.type === 'material' ? 'materials' : 'specs'].find(x => x.id === e.itemId);
  function place(e) {
    if (e.type === 'material') return ['소재 창고', itemOf(e) ? materialName(itemOf(e)) : e.title];
    if (e.type === 'spec') return ['자격·스펙', e.title];
    return [e.project || (e.type === 'project' && e.title), e.type === 'question' && (e.number ? e.number + '번 문항' : '지운 문항'), e.type === 'question' && e.title];
  }
  function fieldName(e) {
    if (!e.field || e.field === 'content') return '';
    return NAMES[e.type][e.field] || specKind(itemOf(e)).fields.find(([k]) => k === e.field)?.[1] || '내용';
  }
  const label = e => place(e).filter(Boolean).join(' · ');
  // 핸드폰에서 버리거나 되돌린 글. 글을 고친 것과 달리 견줄 두 글이 없다.
  const ACTS = { trash: '휴지통으로 옮김', stayed: '핸드폰에서 버렸지만 그대로 둠', returned: '버렸다가 PC에서 되살림', restore: '버렸다가 되돌림' };
  const link = e => e.act === 'trash' && e.type !== 'question' ? '#/trash' : e.type === 'material' ? '#/materials/' + e.itemId : e.type === 'spec' ? '#/specs/' + e.itemId
    : '#/p/' + e.projectId + (e.questionId ? '/' + e.questionId : '');
  function show(e, value) {
    if (value == null) return '';
    if (e.field === 'status') return P_STATUS[value] || String(value);
    if (e.field === 'limit' || e.field === 'defaultLimit') return limitText({ ...DEFAULT_LIMIT, ...value });
    if (e.field === 'materialIds') return value.map(id => S.materials.find(m => m.id === id)).filter(Boolean).map(materialName).join('\n');
    if (e.field === 'deadline') return fmtDeadline(value);
    if (e.field === 'kind') return specKindLabel(value);
    return Array.isArray(value) ? value.join(', ') : normText(value);
  }
  const isText = e => !['status', 'limit', 'defaultLimit', 'materialIds', 'deadline', 'kind', 'tags'].includes(e.field);
  const amount = (e, value) => !isText(e) || !value ? ''
    : e.field === 'content' && e.limit ? fmt(measure(value, { ...DEFAULT_LIMIT, ...e.limit })) + UNIT_LABEL[e.limit.unit || 'bytes'] : fmt(charLen(value)) + '자';

  // ---------- 두 글 나란히 보기 ----------
  // 어느 쪽도 줄이거나 접지 않는다. 다른 곳에는 양쪽 모두 색을 넣는다.
  function rowsHtml(left, right) {
    // 거의 새로 쓴 문장은 우연히 같은 글자를 빼고 칠하면 읽기 어렵다. 문장 전체를 칠한다.
    const paint = side => {
      const alike = side.parts.reduce((n, p) => n + (p.type === 'equal' ? p.text.trim().length : 0), 0) * 2 >= side.text.trim().length;
      const mark = text => text.replace(/^(\s*)([^]*?)(\s*)$/, (all, a, word, z) => word ? `${a}<mark>${esc(word)}</mark>${z}` : all);
      return alike ? side.parts.map(({ type, text }) => type === 'equal' ? esc(text) : mark(text)).join('') : mark(side.text);
    };
    const none = '<span class="ph-none">비어 있어요</span>';
    if (!left || !right) return `<div class="cmp-row"><div class="cmp-before">${esc(left) || none}</div><div class="cmp-mid"></div><div class="cmp-after">${esc(right) || none}</div></div>`;
    return JasoCompare.createSession(left, right).result.rows.map(row => `<div class="cmp-row ${(row.left.text + row.right.text).trim() ? '' : 'ph-gap'}" ${row.changeId === null ? '' : 'data-differs'}>
      <div class="cmp-before">${paint(row.left)}</div><div class="cmp-mid"></div><div class="cmp-after">${paint(row.right)}</div></div>`).join('');
  }
  const WHY = {
    both: 'PC와 핸드폰에서 따로 고쳐서 글이 둘이 됐어요. 고르지 않은 글도 지우지 않아요.',
    submitted: '제출한 지원서라서 핸드폰에서 고친 글을 넣지 않았어요. 고르지 않은 글도 지우지 않아요.',
    photo: '핸드폰에서 고친 글에 사진이나 파일이 빠져 있어서 넣기 전에 여쭤봐요. 고르지 않은 글도 지우지 않아요.',
    invalid: '핸드폰에서 적은 마감 날짜를 확인할 수 없어 넣지 않았어요.',
    gone: 'PC에서 지운 글을 핸드폰에서 고쳤어요. 필요하면 복사해 두세요.',
  };
  function openPair(e, { asks = false, back } = {}) {
    const left = show(e, e.now), right = show(e, e.want), index = asks ? state.asks.indexOf(e) : -1, n = state.asks.length;
    const word = isText(e) ? '글' : '내용', to = isText(e) ? '글로' : '내용으로';
    const heads = [asks ? e.locked ? '제출한 ' + word : '지금 PC에 있는 ' + word : e.use ? '그때 PC에 있던 ' + word : '고치기 전 ' + word, '핸드폰에서 고친 ' + word];
    const times = [asks && e.nowAt ? fmtTime(e.nowAt) + ' 저장' : '', fmtTime(e.at)];
    const chosen = e.use ? (e.use === 'phone' ? 1 : 0) : -1;
    const head = i => `<div><strong>${heads[i]}</strong>${chosen === i ? '<b class="ph-chosen">고른 글</b>' : ''}<small>${[amount(e, [left, right][i]), times[i]].filter(Boolean).join(' · ')}</small></div>`;
    const copy = side => ([left, right][side] ? `<button class="btn ghost" data-ph="copy" data-side="${side}">복사</button>` : '');
    const pick = (use, text) => asks ? `<button class="btn primary" data-ph="${use}">${text}</button>` : '';
    openModal(`<div class="cmp-top">
      <div class="ph-title"><h3>${asks ? e.reason === 'gone' ? '핸드폰에서 고친 글이 남아 있어요' : isText(e) ? '어느 글로 할까요?' : '어느 쪽으로 할까요?' : '핸드폰에서 고친 글'}</h3><p>${esc([label(e), fieldName(e)].filter(Boolean).join(' · '))}</p></div>
      ${asks && n > 1 ? `<div class="cmp-pager"><button class="icon-btn" data-ph="prev" aria-label="이전 글">${toolIcon('prev')}</button><span>${index + 1} / ${n}</span><button class="icon-btn" data-ph="next" aria-label="다음 글">${toolIcon('next')}</button></div>` : ''}
      <button class="icon-btn" data-ph="close" aria-label="닫기">✕</button>
    </div>
    ${asks ? `<p class="ph-why">${WHY[e.reason] || WHY.both}${e.locked ? '<br>핸드폰 글로 하려면 먼저 지원서 상태를 ‘작성 중’으로 바꿔 주세요.' : ''}</p>` : ''}
    ${e.reason === 'gone' ? `<div class="cmp-head ph-one">${head(1)}</div><div class="cmp-rows ph-one" tabindex="0">${esc(right)}</div>`
      : `<div class="cmp-head">${head(0)}${head(1)}</div><div class="cmp-rows" tabindex="0" aria-label="두 글의 전체 내용">${rowsHtml(left, right)}</div>`}
    <div class="ph-picks">
      ${e.reason === 'gone' ? `<div>${copy(1)}${pick('now', '확인했어요')}</div>`
        : `<div>${copy(0)}${pick('now', `이 ${to} 하기`)}</div><div>${copy(1)}${e.locked || e.reason === 'invalid' ? '' : pick('phone', `이 ${to} 하기`)}</div>`}
    </div>
    <div class="cmp-foot">
      <span class="cmp-help">${left && right && e.reason !== 'gone' ? '색이 있는 곳이 서로 달라요' : ''}</span><span class="grow"></span>
      ${e.undo ? `<button class="btn" data-ph="undo">고치기 전 ${to} 되돌리기</button>` : ''}
      ${back ? '<button class="btn ghost" data-ph="back">목록으로</button>' : asks ? '<button class="btn ghost" data-ph="close">나중에 고르기</button>' : ''}
    </div>`, { backdropClose: false });
    const modal = $('#modal-root .modal');
    modal.classList.add('compare-modal', 'phone-modal');
    modal.addEventListener('click', async ev => {
      const b = ev.target.closest('[data-ph]'), act = b?.dataset.ph;
      if (!act || modal.ariaBusy === 'true') return;
      if (act === 'copy') return copyText([left, right][b.dataset.side]);
      if (act === 'back') return openList();
      if (act === 'prev' || act === 'next') return openPair(state.asks[(index + (act === 'next' ? 1 : n - 1)) % n], { asks });
      if (act === 'close') { if (asks) later(); return closeModal(); }
      modal.ariaBusy = 'true';
      try {
        await requireSaved(); // 화면에서 아직 저장하지 않은 글이 있으면 먼저 저장하고 견준다
        const { id, field } = e;
        apply(await (act === 'undo' ? api('POST', '/phone/undo', { id, field }) : api('POST', '/phone/choose', { id, field, use: act, seen: e.now })));
        modal.ariaBusy = 'false';
        closeModal();
        await EditorSave.refreshFromServer(true);
        toast(act === 'undo' ? `고치기 전 ${to} 되돌렸습니다` : e.reason === 'gone' ? '확인했습니다' : act === 'phone' ? `핸드폰에서 고친 ${to} 바꿨습니다` : `PC에 있는 ${word}을 그대로 두었습니다`);
        if (asks && state.asks.length) openPair(state.asks[Math.min(index, state.asks.length - 1)], { asks });
      } catch (err) {
        modal.ariaBusy = 'false';
        toast(err.message, 'error');
        // 그 사이 PC 글이 바뀌었으면 바뀐 글로 다시 보여 준다.
        if (err.status !== 409 || !modal.isConnected) return;
        apply(await api('GET', '/phone').catch(() => state));
        const again = asks && state.asks.find(x => x.id === e.id && x.field === e.field);
        closeModal();
        await EditorSave.refreshFromServer(true);
        if (again) openPair(again, { asks });
      }
    });
    $('.cmp-rows', modal).focus({ preventScroll: true });
  }

  // 최근 2주 동안 핸드폰에서 들어온 글과 고른 글. 기기 연동 창에서 연다.
  function openList() {
    const rows = state.recent.map((e, i) => {
      const what = e.act ? ACTS[e.act] : !e.field ? '새로 만듦' : e.use === 'phone' ? '핸드폰 글로 바꿈' : e.use ? 'PC 글 그대로 둠' : '';
      const body = `<span class="ph-name">${esc(label(e))}</span><span class="ph-sub">${[e.field === 'content' ? '답변' : fieldName(e), what, fmtTime(e.t)].filter(Boolean).map(esc).join(' · ')}</span>`;
      return `<li>${e.field ? `<button data-row="${i}">${body}</button>` : `<a href="${link(e)}">${body}</a>`}</li>`;
    });
    openModal(`<div class="modal-head"><h3>핸드폰에서 고친 글</h3><button class="icon-btn" data-act="modal-close" aria-label="닫기">✕</button></div>
      ${state.asks.length ? `<button class="btn primary ph-go">어느 글로 할지 고르기 · ${state.asks.length}개</button>` : ''}
      ${rows.length ? `<p class="f-hint">최근 2주 동안 들어온 글이에요. 누르면 고치기 전과 후를 볼 수 있어요.</p><ul class="ph-list">${rows.join('')}</ul>` : '<p class="muted">최근 2주 동안 핸드폰에서 고친 글이 없어요.</p>'}`);
    const modal = $('#modal-root .modal');
    modal.addEventListener('click', ev => {
      if (ev.target.closest('.ph-go')) return openPair(state.asks[0], { asks: true });
      if (ev.target.closest('a')) return closeModal();
      const row = ev.target.closest('[data-row]');
      if (row) openPair(state.recent[row.dataset.row], { back: true });
    });
  }

  // ---------- 새로 들어온 글 확인 ----------
  const key = e => e.id + ':' + e.field;
  const later = () => store.set(LATER, state.asks.map(key));
  function apply(next) {
    if (next.idle || (next.dataDir && next.dataDir !== S.dataDir)) return;
    state = next;
    notice();
  }
  const noticeText = compact => !state.asks.length ? '' : compact ? '핸드폰\n글 ' + state.asks.length : `핸드폰 글 고르기 ${state.asks.length}`;
  const button = compact => `<button class="btn upd-notice ph-notice ${compact ? 'compact' : ''}" data-act="phone-open"
    title="PC와 핸드폰에서 따로 고친 글이 있어요" ${state.asks.length ? '' : 'hidden'}>${noticeText(compact)}</button>`;
  function notice() {
    const el = $('.ph-notice');
    if (!el) return;
    el.hidden = !state.asks.length;
    el.textContent = noticeText(el.classList.contains('compact'));
  }

  // 들어온 글이 화면에 보인 뒤에만 알린 것으로 적는다. 글을 쓰는 중이라 미뤘으면 다음에 다시 한다.
  async function announce() {
    const last = Math.max(0, ...state.recent.map(e => e.t));
    if (last <= loaded || !await EditorSave.refreshFromServer(true)) return;
    loaded = last;
    const news = state.recent.filter(e => !e.use && e.t > store.get(SEEN + S.listFolderId, 0));
    if (!news.length) return;
    store.set(SEEN + S.listFolderId, last);
    const places = [...new Set(news.map(label))], only = act => news.every(e => e.act === act);
    const what = only('trash') ? '핸드폰에서 버린 글을 휴지통으로 옮겼습니다' : only('stayed') ? '핸드폰에서 버렸지만 PC에서 고치거나 제출한 글이라 그대로 두었습니다'
      : '핸드폰에서 고친 글이 들어왔습니다';
    toast(places.length > 1 ? `${what} · ${places.length}곳` : `${what} · ${places[0]}`);
  }
  // 고를 글이 새로 생기면 한 번 열어 준다. 쓰는 중이거나 나중에 고르기로 했으면 왼쪽 메뉴에서 연다.
  function prompt() {
    const known = store.get(LATER, []), fresh = state.asks.find(e => !known.includes(key(e)));
    if (!fresh || $('#modal-root').children.length || EditorSave.busyTyping(3000)) return;
    later();
    openPair(fresh, { asks: true });
  }
  async function check() {
    clearTimeout(timer);
    if (!checking && S.sync?.on && S.serverRevision && !syWall && document.hasFocus() && Date.now() - active < AWAY) {
      checking = true;
      try {
        apply(await api('GET', '/phone'));
        await announce();
        prompt();
      } catch { /* 서버가 잠깐 꺼져 있으면 다음에 다시 */ }
      checking = false;
    }
    timer = setTimeout(check, EVERY);
  }
  function wake() {
    const slept = Date.now() - active > AWAY;
    active = Date.now();
    if (slept) check();
  }
  for (const type of ['keydown', 'pointerdown']) document.addEventListener(type, wake, true);
  window.addEventListener('focus', () => { active = Date.now(); clearTimeout(timer); timer = setTimeout(check, 1000); });

  ACTIONS['phone-open'] = () => state.asks.length ? openPair(state.asks[0], { asks: true }) : openList();
  return Object.freeze({
    start: check, button, openList,
    // 저장하는 사이 핸드폰 글이 들어왔다. 쓰던 손이 잠깐 멈추면 불러온다. 계속 쓰면 다음 저장 때 다시 온다.
    merged: () => { loaded = -1; clearTimeout(timer); timer = setTimeout(check, 1600); },
    // 기기 연동 창에 넣는 한 줄
    get summary() {
      const n = new Set(state.recent.map(label)).size;
      return { unread: state.unread, text: state.asks.length ? `고를 글 ${state.asks.length}개` : n ? `최근 2주 동안 ${n}곳` : '' };
    },
  });
})();
