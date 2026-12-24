'use strict';

const fsp = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');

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
    await replaceFile(tmp, file);
    return json;
  } catch (e) {
    // 원본에 직접 덮어쓰다 중단되면 최신 정상본까지 잃는다. 브라우저 임시본으로 재시도.
    await fsp.unlink(tmp).catch(() => {});
    throw e;
  }
}

// Windows에서 백신·구글 드라이브가 파일을 잠깐 잡고 있으면 rename이 실패함 → 조금 기다렸다 다시
const HELD = ['EPERM', 'EBUSY', 'EACCES'];
async function replaceFile(from, to) {
  for (let i = 0; ; i++) {
    try { return await fsp.rename(from, to); }
    catch (e) {
      if (i >= 6 || !HELD.includes(e.code)) throw e;
      await new Promise((r) => setTimeout(r, 60 * (i + 1)));
    }
  }
}

// 원본 커밋 뒤의 일일 사본은 독립적으로 재시도한다. 재시도 때는 최신 원본을 다시 읽는다.
function createDailyBackup(dirs, log) {
  const pending = new Map();
  async function save(source, name, value) {
    try {
      await writeJSONAtomic(path.join(dirs.backups, today(), name), value);
      pending.delete(name);
    } catch (error) {
      if (!pending.has(name)) log('일일 백업 재시도 예정', name, error.code);
      pending.set(name, source);
    }
  }
  async function retry() {
    for (const [name, file] of [...pending]) {
      const value = await readJSON(file, null);
      if (value === null) pending.delete(name);
      else await save(file, name, value);
    }
  }
  return { save, retry, get waiting() { return pending.size > 0; } };
}

function today() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

// 로그용 시각: 이 컴퓨터 시간대로, 끝에 시차를 붙인다(예: 2026-12-18T04:23:10.123+09:00).
// keep-alive.ps1도 같은 형식으로 적어서 server.log의 시각이 거꾸로 보이지 않는다.
function logTime(d = new Date()) {
  const p = (n, w = 2) => String(n).padStart(w, '0');
  const off = -d.getTimezoneOffset(), a = Math.abs(off);
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}` +
    `.${p(d.getMilliseconds(), 3)}${off < 0 ? '-' : '+'}${p(Math.floor(a / 60))}:${p(a % 60)}`;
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

// 첨부는 사용자가 정한 확장자를 그대로 보존한다. 앱의 업로드 임시본은 점으로 시작한다.
function ignoreDataFile(key) {
  const name = path.posix.basename(key);
  if (/^(desktop\.ini|thumbs\.db|\.DS_Store)$/i.test(name)) return true;
  if (/^(?:trash\/)?files\//.test(key)) return /^\.upload-.*\.tmp$/i.test(name);
  return /\.tmp$/i.test(name);
}

module.exports = { createDailyBackup, readJSON, writeJSONAtomic, replaceFile, HELD, today, logTime, stamp, ID_RE, safeId, newId, httpError, ignoreDataFile };
