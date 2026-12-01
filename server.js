// 자소서 작업실 — 자기소개서 작성 도구 (로컬 서버, 의존성 없음)
// 실행: node server.js  →  http://localhost:4321
'use strict';

const http = require('http');
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const crypto = require('crypto');

const PORT = Number(process.env.PORT) || 4321;
const ROOT = __dirname;
const PUBLIC = path.join(ROOT, 'public');
// 데이터 폴더: 환경변수 JASOSEOL_DATA > config.json의 dataDir > ./data
// config.json은 컴퓨터마다 따로 둠(.gitignore). 예: { "dataDir": "G:\\내 드라이브\\자소서데이터" }
function loadConfig() {
  try {
    return JSON.parse(fs.readFileSync(path.join(ROOT, 'config.json'), 'utf8').replace(/^\uFEFF/, ''));
  } catch (e) {
    if (e.code !== 'ENOENT') console.error(new Date().toISOString(), '[config.json 읽기 실패]', e.message);
    return {};
  }
}
const CONFIG = loadConfig();
const CUSTOM_DATA = process.env.JASOSEOL_DATA || CONFIG.dataDir || '';
const DATA = CUSTOM_DATA ? path.resolve(CUSTOM_DATA) : path.join(ROOT, 'data');
const DIR = {
  projects: path.join(DATA, 'projects'),
  history: path.join(DATA, 'history'),
  backups: path.join(DATA, 'backups'),
  trash: path.join(DATA, 'trash'),
};
const MATERIALS_FILE = path.join(DATA, 'materials.json');

// 같은 문항의 자동 스냅샷 최소 간격
const AUTO_SNAPSHOT_GAP_MS = 3 * 60 * 1000;

// ---------- 파일 유틸 ----------
async function ensureDirs() {
  // 따로 지정한 폴더(구글 드라이브 등)는 반드시 이미 있어야 함.
  // 로그인 직후 드라이브가 아직 안 붙었을 때 빈 폴더를 새로 만들어 "자료가 다 사라진 것처럼" 보이지 않게,
  // 여기서 실패하고 감시자(keep-alive.ps1)가 잠시 뒤 다시 시도하게 함.
  if (CUSTOM_DATA) {
    const st = await fsp.stat(DATA).catch(() => null);
    if (!st || !st.isDirectory()) throw new Error(`데이터 폴더가 아직 없습니다(드라이브 연결 대기 중?): ${DATA}`);
  }
  for (const d of Object.values(DIR)) await fsp.mkdir(d, { recursive: true });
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
  try {
    await fsp.rename(tmp, file);
  } catch (e) {
    // Windows에서 백신 등이 파일을 잡고 있으면 rename이 실패할 수 있음 → 직접 쓰기
    await fsp.writeFile(file, json, 'utf8');
    await fsp.unlink(tmp).catch(() => {});
  }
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
const lastSnapCache = new Map();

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

async function listProjects() {
  const files = (await fsp.readdir(DIR.projects)).filter((f) => f.endsWith('.json'));
  const out = [];
  for (const f of files) {
    const p = await readJSON(path.join(DIR.projects, f), null);
    if (p) out.push(p);
  }
  out.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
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
  const prev = await readJSON(file, null);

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

// ---------- 소재 ----------
async function readMaterials() {
  return readJSON(MATERIALS_FILE, []);
}

// 소재 목록 버전 = 파일 내용의 해시 (컴퓨터 시계와 무관)
async function materialsVersion() {
  try {
    return crypto.createHash('sha1').update(await fsp.readFile(MATERIALS_FILE)).digest('hex').slice(0, 16);
  } catch (e) {
    if (e.code === 'ENOENT') return '';
    throw e;
  }
}

// body: 배열(옛 방식, 검사 없음) 또는 { base, list }. force면 충돌이어도 덮어씀.
async function saveMaterials(body, opts = {}) {
  const list = Array.isArray(body) ? body : body?.list;
  if (!Array.isArray(list)) throw httpError(400, '소재 목록 형식 오류');
  const prev = await readMaterials();
  if (!Array.isArray(body) && typeof body.base === 'string') {
    const cur = await materialsVersion();
    if (body.base !== cur) {
      // 어느 쪽을 고르든 잃지 않게, 진 쪽 목록을 trash에 통째로 보관
      const keep = opts.force ? { name: 'overwritten', data: prev } : { name: 'conflict', data: list };
      await writeJSONAtomic(path.join(DIR.trash, `materials-${keep.name}-${stamp()}.json`), keep.data);
      if (!opts.force) {
        const e = httpError(409, '다른 곳에서 먼저 수정된 소재 목록입니다');
        e.data = { conflict: true, server: prev, version: cur };
        throw e;
      }
    }
  }
  const removed = prev.filter((m) => !list.some((x) => x.id === m.id));
  if (removed.length) {
    const line = removed.map((m) => JSON.stringify({ t: Date.now(), material: m })).join('\n') + '\n';
    await fsp.appendFile(path.join(DIR.trash, 'materials-deleted.jsonl'), line, 'utf8');
  }
  await writeJSONAtomic(MATERIALS_FILE, list);
  await writeJSONAtomic(path.join(DIR.backups, today(), 'materials.json'), list);
  return { ok: true, version: await materialsVersion() };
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
  '.json': 'application/json; charset=utf-8',
};

async function serveStatic(req, res, pathname) {
  let rel = decodeURIComponent(pathname);
  if (rel === '/' || rel === '') rel = '/index.html';
  const file = path.normalize(path.join(PUBLIC, rel));
  if (!file.startsWith(PUBLIC)) return send(res, 403, 'Forbidden', 'text/plain');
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

  if (parts[0] === 'materials' && parts.length === 1) {
    if (m === 'GET') return send(res, 200, await readMaterials());
    if (m === 'PUT' || m === 'POST') {
      const body = await readBody(req);
      return send(res, 200, await serial(() => saveMaterials(body, { force })));
    }
  }
  if (parts[0] === 'materials' && parts[1] === 'state' && m === 'GET') {
    return send(res, 200, { list: await readMaterials(), version: await materialsVersion() });
  }

  // 전체 데이터 내보내기(수동 백업용)
  if (parts[0] === 'export' && m === 'GET') {
    const all = { exportedAt: new Date().toISOString(), projects: await listProjects(), materials: await readMaterials() };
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
    return send(res, 200, { dataDir: DATA });
  }

  throw httpError(404, '없는 API');
}

const server = http.createServer(async (req, res) => {
  const { pathname, searchParams } = new URL(req.url, 'http://localhost');
  try {
    if (pathname.startsWith('/api/')) await api(req, res, pathname, searchParams);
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
  .then(() => {
    server.listen(PORT, '127.0.0.1', () => {
      console.log(`${new Date().toISOString()} 자소서 작업실 실행 중 → http://localhost:${PORT}`);
      console.log(`데이터 폴더: ${DATA}`);
    });
  })
  .catch((e) => {
    console.error(new Date().toISOString(), '[시작 실패]', e);
    process.exit(1);
  });
