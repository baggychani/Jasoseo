'use strict';

const fs = require('node:fs');
const fsp = fs.promises;
const path = require('node:path');
const crypto = require('node:crypto');
const storage = require('./sync-storage');
const { newId, httpError, HELD } = require('./data-files');

const LOCK_STALE = 150 * 1000;

// 데이터 지문: 지원서·소재·수정 기록 파일 이름과 내용 (백업·휴지통·잠금 파일은 뺌)
// 자격·스펙이 생기기 전 버전의 지문에는 specs.json이 없다.
async function fingerprint(dir, lists = ['materials.json', 'specs.json']) {
  const h = crypto.createHash('sha1');
  const walk = async (rel) => {
    let ents;
    try { ents = await fsp.readdir(path.join(dir, rel), { withFileTypes: true }); }
    catch (err) { if (err.code === 'ENOENT' && !rel.includes('/')) return; throw err; }
    ents.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const e of ents) {
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) await walk(r);
      else if (/\.(json|jsonl)$/.test(e.name) && !e.name.endsWith('.tmp')) {
        h.update(r + '\0');
        h.update(await fsp.readFile(path.join(dir, r)));
      }
    }
  };
  for (const top of ['projects', 'history']) await walk(top);
  for (const f of lists) {
    h.update(f + '\0');
    h.update(await fsp.readFile(path.join(dir, f)).catch(err => {
      if (err.code === 'ENOENT') return Buffer.alloc(0);
      throw err;
    }));
  }
  return h.digest('hex').slice(0, 20);
}

const matchesOldHash = async (dir, hash) =>
  !fs.existsSync(path.join(dir, 'specs.json')) && await fingerprint(dir, ['materials.json']) === hash;

// 잠금은 쓸 때마다 시각이 바뀌므로, 모두 같으면 새 표시가 아니라 이미 본 표시다.
const sameLock = (a, b) => !!a && !!b && ['id', 'at', 'held', 'hash'].every(k => a[k] === b[k]);

function createDeviceLock(machine, expectedFolder = () => null) {
  function readMetadata(dir) {
    const current = storage.metadata(dir);
    const expected = expectedFolder(dir);
    if (expected && (!current.lockFile || (expected.id && current.marker?.id !== expected.id))) throw storage.conflict();
    return current;
  }
  function readLock(dir) {
    const { lockFile: file } = readMetadata(dir);
    if (!file) return null;
    try {
      const lk = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (!lk || typeof lk.id !== 'string' || !lk.id || typeof lk.held !== 'boolean' || !Number.isFinite(lk.at)) throw new Error();
      return lk;
    } catch {
      throw storage.conflict();
    }
  }

  function writeLock(o, dir, initial = false) {
    const start = readMetadata(dir);
    const file = start.lockFile || path.join(dir, storage.LOCK);
    const json = JSON.stringify({ id: machine.id, name: machine.name, at: Date.now(), ...o });
    if (initial || !start.lockFile) return storage.createMetadata(file, json);
    const previous = fs.readFileSync(file);
    const tmp = file + '.' + newId() + '.tmp';
    try {
      fs.writeFileSync(tmp, json, { flag: 'wx' });
      // 드라이브가 사용 표시를 올리는 중이면 잠깐 바꿀 수 없다. 이 함수는 도중에 다른 요청이 끼어들면 안 돼 멈춰서 기다린다.
      for (let i = 0; ; i++) {
        const now = readMetadata(dir);
        if (now.lockFile !== file || now.marker?.id !== start.marker?.id ||
            !fs.readFileSync(file).equals(previous)) throw storage.conflict();
        try { fs.renameSync(tmp, file); break; }
        catch (e) {
          if (i >= 5 || !HELD.includes(e.code)) throw e;
          Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 40 * (i + 1));
        }
      }
    } finally { fs.rmSync(tmp, { force: true }); }
  }

  function requireOwner(dir) {
    const lock = readLock(dir);
    if (!lock?.held || lock.id !== machine.id) throw httpError(423, '다른 기기로 편집 권한이 넘어가 작업을 중단했습니다.');
  }

  // 최초 연결, 일반 사용, 연결 해제 모두 같은 검사로 잠금을 잡는다.
  // force는 사용자가 가림막에서 직접 인수한 경우에만 허용한다.
  // known은 이 컴퓨터가 마지막으로 넘겨받은 다른 기기의 표시와, 그 뒤 직접 내려놓을 때의 지문이다.
  async function claim(dir, force = false, known = null) {
    const start = readMetadata(dir);
    const before = readLock(dir);
    if (start.marker && !before) throw storage.conflict();
    const other = before && before.id !== machine.id ? before : null;
    if (!force && other?.held && Date.now() - other.at < LOCK_STALE) return { state: 'busy', other };
    const cur = await fingerprint(dir);
    let filesDigest;
    // 같은 컴퓨터를 다시 켜도 Drive가 첨부와 글을 일부만 내려받았을 수 있다.
    const interrupted = !other && before?.held && known?.pendingRelease;
    if (!force && before && (!before.held || interrupted)) {
      // 이미 넘겨받은 옛 표시를 드라이브가 되돌려 놓을 수 있다. 데이터가 이 컴퓨터가 마지막에 남긴 그대로일 때만 받아들인다.
      const replayed = known?.hash && (sameLock(other, known.lock) || (!other && before.at < known.releasedAt));
      const expected = interrupted || (replayed ? known : before);
      if (expected.hash && cur !== expected.hash && !await matchesOldHash(dir, expected.hash)) return { state: 'waiting', other };
      // 첨부 기능이 없던 버전의 폴더에는 files가 없다. 첨부 지문이 남아 있으면 아직 덜 받은 것이다.
      const actual = fs.existsSync(path.join(dir, 'files')) ? await storage.attachmentHashes(dir) : {};
      filesDigest = actual.allFilesDigest || actual.filesDigest;
      if ((expected.filesHash && expected.filesHash !== actual.filesHash) ||
          (expected.filesDigest && expected.filesDigest !== actual.filesDigest) ||
          (expected.allFilesDigest && expected.allFilesDigest !== actual.allFilesDigest)) return { state: 'waiting', other };
    }
    const end = readMetadata(dir);
    if (start.lockFile !== end.lockFile || start.markerFile !== end.markerFile ||
        start.marker?.id !== end.marker?.id) throw storage.conflict();
    const latest = readLock(dir);
    if (JSON.stringify(before) !== JSON.stringify(latest)) return { state: 'busy', other: latest };
    writeLock({ held: true }, dir, !before);
    requireOwner(dir);
    // 새 이름의 사용 표시만 있으면 옛 버전은 빈 폴더로 본다. 쓰기 시작하기 전에 막는다.
    const retired = path.basename(storage.lockFile(dir)) === storage.LOCK && !storage.isRetired(dir);
    if (retired) storage.retire(dir);
    return { cur, other, before, filesDigest, folderId: start.marker?.id, retired };
  }

  return { readLock, writeLock, requireOwner, claim };
}

module.exports = { LOCK_STALE, createDeviceLock, fingerprint, sameLock };
