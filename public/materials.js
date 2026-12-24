'use strict';

// 소재 창고와 문항의 소재 탭. 자격·스펙도 같은 메모 편집기를 쓴다.
const { renderMaterials, renderMatTab, materialCount, materialSaved, materialName, MaterialFiles, MAT_FIELDS, mountListNote } = (() => {
  function materialCount() {
    const q = curQuestion();
    return q ? q.materialIds.filter(id => S.materials.some(m => m.id === id)).length : 0;
  }

  // 제목은 비워 둬도 된다. 그때는 글의 첫 줄로 부른다.
  function materialName(m) {
    if (m.title?.trim()) return m.title;
    const first = NoteEditor.withoutEmbeds([m.notes, ...MAT_FIELDS.map(([k]) => m[k])].join('\n')).split('\n')
      .map(line => line.replace(/^\s*- /, '').trim()).find(Boolean);
    return first ? first.slice(0, 40) : '제목 없는 소재';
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
    $('#side-mat-search', body).addEventListener('input', e => {
      S.sideMatQuery = e.target.value;
      renderSideMatList();
    });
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
            <div class="smat-title">${esc(materialName(m))}</div>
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

  // 예전 입력 화면에서 나눠 쓰던 칸. 새 소재는 notes 하나에 쓰고, 이 칸들은 내용이 있는 소재에서만 보인다.
  const MAT_FIELDS = [
    ['situation', '상황 · 배경'],
    ['action', '내가 한 일'],
    ['result', '결과 · 수치'],
    ['lesson', '배운 점 · 연결 가치관'],
  ];

  // 편집 화면 옆 패널용: 메모를 맨 위에 크게
  function matFieldsView(m) {
    const rows = [['notes', '자유 메모'], ...MAT_FIELDS].filter(([k]) => m[k])
      .map(([k, label]) => `<div class="mf ${k === 'notes' ? 'mf-notes' : ''}">${k === 'notes' ? '' : `<div class="mf-l">${label}</div>`}<div class="mf-v">${NoteEditor.html(m[k], m[k + 'Rich'], MaterialFiles.of(m))}</div></div>`);
    return rows.join('') || '<p class="muted small">내용이 비어 있습니다.</p>';
  }


  // ---------- 소재 창고 화면 ----------
  function renderMaterials() {
    const mid = S.route.mid;
    const listTop = $('.mats-list')?.scrollTop || 0; // 소재를 고를 때마다 목록이 맨 위로 돌아가지 않게
    $('#main').innerHTML = `
    <div class="mats">
      <div class="mats-list">
        <div class="mats-head">
          <h1>소재 창고</h1>
          <button class="btn primary small add-btn" data-act="new-material">${PLUS_I}추가</button>
        </div>
        ${listRecoveryButton('materials')}
        <input id="mat-search" type="search" placeholder="제목, 내용, 태그 검색" value="${esc(S.matFilter.q)}">
        <div class="chips tag-row"></div>
        <div id="mat-cards"></div>
      </div>
      <div class="mats-detail" id="mat-detail"></div>
    </div>`;
    $('#mat-search').addEventListener('input', e => {
      S.matFilter.q = e.target.value;
      renderMatCards();
    });
    $('#mat-detail').addEventListener('input', editMaterialField);
    // 태그 칸에서 바로 다른 버튼을 누를 수 있으니, 그 클릭이 끝난 뒤에 태그와 소재 목록을 바꾼다.
    $('#mat-detail').addEventListener('change', e => { if (e.target.dataset.mbind === 'tags') setTimeout(() => { renderMatTags(); renderMatCards(); }, 300); });
    renderMatTags();
    renderMatCards();
    $('.mats-list').scrollTop = listTop;
    renderMatDetail(mid);
    if (mid && mid === createdId) {
      $('#mat-detail .mat-form')?.classList.add('new-record');
    }
    createdId = null;
  }

  function renderMatTags() {
    const row = $('.tag-row');
    if (!row) return;
    const tags = [...new Set(S.materials.flatMap((m) => m.tags || []))].sort((a, b) => a.localeCompare(b, 'ko'));
    if (S.matFilter.tag && !tags.includes(S.matFilter.tag)) S.matFilter.tag = '';
    row.hidden = !tags.length;
    row.innerHTML = ['', ...tags].map((t) => `<button class="chip ${S.matFilter.tag === t ? 'active' : ''}" data-act="mat-tag" data-tag="${esc(t)}">${t ? '#' + esc(t) : '전체'}</button>`).join('');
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
    const meta = [m.period, m.role].filter(Boolean).join(' · ');
    const notes = NoteEditor.withoutEmbeds(m.notes).trim();
    const snip = m.title?.trim() ? notes : notes.split('\n').slice(1).join('\n').trim(); // 제목으로 쓴 첫 줄은 뺀다
    const tags = (m.tags || []).map((t) => '#' + esc(t)).join(' ');
    return `<a class="mcard ${S.route.mid === m.id ? 'active' : ''}" href="#/materials/${m.id}" data-mid="${m.id}">
      <span class="mc-title">${esc(materialName(m))}</span>
      ${meta ? `<span class="mc-meta">${esc(meta)}</span>` : ''}
      ${snip ? `<span class="mc-snip">${esc(snip.slice(0, 120))}</span>` : ''}
      ${tags || n ? `<span class="mc-foot"><span class="mc-tags">${tags}</span>${n ? `<span class="mc-use">${n}곳 사용</span>` : ''}</span>` : ''}
    </a>`;
  }

  // 소재·스펙에 같은 메모 편집기를 쓴다. 기존 키의 평문은 검색·AI·CSV에서 그대로 읽는다.
  function mountListNote(host, item, key, commit, files) {
    const label = host.parentElement.querySelector('.f-label'); // 이름표 없이 쓰는 칸은 data-label로 부른다
    const richKey = key + 'Rich';
    const editor = NoteEditor.mount(host, {
      text: item[key], rich: item[richKey], label: label ? label.textContent : host.dataset.label, placeholder: host.dataset.placeholder, files,
      onChange({ text, rich }) {
        if (!host.isConnected) return;
        item[key] = text;
        if (text) item[richKey] = rich;
        else delete item[richKey];
        commit(item);
      },
    });
    label?.addEventListener('click', () => editor.focus());
    return editor;
  }

  function editMaterialField(e) {
    const el = e.target;
    const key = el.dataset.mbind;
    if (!key || el.tagName !== 'INPUT') return;
    const item = S.materials.find(x => x.id === S.route.mid) || LibraryDrafts.get(S.route.mid);
    if (!item) return;
    if (key === 'tags') item.tags = el.value.split(/[,，#]/).map(s => s.trim()).filter(Boolean);
    else item[key] = el.value;
    commitMaterialEdit(item);
  }

  function commitMaterialEdit(m) {
    m.updatedAt = Date.now();
    if (m.draft) return LibraryDrafts.update(m, matHasContent(m));
    const card = $(`.mcard[data-mid="${m.id}"]`);
    if (card) { const tmp = document.createElement('div'); tmp.innerHTML = matCardHtml(m); card.replaceWith(tmp.firstElementChild); }
    markMatDirty();
  }

  function renderMatDetail(mid) {
    const el = $('#mat-detail');
    const m = S.materials.find((x) => x.id === mid) || LibraryDrafts.get(mid);
    if (!m) {
      el.innerHTML = matOverviewHtml();
      return;
    }
    // 제목과 글만 둔다. 예전 칸은 내용이 있을 때만 이어서 보여 주고, 저장된 값은 옮기거나 합치지 않는다.
    const old = MAT_FIELDS.filter(([k]) => m[k]);
    const meta = [['period', '시기'], ['role', '소속 · 역할']].filter(([k]) => m[k]);
    el.innerHTML = `
      <div class="mat-form mat-sheet ${old.length ? 'has-parts' : ''}">
        <input class="mat-title" data-mbind="title" aria-label="제목" placeholder="제목" value="${esc(m.title)}" autocomplete="off">
        <div class="mat-line">
          ${meta.map(([k, label]) => `<input data-mbind="${k}" aria-label="${label}" title="${label}" placeholder="${label}" value="${esc(m[k])}" autocomplete="off">`).join('')}
          <input class="mat-tags" data-mbind="tags" aria-label="태그" placeholder="#태그" value="${esc((m.tags || []).map((t) => '#' + t).join(' '))}" autocomplete="off">
        </div>
        <section class="mat-part mat-notes">
          <div class="library-note" data-mbind="notes" data-label="내용" data-placeholder="무슨 일이 있었고, 무엇을 했고, 어떻게 됐나요?"></div>
        </section>
        ${old.map(([k, label]) => `<section class="mat-part">
          <h4 class="f-label">${label}</h4><div class="library-note" data-mbind="${k}"></div>
        </section>`).join('')}
        <div id="mat-foot"></div>
      </div>`;
    const editors = $$('.library-note[data-mbind]', el).map(host => mountListNote(host, m, host.dataset.mbind, commitMaterialEdit, MaterialFiles.of(m)));
    MaterialFiles.watch(m, editors);
    $('.mat-title', el).addEventListener('keydown', e => {
      if (e.key !== 'Enter' || e.isComposing) return;
      e.preventDefault();
      editors[0].focus();
    });
    renderMatFoot(m);
  }

  // ---------- 글에 넣는 사진과 파일 (files/mat_<id>/) ----------
  const MaterialFiles = (() => {
    const LIMIT = 200 * 1024 * 1024;
    let open = null; // 지금 연 소재와 마지막으로 쓰던 칸, 여는 동안 글에 있었던 파일 이름
    let picker;
    const base = id => `/materials/${encodeURIComponent(id)}/files`;
    const of = m => ({ url: name => `/api${base(m.id)}/${encodeURIComponent(name)}`, pick, add });
    const current = () => open && open.editor.host.isConnected ? open : null;

    const namesIn = m => ['notes', ...MAT_FIELDS.map(([k]) => k)].flatMap(k => NoteEditor.embedNames(m[k]));

    function watch(item, editors) {
      const before = open?.item.id === item.id ? open.names : [];
      open = { item, editor: editors[0], names: new Set([...before, ...namesIn(item)]) };
      for (const editor of editors) editor.host.addEventListener('focusin', () => { open.editor = editor; });
    }

    // 글에서 뺀 사진은 실행 취소로 되돌릴 수 있으므로, 그 소재를 떠날 때 휴지통으로 보낸다.
    async function leave() {
      if (!open || location.hash === '#/materials/' + open.item.id) return;
      const { item: { id }, names } = open;
      open = null;
      const live = S.materials.find(x => x.id === id);
      if (!live) return;
      const used = new Set(namesIn(live)), gone = [...names].filter(name => !used.has(name));
      if (!gone.length) return;
      await saveList('materials');
      if (!S.matDirty && !S.conflict) await api('POST', '/materials/tidy', { id, names: gone });
    }

    // 창을 바로 닫았거나 예전 버전에서 뺀 것은 앱을 열 때 한 번 살핀다.
    async function tidy() {
      await requireSaved();
      await api('POST', '/materials/tidy', {});
    }

    function pick(kind) {
      if (!picker) {
        picker = Object.assign(document.createElement('input'), { type: 'file', multiple: true, hidden: true });
        picker.addEventListener('change', () => { add([...picker.files]); picker.value = ''; });
        document.body.append(picker);
      }
      picker.accept = kind === 'photo' ? '.png,.jpg,.jpeg,.gif,.webp,.bmp' : '';
      picker.click();
    }

    async function add(fileList) {
      const at = current(), files = [...fileList].filter(f => f.size > 0 || f.type);
      if (!at || !files.length) return;
      const { item, editor } = at, { mbind: key } = editor.host.dataset, names = [];
      try { await LibraryDrafts.ensure(item); }
      catch (e) { return toast('파일을 넣지 못했습니다. ' + e.message, 'error'); }
      for (const f of files) {
        if (f.size > LIMIT) { toast(`${f.name}: 200MB가 넘어서 넣지 못했습니다`, 'error'); continue; }
        // 화면을 캡처해 붙여 넣은 그림은 모두 image.png로 온다.
        const name = /^image\.png$/i.test(f.name) ? '붙여 넣은 사진.png' : f.name;
        const wait = setTimeout(toast, 400, `올리는 중… ${name}`);
        try { names.push((await api('POST', `${base(item.id)}?name=${encodeURIComponent(name)}`, f)).name); }
        catch (e) {
          toast(`${name}: 넣지 못했습니다. ${e.message}`, 'error');
          if (e.status === 423) break;
        } finally { clearTimeout(wait); }
      }
      if (!names.length) return;
      if (open?.item.id === item.id) for (const name of names) open.names.add(name);
      if (editor.host.isConnected) return editor.insertFiles(names);
      // 올리는 사이 다른 화면으로 옮겼으면 글 끝에 붙인다.
      const live = S.materials.find(x => x.id === item.id);
      if (!live) return;
      const next = NoteEditor.append(live[key], live[key + 'Rich'], names);
      live[key] = next.text;
      live[key + 'Rich'] = next.rich;
      commitMaterialEdit(live);
      if (S.route.view === 'materials' && S.route.mid === live.id) renderMatDetail(live.id);
    }

    function show({ name, src }) {
      if (!VIEW_EXT.test(name)) {
        api('POST', src.replace(/^\/api/, '') + '/open', {}).catch(e => toast('열지 못했습니다: ' + e.message, 'error'));
        return;
      }
      openModal(`<div class="fmodal"><div class="fm-head">
        <span class="fm-name">${esc(name)}</span>
        <button class="icon-btn" data-act="modal-close" aria-label="닫기">✕</button>
        </div><div class="fm-body">${SpecFiles.viewerBody(src, name)}</div></div>`, { wide: true });
    }

    return { of, watch, leave, tidy, add, show, current };
  })();

  // 편집 중인 사진은 버튼으로, 파일과 읽기 화면의 사진은 바로 눌러서 연다.
  document.addEventListener('click', e => {
    const node = e.target.closest?.('.note-embed');
    if (!node || e.target.closest('[data-embed="remove"]')) return;
    if (e.target.closest('[data-embed="open"], .note-chip') || (e.target.tagName === 'IMG' && !node.closest('[contenteditable="true"]'))) MaterialFiles.show(node.dataset);
  });
  document.addEventListener('dblclick', e => {
    if (e.target.tagName === 'IMG' && e.target.closest('[contenteditable="true"] .note-embed')) MaterialFiles.show(e.target.closest('.note-embed').dataset);
  });
  document.addEventListener('error', e => { e.target.closest?.('.note-photo')?.classList.add('is-missing'); }, true);

  function renderMatFoot(m) {
    const el = $('#mat-foot');
    if (!el) return;
    if (m.draft) {
      el.innerHTML = LibraryDrafts.notice(m);
      return;
    }
    const uses = materialUsage(m.id);
    el.innerHTML = `
      ${uses.length ? `<div class="mat-uses">
        <h4>사용한 곳</h4>
        <ul class="plain-list">${uses.map((u) => `<li><a href="#/p/${u.p.id}/${u.q.id}"><span class="pl-main">${u.i + 1}. ${esc(u.q.title)}</span><span class="pl-sub">${esc(u.p.name)}</span></a></li>`).join('')}</ul>
      </div>` : ''}
      <div class="mat-foot">
        <span class="muted small">최근 수정 ${fmtTime(m.updatedAt)}</span>
        ${deleteButton('delete-material', '소재 삭제', { data: { mid: m.id }, hint: uses.length ? `${uses.length}개 문항의 연결도 해제합니다` : '휴지통으로 이동합니다' })}
      </div>`;
  }

  // 새 소재가 처음 저장되거나 저장에 실패했을 때. 쓰는 중이므로 입력칸은 다시 그리지 않는다.
  function materialSaved(m) {
    if (S.route.view !== 'materials') return;
    renderMatTags();
    renderMatCards();
    if (S.route.mid === m.id) renderMatFoot(m);
    else if (!S.route.mid) renderMatDetail();
  }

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
      ${emptyArt('materials')}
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

  let createdId;
  function newMaterial(linkToCurrent) {
    const m = { id: uid(), title: '', period: '', role: '', tags: [], situation: '', action: '', result: '', lesson: '', notes: '', createdAt: Date.now(), updatedAt: Date.now() };
    createdId = m.id;
    S.matFilter.q = '';
    S.matFilter.tag = '';
    const p = linkToCurrent && curProject(), q = linkToCurrent && curQuestion();
    LibraryDrafts.start('materials', m, q ? { pid: p.id, qid: q.id } : undefined);
    location.hash = `#/materials/${m.id}`;
    setTimeout(() => $('.mat-title')?.focus(), 30);
  }


  Object.assign(ACTIONS, {
    'toggle-mat': (el) => {
      const p = curProject(), q = curQuestion();
      const mid = el.dataset.mid;
      q.materialIds = q.materialIds.includes(mid) ? q.materialIds.filter((x) => x !== mid) : [...q.materialIds, mid];
      markDirty(p);
      renderSideMatList();
      const badge = $('.tab[data-tab="mat"] .tab-count');
      const count = materialCount();
      if (badge) badge.textContent = count ? fmt(count) : '';
    },
    'new-material': (el) => newMaterial(el.dataset.link === '1'),

    'mat-tag': (el) => { S.matFilter.tag = el.dataset.tag; renderMaterials(); },
    'delete-material': async (el) => {
      const m = S.materials.find(x => x.id === el.dataset.mid);
      if (!m) return;
      await saveList('materials');
      if (!el.isConnected || !S.materials.includes(m)) return;
      if (S.matDirty || S.conflict) throw new Error('소재의 저장 상태를 확인해 주세요.');
      // 문항에는 ID만 남긴다. 보이는 연결은 현재 목록으로 걸러지며 복구하면 다시 나타난다.
      const index = S.materials.indexOf(m);
      S.materials.splice(index, 1);
      markMatDirty();
      await saveList('materials');
      if (S.matDirty || S.conflict) {
        if (!S.materials.some(x => x.id === m.id)) {
          S.materials.splice(index, 0, m);
          markMatDirty();
        }
        throw new Error('소재 삭제를 저장하지 못했습니다.');
      }
      if (S.route.mid === m.id) location.hash = '#/materials';
    },
  });

  return { renderMaterials, renderMatTab, materialCount, materialSaved, materialName, MaterialFiles, MAT_FIELDS, mountListNote };
})();
