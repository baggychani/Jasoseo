'use strict';

// 기본 PDF 뷰어의 확대 설정과 무관하게 한 쪽 전체가 보이도록 렌더링한다.
// 원본 보기에서는 브라우저의 검색, 텍스트 선택, 인쇄 등을 그대로 쓸 수 있다.
customElements.define('jasoseorab-pdf', class extends HTMLElement {
  connectedCallback() {
    const { src, name, poster } = this.dataset;
    this.innerHTML = `
      <div class="pdf-toolbar" role="group" aria-label="PDF 보기">
        <div class="pdf-paging">
          <button type="button" class="icon-btn" data-pdf="prev" title="이전 페이지" aria-label="이전 페이지">‹</button>
          <span class="pdf-page" aria-live="polite"></span>
          <button type="button" class="icon-btn" data-pdf="next" title="다음 페이지" aria-label="다음 페이지">›</button>
        </div>
        <div class="pdf-scale">
          <button type="button" class="icon-btn" data-pdf="less" title="축소" aria-label="축소">−</button>
          <button type="button" class="btn small" data-pdf="fit">세로 맞춤</button>
          <button type="button" class="icon-btn" data-pdf="more" title="확대" aria-label="확대">＋</button>
        </div>
        <button type="button" class="btn small" data-pdf="original">원본 PDF</button>
      </div>
      <div class="pdf-canvas">
        <span class="muted small" role="status">페이지를 여는 중…</span>
        <img hidden>
      </div>`;
    const button = key => this.querySelector(`[data-pdf="${key}"]`);
    const stage = this.querySelector('.pdf-canvas');
    const status = stage.querySelector('[role="status"]');
    const image = stage.querySelector('img');
    const pager = this.querySelector('.pdf-page');
    // 파일 모음에서는 같은 크기의 이미지 영역 안에서만 해상도를 바꾼다.
    const paging = this.querySelector('.pdf-paging');
    if (poster) {
      const thumb = new Image();
      thumb.alt = name + ' · 1쪽';
      thumb.src = poster;
      status.replaceChildren(thumb);
      thumb.onerror = () => { status.textContent = '크게 보기에서 원본을 확인하세요.'; };
      paging.hidden = true;
      this.querySelector('.pdf-scale').hidden = true;
      button('original').hidden = true;
    }
    const native = document.createElement('iframe');
    native.title = name;
    const previews = new Map();
    let page = 1, pages = 0, scale = 1, request;

    function resize(value) {
      scale = Math.min(4, Math.max(0.5, value));
      stage.style.setProperty('--page-scale', scale);
      button('less').disabled = scale <= 0.5;
      button('more').disabled = scale >= 4;
      button('fit').setAttribute('aria-pressed', String(scale === 1));
      if (scale === 1) stage.scrollTo(0, 0);
    }

    const showOriginal = () => {
      request?.abort();
      stage.hidden = true;
      this.querySelector('.pdf-paging').hidden = true;
      this.querySelector('.pdf-scale').hidden = true;
      button('original').textContent = '세로 맞춤';
      native.src = src + '#page=' + page + '&view=Fit&navpanes=0';
      this.append(native);
    };

    const showPage = async number => {
      request?.abort();
      request = new AbortController();
      const { signal } = request;
      native.remove();
      stage.hidden = false;
      if (!poster) {
        paging.hidden = false;
        this.querySelector('.pdf-scale').hidden = false;
        button('original').textContent = '원본 PDF';
      }
      button('prev').disabled = button('next').disabled = true;
      if (!poster || page === 1 && number === 1) {
        image.hidden = true;
        status.hidden = false;
      }
      page = number;
      pager.textContent = pages ? `${page} / ${pages}` : `${page}`;
      try {
        if (!previews.has(page)) {
          const url = new URL(src, location.href);
          url.pathname = url.pathname.replace('/files/', '/thumb/');
          url.searchParams.set('page', page);
          const response = await fetch(url, { signal });
          const count = Number(response.headers.get('X-Pdf-Pages'));
          if (!response.ok || !Number.isInteger(count) || count < number) throw new Error();
          const blob = await response.blob();
          if (signal.aborted) return;
          pages = count;
          previews.set(page, URL.createObjectURL(blob));
          if (previews.size > 4) {
            const oldest = previews.keys().next().value;
            URL.revokeObjectURL(previews.get(oldest));
            previews.delete(oldest);
          }
        }
        image.alt = `${name} · ${page}쪽`;
        image.src = previews.get(page);
        await image.decode();
        if (signal.aborted) return;
        status.hidden = true;
        image.hidden = false;
        stage.scrollTo(0, 0);
        pager.textContent = `${page} / ${pages}`;
        if (poster) paging.hidden = pages === 1;
        button('prev').disabled = page === 1;
        button('next').disabled = page === pages;
      } catch {
        if (signal.aborted) return;
        if (!poster) return showOriginal();
        paging.hidden = true;
        status.hidden = false;
        image.hidden = true;
        if (number !== 1) status.textContent = '크게 보기에서 원본을 확인하세요.';
      }
    };

    button('prev').onclick = () => showPage(page - 1);
    button('next').onclick = () => showPage(page + 1);
    button('less').onclick = () => resize(scale - 0.25);
    button('more').onclick = () => resize(scale + 0.25);
    button('fit').onclick = () => resize(1);
    button('original').onclick = () => {
      if (!stage.hidden) return showOriginal();
      resize(1);
      showPage(page);
    };
    this.cleanup = () => {
      request?.abort();
      for (const url of previews.values()) URL.revokeObjectURL(url);
    };
    resize(1);
    showPage(1);
  }

  disconnectedCallback() { this.cleanup?.(); }
});
