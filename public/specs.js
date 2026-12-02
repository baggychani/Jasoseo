// 자격·스펙: 자격증 · 어학 · 수상 · 교육 · 경력·활동 · 학력을 정해진 칸으로 정리하고, 원본(사본) 파일을 같이 보관
// - 소재 창고(경험을 글로 풀어 두는 곳)와 별개: 여기는 지원서 양식의 "자격·어학·수상" 칸에 그대로 옮겨 적을 사실 기록
// - 칸마다 복사 · 한 줄 복사 · 엑셀(CSV) 내보내기 · 만료일 알림
// - 데이터: specs.json [{ id, kind, name, grade, score, issuer, number, date, end, expires, hours, notes, createdAt, updatedAt }]
//   종류가 달라도 같은 칸 이름을 써서 한 표로 모을 수 있게 함 (CSV 열이 같음)
// - 파일: files/spec_<id>/ (지원서 파일과 같은 방식. 지우면 휴지통)
// app.js 다음에 읽힘 (S, $, $$, esc, api, toast, uid, fmtTime, fmtSize, fileExt, VIEW_EXT, IMG_EXT, NAV_I, ACTIONS,
//                     markListDirty, saveList, copyText, download, autoGrow, pad, opt, renderNav 사용)
'use strict';

// 칸: [이름, 라벨, 예시, 입력 종류(text|date|month), 도움말]
const SPEC_KINDS = {
  cert: {
    label: '자격증', notes: '시험 과목, 취득 과정, 갱신 방법 등',
    fields: [
      ['name', '자격증명', '예) 정보처리기사'],
      ['grade', '등급', '예) 1급'],
      ['issuer', '발급 기관', '예) 한국산업인력공단'],
      ['number', '자격 번호', '자격증에 적힌 번호'],
      ['date', '취득일', '', 'date'],
      ['expires', '유효 기간 만료일', '', 'date', '만료가 없는 자격증은 비워 두세요'],
    ],
  },
  lang: {
    label: '어학', notes: '세부 점수(LC/RC 등), 응시 지역 등',
    fields: [
      ['name', '시험', '예) TOEIC, OPIc, JLPT'],
      ['score', '점수 · 등급', '예) 905 / IH / N2'],
      ['date', '응시일', '', 'date'],
      ['expires', '성적 만료일', '', 'date', 'TOEIC · OPIc · TEPS 등은 응시일을 넣으면 2년 뒤로 채워집니다'],
      ['number', '수험 · 등록 번호', ''],
      ['issuer', '주관 기관', '예) YBM, ACTFL'],
    ],
  },
  award: {
    label: '수상', notes: '대회 규모, 수상 내용, 팀원 등',
    fields: [
      ['name', '대회 · 상 이름', '예) 교내 창업 아이디어 경진대회'],
      ['grade', '상 등급', '예) 최우수상'],
      ['issuer', '수여 기관', '예) ○○대학교 총장'],
      ['date', '수상일', '', 'date'],
    ],
  },
  edu: {
    label: '교육 · 연수', notes: '배운 내용, 수료 프로젝트 등',
    fields: [
      ['name', '과정명', '예) 빅데이터 분석 실무 과정'],
      ['issuer', '교육 기관', '예) 한국생산성본부'],
      ['date', '시작일', '', 'date'],
      ['end', '종료일', '', 'date'],
      ['hours', '이수 시간', '예) 120시간'],
    ],
  },
  activity: {
    label: '경력 · 활동', notes: '맡은 일, 성과 (이야기로 풀어 쓸 내용은 소재 창고에)',
    fields: [
      ['name', '기관 · 활동명', '예) ○○재단 대학생 봉사단'],
      ['grade', '역할 · 직무', '예) 팀장, 사무 보조'],
      ['issuer', '구분', '예) 인턴 / 봉사 / 동아리 / 아르바이트'],
      ['date', '시작', '', 'month'],
      ['end', '끝', '', 'month', '지금 하는 중이면 비워 두세요'],
      ['hours', '시간 · 횟수', '예) 주 2회, 총 96시간'],
    ],
  },
  school: {
    label: '학력', notes: '복수전공, 졸업 논문, 주요 과목 등',
    fields: [
      ['name', '학교', '예) ○○대학교'],
      ['grade', '전공', '예) 경영학과'],
      ['issuer', '학위 · 상태', '예) 학사 졸업 / 재학 / 졸업 예정'],
      ['date', '입학', '', 'month'],
      ['end', '졸업', '', 'month'],
      ['score', '학점', '예) 3.85 / 4.5'],
    ],
  },
};
const SPEC_KEYS = ['name', 'grade', 'score', 'issuer', 'number', 'date', 'end', 'expires', 'hours'];
// 응시일 + 2년이 성적 유효 기간인 어학 시험
const LANG_2Y = /toeic|토익|toefl|토플|teps|텝스|opic|오픽|ielts|아이엘츠|g-?telp|지텔프|flex|플렉스|toeic\s*speaking|토스/i;

const specKind = (x) => SPEC_KINDS[x?.kind] || SPEC_KINDS.cert;
function specKindLabel(kind) { return SPEC_KINDS[kind]?.label || ''; }
const curSpec = () => (S.route.view === 'specs' ? S.specs.find((x) => x.id === S.route.sid) || null : null);
S.specFilter = { q: '', kind: '' };

const COPY_I = '<svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.4"><rect x="5.5" y="5.5" width="8" height="8" rx="1.5"/><path d="M10.5 3.5v-.5a1 1 0 0 0-1-1h-6a1 1 0 0 0-1 1v6a1 1 0 0 0 1 1h.5"/></svg>';
const CLIP_I = '<svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M12.6 7.6 8 12.2a3 3 0 0 1-4.2-4.2l4.9-4.9a2 2 0 0 1 2.8 2.8L6.7 10.7a1 1 0 0 1-1.4-1.4l4.3-4.3"/></svg>';

// '2024-06-18' → '2024.06.18', '2024-06' → '2024.06'
function specDate(s) {
  const m = String(s || '').match(/^(\d{4})-(\d{2})(?:-(\d{2}))?/);
  return m ? [m[1], m[2], m[3]].filter(Boolean).join('.') : String(s || '');
}
function specPeriod(x) {
  if (!x.date && !x.end) return '';
  if (!x.end) return specDate(x.date) + (x.kind === 'activity' ? ' – 진행 중' : '');
  return `${specDate(x.date)} – ${specDate(x.end)}`;
}

// 만료일까지 남은 날 (만료일이 없으면 null)
function specDaysLeft(x) {
  if (!x.expires) return null;
  const d = new Date(x.expires + 'T00:00:00');
  if (isNaN(d)) return null;
  const t = new Date(); t.setHours(0, 0, 0, 0);
  return Math.round((d - t) / 86400000);
}
// 목록에 붙일 표시: 만료됨 · 90일 안에 만료
function specExpiry(x) {
  const n = specDaysLeft(x);
  if (n == null) return null;
  if (n < 0) return { label: '만료됨', cls: 'past', n };
  if (n <= 90) return { label: n === 0 ? '오늘 만료' : `만료 D-${n}`, cls: n <= 30 ? 'urgent' : 'soon', n };
  return null;
}

function specSub(x) {
  return [x.grade, x.score, x.issuer, specPeriod(x)].filter(Boolean).join(' · ');
}

// 지원서 양식에 붙여 넣기 좋은 한 줄. noNumber: 번호는 빼고 (ChatGPT에 보낼 때)
function specLine(x, { noNumber = false, withKind = false } = {}) {
  const k = specKind(x);
  const lab = (key) => k.fields.find((f) => f[0] === key)?.[1] || '';
  const main = [x.name || '(이름 없음)', x.grade, x.score].filter(Boolean).join(' ');
  const when = x.kind === 'cert' && x.date ? `${specDate(x.date)} 취득`
    : x.kind === 'lang' && x.date ? `${specDate(x.date)} 응시`
    : x.kind === 'award' && x.date ? `${specDate(x.date)} 수상` : specPeriod(x);
  const parts = [main, x.issuer, when, x.hours,
    x.expires ? `${specDate(x.expires)} 만료` : '',
    !noNumber && x.number ? `${lab('number')} ${x.number}` : ''];
  return (withKind ? `[${k.label}] ` : '') + parts.filter(Boolean).join(' · ');
}

function specSorted(list) {
  // 날짜 최근 순 (날짜 없는 것은 뒤), 같으면 최근 수정 순
  return [...list].sort((a, b) => (b.date || '').localeCompare(a.date || '') || (b.updatedAt || 0) - (a.updatedAt || 0));
}

function specMatches(x, q) {
  if (!q) return true;
  const hay = [specKind(x).label, x.notes, ...SPEC_KEYS.map((k) => x[k])].join(' ').toLowerCase();
  return q.toLowerCase().split(/\s+/).filter(Boolean).every((w) => hay.includes(w));
}

// ---------- 화면 ----------
function renderSpecs() {
  const counts = {};
  for (const x of S.specs) counts[x.kind] = (counts[x.kind] || 0) + 1;
  if (S.specFilter.kind && !counts[S.specFilter.kind]) S.specFilter.kind = '';
  $('#main').innerHTML = `
  <div class="mats specs">
    <div class="mats-list">
      <div class="mats-head">
        <h1>자격·스펙</h1>
        <details class="spec-add">
          <summary class="btn primary small">+ 추가</summary>
          <div class="spec-add-menu">${Object.entries(SPEC_KINDS).map(([k, d]) => `<button class="spec-add-btn" data-act="spec-new" data-kind="${k}">${esc(d.label)}</button>`).join('')}</div>
        </details>
      </div>
      <input id="spec-search" type="search" placeholder="이름, 기관, 번호, 점수 검색" value="${esc(S.specFilter.q)}">
      ${S.specs.length ? `<div class="chips tag-row">
        <button class="chip ${!S.specFilter.kind ? 'active' : ''}" data-act="spec-kind-filter" data-kind="">전체 <b>${S.specs.length}</b></button>
        ${Object.entries(SPEC_KINDS).filter(([k]) => counts[k]).map(([k, d]) => `<button class="chip ${S.specFilter.kind === k ? 'active' : ''}" data-act="spec-kind-filter" data-kind="${k}">${esc(d.label)} <b>${counts[k]}</b></button>`).join('')}
      </div>` : ''}
      <div id="spec-cards"></div>
      ${S.specs.length ? '<div class="spec-list-foot"><button class="link-btn" data-act="spec-export" title="엑셀에서 열 수 있는 표(CSV)로 내려받기">엑셀(CSV)로 내보내기</button></div>' : ''}
    </div>
    <div class="mats-detail" id="spec-detail"></div>
  </div>`;
  renderSpecCards();
  renderSpecDetail(S.route.sid);
}

function specCardHtml(x) {
  const ex = specExpiry(x);
  const nf = S.specFiles[x.id] || 0;
  return `<a class="mcard scard ${S.route.sid === x.id ? 'active' : ''}" href="#/specs/${esc(x.id)}" data-sid="${esc(x.id)}">
    <span class="spc-top"><span class="mc-title">${esc(x.name || '(이름 없음)')}</span>${ex ? `<span class="dd ${ex.cls}">${ex.label}</span>` : ''}</span>
    <span class="mc-meta">${esc(specSub(x)) || '&nbsp;'}</span>
    ${nf ? `<span class="spc-files">${CLIP_I}파일 ${nf}</span>` : ''}
  </a>`;
}

function renderSpecCards() {
  const el = $('#spec-cards');
  if (!el) return;
  const list = S.specs.filter((x) => (!S.specFilter.kind || x.kind === S.specFilter.kind) && specMatches(x, S.specFilter.q));
  if (!list.length) {
    el.innerHTML = `<p class="muted small pad">${S.specs.length ? '조건에 맞는 항목이 없습니다.' : '아직 없습니다. <b>+ 추가</b>로 자격증·어학 성적부터 넣어 보세요.'}</p>`;
    return;
  }
  // 종류별로 묶어서 (한 종류만 고른 경우는 제목 없이)
  el.innerHTML = Object.entries(SPEC_KINDS).map(([k, d]) => {
    const g = specSorted(list.filter((x) => (SPEC_KINDS[x.kind] ? x.kind : 'cert') === k));
    if (!g.length) return '';
    return `${S.specFilter.kind ? '' : `<h4 class="side-h spec-group">${esc(d.label)} <span>${g.length}</span></h4>`}${g.map(specCardHtml).join('')}`;
  }).join('');
}

function updateSpecCard(x) {
  const card = $(`.scard[data-sid="${CSS.escape(x.id)}"]`);
  if (!card) return;
  const tmp = document.createElement('div');
  tmp.innerHTML = specCardHtml(x);
  card.replaceWith(tmp.firstElementChild);
}

function specFieldHtml(x, [key, label, ph, type, hint]) {
  return `<div class="field sf">
    <label class="f-label" for="sf-${key}">${esc(label)}</label>
    <div class="sf-in">
      <input id="sf-${key}" data-sbind="${key}" type="${type || 'text'}" value="${esc(x[key] || '')}" placeholder="${esc(ph || '')}" autocomplete="off">
      <button type="button" class="icon-btn sf-copy" data-act="spec-copy" data-k="${key}" title="복사" aria-label="${esc(label)} 복사">${COPY_I}</button>
    </div>
    ${hint ? `<span class="f-hint">${esc(hint)}</span>` : ''}
  </div>`;
}

function renderSpecDetail(sid) {
  const el = $('#spec-detail');
  if (!el) return;
  const x = S.specs.find((y) => y.id === sid);
  if (!x) {
    el.innerHTML = `
      <div class="mat-intro spec-intro">
        <h2>지원서 양식에 적는 사실을 한곳에</h2>
        <p>자격증 번호, 취득일, 어학 점수처럼 지원할 때마다 찾아 적는 것들을 <b>정해진 칸</b>으로 정리하고, <b>원본 사본(PDF·사진)</b>도 같이 보관해요.</p>
        <ul>
          <li>칸마다 <b>복사</b> 버튼 — 지원 사이트 입력칸에 바로 붙여 넣기</li>
          <li>어학 성적·자격증 <b>만료일</b>이 다가오면 목록과 홈에 표시</li>
          <li>전체를 <b>엑셀(CSV)</b>로 내보내기</li>
          <li>ChatGPT 탭이 첨삭할 때 이 목록을 참고 (번호는 보내지 않음)</li>
        </ul>
        <p class="muted small">경험을 이야기로 풀어 두는 곳은 <a href="#/materials">소재 창고</a>예요.</p>
        <div class="spec-kind-grid">${Object.entries(SPEC_KINDS).map(([k, d]) => `<button class="btn" data-act="spec-new" data-kind="${k}">+ ${esc(d.label)}</button>`).join('')}</div>
      </div>`;
    return;
  }
  const k = specKind(x);
  const [nameF, ...rest] = k.fields;
  const left = specDaysLeft(x);
  el.innerHTML = `
    <div class="mat-form spec-form">
      <div class="spec-kind-row">
        <select class="chip-select" data-sbind="kind" aria-label="분류">${Object.entries(SPEC_KINDS).map(([kk, d]) => opt(kk, d.label, SPEC_KINDS[x.kind] ? x.kind : 'cert')).join('')}</select>
        ${left == null ? '' : `<span class="dd ${left < 0 ? 'urgent' : left <= 30 ? 'urgent' : left <= 90 ? 'soon' : ''}">${left < 0 ? `${-left}일 전 만료` : left === 0 ? '오늘 만료' : `만료까지 ${left}일`}</span>`}
      </div>
      <div class="sf-title">
        <input class="mat-title" data-sbind="name" placeholder="${esc(nameF[1])} — ${esc(nameF[2] || '')}" value="${esc(x.name || '')}" aria-label="${esc(nameF[1])}" autocomplete="off">
        <button type="button" class="icon-btn sf-copy" data-act="spec-copy" data-k="name" title="복사" aria-label="${esc(nameF[1])} 복사">${COPY_I}</button>
      </div>
      <div class="spec-grid">${rest.map((f) => specFieldHtml(x, f)).join('')}</div>
      <div class="field">
        <label class="f-label" for="sf-notes">메모</label>
        <textarea id="sf-notes" data-sbind="notes" data-min="64" placeholder="${esc(k.notes)}"></textarea>
      </div>
      <div class="spec-line"><span class="f-label">한 줄로</span><span class="spec-line-t" id="spec-line">${esc(specLine(x))}</span>
        <button type="button" class="btn ghost small" data-act="spec-copy-line">복사</button></div>
      <section class="spec-files-sec">
        <h4>원본 · 사본 파일</h4>
        <button class="drop" data-act="spec-file-pick">
          <b>파일 넣기</b>
          <span>여기로 끌어다 놓거나 눌러서 고르세요 — 자격증 사본, 성적표, 상장, 수료증…</span>
        </button>
        <ul class="flist" id="spec-files"><li class="muted small">불러오는 중…</li></ul>
        <div class="ffoot"><span class="f-hint">PDF·그림은 누르면 새 창에서 열려요. 한글(hwp)·워드는 PC 프로그램으로 열립니다.</span><button class="link-btn" data-act="spec-files-folder">폴더 열기</button></div>
      </section>
      <div class="mat-foot">
        <span class="muted small">최근 수정 ${fmtTime(x.updatedAt)}</span>
        <button class="btn ghost danger small" data-act="spec-delete">삭제</button>
      </div>
    </div>`;
  const ta = $('#sf-notes', el);
  ta.value = x.notes || '';
  autoGrow(ta);
  loadSpecFiles(x.id);
}

function newSpec(kind) {
  const now = Date.now();
  const x = { id: uid(), kind: SPEC_KINDS[kind] ? kind : 'cert', createdAt: now, updatedAt: now, notes: '' };
  for (const k of SPEC_KEYS) x[k] = '';
  S.specs.unshift(x);
  if (S.specFilter.kind && S.specFilter.kind !== x.kind) S.specFilter.kind = '';
  markListDirty('specs');
  location.hash = `#/specs/${x.id}`;
  setTimeout(() => $('[data-sbind="name"]')?.focus(), 30);
}

// ---------- 파일 (files/spec_<id>/) ----------
const specFileUrl = (id, name) => `/api/specs/${encodeURIComponent(id)}/files/${encodeURIComponent(name)}`;

async function loadSpecFiles(id) {
  let list;
  try { list = await api('GET', `/specs/${encodeURIComponent(id)}/files`); } catch (e) {
    const el = $('#spec-files');
    if (el && curSpec()?.id === id) el.innerHTML = `<li class="muted small">파일 목록을 불러오지 못했습니다: ${esc(e.message)}</li>`;
    return;
  }
  const before = S.specFiles[id] || 0;
  if (list.length) S.specFiles[id] = list.length; else delete S.specFiles[id];
  const x = S.specs.find((y) => y.id === id);
  if (x && before !== list.length) updateSpecCard(x);
  const el = $('#spec-files');
  if (!el || curSpec()?.id !== id) return;
  el.innerHTML = list.map((f) => `
    <li class="fitem">
      <a class="f-open" href="${specFileUrl(id, f.name)}" target="_blank" rel="noopener" data-act="spec-file-open" data-name="${esc(f.name)}" title="${VIEW_EXT.test(f.name) ? '새 창에서 보기' : 'PC 프로그램으로 열기'}">
        ${IMG_EXT.test(f.name) ? `<img class="f-thumb" src="${specFileUrl(id, f.name)}" alt="" loading="lazy">` : `<span class="f-ext">${esc(fileExt(f.name))}</span>`}
        <span class="f-t"><span class="f-name">${esc(f.name)}</span><span class="f-meta">${fmtSize(f.size)} · ${fmtTime(f.t)}</span></span>
      </a>
      <button class="icon-btn" data-act="spec-file-reveal" data-name="${esc(f.name)}" title="폴더에서 보기" aria-label="폴더에서 보기">${NAV_I.folder}</button>
      <button class="icon-btn" data-act="spec-file-delete" data-name="${esc(f.name)}" title="삭제" aria-label="삭제">✕</button>
    </li>`).join('') || '<li class="muted small fempty">아직 넣은 파일이 없습니다.</li>';
}

async function specUpload(fileList) {
  const x = curSpec();
  const files = [...(fileList || [])].filter((f) => f.size > 0 || f.type);
  if (!x || !files.length) return;
  // 새로 만든 항목이면 서버에 먼저 저장돼 있어야 파일을 받음
  await saveList('specs');
  if (S.specDirty) { toast('항목이 아직 저장되지 않아 파일을 넣지 못했습니다. 잠시 뒤 다시 해 주세요.', 'error'); return; }
  let n = 0;
  for (const [i, f] of files.entries()) {
    if (f.size > 200 * 1024 * 1024) { toast(`${f.name}: 200MB가 넘어서 넣지 못했습니다`, 'error'); continue; }
    toast(`올리는 중… ${files.length > 1 ? `(${i + 1}/${files.length}) ` : ''}${f.name}`);
    try {
      await api('POST', `/specs/${encodeURIComponent(x.id)}/files?name=${encodeURIComponent(f.name)}`, f);
      n++;
    } catch (e) {
      toast(`${f.name}: 넣지 못했습니다 — ${e.message}`, 'error');
      if (e.status === 423) return;
    }
  }
  if (n) toast(`파일 ${n}개를 넣었습니다`);
  loadSpecFiles(x.id);
}

const specPicker = Object.assign(document.createElement('input'), { type: 'file', multiple: true, hidden: true, accept: '.pdf,.png,.jpg,.jpeg,.gif,.webp,.bmp,.hwp,.hwpx,.doc,.docx,.txt,image/*,application/pdf' });
specPicker.addEventListener('change', () => { specUpload(specPicker.files); specPicker.value = ''; });
document.body.appendChild(specPicker);

// ---------- 엑셀(CSV) ----------
function exportSpecsCsv() {
  const cols = [['분류', (x) => specKind(x).label], ['이름', (x) => x.name], ['등급·전공·역할', (x) => x.grade], ['점수·학점', (x) => x.score],
    ['기관', (x) => x.issuer], ['번호', (x) => x.number], ['날짜(취득·응시·시작)', (x) => specDate(x.date)], ['종료', (x) => specDate(x.end)],
    ['만료', (x) => specDate(x.expires)], ['시간', (x) => x.hours], ['파일 수', (x) => S.specFiles[x.id] || 0], ['메모', (x) => x.notes]];
  const cell = (v) => {
    const s = String(v ?? '');
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const order = Object.keys(SPEC_KINDS);
  const list = [...S.specs].sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind) || (b.date || '').localeCompare(a.date || ''));
  const rows = [cols.map((c) => c[0]), ...list.map((x) => cols.map((c) => c[1](x)))];
  const d = new Date();
  // 맨 앞 BOM: 엑셀이 한글을 UTF-8로 읽게
  download(`자격스펙_${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}.csv`, '﻿' + rows.map((r) => r.map(cell).join(',')).join('\r\n'), 'text/csv;charset=utf-8');
}

// ---------- 홈: 곧 만료되는 것 ----------
function specExpiringHTML() {
  const list = S.specs.map((x) => ({ x, n: specDaysLeft(x) })).filter(({ n }) => n != null && n <= 90 && n >= -30).sort((a, b) => a.n - b.n);
  if (!list.length) return '';
  return `<h3 class="sec-title spec-home-t">곧 만료되는 자격·스펙</h3>
    <ul class="recent-list">${list.map(({ x, n }) => `<li><a href="#/specs/${esc(x.id)}">
      <span class="pl-main">${esc(x.name || '(이름 없음)')}${x.score || x.grade ? ` <span class="muted">${esc(x.score || x.grade)}</span>` : ''}</span>
      <span class="pl-sub"><span class="rl-name">${esc(specKind(x).label)} · ${specDate(x.expires)}</span><span class="dd ${n < 0 ? 'past' : n <= 30 ? 'urgent' : 'soon'}">${n < 0 ? '만료됨' : n === 0 ? '오늘' : `D-${n}`}</span></span>
    </a></li>`).join('')}</ul>`;
}

// ---------- 이벤트 ----------
Object.assign(ACTIONS, {
  'spec-new': (el) => { el.closest('details')?.removeAttribute('open'); newSpec(el.dataset.kind); },
  'spec-kind-filter': (el) => { S.specFilter.kind = el.dataset.kind; renderSpecs(); },
  'spec-copy': (el) => {
    const x = curSpec();
    if (!x) return;
    const k = el.dataset.k;
    const v = ['date', 'end', 'expires'].includes(k) ? specDate(x[k]) : x[k];
    if (!v) { toast('비어 있어요'); return; }
    copyText(v);
  },
  'spec-copy-line': () => { const x = curSpec(); if (x) copyText(specLine(x)); },
  'spec-delete': () => {
    const x = curSpec();
    if (!x) return;
    const nf = S.specFiles[x.id] || 0;
    if (!confirm(`'${x.name || '이름 없는 항목'}'을(를) 삭제할까요?${nf ? `\n넣어 둔 파일 ${nf}개는 함께 휴지통에 보관됩니다.` : ''}\n(휴지통에서 복구할 수 있습니다)`)) return;
    S.specs = S.specs.filter((y) => y.id !== x.id);
    markListDirty('specs');
    location.hash = '#/specs';
    renderNav();
  },
  'spec-export': () => exportSpecsCsv(),
  'spec-file-pick': () => specPicker.click(),
  // PDF·그림·텍스트는 새 창(링크 그대로), 나머지는 PC 프로그램으로
  'spec-file-open': (el, e) => {
    if (VIEW_EXT.test(el.dataset.name)) return;
    e.preventDefault();
    const x = curSpec();
    if (x) api('POST', `/specs/${encodeURIComponent(x.id)}/files/${encodeURIComponent(el.dataset.name)}/open`, {}).catch((err) => toast('열지 못했습니다: ' + err.message, 'error'));
  },
  'spec-file-reveal': (el) => {
    const x = curSpec();
    if (x) api('POST', `/specs/${encodeURIComponent(x.id)}/files/${encodeURIComponent(el.dataset.name)}/reveal`, {}).catch((err) => toast(err.message, 'error'));
  },
  'spec-files-folder': async () => {
    const x = curSpec();
    if (!x) return;
    await saveList('specs');
    api('POST', `/specs/${encodeURIComponent(x.id)}/files-folder`, {}).catch((err) => toast(err.message, 'error'));
  },
  'spec-file-delete': async (el) => {
    const x = curSpec(), name = el.dataset.name;
    if (!x || !confirm(`'${name}' 파일을 지울까요?\n(휴지통에서 복구할 수 있습니다)`)) return;
    try {
      await api('DELETE', `/specs/${encodeURIComponent(x.id)}/files/${encodeURIComponent(name)}`);
      toast('파일을 지웠습니다');
    } catch (err) {
      toast('지우지 못했습니다: ' + err.message, 'error');
    }
    loadSpecFiles(x.id);
  },
});

document.addEventListener('input', (e) => {
  const el = e.target;
  if (el.id === 'spec-search') { S.specFilter.q = el.value; renderSpecCards(); return; }
  const key = el.dataset?.sbind;
  if (!key || key === 'kind') return;
  const x = curSpec();
  if (!x) return;
  x[key] = el.value;
  // 어학: 응시일을 넣으면(만료일이 비어 있을 때) 2년 유효 시험은 만료일을 채움
  if (key === 'date' && x.kind === 'lang' && !x.expires && LANG_2Y.test(x.name || '') && /^\d{4}-\d{2}-\d{2}$/.test(el.value)) {
    const d = new Date(el.value + 'T00:00:00');
    d.setFullYear(d.getFullYear() + 2);
    d.setDate(d.getDate() - 1);
    x.expires = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
    const ex = $('[data-sbind="expires"]');
    if (ex) ex.value = x.expires;
  }
  x.updatedAt = Date.now();
  if (el.tagName === 'TEXTAREA') autoGrow(el);
  const line = $('#spec-line');
  if (line) line.textContent = specLine(x);
  updateSpecCard(x);
  markListDirty('specs');
});

document.addEventListener('change', (e) => {
  const el = e.target;
  if (el.dataset?.sbind !== 'kind') return;
  const x = curSpec();
  if (!x || !SPEC_KINDS[el.value]) return;
  x.kind = el.value;
  x.updatedAt = Date.now();
  markListDirty('specs');
  renderSpecs(); // 칸 구성이 바뀜 (다른 칸에 넣어 둔 값은 지우지 않음)
});
