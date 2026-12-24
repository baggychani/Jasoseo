'use strict';

// --- 파일 탭 (지원서별: 공고문, 지난 자소서, 증빙 서류 …)
const VIEW_EXT = /\.(pdf|png|jpe?g|gif|webp|bmp|txt|md|csv|mp3|m4a|mp4)$/i; // 앱 안 새 창에서 바로 보기
const IMG_EXT = /\.(png|jpe?g|gif|webp|bmp)$/i;
const fileUrl = (pid, name) => `/api/projects/${pid}/files/${encodeURIComponent(name)}`;

function fmtSize(b) {
  if (b < 1024) return `${b}B`;
  if (b < 1024 * 1024) return `${Math.round(b / 1024)}KB`;
  return `${(b / 1024 / 1024).toFixed(b < 10 * 1024 * 1024 ? 1 : 0)}MB`;
}

function fileExt(name) {
  const m = name.match(/\.([A-Za-z0-9]{1,5})$/);
  return m ? m[1].toUpperCase() : '파일';
}

// 앱 안에서 보기: 패널 안에 띄워 두고 옆에서 글을 씀 (문항을 옮겨도 계속 열려 있음)

function fileViewerHtml(pid, name) {
  const url = fileUrl(pid, name);
  let inner;
  if (/\.pdf$/i.test(name)) inner = `<iframe src="${url}#view=FitH&navpanes=0" title="${esc(name)}"></iframe>`;
  else if (IMG_EXT.test(name)) inner = `<div class="fview-img"><img src="${url}" alt="${esc(name)}"></div>`;
  else if (/\.(mp3|m4a)$/i.test(name)) inner = `<div class="fview-img"><audio src="${url}" controls></audio></div>`;
  else if (/\.mp4$/i.test(name)) inner = `<div class="fview-img"><video src="${url}" controls></video></div>`;
  else inner = `<iframe class="fview-text" src="${url}" title="${esc(name)}"></iframe>`;
  return `
    <div class="fview">
      <div class="fview-head">
        <button class="btn ghost small" data-act="file-close" title="파일 목록으로">← 목록</button>
        <span class="fview-name" title="${esc(name)}">${esc(name)}</span>
        <button class="icon-btn" data-act="file-reveal" data-name="${esc(name)}" title="폴더에서 보기" aria-label="폴더에서 보기">${NAV_I.folder}</button>
      </div>
      <div class="fview-body">${inner}</div>
    </div>`;
}

// 넓히는 건 보는 동안만 (저장된 너비는 안 바꿈). 보는 중에 직접 너비를 끌면 그 너비를 따름
function openFileView(name) {
  S.fileView = { pid: curProject().id, name, wide: S.fileView ? S.fileView.wide : true };
  applyLayout();
  renderTabBody();
}

function closeFileView() {
  S.fileView = null;
  applyLayout();
  renderTabBody();
}

// 지원서에 들어올 때 목록을 한 번 읽는다. 탭 숫자와 파일 목록은 같은 응답을 쓴다.
const ProjectFiles = (() => {
  const cache = new WeakMap();
  let lastId, channel;
  try { channel = new BroadcastChannel('jasoseorab-project-files'); }
  catch { /* 창 간 통신이 제한되면 창으로 돌아올 때 갱신한다. */ }

  function display(p, list) {
    S.fileCount[p.id] = list.length;
    if (curProject() !== p) return;
    for (const badge of $$('#side [data-tab="files"] .tab-count')) badge.textContent = list.length ? fmt(list.length) : '';
    const el = $('#flist');
    if (el && el.fileList !== list) showProjectFiles(el, p.id, list);
  }

  async function read(p, entry) {
    const current = () => cache.get(p) === entry && findProject(p.id) === p;
    let list;
    try {
      list = await api('GET', `/projects/${p.id}/files`);
    } catch (e) {
      if (!current()) return;
      entry.stale = true;
      if (curProject() !== p) return;
      const el = $('#flist');
      if (el && !entry.list) el.innerHTML = `<li class="muted small">파일 목록을 불러오지 못했습니다. ${esc(e.message)}
        <button class="link-btn" data-act="files-retry">다시 시도</button></li>`;
      else if (el && !S.prefs.sideHidden && S.prefs.tab === 'files') toast('파일 목록을 갱신하지 못했습니다. ' + e.message, 'error');
      return;
    }
    if (!current()) return;
    const previous = entry.list;
    const same = previous?.length === list.length && list.every((f, i) => {
      const old = previous[i];
      return old.name === f.name && old.size === f.size && old.t === f.t;
    });
    entry.list = same ? previous : list;
    display(p, entry.list);
  }

  function startRead(p) {
    const entry = { list: cache.get(p)?.list, started: Date.now() };
    cache.set(p, entry);
    entry.pending = read(p, entry).finally(() => { entry.pending = null; });
    return entry.pending;
  }

  function load(p, refresh = false) {
    if (!p || findProject(p.id) !== p) return;
    const old = cache.get(p);
    if (old?.pending || (!refresh && old?.list && !old.stale)) return old.pending;
    return startRead(p);
  }

  function enter(p) {
    if (!cache.has(p)) delete S.fileCount[p.id];
    const switched = lastId !== p.id;
    lastId = p.id;
    return load(p, switched);
  }

  // 변경 전에 시작된 조회는 무효화한다. 다른 창에는 파일명 없이 지원서 ID만 알린다.
  function invalidate(pid, local) {
    const p = findProject(pid);
    if (p && (local || curProject() === p)) return startRead(p);
    if (p) cache.delete(p);
    delete S.fileCount[pid];
  }
  function changed(pid) {
    channel?.postMessage(pid);
    return invalidate(pid, true);
  }
  if (channel) channel.onmessage = event => {
    if (typeof event.data === 'string') invalidate(event.data, false);
  };

  // 탐색기에서 수정한 파일도 돌아올 때 반영한다. 같은 전환의 focus·visibilitychange는 합친다.
  function onReturn() {
    const p = curProject();
    if (!p || document.visibilityState !== 'visible') return;
    const entry = cache.get(p);
    if (!entry || Date.now() - entry.started > 300) load(p, true);
  }
  window.addEventListener('focus', onReturn);
  document.addEventListener('visibilitychange', onReturn);
  return { enter, changed, load, list: p => cache.get(p)?.list };
})();

function renderFilesTab(body) {
  const p = curProject();
  const v = S.fileView;
  if (v && v.pid !== p.id) { closeFileView(); return; } // 다른 지원서로 옮기면 닫고 패널 너비도 되돌림
  body.classList.toggle('viewing', !!v);
  if (v) {
    if (body.dataset.preview !== v.name) {
      body.innerHTML = fileViewerHtml(p.id, v.name);
      body.dataset.preview = v.name;
    }
    return;
  }
  delete body.dataset.preview;
  if (!$('#flist', body)) body.innerHTML = `
    <div class="files-tab">
      <button class="drop" data-act="file-pick">
        <span class="drop-ic">${UPLOAD_I}</span>
        <b>파일 올리기</b>
        <span>공고문, 지난 자소서, 증빙 서류</span>
      </button>
      <ul class="flist" id="flist"><li class="muted small late">불러오는 중…</li></ul>
      <div class="ffoot">
        <span class="f-hint">PDF·그림·텍스트는 누르면 이 패널에서 바로 보면서 옆에서 쓸 수 있어요. 한글(hwp)·워드는 PC에 설치된 프로그램으로 열립니다.</span>
        ${AttachmentControls.folder('files-folder')}
      </div>
    </div>`;
  const previous = ProjectFiles.list(p);
  const el = $('#flist', body);
  if (previous && el.fileList !== previous) showProjectFiles(el, p.id, previous);
  ProjectFiles.load(p);
}

function showProjectFiles(el, pid, list) {
  el.fileList = list;
  el.innerHTML = list.map((f) => `
    <li class="fitem">
      <a class="f-open" href="${fileUrl(pid, f.name)}" target="_blank" rel="noopener" data-act="file-open" data-name="${esc(f.name)}" title="${VIEW_EXT.test(f.name) ? '여기서 보기' : 'PC 프로그램으로 열기 (미리보기 안 되는 형식)'}">
        ${IMG_EXT.test(f.name) ? `<img class="f-thumb" src="${fileUrl(pid, f.name)}" alt="" loading="lazy">` : `<span class="f-ext">${esc(fileExt(f.name))}</span>`}
        <span class="f-t"><span class="f-name">${esc(f.name)}</span><span class="f-meta">${fmtSize(f.size)} · ${fmtTime(f.t)}</span></span>
      </a>
      <button class="icon-btn" data-act="file-reveal" data-name="${esc(f.name)}" title="폴더에서 보기" aria-label="폴더에서 보기">${NAV_I.folder}</button>
      ${AttachmentControls.remove('file-delete', f.name)}
    </li>`).join('') || '<li class="muted small fempty">아직 넣은 파일이 없습니다.</li>';
}

async function uploadFiles(fileList) {
  const p = curProject();
  const files = [...(fileList || [])].filter((f) => f.size > 0 || f.type);
  if (!p || !files.length) return;
  if (S.prefs.tab !== 'files' || S.prefs.sideHidden) { S.prefs.tab = 'files'; S.prefs.sideHidden = false; savePrefs(); applyLayout(); renderSide(); }
  const added = [];
  for (const [i, f] of files.entries()) {
    if (f.size > 200 * 1024 * 1024) { toast(`${f.name}: 200MB가 넘어서 넣지 못했습니다`, 'error'); continue; }
    toast(`올리는 중… ${files.length > 1 ? `(${i + 1}/${files.length}) ` : ''}${f.name}`);
    try {
      added.push((await api('POST', `/projects/${p.id}/files?name=${encodeURIComponent(f.name)}`, f)).name);
    } catch (e) {
      toast(`${f.name}: 넣지 못했습니다 — ${e.message}`, 'error');
      if (e.status === 423) {
        if (added.length) ProjectFiles.changed(p.id);
        return;
      }
    }
  }
  if (added.length) toast(`파일 ${added.length}개를 넣었습니다`);
  if (!added.length) return;
  ProjectFiles.changed(p.id);
  // 업로드를 기다리는 동안 다른 탭으로 옮겼다면 그 화면을 유지한다.
  if (curProject() === p && S.prefs.tab === 'files' && !S.prefs.sideHidden) {
    if (added.length === 1 && VIEW_EXT.test(added[0])) openFileView(added[0]);
    else if (S.fileView) return closeFileView();
  }
}

// 파일 고르기 창
const filePicker = Object.assign(document.createElement('input'), { type: 'file', multiple: true, hidden: true });
filePicker.addEventListener('change', () => { uploadFiles(filePicker.files); filePicker.value = ''; });
document.body.appendChild(filePicker);

// 끌어다 놓기: 지원서 화면 어디에 놓아도 이 지원서의 파일로 들어감 (다른 화면에서는 브라우저가 파일을 열어 버리지 않게만 막음)
const hasFiles = (e) => [...(e.dataTransfer?.types || [])].includes('Files');
// 놓을 곳: 지원서 화면 → 그 지원서 파일 / 자격·스펙 화면(항목을 연 상태) → 그 항목 파일
const dropTarget = () => (S.route.view === 'project' && curProject() ? 'project'
  : S.route.view === 'specs' && typeof curSpec === 'function' && curSpec() ? 'spec'
  : S.route.view === 'materials' && MaterialFiles.current() ? 'material' : null);
let dragDepth = 0;
document.addEventListener('dragenter', (e) => {
  if (!hasFiles(e)) return;
  e.preventDefault();
  if (++dragDepth === 1 && dropTarget()) document.body.classList.add('file-drag');
});
document.addEventListener('dragleave', (e) => {
  if (!hasFiles(e)) return;
  if (--dragDepth <= 0) { dragDepth = 0; document.body.classList.remove('file-drag'); }
});
document.addEventListener('dragover', (e) => {
  if (!hasFiles(e)) return;
  e.preventDefault();
  e.dataTransfer.dropEffect = dropTarget() ? 'copy' : 'none';
});
document.addEventListener('drop', (e) => {
  if (!hasFiles(e)) return;
  e.preventDefault();
  dragDepth = 0;
  document.body.classList.remove('file-drag');
  const to = dropTarget();
  if (to === 'project') uploadFiles(e.dataTransfer.files);
  else if (to === 'spec') SpecFiles.upload(e.dataTransfer.files);
  else if (to === 'material') MaterialFiles.add(e.dataTransfer.files);
});

Object.assign(ACTIONS, {
  'files-retry': () => ProjectFiles.load(curProject(), true),
  'file-pick': () => filePicker.click(),
  // PDF·그림·텍스트는 패널 안에서, 한글(hwp)·워드 등은 PC에 설치된 프로그램으로
  'file-close': () => closeFileView(),
  'file-open': (el, e) => {
    e.preventDefault();
    if (VIEW_EXT.test(el.dataset.name)) { openFileView(el.dataset.name); return; }
    api('POST', `/projects/${curProject().id}/files/${encodeURIComponent(el.dataset.name)}/open`, {}).catch((err) => toast('열지 못했습니다: ' + err.message, 'error'));
  },
  'file-reveal': (el) => api('POST', `/projects/${curProject().id}/files/${encodeURIComponent(el.dataset.name)}/reveal`, {}).catch((err) => toast(err.message, 'error')),
  'files-folder': () => api('POST', `/projects/${curProject().id}/files-folder`, {}).catch((err) => toast(err.message, 'error')),
  'file-delete': el => {
    const p = curProject();
    if (!p) return;
    AttachmentControls.confirmRemoval(el, async name => {
      try {
        await api('DELETE', `/projects/${p.id}/files/${encodeURIComponent(name)}`);
        ProjectFiles.changed(p.id);
      } catch (error) {
        ProjectFiles.load(p, true);
        throw error;
      }
    });
  },
});
