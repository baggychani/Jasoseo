'use strict';

const fs = require('node:fs');
const fsp = fs.promises;
const os = require('node:os');
const path = require('node:path');
const storage = require('./sync-storage');
const { createDeviceLock, fingerprint } = require('./sync-lock');
const { newId, stamp, httpError } = require('./data-files');

const LOCK_BEAT = 30 * 1000, SYNC_IDLE = 10 * 60 * 1000;

// 동기화 프로그램이 만든 충돌 사본 (예: 2565daf2f8c2 (1).json, materials (1).json)
function conflictsOf(dir) {
  const out = [];
  try { for (const f of fs.readdirSync(path.join(dir, 'projects'))) if (f.endsWith('.json') && !/^[A-Za-z0-9_-]+\.json$/.test(f)) out.push(`projects/${f}`); } catch { /* 없음 */ }
  try { for (const f of fs.readdirSync(dir)) if (/^(materials|specs).+\.json$/i.test(f)) out.push(f); } catch { /* 없음 */ }
  return out;
}

const providerOf = (p = '') =>
  /My Drive|내 드라이브|Google Drive/i.test(p) ? 'Google Drive' : /OneDrive/i.test(p) ? 'OneDrive' : /Dropbox/i.test(p) ? 'Dropbox' : '동기화 폴더';

// 구글 드라이브 · OneDrive · Dropbox 폴더 찾기
function syncCandidates() {
  const out = [];
  const add = (kind, label, p) => { if (p && fs.existsSync(p) && !out.some((c) => c.path === p)) out.push({ kind, label, path: p }); };
  for (const L of 'DEFGHIJKLMNOPQRSTUVWXYZ') for (const n of ['My Drive', '내 드라이브']) add('gdrive', 'Google Drive', `${L}:\\${n}`);
  const home = process.env.USERPROFILE || os.homedir();
  for (const n of ['My Drive', '내 드라이브']) add('gdrive', 'Google Drive', path.join(home, 'Google Drive', n));
  add('onedrive', 'OneDrive', process.env.OneDrive);
  add('dropbox', 'Dropbox', path.join(home, 'Dropbox'));
  return out.map(c => {
    const target = storage.targetPath(c.path);
    return { ...c, target, has: [storage.MARKER, storage.LOCK].some(name => fs.existsSync(path.join(target, name))) };
  });
}

// 저장과 연결 전환은 하나의 대기열에서 실행한다. 잠금 변경은 이 모듈만 수행한다.
// 현재 경로는 전환 후에도 최신 값을 가져오도록 currentDir()로 읽는다.
// 연결할 때마다 첨부까지 통째로 복사하므로 정리 규칙이 없으면 계속 쌓인다.
// 같은 종류(before-sync 등)의 자동 백업은 최근 KEEP_BACKUPS개와 BACKUP_DAYS일 안의 것을 모두 남기고 그보다 오래된 것만 지운다.
// 이름 형식이 다른 폴더(직접 만든 백업 등)는 건드리지 않는다.
const KEEP_BACKUPS = 5, BACKUP_DAYS = 30;
async function pruneBackups(dir, label, log = () => {}, now = Date.now()) {
  const re = new RegExp(`^${label}-(\\d{4})-(\\d{2})-(\\d{2})T(\\d{2})-(\\d{2})-(\\d{2})-(\\d{3})Z-[A-Za-z0-9_-]+$`);
  let names;
  try { names = await fsp.readdir(dir); } catch { return 0; }
  const found = [];
  for (const name of names) {
    const m = name.match(re);
    if (m) found.push({ name, t: Date.UTC(m[1], m[2] - 1, m[3], m[4], m[5], m[6], m[7]) });
  }
  found.sort((a, b) => b.t - a.t);
  let removed = 0;
  for (const { name, t } of found.slice(KEEP_BACKUPS)) {
    if (now - t < BACKUP_DAYS * 86400000) continue;
    try { await fsp.rm(path.join(dir, name), { recursive: true, force: true }); removed++; }
    catch (e) { log('sync: 오래된 백업 정리 실패', name, e.message); }
  }
  if (removed) log(`sync: 오래된 ${label} 백업 ${removed}개 정리`);
  return removed;
}

function createDeviceSync({ machineId, connected, currentDir, localDir, backupsDir, commitDir, log }) {
  const machine = { id: machineId, name: process.env.JASOSEOL_NAME || os.hostname() };
  const { readLock, writeLock, requireOwner, claim } = createDeviceLock(machine);
  const session = {
    on: connected, held: false, myHash: null, fresh: false, lastActive: 0, other: null, state: 'idle',
  };
  let writeQueue = Promise.resolve();
  function enqueue(fn) {
    const run = writeQueue.then(fn);
    writeQueue = run.catch(() => {});
    return run;
  }
  function write(fn) {
    return enqueue(() => {
      if (session.on) requireOwner(currentDir());
      return fn();
    });
  }

  function syncInfo() {
    return {
      on: session.on, dir: session.on ? currentDir() : null, local: localDir, provider: session.on ? providerOf(currentDir()) : null,
      state: session.on ? session.state : 'local', held: session.held, me: machine.name,
      other: session.other && { name: session.other.name, at: session.other.at },
      mirrorError: session.mirrorError || null, mirrorAt: session.mirrorAt || null,
      conflicts: session.on ? conflictsOf(currentDir()) : [],
    };
  }

  // 잡기: 성공하면 null, 못 잡으면 화면에 보여 줄 상태. 동시에 여러 요청이 와도 한 번만 실행.
  let acquiring = null;
  function acquire(force = false) {
    if (!acquiring) acquiring = enqueue(() => acquireNow(force)).finally(() => { acquiring = null; });
    return acquiring;
  }
  async function acquireNow(force) {
    if (!session.on) return null;
    if (!fs.existsSync(currentDir())) { session.state = 'missing'; return syncInfo(); }
    // 드라이브가 아직 내려오지 않은 빈 경로에 잠금이나 새 데이터를 만들지 않는다.
    if (!fs.existsSync(path.join(currentDir(), 'projects')) || !fs.existsSync(path.join(currentDir(), 'files'))) {
      session.state = 'waiting';
      return syncInfo();
    }
    const result = await claim(currentDir(), force);
    session.other = result.other;
    if (result.state) { session.state = result.state; return syncInfo(); }
    session.held = true;
    session.state = 'ok';
    session.lastActive = Date.now();
    if (session.myHash && (result.cur !== session.myHash ||
        (result.filesDigest && result.filesDigest !== session.myFiles))) session.fresh = true;
    log('sync: 잡음');
    return null;
  }

  async function dropLock() {
    const hash = await fingerprint(currentDir());
    const { filesHash, filesDigest } = await storage.attachmentHashes(currentDir());
    requireOwner(currentDir());
    writeLock({ held: false, hash, filesHash, filesDigest }, currentDir());
    Object.assign(session, { held: false, state: 'idle', myHash: hash, myFiles: filesDigest });
  }

  let releasing = null;
  async function release() {
    if (!session.on || !session.held || switchingData || activeRequests || releasing) return;
    releasing = enqueue(async () => {
      if (!session.held || checkTakenOver()) return;
      await mirrorLocal();
      await dropLock();
      log('sync: 내려놓음');
    }).finally(() => { releasing = null; });
    return releasing;
  }

  let mirroredAt = 0, copyingLocal = false;
  async function mirrorLocal({ required = false } = {}) {
    if (!session.on || currentDir() === localDir) return;
    try {
      copyingLocal = true;
      requireOwner(currentDir());
      await storage.mirror(await storage.inspect(currentDir()), localDir, () => requireOwner(currentDir()));
      session.mirrorError = null;
      session.mirrorAt = Date.now();
    } catch (e) {
      session.mirrorError = e.message;
      log('sync: 이 컴퓨터 사본 실패 —', e.message);
      if (required) throw httpError(409, '최신 사본을 확인할 수 없어 연결을 유지했습니다. ' + e.message);
    } finally {
      copyingLocal = false;
      mirroredAt = Date.now();
    }
  }

  // 요청이 들어오면 잠금 해제를 취소하거나 이미 진행 중인 해제가 끝나길 기다린다.
  let releaseTimer = null;
  async function syncGate(active) {
    if (!session.on) return null;
    clearTimeout(releaseTimer);
    if (releasing) await releasing;
    if (session.held) checkTakenOver(); // 30초를 기다리지 않고, 요청마다 다른 컴퓨터가 가져갔는지 확인
    if (!session.held) { const st = await acquire(false); if (st) return st; }
    if (active) session.lastActive = Date.now();
    if (session.fresh) { session.fresh = false; return { ...syncInfo(), state: 'reload' }; }
    return null;
  }

  // 30초마다: 쓰는 중이면 표시 새로 쓰기, 10분 쉬었으면 내려놓기, 다른 컴퓨터가 가져갔으면 손 떼기
  // 다른 컴퓨터에서 "여기서 쓰기"를 눌렀으면 손 뗌
  function checkTakenOver() {
    const lk = readLock(currentDir());
    if (!lk?.held || lk.id !== machine.id) {
      session.held = false; session.state = 'busy'; session.other = lk;
      log('sync: 이전 사용 표시가 변경됨');
      return true;
    }
    return false;
  }

  const heartbeat = setInterval(async () => {
    if (!session.on || !session.held) return;
    try {
      if (checkTakenOver()) return;
      if (switchingData || releasing || copyingLocal) { writeLock({ held: true }, currentDir()); return; }
      if (Date.now() - session.lastActive > SYNC_IDLE) { await release(); return; }
      // 저장과 겹치지 않게 저장 대기열에 세움
      if (Date.now() - mirroredAt > SYNC_IDLE) await write(() => mirrorLocal());
      if (!session.held || checkTakenOver()) return; // 복사 중 권한이 넘어가면 되찾지 않음
      writeLock({ held: true }, currentDir());
    } catch (e) { log('sync: 표시 쓰기 실패', e.message); }
  }, LOCK_BEAT).unref();

  async function previewSync(selected) {
    if (session.on) throw httpError(409, '이미 연결된 폴더가 있습니다. 연동 상태를 다시 확인해 주세요.');
    const target = await storage.resolveTarget(selected, [currentDir(), localDir, backupsDir]);
    readLock(target); // 읽을 수 없는 잠금을 빈 폴더처럼 취급하지 않는다.
    const there = await storage.inspect(target, { destination: true, allowMissing: true });
    const here = await storage.inspect(currentDir());
    const preview = storage.hash(JSON.stringify([target, there.revision, here.revision]));
    return { here, there, target, preview };
  }

  function setConnection(target) {
    commitDir(target);
    Object.assign(session, { on: !!target, held: !!target, lastActive: Date.now(), myHash: null,
      fresh: false, other: null, state: target ? 'ok' : 'idle', mirrorError: null, mirrorAt: null });
  }

  function requireClaim(result) {
    if (result.state === 'busy') throw httpError(423, '다른 컴퓨터에서 사용하고 있습니다. 사용이 끝난 뒤 다시 시도해 주세요.');
    if (result.state === 'waiting') throw httpError(423, '다른 컴퓨터의 변경 사항을 아직 받고 있습니다. 동기화 후 다시 시도해 주세요.');
  }

  async function syncConnect(body) {
    if (!['here', 'there'].includes(body.use)) throw httpError(400, '복사 방향을 선택해 주세요.');
    const { here, there, target, preview } = await previewSync(body.path);
    const fromDrive = body.use === 'there';
    if (preview !== body.preview) throw httpError(409, '미리보기 후 데이터가 변경됐습니다. 폴더를 다시 확인해 주세요.');
    if (fromDrive && !there.summary.hasData) throw httpError(409, '선택한 폴더에 가져올 자소설 데이터가 없습니다.');
    if (!fromDrive && there.summary.hasData && body.overwrite !== true) throw httpError(409, '폴더에 기존 자료가 있어 덮어쓰기 확인이 필요합니다.');
    if (there.revision === 'missing') await fsp.mkdir(target);
    const lock = await claim(target);
    requireClaim(lock);
    const check = () => requireOwner(target);
    const pulse = setInterval(() => {
      try { check(); writeLock({ held: true }, target); }
      catch (err) { log('sync: 연결 중 사용 표시 갱신 실패', err.message); }
    }, LOCK_BEAT).unref();
    try {
      const current = await storage.inspect(target);
      if (there.revision === 'missing' ? current.entries.length || current.marker : current.revision !== there.revision) {
        throw httpError(409, '연결 도중 동기화 폴더가 바뀌었습니다. 다시 확인해 주세요.');
      }
      const backup = async (snapshot, label) => {
        await storage.copySnapshot(snapshot, path.join(backupsDir, label + '-' + stamp() + '-' + newId()));
        await pruneBackups(backupsDir, label, log);
      };
      await backup(here, 'before-sync');
      check();
      const commit = () => setConnection(target);
      if (fromDrive) {
        // 구 버전의 빈 보조 폴더는 잠금을 확인한 뒤에만 보완한다.
        if (!current.marker) {
          for (const name of ['history', 'files', 'backups', 'trash']) await fsp.mkdir(path.join(target, name), { recursive: true });
          await storage.mark(target);
        }
        const source = await storage.inspect(target, { destination: true });
        await storage.mirror(source, localDir, check, { switching: true, commit });
      } else {
        if (there.summary.hasData) await backup(current, 'sync-folder-before');
        await storage.publish(here, current, check, commit);
      }
      mirroredAt = Date.now();
      if (fromDrive) session.mirrorAt = mirroredAt;
    } catch (err) {
      // 실패 시 다른 컴퓨터가 가져간 표시를 덮지 않는다.
      try {
        check();
        if (lock.before) writeLock(lock.before, target);
        else fs.unlinkSync(path.join(target, storage.LOCK));
      } catch (e) { log('sync: 이전 잠금 복구 생략', e.message); }
      throw err;
    } finally { clearInterval(pulse); }
    log('sync: 연결', target);
    return syncInfo();
  }

  async function syncDisconnect(useLocal) {
    if (!session.on) return syncInfo();
    let missing = false;
    try { await fsp.stat(currentDir()); }
    catch (e) { if (e.code === 'ENOENT') missing = true; else throw e; }
    if (!missing && useLocal) throw httpError(409, '동기화 폴더가 다시 연결됐습니다. 연동 상태를 다시 확인해 주세요.');
    if (missing) {
      if (!useLocal) throw httpError(409, '동기화 폴더를 찾지 못했습니다. 마지막 로컬 사본을 사용할지 확인해 주세요.');
      const local = await storage.inspect(localDir);
      if (!local.entries.some(e => e.key === 'projects')) throw httpError(409, '사용할 수 있는 로컬 사본이 없습니다.');
    } else {
      // 획득은 이미 저장 큐 안에서 실행된다. 다른 기기가 잡은 잠금은 덮지 않는다.
      if (session.held) checkTakenOver();
      if (!session.held) {
        const state = await acquireNow(false);
        if (state) {
          requireClaim(state);
          throw httpError(409, '동기화 폴더를 확인할 수 없습니다.');
        }
      }
      await mirrorLocal({ required: true });
      await dropLock();
    }
    setConnection(null);
    log('sync: 연결 끊음');
    return syncInfo();
  }

  // 업로드 도중이나 다른 창의 저장 도중에 전역 데이터 폴더가 바뀌지 않도록 한다.
  let switchingData = false, activeRequests = 0;
  async function switchData(fn) {
    if (switchingData || activeRequests || releasing) throw httpError(409, '진행 중인 작업이 있습니다. 완료 후 다시 시도해 주세요.');
    switchingData = true;
    clearTimeout(releaseTimer);
    try { return await enqueue(fn); }
    finally { switchingData = false; }
  }

  async function withData(active, fn) {
    if (switchingData) throw httpError(409, '기기 연결 변경 중입니다. 잠시 후 다시 시도해 주세요.');
    activeRequests++;
    try {
      const gate = await syncGate(active);
      if (gate) {
        const err = httpError(423, '다른 컴퓨터에서 쓰는 중이거나 동기화 폴더를 쓸 수 없어요');
        err.data = { sync: gate };
        throw err;
      }
      return await fn();
    } finally { activeRequests--; }
  }

  async function preview(selected) {
    const { here, there, target, preview } = await previewSync(selected);
    return { target, here: here.summary, there: there.summary, preview };
  }

  async function takeover() {
    if (switchingData) throw httpError(409, '연결 변경이 끝난 후 다시 시도해 주세요.');
    await acquire(true);
    return syncInfo();
  }

  function releaseSoon() {
    // 창이 닫히며 보낸 마지막 저장을 먼저 처리한다. 새로고침은 syncGate에서 취소한다.
    clearTimeout(releaseTimer);
    releaseTimer = setTimeout(() => release().catch(e => log('sync: 잠금 해제 실패', e.message)), 1500);
  }

  function active() {
    if (session.held) session.lastActive = Date.now();
    return { ok: true, held: session.held };
  }

  return {
    get connected() { return session.on; },
    get writable() { return !session.on || session.held; },
    info: syncInfo, candidates: () => session.on ? [] : syncCandidates(),
    write, withData, preview, active, releaseSoon, takeover,
    connect: body => switchData(() => syncConnect(body)),
    disconnect: useLocal => switchData(() => syncDisconnect(useLocal)),
    dispose() { clearInterval(heartbeat); clearTimeout(releaseTimer); },
    async drain() { await writeQueue; await release(); },
  };
}

module.exports = { createDeviceSync, pruneBackups };
