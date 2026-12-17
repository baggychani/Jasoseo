'use strict';

// 답변 검색 입력과 결과 강조
const { renderSearch } = (() => {
  // ---------- 답변 검색 ----------
  function renderSearch() {
    $('#main').innerHTML = `
    <div class="page search">
      <header class="page-head"><div><h1>답변 검색</h1></div></header>
      <input id="search-input" class="big-input" type="search" aria-label="답변 검색, 여러 단어는 쉼표나 공백으로 구분" placeholder="예) 리더십, 봉사, 갈등" value="${esc(S.searchQuery)}" autofocus>
      <div id="search-results"></div>
    </div>`;
    $('#search-input').addEventListener('input', e => {
      S.searchQuery = e.target.value;
      renderSearchResults();
    });
    renderSearchResults();
    setTimeout(() => { const i = $('#search-input'); if (i) { i.focus(); i.setSelectionRange(i.value.length, i.value.length); } }, 0);
  }

  function renderSearchResults() {
    const el = $('#search-results');
    if (!el) return;
    const words = [...new Set(S.searchQuery.toLowerCase().split(/[\s,，、]+/u).filter(Boolean))];
    if (!words.length) {
      el.replaceChildren();
      return;
    }
    const res = [];
    for (const p of S.projects) {
      p.questions.forEach((q, i) => {
        const hay = [q.title, q.prompt, q.content, q.memo].join('\n').toLowerCase();
        if (words.every((w) => hay.includes(w))) res.push({ p, q, i });
      });
    }
    const alt = words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
    const re = new RegExp(alt, 'gi');
    // 원문에서 먼저 나눈 뒤 조각마다 이스케이프 (이스케이프한 &amp; 같은 글자 안에 <mark>가 끼지 않게)
    const mark = (s) => String(s).split(new RegExp(`(${alt})`, 'gi')).map((x, i) => (i % 2 ? `<mark>${esc(x)}</mark>` : esc(x))).join('');
    const snippet = (text) => {
      re.lastIndex = 0;
      const m = re.exec(text);
      if (!m) return '';
      const s = Math.max(0, m.index - 60), e = Math.min(text.length, m.index + 120);
      return (s > 0 ? '…' : '') + text.slice(s, e).replace(/\s+/g, ' ') + (e < text.length ? '…' : '');
    };
    el.innerHTML = res.length ? `<p class="muted small">${res.length}개 문항</p>` + res.map(({ p, q, i }) => {
      const snip = snippet(q.content) || snippet(q.memo) || snippet(q.prompt);
      return `<a class="sresult" href="#/p/${p.id}/${q.id}">
        <span class="sr-meta">${esc(p.name)} · ${i + 1}번</span>
        <span class="sr-title">${mark(q.title || '제목 없음')}</span>
        ${snip ? `<span class="sr-snip">${mark(snip)}</span>` : ''}
      </a>`;
    }).join('') : '<p class="muted">검색 결과가 없습니다.</p>';
  }

  return { renderSearch };
})();
