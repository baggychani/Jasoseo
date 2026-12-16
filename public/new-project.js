'use strict';

// 새 지원서는 별도 페이지에서 입력한다. 단계 이동 시 폼을 다시 그리지 않는다.
ACTIONS['new-project'] = () => {
  if (location.hash === '#/new') return;
  history.pushState({ fromApp: true }, '', '#/new');
  route({ placeSheet: true });
};

const renderNewProject = (() => {
  const { projectFields, readProjectFields, limitFields, readLimit, syncLimitForm } = ProjectForms;
  const { parseQuestions, parseLimit, byteSamples, detectByteRule } = JasoWriting;
  const check = navSvg('<path d="m3 8 3.2 3.3L13 4.7"/>');
  const arrow = navSvg('<path d="M2 8h11M8.5 3l5 5-5 5"/>');
  const copy = navSvg('<rect x="5.5" y="5.5" width="8" height="8" rx="1.5"/><path d="M10.5 5.5V4a1.5 1.5 0 0 0-1.5-1.5H4A1.5 1.5 0 0 0 2.5 4v5A1.5 1.5 0 0 0 4 10.5h1.5"/>');
  const steps = ['지원 정보', '문항 붙여넣기', '분량 기준'];

  function byteGuide() {
    return `<details class="np-guide bytes-only">
      <summary>${navSvg('<path d="M2 3.5h12v9H2zM5 4v3m3-3v2m3-2v3"/>')}
        <span>예문으로 바이트 계산법 알아보기</span>
        <span class="np-match" hidden>${check} 자동 설정됨</span>
        ${navSvg('<path d="m3 6 5 5 5-5"/>')}
      </summary>
      <div class="np-measure">
        <p>지원 사이트의 빈 답변 칸에 예문을 하나씩 바꿔 붙이고, 각 예문에 <b>사용한 바이트 수</b>를 적어 주세요.</p>
        ${byteSamples.map((text, i) => `<div class="np-sample">
          <span class="np-number">${i + 1}</span>
          <span class="np-phrase">${esc(text)}</span>
          <button type="button" class="btn small" data-copy="${i}" aria-label="예문 ${i + 1} 복사">${copy} 복사</button>
          <label><input inputmode="numeric" autocomplete="off" data-count="${i}" aria-label="예문 ${i + 1} 사용 바이트" placeholder="숫자"> Byte</label>
        </div>`).join('')}
        <div class="np-feedback"><span role="status"></span>
          <button class="link-btn" type="button" data-clear>다시 측정</button>
        </div>
      </div>
    </details>`;
  }

  function bindByteGuide(form) {
    const guide = $('.np-guide', form);
    const inputs = $$('[data-count]', guide);
    const status = $('[role=status]', guide);
    let manual = null;
    function select({ enc, nl }) {
      fv(form, 'enc').value = enc;
      fv(form, 'nl').value = String(nl);
    }
    function measureSamples() {
      const values = inputs.map(el => el.value.trim());
      const rule = detectByteRule(values.map(v => /^\d+$/.test(v) ? Number(v) : NaN));
      const invalid = !rule && values.every(Boolean);
      $('.np-feedback', guide).hidden = !values.some(Boolean);
      $('.np-match', guide).hidden = !rule;
      $('.limit-grid.bytes-only', form).classList.toggle('np-matched', !!rule);
      status.classList.toggle('np-mismatch', invalid);
      if (rule) {
        manual ??= readLimit(form);
        select(rule);
        status.textContent = `한글 ${rule.enc === 'utf8' ? 3 : 2}바이트, 줄바꿈 ${rule.nl}바이트로 맞췄어요.`;
      } else {
        if (manual) select(manual);
        manual = null;
        status.textContent = invalid ? '두 값이 맞지 않아요. 사용량과 줄바꿈을 확인해 주세요.' : '';
      }
    }
    function clear() {
      for (const input of inputs) input.value = '';
      measureSamples();
    }
    guide.addEventListener('input', measureSamples);
    guide.addEventListener('keydown', e => {
      if (e.key !== 'Enter' || e.isComposing || !inputs.includes(e.target)) return;
      e.preventDefault();
      if (e.target === inputs[0]) inputs[1].focus();
      else e.target.blur();
    });
    $('[data-clear]', guide).onclick = () => { clear(); inputs[0].focus(); };
    for (const b of $$('[data-copy]', guide)) {
      b.onclick = () => copyText(byteSamples[b.dataset.copy]);
    }
    form.addEventListener('change', ({ target }) => {
      if (manual && ['enc', 'nl'].includes(target.name)) {
        manual = null; // 자동 설정 뒤 직접 고른 값은 되돌리지 않는다.
        clear();
      }
    });
    measureSamples();
  }

  function markup() {
    return `<form data-form="new-project" class="np" novalidate>
      <header class="np-bar">
        <h1><img class="logo" alt="" src="/icon.svg">새 지원서</h1>
        <nav aria-label="새 지원서 단계">${steps.map((name, i) =>
          `<button type="button" data-step="${i}"><span class="np-number">${i + 1}</span>${name}</button>`).join('')}
        </nav>
        <button class="btn ghost" type="button" data-cancel>취소 ${navSvg('<path d="m3.5 3.5 9 9m0-9-9 9"/>')}</button>
      </header>
      <div class="np-body">
        <section>
          <h2 tabindex="-1">어디에 지원하시나요?</h2>
          ${projectFields()}
        </section>
        <section hidden>
          <h2 tabindex="-1">자기소개서 문항을 붙여 넣어 주세요.</h2>
          <p>번호로 시작하는 줄은 제목으로, 그 아래는 질문으로 읽어요. 번호가 없으면 한 줄씩 나눠요.</p>
          <div class="np-split">
            <label class="np-paste">문항 원문
              <textarea name="questions" rows="10" placeholder="1. 지원 동기 (500자 이내)&#10;우리 기관에 지원한 이유를 적어 주세요.&#10;&#10;2. 협업 경험 (1,000바이트)&#10;함께 문제를 해결한 경험을 들려주세요."></textarea>
            </label>
            <div class="np-results">
              <h3>인식 결과 <span class="np-count" role="status"></span></h3>
              <div id="np-preview"></div>
            </div>
          </div>
        </section>
        <section hidden>
          <h2 tabindex="-1">분량은 어떻게 셀까요?</h2>
          <p>지원서의 기본 분량을 정하고 문항별로 적용될 기준을 확인해 주세요.</p>
          <div class="np-limits">
            <div class="np-controls">${limitFields(DEFAULT_LIMIT, byteGuide())}</div>
            <aside class="np-summary">
              <h3>문항별 적용 결과 <span class="np-count"></span></h3>
              <div class="np-applied"></div>
              <label class="np-keep check" hidden><input type="checkbox" name="keep" checked><span></span></label>
            </aside>
          </div>
        </section>
        <footer>
          <button type="button" class="btn ghost" data-prev>${arrow} 이전</button>
          <button class="btn primary" type="submit"></button>
        </footer>
      </div>
    </form>`;
  }

  function limitLabel(limit) {
    if (limit.unit === 'none') return '제한 없음';
    const { min, max, unit } = limit;
    const amount = min && max ? `${fmt(min)}~${fmt(max)}` : fmt(max || min);
    const suffix = unit === 'bytes' ? '바이트' : '자';
    const spaces = unit === 'bytes' ? '' : unit === 'charsNoSpace' ? ' · 공백 제외' : ' · 공백 포함';
    return (min || max ? amount + suffix + (min && max ? '' : max ? ' 이내' : ' 이상') : '제한 없음') + spaces;
  }

  function questionList(questions, showPrompts) {
    return `<ol class="np-list">${questions.map(({ title, prompt, limit }, i) =>
      `<li><span class="np-number">${pad(i + 1)}</span>
        <div><b${!showPrompts && questions.length === 1 ? ` title="${esc(title)}"` : ''}>${esc(title)}</b>${showPrompts && prompt ? `<p>${esc(prompt)}</p>` : ''}</div>
        <span class="np-amount${limit ? '' : ' pending'}">${limit ? limitLabel(limit) : '기본 기준 적용'}</span>
      </li>`).join('')}</ol>`;
  }

  return function renderNewProject() {
    const main = $('#main');
    if ($('form.np', main)) return;
    main.innerHTML = markup();
    const form = $('form.np', main);
    const panels = $$('section', form);
    const tabs = $$('[data-step]', form);
    const prev = $('[data-prev]', form);
    const next = $('button[type=submit]', form);
    const paste = fv(form, 'questions');
    const keep = fv(form, 'keep');
    const name = fv(form, 'name');
    const close = $('[data-cancel]', form);
    let step = 0, questions = [], saving = false, editedLimit = false;
    bindByteGuide(form);

    function preview() {
      const raw = parseQuestions(paste.value);
      questions = raw.map(q => {
        const limit = parseLimit(q.title + ' ' + q.prompt, { unit: 'none', min: 0, max: 0 });
        return { ...q, limit: limit.unit === 'none' ? null : limit };
      });
      $('.np-results .np-count', form).textContent = questions.length ? `${questions.length}개 문항` : '';
      $('#np-preview', form).innerHTML = questions.length ? questionList(questions, true)
        : `<div class="np-empty">${navSvg('<path d="M3 1.5h7l3 3v10H3zM10 2v3h3M5.5 8h5m-5 2.5h3"/>')}
          <strong>문항이 여기에 정리돼요.</strong>
          <span>비워 두면 ‘자기소개서’ 한 문항으로 시작해요.</span></div>`;
    }

    function finalQuestions() {
      const base = readLimit(form);
      if (!questions.length) return [{ title: '자기소개서', prompt: '', limit: base }];
      return questions.map(({ title, prompt }) => ({
        title, prompt, limit: keep.checked ? parseLimit(title + ' ' + prompt, base) : base,
      }));
    }

    function refreshLimits() {
      syncLimitForm(form, keep.checked && questions.some(q => q.limit?.unit === 'bytes'));
      const list = finalQuestions();
      $('.np-summary .np-count', form).textContent = `${list.length}개 문항`;
      $('.np-applied', form).innerHTML = questionList(list, false);
    }

    function prepareLimits() {
      const explicit = questions.filter(q => q.limit);
      $('.np-keep', form).hidden = !explicit.length;
      $('.np-keep span', form).textContent = `공고에 적힌 ${explicit.length}개 문항의 분량 유지`;
      if (!editedLimit) {
        const first = explicit[0]?.limit;
        const common = first && questions.every(q => q.limit?.unit === first.unit &&
          q.limit.min === first.min && q.limit.max === first.max);
        const base = common ? first : DEFAULT_LIMIT;
        for (const key of ['unit', 'min', 'max']) fv(form, key).value = base[key];
      }
      refreshLimits();
    }

    function show(index) {
      step = index;
      panels.forEach((panel, i) => { panel.hidden = i !== step; });
      tabs.forEach((tab, i) => {
        if (i === step) tab.setAttribute('aria-current', 'step');
        else tab.removeAttribute('aria-current');
        tab.disabled = i > step + 1;
        tab.classList.toggle('done', i < step);
        $('.np-number', tab).innerHTML = i < step ? check : String(i + 1);
      });
      if (step === 1) preview();
      if (step === 2) prepareLimits();
      prev.hidden = !step;
      next.innerHTML = step === 2 ? '지원서 만들기' : '다음 ' + arrow;
      main.scrollTop = 0;
      [name, paste, $('h2', panels[2])][step].focus({ preventScroll: true });
    }

    function go(index) {
      if (saving || index === step) return;
      if (!step && index > 0) {
        name.setCustomValidity(name.value.trim() ? '' : '기관·회사명을 입력해 주세요.');
        if (!name.reportValidity() || !fv(form, 'url').reportValidity()) return;
      }
      form.classList.add('np-stepping');
      show(index);
    }

    function cancel() {
      if (saving) return;
      if (history.state?.fromApp) history.back();
      else {
        history.replaceState(null, '', '#/');
        route();
      }
    }

    name.oninput = () => name.setCustomValidity('');
    fv(form, 'dl-hour').onchange = e => { fv(form, 'dl-min').disabled = !e.target.value; };
    paste.oninput = preview;
    for (const tab of tabs) tab.onclick = () => go(Number(tab.dataset.step));
    prev.onclick = () => go(step - 1);
    close.onclick = cancel;
    form.onkeydown = e => {
      if (e.key !== 'Escape' || e.isComposing) return;
      e.preventDefault();
      if (step) go(step - 1);
      else cancel();
    };
    panels[2].oninput = ({ target }) => {
      if (!target.name) return;
      if (['unit', 'min', 'max'].includes(target.name)) editedLimit = true;
      fv(form, 'max').setCustomValidity('');
      refreshLimits();
    };

    form.onsubmit = async e => {
      e.preventDefault();
      if (saving) return;
      if (step < 2) return go(step + 1);
      const fields = readProjectFields(form);
      const { unit, min, max } = fields.defaultLimit;
      if (unit !== 'none') {
        const upper = fv(form, 'max');
        upper.setCustomValidity(max && min > max ? '최대 분량은 최소 분량보다 작을 수 없어요.' : '');
        if (!fv(form, 'min').reportValidity() || !upper.reportValidity()) return;
      }
      const body = {
        ...fields, status: 'writing', memo: '',
        questions: finalQuestions().map(q => normalizeQuestion({ ...q, id: 'tmp' }, fields.defaultLimit)),
      };
      saving = true;
      form.inert = true;
      next.textContent = '만드는 중…';
      try {
        const p = normalizeProject(await api('POST', '/projects', body));
        S.projects.push(p);
        if (!form.isConnected) return renderNav();
        history.replaceState(null, '', `#/p/${p.id}`);
        await route();
        toast('지원서를 만들었습니다');
      } catch (err) {
        saving = false;
        form.inert = false;
        next.textContent = '지원서 만들기';
        toast('만들기 실패: ' + err.message, 'error');
      }
    };
    show(0);
  };
})();
