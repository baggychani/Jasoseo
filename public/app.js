'use strict';

/* =========================================================
   자소서 작업실 — 클라이언트
   ========================================================= */

const APP_VERSION = '1.0.0'; // 왼쪽 메뉴 맨 아래 표시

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
  return r.json();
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

function byteLen(text, enc = 'utf8', nl = 1) {
  let b = 0;
  for (const ch of normText(text)) {
    if (ch === '\n') { b += Number(nl) || 1; continue; }
    const c = ch.codePointAt(0);
    if (enc === 'euckr') b += c < 0x80 ? 1 : 2;
    else b += c < 0x80 ? 1 : c < 0x800 ? 2 : c < 0x10000 ? 3 : 4;
  }
  return b;
}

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
  if (L.min) parts.push(`최소 ${fmt(L.min)}`);
  if (L.max) parts.push(`최대 ${fmt(L.max)}${u}`);
  let s = parts.join(' · ') || '제한 없음';
  if (L.unit === 'bytes') s += ` (한글 ${L.enc === 'euckr' ? 2 : 3}B)`;
  else if (L.unit === 'charsNoSpace') s += ' (공백 제외)';
  return s;
}

// ---------- 상수 ----------
// 본문이 비어 있으면 '작성 전'(따로 고르지 않음). 쓰기 시작하면 아래 셋 중 하나
const Q_STATUS = { draft: '초안', revise: '퇴고 중', done: '완료' };
const qEmpty = (q) => !String(q.content || '').trim();
const P_STATUS = { writing: '작성 중', submitted: '제출 완료', passed: '서류 합격', failed: '불합격', hold: '보류' };
const SNAP_TYPE = { auto: '자동', manual: '직접 저장', guard: '보호 보관', restore: '복원 직전' };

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
  lastSaved: null,
  saveError: '',
  matFilter: { q: '', tag: '' },
  sideMatQuery: '',
  searchQuery: '',
  fileCount: {}, // 지원서 id → 넣어 둔 파일 수 (파일 탭 숫자)
  dataDir: '',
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
  side: { def: 340, def1280: 300, min: 260, max: 760, rail: 40, hide: 'sideHidden', collapseAt: 180 },
};
const EDITOR_MIN = 420; // 글 쓰는 칸은 최소 이만큼 남김
const VIEW_W = 600; // 파일을 패널에서 보는 동안 오른쪽 패널을 최소 이만큼 넓힘
const ICON_PANEL_L = '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" aria-hidden="true"><rect x="1.5" y="2.5" width="13" height="11" rx="2"/><path d="M6 2.5v11"/></svg>';
const ICON_PANEL_R = '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" aria-hidden="true"><rect x="1.5" y="2.5" width="13" height="11" rx="2"/><path d="M10 2.5v11"/></svg>';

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
    status: Q_STATUS[q.status] ? q.status : 'draft', // 옛 'todo'(작성 전)는 초안으로
    materialIds: Array.isArray(q.materialIds) ? q.materialIds : [],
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

function projectDraftContent(p) {
  const { name, role, deadline, url, memo, status, pinned, defaultLimit, questions } = normalizeProject({ ...p });
  return JSON.stringify([name, role, deadline, url, memo, status, pinned, defaultLimit,
    questions.map(({ updatedAt, ...q }) => q)]);
}

function loadRecoveryDrafts() {
  for (const p of S.projects) {
    const draft = store.get('draft:' + p.id, null);
    if (draft?.project?.id === p.id && projectDraftContent(draft.project) !== projectDraftContent(p)) {
      S.recoveryDrafts.set(p.id, draft);
    }
  }
}

// 고정한 지원서가 맨 위, 그다음 작성 중(마감 순) → 끝난 것(최근 순)
function sortProjects(list) {
  const active = (p) => p.status === 'writing' || p.status === 'hold';
  return [...list].sort((a, b) => {
    if (!!a.pinned !== !!b.pinned) return a.pinned ? -1 : 1;
    if (active(a) !== active(b)) return active(a) ? -1 : 1;
    if (active(a)) {
      const da = a.deadline ? new Date(a.deadline).getTime() : Infinity;
      const db = b.deadline ? new Date(b.deadline).getTime() : Infinity;
      if (da !== db) return da - db;
    }
    return (b.updatedAt || 0) - (a.updatedAt || 0);
  });
}

// ---------- 저장 ----------
let saveTimer = null;
let saveChain = Promise.resolve();

function markDirty(p) {
  if (!p) return;
  S.dirty.add(p.id);
  if (!S.recoveryDrafts.has(p.id)) store.set('draft:' + p.id, { t: Date.now(), project: p });
  setSaveState('dirty');
  clearTimeout(saveTimer);
  saveTimer = setTimeout(saveNow, 800);
}

function saveNow() {
  clearTimeout(saveTimer);
  saveChain = saveChain.then(doSave, doSave);
  return saveChain;
}

async function doSave() {
  if (!S.dirty.size) return;
  setSaveState('saving');
  const ids = [...S.dirty];
  S.dirty.clear();
  let failed = false, gone = false;
  for (const id of ids) {
    const p = findProject(id);
    if (!p) continue;
    // 충돌 해결을 기다리는 지원서는 저장하지 않고 붙잡아 둠
    if (S.conflict?.kind === 'project' && S.conflict.id === id) { S.dirty.add(id); continue; }
    try {
      const saved = await api('PUT', '/projects/' + id, p);
      p.updatedAt = saved.updatedAt;
      if (!S.dirty.has(id) && !S.recoveryDrafts.has(id)) store.del('draft:' + id);
    } catch (e) {
      // 다른 창에서 삭제된 지원서: 되살리지 않음 (보내려던 본문은 서버가 수정 기록에 보관함)
      if (e.status === 410) {
        S.dirty.delete(id);
        S.projects = S.projects.filter((x) => x.id !== id);
        if (!S.recoveryDrafts.has(id)) store.del('draft:' + id);
        toast(e.message, 'error');
        gone = true;
        continue;
      }
      S.dirty.add(id);
      if (e.status === 409 && e.data?.conflict) {
        if (!S.conflict) { S.conflict = { kind: 'project', id, server: e.data.server }; openConflict(); }
        continue;
      }
      failed = true;
      S.saveError = e.message;
    }
  }
  if (gone) {
    if (S.route.view === 'project' && !findProject(S.route.pid)) location.hash = '#/';
    else render();
  }
  if (S.conflict) {
    setSaveState('conflict');
  } else if (failed) {
    setSaveState('error');
    clearTimeout(saveTimer);
    saveTimer = setTimeout(saveNow, 5000);
  } else if (S.dirty.size) {
    setSaveState('dirty');
  } else {
    S.lastSaved = Date.now();
    setSaveState('saved');
  }
}

// ---------- 목록 저장: 소재 창고 · 자격·스펙 ----------
// 목록을 통째로 저장. base(서버 버전 해시)가 다르면 서버가 409 → "어느 쪽을 쓸까요?"
// 같은 목록의 저장은 줄을 세워 하나씩 (먼저 보낸 저장이 끝나기 전에 다음 저장이 옛 버전으로 가서 내 저장끼리 충돌하지 않게)
const LISTS = {
  materials: { url: '/materials', items: 'materials', ver: 'matVersion', dirty: 'matDirty', label: '소재 창고' },
  specs: { url: '/specs', items: 'specs', ver: 'specVersion', dirty: 'specDirty', label: '자격·스펙' },
};
const listTimers = {}, listChains = {};
const anyListDirty = () => Object.values(LISTS).some((d) => S[d.dirty]);
// draft: 막 만들고 아직 아무것도 안 쓴 항목. 저장하지 않고, 다른 곳으로 가면 버림 (뭐든 쓰거나 파일을 넣는 순간 진짜 항목이 됨)
const liveItems = (k) => S[LISTS[k].items].filter((x) => !x.draft);
function dropDrafts() {
  const keep = S.route.view === 'specs' ? S.route.sid : S.route.view === 'materials' ? S.route.mid : null;
  for (const d of Object.values(LISTS)) S[d.items] = S[d.items].filter((x) => !x.draft || x.id === keep);
}

function markListDirty(k) {
  S[LISTS[k].dirty] = true;
  setSaveState('dirty');
  clearTimeout(listTimers[k]);
  listTimers[k] = setTimeout(() => saveList(k), 800);
}

function saveList(k) {
  clearTimeout(listTimers[k]);
  const run = () => saveListNow(k);
  listChains[k] = (listChains[k] || Promise.resolve()).then(run, run);
  return listChains[k];
}

async function saveListNow(k) {
  const d = LISTS[k];
  if (!S[d.dirty] || S.conflict?.kind === k) return;
  S[d.dirty] = false;
  setSaveState('saving');
  try {
    const r = await api('PUT', d.url, { base: S[d.ver], list: liveItems(k) });
    S[d.ver] = r.version;
    S.lastSaved = Date.now();
    setSaveState(S.conflict ? 'conflict' : S.dirty.size || anyListDirty() ? 'dirty' : 'saved');
  } catch (e) {
    S[d.dirty] = true;
    if (e.status === 409 && e.data?.conflict) {
      if (!S.conflict) { S.conflict = { kind: k, server: e.data.server, version: e.data.version }; openConflict(); }
      setSaveState('conflict');
      return;
    }
    S.saveError = e.message;
    setSaveState('error');
    clearTimeout(listTimers[k]);
    listTimers[k] = setTimeout(() => saveList(k), 5000);
  }
}

const markMatDirty = () => markListDirty('materials');
const saveMaterials = () => saveList('materials');

// ---------- 충돌 (다른 컴퓨터·다른 창에서 먼저 저장했을 때) ----------
function conflictRows(mine, theirs) {
  const rows = [];
  for (const q of mine.questions) {
    const o = theirs.questions?.find((x) => x.id === q.id);
    const a = normText(q.content), b = normText(o?.content || '');
    if (a !== b) rows.push(`<li><b>${esc(q.title || '제목 없음')}</b> — 이 화면 ${fmt(charLen(a))}자 · 다른 쪽 ${o ? fmt(charLen(b)) + '자' : '없음'}</li>`);
  }
  for (const o of theirs.questions || []) {
    if (!mine.questions.some((q) => q.id === o.id)) rows.push(`<li><b>${esc(o.title || '제목 없음')}</b> — 다른 쪽에만 있는 문항</li>`);
  }
  return rows.length ? `<ul class="small">${rows.join('')}</ul>` : '<p class="small muted">본문은 같고 문항 설정·메모 등만 다릅니다.</p>';
}

function openConflict() {
  const c = S.conflict;
  if (!c) return;
  let what, detail;
  if (c.kind === 'project') {
    const p = findProject(c.id);
    what = `‘${esc(p?.name || '지원서')}’`;
    detail = `<p class="small muted">다른 쪽 마지막 저장: ${esc(fmtTime(c.server.updatedAt))}</p>${p ? conflictRows(p, c.server) : ''}`;
  } else {
    const d = LISTS[c.kind];
    what = d.label;
    detail = `<p class="small">이 화면 ${S[d.items].length}개 · 다른 쪽 ${(c.server || []).length}개</p>`;
  }
  openModal(`
    <div class="modal-head"><h3>다른 곳에서 먼저 수정됐어요</h3></div>
    <p>${what}을(를) 다른 컴퓨터(또는 다른 창)에서 이 화면보다 나중에 저장했습니다. 어느 쪽을 쓸까요?</p>
    ${detail}
    <p class="f-hint">어느 쪽을 골라도 다른 쪽 내용은 지워지지 않습니다. ${c.kind === 'project' ? '문항별 <b>수정 기록</b>에 ‘자동 보관’으로 남아 있어 비교·복원할 수 있습니다.' : '데이터 폴더의 <code>trash/</code>에 통째로 보관됩니다.'}</p>
    <div class="modal-foot">
      <button class="btn" data-act="conflict-mine">이 화면 버전으로 덮어쓰기</button>
      <button class="btn primary" data-act="conflict-theirs">다른 쪽 버전 불러오기</button>
    </div>`, { locked: true });
}

async function resolveConflict(keepMine) {
  const c = S.conflict;
  if (!c) return;
  try {
    if (c.kind === 'project') {
      const p = findProject(c.id);
      if (keepMine && p) {
        const saved = await api('PUT', `/projects/${c.id}?force=1`, p);
        p.updatedAt = saved.updatedAt;
      } else if (p) {
        Object.assign(p, normalizeProject({ ...c.server }));
      }
      S.dirty.delete(c.id);
      if (!S.recoveryDrafts.has(c.id)) store.del('draft:' + c.id);
    } else {
      const d = LISTS[c.kind];
      if (keepMine) {
        const r = await api('PUT', `${d.url}?force=1`, { base: S[d.ver], list: S[d.items] });
        S[d.ver] = r.version;
      } else {
        S[d.items] = c.server || [];
        S[d.ver] = c.version;
      }
      S[d.dirty] = false;
    }
  } catch (e) {
    toast('처리하지 못했습니다: ' + e.message, 'error');
    return;
  }
  S.conflict = null;
  closeModal();
  S.lastSaved = Date.now();
  setSaveState(S.dirty.size || anyListDirty() ? 'dirty' : 'saved');
  render();
  toast(keepMine ? '이 화면 버전으로 저장했습니다' : '다른 쪽 버전을 불러왔습니다');
  saveAll();
}

// 창으로 돌아올 때·주기적으로, 다른 컴퓨터가 바꾼 내용을 불러옴 (이 화면에서 고치는 중이 아닐 때만)
let refreshing = false;
async function refreshFromServer() {
  if (refreshing || S.conflict || document.visibilityState !== 'visible') return;
  if (S.dirty.size || anyListDirty() || $('#modal-root').children.length) return;
  refreshing = true;
  try {
    await saveChain;
    const [projects, mats, specs] = await Promise.all([api('GET', '/projects'), api('GET', '/materials/state'), api('GET', '/specs/state')]);
    // 불러오는 사이에 입력이 시작됐으면 이번엔 건너뜀
    if (S.dirty.size || anyListDirty() || S.conflict) return;
    let changed = false;
    for (const sp of projects) {
      const lp = findProject(sp.id);
      if (!lp) { S.projects.push(normalizeProject(sp)); changed = true; }
      else if (lp.updatedAt !== sp.updatedAt) { Object.assign(lp, normalizeProject(sp)); changed = true; }
    }
    const before = S.projects.length;
    S.projects = S.projects.filter((p) => projects.some((sp) => sp.id === p.id));
    if (S.projects.length !== before) changed = true;
    // 쓰는 중인 새 항목(draft)은 서버에 없으니 그대로 둠
    if (mats.version !== S.matVersion) { S.materials = [...S.materials.filter((x) => x.draft), ...mats.list]; S.matVersion = mats.version; changed = true; }
    if (specs.version !== S.specVersion) { S.specs = [...S.specs.filter((x) => x.draft), ...specs.list]; S.specVersion = specs.version; changed = true; }
    S.specFiles = specs.files || {};
    if (changed) {
      const ed = $('#ed');
      const sel = ed && document.activeElement === ed ? [ed.selectionStart, ed.selectionEnd] : null;
      render();
      const ed2 = $('#ed');
      if (sel && ed2) { ed2.focus(); ed2.setSelectionRange(...sel); }
      toast('다른 곳에서 바뀐 내용을 불러왔습니다');
    }
  } catch { /* 서버가 잠깐 꺼져 있으면 다음에 다시 */ } finally {
    refreshing = false;
  }
}
// 주기적으로 묻지는 않음: 기기 연동 중에 자리를 비운 컴퓨터의 열린 창이 데이터를 계속 붙잡지 않게
window.addEventListener('focus', refreshFromServer);

function saveAll() { return Promise.all([saveNow(), ...Object.keys(LISTS).map(saveList)]); }

function setSaveState(st) {
  S.saveState = st;
  if (st === 'saved' && S.recoveryDrafts.has(S.current?.pid)) st = 'recovery';
  const d = S.lastSaved ? new Date(S.lastSaved) : null;
  const text = {
    dirty: '수정 중…',
    saving: '저장 중…',
    saved: d ? `저장됨 ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}` : '저장됨',
    error: '저장 실패 · 재시도 중',
    conflict: '충돌 · 선택 필요',
    recovery: '임시본 확인 필요',
  }[st];
  for (const el of $$('.save-ind')) {
    el.textContent = text;
    el.dataset.state = st;
    if (st === 'conflict') el.dataset.act = 'conflict-open'; else delete el.dataset.act;
    el.title = st === 'error' ? `${S.saveError}\n브라우저에 임시본이 보관되어 있습니다. 서버(node server.js)가 켜져 있는지 확인하세요.` : '';
  }
}

// 문항을 벗어날 때(다른 문항/화면 이동) 작성 세션 기록 남기기
async function leaveCurrent() {
  const c = S.current;
  if (!c || !c.qid) return;
  await saveNow();
  const key = `${c.pid}/${c.qid}`;
  if (!S.edited.has(key)) return;
  S.edited.delete(key);
  const q = findProject(c.pid)?.questions.find((x) => x.id === c.qid);
  if (q) api('POST', `/projects/${c.pid}/history/${c.qid}`, { type: 'auto', content: q.content }).catch(() => {});
}

window.addEventListener('beforeunload', (e) => {
  const c = S.current;
  if (c?.qid && S.edited.has(`${c.pid}/${c.qid}`)) {
    const q = curQuestion();
    if (q) navigator.sendBeacon(`/api/projects/${c.pid}/history/${c.qid}`, new Blob([JSON.stringify({ type: 'auto', content: q.content })], { type: 'application/json' }));
  }
  if (S.dirty.size || anyListDirty()) {
    for (const id of S.dirty) {
      const p = findProject(id);
      if (p) navigator.sendBeacon('/api/projects/' + id, new Blob([JSON.stringify(p)], { type: 'application/json' }));
    }
    for (const [k, d] of Object.entries(LISTS)) {
      if (S[d.dirty]) navigator.sendBeacon('/api' + d.url, new Blob([JSON.stringify({ base: S[d.ver], list: liveItems(k) })], { type: 'application/json' }));
    }
    e.preventDefault();
    e.returnValue = '';
  }
});

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') saveAll();
  else refreshFromServer();
});

// ---------- 라우팅 ----------
async function route() {
  await leaveCurrent();
  const prevView = S.route?.view;
  const parts = location.hash.replace(/^#\/?/, '').split('/').filter(Boolean).map(decodeURIComponent);
  if (parts[0] === 'p' && parts[1]) S.route = { view: 'project', pid: parts[1], qid: parts[2] };
  else if (parts[0] === 'materials') S.route = { view: 'materials', mid: parts[1] };
  else if (parts[0] === 'specs') S.route = { view: 'specs', sid: parts[1] };
  else if (parts[0] === 'search') S.route = { view: 'search' };
  else if (parts[0] === 'trash') S.route = { view: 'trash' };
  else S.route = { view: 'home' };
  dropDrafts();
  document.body.classList.remove('focus');
  // 자격·스펙 안에서 항목만 바꿀 때는 목록·검색칸은 두고 오른쪽만 바꿈 (깜빡임 없이)
  if (prevView === 'specs' && S.route.view === 'specs' && $('#spec-detail')) { softSpecs(); renderNav(); return; }
  render();
  $('#main').scrollTop = 0;
}

function render() {
  const v = S.route.view;
  if (v !== 'project') S.current = null;
  $('#main').dataset.view = v; // 화면별 스크롤바 자리 (style.css 맨 아래)
  applyLayout();
  if (v === 'project') renderProject();
  else if (v === 'materials') renderMaterials();
  else if (v === 'specs') renderSpecs();
  else if (v === 'search') renderSearch();
  else if (v === 'trash') renderTrash();
  else renderHome();
  renderNav();
  setSaveState(S.saveState);
}

// ---------- 사이드 내비 ----------
const NAV_RAIL = [ // 접힌 왼쪽 막대: [화면, 주소, 짧은 이름, 툴팁]
  ['home', '#/', '홈', '홈'],
  ['materials', '#/materials', '소재', '소재 창고'],
  ['specs', '#/specs', '스펙', '자격·스펙'],
  ['search', '#/search', '검색', '답변 검색'],
  ['trash', '#/trash', '휴지통', '휴지통'],
];
const NAV_ICON = { home: 'home', materials: 'mat', specs: 'spec', search: 'search', trash: 'trash' };
function renderNav() {
  const v = S.route.view;
  if (S.prefs.navHidden) {
    $('#nav').innerHTML = `
    <div class="nav-rail">
      <div class="rail-head"><button class="icon-btn panel-btn" data-act="toggle-nav" title="메뉴 펼치기 (Ctrl+B)" aria-label="메뉴 펼치기">${ICON_PANEL_L}</button></div>
      ${NAV_RAIL.map(([view, href, label, title]) => `<a href="${href}" class="rail-tab ${v === view ? 'active' : ''}" title="${title}">${NAV_I[NAV_ICON[view]]}<span>${label}</span></a>`).join('')}
      <span class="save-ind"></span>
    </div>`;
    return;
  }
  const ps = sortProjects(S.projects);
  $('#nav').innerHTML = `
    <div class="brand-row">
      <a class="brand" href="#/"><span class="logo">${LOGO_SVG}</span><span class="bn">자소서<em>작업실</em></span></a>
      <button class="icon-btn panel-btn" data-act="toggle-nav" title="메뉴 접기 (Ctrl+B)" aria-label="메뉴 접기">${ICON_PANEL_L}</button>
    </div>
    <nav class="nav-links">
      <a href="#/" class="${v === 'home' ? 'active' : ''}">${NAV_I.home}<span>홈</span></a>
      <a href="#/materials" class="${v === 'materials' ? 'active' : ''}">${NAV_I.mat}<span>소재 창고</span><span class="count">${liveItems('materials').length}</span></a>
      <a href="#/specs" class="${v === 'specs' ? 'active' : ''}">${NAV_I.spec}<span>자격·스펙</span><span class="count">${liveItems('specs').length}</span></a>
      <a href="#/search" class="${v === 'search' ? 'active' : ''}">${NAV_I.search}<span>답변 검색</span></a>
      <a href="#/trash" class="${v === 'trash' ? 'active' : ''}">${NAV_I.trash}<span>휴지통</span></a>
    </nav>
    <div class="nav-sec"><span>지원서</span><button class="icon-btn" data-act="new-project" title="새 지원서" aria-label="새 지원서">+</button></div>
    <div class="nav-projects">
      ${ps.map((p) => {
        const dd = p.status === 'writing' ? dday(p.deadline) : null;
        return `<a href="#/p/${p.id}" class="navproj ${S.route.pid === p.id ? 'active' : ''} ${p.status !== 'writing' ? 'inactive' : ''} ${p.pinned ? 'pinned' : ''}">
          <span class="np-name">${p.pinned ? PIN_SVG : ''}${esc(p.name)}</span>
          ${dd ? `<span class="dd ${dd.cls}">${dd.label}</span>` : p.status !== 'writing' ? statusPill(p.status, 'np-st') : ''}
          ${pinBtn(p)}
        </a>`;
      }).join('') || '<p class="nav-empty">아직 지원서가 없습니다.</p>'}
    </div>
    <div class="nav-foot">
      ${syncCardHTML()}
      <div class="foot-acts">
        <button class="foot-btn" data-act="export-all" title="모든 지원서와 소재를 JSON 파일 하나로 내려받기">${NAV_I.download}<span>백업</span></button>
        <button class="foot-btn" data-act="show-info" title="데이터가 저장되는 폴더">${NAV_I.folder}<span>데이터</span></button>
        <button class="foot-btn" data-act="theme-toggle" title="${S.prefs.theme === 'dark' ? '밝은 화면으로' : '어두운 화면으로'}">${S.prefs.theme === 'dark' ? NAV_I.sun : NAV_I.moon}<span>${S.prefs.theme === 'dark' ? '라이트' : '다크'}</span></button>
      </div>
      <div class="nav-credit">© 2026 배기찬 · v${APP_VERSION}</div>
    </div>`;
}

// 로고: 만년필 촉 (public/icon.svg와 같은 그림)
const LOGO_SVG = '<svg viewBox="0 0 64 64" aria-hidden="true"><rect width="64" height="64" rx="14" fill="#2b2a27"/><g transform="translate(32 33) rotate(35) scale(1.14) translate(-32 -30)"><rect x="24.5" y="9" width="15" height="7" rx="2" fill="#e0703a"/><path d="M22.5 18.5h19c0 6-1 11.5-3.6 17L32 51l-5.9-15.5c-2.6-5.5-3.6-11-3.6-17z" fill="#f5efe6"/><path d="M32 50.5V35.8" stroke="#2b2a27" stroke-width="2" stroke-linecap="round"/><circle cx="32" cy="33" r="2.9" fill="#2b2a27"/></g></svg>';

// 내비 아이콘 (선, currentColor)
const navSvg = (d) => `<svg class="ni" viewBox="0 0 16 16" aria-hidden="true">${d}</svg>`;
const NAV_I = {
  home: navSvg('<path d="M2.6 7.2 8 2.8l5.4 4.4v6a.9.9 0 0 1-.9.9H9.6V10H6.4v4.1H3.5a.9.9 0 0 1-.9-.9z"/>'),
  mat: navSvg('<rect x="2.5" y="5.3" width="11" height="8.2" rx="1.6"/><path d="M4.3 3.4h7.4M6.2 1.8h3.6M6 8.6h4"/>'),
  spec: navSvg('<rect x="2.3" y="2.3" width="11.4" height="8.4" rx="1.4"/><path d="M4.8 5h6.4M4.8 7.4h3.4"/><circle cx="10.6" cy="10.6" r="2"/><path d="m9.6 12.4-.5 2.1 1.5-.8 1.5.8-.5-2.1"/>'),
  search: navSvg('<circle cx="7" cy="7" r="4.4"/><path d="m10.3 10.3 3.3 3.3"/>'),
  trash: navSvg('<path d="M2.6 4.3h10.8M6.3 4.3V2.8h3.4v1.5M3.9 4.3l.7 8.6a1.1 1.1 0 0 0 1.1 1h4.6a1.1 1.1 0 0 0 1.1-1l.7-8.6M6.6 7v4.2M9.4 7v4.2"/>'),
  download: navSvg('<path d="M8 2.3v7.6M4.9 7l3.1 3.1L11.1 7M2.8 11.2v1.3a1.2 1.2 0 0 0 1.2 1.2h8a1.2 1.2 0 0 0 1.2-1.2v-1.3"/>'),
  folder: navSvg('<path d="M2.3 4.8a1.3 1.3 0 0 1 1.3-1.3h2.7l1.4 1.5h4.7a1.3 1.3 0 0 1 1.3 1.3v5.6a1.3 1.3 0 0 1-1.3 1.3H3.6a1.3 1.3 0 0 1-1.3-1.3z"/>'),
  moon: navSvg('<path d="M13.2 9.6A5.4 5.4 0 0 1 6.4 2.8a5.4 5.4 0 1 0 6.8 6.8z"/>'),
  sun: navSvg('<circle cx="8" cy="8" r="2.8"/><path d="M8 1.6v1.3M8 13.1v1.3M1.6 8h1.3M13.1 8h1.3M3.5 3.5l.9.9M11.6 11.6l.9.9M3.5 12.5l.9-.9M11.6 4.4l.9-.9"/>'),
};

// ---------- 홈 ----------
function questionDone(q) {
  return q.status === 'done' && !qEmpty(q);
}

function renderHome() {
  const ps = sortProjects(S.projects);
  const recent = S.projects
    .flatMap((p) => p.questions.map((q, i) => ({ p, q, i })))
    .filter((x) => x.q.updatedAt && x.q.content) // updatedAt은 본문을 실제로 고쳤을 때만 바뀜 (열어 보기만 하면 그대로)
    .sort((a, b) => b.q.updatedAt - a.q.updatedAt)
    .slice(0, 8);

  $('#main').innerHTML = `
  <div class="page home">
    <header class="page-head">
      <div>
        <h1>자소서 작업실</h1>
        <p class="muted">쓰는 동안 자동 저장되고, 수정본은 문항별로 계속 기록됩니다.</p>
      </div>
      <button class="btn primary" data-act="new-project">+ 새 지원서</button>
    </header>
    ${S.broken?.length ? `
    <div class="banner warn">
      <span>읽을 수 없는 지원서 파일이 있어 목록에서 뺐습니다: <code>${S.broken.map(esc).join(', ')}</code><br>
      데이터 폴더의 <code>backups/날짜/</code>에 날짜별 사본이 있고, 문항별 수정 기록(<code>history/</code>)도 남아 있습니다.</span>
      <span><button class="btn small" data-act="show-info">데이터 폴더</button></span>
    </div>` : ''}

    ${ps.length ? `
    <div class="home-layout">
      <section>
        <h3 class="sec-title">지원서</h3>
        <div class="pcards">${ps.map(projectCard).join('')}</div>
      </section>
      <aside class="home-recent">
        <h3 class="sec-title">최근 작성</h3>
        ${recent.length ? `<ul class="recent-list">${recent.map(({ p, q, i }) => `
          <li><a href="#/p/${p.id}/${q.id}">
            <span class="pl-main">${i + 1}. ${esc(q.title || '제목 없음')}</span>
            <span class="pl-sub"><span class="rl-name">${esc(p.name)}</span><span class="rl-time">${fmtTime(q.updatedAt)}</span></span>
          </a></li>`).join('')}</ul>` : '<p class="muted small">본문을 고치면 여기에 나옵니다.</p>'}
        ${typeof specExpiringHTML === 'function' ? specExpiringHTML() : ''}
      </aside>
    </div>` : `
    <section class="hero-empty">
      <h2>첫 지원서를 만들어 보세요</h2>
      <p>기관 이름과 문항을 붙여넣으면 문항이 자동으로 나뉘고, 분량 기준(바이트/글자)도 문항마다 맞출 수 있습니다.</p>
      <button class="btn primary" data-act="new-project">+ 새 지원서</button>
    </section>`}
  </div>`;
}

// 똑바로 선 압정 (머리 · 몸통 · 바늘)
const PIN_SVG = '<svg class="pin-i" viewBox="0 0 16 16" aria-hidden="true"><path d="M5 1.2h6v1.4l-1.1.8v3.2l2.4 2.3v1.4H3.7V8.9l2.4-2.3V3.4L5 2.6z"/><path d="M7.35 10.3h1.3v4.1L8 15.4l-.65-1z"/></svg>';
// 상태 배지: 색을 못 가려도 알 수 있게 모양(아이콘)과 채움 정도를 다르게
const ST_ICON = {
  writing: '<path d="M10.8 2.6l2.6 2.6-7.6 7.6-3.3.7.7-3.3z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/>',
  submitted: '<path d="M2.5 8 13.5 2.8 10.6 13.4 7.6 9.2zM7.6 9.2l5.9-6.4" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/>',
  passed: '<path d="M3 8.4l3.2 3.2L13 4.6" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>',
  failed: '<path d="M4.2 4.2l7.6 7.6M11.8 4.2l-7.6 7.6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',
  hold: '<path d="M5.5 3.5v9M10.5 3.5v9" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/>',
};
// 왼쪽 목록(np-st)은 아이콘만, 이름은 마우스를 올리면
function statusPill(status, cls = 'pstatus') {
  const icon = `<svg class="ps-i" viewBox="0 0 16 16" aria-hidden="true">${ST_ICON[status] || ''}</svg>`;
  if (cls === 'np-st') return `<span class="np-st ps-${status}" title="${P_STATUS[status]}" role="img" aria-label="${P_STATUS[status]}">${icon}</span>`;
  return `<span class="${cls} ps-${status}">${icon}${P_STATUS[status]}</span>`;
}
function pinBtn(p) {
  return `<button class="pin-btn ${p.pinned ? 'on' : ''}" data-act="pin" data-pid="${p.id}" title="${p.pinned ? '고정 풀기' : '맨 위에 고정'}" aria-label="${p.pinned ? '고정 풀기' : '맨 위에 고정'}" aria-pressed="${p.pinned}">${PIN_SVG}</button>`;
}

function projectCard(p) {
  const dd = p.status === 'writing' ? dday(p.deadline) : null;
  const done = p.questions.filter(questionDone).length;
  return `<a class="pcard ${p.pinned ? 'pinned' : ''}" href="#/p/${p.id}">
    <div class="pc-top">
      ${statusPill(p.status)}
      ${dd ? `<span class="dd ${dd.cls}">${dd.label}</span>` : ''}
      <span class="grow"></span>
      ${pinBtn(p)}
    </div>
    <div class="pc-name">${esc(p.name)}</div>
    <div class="pc-role">${esc(p.role) || '&nbsp;'}</div>
    <div class="pc-bar" aria-hidden="true"><i style="width:${p.questions.length ? done / p.questions.length * 100 : 0}%"></i></div>
    <div class="pc-foot">
      <span>문항 ${done}/${p.questions.length} 완료</span>
      <span>${p.deadline ? fmtDeadline(p.deadline) + ' 마감' : fmtTime(p.updatedAt)}</span>
    </div>
  </a>`;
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

  const dd = p.status === 'writing' ? dday(p.deadline) : null;
  const draft = S.recoveryDrafts.get(p.id);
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
        <button class="btn ghost" data-act="export-project">텍스트로 내보내기</button>
        <button class="btn ghost" data-act="project-settings">지원서 설정</button>
      </div>
    </header>
    ${draft ? `
    <div class="banner warn" role="status">
      <span>서버에 저장된 글과 다른 임시본이 이 브라우저에 있습니다 (${fmtTime(draft.t)}).</span>
      <span><button class="btn small primary" data-act="draft-restore">임시본 복구</button> <button class="btn small ghost" data-act="draft-discard">서버본 사용</button></span>
    </div>` : ''}
    <div class="proj-body ${q ? '' : 'no-q'}" ${draft ? 'inert' : ''}>
      <nav class="qlist" aria-label="문항 목록">
        ${p.questions.map((x, i) => qItemHtml(p, x, i)).join('')}
        <button class="btn ghost small add-q" data-act="add-question">+ 문항 추가</button>
      </nav>
      <div class="rz" data-rz="ql" role="separator" aria-orientation="vertical" aria-label="문항 목록 너비 조절" tabindex="0" title="끌어서 너비 조절 · 두 번 클릭하면 기본값"></div>
      ${q ? `
      <section class="editor">
        <div class="q-head">
          <div class="q-top">
            <span class="q-badge">${qi + 1}번 문항</span>
            <select class="chip-select small" data-change="q.status" aria-label="문항 상태" ${qEmpty(q) ? 'hidden' : ''}>
              ${Object.entries(Q_STATUS).map(([k, v]) => opt(k, v, q.status)).join('')}
            </select>
            <span class="q-limit">${esc(limitText(q.limit))}</span>
            <button class="link-btn" data-act="question-settings">문항 설정</button>
          </div>
          <h2 class="q-title">${esc(q.title || '제목 없음')}</h2>
          ${q.prompt ? `<p class="q-prompt">${esc(q.prompt)}</p>` : ''}
        </div>
        <div class="meter" id="meter">
          <div class="meter-row">
            <div class="meter-main"><strong id="m-val">0</strong><span id="m-max"></span></div>
            <span id="m-state" class="m-state"></span>
          </div>
          <div class="meter-bar"><i id="m-fill"></i><b id="m-min" title="최소 분량"></b></div>
          <div class="meter-sub" id="m-sub"></div>
        </div>
        <textarea id="ed" data-bind="content" aria-label="자기소개서 본문" spellcheck="false" placeholder="여기에 작성하세요. 자동으로 저장되고, 수정본이 계속 기록됩니다."></textarea>
        <div class="ed-foot">
          <div class="ed-tools">
            <button class="tool" data-act="copy-answer" title="제출용으로 본문 복사">본문 복사</button>
            <button class="tool" data-act="checkpoint" title="지금 상태를 이름 붙은 버전으로 저장 (Ctrl+S)">버전 저장</button>
            <button class="tool" data-act="focus" title="집중 모드 (Esc로 해제)">집중 모드</button>
            <span class="sep"></span>
            <button class="tool" data-act="font-toggle" title="본문 글꼴 바꾸기">${S.prefs.font === 'serif' ? '명조' : '고딕'}</button>
            <button class="tool" data-act="font-size" data-d="-1" aria-label="글자 작게">가−</button>
            <button class="tool" data-act="font-size" data-d="1" aria-label="글자 크게">가+</button>
          </div>
          <span class="save-ind"></span>
        </div>
      </section>
      <div class="rz" data-rz="side" role="separator" aria-orientation="vertical" aria-label="오른쪽 패널 너비 조절" tabindex="0" title="끌어서 너비 조절 · 끝까지 밀면 접힘 · 두 번 클릭하면 기본값"></div>
      <aside class="side" id="side"></aside>` : `
      <section class="editor empty-q">
        <p>문항이 없습니다.</p>
        <button class="btn primary" data-act="add-question">+ 문항 추가</button>
      </section>`}
    </div>
  </div>`;
  watchHeadH();

  if (q) {
    const ed = $('#ed');
    ed.value = q.content;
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
    try { localStorage.setItem('jasoseol:headH', y); } catch {}
  }
}
try { // 첫 화면이 지원서가 아니어도 지난번 높이로 시작
  const y = Number(localStorage.getItem('jasoseol:headH'));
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

function qItemHtml(p, q, i) {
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
    <span class="qstatus ${qEmpty(q) ? '' : 'qs-' + q.status}" title="${qEmpty(q) ? '작성 전' : Q_STATUS[q.status]}"></span>
  </a>`;
}

function updateQItem(p, q) {
  const el = $(`.qitem[data-qid="${q.id}"]`);
  if (!el) return;
  const i = p.questions.indexOf(q);
  const tmp = document.createElement('div');
  tmp.innerHTML = qItemHtml(p, q, i);
  el.replaceWith(tmp.firstElementChild);
}

function applyEditorPrefs() {
  const ed = $('#ed');
  if (!ed) return;
  ed.classList.toggle('serif', S.prefs.font === 'serif');
  ed.style.fontSize = S.prefs.size + 'px';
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
    `UTF-8 <b>${fmt(byteLen(t, 'utf8', L.nl))}</b>B`,
    `EUC-KR <b>${fmt(byteLen(t, 'euckr', L.nl))}</b>B`,
  ].join('<span class="dot">·</span>');
}

// ---------- 오른쪽 패널 ----------
const TABS = { memo: '메모', mat: '소재', ai: 'ChatGPT', files: '파일', hist: '수정 기록', check: '점검' };
// 접힌 막대용: 아이콘 + 짧은 이름 (글자를 세로로 세우지 않음)
const RAIL_TAB = {
  memo: ['메모', navSvg('<path d="M10.8 2.6l2.6 2.6-7.6 7.6-3.3.7.7-3.3z"/><path d="M9.3 4.1l2.6 2.6"/>')],
  mat: ['소재', NAV_I.mat],
  ai: ['GPT', '<svg class="ni" viewBox="0 0 16 16" aria-hidden="true" style="fill:currentColor;stroke:none"><path d="M6.5 1.8l1.1 3.1 3.1 1.1-3.1 1.1-1.1 3.1-1.1-3.1-3.1-1.1 3.1-1.1zM12 9.2l.6 1.7 1.7.6-1.7.6-.6 1.7-.6-1.7-1.7-.6 1.7-.6z"/></svg>'],
  files: ['파일', navSvg('<path d="M12.6 7.6 8 12.2a3 3 0 0 1-4.2-4.2l4.9-4.9a2 2 0 0 1 2.8 2.8L6.7 10.7a1 1 0 0 1-1.4-1.4l4.3-4.3"/>')],
  hist: ['기록', navSvg('<circle cx="8" cy="8" r="5.6"/><path d="M8 4.9V8l2.1 1.4"/>')],
  check: ['점검', navSvg('<path d="M2.8 4.3l1.3 1.3 2.2-2.4M2.8 10.3l1.3 1.3 2.2-2.4M8.6 4.6h4.6M8.6 10.6h4.6"/>')],
};

function renderSide() {
  const side = $('#side');
  if (!side) return;
  if (!TABS[S.prefs.tab]) S.prefs.tab = 'memo';
  if (S.prefs.sideHidden) {
    side.innerHTML = `
    <div class="side-rail">
      <button class="icon-btn panel-btn" data-act="toggle-side" title="패널 펼치기 (Ctrl+\\)" aria-label="오른쪽 패널 펼치기">${ICON_PANEL_R}</button>
      ${Object.entries(TABS).map(([k, v]) => `<button class="rail-tab ${S.prefs.tab === k ? 'active' : ''}" data-act="side-open" data-tab="${k}" title="${v} 열기">${RAIL_TAB[k][1]}<span>${RAIL_TAB[k][0]}</span></button>`).join('')}
    </div>`;
    return;
  }
  side.innerHTML = `
    <div class="side-head">
      <div class="tabs" role="tablist" aria-label="작성 도구">
        ${Object.entries(TABS).map(([k, v]) => `<button role="tab" class="tab ${S.prefs.tab === k ? 'active' : ''}" data-act="tab" data-tab="${k}" aria-selected="${S.prefs.tab === k}" tabindex="${S.prefs.tab === k ? 0 : -1}" aria-controls="tab-body" id="side-tab-${k}">${v}${k === 'mat' ? matCountBadge() : k === 'files' && S.fileCount[curProject()?.id] ? ` <span class="count">${S.fileCount[curProject().id]}</span>` : ''}</button>`).join('')}
      </div>
      <button class="icon-btn panel-btn" data-act="toggle-side" title="패널 접기 (Ctrl+\\)" aria-label="오른쪽 패널 접기">${ICON_PANEL_R}</button>
    </div>
    <div class="tab-body" id="tab-body" role="tabpanel" aria-labelledby="side-tab-${S.prefs.tab}"></div>`;
  renderTabBody();
}

function matCountBadge() {
  const q = curQuestion();
  const n = q ? q.materialIds.filter((id) => S.materials.some((m) => m.id === id)).length : 0;
  return n ? ` <span class="count">${n}</span>` : '';
}

function renderTabBody() {
  const body = $('#tab-body');
  if (!body) return;
  const t = S.prefs.tab;
  if (t !== 'files') body.classList.remove('viewing');
  body.classList.toggle('ai-mode', t === 'ai');
  if (t === 'memo') renderMemoTab(body);
  else if (t === 'mat') renderMatTab(body);
  else if (t === 'ai') { if (typeof renderAiTab === 'function') renderAiTab(body); }
  else if (t === 'files') renderFilesTab(body);
  else if (t === 'hist') renderHistTab(body);
  else if (t === 'check') renderCheckTab(body);
}

// --- 메모 탭
function renderMemoTab(body) {
  const p = curProject(), q = curQuestion();
  const sim = similarQuestions(p, q);
  body.innerHTML = `
    <label class="field">
      <span class="f-label">문항 메모 · 개요</span>
      <textarea data-bind="q.memo" rows="8" placeholder="핵심 메시지, 개요, 넣을 키워드, 첨삭 받은 내용…"></textarea>
    </label>
    <label class="field">
      <span class="f-label">지원서 공통 메모</span>
      <span class="f-hint">기관 정보, 인재상, 직종 설명 등 — 이 지원서의 모든 문항에서 보입니다.</span>
      <textarea data-bind="p.memo" rows="8" placeholder="예) 인재상, 사업 분야, 파견국 정보, 공고 핵심 문구…"></textarea>
    </label>
    <div class="similar">
      <h4>다른 지원서의 비슷한 문항</h4>
      ${sim.length ? sim.map(({ p: op, q: oq, i }) => `
        <details class="sim">
          <summary><span class="sim-t">${i + 1}. ${esc(oq.title)}</span><span class="sim-s">${esc(op.name)} · ${fmt(measure(oq.content, oq.limit))}${UNIT_LABEL[oq.limit.unit]}</span></summary>
          <div class="sim-body">${esc(oq.content) || '<span class="muted">(비어 있음)</span>'}</div>
          <div class="sim-foot"><a href="#/p/${op.id}/${oq.id}">이 문항 열기</a> <button class="link-btn" data-act="copy-text" data-pid="${op.id}" data-qid="${oq.id}">본문 복사</button></div>
        </details>`).join('') : '<p class="muted small">제목이 비슷한 문항이 다른 지원서에 생기면 여기에 표시됩니다. 예전 답변을 다시 활용할 때 쓰세요.</p>'}
    </div>`;
  $('[data-bind="q.memo"]', body).value = q.memo;
  $('[data-bind="p.memo"]', body).value = p.memo;
}

const PARTICLES = ['으로서', '으로', '에서', '에게', '까지', '부터', '이나', '하고', '하는', '하게', '하여', '해서', '로서', '은', '는', '이', '가', '을', '를', '에', '의', '로', '와', '과', '도', '만'];
function stripParticle(w) {
  for (const pt of PARTICLES) if (w.endsWith(pt) && w.length - pt.length >= 2) return w.slice(0, -pt.length);
  return w;
}
const Q_STOP = new Set(['무엇입니까', '무엇인가요', '무엇', '대해', '대하여', '기술해', '기술하여', '주십시오', '주세요', '작성해', '작성하여', '본인', '자신', '있는', '관련', '통해', '그리고', '어떤', '인한', '또는', '위해', '경우', '바랍니다', '서술하시오', '서술해', '구체적', '구체적으로', '내용', '사례', '기술', '작성', '서술', '입니까', '있습니까', '하십시오']);

function qTokens(q) {
  const words = ((q.title || '') + ' ' + (q.prompt || '')).match(/[가-힣A-Za-z]{2,}/g) || [];
  return new Set(words.map(stripParticle).filter((w) => w.length >= 2 && !Q_STOP.has(w)));
}

function similarQuestions(p, q) {
  const mine = qTokens(q);
  if (!mine.size) return [];
  const out = [];
  for (const op of S.projects) {
    if (op.id === p.id) continue;
    op.questions.forEach((oq, i) => {
      if (!oq.content.trim()) return;
      const theirs = qTokens(oq);
      let score = 0;
      for (const w of mine) if (theirs.has(w)) score++;
      if (score) out.push({ p: op, q: oq, i, score });
    });
  }
  return out.sort((a, b) => b.score - a.score || (b.q.updatedAt || 0) - (a.q.updatedAt || 0)).slice(0, 4);
}

// --- 소재 탭
function materialUsage(mid) {
  const uses = [];
  for (const p of S.projects) p.questions.forEach((q, i) => { if (q.materialIds.includes(mid)) uses.push({ p, q, i }); });
  return uses;
}

function matMatches(m, query) {
  if (!query) return true;
  const hay = [m.title, m.period, m.role, (m.tags || []).join(' '), m.situation, m.action, m.result, m.lesson, m.notes].join(' ').toLowerCase();
  return query.toLowerCase().split(/\s+/).filter(Boolean).every((w) => hay.includes(w));
}

function renderMatTab(body) {
  body.innerHTML = `
    <div class="side-search">
      <input id="side-mat-search" type="search" placeholder="소재 검색" value="${esc(S.sideMatQuery)}">
      <button class="btn small" data-act="new-material" data-link="1">+ 추가</button>
    </div>
    <div id="side-mat-list"></div>`;
  renderSideMatList();
}

function renderSideMatList() {
  const body = $('#side-mat-list');
  if (!body) return;
  const p = curProject(), q = curQuestion();
  const linked = S.materials.filter((m) => q.materialIds.includes(m.id));
  const others = S.materials.filter((m) => !q.materialIds.includes(m.id) && matMatches(m, S.sideMatQuery));
  const card = (m, on) => {
    const uses = materialUsage(m.id).filter((u) => u.q.id !== q.id);
    const sameProj = uses.filter((u) => u.p.id === p.id);
    const otherProj = uses.filter((u) => u.p.id !== p.id);
    return `<div class="smat ${on ? 'on' : ''}">
      <div class="smat-head">
        <button class="smat-toggle" data-act="toggle-mat" data-mid="${m.id}" aria-pressed="${on}" title="${on ? '이 문항에서 빼기' : '이 문항에 사용'}">${on ? '✓' : '+'}</button>
        <div class="smat-t">
          <div class="smat-title">${esc(m.title || '제목 없는 소재')}</div>
          <div class="smat-meta">${esc([m.period, (m.tags || []).map((t) => '#' + t).join(' ')].filter(Boolean).join(' · '))}</div>
          ${sameProj.length ? `<div class="smat-warn">이 지원서 ${sameProj.map((u) => u.i + 1 + '번').join(', ')}에서도 사용 중</div>` : ''}
          ${otherProj.length ? `<div class="smat-info">다른 지원서 ${otherProj.length}곳에서 사용</div>` : ''}
        </div>
      </div>
      <details class="smat-detail">
        <summary>내용 보기</summary>
        ${matFieldsView(m)}
        <a class="small" href="#/materials/${m.id}">소재 창고에서 편집 →</a>
      </details>
    </div>`;
  };
  body.innerHTML = `
    ${linked.length ? `<h4 class="side-h">이 문항에 쓰는 소재</h4>${linked.map((m) => card(m, true)).join('')}` : `<p class="muted small">이 문항에 쓸 소재를 골라 <b>+</b>로 연결하세요. 같은 지원서 안에서 소재가 겹치면 알려 줍니다.</p>`}
    ${linked.length && others.length ? '<h4 class="side-h">다른 소재</h4>' : ''}
    ${others.map((m) => card(m, false)).join('') || (
      !S.materials.length ? '<p class="muted small">소재 창고가 비어 있습니다. <b>+ 새 소재</b>로 경험을 정리해 보세요.</p>'
      : S.sideMatQuery ? '<p class="muted small">검색 결과가 없습니다.</p>' : '')}`;
}

const MAT_FIELDS = [
  ['situation', '상황 · 배경', '언제, 어디서, 어떤 문제/과제가 있었나'],
  ['action', '내가 한 일', '내 역할과 구체적인 행동'],
  ['result', '결과 · 수치', '변화, 성과, 숫자로 보여줄 수 있는 것'],
  ['lesson', '배운 점 · 연결 가치관', '이 경험이 나를 어떻게 바꿨나, 어떤 문항에 어울리나'],
];

// 편집 화면 옆 패널용: 자유 메모를 맨 위에 크게
function matFieldsView(m) {
  const rows = [['notes', '자유 메모'], ...MAT_FIELDS].filter(([k]) => m[k])
    .map(([k, label]) => `<div class="mf ${k === 'notes' ? 'mf-notes' : ''}"><div class="mf-l">${label}</div><div class="mf-v">${esc(m[k])}</div></div>`);
  return rows.join('') || '<p class="muted small">내용이 비어 있습니다.</p>';
}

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

async function renderFilesTab(body) {
  const p = curProject();
  let v = S.fileView;
  if (v && v.pid !== p.id) { closeFileView(); return; } // 다른 지원서로 옮기면 닫고 패널 너비도 되돌림
  body.classList.toggle('viewing', !!v);
  if (v) { body.innerHTML = fileViewerHtml(p.id, v.name); return; }
  body.innerHTML = `
    <div class="files-tab">
      <button class="drop" data-act="file-pick">
        <span class="drop-ic">${UPLOAD_I}</span>
        <b>파일 올리기</b>
        <span>공고문, 지난 자소서, 증빙 서류 · 끌어다 놓아도 돼요</span>
      </button>
      <ul class="flist" id="flist"><li class="muted small">불러오는 중…</li></ul>
      <div class="ffoot">
        <span class="f-hint">PDF·그림·텍스트는 누르면 이 패널에서 바로 보면서 옆에서 쓸 수 있어요. 한글(hwp)·워드는 PC에 설치된 프로그램으로 열립니다.</span>
        <button class="link-btn" data-act="files-folder">폴더 열기</button>
      </div>
    </div>`;
  await loadFiles(p.id);
}

async function loadFiles(pid) {
  let list;
  try { list = await api('GET', `/projects/${pid}/files`); } catch (e) {
    const el = $('#flist');
    if (el) el.innerHTML = `<li class="muted small">파일 목록을 불러오지 못했습니다: ${esc(e.message)}</li>`;
    return;
  }
  S.fileCount[pid] = list.length;
  const badge = $('.tab[data-tab="files"]');
  if (badge && curProject()?.id === pid) badge.innerHTML = TABS.files + (list.length ? ` <span class="count">${list.length}</span>` : '');
  const el = $('#flist');
  if (!el || curProject()?.id !== pid) return;
  el.innerHTML = list.map((f) => `
    <li class="fitem">
      <a class="f-open" href="${fileUrl(pid, f.name)}" target="_blank" rel="noopener" data-act="file-open" data-name="${esc(f.name)}" title="${VIEW_EXT.test(f.name) ? '여기서 보기' : 'PC 프로그램으로 열기 (미리보기 안 되는 형식)'}">
        ${IMG_EXT.test(f.name) ? `<img class="f-thumb" src="${fileUrl(pid, f.name)}" alt="" loading="lazy">` : `<span class="f-ext">${esc(fileExt(f.name))}</span>`}
        <span class="f-t"><span class="f-name">${esc(f.name)}</span><span class="f-meta">${fmtSize(f.size)} · ${fmtTime(f.t)}</span></span>
      </a>
      <button class="icon-btn" data-act="file-reveal" data-name="${esc(f.name)}" title="폴더에서 보기" aria-label="폴더에서 보기">${NAV_I.folder}</button>
      <button class="icon-btn" data-act="file-delete" data-name="${esc(f.name)}" title="삭제" aria-label="삭제">✕</button>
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
      if (e.status === 423) return;
    }
  }
  if (added.length) toast(`파일 ${added.length}개를 넣었습니다`);
  if (curProject()?.id !== p.id) return;
  // 하나만 넣었고 볼 수 있는 형식이면 바로 펼쳐 줌
  if (added.length === 1 && VIEW_EXT.test(added[0])) openFileView(added[0]);
  else if (S.fileView) closeFileView();
  else loadFiles(p.id);
}

// 파일 고르기 창
const filePicker = Object.assign(document.createElement('input'), { type: 'file', multiple: true, hidden: true });
filePicker.addEventListener('change', () => { uploadFiles(filePicker.files); filePicker.value = ''; });
document.body.appendChild(filePicker);

// 끌어다 놓기: 지원서 화면 어디에 놓아도 이 지원서의 파일로 들어감 (다른 화면에서는 브라우저가 파일을 열어 버리지 않게만 막음)
const hasFiles = (e) => [...(e.dataTransfer?.types || [])].includes('Files');
// 놓을 곳: 지원서 화면 → 그 지원서 파일 / 자격·스펙 화면(항목을 연 상태) → 그 항목 파일
const dropTarget = () => (S.route.view === 'project' && curProject() ? 'project'
  : S.route.view === 'specs' && typeof curSpec === 'function' && curSpec() ? 'spec' : null);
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
  else if (to === 'spec') specUpload(e.dataTransfer.files);
});

// --- 수정 기록 탭
async function renderHistTab(body) {
  const p = curProject(), q = curQuestion();
  body.innerHTML = `
    <form class="hist-actions" data-form="checkpoint">
      <input name="label" placeholder="버전 이름 (예: 첨삭 반영 전)" maxlength="100">
      <button class="btn small primary" type="submit">버전 저장</button>
    </form>
    <p class="f-hint">자동 기록: 작성 중 3분마다 · 문항을 벗어날 때 · 한 번에 많이 지웠을 때 · 복원 직전</p>
    <ol class="hist-list" id="hist-list"><li class="muted small">불러오는 중…</li></ol>`;
  const list = $('#hist-list', body);
  const isCurrent = () => list.isConnected && p === curProject() && q === curQuestion();
  let entries;
  try {
    await saveNow();
    if (!isCurrent()) return;
    entries = await api('GET', `/projects/${p.id}/history/${q.id}`);
  } catch (e) {
    if (isCurrent()) list.innerHTML = `<li class="muted small">기록을 불러오지 못했습니다: ${esc(e.message)}</li>`;
    return;
  }
  if (!isCurrent()) return;
  S.history = { p, q, list, entries };
  if (!entries.length) {
    list.innerHTML = '<li class="muted small">아직 기록이 없습니다. 쓰기 시작하면 자동으로 쌓입니다.</li>';
    return;
  }
  list.innerHTML = entries.map((h) => {
    const v = measure(h.content, q.limit);
    const same = h.content === q.content;
    return `<li><button class="hist-item" data-act="open-snap" data-snap="${esc(h.id)}">
      <span class="hi-top"><span class="hi-time">${fmtTime(h.t)}</span><span class="snap-type st-${h.type}">${SNAP_TYPE[h.type] || h.type}</span></span>
      ${h.label ? `<span class="hi-label">${esc(h.label)}</span>` : ''}
      <span class="hi-sub">${fmt(v)}${UNIT_LABEL[q.limit.unit]}${same ? ' · 현재와 같음' : ''} — ${esc(h.content.slice(0, 40).replace(/\s+/g, ' '))}${h.content.length > 40 ? '…' : ''}</span>
    </button></li>`;
  }).join('');
}

function refreshHistory() {
  S.history = null;
  if (S.prefs.tab === 'hist') renderTabBody();
}

async function checkpoint(label = '') {
  const p = curProject(), q = curQuestion();
  if (!q) return;
  await saveNow();
  try {
    await api('POST', `/projects/${p.id}/history/${q.id}`, { type: 'manual', label, content: q.content });
    S.edited.delete(`${p.id}/${q.id}`);
    toast(label ? `버전 저장됨: ${label}` : '버전 저장됨');
    refreshHistory();
  } catch (e) {
    toast('버전 저장 실패: ' + e.message, 'error');
  }
}

let openedSnapshot;
function openSnap(button) {
  const history = S.history;
  if (!history || !history.list.contains(button) || history.p !== curProject() || history.q !== curQuestion()) return;
  const { p, q } = history;
  const h = history.entries.find((entry) => entry.id === button.dataset.snap);
  if (!h) return;
  const parts = diffWords(h.content, q.content);
  const changed = parts.some((x) => x.t !== 'eq');
  const diffHtml = parts.map((x) => x.t === 'eq' ? esc(x.s) : `<${x.t === 'del' ? 'del' : 'ins'}>${esc(x.s)}</${x.t === 'del' ? 'del' : 'ins'}>`).join('');
  openModal(`
    <div class="modal-head">
      <div>
        <h3>${fmtTime(h.t)} <span class="snap-type st-${h.type}">${SNAP_TYPE[h.type] || h.type}</span></h3>
        ${h.label ? `<p class="muted small">${esc(h.label)}</p>` : ''}
      </div>
      <button class="icon-btn" data-act="modal-close" aria-label="닫기">✕</button>
    </div>
    <div class="seg" role="tablist">
      <button class="seg-btn active" data-act="snap-view" data-v="diff">현재와 비교</button>
      <button class="seg-btn" data-act="snap-view" data-v="raw">이 기록 원문</button>
    </div>
    <p class="f-hint snap-legend">${changed ? '<del>빨강</del> 이 기록에만 있음 · <ins>초록</ins> 현재에만 있음' : '현재 내용과 같습니다.'}</p>
    <div class="snap-text" data-v="diff">${diffHtml || '<span class="muted">(비어 있음)</span>'}</div>
    <div class="snap-text" data-v="raw" hidden>${esc(h.content) || '<span class="muted">(비어 있음)</span>'}</div>
    <div class="modal-foot">
      <span class="muted small">${fmt(measure(h.content, q.limit))} → 현재 ${fmt(measure(q.content, q.limit))} ${UNIT_LABEL[q.limit.unit]}</span>
      <span class="grow"></span>
      <button class="btn ghost" data-act="snap-copy">원문 복사</button>
      <button class="btn primary" data-act="snap-restore" ${h.content === q.content ? 'disabled' : ''}>이 버전으로 복원</button>
    </div>`, { wide: true });
  openedSnapshot = { p, q, h, modal: $('#modal-root .modal') };
}

async function restoreSnap(button) {
  if (!openedSnapshot) return;
  const { p, q, h, modal } = openedSnapshot;
  const isCurrent = () => modal.isConnected && p === curProject() && q === curQuestion();
  if (!isCurrent() || !modal.contains(button)) return;
  if (!confirm('현재 본문을 이 버전으로 바꿀까요?\n지금 내용은 "복원 직전" 기록으로 보관됩니다.')) return;
  const previous = q.content;
  button.disabled = true;
  try {
    await api('POST', `/projects/${p.id}/history/${q.id}`, { type: 'restore', label: '복원 직전 상태', content: previous });
  } catch (e) {
    button.disabled = false;
    toast('현재 내용을 보관하지 못해 복원을 취소했습니다: ' + e.message, 'error');
    return;
  }
  if (!isCurrent() || q.content !== previous) {
    button.disabled = false;
    toast('문항 또는 본문이 바뀌어 복원을 취소했습니다', 'error');
    return;
  }
  q.content = h.content;
  q.updatedAt = Date.now();
  $('#ed').value = q.content;
  updateCounter();
  updateQItem(p, q);
  markDirty(p);
  S.edited.add(`${p.id}/${q.id}`);
  await saveNow();
  if (modal.isConnected) closeModal();
  if (p === curProject() && q === curQuestion()) refreshHistory();
  if (S.conflict?.id === p.id) return;
  if (S.dirty.has(p.id)) toast('본문을 불러왔습니다. 서버 저장을 재시도 중입니다.', 'error');
  else if (findProject(p.id) && q.content === h.content) toast('복원했습니다');
}

// 단어 단위 비교 (LCS)
function diffWords(a, b) {
  const tok = (s) => s.match(/\s+|[^\s]+/g) || [];
  const A = tok(a), B = tok(b);
  let start = 0;
  while (start < A.length && start < B.length && A[start] === B[start]) start++;
  let endA = A.length, endB = B.length;
  while (endA > start && endB > start && A[endA - 1] === B[endB - 1]) { endA--; endB--; }
  const a2 = A.slice(start, endA), b2 = B.slice(start, endB);
  const n = a2.length, m = b2.length;
  const out = [];
  const push = (t, s) => { const last = out[out.length - 1]; if (last && last.t === t) last.s += s; else out.push({ t, s }); };
  A.slice(0, start).forEach((s) => push('eq', s));
  if (n * m > 4e6) {
    a2.forEach((s) => push('del', s));
    b2.forEach((s) => push('add', s));
  } else {
    const dp = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
    for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) dp[i][j] = a2[i] === b2[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    let i = 0, j = 0;
    while (i < n && j < m) {
      if (a2[i] === b2[j]) { push('eq', a2[i]); i++; j++; }
      else if (dp[i + 1][j] >= dp[i][j + 1]) push('del', a2[i++]);
      else push('add', b2[j++]);
    }
    while (i < n) push('del', a2[i++]);
    while (j < m) push('add', b2[j++]);
  }
  A.slice(endA).forEach((s) => push('eq', s));
  return out;
}

// --- 점검 탭
const CLICHES = ['최선을 다', '열정', '어렸을 때부터', '어릴 때부터', '어릴 적부터', '라고 생각합니다', '다고 생각합니다', '많은 것을 배웠', '소중한 경험', '뜻깊은', '성장할 수 있었', '귀사', '항상', '반드시', '누구보다', '무엇보다', '계기가 되었', '깨달았습니다'];
const WORD_STOP = new Set(['저는', '제가', '저의', '저를', '저에게', '있습니다', '했습니다', '합니다', '됩니다', '되었습니다', '있었습니다', '통해', '위해', '그리고', '하지만', '또한', '것을', '것이', '것은', '있는', '하는', '하고', '했던', '수', '등', '더', '이를', '이런', '그런', '그', '이', '및', '때', '것', '하여', '대한', '같은', '많은']);

function splitSentences(t) {
  return normText(t).split(/(?<=[.!?。…])\s+|\n+/).map((s) => s.trim()).filter(Boolean);
}

function analyze(text) {
  const t = normText(text);
  const paras = t.split(/\n+/).filter((s) => s.trim()).length;
  const sents = splitSentences(t);
  const lens = sents.map((s) => charLen(s));
  const avg = lens.length ? Math.round(lens.reduce((a, b) => a + b, 0) / lens.length) : 0;
  const long = sents.map((s, i) => ({ s, len: lens[i] })).filter((x) => x.len >= 90).sort((a, b) => b.len - a.len);
  const freq = new Map();
  for (const w of t.match(/[가-힣A-Za-z0-9]{2,}/g) || []) {
    if (WORD_STOP.has(w)) continue;
    const k = stripParticle(w);
    if (k.length < 2 || WORD_STOP.has(k)) continue;
    freq.set(k, (freq.get(k) || 0) + 1);
  }
  const repeated = [...freq.entries()].filter(([, n]) => n >= 3).sort((a, b) => b[1] - a[1]).slice(0, 12);
  const selfRef = (t.match(/(^|[\s"'(])(저는|제가|저의|저를|저에게|나는|내가)/g) || []).length;
  const cliches = CLICHES.map((c) => [c, t.split(c).length - 1]).filter(([, n]) => n > 0);
  return { paras, sents: sents.length, avg, long, repeated, selfRef, cliches };
}

function renderCheckTab(body) {
  const q = curQuestion();
  if (!q.content.trim()) {
    body.innerHTML = '<p class="muted small">본문을 쓰면 문장 길이, 반복 단어, 상투적 표현 등을 점검해 줍니다.</p>';
    return;
  }
  const a = analyze(q.content);
  body.innerHTML = `
    <div class="stats">
      <div class="stat"><b>${a.paras}</b><span>문단</span></div>
      <div class="stat"><b>${a.sents}</b><span>문장</span></div>
      <div class="stat ${a.avg > 70 ? 'warn' : ''}"><b>${a.avg}</b><span>평균 문장 길이(자)</span></div>
      <div class="stat ${a.selfRef > 6 ? 'warn' : ''}"><b>${a.selfRef}</b><span>'저는/제가'</span></div>
    </div>
    <div class="check-sec">
      <h4>긴 문장 <span class="muted small">90자 이상 · 누르면 본문에서 선택</span></h4>
      ${a.long.length ? a.long.slice(0, 6).map((x) => `<button class="long-s" data-act="select-text" data-text="${esc(x.s)}"><span class="ls-len">${x.len}자</span>${esc(x.s.length > 70 ? x.s.slice(0, 70) + '…' : x.s)}</button>`).join('') : '<p class="ok small">긴 문장이 없습니다.</p>'}
    </div>
    <div class="check-sec">
      <h4>반복 단어 <span class="muted small">3회 이상</span></h4>
      ${a.repeated.length ? `<div class="chips">${a.repeated.map(([w, n]) => `<button class="chip" data-act="select-text" data-text="${esc(w)}">${esc(w)} <b>${n}</b></button>`).join('')}</div>` : '<p class="ok small">눈에 띄는 반복이 없습니다.</p>'}
    </div>
    <div class="check-sec">
      <h4>상투적 표현</h4>
      ${a.cliches.length ? `<div class="chips">${a.cliches.map(([w, n]) => `<button class="chip warn" data-act="select-text" data-text="${esc(w)}">${esc(w)} <b>${n}</b></button>`).join('')}</div><p class="f-hint">쓰면 안 되는 표현은 아니지만, 구체적인 행동·장면으로 바꾸면 더 설득력이 있습니다.</p>` : '<p class="ok small">자주 쓰이는 상투어가 보이지 않습니다.</p>'}
    </div>`;
}

const refreshCheck = debounce(() => { if (S.prefs.tab === 'check' && curQuestion()) renderTabBody(); }, 500);

function selectInEditor(text) {
  const ed = $('#ed');
  if (!ed || !text) return;
  const from = ed.selectionEnd || 0;
  let i = ed.value.indexOf(text, from);
  if (i < 0) i = ed.value.indexOf(text);
  if (i < 0) return;
  ed.focus();
  ed.setSelectionRange(i, i + text.length);
  // 선택 위치로 스크롤
  const before = ed.value.slice(0, i);
  const lines = before.split('\n').length;
  const lh = parseFloat(getComputedStyle(ed).lineHeight) || 28;
  ed.scrollTop = Math.max(0, lines * lh - ed.clientHeight / 2);
}

// ---------- 소재 창고 화면 ----------
function renderMaterials() {
  const mid = S.route.mid;
  const tags = [...new Set(S.materials.flatMap((m) => m.tags || []))].sort((a, b) => a.localeCompare(b, 'ko'));
  if (S.matFilter.tag && !tags.includes(S.matFilter.tag)) S.matFilter.tag = '';
  $('#main').innerHTML = `
  <div class="mats">
    <div class="mats-list">
      <div class="mats-head">
        <h1>소재 창고</h1>
        <button class="btn primary small add-btn" data-act="new-material">${PLUS_I}추가</button>
      </div>
      <input id="mat-search" type="search" placeholder="제목, 내용, 태그 검색" value="${esc(S.matFilter.q)}">
      ${tags.length ? `<div class="chips tag-row">
        <button class="chip ${!S.matFilter.tag ? 'active' : ''}" data-act="mat-tag" data-tag="">전체</button>
        ${tags.map((t) => `<button class="chip ${S.matFilter.tag === t ? 'active' : ''}" data-act="mat-tag" data-tag="${esc(t)}">#${esc(t)}</button>`).join('')}
      </div>` : ''}
      <div id="mat-cards"></div>
    </div>
    <div class="mats-detail" id="mat-detail"></div>
  </div>`;
  renderMatCards();
  renderMatDetail(mid);
}

function renderMatCards() {
  const el = $('#mat-cards');
  if (!el) return;
  const list = S.materials
    .filter((m) => (!S.matFilter.tag || (m.tags || []).includes(S.matFilter.tag)) && matMatches(m, S.matFilter.q))
    .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  el.innerHTML = list.map((m) => matCardHtml(m)).join('') || `<p class="muted small pad">${S.materials.length ? '조건에 맞는 소재가 없습니다.' : '아직 소재가 없습니다.'}</p>`;
}

function matCardHtml(m) {
  const n = materialUsage(m.id).length;
  return `<a class="mcard ${S.route.mid === m.id ? 'active' : ''}" href="#/materials/${m.id}" data-mid="${m.id}">
    <span class="mc-title">${esc(m.title || '제목 없는 소재')}</span>
    <span class="mc-meta">${esc([m.period, m.role].filter(Boolean).join(' · ')) || '&nbsp;'}</span>
    ${m.notes ? `<span class="mc-snip">${esc(m.notes.slice(0, 120))}</span>` : ''}
    <span class="mc-foot"><span class="mc-tags">${(m.tags || []).map((t) => '#' + esc(t)).join(' ')}</span>${n ? `<span class="mc-use">${n}곳 사용</span>` : ''}</span>
  </a>`;
}

function renderMatDetail(mid) {
  const el = $('#mat-detail');
  const m = S.materials.find((x) => x.id === mid);
  if (!m) {
    el.innerHTML = matOverviewHtml();
    return;
  }
  const uses = materialUsage(m.id);
  el.innerHTML = `
    <div class="mat-form">
      <input class="mat-title" data-mbind="title" placeholder="소재 제목 (한 줄 요약)" value="${esc(m.title)}">
      <div class="mat-meta-row">
        <label class="field"><span class="f-label">시기</span><input data-mbind="period" placeholder="예) 2023.03 – 2023.12" value="${esc(m.period)}"></label>
        <label class="field"><span class="f-label">소속 · 역할</span><input data-mbind="role" placeholder="예) ○○ 봉사단 팀장" value="${esc(m.role)}"></label>
        <label class="field"><span class="f-label">태그</span><input data-mbind="tags" placeholder="쉼표로 구분 — 봉사, 해외" value="${esc((m.tags || []).join(', '))}"></label>
      </div>
      <label class="field mat-notes">
        <span class="f-label">자유 메모</span>
        <span class="f-hint">생각나는 대로 전부 — 장면, 대화, 그때의 감정, 숫자, 증빙, 써먹고 싶은 문장. 정리는 나중에 아래에서 해도 됩니다.</span>
        <textarea data-mbind="notes" data-min="340" placeholder="예) 첫 수업 날 아이 하나가 끝까지 연필을 안 잡았다. 3주째에…"></textarea>
      </label>
      <div class="mat-struct-head">
        <h4>정리</h4>
        <span class="f-hint">선택 — 문항에 옮겨 쓰기 좋게 핵심만 뽑아 두기</span>
      </div>
      <div class="mat-struct">
        ${MAT_FIELDS.map(([k, label, ph]) => `
          <label class="field"><span class="f-label">${label}</span><textarea data-mbind="${k}" rows="3" placeholder="${esc(ph)}"></textarea></label>`).join('')}
      </div>
      <div class="mat-uses">
        <h4>사용한 곳</h4>
        ${uses.length ? `<ul class="plain-list">${uses.map((u) => `<li><a href="#/p/${u.p.id}/${u.q.id}"><span class="pl-main">${u.i + 1}. ${esc(u.q.title)}</span><span class="pl-sub">${esc(u.p.name)}</span></a></li>`).join('')}</ul>` : '<p class="muted small">아직 어떤 문항에도 연결되지 않았습니다.</p>'}
      </div>
      <div class="mat-foot">
        <span class="muted small">최근 수정 ${fmtTime(m.updatedAt)}</span>
        <button class="btn ghost danger small" data-act="delete-material" data-mid="${m.id}">소재 삭제</button>
      </div>
    </div>`;
  for (const k of ['notes', ...MAT_FIELDS.map(([k]) => k)]) $(`[data-mbind="${k}"]`, el).value = m[k] || '';
  for (const ta of $$('textarea', el)) autoGrow(ta);
}

// 더하기 아이콘: 목록 위 추가 버튼 · 빈 화면 큰 버튼에서 같이 씀
const PLUS_I = '<svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M8 3.3v9.4M3.3 8h9.4"/></svg>';
const UPLOAD_I = '<svg viewBox="0 0 16 16" width="20" height="20" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M8 10.5V2.8M4.9 5.6 8 2.5l3.1 3.1M2.8 9.8v1.7a2 2 0 0 0 2 2h6.4a2 2 0 0 0 2-2V9.8"/></svg>';
// 숫자 카드 (소재 창고 · 자격·스펙 한눈에 보기)
const OV_I = {
  stack: '<path d="M2.5 5.6 8 2.8l5.5 2.8L8 8.4z"/><path d="m2.5 8.3 5.5 2.8 5.5-2.8M2.5 11 8 13.8 13.5 11"/>',
  check: '<circle cx="8" cy="8" r="5.6"/><path d="m5.6 8.1 1.7 1.7 3.2-3.4"/>',
  clock: '<circle cx="8" cy="8" r="5.6"/><path d="M8 5v3.2l2 1.3"/>',
  clip: '<path d="M12.6 7.6 8 12.2a3 3 0 0 1-4.2-4.2l4.9-4.9a2 2 0 0 1 2.8 2.8L6.7 10.7a1 1 0 0 1-1.4-1.4l4.3-4.3"/>',
  bell: '<path d="M4.3 10.8V7.2a3.7 3.7 0 0 1 7.4 0v3.6l1 1.2H3.3zM6.6 13.6a1.5 1.5 0 0 0 2.8 0"/>',
};
// href가 있으면 눌러서 그 화면으로 가는 카드 (오른쪽에 › 표시)
const ovStat = (n, label, icon, kind, hot, href) => {
  const inner = `<span class="kind-ic lg"><svg viewBox="0 0 16 16" aria-hidden="true">${OV_I[icon]}</svg></span><div><b>${n}</b><small>${label}</small></div>`;
  return href ? `<a class="ov-stat link k-${kind} ${hot ? 'hot' : ''}" href="${href}">${inner}<span class="ov-go" aria-hidden="true">›</span></a>`
    : `<div class="ov-stat k-${kind} ${hot ? 'hot' : ''}">${inner}</div>`;
};

function matOverviewHtml() {
  if (!S.materials.length) return `<div class="es">
    <div class="es-art" aria-hidden="true">
      <div class="ma-card ma-b2"></div>
      <div class="ma-card ma-b1"></div>
      <div class="ma-card ma-front">
        <i class="sk sk-title"></i>
        <i class="sk sk-meta"></i>
        ${['상황', '한 일', '결과', '배운 점'].map((t, i) => `<div class="ma-row s${i + 1}"><span>${t}</span><i class="sk"></i></div>`).join('')}
        <div class="ma-tags"><span>#봉사</span><span>#리더십</span></div>
      </div>
    </div>
    <h2 class="es-h">경험을 한 장씩 모아 두세요</h2>
    <p class="es-p">활동, 프로젝트, 아르바이트처럼 자소서에 쓸 만한 경험을 적어 두면<br>문항을 쓸 때 골라서 꺼내 쓸 수 있어요.</p>
    <button class="cta" data-act="new-material">${PLUS_I}첫 소재 만들기</button>
  </div>`;
  const used = new Set(S.projects.flatMap((p) => p.questions.flatMap((q) => q.materialIds)));
  const byNew = (x, y) => (y.updatedAt || 0) - (x.updatedAt || 0);
  const unused = S.materials.filter((x) => !used.has(x.id)).sort(byNew);
  const shown = unused.length ? unused : [...S.materials].sort(byNew);
  const tagCount = new Map();
  for (const x of S.materials) for (const t of x.tags || []) tagCount.set(t, (tagCount.get(t) || 0) + 1);
  const tags = [...tagCount].sort((a, b) => b[1] - a[1]).slice(0, 16);
  return `<div class="ov">
    <div class="ov-stats">
      ${ovStat(S.materials.length, '모은 소재', 'stack', 'cert')}
      ${ovStat(S.materials.length - unused.length, '문항에 쓴 소재', 'check', 'edu')}
      ${ovStat(unused.length, '아직 안 쓴 소재', 'clock', 'award', unused.length > 0)}
    </div>
    ${tags.length ? `<section class="ov-sec"><h3 class="ov-h">태그 <span>${tagCount.size}</span></h3>
      <div class="ov-tags">${tags.map(([t, n]) => `<button class="chip" data-act="mat-tag" data-tag="${esc(t)}">#${esc(t)}<b>${n}</b></button>`).join('')}</div></section>` : ''}
    <section class="ov-sec"><h3 class="ov-h">${unused.length ? '아직 안 쓴 소재' : '최근 소재'} <span>${shown.length}</span></h3>
      <div class="mat-unused">${shown.slice(0, 8).map(matCardHtml).join('')}</div></section>
  </div>`;
}

const matHasContent = (m) => ['title', 'period', 'role', 'notes', ...MAT_FIELDS.map(([k]) => k)].some((k) => String(m[k] || '').trim()) || (m.tags || []).length > 0;

function autoGrow(ta) {
  ta.style.height = 'auto';
  ta.style.height = Math.max(ta.scrollHeight + 2, Number(ta.dataset.min) || 64) + 'px';
}

function newMaterial(linkToCurrent) {
  const m = { id: uid(), title: '', period: '', role: '', tags: [], situation: '', action: '', result: '', lesson: '', notes: '', createdAt: Date.now(), updatedAt: Date.now() };
  S.materials.unshift(m);
  const p = linkToCurrent && curProject(), q = linkToCurrent && curQuestion();
  if (q) { q.materialIds.push(m.id); markDirty(p); markMatDirty(); } // 문항에 바로 붙이는 경우는 바로 저장
  else m.draft = true;
  location.hash = `#/materials/${m.id}`;
  setTimeout(() => $('.mat-title')?.focus(), 30);
}

// ---------- 휴지통 ----------
function renderTrash() {
  const days = [7, 30, 90, 365];
  if (S.trashDays > 0 && !days.includes(S.trashDays)) days.push(S.trashDays), days.sort((a, b) => a - b);
  $('#main').innerHTML = `
  <div class="page trash">
    <header class="page-head">
      <div><h1>휴지통</h1></div>
      <button class="btn ghost danger" data-act="trash-empty">휴지통 비우기</button>
    </header>
    <label class="trash-set"><span>보관 기간</span>
      <select data-change="trash-days">${days.map((d) => opt(d, `${d}일 지나면 완전히 삭제`, S.trashDays)).join('')}${opt(0, '자동으로 지우지 않음', S.trashDays)}</select>
    </label>
    <div id="trash-list"><p class="muted small">불러오는 중…</p></div>
  </div>`;
  loadTrash();
}

async function loadTrash() {
  let t;
  try { t = await api('GET', '/trash'); } catch (e) {
    const el = $('#trash-list');
    if (el) el.innerHTML = `<p class="muted small">휴지통을 불러오지 못했습니다: ${esc(e.message)}</p>`;
    return;
  }
  S.trash = t;
  S.trashDays = t.days;
  const el = $('#trash-list');
  if (!el) return;
  const left = (at) => (S.trashDays > 0 ? ` · ${Math.max(0, Math.ceil((at + S.trashDays * 86400000 - Date.now()) / 86400000))}일 뒤 완전히 삭제` : '');
  const row = (kind, key, label, sub, at) => `
    <li class="trow">
      <div class="tr-main"><span class="tr-name">${esc(label)}</span><span class="tr-sub">${sub ? esc(sub) + ' · ' : ''}${fmtTime(at)} 삭제${left(at)}</span></div>
      <button class="btn small" data-act="trash-restore" data-kind="${kind}" data-key="${esc(key)}">복구</button>
      <button class="btn small ghost danger" data-act="trash-purge" data-kind="${kind}" data-key="${esc(key)}" data-label="${esc(label)}">완전히 삭제</button>
    </li>`;
  const sec = (title, items) => (items.length ? `<section class="trash-sec"><h3 class="sec-title">${title} <span class="muted small">${items.length}</span></h3><ul class="tlist">${items.join('')}</ul></section>` : '');
  el.innerHTML = sec('지원서', t.projects.map((p) => row('project', p.key, p.name, [p.role, `문항 ${p.questions}개`].filter(Boolean).join(' · '), p.deletedAt)))
    + sec('소재', t.materials.map((m) => row('material', m.key, m.title || '제목 없는 소재', (m.material.tags || []).map((x) => '#' + x).join(' '), m.deletedAt)))
    + sec('자격·스펙', (t.specs || []).map((x) => row('spec', x.key, x.name || '이름 없는 항목', typeof specKindLabel === 'function' ? specKindLabel(x.kind) : '', x.deletedAt)))
    + sec('파일', t.files.map((f) => row('file', f.key, f.name, [f.project, fmtSize(f.size)].filter(Boolean).join(' · '), f.deletedAt)))
    || '<p class="muted">휴지통이 비어 있습니다.</p>';
}

async function trashRestore(kind, key) {
  try {
    const r = await api('POST', '/trash/restore', { kind, key });
    if (kind === 'spec' && r.spec) {
      if (!S.specs.some((x) => x.id === r.spec.id)) { S.specs.unshift(r.spec); markListDirty('specs'); }
      toast(`‘${r.spec.name || '항목'}’을(를) 복구했습니다 (넣어 둔 파일도 그대로)`);
    }
    if (kind === 'project' && r.project) {
      if (!findProject(r.project.id)) S.projects.push(normalizeProject(r.project));
      toast(`‘${r.project.name}’을(를) 복구했습니다`);
    } else if (kind === 'material' && r.material) {
      if (!S.materials.some((m) => m.id === r.material.id)) { S.materials.unshift(r.material); markMatDirty(); }
      toast('소재를 복구했습니다');
    } else if (kind === 'file') {
      const owner = String(r.pid).startsWith('spec_') ? S.specs.find((x) => 'spec_' + x.id === r.pid)?.name : findProject(r.pid)?.name;
      toast(`‘${r.name}’을(를) ${owner || '원래 자리'} 파일로 복구했습니다`);
    }
    renderNav();
  } catch (e) {
    toast('복구하지 못했습니다: ' + e.message, 'error');
  }
  loadTrash();
}

// ---------- 답변 검색 ----------
function renderSearch() {
  $('#main').innerHTML = `
  <div class="page search">
    <header class="page-head"><div><h1>답변 검색</h1></div></header>
    <input id="search-input" class="big-input" type="search" placeholder="예) 리더십, 봉사, 갈등" value="${esc(S.searchQuery)}" autofocus>
    <div id="search-results"></div>
  </div>`;
  renderSearchResults();
  setTimeout(() => { const i = $('#search-input'); if (i) { i.focus(); i.setSelectionRange(i.value.length, i.value.length); } }, 0);
}

function renderSearchResults() {
  const el = $('#search-results');
  if (!el) return;
  const words = S.searchQuery.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) {
    const total = S.projects.reduce((n, p) => n + p.questions.filter((q) => q.content.trim()).length, 0);
    el.innerHTML = `<p class="muted small">작성된 답변 ${total}개가 검색 대상입니다.</p>`;
    return;
  }
  const res = [];
  for (const p of S.projects) {
    p.questions.forEach((q, i) => {
      const hay = [q.title, q.prompt, q.content, q.memo].join('\n').toLowerCase();
      if (words.every((w) => hay.includes(w))) res.push({ p, q, i });
    });
  }
  const alt = words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
  const re = new RegExp(alt, 'gi');
  // 원문에서 먼저 나눈 뒤 조각마다 이스케이프 (이스케이프한 &amp; 같은 글자 안에 <mark>가 끼지 않게)
  const mark = (s) => String(s).split(new RegExp(`(${alt})`, 'gi')).map((x, i) => (i % 2 ? `<mark>${esc(x)}</mark>` : esc(x))).join('');
  const snippet = (text) => {
    re.lastIndex = 0;
    const m = re.exec(text);
    if (!m) return '';
    const s = Math.max(0, m.index - 60), e = Math.min(text.length, m.index + 120);
    return (s > 0 ? '…' : '') + text.slice(s, e).replace(/\s+/g, ' ') + (e < text.length ? '…' : '');
  };
  el.innerHTML = res.length ? `<p class="muted small">${res.length}개 문항</p>` + res.map(({ p, q, i }) => {
    const snip = snippet(q.content) || snippet(q.memo) || snippet(q.prompt);
    return `<a class="sresult" href="#/p/${p.id}/${q.id}">
      <span class="sr-meta">${esc(p.name)} · ${i + 1}번</span>
      <span class="sr-title">${mark(q.title || '제목 없음')}</span>
      ${snip ? `<span class="sr-snip">${mark(snip)}</span>` : ''}
    </a>`;
  }).join('') : '<p class="muted">검색 결과가 없습니다.</p>';
}

// ---------- 모달 ----------
// locked: 바깥 클릭·Esc로 닫히지 않음 (반드시 골라야 하는 창)
function openModal(html, { wide = false, locked = false } = {}) {
  $('#modal-root').innerHTML = `<div class="modal-back" ${locked ? '' : 'data-act="modal-back"'}><div class="modal ${wide ? 'wide' : ''} ${locked ? 'locked' : ''}" role="dialog" aria-modal="true">${html}</div></div>`;
  const first = $('#modal-root input, #modal-root textarea');
  if (first) setTimeout(() => first.focus(), 20);
}
function closeModal() { $('#modal-root').innerHTML = ''; }

// 정해진 문구를 그대로 쳐야 실행되는 확인 창 (지원서 삭제, 휴지통 비우기)
function typedConfirm({ title, body, phrase, button, run }) {
  S.typed = { phrase, run };
  openModal(`
    <form data-form="typed-confirm">
      <div class="modal-head"><h3 class="danger-t">${esc(title)}</h3><button type="button" class="icon-btn" data-act="typed-cancel" aria-label="닫기">✕</button></div>
      ${body}
      <label class="field"><span class="f-label">계속하려면 <code class="phrase">${esc(phrase)}</code> 를 그대로 입력하세요</span>
        <input name="typed" autocomplete="off" spellcheck="false" placeholder="${esc(phrase)}"></label>
      <div class="modal-foot"><span class="grow"></span>
        <button type="button" class="btn ghost" data-act="typed-cancel">취소</button>
        <button class="btn danger-fill" type="submit" disabled>${esc(button)}</button>
      </div>
    </form>`);
}

function trashKeepText() {
  return S.trashDays > 0 ? `${S.trashDays}일 동안 보관된 뒤 완전히 지워지고,` : '직접 비우기 전까지 보관되고,';
}

// 분량 기준: 그림이 있는 카드 버튼 (라디오)
const UNIT_CARD = {
  bytes: { ico: '<span class="u-b">B</span>', name: '바이트', sub: '한글 2~3바이트' },
  chars: { ico: '가<i class="u-sp"></i>나', name: '글자 수', sub: '공백 포함' },
  charsNoSpace: { ico: '가나', name: '글자 수', sub: '공백 제외' },
  none: { ico: '∞', name: '제한 없음', sub: '자유 양식' },
};
function segRadio(name, value, items) {
  return `<div class="seg-r">${items.map(([v, label]) =>
    `<label><input type="radio" name="${name}" value="${v}" ${String(v) === String(value) ? 'checked' : ''}><span>${label}</span></label>`).join('')}</div>`;
}
function limitFields(L) {
  const unit = UNIT_CARD[L.unit] ? L.unit : 'bytes';
  return `
  <div class="field"><span class="f-label">분량 기준</span>
    <div class="unit-cards" role="radiogroup" aria-label="분량 기준">
      ${Object.entries(UNIT_CARD).map(([k, c]) => `<label class="unit-card">
        <input type="radio" name="unit" value="${k}" ${k === unit ? 'checked' : ''}>
        <span class="u-ico">${c.ico}</span><span class="u-name">${c.name}</span><span class="u-sub">${c.sub}</span>
      </label>`).join('')}
    </div>
  </div>
  <div class="limit-grid">
    <label class="field limit-only"><span class="f-label">최소</span><input type="number" name="min" min="0" step="1" value="${Number(L.min) || 0}"></label>
    <label class="field limit-only"><span class="f-label">최대</span><input type="number" name="max" min="0" step="1" value="${Number(L.max) || 0}"></label>
  </div>
  <div class="limit-grid bytes-only">
    <div class="field"><span class="f-label">한글 한 글자</span>${segRadio('enc', L.enc || 'utf8', [['utf8', '3바이트 <small>UTF-8</small>'], ['euckr', '2바이트 <small>EUC-KR</small>']])}</div>
    <div class="field"><span class="f-label">줄바꿈</span>${segRadio('nl', L.nl || 1, [[1, '1바이트'], [2, '2바이트']])}</div>
  </div>
  <p class="f-hint bytes-only">사이트마다 계산법이 달라요. 처음 한 번은 지원 사이트에 붙여 넣어 숫자를 맞춰 보세요.</p>`;
}

function fv(form, name) { return form.elements.namedItem(name); }

// 마감: 날짜 + 시 + 분(5분 단위, 그리고 59분). 저장 형식은 그대로 'YYYY-MM-DDTHH:MM' 또는 날짜만 'YYYY-MM-DD'
function deadlineFields(value = '') {
  const [date = '', time = ''] = String(value).split('T');
  const [h = '', m = ''] = time ? time.split(':') : [];
  const mins = [...Array(12)].map((_, i) => pad(i * 5)).concat('59');
  if (m && !mins.includes(m)) mins.push(m), mins.sort(); // 예전에 고른 분은 그대로 보이게
  return `<div class="dl-row">
    <input name="dl-date" type="date" value="${esc(date)}" aria-label="마감 날짜">
    <select name="dl-hour" aria-label="마감 시">${opt('', '시간 없음', h)}${[...Array(24)].map((_, i) => opt(pad(i), `${pad(i)}시`, h)).join('')}</select>
    <select name="dl-min" aria-label="마감 분" ${h ? '' : 'disabled'}>${mins.map((x) => opt(x, `${x}분`, m || '00')).join('')}</select>
  </div>`;
}

function readDeadline(form) {
  const date = fv(form, 'dl-date').value, h = fv(form, 'dl-hour').value;
  if (!date) return '';
  return h ? `${date}T${h}:${fv(form, 'dl-min').value || '00'}` : date;
}

function readLimit(form) {
  const f = new FormData(form);
  const unit = f.get('unit') || 'bytes';
  return {
    unit,
    min: unit === 'none' ? 0 : Math.max(0, parseInt(f.get('min'), 10) || 0),
    max: unit === 'none' ? 0 : Math.max(0, parseInt(f.get('max'), 10) || 0),
    enc: f.get('enc') || 'utf8',
    nl: Number(f.get('nl')) || 1,
  };
}

function syncLimitForm(form) {
  const unit = form.querySelector('[name="unit"]:checked')?.value;
  for (const el of $$('.bytes-only', form)) el.style.display = unit === 'bytes' ? '' : 'none';
  for (const el of $$('.limit-only', form)) el.style.display = unit === 'none' ? 'none' : '';
}

// 문항 붙여넣기 → 문항 목록
function parseQuestions(text, defLimit) {
  const lines = String(text || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const numRe = /^\[?\s*(?:Q|문항)?\s*(\d{1,2})\s*(?:번\s*[.)]?|[.)\]:])\s*(.*)$/i;
  const qs = [];
  let cur = null;
  for (const line of lines) {
    const m = line.match(numRe);
    if (m) {
      cur = { title: m[2].trim(), prompt: '' };
      qs.push(cur);
    } else if (cur) {
      if (!cur.title) cur.title = line;
      else cur.prompt += (cur.prompt ? '\n' : '') + line;
    }
  }
  if (!qs.length) for (const line of lines) qs.push({ title: line, prompt: '' });
  return qs.map((q) => {
    const limit = { ...defLimit };
    const lm = (q.title + ' ' + q.prompt).match(/(\d{1,2},?\d{3}|\d{2,4})\s*(자|byte|bytes|바이트)/i);
    if (lm) {
      limit.max = parseInt(lm[1].replace(',', ''), 10);
      limit.unit = /자/.test(lm[2]) ? 'chars' : 'bytes';
      if (limit.unit !== defLimit.unit) limit.min = 0;
    }
    return { title: q.title, prompt: q.prompt, limit };
  });
}

function openNewProject() {
  const L = { ...DEFAULT_LIMIT };
  openModal(`
    <form data-form="new-project">
      <div class="modal-head"><h3>새 지원서</h3><button type="button" class="icon-btn" data-act="modal-close" aria-label="닫기">✕</button></div>
      <div class="mat-row">
        <label class="field"><span class="f-label">기관 · 회사명 *</span><input name="name" required placeholder="예) KOICA 해외봉사단"></label>
        <label class="field"><span class="f-label">지원 직종 · 분야</span><input name="role" placeholder="예) 교육 (초등교육)"></label>
      </div>
      <div class="mat-row">
        <div class="field"><span class="f-label">마감</span>${deadlineFields()}</div>
        <label class="field"><span class="f-label">지원 페이지 링크</span><input name="url" type="url" placeholder="https://"></label>
      </div>
      <label class="field"><span class="f-label">문항 붙여넣기</span>
        <span class="f-hint">‘1번. 지원 동기’ / ‘1. …’ / ‘Q1. …’ 처럼 번호로 시작하는 줄이 문항 제목, 그 아래 줄이 질문이 됩니다. 문항에 ‘500자’, ‘1000바이트’가 적혀 있으면 그 분량을 따릅니다. 비워 두면 ‘자기소개서’ 한 문항으로 만듭니다 (자유 양식).</span>
        <textarea name="questions" rows="9" placeholder="1번. 지원 동기&#10;해외봉사단에 지원하게 된 동기는 무엇입니까?&#10;2번. 삶의 전환점과 가치관&#10;…"></textarea></label>
      <div class="parse-preview" id="np-preview"></div>
      <h4 class="form-sub">기본 분량 기준</h4>
      ${limitFields(L)}
      <div class="modal-foot"><span class="grow"></span><button type="button" class="btn ghost" data-act="modal-close">취소</button><button class="btn primary" type="submit">만들기</button></div>
    </form>`, { wide: true });
  const form = $('[data-form="new-project"]');
  syncLimitForm(form);
  updateParsePreview(form);
}

function updateParsePreview(form) {
  const el = $('#np-preview');
  if (!el) return;
  const qs = parseQuestions(fv(form, 'questions').value, readLimit(form));
  if (!fv(form, 'questions').value.trim()) { el.innerHTML = '<span class="muted small">자유 양식: ‘자기소개서’ 한 문항으로 만듭니다. 분량 제한이 없으면 아래 분량 기준을 ‘제한 없음’으로 고르세요.</span>'; return; }
  el.innerHTML = `<div class="small"><b>${qs.length}개 문항</b> 인식됨</div><ol>${qs.map((q) => `<li><b>${esc(q.title)}</b>${q.prompt ? ` — <span class="muted">${esc(q.prompt)}</span>` : ''} <span class="muted small">(${esc(limitText(q.limit))})</span></li>`).join('')}</ol>`;
}

async function createProject(form) {
  const f = new FormData(form);
  const defaultLimit = readLimit(form);
  const body = {
    name: String(f.get('name') || '').trim(),
    role: String(f.get('role') || '').trim(),
    deadline: readDeadline(form),
    url: String(f.get('url') || '').trim(),
    status: 'writing',
    memo: '',
    defaultLimit,
    // 문항을 안 붙여 넣으면 자유 양식: '자기소개서' 한 문항
    questions: (parseQuestions(f.get('questions'), defaultLimit).length ? parseQuestions(f.get('questions'), defaultLimit) : [{ title: '자기소개서', prompt: '', limit: { ...defaultLimit } }])
      .map((q) => normalizeQuestion({ ...q, id: 'tmp' }, defaultLimit)),
  };
  if (!body.name) return;
  try {
    const p = normalizeProject(await api('POST', '/projects', body));
    S.projects.push(p);
    closeModal();
    location.hash = `#/p/${p.id}`;
    toast('지원서를 만들었습니다');
  } catch (e) {
    toast('만들기 실패: ' + e.message, 'error');
  }
}

function openQuestionSettings(qid) {
  const p = curProject();
  const q = p.questions.find((x) => x.id === qid);
  if (!q) return;
  const i = p.questions.indexOf(q);
  openModal(`
    <form data-form="question" data-qid="${q.id}">
      <div class="modal-head"><h3>${i + 1}번 문항 설정</h3><button type="button" class="icon-btn" data-act="modal-close" aria-label="닫기">✕</button></div>
      <label class="field"><span class="f-label">문항 제목</span><input name="title" value="${esc(q.title)}" placeholder="예) 지원 동기"></label>
      <label class="field"><span class="f-label">질문 원문</span><textarea name="prompt" rows="3" placeholder="지원서에 적힌 질문을 그대로">${esc(q.prompt)}</textarea></label>
      ${limitFields(q.limit)}
      <div class="modal-foot">
        <button type="button" class="btn ghost small" data-act="q-move" data-d="-1" ${i === 0 ? 'disabled' : ''}>↑ 위로</button>
        <button type="button" class="btn ghost small" data-act="q-move" data-d="1" ${i === p.questions.length - 1 ? 'disabled' : ''}>↓ 아래로</button>
        <button type="button" class="btn ghost danger small" data-act="q-delete">문항 삭제</button>
        <span class="grow"></span>
        <button type="button" class="btn ghost" data-act="modal-close">취소</button>
        <button class="btn primary" type="submit">저장</button>
      </div>
    </form>`, { wide: true });
  syncLimitForm($('[data-form="question"]'));
}

function openProjectSettings() {
  const p = curProject();
  openModal(`
    <form data-form="project">
      <div class="modal-head"><h3>지원서 설정</h3><button type="button" class="icon-btn" data-act="modal-close" aria-label="닫기">✕</button></div>
      <div class="mat-row">
        <label class="field"><span class="f-label">기관 · 회사명</span><input name="name" required value="${esc(p.name)}"></label>
        <label class="field"><span class="f-label">지원 직종 · 분야</span><input name="role" value="${esc(p.role)}"></label>
      </div>
      <div class="mat-row">
        <div class="field"><span class="f-label">마감</span>${deadlineFields(p.deadline)}</div>
        <label class="field"><span class="f-label">지원 페이지 링크</span><input name="url" type="url" value="${esc(p.url)}" placeholder="https://"></label>
      </div>
      <h4 class="form-sub">기본 분량 기준 <span class="muted small">새 문항에 적용</span></h4>
      ${limitFields(p.defaultLimit)}
      <label class="check"><input type="checkbox" name="applyAll"> 기존 문항에도 적용</label>
      <div class="modal-foot">
        <button type="button" class="btn ghost danger small" data-act="project-delete">지원서 삭제</button>
        <span class="grow"></span>
        <button type="button" class="btn ghost" data-act="modal-close">취소</button>
        <button class="btn primary" type="submit">저장</button>
      </div>
    </form>`, { wide: true });
  syncLimitForm($('[data-form="project"]'));
}

function exportProjectText(p, { version, exportedAt }) {
  const d = new Date(exportedAt);
  const date = [d.getFullYear(), pad(d.getMonth() + 1), pad(d.getDate())];
  const time = [d.getHours(), d.getMinutes(), d.getSeconds()].map(pad);
  const offset = -d.getTimezoneOffset();
  const zone = `UTC${offset < 0 ? '-' : '+'}${pad(Math.floor(Math.abs(offset) / 60))}:${pad(Math.abs(offset) % 60)}`;
  const number = version ? `v${String(version).padStart(4, '0')}` : '';
  const lines = [];
  lines.push(`${p.name}${p.role ? ' — ' + p.role : ''}`);
  lines.push(`내보낸 시각: ${date.join('-')} ${time.join(':')} (${zone})`);
  lines.push(`내보내기 버전: ${number || '미부여 (임시 내보내기)'}`);
  if (p.deadline) lines.push(`마감: ${fmtDeadline(p.deadline)}`);
  lines.push('');
  p.questions.forEach((q, i) => {
    lines.push('='.repeat(40));
    lines.push(`${i + 1}. ${q.title}`);
    if (q.prompt) lines.push(q.prompt);
    const v = measure(q.content, q.limit);
    lines.push(`(${fmt(v)}${q.limit.max ? ' / ' + fmt(q.limit.max) : ''} ${UNIT_LABEL[q.limit.unit]})`);
    lines.push('');
    lines.push(normText(q.content));
    lines.push('');
  });
  const name = p.name.replace(/[\\/:*?"<>|]/g, '_');
  const suffix = number || `임시_${time[2]}${String(d.getMilliseconds()).padStart(3, '0')}`;
  download(`${name}_${date.join('')}_${time.slice(0, 2).join('')}_${suffix}.txt`, lines.join('\r\n'));
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    toast('복사했습니다');
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    document.execCommand('copy');
    ta.remove();
    toast('복사했습니다');
  }
}

// ---------- 이벤트 ----------
const ACTIONS = {
  'new-project': () => openNewProject(),
  'modal-close': () => closeModal(),
  'conflict-mine': () => resolveConflict(true),
  'conflict-theirs': () => resolveConflict(false),
  'conflict-open': () => openConflict(),
  'modal-back': (el, e) => { if (e.target === el) closeModal(); },
  'export-all': async () => { await saveAll(); location.href = '/api/export'; },
  'show-info': () => openModal(`
    <div class="modal-head"><div><h3>데이터 폴더</h3><p class="sy-sub">${S.sync?.on ? `${esc(S.sync.provider)}에 있어서 다른 컴퓨터와 함께 써요.` : '이 컴퓨터에만 있어요.'}</p></div><button class="icon-btn" data-act="modal-close" aria-label="닫기">✕</button></div>
    <code class="sy-path block">${esc(S.dataDir)}</code>
    <div class="info-grid">
      <div><b>projects/</b><span>지원서별 현재 내용</span></div>
      <div><b>history/</b><span>문항별 수정 기록 (지우지 않고 계속 쌓임)</span></div>
      <div><b>backups/</b><span>날마다 그날 마지막 상태</span></div>
      <div><b>files/</b><span>지원서·자격·스펙별로 넣어 둔 파일</span></div>
      <div><b>specs.json</b><span>자격·스펙 목록 (자격증 · 어학 · 수상 …)</span></div>
      <div><b>trash/</b><span>삭제한 지원서·소재·파일</span></div>
    </div>
    ${S.sync?.on ? `<p class="f-hint">이 컴퓨터에도 최신 사본을 둬요: <code>${esc(S.sync.local)}</code></p>` : ''}
    <div class="modal-foot">
      <button class="btn" data-act="open-data">${NAV_I.folder}폴더 열기</button>
      <span class="grow"></span>
      <button class="btn ${S.sync?.on ? 'ghost' : 'primary'}" data-act="sync">${S.sync?.on ? '기기 연동 설정' : '기기 연동하기'}</button>
    </div>`),
  'open-data': () => fetch('/api/sync/open-folder', { method: 'POST', body: '{}' }).catch(() => {}),

  'theme-toggle': (el) => {
    S.prefs.theme = S.prefs.theme === 'dark' ? 'light' : 'dark';
    savePrefs();
    applyTheme();
    renderNav();
    setSaveState(S.saveState);
  },
  sync: () => openSyncModal(),
  tab: (el) => {
    const restoreFocus = document.activeElement === el;
    S.prefs.tab = el.dataset.tab;
    savePrefs(); applyLayout(); renderSide();
    if (restoreFocus) $('.tab.active')?.focus({ preventScroll: true });
  },
  'side-open': (el) => { S.prefs.tab = el.dataset.tab; togglePanel('side', true); },
  'toggle-side': () => togglePanel('side'),
  pin: (el, e) => {
    e.preventDefault();
    e.stopPropagation();
    const p = findProject(el.dataset.pid);
    if (!p) return;
    p.pinned = !p.pinned;
    markDirty(p);
    renderNav();
    if (S.route.view === 'home') renderHome();
  },
  'toggle-nav': () => togglePanel('nav'),
  'question-settings': () => openQuestionSettings(S.current.qid),
  'project-settings': () => openProjectSettings(),
  'export-project': async () => {
    const p = curProject();
    if (!p) return;
    const snapshot = structuredClone(p);
    await saveNow();
    let metadata;
    try {
      metadata = await api('POST', `/projects/${p.id}/exports`, {});
    } catch {
      metadata = { exportedAt: Date.now() };
      toast('번호 없이 임시 사본을 내보냈습니다', 'error');
    }
    exportProjectText(snapshot, metadata);
  },
  'add-question': () => {
    const p = curProject();
    const q = normalizeQuestion({ title: `${p.questions.length + 1}번 문항`, limit: { ...p.defaultLimit } }, p.defaultLimit);
    p.questions.push(q);
    markDirty(p);
    location.hash = `#/p/${p.id}/${q.id}`;
    setTimeout(() => openQuestionSettings(q.id), 50);
  },
  'copy-answer': () => copyText(normText(curQuestion()?.content || '')),
  'copy-text': (el) => {
    const q = findProject(el.dataset.pid)?.questions.find((x) => x.id === el.dataset.qid);
    if (q) copyText(normText(q.content));
  },
  checkpoint: () => {
    if (document.body.classList.contains('focus')) {
      openModal(`<form data-form="checkpoint">
        <div class="modal-head"><h3>버전 저장</h3><button type="button" class="icon-btn" data-act="modal-close" aria-label="닫기">✕</button></div>
        <label class="field"><span class="f-label">버전 이름</span><input name="label" placeholder="예) 첨삭 반영 전" maxlength="100"></label>
        <div class="modal-foot"><span class="grow"></span><button class="btn primary" type="submit">저장</button></div>
      </form>`);
      return;
    }
    S.prefs.tab = 'hist'; S.prefs.sideHidden = false; savePrefs(); applyLayout(); renderSide();
    setTimeout(() => $('[data-form="checkpoint"] input')?.focus(), 30);
  },
  focus: () => { document.body.classList.toggle('focus'); $('#ed')?.focus(); },
  'font-toggle': (el) => { S.prefs.font = S.prefs.font === 'serif' ? 'sans' : 'serif'; savePrefs(); applyEditorPrefs(); el.textContent = S.prefs.font === 'serif' ? '명조' : '고딕'; },
  'font-size': (el) => { S.prefs.size = Math.min(24, Math.max(13, S.prefs.size + Number(el.dataset.d))); savePrefs(); applyEditorPrefs(); },
  'draft-restore': async () => {
    const p = curProject();
    const d = p && S.recoveryDrafts.get(p.id);
    if (!d) return;
    S.recoveryDrafts.delete(p.id);
    Object.assign(p, normalizeProject({ ...d.project, updatedAt: d.project.updatedAt ?? p.updatedAt }));
    markDirty(p);
    renderProject();
    await saveNow();
    if (S.conflict?.id === p.id) return;
    if (S.dirty.has(p.id)) toast('임시본을 불러왔습니다. 서버 저장을 재시도 중입니다.', 'error');
    else if (findProject(p.id)) toast('임시본을 복구했습니다');
  },
  'draft-discard': () => {
    const p = curProject();
    if (!p || !S.recoveryDrafts.delete(p.id)) return;
    store.del('draft:' + p.id);
    renderProject();
  },

  'toggle-mat': (el) => {
    const p = curProject(), q = curQuestion();
    const mid = el.dataset.mid;
    q.materialIds = q.materialIds.includes(mid) ? q.materialIds.filter((x) => x !== mid) : [...q.materialIds, mid];
    markDirty(p);
    renderSideMatList();
    const badge = $('.tab[data-tab="mat"]');
    if (badge) badge.innerHTML = TABS.mat + matCountBadge();
  },
  'new-material': (el) => newMaterial(el.dataset.link === '1'),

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
  'file-delete': async (el) => {
    const p = curProject(), name = el.dataset.name;
    if (!confirm(`'${name}' 파일을 지울까요?\n(휴지통에서 복구할 수 있습니다)`)) return;
    try {
      await api('DELETE', `/projects/${p.id}/files/${encodeURIComponent(name)}`);
      toast('파일을 지웠습니다');
    } catch (err) {
      toast('지우지 못했습니다: ' + err.message, 'error');
    }
    loadFiles(p.id);
  },
  'mat-tag': (el) => { S.matFilter.tag = el.dataset.tag; renderMaterials(); },
  'delete-material': (el) => {
    const m = S.materials.find((x) => x.id === el.dataset.mid);
    if (!m) return;
    if (m.draft) { S.materials = S.materials.filter((x) => x !== m); location.hash = '#/materials'; return; }
    const uses = materialUsage(m.id);
    if (!confirm(`'${m.title || '제목 없는 소재'}'를 삭제할까요?${uses.length ? `\n${uses.length}개 문항과의 연결도 풀립니다.` : ''}\n(휴지통에서 복구할 수 있습니다)`)) return;
    S.materials = S.materials.filter((x) => x.id !== m.id);
    for (const u of uses) { u.q.materialIds = u.q.materialIds.filter((x) => x !== m.id); markDirty(u.p); }
    markMatDirty();
    location.hash = '#/materials';
  },

  'open-snap': (el) => openSnap(el),
  'snap-view': (el) => {
    for (const b of $$('.seg-btn')) b.classList.toggle('active', b === el);
    for (const t of $$('.snap-text')) t.hidden = t.dataset.v !== el.dataset.v;
    $('.snap-legend').style.visibility = el.dataset.v === 'diff' ? '' : 'hidden';
  },
  'snap-copy': (el) => {
    if (openedSnapshot?.modal.contains(el)) copyText(openedSnapshot.h.content);
  },
  'snap-restore': (el) => restoreSnap(el),
  'select-text': (el) => selectInEditor(el.dataset.text),

  'q-move': (el) => {
    const p = curProject();
    const qid = el.closest('form').dataset.qid;
    const i = p.questions.findIndex((x) => x.id === qid);
    const j = i + Number(el.dataset.d);
    if (j < 0 || j >= p.questions.length) return;
    [p.questions[i], p.questions[j]] = [p.questions[j], p.questions[i]];
    markDirty(p);
    renderProject();
    openQuestionSettings(qid);
  },
  'q-delete': (el) => {
    const p = curProject();
    const qid = el.closest('form').dataset.qid;
    const q = p.questions.find((x) => x.id === qid);
    if (!confirm(`'${q.title}' 문항을 삭제할까요?${q.content.trim() ? '\n작성한 본문은 수정 기록에 보관됩니다.' : ''}`)) return;
    S.edited.delete(`${p.id}/${qid}`);
    p.questions = p.questions.filter((x) => x.id !== qid);
    markDirty(p);
    closeModal();
    S.current = { pid: p.id, qid: null };
    location.hash = `#/p/${p.id}`;
    if (S.route.qid !== qid) renderProject();
  },
  'project-delete': () => {
    const p = curProject();
    const chars = p.questions.reduce((n, q) => n + charLen(q.content), 0);
    typedConfirm({
      title: '지원서 삭제',
      body: `<p><b>‘${esc(p.name)}’</b> 지원서를 삭제합니다. 문항 ${p.questions.length}개, 본문 ${fmt(chars)}자${S.fileCount[p.id] ? `, 파일 ${S.fileCount[p.id]}개` : ''}가 함께 사라집니다.</p>
        <p class="f-hint">바로 없어지지 않고 <b>휴지통</b>으로 갑니다. ${trashKeepText()} 그 전에는 휴지통에서 수정 기록·파일까지 복구할 수 있어요.</p>`,
      phrase: `${p.name}/삭제`,
      button: '휴지통으로 삭제',
      run: async () => {
        await saveNow();
        await api('DELETE', '/projects/' + p.id);
        S.projects = S.projects.filter((x) => x.id !== p.id);
        store.del('draft:' + p.id);
        S.current = null;
        S.fileView = null;
        location.hash = '#/';
        toast('휴지통으로 옮겼습니다');
      },
    });
  },
  'typed-cancel': () => { S.typed = null; closeModal(); },

  // 휴지통
  'trash-restore': (el) => trashRestore(el.dataset.kind, el.dataset.key),
  'trash-purge': async (el) => {
    if (!confirm(`'${el.dataset.label}'을(를) 완전히 지울까요?\n되돌릴 수 없습니다.`)) return;
    try { await api('POST', '/trash/purge', { kind: el.dataset.kind, key: el.dataset.key }); toast('완전히 지웠습니다'); } catch (e) { toast('지우지 못했습니다: ' + e.message, 'error'); }
    loadTrash();
  },
  'trash-empty': () => {
    const t = S.trash, n = t ? t.projects.length + t.files.length + t.materials.length + (t.specs || []).length : 0;
    if (!n) return;
    typedConfirm({
      title: '휴지통 비우기',
      body: `<p>휴지통의 항목 <b>${n}개</b>를 완전히 지웁니다. 지원서는 수정 기록과 넣어 둔 파일까지 같이 지워지고, <b>되돌릴 수 없습니다.</b></p>
        <p class="f-hint">데이터 폴더 backups/의 날짜별 본문 백업은 남습니다.</p>`,
      phrase: '휴지통 비우기',
      button: '완전히 지우기',
      run: async () => {
        const r = await api('POST', '/trash/empty', {});
        toast(`${r.removed}개를 완전히 지웠습니다`);
        loadTrash();
      },
    });
  },
};

document.addEventListener('click', (e) => {
  const el = e.target.closest('[data-act]');
  if (!el || el.disabled) return;
  const fn = ACTIONS[el.dataset.act];
  if (fn) {
    if (el.tagName === 'BUTTON') e.preventDefault();
    fn(el, e);
  }
});

document.addEventListener('input', (e) => {
  const el = e.target;
  const b = el.dataset.bind;
  if (b) {
    const p = curProject(), q = curQuestion();
    if (!p) return;
    if (b === 'content' && q) {
      if (el.value === q.content) return;
      q.content = el.value;
      q.updatedAt = Date.now();
      const sel = $('[data-change="q.status"]');
      if (sel) sel.hidden = qEmpty(q);
      S.edited.add(`${p.id}/${q.id}`);
      updateCounter();
      updateQItem(p, q);
      refreshCheck();
    } else if (b === 'q.memo' && q) q.memo = el.value;
    else if (b === 'p.memo') p.memo = el.value;
    markDirty(p);
    return;
  }
  const mb = el.dataset.mbind;
  if (mb) {
    const m = S.materials.find((x) => x.id === S.route.mid);
    if (!m) return;
    if (mb === 'tags') m.tags = el.value.split(/[,，#]/).map((s) => s.trim()).filter(Boolean);
    else m[mb] = el.value;
    m.updatedAt = Date.now();
    if (el.tagName === 'TEXTAREA') autoGrow(el);
    const card = $(`.mcard[data-mid="${m.id}"]`);
    if (card) { const tmp = document.createElement('div'); tmp.innerHTML = matCardHtml(m); card.replaceWith(tmp.firstElementChild); }
    if (m.draft) {
      if (!matHasContent(m)) return; // 아직 빈 새 소재: 저장 안 함
      delete m.draft;
      renderNav();
    }
    markMatDirty();
    return;
  }
  if (el.name === 'typed' && S.typed) { el.form.querySelector('[type=submit]').disabled = el.value.trim() !== S.typed.phrase; return; }
  if (el.id === 'mat-search') { S.matFilter.q = el.value; renderMatCards(); }
  else if (el.id === 'side-mat-search') {
    S.sideMatQuery = el.value;
    renderSideMatList();
  } else if (el.id === 'search-input') { S.searchQuery = el.value; renderSearchResults(); }
  else if (el.closest('[data-form="new-project"]')) updateParsePreview(el.closest('form'));
});

document.addEventListener('change', (e) => {
  const el = e.target;
  const c = el.dataset.change;
  if (c) {
    const p = curProject(), q = curQuestion();
    if (c === 'trash-days') {
      api('PUT', '/trash/settings', { days: el.value })
        .then((r) => { S.trashDays = r.days; toast(r.days ? `${r.days}일 지난 항목은 완전히 지웁니다` : '자동으로 지우지 않습니다'); loadTrash(); })
        .catch((e) => toast('바꾸지 못했습니다: ' + e.message, 'error'));
      return;
    }
    if (c === 'p.status' && p) { p.status = el.value; markDirty(p); renderNav(); }
    if (c === 'q.status' && q) { q.status = el.value; markDirty(p); updateQItem(p, q); }
  }
  if (el.name === 'unit') syncLimitForm(el.closest('form'));
  if (el.name === 'dl-hour') fv(el.form, 'dl-min').disabled = !el.value;
  if (el.closest('[data-form="new-project"]')) updateParsePreview(el.closest('form'));
});

document.addEventListener('submit', (e) => {
  const form = e.target;
  const kind = form.dataset.form;
  if (!kind) return;
  e.preventDefault();
  if (kind === 'typed-confirm') {
    const t = S.typed;
    if (!t || fv(form, 'typed').value.trim() !== t.phrase) return;
    const btn = form.querySelector('[type=submit]');
    btn.disabled = true;
    t.run().then(() => { S.typed = null; closeModal(); }, (err) => { btn.disabled = false; toast('실패했습니다: ' + err.message, 'error'); });
    return;
  }
  if (kind === 'new-project') createProject(form);
  else if (kind === 'checkpoint') {
    checkpoint(fv(form, 'label').value.trim());
    if (form.closest('#modal-root')) { closeModal(); $('#ed')?.focus(); }
    else form.reset();
  }
  else if (kind === 'question') {
    const p = curProject();
    const q = p.questions.find((x) => x.id === form.dataset.qid);
    if (!q) return;
    q.title = fv(form, 'title').value.trim();
    q.prompt = fv(form, 'prompt').value.trim();
    q.limit = readLimit(form);
    markDirty(p);
    closeModal();
    renderProject();
  } else if (kind === 'project') {
    const p = curProject();
    p.name = fv(form, 'name').value.trim() || p.name;
    p.role = fv(form, 'role').value.trim();
    p.deadline = readDeadline(form);
    p.url = fv(form, 'url').value.trim();
    p.defaultLimit = readLimit(form);
    if (fv(form, 'applyAll').checked) for (const q of p.questions) q.limit = { ...p.defaultLimit };
    markDirty(p);
    closeModal();
    render();
  }
});

document.addEventListener('keydown', (e) => {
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
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
    e.preventDefault();
    if (S.route.view === 'project' && curQuestion() && !$('#modal-root').children.length) checkpoint('');
    else saveAll().then(() => toast('저장했습니다'));
    return;
  }
  // Ctrl+B: 왼쪽 메뉴, Ctrl+\: 오른쪽 패널 접기/펼치기
  if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && !$('#modal-root').children.length) {
    if (e.key.toLowerCase() === 'b') { e.preventDefault(); togglePanel('nav'); return; }
    if (e.key === '\\' || e.code === 'Backslash') { e.preventDefault(); togglePanel('side'); return; }
  }
  if (e.key === 'Escape') {
    if ($('#modal-root').children.length) { if (!$('#modal-root .modal.locked')) closeModal(); }
    else if (document.body.classList.contains('focus')) document.body.classList.remove('focus');
  }
});

window.addEventListener('hashchange', route);

// ---------- 시작 ----------
async function init() {
  try {
    const [projects, mats, specs, info] = await Promise.all([api('GET', '/projects'), api('GET', '/materials/state'), api('GET', '/specs/state'), api('GET', '/info')]);
    S.specs = specs.list;
    S.specVersion = specs.version;
    S.specFiles = specs.files || {};
    S.projects = projects.map(normalizeProject);
    loadRecoveryDrafts();
    S.materials = mats.list;
    S.matVersion = mats.version;
    S.dataDir = info.dataDir;
    S.sync = info.sync;
    S.trashDays = info.trashDays ?? 30;
    S.broken = info.broken || [];
  } catch (e) {
    if (e.status === 423) return; // 기기 연동 안내가 떠 있음
    $('#main').innerHTML = `<div class="page"><h1>서버에 연결할 수 없습니다</h1><p>터미널에서 <code>node server.js</code>(또는 start.bat)를 실행한 뒤 새로고침하세요.</p><p class="muted small">${esc(e.message)}</p></div>`;
    return;
  }
  route();
}

// 뒤에 오는 sync.js · ai.js · specs.js까지 다 읽은 다음 시작 (sync.js가 S.sync를 처음 값으로 되돌리지 않게)
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
else init();
