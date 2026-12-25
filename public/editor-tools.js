'use strict';

// 지원서 오른쪽 패널과 참고·점검 도구
const { renderSide, renderTabBody, refreshCheck } = (() => {
  // 펼친 탭, 접힌 패널, 더보기에서 같은 순서와 도구 정의를 사용한다.
  const tools = {
    review: { title: '첨삭', short: '첨삭', render: renderReviewTab,
      icon: navSvg('<path d="M13.8 9.7a2 2 0 0 1-2 2h-5L3 14V11a2 2 0 0 1-1-1.7V4a2 2 0 0 1 2-2h7.8a2 2 0 0 1 2 2zM5 5.5h6M5 8.2h4"/>') },
    memo: { title: '메모', short: '메모', render: renderMemoTab,
      icon: navSvg('<path d="M10.8 2.6l2.6 2.6-7.6 7.6-3.3.7.7-3.3z"/><path d="M9.3 4.1l2.6 2.6"/>') },
    mat: { title: '소재', short: '소재', render: renderMatTab,
      icon: NAV_I.mat },
    files: { title: '파일', short: '파일', render: renderFilesTab,
      icon: navSvg('<path d="M12.6 7.6 8 12.2a3 3 0 0 1-4.2-4.2l4.9-4.9a2 2 0 0 1 2.8 2.8L6.7 10.7a1 1 0 0 1-1.4-1.4l4.3-4.3"/>') },
    hist: { title: '수정 기록', short: '기록', render: EditorSave.renderHistTab,
      icon: navSvg('<circle cx="8" cy="8" r="5.6"/><path d="M8 4.9V8l2.1 1.4"/>') },
    check: { title: '점검', short: '점검', render: renderCheckTab,
      icon: navSvg('<path d="M2.8 4.3l1.3 1.3 2.2-2.4M2.8 10.3l1.3 1.3 2.2-2.4M8.6 4.6h4.6M8.6 10.6h4.6"/>') },
    ai: { title: 'ChatGPT', short: 'GPT', render: renderAiTab,
      icon: '<svg class="ni" viewBox="0 0 16 16" aria-hidden="true" style="fill:currentColor;stroke:none"><path d="M6.5 1.8l1.1 3.1 3.1 1.1-3.1 1.1-1.1 3.1-1.1-3.1-3.1-1.1 3.1-1.1zM12 9.2l.6 1.7 1.7.6-1.7.6-.6 1.7-.6-1.7-1.7-.6 1.7-.6z"/></svg>' },
    similar: { title: '비슷한 문항', short: '참고', render: renderSimilarTab,
      icon: navSvg('<path d="M8 4C6 2.5 4 2 1.5 2.5v10c2.5-.5 4.5 0 6.5 1.5 2-1.5 4-2 6.5-1.5v-10C12 2 10 2.5 8 4v10"/>') },
  };

  function tabCount(n) {
    return `<span class="tab-count">${n ? fmt(n) : ''}</span>`;
  }
  function sideHeader() {
    const selected = S.prefs.tab;
    const primary = ['review', 'memo', 'mat'];
    primary.push(primary.includes(selected) ? 'files' : selected);
    const other = Object.keys(tools).filter(k => !primary.includes(k));
    const badges = {
      review: tabCount(curQuestion()?.comments.filter(c => !c.resolved).length),
      mat: tabCount(materialCount()), files: tabCount(S.fileCount[curProject()?.id]),
    };
    return `<div class="side-head">
      <div class="tabs" role="tablist" aria-label="작성 도구">
        ${primary.map(k => `<button role="tab" class="tab ${selected === k ? 'active' : ''}" data-act="tab" data-tab="${k}" aria-selected="${selected === k}" tabindex="${selected === k ? 0 : -1}" aria-controls="tab-body" id="side-tab-${k}">${k === 'similar' ? '참고' : tools[k].title}${badges[k] || ''}</button>`).join('')}
      </div>
      <details class="tool-more"><summary aria-label="도구 더보기"><span>더보기</span>${toolIcon('down')}</summary>
        <div>${other.map(k => `<button data-tab="${k}" data-act="tab">${tools[k].icon}${tools[k].title}${k === 'hist' ? ' · 비교' : ''}${badges[k] || ''}</button>`).join('')}</div>
      </details>
      <button class="icon-btn panel-btn" data-act="toggle-side" title="패널 접기 (Ctrl+\\)" aria-label="오른쪽 패널 접기">${toolIcon('foldRight')}</button>
    </div>`;
  }

  function renderSide() {
    const side = $('#side');
    if (!side) return;
    if (!Object.hasOwn(tools, S.prefs.tab)) S.prefs.tab = 'memo';
    scheduleMarks();
    // 파일 보기의 iframe은 DOM에서 떼는 순간 다시 로드된다. 탭을 옮길 때는 숨겨 둔다.
    const files = $('.project-files', side);
    if (files) {
      files.removeAttribute('id');
      files.hidden = S.prefs.sideHidden || S.prefs.tab !== 'files';
      if (files.hidden) for (const media of $$('video,audio', files)) media.pause();
    }
    for (const child of [...side.children]) if (child !== files) child.remove();
    if (S.prefs.sideHidden) {
      side.insertAdjacentHTML('afterbegin', `
      <div class="side-rail">
        <button class="icon-btn panel-btn" data-act="toggle-side" title="패널 펼치기 (Ctrl+\\)" aria-label="오른쪽 패널 펼치기">${ICON_PANEL_R}</button>
        ${Object.entries(tools).map(([k, v]) => `<button class="rail-tab ${S.prefs.tab === k ? 'active' : ''}" data-act="side-open" data-tab="${k}" title="${v.title} 열기">${v.icon}<span>${v.short}</span>${k === 'files' ? tabCount(S.fileCount[curProject()?.id]) : ''}</button>`).join('')}
      </div>`);
      return;
    }
    side.insertAdjacentHTML('afterbegin', sideHeader());
    const body = files && !files.hidden ? files : document.createElement('div');
    if (!body.isConnected) side.append(body);
    body.classList.add('tab-body');
    if (S.prefs.tab === 'files') body.classList.add('project-files');
    body.id = 'tab-body';
    body.setAttribute('role', 'tabpanel');
    body.setAttribute('aria-labelledby', 'side-tab-' + S.prefs.tab);
    renderTabBody();
    if (S.prefs.tab === 'review') revealActiveMark();
  }

  function renderTabBody() {
    const body = $('#tab-body');
    if (!body) return;
    const t = S.prefs.tab;
    if (t !== 'files') body.classList.remove('viewing');
    body.classList.toggle('ai-mode', t === 'ai');
    body.dataset.tool = t;
    tools[t].render(body);
  }

  function renderSimilarTab(body) {
    const sim = similarQuestions(curProject(), curQuestion());
    body.innerHTML = `
      <div class="similar">
        <h4>다른 지원서의 비슷한 문항</h4>
        ${sim.length ? sim.map(({ p: op, q: oq, i }) => `
          <details class="sim">
            <summary><span class="sim-t">${i + 1}. ${esc(oq.title)}</span><span class="sim-s">${esc(op.name)} · ${fmt(measure(oq.content, oq.limit))}${UNIT_LABEL[oq.limit.unit]}</span></summary>
            <div class="sim-body">${esc(oq.content) || '<span class="muted">(비어 있음)</span>'}</div>
            <div class="sim-foot"><a href="#/p/${op.id}/${oq.id}">이 문항 열기</a> <button class="link-btn" data-act="copy-text" data-pid="${op.id}" data-qid="${oq.id}">본문 복사</button></div>
          </details>`).join('') : '<p class="muted small">제목이 비슷한 문항이 다른 지원서에 생기면 여기에 표시됩니다. 예전 답변을 다시 활용할 때 쓰세요.</p>'}
      </div>`;
  }

  const PARTICLES = ['으로서', '으로', '에서', '에게', '까지', '부터', '이나', '하고', '하는', '하게', '하여', '해서', '로서', '은', '는', '이', '가', '을', '를', '에', '의', '로', '와', '과', '도', '만'];
  function stripParticle(w) {
    for (const pt of PARTICLES) if (w.endsWith(pt) && w.length - pt.length >= 2) return w.slice(0, -pt.length);
    return w;
  }
  const Q_STOP = new Set(['무엇입니까', '무엇인가요', '무엇', '대해', '대하여', '기술해', '기술하여', '주십시오', '주세요', '작성해', '작성하여', '본인', '자신', '있는', '관련', '통해', '그리고', '어떤', '인한', '또는', '위해', '경우', '바랍니다', '서술하시오', '서술해', '구체적', '구체적으로', '내용', '사례', '기술', '작성', '서술', '입니까', '있습니까', '하십시오']);

  function qTokens(q) {
    const words = ((q.title || '') + ' ' + (q.prompt || '')).match(/[가-힣A-Za-z]{2,}/g) || [];
    return new Set(words.map(stripParticle).filter((w) => w.length >= 2 && !Q_STOP.has(w)));
  }

  function similarQuestions(p, q) {
    const mine = qTokens(q);
    if (!mine.size) return [];
    const out = [];
    for (const op of S.projects) {
      if (op.id === p.id) continue;
      op.questions.forEach((oq, i) => {
        if (!oq.content.trim()) return;
        const theirs = qTokens(oq);
        let score = 0;
        for (const w of mine) if (theirs.has(w)) score++;
        if (score) out.push({ p: op, q: oq, i, score });
      });
    }
    return out.sort((a, b) => b.score - a.score || (b.q.updatedAt || 0) - (a.q.updatedAt || 0)).slice(0, 4);
  }

  // --- 점검 탭
  const CLICHES = ['최선을 다', '열정', '어렸을 때부터', '어릴 때부터', '어릴 적부터', '라고 생각합니다', '다고 생각합니다', '많은 것을 배웠', '소중한 경험', '뜻깊은', '성장할 수 있었', '귀사', '항상', '반드시', '누구보다', '무엇보다', '계기가 되었', '깨달았습니다'];
  const WORD_STOP = new Set(['저는', '제가', '저의', '저를', '저에게', '있습니다', '했습니다', '합니다', '됩니다', '되었습니다', '있었습니다', '통해', '위해', '그리고', '하지만', '또한', '것을', '것이', '것은', '있는', '하는', '하고', '했던', '수', '등', '더', '이를', '이런', '그런', '그', '이', '및', '때', '것', '하여', '대한', '같은', '많은']);

  function splitSentences(t) {
    return normText(t).split(/(?<=[.!?。…])\s+|\n+/).map((s) => s.trim()).filter(Boolean);
  }

  function analyze(text) {
    const t = normText(text);
    const paras = t.split(/\n+/).filter((s) => s.trim()).length;
    const sents = splitSentences(t);
    const lens = sents.map((s) => charLen(s));
    const avg = lens.length ? Math.round(lens.reduce((a, b) => a + b, 0) / lens.length) : 0;
    const long = sents.map((s, i) => ({ s, len: lens[i] })).filter((x) => x.len >= 90).sort((a, b) => b.len - a.len);
    const freq = new Map();
    for (const w of t.match(/[가-힣A-Za-z0-9]{2,}/g) || []) {
      if (WORD_STOP.has(w)) continue;
      const k = stripParticle(w);
      if (k.length < 2 || WORD_STOP.has(k)) continue;
      freq.set(k, (freq.get(k) || 0) + 1);
    }
    const repeated = [...freq.entries()].filter(([, n]) => n >= 3).sort((a, b) => b[1] - a[1]).slice(0, 12);
    const selfRef = (t.match(/(^|[\s"'(])(저는|제가|저의|저를|저에게|나는|내가)/g) || []).length;
    const cliches = CLICHES.map((c) => [c, t.split(c).length - 1]).filter(([, n]) => n > 0);
    return { paras, sents: sents.length, avg, long, repeated, selfRef, cliches };
  }

  function renderCheckTab(body) {
    const q = curQuestion();
    if (qEmpty(q)) {
      const message = isSubmitted(curProject()) ? NO_SAVED_ANSWER : '본문을 쓰면 문장 길이, 반복 단어, 상투적 표현 등을 점검해 줍니다.';
      body.innerHTML = `<p class="muted small">${message}</p>`;
      return;
    }
    const a = analyze(q.content);
    body.innerHTML = `
      <div class="stats">
        <div class="stat"><b>${a.paras}</b><span>문단</span></div>
        <div class="stat"><b>${a.sents}</b><span>문장</span></div>
        <div class="stat ${a.avg > 70 ? 'warn' : ''}"><b>${a.avg}</b><span>평균 문장 길이(자)</span></div>
        <div class="stat ${a.selfRef > 6 ? 'warn' : ''}"><b>${a.selfRef}</b><span>'저는/제가'</span></div>
      </div>
      <div class="check-sec">
        <h4>긴 문장 <span class="muted small">90자 이상 · 누르면 본문에서 선택</span></h4>
        ${a.long.length ? a.long.slice(0, 6).map((x) => `<button class="long-s" data-act="select-text" data-text="${esc(x.s)}"><span class="ls-len">${x.len}자</span>${esc(x.s.length > 70 ? x.s.slice(0, 70) + '…' : x.s)}</button>`).join('') : '<p class="ok small">긴 문장이 없습니다.</p>'}
      </div>
      <div class="check-sec">
        <h4>반복 단어 <span class="muted small">3회 이상</span></h4>
        ${a.repeated.length ? `<div class="chips">${a.repeated.map(([w, n]) => `<button class="chip" data-act="select-text" data-text="${esc(w)}">${esc(w)} <b>${n}</b></button>`).join('')}</div>` : '<p class="ok small">눈에 띄는 반복이 없습니다.</p>'}
      </div>
      <div class="check-sec">
        <h4>상투적 표현</h4>
        ${a.cliches.length ? `<div class="chips">${a.cliches.map(([w, n]) => `<button class="chip warn" data-act="select-text" data-text="${esc(w)}">${esc(w)} <b>${n}</b></button>`).join('')}</div><p class="f-hint">쓰면 안 되는 표현은 아니지만, 구체적인 행동·장면으로 바꾸면 더 설득력이 있습니다.</p>` : '<p class="ok small">자주 쓰이는 상투어가 보이지 않습니다.</p>'}
      </div>`;
  }

  const refreshCheck = debounce(() => { if (S.prefs.tab === 'check' && curQuestion()) renderTabBody(); }, 500);

  function selectInEditor(text) {
    const ed = $('#ed');
    if (!ed || !text) return;
    const from = ed.selectionEnd || 0;
    let i = ed.value.indexOf(text, from);
    if (i < 0) i = ed.value.indexOf(text);
    if (i < 0) return;
    selectPassage(ed, i, text.length);
  }


  Object.assign(ACTIONS, {
    tab: (el) => {
      if (S.prefs.tab === el.dataset.tab && !S.prefs.sideHidden) return;
      const restoreFocus = document.activeElement === el;
      S.prefs.tab = el.dataset.tab;
      savePrefs(); applyLayout(); renderSide();
      if (restoreFocus) $('.tab.active')?.focus({ preventScroll: true });
    },
    'side-open': (el) => { S.prefs.tab = el.dataset.tab; togglePanel('side', true); },
    'toggle-side': () => togglePanel('side'),
    'select-text': (el) => selectInEditor(el.dataset.text),
  });

  return { renderSide, renderTabBody, refreshCheck };
})();
