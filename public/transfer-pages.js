'use strict';

// 저장할 PDF의 같은 바이트를 화면에 그린다. 글자 크기나 창 너비가 바뀌어도 쪽은 고정된다.
function createTransferPages(stage) {
  const scroll = $('.xfer-scroller', stage), pages = $('.xfer-pages', stage);
  const status = $('.xfer-progress', stage), counter = $('.xfer-count', stage);
  const zoom = $$('.xfer-zoom button', stage);
  const mobile = matchMedia('(max-width: 820px)');
  let controller, task, observer, resize, debounce, pdf, scale, width, height;
  let screenScale = 100, customScale = null;

  function updateCounter() {
    if (!pdf) return;
    const first = pages.firstElementChild.getBoundingClientRect();
    const middle = mobile.matches ? window.innerHeight / 2 : scroll.getBoundingClientRect().top + scroll.clientHeight / 2;
    const index = Math.max(1, Math.min(pdf.numPages, 1 + Math.floor((middle - first.top) / (first.height + 20))));
    const label = index + ' / ' + pdf.numPages + '쪽';
    if (counter.textContent !== label) counter.textContent = label;
  }
  scroll.addEventListener('scroll', updateCounter, { passive: true });
  stage.addEventListener('scroll', updateCounter, { passive: true });

  function reset() {
    clearTimeout(debounce);
    controller?.abort();
    observer?.disconnect();
    resize?.disconnect();
    task?.destroy().catch(() => {});
    task = null;
    pdf = null;
    pages.replaceChildren();
    status.textContent = counter.textContent = '';
    for (const button of zoom) button.disabled = !!stage.dataset.pdf;
    updateZoom();
  }

  function updateZoom() {
    const printing = !!stage.dataset.pdf;
    const value = printing ? scale : screenScale;
    zoom[1].textContent = printing && !customScale ? '한 쪽 맞춤' : value + '%';
    zoom[1].title = printing ? '한 쪽 맞춤' : '기본 배율로';
    zoom[1].setAttribute('aria-label', zoom[1].title);
    if (printing && !pdf) return;
    zoom[0].disabled = value <= (printing ? 25 : 70);
    zoom[1].disabled = false;
    zoom[2].disabled = value >= (printing ? 200 : 160);
  }

  function layout() {
    if (!pdf) return;
    const css = getComputedStyle(scroll);
    const available = scroll.clientWidth - parseFloat(css.paddingLeft) - parseFloat(css.paddingRight) - 4;
    const vertical = (mobile.matches ? window.innerHeight - 130 : scroll.clientHeight - 36);
    scale = customScale || Math.max(1, Math.floor(100 * Math.min(1, available / width, vertical / height)));
    const top = scroll.scrollTop / (pages.firstElementChild.offsetHeight + 20);
    pages.style.width = Math.round(width * scale / 100) + 'px';
    scroll.scrollTop = top * (pages.firstElementChild.offsetHeight + 20);
    updateCounter();
    updateZoom();
  }

  zoom.forEach((button, i) => button.onclick = () => {
    if (stage.dataset.pdf) {
      customScale = i === 1 ? null : Math.max(25, Math.min(200, scale + (i - 1) * 10));
      layout();
    } else {
      screenScale = i === 1 ? 100 : screenScale + (i - 1) * 10;
      stage.style.setProperty('--xfer-scale', screenScale / 100);
      updateZoom();
    }
  });

  // 한 번에 보이는 쪽과 인접한 쪽만 고해상도로 유지한다.
  async function render(blob, signal) {
    const [lib, data] = await Promise.all([import('/vendor/pdfjs/pdf.min.mjs'), blob.arrayBuffer()]);
    signal.throwIfAborted();
    lib.GlobalWorkerOptions.workerSrc = '/vendor/pdfjs/pdf.worker.min.mjs';
    task = lib.getDocument({ data, isEvalSupported: false, useSystemFonts: true });
    const doc = await task.promise;
    const first = await doc.getPage(1);
    signal.throwIfAborted();
    pdf = doc;
    ({ width, height } = first.getViewport({ scale: 96 / 72 }));
    const fragment = document.createDocumentFragment();
    for (let n = 1; n <= doc.numPages; n++) {
      const page = document.createElement('div');
      page.className = 'xfer-page';
      page.style.aspectRatio = width + ' / ' + height;
      page.dataset.number = n;
      page.setAttribute('aria-label', n + '쪽');
      page.setAttribute('role', 'img');
      fragment.appendChild(page);
    }
    pages.appendChild(fragment);
    status.textContent = '';
    layout();
    resize = new ResizeObserver(layout);
    resize.observe(scroll);
    observer = new IntersectionObserver(entries => {
      for (const { target, isIntersecting } of entries) {
        if (!isIntersecting) {
          target.paint?.cancel();
          target.replaceChildren();
        } else paint(target);
      }
    }, { rootMargin: '400px' });
    for (const page of pages.children) observer.observe(page);

    async function paint(target) {
      const canvas = document.createElement('canvas');
      target.replaceChildren(canvas);
      try {
        const page = await doc.getPage(Number(target.dataset.number));
        if (!canvas.isConnected || signal.aborted) return;
        const viewport = page.getViewport({ scale: 8 / 3 });
        canvas.width = Math.ceil(viewport.width);
        canvas.height = Math.ceil(viewport.height);
        const draw = page.render({ canvas, viewport });
        target.paint = draw;
        await draw.promise;
      } catch (e) {
        if (!signal.aborted && canvas.isConnected && e.name !== 'RenderingCancelledException') {
          target.textContent = '이 쪽을 표시할 수 없어요. 저장한 PDF에서 확인해 주세요.';
        }
      }
    }
  }

  async function request(file, options, signal) {
    const query = new URLSearchParams();
    for (const key of ['limits', 'lines', 'pages']) query.set(key, options[key] ? '1' : '0');
    // 바로 앞 설정의 변환 프로세스가 종료되는 동안은 잠깐 기다린다.
    for (let i = 0; ; i++) {
      signal.throwIfAborted();
      const r = await fetch('/api/project-pdf?' + query, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(file), signal,
      });
      if (r.ok && r.headers.get('content-type')?.startsWith('application/pdf')) return r.blob();
      if (r.status !== 429 || i >= 4) {
        const reason = await r.json().catch(() => null);
        throw new Error(reason?.error || 'PDF를 만들지 못했어요. 잠시 후 다시 시도해 주세요.');
      }
      await new Promise(resolve => setTimeout(resolve, 350));
    }
  }

  function load(file, options, ready, failed) {
    controller = new AbortController();
    const { signal } = controller;
    status.textContent = 'PDF를 만드는 중…';
    debounce = setTimeout(async () => {
      let blob;
      try {
        blob = await request(file, options, signal);
        if (signal.aborted) return;
        ready(blob);
        await render(blob, signal);
      } catch (e) {
        if (signal.aborted) return;
        status.textContent = blob ? '미리보기를 열 수 없어요. PDF 저장은 가능합니다.' : '미리보기를 만들지 못했어요.';
        if (!blob) failed(e instanceof TypeError ? '서버에 연결하지 못했어요.' : e.message);
      }
    }, 220);
  }

  function dispose() {
    reset();
    scroll.removeEventListener('scroll', updateCounter);
    stage.removeEventListener('scroll', updateCounter);
  }
  return { load, reset, dispose };
}
