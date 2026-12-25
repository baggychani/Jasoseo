'use strict';

// app.js의 지원서 상태와 ACTIONS가 준비된 뒤 로드한다. 창 전환·종료 시점도 여기서 관리한다.
const EditorSave = (() => {
  // 창마다 독립적인 저장 대기열을 유지한다. 서버가 응답하기 전의 본문은 외부에 노출하지 않는다.
  const pasteRecords = new Map();
  let lastSaved = null, saveError = '';
  let saveTimer = null;
  let saveChain = Promise.resolve();
  let editRevision = 0;
  // 저장하는 사이 핸드폰에서 고친 글이 들어왔을 때, 이 창이 이어서 하는 저장을 서버가 알아보게 한다.
  const windowId = crypto.randomUUID?.() || uid();
  let composing = false, typedAt = 0;
  document.addEventListener('compositionstart', () => { composing = true; }, true);
  for (const type of ['compositionend', 'focusout']) document.addEventListener(type, () => { composing = false; }, true);
  document.addEventListener('input', () => { typedAt = Date.now(); }, true);
  // 한글 조합 중이거나 방금 쓴 글이 있으면 화면을 새로 그리지 않는다.
  const busyTyping = ms => composing || Date.now() - typedAt < ms;
  const savingProjects = new Set(), savingLists = new Set(), savingVersions = new Set();
  const pendingHistory = [];
  let historyFlush, historyRetry, historyError = '', draftWarning = false;

  // ---------- 브라우저 임시본 · 이전 창 복구 ----------

  function projectDraftContent(p) {
    const { name, role, deadline, url, memo, memoRich, status, pinned, defaultLimit, questions } = normalizeProject({ ...p });
    return JSON.stringify([name, role, deadline, url, memo, memoRich, status, pinned, defaultLimit,
      questions.map(({ updatedAt, ...q }) => q)]);
  }

  const drafts = JasoDrafts.create({
    storage: () => localStorage, owner: crypto.randomUUID?.() || uid(), locks: navigator.locks,
    listFolder: () => S.listFolderId ? 'id:' + S.listFolderId : S.dataDir && 'dir:' + S.dataDir,
  });
  async function loadRecoveryDrafts() {
    const found = await drafts.scan();
    for (const entry of found.drafts) {
      const draft = entry.value, p = findProject(draft.project.id);
      if (!p || draft.project.questions.some(q => !q || typeof q !== 'object')) continue;
      if (!draft.pastes?.length && projectDraftContent(draft.project) === projectDraftContent(p)) continue;
      if (!S.recoveryDrafts.has(p.id)) S.recoveryDrafts.set(p.id, []);
      S.recoveryDrafts.get(p.id).push(entry);
    }
    for (const source of found.history) {
      const record = source.value;
      if (findProject(record.pid)?.questions.some(q => q.id === record.qid)) pendingHistory.push({ record, source });
    }
    flushHistory();
  }

  // 같은 폴더에서 서버가 읽어 준 목록과 일치하거나 저장 응답을 받은 사본만 정리한다.
  const listSources = new Map(), listChoices = new Map();
  async function recoverListDrafts() {
    if (!S.dataDir) return false;
    const { lists } = await drafts.scan();
    let started = false;
    for (const [kind, d] of Object.entries(LISTS)) {
      if (S[d.dirty] || savingLists.has(kind) || listSources.has(kind)) continue;
      const choices = [];
      for (const entry of lists) {
        if (entry.value.kind !== kind || !drafts.unchanged(entry)) continue;
        if (!entry.legacy && entry.verified && JSON.stringify(entry.value.list) === JSON.stringify(S[kind])) drafts.remove(entry);
        else choices.push(entry);
      }
      listChoices.set(kind, choices);
      const [entry] = choices;
      if (choices.length !== 1 || entry.legacy || !entry.verified || entry.value.base !== S[d.ver]) continue;
      toast(`지난번 창을 닫을 때 저장하지 못한 ${d.label} 변경을 이어서 저장합니다`);
      resumeList(choices.pop());
      started = true;
    }
    return started;
  }

  function resumeList(entry) {
    const { kind, base, list } = entry.value, d = LISTS[kind];
    listSources.set(kind, entry); // 실패·재시작 때도 원래 창의 사본은 보존한다.
    S[kind] = structuredClone(list); // 저장하는 동안 수정해도 원래 복구 후보는 그대로 둔다.
    S[d.ver] = base;
    S[d.dirty] = true;
    editRevision++;
    return saveList(kind);
  }

  function listRecoveryButton(kind) {
    const n = listChoices.get(kind)?.length;
    return n ? `<button class="btn small" data-act="list-drafts" data-kind="${kind}">${LISTS[kind].label} 임시본 ${n}개 확인</button>` : '';
  }

  function openListDrafts({ dataset: { kind } }) {
    const items = listChoices.get(kind);
    if (!items?.length) return;
    const current = new Map(S[kind].map(item => [item.id, item]));
    const rows = items.map(({ value, legacy, verified }, index) => {
      const changed = value.list.filter(item => JSON.stringify(item) !== JSON.stringify(current.get(item.id)));
      const removed = current.size - value.list.filter(item => current.has(item.id)).length;
      const sample = changed.slice(0, 3).map(x => esc(String(x.title || x.name || x.notes || x.id).slice(0, 48))).join(' · ');
      return `<section>
        <h4>${index + 1}. ${fmtTime(value.t)} · ${value.list.length}개</h4>
        ${legacy ? '<p class="banner warn">이전 버전의 임시본으로 원래 폴더를 확인할 수 없습니다.</p>' : ''}
        ${!verified ? '<p class="banner warn">다른 창에서 사용 중일 수 있습니다. 먼저 다른 창을 닫아 주세요.</p>' : ''}
        <p class="small">추가·변경 ${changed.length}개 · 제외 ${removed}개${sample ? '<br>' + sample : ''}</p>
        <div class="modal-foot">
          ${deleteButton('list-draft-discard', '임시본 삭제', { data: { kind, index }, hint: '현재 목록은 유지합니다' })}
          <button class="btn" data-act="list-draft-restore" data-kind="${kind}" data-index="${index}">이 목록으로 복구</button>
        </div></section>`;
    });
    openModal(`<div class="modal-head"><h3>${LISTS[kind].label} 임시본</h3>
      <button class="icon-btn" data-act="modal-close" aria-label="닫기">✕</button></div>
      <p>선택한 임시본으로 현재 목록 전체를 교체합니다. 다른 임시본은 그대로 남습니다.</p>
      <code class="sy-path block">${esc(S.dataDir)}</code>${rows.join('')}`);
  }

  function resolveListDraft({ dataset: { kind, index } }, restore) {
    const choices = listChoices.get(kind), entry = choices?.[index];
    if (!entry) return;
    if (S[LISTS[kind].dirty] || savingLists.has(kind) || listSources.has(kind) || S.conflict) {
      return toast('먼저 현재 목록의 저장을 마쳐 주세요.', 'error');
    }
    closeModal();
    choices.splice(Number(index), 1);
    if (!drafts.unchanged(entry)) toast('다른 창에서 이 임시본을 변경하거나 처리했습니다.', 'error');
    else if (restore) resumeList(entry);
    else drafts.remove(entry);
    render();
  }

  function recoveryBanner(p) {
    const entries = S.recoveryDrafts.get(p.id);
    const choices = entries.map(({ value: draft }, index) => {
      const changed = draft.project.questions.find(q => {
        const previous = p.questions.find(item => item.id === q.id);
        return !previous || q.content !== previous.content || q.memo !== previous.memo;
      });
      const example = String(changed?.content || changed?.memo || draft.project.memo || draft.project.name || '').trim().slice(0, 24);
      return `<option value="${index}">${index + 1}. ${fmtTime(draft.t)} · ${esc(example)}</option>`;
    });
    return `<div class="banner warn" role="status" data-draft-banner>
      <span>서버본과 다른 임시본 ${entries.length}개
        <select aria-label="확인할 임시본" class="chip-select" style="max-width: min(70vw, 25em)">${choices.join('')}</select>
      </span>
      <span><button class="btn small primary" data-act="draft-restore">임시본 복구</button>
      ${deleteButton('draft-discard', entries.length > 1 ? '선택한 임시본 삭제' : '임시본 삭제', { hint: '현재 저장된 내용은 유지합니다' })}</span>
    </div>`;
  }

  async function resolveDraft(el, restore) {
    const p = curProject(), banner = el.closest('[data-draft-banner]');
    const entries = p && S.recoveryDrafts.get(p.id);
    const index = Number($('select', banner).value), entry = entries?.[index];
    if (!entry || banner.inert) return;
    if (restore && (S.dirty.has(p.id) || savingProjects.has(p.id) || S.conflict)) {
      return toast('먼저 현재 지원서의 저장이 끝나야 합니다.', 'error');
    }
    banner.inert = true;
    const valid = drafts.unchanged(entry);
    entries.splice(index, 1);
    if (!entries.length) S.recoveryDrafts.delete(p.id);
    if (!valid) {
      renderProject();
      return toast('다른 창에서 이 임시본을 이미 처리했거나 변경했습니다.', 'error');
    }
    if (!restore) {
      drafts.remove(entry);
      renderProject();
      return;
    }
    const d = entry.value;
    if (d.pastes?.length) pasteRecords.set(p.id, d.pastes);
    Object.assign(p, normalizeProject({ ...d.project, updatedAt: d.project.updatedAt ?? p.updatedAt }));
    // 복구 후보의 유일한 사본이 사라지지 않도록 이 창에 복사하거나 서버 저장을 확인한 뒤 정리한다.
    const copied = markDirty(p);
    if (copied) drafts.remove(entry);
    renderProject();
    await saveNow();
    if (S.conflict?.id === p.id) return;
    if (S.dirty.has(p.id)) toast('임시본을 불러왔습니다. 서버 저장을 재시도 중입니다.', 'error');
    else if (findProject(p.id)) {
      if (!copied) drafts.remove(entry);
      toast('임시본을 복구했습니다');
    }
  }

  // ---------- 지원서 저장 · 붙여넣기 직전 기록 ----------
  function rememberPaste(p, q) {
    if (!pasteRecords.has(p.id)) pasteRecords.set(p.id, []);
    const record = { id: uid(), qid: q.id, content: q.content };
    pasteRecords.get(p.id).push(record);
    return record;
  }

  function keepDraft(p) {
    const stored = drafts.save({ t: Date.now(), project: p, pastes: pasteRecords.get(p.id) });
    if (!stored && !draftWarning) toast('브라우저에 임시본을 보관하지 못했습니다. 저장될 때까지 창을 닫지 마세요.', 'error');
    draftWarning = !stored;
    return stored;
  }

  // sendBeacon은 본문이 브라우저 한도(약 64KB)를 넘거나 전송 대기열이 차 있으면 false를 돌려주고 아무것도 보내지 않는다.
  // true도 '전송 접수'일 뿐이라 서버 확인은 아니다. 그래서 false일 때는 반드시 브라우저 임시본으로 받쳐 둔다.
  function beacon(url, body) {
    try { return navigator.sendBeacon(url, new Blob([JSON.stringify(body)], { type: 'application/json' })); }
    catch { return false; }
  }

  function savePayload(p) {
    const records = pasteRecords.get(p.id);
    return { ...p, _window: windowId, ...(records?.length && { _pasteRecords: records.slice() }) };
  }

  function markDirty(p) {
    if (!p) return;
    editRevision++;
    S.dirty.add(p.id);
    const stored = keepDraft(p);
    setSaveState('dirty');
    clearTimeout(saveTimer);
    saveTimer = setTimeout(saveNow, 800);
    return stored;
  }

  function saveNow() {
    clearTimeout(saveTimer);
    saveChain = saveChain.then(doSave, doSave);
    return saveChain;
  }

  async function doSave() {
    if (!S.dirty.size) return;
    setSaveState('saving');
    const ids = [...S.dirty];
    let failed = false, gone = false;
    for (const id of ids) {
      const p = findProject(id);
      if (!p) { S.dirty.delete(id); continue; }
      // 충돌 해결을 기다리는 지원서는 저장하지 않고 붙잡아 둠
      if (S.conflict?.kind === 'project' && S.conflict.id === id) continue;
      S.dirty.delete(id);
      savingProjects.add(id);
      try {
        const payload = savePayload(p);
        const saved = await api('PUT', '/projects/' + id, payload);
        // 핸드폰에서 고친 글이 함께 저장됐으면 최신 지원서를 다시 불러온다. 그 전까지는 이 창이 본 버전을 그대로 둔다.
        if (saved._merged) PhoneNotes.merged();
        else p.updatedAt = saved.updatedAt;
        if (payload._pasteRecords) {
          const pending = pasteRecords.get(id);
          pending.splice(0, payload._pasteRecords.length);
          if (!pending.length) pasteRecords.delete(id);
          if (curProject() === p && S.prefs.tab === 'hist' && !S.prefs.sideHidden) refreshHistory();
        }
        if (S.dirty.has(id)) keepDraft(p);
        else drafts.clear(id);
      } catch (e) {
        // 다른 창에서 삭제된 지원서: 되살리지 않음 (보내려던 본문은 서버가 수정 기록에 보관함)
        if (e.status === 410) {
          pasteRecords.delete(id);
          S.dirty.delete(id);
          S.projects = S.projects.filter((x) => x.id !== id);
          drafts.clear(id);
          S.recoveryDrafts.delete(id);
          toast(e.message, 'error');
          gone = true;
          continue;
        }
        S.dirty.add(id);
        if (e.status === 409 && e.data?.conflict) {
          if (!S.conflict) { S.conflict = { kind: 'project', id, server: e.data.server }; openConflict(); }
          continue;
        }
        failed = true;
        saveError = e.message;
      } finally {
        savingProjects.delete(id);
      }
    }
    if (gone) {
      if (S.route.view === 'project' && !findProject(S.route.pid)) location.hash = '#/';
      else render();
    }
    if (S.conflict) {
      setSaveState('conflict');
    } else if (failed) {
      setSaveState('error');
      clearTimeout(saveTimer);
      saveTimer = setTimeout(saveNow, 5000);
    } else if (S.dirty.size) {
      setSaveState('dirty');
    } else {
      lastSaved = Date.now();
      setSaveState('saved');
    }
  }

  // ---------- 목록 저장: 소재 창고 · 자격·스펙 ----------
  // 목록을 통째로 저장. base(서버 버전 해시)가 다르면 서버가 409 → "어느 쪽을 쓸까요?"
  // 같은 목록의 저장은 줄을 세워 하나씩 (먼저 보낸 저장이 끝나기 전에 다음 저장이 옛 버전으로 가서 내 저장끼리 충돌하지 않게)
  const LISTS = {
    materials: { url: '/materials', items: 'materials', ver: 'matVersion', dirty: 'matDirty', label: '소재 창고' },
    specs: { url: '/specs', items: 'specs', ver: 'specVersion', dirty: 'specDirty', label: '자격·스펙' },
  };
  const listTimers = {}, listChains = {};
  const anyListDirty = () => Object.values(LISTS).some((d) => S[d.dirty]);
  const liveItems = (k) => S[LISTS[k].items].slice();
  const listPayload = (k, list = liveItems(k)) => ({
    base: S[LISTS[k].ver], list, dataDir: S.dataDir, folderId: S.listFolderId || undefined, _window: windowId,
  });

  function keepListDraft(k) {
    const stored = drafts.saveList({ kind: k, t: Date.now(), base: S[LISTS[k].ver], list: S[k] });
    if (!stored && !draftWarning) toast('목록 임시본을 보관하지 못했습니다. 저장될 때까지 창을 닫지 마세요.', 'error');
    draftWarning = !stored;
    return stored;
  }

  function acknowledgeList(k, version, merged) {
    const d = LISTS[k], source = listSources.get(k);
    if (merged) PhoneNotes.merged(); // doSave와 같다
    else S[d.ver] = version;
    lastSaved = Date.now();
    if (source) {
      drafts.remove(source);
      listSources.delete(k);
    }
    // 먼저 보낸 요청을 기다리는 동안 이어 쓴 글은 새 버전을 기준으로 다시 저장한다.
    if (S[d.dirty]) keepListDraft(k);
    else drafts.clearList(k);
  }

  function markListDirty(k) {
    editRevision++;
    S[LISTS[k].dirty] = true;
    setSaveState('dirty');
    clearTimeout(listTimers[k]);
    listTimers[k] = setTimeout(() => saveList(k), 800);
    return keepListDraft(k);
  }

  function saveList(k) {
    clearTimeout(listTimers[k]);
    const run = () => saveListNow(k);
    listChains[k] = (listChains[k] || Promise.resolve()).then(run, run);
    return listChains[k];
  }

  // 새 항목은 기존 수정과 같은 대기열을 거치되, 서버가 받기 전에는 목록에 넣지 않는다.
  function insertListItem(k, item) {
    const d = LISTS[k];
    const run = async () => {
      if (S[d.dirty] || S.conflict) throw new Error('기존 변경 사항을 먼저 저장해 주세요.');
      if (S[k].some(x => x.id === item.id)) throw new Error('이미 저장된 항목입니다.');
      editRevision++;
      savingLists.add(k);
      setSaveState('saving');
      try {
        const put = () => api('PUT', d.url, listPayload(k, [item, ...S[k].filter(x => x.id !== item.id)]));
        let r;
        try { r = await put(); }
        catch (e) {
          // 이 화면에는 고친 것이 없으므로, 먼저 바뀐 목록을 받아 새 항목만 얹는다.
          if (e.status !== 409 || !e.data?.conflict || S[d.dirty]) throw e;
          S[k] = e.data.server || [];
          S[d.ver] = e.data.version;
          r = await put();
        }
        S[k] = [item, ...S[k].filter(x => x.id !== item.id)];
        acknowledgeList(k, r.version, r._merged);
      } finally {
        savingLists.delete(k);
        setSaveState(S.conflict ? 'conflict' : S.dirty.size || anyListDirty() ? 'dirty' : 'saved');
      }
    };
    const result = saveList(k).then(run);
    listChains[k] = result.catch(() => {}); // 실패는 호출한 양식에서 처리한다.
    return result;
  }

  async function saveListNow(k) {
    const d = LISTS[k];
    if (!S[d.dirty] || S.conflict?.kind === k) return;
    S[d.dirty] = false;
    savingLists.add(k);
    setSaveState('saving');
    try {
      const r = await api('PUT', d.url, listPayload(k));
      acknowledgeList(k, r.version, r._merged);
    } catch (e) {
      const conflict = e.status === 409 && e.data?.conflict;
      if (conflict && JSON.stringify(e.data.server) === JSON.stringify(S[k])) {
        // 종료 전 전송이나 다른 창의 복구가 먼저 끝났다. 같은 목록을 다시 덮어쓰지 않는다.
        S[d.dirty] = false;
        acknowledgeList(k, e.data.version);
      } else {
        S[d.dirty] = true;
        if (conflict) {
          if (!S.conflict) { S.conflict = { kind: k, server: e.data.server, version: e.data.version }; openConflict(); }
          setSaveState('conflict');
          return;
        }
        saveError = e.message;
        setSaveState('error');
        clearTimeout(listTimers[k]);
        listTimers[k] = setTimeout(() => saveList(k), 5000);
        return;
      }
    } finally {
      savingLists.delete(k);
    }
    setSaveState(S.conflict ? 'conflict' : S.dirty.size || anyListDirty() ? 'dirty' : 'saved');
  }

  const markMatDirty = () => markListDirty('materials');

  // ---------- 저장 상태 · 저장 완료 대기 ----------

  function hasPendingWrites() {
    return !!(S.dirty.size || anyListDirty() || pasteRecords.size || savingProjects.size ||
      savingLists.size || savingVersions.size || pendingHistory.length);
  }

  function saveAll() { return Promise.all([saveNow(), ...Object.keys(LISTS).map(saveList), flushHistory(), ...savingVersions]); }

  async function requireSaved() {
    await saveAll();
    if (S.conflict || hasPendingWrites()) throw new Error('저장 실패 또는 충돌을 먼저 해결해 주세요.');
    if (S.recoveryDrafts.size) throw new Error('지원서에 남은 임시본을 먼저 확인해 주세요.');
    for (const [k, choices] of listChoices) {
      if (choices.some(entry => !entry.legacy && drafts.unchanged(entry))) throw new Error(`${LISTS[k].label}에 남은 임시본을 먼저 확인해 주세요.`);
    }
  }

  function setSaveState(st) {
    if (st === 'saved' && hasPendingWrites()) st = historyError ? 'history-error' : 'saving';
    S.saveState = st;
    if (st === 'saved' && S.backupPending) st = 'backup-pending';
    if (st === 'saved' && S.recoveryDrafts.has(S.current?.pid)) st = 'recovery';
    const d = lastSaved ? new Date(lastSaved) : null;
    const text = {
      dirty: '수정 중…',
      saving: '저장 중…',
      saved: d ? `저장됨 ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}` : '저장됨',
      error: '저장 실패 · 재시도 중',
      'history-error': '수정 기록 재시도 중',
      'backup-pending': '원본 저장됨 · 백업 재시도 중',
      conflict: '충돌 · 선택 필요',
      recovery: '임시본 확인 필요',
    }[st];
    for (const el of $$('.save-ind')) {
      el.textContent = text;
      el.dataset.state = st;
      if (st === 'conflict') el.dataset.act = 'conflict-open'; else delete el.dataset.act;
      el.title = st === 'history-error' ? historyError : st === 'error' ? `${saveError}\n저장될 때까지 창을 닫지 마세요. 서버가 켜져 있는지 확인하세요.` : text;
    }
  }

  // ---------- 충돌 (다른 컴퓨터·다른 창에서 먼저 저장했을 때) ----------
  function conflictRows(mine, theirs) {
    const rows = [];
    for (const q of mine.questions) {
      const o = theirs.questions?.find((x) => x.id === q.id);
      const a = normText(q.content), b = normText(o?.content || '');
      if (a !== b) rows.push(`<li><b>${esc(q.title || '제목 없음')}</b> — 이 화면 ${fmt(charLen(a))}자 · 다른 쪽 ${o ? fmt(charLen(b)) + '자' : '없음'}</li>`);
    }
    for (const o of theirs.questions || []) {
      if (!mine.questions.some((q) => q.id === o.id)) rows.push(`<li><b>${esc(o.title || '제목 없음')}</b> — 다른 쪽에만 있는 문항</li>`);
    }
    return rows.length ? `<ul class="small">${rows.join('')}</ul>` : '<p class="small muted">본문은 같고 문항 설정·메모 등만 다릅니다.</p>';
  }

  function openConflict() {
    const c = S.conflict;
    if (!c) return;
    const dialog = editingModal();
    if (dialog) {
      // 충돌 안내가 편집 중인 창을 덮지 않도록 닫은 뒤 이어서 처리한다.
      const note = $('#note-dialog');
      dialog.addEventListener('modal-closed', ({ detail }) => {
        if (S.conflict !== c) return;
        if (c.kind === 'project' && note && detail.saved && c.id === curProject()?.id) {
          // 메모 반영 후에도 같은 버전 검사를 거쳐 최신 메모까지 양쪽 보관본에 남긴다.
          S.conflict = null;
          saveNow();
        } else openConflict();
      }, { once: true });
      return;
    }
    let what, detail;
    if (c.kind === 'project') {
      const p = findProject(c.id);
      what = `‘${esc(p?.name || '지원서')}’`;
      detail = `<p class="small muted">다른 쪽 마지막 저장: ${esc(fmtTime(c.server.updatedAt))}</p>${p ? conflictRows(p, c.server) : ''}`;
    } else {
      const d = LISTS[c.kind];
      what = d.label;
      detail = `<p class="small">이 화면 ${S[d.items].length}개 · 다른 쪽 ${(c.server || []).length}개</p>`;
    }
    openModal(`
      <div class="modal-head"><h3>다른 곳에서 먼저 수정됐어요</h3></div>
      <p>${what}을(를) 다른 컴퓨터(또는 다른 창)에서 이 화면보다 나중에 저장했습니다. 어느 쪽을 쓸까요?</p>
      ${detail}
      <p class="f-hint">${c.kind === 'project' ? '양쪽 지원서를 메모·문항 설정과 함께 <b>전체 읽기 → 보관본</b>에 남깁니다. 바뀐 본문은 문항별 수정 기록에서도 확인할 수 있습니다.' : '다른 쪽 목록은 데이터 폴더의 <code>trash/</code>에 통째로 보관됩니다.'}</p>
      <div class="modal-foot">
        <button class="btn" data-act="conflict-mine">이 화면 버전으로 덮어쓰기</button>
        <button class="btn primary" data-act="conflict-theirs">다른 쪽 버전 불러오기</button>
      </div>`, { locked: true });
  }

  async function resolveConflict(keepMine) {
    const c = S.conflict;
    if (!c || savingLists.has(c.kind)) return;
    try {
      if (c.kind === 'project') {
        const p = findProject(c.id);
        if (keepMine && p) {
          const saved = await api('PUT', `/projects/${c.id}?force=1`, savePayload(p));
          p.updatedAt = saved.updatedAt;
        } else if (p) {
          Object.assign(p, normalizeProject({ ...c.server }));
        }
        S.dirty.delete(c.id);
        pasteRecords.delete(c.id);
        drafts.clear(c.id);
      } else {
        const d = LISTS[c.kind];
        if (keepMine) {
          S[d.dirty] = false;
          savingLists.add(c.kind);
          try {
            const r = await api('PUT', `${d.url}?force=1`, listPayload(c.kind));
            acknowledgeList(c.kind, r.version);
          } catch (e) {
            S[d.dirty] = true;
            throw e;
          } finally { savingLists.delete(c.kind); }
        } else {
          S[d.items] = c.server || [];
          S[d.ver] = c.version;
          S[d.dirty] = false;
          drafts.clearList(c.kind);
          // 서버 쪽을 선택한 경우에도 이전 창의 임시본은 직접 지우기 전까지 보관한다.
          const source = listSources.get(c.kind);
          if (source) {
            listChoices.get(c.kind).push(source);
            listSources.delete(c.kind);
          }
        }
      }
    } catch (e) {
      toast('처리하지 못했습니다: ' + e.message, 'error');
      return;
    }
    S.conflict = null;
    closeModal();
    lastSaved = Date.now();
    setSaveState(S.dirty.size || anyListDirty() ? 'dirty' : 'saved');
    render();
    toast(keepMine ? '이 화면 버전으로 저장했습니다' : '다른 쪽 버전을 불러왔습니다');
    saveAll();
  }

  // ---------- 수정 기록 · 버전 저장 ----------

  // 요청을 보낸 뒤 새로 쓴 글까지 '기록 완료'로 지우지 않는다.
  function finishSnapshot(record, question) {
    const q = findProject(record.pid)?.questions.find(x => x.id === record.qid);
    if (q && q === question && q.updatedAt === record.updatedAt && q.content === record.content) {
      S.edited.delete(record.pid + '/' + record.qid);
    }
  }
  function updateHistoryState() {
    if (!S.conflict && !S.dirty.size && !anyListDirty()) setSaveState('saved');
  }
  function queueAutoHistory(pid, q, leaving = false) {
    if (pendingHistory.some(({ record }) => record.pid === pid && record.qid === q.id &&
      record.content === q.content && record.updatedAt === q.updatedAt)) return true;
    const record = { id: uid(), t: Date.now(), pid, qid: q.id, content: q.content, updatedAt: q.updatedAt };
    const stored = drafts.queue(record);
    pendingHistory.push({ record, question: q });
    if (leaving) {
      // sendBeacon의 true는 전송 접수다. 서버 확인 전까지 사본을 남기고, 종료를 취소하면 이 창에서 재시도한다.
      const sent = beacon(`/api/projects/${pid}/history/${q.id}`, { type: 'auto', content: q.content });
      setTimeout(flushHistory, 0);
      return stored || sent;
    }
    flushHistory();
    return stored;
  }

  // 이탈 직전 본문은 별도로 보관한다. 자동 기록은 서버가 연속된 같은 본문을 합친다.
  function flushHistory() {
    if (historyFlush || !pendingHistory.length) return historyFlush;
    clearTimeout(historyRetry);
    updateHistoryState();
    const run = async () => {
      // 같은 문항 안에서는 순서를 유지하고, 실패한 문항만 다음 시도로 넘긴다.
      const blocked = new Set();
      for (let i = 0; i < pendingHistory.length;) {
        const { record, source, question } = pendingHistory[i];
        const key = record.pid + '/' + record.qid;
        if (blocked.has(key)) { i++; continue; }
        try {
          if (!source || drafts.unchanged(source)) {
            await api('POST', `/projects/${record.pid}/history/${record.qid}`, { type: 'auto', content: record.content });
            if (source) drafts.remove(source);
            else drafts.acknowledge(record);
            finishSnapshot(record, question);
            lastSaved = Date.now();
          }
          pendingHistory.splice(i, 1);
        } catch (error) {
          blocked.add(key);
          i++;
          if (!historyError) toast('일부 문항의 수정 기록을 다시 저장하고 있습니다.', 'error');
          historyError = (question?.title || '문항 수정 기록') + ' · ' + error.message;
        }
      }
      if (blocked.size) historyRetry = setTimeout(flushHistory, 5000);
      else historyError = '';
    };
    historyFlush = run().finally(() => {
      historyFlush = null;
      updateHistoryState();
    });
    return historyFlush;
  }

  // 문항을 벗어날 때(다른 문항/화면 이동) 작성 세션 기록 남기기
  async function leaveCurrent() {
    const c = S.current;
    if (!c || !c.qid) return;
    await saveNow();
    const key = `${c.pid}/${c.qid}`;
    if (!S.edited.has(key)) return;
    const q = findProject(c.pid)?.questions.find((x) => x.id === c.qid);
    if (q) queueAutoHistory(c.pid, q);
  }

  // --- 수정 기록 탭
  async function renderHistTab(body) {
    const p = curProject(), q = curQuestion();
    const prior = $('#hist-list', body);
    if (prior) {
      // 붙여넣기 저장 응답이 와도 사용자가 입력 중인 버전 이름과 커서를 유지한다.
      const next = prior.cloneNode(false);
      next.innerHTML = '<li class="muted small">불러오는 중…</li>';
      prior.replaceWith(next);
    } else body.innerHTML = `
      <form class="hist-actions" data-form="checkpoint">
        <input name="label" placeholder="버전 이름 (예: 첨삭 반영 전)" maxlength="100">
        <button class="btn small primary" type="submit">버전 저장</button>
      </form>
      <p class="f-hint">기록을 선택하면 당시 글과 현재 본문을 나란히 비교합니다.</p>
      <ol class="hist-list" id="hist-list"><li class="muted small">불러오는 중…</li></ol>`;
    const list = $('#hist-list', body);
    const isCurrent = () => list.isConnected && p === curProject() && q === curQuestion();
    let entries;
    try {
      await Promise.all([saveNow(), flushHistory()]);
      if (!isCurrent()) return;
      entries = await api('GET', `/projects/${p.id}/history/${q.id}`);
    } catch (e) {
      if (isCurrent()) list.innerHTML = `<li class="muted small">기록을 불러오지 못했습니다: ${esc(e.message)}</li>`;
      return;
    }
    if (!isCurrent()) return;
    S.history = { p, q, list, entries };
    if (!entries.length) {
      list.innerHTML = '<li class="muted small">아직 기록이 없습니다. 쓰기 시작하면 자동으로 쌓입니다.</li>';
      return;
    }
    list.innerHTML = entries.map((h) => {
      const v = measure(h.content, q.limit);
      const same = h.content === q.content;
      return `<li><button class="hist-item" data-act="open-snap" data-snap="${esc(h.id)}">
        <span class="hi-top"><span class="hi-time">${fmtTime(h.t)}</span><span class="snap-type st-${h.type}">${SNAP_TYPE[h.type] || h.type}</span></span>
        ${h.label ? `<span class="hi-label">${esc(h.label)}</span>` : ''}
        <span class="hi-sub">${fmt(v)}${UNIT_LABEL[q.limit.unit]}${same ? ' · 현재와 같음' : ''} — ${esc(h.content.slice(0, 40).replace(/\s+/g, ' '))}${h.content.length > 40 ? '…' : ''}</span>
      </button></li>`;
    }).join('');
  }

  function refreshHistory() {
    S.history = null;
    if (S.prefs.tab === 'hist') renderTabBody();
  }

  function checkpoint(label = '', input) {
    const p = curProject(), q = curQuestion();
    if (!q) return;
    // Ctrl+S를 누른 시점의 본문이다. 자동 저장 대기 중 입력된 글은 다음 기록에 남긴다.
    const record = { pid: p.id, qid: q.id, content: q.content, updatedAt: q.updatedAt };
    const request = saveNow().then(() => api('POST', `/projects/${p.id}/history/${q.id}`,
      { type: 'manual', label, content: record.content })).then(() => {
      finishSnapshot(record, q);
      if (input?.isConnected && input.value.trim() === label) input.value = '';
      lastSaved = Date.now();
      toast(label ? `버전 저장됨: ${label}` : '버전 저장됨');
      if (curProject() === p && curQuestion() === q) refreshHistory();
      return true;
    }).catch(e => {
      toast('버전 저장 실패: ' + e.message, 'error');
    }).finally(() => {
      savingVersions.delete(request);
      updateHistoryState();
    });
    savingVersions.add(request);
    updateHistoryState();
    return request;
  }

  function openSnap(button) {
    const history = S.history;
    if (!history || !history.list.contains(button) || history.p !== curProject() || history.q !== curQuestion()) return;
    const { p, q } = history;
    const h = history.entries.find((entry) => entry.id === button.dataset.snap);
    if (!h) return;
    openComparison(p, q, h);
  }

  async function submitCheckpoint(form) {
    if (form.inert) return;
    const input = fv(form, 'label');
    if (!form.closest('#modal-root')) return checkpoint(input.value.trim(), input);
    form.inert = true;
    const saved = await checkpoint(input.value.trim(), input);
    if (!form.isConnected) return;
    form.inert = false;
    if (saved) closeModal({ saved: true });
    else input.focus();
  }

  // ---------- 창 전환 · 종료 ----------

  // 창으로 돌아올 때·주기적으로, 다른 컴퓨터가 바꾼 내용을 불러옴 (이 화면에서 고치는 중이 아닐 때만)
  // 끝까지 확인했으면 true. quiet: 부르는 쪽에서 따로 알린다.
  let refreshing = false;
  async function refreshFromServer(quiet) {
    if (refreshing || S.conflict || document.visibilityState !== 'visible') return;
    if (hasPendingWrites() || $('#modal-root').children.length || busyTyping(1500)) return;
    refreshing = true;
    try {
      const revision = editRevision;
      await Promise.all([saveChain, ...Object.values(listChains)]);
      const [projects, mats, specs] = await Promise.all([api('GET', '/projects'), api('GET', '/materials/state'), api('GET', '/specs/state')]);
      if (![mats, specs].every(sameListFolder)) return toast('자료 폴더가 바뀌었습니다. 새로고침해 주세요.', 'error');
      // 불러오는 사이에 입력이 시작됐으면 이번엔 건너뜀
      if (revision !== editRevision || hasPendingWrites() || S.conflict || $('#modal-root').children.length || composing) return;
      let changed = false;
      for (const sp of projects) {
        const lp = findProject(sp.id);
        if (!lp) { S.projects.push(normalizeProject(sp)); changed = true; }
        else if (lp.updatedAt !== sp.updatedAt) { Object.assign(lp, normalizeProject(sp)); changed = true; }
      }
      const before = S.projects.length;
      S.projects = S.projects.filter((p) => projects.some((sp) => sp.id === p.id));
      if (S.projects.length !== before) changed = true;
      if (mats.version !== S.matVersion) { S.materials = mats.list; S.matVersion = mats.version; changed = true; }
      if (specs.version !== S.specVersion) { S.specs = specs.list; S.specVersion = specs.version; changed = true; }
      if (SpecFiles.setCounts(specs.files, specs.fileVersions) && S.route.view === 'specs') {
        if (!curSpec()) changed = true;
        else if (!changed) SpecFiles.load(curSpec().id, true);
      }
      if (changed) {
        const ed = $('#ed');
        const sel = ed && document.activeElement === ed ? [ed.selectionStart, ed.selectionEnd] : null;
        render();
        const ed2 = $('#ed');
        if (sel && ed2) { ed2.focus(); ed2.setSelectionRange(...sel); }
        if (quiet !== true) toast('다른 곳에서 바뀐 내용을 불러왔습니다');
      }
      return true;
    } catch { /* 서버가 잠깐 꺼져 있으면 다음에 다시 */ } finally {
      refreshing = false;
    }
  }
  // 주기적으로 묻지는 않음: 기기 연동 중에 자리를 비운 컴퓨터의 열린 창이 데이터를 계속 붙잡지 않게
  window.addEventListener('focus', refreshFromServer);

  window.addEventListener('beforeunload', (e) => {
    const c = S.current;
    let warn = hasPendingWrites();
    if (c?.qid && S.edited.has(`${c.pid}/${c.qid}`)) {
      const q = curQuestion();
      if (q && !queueAutoHistory(c.pid, q, true)) warn = true;
    }
    if (warn) {
      let unsent = 0;
      for (const id of S.dirty) {
        if (savingProjects.has(id)) continue;
        const p = findProject(id);
        // 못 보냈으면 최신 본문을 임시본에 다시 적어 둔다. 다음에 열면 '임시본 복구' 안내가 뜬다.
        if (p && !beacon('/api/projects/' + id, savePayload(p))) { unsent++; keepDraft(p); }
      }
      for (const [k, d] of Object.entries(LISTS)) {
        if (!S[d.dirty]) continue;
        // 이미 저장 중이면 옛 버전으로 중복 전송하지 않는다. 전송이 접수돼도 사본은 유지한다.
        const source = listSources.get(k);
        if (!source || JSON.stringify(source.value.list) !== JSON.stringify(S[k])) keepListDraft(k);
        if (!savingLists.has(k) && S.conflict?.kind !== k && !beacon('/api' + d.url, listPayload(k))) unsent++;
      }
      if (unsent) {
        // 닫기를 취소하고 머무르면 이 창에서 평소처럼 다시 저장한다.
        setTimeout(() => {
          toast('창을 닫는 동안 보내지 못한 변경이 있어 다시 저장합니다.', 'error');
          saveAll();
        }, 0);
      }
      e.preventDefault();
      e.returnValue = '';
    }
  });

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') saveAll();
    else refreshFromServer();
  });

  Object.assign(ACTIONS, {
    'conflict-mine': () => resolveConflict(true),
    'conflict-theirs': () => resolveConflict(false),
    'conflict-open': () => openConflict(),
    'draft-restore': el => resolveDraft(el, true),
    'draft-discard': el => resolveDraft(el, false),
    'list-drafts': openListDrafts,
    'list-draft-restore': el => resolveListDraft(el, true),
    'list-draft-discard': el => resolveListDraft(el, false),
    'open-snap': (el) => openSnap(el),
    checkpoint: () => {
      if (document.body.classList.contains('focus')) {
        openModal(`<form data-form="checkpoint">
          <div class="modal-head"><h3>버전 저장</h3><button type="button" class="icon-btn" data-act="modal-close" aria-label="닫기">✕</button></div>
          <label class="field"><span class="f-label">버전 이름</span><input name="label" placeholder="예) 첨삭 반영 전" maxlength="100"></label>
          <div class="modal-foot"><span class="grow"></span><button class="btn primary" type="submit">저장</button></div>
        </form>`);
        return;
      }
      S.prefs.tab = 'hist'; S.prefs.sideHidden = false; savePrefs(); applyLayout(); renderSide();
      setTimeout(() => $('[data-form="checkpoint"] input')?.focus(), 30);
    },
  });

  return Object.freeze({
    markDirty, saveNow, saveAll, hasPendingWrites, requireSaved, setSaveState,
    liveItems, insertListItem, markListDirty, markMatDirty, saveList,
    loadRecoveryDrafts, recoverListDrafts, listRecoveryButton, recoveryBanner, refreshFromServer, busyTyping, clearDraft: drafts.clear,
    leaveCurrent, rememberPaste, renderHistTab, refreshHistory, checkpoint, submitCheckpoint,
  });
})();

// 소재·자격·첨삭·비교·동기화 화면에서 공유하는 저장 명령.
const {
  markDirty, saveNow, saveAll, hasPendingWrites, requireSaved, setSaveState,
  liveItems, markListDirty, markMatDirty, saveList, refreshHistory,
} = EditorSave;
