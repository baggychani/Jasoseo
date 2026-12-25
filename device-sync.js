'use strict';

const fs = require('node:fs');
const fsp = fs.promises;
const os = require('node:os');
const path = require('node:path');
const storage = require('./sync-storage');
const { migrateNames, recoverRename } = require('./sync-rename');
const { describe, repair } = require('./sync-repair');
const { LOCK_STALE, createDeviceLock, fingerprint, sameLock } = require('./sync-lock');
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
    return { ...c, target, has: [...storage.MARKERS, ...storage.LOCKS].some(name => fs.existsSync(path.join(target, name))) };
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
  const machine = { id: machineId, name: process.env.JASOSEORAB_NAME || os.hostname() };
  const session = {
    on: connected, held: false, myHash: null, fresh: false, lastActive: 0, other: null, state: 'idle', reason: null,
  };
  // 넘겨받은 표시는 앱을 다시 켜도 알아볼 수 있게 이 컴퓨터에만 적어 둔다. 드라이브에는 올리지 않는다.
  const knownFile = path.join(path.dirname(localDir), 'sync-seen.json');
  let known = null;
  try { known = JSON.parse(fs.readFileSync(knownFile, 'utf8')); } catch { /* 처음이거나 읽을 수 없으면 평소처럼 확인 */ }
  const expectedFolder = dir => session.on && known?.dir === dir ? { id: known.folderId } : null;
  const { readLock, writeLock, requireOwner, claim } = createDeviceLock(machine, expectedFolder);
  function remember(next, required = false) {
    known = next;
    try {
      fs.writeFileSync(knownFile + '.tmp', JSON.stringify(known), { flush: required });
      fs.renameSync(knownFile + '.tmp', knownFile);
    } catch (e) {
      if (required) throw e;
      log('sync: 넘겨받은 표시 기록 실패', e.message);
    }
  }
  // 쓰는 동안에는 지문을 비운다. 비정상 종료 뒤에는 옛 지문으로 판단하지 않는다.
  function rememberClaim(other, folderId) {
    const dir = currentDir();
    const lock = other || (!known?.dir || known.dir === dir ? known?.lock : null);
    remember({ dir, folderId: folderId || null, lock, hash: null, retiredAt: known?.dir === dir ? known.retiredAt : undefined,
      previousDir: known?.dir === dir ? known.previousDir : undefined });
  }
  // 폴더의 새 자리를 먼저 적고 설정을 바꾼다. 그 사이에 꺼져도 다음에 켤 때 findRenamed가 같은 폴더를 찾는다.
  function moveTo(dir, folderId) {
    const before = known;
    remember({ ...known, dir, folderId, previousDir: currentDir() }, true);
    try { commitDir(dir); } catch (e) { remember(before); throw e; }
  }
  // 다른 컴퓨터가 폴더 이름을 바꿨으면 새 자리
  function findRenamed() {
    const root = currentDir(), to = storage.siblingOf(root);
    const id = to && [root, to].includes(known?.dir) ? known.folderId : null;
    const found = to && storage.renamedTo(root, id);
    return found && { ...found, sure: !!id };
  }
  // 이름을 바꾼 뒤 드라이브가 예전 사용 표시를 되돌려 놓을 수 있다. 이 컴퓨터가 바꾸기 전에 쓴 표시이거나 이미 넘겨받은
  // 표시일 때만 다시 막는 표시로 바꾼다. 다른 기기가 새로 쓴 표시는 건드리지 않고 사용자가 확인하게 한다.
  function healReturned(dir) {
    const file = path.join(dir, storage.OLD_LOCK);
    if (known?.dir !== dir || !known.retiredAt || !fs.existsSync(path.join(dir, storage.LOCK)) ||
        !fs.lstatSync(file, { throwIfNoEntry: false })?.isFile() || storage.isRetired(dir)) return;
    const bytes = fs.readFileSync(file);
    let old;
    try { old = JSON.parse(bytes); } catch { return; }
    if (!(old?.id === machine.id && old.at <= known.retiredAt) && !sameLock(old, known.lock)) return;
    storage.retire(dir, bytes);
    log('sync: 되돌아온 옛 이름의 사용 표시를 정리함');
  }
  // 처음 이름을 바꾸기 직전의 전체 사본. 문제가 생겨도 이 컴퓨터에서 되돌릴 수 있다.
  async function backupBeforeRename() {
    if (path.basename(storage.lockFile(currentDir())) !== storage.OLD_LOCK) return null;
    const to = path.join(backupsDir, 'before-sync-upgrade-' + stamp() + '-' + newId());
    try { await storage.copySnapshot(await storage.inspect(localDir), to); return to; }
    catch (e) { await fsp.rm(to, { recursive: true, force: true }).catch(() => {}); throw e; }
  }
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
      folderId: session.on ? expectedFolder(currentDir())?.id || null : null,
      state: session.on ? session.state : 'local', reason: session.state === 'waiting' ? session.reason : null, held: session.held, me: machine.name,
      localCopy: session.on && (['missing', 'conflict'].includes(session.state) || (session.state === 'waiting' && session.reason === 'projects')) ? hasLocalCopy() : null,
      other: session.other && { name: session.other.name, at: session.other.at },
      mirrorError: session.mirrorError || null, mirrorAt: session.mirrorAt || null,
      conflicts: session.on ? conflictsOf(currentDir()) : [],
      renameTo: session.on && path.basename(currentDir()) === storage.OLD_FOLDER ? storage.FOLDER : null,
      previousDir: session.on && known?.dir === currentDir() ? known.previousDir || null : null,
      twin: session.on ? storage.siblingOf(currentDir()) : null,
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
    await followRenamed();
    const root = currentDir();
    if (!fs.existsSync(root)) { session.state = 'missing'; return syncInfo(); }
    const wait = reason => { Object.assign(session, { state: 'waiting', reason }); return syncInfo(); };
    // 드라이브가 아직 내려오지 않은 빈 경로에 잠금이나 새 데이터를 만들지 않는다. 직접 인수해도 마찬가지다.
    if (!fs.existsSync(path.join(root, 'projects'))) return wait('projects');
    recoverRename(root, backupsDir, machine.id, expectedFolder(root)?.id);
    healReturned(root);
    const noFiles = !fs.existsSync(path.join(root, 'files'));
    if (!force && noFiles && await expectsFiles(root)) return wait('files');
    // 덜 받은 폴더를 직접 연 경우, 그 내용으로 바뀌기 전의 이 컴퓨터 사본을 따로 남긴다.
    if (force && session.state === 'waiting' && fs.existsSync(localDir)) {
      await fsp.cp(localDir, path.join(backupsDir, 'before-open-' + stamp() + '-' + newId()), { recursive: true });
      await pruneBackups(backupsDir, 'before-open', log);
    }
    const result = await claim(root, force, known?.dir && known.dir !== root ? null : known);
    session.other = result.other;
    if (result.state) { Object.assign(session, { state: result.state, reason: 'changes' }); return syncInfo(); }
    rememberClaim(result.other, result.folderId);
    // 구 버전 폴더에 없는 보조 폴더는 잠금을 잡은 뒤에만 만든다.
    if (noFiles) for (const name of ['history', 'files', 'backups', 'trash']) await fsp.mkdir(path.join(root, name), { recursive: true });
    session.held = true;
    session.forced = force;
    session.state = 'ok';
    session.lastActive = Date.now();
    if (session.myHash && (result.cur !== session.myHash ||
        (result.filesDigest && result.filesDigest !== session.myFiles))) session.fresh = true;
    log('sync: 잡음');
    return null;
  }

  // 다른 컴퓨터가 바꾼 이름을 따라간다. 옛 자리에 쓰려는 요청이 남아 있으면 끝난 다음에 옮긴다.
  async function followRenamed() {
    const first = !running && findRenamed();
    if (!first) return;
    if (!first.sure && fs.existsSync(localDir)) {
      await fsp.cp(localDir, path.join(backupsDir, 'before-open-' + stamp() + '-' + newId()), { recursive: true });
      await pruneBackups(backupsDir, 'before-open', log);
    }
    const found = findRenamed();
    if (running || !found) return;
    if (!found.sure && known?.dir && known.dir !== currentDir()) known = null; // 다른 폴더의 기록
    moveTo(found.dir, found.folderId);
    session.fresh = true; // 열린 화면이 새 자리로 다시 연결하게 한다
    log('sync: 바뀐 폴더 이름을 따라감', found.dir);
  }

  // files가 없는 폴더가 첨부 기능 이전 버전의 것인지, 아직 덜 받은 것인지 구분한다.
  // 첨부를 쓴 흔적이 있거나 이 컴퓨터 사본보다 지원서가 적으면 덜 받은 것으로 본다.
  async function expectsFiles(root) {
    const lock = readLock(root);
    if (fs.existsSync(storage.markerFile(root)) || fs.existsSync(path.join(root, 'specs.json')) ||
        lock?.filesHash || lock?.filesDigest) return true;
    const names = async dir => { try { return await fsp.readdir(dir); } catch (e) { if (e.code === 'ENOENT') return []; throw e; } };
    if ((await names(path.join(localDir, 'files'))).length) return true;
    if (lock && lock.id !== machine.id && lock.hash) return false; // 지원서를 다 받았는지는 claim이 지문으로 확인한다.
    const there = new Set(await names(path.join(root, 'projects')));
    return (await names(path.join(localDir, 'projects'))).some(name => name.endsWith('.json') && !there.has(name));
  }

  const hasLocalCopy = () => {
    try { return fs.readdirSync(path.join(localDir, 'projects')).some(name => name.endsWith('.json')); } catch { return false; }
  };
  async function dropLock(snapshot) {
    const hash = await fingerprint(currentDir());
    const files = await storage.attachmentHashes(currentDir());
    requireOwner(currentDir());
    if (snapshot && !session.forced) {
      let backup = null;
      try {
        backup = await backupBeforeRename();
        migrateNames(currentDir(), backupsDir, () => requireOwner(currentDir()), snapshot.marker, () => {
          // 전환 중 강제 종료하면 사용 중 표시가 남는다. 이때도 재시작 전 마지막 사본과 대조한다.
          remember({ ...known, pendingRelease: { hash, ...files } }, true);
        });
      } catch (e) {
        if (backup) await fsp.rm(backup, { recursive: true, force: true }).catch(() => {});
        // 다른 기기의 변경이나 두 표시가 확인되면 어느 쪽도 갱신하지 않는다.
        if (e.syncConflict) throw e;
        log('sync: 연동 파일 이름 변경을 다음 사용으로 미룹니다', e.message);
        requireOwner(currentDir());
      }
    }
    const releasedAt = Date.now();
    writeLock({ held: false, hash, ...files, at: releasedAt }, currentDir());
    remember({ ...known, pendingRelease: undefined, hash, ...files, releasedAt,
      retiredAt: storage.isRetired(currentDir()) ? known?.retiredAt || releasedAt : undefined });
    Object.assign(session, { held: false, state: 'idle', myHash: hash, myFiles: files.allFilesDigest || files.filesDigest });
  }

  let releasing = null;
  async function release() {
    if (!session.on || !session.held || switchingData || activeRequests || releasing) return;
    releasing = enqueue(async () => {
      if (!session.held || checkTakenOver()) return;
      await dropLock(await mirrorLocal());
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
      const snapshot = await storage.inspect(currentDir());
      await storage.mirror(snapshot, localDir, () => requireOwner(currentDir()));
      session.mirrorError = null;
      session.mirrorAt = Date.now();
      return snapshot;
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
    if (session.held && findRenamed()) session.held = false;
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
    if (session.held && sameLock(lk, known?.lock)) {
      // 드라이브가 이미 넘겨받은 옛 표시를 되돌려 놓은 것. 다른 컴퓨터가 새로 쓴 표시는 시각이 달라 여기에 걸리지 않는다.
      writeLock({ held: true }, currentDir());
      log('sync: 되돌아온 옛 사용 표시를 바로잡음');
      return false;
    }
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
    Object.assign(session, { on: !!target, held: !!target, forced: false, lastActive: Date.now(), myHash: null,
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
    if (fromDrive && !there.summary.hasData) throw httpError(409, '선택한 폴더에 가져올 자소서랍 데이터가 없습니다.');
    if (!fromDrive && there.summary.hasData && body.overwrite !== true) throw httpError(409, '폴더에 기존 자료가 있어 덮어쓰기 확인이 필요합니다.');
    if (there.revision === 'missing') await fsp.mkdir(target);
    const lock = await claim(target, false, known?.dir && known.dir !== target ? null : known);
    requireClaim(lock);
    let createdMarker;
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
      const commit = () => {
        const { marker } = storage.metadata(target);
        if (!marker || (lock.folderId && marker.id !== lock.folderId)) throw storage.conflict();
        setConnection(target);
        rememberClaim(lock.other, marker.id);
      };
      if (fromDrive) {
        // 구 버전의 빈 보조 폴더는 잠금을 확인한 뒤에만 보완한다.
        if (!current.marker) {
          for (const name of ['history', 'files', 'backups', 'trash']) await fsp.mkdir(path.join(target, name), { recursive: true });
          createdMarker = await storage.mark(target);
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
        if (createdMarker) {
          const { markerFile, bytes } = storage.metadata(target);
          if (markerFile !== path.join(target, storage.MARKER) || !bytes?.equals(createdMarker)) throw storage.conflict();
          fs.unlinkSync(markerFile);
          check();
        }
        if (lock.before) writeLock(lock.before, target);
        else fs.unlinkSync(storage.lockFile(target));
        if (lock.retired) fs.unlinkSync(path.join(target, storage.OLD_LOCK));
      } catch (e) { log('sync: 이전 잠금 복구 생략', e.message); }
      throw err;
    } finally { clearInterval(pulse); }
    log('sync: 연결', target);
    return syncInfo();
  }

  async function syncDisconnect(useLocal, empty) {
    if (!session.on) return syncInfo();
    let missing = false;
    try { await fsp.stat(currentDir()); }
    catch (e) { if (e.code === 'ENOENT') missing = true; else throw e; }
    // 지원서 폴더가 없으면 쓸 수 없는 폴더다. 그쪽에는 아무것도 쓰지 않고 연결만 끊는다.
    if (!missing && !fs.existsSync(path.join(currentDir(), 'projects'))) missing = true;
    // 사용 표시가 겹치면 누가 쓰는 중인지 알 수 없다. 이때도 그쪽에는 아무것도 쓰지 않는다.
    if (!missing) {
      try { readLock(currentDir()); }
      catch (e) {
        if (!e.syncConflict) throw e;
        if (!useLocal) throw httpError(409, '기기 사용 표시가 겹쳐 있습니다. 화면의 안내에 따라 정리하거나 이 컴퓨터의 사본으로 열어 주세요.');
        missing = true;
      }
    }
    if (!missing && useLocal) throw httpError(409, '동기화 폴더가 다시 연결됐습니다. 연동 상태를 다시 확인해 주세요.');
    if (missing) {
      if (!useLocal) throw httpError(409, '동기화 폴더를 찾지 못했습니다. 마지막 로컬 사본을 사용할지 확인해 주세요.');
      // 사본이 없는 컴퓨터는 사용자가 확인한 경우에만 빈 상태로 연다.
      if (empty && !hasLocalCopy()) {
        for (const name of ['projects', 'history', 'files', 'backups', 'trash']) await fsp.mkdir(path.join(localDir, name), { recursive: true });
      }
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
      await dropLock(await mirrorLocal({ required: true }));
    }
    setConnection(null);
    log('sync: 연결 끊음');
    return syncInfo();
  }

  // 연동 폴더의 이름만 새 이름으로 바꾼다. 안의 글과 첨부는 옮기거나 다시 쓰지 않는다.
  async function renameFolder() {
    const root = currentDir(), target = path.join(path.dirname(root), storage.FOLDER);
    if (!session.on || path.basename(root) !== storage.OLD_FOLDER) throw httpError(409, '이름을 바꿀 폴더가 없습니다. 연동 상태를 다시 확인해 주세요.');
    const free = () => {
      if (fs.lstatSync(target, { throwIfNoEntry: false })) throw httpError(409, `같은 위치에 이미 ${storage.FOLDER} 폴더가 있어 이름을 바꾸지 않았습니다. 그 폴더를 먼저 확인해 주세요.`);
    };
    const hold = async () => {
      if (session.held) checkTakenOver();
      const state = session.held ? null : await acquireNow(false);
      if (!state) return;
      requireClaim(state);
      throw httpError(409, '동기화 폴더를 확인할 수 없습니다.');
    };
    free();
    await hold();
    if (session.forced) throw httpError(409, '다른 컴퓨터가 쓰던 폴더를 바로 연 상태입니다. 앱을 닫았다가 다시 연 뒤 바꿔 주세요.');
    const snapshot = await mirrorLocal({ required: true });
    // 옛 버전을 막는 표시까지 갖춘 뒤에 옮긴다.
    if (!storage.isRetired(root)) {
      await dropLock(snapshot);
      await hold();
      if (!storage.isRetired(root)) throw httpError(409, '연동 파일을 준비하지 못했습니다. 잠시 뒤 다시 시도해 주세요.');
    }
    if (!storage.metadata(root).marker) await storage.mark(root);
    const { marker } = storage.metadata(root);
    await storage.copySnapshot(await storage.inspect(localDir), path.join(backupsDir, 'before-folder-rename-' + stamp() + '-' + newId()));
    await pruneBackups(backupsDir, 'before-folder-rename', log);
    // 여기부터는 중간에 다른 작업이 끼어들지 않는다. 이름만 바뀌고 꺼지면 다음에 켤 때 findRenamed가 이어받는다.
    requireOwner(root);
    free();
    remember({ ...known, dir: root, folderId: marker.id }, true);
    try { storage.renameHeld(root, target); }
    catch (e) {
      log('sync: 폴더 이름 변경 실패', e.message);
      throw httpError(409, '폴더 이름을 바꾸지 못했습니다. 글은 그대로 있습니다. 폴더나 첨부파일을 연 창을 닫고 다시 시도해 주세요.');
    }
    try { moveTo(target, marker.id); }
    catch (e) { storage.renameHeld(target, root); throw e; }
    log('sync: 폴더 이름을 바꿈', target);
    return syncInfo();
  }

  // 업로드 도중이나 다른 창의 저장 도중에 전역 데이터 폴더가 바뀌지 않도록 한다.
  let switchingData = false, activeRequests = 0, running = 0; // running: 폴더를 확인하고 실제로 처리 중인 요청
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
      running++;
      try { return await fn(); } finally { running--; }
    } catch (e) {
      if (!e.syncConflict) throw e;
      Object.assign(session, { held: false, state: 'conflict', other: null });
      throw Object.assign(httpError(423, e.message), { data: { sync: syncInfo() } });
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

  // 막힌 폴더의 관리 파일을 보여 주고, 사용자가 확인한 목록 그대로일 때만 정리한다. 연결 전에 고른 폴더에도 쓴다.
  const repairDir = selected => session.on ? currentDir() : storage.resolveTarget(selected, [currentDir(), localDir, backupsDir]);
  async function conflictFiles(selected) {
    return describe(await repairDir(selected));
  }
  function repairConflict(selected, token) {
    return enqueue(async () => {
      const dir = await repairDir(selected);
      try { readLock(dir); }
      catch (e) {
        if (!e.syncConflict) throw e;
        const { folderId } = await repair(dir, token, { machine, known: known?.dir === dir ? known : null, backups: backupsDir, stale: LOCK_STALE });
        if (session.on) {
          if (known?.dir === dir) remember({ ...known, folderId }, true);
          Object.assign(session, { held: false, state: 'idle', other: null });
        }
        log('sync: 겹친 관리 파일을 정리함');
      }
      return syncInfo();
    });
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
    get folderId() { return expectedFolder(currentDir())?.id || null; },
    get writable() { return !session.on || session.held; },
    info: syncInfo, candidates: () => session.on ? [] : syncCandidates(),
    write, withData, preview, conflictFiles, repairConflict, active, releaseSoon, takeover,
    connect: body => switchData(() => syncConnect(body)),
    disconnect: (useLocal, empty) => switchData(() => syncDisconnect(useLocal, empty)),
    renameFolder: () => switchData(renameFolder),
    dispose() { clearInterval(heartbeat); clearTimeout(releaseTimer); },
    async drain() { await writeQueue; await release(); },
  };
}

module.exports = { createDeviceSync, pruneBackups };
