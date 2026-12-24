'use strict';

// 로컬 사본을 검증한 뒤, 사용 표시를 내려놓기 직전에만 실행한다.
// 자료 폴더와 그 안의 글·첨부·기록은 이동하지 않는다.
const fs = require('node:fs');
const path = require('node:path');
const storage = require('./sync-storage');
const { newId, stamp } = require('./data-files');

// 진행 기록은 Drive 밖에 둔다. 강제 종료로 두 이름이 남았을 때만 사용한다.
const pendingFile = (dir, backups) => path.join(backups, 'rename-' + storage.hash(dir) + '.json');
const matches = (file, contents) => fs.lstatSync(file, { throwIfNoEntry: false })?.isFile() &&
  fs.readFileSync(file).equals(contents);

function recoverRename(dir, backups, machineId, expectedId) {
  const pending = pendingFile(dir, backups);
  if (!fs.existsSync(pending)) return;
  const paths = names => names.map(name => path.join(dir, name)).filter(file => fs.lstatSync(file, { throwIfNoEntry: false }));
  const markers = paths(storage.MARKERS), locks = paths(storage.LOCKS);
  if (!locks.length || (expectedId && !markers.length)) throw storage.conflict();
  if (markers.length < 2 && locks.length < 2) {
    // 아직 새 파일을 쓰지 않았거나 기존 파일 삭제까지 끝난 상태. 단일 파일 검사는 claim이 담당한다.
    fs.unlinkSync(pending);
    return;
  }
  storage.checkCopies(dir);
  let record, lock, marker;
  try {
    record = JSON.parse(fs.readFileSync(pending, 'utf8'));
    lock = JSON.parse(record.lock);
    marker = record.folder ? JSON.parse(record.folder) : null;
  } catch { throw storage.conflict(); }
  if (record.dir !== dir || lock?.id !== machineId || lock.held !== true ||
      (expectedId && marker?.id !== expectedId)) throw storage.conflict();

  // 두 파일이 동시에 바뀌는 단계는 없다. 원래 잠금, 폴더 식별자, 새 파일의 내용까지
  // 모두 이 컴퓨터가 남긴 그대로일 때만 미완료 단계의 새 파일 하나를 되돌린다.
  const markerStep = markers.length === 2;
  if (markerStep) {
    if (!record.moveMarker || locks.length !== 1 || path.basename(locks[0]) !== record.lockName) throw storage.conflict();
  } else {
    if (!record.moveLock || markers.length !== (marker ? 1 : 0)) throw storage.conflict();
    if (marker && path.basename(markers[0]) !== storage.MARKER) throw storage.conflict();
  }
  const next = marker && JSON.stringify({ ...marker, app: 'Jasoseorab' });
  for (const file of markers) {
    const bytes = path.basename(file) === storage.MARKER ? record.nextFolder : record.folder;
    if (!bytes || (bytes !== next && bytes !== record.folder) || !matches(file, Buffer.from(bytes))) throw storage.conflict();
  }
  for (const file of locks) if (!matches(file, Buffer.from(record.lock))) throw storage.conflict();
  const duplicate = markerStep ? markers[0] : locks[0];
  if (!matches(duplicate, Buffer.from(markerStep ? record.nextFolder : record.lock))) throw storage.conflict();
  fs.unlinkSync(duplicate);
  fs.unlinkSync(pending);
}

function migrateNames(dir, backups, checkOwner, mirroredMarker, rememberRelease = () => {}) {
  const { markerFile, lockFile, bytes, marker } = storage.metadata(dir);
  const newLock = path.join(dir, storage.LOCK);
  const newMarker = path.join(dir, storage.MARKER);
  if (!lockFile || JSON.stringify(marker) !== JSON.stringify(mirroredMarker)) throw storage.conflict();
  if (lockFile === newLock && (!marker || (markerFile === newMarker && marker.app === 'Jasoseorab'))) return;
  const lock = fs.readFileSync(lockFile);
  checkOwner();

  const backup = path.join(backups, 'before-sync-rename-' + stamp() + '-' + newId());
  fs.mkdirSync(backup, { recursive: true });
  const save = (name, contents) => {
    const file = path.join(backup, name);
    fs.writeFileSync(file, contents, { flag: 'wx' });
    if (!fs.readFileSync(file).equals(contents)) throw storage.conflict();
  };
  save('lock.json', lock);
  if (bytes) save('folder.json', bytes);
  rememberRelease();
  const pending = pendingFile(dir, backups);
  const nextFolder = marker && (markerFile === newMarker && marker.app === 'Jasoseorab'
    ? bytes.toString() : JSON.stringify({ ...marker, app: 'Jasoseorab' }));
  fs.writeFileSync(pending, JSON.stringify({
    dir, lock: lock.toString(), lockName: path.basename(lockFile), folder: bytes?.toString(), nextFolder,
    moveMarker: !!marker && markerFile !== newMarker, moveLock: lockFile !== newLock,
  }), { flag: 'wx', flush: true });

  // 기존 파일과 새 파일을 동시에 확인한 뒤에만 이전 쪽을 지운다.
  // 동기화 도중 다른 기기가 새로 쓴 파일은 실패 처리 중에도 덮어쓰지 않는다.
  const undo = [];
  const verify = (file, contents) => {
    if (!fs.lstatSync(file).isFile() || !fs.readFileSync(file).equals(contents)) throw storage.conflict();
  };
  function move(from, to, original, next) {
    verify(from, original);
    storage.createMetadata(to, next);
    undo.push(() => { verify(to, next); fs.unlinkSync(to); });
    verify(to, next);
    verify(from, original);
    verify(lockFile, lock);
    fs.unlinkSync(from);
    undo.push(() => storage.createMetadata(from, original));
  }
  function replaceMarker(next, previous) {
    const tmp = newMarker + '.' + newId() + '.tmp';
    try {
      fs.writeFileSync(tmp, next, { flag: 'wx' });
      verify(newMarker, previous);
      fs.renameSync(tmp, newMarker);
    } finally { fs.rmSync(tmp, { force: true }); }
  }
  try {
    checkOwner();
    if (marker && (markerFile !== newMarker || marker.app !== 'Jasoseorab')) {
      const next = Buffer.from(nextFolder);
      if (markerFile !== newMarker) move(markerFile, newMarker, bytes, next);
      else {
        replaceMarker(next, bytes);
        undo.push(() => replaceMarker(bytes, next));
      }
      verify(newMarker, next);
    }
    checkOwner();
    if (lockFile !== newLock) move(lockFile, newLock, lock, lock);
    checkOwner();
  } catch (error) {
    for (const rollback of undo.reverse()) {
      try { rollback(); }
      catch { throw storage.conflict(); }
    }
    fs.unlinkSync(pending);
    throw error;
  }
  fs.unlinkSync(pending);
}

module.exports = { migrateNames, recoverRename };
