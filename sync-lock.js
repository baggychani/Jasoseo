'use strict';

const fs = require('node:fs');
const fsp = fs.promises;
const path = require('node:path');
const crypto = require('node:crypto');
const storage = require('./sync-storage');
const { newId, httpError } = require('./data-files');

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

function createDeviceLock(machine) {
  function readLock(dir) {
    const file = path.join(dir, storage.LOCK);
    try {
      if (!fs.lstatSync(file).isFile()) throw new Error();
      const lk = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (!lk || typeof lk.id !== 'string' || !lk.id || typeof lk.held !== 'boolean' || !Number.isFinite(lk.at)) throw new Error();
      return lk;
    } catch (e) {
      if (e.code === 'ENOENT') return null;
      throw httpError(409, '기기 사용 표시를 읽을 수 없습니다. 동기화가 끝난 뒤 다시 시도해 주세요.');
    }
  }

  function writeLock(o, dir, initial = false) {
    const file = path.join(dir, storage.LOCK);
    const json = JSON.stringify({ id: machine.id, name: machine.name, at: Date.now(), ...o });
    if (initial) return fs.writeFileSync(file, json, { flag: 'wx' });
    const tmp = file + '.' + newId() + '.tmp';
    try {
      fs.writeFileSync(tmp, json, { flag: 'wx' });
      fs.renameSync(tmp, file);
    } finally { fs.rmSync(tmp, { force: true }); }
  }

  function requireOwner(dir) {
    const lock = readLock(dir);
    if (!lock?.held || lock.id !== machine.id) throw httpError(423, '다른 기기로 편집 권한이 넘어가 작업을 중단했습니다.');
  }

  // 최초 연결, 일반 사용, 연결 해제 모두 같은 검사로 잠금을 잡는다.
  // force는 사용자가 가림막에서 직접 인수한 경우에만 허용한다.
  async function claim(dir, force = false) {
    const before = readLock(dir);
    const other = before && before.id !== machine.id ? before : null;
    if (!force && other?.held && Date.now() - other.at < LOCK_STALE) return { state: 'busy', other };
    const cur = await fingerprint(dir);
    let filesDigest;
    if (!force && other && !other.held) {
      if (other.hash && cur !== other.hash && !await matchesOldHash(dir, other.hash)) return { state: 'waiting', other };
      // 첨부 기능이 없던 버전의 폴더에는 files가 없다. 첨부 지문이 남아 있으면 아직 덜 받은 것이다.
      const actual = fs.existsSync(path.join(dir, 'files')) ? await storage.attachmentHashes(dir) : {};
      filesDigest = actual.filesDigest;
      if ((other.filesHash && other.filesHash !== actual.filesHash) ||
          (other.filesDigest && other.filesDigest !== filesDigest)) return { state: 'waiting', other };
    }
    const latest = readLock(dir);
    if (JSON.stringify(before) !== JSON.stringify(latest)) return { state: 'busy', other: latest };
    writeLock({ held: true }, dir, !before);
    requireOwner(dir);
    return { cur, other, before, filesDigest };
  }

  return { readLock, writeLock, requireOwner, claim };
}

module.exports = { createDeviceLock, fingerprint };
