'use strict';

// 새 지원서와 지원서·문항 설정이 공유하는 입력, 분량 계산, 마감 설정.
const ProjectForms = (() => {
  const targets = new WeakMap();
  function targetOf(form) {
    const target = targets.get(form);
    if (!form?.isConnected || form.inert || !target) return;
    const { p, q, hash } = target;
    if (curProject() !== p || location.hash !== hash || (q && !p.questions.includes(q))) {
      toast('지원서나 문항이 변경됐습니다. 설정을 다시 열어 주세요.', 'error');
      return;
    }
    return target;
  }

  // 입력한 내용과 커서 위치를 유지한다. Esc·닫기·취소는 공통 모달이 처리한다.
  function openProjectForm(html, submit) {
    openModal(html, { wide: true, backdropClose: false });
    const form = $('#modal-root form[data-form]');
    const p = curProject();
    const q = form.dataset.qid ? p.questions.find(item => item.id === form.dataset.qid) : null;
    targets.set(form, { p, q, hash: location.hash, position: p.questions.indexOf(q) });
    const backdrop = form.closest('.modal-back');
    backdrop.addEventListener('mousedown', event => {
      if (event.target === backdrop) event.preventDefault();
    });
    // 최소가 최대보다 큰 분량은 저장하지 않는다. 숨은 칸이 저장을 막지 않게 제한 없음이면 비운다.
    const checkLimit = () => {
      const { unit, min, max } = readLimit(form);
      fv(form, 'max').setCustomValidity(unit !== 'none' && max && min > max ? '최대 분량은 최소 분량보다 작을 수 없어요.' : '');
    };
    form.addEventListener('input', checkLimit);
    form.addEventListener('change', checkLimit);
    form.addEventListener('submit', event => {
      event.preventDefault();
      const target = targetOf(form);
      if (target) {
        submit(form, target);
        saveNow();
      }
    });
    form.addEventListener('change', ({ target }) => {
      if (target.name === 'unit') syncLimitForm(form);
    });
    syncLimitForm(form);
    checkLimit();
    return form;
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
  function limitFields(L, byteHelp) {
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
    ${byteHelp || '<p class="f-hint bytes-only">사이트마다 계산법이 달라요. 처음 한 번은 지원 사이트에 붙여 넣어 숫자를 맞춰 보세요.</p>'}`;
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
    // Chromium의 날짜 입력은 max의 연도 자릿수에 맞춰 다음 칸으로 넘어간다.
    return `<div class="dl-row">
      <input name="dl-date" type="date" min="0001-01-01" max="9999-12-31" value="${esc(date)}" aria-label="마감 날짜" ${h ? 'required' : ''}>
      <select name="dl-hour" aria-label="마감 시">${opt('', '시간 없음', h)}${[...Array(24)].map((_, i) => opt(pad(i), `${pad(i)}시`, h)).join('')}</select>
      <select name="dl-min" aria-label="마감 분" ${h ? '' : 'disabled'}>${mins.map((x) => opt(x, `${x}분`, m || '00')).join('')}</select>
    </div>`;
  }

  function syncDeadline(form) {
    const date = fv(form, 'dl-date'), hour = fv(form, 'dl-hour'), minute = fv(form, 'dl-min');
    minute.disabled = !hour.value;
    date.required = !!hour.value;
    let error = '';
    if (date.required && !date.value) error = '마감 시각을 지정하려면 날짜도 입력해 주세요.';
    else if (!JasoDeadline.isValid(readDeadline(form))) error = '마감 날짜와 시각을 확인해 주세요. 연도는 네 자리로 입력해 주세요.';
    date.setCustomValidity(error);
    return date;
  }

  function bindDeadline(form) {
    const update = ({ target }) => {
      if (target.name?.startsWith('dl-')) syncDeadline(form);
    };
    form.addEventListener('input', update);
    form.addEventListener('change', update);
  }

  function validateDeadline(form) {
    // 일부만 입력한 날짜는 value가 비어 있어도 브라우저의 badInput 검사를 통과하지 못한다.
    return syncDeadline(form).reportValidity();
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

  function syncLimitForm(form, hasByteQuestions = false) {
    const unit = form.querySelector('[name="unit"]:checked')?.value;
    for (const el of $$('.bytes-only', form)) el.style.display = unit === 'bytes' || hasByteQuestions ? '' : 'none';
    for (const el of $$('.limit-only', form)) el.style.display = unit === 'none' ? 'none' : '';
  }

  function openProjectSettings() {
    const p = curProject();
    const form = openProjectForm(`
      <form data-form="project">
        <div class="modal-head"><h3>지원서 설정</h3><button type="button" class="icon-btn" data-act="modal-close" aria-label="닫기">✕</button></div>
        ${projectFields(p)}
        <h4 class="form-sub">기본 분량 기준 <span class="muted small">새 문항에 적용</span></h4>
        ${limitFields(p.defaultLimit)}
        <label class="check"><input type="checkbox" name="applyAll"> 기존 문항에도 적용</label>
        <div class="modal-foot project-foot">
          <button type="button" class="btn delete-solid" data-pid="${esc(p.id)}">${NAV_I.trash}지원서 삭제</button>
          <div class="project-actions">
            <button type="button" class="btn ghost" data-act="modal-close">취소</button>
            <button class="btn primary" type="submit">저장</button>
          </div>
        </div>
      </form>`, saveProjectSettings);
    bindDeadline(form);
    bindProjectDelete(form, p);
  }

  function bindProjectDelete(form, project) {
    const control = $('.delete-solid', form);
    control.addEventListener('click', async () => {
      if (targetOf(form)?.p !== project || $('#modal-root .confirm-box')) return;
      const tear = AppMotion.openTear();
      const box = await askDelete(project, tear);
      if (!box) return tear?.close();
      if (targetOf(form)?.p !== project) {
        tear?.close();
        return box.remove();
      }
      form.inert = true;
      try {
        await ACTIONS['project-delete'](control, null, tear);
        if (form.isConnected) tear?.close(); // 저장하는 사이 지원서가 바뀌어 삭제하지 않은 경우
      } catch (e) {
        tear?.close();
        toast('삭제하지 못했습니다. ' + e.message, 'error');
      } finally {
        box.remove();
        if (form.isConnected) form.inert = false;
      }
    });
  }

  // 설정창 위에 띄워 입력하던 내용을 유지한다. 삭제를 고르면 끝날 때까지 열어 두고 창을 돌려준다.
  function askDelete(project, tear) {
    const box = document.createElement('dialog');
    box.className = 'modal confirm-box';
    box.setAttribute('aria-labelledby', 'confirm-title');
    box.innerHTML = `
      <div class="modal-head"><h3 id="confirm-title">지원서 삭제</h3></div>
      <p class="attachment-question"><strong>${esc(project.name)}</strong> 지원서를 휴지통으로 옮길까요?</p>
      <div class="modal-foot">
        <span class="grow"></span>
        <button type="button" class="btn ghost">취소</button>
        <button type="button" class="btn delete-solid">삭제</button>
      </div>`;
    $('#modal-root').append(box);
    const [cancel, confirm] = $$('button', box);
    const opened = performance.now();
    return new Promise(resolve => {
      // 앱의 단축키가 뒤에 있는 설정창에 닿지 않게 한다. Esc는 dialog가 직접 처리한다.
      box.addEventListener('keydown', e => {
        e.stopPropagation();
        if ((e.key === 'Enter' && e.repeat) || ((e.ctrlKey || e.metaKey) && e.code === 'KeyS')) e.preventDefault();
      });
      box.addEventListener('cancel', e => { if (confirm.disabled) e.preventDefault(); });
      box.addEventListener('close', () => { box.remove(); resolve(null); });
      cancel.addEventListener('click', () => box.close());
      // ‘삭제’에 마우스를 올리거나 키보드로 옮겨 가면 뒤 화면이 살짝 찢어진다.
      const peek = () => {
        if (!confirm.disabled && box.isConnected) tear?.peek(confirm.matches(':hover, :focus-visible'));
      };
      for (const name of ['pointerenter', 'pointerleave', 'focus', 'blur']) confirm.addEventListener(name, peek);
      confirm.addEventListener('click', () => {
        // 삭제 버튼을 두 번 눌렀을 때 두 번째 클릭이 확인으로 이어지지 않게 한다.
        if (performance.now() - opened < 400) return;
        cancel.disabled = confirm.disabled = true;
        resolve(box);
      });
      box.showModal();
      cancel.focus();
    });
  }

  function saveProjectSettings(form, { p }) {
    const fields = readProjectFields(form);
    Object.assign(p, fields, { name: fields.name || p.name });
    if (fv(form, 'applyAll').checked) for (const q of p.questions) q.limit = { ...p.defaultLimit };
    markDirty(p);
    closeModal({ saved: true });
    render();
  }

  function openQuestionSettings(qid) {
    const p = curProject();
    const q = p?.questions.find(x => x.id === qid);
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

  function saveQuestionSettings(form, { p, q, position }) {
    const current = p.questions.indexOf(q);
    if (current < 0 || position < 0 || position >= p.questions.length) return;
    if (current !== position) {
      p.questions.splice(current, 1);
      p.questions.splice(position, 0, q);
    }
    q.title = fv(form, 'title').value.trim();
    q.prompt = fv(form, 'prompt').value.trim();
    q.limit = readLimit(form);
    markDirty(p);
    closeModal({ saved: true });
    renderProject();
  }

  Object.assign(ACTIONS, {
    'question-settings': () => openQuestionSettings(S.current.qid),
    'project-settings': () => openProjectSettings(),
    'add-question': () => {
      const p = curProject();
      const q = normalizeQuestion({ title: `${p.questions.length + 1}번 문항`, limit: { ...p.defaultLimit } }, p.defaultLimit);
      p.questions.push(q);
      markDirty(p);
      location.hash = `#/p/${p.id}/${q.id}`;
      setTimeout(() => {
        if (curProject() === p && !$('#modal-root').children.length && location.hash === `#/p/${p.id}/${q.id}`) {
          openQuestionSettings(q.id);
        }
      }, 50);
    },
    'q-move': el => {
      const form = el.closest('form'), target = targetOf(form);
      if (!target?.q) return;
      const next = target.position + Number(el.dataset.d);
      const last = target.p.questions.length - 1;
      if (!Number.isInteger(next) || next < 0 || next > last) return;
      // 위치도 다른 양식 값처럼 저장 전까지 임시 보관한다.
      target.position = next;
      if (next === target.p.questions.indexOf(target.q)) delete form.dataset.reordered;
      else form.dataset.reordered = 'true';
      $('h3', form).textContent = (next + 1) + '번 문항 설정';
      $('[data-d="-1"]', form).disabled = next === 0;
      $('[data-d="1"]', form).disabled = next === last;
    },
    'q-delete': el => {
      const target = targetOf(el.closest('form'));
      if (!target?.q) return;
      const { p, q: { id: qid } } = target;
      S.edited.delete(`${p.id}/${qid}`);
      p.questions = p.questions.filter((x) => x.id !== qid);
      markDirty(p);
      closeModal({ saved: true });
      S.current = { pid: p.id, qid: null };
      location.hash = `#/p/${p.id}`;
      if (S.route.qid !== qid) renderProject();
    },
  });
  return { projectFields, readProjectFields, bindDeadline, validateDeadline, limitFields, readLimit, syncLimitForm };
})();
