'use strict';

// 로컬 사본을 검증한 뒤, 사용 표시를 내려놓기 직전에만 실행한다.
// 자료 폴더와 그 안의 글·첨부·기록은 이동하지 않는다.
const fs = require('node:fs');
const path = require('node:path');
const storage = require('./sync-storage');
const { newId, stamp } = require('./data-files');

function migrateNames(dir, backups, checkOwner, mirroredMarker) {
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
      const next = Buffer.from(JSON.stringify({ ...marker, app: 'Jasoseorab' }));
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
    throw error;
  }
}

module.exports = { migrateNames };
