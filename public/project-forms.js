'use strict';

// 새 지원서와 지원서·문항 설정이 공유하는 입력, 분량 계산, 마감 설정.
(() => {
  // 입력한 내용과 커서 위치를 유지한다. Esc·닫기·취소는 공통 모달이 처리한다.
  function openProjectForm(html, submit, preview) {
    openModal(html, { wide: true, backdropClose: false });
    const form = $('#modal-root form[data-form]');
    const backdrop = form.closest('.modal-back');
    backdrop.addEventListener('mousedown', event => {
      if (event.target === backdrop) event.preventDefault();
    });
    form.addEventListener('submit', event => {
      event.preventDefault();
      submit(form);
    });
    form.addEventListener('change', ({ target }) => {
      if (target.name === 'unit') syncLimitForm(form);
      if (target.name === 'dl-hour') fv(form, 'dl-min').disabled = !target.value;
      preview?.(form);
    });
    syncLimitForm(form);
    if (preview) {
      form.addEventListener('input', () => preview(form));
      preview(form);
    }
  }

  function projectFields(project) {
    const field = (key, placeholder) => project
      ? `value="${esc(project[key])}"` : `placeholder="${esc(placeholder)}"`;
    return `<div class="mat-row">
      <label class="field"><span class="f-label">기관 · 회사명${project ? '' : ' *'}</span><input name="name" required ${field('name', '예) KOICA 해외봉사단')}></label>
      <label class="field"><span class="f-label">지원 직종 · 분야</span><input name="role" ${field('role', '예) 교육 (초등교육)')}></label>
    </div>
    <div class="mat-row">
      <div class="field"><span class="f-label">마감</span>${deadlineFields(project?.deadline)}</div>
      <label class="field"><span class="f-label">지원 페이지 링크</span><input name="url" type="url" ${field('url', 'https://')}></label>
    </div>`;
  }

  function readProjectFields(form) {
    return {
      name: fv(form, 'name').value.trim(),
      role: fv(form, 'role').value.trim(),
      url: fv(form, 'url').value.trim(),
      deadline: readDeadline(form),
      defaultLimit: readLimit(form),
    };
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

  // 마감: 날짜 + 시 + 분(5분 단위, 그리고 59분). 저장 형식은 그대로 'YYYY-MM-DDTHH:MM' 또는 날짜만 'YYYY-MM-DD'
  function deadlineFields(value = '') {
    const [date = '', time = ''] = String(value).split('T');
    const [h = '', m = ''] = time ? time.split(':') : [];
    const mins = [...Array(12)].map((_, i) => pad(i * 5)).concat('59');
    if (m && !mins.includes(m)) { // 예전에 고른 분은 그대로 보이게
      mins.push(m);
      mins.sort();
    }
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
    return qs.map(q => ({ ...q, limit: JasoWriting.parseLimit(q.title + ' ' + q.prompt, defLimit) }));
  }

  function openNewProject() {
    const L = { ...DEFAULT_LIMIT };
    openProjectForm(`
      <form data-form="new-project">
        <div class="modal-head"><h3>새 지원서</h3><button type="button" class="icon-btn" data-act="modal-close" aria-label="닫기">✕</button></div>
        ${projectFields()}
        <label class="field"><span class="f-label">문항 붙여넣기</span>
          <span class="f-hint">‘1번. 지원 동기’ / ‘1. …’ / ‘Q1. …’ 처럼 번호로 시작하는 줄이 문항 제목, 그 아래 줄이 질문이 됩니다. 문항에 ‘500자’, ‘1000바이트’가 적혀 있으면 그 분량을 따릅니다. 비워 두면 ‘자기소개서’ 한 문항으로 만듭니다 (자유 양식).</span>
          <textarea name="questions" rows="9" placeholder="1번. 지원 동기&#10;해외봉사단에 지원하게 된 동기는 무엇입니까?&#10;2번. 삶의 전환점과 가치관&#10;…"></textarea></label>
        <div class="parse-preview" id="np-preview"></div>
        <h4 class="form-sub">기본 분량 기준</h4>
        ${limitFields(L)}
        <div class="modal-foot"><span class="grow"></span><button type="button" class="btn ghost" data-act="modal-close">취소</button><button class="btn primary" type="submit">만들기</button></div>
      </form>`, createProject, updateParsePreview);
  }

  function updateParsePreview(form) {
    const el = $('#np-preview', form);
    if (!el) return;
    const qs = parseQuestions(fv(form, 'questions').value, readLimit(form));
    if (!fv(form, 'questions').value.trim()) { el.innerHTML = '<span class="muted small">자유 양식: ‘자기소개서’ 한 문항으로 만듭니다. 분량 제한이 없으면 아래 분량 기준을 ‘제한 없음’으로 고르세요.</span>'; return; }
    el.innerHTML = `<div class="small"><b>${qs.length}개 문항</b> 인식됨</div><ol>${qs.map((q) => `<li><b>${esc(q.title)}</b>${q.prompt ? ` — <span class="muted">${esc(q.prompt)}</span>` : ''} <span class="muted small">(${esc(limitText(q.limit))})</span></li>`).join('')}</ol>`;
  }

  async function createProject(form) {
    const fields = readProjectFields(form);
    if (!fields.name) return;
    const questions = parseQuestions(fv(form, 'questions').value, fields.defaultLimit);
    if (!questions.length) questions.push({ title: '자기소개서', prompt: '', limit: { ...fields.defaultLimit } });
    const body = {
      ...fields, status: 'writing', memo: '',
      questions: questions.map(q => normalizeQuestion({ ...q, id: 'tmp' }, fields.defaultLimit)),
    };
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

  function openProjectSettings() {
    const p = curProject();
    openProjectForm(`
      <form data-form="project">
        <div class="modal-head"><h3>지원서 설정</h3><button type="button" class="icon-btn" data-act="modal-close" aria-label="닫기">✕</button></div>
        ${projectFields(p)}
        <h4 class="form-sub">기본 분량 기준 <span class="muted small">새 문항에 적용</span></h4>
        ${limitFields(p.defaultLimit)}
        <label class="check"><input type="checkbox" name="applyAll"> 기존 문항에도 적용</label>
        <div class="modal-foot">
          ${deleteButton('project-delete', '지원서 삭제', { data: { pid: p.id }, hint: '문항과 첨부파일도 함께 휴지통으로 이동합니다' })}
          <span class="grow"></span>
          <button type="button" class="btn ghost" data-act="modal-close">취소</button>
          <button class="btn primary" type="submit">저장</button>
        </div>
      </form>`, saveProjectSettings);
  }

  function saveProjectSettings(form) {
    const p = curProject();
    const fields = readProjectFields(form);
    Object.assign(p, fields, { name: fields.name || p.name });
    if (fv(form, 'applyAll').checked) for (const q of p.questions) q.limit = { ...p.defaultLimit };
    markDirty(p);
    closeModal();
    render();
  }

  function openQuestionSettings(qid) {
    const p = curProject();
    const q = p.questions.find((x) => x.id === qid);
    if (!q) return;
    const i = p.questions.indexOf(q);
    openProjectForm(`
      <form data-form="question" data-qid="${q.id}">
        <div class="modal-head"><h3>${i + 1}번 문항 설정</h3><button type="button" class="icon-btn" data-act="modal-close" aria-label="닫기">✕</button></div>
        <label class="field"><span class="f-label">문항 제목</span><input name="title" value="${esc(q.title)}" placeholder="예) 지원 동기"></label>
        <label class="field"><span class="f-label">질문 원문</span><textarea name="prompt" rows="3" placeholder="지원서에 적힌 질문을 그대로">${esc(q.prompt)}</textarea></label>
        ${limitFields(q.limit)}
        <div class="modal-foot">
          <button type="button" class="btn ghost small" data-act="q-move" data-d="-1" ${i === 0 ? 'disabled' : ''}>↑ 위로</button>
          <button type="button" class="btn ghost small" data-act="q-move" data-d="1" ${i === p.questions.length - 1 ? 'disabled' : ''}>↓ 아래로</button>
          ${deleteButton('q-delete', '문항 삭제', { hint: '본문은 수정 기록에 남습니다' })}
          <span class="grow"></span>
          <button type="button" class="btn ghost" data-act="modal-close">취소</button>
          <button class="btn primary" type="submit">저장</button>
        </div>
      </form>`, saveQuestionSettings);
  }

  function saveQuestionSettings(form) {
    const p = curProject();
    const q = p.questions.find((x) => x.id === form.dataset.qid);
    if (!q) return;
    q.title = fv(form, 'title').value.trim();
    q.prompt = fv(form, 'prompt').value.trim();
    q.limit = readLimit(form);
    markDirty(p);
    closeModal();
    renderProject();
  }

  Object.assign(ACTIONS, {
    'new-project': () => openNewProject(),
    'question-settings': () => openQuestionSettings(S.current.qid),
    'project-settings': () => openProjectSettings(),
    'add-question': () => {
      const p = curProject();
      const q = normalizeQuestion({ title: `${p.questions.length + 1}번 문항`, limit: { ...p.defaultLimit } }, p.defaultLimit);
      p.questions.push(q);
      markDirty(p);
      location.hash = `#/p/${p.id}/${q.id}`;
      setTimeout(() => openQuestionSettings(q.id), 50);
    },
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
      if (!q) return;
      S.edited.delete(`${p.id}/${qid}`);
      p.questions = p.questions.filter((x) => x.id !== qid);
      markDirty(p);
      closeModal();
      S.current = { pid: p.id, qid: null };
      location.hash = `#/p/${p.id}`;
      if (S.route.qid !== qid) renderProject();
    },
  });
})();
