'use strict';

// 새 항목은 이 브라우저의 데이터 폴더별 임시본에만 쓴다. 목록 저장·검색·내보내기와 분리한다.
const LibraryDrafts = (() => {
  const entries = new Map();
  const prefix = () => 'jaso-library:' + encodeURIComponent(S.dataDir) + ':';
  const currentId = () => S.route.sid || S.route.mid;
  const get = id => entries.get(id)?.type === S.route.view ? entries.get(id).item : undefined;

  function start(type, item, link) {
    item.draft = true;
    entries.set(item.id, { type, item, link, filled: false });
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
          || key !== prefix() + item.id || S[type].some(x => x.id === item.id)) continue;
        entries.set(item.id, { type, item, link, filled: true });
      } catch { /* 읽지 못한 임시본은 원본 그대로 둔다. */ }
    }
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
        const title = item.name || item.title || (type === 'specs' ? specKindLabel(item.kind) : item.notes || '새 소재');
        return `<a href="#/${type}/${item.id}"><span>${esc(title)}</span><small>${fmtTime(item.updatedAt)}</small></a>`;
      }).join('')}</details>`;
  }

  function status(entry) {
    if (entry.saving) return '저장 중…';
    if (entry.failed) return '임시저장 실패 · 창을 닫지 마세요';
    return entry.filled ? '이 브라우저에 임시저장됨' : entry.type === 'specs' ? '새 항목' : '새 소재';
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
    refresh(entry);
  }

  function remove(id) {
    entries.delete(id);
    try { localStorage.removeItem(prefix() + id); }
    catch { toast('브라우저의 임시본을 지우지 못했습니다.', 'error'); }
  }

  async function save() {
    const id = currentId(), entry = entries.get(id);
    if (!entry?.filled || entry.saving) return;
    const { type, item, link } = entry;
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
    if (type === 'materials' && link) {
      const p = findProject(link.pid), q = p?.questions.find(q => q.id === link.qid);
      if (q && !q.materialIds.includes(id)) { q.materialIds.push(id); markDirty(p); }
    }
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
  return { start, load, get, leaveBlank, update, menu, controls, save };
})();
