'use strict';

async function requestTrashSelection(action, items) {
  if (S.serverRevision >= 7) return api('POST', `/trash/${action}-batch`, { items });

  // 화면만 갱신된 이전 서버에서는 처음부터 개별 API를 쓴다.
  // 응답이 끊긴 일괄 삭제를 재시도하거나 휴지통 전체를 비우지 않는다.
  const result = { removed: 0, restored: [], failed: [] };
  if (action === 'restore') items.sort((a, b) => (a.kind === 'file') - (b.kind === 'file'));
  for (const item of items) {
    try {
      const data = await api('POST', `/trash/${action}`, item);
      if (action === 'restore') result.restored.push({ ...item, ...data });
      else result.removed++;
    } catch (e) {
      result.failed.push({ ...item, error: e.message });
    }
  }
  return result;
}

// 휴지통 화면과 복원·삭제·일괄 선택·보관 기간 처리
const renderTrash = (() => {
  const selected = new Set(); // `${kind}\0${key}`
  let previewId = null;
  let lastAnchor = null;
  let shiftPressed = false;

  const itemId = (kind, key) => `${kind}\0${key}`;
  function parseId(id) {
    const i = id.indexOf('\0');
    return { kind: id.slice(0, i), key: id.slice(i + 1) };
  }
  function renderTrash() {
    // 기기 연동으로 새로 그릴 때는 화면을 비우지 않고 목록만 바꾼다.
    if (!prepared && $('.page.trash')) return void loadTrash();
    selected.clear();
    previewId = null;
    lastAnchor = null;
    const days = [7, 30, 90, 365];
    if (S.trashDays > 0 && !days.includes(S.trashDays)) days.push(S.trashDays), days.sort((a, b) => a - b);
    $('#main').innerHTML = `
    <div class="page trash">
      <header class="page-head">
        <h1>휴지통</h1>
        <span class="grow"></span>
        <label class="trash-set"><span>보관 기간</span>
          <select data-change="trash-days">${days.map(d => opt(d, `${d}일`, S.trashDays)).join('')}${opt(0, '무기한', S.trashDays)}</select>
        </label>
        ${deleteButton('trash-empty', '휴지통 비우기', { disabled: true, hint: '모든 항목과 이 브라우저의 해당 지원서 AI 대화를 영구 삭제합니다' })}
      </header>
      <div class="trash-columns">
      <div class="trash-items">
      <div class="trash-bulk" id="trash-bulk">
        <label class="trash-all">
          <input type="checkbox" id="trash-select-all" disabled>
          <span>전체 선택</span>
        </label>
        <span class="trash-sel-count muted small" id="trash-sel-count"></span>
        <span class="grow"></span>
        <button type="button" class="btn ghost small" data-act="trash-clear-sel" hidden>선택 해제</button>
        <button type="button" class="btn small primary" data-act="trash-restore-selected" hidden>선택 복구</button>
        ${deleteButton('trash-purge-selected', '선택 삭제', { disabled: true, hint: '선택 항목과 이 브라우저의 해당 지원서 AI 대화를 영구 삭제합니다' })}
      </div>
      <div id="trash-list"><div class="trash-loading" role="status" aria-label="불러오는 중"></div></div>
      </div>
      <aside id="trash-preview" aria-label="휴지통 미리보기">${TrashPreview.empty()}</aside>
      </div>
    </div>`;
    $('[data-change="trash-days"]').addEventListener('change', changeRetention);
    $('#trash-select-all').addEventListener('change', onSelectAll);
    const listEl = $('#trash-list');
    listEl.addEventListener('pointerdown', (e) => {
      if (e.target.closest('.tr-check')) shiftPressed = e.shiftKey;
    });
    listEl.addEventListener('click', onListClick);
    listEl.addEventListener('change', onListChange);
    const read = prepared ?? undefined;
    prepared = null;
    loadTrash(false, read);
  }

  function onSelectAll(e) {
    const boxes = $$('#trash-list .tr-check');
    const checked = e.target.checked;
    for (const box of boxes) {
      box.checked = checked;
      const id = itemId(box.dataset.kind, box.dataset.key);
      if (checked) selected.add(id);
      else selected.delete(id);
    }
    lastAnchor = null;
    syncSelectionUI();
  }

  function onListChange(e) {
    const secBox = e.target.closest('.tr-sec-all');
    if (!secBox) return;
    const sec = secBox.closest('.trash-sec');
    const checked = secBox.checked;
    for (const box of $$('.tr-check', sec)) {
      box.checked = checked;
      const id = itemId(box.dataset.kind, box.dataset.key);
      if (checked) selected.add(id);
      else selected.delete(id);
    }
    lastAnchor = null;
    syncSelectionUI();
  }

  function onListClick(e) {
    const box = e.target.closest('.tr-check');
    if (!box) {
      const row = e.target.closest('.trow');
      if (!row || e.target.closest('[data-act]')) return;
      const { kind, key } = $('.tr-check', row).dataset;
      const item = S.trash[kind + 's'].find(x => x.key === key);
      if (!item) return;
      previewId = itemId(kind, key);
      for (const btn of $$('#trash-list .tr-main')) btn.setAttribute('aria-pressed', String(row.contains(btn)));
      const pane = $('#trash-preview');
      TrashPreview.show(pane, kind, item);
      if (pane.getBoundingClientRect().top >= row.closest('.trash-items').getBoundingClientRect().bottom) {
        pane.scrollIntoView({ block: 'nearest' });
      }
      return;
    }
    const boxes = $$('#trash-list .tr-check');
    const idx = boxes.indexOf(box);
    if (idx < 0) return;
    const checked = box.checked;
    const useShift = e.shiftKey || shiftPressed;
    shiftPressed = false;
    if (useShift && lastAnchor !== null && lastAnchor >= 0 && lastAnchor < boxes.length) {
      const from = Math.min(lastAnchor, idx);
      const to = Math.max(lastAnchor, idx);
      for (let i = from; i <= to; i++) {
        const b = boxes[i];
        b.checked = checked;
        const id = itemId(b.dataset.kind, b.dataset.key);
        if (checked) selected.add(id);
        else selected.delete(id);
      }
    } else {
      const id = itemId(box.dataset.kind, box.dataset.key);
      if (checked) selected.add(id);
      else selected.delete(id);
    }
    lastAnchor = idx;
    syncSelectionUI();
  }

  function syncSelectionUI() {
    const listEl = $('#trash-list');
    if (!listEl) return;
    const boxes = $$('.tr-check', listEl);
    const total = boxes.length;
    let count = 0;
    for (const box of boxes) {
      const on = selected.has(itemId(box.dataset.kind, box.dataset.key));
      box.checked = on;
      box.closest('.trow')?.classList.toggle('selected', on);
      if (on) count++;
    }
    for (const sec of $$('.trash-sec', listEl)) {
      const secAll = $('.tr-sec-all', sec);
      if (!secAll) continue;
      const secBoxes = $$('.tr-check', sec);
      const secCount = secBoxes.filter((b) => b.checked).length;
      secAll.checked = secBoxes.length > 0 && secCount === secBoxes.length;
      secAll.indeterminate = secCount > 0 && secCount < secBoxes.length;
    }
    const allBox = $('#trash-select-all');
    if (allBox) {
      allBox.disabled = total === 0;
      allBox.checked = total > 0 && count === total;
      allBox.indeterminate = count > 0 && count < total;
    }
    const countEl = $('#trash-sel-count');
    if (countEl) countEl.textContent = count > 0 ? `${count}개 선택됨` : `총 ${total}개`;
    const clearBtn = $('[data-act="trash-clear-sel"]');
    if (clearBtn) clearBtn.hidden = count === 0;
    const restoreBtn = $('[data-act="trash-restore-selected"]');
    if (restoreBtn) {
      restoreBtn.disabled = false;
      restoreBtn.hidden = count === 0;
    }
    const purgeBtn = $('[data-act="trash-purge-selected"]');
    purgeBtn.disabled = purgeBtn.hidden = count === 0;
    $('.trash-items').classList.toggle('selecting', count > 0);
    const empty = $('[data-act="trash-empty"]');
    empty.dataset.holdDisabled = total ? '0' : '1';
    empty.disabled = !total || empty.hasAttribute('aria-busy');
  }

  async function changeRetention(e) {
    const select = e.target, days = Number(select.value);
    select.disabled = true;
    try {
      const save = confirmation => api('PUT', '/trash/settings', { days, confirmation });
      try { await save(); }
      catch (error) {
        const info = error.data?.retention;
        if (!info) throw error;
        const message = info.count ? '지금 ' + info.count + '개 항목이 영구 삭제됩니다.' : '현재 바로 삭제될 항목은 없습니다.';
        if (!select.isConnected || !confirm('보관 기간을 ' + days + '일로 줄일까요?\n' + message)) return;
        await save(info);
      }
      S.trashDays = days;
      toast(days ? days + '일 지난 항목은 완전히 지웁니다' : '자동으로 지우지 않습니다');
      await loadTrash();
    } catch (err) {
      toast('바꾸지 못했습니다: ' + err.message, 'error');
    } finally {
      select.value = S.trashDays;
      select.disabled = false;
    }
  }

  function readTrash() {
    const read = { data: null, error: null };
    // 보관 기간이 지난 항목을 먼저 정리한다. 실패해도(다른 기기가 사용 중 등) 목록은 보여 준다.
    read.done = api('POST', '/trash/expire', {}).catch(e => { read.warning = e.message; })
      .then(() => api('GET', '/trash'))
      .then(data => { read.data = data; }, error => { read.error = error; });
    return read;
  }

  // 화면을 바꾸기 전에 목록부터 읽는다. 금방 끝나면 스켈레톤 없이 완성된 화면으로 바로 넘어간다.
  let prepared = null;
  function prepare() {
    const read = prepared = readTrash();
    return Promise.race([read.done, new Promise(resolve => setTimeout(resolve, 400))]);
  }

  let requestId = 0;
  async function loadTrash(purged = false, read = readTrash()) {
    const request = ++requestId;
    const el = $('#trash-list');
    if (!el) return;
    if (!read.data && !read.error) await read.done;
    if (request !== requestId || !el.isConnected) return;
    if (read.error) {
      el.innerHTML = `<p class="trash-error">휴지통을 불러오지 못했습니다: ${esc(read.error.message)}</p>`;
      $('.page.trash').classList.remove('is-empty');
      syncSelectionUI();
      $('#trash-sel-count').textContent = '';
      return;
    }
    const t = read.data;
    const draw = () => { if (request === requestId && el.isConnected) drawTrash(el, t, read.warning); };
    if (!purged) return draw();
    // 실제로 지워진 줄만 빠진다. 지우지 못한 줄은 그대로 남는다.
    const left = trashIds(t);
    const rowId = row => { const { kind, key } = $('.tr-check', row).dataset; return itemId(kind, key); };
    await AppMotion.dropRows({
      list: el,
      gone: row => !left.has(rowId(row)),
      keyOf: node => node.matches('.trow') ? rowId(node) : node.dataset.kind,
      update: draw,
    });
  }

  const trashIds = t => new Set(['project', 'material', 'spec', 'file']
    .flatMap(kind => (t[kind + 's'] || []).map(x => itemId(kind, x.key))));

  function drawTrash(el, t, warning) {
    S.trash = t;
    S.trashDays = t.days;
    // 현재 휴지통에 없는 항목은 선택 집합에서 뺀다.
    const valid = trashIds(t);
    $('[data-act="trash-empty"]').dataset.listVersion = t.version || JSON.stringify([...valid]);
    for (const id of [...selected]) if (!valid.has(id)) selected.delete(id);
    if (previewId && !valid.has(previewId)) {
      previewId = null;
      $('#trash-preview').innerHTML = TrashPreview.empty();
    }
    lastAnchor = null;

    const left = (at) => {
      if (!(S.trashDays > 0)) return '';
      const days = Math.max(0, Math.ceil((at + S.trashDays * 86400000 - Date.now()) / 86400000));
      return `<span class="tr-left${days <= 3 ? ' soon' : ''}" title="${days}일 뒤 완전히 삭제">${days}일 남음</span>`;
    };
    const row = (kind, key, label, sub, at) => {
      const on = selected.has(itemId(kind, key));
      return `
      <li class="trow${on ? ' selected' : ''}">
        <input type="checkbox" class="tr-check" data-kind="${kind}" data-key="${esc(key)}" ${on ? 'checked' : ''} aria-label="${esc(label)} 선택">
        <button type="button" class="tr-main" aria-label="${esc(label)} 미리보기" aria-controls="trash-preview" aria-pressed="${previewId === itemId(kind, key)}">
          <span class="tr-name">${esc(label)}</span><span class="tr-sub">${sub ? esc(sub) + ' · ' : ''}${fmtTime(at)} 삭제</span>
        </button>
        <div class="tr-end">
          ${left(at)}
          <div class="tr-actions">
            <button type="button" class="btn small" data-act="trash-restore" data-kind="${kind}" data-key="${esc(key)}">복구</button>
            ${deleteButton('trash-purge', '완전히 삭제', { data: { kind, key }, hint: kind === 'project' ? '지원서와 이 브라우저의 해당 AI 대화를 영구 삭제합니다' : '영구 삭제되어 복구할 수 없습니다' })}
          </div>
        </div>
      </li>`;
    };
    const sec = (kind, title, items) => (items.length ? `
      <section class="trash-sec" data-kind="${kind}">
        <div class="sec-title trash-sec-head">
          <label class="trash-sec-check">
            <input type="checkbox" class="tr-sec-all" data-sec-kind="${kind}" aria-label="${title} 전체 선택">
            <span>${title}</span>
          </label>
          <span class="trash-sec-n">${items.length}</span>
        </div>
        <ul class="tlist">${items.join('')}</ul>
      </section>` : '');
    el.innerHTML = sec('project', '지원서', (t.projects || []).map((p) => row('project', p.key, p.name, [p.role, `문항 ${p.questions}개`].filter(Boolean).join(' · '), p.deletedAt)))
      + sec('material', '소재', (t.materials || []).map((m) => row('material', m.key, materialName(m.material), (m.material.tags || []).map((x) => '#' + x).join(' '), m.deletedAt)))
      + sec('spec', '자격·스펙', (t.specs || []).map((x) => row('spec', x.key, x.name || '이름 없는 항목', typeof specKindLabel === 'function' ? specKindLabel(x.kind) : '', x.deletedAt)))
      + sec('file', '파일', (t.files || []).map((f) => row('file', f.key, f.name, [f.project, fmtSize(f.size)].filter(Boolean).join(' · '), f.deletedAt)))
      || '<div class="trash-none"><img src="/trash-empty-84.png" srcset="/trash-empty-168.png 2x, /trash-empty-252.png 3x" alt="" width="84" height="84"><p>휴지통이 비어 있습니다.</p></div>';
    const warnings = [];
    if (warning) warnings.push('휴지통 정리를 중단했습니다. ' + warning);
    if (t.damaged) warnings.push(`읽을 수 없는 기록 ${t.damaged}개는 원본 그대로 보관하고 있어요.`);
    if (warnings.length) {
      if (!valid.size) el.innerHTML = '';
      el.insertAdjacentHTML('afterbegin', `<p class="trash-error" role="status">${esc(warnings.join(' '))}</p>`);
    }
    $('.page.trash').classList.toggle('is-empty', valid.size === 0);
    syncSelectionUI();
  }

  async function applyRestored(items) {
    let refresh = false;
    const specFileReload = new Set();
    let singleMsg = '';
    for (const r of items) {
      const { kind } = r;
      if (kind === 'spec' && r.spec) {
        if (S.specDirty || S.specVersion !== r.previousVersion) refresh = true;
        else {
          if (!S.specs.some(x => x.id === r.spec.id)) S.specs.unshift(r.spec);
          S.specVersion = r.version;
        }
        specFileReload.add(r.spec.id);
        singleMsg = `‘${r.spec.name || '항목'}’을(를) 복구했습니다`;
      } else if (kind === 'project' && r.project) {
        if (!findProject(r.project.id)) S.projects.push(normalizeProject(r.project));
        ProjectFiles.changed(r.project.id);
        singleMsg = `‘${r.project.name}’을(를) 복구했습니다`;
      } else if (kind === 'material' && r.material) {
        if (S.matDirty || S.matVersion !== r.previousVersion) refresh = true;
        else {
          if (!S.materials.some(m => m.id === r.material.id)) S.materials.unshift(r.material);
          S.matVersion = r.version;
        }
        singleMsg = '소재를 복구했습니다';
      } else if (kind === 'file' && r.material) {
        const index = S.materials.findIndex(m => m.id === r.material.id);
        if (S.matDirty || S.matVersion !== r.previousVersion || index < 0) refresh = true;
        else {
          S.materials[index] = r.material;
          S.matVersion = r.version;
        }
        singleMsg = `‘${r.name}’을(를) ‘${materialName(r.material)}’ 글 끝에 다시 넣었습니다`;
      } else if (kind === 'file') {
        if (!String(r.pid).startsWith('spec_')) ProjectFiles.changed(r.pid);
        else specFileReload.add(r.pid.slice(5));
        const owner = String(r.pid).startsWith('spec_') ? S.specs.find((x) => 'spec_' + x.id === r.pid)?.name : findProject(r.pid)?.name;
        singleMsg = `‘${r.name}’을(를) ${owner || '원래 자리'} 파일로 복구했습니다`;
      }
    }
    if (refresh) await EditorSave.refreshFromServer();
    for (const sid of specFileReload) await SpecFiles.load(sid, true);
    renderNav();
    return singleMsg;
  }

  async function trashRestore(kind, key) {
    try {
      await requireSaved();
      const r = await api('POST', '/trash/restore', { kind, key });
      selected.delete(itemId(kind, key));
      const msg = await applyRestored([{ kind, key, ...r }]);
      if (msg) toast(msg);
    } catch (e) {
      toast('복구하지 못했습니다: ' + e.message, 'error');
    }
    await loadTrash();
  }

  function selectedItems() {
    return [...selected].map(parseId);
  }

  async function trashRestoreSelected(btn) {
    const items = selectedItems();
    if (!items.length) return;
    if (btn) btn.disabled = true;
    try {
      await requireSaved();
      const { restored = [], failed = [] } = await requestTrashSelection('restore', items);
      for (const r of restored) selected.delete(itemId(r.kind, r.key));
      const singleMsg = restored.length ? await applyRestored(restored) : '';
      if (restored.length && !failed.length) {
        toast(restored.length === 1 && singleMsg ? singleMsg : `${restored.length}개 항목을 복구했습니다`);
      } else if (restored.length && failed.length) {
        toast(`${restored.length}개 복구, ${failed.length}개 실패 (${failed[0].error})`, 'error');
      } else if (failed.length) {
        toast('복구하지 못했습니다: ' + failed[0].error, 'error');
      }
    } catch (e) {
      toast('복구하지 못했습니다: ' + e.message, 'error');
    }
    await loadTrash();
  }

  async function trashPurge(empty = false) {
    const items = empty ? [...trashIds(S.trash)].map(parseId) : selectedItems();
    if (!items.length) return;
    let result;
    try {
      // 구버전 서버의 비우기는 확인한 목록을 검사하지 않으므로 화면에 보인 항목만 요청한다.
      result = empty && S.trash.version
        ? await api('POST', '/trash/empty', { version: S.trash.version })
        : await requestTrashSelection('purge', items);
    } catch (error) {
      await loadTrash();
      throw error;
    }
    const { removed = 0, recovered = 0, failed = [] } = result;
    const failedIds = new Set(failed.map((f) => itemId(f.kind, f.key)));
    for (const { kind, key } of items) {
      const id = itemId(kind, key);
      if (!failedIds.has(id)) selected.delete(id);
    }
    await loadTrash(removed > 0);
    const message = [removed && `${removed}개 삭제`, recovered && `소재에 쓰는 파일 ${recovered}개 복구`,
      failed.length && `${failed.length}개 실패 (${failed[0].error})`].filter(Boolean).join(', ');
    if (message) toast(message, failed.length ? 'error' : undefined);
  }

  Object.assign(ACTIONS, {
    // 휴지통
    'trash-clear-sel': () => { selected.clear(); lastAnchor = null; syncSelectionUI(); $('#trash-select-all').focus(); },
    'trash-restore': (el) => trashRestore(el.dataset.kind, el.dataset.key),
    'trash-restore-selected': (el) => trashRestoreSelected(el),
    'trash-purge': async (el) => {
      const { recovered } = await api('POST', '/trash/purge', { kind: el.dataset.kind, key: el.dataset.key });
      selected.delete(itemId(el.dataset.kind, el.dataset.key));
      await loadTrash(true);
      toast(recovered ? '소재에 쓰고 있는 파일이라 원래 자리로 돌려놓았습니다' : '완전히 지웠습니다');
    },
    'trash-purge-selected': () => trashPurge(),
    'trash-empty': () => trashPurge(true),
  });

  return Object.assign(renderTrash, { prepare });
})();
