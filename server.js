// 자소서 작업실 — 자기소개서 작성 도구 (로컬 서버, 의존성 없음)
// 실행: node server.js  →  http://localhost:4321
'use strict';

const http = require('http');
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const crypto = require('crypto');
const os = require('os');
const { spawn } = require('child_process');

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
let DATA, DIR, MATERIALS_FILE;
const lastSnapCache = new Map();
function setDataDir(d) {
  DATA = path.resolve(d);
  DIR = {
    projects: path.join(DATA, 'projects'),
    history: path.join(DATA, 'history'),
    backups: path.join(DATA, 'backups'),
    trash: path.join(DATA, 'trash'),
  };
  MATERIALS_FILE = path.join(DATA, 'materials.json');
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
  h.update('materials.json\0');
  h.update(await fsp.readFile(path.join(dir, 'materials.json')).catch(() => Buffer.alloc(0)));
  return h.digest('hex').slice(0, 20);
}

// 동기화 프로그램이 만든 충돌 사본 (예: 2565daf2f8c2 (1).json, materials (1).json)
function conflictsOf(dir) {
  const out = [];
  try { for (const f of fs.readdirSync(path.join(dir, 'projects'))) if (f.endsWith('.json') && !/^[A-Za-z0-9_-]+\.json$/.test(f)) out.push(`projects/${f}`); } catch { /* 없음 */ }
  try { for (const f of fs.readdirSync(dir)) if (/^materials.+\.json$/i.test(f)) out.push(f); } catch { /* 없음 */ }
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
let mirroredAt = 0;
async function mirrorLocal() {
  if (!SYNC.on || DATA === LOCAL_DATA || !fs.existsSync(DATA)) return;
  const tmp = `${LOCAL_DATA}.mirror-tmp`, old = `${LOCAL_DATA}.mirror-old`;
  try {
    const sum = await summarize(DATA);
    if (!sum.ok) throw new Error('읽을 수 없는 지원서 파일이 있어 건너뜀');
    const prev = fs.existsSync(LOCAL_DATA) ? await summarize(LOCAL_DATA) : null;
    if (sum.projects === 0 && prev?.projects > 0) throw new Error('동기화 폴더에 지원서가 하나도 없어 건너뜀');
    await fsp.rm(tmp, { recursive: true, force: true });
    await fsp.cp(DATA, tmp, { recursive: true, filter: (src) => !src.endsWith('.lock') && !src.endsWith('.tmp') });
    await fsp.rm(old, { recursive: true, force: true });
    if (fs.existsSync(LOCAL_DATA)) await fsp.rename(LOCAL_DATA, old);
    await fsp.rename(tmp, LOCAL_DATA);
    await fsp.rm(old, { recursive: true, force: true });
    mirroredAt = Date.now();
  } catch (e) {
    log('sync: 이 컴퓨터 사본 실패 —', e.message);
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
    if (Date.now() - mirroredAt > SYNC_IDLE) await mirrorLocal();
    writeLock({ held: true });
  } catch (e) { log('sync: 표시 쓰기 실패', e.message); }
}, LOCK_BEAT).unref();

// 폴더 요약: 지원서 n개 · 문항 · 글자 · 소재 · 마지막 수정
async function summarize(dir) {
  const out = { projects: 0, questions: 0, chars: 0, materials: 0, last: 0, ok: true };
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
    if (path.resolve(target) !== DATA) await copyDir(DATA, target);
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
    return send(res, 200, { dataDir: DATA, local: LOCAL_DATA, sync: syncInfo() });
  }

  throw httpError(404, '없는 API');
}

// 잠금과 상관없이 늘 열리는 API
const FREE_API = new Set(['ping', 'info', 'sync']);

const server = http.createServer(async (req, res) => {
  const { pathname, searchParams } = new URL(req.url, 'http://localhost');
  try {
    if (pathname.startsWith('/api/')) {
      const parts = pathname.split('/').filter(Boolean).slice(1);
      if (parts[0] === 'sync') return await syncApi(req, res, parts, req.method);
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
      log(`데이터 폴더: ${DATA}${SYNC.on ? ` (기기 연동: ${providerOf(DATA)}, 이 컴퓨터 ${ME.name})` : ''}${ok ? '' : ' — 아직 찾을 수 없음'}`);
    });
  })
  .catch((e) => {
    console.error(new Date().toISOString(), '[시작 실패]', e);
    process.exit(1);
  });
