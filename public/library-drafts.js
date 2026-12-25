'use strict';

// 새 항목은 이 브라우저의 데이터 폴더별 임시본에 먼저 쓴다.
// 스펙은 '저장'을 눌러야 목록에 들어가고, 소재는 쓰기 시작하면 저절로 들어간다.
const LibraryDrafts = (() => {
  const entries = new Map();
  const prefix = () => 'jaso-library:' + encodeURIComponent(S.dataDir) + ':';
  const currentId = () => S.route.sid || S.route.mid;
  const get = id => entries.get(id)?.type === S.route.view ? entries.get(id).item : undefined;

  function start(type, item, link) {
    item.draft = true;
    entries.set(item.id, { type, item, link, filled: false });
  }

  // 옮긴 직후 창이 닫혀 원본도 남았다면, 이미 옮겨 둔 대화 앞부분은 다시 붙이지 않는다.
  function mergeChat(before, current) {
    let same = 0;
    while (same < before.length && same < current.length &&
      JSON.stringify(before[same]) === JSON.stringify(current[same])) same++;
    return JSON.stringify(before.concat(current.slice(same)));
  }

  // 1.4.1에서 바뀐 설치본의 자료 폴더만 대상으로 한다. 다른 폴더의 초안과 대화를 섞지 않는다.
  // previousDir는 이름을 바꾸기 전의 연동 폴더로, 같은 폴더임을 서버가 식별 번호로 확인한 경로다.
  function adoptOldFolder(previousDir) {
    for (const old of [S.dataDir.replace(/([\\/])Jasoseorab([\\/]data)$/, '$1Jasoseol$2'), previousDir]) {
      if (old && old !== S.dataDir) adoptFrom(old);
    }
  }
  function adoptFrom(old) {
    const from = encodeURIComponent(old), to = encodeURIComponent(S.dataDir);
    let keys;
    try { keys = Object.keys(localStorage); }
    catch { return; }
    for (const key of keys) {
      const [kind, folder, id, extra] = key.split(':');
      if (folder !== from || extra !== undefined || !['jaso-library', 'ai-chat', 'ai-scope'].includes(kind)) continue;
      try {
        const source = localStorage.getItem(key), value = JSON.parse(source);
        let next = key.replace(from, to), current = localStorage.getItem(next), result = source;
        if (kind === 'jaso-library') {
          if (!id || !['materials', 'specs'].includes(value?.type) || !value.item?.draft ||
              value.item.id !== id || !/^[a-z0-9]+$/.test(id)) continue;
          if (current !== null && current !== source) {
            // 양쪽에서 같은 초안을 다르게 고쳤으면 둘 다 남긴다. 재시도해도 같은 복구본을 찾는다.
            const copy = 'recovered' + id;
            if (copy.length > 64 || S[value.type].some(item => item.id === copy)) continue;
            next = prefix() + copy;
            current = localStorage.getItem(next);
            value.item.id = copy;
            result = JSON.stringify(value);
            if (current !== null && current !== result) continue;
          }
        } else if (kind === 'ai-chat') {
          if (!id || !Array.isArray(value) || value.includes(null)) continue;
          if (current !== null) {
            const messages = JSON.parse(current);
            if (!Array.isArray(messages) || messages.includes(null)) continue;
            result = mergeChat(value, messages);
          }
        } else {
          if (id !== undefined || typeof value !== 'string') continue;
          if (current !== null) {
            if (typeof JSON.parse(current) !== 'string') continue;
            result = current; // 새 폴더에서 직접 고른 전송 범위를 우선한다.
          }
        }
        if (current !== result) localStorage.setItem(next, result);
        if (localStorage.getItem(next) === result && localStorage.getItem(key) === source) localStorage.removeItem(key);
      } catch { /* 읽거나 저장하지 못한 기록만 남겨 두고 다음 항목을 옮긴다. */ }
    }
  }

  function load() {
    entries.clear();
    let keys;
    try { keys = Object.keys(localStorage).filter(k => k.startsWith(prefix())); }
    catch { return; }
    for (const key of keys) {
      try {
        const { type, item, link } = JSON.parse(localStorage.getItem(key));
        if (!['specs', 'materials'].includes(type) || !item?.draft || !/^[a-z0-9]+$/.test(item.id)
          || key !== prefix() + item.id) continue;
        const index = S[type].findIndex(x => x.id === item.id);
        if (index >= 0) {
          // 저장은 됐는데 창이 닫혀 남은 임시본. 그대로 두면 그 항목을 지운 뒤에 되살아난다. 더 쓴 글이 있을 때만 이어받는다.
          if (type === 'materials' && item.updatedAt > (S[type][index].updatedAt || 0)) {
            delete item.draft;
            S[type][index] = item;
            markListDirty(type);
            if (link) attach(item.id, link);
          } else localStorage.removeItem(key); // 이어받은 글은 저장된 것을 다음에 확인하고 치운다
          continue;
        }
        entries.set(item.id, { type, item, link, filled: true });
      } catch { /* 읽지 못한 임시본은 원본 그대로 둔다. */ }
    }
  }

  // 아직 목록에 없는 소재를 바로 저장한다. 지난번에 못 한 저장도 앱을 열 때 이어서 한다.
  async function resume() {
    const waiting = () => [...entries.values()].filter(e => e.type === 'materials' && e.filled);
    await Promise.all(waiting().map(autosave));
    if (waiting().length) throw new Error('소재를 저장하지 못했습니다.');
  }

  function leaveBlank() {
    for (const [id, entry] of entries) {
      if (!entry.filled && !entry.saving && id !== currentId()) entries.delete(id);
    }
  }

  function menu(type) {
    const items = [...entries.values()].filter(e => e.type === type && e.filled && e.item.id !== currentId())
      .sort((a, b) => b.item.updatedAt - a.item.updatedAt);
    if (!items.length) return '';
    return `<details class="library-resume"><summary>임시저장 <b>${items.length}</b></summary>
      ${items.map(({ item }) => {
        const title = item.name || specKindLabel(item.kind);
        return `<a href="#/${type}/${item.id}"><span>${esc(title)}</span><small>${fmtTime(item.updatedAt)}</small></a>`;
      }).join('')}</details>`;
  }

  const notice = item => entries.get(item.id)?.unsaved
    ? '<p class="mat-unsaved" role="status">저장하지 못했습니다. 다시 시도하고 있습니다.</p>' : '';

  function status(entry) {
    if (entry.saving) return '저장 중…';
    if (entry.failed) return '임시저장 실패 · 창을 닫지 마세요';
    return entry.filled ? '이 브라우저에 임시저장됨' : '새 항목';
  }

  function controls(item) {
    const entry = entries.get(item.id);
    return `<div class="library-actions">
      <span class="small muted" role="status">${status(entry)}</span>
      <button type="button" class="btn ghost small" data-act="library-discard" ${entry.filled ? '' : 'hidden'}>초안 버리기</button>
      <a href="#/${entry.type}" class="btn ghost small">닫기</a>
      <button type="button" class="btn primary small" data-act="library-save" ${entry.filled && !entry.saving ? '' : 'disabled'}>저장</button>
    </div>`;
  }

  function refresh(entry) {
    const bar = $('.library-actions');
    if (!bar || currentId() !== entry.item.id) return;
    const label = $('[role="status"]', bar);
    if (label.textContent !== status(entry)) label.textContent = status(entry);
    $('[data-act="library-discard"]', bar).hidden = !entry.filled;
    $('[data-act="library-save"]', bar).disabled = !entry.filled || !!entry.saving;
    bar.inert = !!entry.saving;
    $('.mat-form', bar.parentElement).inert = !!entry.saving;
  }

  function update(item, filled) {
    const entry = entries.get(item.id);
    if (!entry) return;
    entry.filled = filled;
    const key = prefix() + item.id;
    try {
      if (filled) localStorage.setItem(key, JSON.stringify({ type: entry.type, item, link: entry.link }));
      else localStorage.removeItem(key);
      entry.failed = false;
    } catch { entry.failed = true; }
    if (entry.type === 'materials') {
      clearTimeout(entry.timer);
      if (filled) entry.timer = setTimeout(autosave, 800, entry);
    } else refresh(entry);
  }

  // 쓰는 중에도 입력칸이 바뀌지 않도록, 편집기가 잡고 있는 객체를 그대로 목록에 넣는다.
  function autosave(entry) {
    clearTimeout(entry.timer);
    if (entry.saving) return entry.saving;
    if (!entry.filled || entries.get(entry.item.id) !== entry) return;
    return entry.saving = adopt(entry).finally(() => { entry.saving = null; });
  }

  async function adopt(entry) {
    const { type, item, link } = entry, { id } = item;
    const sent = { ...item };
    delete sent.draft;
    try {
      if (!S[type].some(x => x.id === id)) await EditorSave.insertListItem(type, sent);
    } catch {
      entry.timer = setTimeout(autosave, 5000, entry);
      if (!entry.unsaved) { entry.unsaved = true; materialSaved(item); }
      return;
    }
    const index = S[type].findIndex(x => x.id === id), stored = S[type][index];
    delete item.draft;
    S[type][index] = item;
    // 저장 요청이 오가는 사이에 더 쓴 글은 평소의 자동 저장이 이어받는다.
    if (JSON.stringify(stored) !== JSON.stringify(item) && markListDirty(type) === false) {
      entries.delete(id); // 목록 임시본을 쓰지 못하면 원래 글의 브라우저 사본을 남긴다.
    } else remove(id);
    if (link) attach(id, link);
    renderNav();
    materialSaved(item);
  }

  // 파일은 목록에 있는 소재에만 올릴 수 있다. 빈 글에 사진부터 넣어도 먼저 저장한다.
  async function ensure(item) {
    const entry = entries.get(item.id);
    if (!entry) return;
    update(item, true);
    await autosave(entry);
    if (item.draft) throw new Error('소재를 저장하지 못했습니다.');
  }

  function attach(id, link) {
    const p = findProject(link.pid), q = p?.questions.find(q => q.id === link.qid);
    if (q && !q.materialIds.includes(id)) { q.materialIds.push(id); markDirty(p); }
  }

  function remove(id) {
    entries.delete(id);
    try { localStorage.removeItem(prefix() + id); }
    catch { toast('브라우저의 임시본을 지우지 못했습니다.', 'error'); }
  }

  async function save() {
    const id = currentId(), entry = entries.get(id);
    if (!entry?.filled || entry.saving) return;
    const { type, item } = entry;
    const saved = { ...item, updatedAt: Date.now() };
    delete saved.draft;
    entry.saving = true;
    refresh(entry);
    try {
      await EditorSave.insertListItem(type, saved);
    } catch (e) {
      entry.saving = false;
      refresh(entry);
      toast(e.status === 409 ? '다른 창에서 목록이 바뀌었습니다. 새로고침 후 초안을 다시 저장해 주세요.' : '저장하지 못했습니다. ' + e.message, 'error');
      return;
    }
    remove(id);
    if (S.route.view === type) render();
    else renderNav();
    toast('저장했습니다');
    return saved;
  }

  ACTIONS['library-save'] = save;
  ACTIONS['library-discard'] = () => {
    const id = currentId(), entry = entries.get(id);
    if (!entry || entry.saving || !confirm('작성 중인 초안을 버릴까요?')) return;
    remove(id);
    location.hash = '#/' + entry.type;
  };
  window.addEventListener('beforeunload', e => {
    if ([...entries.values()].some(x => x.failed || x.saving)) { e.preventDefault(); e.returnValue = ''; }
  });
  return { start, adoptOldFolder, load, resume, get, leaveBlank, update, menu, controls, notice, ensure, save };
})();
