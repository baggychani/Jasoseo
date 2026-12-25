// 기기 연동 화면 (DailyLanguages와 같은 방식)
// - 사이드바 아래 연동 카드 · 연동 창(연결 전 / 고른 폴더 비교 / 연결됨)
// - 다른 컴퓨터가 쓰는 중 · 받는 중 · 폴더 없음일 때 화면 전체를 가리는 안내 (닫을 수 없음)
// app.js 다음에 읽힘 (api, esc, $, toast, saveAll, fmt, fmtTime 사용)
'use strict';

const SY_SVG = (d) => `<svg viewBox="0 0 24 24" aria-hidden="true">${d}</svg>`;
const SY_I = {
  cloud: SY_SVG('<path d="M7 18.5h10.2a4.3 4.3 0 0 0 .6-8.56A6 6 0 0 0 6.3 9.2 4.66 4.66 0 0 0 7 18.5z"/>'),
  sync: SY_SVG('<path d="M19.5 12a7.5 7.5 0 0 1-13.1 5M4.5 12a7.5 7.5 0 0 1 13.1-5"/><path d="M17.8 3.8v3.4h-3.4M6.2 20.2v-3.4h3.4"/>'),
  laptop: SY_SVG('<rect x="4.5" y="5.5" width="15" height="10" rx="1.6"/><path d="M2.5 18.5h19"/>'),
  warn: SY_SVG('<path d="M12 4.2 2.9 19.5h18.2z"/><path d="M12 10v4.2M12 16.9v.1"/>'),
  folder: SY_SVG('<path d="M3.5 7.5a2 2 0 0 1 2-2h4l2 2.2h7a2 2 0 0 1 2 2v7.8a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z"/>'),
};
const GDRIVE_DL = 'https://www.google.com/drive/download/';
const DRIVE_LOGO = '<img class="drive-logo" src="/google-drive.png" alt="">';
const SY_DISCONNECT = `<gc-delete-button data-off variant="last-thread" label="연결 끊기"
  title="길게 눌러 연결 끊기" duration="4000"></gc-delete-button>`;

// 서버가 준 연동 상태 (/api/info, /api/sync)
S.sync = null;

async function syncJ(method, url, body) {
  const r = await fetch('/api/sync' + url, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined,
  });
  let data = null;
  try { data = await r.json(); } catch { /* noop */ }
  if (!r.ok) throw Object.assign(new Error(data?.error || '오류가 났어요'), { status: r.status, data });
  return data;
}

async function loadSync() {
  try { S.sync = await syncJ('GET', ''); } catch { /* 서버가 잠깐 꺼져 있음 */ }
  return S.sync;
}

const syncAgo = (t) => {
  const s = Math.max(0, Math.round((Date.now() - t) / 1000));
  return s < 60 ? '방금' : s < 3600 ? `${Math.round(s / 60)}분 전` : `${Math.round(s / 3600)}시간 전`;
};

// ---------- 사이드바 아래 연동 카드 ----------
function syncCardHTML() {
  const s = S.sync;
  if (!s || !s.on) {
    // 연결 전: '연결 안 됨' 표시 (아래 '저장됨'은 이 컴퓨터에만 저장됐다는 뜻)
    return `<button class="sync-card off" data-act="sync" title="아직 연결 안 됨 · 이 컴퓨터에만 저장돼요.\n눌러서 다른 컴퓨터와 연결하기">
      <span class="sc-ic">${SY_I.sync}</span>
      <span class="sc-text"><span class="sc-name">기기 연동<span class="sc-off">연결 안 됨</span></span><span class="save-ind"></span></span>
    </button>`;
  }
  const warn = s.state === 'missing' || s.conflicts?.length || s.mirrorError;
  return `<button class="sync-card on ${warn ? 'warn' : ''}" data-act="sync" title="${esc(s.dir)}">
    <span class="sc-ic">${s.provider === 'Google Drive' ? DRIVE_LOGO : SY_I.cloud}</span>
    <span class="sc-text"><span class="sc-name">${esc(s.provider)}${s.mirrorError ? ' · 사본 확인 필요' : ''}<i class="sc-dot"></i></span><span class="save-ind"></span></span>
  </button>`;
}

// ---------- 연동 창 ----------
async function openSyncModal() {
  await loadSync();
  if (!S.sync) { toast('서버에 연결할 수 없습니다', 'error'); return; }
  openModal('<div class="sy"></div>');
  const box = $('#modal-root .sy');
  let poll = null;
  const stop = () => clearInterval(poll);
  // 창이 닫히면 폴링도 멈춤
  const mo = new MutationObserver(() => { if (!document.contains(box)) { stop(); mo.disconnect(); } });
  mo.observe($('#modal-root'), { childList: true });

  const showErr = (e) => { const el = $('.sy-err', box); if (el) { el.textContent = e.message; el.hidden = false; } };
  const busy = (b, text) => {
    box.querySelectorAll('button, gc-delete-button').forEach(x => { x.disabled = true; });
    if (b && text) { b.dataset.idle = b.textContent; b.textContent = text; }
  };
  const switchTo = async (task) => {
    try {
      await requireSaved();
      await task();
      location.reload();
    } catch (e) {
      showErr(e);
      box.querySelectorAll('button, gc-delete-button').forEach(x => {
        x.disabled = false;
        x.reset?.();
        if (x.dataset.idle) x.textContent = x.dataset.idle;
      });
    }
  };
  const head = (title, sub, drive = false) => `
    <div class="modal-head"><div class="sy-heading">${drive ? DRIVE_LOGO : ''}<div><h3>${title}</h3>${sub ? `<p class="sy-sub">${sub}</p>` : ''}</div></div>
      <button class="icon-btn" data-act="modal-close" aria-label="닫기">✕</button></div>`;

  // 1) 연결 전: 서비스 목록. Google Drive는 늘 맨 위 (없으면 "설치"), 설치하면 창을 연 채로 자동으로 "연결"로 바뀜
  const viewOff = () => {
    stop();
    const cands = S.sync.candidates || [];
    const g = cands.find((c) => c.kind === 'gdrive');
    const rows = [
      g ? { ...g, act: 'connect' } : { kind: 'gdrive', label: 'Google Drive', path: null, act: 'install' },
      ...cands.filter((c) => c !== g).map((c) => ({ ...c, act: 'connect' })),
    ];
    box.innerHTML = `${head('기기 연동', '다른 컴퓨터에서도 같은 자소서를 이어서 써요.')}
      <div class="sy-list">${rows.map((c, i) => `
        <div class="sy-row">
          <span class="sy-svc k-${c.kind}">${c.kind === 'gdrive' ? DRIVE_LOGO : SY_I.cloud}</span>
          <span class="sy-text"><span class="sy-name">${esc(c.label)}${c.has ? '<span class="sy-tag">자소서 데이터 있음</span>' : ''}</span>
            <span class="sy-desc">${c.path ? esc(c.target || c.path) : '데스크톱 앱을 설치하면 바로 연결할 수 있어요'}</span></span>
          ${c.act === 'install' ? '<button class="btn small" data-install>설치</button>' : `<button class="btn small primary" data-i="${i}">연결</button>`}
        </div>`).join('')}
      </div>
      <ul class="sy-how">
        <li>두 컴퓨터에 같은 구글 계정으로 <b>Google Drive 데스크톱 앱</b>을 설치해요.</li>
        <li>한 번에 한 컴퓨터에서만 고쳐요. 다른 쪽에서 쓰는 중이면 기다렸다가 열려요.</li>
      </ul>
      <p class="sy-err" hidden></p>
      <div class="sy-foot"><button class="sy-link" data-pick>${SY_I.folder}다른 폴더 고르기</button></div>`;
    box.querySelectorAll('[data-i]').forEach((b) => b.addEventListener('click', () => viewPreview(rows[Number(b.dataset.i)])));
    $('[data-install]', box)?.addEventListener('click', () => window.open(GDRIVE_DL, '_blank'));
    $('[data-pick]', box).addEventListener('click', async (e) => {
      const b = e.currentTarget;
      b.disabled = true;
      try { const r = await syncJ('POST', '/pick', {}); if (r.path) viewPreview({ path: r.path, label: providerOfPath(r.path) }); } catch (x) { showErr(x); }
      b.disabled = false;
    });
    if (!g) poll = setInterval(async () => {
      await loadSync();
      if (S.sync?.candidates?.some((c) => c.kind === 'gdrive')) viewOff();
    }, 4000);
  };

  const sumRow = (label, x) => `
    <div class="sy-kv"><span class="sy-k">${label}</span>
      <span class="sy-v">${x?.hasData
        ? `<b>${fmt(x.projects)}</b>개 지원서 · 문항 ${fmt(x.questions)} · 소재 ${fmt(x.materials)} · 자격·스펙 ${fmt(x.specs)} · 파일 ${fmt(x.files)}<br><small>본문 ${fmt(x.chars)}자${x.last ? ` · 마지막 수정 ${esc(fmtTime(x.last))}` : ''}</small>`
        : '<span class="muted">데이터 없음</span>'}</span></div>`;

  // 2) 고른 폴더: 폴더의 데이터와 이 컴퓨터 데이터를 나란히 보고 고름
  const viewPreview = async (c) => {
    stop();
    let pv;
    try { await requireSaved(); pv = await syncJ('POST', '/preview', { path: c.path }); }
    catch (e) {
      showErr(e);
      const err = $('.sy-err', box);
      if (e.data?.syncConflict && err) {
        const fix = Object.assign(document.createElement('div'), { className: 'sy-fix' });
        $('.sy-fix', box)?.remove();
        err.after(fix);
        showSyncFiles(fix, c.path, () => viewPreview(c));
      }
      return;
    }
    const there = pv.there.hasData;
    const provider = c.label || providerOfPath(c.path);
    box.innerHTML = `${head(`${esc(provider)}에 연결`, `<code class="sy-path">${esc(pv.target)}</code>`, c.kind === 'gdrive' || provider === 'Google Drive')}
      ${sumRow('폴더', pv.there)}
      ${sumRow('이 컴퓨터', pv.here)}
      <p class="sy-note">${there ? '나중에 연결하는 컴퓨터라면 <b>폴더 데이터 쓰기</b>를 고르세요. ' : ''}바뀌는 쪽 데이터는 이 컴퓨터의 데이터 폴더 옆 <code>data-backups</code>에 보관해요.</p>
      <p class="sy-err" hidden></p>
      <div class="sy-foot">
        <button class="btn ghost" data-back>뒤로</button><span class="sp"></span>
        ${there ? '<button class="btn ghost" data-use="here">이 컴퓨터 데이터로 덮기</button><button class="btn primary" data-use="there">폴더 데이터 쓰기</button>'
          : '<button class="btn primary" data-use="here">이 컴퓨터 데이터 옮기기</button>'}
      </div>`;
    $('[data-back]', box).addEventListener('click', viewOff);
    box.querySelectorAll('[data-use]').forEach((b) => b.addEventListener('click', () => {
      // 폴더에 데이터가 있는데 덮어쓰기: 한 번 더 확인
      if (b.dataset.use === 'here' && there && !b.dataset.sure) { b.dataset.sure = '1'; b.textContent = '정말 덮어쓰기'; b.classList.replace('ghost', 'danger-fill'); return; }
      busy(b, '연결하는 중…');
      switchTo(() => syncJ('POST', '/connect', { path: c.path, use: b.dataset.use, preview: pv.preview, overwrite: b.dataset.sure === '1' }));
    }));
  };

  // 3) 연결됨
  const viewOn = () => {
    const s = S.sync;
    const missing = s.state === 'missing';
    const drive = s.provider === 'Google Drive';
    const title = missing ? '동기화 폴더를 찾을 수 없어요' : `${esc(s.provider)} 연동됨`;
    box.innerHTML = `${head(title, `<code class="sy-path">${esc(s.dir)}</code>`, drive)}
      <div class="sy-kv"><span class="sy-k">이 컴퓨터</span><span class="sy-v">${esc(s.me)}${s.held ? ' <span class="sy-tag ok">지금 쓰는 중</span>' : ''}</span></div>
      <div class="sy-kv"><span class="sy-k">이 컴퓨터 사본</span><span class="sy-v"><code class="sy-path">${esc(s.local)}</code><br><small>${s.mirrorAt ? '마지막 사본 확인 · ' + esc(fmtTime(s.mirrorAt)) : '첨부파일까지 복사한 다음 사본을 교체해요.'}</small></span></div>
      ${PhoneNotes.summary.text ? `<div class="sy-kv"><span class="sy-k">폰에서 고친 글</span><span class="sy-v">${PhoneNotes.summary.text} · <button class="link-btn" data-phone>보기</button></span></div>` : ''}
      ${PhoneNotes.summary.unread ? `<p class="sy-warn"><b>폰에서 온 글 ${PhoneNotes.summary.unread}개를 아직 읽지 못했어요.</b><br>드라이브가 받는 중이면 조금 뒤 저절로 들어와요. 계속 보이면 자소서랍을 최신 버전으로 업데이트해 주세요. 글은 그대로 남아 있어요.</p>` : ''}
      ${s.mirrorError ? `<p class="sy-warn"><b>이 컴퓨터의 사본을 갱신하지 못했어요.</b><br>${esc(s.mirrorError)}</p>` : ''}
      ${s.conflicts?.length ? `<p class="sy-warn"><b>충돌 사본이 있어요</b> · ${s.conflicts.map(esc).join(', ')}<br>두 컴퓨터에서 동시에 고쳤을 수 있어요. 폴더를 열어 확인해 주세요.</p>` : ''}
      ${s.twin ? `<p class="sy-warn"><b>연동 폴더가 하나 더 있어요</b> · <code class="sy-path">${esc(s.twin)}</code><br>옛 버전에서 다시 연결하면 따로 생길 수 있어요. 그 폴더에만 있는 글이 있는지 확인해 주세요.</p>` : ''}
      ${s.renameTo && !s.twin && !missing ? `<div class="sy-fix"><p>폴더 이름을 <b>${esc(s.renameTo)}</b>으로 바꿀 수 있어요. 글과 첨부파일은 그대로예요. <b>다른 컴퓨터를 모두 최신 버전으로 업데이트하고 자소서랍을 닫은 뒤</b> 눌러 주세요. 다른 컴퓨터는 바뀐 이름을 저절로 찾아가요.</p>
        <button class="btn" data-rename>폴더 이름 바꾸기</button></div>` : ''}
      ${missing ? '<p class="sy-warn">연결을 끊으면 이 컴퓨터의 마지막 사본으로 열립니다.</p>' : ''}
      <p class="sy-err" hidden></p>
      <div class="sy-foot">
        ${missing ? '' : `<button class="btn" data-open>${SY_I.folder}폴더 열기</button>`}
        <span class="sp"></span>${SY_DISCONNECT}
      </div>`;
    $('[data-phone]', box)?.addEventListener('click', PhoneNotes.openList);
    $('[data-open]', box)?.addEventListener('click', () => syncJ('POST', '/open-folder', {}).catch(showErr));
    $('[data-rename]', box)?.addEventListener('click', e => {
      busy(e.currentTarget, '바꾸는 중…');
      switchTo(async () => {
        await syncJ('POST', '/rename-folder', {});
        sessionStorage.setItem('sync-renamed', s.renameTo);
      });
    });
    $('[data-off]', box).addEventListener('gc-confirm', e => {
      if (e.currentTarget.disabled || !box.isConnected) return;
      busy();
      switchTo(() => disconnectSync(missing, s.localCopy === false));
    });
  };

  (S.sync.on ? viewOn : viewOff)();
}

// 마지막 한 올이 끊긴 뒤 두 조각이 제자리로 돌아올 때까지 화면을 유지한다.
async function disconnectSync(useLocal, empty) {
  await Promise.all([syncJ('POST', '/disconnect', { useLocal, empty }), new Promise(resolve => setTimeout(resolve, 600))]);
}

function providerOfPath(p = '') {
  return /My Drive|내 드라이브|Google Drive/i.test(p) ? 'Google Drive' : /OneDrive/i.test(p) ? 'OneDrive' : /Dropbox/i.test(p) ? 'Dropbox' : '동기화 폴더';
}

// ---------- 가림막: 다른 컴퓨터가 쓰는 중 · 받는 중 · 폴더 없음 ----------
let syWall = null, syWallTimer = null, syWallSince = 0;

function showSyncWall(info) {
  if (!info) return;
  if (info.state === 'reload') { reloadAfterSave(); return; }
  S.sync = { ...(S.sync || {}), ...info };
  if (!syWall) {
    syWall = document.createElement('div');
    syWall.className = 'sywall';
    document.body.appendChild(syWall);
    syWallSince = Date.now();
    syWall.addEventListener('click', onWallClick);
    syWall.addEventListener('gc-confirm', onWallClick);
    syWallTimer = setInterval(checkWall, 3000);
  }
  renderWall(info);
}
window.addEventListener('focus', () => { if (syWall) checkWall(true); });

function hideSyncWall() {
  if (!syWall) return;
  clearInterval(syWallTimer);
  syWall.remove();
  syWall = null;
}

// 다른 컴퓨터가 바꾼 데이터를 새로 불러오기 전에, 이 화면에서 아직 저장 안 된 내용을 먼저 저장해 봄.
// 같은 지원서를 그쪽에서도 고쳤으면 서버가 409로 막고 "어느 쪽을 쓸까요?" 창이 뜸 → 고른 뒤 이어서 씀
// (그냥 새로고침하면 임시본만 남고, 그쪽 저장 시각이 더 늦으면 복구 배너도 안 떠서 모르고 지나감)
let syReloading = false;
async function reloadAfterSave() {
  if (syReloading) return;
  syReloading = true;
  const dialog = editingModal();
  if (dialog) {
    hideSyncWall();
    dialog.addEventListener('modal-closed', () => {
      syReloading = false;
      reloadAfterSave();
    }, { once: true });
    return;
  }
  if (hasPendingWrites()) {
    hideSyncWall();
    try { await saveAll(); } catch { /* 아래에서 판단 */ }
  }
  if (S.conflict || hasPendingWrites()) { syReloading = false; return; } // 충돌 창 · 저장 실패 → 새로고침 안 함
  location.reload();
}

function renderWall(info) {
  const waitedLong = Date.now() - syWallSince > 10000;
  const prov = esc(info.provider || providerOfPath(info.dir));
  // 길게 누르는 버튼이 있는 화면은 다시 그리지 않는다. 주기적인 상태 확인이 누르고 있는 버튼을 없앤다.
  const view = [info.state, info.reason, info.dir, info.localCopy].join('|');
  if ($('[data-off]', syWall)?.dataset.view === view) return;
  const leave = info.localCopy === false
    ? '연결을 끊으면 폴더는 그대로 두고 빈 상태로 열립니다.' : '연결을 끊으면 이 컴퓨터의 마지막 사본으로 열립니다.';
  let icon = prov === 'Google Drive' ? DRIVE_LOGO : SY_I.cloud, body;
  if (info.state === 'conflict') {
    icon = SY_I.warn;
    body = `<h2>기기 사용 표시를 확인할 수 없어요</h2>
      <p>두 컴퓨터에서 동시에 저장되지 않도록 편집을 잠시 멈췄어요. 다른 컴퓨터에서 앱을 닫고 ${prov} 동기화가 끝나면 저절로 열려요.</p>
      <div class="sy-live"><i></i>자동으로 다시 확인하는 중</div>
      <div class="sy-fix"><p>계속 열리지 않으면 여기서 정리할 수 있어요. 글과 첨부파일은 건드리지 않아요.</p>
        <button class="btn primary" data-fix>사용 표시 정리하기</button></div>
      <p class="sy-out">${leave} ${prov}의 글은 그대로 남아요.</p>
      <div class="sy-acts">${SY_DISCONNECT}</div>`;
  } else if (info.state === 'busy') {
    icon = SY_I.laptop;
    body = `<h2>다른 컴퓨터에서 쓰는 중이에요</h2>
      <p><b>${esc(info.other?.name || '다른 컴퓨터')}</b>에서 앱 창을 닫거나 10분 동안 쓰지 않으면 여기서 바로 열려요.</p>
      <div class="sy-live"><i></i>기다리는 중${info.other?.at ? ` · ${syncAgo(info.other.at)} 확인` : ''}</div>
      <div class="sy-acts"><button class="btn" data-take>여기서 쓰기</button></div>
      <small class="sy-fine">그쪽에서 아직 저장되지 않은 내용은 그쪽 브라우저에 임시본으로 남아요</small>`;
  } else if (info.state === 'waiting' && info.reason === 'projects') {
    body = `<h2>폴더에 지원서가 아직 없어요</h2>
      <p>${prov} 동기화가 끝나면 바로 열려요.</p>
      <p class="sy-wpath"><code class="sy-path">${esc(info.dir || '')}</code></p>
      <p>${leave}</p>
      <div class="sy-acts"><button class="btn primary" data-retry>다시 확인</button>${SY_DISCONNECT}</div>`;
  } else if (info.state === 'waiting') {
    body = `<h2>데이터를 받는 중이에요</h2>
      <p>${info.reason === 'files' ? '첨부 파일 폴더가 아직 내려오지 않았어요.'
        : info.other?.name ? `<b>${esc(info.other.name)}</b>에서 고친 내용이 아직 다 내려오지 않았어요.`
        : '지난번에 저장한 글이나 첨부파일이 아직 다 내려오지 않았어요. 이 컴퓨터의 사본은 그대로 보관하고 있어요.'}</p>
      <div class="sy-live"><i></i>동기화 기다리는 중</div>
      ${waitedLong ? '<div class="sy-acts"><button class="btn ghost" data-take>기다리지 않고 열기</button></div>' : ''}`;
  } else if (info.state === 'missing') {
    icon = prov === 'Google Drive' ? DRIVE_LOGO : SY_I.warn;
    body = `<h2>동기화 폴더를 찾을 수 없어요</h2>
      <p>${prov} 앱이 켜져 있고 로그인돼 있는지 확인해 주세요.</p>
      <p class="sy-wpath"><code class="sy-path">${esc(info.dir || '')}</code></p>
      <p>${leave}</p>
      <div class="sy-acts"><button class="btn primary" data-retry>다시 확인</button>${SY_DISCONNECT}</div>`;
  } else body = '<h2>여는 중…</h2>';
  syWall.innerHTML = `<div class="sywall-card"><span class="sy-big ${info.state === 'missing' ? 'warn' : ''}">${icon}</span>${body}</div>`;
  $('[data-fix]', syWall)?.addEventListener('click', () => showSyncFiles($('.sy-fix', syWall), undefined, () => checkWall(true)));
  const off = $('[data-off]', syWall);
  if (off) Object.assign(off.dataset, { view, empty: info.localCopy === false ? '1' : '' });
}

// 겹친 관리 파일을 보여 주고, 확인한 목록 그대로일 때만 하나로 정리한다.
async function showSyncFiles(host, path, done) {
  const fail = e => { host.innerHTML = `<p class="sy-err">${esc(e.message)}</p><button class="btn" type="button">다시 보기</button>`; $('button', host).onclick = () => showSyncFiles(host, path, done); };
  host.querySelectorAll('button').forEach(b => { b.disabled = true; });
  let info;
  try { info = await syncJ('POST', '/conflict', { path }); } catch (e) { return fail(e); }
  const rows = info.files.map(f => `<li><code>${esc(f.name)}</code><small>${!f.ok ? '읽을 수 없는 파일'
    : f.kind === 'folder' ? '폴더 식별 정보' : `${esc(f.device || '이름 없는 컴퓨터')} · ${esc(fmtTime(f.at))} · ${f.held ? '쓰는 중으로 표시됨' : '사용 끝남'}`}</small></li>`).join('');
  host.innerHTML = `${rows ? `<ul class="sy-files">${rows}</ul>` : '<p>사용 표시 파일이 사라졌어요. 새로 만들게요.</p>'}
    <p>${rows ? '가장 최근 표시 하나만 남기고, 지금 파일은 이 컴퓨터에 보관해요. ' : ''}<b>다른 컴퓨터의 자소서랍을 모두 닫은 뒤</b> 눌러 주세요. 1.4.0 이하를 쓰는 컴퓨터가 있으면 최신 버전을 먼저 설치하세요.</p>
    <button class="btn primary" type="button">모두 닫았어요, 정리하기</button>`;
  $('button', host).onclick = async e => {
    e.currentTarget.disabled = true;
    try { await syncJ('POST', '/repair', { path, token: info.token }); await done(); } catch (x) { fail(x); }
  };
}

// 3초마다 다시 확인. 이 창을 보고 있을 때만 잡으러 감
// (자리를 비운 컴퓨터의 열린 창이 데이터를 계속 붙잡지 않게)
async function checkWall(force) {
  if (!syWall) return;
  if (!force && !document.hasFocus()) {
    const s = await loadSync();
    if (s && syWall) renderWall({ ...s, state: s.state === 'ok' || s.state === 'idle' ? 'busy' : s.state });
    return;
  }
  const r = await fetch('/api/projects').catch(() => null);
  if (!r) return;
  if (r.ok) { reloadAfterSave(); return; }
  if (r.status === 423) {
    const { sync: s } = await r.json();
    if (s?.state === 'reload') reloadAfterSave(); else if (s && syWall) renderWall(s);
  }
}

async function onWallClick(e) {
  const b = e.target.closest(e.type === 'gc-confirm' ? '[data-off]' : 'button');
  if (!b || b.disabled) return;
  if (b.hasAttribute('data-retry')) { b.disabled = true; await checkWall(true); b.disabled = false; return; }
  if (b.closest('.sy-fix')) return;
  b.disabled = true;
  try {
    const off = b.hasAttribute('data-off');
    if (off) await disconnectSync(true, b.dataset.empty === '1');
    else await syncJ('POST', '/takeover', { useLocal: false });
    clearInterval(syWallTimer);
    if (off) location.reload(); // 데이터 폴더가 바뀜 → 그대로 다시 엶
    else reloadAfterSave();
  } catch (e) { b.disabled = false; b.reset?.(); toast(e.message, 'error'); }
}

// ---------- 쓰는 중 알리기 · 닫을 때 내려놓기 ----------
// 입력·클릭이 있으면 1분에 한 번 "쓰는 중"을 알림 (10분 쉬면 내려놓는 시계를 다시 맞춤)
let syActiveAt = 0;
function syncActive() {
  if (!S.sync?.on || syWall || Date.now() - syActiveAt < 60 * 1000) return;
  syActiveAt = Date.now();
  fetch('/api/sync/active', { method: 'POST' }).catch(() => {});
}
document.addEventListener('keydown', syncActive, true);
document.addEventListener('pointerdown', syncActive, true);

// 앱 창을 닫을 때: 사용 중 표시 내려놓기 (서버가 잠깐 뒤에 놓음 → 마지막 저장이 먼저 끝나게)
window.addEventListener('pagehide', () => {
  if (S.sync?.on) navigator.sendBeacon('/api/sync/release');
});

// 이름을 바꾸고 새로 연 화면에서 한 번 알린다.
document.addEventListener('DOMContentLoaded', () => {
  const name = sessionStorage.getItem('sync-renamed');
  if (!name) return;
  sessionStorage.removeItem('sync-renamed');
  toast(`연동 폴더 이름을 ${name}으로 바꿨어요`);
});
