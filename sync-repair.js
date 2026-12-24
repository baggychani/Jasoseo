'use strict';

// 관리 파일(기기 사용 표시와 폴더 식별 파일)이 겹치거나 사라져 편집이 막혔을 때 사용자가 확인한 뒤 하나로 정리한다.
// 지원서와 첨부 등 자료는 읽거나 고치지 않는다.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const storage = require('./sync-storage');
const { newId, stamp, httpError, replaceFile } = require('./data-files');

const parse = (bytes, valid) => {
  try { const value = JSON.parse(bytes.toString('utf8')); return valid(value) ? value : null; } catch { return null; }
};
const validLock = lock => !!lock && typeof lock.id === 'string' && !!lock.id && typeof lock.held === 'boolean' && Number.isFinite(lock.at);
const validMarker = marker => ['Jasoseorab', 'Jasoseol'].includes(marker?.app) && marker.version === 1 &&
  typeof marker.id === 'string' && !!marker.id.trim();

function read(dir) {
  const files = storage.controlFiles(dir).map(name => {
    const file = path.join(dir, name), kind = /\.lock$/i.test(name) ? 'lock' : 'folder';
    if (!fs.lstatSync(file).isFile()) throw httpError(409, `파일이어야 할 자리에 다른 항목이 있어 정리하지 않았습니다. ${name}`);
    const bytes = fs.readFileSync(file);
    return { name, file, kind, bytes, value: parse(bytes, kind === 'lock' ? validLock : validMarker) };
  });
  // 옛 버전을 막는 표시는 정상이다. 목록에는 보이지 않게 하고 그대로 둔다.
  return { files, token: storage.hash(JSON.stringify([dir, files.map(f => [f.name, storage.hash(f.bytes)])])) };
}

function describe(dir) {
  const { files, token } = read(dir);
  return { dir, token, files: files.filter(f => !storage.isRetired(dir) || f.name !== storage.OLD_LOCK).map(({ name, kind, value }) => ({ name, kind, ok: !!value,
    ...(kind === 'lock' && value ? { device: String(value.name || ''), at: value.at, held: value.held } : {}) })) };
}

// known: 이 컴퓨터가 이 폴더에 대해 기억하는 식별자와, 마지막으로 내려놓을 때의 자료 지문
async function repair(dir, token, { machine, known, backups, stale }) {
  const before = read(dir);
  if (before.token !== token) throw httpError(409, '그사이 파일이 바뀌었습니다. 목록을 다시 확인해 주세요.');
  const of = kind => before.files.filter(f => f.kind === kind && f.value).map(f => f.value);

  // 다른 컴퓨터가 지금 쓰고 있으면 그 표시를, 아니면 가장 최근 표시를 남긴다.
  // 내용은 그대로 두므로 다음에 열 때 사용 중인지, 자료가 다 내려왔는지를 평소처럼 확인한다.
  const live = lock => lock.held && lock.id !== machine.id && Date.now() - lock.at < stale;
  const [kept] = of('lock').sort((a, b) => live(b) - live(a) || b.at - a.at);
  const last = known?.hash ? known : known?.pendingRelease;
  const lock = kept || { id: machine.id, name: machine.name, at: Date.now(), held: false,
    ...(last?.hash ? { hash: last.hash, filesHash: last.filesHash, filesDigest: last.filesDigest, allFilesDigest: last.allFilesDigest } : {}) };

  const markers = of('folder');
  const marker = markers.find(m => m.id === known?.folderId) || markers[0] ||
    (known?.folderId || before.files.some(f => f.kind === 'folder') ? { version: 1, id: known?.folderId || crypto.randomUUID() } : null);

  if (before.files.length) {
    const backup = path.join(backups, 'before-sync-repair-' + stamp() + '-' + newId());
    fs.mkdirSync(backup, { recursive: true });
    for (const { name, bytes } of before.files) {
      const copy = path.join(backup, name);
      fs.writeFileSync(copy, bytes, { flag: 'wx', flush: true });
      if (!fs.readFileSync(copy).equals(bytes)) throw httpError(409, '관리 파일을 보관하지 못해 정리하지 않았습니다.');
    }
  }
  if (read(dir).token !== token) throw httpError(409, '그사이 파일이 바뀌었습니다. 목록을 다시 확인해 주세요.');

  // 새 파일을 먼저 완성하고 나머지를 지운다. 도중에 멈추면 다시 막힌 상태가 되어 한 번 더 정리할 수 있다.
  const put = async (name, value) => {
    const file = path.join(dir, name), tmp = `${file}.${newId()}.tmp`;
    try {
      fs.writeFileSync(tmp, JSON.stringify(value), { flag: 'wx', flush: true });
      await replaceFile(tmp, file);
    } finally { fs.rmSync(tmp, { force: true }); }
  };
  if (marker) await put(storage.MARKER, { ...marker, app: 'Jasoseorab' });
  await put(storage.LOCK, lock);
  for (const { name, file, bytes } of before.files) {
    if (name === storage.MARKER || name === storage.LOCK || !fs.existsSync(file)) continue;
    if (name === storage.OLD_LOCK) { if (!storage.isRetired(dir)) storage.retire(dir, bytes); continue; }
    if (!fs.readFileSync(file).equals(bytes)) throw httpError(409, '그사이 파일이 바뀌었습니다. 목록을 다시 확인해 주세요.');
    fs.unlinkSync(file);
  }
  if (!storage.isRetired(dir)) storage.retire(dir);
  return { folderId: marker?.id || null };
}

module.exports = { describe, repair };
