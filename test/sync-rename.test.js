'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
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

function restart(t, s) {
  s.sync.dispose();
  const sync = createDeviceSync({ machineId: 'me', connected: true, currentDir: () => s.drive,
    localDir: s.localDir, backupsDir: s.backupsDir, commitDir() {}, log() {} });
  t.after(() => sync.dispose());
  return { sync, open: () => sync.withData(true, async () => 'ok') };
}

test('같은 기기에서 글이나 첨부가 일부만 내려오면 마지막 정상 사본과 사용 표시를 보존한다', async t => {
  const s = fixture(t);
  s.put('projects/second.json', { id: 'second', questions: [] });
  await s.open();
  await s.sync.drain();
  const lock = s.get(newLock);
  const next = restart(t, s);
  for (const name of ['projects/second.json', 'files/p/증빙 자료.pdf']) {
    const bytes = fs.readFileSync(s.file(name));
    fs.unlinkSync(s.file(name));
    await assert.rejects(next.open(), e => e.data.sync.state === 'waiting' && e.data.sync.reason === 'changes');
    await next.sync.drain();
    s.checkData(s.localDir);
    assert.deepEqual(fs.readFileSync(path.join(s.localDir, name)), bytes);
    assert.deepEqual(s.get(newLock), lock);
    fs.writeFileSync(s.file(name), bytes);
  }
  assert.equal(await next.open(), 'ok');
  await next.sync.write(() => fs.unlinkSync(s.file('projects/second.json')));
  await next.sync.drain();
  assert.equal(await next.open(), 'ok');
  assert.ok(!fs.existsSync(path.join(s.localDir, 'projects/second.json')));
});

test('연결했던 폴더의 잠금이나 고유 번호가 사라지면 강제로도 새로 만들지 않는다', async t => {
  const s = fixture(t);
  await s.open();
  await s.sync.drain();
  const next = restart(t, s);
  for (const name of [newLock, newMarker]) {
    const saved = s.get(name);
    fs.unlinkSync(s.file(name));
    await assert.rejects(next.open(), e => e.data.sync.state === 'conflict');
    await assert.rejects(next.sync.takeover(), { status: 409 });
    assert.ok(!fs.existsSync(s.file(name)));
    s.put(name, saved);
  }
  assert.equal(await next.open(), 'ok');
  assert.equal(next.sync.info().folderId, oldId.id);
  s.put(newMarker, { ...newId, id: 'folder-b' });
  await assert.rejects(next.sync.write(() => assert.fail()), { status: 409 });
  await assert.rejects(next.open(), e => e.data.sync.state === 'conflict');
  s.put(newMarker, newId);
  assert.equal(await next.open(), 'ok');
  s.checkData(s.localDir);
});

test('관리 파일의 충돌 사본이 있으면 저장·인수·연결을 모두 막고 사본은 건드리지 않는다', async t => {
  const s = fixture(t);
  await s.open();
  for (const copy of ['jasoseorab (1).lock', 'jasoseorab.storage (1).json', 'jasoseol-PC.lock']) {
    s.put(copy, { id: 'other' });
    await assert.rejects(s.sync.write(() => assert.fail()), { status: 409 });
    await assert.rejects(s.open(), e => e.data.sync.state === 'conflict');
    await assert.rejects(s.sync.takeover(), { status: 409 });
    await assert.rejects(storage.inspect(s.drive), { status: 409 });
    assert.equal(s.get(copy).id, 'other');
    fs.unlinkSync(s.file(copy));
    assert.equal(await s.open(), 'ok');
  }
});

// 예외 처리와 finally를 거치지 않고 실제로 프로세스를 끝낸다.
function interrupt(s, oldName) {
  const code = `
    const fs = require('node:fs'), { createDeviceSync } = require('./device-sync');
    const [dir, localDir, backupsDir, stopAt] = process.argv.slice(1);
    const sync = createDeviceSync({ machineId: 'me', connected: true, currentDir: () => dir,
      localDir, backupsDir, commitDir() {}, log() {} });
    const { unlinkSync, renameSync } = fs;
    fs.unlinkSync = file => { if (file === stopAt) process.exit(73); unlinkSync(file); };
    // 옛 잠금은 지우지 않고 옛 버전을 막는 표시로 바꾼다. 평소의 사용 표시 갱신은 그대로 둔다.
    fs.renameSync = (from, to) => {
      if (to === stopAt && fs.readFileSync(from, 'utf8').includes('"retired"')) process.exit(73);
      renameSync(from, to);
    };
    sync.withData(true, async () => {}).then(() => sync.drain());
  `;
  const result = spawnSync(process.execPath, ['-e', code, s.drive, s.localDir, s.backupsDir, s.file(oldName)],
    { cwd: path.resolve(__dirname, '..'), windowsHide: true });
  assert.equal(result.status, 73, result.stderr?.toString());
}

test('각 전환 단계의 강제 종료 뒤 이 기기가 만든 중복만 자동 복구한다', async t => {
  for (const oldName of [oldMarker, oldLock]) {
    const s = fixture(t);
    interrupt(s, oldName);
    assert.ok(fs.existsSync(s.file(oldName)) && fs.existsSync(s.file(oldName === oldLock ? newLock : newMarker)));
    const next = restart(t, s);
    assert.equal(await next.open(), 'ok');
    await next.sync.drain();
    assert.deepEqual(s.get(newMarker), newId);
    assert.equal(s.get(newLock).held, false);
    assert.ok(storage.isRetired(s.drive) && !fs.existsSync(s.file(oldMarker)));
    s.checkData();
    s.checkData(s.localDir);
  }
});

test('전환 중단 뒤 다른 기기가 쓴 파일은 덮어쓰거나 지우지 않는다', async t => {
  for (const oldName of [oldMarker, oldLock]) {
    const s = fixture(t);
    interrupt(s, oldName);
    const other = { id: 'other', held: true, at: Date.now() };
    s.put(oldLock, other);
    const next = restart(t, s);
    await assert.rejects(next.open(), e => e.data.sync.state === 'conflict');
    assert.deepEqual(s.get(oldLock), other);
    assert.ok(fs.existsSync(s.file(oldName === oldLock ? newLock : newMarker)));
    s.checkData();
  }
});

test('강제 종료 직후 Drive가 덜 내려왔으면 전환 복구 후에도 정상 사본을 유지한다', async t => {
  const s = fixture(t);
  interrupt(s, oldLock);
  const pdf = s.file('files/p/증빙 자료.pdf');
  fs.unlinkSync(pdf);
  const next = restart(t, s);
  for (let i = 0; i < 2; i++) {
    await assert.rejects(next.open(), e => e.data.sync.state === 'waiting');
    await next.sync.drain();
    s.checkData(s.localDir);
  }
  fs.copyFileSync(path.join(s.localDir, 'files/p/증빙 자료.pdf'), pdf);
  assert.equal(await next.open(), 'ok');
  await next.sync.drain();
  s.checkData();
});

test('구버전의 첨부 지문과 호환하면서 사용자 .tmp 첨부까지 검증·복사한다', async t => {
  const s = fixture(t);
  const legacy = await storage.attachmentHashes(s.drive);
  s.put(oldLock, { id: 'other', at: 1, held: false, ...legacy });
  const tmp = s.file('files/p/서류.tmp');
  fs.writeFileSync(tmp, '원본');
  await s.open();
  await s.sync.drain();
  assert.equal(s.get(newLock).filesDigest, legacy.filesDigest);
  assert.ok(s.get(newLock).allFilesDigest);
  fs.writeFileSync(tmp, '변경');
  await assert.rejects(s.open(), e => e.data.sync.state === 'waiting');
  assert.equal(fs.readFileSync(path.join(s.localDir, 'files/p/서류.tmp'), 'utf8'), '원본');
});

test('로컬 사본 확인 후 관리 파일만 바꾸고 다음 기기가 자료와 잠금을 그대로 이어받는다', async t => {
  const s = fixture(t);
  await s.open();
  assert.equal(s.get(oldLock).held, true);
  const before = await fingerprint(s.drive), digest = await storage.attachmentHashes(s.drive);
  await s.sync.drain();
  assert.ok(storage.isRetired(s.drive) && !fs.existsSync(s.file(oldMarker)));
  s.checkData();
  s.checkData(s.localDir);
  assert.deepEqual(s.get(newMarker), newId);
  assert.equal(s.get(newLock).held, false);
  assert.equal(s.get(newLock).hash, before);
  assert.equal(s.get(newLock).filesDigest, digest.filesDigest);
  const saved = fs.readdirSync(s.backupsDir).sort(), [backup, full] = saved;
  assert.match(backup, /^before-sync-rename-/);
  assert.match(full, /^before-sync-upgrade-/);
  s.checkData(path.join(s.backupsDir, full));
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(s.backupsDir, backup, 'folder.json'))), oldId);
  await s.open();
  await s.sync.drain();
  assert.deepEqual(fs.readdirSync(s.backupsDir).sort(), saved);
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
    assert.ok(storage.isRetired(s.drive) && !fs.existsSync(s.file(oldMarker)));
    s.checkData();
  }
});

test('잠금 전환이 막히면 이전 식별 파일을 돌려놓고 다음 정상 종료에 다시 시도한다', async t => {
  const s = fixture(t);
  await s.open();
  const rename = fs.renameSync;
  const mock = t.mock.method(fs, 'renameSync', (from, to) => {
    if (to === s.file(oldLock) && fs.readFileSync(from, 'utf8').includes('"retired"')) throw Object.assign(new Error('잠시 사용 중'), { code: 'EBUSY' });
    return rename(from, to);
  });
  try { await s.sync.drain(); } finally { mock.mock.restore(); }
  assert.deepEqual(s.get(oldMarker), oldId);
  assert.equal(s.get(oldLock).held, false);
  assert.ok(!fs.existsSync(s.file(newMarker)) && !fs.existsSync(s.file(newLock)));
  assert.ok(!fs.readdirSync(s.backupsDir).some(name => name.startsWith('before-sync-upgrade-')));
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
