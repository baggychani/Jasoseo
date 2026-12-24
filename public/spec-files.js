'use strict';

const SpecFiles = (() => {
  // ---------- 파일 (files/spec_<id>/) ----------
  const specFileUrl = (id, name) => `/api/specs/${encodeURIComponent(id)}/files/${encodeURIComponent(name)}`;

  const DL_I = '<svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M8 2.5v8M4.9 7.4 8 10.5l3.1-3.1M2.8 11v1a1.5 1.5 0 0 0 1.5 1.5h7.4a1.5 1.5 0 0 0 1.5-1.5v-1"/></svg>';
  // ?v=수정 시각 → 브라우저가 한 번 받은 미리보기를 다시 받지 않음 (server.js serveFile)
  const fileVersion = f => [f.t, f.changed, f.size].map(n => (n || 0).toString(36)).join('-');
  const specFileSrc = (id, f) => `${specFileUrl(id, f.name)}?v=${fileVersion(f)}`;
  // PDF 첫 페이지 그림 (서버가 한 번 만들어 둠: server.js serveThumb · thumbs.ps1)
  const specThumbSrc = (id, f) => `/api/specs/${encodeURIComponent(id)}/thumb/${encodeURIComponent(f.name)}?v=${fileVersion(f)}`;

  // 목록 사전 로드와 상세 화면, 파일 모음이 이미 진행 중인 읽기를 공유한다.
  // 업로드·삭제 뒤에는 이전 요청이 늦게 도착해도 새 목록을 덮어쓰지 않는다.
  const lists = new Map();
  const pending = new Map();
  const missing = () => Object.keys(S.specFiles).filter(id => !lists.has(id));

  let versions = {};
  function setCounts(counts = {}, nextVersions = {}) {
    let changed = false;
    for (const id of new Set([...Object.keys(S.specFiles), ...Object.keys(counts)])) {
      if (S.specFiles[id] === counts[id] && versions[id] === nextVersions[id]) continue;
      lists.delete(id);
      pending.delete(id);
      changed = true;
    }
    versions = nextVersions;
    S.specFiles = counts;
    return changed;
  }

  function readList(id, fresh = false) {
    if (!fresh && pending.has(id)) return pending.get(id);
    const request = api('GET', `/specs/${encodeURIComponent(id)}/files`).then(list => {
      if (pending.get(id) !== request) return null;
      lists.set(id, list);
      if (list.length) S.specFiles[id] = list.length;
      else delete S.specFiles[id];
      return list;
    }).finally(() => {
      if (pending.get(id) === request) pending.delete(id);
    });
    pending.set(id, request);
    return request;
  }

  // 미리보기는 한 항목씩, 파일 모음으로 직접 이동한 경우에는 목록을 병렬로 읽는다.
  async function prefetch() {
    for (const id of missing()) {
      if (S.route.view !== 'specs' || S.route.sid === SPEC_FILES_SID) break;
      if (lists.has(id)) continue;
      let list;
      try { list = await readList(id); } catch { continue; }
      for (const f of list || []) {
        const src = /\.pdf$/i.test(f.name) ? specThumbSrc(id, f) : IMG_EXT.test(f.name) ? specFileSrc(id, f) : '';
        if (!src) continue;
        const im = new Image();
        im.decoding = 'async';
        im.src = src;
      }
    }
  }

  function renderSpecFiles(id, list) {
    const el = $('#spec-files');
    if (!el || curSpec()?.id !== id) return;
    const sig = id + '|' + (list ? list.map((f) => `${f.name}:${fileVersion(f)}`).join('/') : 'loading');
    if (el.dataset.sig === sig) return; // 똑같으면 손대지 않음 (PDF 미리보기를 다시 띄우지 않게)
    el.dataset.sig = sig;
    const count = list?.length ?? S.specFiles[id] ?? 0;
    const n = $('#spec-fcount');
    if (n) n.textContent = count || '';
    const extract = $('[data-act="spec-extract"]');
    if (extract) extract.hidden = !list?.some(SpecExtract.supported);
    if (!count) {
      el.innerHTML = `<button class="drop big" data-act="spec-file-pick">
        <span class="drop-ic">${UPLOAD_I}</span>
        <b>${curSpec().draft ? '저장 후 파일 올리기' : '원본 파일 올리기'}</b>
        <span>PDF · 이미지 · 한글 · 워드</span>
      </button>`;
      return;
    }
    // 파일 추가는 처음부터 제자리에 둔다. 목록이 도착해도 버튼과 키보드 포커스는 유지한다.
    let cards = $('.fc-items', el);
    if (!cards) {
      el.innerHTML = `<div class="fgrid">
        <div class="fc-items"></div>
        <button class="fcard fc-add" data-act="spec-file-pick"><span class="drop-ic">${UPLOAD_I}</span><b>파일 추가</b></button>
      </div>`;
      cards = $('.fc-items', el);
    }
    if (!list) {
      cards.innerHTML = '<div class="fcard fc-skel late" aria-hidden="true"><div class="fc-prev"></div><div class="fc-foot"><i class="sk"></i></div></div>'.repeat(count);
      return;
    }
    cards.innerHTML = list.map((f) => {
      const src = specFileSrc(id, f), view = VIEW_EXT.test(f.name);
      const prev = IMG_EXT.test(f.name) ? `<img src="${src}" alt="" decoding="async">`
        : /\.pdf$/i.test(f.name) ? `<img class="fc-pdf" src="${specThumbSrc(id, f)}" alt="" decoding="async" data-ext="PDF">`
        : `<span class="fc-ext t-${esc(fileExt(f.name).toLowerCase())}">${esc(fileExt(f.name))}</span>`;
      return `<div class="fcard">
        <div class="fc-prev" role="button" tabindex="0" data-act="spec-file-view" data-name="${esc(f.name)}" title="${esc(f.name)}">
          ${prev}
          <span class="fc-zoom">${view ? '크게 보기' : 'PC에서 열기'}</span>
        </div>
        <div class="fc-foot">
          <span class="fc-t"><span class="fc-name" title="${esc(f.name)}">${esc(f.name)}</span><span class="fc-meta">${fmtSize(f.size)} · ${fmtTime(f.t)}</span></span>
          <button class="icon-btn" data-act="spec-file-download" data-name="${esc(f.name)}" title="다운로드" aria-label="다운로드">${DL_I}</button>
          ${AttachmentControls.remove('spec-file-delete', f.name)}
        </div>
      </div>`;
    }).join('');
    for (const im of $$('.fc-prev img', el)) if (im.complete) im.classList.add('ready');
    setTimeout(() => { for (const n of $$('.fc-prev iframe, .fc-prev img', el)) n.classList.add('ready'); }, 2000); // load를 못 받아도 결국 보이게
  }

  async function loadSpecFiles(id, fresh = false) {
    const x = S.specs.find(item => item.id === id) || LibraryDrafts.get(id);
    if (x?.draft) { renderSpecFiles(id, []); return; }
    renderSpecFiles(id, lists.get(id) || (S.specFiles[id] ? null : []));
    try {
      const list = await readList(id, fresh);
      if (list) renderSpecFiles(id, list);
    } catch (e) {
      const el = $('#spec-files');
      if (!el || curSpec()?.id !== id) return;
      if (lists.has(id)) { toast('파일 목록을 갱신하지 못했습니다: ' + e.message, 'error'); return; }
      el.dataset.sig = '';
      el.innerHTML = `<p class="muted small">파일 목록을 불러오지 못했습니다: ${esc(e.message)}</p>`;
    }
  }

  // 미리보기가 다 뜬 뒤에 보이게 (빈 흰 칸이 번쩍이지 않게)
  document.addEventListener('load', (e) => {
    if (e.target.matches?.('.fc-prev img')) e.target.classList.add('ready');
  }, true);
  // 미리보기 그림을 못 만들었으면 확장자 배지로
  document.addEventListener('error', (e) => {
    const im = e.target;
    if (!im.matches?.('.fc-prev img, .fb-thumb img')) return;
    const ext = im.dataset.ext || fileExt(im.closest('[data-name]')?.dataset.name || '');
    im.outerHTML = `<span class="fc-ext t-${esc(ext.toLowerCase())}">${esc(ext)}</span>`;
  }, true);

  // 다운로드: 저장할 곳·이름을 고르는 창을 띄움 (그 창을 못 쓰는 브라우저면 기본 다운로드)
  async function saveSpecFile(id, name) {
    const url = specFileUrl(id, name);
    if (window.showSaveFilePicker) {
      let h;
      try { h = await window.showSaveFilePicker({ suggestedName: name }); } catch (e) {
        if (e.name === 'AbortError') return;
        h = null;
      }
      if (h) {
        try {
          const r = await fetch(url);
          if (!r.ok) throw new Error(r.status === 404 ? '없는 파일' : `HTTP ${r.status}`);
          const w = await h.createWritable();
          await r.body.pipeTo(w);
          toast(`저장했습니다: ${h.name}`);
        } catch (e) {
          toast('저장하지 못했습니다: ' + e.message, 'error');
        }
        return;
      }
    }
    const a = Object.assign(document.createElement('a'), { href: url + '?download=1', download: name });
    document.body.appendChild(a);
    a.click();
    a.remove();
  }

  // 휴지통과 증빙 파일에 같은 읽기 전용 뷰어를 사용한다.
  function viewerBody(url, name) {
    return /\.pdf$/i.test(name) ? `<jasoseorap-pdf data-src="${esc(url)}" data-name="${esc(name)}"></jasoseorap-pdf>`
      : IMG_EXT.test(name) ? `<div class="fm-media"><img src="${url}" alt="${esc(name)}"></div>`
      : /\.(mp3|m4a)$/i.test(name) ? `<div class="fm-media"><audio src="${url}" controls></audio></div>`
      : /\.mp4$/i.test(name) ? `<div class="fm-media"><video src="${url}" controls></video></div>`
      : `<iframe src="${url}" title="${esc(name)}"></iframe>`;
  }

  function specViewerHtml(id, name) {
    const f = (lists.get(id) || []).find((y) => y.name === name);
    const url = f ? specFileSrc(id, f) : specFileUrl(id, name);
    return `<div class="fmodal">
      <div class="fm-head">
        <span class="fm-name" title="${esc(name)}">${esc(name)}</span>
        <button class="btn small fm-dl" data-act="spec-file-download" data-id="${esc(id)}" data-name="${esc(name)}">${DL_I}다운로드</button>
        <button class="icon-btn" data-act="modal-close" title="닫기" aria-label="닫기">✕</button>
      </div>
      <div class="fm-body">${viewerBody(url, name)}</div>
    </div>`;
  }

  async function specUpload(fileList) {
    let x = curSpec();
    const files = [...(fileList || [])].filter((f) => f.size > 0 || f.type);
    if (!x || !files.length) return;
    if (x.draft) {
      const first = files.find(f => f.size <= 200 * 1024 * 1024);
      if (!first) return toast('200MB 이하의 파일을 선택해 주세요.', 'error');
      const name = x.name.trim() || first.name.replace(/\.[^.]+$/, '') || first.name;
      if (!confirm(`‘${name}’ 항목을 저장하고 파일을 올릴까요?`)) return;
      if (!x.name.trim()) {
        x.name = name;
        $('.spec-form .mat-title').value = name;
        commitSpecEdit(x);
      }
      x = await LibraryDrafts.save();
      if (!x) return;
    }
    await saveList('specs');
    if (S.specDirty) { toast('항목이 아직 저장되지 않아 파일을 넣지 못했습니다. 잠시 뒤 다시 해 주세요.', 'error'); return; }
    const added = [];
    for (const [i, f] of files.entries()) {
      if (f.size > 200 * 1024 * 1024) { toast(`${f.name}: 200MB가 넘어서 넣지 못했습니다`, 'error'); continue; }
      toast(`올리는 중… ${files.length > 1 ? `(${i + 1}/${files.length}) ` : ''}${f.name}`);
      try {
        added.push(await api('POST', `/specs/${encodeURIComponent(x.id)}/files?name=${encodeURIComponent(f.name)}`, f));
      } catch (e) {
        toast(`${f.name}: 넣지 못했습니다 — ${e.message}`, 'error');
        if (e.status === 423) return;
      }
    }
    if (added.length) toast(`파일 ${added.length}개를 넣었습니다`);
    await loadSpecFiles(x.id, true);
    if (curSpec() !== x) return;
    const source = added.find(SpecExtract.supported);
    if (source) SpecExtract.open(x, added, source.name);
  }

  const specPicker = Object.assign(document.createElement('input'), { type: 'file', multiple: true, hidden: true, accept: '.pdf,.png,.jpg,.jpeg,.gif,.webp,.bmp,.hwp,.hwpx,.doc,.docx,.txt,image/*,application/pdf' });
  specPicker.addEventListener('change', () => { specUpload(specPicker.files); specPicker.value = ''; });
  document.body.appendChild(specPicker);

  Object.assign(ACTIONS, {
    'spec-file-pick': () => specPicker.click(),
    // PDF·그림·텍스트는 앱 안에서 크게, 나머지(한글·워드 등)는 PC 프로그램으로
    'spec-file-view': (el) => {
      const x = curSpec(), name = el.dataset.name;
      if (!x) return;
      if (VIEW_EXT.test(name)) { openModal(specViewerHtml(x.id, name), { wide: true }); return; }
      api('POST', `/specs/${encodeURIComponent(x.id)}/files/${encodeURIComponent(el.dataset.name)}/open`, {}).catch((err) => toast('열지 못했습니다: ' + err.message, 'error'));
    },
    'spec-file-download': (el) => {
      const id = el.dataset.id || curSpec()?.id;
      if (id) saveSpecFile(id, el.dataset.name);
    },
    'spec-files-folder': async () => {
      const x = curSpec();
      if (!x || x.draft) return;
      await saveList('specs');
      api('POST', `/specs/${encodeURIComponent(x.id)}/files-folder`, {}).catch((err) => toast(err.message, 'error'));
    },
    'spec-file-delete': el => {
      const x = curSpec();
      if (!x) return;
      AttachmentControls.confirmRemoval(el, async name => {
        try {
          await api('DELETE', `/specs/${encodeURIComponent(x.id)}/files/${encodeURIComponent(name)}`);
        } finally {
          loadSpecFiles(x.id, true);
        }
      });
    },
  });

  return {
    setCounts, prefetch, missing, readList, cached: id => lists.get(id),
    load: loadSpecFiles, upload: specUpload,
    specFileUrl, specFileSrc, specThumbSrc, specViewerHtml, viewerBody, saveSpecFile, DL_I,
  };
})();
