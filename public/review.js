'use strict';

// app.js 다음에 로드. 지원서 전체를 읽고 보관본·첨삭 메모를 관리한다.
const reviewClose = '<button type="button" class="icon-btn" data-act="modal-close" aria-label="닫기">✕</button>';

async function changeProjectStatus(p, el) {
  const value = el.value;
  if (value === 'submitted' && !confirm('현재 문항·답변·메모와 분량 설정을 제출본으로 보관할까요?\n외부 사이트에 전송되는 내용은 없습니다.')) {
    el.value = p.status;
    return;
  }
  p.status = value;
  markDirty(p);
  render();
  const select = $('[data-change="p.status"]');
  if (select) select.disabled = true;
  await saveNow();
  if (select) select.disabled = false;
  if (p !== curProject() || S.conflict) return;
  if (S.dirty.has(p.id)) toast('상태 저장을 다시 시도하고 있습니다.', 'error');
  else if (value === 'submitted') toast('제출본을 보관했습니다. 전체 읽기에서 확인할 수 있어요.');
}

function readHtml(p, archived) {
  const submitted = isSubmitted(p);
  const details = (text, rich) => `<div class="read-memo note-copy">${NoteEditor.html(text, rich)}</div>`;
  return `<div class="read-pages">
    <h3>${esc(p.name)}</h3>
    <p class="muted small">${esc([p.role, P_STATUS[p.status], p.deadline && fmtDeadline(p.deadline) + ' 마감'].filter(Boolean).join(' · '))}</p>
    ${archived && p.memo ? `<details><summary>지원서 공통 메모</summary>${details(p.memo, p.memoRich)}</details>` : ''}
    ${p.questions.map((q, i) => {
      const n = measure(q.content, q.limit);
      const state = meterState(n, q.limit);
      const empty = qEmpty(q);
      const issue = empty ? (submitted ? '' : questionState(p, q).label)
        : state === 'over' ? '분량 초과' : state === 'under' ? '최소 미달' : '';
      const pending = q.comments.filter(c => !c.resolved).length;
      return `<section>
        <h4>${i + 1}. ${esc(q.title)}</h4>
        ${q.prompt ? `<div class="read-prompt">${esc(q.prompt)}</div>` : ''}
        <div class="read-meta">${fmt(n)}${UNIT_LABEL[q.limit.unit]} · ${esc(limitText(q.limit))}
          ${issue ? `<strong> · ! ${issue}</strong>` : ''}${pending ? ` · 미해결 메모 ${pending}개` : ''}</div>
        <div class="read-answer">${empty && submitted ? `<span class="muted">${NO_SAVED_ANSWER}</span>` : esc(q.content)}</div>
        ${archived && (q.memo || q.comments.length) ? `<details><summary>보관한 메모</summary>
          ${q.memo ? details(q.memo, q.memoRich) : ''}${q.comments.map(c => `<p>${c.resolved ? '해결' : '미해결'} · “${esc(c.quote)}”</p>${details(c.text, c.rich)}`).join('')}</details>` : ''}
      </section>`;
    }).join('') || '<p>문항이 없습니다.</p>'}</div>`;
}

async function readProject() {
  const p = curProject();
  if (!p) return;
  openModal(`<div class="modal-head"><h3>전체 읽기</h3>${reviewClose}</div>
    <div class="read-toolbar"><label>보관본 <select aria-label="보관본"><option value="">현재 지원서</option></select></label>
    <button class="btn small" type="button" hidden>이 보관본으로 복원</button></div>
    <div class="read-error" role="status"></div><div class="read-body">${readHtml(p, false)}</div>`, { wide: true });
  const box = $('#modal-root .modal'), select = $('select', box), restore = $('.read-toolbar button', box);
  const body = $('.read-body', box), error = $('.read-error', box);
  const active = () => box.isConnected && p === curProject();
  const route = '/projects/' + p.id + '/versions';
  select.onchange = async () => {
    const id = select.value;
    error.textContent = '';
    restore.hidden = true;
    body.innerHTML = '';
    if (!id) { body.innerHTML = readHtml(p, false); return; }
    try {
      const v = await api('GET', route + '/' + id);
      if (!active() || id !== select.value) return;
      body.innerHTML = readHtml(normalizeProject(v.project), true);
      restore.hidden = false;
    } catch (e) { if (id === select.value) error.textContent = e.message; }
  };
  restore.onclick = async () => {
    const id = select.value;
    if (!id || !active() || !confirm('이 지원서의 문항, 본문, 메모와 설정을 복원할까요?\n현재 지원서도 따로 보관합니다. 첨부파일과 소재·스펙 목록은 그대로 유지됩니다.')) return;
    restore.disabled = select.disabled = true;
    try {
      await saveNow();
      if (!active()) return;
      if (S.dirty.has(p.id) || S.conflict || S.recoveryDrafts.has(p.id)) throw new Error('미저장 내용과 충돌을 먼저 확인해 주세요.');
      const restored = await api('POST', route + '/' + id + '/restore', { updatedAt: p.updatedAt });
      if (S.dirty.has(p.id)) throw new Error('복원 중 편집이 감지됐습니다. 저장 상태를 확인해 주세요.');
      Object.assign(p, normalizeProject(restored));
      if (active()) {
        closeModal();
        S.history = null;
        render();
        toast('지원서를 복원했습니다.');
      } else if (curProject() === p) render();
    } catch (e) { error.textContent = e.message; }
    finally { restore.disabled = select.disabled = false; }
  };
  try {
    await saveNow();
    if (!active()) return;
    const versions = await api('GET', route);
    if (!active()) return;
    for (const v of versions) select.add(new Option(fmtTime(v.t) + ' · ' + v.label, v.id));
    if (!versions.length) {
      select.add(new Option('아직 보관본이 없습니다.', 'none'));
      select.lastElementChild.disabled = true;
    }
  } catch (e) { error.textContent = '보관본 조회 실패 · ' + e.message; }
}

function backupDialog() {
  openModal(`<div class="modal-head"><h3>백업</h3>${reviewClose}</div>
    <p>전체 백업에는 지원서, 첨삭 메모, 제출본과 수정 기록, 소재·스펙, 첨부파일, 휴지통, 날짜별 사본이 포함됩니다.</p>
    <p class="f-hint">ZIP은 암호화되지 않습니다. 로그인 정보와 브라우저 임시본·AI 대화는 제외합니다.</p>
    <p class="f-hint">JSON은 현재 지원서·소재·스펙만 담습니다.</p>
    <div class="read-error" role="status"></div>
    <div class="modal-foot"><button class="btn" data-act="download-backup" data-format="json">현재 내용 JSON</button>
    <button class="btn primary" data-act="download-backup" data-format="zip">전체 백업 ZIP</button></div>`);
}

async function downloadBackup(el) {
  const box = el.closest('.modal'), message = $('.read-error', box);
  const zip = el.dataset.format === 'zip';
  const buttons = $$('.modal-foot button', box);
  buttons.forEach(b => b.disabled = true);
  message.textContent = '저장 상태를 확인하고 있습니다…';
  try {
    await requireSaved();
    if (!box.isConnected) return;
    message.textContent = '백업을 준비하고 있습니다…';
    const res = await fetch(zip ? '/api/backup' : '/api/export', { cache: 'no-store' });
    if (!res.ok) throw new Error((await res.json()).error);
    const blob = await res.blob();
    const file = res.headers.get('Content-Disposition')?.match(/filename="([^"]+)"/)?.[1];
    download(file || (zip ? 'jasoseorab.zip' : 'jasoseorab.json'), blob, blob.type);
    if (box.isConnected) closeModal();
  } catch (e) { message.textContent = e.message; }
  finally { buttons.forEach(b => b.disabled = false); }
}

Object.assign(ACTIONS, {
  'read-project': readProject, 'export-all': backupDialog, 'download-backup': downloadBackup,
});
document.addEventListener('keydown', e => {
  if (e.target.id === 'ed' && e.ctrlKey && e.altKey && e.code === 'KeyM' && !$('#modal-root').children.length) {
    e.preventDefault();
    editComment();
  }
});
