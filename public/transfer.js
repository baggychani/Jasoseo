'use strict';

// 내보내기·가져오기·양식 재사용은 모두 선택한 항목만 모은 한 건을 미리 본다.
const renderTransfer = (() => {
  const close = navSvg('<path d="m3.5 3.5 9 9m0-9-9 9"/>');
  const check = navSvg('<path d="m3 8 3.2 3.3L13 4.7"/>');
  const printer = navSvg('<path d="M4.5 5V1.5h7V5M4 11H2.5A1.5 1.5 0 0 1 1 9.5v-3A1.5 1.5 0 0 1 2.5 5h11A1.5 1.5 0 0 1 15 6.5v3a1.5 1.5 0 0 1-1.5 1.5H12M4 9h8v5.5H4zM12 7h.5"/>');
  const fileIcon = mark => navSvg(`<path d="M3 1.5h6l4 4v9H3zM9 1.5v4h4"/>${mark}`);
  const formats = [
    ['jasoseo', '지원서 파일', fileIcon('<path d="M5 8h6M5 11h4"/>')],
    ['txt', '텍스트', fileIcon('<path d="M5 7h6M5 9.5h6M5 12h4"/>')],
    ['pdf', 'PDF 문서', fileIcon('<path d="M5 12c3-2 4-7 2-6s3 6 4 5-5-2-6 1z"/>')],
  ];
  const labels = { export: '내보내기', import: '가져오기', reuse: '이 양식으로 새 지원서 만들기' };

  function bar(mode, id) {
    const back = mode === 'import' ? '#/' : '#/p/' + id;
    return `<header class="np np-bar xfer-bar">
      <h1>${LOGO}${labels[mode]}</h1>
      ${mode === 'import' ? `<nav aria-label="가져오기 단계">
        <button type="button"><span class="np-number">1</span>파일 선택</button>
        <button type="button"><span class="np-number">2</span>내용 확인</button>
      </nav>` : ''}
      <a class="btn ghost xfer-back" href="${back}">${mode === 'export' ? '닫기' : '취소'} ${close}</a>
    </header>`;
  }

  function formatList() {
    return `<fieldset class="xfer-formats"><legend>파일 형식</legend>
      ${formats.map(([key, label, icon], i) => `<label>
        <input type="radio" name="format" value="${key}" ${i ? '' : 'checked'}>
        ${icon}<span>${label}</span><small>.${key}</small>
      </label>`).join('')}
    </fieldset>`;
  }

  function options(p, importing, canReadAnswers) {
    const limits = !importing || p.defaultLimit.unit !== 'none' || p.questions.some(q => q.limit.unit !== 'none');
    if (!limits && !p.url && !canReadAnswers) return '';
    return `<fieldset class="xfer-options"><legend>${importing ? '가져올 내용' : '포함할 내용'}</legend>
      ${limits ? '<label><input type="checkbox" name="limits" checked>분량 기준</label>' : ''}
      ${p.url ? '<label><input type="checkbox" name="link">지원 페이지 링크</label>' : ''}
      ${canReadAnswers ? '<label><input type="checkbox" name="answers">작성한 답변</label>' : ''}
    </fieldset>`;
  }

  function toolbar() {
    return `<header class="xfer-toolbar">
      <h2>미리보기</h2><span class="xfer-summary" role="status"></span>
      <span class="xfer-count" role="status"></span>
      <div class="xfer-zoom" role="group" aria-label="미리보기 배율">
        <button type="button" aria-label="축소">−</button>
        <button type="button" aria-label="기본 배율로" title="기본 배율로">100%</button>
        <button type="button" aria-label="확대">+</button>
      </div>
    </header>`;
  }

  // 다른 창의 저장을 덮어쓰거나 이전 내용을 파일로 내보내지 않도록 원본 시각을 확인한다.
  async function record(source) {
    await requireSaved();
    return api('POST', '/projects/' + source.id + '/exports', { updatedAt: source.updatedAt });
  }

  function fileInfo(file, format, meta) {
    const d = new Date(meta.exportedAt);
    const date = [d.getFullYear(), pad(d.getMonth() + 1), pad(d.getDate())].join('');
    const time = [d.getHours(), d.getMinutes(), d.getSeconds()].map(pad).join('');
    const version = meta.version ? 'v' + String(meta.version).padStart(4, '0') : '임시';
    const stamp = `내보낸 시각 · ${d.toLocaleString('ko-KR', { timeZoneName: 'shortOffset' })}   내보내기 버전 · ${version}`;
    const filename = TransferDocument.filename(file, format, date, meta.version ? version : '임시_' + time);
    return { filename, stamp };
  }

  function bindFile(root) {
    const input = $('input[type=file]', root);
    const stage = $('.xfer-stage', root);
    const [pick, review] = $$('.xfer-bar nav button', root);
    const choose = () => input.click();
    let sequence = 0;
    function step(current) {
      for (const button of [pick, review]) {
        if (button === current) button.setAttribute('aria-current', 'step');
        else button.removeAttribute('aria-current');
      }
      pick.classList.toggle('done', current === review);
      $('.np-number', pick).innerHTML = current === review ? check : '1';
      review.disabled = current === pick;
      stage.scrollTop = 0;
    }
    function openFile() {
      step(pick);
      stage.innerHTML = `<div class="np np-body xfer-drop">
        <section>
          <h2>어떤 지원서를 가져올까요?</h2>
          <p>지원서 파일을 열고 문항을 확인한 뒤, 답변도 함께 가져올지 선택할 수 있어요.</p>
          <button type="button" class="drop big">
            <span class="drop-ic">${UPLOAD_I}</span>
            <b>여기에 파일을 놓거나 클릭해서 선택하세요</b>
            <span>.jasoseo 파일 1개 · 최대 5MB</span>
          </button>
          <div class="xfer-alert" role="alert"></div>
        </section>
      </div>`;
      $('.drop', stage).onclick = choose;
    }
    pick.onclick = () => {
      if (review.disabled) return choose();
      ++sequence;
      openFile();
      $('.xfer-drop', stage).classList.add('np-stepping');
      $('.drop', stage).focus();
    };
    review.onclick = () => $('.xfer-scroller', stage).focus();
    async function load(files) {
      if (root.inert || !files.length) return;
      const ticket = ++sequence;
      try {
        const [file] = files;
        if (files.length !== 1) throw new Error('지원서 파일 한 개만 선택해 주세요.');
        if (!/\.jasoseo$/i.test(file.name)) throw new Error('.jasoseo 확장자의 지원서 파일을 선택해 주세요.');
        if (file.size > JasoseoFile.MAX_BYTES) throw new Error('5MB 이하의 파일을 선택해 주세요.');
        const data = await file.arrayBuffer();
        if (sequence !== ticket || !root.isConnected) return;
        const envelope = JasoseoFile.parse(new TextDecoder('utf-8', { fatal: true }).decode(data));
        workspace(root, 'import', envelope.project, { name: file.name, choose });
        step(review);
        $('.xfer-input-file h2', stage).focus({ preventScroll: true });
      } catch (err) {
        if (sequence !== ticket || !root.isConnected) return;
        openFile();
        $('.xfer-alert', root).textContent = err instanceof TypeError ? '파일의 글자 인코딩을 읽을 수 없어요.' : err.message;
        $('.drop', stage).focus();
      }
    }
    input.onchange = () => { load([...input.files]); input.value = ''; };
    root.ondragover = e => {
      if (!e.dataTransfer.types.includes('Files')) return;
      e.preventDefault();
      e.stopPropagation(); // 첨부파일용 전역 핸들러가 가져오기 화면에서 놓기를 차단하지 않도록 한다.
      e.dataTransfer.dropEffect = 'copy';
      root.classList.add('dragging');
    };
    root.ondragleave = e => { if (!root.contains(e.relatedTarget)) root.classList.remove('dragging'); };
    root.ondrop = e => {
      e.preventDefault();
      root.classList.remove('dragging');
      load([...e.dataTransfer.files]);
    };
    openFile();
  }

  function workspace(root, mode, source, incoming, restore) {
    const stage = $('.xfer-stage', root);
    const exporting = mode === 'export', reuse = mode === 'reuse';
    const answerCount = source.questions.filter(q => q.content?.trim()).length;
    const intro = exporting ? formatList() : incoming
      ? `<div class="xfer-input-file">
          <h2 tabindex="-1">선택한 파일</h2><p>${esc(incoming.name)}</p>
          <span>${answerCount ? `작성한 답변이 ${answerCount}개 들어 있어요.` : '지원서 양식만 들어 있어요.'}</span>
          <button type="button" class="link-btn">다른 파일 선택</button>
        </div>`
      : `<h2>새 지원 정보</h2>${ProjectForms.projectFields(source)}`;
    const help = exporting ? '메모, 첨삭, 첨부파일과 수정 기록은 제외해요.'
      : reuse ? '문항과 분량 기준을 유지하고 빈 답변으로 시작해요. 원본은 그대로 남아요.'
      : '같은 이름의 지원서가 있어도 별도로 추가해요.';
    const action = exporting ? NAV_I.download + '지원서 파일 저장'
      : reuse ? PLUS_I + '새 지원서 만들기' : PLUS_I + '새 지원서로 추가';
    stage.innerHTML = `<form class="np xfer-rail" autocomplete="off">
      <div class="xfer-settings">
        ${intro}
        ${reuse ? '' : options(source, !!incoming, answerCount > 0)}
        ${exporting ? `<fieldset class="xfer-options xfer-pdf-options" hidden><legend>PDF 설정</legend>
          <label><input type="checkbox" name="lines">빈 답변에 필기용 줄 표시</label>
          <label><input type="checkbox" name="pages" checked>페이지 번호 표시</label>
        </fieldset>` : ''}
        <p class="xfer-help">${help}</p>
        <p class="xfer-caution" hidden></p>
      </div>
      <footer>
        <div class="xfer-alert" role="alert"></div>
        <button type="button" class="btn xfer-reload" hidden>최신 지원서 다시 불러오기</button>
        <button type="button" class="btn xfer-temp" hidden>임시 사본 저장</button>
        <button type="button" class="btn xfer-retry" hidden>PDF 다시 만들기</button>
        <button type="submit" class="btn primary">${action}</button>
        <button type="button" class="btn xfer-print" hidden>${printer}인쇄</button>
      </footer>
    </form>
    <section class="xfer-preview" aria-label="지원서 미리보기">
      ${toolbar()}
      <div class="xfer-scroller" tabindex="0" aria-label="미리보기 본문">
        <div class="xfer-progress" role="status"></div>
        <div class="xfer-pages"></div>
        <div class="xfer-sheet"></div>
        <style class="xfer-print-style" media="print"></style>
      </div>
    </section>`;

    const form = $('.xfer-rail', stage), sheet = $('.xfer-sheet', stage);
    const submit = $('button[type=submit]', form), error = $('.xfer-alert', form);
    const print = $('.xfer-print', form), retry = $('.xfer-retry', form);
    const reload = $('.xfer-reload', form), temporary = $('.xfer-temp', form);
    const caution = $('.xfer-caution', form), summary = $('.xfer-summary', stage);
    const scroller = $('.xfer-scroller', stage), pages = createTransferPages(stage);
    const checked = name => !!fv(form, name)?.checked;
    const titles = { jasoseo: '지원서 파일 저장', txt: 'TXT 저장', pdf: 'PDF 저장' };
    let current, blob, format, settings, stale = false;
    if (incoming) $('.xfer-input-file button', form).onclick = incoming.choose;
    if (reuse) ProjectForms.bindDeadline(form);
    if (restore) {
      fv(form, 'format').value = restore.format;
      for (const name of ['answers', 'lines', 'pages', 'limits']) {
        if (fv(form, name)) fv(form, name).checked = restore[name];
      }
      if (source.url === restore.url && fv(form, 'link')) fv(form, 'link').checked = restore.link;
    }
    const removed = new MutationObserver(() => {
      if (stage.isConnected && sheet.isConnected) return;
      removed.disconnect();
      pages.dispose();
    });
    removed.observe($('#main'), { childList: true, subtree: true });

    function selection() {
      if (reuse) {
        const { name, role, deadline, url } = ProjectForms.readProjectFields(form);
        return JasoseoFile.pack({ ...source, name, role, deadline, url }, { link: true });
      }
      return JasoseoFile.pack(source, settings);
    }

    function showText(stamp) {
      const text = TransferDocument.text(current, stamp, measure, settings);
      sheet.innerHTML = '<pre class="xfer-paper xfer-text"></pre>';
      $('pre', sheet).textContent = text;
      return text;
    }

    function outdated() {
      if (stale) return;
      stale = true;
      pages.reset();
      blob = current = null;
      sheet.replaceChildren();
      $('.xfer-settings', form).inert = true;
      submit.disabled = print.hidden = retry.hidden = temporary.hidden = true;
      reload.hidden = false;
      summary.textContent = '원본 변경됨';
      error.textContent = '지원서가 변경됐거나 삭제됐어요. 최신 내용을 확인한 뒤 다시 시도해 주세요.';
    }
    if (exporting) root.checkSource = latest => {
      if (!latest || latest.updatedAt !== source.updatedAt) outdated();
    };
    reload.onclick = async () => {
      reload.disabled = true;
      try {
        await requireSaved();
        const latest = normalizeProject(await api('GET', '/projects/' + source.id));
        if (!root.isConnected) return;
        Object.assign(findProject(source.id) || {}, latest);
        const saved = { ...settings, format, url: source.url };
        workspace(root, mode, structuredClone(latest), null, saved);
      } catch (e) {
        error.textContent = e.status === 404 ? '삭제된 지원서입니다. 닫기를 눌러 돌아가세요.' : e.message;
      } finally { reload.disabled = false; }
    };

    function preview() {
      if (stale) return;
      retry.hidden = temporary.hidden = true;
      error.textContent = '';
      blob = null;
      format = exporting ? fv(form, 'format').value : 'jasoseo';
      if (format === 'pdf') stage.dataset.pdf = 'true';
      else delete stage.dataset.pdf;
      pages.reset();
      if (exporting) {
        $('.xfer-pdf-options', form).hidden = format !== 'pdf';
        submit.innerHTML = NAV_I.download + titles[format];
      }
      const answers = !reuse && checked('answers'), link = !reuse && checked('link');
      settings = { answers, link, limits: reuse || checked('limits'), lines: checked('lines'), pages: checked('pages') };
      $('.xfer-print-style', stage).textContent = format === 'pdf' && settings.pages ? TransferDocument.pageNumbers : '';
      const fixed = JasoseoFile.repairs(source);
      const notes = [
        answers ? '작성한 답변이 파일에 포함돼요.' : '',
        link ? '개인 전용 주소가 아닌지 확인해 주세요.' : '',
        fixed.deadline ? '잘못 저장된 마감일은 빼고 내보내요.' : '',
        settings.limits && fixed.limit ? '최소가 최대보다 큰 분량은 최대만 표시해요.' : '',
      ].filter(Boolean);
      caution.hidden = !exporting || !notes.length;
      caution.textContent = notes.join(' ');
      summary.textContent = [
        `문항 ${source.questions.length}개`,
        answers ? `답변 ${answerCount}개 포함` : '양식만',
        link ? '링크 포함' : '',
      ].filter(Boolean).join(' · ');
      try {
        current = selection();
        if (format === 'txt') showText('내보낸 시각과 버전은 파일을 받을 때 표시됩니다.');
        else {
          sheet.innerHTML = TransferDocument.html(current, settings);
          if (format === 'jasoseo' && settings.limits) {
            const rule = TransferDocument.rule(current.project.defaultLimit);
            $('.xfer-paper', sheet).insertAdjacentHTML('beforeend', `<footer class="xfer-default">기본 분량 · ${esc(rule)}</footer>`);
          }
          if (format === 'pdf') pages.load(current, settings, result => {
            blob = result;
            submit.disabled = false;
          }, message => {
            error.textContent = message;
            retry.hidden = false;
          });
        }
      } catch (e) {
        current = null;
        sheet.replaceChildren();
        error.textContent = e.message;
      }
      submit.disabled = !current || format === 'pdf';
      // 인쇄용 본문은 이미 준비되어 있어 PDF 변환을 기다리거나 파일을 저장할 필요가 없다.
      print.hidden = format !== 'pdf' || !current;
    }

    if (reuse) form.addEventListener('input', preview);
    else form.addEventListener('change', event => {
      const reset = event.target.name === 'format';
      const top = scroller.getBoundingClientRect().top;
      const questions = !reset && format !== 'pdf' && scroller.scrollTop > 0 ? $('.xfer-question', sheet) : [];
      const index = questions.findIndex(q => q.getBoundingClientRect().bottom > top);
      const offset = index < 0 ? -1 : top - questions[index].getBoundingClientRect().top;
      preview();
      if (reset || format === 'pdf') scroller.scrollTo(0, 0);
      else if (offset >= 0) {
        const after = $('.xfer-question', sheet)[index]?.getBoundingClientRect();
        if (after) scroller.scrollTop += after.top - top + (offset < after.height ? offset : 0);
      }
      $('.xfer-paper', sheet)?.classList.add('xfer-refresh');
    });
    retry.onclick = preview;
    print.onclick = async () => {
      if (root.inert || print.disabled || stale || format !== 'pdf' || !current) return;
      const selected = current;
      print.disabled = true;
      try {
        const latest = await api('GET', '/projects/' + source.id);
        if (!form.isConnected || current !== selected) return;
        root.checkSource(latest);
        if (!stale) window.print();
      } catch (e) {
        if (!form.isConnected || current !== selected) return;
        if (e.status === 404) outdated();
        else error.textContent = e.message;
      } finally { print.disabled = false; }
    };

    async function busy(work, label) {
      if (root.inert || !current || !root.isConnected || stale) return;
      root.inert = true;
      error.textContent = '';
      submit.textContent = label;
      try { await work(); }
      catch (e) { error.textContent = e.message; }
      finally { root.inert = false; submit.innerHTML = exporting ? NAV_I.download + titles[format] : action; }
    }

    async function saveFile(temp = false) {
      if (format === 'pdf' && !blob) return;
      let meta;
      try {
        meta = temp ? { exportedAt: Date.now() } : await record(source);
      } catch (e) {
        if (e.status === 409 || e.status === 404 || S.conflict) return outdated();
        if (stale) return;
        error.textContent = '저장 상태를 확인할 수 없어요. 다시 시도하거나 현재 미리보기를 임시 사본으로 저장하세요.';
        temporary.hidden = false;
        return;
      }
      if (!root.isConnected || stale) return;
      temporary.hidden = true;
      const { filename, stamp } = fileInfo(current, format, meta);
      if (format === 'txt') download(filename, showText(stamp));
      else if (format === 'pdf') download(filename, blob, 'application/pdf');
      else download(filename, JSON.stringify(current, null, 2), 'application/json;charset=utf-8');
    }
    temporary.onclick = () => busy(() => saveFile(true), '저장 중…');

    async function create() {
      const project = JasoseoFile.toProject(current, { answers: current.answers, link: true });
      const p = normalizeProject(await api('POST', '/projects', project));
      if (!findProject(p.id)) S.projects.push(p);
      if (!root.isConnected) return renderNav();
      history.replaceState(null, '', '#/p/' + p.id);
      await route();
      toast('새 지원서를 추가했습니다.');
    }
    form.onsubmit = event => {
      event.preventDefault();
      if (reuse && !ProjectForms.validateDeadline(form)) return;
      if (reuse) preview();
      if (exporting) busy(saveFile, '저장 중…');
      else busy(create, '추가하는 중…');
    };
    preview();
  }

  return function renderTransfer() {
    const { mode, pid } = S.route;
    const main = $('#main');
    // 파일 선택 창·다른 앱에서 돌아왔을 때 가져온 파일과 작성 중인 양식을 유지한다.
    const existing = $('.xfer', main);
    if (existing?.dataset.address === location.hash) {
      existing.checkSource?.(findProject(pid));
      return;
    }
    const source = findProject(pid);
    if (mode !== 'import' && (!source || S.recoveryDrafts.has(pid))) {
      main.innerHTML = source
        ? `<div class="page">지원서의 임시본을 먼저 확인해 주세요. <a class="btn" href="#/p/${source.id}">지원서로</a></div>`
        : '<div class="page">지원서를 찾을 수 없습니다. <a class="btn" href="#/">홈으로</a></div>';
      return;
    }
    main.innerHTML = `<div class="xfer" data-address="${esc(location.hash)}">
      ${bar(mode, source?.id)}
      ${mode === 'import' ? '<input hidden type="file" accept=".jasoseo">' : ''}
      <div class="xfer-stage"></div>
    </div>`;
    const root = $('.xfer', main);
    if (mode === 'import') bindFile(root);
    else workspace(root, mode, structuredClone(source));
  };
})();
