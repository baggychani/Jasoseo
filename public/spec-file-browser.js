'use strict';

// 자격·스펙의 파일 모음 전용 화면. 개별 항목과 파일 목록 캐시 및 다운로드·미리보기 도구를 공유한다.
const renderSpecFilesView = (() => {
  const state = { sel: new Set(), cur: null, query: '', kind: '' };
  const fileKey = (id, name) => `${id}/${name}`;

  const { specFileUrl, specFileSrc, specThumbSrc, specViewerHtml, saveSpecFile, DL_I } = SpecFiles;

  // 분류 순서 → 항목(목록과 같은 순서) → 파일
  function allFiles() {
    const out = [];
    for (const k of Object.keys(SPEC_KINDS)) {
      for (const x of specSorted(liveItems('specs').filter((y) => specKindOf(y) === k))) {
        for (const f of SpecFiles.cached(x.id) || []) out.push({ x, f, key: fileKey(x.id, f.name) });
      }
    }
    return out;
  }

  const currentFile = (all = allFiles()) => all.find(y => y.key === state.cur);

  function visibleFiles(all = allFiles()) {
    const { query, kind } = state;
    const words = query.toLowerCase().trim().split(/\s+/).filter(Boolean);
    return all.filter(({ x, f }) => {
      const hay = `${f.name} ${x.name || ''} ${x.language || ''} ${specKind(x).label}`.toLowerCase();
      return (!kind || specKindOf(x) === kind) && words.every((w) => hay.includes(w));
    });
  }

  function thumbnailHtml(x, f) {
    if (/\.pdf$/i.test(f.name)) return `<img src="${specThumbSrc(x.id, f)}" alt="" decoding="async" data-ext="PDF">`;
    if (IMG_EXT.test(f.name)) return `<img src="${specFileSrc(x.id, f)}" alt="" decoding="async">`;
    return `<span class="fc-ext t-${esc(fileExt(f.name).toLowerCase())}">${esc(fileExt(f.name))}</span>`;
  }

  async function render(el) {
    const missing = SpecFiles.missing();
    if (missing.length) {
      // 금방 끝나면 보던 화면에서 바로 넘어가고, 늦어질 때만 안내를 띄운다.
      el.inert = true;
      const late = setTimeout(() => {
        if (el.isConnected && S.route.sid === SPEC_FILES_SID) el.innerHTML = '<p class="loading" role="status">파일 목록을 불러오는 중…</p>';
      }, 400);
      await Promise.allSettled(missing.map(id => SpecFiles.readList(id)));
      clearTimeout(late);
      el.inert = false;
      if (!el.isConnected || S.route.view !== 'specs' || S.route.sid !== SPEC_FILES_SID) return;
    }
    const all = allFiles();
    const available = new Set(all.map((a) => a.key));
    const failed = SpecFiles.missing().length > 0;
    if (!failed) {
      for (const key of state.sel) if (!available.has(key)) state.sel.delete(key);
    }
    const kinds = new Set(all.map(({ x }) => specKindOf(x)));
    if (!kinds.has(state.kind)) state.kind = '';
    el.innerHTML = `<div class="fb">
      <header class="fb-head">
        <div><h2>파일 모음</h2><p>증빙 파일 ${fmt(all.length)}개</p></div>
      </header>
      ${failed ? '<div class="fb-error" role="status">일부 파일 목록을 불러오지 못했습니다. <button class="link-btn" data-act="fb-retry">다시 시도</button></div>' : ''}
      <div class="fb-list">
        <div class="fb-filters" ${!all.length ? 'hidden' : ''}>
          <input id="fb-query" type="search" placeholder="파일명, 자격·스펙 검색" aria-label="파일 검색" value="${esc(state.query)}">
          <select id="fb-kind" aria-label="파일 분류">
            ${opt('', '모든 분류', state.kind)}
            ${Object.entries(SPEC_KINDS).filter(([k]) => kinds.has(k)).map(([k, d]) => opt(k, d.label, state.kind)).join('')}
          </select>
        </div>
        <div class="fb-bar">
          <label class="fb-all"><input type="checkbox" id="fb-all"><span id="fb-scope">전체 선택</span></label>
          <span id="fb-count" class="muted small" aria-live="polite"></span>
          <button class="btn primary small fb-save" data-act="fb-save" disabled>${DL_I}<span id="fb-save-t">선택 저장</span></button>
        </div>
        <div class="fb-rows"></div>
      </div>
      <aside class="fb-view" id="fb-view" aria-label="파일 미리보기"></aside>
    </div>`;
    $('#fb-query', el).addEventListener('input', e => {
      state.query = e.target.value;
      renderRows();
    });
    $('.fb', el).addEventListener('change', onChange);
    renderRows(all);
  }

  function renderRows(all = allFiles()) {
    const rows = $('.fb-rows');
    if (!rows) return;
    const visible = visibleFiles(all);
    if (!visible.some((a) => a.key === state.cur)) state.cur = visible[0]?.key || null;
    rows.innerHTML = visible.length ? Object.entries(SPEC_KINDS).map(([kind, d]) => {
      const group = visible.filter(({ x }) => specKindOf(x) === kind);
      if (!group.length) return '';
      return `<section class="fb-group"><h3 class="fb-group-title">${kindIcon(kind, 'sm')}${esc(d.label)} <span>${group.length}</span></h3>
        ${group.map(({ x, f, key }) => `
          <div class="fb-row ${key === state.cur ? 'cur' : ''}" data-key="${esc(key)}">
            <input type="checkbox" class="fb-check" data-key="${esc(key)}" aria-label="${esc(x.name || '미지정 항목')} · ${esc(f.name)} 선택">
            <button type="button" class="fb-pick" data-act="fb-pick" data-key="${esc(key)}" aria-pressed="${key === state.cur}">
              <span class="fb-thumb">${thumbnailHtml(x, f)}</span>
              <span class="fb-t">
                <span class="fb-name" title="${esc(f.name)}">${esc(f.name)}</span>
                <span class="fb-meta"><span>${esc(x.name || '(이름 없음)')}</span><span>${esc(fileExt(f.name))} · ${fmtSize(f.size)}</span></span>
              </span>
            </button>
          </div>`).join('')}
      </section>`;
    }).join('') : `<p class="fb-empty">${all.length ? '검색 조건에 맞는 파일이 없습니다.' : '항목에 첨부한 증빙 파일이 여기에 표시됩니다.'}</p>`;
    updateToolbar(all, visible);
    renderPreview(all);
  }

  function updateToolbar(all = allFiles(), visible = visibleFiles(all)) {
    const sel = state.sel, n = all.filter((a) => sel.has(a.key)).length;
    const checked = visible.filter((a) => sel.has(a.key)).length;
    const box = $('#fb-all');
    if (box) {
      box.checked = checked > 0 && checked === visible.length;
      box.indeterminate = checked > 0 && checked < visible.length;
      box.disabled = !visible.length;
    }
    const scope = $('#fb-scope');
    if (scope) scope.textContent = state.query.trim() || state.kind ? '검색 결과 선택' : '전체 선택';
    const c = $('#fb-count');
    if (c) c.textContent = n ? `${n}개 선택` : '';
    const b = $('.fb-save');
    if (b) b.disabled = !n;
    const t = $('#fb-save-t');
    if (t) t.textContent = n ? `${n}개 저장` : '선택 저장';
    for (const r of $$('.fb-row')) {
      const on = state.sel.has(r.dataset.key);
      r.classList.toggle('sel', on);
      const cb = $('.fb-check', r);
      if (cb) cb.checked = on;
    }
  }

  // 선택한 문서가 그대로면 검색·필터 변경으로 페이지나 미리보기를 초기화하지 않는다.
  function renderPreview(all = allFiles()) {
    const v = $('#fb-view');
    const a = currentFile(all);
    if (!v) return;
    if (!a) { v.hidden = true; delete v.dataset.preview; v.replaceChildren(); return; }
    const { x, f } = a, src = specFileSrc(x.id, f);
    if (v.dataset.preview === src) return;
    v.dataset.preview = src;
    v.hidden = false;
    const body = /\.pdf$/i.test(f.name) ? `<jasoseorap-pdf class="fbv-stage" data-poster="${specThumbSrc(x.id, f)}" data-src="${src}" data-name="${esc(f.name)}"></jasoseorap-pdf>`
      : IMG_EXT.test(f.name) ? `<div class="fbv-media"><img src="${src}" alt="${esc(f.name)}"></div>`
      : VIEW_EXT.test(f.name) ? `<div class="fbv-stage"><iframe src="${src}" title="${esc(f.name)}"></iframe></div>`
      : `<div class="fbv-none"><span class="fc-ext t-${esc(fileExt(f.name).toLowerCase())}">${esc(fileExt(f.name))}</span><button class="btn small" data-act="fb-open">PC 프로그램으로 열기</button></div>`;
    v.innerHTML = `
      <div class="fbv-head">
        <div class="fbv-t">
          <b title="${esc(f.name)}">${esc(f.name)}</b>
          <div class="fbv-meta">
            <a class="fbv-owner" href="#/specs/${esc(x.id)}">${kindIcon(specKindOf(x), 'sm')}<span>${esc(x.name || '(이름 없음)')}</span></a>
            <span>${esc(fileExt(f.name))} · ${fmtSize(f.size)}</span>
          </div>
        </div>
      </div>
      <div class="fbv-body">${body}</div>
      <div class="fbv-foot">
        ${VIEW_EXT.test(f.name) ? '<button class="btn small" data-act="fb-zoom">크게 보기</button>' : ''}
        <button class="btn small fm-dl" data-act="fb-download">${DL_I}다운로드</button>
      </div>`;
  }

  function pick(key) {
    if (!key || key === state.cur) return;
    state.cur = key;
    for (const r of $$('.fb-row')) {
      const active = r.dataset.key === key;
      r.classList.toggle('cur', active);
      $('.fb-pick', r).setAttribute('aria-pressed', String(active));
    }
    $(`.fb-row[data-key="${CSS.escape(key)}"]`)?.scrollIntoView({ block: 'nearest' });
    renderPreview();
  }

  // 골라 둔 파일을 폴더 하나에 한꺼번에 저장 (폴더 고르는 창). 같은 이름이 이미 있으면 '이름 (2)'
  async function saveSelection() {
    const picks = allFiles().filter((a) => state.sel.has(a.key));
    if (!picks.length) return;
    if (picks.length === 1) return saveSpecFile(picks[0].x.id, picks[0].f.name);
    if (window.showDirectoryPicker) {
      let dir = null;
      try { dir = await window.showDirectoryPicker({ mode: 'readwrite' }); } catch (e) { if (e.name === 'AbortError') return; }
      if (dir) {
        const exists = async name => {
          try { await dir.getFileHandle(name); return true; }
          catch (err) {
            if (err.name === 'NotFoundError') return false;
            if (err.name === 'TypeMismatchError') return true;
            throw err;
          }
        };
        const written = new Set();
        let ok = 0;
        for (const { x, f } of picks) {
          const ext = (f.name.match(/\.[^.]+$/) || [''])[0], base = f.name.slice(0, f.name.length - ext.length);
          let name = f.name;
          try {
            for (let i = 2; written.has(name) || await exists(name); i++) name = `${base} (${i})${ext}`;
            const r = await fetch(specFileUrl(x.id, f.name));
            if (!r.ok) throw new Error(`HTTP ${r.status}`);
            const w = await (await dir.getFileHandle(name, { create: true })).createWritable();
            await r.body.pipeTo(w);
            written.add(name);
            ok++;
          } catch (e) { toast(`${f.name}: 저장하지 못했습니다 — ${e.message}`, 'error'); }
        }
        if (ok) toast(`'${dir.name}' 폴더에 ${ok}개를 저장했습니다`);
        return;
      }
    }
    for (const { x, f } of picks) { // 폴더 고르는 창이 없는 브라우저: 하나씩 기본 다운로드
      const a = Object.assign(document.createElement('a'), { href: specFileUrl(x.id, f.name) + '?download=1', download: f.name });
      document.body.appendChild(a); a.click(); a.remove();
      await new Promise((r) => setTimeout(r, 250));
    }
  }

  Object.assign(ACTIONS, {
    'fb-pick': (el) => pick(el.dataset.key),
    'fb-retry': () => render($('#spec-detail')),
    'fb-save': () => saveSelection(),
    'fb-zoom': () => {
      const a = currentFile();
      if (a) openModal(specViewerHtml(a.x.id, a.f.name), { wide: true });
    },
    'fb-download': () => {
      const a = currentFile();
      if (a) saveSpecFile(a.x.id, a.f.name);
    },
    'fb-open': () => {
      const a = currentFile();
      if (a) api('POST', `/specs/${encodeURIComponent(a.x.id)}/files/${encodeURIComponent(a.f.name)}/open`, {}).catch((err) => toast('열지 못했습니다: ' + err.message, 'error'));
    },
  });

  function onChange(e) {
    const el = e.target;
    if (el.classList?.contains('fb-check')) {
      if (el.checked) state.sel.add(el.dataset.key); else state.sel.delete(el.dataset.key);
      updateToolbar();
    } else if (el.id === 'fb-all') {
      for (const { key } of visibleFiles()) {
        if (el.checked) state.sel.add(key); else state.sel.delete(key);
      }
      updateToolbar();
    } else if (el.id === 'fb-kind') {
      state.kind = el.value;
      renderRows();
    }
  }

  // ↑↓로 목록 옮겨 다니기, 스페이스로 고르기
  document.addEventListener('keydown', (e) => {
    if (S.route.view !== 'specs' || S.route.sid !== SPEC_FILES_SID || $('#modal-root').children.length) return;
    if (e.target.closest?.('input:not(.fb-check), textarea, select, [contenteditable]')) return;
    const keys = visibleFiles().map((a) => a.key);
    const i = keys.indexOf(state.cur);
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const next = keys[Math.max(0, Math.min(keys.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1)))];
      if (next) {
        pick(next);
        $(`.fb-pick[data-key="${CSS.escape(next)}"]`)?.focus();
      }
    } else if (e.key === ' ' && i >= 0 && !e.target.closest?.('button:not(.fb-pick), input, a, summary')) {
      e.preventDefault();
      const sel = state.sel;
      if (sel.has(keys[i])) sel.delete(keys[i]); else sel.add(keys[i]);
      updateToolbar();
    }
  });

  return render;
})();
