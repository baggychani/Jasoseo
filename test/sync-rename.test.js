'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createDeviceSync } = require('../device-sync');
const { createDeviceLock, fingerprint } = require('../sync-lock');
const storage = require('../sync-storage');

const [newLock, oldLock] = storage.LOCKS;
const [newMarker, oldMarker] = storage.MARKERS;
const oldId = { app: 'Jasoseol', version: 1, id: 'original-folder', extra: 'keep' };
const newId = { ...oldId, app: 'Jasoseorab' };

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'jasoseorab-rename-'));
  const drive = path.join(root, 'My Drive', '자소서데이터');
  const localDir = path.join(root, 'data'), backupsDir = path.join(root, 'data-backups');
  const file = name => path.join(drive, name);
  const put = (name, json) => fs.writeFileSync(file(name), JSON.stringify(json));
  const get = name => JSON.parse(fs.readFileSync(file(name)));
  const data = {
    'projects/p.json': JSON.stringify({ id: 'p', questions: [{ id: 'q', content: '작성한 본문' }] }),
    'history/p/versions/1.json': '{"id":"p"}', 'history/p/q.jsonl': '{"content":"첫 원고"}\n',
    'files/p/증빙 자료.pdf': Buffer.from([0, 255, 10, 13]), 'files/materials/m/photo.png': 'photo',
    'backups/2026-01-01/p.json': '{}', 'trash/materials-deleted.jsonl': '{}\n',
    'settings.json': '{"trashDays":30}', 'materials.json': '[{"id":"m"}]', 'specs.json': '[{"id":"s"}]',
  };
  for (const [name, bytes] of Object.entries(data)) {
    fs.mkdirSync(path.dirname(file(name)), { recursive: true });
    fs.writeFileSync(file(name), bytes);
  }
  put(oldMarker, oldId);
  put(oldLock, { id: 'other', name: '집', at: 1, held: false });
  const sync = createDeviceSync({
    machineId: 'me', connected: true, currentDir: () => drive, localDir, backupsDir,
    commitDir() { throw new Error('경로 변경 금지'); }, log() {},
  });
  t.after(() => { sync.dispose(); fs.rmSync(root, { recursive: true, force: true, maxRetries: 3 }); });
  const checkData = (dir = drive) => {
    for (const [name, dataBytes] of Object.entries(data)) {
      assert.deepEqual(fs.readFileSync(path.join(dir, name)), Buffer.from(dataBytes));
    }
  };
  const open = () => sync.withData(true, async () => 'ok');
  return { sync, open, drive, localDir, backupsDir, file, put, get, checkData };
}

test('로컬 사본 확인 후 관리 파일만 바꾸고 다음 기기가 자료와 잠금을 그대로 이어받는다', async t => {
  const s = fixture(t);
  await s.open();
  assert.equal(s.get(oldLock).held, true);
  const before = await fingerprint(s.drive), digest = await storage.attachmentHashes(s.drive);
  await s.sync.drain();
  for (const name of [oldMarker, oldLock]) assert.equal(fs.existsSync(s.file(name)), false);
  s.checkData();
  s.checkData(s.localDir);
  assert.deepEqual(s.get(newMarker), newId);
  assert.equal(s.get(newLock).held, false);
  assert.equal(s.get(newLock).hash, before);
  assert.equal(s.get(newLock).filesDigest, digest.filesDigest);
  const [backup] = fs.readdirSync(s.backupsDir);
  assert.match(backup, /^before-sync-rename-/);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(s.backupsDir, backup, 'folder.json'))), oldId);
  await s.open();
  await s.sync.drain();
  assert.deepEqual(fs.readdirSync(s.backupsDir), [backup]);
  const second = createDeviceLock({ id: 'second', name: '다른 컴퓨터' });
  assert.equal((await second.claim(s.drive)).cur, before);
  await assert.rejects(s.open(), e => e.data.sync.state === 'busy');
  s.checkData();
});

test('이름이 일부만 바뀐 폴더도 같은 식별자로 전환을 마친다', async t => {
  for (const part of ['lock', 'marker', 'value']) {
    const s = fixture(t);
    if (part === 'lock') fs.renameSync(s.file(oldLock), s.file(newLock));
    else {
      fs.renameSync(s.file(oldMarker), s.file(newMarker));
      if (part === 'marker') s.put(newMarker, newId);
    }
    await s.open();
    await s.sync.drain();
    assert.deepEqual(s.get(newMarker), newId);
    assert.equal(s.get(newLock).held, false);
    assert.ok(!fs.existsSync(s.file(oldLock)) && !fs.existsSync(s.file(oldMarker)));
    s.checkData();
  }
});

test('잠금 전환이 막히면 이전 식별 파일을 돌려놓고 다음 정상 종료에 다시 시도한다', async t => {
  const s = fixture(t);
  await s.open();
  const unlink = fs.unlinkSync;
  const mock = t.mock.method(fs, 'unlinkSync', file => {
    if (file === s.file(oldLock)) throw Object.assign(new Error('잠시 사용 중'), { code: 'EBUSY' });
    return unlink(file);
  });
  try { await s.sync.drain(); } finally { mock.mock.restore(); }
  assert.deepEqual(s.get(oldMarker), oldId);
  assert.equal(s.get(oldLock).held, false);
  assert.ok(!fs.existsSync(s.file(newMarker)) && !fs.existsSync(s.file(newLock)));
  s.checkData();
  await s.open();
  await s.sync.drain();
  assert.deepEqual(s.get(newMarker), newId);
  assert.equal(s.get(newLock).held, false);
});

test('로컬 사본을 만들 수 없거나 강제로 인수했다면 자동 전환은 보류한다', async t => {
  for (const force of [false, true]) {
    const s = fixture(t);
    if (force) await s.sync.takeover();
    else {
      await s.open();
      fs.writeFileSync(s.localDir, '사용자 파일');
    }
    await s.sync.drain();
    assert.equal(s.get(oldLock).held, false);
    assert.deepEqual(s.get(oldMarker), oldId);
    assert.equal(fs.existsSync(s.backupsDir), false);
    if (!force) assert.equal(fs.readFileSync(s.localDir, 'utf8'), '사용자 파일');
    s.checkData();
  }
});

test('새 관리 파일을 쓰는 중 공간이 부족해도 불완전한 파일이 다음 실행을 막지 않는다', async t => {
  for (const failure of [1, 2]) {
    const s = fixture(t);
    await s.open();
    const write = fs.writeFileSync;
    let created = 0;
    const mock = t.mock.method(fs, 'writeFileSync', (file, data, ...args) => {
      if (typeof file === 'number' && ++created === failure) {
        fs.writeSync(file, Buffer.from(data).subarray(0, 3));
        throw Object.assign(new Error('공간 부족'), { code: 'ENOSPC' });
      }
      return write(file, data, ...args);
    });
    try { await s.sync.drain(); } finally { mock.mock.restore(); }
    assert.ok(created >= failure);
    assert.deepEqual(s.get(oldMarker), oldId);
    assert.equal(s.get(oldLock).held, false);
    assert.ok(!fs.existsSync(s.file(newLock)) && !fs.existsSync(s.file(newMarker)));
    s.checkData();
    await s.open();
    await s.sync.drain();
    assert.deepEqual(s.get(newMarker), newId);
  }
});

test('작업 중 두 번째 잠금이 내려오면 저장·인수·해제를 차단하고 충돌이 사라지면 다시 연다', async t => {
  const s = fixture(t);
  await s.open();
  const lock = s.get(oldLock);
  const other = { id: 'other', held: true, at: Date.now() };
  s.put(newLock, other);
  await assert.rejects(s.sync.write(() => assert.fail('저장 금지')), { status: 409 });
  await assert.rejects(s.open(), e => e.status === 423 && e.data.sync.state === 'conflict');
  await assert.rejects(s.sync.takeover(), { status: 409 });
  await s.sync.drain();
  assert.deepEqual(s.get(newLock), other);
  assert.deepEqual(s.get(oldLock), lock);
  fs.unlinkSync(s.file(newLock));
  assert.equal(await s.open(), 'ok');
  await s.sync.drain();
  assert.equal(s.get(newLock).held, false);
  s.checkData();
});
