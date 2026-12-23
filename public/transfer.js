'use strict';

// 내보내기·가져오기·양식 재사용은 모두 선택한 항목만 모은 한 건을 미리 본다.
const renderTransfer = (() => {
  const close = navSvg('<path d="m3.5 3.5 9 9m0-9-9 9"/>');
  const check = navSvg('<path d="m3 8 3.2 3.3L13 4.7"/>');
  const copy = navSvg('<path d="M9 2H6v9h7V5L10 2zM9.5 2v3H13M4 5H2.5v9h7v-1"/>');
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
      <h1><img class="logo" alt="" src="/icon.svg">${labels[mode]}</h1>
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
    const absent = '<small>없음</small>';
    return `<fieldset class="xfer-options"><legend>${importing ? '가져올 내용' : '포함할 내용'}</legend>
      <label><input type="checkbox" checked disabled>지원 정보와 문항</label>
      <label><input type="checkbox" checked disabled>분량 기준</label>
      <label><input type="checkbox" name="link" ${!p.url ? 'disabled' : importing ? '' : 'checked'}>지원 페이지 링크${p.url ? '' : absent}</label>
      <label><input type="checkbox" name="answers" ${canReadAnswers ? '' : 'disabled'}>작성한 답변${canReadAnswers ? '' : absent}</label>
    </fieldset>`;
  }

  function toolbar() {
    return `<header class="xfer-toolbar">
      <h2>미리보기</h2><span class="xfer-summary" role="status"></span>
      <button class="btn small xfer-page-check" type="button" hidden>쪽 나눔 확인</button>
      <div class="xfer-zoom" role="group" aria-label="미리보기 배율">
        <button type="button" aria-label="축소">−</button>
        <button type="button" aria-label="기본 배율로" title="기본 배율로">100%</button>
        <button type="button" aria-label="확대">+</button>
      </div>
    </header>`;
  }

  function zoom(root) {
    const buttons = $$('.xfer-zoom button', root);
    let scale = 100;
    buttons.forEach((button, i) => button.onclick = () => {
      scale = i === 1 ? 100 : scale + (i - 1) * 10;
      buttons[0].disabled = scale <= 70;
      buttons[2].disabled = scale >= 160;
      buttons[1].textContent = scale + '%';
      root.style.setProperty('--xfer-scale', scale / 100);
    });
  }

  // TXT에 사용하던 내보내기 번호는 실제 다운로드 때만 발급한다.
  async function record(source) {
    try {
      await requireSaved();
      return await api('POST', '/projects/' + source.id + '/exports', { updatedAt: source.updatedAt });
    } catch {
      return { exportedAt: Date.now() };
    }
  }

  function fileInfo(file, format, meta) {
    const d = new Date(meta.exportedAt);
    const date = [d.getFullYear(), pad(d.getMonth() + 1), pad(d.getDate())].join('');
    const time = [d.getHours(), d.getMinutes(), d.getSeconds()].map(pad).join('');
    const version = meta.version ? 'v' + String(meta.version).padStart(4, '0') : '임시';
    const name = file.project.name.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').slice(0, 90).trim();
    const stamp = `내보낸 시각 · ${d.toLocaleString('ko-KR', { timeZoneName: 'shortOffset' })}   내보내기 버전 · ${version}`;
    const filename = `${name}_${file.answers ? '답변포함' : '양식'}_${date}_${time}_${version}.${format}`;
    return { filename, stamp };
  }

  async function pdfBlob(file) {
    const response = await fetch('/api/project-pdf', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(file),
    });
    if (!response.ok || !response.headers.get('content-type')?.startsWith('application/pdf')) {
      throw new Error('PDF를 만들지 못했어요. 인쇄 화면에서 PDF로 저장할 수 있어요.');
    }
    return response.blob();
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

  function workspace(root, mode, source, incoming) {
    const stage = $('.xfer-stage', root);
    const exporting = mode === 'export', reuse = mode === 'reuse';
    const answerCount = source.questions.filter(q => q.content).length;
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
    const action = exporting ? NAV_I.download + '파일 내보내기'
      : reuse ? PLUS_I + '새 지원서 만들기' : PLUS_I + '새 지원서로 추가';
    stage.innerHTML = `<form class="np xfer-rail" autocomplete="off">
      <div class="xfer-settings">
        ${intro}
        ${reuse ? '' : options(source, !!incoming, answerCount > 0)}
        <p class="xfer-help">${help}</p>
        <p class="xfer-caution" hidden></p>
      </div>
      <footer>
        <div class="xfer-alert" role="alert"></div>
        <button type="button" class="btn xfer-print" hidden>인쇄 화면에서 PDF 저장</button>
        <button type="submit" class="btn primary">${action}</button>
        ${exporting ? `<a class="btn ghost xfer-copy" href="#/reuse/${source.id}">${copy}${labels.reuse}</a>` : ''}
      </footer>
    </form>
    <section class="xfer-preview" aria-label="지원서 미리보기">
      ${toolbar()}
      <div class="xfer-scroller" tabindex="0" aria-label="미리보기 본문">
        <div class="xfer-sheet"></div>
      </div>
    </section>`;

    const form = $('.xfer-rail', stage), sheet = $('.xfer-sheet', stage);
    const submit = $('button[type=submit]', form), error = $('.xfer-alert', form);
    const print = $('.xfer-print', form), pageCheck = $('.xfer-page-check', stage);
    const caution = $('.xfer-caution', form), summary = $('.xfer-summary', stage);
    const scroller = $('.xfer-scroller', stage);
    let current, blob, format;
    if (incoming) $('.xfer-input-file button', form).onclick = incoming.choose;
    if (reuse) ProjectForms.bindDeadline(form);
    zoom(stage);

    function selection() {
      if (reuse) {
        const { name, role, deadline, url } = ProjectForms.readProjectFields(form);
        return JasoseoFile.pack({ ...source, name, role, deadline, url }, { link: true });
      }
      return JasoseoFile.pack(source, { answers: fv(form, 'answers').checked, link: fv(form, 'link').checked });
    }

    function showText(stamp) {
      const text = TransferDocument.text(current, stamp, measure);
      sheet.innerHTML = '<pre class="xfer-paper xfer-text"></pre>';
      $('pre', sheet).textContent = text;
      return text;
    }

    function displayDocument() {
      $('.xfer-zoom', stage).hidden = false;
      pageCheck.textContent = '쪽 나눔 확인';
      scroller.hidden = false;
      $('iframe', stage)?.remove();
    }

    function preview() {
      displayDocument();
      print.hidden = true;
      error.textContent = '';
      blob = null;
      format = exporting ? fv(form, 'format').value : 'jasoseo';
      pageCheck.hidden = format !== 'pdf' || !navigator.pdfViewerEnabled;
      const answers = !reuse && fv(form, 'answers').checked;
      const link = !reuse && fv(form, 'link').checked;
      const fixed = JasoseoFile.repairs(source);
      const notes = [
        answers ? '작성한 답변이 파일에 포함돼요.' : '',
        link ? '<strong>개인 전용 주소가 아닌지 확인해 주세요.</strong>' : '',
        fixed.deadline ? '잘못 저장된 마감일은 빼고 내보내요.' : '',
        fixed.limit ? '최소가 최대보다 큰 분량은 최대만 표시해요.' : '',
      ].filter(Boolean);
      caution.hidden = !exporting || !notes.length;
      caution.innerHTML = notes.join(' ');
      summary.textContent = [
        `문항 ${source.questions.length}개`,
        answers ? `답변 ${answerCount}개 포함` : '양식만',
        link ? '링크 포함' : '',
      ].filter(Boolean).join(' · ');
      try {
        current = selection();
        if (format === 'txt') showText('내보낸 시각과 버전은 파일을 받을 때 표시됩니다.');
        else {
          sheet.innerHTML = TransferDocument.html(current);
          if (format === 'jasoseo') {
            const rule = TransferDocument.rule(current.project.defaultLimit);
            $('.xfer-paper', sheet).insertAdjacentHTML('beforeend', `<footer class="xfer-default">기본 분량 · ${esc(rule)}</footer>`);
          }
        }
      } catch (e) {
        current = null;
        sheet.replaceChildren();
        error.textContent = e.message;
      }
      submit.disabled = pageCheck.disabled = !current;
    }

    if (reuse) form.addEventListener('input', preview);
    else form.addEventListener('change', event => {
      // 답변 길이가 바뀌어도 화면 위쪽에서 읽던 문항을 놓치지 않는다.
      const reset = event.target.name === 'format';
      const top = scroller.getBoundingClientRect().top;
      const questions = !reset && scroller.scrollTop > 0 ? $$('.xfer-question', sheet) : [];
      const index = questions.findIndex(q => q.getBoundingClientRect().bottom > top);
      const offset = index < 0 ? -1 : top - questions[index].getBoundingClientRect().top;
      preview();
      if (reset) scroller.scrollTo(0, 0);
      else if (offset >= 0) {
        const after = $$('.xfer-question', sheet)[index]?.getBoundingClientRect();
        if (after) scroller.scrollTop += after.top - top + (offset < after.height ? offset : 0);
      }
      $('.xfer-paper', sheet)?.classList.add('xfer-refresh');
    });
    print.onclick = () => { displayDocument(); window.print(); };

    // 이미 확인한 PDF는 다시 만들지 않고 동일한 바이트를 내려받는다.
    async function pdf() {
      try { return blob ??= await pdfBlob(current); }
      catch (e) { print.hidden = false; throw e; }
    }
    async function busy(work, label) {
      if (root.inert || !current || !root.isConnected) return;
      root.inert = true;
      error.textContent = '';
      submit.textContent = label;
      try { await work(); }
      catch (e) { error.textContent = e.message; }
      finally { root.inert = false; submit.innerHTML = action; }
    }

    pageCheck.onclick = () => {
      if ($('iframe', stage)) return displayDocument();
      busy(async () => {
        const result = await pdf();
        if (!root.isConnected) return;
        const view = document.createElement('iframe');
        view.title = 'PDF 인쇄본 미리보기';
        const url = URL.createObjectURL(result);
        view.src = url + '#view=FitH&navpanes=0';
        view.onload = () => URL.revokeObjectURL(url);
        scroller.hidden = true;
        $('.xfer-zoom', stage).hidden = true;
        pageCheck.textContent = '문서 보기';
        $('.xfer-preview', stage).append(view);
      }, 'PDF 만드는 중…');
    };

    async function saveFile() {
      const result = format === 'pdf' ? await pdf() : null;
      if (!root.isConnected) return;
      const meta = await record(source);
      if (!root.isConnected) return;
      const { filename, stamp } = fileInfo(current, format, meta);
      if (format === 'txt') download(filename, showText(stamp));
      else if (format === 'pdf') download(filename, result, 'application/pdf');
      else download(filename, JSON.stringify(current, null, 2), 'application/json;charset=utf-8');
      if (!meta.version) toast('저장 상태를 확인할 수 없어 번호 없이 임시 사본을 내보냈습니다.', 'error');
      else toast(filename + ' 파일을 내보냈습니다.');
    }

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
      if (exporting) busy(saveFile, format === 'pdf' ? 'PDF 만드는 중…' : '내보내는 중…');
      else busy(create, '추가하는 중…');
    };
    preview();
  }

  return function renderTransfer() {
    const { mode, pid } = S.route;
    const main = $('#main');
    // 파일 선택 창·다른 앱에서 돌아왔을 때 가져온 파일과 작성 중인 양식을 유지한다.
    if ($('.xfer', main)?.dataset.address === location.hash) return;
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
