'use strict';
// ---------- 새로워진 점 ----------
// 내용은 changes.json에 적는다. 릴리스 설명도 같은 파일로 만든다 (packaging/release-notes.js).
const WhatsNew = (() => {
  const SEEN = 'whatsNewSeen';
  const parts = v => String(v).split('.').map(Number);
  function newer(a, b) {
    const x = parts(a), y = parts(b), i = x.findIndex((n, k) => n !== y[k]);
    return i >= 0 && x[i] > y[i];
  }

  // 마지막으로 본 버전 다음부터 지금 버전까지. 기록이 없으면(이 기능이 없던 버전에서 옴) 지금 버전만 고른다.
  function unseen(list, seen, current) {
    return list.filter(c => !newer(c.version, current) && (seen ? newer(c.version, seen) : c.version === current));
  }

  async function load() {
    const res = await fetch('/changes.json');
    if (!res.ok) throw new Error('새로워진 점을 불러오지 못했습니다.');
    return (await res.json()).filter(c => !newer(c.version, APP_VERSION));
  }

  const items = c => c.items.map(i => `<li><b>${esc(i.title)}</b><span>${esc(i.text)}</span></li>`).join('');

  function open(list, fresh) {
    if (!list.length) return toast('표시할 변경 내역이 없습니다.');
    const versions = new Map(list.map(c => [c.version, c]));
    const recent = new Set(fresh);
    const options = list.map(c => {
      const suffix = c.version === APP_VERSION ? ' (현재)' : recent.has(c) ? ' (새 소식)' : '';
      return opt(c.version, c.version + suffix, list[0].version);
    });
    openModal(`
      <div class="wn-top">
        <button class="wn-kongi" type="button" data-act="play-kongi" aria-label="콩이와 놀기"><jaso-kongi scene="mirror" aria-hidden="true"></jaso-kongi></button>
        <h3>자소서랍이 새로워졌어요</h3>
      </div>
      <label class="wn-picker">버전별 변경 내역
        <select id="wn-version" aria-controls="wn-items">${options.join('')}</select>
      </label>
      <ul class="wn-list" id="wn-items" aria-live="polite">${items(list[0])}</ul>
      <div class="modal-foot"><span class="grow"></span><button class="btn primary" data-act="modal-close">확인</button></div>`);
    // 버전을 바꿔도 창과 콩이, 선택 칸의 포커스는 유지한다.
    $('#wn-version').addEventListener('change', e => {
      const selected = versions.get(e.target.value);
      if (selected) $('#wn-items').innerHTML = items(selected);
    });
  }

  // 업데이트한 뒤 처음 열었을 때 한 번만 띄운다. 처음 설치한 사람에게는 띄우지 않는다.
  async function showAfterUpdate() {
    const seen = store.get(SEEN, null);
    if (seen === APP_VERSION) return;
    const returning = seen || S.projects.length || store.get('prefs', null);
    if (!returning) return store.set(SEEN, APP_VERSION);
    let list;
    try { list = await load(); } catch { return; } // 다음에 열 때 다시 시도
    // 복구·업데이트·기기 연동 안내가 먼저다. 그때는 다음에 열 때 보여 준다.
    if ($('#modal-root').children.length || $('.sywall')) return;
    const fresh = unseen(list, seen, APP_VERSION);
    if (store.get(SEEN, null) === APP_VERSION) return;
    store.set(SEEN, APP_VERSION);
    if (fresh.length) open(list, fresh);
  }

  ACTIONS['whats-new'] = async () => {
    try {
      const list = await load();
      if (!$('#modal-root').children.length) open(list, unseen(list, null, APP_VERSION));
    } catch (e) { toast(e instanceof TypeError ? '자소서랍 서버에 연결하지 못했습니다.' : e.message, 'error'); }
  };

  return { showAfterUpdate, unseen };
})();
