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
      ['expires', '유효 기간 만료일', '', 'date'],
    ],
  },
  lang: {
    label: '어학', notes: '세부 점수(LC/RC 등), 응시 지역 등',
    fields: [
      ['name', '시험', '예) TOEIC, OPIc, JLPT'],
      ['score', '점수 · 등급', '예) 905 / IH / N2'],
      ['date', '응시일', '', 'date'],
      ['expires', '성적 만료일', '', 'date'],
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
    label: '경력 · 활동', notes: '맡은 일, 성과',
    fields: [
      ['name', '기관 · 활동명', '예) ○○재단 대학생 봉사단'],
      ['grade', '역할 · 직무', '예) 팀장, 사무 보조'],
      ['issuer', '구분', '예) 인턴 / 봉사 / 동아리 / 아르바이트'],
      ['date', '시작', '', 'month'],
      ['end', '종료', '', 'month'],
      ['hours', '시간 · 횟수', '예) 주 2회, 총 96시간'],
    ],
  },
  school: {
    label: '학력', notes: '복수전공, 졸업 논문, 주요 과목 등',
    fields: [
      ['name', '학교', '예) ○○대학교'],
      ['grade', '주전공', '예) 경영학과'],
      ['issuer', '학위 · 상태', '예) 학사 졸업 / 재학 / 졸업 예정'],
      ['major2', '복수전공', '예) 경제학과'],
      ['minor', '부전공', '예) 통계학'],
      ['date', '입학', '', 'month'],
      ['end', '졸업', '', 'month'],
      ['score', '학점', '예) 3.85 / 4.5'],
    ],
  },
};
const SPEC_KEYS = ['name', 'grade', 'major2', 'minor', 'score', 'issuer', 'number', 'date', 'end', 'expires', 'hours'];
// 응시일 + 2년이 성적 유효 기간인 어학 시험
const LANG_2Y = /toeic|토익|toefl|토플|teps|텝스|opic|오픽|ielts|아이엘츠|g-?telp|지텔프|flex|플렉스|toeic\s*speaking|토스/i;

const specKind = (x) => SPEC_KINDS[x?.kind] || SPEC_KINDS.cert;
function specKindLabel(kind) { return SPEC_KINDS[kind]?.label || ''; }
const curSpec = () => (S.route.view === 'specs' ? S.specs.find((x) => x.id === S.route.sid) || null : null);
S.specFilter = { q: '', kind: '' };

// 분류 아이콘: 목록 카드 · 추가 메뉴 · 상세 머리 · 한눈에 보기 타일에서 같이 씀 (색은 .k-<분류>)
const SPEC_ICON = {
  cert: '<rect x="2.5" y="2.5" width="11" height="8" rx="1.3"/><path d="M4.8 5.2h6.4M4.8 7.6h3"/><circle cx="10.5" cy="10.6" r="2"/><path d="m9.6 12.4-.5 2.1 1.4-.8 1.4.8-.5-2.1"/>',
  lang: '<path d="M2.5 4a1.5 1.5 0 0 1 1.5-1.5h8A1.5 1.5 0 0 1 13.5 4v5a1.5 1.5 0 0 1-1.5 1.5H7.2L4.3 13v-2.5H4A1.5 1.5 0 0 1 2.5 9z"/><path d="m6 8.6 2-4.6 2 4.6M6.7 7.1h2.6"/>',
  award: '<path d="M5 2.5h6v3.3a3 3 0 0 1-6 0z"/><path d="M5 3.6H3.2a2 2 0 0 0 2 2.5M11 3.6h1.8a2 2 0 0 1-2 2.5M8 8.8v2.4M5.6 13.5h4.8M6.6 11.2h2.8v2.3H6.6z"/>',
  edu: '<path d="M8 4.3C6.6 3.1 4.6 2.8 2.5 3.1v9c2.1-.3 4.1 0 5.5 1.2 1.4-1.2 3.4-1.5 5.5-1.2v-9c-2.1-.3-4.1 0-5.5 1.2zM8 4.3v9"/>',
  activity: '<rect x="2.5" y="5" width="11" height="8" rx="1.5"/><path d="M6 5V3.8a1.3 1.3 0 0 1 1.3-1.3h1.4A1.3 1.3 0 0 1 10 3.8V5M2.5 8.6h11"/>',
  school: '<path d="M8 3 1.8 6 8 9l6.2-3z"/><path d="M4.4 7.3v3.2c1 .9 2.2 1.4 3.6 1.4s2.6-.5 3.6-1.4V7.3M14.2 6v3.6"/>',
};
const kindIcon = (kind, cls = '') => `<span class="kind-ic ${cls} k-${SPEC_KINDS[kind] ? kind : 'cert'}"><svg viewBox="0 0 16 16" aria-hidden="true">${SPEC_ICON[SPEC_KINDS[kind] ? kind : 'cert']}</svg></span>`;
const specKindOf = (x) => (SPEC_KINDS[x?.kind] ? x.kind : 'cert');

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
  if (!x.expires || x.noExpiry) return null;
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
  const main = [x.name || '(이름 없음)', x.grade, x.major2 && `복수전공 ${x.major2}`, x.minor && `부전공 ${x.minor}`, x.score].filter(Boolean).join(' ');
  const when = x.kind === 'cert' && x.date ? `${specDate(x.date)} 취득`
    : x.kind === 'lang' && x.date ? `${specDate(x.date)} 응시`
    : x.kind === 'award' && x.date ? `${specDate(x.date)} 수상` : specPeriod(x);
  const parts = [main, x.issuer, when, x.hours,
    x.expires && !x.noExpiry ? `${specDate(x.expires)} 만료` : '',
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
  for (const x of S.specs) {
    const kind = specKindOf(x);
    counts[kind] = (counts[kind] || 0) + 1;
  }
  if (S.specFilter.kind && !counts[S.specFilter.kind]) S.specFilter.kind = '';
  $('#main').innerHTML = `
  <div class="mats specs">
    <div class="mats-list">
      <div class="mats-head">
        <h1>자격·스펙</h1>
        <details class="spec-add">
          <summary class="btn primary small add-btn">${PLUS_I}추가</summary>
          <div class="spec-add-menu">${Object.entries(SPEC_KINDS).map(([k, d]) => `<button class="spec-add-btn" data-act="spec-new" data-kind="${k}">${kindIcon(k, 'sm')}${esc(d.label)}</button>`).join('')}</div>
        </details>
      </div>
      <nav class="spec-views" aria-label="자격·스펙 보기">
        <a href="#/specs" data-spec-view="overview">${NAV_I.spec}보관함</a>
        <a href="#/specs/${SPEC_FILES_SID}" data-spec-view="files">${CLIP_I}파일 모음</a>
      </nav>
      <input id="spec-search" type="search" aria-label="자격·스펙 검색" placeholder="이름, 기관, 번호, 점수 검색" value="${esc(S.specFilter.q)}">
      ${S.specs.length ? `<div class="chips tag-row">
        <button class="chip ${!S.specFilter.kind ? 'active' : ''}" data-act="spec-kind-filter" data-kind="">전체 <b>${S.specs.length}</b></button>
        ${Object.entries(SPEC_KINDS).filter(([k]) => counts[k]).map(([k, d]) => `<button class="chip ${S.specFilter.kind === k ? 'active' : ''}" data-act="spec-kind-filter" data-kind="${k}">${esc(d.label)} <b>${counts[k]}</b></button>`).join('')}
      </div>` : ''}
      <div id="spec-cards"></div>
      ${S.specs.length ? `<div class="spec-list-foot"><button class="link-btn" data-act="spec-export" title="엑셀에서 열 수 있는 표(CSV)로 내려받기">엑셀(CSV)로 내보내기</button></div>` : ''}
    </div>
    <div class="mats-detail" id="spec-detail"></div>
  </div>`;
  renderSpecCards();
  renderSpecDetail(S.route.sid);
  prefetchSpecFiles();
}

// 자격·스펙 화면에 처음 들어오면 파일 목록과 미리보기 그림을 뒤에서 미리 받아 둠 → 항목을 처음 열어도 바로 보임
let specPrefetched = false;
async function prefetchSpecFiles() {
  if (specPrefetched) return;
  specPrefetched = true;
  const warm = [];
  for (const id of Object.keys(S.specFiles)) {
    if (S.specFileList[id]) continue;
    try { S.specFileList[id] = await api('GET', `/specs/${encodeURIComponent(id)}/files`); } catch { continue; }
    for (const f of S.specFileList[id]) {
      if (/\.pdf$/i.test(f.name)) warm.push(specThumbSrc(id, f));
      else if (IMG_EXT.test(f.name)) warm.push(specFileSrc(id, f));
    }
  }
  for (const src of warm) { const im = new Image(); im.decoding = 'async'; im.src = src; }
}

// 같은 화면 안에서 항목만 바뀔 때 (app.js route): 카드 · 분류 칩 표시만 고치고 오른쪽을 다시 그림
function softSpecs() {
  for (const c of $$('.mats-list [data-act="spec-kind-filter"]')) c.classList.toggle('active', c.dataset.kind === S.specFilter.kind);
  renderSpecCards();
  renderSpecDetail(S.route.sid);
  $('#spec-detail').scrollTop = 0;
}

function specCardHtml(x) {
  const ex = specExpiry(x);
  return `<a class="mcard scard ${S.route.sid === x.id ? 'active' : ''}" href="#/specs/${esc(x.id)}" data-sid="${esc(x.id)}">
    ${kindIcon(specKindOf(x))}
    <span class="spc-body">
      <span class="spc-top"><span class="mc-title">${esc(x.name || '(이름 없음)')}</span>${ex ? `<span class="dd ${ex.cls}">${ex.label}</span>` : ''}</span>
      <span class="mc-meta">${esc(specSub(x)) || '&nbsp;'}</span>
    </span>
  </a>`;
}

function renderSpecCards() {
  const el = $('#spec-cards');
  if (!el) return;
  const list = S.specs.filter((x) => (!S.specFilter.kind || specKindOf(x) === S.specFilter.kind) && specMatches(x, S.specFilter.q));
  if (!list.length) {
    el.innerHTML = `<p class="muted small pad">${S.specs.length ? '조건에 맞는 항목이 없습니다.' : '아직 없습니다.'}</p>`;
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
  const isEx = key === 'expires';
  return `<div class="field sf">
    <div class="sf-lrow">
      <label class="f-label" for="sf-${key}">${esc(label)}${isEx ? specLeftHtml(x) : ''}</label>
      ${isEx ? `<label class="sf-toggle"><input type="checkbox" id="sf-noexp" ${x.noExpiry ? 'checked' : ''}><span>만료 없음</span></label>` : ''}
    </div>
    <div class="sf-in">
      ${isEx && x.noExpiry ? '<div class="sf-none">만료 없음</div>'
        : `<input id="sf-${key}" data-sbind="${key}" type="${type || 'text'}" value="${esc(x[key] || '')}" placeholder="${esc(ph || '')}" autocomplete="off">`}
      <button type="button" class="icon-btn sf-copy" data-act="spec-copy" data-k="${key}" title="복사" aria-label="${esc(label)} 복사">${COPY_I}</button>
    </div>
    ${hint ? `<span class="f-hint">${esc(hint)}</span>` : ''}
  </div>`;
}

// 만료일 칸 이름 옆에 작게: "· 719일 남음" (90일 안이면 주황, 30일 안·지남은 빨강)
function specLeftHtml(x) {
  const left = specDaysLeft(x);
  if (left == null) return '';
  const cls = left <= 30 ? 'bad' : left <= 90 ? 'warn' : '';
  return `<span class="sf-left ${cls}">${left < 0 ? `${-left}일 지남` : left === 0 ? '오늘 만료' : `${left}일 남음`}</span>`;
}

function renderSpecDetail(sid) {
  const el = $('#spec-detail');
  if (!el) return;
  for (const link of $$('[data-spec-view]')) {
    const current = link.dataset.specView === 'files' ? sid === SPEC_FILES_SID : !sid;
    if (current) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }
  if (sid === SPEC_FILES_SID) { renderSpecFilesView(el); return; }
  const x = S.specs.find((y) => y.id === sid);
  if (!x) {
    el.innerHTML = specOverviewHtml();
    return;
  }
  const k = specKind(x);
  const [nameF, ...rest] = k.fields;
  el.innerHTML = `
    <div class="mat-form spec-form">
      <div class="sf-title">
        ${kindIcon(specKindOf(x), 'lg')}
        <input class="mat-title" data-sbind="name" placeholder="${esc(nameF[1])} — ${esc(nameF[2] || '')}" value="${esc(x.name || '')}" aria-label="${esc(nameF[1])}" autocomplete="off">
        <button type="button" class="icon-btn sf-copy" data-act="spec-copy" data-k="name" title="복사" aria-label="${esc(nameF[1])} 복사">${COPY_I}</button>
      </div>
      <div class="spec-grid">${rest.map((f) => specFieldHtml(x, f)).join('')}</div>
      <section class="spec-files-sec">
        <div class="sfs-head"><h4>파일</h4><span class="sfs-n" id="spec-fcount"></span><span class="grow"></span><button class="link-btn" data-act="spec-files-folder">폴더 열기</button></div>
        <div id="spec-files"></div>
      </section>
      <div class="field">
        <label class="f-label" for="sf-notes">메모</label>
        <textarea id="sf-notes" data-sbind="notes" data-min="150" placeholder="${esc(k.notes)}"></textarea>
      </div>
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

// 보관함: 분류별 항목, 증빙 파일과 만료 일정으로 바로 이동
function specOverviewHtml() {
  if (!S.specs.length) return `<div class="es">
    <div class="es-art" aria-hidden="true">
      <div class="sa-card">
        <div class="sa-head">${kindIcon('cert', 'sm')}<i class="sk"></i></div>
        <div class="sa-grid">${['자격번호', '취득일', '등급', '만료일'].map((t) => `<div><span>${t}</span><i class="sk"></i></div>`).join('')}</div>
        <div class="sa-file">${CLIP_I}<span>원본.pdf</span></div>
      </div>
      ${['lang', 'award', 'edu', 'activity', 'school'].map((k, i) => `<span class="sa-float f${i + 1}">${kindIcon(k)}</span>`).join('')}
    </div>
    <h2 class="es-h">수상부터 자격증까지 한곳에 모아두세요</h2>
    <p class="es-p">번호·날짜·점수를 칸마다 나눠 적고 원본 파일도 함께 보관해요.<br>만료가 다가오는 항목은 미리 보여 드려요.</p>
    <div class="kind-picks">${Object.entries(SPEC_KINDS).map(([k, d]) => `<button class="kind-pick k-${k}" data-act="spec-new" data-kind="${k}">${kindIcon(k, 'sm')}<span class="kp-label">${esc(d.label)}</span><span class="kp-plus">${PLUS_I}</span></button>`).join('')}</div>
  </div>`;
  const list = liveItems('specs');
  const tiles = Object.entries(SPEC_KINDS).map(([k, d]) => {
    const items = specSorted(list.filter((x) => specKindOf(x) === k));
    const n = items.length;
    return `<section class="spec-tile k-${k}">
      <div class="st-head">
        ${kindIcon(k)}
        <h4>${esc(d.label)} <span>${n}</span></h4>
        <button class="st-add icon-btn" data-act="spec-new" data-kind="${k}" title="${esc(d.label)} 추가" aria-label="${esc(d.label)} 추가">${PLUS_I}</button>
      </div>
      ${n ? `<ul class="st-items">${items.slice(0, 2).map((x) => `<li><a href="#/specs/${esc(x.id)}">
        <strong>${esc(x.name || '(이름 없음)')}</strong>${specSub(x) ? `<small>${esc(specSub(x))}</small>` : ''}
      </a></li>`).join('')}</ul>` : '<p class="st-empty">등록된 항목 없음</p>'}
      ${n > 2 ? `<button class="link-btn st-more" data-act="spec-kind-filter" data-kind="${k}">${n}개 전체 보기 <span aria-hidden="true">›</span></button>` : ''}
    </section>`;
  }).join('');
  const soon = list.map((x) => ({ x, n: specDaysLeft(x) })).filter(({ n }) => n != null && n <= 90)
    .sort((a, b) => Number(a.n < 0) - Number(b.n < 0) || (a.n < 0 ? b.n - a.n : a.n - b.n));
  const files = list.reduce((total, x) => total + (S.specFiles[x.id] || 0), 0);
  const recent = [...list].sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0)).slice(0, 4);
  return `<div class="spec-overview">
    <header class="spec-cover">
      <div><h2>자격·스펙 보관함</h2><p>등록 항목 <strong>${fmt(list.length)}개</strong> <span>·</span> 증빙 파일 <strong>${fmt(files)}개</strong></p></div>
      <a class="btn" href="#/specs/${SPEC_FILES_SID}">${CLIP_I} 파일 모음 <span aria-hidden="true">›</span></a>
    </header>
    <div class="spec-overview-grid">
      <section class="spec-categories"><h3>분류별 항목</h3><div class="spec-tiles">${tiles}</div></section>
      <aside class="spec-overview-side">
        <section>
          <h3>만료 일정</h3>
          ${soon.length ? `<ul class="spec-overview-list">${soon.map(({ x, n }) => `<li><a href="#/specs/${esc(x.id)}">
            <span><strong>${esc(x.name || '(이름 없음)')}</strong><small>${esc(specDate(x.expires))} 만료</small></span>
            <span class="dd ${n < 0 ? 'past' : n <= 30 ? 'urgent' : 'soon'}">${n < 0 ? '만료됨' : n === 0 ? '오늘' : `D-${n}`}</span>
          </a></li>`).join('')}</ul>` : '<p class="spec-overview-empty">90일 이내 만료 예정 항목이 없습니다.</p>'}
        </section>
        ${recent.length ? `<section><h3>최근 수정</h3><ul class="spec-overview-list">${recent.map((x) => `<li><a href="#/specs/${esc(x.id)}">
          ${kindIcon(specKindOf(x), 'sm')}<span><strong>${esc(x.name || '(이름 없음)')}</strong><small>${esc(specKind(x).label)}${x.updatedAt ? ` · ${fmtTime(x.updatedAt)}` : ''}</small></span>
        </a></li>`).join('')}</ul></section>` : ''}
      </aside>
    </div>
  </div>`;
}

function newSpec(kind) {
  const now = Date.now();
  const x = { id: uid(), kind: SPEC_KINDS[kind] ? kind : 'cert', createdAt: now, updatedAt: now, notes: '', draft: true };
  for (const k of SPEC_KEYS) x[k] = '';
  S.specs.unshift(x); // 뭐든 쓰거나 파일을 넣기 전까지는 저장 안 함 (app.js liveItems · dropDrafts)
  if (S.specFilter.kind && S.specFilter.kind !== x.kind) S.specFilter.kind = '';
  location.hash = `#/specs/${x.id}`;
  setTimeout(() => $('[data-sbind="name"]')?.focus(), 30);
}

// ---------- 파일 (files/spec_<id>/) ----------
const specFileUrl = (id, name) => `/api/specs/${encodeURIComponent(id)}/files/${encodeURIComponent(name)}`;

// 파일 목록은 항목별로 기억해 두고 바로 그림 → 뒤에서 서버에 확인해 바뀐 게 있을 때만 다시 그림 (누를 때마다 깜빡이지 않게)
S.specFileList = {};
const DL_I = '<svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M8 2.5v8M4.9 7.4 8 10.5l3.1-3.1M2.8 11v1a1.5 1.5 0 0 0 1.5 1.5h7.4a1.5 1.5 0 0 0 1.5-1.5v-1"/></svg>';
// ?v=수정 시각 → 브라우저가 한 번 받은 미리보기를 다시 받지 않음 (server.js serveFile)
const specFileSrc = (id, f) => `${specFileUrl(id, f.name)}?v=${Math.round(f.t || 0).toString(36)}`;
// PDF 첫 페이지 그림 (서버가 한 번 만들어 둠: server.js serveThumb · thumbs.ps1)
const specThumbSrc = (id, f) => `/api/specs/${encodeURIComponent(id)}/thumb/${encodeURIComponent(f.name)}?v=${Math.round(f.t || 0).toString(36)}`;

function renderSpecFiles(id, list) {
  const el = $('#spec-files');
  if (!el || curSpec()?.id !== id) return;
  const sig = id + '|' + (list ? list.map((f) => `${f.name}:${f.size}:${Math.round(f.t)}`).join('/') : 'loading');
  if (el.dataset.sig === sig) return; // 똑같으면 손대지 않음 (PDF 미리보기를 다시 띄우지 않게)
  el.dataset.sig = sig;
  const n = $('#spec-fcount');
  if (n) n.textContent = list?.length || '';
  if (!list) { // 처음 여는 항목: 개수만큼 빈 카드 (자리가 튀지 않게)
    const c = S.specFiles[id] || 0;
    el.innerHTML = `<div class="fgrid">${'<div class="fcard fc-skel"><div class="fc-prev"></div><div class="fc-foot"><i class="sk"></i></div></div>'.repeat(c)}</div>`;
    return;
  }
  if (!list.length) {
    el.innerHTML = `<button class="drop big" data-act="spec-file-pick">
      <span class="drop-ic">${UPLOAD_I}</span>
      <b>원본 파일 올리기</b>
      <span>PDF · 이미지 · 한글 · 워드 — 끌어다 놓아도 돼요</span>
    </button>`;
    return;
  }
  el.innerHTML = `<div class="fgrid">${list.map((f) => {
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
        <button class="icon-btn" data-act="spec-file-delete" data-name="${esc(f.name)}" title="삭제" aria-label="삭제">✕</button>
      </div>
    </div>`;
  }).join('')}
    <button class="fcard fc-add" data-act="spec-file-pick"><span class="drop-ic">${UPLOAD_I}</span><b>파일 추가</b></button>
  </div>`;
  for (const im of $$('.fc-prev img', el)) if (im.complete) im.classList.add('ready');
  setTimeout(() => { for (const n of $$('.fc-prev iframe, .fc-prev img', el)) n.classList.add('ready'); }, 2000); // load를 못 받아도 결국 보이게
}

async function loadSpecFiles(id) {
  const x = S.specs.find((y) => y.id === id);
  if (x?.draft) { renderSpecFiles(id, []); return; }
  // 아는 게 있으면 바로 그림. 파일이 없다고 알고 있으면 빈 칸(올리기)부터
  renderSpecFiles(id, S.specFileList[id] || (S.specFiles[id] ? null : []));
  let list;
  try { list = await api('GET', `/specs/${encodeURIComponent(id)}/files`); } catch (e) {
    const el = $('#spec-files');
    if (el && curSpec()?.id === id && !S.specFileList[id]) { el.dataset.sig = ''; el.innerHTML = `<p class="muted small">파일 목록을 불러오지 못했습니다: ${esc(e.message)}</p>`; }
    return;
  }
  S.specFileList[id] = list;
  const before = S.specFiles[id] || 0;
  if (list.length) S.specFiles[id] = list.length; else delete S.specFiles[id];
  if (x && before !== list.length) updateSpecCard(x);
  renderSpecFiles(id, list);
}

// 미리보기가 다 뜬 뒤에 보이게 (빈 흰 칸이 번쩍이지 않게)
document.addEventListener('load', (e) => {
  if (e.target.matches?.('.fc-prev iframe, .fc-prev img, .fbv-stage iframe')) e.target.classList.add('ready');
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

// 앱 안에서 크게 보기 (PDF · 그림 · 텍스트 · 소리 · 영상)
function specViewerHtml(id, name) {
  const f = (S.specFileList[id] || []).find((y) => y.name === name);
  const url = f ? specFileSrc(id, f) : specFileUrl(id, name);
  const body = /\.pdf$/i.test(name) ? `<iframe src="${url}#view=FitH&navpanes=0" title="${esc(name)}"></iframe>`
    : IMG_EXT.test(name) ? `<div class="fm-media"><img src="${url}" alt="${esc(name)}"></div>`
    : /\.(mp3|m4a)$/i.test(name) ? `<div class="fm-media"><audio src="${url}" controls></audio></div>`
    : /\.mp4$/i.test(name) ? `<div class="fm-media"><video src="${url}" controls></video></div>`
    : `<iframe src="${url}" title="${esc(name)}"></iframe>`;
  return `<div class="fmodal">
    <div class="fm-head">
      <span class="fm-name" title="${esc(name)}">${esc(name)}</span>
      <button class="btn small fm-dl" data-act="spec-file-download" data-id="${esc(id)}" data-name="${esc(name)}">${DL_I}다운로드</button>
      <button class="icon-btn" data-act="modal-close" title="닫기" aria-label="닫기">✕</button>
    </div>
    <div class="fm-body">${body}</div>
  </div>`;
}

// ---------- 파일 모아 보기 (#/specs/_files): 모든 항목의 파일 · 왼쪽 목록 + 오른쪽 미리보기 · 골라서 한꺼번에 저장 ----------
const SPEC_FILES_SID = '_files'; // 항목 id(영숫자)와 겹치지 않음
S.fileBrowse = { sel: new Set(), cur: null, query: '', kind: '' };
const fbKey = (id, name) => `${id}/${name}`;

async function ensureAllSpecFiles() {
  await Promise.all(Object.keys(S.specFiles).filter((id) => !S.specFileList[id]).map(async (id) => {
    try { S.specFileList[id] = await api('GET', `/specs/${encodeURIComponent(id)}/files`); } catch { /* 다음에 */ }
  }));
}

// 분류 순서 → 항목(목록과 같은 순서) → 파일
function allSpecFiles() {
  const out = [];
  for (const k of Object.keys(SPEC_KINDS)) {
    for (const x of specSorted(liveItems('specs').filter((y) => specKindOf(y) === k))) {
      for (const f of S.specFileList[x.id] || []) out.push({ x, f, key: fbKey(x.id, f.name) });
    }
  }
  return out;
}

function visibleSpecFiles(all = allSpecFiles()) {
  const { query, kind } = S.fileBrowse;
  const words = query.toLowerCase().trim().split(/\s+/).filter(Boolean);
  return all.filter(({ x, f }) => {
    const hay = `${f.name} ${x.name || ''} ${specKind(x).label}`.toLowerCase();
    return (!kind || specKindOf(x) === kind) && words.every((w) => hay.includes(w));
  });
}

function fbThumbHtml(x, f) {
  if (/\.pdf$/i.test(f.name)) return `<img src="${specThumbSrc(x.id, f)}" alt="" decoding="async" data-ext="PDF">`;
  if (IMG_EXT.test(f.name)) return `<img src="${specFileSrc(x.id, f)}" alt="" decoding="async">`;
  return `<span class="fc-ext t-${esc(fileExt(f.name).toLowerCase())}">${esc(fileExt(f.name))}</span>`;
}

async function renderSpecFilesView(el) {
  const fb = S.fileBrowse;
  if (Object.keys(S.specFiles).some((id) => !S.specFileList[id])) {
    el.innerHTML = '<p class="loading" role="status">파일 목록을 불러오는 중…</p>';
    await ensureAllSpecFiles();
    if (!el.isConnected || S.route.view !== 'specs' || S.route.sid !== SPEC_FILES_SID) return;
  }
  const all = allSpecFiles();
  const available = new Set(all.map((a) => a.key));
  const failed = Object.keys(S.specFiles).some((id) => !S.specFileList[id]);
  if (!failed) {
    for (const key of fb.sel) if (!available.has(key)) fb.sel.delete(key);
  }
  const kinds = new Set(all.map(({ x }) => specKindOf(x)));
  if (!kinds.has(fb.kind)) fb.kind = '';
  el.innerHTML = `<div class="fb">
    <header class="fb-head">
      <div><h2>파일 모음</h2><p>증빙 파일 ${fmt(all.length)}개</p></div>
      <a class="btn" href="#/specs">${NAV_I.spec} 보관함</a>
    </header>
    ${failed ? '<div class="fb-error" role="status">일부 파일 목록을 불러오지 못했습니다. <button class="link-btn" data-act="fb-retry">다시 시도</button></div>' : ''}
    <div class="fb-list">
      <div class="fb-filters" ${!all.length ? 'hidden' : ''}>
        <input id="fb-query" type="search" placeholder="파일명, 자격·스펙 검색" aria-label="파일 검색" value="${esc(fb.query)}">
        <select id="fb-kind" aria-label="파일 분류">
          ${opt('', '모든 분류', fb.kind)}
          ${Object.entries(SPEC_KINDS).filter(([k]) => kinds.has(k)).map(([k, d]) => opt(k, d.label, fb.kind)).join('')}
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
  renderFbRows(all);
}

function renderFbRows(all = allSpecFiles()) {
  const rows = $('.fb-rows');
  if (!rows) return;
  const fb = S.fileBrowse, visible = visibleSpecFiles(all);
  if (!visible.some((a) => a.key === fb.cur)) fb.cur = visible[0]?.key || null;
  rows.innerHTML = visible.length ? Object.entries(SPEC_KINDS).map(([kind, d]) => {
    const group = visible.filter(({ x }) => specKindOf(x) === kind);
    if (!group.length) return '';
    return `<section class="fb-group"><h3 class="fb-group-title">${kindIcon(kind, 'sm')}${esc(d.label)} <span>${group.length}</span></h3>
      ${group.map(({ x, f, key }) => `
        <div class="fb-row ${key === fb.cur ? 'cur' : ''}" data-key="${esc(key)}">
          <input type="checkbox" class="fb-check" data-key="${esc(key)}" aria-label="${esc(x.name || '미지정 항목')} · ${esc(f.name)} 선택">
          <button type="button" class="fb-pick" data-act="fb-pick" data-key="${esc(key)}" aria-pressed="${key === fb.cur}">
            <span class="fb-thumb">${fbThumbHtml(x, f)}</span>
            <span class="fb-t">
              <span class="fb-name" title="${esc(f.name)}">${esc(f.name)}</span>
              <span class="fb-meta"><span>${esc(x.name || '(이름 없음)')}</span><span>${esc(fileExt(f.name))} · ${fmtSize(f.size)}</span></span>
            </span>
          </button>
        </div>`).join('')}
    </section>`;
  }).join('') : `<p class="fb-empty">${all.length ? '검색 조건에 맞는 파일이 없습니다.' : '항목에 첨부한 증빙 파일이 여기에 표시됩니다.'}</p>`;
  updateFbBar();
  renderFbView();
}

function updateFbBar() {
  const all = allSpecFiles(), visible = visibleSpecFiles(all);
  const sel = S.fileBrowse.sel, n = all.filter((a) => sel.has(a.key)).length;
  const checked = visible.filter((a) => sel.has(a.key)).length;
  const box = $('#fb-all');
  if (box) {
    box.checked = checked > 0 && checked === visible.length;
    box.indeterminate = checked > 0 && checked < visible.length;
    box.disabled = !visible.length;
  }
  const scope = $('#fb-scope');
  if (scope) scope.textContent = S.fileBrowse.query.trim() || S.fileBrowse.kind ? '검색 결과 선택' : '전체 선택';
  const c = $('#fb-count');
  if (c) c.textContent = n ? `${n}개 선택` : '';
  const b = $('.fb-save');
  if (b) b.disabled = !n;
  const t = $('#fb-save-t');
  if (t) t.textContent = n ? `${n}개 저장` : '선택 저장';
  for (const r of $$('.fb-row')) {
    const on = S.fileBrowse.sel.has(r.dataset.key);
    r.classList.toggle('sel', on);
    const cb = $('.fb-check', r);
    if (cb) cb.checked = on;
  }
}

// 오른쪽: 크게 보기. PDF는 미리보기 그림을 먼저 깔고 그 위에 PDF가 다 뜨면 바꿔 보여 줌
function renderFbView() {
  const v = $('#fb-view');
  const a = allSpecFiles().find((y) => y.key === S.fileBrowse.cur);
  if (!v) return;
  if (!a) { v.hidden = true; v.replaceChildren(); return; }
  v.hidden = false;
  const { x, f } = a, src = specFileSrc(x.id, f);
  const body = /\.pdf$/i.test(f.name) ? `<div class="fbv-stage"><img class="fbv-under" src="${specThumbSrc(x.id, f)}" alt=""><iframe src="${src}#view=Fit&toolbar=0&navpanes=0" title="${esc(f.name)}"></iframe></div>`
    : IMG_EXT.test(f.name) ? `<div class="fbv-media"><img src="${src}" alt="${esc(f.name)}"></div>`
    : VIEW_EXT.test(f.name) ? `<div class="fbv-stage"><iframe class="ready" src="${src}" title="${esc(f.name)}"></iframe></div>`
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

function fbPick(key) {
  if (!key || key === S.fileBrowse.cur) return;
  S.fileBrowse.cur = key;
  for (const r of $$('.fb-row')) {
    const active = r.dataset.key === key;
    r.classList.toggle('cur', active);
    $('.fb-pick', r).setAttribute('aria-pressed', String(active));
  }
  $(`.fb-row[data-key="${CSS.escape(key)}"]`)?.scrollIntoView({ block: 'nearest' });
  renderFbView();
}

// 골라 둔 파일을 폴더 하나에 한꺼번에 저장 (폴더 고르는 창). 같은 이름이 이미 있으면 '이름 (2)'
async function fbSave() {
  const picks = allSpecFiles().filter((a) => S.fileBrowse.sel.has(a.key));
  if (!picks.length) return;
  if (picks.length === 1) return saveSpecFile(picks[0].x.id, picks[0].f.name);
  if (window.showDirectoryPicker) {
    let dir = null;
    try { dir = await window.showDirectoryPicker({ mode: 'readwrite' }); } catch (e) { if (e.name === 'AbortError') return; }
    if (dir) {
      const exists = async (n) => { try { await dir.getFileHandle(n); return true; } catch { return false; } };
      const written = new Map(); // 이번에 쓴 이름 → 크기 (두 항목에 같은 파일을 붙여 둔 경우 한 번만)
      let ok = 0, same = 0;
      for (const { x, f } of picks) {
        if (written.get(f.name) === f.size) { same++; continue; }
        const ext = (f.name.match(/\.[^.]+$/) || [''])[0], base = f.name.slice(0, f.name.length - ext.length);
        let name = f.name;
        for (let i = 2; written.has(name) || (await exists(name)); i++) name = `${base} (${i})${ext}`;
        try {
          const r = await fetch(specFileUrl(x.id, f.name));
          if (!r.ok) throw new Error(`HTTP ${r.status}`);
          const w = await (await dir.getFileHandle(name, { create: true })).createWritable();
          await r.body.pipeTo(w);
          written.set(f.name, f.size);
          written.set(name, f.size);
          ok++;
        } catch (e) { toast(`${f.name}: 저장하지 못했습니다 — ${e.message}`, 'error'); }
      }
      if (ok) toast(`'${dir.name}' 폴더에 ${ok}개를 저장했습니다${same ? ` (같은 파일 ${same}개는 한 번만)` : ''}`);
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
  'fb-pick': (el) => fbPick(el.dataset.key),
  'fb-retry': () => renderSpecFilesView($('#spec-detail')),
  'fb-save': () => fbSave(),
  'fb-zoom': () => {
    const a = allSpecFiles().find((y) => y.key === S.fileBrowse.cur);
    if (a) openModal(specViewerHtml(a.x.id, a.f.name), { wide: true });
  },
  'fb-download': () => {
    const a = allSpecFiles().find((y) => y.key === S.fileBrowse.cur);
    if (a) saveSpecFile(a.x.id, a.f.name);
  },
  'fb-open': () => {
    const a = allSpecFiles().find((y) => y.key === S.fileBrowse.cur);
    if (a) api('POST', `/specs/${encodeURIComponent(a.x.id)}/files/${encodeURIComponent(a.f.name)}/open`, {}).catch((err) => toast('열지 못했습니다: ' + err.message, 'error'));
  },
});

document.addEventListener('change', (e) => {
  const el = e.target;
  if (el.classList?.contains('fb-check')) {
    if (el.checked) S.fileBrowse.sel.add(el.dataset.key); else S.fileBrowse.sel.delete(el.dataset.key);
    updateFbBar();
  } else if (el.id === 'fb-all') {
    for (const { key } of visibleSpecFiles()) {
      if (el.checked) S.fileBrowse.sel.add(key); else S.fileBrowse.sel.delete(key);
    }
    updateFbBar();
  } else if (el.id === 'fb-kind') {
    S.fileBrowse.kind = el.value;
    renderFbRows();
  }
});

// ↑↓로 목록 옮겨 다니기, 스페이스로 고르기
document.addEventListener('keydown', (e) => {
  if (S.route.view !== 'specs' || S.route.sid !== SPEC_FILES_SID || $('#modal-root').children.length) return;
  if (e.target.closest?.('input:not(.fb-check), textarea, select')) return;
  const keys = visibleSpecFiles().map((a) => a.key);
  const i = keys.indexOf(S.fileBrowse.cur);
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    const next = keys[Math.max(0, Math.min(keys.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1)))];
    if (next) {
      fbPick(next);
      $(`.fb-pick[data-key="${CSS.escape(next)}"]`)?.focus();
    }
  } else if (e.key === ' ' && i >= 0 && !e.target.closest?.('button:not(.fb-pick), input, a, summary')) {
    e.preventDefault();
    const sel = S.fileBrowse.sel;
    if (sel.has(keys[i])) sel.delete(keys[i]); else sel.add(keys[i]);
    updateFbBar();
  }
});

const specHasContent = (x) => SPEC_KEYS.some((k) => String(x[k] || '').trim()) || String(x.notes || '').trim() !== '';
// 새 항목(draft)을 진짜 항목으로: 이때부터 저장됨
function promoteSpec(x) {
  delete x.draft;
  markListDirty('specs');
  renderNav();
}

async function specUpload(fileList) {
  const x = curSpec();
  const files = [...(fileList || [])].filter((f) => f.size > 0 || f.type);
  if (!x || !files.length) return;
  // 새로 만든 항목이면 서버에 먼저 저장돼 있어야 파일을 받음 (파일을 넣는 것도 쓴 것으로 봄)
  if (x.draft) promoteSpec(x);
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
  const cols = [['분류', (x) => specKind(x).label], ['이름', (x) => x.name], ['등급·전공·역할', (x) => x.grade], ['복수전공', (x) => x.major2], ['부전공', (x) => x.minor],['점수·학점', (x) => x.score],
    ['기관', (x) => x.issuer], ['번호', (x) => x.number], ['날짜(취득·응시·시작)', (x) => specDate(x.date)], ['종료', (x) => specDate(x.end)],
    ['만료', (x) => (x.noExpiry ? '없음' : specDate(x.expires))], ['시간', (x) => x.hours], ['파일 수', (x) => S.specFiles[x.id] || 0], ['메모', (x) => x.notes]];
  const cell = (v) => {
    const s = String(v ?? '');
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const order = Object.keys(SPEC_KINDS);
  const list = liveItems('specs').sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind) || (b.date || '').localeCompare(a.date || ''));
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
  // 분류를 고르면 그 분류의 맨 위 항목을 바로 엶 (지금 연 항목이 그 분류면 그대로)
  'spec-kind-filter': (el) => {
    const kind = el.dataset.kind;
    S.specFilter.kind = kind;
    const cur = curSpec();
    if (kind && (!cur || specKindOf(cur) !== kind)) {
      const first = specSorted(S.specs.filter((x) => specKindOf(x) === kind && specMatches(x, S.specFilter.q)))[0];
      if (first) { location.hash = `#/specs/${first.id}`; return; }
    }
    renderSpecs();
  },
  'spec-copy': (el) => {
    const x = curSpec();
    if (!x) return;
    const k = el.dataset.k;
    const v = k === 'expires' && x.noExpiry ? '없음' : ['date', 'end', 'expires'].includes(k) ? specDate(x[k]) : x[k];
    if (!v) { toast('비어 있어요'); return; }
    copyText(v);
  },
  'spec-delete': () => {
    const x = curSpec();
    if (!x) return;
    if (x.draft) { S.specs = S.specs.filter((y) => y !== x); location.hash = '#/specs'; return; }
    const nf = S.specFiles[x.id] || 0;
    if (!confirm(`'${x.name || '이름 없는 항목'}'을(를) 삭제할까요?${nf ? `\n넣어 둔 파일 ${nf}개는 함께 휴지통에 보관됩니다.` : ''}\n(휴지통에서 복구할 수 있습니다)`)) return;
    S.specs = S.specs.filter((y) => y.id !== x.id);
    markListDirty('specs');
    location.hash = '#/specs';
    renderNav();
  },
  'spec-export': () => exportSpecsCsv(),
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
    if (!x) return;
    if (x.draft) promoteSpec(x);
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
  if (el.id === 'fb-query') { S.fileBrowse.query = el.value; renderFbRows(); return; }
  const key = el.dataset?.sbind;
  if (!key || key === 'kind') return;
  const x = curSpec();
  if (!x) return;
  x[key] = el.value;
  // 어학: 응시일을 넣으면(만료일이 비어 있을 때) 2년 유효 시험은 만료일을 채움
  if (key === 'date' && x.kind === 'lang' && !x.expires && !x.noExpiry && LANG_2Y.test(x.name || '') && /^\d{4}-\d{2}-\d{2}$/.test(el.value)) {
    const d = new Date(el.value + 'T00:00:00');
    d.setFullYear(d.getFullYear() + 2);
    d.setDate(d.getDate() - 1);
    x.expires = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
    const ex = $('[data-sbind="expires"]');
    if (ex) ex.value = x.expires;
  }
  x.updatedAt = Date.now();
  if (el.tagName === 'TEXTAREA') autoGrow(el);
  if (key === 'expires' || key === 'date') { // 만료일 칸 옆 "n일 남음"
    const lab = $('label[for="sf-expires"]');
    if (lab) { lab.querySelector('.sf-left')?.remove(); lab.insertAdjacentHTML('beforeend', specLeftHtml(x)); }
  }
  updateSpecCard(x);
  if (x.draft) {
    if (!specHasContent(x)) return; // 아직 빈 새 항목: 저장 안 함
    promoteSpec(x);
    return;
  }
  markListDirty('specs');
});

document.addEventListener('change', (e) => {
  const el = e.target;
  if (el.id === 'sf-noexp') {
    const x = curSpec();
    if (!x) return;
    if (el.checked) x.noExpiry = true; else delete x.noExpiry;
    x.updatedAt = Date.now();
    if (!x.draft) markListDirty('specs');
    // 그 칸만 다시 그림 (화면 전체를 다시 그리면 파일 미리보기가 깜빡임)
    const f = specKind(x).fields.find((y) => y[0] === 'expires');
    const box = el.closest('.field.sf');
    if (f && box) box.outerHTML = specFieldHtml(x, f);
    updateSpecCard(x);
    return;
  }
  if (el.dataset?.sbind !== 'kind') return;
  const x = curSpec();
  if (!x || !SPEC_KINDS[el.value]) return;
  x.kind = el.value;
  x.updatedAt = Date.now();
  if (!x.draft) markListDirty('specs');
  renderSpecs(); // 칸 구성이 바뀜 (다른 칸에 넣어 둔 값은 지우지 않음)
});
