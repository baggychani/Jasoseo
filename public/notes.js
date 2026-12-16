'use strict';

// 편집 본문은 계속 textarea로 유지한다. 서식과 강조 표시는 답안에 합치지 않는다.
const toolPaths = {
  foldLeft: 'M4 3.5h16q2 0 2 2v13q0 2-2 2H4q-2 0-2-2v-13q0-2 2-2ZM9 4v16m8-11-3 3 3 3',
  foldRight: 'M4 3.5h16q2 0 2 2v13q0 2-2 2H4q-2 0-2-2v-13q0-2 2-2ZM15 4v16M7 9l3 3-3 3',
  resolve: 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M8 12l3 3 5-6',
  compare: 'M9 3H4q-1 0-1 1v16q0 1 1 1h5M15 3h5q1 0 1 1v16q0 1-1 1h-5M12 2v20M6 8h3M15 16h3',
  take: 'M3 12h17m-7-7 7 7-7 7',
  prev: 'm15 5-7 7 7 7', next: 'm9 5 7 7-7 7', down: 'm6 9 6 6 6-6',
  edit: 'm14 5 5 5 M4 16l12-12a2 2 0 0 1 3 0l1 1a2 2 0 0 1 0 3L8 20l-5 1z',
  check: 'm4 12 5 5L20 6', undo: 'M8 4 3 9l5 5M4 9h11a5 5 0 0 1 0 10h-4',
  more: 'M4 12a1 1 0 1 0 2 0 1 1 0 1 0-2 0M11 12a1 1 0 1 0 2 0 1 1 0 1 0-2 0M18 12a1 1 0 1 0 2 0 1 1 0 1 0-2 0',
};
function toolIcon(name) {
  return `<svg class="tool-icon" width="18" height="18" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="${toolPaths[name]}"/></svg>`;
}

document.addEventListener('click', e => {
  for (const menu of $$('.tool-more[open]')) if (!menu.contains(e.target)) menu.open = false;
});

const memoSections = { question: '문항 메모', project: '지원서 공통 메모' };
const memoTarget = key => key === 'question' ? curQuestion() : curProject();
// 탭을 오가거나 패널을 접어도 대상별 편집기와 실행 취소 기록을 유지한다.
const inlineMemos = new WeakMap();

function memoSection(key, target) {
  const active = inlineMemos.get(target);
  if (active?.text === target.memo && active?.rich === target.memoRich) return active.section;
  inlineMemos.delete(target);
  const title = memoSections[key];
  const section = document.createElement('section');
  section.className = 'memo-section';
  section.innerHTML = `<div class="note-heading"><h3>${title}</h3>
    <button type="button" class="icon-btn" data-act="edit-memo" data-scope="${key}" title="${title} 편집" aria-label="${title} 편집">${toolIcon('edit')}</button>
  </div>
  ${target.memo.trim() ? `<div class="note-copy">${NoteEditor.html(target.memo, target.memoRich)}</div>`
    : `<button type="button" class="memo-start" data-act="edit-memo" data-scope="${key}">${key === 'question' ? '이 문항에 쓸 내용 정리하기' : '모든 문항에서 볼 메모 쓰기'}</button>`}`;
  return section;
}

function renderMemoTab(body) {
  const sections = Object.keys(memoSections).map(key => memoSection(key, memoTarget(key)));
  if (!body.firstElementChild?.classList.contains('memo-section')) body.replaceChildren(...sections);
  else sections.forEach((section, i) => {
    const old = body.children[i];
    if (!old) body.append(section);
    else if (old !== section) old.replaceWith(section);
  });
}

function startInlineMemo(el) {
  const key = el.dataset.scope, title = memoSections[key], target = memoTarget(key);
  const project = curProject(), section = el.closest('.memo-section');
  section.innerHTML = `<div class="note-heading"><h3>${title}</h3>
    <button type="button" class="icon-btn" data-act="finish-memo" data-scope="${key}" title="${title} 편집 완료" aria-label="${title} 편집 완료">${toolIcon('check')}</button>
  </div><div class="memo-inline"></div>`;
  const state = { section, text: target.memo, rich: target.memoRich };
  inlineMemos.set(target, state);
  const editor = NoteEditor.mount($('.memo-inline', section), {
    text: target.memo, rich: target.memoRich, label: title, placeholder: '내용을 입력하세요.',
    onChange({ text, rich }) {
      if (inlineMemos.get(target) !== state || findProject(project.id) !== project) return;
      state.text = target.memo = text;
      state.rich = target.memoRich = rich;
      markDirty(project);
    },
  });
  section.addEventListener('keydown', e => {
    if (!(e.ctrlKey || e.metaKey) || e.code !== 'KeyS') return;
    e.preventDefault();
    e.stopPropagation();
    if (!e.isComposing) requireSaved().then(() => toast('메모를 저장했습니다'), err => toast(err.message, 'error'));
  });
  editor.focus();
  section.scrollIntoView({ block: 'nearest' });
}

function finishInlineMemo(el) {
  const key = el.dataset.scope, target = memoTarget(key), section = el.closest('.memo-section');
  if (inlineMemos.get(target)?.section !== section) return;
  inlineMemos.delete(target);
  const readView = memoSection(key, target);
  section.replaceWith(readView);
  $('button', readView).focus({ preventScroll: true });
  saveNow();
}

const activeComment = new WeakMap();
function inText(q, c) {
  return c.start >= 0 && c.quote && q.content.startsWith(c.quote, c.start);
}
function orderedComments(q) {
  return [...q.comments].sort((a, b) => Number(!!a.resolved) - Number(!!b.resolved)
    || (a.start < 0 ? Infinity : a.start) - (b.start < 0 ? Infinity : b.start));
}
function reviewQuote(quote, actionable = false) {
  const tag = actionable ? 'button type="button" data-act="jump-note" title="본문에서 보기"' : 'div';
  return `<${tag} class="passage"><span><mark>${esc(quote)}</mark></span></${actionable ? 'button' : 'div'}>`;
}

function renderReviewTab(body) {
  const q = curQuestion();
  const notes = orderedComments(q);
  const c = notes.find(n => n.id === activeComment.get(q)) || notes[0];
  if (c) activeComment.set(q, c.id);
  body.innerHTML = `<div class="note-heading"><h3>첨삭 메모</h3>
    ${notes.length > 1 ? `<div class="note-pager">
      <button class="icon-btn" data-act="step-note" data-step="-1" aria-label="이전 첨삭">${toolIcon('prev')}</button>
      <span aria-live="polite">${notes.indexOf(c) + 1} / ${notes.length}</span>
      <button class="icon-btn" data-act="step-note" data-step="1" aria-label="다음 첨삭">${toolIcon('next')}</button>
    </div>` : ''}
  </div>`;
  if (!c) {
    body.insertAdjacentHTML('beforeend', `<div class="note-empty">본문에서 구절을 선택한 뒤 <b>첨삭 메모</b>를 누르세요.</div>
      <button class="btn" data-act="add-comment">${toolIcon('edit')} 첨삭 메모 쓰기</button>`);
    return;
  }
  const linked = inText(q, c);
  const resolveTitle = c.resolved ? '첨삭 다시 열기' : '첨삭 해결';
  body.insertAdjacentHTML('beforeend', `<section data-note="${esc(c.id)}">
    ${c.resolved ? '<div class="solved-label">✓ 해결한 메모</div>' : ''}
    ${reviewQuote(c.quote, linked)}
    ${c.originalQuote ? `<details class="original-note"><summary>수정 전 구절 보기</summary><div>${esc(c.originalQuote)}</div></details>` : ''}
    ${!linked && !c.resolved ? `<div class="missing-note">본문에서 이 구절을 찾을 수 없어요. 연결할 부분을 새로 선택하세요.
      <button class="btn small" data-act="relink-note">선택한 구절에 연결</button></div>` : ''}
    <div class="note-copy review-text">${NoteEditor.html(c.text, c.rich)}</div>
    <div class="note-actions">
      <button class="icon-btn" data-act="resolve-note" aria-label="${resolveTitle}" title="${resolveTitle}">${toolIcon(c.resolved ? 'undo' : 'resolve')}</button>
      <button class="icon-btn" data-act="edit-note" aria-label="첨삭 수정" title="첨삭 수정">${toolIcon('edit')}</button>
      <details class="tool-more"><summary class="icon-btn" aria-label="첨삭 메뉴" title="첨삭 메뉴">${toolIcon('more')}</summary>
        <div>${deleteButton('delete-note', '메모 삭제')}</div></details>
    </div>
  </section>`);
}

function refreshComments(q) {
  if (curQuestion() !== q) return;
  const body = $('#tab-body[data-tool="review"]');
  if (body) {
    const el = $('[data-note]', body);
    const c = q.comments.find(x => x.id === el?.dataset.note);
    const quote = $('.passage mark', body);
    if (!c || quote?.textContent !== c.quote || !!$('.missing-note', body) !== (!inText(q, c) && !c.resolved)
        || !!$('.original-note', body) !== !!c.originalQuote || (quote?.closest('button') != null) !== !!inText(q, c)) renderReviewTab(body);
  }
  scheduleMarks();
}

// UTF-16 범위를 분할해 겹치는 첨삭도 한 겹으로 그린다.
let markFrame;
const editingPassage = new WeakMap();
function scheduleMarks() {
  cancelAnimationFrame(markFrame);
  markFrame = requestAnimationFrame(paintAnnotations);
}
// 패널을 열거나 첨삭을 이동할 때만 스크롤한다. 글을 쓰는 중에는 커서를 건드리지 않는다.
function revealActiveMark() {
  requestAnimationFrame(() => {
    const ed = $('#ed'), mark = $('#answer-marks .ink.is-active');
    if (!ed || !mark) return;
    const box = ed.getBoundingClientRect(), rect = mark.getClientRects()[0];
    if (rect && (rect.top < box.top || rect.bottom > box.bottom)) {
      ed.scrollTop += rect.top - box.top - box.height / 3;
    }
  });
}
function paintAnnotations() {
  const q = curQuestion(), ed = $('#ed'), layer = $('#answer-marks');
  if (!ed || !layer || !q) return;
  const editing = editingPassage.get($('#note-dialog'));
  const active = editing || ($('#tab-body[data-tool="review"]') ? q.comments.find(c => c.id === activeComment.get(q)) : null);
  const count = $('.tab[data-tab="review"] .tab-count');
  const n = q.comments.filter(c => !c.resolved).length;
  if (count) count.textContent = n ? fmt(n) : '';
  const ranges = document.body.classList.contains('focus') ? [] : q.comments.filter(c => (!c.resolved || c === active) && inText(q, c));
  if (editing && inText(q, editing) && !ranges.includes(editing)) ranges.push(editing);
  if (!ranges.length) { layer.replaceChildren(); return; }
  const edges = [...new Set([0, q.content.length, ...ranges.flatMap(c => [c.start, c.start + c.quote.length])])].sort((a, b) => a - b);
  const fragment = document.createDocumentFragment();
  for (let i = 1; i < edges.length; i++) {
    const a = edges[i - 1], b = edges[i];
    const matches = ranges.filter(c => c.start <= a && c.start + c.quote.length >= b);
    const text = q.content.slice(a, b);
    if (!matches.length) fragment.append(text);
    else {
      const ink = document.createElement('span');
      ink.className = matches.includes(active) ? 'ink is-active' : 'ink';
      ink.textContent = text;
      fragment.append(ink);
    }
  }
  if (q.content.endsWith('\n')) fragment.append('\u200b');
  layer.replaceChildren(fragment);
  layer.scrollTop = ed.scrollTop;
  layer.scrollLeft = ed.scrollLeft;
}
function bindAnnotations(ed, q) {
  const layer = $('#answer-marks');
  ed.addEventListener('scroll', () => {
    layer.scrollTop = ed.scrollTop;
    layer.scrollLeft = ed.scrollLeft;
  }, { passive: true });
  ed.addEventListener('click', event => {
    if (ed.selectionStart !== ed.selectionEnd || document.body.classList.contains('focus')) return;
    if (event.detail && ![...layer.querySelectorAll('.ink')].some(ink =>
      [...ink.getClientRects()].some(r => event.clientX >= r.left && event.clientX <= r.right &&
        event.clientY >= r.top - 4 && event.clientY <= r.bottom + 4))) return;
    const pos = ed.selectionStart;
    const reviewOpen = !!$('#tab-body[data-tool="review"]');
    const matches = q.comments.filter(c => (!c.resolved || (reviewOpen && c.id === activeComment.get(q))) &&
      inText(q, c) && c.start <= pos && pos <= c.start + c.quote.length);
    // 커서가 마지막 글자의 오른쪽에 놓여도 해당 구절을 열되 인접한 다음 구절을 우선한다.
    if (matches.some(c => c.start === pos)) return showComment(q, matches.find(c => c.start === pos));
    const c = matches.sort((a, b) => a.quote.length - b.quote.length)[0];
    if (c) showComment(q, c);
  });
}
function showComment(q, c) {
  activeComment.set(q, c.id);
  if (document.body.classList.contains('focus')) { scheduleMarks(); return; }
  const wasClosed = S.prefs.sideHidden || S.prefs.tab !== 'review';
  S.prefs.tab = 'review';
  S.prefs.sideHidden = false;
  if (wasClosed) { savePrefs(); applyLayout(); renderSide(); }
  else { renderTabBody(); scheduleMarks(); revealActiveMark(); }
  if ($('#tab-body')) $('#tab-body').scrollTop = 0;
  if (window.innerWidth <= 1080) $('#side')?.scrollIntoView({ block: 'nearest' });
}

function selectedPassage() {
  const ed = $('#ed');
  const start = ed.selectionStart, quote = ed.value.slice(start, ed.selectionEnd);
  if (!quote.trim()) { toast('먼저 본문에서 첨삭할 부분을 선택하세요.'); ed.focus(); return null; }
  return { start, quote };
}

// 평문은 검색·내보내기용으로 유지하고 서식 정보만 별도 저장한다.
function editNote(title, value, passage, commit) {
  const q = curQuestion(), p = curProject();
  openModal(`<form id="note-dialog">
    <div class="modal-head"><h3 id="note-title">${esc(title)}</h3>${reviewClose}</div>
    ${passage ? reviewQuote(passage.quote) : ''}
    <div class="note-host"></div>
    <div class="modal-foot"><span class="grow"></span>
      <button type="button" class="btn ghost" data-act="modal-close">취소</button>
      <button type="submit" class="btn primary">메모 저장</button></div>
  </form>`, { backdropClose: false });
  const form = $('#note-dialog');
  if (passage) { editingPassage.set(form, passage); scheduleMarks(); }
  const modal = form.closest('.modal');
  const backdrop = modal.parentElement;
  backdrop.addEventListener('mousedown', e => { if (e.target === backdrop) e.preventDefault(); });
  modal.classList.add('note-modal');
  modal.setAttribute('aria-labelledby', 'note-title');
  const editor = NoteEditor.mount($('.note-host', form), {
    text: value.text, rich: value.rich, label: title, placeholder: '내용을 입력하세요.',
    onChange: () => { form.dataset.changed = 'true'; },
  });
  $('.note-editor-body', form).setAttribute('aria-labelledby', 'note-title');
  editor.focus();
  form.onsubmit = e => {
    e.preventDefault();
    if (p !== curProject() || q !== curQuestion()) return toast('문항이 바뀌어 저장을 중단했습니다.', 'error');
    const result = editor.getValue();
    if (passage && !result.text.trim()) { toast('첨삭할 내용을 입력하세요.'); editor.focus(); return; }
    closeModal();
    commit(result);
    markDirty(p);
  };
}
window.addEventListener('beforeunload', e => {
  if ($('#note-dialog[data-changed="true"]')) { e.preventDefault(); e.returnValue = ''; }
});

function editComment(c) {
  const q = curQuestion();
  const selection = c || selectedPassage();
  if (!selection) return;
  editNote('첨삭 메모', c || { text: '' }, selection, value => {
    if (c) Object.assign(c, value);
    else {
      c = { ...selection, ...value, id: uid(), resolved: false, createdAt: Date.now() };
      q.comments.push(c);
    }
    showComment(q, c);
  });
}

function noteAction(el) {
  const q = curQuestion();
  const c = q.comments.find(x => x.id === activeComment.get(q));
  if (!c) return;
  switch (el.dataset.act) {
    case 'step-note': {
      const list = orderedComments(q);
      const i = (list.indexOf(c) + Number(el.dataset.step) + list.length) % list.length;
      const next = list[i];
      showComment(q, next);
      return;
    }
    case 'jump-note':
      if (inText(q, c)) {
        const ed = $('#ed');
        selectPassage(ed, c.start, c.quote.length);
        if (window.innerWidth <= 1080) ed.scrollIntoView({ block: 'center' });
      }
      return;
    case 'edit-note': return editComment(c);
    case 'resolve-note': c.resolved = !c.resolved; break;
    case 'relink-note': {
      const selection = selectedPassage();
      if (!selection) return;
      Object.assign(c, selection);
      delete c.originalQuote;
      break;
    }
    case 'delete-note':
      q.comments = q.comments.filter(x => x !== c);
      break;
  }
  markDirty(curProject());
  renderTabBody();
  scheduleMarks();
}

Object.assign(ACTIONS, {
  'edit-memo': startInlineMemo, 'finish-memo': finishInlineMemo,
  'add-comment': () => editComment(), 'jump-note': noteAction, 'edit-note': noteAction,
  'delete-note': noteAction, 'resolve-note': noteAction, 'relink-note': noteAction, 'step-note': noteAction,
});
