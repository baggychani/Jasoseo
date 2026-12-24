'use strict';

// 체크박스 선택과 관계없이 마지막으로 열어 본 항목만 오른쪽에 보여 준다.
const TrashPreview = (() => {
  const eye = navSvg('<path d="M1 8q7-10 14 0Q8 18 1 8Z"/><circle cx="8" cy="8" r="2.2"/>');
  const expand = navSvg('<path d="M2 6V2h4m4 0h4v4m0 4v4h-4M6 14H2v-4"/>');
  const types = { project: '지원서', spec: '자격·스펙', material: '소재', file: '파일' };
  const header = label => `<header class="tr-preview-head">${eye}<h2>미리보기</h2>${label ? `<span>${esc(label)}</span>` : ''}</header>`;
  const skeleton = (loading = false) => `<div class="tr-skeleton${loading ? ' loading-item late' : ''}">
    <div class="tr-paper" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i><i></i><i></i></div>
    <span>${loading ? '불러오는 중…' : '목록에서 제목을 눌러 보세요'}</span></div>`;
  const empty = () => header('') + skeleton();

  function fields(item, definitions) {
    const rows = definitions.filter(([key]) => item[key]).map(([key, label]) =>
      `<dt>${esc(label)}</dt><dd>${esc(item[key])}</dd>`);
    return rows.length ? `<dl class="tr-fields">${rows.join('')}</dl>` : '';
  }

  function notes(item, definitions, files) {
    return definitions.filter(([key]) => item[key]).map(([key, label]) =>
      `<section class="tr-paragraph"><h4>${esc(label)}</h4><div>${NoteEditor.html(item[key], item[key + 'Rich'], files)}</div></section>`).join('');
  }

  function materialBody(m) {
    const tags = (m.tags || []).map(t => `<span>#${esc(t)}</span>`).join('');
    return (tags && `<div class="tr-tags">${tags}</div>`) +
      fields(m, [['period', '시기'], ['role', '역할']]) + notes(m, [['notes', '글'], ...MAT_FIELDS], MaterialFiles.of(m));
  }

  function specBody(spec) {
    const data = spec.noExpiry ? { ...spec, expires: '만료 없음' } : spec;
    return fields(data, specKind(spec).fields.filter(([key]) => key !== 'name')) + notes(spec, [['notes', '메모']]);
  }

  function projectBody(item, project) {
    const intro = [item.role, project.deadline && `${fmtDeadline(project.deadline)} 마감`].filter(Boolean).join(' · ');
    return (intro && `<p class="tr-meta">${esc(intro)}</p>`) +
      project.questions.map((q, i) => `<section class="tr-paragraph">
        <h4><span>${pad(i + 1)}</span> ${esc(q.title || '자기소개서')}</h4>
        ${q.prompt ? `<p class="tr-prompt">${esc(q.prompt)}</p>` : ''}
        <div>${esc(q.content) || '<span class="muted">작성한 답변이 없습니다.</span>'}</div>
      </section>`).join('') + notes(project, [['memo', '지원서 메모']]);
  }

  function showFile(container, file) {
    const { name, url } = file;
    if (!VIEW_EXT.test(name)) {
      container.innerHTML = `<div class="tr-unsupported"><span class="fc-ext">${esc(fileExt(name))}</span>
        <b>${esc(name)}</b><span>복구 후 원래 프로그램에서 열 수 있습니다.</span></div>`;
      return;
    }
    container.innerHTML = `<div class="tr-media fm-body">${SpecFiles.viewerBody(url, name)}</div>
      <div class="tr-media-foot"><span>${esc(fileExt(name))} · ${fmtSize(file.size)}</span>
      <button type="button" class="btn small ghost">${expand} 크게 보기</button></div>`;
    const image = $('.fm-media img', container);
    if (image) image.onerror = () => {
      image.parentElement.textContent = '이미지를 열 수 없습니다.';
    };
    $('.tr-media-foot button', container).onclick = () => {
      openModal(`<div class="fmodal"><div class="fm-head">
        <span class="fm-name">${esc(name)}</span>
        <button class="icon-btn" data-act="modal-close" aria-label="닫기">✕</button>
        </div><div class="fm-body">${SpecFiles.viewerBody(url, name)}</div></div>`);
    };
  }

  function attach(article, files, body) {
    const content = document.createElement('div');
    content.className = 'tr-content';
    const choices = files.slice();
    if (body) choices.unshift({ name: '지원서 본문', body });
    if (choices.length > 1) {
      const picker = document.createElement('select');
      picker.setAttribute('aria-label', '미리 볼 문서');
      choices.forEach((f, i) => picker.add(new Option(f.name, String(i))));
      picker.onchange = () => display(choices[picker.selectedIndex]);
      article.append(picker);
    } else {
      const title = document.createElement('div');
      title.className = 'tr-filename';
      title.textContent = files[0].name;
      article.append(title);
    }
    article.append(content);
    function display(choice) {
      if (choice.body) content.innerHTML = choice.body;
      else showFile(content, choice);
    }
    display(choices[0]);
  }

  async function show(pane, kind, item) {
    const title = item.name || (kind === 'material' ? materialName(item.material) : '이름 없는 항목');
    pane.innerHTML = header(kind === 'spec' ? specKind(item.spec).label : types[kind]) +
      `<article class="tr-document"><h3>${esc(title)}</h3></article>`;
    const article = $('article', pane);
    if (kind === 'material') {
      article.insertAdjacentHTML('beforeend', materialBody(item.material));
      return;
    }
    if (kind === 'file') {
      if (item.project) article.insertAdjacentHTML('beforeend', `<p class="tr-meta">${esc(item.project)}</p>`);
      const file = document.createElement('div');
      file.className = 'tr-content';
      article.append(file);
      const url = '/api/trash/files/' + encodeURIComponent(item.key);
      showFile(file, { ...item, url });
      const save = document.createElement('a');
      save.href = url + '?download=1';
      save.download = item.name;
      save.className = 'btn small';
      save.textContent = '원본 파일 저장';
      file.append(save);
      return;
    }
    const spec = kind === 'spec';
    if (spec) article.insertAdjacentHTML('beforeend', specBody(item.spec));
    const base = `/${kind}s/${encodeURIComponent(spec ? item.spec.id : item.id)}/files`;
    article.insertAdjacentHTML('beforeend', skeleton(true));
    try {
      const [project, files] = await Promise.all([
        spec ? null : api('GET', '/trash/project?key=' + encodeURIComponent(item.key)),
        api('GET', base).catch(() => null),
      ]);
      // 빠르게 다른 행으로 이동한 경우 앞선 응답을 버린다.
      if (!article.isConnected) return;
      $('.tr-skeleton', article).remove();
      const body = project && projectBody(item, project);
      if (files?.length) {
        files.sort((a, b) => Number(VIEW_EXT.test(b.name)) - Number(VIEW_EXT.test(a.name)));
        const docs = files.map(f => ({ ...f, url: '/api' + base + '/' + encodeURIComponent(f.name) }));
        attach(article, docs, body);
      } else {
        if (body) article.insertAdjacentHTML('beforeend', body);
        if (!files) article.insertAdjacentHTML('beforeend', '<p class="muted small">첨부파일 목록을 불러오지 못했습니다.</p>');
      }
    } catch (e) {
      if (!article.isConnected) return;
      $('.tr-skeleton', article)?.remove();
      article.append('미리보기를 열 수 없습니다. ' + e.message);
    }
  }

  return { empty, show };
})();
