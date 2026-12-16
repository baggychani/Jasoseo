'use strict';

// 파일은 보관함에 먼저 저장한다. 공개 범위를 사용자가 정한 뒤, 선택한 쪽의 이미지만 보낸다.
const SpecExtract = (() => {
  const supported = f => /\.(pdf|png|jpe?g|webp|bmp)$/i.test(f.name);
  const isPdf = f => /\.pdf$/i.test(f.name);

  async function imagePage(id, file, page, signal) {
    const url = new URL(SpecFiles.specFileSrc(id, file), location.href);
    if (isPdf(file)) {
      url.pathname = url.pathname.replace('/files/', '/thumb/');
      url.searchParams.set('page', page);
    }
    const response = await fetch(url, { signal });
    const pages = isPdf(file) ? Number(response.headers.get('X-Pdf-Pages')) : 1;
    if (!response.ok || !Number.isInteger(pages) || pages < page) {
      throw new Error('문서를 열지 못했습니다. 파일을 확인하거나 이미지로 첨부해 주세요.');
    }
    const image = await createImageBitmap(await response.blob());
    try {
      signal.throwIfAborted();
      // 다시 그리면서 사진의 위치 정보 등 메타데이터를 제거한다.
      const scale = Math.min(1, 2200 / Math.max(image.width, image.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(image.width * scale));
      canvas.height = Math.max(1, Math.round(image.height * scale));
      const ctx = canvas.getContext('2d', { alpha: false });
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
      const data = canvas.toDataURL('image/jpeg', .9);
      return { pages, data: data.length > 4 * 1024 * 1024 ? canvas.toDataURL('image/jpeg', .72) : data };
    } finally { image.close(); }
  }

  function open(spec, files, preferred) {
    if (spec !== curSpec() || $('#modal-root').children.length) return;
    if (S.serverRevision < 6) return toast('증빙 자동 입력은 자소설 서버를 다시 시작한 뒤 사용할 수 있어요.');
    const sources = files.filter(supported);
    if (!sources.length) return;
    openModal('<spec-extract class="extract-panel"></spec-extract>', { wide: true, backdropClose: false });
    const panel = $('spec-extract');
    const kind = specKindOf(spec);
    const inputs = SPEC_KINDS[kind].fields;
    const options = sources.map((f, i) => opt(i, f.name, f.name === preferred ? i : -1));
    panel.innerHTML = `
      <div class="modal-head">
        <h3>증빙으로 ${esc(SPEC_KINDS[kind].label)} 정보 채우기</h3>
        <button class="icon-btn" data-act="modal-close" aria-label="닫기">✕</button>
      </div>
      <div class="extract-layout">
        <div class="extract-source">
          <select aria-label="증빙 파일">${options.join('')}</select>
          <button type="button" class="extract-preview" aria-label="증빙 확대 또는 축소" aria-pressed="false"></button>
          <div class="extract-pages" aria-label="보낼 페이지"></div>
        </div>
        <div class="extract-content">
          <div class="extract-intro">
            <h4>${GPT_MARK} ChatGPT로 읽기</h4>
            <p>${esc(inputs.slice(0, 3).map(f => f[1]).join(', '))} 등을 찾아요. 결과를 확인하고 원하는 항목만 적용할 수 있어요.</p>
            <p>선택한 쪽을 이미지로 OpenAI에 보냅니다. <strong>이름, 사진, 생년월일 등 화면에 보이는 개인 정보도 포함됩니다.</strong></p>
            <p class="extract-limit"></p>
          </div>
          <div class="extract-results" hidden></div>
          <p class="extract-status" role="status"></p>
        </div>
      </div>
      <div class="modal-foot">
        <button class="btn ghost" data-act="modal-close">닫기</button>
        <button class="btn primary" data-extract-action disabled>${AI.connected ? '선택한 쪽 보내기' : 'ChatGPT 로그인'}</button>
      </div>`;

    const find = selector => $(selector, panel);
    const picker = find('select');
    const submit = find('[data-extract-action]');
    const status = find('.extract-status');
    const previews = find('.extract-preview');
    const pages = find('.extract-pages');
    const results = find('.extract-results');
    const intro = find('.extract-intro');
    const route = location.hash;
    let images = [], busy = false, connected = AI.connected;
    const valid = () => panel.isConnected && spec === curSpec() && specKindOf(spec) === kind && location.hash === route;
    const selected = () => $$('input:checked', pages).map(box => images[Number(box.value)]);

    function update() {
      const reviewing = !results.hidden;
      const count = reviewing ? $$('input:checked', results).length : selected().length;
      submit.textContent = busy ? '읽는 중…' : reviewing ? `선택한 ${count}개 적용`
        : !connected ? 'ChatGPT 로그인' : `${count}쪽 보내고 읽기`;
      submit.disabled = busy || !count || !valid();
      picker.disabled = busy;
      for (const box of $$('input', pages)) box.disabled = busy || reviewing;
    }

    function preview(i) {
      const img = images[i];
      if (!img) return;
      previews.innerHTML = `<img alt="증빙 ${i + 1}쪽">`;
      previews.firstChild.src = img;
      previews.classList.remove('enlarged');
      previews.setAttribute('aria-pressed', 'false');
      for (const el of $$('button', pages)) el.setAttribute('aria-pressed', String(+el.value === i));
    }

    async function prepare() {
      panel.work?.abort();
      panel.work = new AbortController();
      const { signal } = panel.work;
      const source = sources[picker.selectedIndex];
      images = [];
      results.hidden = true;
      results.replaceChildren();
      intro.hidden = false;
      find('.extract-limit').textContent = '';
      pages.replaceChildren();
      previews.textContent = '미리보기 준비 중…';
      status.textContent = '';
      update();
      try {
        const first = await imagePage(spec.id, source, 1, signal);
        if (!valid() || signal.aborted) return;
        const count = Math.min(first.pages, 4);
        if (first.pages > count) find('.extract-limit').textContent = '앞 4쪽에서 선택할 수 있어요.';
        images = [first.data];
        preview(0);
        const more = await Promise.allSettled(Array.from({ length: count - 1 }, (_, i) => imagePage(spec.id, source, i + 2, signal)));
        if (!valid() || signal.aborted) return;
        for (const page of more) images.push(page.value?.data);
        pages.innerHTML = images.map((image, i) => image ? `<span><input type="checkbox" value="${i}" ${i ? '' : 'checked'} aria-label="${i + 1}쪽 보내기"><button type="button" value="${i}" aria-pressed="${!i}">${i + 1}쪽</button></span>` : '').join('');
        if (more.some(page => page.status === 'rejected')) status.textContent = '열 수 없는 쪽은 제외했습니다.';
        update();
      } catch (err) {
        if (signal.aborted || !valid()) return;
        previews.textContent = '미리보기 없음';
        status.textContent = err.message || '이미지를 읽지 못했습니다.';
      }
    }

    function review(fields) {
      const rows = inputs.filter(([key]) => fields[key] && !(key === 'expires' && spec.noExpiry));
      if (!rows.length) throw new Error('적용할 수 있는 항목을 찾지 못했습니다.');
      intro.hidden = true;
      results.hidden = false;
      results.innerHTML = `<h4>읽어 온 정보</h4><p>원본과 비교하고 수정하세요. 이미 작성한 칸은 선택하지 않았어요.</p>` +
        rows.map(([key, label, , type]) => `<div class="extract-row" data-field="${key}">
          <label><input type="checkbox" ${spec[key] ? '' : 'checked'}>${esc(label)}</label>
          <input aria-label="${esc(label)} 판독 결과" type="${type || 'text'}" value="${esc(fields[key])}" required>
          ${spec[key] ? `<small>현재 값 · ${esc(spec[key])}</small>` : ''}
        </div>`).join('');
      status.textContent = '';
    }

    function apply() {
      const changes = {};
      for (const row of $$('.extract-row', results)) {
        if (!$('input[type="checkbox"]', row).checked) continue;
        const input = $('input[required]', row);
        if (!input.reportValidity() || !input.value.trim()) return input.focus();
        changes[row.dataset.field] = input.value.trim();
      }
      const n = Object.keys(changes).length;
      if (!n || !valid()) return;
      Object.assign(spec, changes);
      commitSpecEdit(spec);
      closeModal();
      renderSpecDetail(spec.id);
      $('#spec-detail').scrollTop = 0;
      toast(`${n}개 항목을 채웠습니다.`);
    }

    async function submitSelection() {
      if (!valid() || busy) return;
      if (!results.hidden) return apply();
      if (!connected) return aiLogin();
      busy = true;
      status.textContent = '선택한 쪽에서 정보를 찾고 있습니다.';
      update();
      const signal = panel.work.signal;
      try {
        const response = await fetch('/api/ai/spec-extract', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ kind, images: selected() }), signal,
        });
        const data = await response.json();
        if (signal.aborted || !valid()) return;
        if (response.status === 401) connected = false;
        if (!response.ok) throw new Error(data.error || '증빙을 읽지 못했습니다.');
        if (data.kind !== kind || !data.fields) throw new Error('증빙 종류를 확인해 주세요.');
        review(data.fields);
      } catch (err) {
        if (!signal.aborted && valid()) status.textContent = err.message;
      } finally {
        busy = false;
        if (valid()) update();
      }
    }

    const signal = panel.life.signal;
    window.addEventListener('hashchange', () => { if (panel.isConnected) closeModal(); }, { signal });
    window.addEventListener('ai-connection', () => { connected = AI.connected; update(); }, { signal });
    picker.addEventListener('change', prepare);
    previews.addEventListener('click', () => {
      if (!previews.querySelector('img')) return;
      const enlarged = previews.classList.toggle('enlarged');
      previews.setAttribute('aria-pressed', String(enlarged));
      if (enlarged) previews.scrollLeft = (previews.scrollWidth - previews.clientWidth) / 2;
    });
    pages.addEventListener('click', e => { if (e.target.matches('button,input')) preview(+e.target.value); });
    panel.addEventListener('change', update);
    submit.addEventListener('click', submitSelection);
    prepare();
  }

  // 닫거나 다른 창으로 교체하면 늦게 도착한 응답은 반영하지 않는다.
  customElements.define('spec-extract', class extends HTMLElement {
    life = new AbortController();
    disconnectedCallback() { this.work?.abort(); this.life.abort(); }
  });

  ACTIONS['spec-extract'] = () => {
    const x = curSpec();
    if (x) open(x, SpecFiles.cached(x.id) || []);
  };
  return { supported, open };
})();
