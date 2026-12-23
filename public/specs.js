// 자격·스펙: 자격증 · 어학 · 수상 · 교육 · 경력·활동 · 학력을 정해진 칸으로 정리하고, 원본(사본) 파일을 같이 보관
// - 소재 창고(경험을 글로 풀어 두는 곳)와 별개: 여기는 지원서 양식의 "자격·어학·수상" 칸에 그대로 옮겨 적을 사실 기록
// - 칸마다 복사 · 한 줄 복사 · 엑셀(CSV) 내보내기 · 만료일 알림
// - 데이터: specs.json [{ id, kind, name, language, grade, score, issuer, number, date, end, expires, hours, notes, notesRich, createdAt, updatedAt }]
//   종류가 달라도 같은 칸 이름을 써서 한 표로 모을 수 있게 함 (CSV 열이 같음)
// - 파일: files/spec_<id>/ (지원서 파일과 같은 방식. 지우면 휴지통)
// 만료 기준은 spec-expiry.js, 첨부와 파일 모음은 spec-files.js와 spec-file-browser.js에서 처리한다.
'use strict';

// 칸: [이름, 라벨, 예시, 입력 종류(text|date|month), 도움말]
const SPEC_KINDS = {
  cert: {
    label: '자격증', notes: '시험 과목, 취득 과정, 갱신 방법 등',
    fields: [
      ['name', '자격증명', '예) 정보처리기사'],
      ['grade', '등급', ''],
      ['issuer', '발급 기관', '예) 한국산업인력공단'],
      ['number', '자격 번호', ''],
      ['date', '취득일', '', 'date'],
      ['expires', '유효 기간 만료일', '', 'date'],
    ],
  },
  lang: {
    label: '어학', notes: '세부 점수(LC/RC 등), 응시 지역 등',
    fields: [
      ['name', '시험명', '예) TOEIC, OPIc, JLPT'],
      ['language', '언어', '예) 영어'],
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
const SPEC_KEYS = ['name', 'language', 'grade', 'major2', 'minor', 'score', 'issuer', 'number', 'date', 'end', 'expires', 'hours'];
// 응시일 + 2년이 성적 유효 기간인 어학 시험
const LANG_2Y = /toeic|토익|toefl|토플|teps|텝스|opic|오픽|ielts|아이엘츠|g-?telp|지텔프|flex|플렉스|toeic\s*speaking|토스/i;

const specKind = (x) => SPEC_KINDS[x?.kind] || SPEC_KINDS.cert;
function specKindLabel(kind) { return SPEC_KINDS[kind]?.label || ''; }
const curSpec = () => (S.route.view === 'specs' ? S.specs.find((x) => x.id === S.route.sid) || LibraryDrafts.get(S.route.sid) || null : null);
S.specFilter = { q: '', collapsed: new Set() };

// 분류 그림은 보관함, 목록, 추가 메뉴, 상세 화면, 파일 모음에서 공유한다.
// 크기마다 따로 그린 그림이 있어, 보여 줄 크기와 화면 배율에 꼭 맞는 것을 쓴다.
const KIND_PX = { sm: 20, md: 24, lg: 32, xl: 40 };
function kindIcon(kind, size = 'md') {
  const key = Object.hasOwn(SPEC_KINDS, kind) ? kind : 'cert';
  const file = x => `/kind-${key}-${KIND_PX[size] * x}.png`;
  return `<img class="kind-ic ${size}" src="${file(1)}" srcset="${[1.5, 2, 3].map(x => `${file(x)} ${x}x`).join(', ')}" alt="" draggable="false">`;
}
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

// 같은 날짜 표시를 보관함·홈에서 공유하고 항목 목록에서는 임박한 경우만 강조한다.
function expiryBadge(n, { alertOnly = false } = {}) {
  const cls = SpecExpiry.urgency(n);
  if (n == null || (alertOnly && !cls)) return '';
  let label = '만료됨';
  if (n === 0) label = alertOnly ? '오늘 만료' : '오늘';
  if (n > 0) label = alertOnly ? `만료 D-${n}` : `D-${n}`;
  return `<span class="dd ${cls}">${label}</span>`;
}

function specSub(x) {
  return [x.language, x.grade, x.score, x.issuer, specPeriod(x)].filter(Boolean).join(' · ');
}

// 지원서 양식에 붙여 넣기 좋은 한 줄. noNumber: 번호는 빼고 (ChatGPT에 보낼 때)
function specLine(x, { noNumber = false, withKind = false } = {}) {
  const k = specKind(x);
  const lab = (key) => k.fields.find((f) => f[0] === key)?.[1] || '';
  const main = [x.language, x.name || '(이름 없음)', x.grade, x.major2 && `복수전공 ${x.major2}`, x.minor && `부전공 ${x.minor}`, x.score].filter(Boolean).join(' ');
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
        <a href="#/specs" data-spec-view="overview">보관함</a>
        <a href="#/specs/${SPEC_FILES_SID}" data-spec-view="files">파일 모음</a>
      </nav>
      <input id="spec-search" type="search" aria-label="자격·스펙 검색" placeholder="이름, 기관, 번호, 점수 검색" value="${esc(S.specFilter.q)}">
      <div id="spec-drafts"></div>
      <div id="spec-cards"></div>
      <div class="spec-list-foot" hidden><button class="link-btn" data-act="spec-export" title="엑셀에서 열 수 있는 표(CSV)로 내려받기">엑셀(CSV)로 내보내기</button></div>
    </div>
    <div class="mats-detail" id="spec-detail"></div>
  </div>`;
  softSpecs();
  SpecFiles.prefetch();
}

// 항목 이동 시 검색창과 목록 스크롤은 유지한다.
function softSpecs() {
  const x = curSpec();
  if (x) S.specFilter.collapsed.delete(specKindOf(x));
  $('.spec-list-foot').hidden = !S.specs.length;
  $('#spec-drafts').innerHTML = LibraryDrafts.menu('specs');
  renderSpecCards();
  renderSpecDetail(S.route.sid);
  $('#spec-detail').scrollTop = 0;
}

function specCardHtml(x) {
  const badge = expiryBadge(SpecExpiry.daysLeft(x), { alertOnly: true });
  return `<a class="mcard scard ${S.route.sid === x.id ? 'active' : ''}" href="#/specs/${esc(x.id)}" data-sid="${esc(x.id)}">
    ${kindIcon(specKindOf(x), 'sm')}
    <span class="spc-body">
      <span class="spc-top"><span class="mc-title">${esc(x.name || '(이름 없음)')}</span>${badge}</span>
      ${specSub(x) ? `<span class="mc-meta">${esc(specSub(x))}</span>` : ''}
    </span>
  </a>`;
}

function renderSpecCards() {
  const el = $('#spec-cards');
  if (!el) return;
  const { q, collapsed } = S.specFilter;
  const list = S.specs.filter(x => specMatches(x, q));
  if (!list.length) {
    el.innerHTML = `<p class="muted small pad">${S.specs.length ? '조건에 맞는 항목이 없습니다.' : '아직 없습니다.'}</p>`;
    return;
  }
  // 검색 중에는 접어 둔 분류도 결과를 보여 주고, 검색을 지우면 이전 상태로 돌아간다.
  el.innerHTML = Object.entries(SPEC_KINDS).map(([k, d]) => {
    const group = specSorted(list.filter(x => specKindOf(x) === k));
    if (!group.length) return '';
    return `<details class="spec-group" data-kind="${k}" ${q || !collapsed.has(k) ? 'open' : ''}>
      <summary>${esc(d.label)} <span>${fmt(group.length)}</span>${toolIcon('down')}</summary>
      ${group.map(specCardHtml).join('')}
    </details>`;
  }).join('');
  for (const group of $$('.spec-group', el)) {
    group.ontoggle = () => {
      if (q || !group.isConnected) return;
      if (group.open) collapsed.delete(group.dataset.kind);
      else collapsed.add(group.dataset.kind);
    };
  }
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
      <button type="button" class="icon-btn sf-copy" tabindex="-1" data-act="spec-copy" data-k="${key}" title="복사" aria-label="${esc(label)} 복사" ${x[key] || (isEx && x.noExpiry) ? '' : 'hidden'}>${COPY_I}</button>
    </div>
    ${hint ? `<span class="f-hint">${esc(hint)}</span>` : ''}
  </div>`;
}

function specLeftHtml(x) {
  const left = SpecExpiry.daysLeft(x);
  if (left == null) return '';
  const level = SpecExpiry.urgency(left);
  const cls = { past: 'bad', urgent: 'bad', soon: 'warn' }[level] || '';
  return `<span class="sf-left ${cls}">${left < 0 ? `${-left}일 지남` : left === 0 ? '오늘 만료' : `${left}일 남음`}</span>`;
}

function renderSpecDetail(sid) {
  const el = $('#spec-detail');
  if (!el) return;
  el.inert = false; // 파일 모음을 기다리다 다른 항목으로 옮긴 경우
  for (const link of $$('[data-spec-view]')) {
    const current = link.dataset.specView === 'files' ? sid === SPEC_FILES_SID : sid !== SPEC_FILES_SID;
    if (current) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }
  if (sid === SPEC_FILES_SID) { renderSpecFilesView(el); return; }
  const x = curSpec();
  if (!x) {
    el.innerHTML = specOverviewHtml();
    return;
  }
  const k = specKind(x);
  const [[titleKey, titleLabel, example], ...rest] = k.fields;
  const placeholder = [titleLabel, example].filter(Boolean).join(' — ');
  el.innerHTML = `
    ${x.draft ? LibraryDrafts.controls(x) : ''}
    <div class="mat-form spec-form ${x.draft ? 'new-record' : ''}">
      <div class="sf-title">
        ${kindIcon(specKindOf(x), 'lg')}
        <input class="mat-title" data-sbind="${titleKey}" placeholder="${esc(placeholder)}" value="${esc(x[titleKey] || '')}" aria-label="${esc(titleLabel)}" autocomplete="off">
        <button type="button" class="icon-btn sf-copy" tabindex="-1" data-act="spec-copy" data-k="${titleKey}" title="복사" aria-label="${esc(titleLabel)} 복사" ${x[titleKey] ? '' : 'hidden'}>${COPY_I}</button>
      </div>
      <div class="spec-grid">${rest.map((f) => specFieldHtml(x, f)).join('')}</div>
      <section class="spec-files-sec">
        <div class="sfs-head">
          <h4>파일</h4><span class="sfs-n" id="spec-fcount"></span>
          ${x.draft ? '' : AttachmentControls.folder('spec-files-folder')}
          <span class="grow"></span>
          <button type="button" class="extract-start" data-act="spec-extract" hidden>${GPT_MARK} 증빙으로 채우기</button>
        </div>
        <div id="spec-files"></div>
      </section>
      <div class="field">
        <span class="f-label">메모</span>
        <div class="library-note" id="sf-notes" data-sbind="notes" data-placeholder="${esc(k.notes)}"></div>
      </div>
      ${x.draft ? '' : `<div class="mat-foot">
        <span class="muted small">최근 수정 ${fmtTime(x.updatedAt)}</span>
        ${shredButton('spec-delete', '항목 삭제', { data: { sid }, hint: '증빙 파일도 함께 휴지통으로 이동합니다' })}
      </div>`}
    </div>`;
  mountListNote($('#sf-notes', el), x, 'notes', commitSpecEdit);
  SpecFiles.load(x.id);
}

// 보관함: 분류별 항목, 증빙 파일과 만료 일정으로 바로 이동
function specOverviewHtml() {
  const list = liveItems('specs');
  if (!list.length) return `<div class="es">
    <div class="es-art" aria-hidden="true">
      <div class="sa-card">
        <div class="sa-head">${kindIcon('cert', 'sm')}<i class="sk"></i></div>
        <div class="sa-grid">${['자격번호', '취득일', '등급', '만료일'].map((t) => `<div><span>${t}</span><i class="sk"></i></div>`).join('')}</div>
        <div class="sa-file">${CLIP_I}<span>원본.pdf</span></div>
      </div>
      ${['lang', 'award', 'edu', 'activity', 'school'].map((k, i) => `<span class="sa-float f${i + 1}">${kindIcon(k, 'xl')}</span>`).join('')}
    </div>
    <h2 class="es-h">수상부터 자격증까지 한곳에 모아두세요</h2>
    <p class="es-p">번호·날짜·점수를 칸마다 나눠 적고 원본 파일도 함께 보관해요.<br>만료가 다가오는 항목은 미리 보여 드려요.</p>
    <div class="kind-picks">${Object.entries(SPEC_KINDS).map(([k, d]) => `<button class="kind-pick k-${k}" data-act="spec-new" data-kind="${k}">${kindIcon(k, 'sm')}<span class="kp-label">${esc(d.label)}</span><span class="kp-plus">${PLUS_I}</span></button>`).join('')}</div>
  </div>`;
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
  const schedule = SpecExpiry.schedule(list);
  return `<div class="spec-overview">
    <header class="spec-cover"><h2>자격·스펙 보관함</h2></header>
    <div class="spec-overview-grid">
      <section class="spec-categories"><h3>분류별 항목</h3><div class="spec-tiles">${tiles}</div></section>
      <aside>
        <h3>만료 일정 <span class="schedule-range">1년 이내</span></h3>
        <div class="spec-schedule">
          ${schedule.length ? `<ul class="spec-overview-list">${schedule.map(({ x, n }) => `<li><a href="#/specs/${esc(x.id)}">
            <span><strong>${esc(x.name || '(이름 없음)')}</strong><small>${esc(specDate(x.expires))} 만료</small></span>
            ${expiryBadge(n)}
          </a></li>`).join('')}</ul>` : '<p class="spec-overview-empty">만료 예정인 항목이 없습니다.</p>'}
        </div>
      </aside>
    </div>
  </div>`;
}

function newSpec(kind) {
  const now = Date.now();
  const x = { id: uid(), kind: SPEC_KINDS[kind] ? kind : 'cert', createdAt: now, updatedAt: now, notes: '', draft: true };
  for (const k of SPEC_KEYS) x[k] = '';
  LibraryDrafts.start('specs', x);
  S.specFilter.collapsed.delete(x.kind);
  S.specFilter.q = '';
  if ($('#spec-search')) $('#spec-search').value = '';
  location.hash = `#/specs/${x.id}`;
  setTimeout(() => $('.spec-form .mat-title')?.focus(), 30);
}


// 파일 모음 화면은 spec-file-browser.js에서 렌더링한다.
const SPEC_FILES_SID = '_files'; // 항목 id(영숫자)와 겹치지 않음

const specHasContent = (x) => SPEC_KEYS.some((k) => String(x[k] || '').trim()) || String(x.notes || '').trim() !== '';

// 직접 입력하거나 증빙에서 확인한 만료일은 자동 계산으로 덮어쓰지 않는다.
function updateLanguageExpiry(x, keys, fromFile = false) {
  if (keys.includes('expires')) { delete x.autoExpiry; return; }
  if (x.kind !== 'lang' || x.noExpiry || (x.expires && !x.autoExpiry)) return;
  if (!keys.some(key => ['date', 'name', 'noExpiry'].includes(key))) return;
  if (fromFile && !x.autoExpiry) return;
  if (LANG_2Y.test(x.name || '') && /^\d{4}-\d{2}-\d{2}$/.test(x.date || '')) {
    const d = new Date(x.date + 'T00:00:00');
    d.setFullYear(d.getFullYear() + 2);
    d.setDate(d.getDate() - 1);
    x.expires = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
    x.autoExpiry = true;
  } else if (x.autoExpiry) {
    x.expires = '';
    delete x.autoExpiry;
  }
}

function commitSpecEdit(x) {
  x.updatedAt = Date.now();
  // 복사할 값이 있는 칸에만 복사 버튼을 낸다.
  for (const b of $$('#spec-detail .sf-copy')) b.hidden = !(x[b.dataset.k] || (b.dataset.k === 'expires' && x.noExpiry));
  if (x.draft) return LibraryDrafts.update(x, specHasContent(x) || !!x.noExpiry);
  updateSpecCard(x);
  markListDirty('specs');
}


// ---------- 엑셀(CSV) ----------
function exportSpecsCsv() {
  const cols = [['분류', (x) => specKind(x).label], ['언어', (x) => x.language], ['이름', (x) => x.name], ['등급·전공·역할', (x) => x.grade], ['복수전공', (x) => x.major2], ['부전공', (x) => x.minor],['점수·학점', (x) => x.score],
    ['기관', (x) => x.issuer], ['번호', (x) => x.number], ['날짜(취득·응시·시작)', (x) => specDate(x.date)], ['종료', (x) => specDate(x.end)],
    ['만료', (x) => (x.noExpiry ? '없음' : specDate(x.expires))], ['시간', (x) => x.hours], ['파일 수', (x) => S.specFiles[x.id] || 0], ['메모', (x) => x.notes]];
  const cell = (v) => {
    let s = String(v ?? '');
    // =, +, -, @ 등으로 시작하면 엑셀이 수식으로 실행할 수 있다(증빙 판독 값이 그대로 들어감). 앞에 '를 붙여 글자로 둔다.
    if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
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
  const list = SpecExpiry.reminders(liveItems('specs'));
  if (!list.length) return '';
  return `<h3 class="sec-title spec-home-t">곧 만료되는 자격·스펙</h3>
    <ul class="recent-list">${list.map(({ x, n }) => `<li><a href="#/specs/${esc(x.id)}">
      <span class="pl-main">${esc(x.name || '(이름 없음)')}${x.score || x.grade ? ` <span class="muted">${esc(x.score || x.grade)}</span>` : ''}</span>
      <span class="pl-sub"><span class="rl-name">${esc(specKind(x).label)} · ${specDate(x.expires)}</span>${expiryBadge(n)}</span>
    </a></li>`).join('')}</ul>`;
}

// ---------- 이벤트 ----------
Object.assign(ACTIONS, {
  'spec-new': (el) => { el.closest('details')?.removeAttribute('open'); newSpec(el.dataset.kind); },
  'spec-kind-filter': (el) => {
    const kind = el.dataset.kind;
    S.specFilter.q = '';
    const search = $('#spec-search');
    if (search) search.value = '';
    S.specFilter.collapsed.delete(kind);
    const first = specSorted(liveItems('specs').filter(x => specKindOf(x) === kind))[0];
    if (first) {
      location.hash = `#/specs/${first.id}`;
      requestAnimationFrame(() => $(`.spec-group[data-kind="${kind}"]`)?.scrollIntoView({ block: 'nearest' }));
    } else {
      renderSpecCards();
    }
  },
  'spec-copy': (el) => {
    const x = curSpec();
    if (!x) return;
    const k = el.dataset.k;
    const v = k === 'expires' && x.noExpiry ? '없음' : ['date', 'end', 'expires'].includes(k) ? specDate(x[k]) : x[k];
    if (!v) { toast('비어 있어요'); return; }
    copyText(v);
  },
  'spec-delete': async (el) => {
    const x = curSpec();
    if (!x || x.draft || el.dataset.sid !== x.id) return;
    // 휴지통에는 서버에 마지막으로 저장된 값이 들어간다.
    await saveList('specs');
    if (!el.isConnected || curSpec() !== x) return;
    if (S.specDirty || S.conflict) throw new Error('저장 상태를 확인해 주세요.');
    const index = S.specs.indexOf(x);
    S.specs.splice(index, 1);
    markListDirty('specs');
    await saveList('specs');
    if (S.specDirty || S.conflict) {
      S.specs.splice(index, 0, x);
      throw new Error('저장 상태를 확인해 주세요.');
    }
    if (!el.isConnected || S.route.sid !== x.id) return renderNav();
    await AppMotion.liftSheet(async () => {
      history.replaceState(null, '', '#/specs');
      await route();
    });
    toast('항목과 증빙 파일을 휴지통으로 옮겼습니다');
  },
  'spec-export': () => exportSpecsCsv(),
});

document.addEventListener('input', (e) => {
  const el = e.target;
  if (el.id === 'spec-search') { S.specFilter.q = el.value; renderSpecCards(); return; }
  const key = el.dataset?.sbind;
  if (!key || key === 'kind' || key === 'notes') return;
  const x = curSpec();
  if (!x) return;
  x[key] = el.value;
  updateLanguageExpiry(x, [key]);
  if (['expires', 'date', 'name'].includes(key)) {
    const ex = $('[data-sbind="expires"]');
    if (ex && key !== 'expires') ex.value = x.expires || '';
    const lab = $('label[for="sf-expires"]');
    if (lab) { lab.querySelector('.sf-left')?.remove(); lab.insertAdjacentHTML('beforeend', specLeftHtml(x)); }
  }
  commitSpecEdit(x);
});

document.addEventListener('change', (e) => {
  const el = e.target;
  if (el.id === 'sf-noexp') {
    const x = curSpec();
    if (!x) return;
    if (el.checked) x.noExpiry = true; else delete x.noExpiry;
    updateLanguageExpiry(x, ['noExpiry']);
    commitSpecEdit(x);
    // 그 칸만 다시 그림 (화면 전체를 다시 그리면 파일 미리보기가 깜빡임)
    const f = specKind(x).fields.find((y) => y[0] === 'expires');
    const box = el.closest('.field.sf');
    if (f && box) box.outerHTML = specFieldHtml(x, f);
    return;
  }
  if (el.dataset?.sbind !== 'kind') return;
  const x = curSpec();
  if (!x || !SPEC_KINDS[el.value]) return;
  x.kind = el.value;
  commitSpecEdit(x);
  renderSpecs(); // 칸 구성이 바뀜 (다른 칸에 넣어 둔 값은 지우지 않음)
});
