'use strict';

const fs = require('node:fs');
const fsp = fs.promises;
const path = require('node:path');
const crypto = require('node:crypto');
const os = require('node:os');
const { spawn, execFile } = require('node:child_process');
const { openFolder } = require('./folder-window');
const { safeId, httpError, stamp, newId, ignoreDataFile } = require('./data-files');

// 자격·스펙마다 넣어 둔 파일(자격증 사본 등)은 지원서 파일과 같은 곳에: files/spec_<id>/
const SPEC_OWNER = 'spec_';
// 소재 글에 넣은 사진과 파일: files/mat_<id>/. 글에는 [[사진: 이름]]처럼 이름만 남는다(note-editor.js).
const MATERIAL_OWNER = 'mat_';

// ---------- 지원서별 파일 ----------
// files/<지원서 id>/<파일 이름> — 공고문, 지난 자소서, 증빙 서류 등. 지우면 trash/files/로 옮김
const MAX_FILE = 200 * 1024 * 1024;
// 브라우저 안에서 바로 볼 파일 (html·svg처럼 스크립트가 도는 형식은 넣지 않음)
const VIEW_MIME = {
  '.pdf': 'application/pdf', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif',
  '.webp': 'image/webp', '.bmp': 'image/bmp', '.txt': 'text/plain; charset=utf-8', '.md': 'text/plain; charset=utf-8',
  '.csv': 'text/plain; charset=utf-8', '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4', '.mp4': 'video/mp4',
};
// "열기"로 기본 프로그램에서 바로 여는 것은 문서·그림·소리·영상처럼 스스로 실행되지 않는 형식만.
// 그 밖의 형식(실행 파일, 매크로가 든 오피스 파일, 도움말·디스크 이미지 등)은 폴더에서 보여 주기만 한다.
const OPEN_EXT = /\.(pdf|hwp|hwpx|doc|docx|xls|xlsx|ppt|pptx|odt|ods|odp|rtf|txt|md|csv|png|jpe?g|gif|webp|bmp|heic|tiff?|mp3|m4a|wav|aac|mp4|mov|avi|mkv|zip)$/i;

function cleanName(name) {
  let n = String(name || '').normalize('NFC').replace(/[\\/:*?"<>|\x00-\x1f]/g, '_').replace(/^[\s.]+|[\s.]+$/g, '');
  if (!n) n = '파일';
  if (/^(con|prn|aux|nul|com\d|lpt\d)(\..*)?$/i.test(n) || /^(desktop\.ini|thumbs\.db)$/i.test(n)) n = '_' + n;
  return n;
}

// 길이 제한은 새 이름을 정할 때만 적용한다. 구버전이 중복 번호를 뒤에 붙인 파일도 열 수 있다.
function validStoredName(name) {
  return !!name && name.length <= 255 && name === cleanName(name);
}
const cut = (s, length) => s.slice(0, length).replace(/[\uD800-\uDBFF]$/, '').replace(/[\s.]+$/, '');
function safeFileName(name, suffix = '') {
  const n = cleanName(name);
  if (!suffix && n.length <= 150) return n;
  const ext = path.extname(n);
  const ending = n.length + suffix.length <= 150 ? ext : cut(ext, 20);
  const base = cut(n.slice(0, n.length - ext.length), 150 - suffix.length - ending.length);
  return cleanName((base || '파일') + suffix + ending);
}

// 같은 이름이 있으면 '이름 (2).pdf'
function freeName(dir, name) {
  let n = safeFileName(name);
  for (let i = 2; fs.existsSync(path.join(dir, n)); i++) n = safeFileName(name, ' (' + i + ')');
  return n;
}

const THUMB_DIR = path.join(process.env.LOCALAPPDATA || os.tmpdir(), 'Jasoseorab', 'thumbs');

// 기기 연동 시 데이터 경로가 바뀐다. 시작할 때 경로를 고정하지 않고 각 작업에서 확인한다.
function createAttachmentStore({ getDirs, projectFile, readSpecs, readMaterials, serial, log }) {
  const specOwner = (id) => safeId(SPEC_OWNER + safeId(id));
  const materialOwner = (id) => safeId(MATERIAL_OWNER + safeId(id));

  // 파일 주인(지원서, 자격·스펙, 소재)이 있는지
  async function ownerExists(owner) {
    if (owner.startsWith(SPEC_OWNER)) return (await readSpecs()).some((s) => SPEC_OWNER + s.id === owner);
    if (owner.startsWith(MATERIAL_OWNER)) return (await readMaterials()).some((m) => MATERIAL_OWNER + m.id === owner);
    return fs.existsSync(projectFile(owner));
  }

  // 자격·스펙별 파일 수 (목록 카드에 표시)
  async function specFileCounts(versions = {}) {
    const out = {};
    const root = getDirs().files;
    let dirs;
    try { dirs = await fsp.readdir(root, { withFileTypes: true }); } catch { return out; }
    for (const d of dirs) {
      if (getDirs().files !== root) return {};
      if (!d.isDirectory() || !d.name.startsWith(SPEC_OWNER)) continue;
      const files = await listFiles(d.name).catch(() => []);
      if (files.length) {
        const id = d.name.slice(SPEC_OWNER.length);
        out[id] = files.length;
        versions[id] = crypto.createHash('sha256').update(JSON.stringify(files)).digest('hex');
      }
    }
    return out;
  }

  const filesDir = (pid) => path.join(getDirs().files, safeId(pid));

  function fileOf(pid, name) {
    const n = String(name || '');
    if (!validStoredName(n)) throw httpError(400, '잘못된 파일 이름');
    return path.join(filesDir(pid), n);
  }

  async function listFiles(pid) {
    const dir = filesDir(pid);
    let ents;
    try { ents = await fsp.readdir(dir, { withFileTypes: true }); } catch (e) {
      if (e.code === 'ENOENT') return [];
      throw e;
    }
    const out = [];
    for (const e of ents) {
      if (!e.isFile() || e.name.startsWith('.') || ignoreDataFile('files/' + e.name)) continue;
      try {
        const st = await fsp.stat(path.join(dir, e.name));
        out.push({ name: e.name, size: st.size, t: st.mtimeMs, changed: st.ctimeMs });
      } catch { /* 그 사이 지워짐 */ }
    }
    return out.sort((a, b) => b.t - a.t);
  }

  async function receiveFile(req, pid, rawName) {
    const dir = filesDir(pid);
    const checkDir = () => {
      if (dir !== filesDir(pid)) throw httpError(409, '데이터 폴더가 바뀌어 업로드를 중단했습니다.');
    };
    if (!(await ownerExists(pid))) throw httpError(404, pid.startsWith(SPEC_OWNER) ? '없는 자격·스펙 항목' : pid.startsWith(MATERIAL_OWNER) ? '없는 소재' : '없는 지원서');
    if (Number(req.headers['content-length'] || 0) > MAX_FILE) throw httpError(413, '파일이 너무 큽니다 (200MB까지)');
    checkDir();
    await fsp.mkdir(dir, { recursive: true });
    const tmp = path.join(dir, `.upload-${newId()}.tmp`);
    try {
      await new Promise((resolve, reject) => {
        let size = 0;
        const out = fs.createWriteStream(tmp);
        req.on('data', (c) => {
          size += c.length;
          if (size > MAX_FILE) { reject(httpError(413, '파일이 너무 큽니다 (200MB까지)')); req.unpipe(out); out.destroy(); req.resume(); }
        });
        req.on('close', () => { if (!req.complete) reject(httpError(400, '올리다가 끊겼어요')); });
        req.on('error', reject);
        out.on('error', reject);
        out.on('finish', resolve);
        req.pipe(out);
      });
      return await serial(async () => {
        checkDir();
        if (!(await ownerExists(pid))) throw httpError(409, '올리는 동안 원래 항목이 삭제되었습니다.');
        const name = freeName(dir, rawName);
        await fsp.rename(tmp, path.join(dir, name));
        const st = await fsp.stat(path.join(dir, name));
        log(`파일 추가: ${pid}/${name} (${st.size}B)`);
        if (/\.pdf$/i.test(name)) makeThumb(path.join(dir, name), st);
        return { name, size: st.size, t: st.mtimeMs };
      });
    } finally {
      await fsp.unlink(tmp).catch(() => {});
    }
  }

  // 브라우저 캐시: 주소에 ?v=<수정 시각>이 붙어 있으면 그 내용은 안 바뀌므로 오래 둠(같은 미리보기를 다시 받지 않게),
  // 아니면 ETag로 바뀌었는지만 확인 (안 바뀌었으면 304, 본문 없이)
  async function serveFile(res, pid, name, download, req, versioned) {
    const file = fileOf(pid, name);
    let st;
    try { st = await fsp.stat(file); } catch { throw httpError(404, '없는 파일'); }
    const cache = versioned ? 'private, max-age=31536000, immutable' : 'private, no-cache';
    return streamFile(res, { file, name, st }, download, req, cache);
  }

  function streamFile(res, { file, name, st }, download, req, cache) {
    const type = VIEW_MIME[path.extname(name).toLowerCase()];
    const etag = `"${st.size.toString(36)}-${st.mtimeMs}-${st.ctimeMs}"`;
    if (req && req.headers['if-none-match'] === etag) {
      res.writeHead(304, { ETag: etag, 'Cache-Control': cache });
      return res.end();
    }
    res.writeHead(200, {
      'Content-Type': type || 'application/octet-stream',
      'Content-Length': st.size,
      'Content-Disposition': `${download || !type ? 'attachment' : 'inline'}; filename*=UTF-8''${encodeURIComponent(name)}`,
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': cache,
      ETag: etag,
    });
    fs.createReadStream(file).on('error', () => res.destroy()).pipe(res);
  }

  // ---------- PDF 미리보기 그림 ----------
  // 목록 카드에 PDF를 iframe으로 띄우면 PDF 뷰어가 뜰 때까지 느리고 스크롤바도 보임 → 첫 페이지를 JPG로 한 번 만들어 둠.
  // Windows에 들어 있는 PDF 렌더러(thumbs.ps1)를 창 없이 부름. 그림은 이 컴퓨터의 캐시에만 (구글 드라이브로 안 올라감).
  // 파일 내용(크기·수정 시각)이 바뀌면 이름이 달라져서 자동으로 새로 만듦

  const thumbPending = new Map(), thumbFailed = new Set();
  const thumbQueue = [];
  let thumbRunning = false, thumbTimer = null;
  const thumbFile = (src, st) => path.join(THUMB_DIR, crypto.createHash('sha1').update(`${path.resolve(src)}|${st.size}|${st.mtimeMs}|${st.ctimeMs}`).digest('hex').slice(0, 32) + '.jpg');

  // page가 없으면 기존의 작은 첫 장 썸네일만 캐시한다. 크게 보는 쪽은
  // 요청한 페이지를 한 번만 렌더링하고 고해상도 임시 파일은 바로 지운다.
  function makeThumb(src, st, page) {
    if (process.platform !== 'win32') return Promise.resolve(null);
    const thumb = thumbFile(src, st);
    if (!page && fs.existsSync(thumb)) return Promise.resolve(thumb);
    if (!page && thumbFailed.has(thumb)) return Promise.resolve(null);
    const key = page ? `${thumb}#${page}` : thumb;
    if (thumbPending.has(key)) return thumbPending.get(key);
    const dst = page ? path.join(THUMB_DIR, `page-${newId()}.jpg`) : thumb;
    const p = new Promise((resolve) => thumbQueue.push({ src: path.resolve(src), dst, page, key, resolve }));
    thumbPending.set(key, p);
    clearTimeout(thumbTimer);
    thumbTimer = setTimeout(runThumbs, 40); // 잠깐 모았다가 한 번에 (PowerShell을 한 번만 띄움)
    return p;
  }

  async function runThumbs() {
    if (thumbRunning || !thumbQueue.length) return;
    thumbRunning = true;
    const batch = thumbQueue.splice(0);
    const jobs = path.join(THUMB_DIR, `jobs-${process.pid}-${Date.now()}.json`);
    const done = async (out = '') => {
      fsp.unlink(jobs).catch(() => {});
      const counts = new Map();
      for (const line of String(out || '').split(/\r?\n/)) {
        const [status, name, count] = line.split('\t');
        if (status === 'pages') counts.set(name, Number(count));
        if (status === 'fail') log('미리보기 실패: ' + line.slice(5));
      }
      for (const j of batch) {
        if (j.page) {
          const pages = counts.get(path.basename(j.dst));
          const bytes = await fsp.readFile(j.dst).catch(() => null);
          await fsp.unlink(j.dst).catch(() => {});
          if (!bytes) await fsp.unlink(j.dst + '.tmp').catch(() => {});
          j.resolve(bytes?.length && pages >= j.page ? { bytes, pages } : null);
        } else {
          const ok = fs.existsSync(j.dst);
          if (!ok) thumbFailed.add(j.dst);
          j.resolve(ok ? j.dst : null);
        }
        thumbPending.delete(j.key);
      }
      thumbRunning = false;
      if (thumbQueue.length) runThumbs();
    };
    try {
      await fsp.mkdir(THUMB_DIR, { recursive: true });
      await fsp.writeFile(jobs, JSON.stringify(batch.map(({ src, dst, page }) => ({ src, dst, page }))));
    } catch (e) { log('미리보기 준비 실패: ' + e.message); return done(); }
    execFile('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(__dirname, 'thumbs.ps1'), '-jobs', jobs],
      { windowsHide: true, timeout: 120000, encoding: 'utf8' }, (err, out) => {
        if (err) log('미리보기 만들기 오류: ' + err.message);
        done(out);
      });
  }

  // 서버가 켜질 때: 아직 그림이 없는 PDF는 미리 만들어 둠 (처음 열 때 기다리지 않게)
  async function pregenThumbs() {
    const root = getDirs().files;
    let owners;
    try { owners = await fsp.readdir(root, { withFileTypes: true }); } catch { return; }
    for (const o of owners) {
      if (getDirs().files !== root) return;
      if (!o.isDirectory()) continue;
      for (const f of await listFiles(o.name).catch(() => [])) {
        if (!/\.pdf$/i.test(f.name)) continue;
        if (getDirs().files !== root) return;
        const src = path.join(root, o.name, f.name);
        try { makeThumb(src, await fsp.stat(src)); } catch { /* 그 사이 지워짐 */ }
      }
    }
  }

  // 지운 PDF의 미리보기 그림은 이름(경로·크기·시각의 해시)으로 원본을 다시 찾을 수 없어 캐시에 계속 남는다.
  // 영구 삭제 뒤와 서버 시작 때, 지금 데이터 폴더에 있는 PDF의 그림만 남기고 나머지를 지운다.
  // 데이터 폴더를 읽지 못하면(드라이브가 아직 안 붙음 등) 아무것도 지우지 않는다.
  let thumbSweep = null;
  function cleanThumbs() {
    if (!thumbSweep) thumbSweep = sweepThumbs().finally(() => { thumbSweep = null; });
    return thumbSweep;
  }
  async function sweepThumbs() {
    const root = getDirs().files;
    let owners;
    try { owners = await fsp.readdir(root, { withFileTypes: true }); } catch { return 0; }
    const keep = new Set();
    for (const o of owners) {
      if (!o.isDirectory()) continue;
      let files;
      try { files = await listFiles(o.name); } catch { return 0; } // 일부를 못 읽으면 지우지 않음
      for (const f of files) {
        if (!/\.pdf$/i.test(f.name)) continue;
        try { keep.add(path.basename(thumbFile(path.join(root, o.name, f.name), await fsp.stat(path.join(root, o.name, f.name))))); }
        catch { /* 그 사이 지워짐 */ }
      }
    }
    if (getDirs().files !== root) return 0; // 기기 연동으로 데이터 폴더가 바뀜
    let names;
    try { names = await fsp.readdir(THUMB_DIR); } catch { return 0; }
    const busy = thumbRunning || thumbQueue.length > 0;
    const inUse = new Set([...thumbPending.keys()].map((k) => path.basename(k.split('#')[0])));
    let removed = 0;
    for (const name of names) {
      // page-*.jpg, jobs-*.json, *.tmp는 렌더링 중 임시 파일 → 작업이 없을 때만 정리
      const temp = name.startsWith('page-') || name.startsWith('jobs-') || name.endsWith('.tmp');
      if (temp ? busy : (!name.endsWith('.jpg') || keep.has(name) || inUse.has(name))) continue;
      try { await fsp.unlink(path.join(THUMB_DIR, name)); removed++; } catch { /* 이미 없음·사용 중 */ }
      if (!temp) thumbFailed.delete(path.join(THUMB_DIR, name));
    }
    if (removed) log(`미리보기 캐시 정리: ${removed}개`);
    return removed;
  }

  async function pdfSource(pid, name) {
    const file = fileOf(pid, name);
    if (!/\.pdf$/i.test(name)) throw httpError(404, '미리보기 없음');
    try { return { file, st: await fsp.stat(file) }; } catch { throw httpError(404, '없는 파일'); }
  }

  async function pdfPage(pid, name, page = 1) {
    return renderPage(await pdfSource(pid, name), page);
  }

  async function renderPage({ file, st }, page) {
    if (!/^[1-9]\d{0,5}$/.test(String(page))) throw httpError(400, '잘못된 PDF 페이지 번호입니다.');
    const result = await makeThumb(file, st, Number(page));
    if (!result) throw httpError(404, 'PDF 페이지를 표시할 수 없습니다.');
    return result;
  }

  function sendPage(res, { bytes, pages }) {
    res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Content-Length': bytes.length,
      'X-Pdf-Pages': pages, 'Cache-Control': 'private, no-store' });
    return res.end(bytes);
  }

  async function serveTrashFile(res, source, req, page, download = false) {
    if (download) return streamFile(res, source, true, req, 'private, no-store');
    const ext = path.extname(source.name).toLowerCase();
    if (!VIEW_MIME[ext] || (page != null && ext !== '.pdf')) throw httpError(415, '미리보기를 지원하지 않는 형식입니다.');
    if (page != null) return sendPage(res, await renderPage(source, page));
    return streamFile(res, source, false, req, 'private, no-store');
  }

  async function serveThumb(res, pid, name, versioned, page) {
    if (page != null) return sendPage(res, await pdfPage(pid, name, page));
    const { file, st } = await pdfSource(pid, name);
    const t = await makeThumb(file, st);
    if (!t) throw httpError(404, '미리보기를 만들지 못했습니다');
    const buf = await fsp.readFile(t);
    res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Content-Length': buf.length, 'Cache-Control': versioned ? 'private, max-age=31536000, immutable' : 'private, no-cache' });
    res.end(buf);
  }

  async function deleteFile(pid, name) {
    const file = fileOf(pid, name);
    if (!fs.existsSync(file)) throw httpError(404, '없는 파일');
    const dir = path.join(getDirs().trash, 'files');
    await fsp.mkdir(dir, { recursive: true });
    await fsp.rename(file, path.join(dir, `${pid}-${stamp()}-${name}`));
    log(`파일 삭제(휴지통으로): ${pid}/${name}`);
  }

  // 윈도우 기본 프로그램으로 열기 / 탐색기에서 파일 선택해서 보여 주기
  function openFile(pid, name, reveal) {
    const file = fileOf(pid, name);
    if (!fs.existsSync(file)) throw httpError(404, '없는 파일');
    if (reveal || !OPEN_EXT.test(file)) return openFolder(file, true);
    spawn('explorer.exe', [file], { detached: true, stdio: 'ignore' }).unref();
  }

  return {
    specOwner, materialOwner, ownerExists, specFileCounts, filesDir, listFiles,
    receiveFile, serveFile, serveTrashFile, serveThumb, pdfPage, deleteFile, openFile, pregenThumbs, cleanThumbs,
  };
}

module.exports = { OPEN_EXT, createAttachmentStore, SPEC_OWNER, MATERIAL_OWNER, safeFileName, validStoredName, freeName };
