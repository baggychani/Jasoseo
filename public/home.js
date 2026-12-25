'use strict';

// 홈과 왼쪽 내비게이션이 같은 지원서 순서와 상태 표시를 사용한다.
const { renderHome, renderNav, HomeUndo } = (() => {
  // 고정한 지원서가 맨 위, 그다음 작성 중(마감 순) → 끝난 것(최근 순)
  function sortProjects(list) {
    const active = (p) => p.status === 'writing' || p.status === 'hold';
    return [...list].sort((a, b) => {
      if (!!a.pinned !== !!b.pinned) return a.pinned ? -1 : 1;
      if (active(a) !== active(b)) return active(a) ? -1 : 1;
      if (active(a)) {
        const da = a.deadline ? new Date(a.deadline).getTime() : Infinity;
        const db = b.deadline ? new Date(b.deadline).getTime() : Infinity;
        if (da !== db) return da - db;
      }
      return (b.updatedAt || 0) - (a.updatedAt || 0);
    });
  }

  // 두 메뉴는 순서와 현재 화면을 공유하고, 접었을 때만 축약 이름을 쓴다.
  const navItems = [
    { view: 'home', label: '홈' },
    { view: 'specs', label: '자격·스펙', short: '스펙', count: true },
    { view: 'materials', label: '소재 창고', short: '소재', count: true },
    { view: 'search', label: '답변 검색', short: '검색' },
    { view: 'trash', label: '휴지통' },
  ];

  // 화면 배율마다 그 크기에 맞춰 그린 그림을 골라 써야 작은 메뉴에서도 선이 또렷하다.
  const navIcon = view => `<img class="nav-icon" src="/nav-${view}-24.png"
    srcset="${[[36, 1.5], [48, 2], [72, 3]].map(([px, x]) => `/nav-${view}-${px}.png ${x}x`).join(', ')}" alt="" draggable="false">`;

  function navLinks(compact) {
    return navItems.map(({ view, label, short, count }) => {
      const href = view === 'home' ? '#/' : '#/' + view;
      const active = S.route.view === view ? 'active' : '';
      const amount = count && !compact ? `<span class="count">${liveItems(view).length}</span>` : '';
      return `<a href="${href}" class="${compact ? 'rail-tab ' : ''}${active}" title="${label}">${navIcon(view)}<span>${compact && short ? short : label}</span>${amount}</a>`;
    }).join('');
  }

  const updateButton = compact => `<button id="update-notice" class="btn primary upd-notice ${compact ? 'compact' : ''}" data-act="update-open"
    title="${esc(S.updateNotice || '')}" ${S.updateNotice ? '' : 'hidden'}>${compact ? '업데이트' : esc(S.updateNotice || '')}</button>`;

  function renderNav() {
    const dev = document.documentElement.dataset.devStatus;
    if (S.prefs.navHidden) {
      $('#nav').innerHTML = `
      <div class="nav-rail">
        <div class="rail-head"><button class="icon-btn panel-btn" data-act="toggle-nav" title="메뉴 펼치기 (Ctrl+B)" aria-label="메뉴 펼치기">${LOGO}</button></div>
        ${navLinks(true)}
        ${PhoneNotes.button(true)}
        ${updateButton(true)}
        <span class="save-ind"></span>
        ${dev ? `<button class="dev-rail" data-act="toggle-nav" title="개발판 v${APP_VERSION} · ${esc(dev)}" aria-label="개발판 v${APP_VERSION} · ${esc(dev)} · 메뉴 펼치기">DEV</button>` : ''}
      </div>`;
      return;
    }
    const ps = sortProjects(S.projects);
    $('#nav').innerHTML = `
      <div class="brand-row">
        <a class="brand" href="#/">${LOGO}<span class="bn">자소서랍</span></a>
        <button class="icon-btn panel-btn" data-act="toggle-nav" title="메뉴 접기 (Ctrl+B)" aria-label="메뉴 접기">${toolIcon('foldLeft')}</button>
      </div>
      <nav class="nav-links">${navLinks(false)}</nav>
      <div class="nav-sec"><span>지원서</span><button class="icon-btn" data-act="new-project" title="새 지원서" aria-label="새 지원서">+</button></div>
      <div class="nav-projects">
        ${ps.map((p) => {
          const dd = p.status === 'writing' ? dday(p.deadline) : null;
          return `<a href="#/p/${p.id}" class="navproj ${S.route.pid === p.id ? 'active' : ''} ${p.status !== 'writing' ? 'inactive' : ''} ${p.pinned ? 'pinned' : ''}">
            <span class="np-name">${p.pinned ? PIN_SVG : ''}${esc(p.name)}</span>
            ${dd ? `<span class="dd ${dd.cls}">${dd.label}</span>` : statusPill(p.status, 'np-st')}
            ${pinBtn(p)}
          </a>`;
        }).join('') || '<p class="nav-empty">아직 지원서가 없습니다.</p>'}
      </div>
      <div class="nav-foot">
        ${syncCardHTML()}
        <div class="foot-acts">
          <button class="foot-btn" data-act="export-all" title="전체 백업 또는 현재 내용 내보내기">${NAV_I.download}<span>백업</span></button>
          <button class="foot-btn" data-act="show-info" title="데이터가 저장되는 폴더">${NAV_I.folder}<span>데이터</span></button>
          <button class="foot-btn" data-act="theme-toggle" title="${S.prefs.theme === 'dark' ? '밝은 화면으로' : '어두운 화면으로'}">${S.prefs.theme === 'dark' ? NAV_I.sun : NAV_I.moon}<span>${S.prefs.theme === 'dark' ? '라이트' : '다크'}</span></button>
        </div>
        <div class="nav-credit">© 2026 배기찬 · <button data-act="whats-new" title="새로워진 점 보기" aria-label="버전 ${APP_VERSION}, 새로워진 점 보기">v${APP_VERSION}</button></div>
        ${dev ? `<div class="dev-status">개발판 · ${esc(dev)}</div>` : ''}
        ${PhoneNotes.button(false)}
        ${updateButton(false)}
      </div>`;
  }

  // ---------- 홈 ----------
  // 기기 시각으로 고른다. 홈에서 고정 순서 등을 바꿀 때는 같은 문구를 유지한다.
  const homeGreetings = [
    [5, ['고요한 새벽이에요. 반가워요.', '새벽까지 애쓰셨어요.', '지금 떠오른 생각은 한 줄만 남겨도 충분해요.', '잠깐 눈을 붙이고 아침에 다시 읽어 봐도 좋아요.']],
    [11, ['좋은 아침이에요!', '잘 주무셨어요? 오늘도 반가워요.', '오늘 아침의 한 줄이 멋진 첫 문장이 될지도 몰라요.', '새로운 하루, 가장 쓰고 싶은 이야기부터 시작해 봐요.']],
    [14, ['어느새 점심시간이네요. 식사는 하셨어요?', '반가워요. 오전은 잘 보내셨나요?', '오전에 떠오른 생각이 있다면 지금 적어 두세요.', '잠깐 쉬었다 읽으면 더 잘 보이는 문장도 있어요.']],
    [18, ['안녕하세요! 오후도 잘 보내고 계신가요?', '반가워요. 벌써 오후네요.', '오늘 한 문장만 더 다듬어도 어제보다 나아진 글이에요.', '가장 생생하게 기억나는 장면부터 써 볼까요?']],
    [22, ['좋은 저녁이에요!', '오늘 하루도 수고 많으셨어요.', '오늘의 노력이 내일의 좋은 소식으로 돌아오길 바라요.', '오늘 쓴 글에서 가장 마음에 드는 문장은 무엇인가요?']],
    [24, ['늦은 밤이네요. 오늘도 반가워요.', '오늘 하루, 잘 마무리하고 계신가요?', '오늘 적어 둔 한 줄 덕분에 내일은 시작이 조금 더 쉬울 거예요.', '여기까지 써 온 것만으로도 꽤 멀리 오셨어요.']],
  ];
  const greetingScenes = { 5: 'sleep', 11: 'pencil', 14: 'plane', 18: 'pencil', 22: 'plane', 24: 'sleep' };
  // 확인 기간에만 사용한다. false로 돌리면 시간대별 장면을 그대로 따른다.
  const previewKongiOnReload = true;
  let previewScene;
  function homeScene(end) {
    const normal = greetingScenes[end];
    if (!previewKongiOnReload) return normal;
    if (previewScene) return previewScene;
    const order = ['sleep', 'pencil', 'plane'];
    previewScene = normal;
    try {
      const key = 'jasoseorab:kongi-preview';
      if (performance.getEntriesByType('navigation')[0]?.type === 'reload') {
        const previous = sessionStorage.getItem(key) || normal;
        previewScene = order[(order.indexOf(previous) + 1) % order.length];
      }
      sessionStorage.setItem(key, previewScene);
    } catch { /* 탭 저장소 사용이 제한된 경우에도 홈은 정상적으로 표시한다. */ }
    return previewScene;
  }
  let greetingTimer, greetingUntil, greetingText;
  function updateHomeGreeting() {
    clearTimeout(greetingTimer);
    const el = $('.home-greeting');
    if (!el) return;
    const now = new Date();
    const [end, lines] = homeGreetings.find(([hour]) => now.getHours() < hour);
    const next = new Date(now);
    next.setHours(end, 0, 0, 0);
    const kongi = $('.home-kongi jaso-kongi');
    const changed = greetingUntil !== next.getTime();
    if (changed) {
      greetingUntil = next.getTime();
      greetingText = lines[Math.floor(Math.random() * lines.length)];
    }
    el.textContent = undo ? '후련하게 버렸어요. 다음 글로 가 볼까요?' : greetingText;
    const scene = homeScene(end);
    if (kongi.getAttribute('scene') !== scene) kongi.setAttribute('scene', scene);
    greetingTimer = setTimeout(updateHomeGreeting, next - now);
  }

  // ---------- 지원서를 버린 직후 ----------
  // 다른 화면으로 가면 route()가 치우고 원래 인사말로 돌아온다.
  let undo = null;
  const HomeUndo = {
    offer(info) {
      undo = info;
      renderHome();
    },
    clear() {
      undo?.tear?.close(true);
      undo = null;
    },
  };

  async function undoDelete(button) {
    const item = undo;
    if (!item || button.disabled) return;
    button.disabled = true;
    let project;
    try {
      await requireSaved();
      ({ project } = await api('POST', '/trash/restore', { kind: 'project', key: item.key }));
      if (!project) throw new Error('지원서를 읽지 못했습니다.');
    } catch (e) {
      button.disabled = false;
      return toast('복구하지 못했습니다: ' + e.message, 'error');
    }
    if (!findProject(project.id)) S.projects.push(normalizeProject(project));
    ProjectFiles.changed(project.id);
    const done = `‘${project.name}’을(를) 복구했습니다`;
    // 기다리는 사이 다른 화면으로 갔다면 그 화면을 그대로 둔다.
    if (undo !== item) {
      renderNav();
      return toast(done);
    }
    undo = null; // 종이는 joinSheet가 다 붙인 뒤 치운다.
    const app = $('#app');
    app.inert = true;
    try {
      await AppMotion.joinSheet(item.tear, async () => {
        if (S.route.view !== 'home') return renderNav();
        history.replaceState(null, '', item.hash);
        await route();
        const editor = $('#ed');
        if (editor) editor.scrollTop = item.scroll;
      });
    } finally {
      if (!$('#modal-root').children.length) app.inert = false;
    }
    toast(done);
  }

  function renderHome() {
    if (undo && findProject(undo.pid)) HomeUndo.clear(); // 다른 창에서 이미 복구했다.
    // 고정 순서 등 목록만 다시 그릴 때는 콩이의 현재 장면을 유지한다.
    const currentKongi = $('.home-kongi');
    const ps = sortProjects(S.projects);
    const recent = S.projects
      .flatMap((p) => p.questions.map((q, i) => ({ p, q, i })))
      .filter((x) => x.q.updatedAt && x.q.content) // updatedAt은 본문을 실제로 고쳤을 때만 바뀜 (열어 보기만 하면 그대로)
      .sort((a, b) => b.q.updatedAt - a.q.updatedAt)
      .slice(0, 8);

    $('#main').innerHTML = `
    <div class="page home">
      <header class="page-head">
        <div class="home-welcome">
          <button class="home-kongi" type="button" data-act="play-kongi" aria-label="콩이와 놀기">
            <jaso-kongi aria-hidden="true"></jaso-kongi>
          </button>
          <div>
            <h1 class="home-greeting"></h1>
            ${undo ? `<p class="home-undo" role="status">${undo.torn ? '찢은' : '버린'} 글은 휴지통에 넣어 두었어요.
              <button class="btn small" data-act="project-undo">${undo.torn ? '다시 붙이기' : '되돌리기'}</button></p>` : ''}
          </div>
        </div>
        <div class="home-actions">
          <a class="btn" href="#/import">${UPLOAD_I}가져오기</a>
          <button class="btn primary" data-act="new-project">+ 새 지원서</button>
        </div>
      </header>
      ${listRecoveryButton('materials')}
      ${listRecoveryButton('specs')}
      ${S.broken?.length ? `
      <div class="banner warn">
        <span>읽을 수 없는 지원서 파일이 있어 목록에서 뺐습니다: <code>${S.broken.map(esc).join(', ')}</code><br>
        데이터 폴더의 <code>backups/날짜/</code>에 날짜별 사본이 있고, 문항별 수정 기록(<code>history/</code>)도 남아 있습니다.</span>
        <span><button class="btn small" data-act="show-info">데이터 폴더</button></span>
      </div>` : ''}

      ${ps.length ? `
      <div class="home-layout">
        <section>
          <h3 class="sec-title">지원서</h3>
          <div class="pcards">${ps.map(projectCard).join('')}</div>
        </section>
        <aside class="home-recent">
          <h3 class="sec-title">최근 작성</h3>
          <div class="recent-card">
          ${recent.length ? `<ul class="recent-list">${recent.map(({ p, q, i }) => `
            <li><a href="#/p/${p.id}/${q.id}">
              <span class="pl-main">${i + 1}. ${esc(q.title || '제목 없음')}</span>
              <span class="pl-sub"><span class="rl-name">${esc(p.name)}</span><span class="rl-time">${fmtTime(q.updatedAt)}</span></span>
            </a></li>`).join('')}</ul>` : '<p class="muted small">본문을 고치면 여기에 나옵니다.</p>'}
          ${typeof specExpiringHTML === 'function' ? specExpiringHTML() : ''}
          </div>
        </aside>
      </div>` : `
      <section class="hero-empty">
        ${emptyArt('home')}
        <h2 class="es-h">첫 지원서를 만들어 보세요</h2>
        <p>기관 이름과 문항을 붙여넣으면 문항이 자동으로 나뉘고,<br>분량 기준도 문항마다 맞출 수 있습니다.</p>
        <button class="btn primary" data-act="new-project">+ 새 지원서</button>
      </section>`}
    </div>`;
    if (currentKongi) $('.home-kongi').replaceWith(currentKongi);
    updateHomeGreeting();
  }

  // 똑바로 선 압정 (머리 · 몸통 · 바늘)
  const PIN_SVG = '<svg class="pin-i" viewBox="0 0 16 16" aria-hidden="true"><path d="M5 1.2h6v1.4l-1.1.8v3.2l2.4 2.3v1.4H3.7V8.9l2.4-2.3V3.4L5 2.6z"/><path d="M7.35 10.3h1.3v4.1L8 15.4l-.65-1z"/></svg>';
  // 제출 완료에만 비행기를 표시하고 홈 카드에는 모든 상태 이름을 남긴다.
  function statusPill(status, cls = 'pstatus') {
    if (!Object.hasOwn(P_STATUS, status)) return '';
    const icon = status === 'submitted' ? '<img class="ps-i" src="/plane-11.png" alt="" draggable="false">' : '';
    if (!icon && cls === 'np-st') return '';
    if (cls === 'np-st') return `<span class="np-st ps-${status}" title="${P_STATUS[status]}" role="img" aria-label="${P_STATUS[status]}">${icon}</span>`;
    return `<span class="${cls} ps-${status}">${icon}${P_STATUS[status]}</span>`;
  }
  function pinBtn(p) {
    return `<button class="pin-btn ${p.pinned ? 'on' : ''}" data-act="pin" data-pid="${p.id}" title="${p.pinned ? '고정 풀기' : '맨 위에 고정'}" aria-label="${p.pinned ? '고정 풀기' : '맨 위에 고정'}" aria-pressed="${p.pinned}">${PIN_SVG}</button>`;
  }

  function projectCard(p) {
    const dd = p.status === 'writing' ? dday(p.deadline) : null;
    const done = p.questions.filter(q => questionState(p, q).key === 'done').length;
    return `<a class="pcard ${p.pinned ? 'pinned' : ''}" href="#/p/${p.id}">
      <div class="pc-top">
        ${statusPill(p.status)}
        ${dd ? `<span class="dd ${dd.cls}">${dd.label}</span>` : ''}
        <span class="grow"></span>
        ${pinBtn(p)}
      </div>
      <div class="pc-name">${esc(p.name)}</div>
      <div class="pc-role">${esc(p.role) || '&nbsp;'}</div>
      <div class="pc-bar" aria-hidden="true"><i style="width:${p.questions.length ? done / p.questions.length * 100 : 0}%"></i></div>
      <div class="pc-foot">
        <span>문항 ${done}/${p.questions.length} 완료</span>
        <span>${p.deadline ? fmtDeadline(p.deadline) + ' 마감' : fmtTime(p.updatedAt)}</span>
      </div>
    </a>`;
  }


  Object.assign(ACTIONS, {
    'project-undo': undoDelete,
    'play-kongi': el => $('jaso-kongi', el).playClick(),
    pin: (el, e) => {
      e.preventDefault();
      e.stopPropagation();
      const p = findProject(el.dataset.pid);
      if (!p) return;
      p.pinned = !p.pinned;
      markDirty(p);
      renderNav();
      if (S.route.view === 'home') renderHome();
    },
    'toggle-nav': () => togglePanel('nav'),
  });

  return { renderHome, renderNav, HomeUndo };
})();
