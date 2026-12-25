'use strict';

/* =========================================================
   자소서랍 — 클라이언트
   ========================================================= */

const APP_VERSION = '1.4.3'; // 왼쪽 메뉴 맨 아래 표시

// ---------- 유틸 ----------
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const fmt = (n) => Number(n || 0).toLocaleString('ko-KR');
const pad = (n) => String(n).padStart(2, '0');
const debounce = (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };

function fmtTime(t) {
  if (!t) return '';
  const d = new Date(t), now = new Date();
  const hm = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  if (d.toDateString() === now.toDateString()) return `오늘 ${hm}`;
  const y = new Date(now); y.setDate(now.getDate() - 1);
  if (d.toDateString() === y.toDateString()) return `어제 ${hm}`;
  return `${d.getFullYear() !== now.getFullYear() ? d.getFullYear() + '. ' : ''}${d.getMonth() + 1}. ${d.getDate()}. ${hm}`;
}

function fmtDeadline(s) {
  if (!s) return '';
  const d = new Date(s);
  if (isNaN(d)) return s;
  const days = ['일', '월', '화', '수', '목', '금', '토'];
  const time = s.includes('T') ? ` ${pad(d.getHours())}:${pad(d.getMinutes())}` : '';
  return `${d.getMonth() + 1}월 ${d.getDate()}일 (${days[d.getDay()]})${time}`;
}

function dday(deadline) {
  if (!deadline) return null;
  const d = new Date(deadline);
  if (isNaN(d)) return null;
  const a = new Date(); a.setHours(0, 0, 0, 0);
  const b = new Date(d); b.setHours(0, 0, 0, 0);
  const diff = Math.round((b - a) / 86400000);
  return {
    diff,
    label: diff === 0 ? 'D-DAY' : diff > 0 ? `D-${diff}` : `D+${-diff}`,
    cls: diff < 0 ? 'past' : diff <= 3 ? 'urgent' : diff <= 7 ? 'soon' : '',
  };
}

function opt(value, label, cur) {
  return `<option value="${esc(value)}"${String(value) === String(cur) ? ' selected' : ''}>${esc(label)}</option>`;
}

function download(name, text, type = 'text/plain;charset=utf-8') {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}

function toast(msg, kind = '') {
  const el = $('#toast');
  el.textContent = msg;
  el.className = `show ${kind}`;
  clearTimeout(toast._t);
  toast._t = setTimeout(() => { el.className = ''; }, 2200);
}

// body가 File/Blob이면 그대로 보냄 (파일 올리기)
async function api(method, url, body) {
  const raw = body instanceof Blob;
  const r = await fetch('/api' + url, {
    method,
    headers: body !== undefined && !raw ? { 'Content-Type': 'application/json' } : {},
    body: raw ? body : body !== undefined ? JSON.stringify(body) : undefined,
  });
  if (!r.ok) {
    let msg = r.statusText, data = null;
    try { data = await r.json(); msg = data.error || msg; } catch { /* noop */ }
    const err = new Error(msg);
    err.status = r.status;
    err.data = data;
    // 기기 연동: 다른 컴퓨터가 쓰는 중 · 받는 중 · 폴더 없음 → 화면 전체 안내 (sync.js)
    if (r.status === 423 && data?.sync) showSyncWall(data.sync);
    throw err;
  }
  const pending = r.headers.get('X-Jaso-Backup') === 'pending';
  if (pending !== !!S.backupPending) {
    S.backupPending = pending;
    setSaveState(S.saveState);
    if (pending) toast('원본은 저장됐지만 일일 백업을 다시 시도하고 있습니다.', 'error');
  }
  const data = await r.json();
  if (url.startsWith('/materials') && data?.materialRecoveryPending) {
    toast('소재는 저장됐지만 파일을 복구하지 못했습니다. 휴지통에서 다시 확인해 주세요.', 'error');
  }
  if (url.startsWith('/trash') && data?.dataDir === S.dataDir && data.purgedProjects?.length) {
    aiPurgeChats(data.purgedProjects);
  }
  return data;
}

const store = {
  get(k, fb) { try { const v = localStorage.getItem(k); return v == null ? fb : JSON.parse(v); } catch { return fb; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* noop */ } },
  del(k) { try { localStorage.removeItem(k); } catch { /* noop */ } },
};

// ---------- 분량 계산 ----------
const DEFAULT_LIMIT = { unit: 'bytes', min: 0, max: 1000, enc: 'utf8', nl: 1 };
const UNIT_LABEL = { bytes: '바이트', chars: '자', charsNoSpace: '자', none: '자' };
// none: 분량·문항 제한이 없는 자유 양식 (글자 수만 셈)
const UNIT_NAME = { bytes: '바이트', chars: '글자 (공백 포함)', charsNoSpace: '글자 (공백 제외)', none: '제한 없음' };

function normText(t) { return String(t || '').replace(/\r\n?/g, '\n'); }

const byteLen = JasoWriting.byteLen;

function charLen(text) { return [...normText(text)].length; }
function charLenNoSpace(text) { return [...normText(text).replace(/\s/g, '')].length; }

function measure(text, L = DEFAULT_LIMIT) {
  if (L.unit === 'chars' || L.unit === 'none') return charLen(text);
  if (L.unit === 'charsNoSpace') return charLenNoSpace(text);
  return byteLen(text, L.enc, L.nl);
}

function meterState(v, L) {
  const max = Number(L.max) || 0, min = Number(L.min) || 0;
  if (v === 0) return 'empty';
  if (max && v > max) return 'over';
  if (min && v < min) return 'under';
  return 'ok';
}

function limitText(L) {
  if (L.unit === 'none') return '분량 제한 없음';
  const u = UNIT_LABEL[L.unit] || '';
  const parts = [];
  if (L.min) parts.push(`최소 ${fmt(L.min)}${u}`);
  if (L.max) parts.push(`최대 ${fmt(L.max)}${u}`);
  let s = parts.join(' · ') || '제한 없음';
  if (L.unit === 'bytes') s += ` (한글 ${L.enc === 'euckr' ? 2 : 3} Byte)`;
  else if (L.unit === 'charsNoSpace') s += ' (공백 제외)';
  return s;
}

// ---------- 상수 ----------
const { Q_STATUS, isSubmitted, qEmpty, questionState } = JasoWriting;
const Q_ICON = { empty: '○', cleared: '−', draft: '✎', revise: '↻', done: '✓' };
const NO_SAVED_ANSWER = '자소서랍에 저장된 본문이 없습니다.';
const P_STATUS = { writing: '작성 중', submitted: '제출 완료', passed: '서류 합격', failed: '불합격', hold: '보류' };
const SNAP_TYPE = { auto: '자동', manual: '직접 저장', guard: '보호 보관', restore: '복원 직전', paste: '붙여넣기 전' };

// ---------- 상태 ----------
const S = {
  projects: [],
  materials: [],
  route: { view: 'home' },
  current: null, // { pid, qid }
  dirty: new Set(), // 저장 안 된 지원서 id
  recoveryDrafts: new Map(), // 서버본과 달라 사용자가 확인해야 하는 브라우저 임시본
  matDirty: false,
  matVersion: '', // 서버 소재 목록 버전(해시) — 다른 컴퓨터가 바꿨는지 확인용
  specs: [], // 자격·스펙 (자격증 · 어학 · 수상 · 교육 · 활동 · 학력) — specs.js
  specDirty: false,
  specVersion: '',
  specFiles: {}, // 자격·스펙 id → 넣어 둔 파일 수
  conflict: null, // { kind: 'project', id, server } | { kind: 'materials' | 'specs', server, version }
  edited: new Set(), // 이번 세션에 수정한 'pid/qid' (벗어날 때 기록 남김)
  history: null,
  saveState: 'saved',
  matFilter: { q: '', tag: '' },
  sideMatQuery: '',
  searchQuery: '',
  fileCount: {}, // 지원서 id → 넣어 둔 파일 수 (파일 탭 숫자)
  dataDir: '',
  listFolderId: '',
  prefs: Object.assign({ font: 'sans', size: 17, lastQ: {}, tab: 'memo', theme: 'light', layout: {}, navHidden: true, sideHidden: true }, store.get('prefs', {})),
};

function applyTheme() {
  document.documentElement.dataset.theme = S.prefs.theme === 'dark' ? 'dark' : 'light';
}
applyTheme();

function savePrefs() { store.set('prefs', S.prefs); }

// ---------- 패널 너비 · 접기 ----------
// 왼쪽 메뉴(nav), 문항 목록(ql), 오른쪽 패널(side). 너비는 prefs.layout에 저장, 비어 있으면 기본값.
const PANELS = {
  nav: { def: 232, min: 180, max: 360, rail: 60, hide: 'navHidden', collapseAt: 120 },
  ql: { def: 220, def1280: 200, min: 150, max: 420 },
  side: { def: 372, def1280: 340, min: 260, max: 760, rail: 40, hide: 'sideHidden', collapseAt: 180 },
};
const EDITOR_MIN = 420; // 글 쓰는 칸은 최소 이만큼 남김
const VIEW_W = 600; // 파일을 패널에서 보는 동안 오른쪽 패널을 최소 이만큼 넓힘
function panelWidth(k) {
  const P = PANELS[k];
  if (P.hide && S.prefs[P.hide]) return P.rail;
  const w = S.prefs.layout[k] || (P.def1280 && window.innerWidth <= 1280 ? P.def1280 : P.def);
  // 파일을 패널에서 보는 동안은 넓게 (VIEW_W)
  return k === 'side' && S.fileView?.wide && S.prefs.tab === 'files' ? Math.max(w, VIEW_W) : w;
}

// 실제로 적용할 너비: 창이 좁으면 편집 칸이 EDITOR_MIN 아래로 줄지 않게 오른쪽 패널 → 문항 목록 순으로 줄임
function layoutWidths() {
  const vw = window.innerWidth;
  const w = { nav: panelWidth('nav'), ql: panelWidth('ql'), side: panelWidth('side') };
  const sideBeside = vw > 1080 && S.route?.view === 'project';
  let over = w.nav + w.ql + (sideBeside ? w.side : 0) + EDITOR_MIN - vw;
  if (over > 0 && sideBeside && !S.prefs.sideHidden) { const d = Math.max(0, Math.min(over, w.side - PANELS.side.min)); w.side -= d; over -= d; }
  if (over > 0) { const d = Math.max(0, Math.min(over, w.ql - PANELS.ql.min)); w.ql -= d; }
  return w;
}

function applyLayout() {
  const b = document.body.classList, st = document.documentElement.style;
  b.toggle('nav-hidden', !!S.prefs.navHidden);
  b.toggle('side-hidden', !!S.prefs.sideHidden);
  const w = layoutWidths();
  st.setProperty('--nav-w', w.nav + 'px');
  st.setProperty('--ql-w', w.ql + 'px');
  st.setProperty('--side-w', w.side + 'px');
}

function togglePanel(k, show = !!S.prefs[PANELS[k].hide]) {
  const key = PANELS[k].hide;
  if (!!S.prefs[key] === !show) return;
  S.prefs[key] = !show;
  savePrefs();
  applyLayout();
  if (k === 'nav') { renderNav(); setSaveState(S.saveState); } else renderSide();
}

// 손잡이 끌기: 포인터 캡처 + requestAnimationFrame으로 CSS 변수만 바꿈(다시 그리지 않음)
let rzDrag = null, rzFrame = 0;
const scheduleLayout = () => { if (!rzFrame) rzFrame = requestAnimationFrame(() => { rzFrame = 0; applyLayout(); }); };

function rzMax(k) {
  const vw = window.innerWidth, w = layoutWidths();
  if (k === 'nav') return Math.min(PANELS.nav.max, vw - 600);
  if (k === 'ql') return Math.min(PANELS.ql.max, vw - w.nav - (vw > 1080 ? w.side : 0) - EDITOR_MIN);
  return Math.min(PANELS.side.max, vw - w.nav - w.ql - EDITOR_MIN);
}

function rzSet(k, raw) {
  const P = PANELS[k];
  if (P.hide) {
    const collapse = raw < P.collapseAt;
    if (collapse !== !!S.prefs[P.hide]) {
      S.prefs[P.hide] = collapse;
      if (k === 'nav') { renderNav(); setSaveState(S.saveState); } else renderSide();
    }
    if (collapse) { scheduleLayout(); return; }
  }
  S.prefs.layout[k] = Math.round(Math.max(P.min, Math.min(Math.max(P.min, rzMax(k)), raw)));
  scheduleLayout();
}

document.addEventListener('pointerdown', (e) => {
  const h = e.target.closest('.rz');
  if (!h || e.button !== 0) return;
  e.preventDefault();
  const k = h.dataset.rz;
  rzDrag = { k, h, id: e.pointerId, x: e.clientX, w0: layoutWidths()[k], dir: k === 'side' ? -1 : 1 };
  if (k === 'side' && S.fileView) S.fileView.wide = false; // 직접 끄는 너비를 따름
  h.setPointerCapture(e.pointerId);
  h.classList.add('active');
  document.body.classList.add('rz-dragging');
});
document.addEventListener('pointermove', (e) => {
  if (!rzDrag || e.pointerId !== rzDrag.id) return;
  rzSet(rzDrag.k, rzDrag.w0 + rzDrag.dir * (e.clientX - rzDrag.x));
});
function rzEnd(e) {
  if (!rzDrag || e.pointerId !== rzDrag.id) return;
  const { k, h, w0 } = rzDrag;
  rzDrag = null;
  h.classList.remove('active');
  document.body.classList.remove('rz-dragging');
  // 끌어서 접었으면 펼칠 때 원래 너비로 돌아오게
  if (PANELS[k].hide && S.prefs[PANELS[k].hide]) S.prefs.layout[k] = w0;
  savePrefs();
  applyLayout();
}
document.addEventListener('pointerup', rzEnd);
document.addEventListener('pointercancel', rzEnd);
document.addEventListener('dblclick', (e) => {
  const h = e.target.closest('.rz');
  if (!h) return;
  delete S.prefs.layout[h.dataset.rz];
  savePrefs();
  applyLayout();
});
// 키보드: 손잡이에 포커스 두고 ←/→ (Shift는 크게), Home=기본값
document.addEventListener('keydown', (e) => {
  const h = e.target.closest?.('.rz');
  if (!h) return;
  const k = h.dataset.rz;
  if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
    e.preventDefault();
    const step = (e.shiftKey ? 64 : 16) * (e.key === 'ArrowRight' ? 1 : -1) * (k === 'side' ? -1 : 1);
    S.prefs.layout[k] = layoutWidths()[k];
    rzSet(k, S.prefs.layout[k] + step);
    savePrefs();
  } else if (e.key === 'Home') {
    e.preventDefault();
    delete S.prefs.layout[k];
    savePrefs();
    applyLayout();
  }
});
window.addEventListener('resize', scheduleLayout);
// 처음 열 때 저장된 너비로 곧장 그림 (펼쳐지는 애니메이션 없이)
document.body.classList.add('no-anim');
applyLayout();
requestAnimationFrame(() => requestAnimationFrame(() => document.body.classList.remove('no-anim')));
const findProject = (id) => S.projects.find((p) => p.id === id);
const curProject = () => (S.current ? findProject(S.current.pid) : null);
const curQuestion = () => {
  const p = curProject();
  return p && S.current.qid ? p.questions.find((q) => q.id === S.current.qid) : null;
};

function normalizeQuestion(q, defLimit) {
  return {
    id: q.id || uid(),
    title: q.title || '',
    prompt: q.prompt || '',
    content: q.content || '',
    memo: q.memo || '',
    memoRich: q.memoRich ?? null,
    status: Object.hasOwn(Q_STATUS, q.status) ? q.status : 'draft',
    hasWritten: JasoWriting.hasWritten(q),
    materialIds: Array.isArray(q.materialIds) ? q.materialIds : [],
    comments: Array.isArray(q.comments) ? q.comments : [],
    limit: { ...DEFAULT_LIMIT, ...(defLimit || {}), ...(q.limit || {}) },
    updatedAt: q.updatedAt || 0,
  };
}

function normalizeProject(p) {
  p.name = p.name || '이름 없는 지원서';
  p.role = p.role || '';
  p.deadline = p.deadline || '';
  p.url = p.url || '';
  p.memo = p.memo || '';
  p.status = p.status || 'writing';
  p.pinned = !!p.pinned;
  p.defaultLimit = { ...DEFAULT_LIMIT, ...(p.defaultLimit || {}) };
  p.questions = (p.questions || []).map((q) => normalizeQuestion(q, p.defaultLimit));
  return p;
}


// ---------- 라우팅 ----------
async function route({ placeSheet = false } = {}) {
  const { hash } = location;
  const left = MaterialFiles.leave().catch(() => {}); // 실패하면 다음에 앱을 열 때 다시 살핀다
  if (hash === '#/trash') {
    await left;
    await renderTrash.prepare(); // 그동안 보던 화면을 그대로 둔다
    if (location.hash !== hash) return; // 기다리는 사이 옮긴 화면은 그 이동이 그린다
  }
  await EditorSave.leaveCurrent();
  HomeUndo.clear();
  const prevView = $('#main').dataset.view;
  const parts = location.hash.replace(/^#\/?/, '').split('/').filter(Boolean).map(decodeURIComponent);
  if (parts[0] === 'p' && parts[1]) S.route = { view: 'project', pid: parts[1], qid: parts[2] };
  else if (parts[0] === 'new') S.route = { view: 'new' };
  else if (['export', 'import', 'reuse'].includes(parts[0])) {
    S.route = { view: 'transfer', mode: parts[0], pid: parts[0] === 'import' ? null : parts[1] };
  }
  else if (parts[0] === 'materials') S.route = { view: 'materials', mid: parts[1] };
  else if (parts[0] === 'specs') S.route = { view: 'specs', sid: parts[1] };
  else if (parts[0] === 'search') S.route = { view: 'search' };
  else if (parts[0] === 'trash') S.route = { view: 'trash' };
  else S.route = { view: 'home' };
  LibraryDrafts.leaveBlank();
  document.body.classList.remove('focus');
  // 자격·스펙 안에서 항목만 바꿀 때는 목록·검색칸은 두고 오른쪽만 바꿈 (깜빡임 없이)
  if (prevView === 'specs' && S.route.view === 'specs' && $('#spec-detail')) { softSpecs(); renderNav(); showPicked(); return; }
  const next = S.route;
  const show = () => {
    if (S.route !== next) return AppMotion.skipTransition(); // 첫 프레임 전에 다른 주소로 이동
    render();
    $('#main').scrollTop = 0;
    showPicked();
  };
  // 전체 화면 안에서 내보내기 → 양식 재사용처럼 이동할 때는 종이를 다시 놓지 않는다.
  const wasSheet = prevView === 'new' || prevView === 'transfer';
  const isSheet = next.view === 'new' || next.view === 'transfer';
  if (prevView && !wasSheet && (next.view === 'transfer' || (placeSheet && next.view === 'new'))) {
    return AppMotion.placeSheet(show);
  }
  if (!isSheet && (prevView === 'transfer' || (prevView === 'new' && next.view !== 'project'))) {
    return AppMotion.liftSheet(show);
  }
  show();
}

// 좁은 창에서는 내용이 목록 아래에 놓인다. 목록에서 고른 항목이 화면 밖에 열리지 않게 그 자리로 내려간다.
function showPicked() {
  const list = $('.mats-list'), detail = $('.mats-detail');
  if (!list || !(S.route.mid || S.route.sid)) return;
  if (detail.getBoundingClientRect().top >= list.getBoundingClientRect().bottom) detail.scrollIntoView({ block: 'start' });
}

function render() {
  const v = S.route.view;
  if (v !== 'project') S.current = null;
  $('#main').dataset.view = v; // 화면별 스크롤바 자리 (style.css 맨 아래)
  applyLayout();
  if (v === 'project') renderProject();
  else if (v === 'new') renderNewProject();
  else if (v === 'transfer') renderTransfer();
  else if (v === 'materials') renderMaterials();
  else if (v === 'specs') renderSpecs();
  else if (v === 'search') renderSearch();
  else if (v === 'trash') renderTrash();
  else renderHome();
  renderNav();
  setSaveState(S.saveState);
}

// ---------- 지원서 화면 ----------

function renderProject() {
  const p = findProject(S.route.pid);
  if (!p) {
    $('#main').innerHTML = `<div class="page"><p>지원서를 찾을 수 없습니다. <a href="#/">홈으로</a></p></div>`;
    S.current = null;
    return;
  }
  let q = p.questions.find((x) => x.id === S.route.qid)
    || p.questions.find((x) => x.id === S.prefs.lastQ[p.id])
    || p.questions[0];
  if (q && q.id !== S.route.qid) {
    S.route.qid = q.id;
    history.replaceState(null, '', `#/p/${p.id}/${q.id}`);
  }
  if (q) { S.prefs.lastQ[p.id] = q.id; savePrefs(); }
  S.current = { pid: p.id, qid: q ? q.id : null };
  ProjectFiles.enter(p);

  const dd = p.status === 'writing' ? dday(p.deadline) : null;
  const submitted = isSubmitted(p);
  const draft = S.recoveryDrafts.has(p.id);
  const qi = q ? p.questions.indexOf(q) : -1;

  $('#main').innerHTML = `
  <div class="proj">
    <header class="proj-head">
      <div class="ph-title">
        <div class="eyebrow">${esc(p.role) || '지원 직종 미입력'}</div>
        <h1>${esc(p.name)}</h1>
      </div>
      <div class="ph-meta" ${draft ? 'inert' : ''}>
        ${dd ? `<span class="dd big ${dd.cls}">${dd.label}</span>` : ''}
        ${p.deadline ? `<span class="muted small">${fmtDeadline(p.deadline)} 마감</span>` : ''}
        <select class="chip-select" data-change="p.status" aria-label="지원서 상태">
          ${Object.entries(P_STATUS).map(([k, v]) => opt(k, v, p.status)).join('')}
        </select>
      </div>
      <div class="ph-actions" ${draft ? 'inert' : ''}>
        ${p.url ? `<a class="btn ghost" href="${esc(p.url)}" target="_blank" rel="noopener">지원 페이지 ↗</a>` : ''}
        <button class="btn ghost" data-act="read-project">전체 읽기</button>
        <button class="btn ghost" data-act="export-project">내보내기</button>
        <a class="btn ghost" href="#/reuse/${p.id}" title="이 양식으로 새 지원서 만들기">양식 재사용</a>
        <button class="btn ghost" data-act="project-settings">지원서 설정</button>
      </div>
    </header>
    ${draft ? EditorSave.recoveryBanner(p) : ''}
    <div class="proj-body ${q ? '' : 'no-q'}" ${draft ? 'inert' : ''}>
      <nav class="qlist" aria-label="문항 목록">
        ${p.questions.map((x, i) => qItemHtml(p, x, i)).join('')}
        ${submitted ? '' : '<button class="btn ghost small add-q" data-act="add-question">+ 문항 추가</button>'}
      </nav>
      <div class="rz" data-rz="ql" role="separator" aria-orientation="vertical" aria-label="문항 목록 너비 조절" tabindex="0" title="끌어서 너비 조절 · 두 번 클릭하면 기본값"></div>
      ${q ? `
      <section class="editor">
        <div class="q-head">
          <div class="q-top">
            <span class="q-badge">${qi + 1}번 문항</span>
            <span class="q-limit">${esc(limitText(q.limit))}</span>
            ${submitted ? '' : '<button class="link-btn" data-act="question-settings">문항 설정</button>'}
          </div>
          <h2 class="q-title">${esc(q.title || '제목 없음')}</h2>
          ${q.prompt ? `<p class="q-prompt">${esc(q.prompt)}</p>` : ''}
        </div>
        <div class="meter" id="meter">
          <div class="meter-row">
            <div class="meter-main"><strong id="m-val">0</strong><span id="m-max"></span></div>
            <div id="paste-compare" hidden></div>
            <span id="m-state" class="m-state"></span>
          </div>
          <div class="meter-bar"><i id="m-fill"></i><b id="m-min" title="최소 분량"></b></div>
          <div class="meter-sub" id="m-sub"></div>
        </div>
        ${submitted ? '<div class="read-only-note">본문을 수정하려면 지원서 상태를 ‘작성 중’으로 바꾸세요.</div>' : ''}
        <div class="answer-wrap">
          <div id="answer-marks" aria-hidden="true"></div>
          <textarea id="ed" data-bind="content" aria-label="자기소개서 본문" ${submitted ? 'readonly' : ''} spellcheck="false"
            placeholder="${submitted ? NO_SAVED_ANSWER : '여기에 작성하세요. 자동으로 저장되고, 수정본이 계속 기록됩니다.'}"></textarea>
        </div>
        <div class="ed-foot">
          <div class="ed-tools">
            <button class="tool" data-act="copy-answer" title="제출용으로 본문 복사">본문 복사</button>
            <button class="tool" data-act="add-comment" title="본문의 일부를 선택하고 첨삭 메모 남기기 (Ctrl+Alt+M)">첨삭 메모</button>
            <button class="tool" data-act="checkpoint" title="지금 상태를 이름 붙은 버전으로 저장 (Ctrl+S)">버전 저장</button>
            <button class="tool" data-act="focus" title="집중 모드 (Esc로 해제)">집중 모드</button>
            <div class="ed-font">
              <button class="tool" data-act="font-toggle" title="본문 글꼴 바꾸기">${S.prefs.font === 'serif' ? '명조' : '고딕'}</button>
              <button class="tool" data-act="font-size" data-d="-1" aria-label="글자 작게">가−</button>
              <button class="tool" data-act="font-size" data-d="1" aria-label="글자 크게">가+</button>
            </div>
          </div>
          <div class="ed-progress">
            <fieldset class="q-stages" aria-label="문항 상태" hidden disabled>
              ${Object.entries(Q_STATUS).map(([key, label]) => `
                <label>
                  <input type="radio" name="question-stage" data-change="q.status" value="${key}">
                  <span>${toolIcon('check')}${label}</span>
                </label>`).join('')}
            </fieldset>
            <span class="save-ind"></span>
          </div>
        </div>
      </section>
      <div class="rz" data-rz="side" role="separator" aria-orientation="vertical" aria-label="오른쪽 패널 너비 조절" tabindex="0" title="끌어서 너비 조절 · 끝까지 밀면 접힘 · 두 번 클릭하면 기본값"></div>
      <aside class="side" id="side"></aside>` : `
      <section class="editor empty-q">
        <p>문항이 없습니다.</p>
        ${submitted ? '지원서 상태를 ‘작성 중’으로 변경하면 문항을 추가할 수 있습니다.' : '<button class="btn primary" data-act="add-question">+ 문항 추가</button>'}
      </section>`}
    </div>
  </div>`;
  watchHeadH();

  if (q) {
    const ed = $('#ed');
    ed.value = q.content;
    syncQuestionStatus(p, q);
    bindAnnotations(ed, q);
    applyEditorPrefs();
    updateCounter();
    renderSide();
  }
  setSaveState(S.saveState);
}

// 접힌 왼쪽 막대의 메뉴를 지원서 제목 아래 가로줄(.proj-body 윗선)에 맞춤.
// 다른 화면에서는 마지막 값을 그대로 둬서 막대가 화면마다 들썩이지 않게 함.
var headRO; // var: 첫 렌더가 이 줄보다 먼저 돌아도 안전
function syncHeadH() {
  const body = $('.proj-body');
  if (!body || !body.offsetParent) return;
  const y = Math.round(body.getBoundingClientRect().top);
  if (y > 20 && y < 240) {
    document.documentElement.style.setProperty('--head-h', y + 'px');
    try { localStorage.setItem('jasoseorab:headH', y); } catch {}
  }
}
try { // 첫 화면이 지원서가 아니어도 지난번 높이로 시작
  const y = Number(localStorage.getItem('jasoseorab:headH'));
  if (y > 20 && y < 240) document.documentElement.style.setProperty('--head-h', y + 'px');
} catch {}
function watchHeadH() {
  const head = $('.proj-head');
  if (!head) return;
  if (!headRO && window.ResizeObserver) headRO = new ResizeObserver(syncHeadH);
  headRO?.disconnect();
  headRO?.observe(head);
  syncHeadH();
}

function syncQuestionStatus(p, q) {
  const group = $('.q-stages');
  const { key, editable } = questionState(p, q);
  const hidden = !editable;
  if (group.hidden !== hidden) group.hidden = group.disabled = hidden;
  for (const radio of group.elements) {
    const checked = editable && radio.value === key;
    if (radio.checked !== checked) radio.checked = checked;
  }
}

function qItemHtml(p, q, i) {
  const { key, label } = questionState(p, q);
  const v = measure(q.content, q.limit), max = Number(q.limit.max) || 0;
  const w = max ? Math.min(100, (v / max) * 100) : v ? 100 : 0;
  const st = meterState(v, q.limit);
  return `<a class="qitem ${S.current?.qid === q.id ? 'active' : ''}" href="#/p/${p.id}/${q.id}" data-qid="${q.id}">
    <span class="qn">${i + 1}</span>
    <span class="qbody">
      <span class="qt">${esc(q.title || '제목 없음')}</span>
      <span class="qmeter">
        <span class="qbar"><i class="st-${st}" style="width:${w}%"></i></span>
        <span class="qcount st-${st}">${fmt(v)}${max ? '/' + fmt(max) : ''}</span>
      </span>
    </span>
    <span class="qstatus qs-${key}" title="${label}" aria-label="${label}">${Q_ICON[key]}</span>
  </a>`;
}

function updateQItem(p, q) {
  if (q === curQuestion()) syncQuestionStatus(p, q);
  const el = $(`.qitem[data-qid="${q.id}"]`);
  if (!el) return;
  const i = p.questions.indexOf(q);
  const tmp = document.createElement('div');
  tmp.innerHTML = qItemHtml(p, q, i);
  el.replaceWith(tmp.firstElementChild);
}

function applyEditorPrefs() {
  const root = document.documentElement.style;
  root.setProperty('--writing-font', S.prefs.font === 'serif' ? 'var(--serif)' : 'var(--sans)');
  root.setProperty('--writing-size', S.prefs.size + 'px');
  root.setProperty('--writing-leading', S.prefs.font === 'serif' ? '2' : '1.9');
  if ($('#ed')) scheduleMarks();
}

function updateCounter() {
  const q = curQuestion();
  if (!q || !$('#m-val')) return;
  const L = q.limit;
  const v = measure(q.content, L);
  const max = Number(L.max) || 0, min = Number(L.min) || 0;
  const st = meterState(v, L);
  $('#m-val').textContent = fmt(v);
  $('#m-max').textContent = max ? ` / ${fmt(max)} ${UNIT_LABEL[L.unit]}` : ` ${UNIT_LABEL[L.unit]}`;
  const stateEl = $('#m-state');
  stateEl.className = `m-state st-${st}`;
  const perChar = L.unit === 'bytes' ? (L.enc === 'euckr' ? 2 : 3) : 1;
  stateEl.textContent = {
    empty: min ? `최소 ${fmt(min)}${UNIT_LABEL[L.unit]}` : '',
    over: `${fmt(v - max)}${UNIT_LABEL[L.unit]} 초과`,
    under: `최소까지 ${fmt(min - v)}${UNIT_LABEL[L.unit]}`,
    ok: max ? `${fmt(max - v)}${UNIT_LABEL[L.unit]} 남음${L.unit === 'bytes' ? ` · 한글 약 ${fmt(Math.floor((max - v) / perChar))}자` : ''}` : '',
  }[st];
  const fill = $('#m-fill');
  fill.style.width = (max ? Math.min(100, (v / max) * 100) : 0) + '%';
  fill.className = `st-${st}`;
  const minEl = $('#m-min');
  minEl.style.display = min && max ? '' : 'none';
  if (min && max) minEl.style.left = Math.min(100, (min / max) * 100) + '%';
  const t = q.content;
  $('#m-sub').innerHTML = [
    `공백 포함 <b>${fmt(charLen(t))}</b>자`,
    `공백 제외 <b>${fmt(charLenNoSpace(t))}</b>자`,
    `UTF-8 <b>${fmt(byteLen(t, 'utf8', L.nl))}</b> Byte`,
    `EUC-KR <b>${fmt(byteLen(t, 'euckr', L.nl))}</b> Byte`,
  ].join('<span class="dot">·</span>');
}

// 긴 문단이 화면에서 여러 줄로 꺾이는 경우에도 첨삭한 구간을 보이게 한다.
function selectPassage(ed, start, length) {
  ed.focus();
  ed.setSelectionRange(start, start + length);
  if (ed.scrollHeight <= ed.clientHeight) return;
  const probe = ed.cloneNode(false);
  probe.value = ed.value.slice(0, start) + 'ㅣ';
  probe.setAttribute('aria-hidden', 'true');
  probe.style.cssText += `;position:absolute;visibility:hidden;width:${ed.offsetWidth}px;min-height:0;height:0;overflow:hidden`;
  ed.after(probe);
  ed.scrollTop = Math.max(0, probe.scrollHeight - ed.clientHeight / 2);
  probe.remove();
}

// ---------- 모달 ----------
let modalOpener;

// locked: 바깥 클릭·Esc로 닫히지 않음 (반드시 골라야 하는 창)
function openModal(html, { wide = false, locked = false, backdropClose = true } = {}) {
  const opener = document.activeElement;
  if (opener && $('#app').contains(opener)) modalOpener = { el: opener, hash: location.hash };
  $('#app').inert = true;
  $('#modal-root').innerHTML = `<div class="modal-back" ${locked || !backdropClose ? '' : 'data-act="modal-back"'}><div class="modal ${wide ? 'wide' : ''} ${locked ? 'locked' : ''}" role="dialog" aria-modal="true" tabindex="-1">${html}</div></div>`;
  const dialog = $('#modal-root .modal');
  if (!dialog) return;
  // 증빙과 연동 화면은 openModal 직후에 내용을 채운다. 편집기 등이 직접 옮긴 포커스는 유지한다.
  queueMicrotask(() => {
    if (!dialog.isConnected) return;
    const title = $('h3, .fm-name', dialog);
    if (title && !dialog.hasAttribute('aria-labelledby')) {
      if (!title.id) title.id = 'modal-title';
      dialog.setAttribute('aria-labelledby', title.id);
    }
    if (dialog.contains(document.activeElement)) return;
    const fields = $$('input:not([type="hidden"]), textarea, select, [contenteditable="true"]', dialog);
    const first = fields.find(el => !el.disabled && !el.closest('[hidden], [inert]') && el.getClientRects().length);
    (first || $('[data-act="modal-close"]', dialog) || dialog).focus({ preventScroll: true });
  });
}

function editingModal() {
  const dialog = $('#modal-root .modal');
  return dialog && $('form[data-form], #note-dialog, spec-extract, .cmp-top', dialog) ? dialog : null;
}

function modalDiscardMessage() {
  if ($('#note-dialog')?.dataset.changed) return '수정한 첨삭 메모를 저장하지 않고 닫을까요?';
  if ($('.compare-modal')?.dataset.edited) return '미리보기에서 선택한 변경을 버리고 닫을까요?';
  const form = $('#modal-root form[data-form]');
  if (form && (form.dataset.reordered || $$('input, textarea, select', form).some(el => {
    if (el.type === 'checkbox' || el.type === 'radio') return el.checked !== el.defaultChecked;
    if (el.tagName === 'SELECT') {
      const initial = [...el.options].findIndex(option => option.defaultSelected);
      return el.selectedIndex !== Math.max(0, initial);
    }
    return el.value !== el.defaultValue;
  }))) return '입력한 내용을 저장하지 않고 닫을까요?';
  if ($$('spec-extract .extract-row input[required]').some(el => el.value !== el.defaultValue)) {
    return '수정한 판독 결과를 적용하지 않고 닫을까요?';
  }
  return '';
}

function closeModal({ saved = false } = {}) {
  if ($('.compare-modal')?.ariaBusy === 'true' || (!saved && $('#modal-root form[data-form]')?.inert)) return;
  const message = !saved && modalDiscardMessage();
  if (message && !confirm(message)) return;
  const note = $('#note-dialog');
  const dialog = $('#modal-root .modal');
  const opener = modalOpener;
  modalOpener = null;
  $('#modal-root').innerHTML = '';
  $('#app').inert = false;
  // 저장하면서 본문이 다시 그려진 경우에는 같은 화면에서 유일한 실행 버튼을 찾는다.
  if (opener) queueMicrotask(() => {
    if ($('#modal-root').children.length || location.hash !== opener.hash || document.activeElement !== document.body) return;
    let target = opener.el;
    if (!target.isConnected && target.dataset.act) {
      const matches = $$('#app [data-act]').filter(el => el.dataset.act === target.dataset.act);
      if (matches.length === 1) target = matches[0];
    }
    if (target.isConnected) target.focus({ preventScroll: true });
  });
  if (note) scheduleMarks();
  if (dialog) queueMicrotask(() => dialog.dispatchEvent(new CustomEvent('modal-closed', { detail: { saved } })));
}

window.addEventListener('beforeunload', e => {
  if ($('#modal-root').children.length && modalDiscardMessage()) {
    e.preventDefault();
    e.returnValue = '';
  }
});

function fv(form, name) { return form.elements.namedItem(name); }

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    toast('복사했습니다');
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    let copied = false;
    try { copied = document.execCommand('copy'); }
    catch { /* 브라우저가 대체 복사도 허용하지 않음 */ }
    finally { ta.remove(); }
    if (copied) toast('복사했습니다');
    else toast('복사하지 못했습니다. 원문을 선택해 직접 복사해 주세요.', 'error');
  }
}

// ---------- 이벤트 ----------
const ACTIONS = {
  'modal-close': () => closeModal(),
  'modal-back': (el, e) => { if (e.target === el) closeModal(); },
  'show-info': () => openModal(`
    <div class="modal-head"><div><h3>데이터 폴더</h3>${S.sync?.on ? '' : '<p class="sy-sub">이 컴퓨터에만 있어요.</p>'}</div><button class="icon-btn" data-act="modal-close" aria-label="닫기">✕</button></div>
    <code class="sy-path block">${esc(S.dataDir)}</code>
    <div class="info-grid">
      <div><b>projects/</b><span>지원서별 현재 내용</span></div>
      <div><b>history/</b><span>문항별 수정 기록</span></div>
      <div><b>backups/</b><span>날마다 그날 마지막 상태</span></div>
      <div><b>files/</b><span>지원서·자격·스펙·소재에 넣어 둔 파일</span></div>
      <div><b>specs.json</b><span>자격·스펙 목록</span></div>
      <div><b>materials.json</b><span>소재 목록</span></div>
      <div><b>trash/</b><span>삭제한 지원서·소재·파일</span></div>
    </div>
    <div class="modal-foot">
      <button class="btn" data-act="open-data">${NAV_I.folder}폴더 열기</button>
      <span class="grow"></span>
      <button class="btn ${S.sync?.on ? 'ghost' : 'primary'}" data-act="sync">${S.sync?.on ? '기기 연동 설정' : '기기 연동하기'}</button>
    </div>`),
  'open-data': () => api('POST', '/sync/open-folder', {}).catch(err => toast(err.message, 'error')),

  'theme-toggle': (el) => AppMotion.switchTheme(el, () => {
    S.prefs.theme = S.prefs.theme === 'dark' ? 'light' : 'dark';
    savePrefs();
    applyTheme();
    renderNav();
    setSaveState(S.saveState);
  }),
  sync: () => openSyncModal(),
  'export-project': () => {
    const p = curProject();
    if (p) location.hash = '#/export/' + p.id;
  },
  'copy-answer': () => copyText(normText(curQuestion()?.content || '')),
  'copy-text': (el) => {
    const q = findProject(el.dataset.pid)?.questions.find((x) => x.id === el.dataset.qid);
    if (q) copyText(normText(q.content));
  },
  focus: () => { document.body.classList.toggle('focus'); scheduleMarks(); $('#ed')?.focus(); },
  'font-toggle': (el) => { S.prefs.font = S.prefs.font === 'serif' ? 'sans' : 'serif'; savePrefs(); applyEditorPrefs(); el.textContent = S.prefs.font === 'serif' ? '명조' : '고딕'; },
  'font-size': (el) => { S.prefs.size = Math.min(24, Math.max(13, S.prefs.size + Number(el.dataset.d))); savePrefs(); applyEditorPrefs(); },

  'project-delete': async (el, _event, tear = null) => {
    const p = curProject();
    if (!p || p.id !== el.dataset.pid) return;
    await saveNow();
    if (!el.isConnected || curProject() !== p) return;
    if (S.dirty.has(p.id) || S.conflict || S.recoveryDrafts.has(p.id)) throw new Error('미저장 내용이 있어 삭제를 취소했습니다.');
    const { key } = await api('DELETE', '/projects/' + p.id);
    S.projects = S.projects.filter(x => x.id !== p.id);
    EditorSave.clearDraft(p.id);
    // 그사이 다른 화면으로 갔다면 찍어 둔 화면을 쓰지 않는다.
    const here = S.current?.pid === p.id;
    if (!here) tear?.close(true);
    const back = { key, pid: p.id, hash: location.hash, scroll: $('#ed')?.scrollTop || 0, tear };
    let offered = false;
    await AppMotion.tearSheet(here ? tear : null, async torn => {
      if (el.isConnected) closeModal({ saved: true });
      if (S.current?.pid !== p.id) return renderNav();
      S.current = null;
      S.fileView = null;
      // 삭제한 주소를 덮어쓰고 메인이 그려진 뒤에만 새 화면을 캡처한다.
      history.replaceState(null, '', '#/');
      await route();
      if (S.route.view !== 'home') return;
      offered = true;
      HomeUndo.offer({ ...back, torn });
    });
    if (!offered) {
      tear?.close(true);
      toast('지원서와 첨부파일을 휴지통으로 옮겼습니다');
    }
  },

};

document.addEventListener('click', (e) => {
  const el = e.target.closest('[data-act]');
  if (!el || el.disabled || el.hasAttribute('data-hold-delete')) return;
  const fn = ACTIONS[el.dataset.act];
  if (fn) {
    if (el.tagName === 'BUTTON') e.preventDefault();
    fn(el, e);
  }
});

let editSelection = null;
document.addEventListener('beforeinput', e => {
  const el = e.target;
  editSelection = el.id === 'ed' ? { start: el.selectionStart, end: el.selectionEnd, inputType: e.inputType } : null;
  // 같은 글을 다시 붙이면 input에서 바로 반환하므로 이전 비교 안내를 미리 닫는다.
  if (editSelection && e.inputType?.startsWith('insertFromPaste')) {
    const hint = $('#paste-compare');
    if (hint) hint.hidden = true;
  }
});

document.addEventListener('input', (e) => {
  const el = e.target;
  const b = el.dataset.bind;
  if (b) {
    const p = curProject(), q = curQuestion();
    if (!p) return;
    if (b === 'content' && q) {
      if (isSubmitted(p) || el.value === q.content) return;
      if (e.inputType?.startsWith('insertFromPaste') && q.content.trim()) {
        const record = EditorSave.rememberPaste(p, q);
        offerPasteComparison(p, q, record, el.value, editSelection);
      }
      const hint = $('#paste-compare');
      if (hint && hint.base === el.value) hint.hidden = true;
      JasoWriting.moveComments(q, el.value, editSelection);
      editSelection = null;
      JasoWriting.setAnswer(q, el.value, e.inputType);
      if (q.comments.length) refreshComments(q);
      S.edited.add(`${p.id}/${q.id}`);
      updateCounter();
      updateQItem(p, q);
      refreshCheck();
    }
    markDirty(p);
    return;
  }
});

document.addEventListener('change', (e) => {
  const el = e.target;
  const c = el.dataset.change;
  if (c) {
    const p = curProject(), q = curQuestion();
    if (c === 'p.status' && p) changeProjectStatus(p, el);
    if (c === 'q.status' && q) {
      if (!questionState(p, q).editable || !Object.hasOwn(Q_STATUS, el.value)) return syncQuestionStatus(p, q);
      q.status = el.value;
      markDirty(p);
      updateQItem(p, q);
    }
  }
});

document.addEventListener('submit', (e) => {
  const form = e.target;
  const kind = form.dataset.form;
  if (!kind) return;
  e.preventDefault();
  if (kind === 'checkpoint') EditorSave.submitCheckpoint(form);
});

document.addEventListener('keydown', (e) => {
  if (e.isComposing || e.defaultPrevented) return;
  const saveKey = (e.ctrlKey || e.metaKey) && !e.altKey && (e.code === 'KeyS' || e.key.toLowerCase() === 's');
  if (saveKey && e.repeat) { e.preventDefault(); return; }
  if (S.route?.view === 'transfer' && !$('#modal-root').children.length) {
    if (saveKey) {
      e.preventDefault();
      toast('미리보기를 확인한 뒤 화면의 버튼을 눌러 주세요.');
    } else if (e.key === 'Escape' && !e.repeat) $('.xfer-back')?.click();
    return;
  }
  if (S.route?.view === 'new' && !$('#modal-root').children.length) {
    if (saveKey) {
      e.preventDefault();
      toast('마지막 단계에서 ‘지원서 만들기’를 누르면 저장돼요.');
    }
    return;
  }
  if ($('#modal-root').children.length) {
    if (saveKey) {
      e.preventDefault();
      const form = $('#note-dialog') || $('#modal-root form[data-form]');
      if (form && !form.inert) form.requestSubmit();
      else if ($('.compare-modal')) $('.compare-modal [data-cmp="save"]:not([hidden],[disabled])')?.click();
      else if ($('spec-extract')) toast('원본을 확인하고 선택한 항목을 적용해 주세요.');
    } else if (e.key === 'Escape') {
      e.preventDefault();
      if (!e.repeat && !$('#modal-root .modal.locked')) closeModal();
    }
    return;
  }
  if (e.key === 'Escape' && $('.tool-more[open]')) {
    const menu = $('.tool-more[open]');
    menu.open = false;
    $('summary', menu).focus();
    return;
  }
  const tab = e.target.closest?.('.tab[data-act="tab"]');
  if (tab && ['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) {
    const tabs = $$('.tab', tab.parentElement);
    const pos = tabs.indexOf(tab);
    const next = e.key === 'Home' ? 0 : e.key === 'End' ? tabs.length - 1
      : (pos + (e.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length;
    e.preventDefault();
    tabs[next].focus();
    tabs[next].click();
    return;
  }
  if (saveKey) {
    e.preventDefault();
    if (S.route.view === 'project' && curQuestion()) EditorSave.checkpoint();
    else if ($('[data-act="library-save"]')) $('[data-act="library-save"]').click();
    else LibraryDrafts.resume().then(requireSaved).then(() => toast('저장했습니다'), err => toast(err.message, 'error'));
    return;
  }
  // Ctrl+B: 왼쪽 메뉴, Ctrl+\: 오른쪽 패널 접기/펼치기
  if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && !$('#modal-root').children.length) {
    if (e.key.toLowerCase() === 'b') { e.preventDefault(); togglePanel('nav'); return; }
    if (e.key === '\\' || e.code === 'Backslash') { e.preventDefault(); togglePanel('side'); return; }
  }
  if (e.key === 'Escape' && document.body.classList.contains('focus')) {
    document.body.classList.remove('focus');
    scheduleMarks();
  }
});

window.addEventListener('hashchange', e => {
  const dialog = editingModal();
  if (dialog) {
    closeModal();
    if (dialog.isConnected) {
      // 뒤로 가기를 취소해도 입력 중인 창과 현재 지원서가 같은 곳을 가리켜야 한다.
      history.replaceState(history.state, '', e.oldURL);
      return;
    }
  }
  route();
});

// 한 창에서 자료 폴더를 전환하는 사이 다른 창의 동시 조회에 서로 다른 폴더가 섞이지 않게 한다.
function sameListFolder(state) {
  return (state.dataDir === undefined || state.dataDir === S.dataDir) &&
    (state.folderId === undefined || (state.folderId || '') === S.listFolderId);
}

function listRecoveryButton(kind) {
  return typeof EditorSave === 'undefined' ? '' : EditorSave.listRecoveryButton?.(kind) || '';
}

// ---------- 시작 ----------
async function init() {
  watchUpdates();
  applyEditorPrefs();
  try {
    const [projects, mats, specs] = await Promise.all([api('GET', '/projects'), api('GET', '/materials/state'), api('GET', '/specs/state')]);
    // 연동 폴더는 위 요청이 처음 연다. 폴더 식별 번호는 그 뒤에 물어야 서로 어긋나지 않는다.
    const info = await api('GET', '/info');
    if (!info.revision || info.revision < 9) {
      $('#main').innerHTML = '<div class="page"><h1>이전 버전의 서버가 실행 중입니다</h1><p>수정 기록과 제출본을 안전하게 보관하려면 자소서랍 서버를 다시 시작한 뒤 새로고침하세요.</p></div>';
      return;
    }
    S.serverRevision = info.revision;
    // 다른 창에서 연동 상태를 갱신해도 이 창의 저장·복구 대상은 다시 열 때까지 유지한다.
    S.dataDir = info.dataDir;
    S.listFolderId = info.sync?.folderId || '';
    if (![mats, specs].every(sameListFolder)) {
      $('#main').innerHTML = '<div class="page"><h1>자료 폴더가 바뀌었습니다</h1><p>새로고침하면 변경된 폴더에서 다시 엽니다.</p></div>';
      return;
    }
    S.specs = specs.list;
    S.specVersion = specs.version;
    SpecFiles.setCounts(specs.files, specs.fileVersions);
    S.projects = projects.map(normalizeProject);
    await EditorSave.loadRecoveryDrafts();
    S.materials = mats.list;
    S.matVersion = mats.version;
    await EditorSave.recoverListDrafts();
    LibraryDrafts.adoptOldFolder(info.sync?.previousDir);
    aiPurgeChats(info.purgedProjects || []);
    LibraryDrafts.load();
    S.sync = info.sync;
    S.trashDays = info.trashDays ?? 30;
    S.broken = info.broken || [];
  } catch (e) {
    if (e.status === 423) return; // 기기 연동 안내가 떠 있음
    $('#main').innerHTML = `<div class="page"><h1>서버에 연결할 수 없습니다</h1><p>터미널에서 <code>node server.js</code>(또는 start.bat)를 실행한 뒤 새로고침하세요.</p><p class="muted small">${esc(e.message)}</p></div>`;
    return;
  }
  await route();
  LibraryDrafts.resume().then(MaterialFiles.tidy).catch(() => {}); // 저장에 실패하면 스스로 다시 시도한다
  restoreUpdateForm();
  WhatsNew.showAfterUpdate();
}

// 지연 로드한 각 화면이 명령과 렌더 함수를 등록한 뒤 한 번만 시작한다.
document.addEventListener('DOMContentLoaded', init, { once: true });
