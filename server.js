// 자소서 작업실 — 자기소개서 작성 도구 (로컬 서버, 의존성 없음)
// 실행: node server.js  →  http://localhost:4321
'use strict';

const http = require('http');
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const crypto = require('crypto');
const os = require('os');
const { spawn, execFile } = require('child_process');
const { createChatGPT, AiError, CALLBACK_PATH } = require('./chatgpt');

const PORT = Number(process.env.PORT) || 4321;
const ROOT = __dirname;
const PUBLIC = path.join(ROOT, 'public');

// ---------- 설정 (config.json: 컴퓨터마다 따로, .gitignore) ----------
// { "machineId": "...", "dataDir": "G:\\내 드라이브\\자소서데이터" }
// 시험용 환경변수: JASOSEOL_CONFIG(설정 파일), JASOSEOL_LOCAL(이 컴퓨터 데이터 폴더), JASOSEOL_NAME(컴퓨터 이름),
//                 JASOSEOL_DATA(연동 없이 이 폴더를 바로 씀)
const CONFIG_FILE = process.env.JASOSEOL_CONFIG ? path.resolve(process.env.JASOSEOL_CONFIG) : path.join(ROOT, 'config.json');
function loadConfig() {
  try {
    return JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8').replace(/^\uFEFF/, ''));
  } catch (e) {
    if (e.code !== 'ENOENT') console.error(new Date().toISOString(), '[config.json 읽기 실패]', e.message);
    return {};
  }
}
function saveConfig() {
  const tmp = `${CONFIG_FILE}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(CONFIG, null, 2), 'utf8');
  fs.renameSync(tmp, CONFIG_FILE);
}
const CONFIG = loadConfig();
if (!CONFIG.machineId) { CONFIG.machineId = crypto.randomUUID(); saveConfig(); }

// 이 컴퓨터의 데이터 폴더. 기기 연동 중에는 동기화 폴더의 최신 사본을 여기 둠(동기화 폴더가 망가져도 남게).
const LOCAL_DATA = process.env.JASOSEOL_LOCAL ? path.resolve(process.env.JASOSEOL_LOCAL) : path.join(ROOT, 'data');
const LOCAL_BACKUPS = path.join(path.dirname(LOCAL_DATA), 'data-backups'); // 연결·끊기 전에 바뀌는 쪽을 보관
const FIXED_DATA = process.env.JASOSEOL_DATA ? path.resolve(process.env.JASOSEOL_DATA) : '';

// 지금 쓰는 데이터 폴더 (기기 연동을 켜고 끄면 실행 중에 바뀜)
let DATA, DIR, MATERIALS_FILE, SPECS_FILE;
const lastSnapCache = new Map();
function setDataDir(d) {
  DATA = path.resolve(d);
  DIR = {
    projects: path.join(DATA, 'projects'),
    history: path.join(DATA, 'history'),
    backups: path.join(DATA, 'backups'),
    trash: path.join(DATA, 'trash'),
    files: path.join(DATA, 'files'),
  };
  MATERIALS_FILE = path.join(DATA, 'materials.json');
  SPECS_FILE = path.join(DATA, 'specs.json'); // 자격증·어학·수상 등 (자격·스펙)
  lastSnapCache.clear();
}
setDataDir(FIXED_DATA || CONFIG.dataDir || LOCAL_DATA);

// 같은 문항의 자동 스냅샷 최소 간격
const AUTO_SNAPSHOT_GAP_MS = 3 * 60 * 1000;

function log(...a) { console.log(new Date().toISOString(), ...a); }

// ---------- 파일 유틸 ----------
// 동기화 폴더 자체는 절대 새로 만들지 않음: 로그인 직후 드라이브가 아직 안 붙었을 때
// 빈 폴더로 시작해서 "자료가 다 사라진 것처럼" 보이지 않게. (그때는 화면에 '폴더를 찾을 수 없어요')
async function ensureDirs() {
  if (DATA !== LOCAL_DATA && !fs.existsSync(DATA)) return false;
  for (const d of Object.values(DIR)) await fsp.mkdir(d, { recursive: true });
  return true;
}

async function readJSON(file, fallback) {
  try {
    return JSON.parse(await fsp.readFile(file, 'utf8'));
  } catch (e) {
    if (e.code === 'ENOENT') return fallback;
    throw e;
  }
}

async function writeJSONAtomic(file, data) {
  await fsp.mkdir(path.dirname(file), { recursive: true });
  const json = JSON.stringify(data, null, 2);
  const tmp = `${file}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  await fsp.writeFile(tmp, json, 'utf8');
  // Windows에서 백신·구글 드라이브가 파일을 잠깐 잡고 있으면 rename이 실패함 → 조금 기다렸다 다시
  for (let i = 0; ; i++) {
    try {
      await fsp.rename(tmp, file);
      return;
    } catch (e) {
      if (i < 6 && ['EPERM', 'EBUSY', 'EACCES'].includes(e.code)) { await new Promise((r) => setTimeout(r, 60 * (i + 1))); continue; }
      log('[저장] 바꿔치기 실패 → 직접 씀', file, e.code || e.message);
      break;
    }
  }
  // 끝까지 안 되면 직접 쓰기 (원자적이지 않음: 수정 기록·날짜별 백업이 받쳐 줌)
  await fsp.writeFile(file, json, 'utf8');
  await fsp.unlink(tmp).catch(() => {});
}

function today() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

function stamp() {
  return new Date().toISOString().replace(/[:.]/g, '-');
}

const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
function safeId(id) {
  if (!ID_RE.test(String(id || ''))) throw httpError(400, '잘못된 ID');
  return id;
}

function newId() {
  return crypto.randomBytes(6).toString('hex');
}

function httpError(status, message) {
  const e = new Error(message);
  e.status = status;
  return e;
}

// ---------- 스냅샷(수정 기록) ----------
// history/<projectId>/<questionId>.jsonl — 한 줄에 스냅샷 하나, 추가만 함(append-only)

function historyFile(pid, qid) {
  return path.join(DIR.history, safeId(pid), `${safeId(qid)}.jsonl`);
}

async function readHistory(pid, qid) {
  let raw;
  try {
    raw = await fsp.readFile(historyFile(pid, qid), 'utf8');
  } catch (e) {
    if (e.code === 'ENOENT') return [];
    throw e;
  }
  const out = [];
  for (const line of raw.split('\n')) {
    if (!line.trim()) continue;
    try { out.push(JSON.parse(line)); } catch { /* 깨진 줄은 건너뜀 */ }
  }
  return out;
}

async function fileMtime(file) {
  try { return (await fsp.stat(file)).mtimeMs; } catch { return 0; }
}

// 다른 컴퓨터가 구글 드라이브로 기록을 추가했을 수 있으니, 파일이 바뀌었으면 캐시를 버림
async function lastSnap(pid, qid) {
  const key = `${pid}/${qid}`;
  const mtime = await fileMtime(historyFile(pid, qid));
  const c = lastSnapCache.get(key);
  if (c && c.mtime === mtime) return c.last;
  const list = await readHistory(pid, qid);
  const last = list.length ? list[list.length - 1] : null;
  lastSnapCache.set(key, { last, mtime });
  return last;
}

async function appendSnap(pid, qid, snap) {
  const file = historyFile(pid, qid);
  await fsp.mkdir(path.dirname(file), { recursive: true });
  const entry = { id: newId(), t: Date.now(), type: 'auto', label: '', content: '', ...snap };
  await fsp.appendFile(file, JSON.stringify(entry) + '\n', 'utf8');
  lastSnapCache.set(`${pid}/${qid}`, { last: entry, mtime: await fileMtime(file) });
  return entry;
}

// 마지막 스냅샷과 내용이 다를 때만 기록
async function snapIfChanged(pid, qid, content, type, label) {
  const last = await lastSnap(pid, qid);
  if (last && last.content === content) return null;
  if (!content.trim() && !last) return null;
  return appendSnap(pid, qid, { type, label, content });
}

// ---------- 지원서(프로젝트) ----------
function projectFile(id) {
  return path.join(DIR.projects, `${safeId(id)}.json`);
}

// 지원서 파일만 (동기화 프로그램이 만든 'abc (1).json' 같은 충돌 사본은 빼고)
const PROJECT_FILE_RE = /^[A-Za-z0-9_-]{1,64}\.json$/;

// 읽을 수 없는(깨진) 파일은 건너뜀: 파일 하나 때문에 앱 전체가 안 열리지 않게 (화면에는 brokenProjects로 알림)
async function listProjects() {
  const files = (await fsp.readdir(DIR.projects)).filter((f) => PROJECT_FILE_RE.test(f));
  const out = [];
  for (const f of files) {
    try {
      const p = await readJSON(path.join(DIR.projects, f), null);
      if (p) out.push(p);
    } catch (e) {
      log('[지원서 파일 읽기 실패 — 건너뜀]', f, e.message);
    }
  }
  out.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  return out;
}

async function brokenProjects() {
  let files;
  try { files = (await fsp.readdir(DIR.projects)).filter((f) => PROJECT_FILE_RE.test(f)); } catch { return []; }
  const out = [];
  for (const f of files) {
    try { JSON.parse(await fsp.readFile(path.join(DIR.projects, f), 'utf8')); } catch (e) { if (e.code !== 'ENOENT') out.push(`projects/${f}`); }
  }
  return out;
}

// 두 버전에서 내용이 다른 문항을 수정 기록에 보관
async function keepVersions(pid, questions, otherQuestions, label) {
  for (const q of questions || []) {
    safeId(q.id);
    const content = String(q.content || '');
    const other = otherQuestions?.find((x) => x.id === q.id);
    if (content.trim() && content !== String(other?.content || '')) {
      await snapIfChanged(pid, q.id, content, 'guard', label);
    }
  }
}

// opts.force: 충돌이어도 덮어씀 (덮어쓰이는 쪽은 기록에 보관)
async function saveProject(p, opts = {}) {
  safeId(p.id);
  const file = projectFile(p.id);
  let prev = null, broken = false;
  try {
    prev = await readJSON(file, null);
  } catch (e) {
    if (!(e instanceof SyntaxError)) throw e;
    // 깨진 파일: 휴지통 폴더에 그대로 보관하고 화면의 내용으로 새로 씀
    broken = true;
    await fsp.mkdir(DIR.trash, { recursive: true });
    await fsp.copyFile(file, path.join(DIR.trash, `broken-project-${p.id}-${stamp()}.json`)).catch(() => {});
    log(`[깨진 지원서 파일 보관 후 다시 씀] ${p.id}`);
  }

  // 이미 있던 지원서(updatedAt이 있음)인데 파일이 없음 = 다른 창에서 삭제됨 → 되살리지 않음 (내용은 수정 기록에 보관)
  if (!prev && !broken && typeof p.updatedAt === 'number' && !opts.force) {
    await keepVersions(p.id, p.questions, [], '삭제된 지원서에 저장하려던 버전 (자동 보관)');
    throw httpError(410, '다른 곳에서 삭제된 지원서라 저장하지 않았어요. 휴지통에서 복구할 수 있어요.');
  }

  // 충돌 검사: 화면이 마지막으로 본 버전(updatedAt) 이후에 다른 창·다른 컴퓨터가 저장했으면 거절.
  // 시계가 컴퓨터마다 다를 수 있어서 크기 비교가 아니라 "같은지"로 봄.
  if (prev && typeof p.updatedAt === 'number' && p.updatedAt !== prev.updatedAt) {
    if (!opts.force) {
      await keepVersions(p.id, p.questions, prev.questions, '충돌로 저장 못 한 버전 (자동 보관)');
      const e = httpError(409, '다른 곳에서 먼저 수정된 지원서입니다');
      e.data = { conflict: true, server: prev };
      throw e;
    }
    await keepVersions(p.id, prev.questions, p.questions, '덮어쓰기 전 다른 쪽 버전 (자동 보관)');
  }

  const now = Date.now();
  p.updatedAt = now;
  if (!p.createdAt) p.createdAt = prev?.createdAt || now;
  p.questions = Array.isArray(p.questions) ? p.questions : [];

  for (const q of p.questions) {
    safeId(q.id);
    const content = String(q.content || '');
    const prevQ = prev?.questions?.find((x) => x.id === q.id);
    const prevContent = String(prevQ?.content || '');

    // 한 번에 많이 지워지면, 지우기 직전 상태를 먼저 보관
    if (prevContent.length > 0 && prevContent.length - content.length > 50 && content.length < prevContent.length * 0.7) {
      await snapIfChanged(p.id, q.id, prevContent, 'guard', '대량 삭제 직전 자동 보관');
    }

    const last = await lastSnap(p.id, q.id);
    if (content.trim() && (!last || (last.content !== content && now - last.t >= AUTO_SNAPSHOT_GAP_MS))) {
      await appendSnap(p.id, q.id, { type: 'auto', content });
    }
  }

  // 삭제된 문항은 내용을 기록에 남겨둠
  for (const prevQ of prev?.questions || []) {
    if (!p.questions.some((q) => q.id === prevQ.id) && String(prevQ.content || '').trim()) {
      await snapIfChanged(p.id, prevQ.id, prevQ.content, 'guard', `문항 삭제 전 보관: ${prevQ.title || ''}`);
    }
  }

  await writeJSONAtomic(file, p);
  // 날짜별 백업(그날의 마지막 상태가 남음)
  await writeJSONAtomic(path.join(DIR.backups, today(), `project-${p.id}.json`), p);
  return p;
}

// ---------- 목록 데이터: 소재 창고 · 자격·스펙 ----------
// 둘 다 파일 하나에 배열로 저장. 버전 = 파일 내용 해시(컴퓨터 시계와 무관)로 충돌 검사.
// 지운 항목: trash/<이름>-deleted.jsonl 한 줄씩 { t, <item>: 항목 }
const LISTS = {
  materials: { file: () => MATERIALS_FILE, item: 'material', what: '소재 목록' },
  specs: { file: () => SPECS_FILE, item: 'spec', what: '자격·스펙 목록' },
};
function listDef(k) {
  const d = LISTS[k];
  if (!d) throw httpError(400, '잘못된 목록');
  return d;
}

async function readList(k) {
  const v = await readJSON(listDef(k).file(), []);
  return Array.isArray(v) ? v : [];
}
const readMaterials = () => readList('materials');

async function listVersion(k) {
  try {
    return crypto.createHash('sha1').update(await fsp.readFile(listDef(k).file())).digest('hex').slice(0, 16);
  } catch (e) {
    if (e.code === 'ENOENT') return '';
    throw e;
  }
}

// body: 배열(옛 방식, 검사 없음) 또는 { base, list }. force면 충돌이어도 덮어씀.
async function saveList(k, body, opts = {}) {
  const def = listDef(k);
  const list = Array.isArray(body) ? body : body?.list;
  if (!Array.isArray(list) || !list.every((x) => x && typeof x === 'object' && typeof x.id === 'string')) throw httpError(400, `${def.what} 형식 오류`);
  const prev = await readList(k);
  if (!Array.isArray(body) && typeof body.base === 'string') {
    const cur = await listVersion(k);
    if (body.base !== cur) {
      // 어느 쪽을 고르든 잃지 않게, 진 쪽 목록을 trash에 통째로 보관
      const keep = opts.force ? { name: 'overwritten', data: prev } : { name: 'conflict', data: list };
      await writeJSONAtomic(path.join(DIR.trash, `${k}-${keep.name}-${stamp()}.json`), keep.data);
      if (!opts.force) {
        const e = httpError(409, `다른 곳에서 먼저 수정된 ${def.what}입니다`);
        e.data = { conflict: true, server: prev, version: cur };
        throw e;
      }
    }
  }
  const removed = prev.filter((m) => !list.some((x) => x.id === m.id));
  if (removed.length) {
    const line = removed.map((m) => JSON.stringify({ t: Date.now(), [def.item]: m })).join('\n') + '\n';
    await fsp.mkdir(DIR.trash, { recursive: true });
    await fsp.appendFile(TRASH_LIST(k), line, 'utf8');
  }
  await writeJSONAtomic(def.file(), list);
  await writeJSONAtomic(path.join(DIR.backups, today(), `${k}.json`), list);
  return { ok: true, version: await listVersion(k) };
}

// 자격·스펙마다 넣어 둔 파일(자격증 사본 등)은 지원서 파일과 같은 곳에: files/spec_<id>/
const SPEC_OWNER = 'spec_';
const specOwner = (id) => safeId(SPEC_OWNER + safeId(id));

// 파일 주인(지원서 또는 자격·스펙)이 있는지
async function ownerExists(owner) {
  if (owner.startsWith(SPEC_OWNER)) return (await readList('specs')).some((s) => SPEC_OWNER + s.id === owner);
  return fs.existsSync(projectFile(owner));
}

// 자격·스펙별 파일 수 (목록 카드에 표시)
async function specFileCounts() {
  const out = {};
  let dirs = [];
  try { dirs = await fsp.readdir(DIR.files, { withFileTypes: true }); } catch { return out; }
  for (const d of dirs) {
    if (!d.isDirectory() || !d.name.startsWith(SPEC_OWNER)) continue;
    const n = (await listFiles(d.name).catch(() => [])).length;
    if (n) out[d.name.slice(SPEC_OWNER.length)] = n;
  }
  return out;
}

// ---------- 지원서별 파일 ----------
// files/<지원서 id>/<파일 이름> — 공고문, 지난 자소서, 증빙 서류 등. 지우면 trash/files/로 옮김
const MAX_FILE = 200 * 1024 * 1024;
// 브라우저 안에서 바로 볼 파일 (html·svg처럼 스크립트가 도는 형식은 넣지 않음)
const VIEW_MIME = {
  '.pdf': 'application/pdf', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif',
  '.webp': 'image/webp', '.bmp': 'image/bmp', '.txt': 'text/plain; charset=utf-8', '.md': 'text/plain; charset=utf-8',
  '.csv': 'text/plain; charset=utf-8', '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4', '.mp4': 'video/mp4',
};
// 실행 파일은 "열기"로 실행하지 않고 폴더에서 보여 주기만 함
const RUN_EXT = /\.(exe|com|bat|cmd|ps1|psm1|vbs|vbe|js|jse|wsf|wsh|msi|msp|scr|hta|lnk|url|reg|cpl|jar|pif|appref-ms|html?|svg)$/i;

const filesDir = (pid) => path.join(DIR.files, safeId(pid));

function safeFileName(name) {
  let n = String(name || '').normalize('NFC').replace(/[\\/:*?"<>|\x00-\x1f]/g, '_').replace(/^[\s.]+|[\s.]+$/g, '');
  if (!n) n = '파일';
  if (/^(con|prn|aux|nul|com\d|lpt\d)(\..*)?$/i.test(n)) n = '_' + n;
  if (n.length > 150) { const ext = path.extname(n).slice(0, 20); n = n.slice(0, 150 - ext.length) + ext; }
  return n;
}

function fileOf(pid, name) {
  const n = String(name || '');
  if (!n || n !== safeFileName(n)) throw httpError(400, '잘못된 파일 이름');
  return path.join(filesDir(pid), n);
}

async function listFiles(pid) {
  let ents;
  try { ents = await fsp.readdir(filesDir(pid), { withFileTypes: true }); } catch (e) {
    if (e.code === 'ENOENT') return [];
    throw e;
  }
  const out = [];
  for (const e of ents) {
    if (!e.isFile() || e.name.startsWith('.') || e.name.endsWith('.tmp') || /^desktop\.ini$/i.test(e.name)) continue;
    try {
      const st = await fsp.stat(path.join(filesDir(pid), e.name));
      out.push({ name: e.name, size: st.size, t: st.mtimeMs });
    } catch { /* 그 사이 지워짐 */ }
  }
  return out.sort((a, b) => b.t - a.t);
}

// 같은 이름이 있으면 '이름 (2).pdf'
function freeName(dir, name) {
  const ext = path.extname(name), base = name.slice(0, name.length - ext.length);
  let n = name;
  for (let i = 2; fs.existsSync(path.join(dir, n)); i++) n = `${base} (${i})${ext}`;
  return n;
}

async function receiveFile(req, pid, rawName) {
  if (!(await ownerExists(pid))) throw httpError(404, pid.startsWith(SPEC_OWNER) ? '없는 자격·스펙 항목' : '없는 지원서');
  if (Number(req.headers['content-length'] || 0) > MAX_FILE) throw httpError(413, '파일이 너무 큽니다 (200MB까지)');
  const dir = filesDir(pid);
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
      const name = freeName(dir, safeFileName(rawName));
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
  const type = VIEW_MIME[path.extname(file).toLowerCase()];
  const etag = `"${st.size.toString(36)}-${Math.round(st.mtimeMs).toString(36)}"`;
  const cache = versioned ? 'private, max-age=31536000, immutable' : 'private, no-cache';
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
const THUMB_DIR = path.join(process.env.LOCALAPPDATA || os.tmpdir(), 'Jasoseol', 'thumbs');
const thumbPending = new Map(), thumbFailed = new Set();
let thumbQueue = [], thumbRunning = false, thumbTimer = null;
const thumbFile = (src, st) => path.join(THUMB_DIR, crypto.createHash('sha1').update(`${path.resolve(src)}|${st.size}|${Math.round(st.mtimeMs)}`).digest('hex').slice(0, 32) + '.jpg');

function makeThumb(src, st) {
  if (process.platform !== 'win32') return Promise.resolve(null);
  const dst = thumbFile(src, st);
  if (fs.existsSync(dst)) return Promise.resolve(dst);
  if (thumbFailed.has(dst)) return Promise.resolve(null);
  if (thumbPending.has(dst)) return thumbPending.get(dst);
  const p = new Promise((resolve) => thumbQueue.push({ src: path.resolve(src), dst, resolve }));
  thumbPending.set(dst, p);
  clearTimeout(thumbTimer);
  thumbTimer = setTimeout(runThumbs, 40); // 잠깐 모았다가 한 번에 (PowerShell을 한 번만 띄움)
  return p;
}

async function runThumbs() {
  if (thumbRunning || !thumbQueue.length) return;
  thumbRunning = true;
  const batch = thumbQueue.splice(0);
  const jobs = path.join(THUMB_DIR, `jobs-${process.pid}-${Date.now()}.json`);
  const done = () => {
    fsp.unlink(jobs).catch(() => {});
    for (const j of batch) {
      thumbPending.delete(j.dst);
      const ok = fs.existsSync(j.dst);
      if (!ok) thumbFailed.add(j.dst);
      j.resolve(ok ? j.dst : null);
    }
    thumbRunning = false;
    if (thumbQueue.length) runThumbs();
  };
  try {
    await fsp.mkdir(THUMB_DIR, { recursive: true });
    await fsp.writeFile(jobs, JSON.stringify(batch.map(({ src, dst }) => ({ src, dst }))));
  } catch (e) { log('미리보기 준비 실패: ' + e.message); return done(); }
  execFile('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(__dirname, 'thumbs.ps1'), '-jobs', jobs],
    { windowsHide: true, timeout: 120000, encoding: 'utf8' }, (err, out) => {
      if (err) log('미리보기 만들기 오류: ' + err.message);
      for (const line of String(out || '').split(/\r?\n/)) if (line.startsWith('fail')) log('미리보기 실패: ' + line.slice(5));
      done();
    });
}

// 서버가 켜질 때: 아직 그림이 없는 PDF는 미리 만들어 둠 (처음 열 때 기다리지 않게)
async function pregenThumbs() {
  let owners;
  try { owners = await fsp.readdir(DIR.files, { withFileTypes: true }); } catch { return; }
  for (const o of owners) {
    if (!o.isDirectory()) continue;
    for (const f of await listFiles(o.name).catch(() => [])) {
      if (!/\.pdf$/i.test(f.name)) continue;
      const src = path.join(filesDir(o.name), f.name);
      try { makeThumb(src, await fsp.stat(src)); } catch { /* 그 사이 지워짐 */ }
    }
  }
}

async function serveThumb(res, pid, name, versioned) {
  const file = fileOf(pid, name);
  if (!/\.pdf$/i.test(name)) throw httpError(404, '미리보기 없음');
  let st;
  try { st = await fsp.stat(file); } catch { throw httpError(404, '없는 파일'); }
  const t = await makeThumb(file, st);
  if (!t) throw httpError(404, '미리보기를 만들지 못했습니다');
  const buf = await fsp.readFile(t);
  res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Content-Length': buf.length, 'Cache-Control': versioned ? 'private, max-age=31536000, immutable' : 'private, no-cache' });
  res.end(buf);
}

async function deleteFile(pid, name) {
  const file = fileOf(pid, name);
  if (!fs.existsSync(file)) throw httpError(404, '없는 파일');
  const dir = path.join(DIR.trash, 'files');
  await fsp.mkdir(dir, { recursive: true });
  await fsp.rename(file, path.join(dir, `${pid}-${stamp()}-${name}`));
  log(`파일 삭제(휴지통으로): ${pid}/${name}`);
}

// 윈도우 기본 프로그램으로 열기 / 탐색기에서 파일 선택해서 보여 주기
function openFile(pid, name, reveal) {
  const file = fileOf(pid, name);
  if (!fs.existsSync(file)) throw httpError(404, '없는 파일');
  if (reveal || RUN_EXT.test(file)) {
    spawn('explorer.exe', [`/select,"${file}"`], { detached: true, stdio: 'ignore', windowsVerbatimArguments: true }).unref();
  } else {
    spawn('explorer.exe', [file], { detached: true, stdio: 'ignore' }).unref();
  }
}

// ---------- 휴지통 ----------
// 지운 지원서: trash/project-<id>-<시각>.json (수정 기록 history/<id>, 파일 files/<id>는 그대로 둠 → 되살리면 같이 돌아옴)
// 지운 파일: trash/files/<지원서 id>-<시각>-<이름>
// 지운 소재·자격·스펙: trash/materials-deleted.jsonl, trash/specs-deleted.jsonl 한 줄씩
//   (자격·스펙에 넣어 둔 파일 files/spec_<id>는 그대로 둠 → 되살리면 같이 돌아옴)
// settings.json의 trashDays일이 지나면 완전히 지움 (0이면 자동으로 안 지움). 날짜별 backups/는 건드리지 않음
const STAMP_RE = '(\\d{4}-\\d\\d-\\d\\dT\\d\\d-\\d\\d-\\d\\d-\\d{3}Z)';
const TRASH_PROJECT_RE = new RegExp(`^project-([A-Za-z0-9_-]+)-${STAMP_RE}\\.json$`);
const TRASH_FILE_RE = new RegExp(`^([A-Za-z0-9_]+)-${STAMP_RE}-(.+)$`);
const stampTime = (s) => Date.parse(s.replace(/T(\d\d)-(\d\d)-(\d\d)-(\d{3})Z$/, 'T$1:$2:$3.$4Z')) || 0;
const SETTINGS_FILE = () => path.join(DATA, 'settings.json');
const TRASH_LIST = (k) => path.join(DIR.trash, `${k}-deleted.jsonl`);
const TRASH_KIND = { material: 'materials', spec: 'specs' }; // 휴지통 항목 종류 → 목록
const trashKey = (k, x) => `${x.t}-${x[LISTS[k].item].id}`;

async function readSettings() { return { trashDays: 30, ...(await readJSON(SETTINGS_FILE(), {})) }; }

async function readTrashList(k) {
  const item = listDef(k).item;
  let raw = '';
  try { raw = await fsp.readFile(TRASH_LIST(k), 'utf8'); } catch (e) { if (e.code !== 'ENOENT') throw e; }
  const out = [];
  for (const line of raw.split('\n')) {
    if (!line.trim()) continue;
    try { const x = JSON.parse(line); if (x?.[item]?.id) out.push(x); } catch { /* 깨진 줄은 건너뜀 */ }
  }
  return out;
}

async function writeTrashList(k, list) {
  const tmp = `${TRASH_LIST(k)}.${newId()}.tmp`;
  await fsp.writeFile(tmp, list.map((x) => JSON.stringify(x)).join('\n') + (list.length ? '\n' : ''), 'utf8');
  await fsp.rename(tmp, TRASH_LIST(k));
}

async function listTrash() {
  const projects = [], files = [];
  const names = new Map((await listProjects()).map((p) => [p.id, p.name]));
  const trashedSpecs = await readTrashList('specs');
  for (const x of trashedSpecs) names.set(SPEC_OWNER + x.spec.id, x.spec.name || '자격·스펙');
  for (const sp of await readList('specs')) names.set(SPEC_OWNER + sp.id, sp.name || '자격·스펙');
  for (const f of await fsp.readdir(DIR.trash).catch(() => [])) {
    const m = f.match(TRASH_PROJECT_RE);
    if (!m) continue;
    const p = await readJSON(path.join(DIR.trash, f), null).catch(() => null);
    names.set(m[1], names.get(m[1]) || p?.name);
    projects.push({ key: f, id: m[1], name: p?.name || '(읽을 수 없는 지원서)', role: p?.role || '', questions: (p?.questions || []).length, deletedAt: stampTime(m[2]) });
  }
  const fdir = path.join(DIR.trash, 'files');
  for (const f of await fsp.readdir(fdir).catch(() => [])) {
    const m = f.match(TRASH_FILE_RE);
    if (!m) continue;
    const st = await fsp.stat(path.join(fdir, f)).catch(() => null);
    if (st?.isFile()) files.push({ key: f, pid: m[1], project: names.get(m[1]) || '', name: m[3], size: st.size, deletedAt: stampTime(m[2]) });
  }
  const materials = (await readTrashList('materials')).map((x) => ({ key: trashKey('materials', x), title: x.material.title || '', material: x.material, deletedAt: x.t }));
  const specs = trashedSpecs.map((x) => ({ key: trashKey('specs', x), name: x.spec.name || '', kind: x.spec.kind || '', spec: x.spec, deletedAt: x.t }));
  const byTime = (a, b) => b.deletedAt - a.deletedAt;
  return { projects: projects.sort(byTime), files: files.sort(byTime), materials: materials.sort(byTime), specs: specs.sort(byTime) };
}

// 하나 완전히 지우기
async function purgeItem(kind, key) {
  key = String(key || '');
  if (kind === 'project') {
    const m = key.match(TRASH_PROJECT_RE);
    if (!m) throw httpError(400, '잘못된 항목');
    await fsp.rm(path.join(DIR.trash, key), { force: true });
    // 같은 지원서가 살아 있지 않으면 수정 기록·파일도 지움
    if (!fs.existsSync(projectFile(m[1]))) {
      await fsp.rm(path.join(DIR.history, safeId(m[1])), { recursive: true, force: true });
      await fsp.rm(filesDir(m[1]), { recursive: true, force: true });
    }
  } else if (kind === 'file') {
    if (!TRASH_FILE_RE.test(key) || key !== path.basename(key)) throw httpError(400, '잘못된 항목');
    await fsp.rm(path.join(DIR.trash, 'files', key), { force: true });
  } else if (TRASH_KIND[kind]) {
    const k = TRASH_KIND[kind];
    const all = await readTrashList(k);
    const x = all.find((y) => trashKey(k, y) === key);
    if (!x) return;
    const rest = all.filter((y) => y !== x);
    await writeTrashList(k, rest);
    // 자격·스펙: 같은 항목이 살아 있지도, 휴지통에 또 있지도 않으면 넣어 둔 파일도 지움
    if (k === 'specs') {
      const id = x.spec.id;
      const alive = (await readList('specs')).some((sp) => sp.id === id) || rest.some((y) => y.spec.id === id);
      if (!alive && ID_RE.test(SPEC_OWNER + id)) await fsp.rm(filesDir(SPEC_OWNER + id), { recursive: true, force: true });
    }
  } else throw httpError(400, '잘못된 종류');
  log(`휴지통: 완전히 삭제 ${kind} ${key}`);
}

async function restoreItem(kind, key) {
  key = String(key || '');
  if (kind === 'project') {
    const m = key.match(TRASH_PROJECT_RE);
    if (!m || !fs.existsSync(path.join(DIR.trash, key))) throw httpError(404, '휴지통에 없는 항목');
    if (fs.existsSync(projectFile(m[1]))) throw httpError(409, '같은 지원서가 이미 있어요');
    await fsp.rename(path.join(DIR.trash, key), projectFile(m[1]));
    log(`휴지통: 지원서 되살림 ${m[1]}`);
    return { project: await readJSON(projectFile(m[1]), null) };
  }
  if (kind === 'file') {
    const m = key.match(TRASH_FILE_RE);
    const src = path.join(DIR.trash, 'files', path.basename(key));
    if (!m || !fs.existsSync(src)) throw httpError(404, '휴지통에 없는 항목');
    const dir = filesDir(m[1]);
    await fsp.mkdir(dir, { recursive: true });
    const name = freeName(dir, safeFileName(m[3]));
    await fsp.rename(src, path.join(dir, name));
    log(`휴지통: 파일 되살림 ${m[1]}/${name}`);
    return { pid: m[1], name };
  }
  if (TRASH_KIND[kind]) {
    // 화면이 목록에 다시 넣고 저장함. 여기서는 휴지통에서만 뺌
    const k = TRASH_KIND[kind];
    const list = await readTrashList(k);
    const x = list.find((y) => trashKey(k, y) === key);
    if (!x) throw httpError(404, '휴지통에 없는 항목');
    await writeTrashList(k, list.filter((y) => y !== x));
    return { [kind]: x[kind] };
  }
  throw httpError(400, '잘못된 종류');
}

// 보관 기간이 지난 것 지우기 (all이면 전부 = 휴지통 비우기)
async function purgeTrash(all = false) {
  const { trashDays } = await readSettings();
  if (!all && !(trashDays > 0)) return 0;
  const cut = all ? Infinity : Date.now() - trashDays * 86400000;
  const t = await listTrash();
  let n = 0;
  for (const p of t.projects) if (p.deletedAt < cut) { await purgeItem('project', p.key); n++; }
  for (const f of t.files) if (f.deletedAt < cut) { await purgeItem('file', f.key); n++; }
  for (const [kind, k] of Object.entries(TRASH_KIND)) {
    for (const x of await readTrashList(k)) if (x.t < cut) { await purgeItem(kind, trashKey(k, x)); n++; }
  }
  return n;
}

// 하루 한 번 (기기 연동 중이면 이 컴퓨터가 쓰고 있을 때만)
setInterval(() => {
  if (SYNC.on && !SYNC.held) return;
  serial(() => purgeTrash()).catch((e) => log('휴지통 정리 실패', e.message));
}, 6 * 60 * 60 * 1000).unref();

// ---------- 기기 연동 (구글 드라이브 같은 동기화 폴더) ----------
// DailyLanguages와 같은 방식. 데이터 폴더를 동기화 폴더에 두고, 두 컴퓨터가 동시에 고치지 않도록
// 같은 폴더에 사용 중 표시(jasoseol.lock)를 둠.
// - 쓰는 동안 30초마다 표시를 새로 씀. 다른 컴퓨터의 표시가 2.5분 안에 새로 쓰였으면 "사용 중"
// - 10분 동안 아무것도 안 하거나 앱 창을 닫으면 표시를 내려놓음 (그때의 데이터 지문 hash를 남김)
// - 다른 컴퓨터가 남긴 지문과 내 폴더가 다르면 아직 동기화가 안 끝난 것 → "받는 중"으로 기다림
// - 다시 잡았을 때 폴더가 내가 놓았을 때와 다르면 화면을 새로 불러오게 함 (낡은 화면으로 덮어쓰지 않게)
const LOCK_BEAT = 30 * 1000, LOCK_STALE = 150 * 1000, SYNC_IDLE = 10 * 60 * 1000;
const SYNC_FOLDER_NAME = '자소서데이터';
const ME = { id: CONFIG.machineId, name: process.env.JASOSEOL_NAME || os.hostname() };
const SYNC = {
  on: !FIXED_DATA && !!CONFIG.dataDir,
  held: false, myHash: null, fresh: false, lastActive: 0, other: null, state: 'idle',
};
const lockPath = () => path.join(DATA, 'jasoseol.lock');
const readLock = () => { try { return JSON.parse(fs.readFileSync(lockPath(), 'utf8')); } catch { return null; } };
const writeLock = (o) => fs.writeFileSync(lockPath(), JSON.stringify({ id: ME.id, name: ME.name, at: Date.now(), ...o }));

// 데이터 지문: 지원서·소재·수정 기록 파일 이름과 내용 (백업·휴지통·잠금 파일은 뺌)
async function fingerprint(dir) {
  const h = crypto.createHash('sha1');
  const walk = async (rel) => {
    let ents;
    try { ents = await fsp.readdir(path.join(dir, rel), { withFileTypes: true }); } catch { return; }
    ents.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const e of ents) {
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) await walk(r);
      else if (/\.(json|jsonl)$/.test(e.name) && !e.name.endsWith('.tmp')) {
        h.update(r + '\0');
        h.update(await fsp.readFile(path.join(dir, r)).catch(() => Buffer.alloc(0)));
      }
    }
  };
  for (const top of ['projects', 'history']) await walk(top);
  for (const f of ['materials.json', 'specs.json']) {
    h.update(f + '\0');
    h.update(await fsp.readFile(path.join(dir, f)).catch(() => Buffer.alloc(0)));
  }
  return h.digest('hex').slice(0, 20);
}

// 동기화 프로그램이 만든 충돌 사본 (예: 2565daf2f8c2 (1).json, materials (1).json)
function conflictsOf(dir) {
  const out = [];
  try { for (const f of fs.readdirSync(path.join(dir, 'projects'))) if (f.endsWith('.json') && !/^[A-Za-z0-9_-]+\.json$/.test(f)) out.push(`projects/${f}`); } catch { /* 없음 */ }
  try { for (const f of fs.readdirSync(dir)) if (/^(materials|specs).+\.json$/i.test(f)) out.push(f); } catch { /* 없음 */ }
  return out;
}

const providerOf = (p = '') =>
  /My Drive|내 드라이브|Google Drive/i.test(p) ? 'Google Drive' : /OneDrive/i.test(p) ? 'OneDrive' : /Dropbox/i.test(p) ? 'Dropbox' : '동기화 폴더';

function syncInfo() {
  return {
    on: SYNC.on, dir: SYNC.on ? DATA : null, local: LOCAL_DATA, provider: SYNC.on ? providerOf(DATA) : null,
    state: SYNC.on ? SYNC.state : 'local', held: SYNC.held, me: ME.name,
    other: SYNC.other && { name: SYNC.other.name, at: SYNC.other.at },
    conflicts: SYNC.on ? conflictsOf(DATA) : [],
  };
}

// 잡기: 성공하면 null, 못 잡으면 화면에 보여 줄 상태. 동시에 여러 요청이 와도 한 번만 실행.
let acquiring = null;
function acquire(force = false) {
  if (!acquiring) acquiring = acquireNow(force).finally(() => { acquiring = null; });
  return acquiring;
}
async function acquireNow(force) {
  if (!SYNC.on) return null;
  if (!fs.existsSync(DATA)) { SYNC.state = 'missing'; return syncInfo(); }
  const lk = readLock();
  const other = lk && lk.id !== ME.id ? lk : null;
  SYNC.other = other;
  if (!force && other?.held && Date.now() - other.at < LOCK_STALE) { SYNC.state = 'busy'; return syncInfo(); }
  const cur = await fingerprint(DATA);
  if (!force && other && !other.held && other.hash && cur !== other.hash) { SYNC.state = 'waiting'; return syncInfo(); }
  await ensureDirs();
  writeLock({ held: true });
  SYNC.held = true;
  SYNC.state = 'ok';
  SYNC.lastActive = Date.now();
  if (SYNC.myHash && cur !== SYNC.myHash) SYNC.fresh = true; // 내가 놓은 사이 다른 컴퓨터가 고침
  log(`sync: 잡음${other ? ` (전에 ${other.name})` : ''}`);
  return null;
}

// 내려놓기: 지문을 남김 (다른 컴퓨터가 동기화 완료를 확인할 수 있게)
async function release() {
  if (!SYNC.on || !SYNC.held) return;
  await serial(async () => {
    if (!SYNC.held) return;
    await mirrorLocal();
    SYNC.held = false;
    SYNC.state = 'idle';
    SYNC.myHash = await fingerprint(DATA);
    try { if (readLock()?.id === ME.id) writeLock({ held: false, hash: SYNC.myHash }); } catch (e) { log('sync: 표시 내려놓기 실패', e.message); }
    log('sync: 내려놓음');
  });
}

// 연동 중에도 이 컴퓨터(data/)에 최신 사본을 둠. 지원서 파일이 다 열리는 사본만 바꿔 넣음 (망가진 폴더로 덮어쓰지 않게)
// 올린 파일(files/, trash/files/)은 커서 매번 통째로 복사하지 않고, 바뀐 것만 맞춤
const BIG_DIRS = ['files', path.join('trash', 'files')];
async function mirrorBig(from, to) {
  await fsp.mkdir(to, { recursive: true });
  const src = await fsp.readdir(from, { withFileTypes: true }).catch(() => []);
  const dst = await fsp.readdir(to, { withFileTypes: true }).catch(() => []);
  for (const d of dst) {
    if (!src.some((s) => s.name === d.name && s.isDirectory() === d.isDirectory())) await fsp.rm(path.join(to, d.name), { recursive: true, force: true });
  }
  for (const s of src) {
    const a = path.join(from, s.name), b = path.join(to, s.name);
    if (s.isDirectory()) { await mirrorBig(a, b); continue; }
    if (!s.isFile() || s.name.endsWith('.tmp')) continue;
    const [sa, sb] = await Promise.all([fsp.stat(a), fsp.stat(b).catch(() => null)]);
    if (!sb || sa.size !== sb.size || sa.mtimeMs > sb.mtimeMs) {
      await fsp.copyFile(a, b);
      await fsp.utimes(b, sa.atime, sa.mtime).catch(() => {});
    }
  }
}

let mirroredAt = 0;
async function mirrorLocal() {
  if (!SYNC.on || DATA === LOCAL_DATA || !fs.existsSync(DATA)) return;
  const tmp = `${LOCAL_DATA}.mirror-tmp`, old = `${LOCAL_DATA}.mirror-old`;
  const big = BIG_DIRS.map((d) => path.join(DATA, d));
  try {
    const sum = await summarize(DATA);
    if (!sum.ok) throw new Error('읽을 수 없는 지원서 파일이 있어 건너뜀');
    const prev = fs.existsSync(LOCAL_DATA) ? await summarize(LOCAL_DATA) : null;
    if (sum.projects === 0 && prev?.projects > 0) throw new Error('동기화 폴더에 지원서가 하나도 없어 건너뜀');
    await fsp.rm(tmp, { recursive: true, force: true });
    await fsp.cp(DATA, tmp, { recursive: true, filter: (src) => !src.endsWith('.lock') && !src.endsWith('.tmp') && !big.includes(src) });
    await fsp.rm(old, { recursive: true, force: true });
    if (fs.existsSync(LOCAL_DATA)) await fsp.rename(LOCAL_DATA, old);
    await fsp.rename(tmp, LOCAL_DATA);
    // 지난번 사본의 파일을 그대로 옮겨 와서 바뀐 것만 복사
    for (const d of BIG_DIRS) {
      const was = path.join(old, d), now = path.join(LOCAL_DATA, d);
      if (fs.existsSync(was)) { await fsp.mkdir(path.dirname(now), { recursive: true }); await fsp.rename(was, now); }
      if (fs.existsSync(path.join(DATA, d))) await mirrorBig(path.join(DATA, d), now);
    }
    await fsp.rm(old, { recursive: true, force: true });
    mirroredAt = Date.now();
  } catch (e) {
    log('sync: 이 컴퓨터 사본 실패 —', e.message);
    mirroredAt = Date.now(); // 30초마다 되풀이하지 않고 다음 주기(10분)에 다시
    await fsp.rm(tmp, { recursive: true, force: true }).catch(() => {});
  }
}

// API 요청 전: 데이터를 쓸 수 있는지. 못 쓰면 423과 함께 보낼 상태
let releaseTimer = null;
async function syncGate(active) {
  if (!SYNC.on) return null;
  clearTimeout(releaseTimer);
  if (SYNC.held) checkTakenOver(); // 30초를 기다리지 않고, 요청마다 다른 컴퓨터가 가져갔는지 확인
  if (!SYNC.held) { const st = await acquire(false); if (st) return st; }
  if (active) SYNC.lastActive = Date.now();
  if (SYNC.fresh) { SYNC.fresh = false; return { ...syncInfo(), state: 'reload' }; }
  return null;
}

// 30초마다: 쓰는 중이면 표시 새로 쓰기, 10분 쉬었으면 내려놓기, 다른 컴퓨터가 가져갔으면 손 떼기
// 다른 컴퓨터에서 "여기서 쓰기"를 눌렀으면 손 뗌
function checkTakenOver() {
  const lk = readLock();
  if (lk && lk.id !== ME.id && lk.held) {
    SYNC.held = false; SYNC.state = 'busy'; SYNC.other = lk; SYNC.myHash = null;
    log(`sync: ${lk.name}이(가) 가져감`);
    return true;
  }
  return false;
}

setInterval(async () => {
  if (!SYNC.on || !SYNC.held) return;
  try {
    if (checkTakenOver()) return;
    if (Date.now() - SYNC.lastActive > SYNC_IDLE) { await release(); return; }
    // 저장과 겹치지 않게 저장 줄(serial)에 세움
    if (Date.now() - mirroredAt > SYNC_IDLE) await serial(() => mirrorLocal());
    if (!SYNC.held) return; // 기다리는 사이 내려놓았으면 다시 '사용 중'으로 쓰지 않음
    writeLock({ held: true });
  } catch (e) { log('sync: 표시 쓰기 실패', e.message); }
}, LOCK_BEAT).unref();

// 폴더 요약: 지원서 n개 · 문항 · 글자 · 소재 · 마지막 수정
async function summarize(dir) {
  const out = { projects: 0, questions: 0, chars: 0, materials: 0, specs: 0, last: 0, ok: true };
  let files = [];
  try { files = (await fsp.readdir(path.join(dir, 'projects'))).filter((f) => /^[A-Za-z0-9_-]+\.json$/.test(f)); } catch { /* 없음 */ }
  for (const f of files) {
    try {
      const p = JSON.parse(await fsp.readFile(path.join(dir, 'projects', f), 'utf8'));
      out.projects++;
      out.questions += (p.questions || []).length;
      out.chars += (p.questions || []).reduce((n, q) => n + String(q.content || '').length, 0);
      out.last = Math.max(out.last, p.updatedAt || 0);
    } catch { out.ok = false; }
  }
  try { out.materials = JSON.parse(await fsp.readFile(path.join(dir, 'materials.json'), 'utf8')).length || 0; } catch { /* 없음 */ }
  try { out.specs = JSON.parse(await fsp.readFile(path.join(dir, 'specs.json'), 'utf8')).length || 0; } catch { /* 없음 */ }
  return out;
}

// 고른 폴더 → 실제로 쓸 폴더 (이미 자소서 데이터가 있거나 이름이 '자소서데이터'면 그대로, 아니면 그 안에 '자소서데이터')
const syncTarget = (p) => (path.basename(p) === SYNC_FOLDER_NAME || fs.existsSync(path.join(p, 'projects')) ? p : path.join(p, SYNC_FOLDER_NAME));

// 구글 드라이브 · OneDrive · Dropbox 폴더 찾기
function syncCandidates() {
  const out = [];
  const add = (kind, label, p) => { if (p && fs.existsSync(p) && !out.some((c) => c.path === p)) out.push({ kind, label, path: p }); };
  for (const L of 'DEFGHIJKLMNOPQRSTUVWXYZ') for (const n of ['My Drive', '내 드라이브']) add('gdrive', 'Google Drive', `${L}:\\${n}`);
  const home = process.env.USERPROFILE || os.homedir();
  for (const n of ['My Drive', '내 드라이브']) add('gdrive', 'Google Drive', path.join(home, 'Google Drive', n));
  add('onedrive', 'OneDrive', process.env.OneDrive);
  add('dropbox', 'Dropbox', path.join(home, 'Dropbox'));
  return out.map((c) => ({ ...c, target: syncTarget(c.path), has: fs.existsSync(path.join(syncTarget(c.path), 'projects')) }));
}

function checkFolder(p) {
  p = String(p || '');
  if (!p || !path.isAbsolute(p) || !fs.existsSync(p)) throw httpError(400, '폴더를 찾을 수 없어요.');
  return p;
}

async function copyDir(from, to) {
  await fsp.mkdir(path.dirname(to), { recursive: true });
  await fsp.cp(from, to, { recursive: true, filter: (src) => !src.endsWith('.lock') && !src.endsWith('.tmp') });
}

// 연결: use='there' 폴더의 데이터를 씀 / 'here' 지금 데이터를 폴더로 옮김. 바뀌는 쪽은 data-backups에 보관
async function syncConnect(p, use) {
  const target = syncTarget(checkFolder(p));
  const has = fs.existsSync(path.join(target, 'projects'));
  const useThere = use === 'there' && has;
  if (useThere && !(await summarize(target)).ok) throw httpError(400, '폴더에 있는 지원서 파일 중 열리지 않는 것이 있어요.');
  await release();
  if (fs.existsSync(LOCAL_DATA)) await copyDir(LOCAL_DATA, path.join(LOCAL_BACKUPS, `before-sync-${stamp()}`));
  if (!useThere) {
    if (has) await copyDir(target, path.join(LOCAL_BACKUPS, `sync-folder-before-${stamp()}`));
    if (path.resolve(target) !== DATA) {
      // '이 컴퓨터 데이터로 덮기': 폴더에만 있던 지원서·소재가 남아 섞이지 않게 현재 상태는 비우고 복사
      // (수정 기록·날짜별 백업·휴지통은 보호용이라 그대로 둠. 폴더의 원래 내용은 위에서 data-backups에 보관함)
      if (has) {
        await fsp.rm(path.join(target, 'projects'), { recursive: true, force: true });
        await fsp.rm(path.join(target, 'materials.json'), { force: true });
        await fsp.rm(path.join(target, 'specs.json'), { force: true });
      }
      await copyDir(DATA, target);
    }
  }
  CONFIG.dataDir = target;
  saveConfig();
  setDataDir(target);
  Object.assign(SYNC, { on: true, held: false, myHash: null, fresh: false, other: null, state: 'idle' });
  await acquire(true);
  await mirrorLocal();
  log(`sync: 연결 ${target} (${useThere ? '폴더 데이터' : '이 컴퓨터 데이터'})`);
  return syncInfo();
}

// 연결 끊기: 동기화 폴더의 마지막 데이터를 이 컴퓨터(data/)로 가져와서 씀 (폴더를 못 찾으면 이 컴퓨터의 마지막 사본)
async function syncDisconnect() {
  if (!SYNC.on) return syncInfo();
  if (fs.existsSync(DATA)) {
    if (!SYNC.held) await acquire(true);
    await release(); // 내려놓으면서 data/에 최신 사본을 만듦
    if (!(await summarize(LOCAL_DATA)).projects && (await summarize(DATA)).projects) {
      if (fs.existsSync(LOCAL_DATA)) await copyDir(LOCAL_DATA, path.join(LOCAL_BACKUPS, `before-unsync-${stamp()}`));
      await fsp.rm(LOCAL_DATA, { recursive: true, force: true });
      await copyDir(DATA, LOCAL_DATA);
    }
  }
  delete CONFIG.dataDir;
  saveConfig();
  setDataDir(LOCAL_DATA);
  Object.assign(SYNC, { on: false, held: false, myHash: null, fresh: false, other: null, state: 'idle' });
  await ensureDirs();
  log('sync: 연결 끊음');
  return syncInfo();
}

// 폴더 고르기 창 (Windows)
function pickFolder() {
  return new Promise((resolve) => {
    const ps = [
      '[Console]::OutputEncoding = [Text.Encoding]::UTF8',
      'Add-Type -AssemblyName System.Windows.Forms',
      '$f = New-Object System.Windows.Forms.Form -Property @{ TopMost = $true }',
      '$d = New-Object System.Windows.Forms.FolderBrowserDialog',
      "$d.Description = '자소서 데이터를 둘 동기화 폴더'",
      '$d.ShowNewFolderButton = $true',
      "if ($d.ShowDialog($f) -eq 'OK') { $d.SelectedPath }",
    ].join('; ');
    let out = '';
    const p = spawn('powershell.exe', ['-NoProfile', '-STA', '-Command', ps], { windowsHide: true });
    p.stdout.on('data', (c) => (out += c));
    p.on('close', () => resolve({ path: out.trim() || null }));
    p.on('error', () => resolve({ path: null }));
  });
}

function openFolder(p) {
  if (p && fs.existsSync(p)) spawn('explorer.exe', [p], { detached: true, stdio: 'ignore' }).unref();
}

// /api/sync/... — 잠금과 상관없이 늘 열림
async function syncApi(req, res, parts, m) {
  const r = parts[1] || '';
  if (r === '' && m === 'GET') return send(res, 200, { ...syncInfo(), candidates: SYNC.on ? [] : syncCandidates() });
  if (m !== 'POST') throw httpError(404, '없는 API');
  const body = r === 'release' ? {} : await readBody(req);
  if (r === 'pick') return send(res, 200, await pickFolder());
  if (r === 'preview') {
    const p = checkFolder(body.path);
    const target = syncTarget(p);
    return send(res, 200, { target, there: fs.existsSync(target) ? await summarize(target) : null, here: await summarize(DATA) });
  }
  if (r === 'connect') return send(res, 200, await syncConnect(body.path, body.use));
  if (r === 'disconnect') return send(res, 200, await syncDisconnect());
  if (r === 'takeover') { await acquire(true); return send(res, 200, syncInfo()); }
  // 앱 창을 닫을 때(sendBeacon). 잠깐 뒤에 놓음: 창을 닫으며 보낸 마지막 저장이 먼저 끝나게
  // 새로고침이면 곧바로 새 화면의 요청이 와서 취소됨(syncGate)
  if (r === 'release') {
    clearTimeout(releaseTimer);
    releaseTimer = setTimeout(() => release().catch(() => {}), 1500);
    return send(res, 200, { ok: true });
  }
  // 화면에서 입력·클릭이 있었음 (10분 쉬면 내려놓는 시계를 다시 맞춤)
  if (r === 'active') { if (SYNC.held) SYNC.lastActive = Date.now(); return send(res, 200, { ok: true, held: SYNC.held }); }
  if (r === 'open-folder') { openFolder(DATA); return send(res, 200, { ok: true }); }
  throw httpError(404, '없는 API');
}

// ---------- HTTP ----------
function send(res, status, body, type = 'application/json; charset=utf-8') {
  const data = typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body);
  res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store' });
  res.end(data);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > 20 * 1024 * 1024) {
        reject(httpError(413, '요청이 너무 큽니다'));
        req.destroy();
      } else chunks.push(c);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      if (!raw) return resolve({});
      try { resolve(JSON.parse(raw)); } catch { reject(httpError(400, 'JSON 형식 오류')); }
    });
    req.on('error', reject);
  });
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.json': 'application/json; charset=utf-8',
};

async function serveStatic(req, res, pathname) {
  let rel;
  try { rel = decodeURIComponent(pathname); } catch { return send(res, 400, 'Bad request', 'text/plain'); }
  if (rel === '/' || rel === '') rel = '/index.html';
  const file = path.normalize(path.join(PUBLIC, rel));
  if (!file.startsWith(PUBLIC + path.sep)) return send(res, 403, 'Forbidden', 'text/plain');
  try {
    const data = await fsp.readFile(file);
    send(res, 200, data, MIME[path.extname(file)] || 'application/octet-stream');
  } catch {
    send(res, 404, 'Not found', 'text/plain');
  }
}

// 저장은 한 번에 하나씩 (두 창이 동시에 저장해도 충돌 검사가 빠지지 않게)
let writeQueue = Promise.resolve();
function serial(fn) {
  const run = writeQueue.then(fn, fn);
  writeQueue = run.catch(() => {});
  return run;
}

async function api(req, res, pathname, query) {
  const m = req.method;
  const force = query.get('force') === '1';
  const parts = pathname.split('/').filter(Boolean).slice(1); // 'api' 제거

  // GET /api/projects  — 전체 지원서(내용 포함; 데이터가 작아서 통째로 보냄)
  if (parts[0] === 'projects' && parts.length === 1) {
    if (m === 'GET') return send(res, 200, await listProjects());
    if (m === 'POST') {
      const body = await readBody(req);
      const p = { ...body, id: newId(), createdAt: Date.now() };
      delete p.updatedAt; // 새 지원서 (삭제된 지원서로 오인하지 않게)
      p.questions = (p.questions || []).map((q) => ({ ...q, id: newId() }));
      return send(res, 200, await serial(() => saveProject(p)));
    }
  }

  if (parts[0] === 'projects' && parts.length === 2) {
    const id = safeId(parts[1]);
    if (m === 'GET') {
      const p = await readJSON(projectFile(id), null);
      return p ? send(res, 200, p) : send(res, 404, { error: '없는 지원서' });
    }
    if (m === 'PUT' || m === 'POST') {
      const body = await readBody(req);
      body.id = id;
      return send(res, 200, await serial(() => saveProject(body, { force })));
    }
    if (m === 'DELETE') {
      const file = projectFile(id);
      await fsp.rename(file, path.join(DIR.trash, `project-${id}-${stamp()}.json`));
      return send(res, 200, { ok: true });
    }
  }

  // 내보내기 번호는 지원서별로 부여. 수정 기록과 함께 복사되며 본문 저장 시각을 바꾸지 않음.
  if (parts[0] === 'projects' && parts[2] === 'exports' && parts.length === 3 && m === 'POST') {
    const id = safeId(parts[1]);
    const result = await serial(async () => {
      if (!fs.existsSync(projectFile(id))) throw httpError(404, '없는 지원서');
      const file = path.join(DIR.history, id, 'exports.json');
      const { version } = await readJSON(file, { version: 0 });
      if (!Number.isSafeInteger(version) || version < 0 || version >= Number.MAX_SAFE_INTEGER) {
        throw httpError(500, '내보내기 번호를 읽을 수 없습니다');
      }
      const next = { version: version + 1, exportedAt: Date.now() };
      await writeJSONAtomic(file, next);
      return next;
    });
    return send(res, 200, result);
  }

  // /api/projects/:pid/files[/:name[/open|/reveal]] — 지원서별 파일
  // /api/specs/:sid/files[...] — 자격·스펙별 파일 (files/spec_<id>/)
  if ((parts[0] === 'projects' || parts[0] === 'specs') && parts[1] && (parts[2] === 'files' || parts[2] === 'files-folder' || parts[2] === 'thumb')) {
    const owner = parts[0] === 'projects' ? safeId(parts[1]) : specOwner(parts[1]);
    if (parts[2] === 'files-folder' && parts.length === 3 && m === 'POST') {
      await fsp.mkdir(filesDir(owner), { recursive: true });
      openFolder(filesDir(owner));
      return send(res, 200, { ok: true });
    }
    let name = '';
    try { name = parts[3] ? decodeURIComponent(parts[3]) : ''; } catch { throw httpError(400, '잘못된 파일 이름'); }
    if (parts[2] === 'files' && parts.length === 3) {
      if (m === 'GET') return send(res, 200, await listFiles(owner));
      if (m === 'POST') return send(res, 200, await receiveFile(req, owner, query.get('name')));
    }
    if (parts[2] === 'thumb' && parts.length === 4 && m === 'GET') return serveThumb(res, owner, name, query.has('v'));
    if (parts[2] === 'files' && parts.length === 4) {
      if (m === 'GET') return serveFile(res, owner, name, query.get('download') === '1', req, query.has('v'));
      if (m === 'DELETE') { await serial(() => deleteFile(owner, name)); return send(res, 200, { ok: true }); }
    }
    if (parts[2] === 'files' && parts.length === 5 && m === 'POST' && (parts[4] === 'open' || parts[4] === 'reveal')) {
      openFile(owner, name, parts[4] === 'reveal');
      return send(res, 200, { ok: true });
    }
  }

  // /api/projects/:pid/history/:qid
  if (parts[0] === 'projects' && parts[2] === 'history' && parts.length === 4) {
    const pid = safeId(parts[1]);
    const qid = safeId(parts[3]);
    if (m === 'GET') return send(res, 200, (await readHistory(pid, qid)).reverse());
    if (m === 'POST') {
      const body = await readBody(req);
      const content = String(body.content ?? '');
      const type = ['manual', 'auto', 'restore'].includes(body.type) ? body.type : 'manual';
      const label = String(body.label || '').slice(0, 100);
      let entry;
      if (type === 'manual') entry = await appendSnap(pid, qid, { type, label, content });
      else entry = await snapIfChanged(pid, qid, content, type, label);
      return send(res, 200, { entry });
    }
  }

  // 소재 창고 · 자격·스펙: 목록 통째로 (base = 화면이 마지막으로 본 버전)
  if ((parts[0] === 'materials' || parts[0] === 'specs') && parts.length === 1) {
    if (m === 'GET') return send(res, 200, await readList(parts[0]));
    if (m === 'PUT' || m === 'POST') {
      const body = await readBody(req);
      return send(res, 200, await serial(() => saveList(parts[0], body, { force })));
    }
  }
  if ((parts[0] === 'materials' || parts[0] === 'specs') && parts[1] === 'state' && parts.length === 2 && m === 'GET') {
    const out = { list: await readList(parts[0]), version: await listVersion(parts[0]) };
    if (parts[0] === 'specs') out.files = await specFileCounts();
    return send(res, 200, out);
  }

  // 휴지통
  if (parts[0] === 'trash') {
    const r = parts[1] || '';
    if (r === '' && m === 'GET') {
      await serial(() => purgeTrash());
      return send(res, 200, { ...(await listTrash()), days: (await readSettings()).trashDays });
    }
    if (m === 'POST' || m === 'PUT') {
      const body = await readBody(req);
      if (r === 'restore') return send(res, 200, await serial(() => restoreItem(body.kind, body.key)));
      if (r === 'purge') { await serial(() => purgeItem(body.kind, body.key)); return send(res, 200, { ok: true }); }
      if (r === 'empty') return send(res, 200, { removed: await serial(() => purgeTrash(true)) });
      if (r === 'settings') {
        const days = Math.max(0, Math.min(3650, parseInt(body.days, 10) || 0));
        await serial(async () => writeJSONAtomic(SETTINGS_FILE(), { ...(await readSettings()), trashDays: days }));
        return send(res, 200, { days });
      }
    }
  }

  // 전체 데이터 내보내기(수동 백업용)
  if (parts[0] === 'export' && m === 'GET') {
    const all = { exportedAt: new Date().toISOString(), projects: await listProjects(), materials: await readMaterials(), specs: await readList('specs') };
    res.writeHead(200, {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Disposition': `attachment; filename="jasoseol-backup-${today()}.json"`,
    });
    return res.end(JSON.stringify(all, null, 2));
  }

  // 실행기(launch.ps1)가 "진짜 이 앱 서버가 떠 있는지" 확인하는 용도
  if (parts[0] === 'ping' && m === 'GET') {
    return send(res, 200, { ok: true, app: 'Jasoseol' });
  }

  if (parts[0] === 'info' && m === 'GET') {
    return send(res, 200, {
      dataDir: DATA, local: LOCAL_DATA, sync: syncInfo(),
      trashDays: (await readSettings().catch(() => ({}))).trashDays ?? 30,
      broken: await brokenProjects(), // 읽을 수 없어서 목록에서 뺀 지원서 파일
    });
  }

  throw httpError(404, '없는 API');
}

// ---------- ChatGPT 연결 (chatgpt.js) ----------
// 데이터 폴더와 상관없음 (잠금 없이 열림). 토큰은 화면으로 안 보냄
const GPT = createChatGPT({ dir: path.dirname(CONFIG_FILE), appName: '자소서 작업실', log });

async function aiApi(req, res, parts, m) {
  const r = parts[1] || '';
  if (r === '' && m === 'GET') return send(res, 200, GPT.status());
  if (r === 'models' && m === 'GET') return send(res, 200, { models: await GPT.models(), model: await GPT.pickModel() });
  if (m !== 'POST' && m !== 'PUT') throw httpError(404, '없는 API');
  const body = await readBody(req);
  if (r === 'login') return send(res, 200, await GPT.loginStart(PORT, { open: body.open === true }));
  if (r === 'logout') return send(res, 200, await GPT.logout());
  if (r === 'model') return send(res, 200, GPT.setModel(body.model));
  if (r !== 'chat') throw httpError(404, '없는 API');
  // 질문: 화면이 만든 문맥(instructions)과 대화(input). 답은 한 줄에 하나씩 JSON 조각 ({ d } … { done } 또는 { error, code })
  const { instructions, input } = body;
  const okMsg = (x) => x && (x.role === 'user' || x.role === 'assistant') && typeof x.text === 'string' && x.text.length <= 60000;
  if (typeof instructions !== 'string' || instructions.length > 300000) throw httpError(400, '문맥이 너무 길어요.');
  if (!Array.isArray(input) || !input.length || input.length > 120 || !input.every(okMsg) || input.at(-1).role !== 'user' || !input.at(-1).text.trim())
    throw httpError(400, '질문을 확인해 주세요.');
  res.writeHead(200, { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-store' });
  const ac = new AbortController();
  res.on('close', () => { if (!res.writableFinished) ac.abort(); }); // 화면이 멈추면(연결 끊김) 위쪽 요청도 멈춤
  const out = (o) => { if (!ac.signal.aborted) res.write(JSON.stringify(o) + '\n'); };
  try {
    const a = await GPT.chat({ instructions, input }, (d) => out({ d }), ac.signal);
    out({ done: true, model: a.model });
  } catch (e) {
    if (!ac.signal.aborted) {
      if (!(e instanceof AiError)) log('ChatGPT 오류', e.stack || e);
      out({ error: e instanceof AiError ? e.message : '답을 받지 못했어요.', code: e.code || 'other' });
    }
  }
  res.end();
}

const callbackPage = ({ ok, message }) => `<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>자소서 작업실 · ChatGPT</title>
<style>:root{color-scheme:light dark}body{margin:0;min-height:100vh;display:grid;place-items:center;font-family:"Pretendard Variable",-apple-system,"Segoe UI","Malgun Gothic",sans-serif;background:Canvas;color:CanvasText}
main{text-align:center;padding:24px}h1{font-size:20px;margin:0 0 8px}p{margin:0;color:GrayText;font-size:14px}</style></head>
<body><main><h1>${message.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)}</h1><p id="p">${ok ? '이 창은 닫아도 돼요.' : '이 창을 닫고 앱에서 다시 시작해 주세요.'}</p><p><a href="/" id="back" hidden>앱으로 돌아가기</a></p></main>
<script>
let inplace=false;try{inplace=sessionStorage.getItem('js-ai-inplace')==='1';sessionStorage.removeItem('js-ai-inplace')}catch{}
try{new BroadcastChannel('js-ai').postMessage('changed')}catch{}
if(inplace){document.getElementById('back').hidden=false;document.getElementById('p').textContent=${ok ? "'앱으로 돌아가는 중…'" : "'앱으로 돌아가서 다시 시작해 주세요.'"};${ok ? "setTimeout(()=>location.replace('/'),700)" : ''}}
${ok ? "else{document.getElementById('p').textContent='이 탭은 닫고 앱으로 돌아가세요.';setTimeout(()=>window.close(),900)}" : ''}
</script></body></html>`;

// 잠금과 상관없이 늘 열리는 API
const FREE_API = new Set(['ping', 'info', 'sync', 'ai']);
const LOCAL_HOSTS = new Set([`localhost:${PORT}`, `127.0.0.1:${PORT}`]);
const LOCAL_ORIGINS = new Set([...LOCAL_HOSTS].map((h) => `http://${h}`));

const server = http.createServer(async (req, res) => {
  const { pathname, searchParams } = new URL(req.url, 'http://localhost');
  try {
    // 다른 웹사이트가 이 서버에 요청을 보내지 못하게 (파일 열기·올리기가 생겨서 특히)
    const hostOk = LOCAL_HOSTS.has(String(req.headers.host || '').toLowerCase());
    // ChatGPT 로그인에서 돌아옴: OpenAI 화면에서 넘어오는 이동이라 출발지는 따지지 않음
    // (앱이 만든 일회용 state가 맞아야만 처리하므로 다른 사이트가 시킬 수 없음)
    if (hostOk && pathname === CALLBACK_PATH && req.method === 'GET') {
      const r = await GPT.callback(searchParams).catch((e) => ({ ok: false, message: e.message || '로그인하지 못했어요.' }));
      res.writeHead(r.ok ? 200 : 400, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      return res.end(callbackPage(r));
    }
    if (!hostOk || (req.headers.origin && !LOCAL_ORIGINS.has(String(req.headers.origin).toLowerCase()))) {
      return send(res, 403, { error: '이 컴퓨터의 앱 화면에서만 쓸 수 있어요' });
    }
    if (pathname.startsWith('/api/')) {
      const parts = pathname.split('/').filter(Boolean).slice(1);
      if (parts[0] === 'sync') return await syncApi(req, res, parts, req.method);
      if (parts[0] === 'ai') {
        try { return await aiApi(req, res, parts, req.method); }
        catch (e) { if (e instanceof AiError) throw httpError(e.status, e.message); throw e; }
      }
      if (!FREE_API.has(parts[0])) {
        // 기기 연동: 다른 컴퓨터가 쓰는 중 등으로 데이터를 못 쓰면 423 + 상태 (화면이 안내를 띄움)
        const gate = await syncGate(req.method !== 'GET');
        if (gate) return send(res, 423, { error: '다른 컴퓨터에서 쓰는 중이거나 동기화 폴더를 쓸 수 없어요', sync: gate });
      }
      await api(req, res, pathname, searchParams);
    }
    else await serveStatic(req, res, pathname);
  } catch (e) {
    if (!e.status) console.error(e);
    if (!res.headersSent) send(res, e.status || 500, { error: e.message || '서버 오류', ...(e.data || {}) });
    else res.end();
  }
});

// 예상 못 한 에러 하나로 서버 전체가 죽지 않게 함 (기록만 남기고 계속 실행)
process.on('uncaughtException', (e) => console.error(new Date().toISOString(), '[uncaughtException]', e));
process.on('unhandledRejection', (e) => console.error(new Date().toISOString(), '[unhandledRejection]', e));

server.on('error', (e) => {
  if (e.code === 'EADDRINUSE') {
    // 이미 다른 창/프로세스에서 실행 중 → 그대로 쓰면 됨
    console.log(`포트 ${PORT}에서 이미 실행 중입니다 → http://localhost:${PORT}`);
    process.exit(3);
  }
  console.error(new Date().toISOString(), '[server error]', e);
});
server.keepAliveTimeout = 65 * 1000;

ensureDirs()
  .then((ok) => {
    server.listen(PORT, '127.0.0.1', () => {
      log(`자소서 작업실 실행 중 → http://localhost:${PORT}`);
      setTimeout(() => pregenThumbs().catch(() => {}), 3000);
      log(`데이터 폴더: ${DATA}${SYNC.on ? ` (기기 연동: ${providerOf(DATA)}, 이 컴퓨터 ${ME.name})` : ''}${ok ? '' : ' — 아직 찾을 수 없음'}`);
    });
  })
  .catch((e) => {
    console.error(new Date().toISOString(), '[시작 실패]', e);
    process.exit(1);
  });
