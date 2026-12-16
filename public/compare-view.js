'use strict';

// 붙여넣기로 바뀐 범위만 계산한다. 비교 엔진은 사용자가 열 때만 실행한다.
function offerPasteComparison(p, q, record, after, selection) {
  const hint = $('#paste-compare');
  if (!hint) return;
  hint.hidden = true;
  const before = record.content;
  if (!before.trim() || before === after) return;
  const whole = selection?.start === 0 && selection.end === before.length;
  if (!whole) {
    let start = 0, a = before.length, b = after.length;
    while (start < a && start < b && before[start] === after[start]) start++;
    while (a > start && b > start && before[a - 1] === after[b - 1]) { a--; b--; }
    if (Math.max(a - start, b - start) < 20) return;
  }
  const h = { ...record, type: 'paste', t: Date.now() };
  hint.base = before;
  hint.innerHTML = `<button type="button" class="link-btn" title="이번 붙여넣기 직전 본문과 현재 글 비교">${toolIcon('compare')}붙여넣기 전과 비교</button>
    <button type="button" class="icon-btn" aria-label="비교 안내 닫기">✕</button>`;
  $('.link-btn', hint).onclick = () => openComparison(p, q, h);
  $('.icon-btn', hint).onclick = () => { hint.hidden = true; };
  hint.hidden = false;
}

function compareParts(side) {
  return side.parts.map(({ type, text }) => {
    if (type === 'equal') return esc(text);
    const tag = type === 'insert' ? 'ins' : 'del';
    const value = text.trim() ? esc(text) : esc(text).replace(/ /g, '·').replace(/\n/g, '↵\n').replace(/\t/g, '⇥');
    return `<${tag}>${value}</${tag}>`;
  }).join('');
}

function openComparison(p, q, h) {
  if (p !== curProject() || q !== curQuestion()) return;
  const original = q.content;
  const session = JasoCompare.createSession(h.content, original);
  const readonly = isSubmitted(p);
  const version = [fmtTime(h.t), SNAP_TYPE[h.type], h.type !== 'paste' && h.label].filter(Boolean).join(' · ');
  const amount = text => fmt(measure(text, q.limit)) + UNIT_LABEL[q.limit.unit];
  const icon = (action, name, label) => `<button class="icon-btn" data-cmp="${action}" title="${label}" aria-label="${label}">${toolIcon(name)}</button>`;
  openModal(`<div class="cmp-top">
    <h3 id="cmp-title">버전 비교</h3>
    <div class="cmp-pager">
      ${icon('prev','prev','이전 변경')}<span aria-live="polite"></span>${icon('next','next','다음 변경')}
    </div>
    <select aria-label="비교 단위"><option value="sentence">문장별</option><option value="paragraph">문단별</option></select>
    <button class="icon-btn" data-act="modal-close" aria-label="닫기">✕</button>
  </div>
  <div class="cmp-head">
    <div><strong>이전</strong><span title="${esc(version)}">${esc(version)}</span><small>${amount(h.content)}</small></div>
    <div><strong id="cmp-side"></strong><span>${esc(q.title)}</span><small id="cmp-amount"></small></div>
  </div>
  <div class="cmp-rows" tabindex="0" aria-label="이전과 현재의 변경 내용"></div>
  <div class="cmp-foot">
    <button class="btn ghost" data-cmp="raw">이전 원문</button>
    <button class="btn ghost" data-cmp="copy">원문 복사</button>
    <span class="grow"></span>
    <span class="cmp-help"></span>
    ${readonly ? '' : `<button class="btn ghost" data-cmp="restore">전체 복원</button>
    <button class="btn ghost" data-cmp="undo">${toolIcon('undo')} 실행 취소</button>
    <button class="btn primary" data-cmp="save">본문에 반영</button>`}
  </div>`, { backdropClose: false });
  const modal = $('#modal-root .modal');
  modal.classList.add('compare-modal');
  modal.setAttribute('aria-labelledby', 'cmp-title');
  const get = selector => $(selector, modal);
  const btn = action => get(`[data-cmp="${action}"]`);
  const rows = get('.cmp-rows');
  const draft = { content: original, comments: structuredClone(q.comments) };
  const undo = [];
  let raw = false;

  function highlight() {
    $('.cmp-active', rows)?.classList.remove('cmp-active');
    const active = get(`[data-change-id="${session.activeId}"]`);
    active?.classList.add('cmp-active');
    if (active) rows.scrollTop = active.offsetTop - Math.max(0, (rows.clientHeight - active.offsetHeight) / 2);
    const n = session.result.changes.length;
    get('.cmp-pager span').textContent = n ? `변경 ${session.activeId + 1} / ${n}` : '차이 없음';
    btn('prev').disabled = btn('next').disabled = n < 2;
  }

  function draw() {
    const { result } = session;
    const edited = draft.content !== original;
    if (edited) modal.dataset.edited = 'true';
    else delete modal.dataset.edited;
    modal.classList.toggle('cmp-raw', raw);
    get('#cmp-side').textContent = edited ? '반영 미리보기' : '현재';
    get('#cmp-amount').textContent = amount(draft.content);
    btn('raw').textContent = raw ? '비교로 돌아가기' : '이전 원문';
    get('.cmp-help').textContent = raw ? '' : result.coarse ? '긴 변경은 묶어서 표시합니다.' :
      edited ? '아직 본문에 반영되지 않았습니다.' : readonly ? '제출본 · 읽기 전용' :
      result.changes.length ? '가운데 화살표로 이전 내용을 가져옵니다.' : '';
    if (!readonly) {
      btn('restore').hidden = edited || original === h.content;
      btn('save').hidden = btn('undo').hidden = !edited;
    }
    if (raw) { rows.textContent = h.content; rows.scrollTop = 0; return; }
    rows.innerHTML = result.rows.map(row => {
      const changed = row.changeId !== null;
      const take = !readonly && changed ? `<button class="icon-btn" data-cmp="take" aria-label="변경 ${row.changeId + 1} 이전 내용 가져오기" title="이 부분만 이전 내용으로 바꾸기">${toolIcon('take')}</button>` : '';
      return `<div class="cmp-row" ${changed ? `data-change-id="${row.changeId}"` : ''}>
        <div class="cmp-before">${compareParts(row.left)}</div>
        <div class="cmp-mid">${take}</div>
        <div class="cmp-after">${compareParts(row.right)}</div>
      </div>`;
    }).join('');
    highlight();
  }

  // 각 선택 범위로 인용 위치를 갱신해 멀리 떨어진 두 변경 사이의 첨삭도 보존한다.
  function take(id) {
    const { right } = session.result.changes[id];
    undo.push(structuredClone(draft.comments));
    if (undo.length > 50) undo.shift();
    const next = session.apply(id);
    JasoWriting.moveComments(draft, next, { start: right.start, end: right.end });
    draft.content = next;
    draw();
  }

  async function apply(all) {
    const current = () => modal.isConnected && curProject() === p && curQuestion() === q &&
      !isSubmitted(p) && q.content === original;
    if (!current()) return toast('문항이나 본문이 바뀌었습니다. 비교를 다시 열어 주세요.', 'error');
    if (all && !confirm('이전 버전 전체를 복원할까요? 현재 글은 수정 기록에 남습니다.')) return;
    modal.ariaBusy = 'true';
    try {
      await requireSaved();
      if (!current()) return;
      await api('POST', `/projects/${p.id}/history/${q.id}`, {
        type: 'restore', label: all ? '복원 직전 상태' : '부분 반영 직전', content: original,
      });
      if (!current()) return;
      if (all) JasoWriting.moveComments(q, h.content);
      else q.comments = draft.comments;
      q.content = all ? h.content : draft.content;
      q.updatedAt = Date.now();
      $('#ed').value = q.content;
      $('#paste-compare').hidden = true;
      const status = $('[data-change="q.status"]');
      if (status) status.hidden = qEmpty(q);
      refreshComments(q);
      updateCounter();
      updateQItem(p, q);
      refreshCheck();
      markDirty(p);
      S.edited.add(`${p.id}/${q.id}`);
      delete modal.dataset.edited;
      await saveNow();
      if (modal.isConnected) { modal.ariaBusy = 'false'; closeModal(); }
      if (curProject() === p && curQuestion() === q) refreshHistory();
      if (S.conflict || !findProject(p.id)) return;
      if (S.dirty.has(p.id)) toast('본문에 반영했습니다. 서버 저장을 재시도 중입니다.', 'error');
      else toast(all ? '이전 버전을 복원했습니다.' : '선택한 부분을 본문에 반영했습니다.');
    } catch (e) { toast('본문에 반영하지 못했습니다. ' + e.message, 'error'); }
    finally { modal.ariaBusy = 'false'; }
  }
  get('select').onchange = e => { session.setGranularity(e.target.value); draw(); };
  modal.addEventListener('click', e => {
    const action = e.target.closest('[data-cmp]')?.dataset.cmp;
    if (!action || modal.ariaBusy === 'true' || e.target.closest('[hidden]')) return;
    if (action === 'copy') return copyText(h.content);
    if (action === 'raw') { raw = !raw; draw(); return; }
    if (action === 'next' || action === 'prev') { session[action](); highlight(); return; }
    if (readonly) return;
    if (action === 'take') take(Number(e.target.closest('[data-change-id]').dataset.changeId));
    if (action === 'undo' && session.canUndo) {
      draft.content = session.undo();
      draft.comments = undo.pop();
      draw();
    }
    if (action === 'restore' || action === 'save') apply(action === 'restore');
  });
  draw();
  rows.focus({ preventScroll: true });
}
