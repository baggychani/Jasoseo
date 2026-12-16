'use strict';

// 휴지통 화면과 복원·삭제·보관 기간 처리
const renderTrash = (() => {
  function renderTrash() {
    const days = [7, 30, 90, 365];
    if (S.trashDays > 0 && !days.includes(S.trashDays)) days.push(S.trashDays), days.sort((a, b) => a - b);
    $('#main').innerHTML = `
    <div class="page trash">
      <header class="page-head">
        <div><h1>휴지통</h1></div>
        ${deleteButton('trash-empty', '휴지통 비우기', { disabled: true, hint: '모든 항목이 영구 삭제되어 복구할 수 없습니다' })}
      </header>
      <label class="trash-set"><span>보관 기간</span>
        <select data-change="trash-days">${days.map(d => opt(d, `${d}일`, S.trashDays)).join('')}${opt(0, '무기한', S.trashDays)}</select>
      </label>
      <div id="trash-list"><p class="muted small">불러오는 중…</p></div>
    </div>`;
    $('[data-change="trash-days"]').addEventListener('change', changeRetention);
    loadTrash();
  }

  async function changeRetention(e) {
    try {
      const { days } = await api('PUT', '/trash/settings', { days: e.target.value });
      S.trashDays = days;
      toast(days ? `${days}일 지난 항목은 완전히 지웁니다` : '자동으로 지우지 않습니다');
      await loadTrash();
    } catch (err) {
      e.target.value = S.trashDays;
      toast('바꾸지 못했습니다: ' + err.message, 'error');
    }
  }

  async function loadTrash() {
    let t;
    try { t = await api('GET', '/trash'); } catch (e) {
      const el = $('#trash-list');
      if (el) el.innerHTML = `<p class="muted small">휴지통을 불러오지 못했습니다: ${esc(e.message)}</p>`;
      return;
    }
    S.trash = t;
    S.trashDays = t.days;
    const el = $('#trash-list');
    if (!el) return;
    const empty = $('[data-act="trash-empty"]');
    if (empty) empty.disabled = ![t.projects, t.files, t.materials, t.specs].some(items => items?.length);
    const left = (at) => (S.trashDays > 0 ? ` · ${Math.max(0, Math.ceil((at + S.trashDays * 86400000 - Date.now()) / 86400000))}일 뒤 완전히 삭제` : '');
    const row = (kind, key, label, sub, at) => `
      <li class="trow">
        <div class="tr-main"><span class="tr-name">${esc(label)}</span><span class="tr-sub">${sub ? esc(sub) + ' · ' : ''}${fmtTime(at)} 삭제${left(at)}</span></div>
        <button class="btn small" data-act="trash-restore" data-kind="${kind}" data-key="${esc(key)}">복구</button>
        ${deleteButton('trash-purge', '완전히 삭제', { data: { kind, key }, hint: '영구 삭제되어 복구할 수 없습니다' })}
      </li>`;
    const sec = (title, items) => (items.length ? `<section class="trash-sec"><h3 class="sec-title">${title} <span class="muted small">${items.length}</span></h3><ul class="tlist">${items.join('')}</ul></section>` : '');
    el.innerHTML = sec('지원서', t.projects.map((p) => row('project', p.key, p.name, [p.role, `문항 ${p.questions}개`].filter(Boolean).join(' · '), p.deletedAt)))
      + sec('소재', t.materials.map((m) => row('material', m.key, m.title || '제목 없는 소재', (m.material.tags || []).map((x) => '#' + x).join(' '), m.deletedAt)))
      + sec('자격·스펙', (t.specs || []).map((x) => row('spec', x.key, x.name || '이름 없는 항목', typeof specKindLabel === 'function' ? specKindLabel(x.kind) : '', x.deletedAt)))
      + sec('파일', t.files.map((f) => row('file', f.key, f.name, [f.project, fmtSize(f.size)].filter(Boolean).join(' · '), f.deletedAt)))
      || '<p class="muted">휴지통이 비어 있습니다.</p>';
  }

  async function trashRestore(kind, key) {
    try {
      const r = await api('POST', '/trash/restore', { kind, key });
      if (kind === 'spec' && r.spec) {
        if (!S.specs.some((x) => x.id === r.spec.id)) { S.specs.unshift(r.spec); markListDirty('specs'); }
        toast(`‘${r.spec.name || '항목'}’을(를) 복구했습니다 (넣어 둔 파일도 그대로)`);
      }
      if (kind === 'project' && r.project) {
        if (!findProject(r.project.id)) S.projects.push(normalizeProject(r.project));
        ProjectFiles.changed(r.project.id);
        toast(`‘${r.project.name}’을(를) 복구했습니다`);
      } else if (kind === 'material' && r.material) {
        if (!S.materials.some((m) => m.id === r.material.id)) { S.materials.unshift(r.material); markMatDirty(); }
        toast('소재를 복구했습니다');
      } else if (kind === 'file') {
        if (!String(r.pid).startsWith('spec_')) ProjectFiles.changed(r.pid);
        else await SpecFiles.load(r.pid.slice(5), true);
        const owner = String(r.pid).startsWith('spec_') ? S.specs.find((x) => 'spec_' + x.id === r.pid)?.name : findProject(r.pid)?.name;
        toast(`‘${r.name}’을(를) ${owner || '원래 자리'} 파일로 복구했습니다`);
      }
      renderNav();
    } catch (e) {
      toast('복구하지 못했습니다: ' + e.message, 'error');
    }
    loadTrash();
  }


  Object.assign(ACTIONS, {
    // 휴지통
    'trash-restore': (el) => trashRestore(el.dataset.kind, el.dataset.key),
    'trash-purge': async (el) => {
      try { await api('POST', '/trash/purge', { kind: el.dataset.kind, key: el.dataset.key }); toast('완전히 지웠습니다'); } catch (e) { toast('지우지 못했습니다: ' + e.message, 'error'); }
      loadTrash();
    },
    'trash-empty': async () => {
      const r = await api('POST', '/trash/empty', {});
      toast(`${r.removed}개를 완전히 지웠습니다`);
      await loadTrash();
    },
  });

  return renderTrash;
})();
