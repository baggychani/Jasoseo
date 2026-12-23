// 지금 보이는 앱 화면을 캔버스 그림으로 옮긴다.
// 화면을 복제해 SVG 안에 넣고 브라우저가 직접 그리게 하므로 아이콘, 입력칸, 글꼴이 그대로 나온다.
// SVG 그림은 바깥 파일을 읽지 못하므로 글꼴과 그림은 모두 data URL로 바꿔 넣는다.
const XHTML = 'http://www.w3.org/1999/xhtml';
const files = new Map();

const toDataUrl = blob => new Promise((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(reader.result);
  reader.onerror = () => reject(reader.error);
  reader.readAsDataURL(blob);
});
function dataUrl(url) {
  if (url.startsWith('data:')) return Promise.resolve(url);
  if (!files.has(url)) {
    const job = fetch(url).then(r => {
      if (!r.ok) throw new Error(`${url} ${r.status}`);
      return r.blob();
    }).then(toDataUrl);
    job.catch(() => files.delete(url));
    files.set(url, job);
  }
  return files.get(url);
}

const clean = name => name.replace(/["']/g, '').trim().toLowerCase();
const covers = (range, text) => !range || range.split(',').some(part => {
  const [from, to = from] = part.trim().replace(/^U\+/i, '').split('-').map(n => parseInt(n, 16));
  return [...text].some(c => c.codePointAt(0) >= from && c.codePointAt(0) <= to);
});

// 화면에서 실제로 쓰는 글꼴만 넣는다. 본문을 명조로 바꾸면 Google Fonts 조각 중 필요한 것만 고른다.
async function fontCss(text) {
  const loaded = new Set([...document.fonts].filter(f => f.status === 'loaded').map(f => clean(f.family) + f.weight));
  const faces = [];
  for (const sheet of document.styleSheets) {
    let rules;
    try { rules = sheet.cssRules; } catch {
      if (![...document.fonts].some(f => f.status === 'loaded' && clean(f.family) === 'noto serif kr')) continue;
      const copy = new CSSStyleSheet();
      copy.replaceSync(await (await fetch(sheet.href)).text());
      rules = copy.cssRules;
    }
    for (const rule of rules) {
      if (!(rule instanceof CSSFontFaceRule)) continue;
      const get = name => rule.style.getPropertyValue(name);
      if (!loaded.has(clean(get('font-family')) + get('font-weight')) || !covers(get('unicode-range'), text)) continue;
      const url = get('src').match(/url\(["']?([^"')]+)/)?.[1];
      if (!url) continue;
      faces.push(dataUrl(new URL(url, sheet.href || location.href).href).then(data =>
        `@font-face{font-family:${get('font-family')};font-weight:${get('font-weight')};src:url(${data})}`));
    }
  }
  return (await Promise.all(faces)).join('\n');
}

// 다른 출처의 스타일은 글꼴뿐이다. 등장 효과는 첫 장면에서 멈춰 흐리게 찍히므로 끈다.
function pageCss() {
  let css = '';
  for (const sheet of document.styleSheets) {
    let rules;
    try { rules = sheet.cssRules; } catch { continue; }
    for (const rule of rules) if (!(rule instanceof CSSFontFaceRule)) css += rule.cssText + '\n';
  }
  return css + '*,*::before,*::after{animation:none!important;transition:none!important;caret-color:transparent!important}';
}

// 입력한 값과 스크롤 위치는 복제되지 않으므로 직접 옮긴다.
function copyState(from, to, jobs) {
  if (from.localName === 'textarea') return copyTextarea(from, to);
  if (from.localName === 'input') {
    to.setAttribute('value', from.value);
    to.toggleAttribute('checked', from.checked);
  } else if (from.localName === 'option') {
    to.toggleAttribute('selected', from.selected);
  } else if (from.localName === 'img') {
    to.removeAttribute('srcset');
    to.removeAttribute('loading');
    if (from.currentSrc) jobs.push(dataUrl(from.currentSrc).then(url => to.setAttribute('src', url)));
  } else if (from.localName === 'canvas') {
    const still = document.createElement('img');
    for (const { name, value } of from.attributes) still.setAttribute(name, value);
    still.style.cssText += `;width:${from.clientWidth}px;height:${from.clientHeight}px`;
    still.src = from.toDataURL();
    to.replaceWith(still);
    return;
  }
  [...from.children].forEach((child, i) => copyState(child, to.children[i], jobs));
  if (from.scrollTop || from.scrollLeft) {
    for (const child of to.children) child.style.translate = `${-from.scrollLeft}px ${-from.scrollTop}px`;
  }
}

function copyTextarea(from, to) {
  const style = getComputedStyle(from);
  const box = document.createElement('div');
  for (const name of style) box.style.setProperty(name, style.getPropertyValue(name));
  Object.assign(box.style, { boxSizing: 'border-box', width: `${from.offsetWidth}px`, height: `${from.offsetHeight}px`, overflow: 'hidden', scrollbarGutter: 'auto', whiteSpace: 'pre-wrap' });
  const text = document.createElement('div');
  // 스크롤바가 차지한 만큼 줄여야 줄바꿈이 같다.
  const bar = from.offsetWidth - from.clientWidth - parseFloat(style.borderLeftWidth) - parseFloat(style.borderRightWidth);
  text.style.cssText = `width:calc(100% - ${Math.max(0, bar)}px);translate:0 ${-from.scrollTop}px`;
  text.textContent = from.value || from.placeholder;
  if (!from.value) {
    const hint = getComputedStyle(from, '::placeholder');
    Object.assign(text.style, { color: hint.color, opacity: hint.opacity });
  }
  box.append(text);
  to.replaceWith(box);
}

export async function warm() { await fontCss(document.body.innerText); }

export async function snapshot(root, ratio) {
  const w = innerWidth, h = innerHeight, jobs = [];
  const copy = root.cloneNode(true);
  const holder = document.createElement('div');
  holder.append(copy);
  copyState(root, copy, jobs);
  copy.removeAttribute('inert');
  copy.querySelectorAll('script').forEach(el => el.remove());

  const body = document.createElementNS(XHTML, 'body');
  body.className = document.body.className;
  body.style.cssText = document.body.style.cssText + `;width:${w}px;height:${h}px;margin:0;overflow:hidden`;
  body.append(copy);
  const page = document.documentElement;
  const css = pageCss();
  const [fonts] = await Promise.all([fontCss(root.innerText), ...jobs]);

  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  for (const [name, value] of Object.entries({ width: w, height: h, viewBox: `0 0 ${w} ${h}`, style: page.style.cssText })) svg.setAttribute(name, value);
  if (page.dataset.theme) svg.setAttribute('data-theme', page.dataset.theme);
  const style = document.createElementNS(ns, 'style');
  style.textContent = fonts + css;
  const frame = document.createElementNS(ns, 'foreignObject');
  frame.setAttribute('width', w);
  frame.setAttribute('height', h);
  frame.append(body);
  svg.append(style, frame);
  // 붙여넣은 글에 섞인 제어 문자는 XML에 넣을 수 없다.
  const xml = new XMLSerializer().serializeToString(svg).replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]/g, '');
  const img = new Image();
  img.src = await toDataUrl(new Blob([xml], { type: 'image/svg+xml' }));
  await img.decode();

  const cv = document.createElement('canvas');
  cv.width = Math.round(w * ratio);
  cv.height = Math.round(h * ratio);
  cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height);
  return cv;
}
