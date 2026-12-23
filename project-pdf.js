'use strict';

const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { httpError } = require('./data-files');
const JasoseoFile = require('./public/jasoseo-file');

// 실행기와 같은 설치 경로만 사용한다. 요청에서는 경로, HTML, 인쇄 옵션을 받지 않는다.
function browsers() {
  const { ProgramFiles, LOCALAPPDATA, 'ProgramFiles(x86)': x86 } = process.env;
  const paths = (roots, exe) => roots.filter(Boolean).map(root => path.join(root, exe));
  return [
    ...paths([ProgramFiles, x86, LOCALAPPDATA], 'Google/Chrome/Application/chrome.exe'),
    ...paths([x86, ProgramFiles], 'Microsoft/Edge/Application/msedge.exe'),
  ];
}

async function printDocument(file, options) {
  const { html, pageNumbers } = require('./public/transfer-document');
  const [css, font] = await Promise.all([
    fs.readFile(path.join(__dirname, 'public/styles/transfer-document.css'), 'utf8'),
    fs.readFile(path.join(__dirname, 'public/fonts/PretendardVariable.woff2'), 'base64'),
  ]);
  return `<!doctype html><html lang="ko"><head><meta charset="utf-8">
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; font-src data:; base-uri 'none'; form-action 'none'">
    <title>지원서</title><style>
    @font-face { font-family: 'Pretendard Variable'; font-weight: 45 920; src: url(data:font/woff2;base64,${font}) format('woff2'); }
    * { box-sizing: border-box; }
    body { margin: 0; font-family: 'Pretendard Variable', 'Malgun Gothic', sans-serif; }
    ${css}
    ${options.pages ? pageNumbers : ''}
    </style></head><body>${html(file, options)}</body></html>`;
}

async function print(browser, document, signal) {
  const temp = path.resolve(os.tmpdir());
  const dir = await fs.mkdtemp(path.join(temp, 'jasoseo-pdf-'));
  const input = path.join(dir, 'document.html'), output = path.join(dir, 'document.pdf');
  try {
    await fs.writeFile(input, document, { mode: 0o600 });
    const child = spawn(browser, [
      '--headless', '--no-first-run', '--no-default-browser-check', '--disable-background-networking',
      '--disable-sync', '--disable-extensions', '--disable-logging', '--disable-component-update', '--no-pdf-header-footer',
      '--user-data-dir=' + path.join(dir, 'profile'), '--print-to-pdf=' + output, pathToFileURL(input).href,
    ], { cwd: dir, windowsHide: true, stdio: 'ignore', signal });
    const [code] = await once(child, 'close');
    if (code || signal.aborted || (await fs.stat(output)).size > 64 * 1024 * 1024) return;
    const pdf = await fs.readFile(output);
    if (pdf.toString('ascii', 0, 5) === '%PDF-' && pdf.subarray(-32).includes('%%EOF')) return pdf;
  } finally {
    // 프로필 파일이 사용 중이어도 본문과 결과부터 지운다.
    await Promise.allSettled([fs.unlink(input), fs.unlink(output)]);
    if (path.dirname(dir) === temp && path.basename(dir).startsWith('jasoseo-pdf-')) {
      await fs.rm(dir, { recursive: true, force: true, maxRetries: 5 });
    }
  }
}

let busy = false;
async function projectPdf(body, requestSignal, options = {}) {
  if (busy) throw httpError(429, '다른 PDF를 만들고 있습니다. 잠시 뒤 다시 시도해 주세요.');
  let file;
  try { file = JasoseoFile.parse(JSON.stringify(body)); }
  catch { throw httpError(400, '지원서 형식과 내용을 확인해 주세요.'); }
  busy = true;
  try {
    const signal = AbortSignal.any([requestSignal, AbortSignal.timeout(20000)]);
    const document = await printDocument(file, options);
    for (const browser of browsers()) {
      if (signal.aborted) break;
      try {
        await fs.access(browser);
        const pdf = await print(browser, document, signal);
        if (pdf) return pdf;
      } catch { /* 다음 브라우저로 시도한다. 경로나 문서는 기록하지 않는다. */ }
    }
  } catch { /* 사용자가 화면에서 직접 인쇄할 수 있다. */ }
  finally { busy = false; }
  throw httpError(503, 'PDF를 만들 수 없습니다. 인쇄 화면에서 PDF로 저장해 주세요.');
}

module.exports = { projectPdf };
