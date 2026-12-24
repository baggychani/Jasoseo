'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const syncFs = require('node:fs');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const storage = require('../sync-storage');
const { createDeviceLock } = require('../sync-lock');
const { migrateNames } = require('../sync-rename');

const oldLock = 'jasoseol.lock', newLock = 'jasoseorab.lock';
const oldMarker = 'jasoseol.storage.json', newMarker = 'jasoseorab.storage.json';
const blocked = err => err.status === 409 || err.status === 423;
const active = () => ({ id: 'other', name: '다른 컴퓨터', held: true, at: Date.now() });

async function fixture(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'jasoseorab-sync-name-'));
  t.after(() => fs.rm(root, { recursive: true, force: true, maxRetries: 3 }));
  const dir = path.join(root, 'drive'), backup = path.join(root, 'data-backups');
  await fs.mkdir(dir);
  const put = (name, value) => fs.writeFile(path.join(dir, name), JSON.stringify(value));
  await fs.mkdir(path.join(dir, 'projects'));
  await fs.mkdir(path.join(dir, 'files'));
  await put('projects/p.json', { id: 'p', questions: [{ id: 'q', content: '작성 중인 글' }] });
  await fs.writeFile(path.join(dir, 'files', '첨부.txt'), '첨부 원본');
  async function snapshot() {
    const files = {};
    for (const item of await fs.readdir(dir, { recursive: true, withFileTypes: true })) {
      const file = path.join(item.parentPath, item.name);
      files[path.relative(dir, file)] = item.isDirectory() ? null : await fs.readFile(file);
    }
    return files;
  }
  return { dir, backup, put, snapshot, lock: createDeviceLock({ id: 'me', name: '이 컴퓨터' }) };
}

test('새 연동은 새 이름의 잠금과 식별 파일을 쓰고 옛 이름의 자리는 막아 둔다', async t => {
  const { dir, lock } = await fixture(t);
  await lock.claim(dir);
  await storage.mark(dir);
  const names = await fs.readdir(dir);
  assert.ok(names.includes(newLock) && names.includes(newMarker));
  assert.ok(storage.isRetired(dir) && !names.includes(oldMarker));
  lock.requireOwner(dir);
  const { marker } = await storage.inspect(dir, { destination: true });
  assert.equal(marker.app, 'Jasoseorab');
  assert.equal(marker.version, 1);
  assert.ok(marker.id);
});

test('새 식별 파일이 있어도 다른 컴퓨터가 잡은 옛 잠금을 존중한다', async t => {
  const { dir, put, snapshot, lock } = await fixture(t);
  await put(newMarker, { app: 'Jasoseorab', version: 1, id: 'shared' });
  const other = active();
  await put(oldLock, other);
  const before = await snapshot();
  const result = await lock.claim(dir);
  assert.equal(result.state, 'busy');
  assert.deepEqual(result.other, other);
  assert.deepEqual(await snapshot(), before);
});

test('잠금 해제를 재시도하는 사이 다른 기기가 같은 파일을 갱신하면 덮어쓰지 않는다', async t => {
  const { dir, snapshot, lock } = await fixture(t);
  await lock.claim(dir);
  const before = await snapshot();
  const other = JSON.stringify(active());
  const rename = syncFs.renameSync;
  let changed = false;
  const mock = t.mock.method(syncFs, 'renameSync', (from, to) => {
    if (!changed && to === path.join(dir, newLock)) {
      changed = true;
      syncFs.writeFileSync(to, other);
      throw Object.assign(new Error('동기화 중'), { code: 'EPERM' });
    }
    return rename(from, to);
  });
  try { assert.throws(() => lock.writeLock({ held: false }, dir), blocked); }
  finally { mock.mock.restore(); }
  assert.ok(changed);
  assert.deepEqual(await snapshot(), { ...before, [newLock]: Buffer.from(other) });
});

test('사본 확인 뒤 폴더 식별자가 바뀌면 파일 이름이 이미 바뀌었어도 전환을 중단한다', async t => {
  const { dir, backup, put, snapshot, lock } = await fixture(t);
  await lock.claim(dir);
  await storage.mark(dir);
  const { marker } = await storage.inspect(dir, { destination: true });
  await put(newMarker, { ...marker, id: 'different-folder' });
  const before = await snapshot();
  assert.throws(() => migrateNames(dir, backup, () => lock.requireOwner(dir), marker), blocked);
  assert.deepEqual(await snapshot(), before);
  assert.ok(!syncFs.existsSync(backup));
});

for (const [live, stale] of [[oldLock, newLock], [newLock, oldLock]]) {
  test(`두 잠금이 있으면 ${live}만 사용 중이어도 읽기·쓰기·강제 인수를 모두 막는다`, async t => {
    const { dir, put, snapshot, lock } = await fixture(t);
    await put(live, active());
    await put(stale, { id: 'me', held: false, at: 1 });
    const before = await snapshot();
    assert.throws(() => lock.readLock(dir), blocked);
    assert.throws(() => lock.writeLock({ held: true }, dir), blocked);
    assert.throws(() => lock.writeLock({ held: true }, dir, true), blocked);
    for (const force of [false, true]) await assert.rejects(lock.claim(dir, force), blocked);
    assert.deepEqual(await snapshot(), before);
  });
}

test('식별 파일이 충돌하거나 손상되면 미리보기와 직접 인수 모두 원본을 보존한다', async t => {
  const { dir, put, snapshot, lock } = await fixture(t);
  await put(oldMarker, { app: 'Jasoseol', version: 1, id: 'a' });
  await put(newMarker, { app: 'Jasoseorab', version: 1, id: 'b' });
  async function check() {
    const before = await snapshot();
    await assert.rejects(storage.inspect(dir, { destination: true }), blocked);
    for (const force of [false, true]) await assert.rejects(lock.claim(dir, force), blocked);
    assert.deepEqual(await snapshot(), before);
  }
  await check();
  await fs.unlink(path.join(dir, oldMarker));
  await fs.writeFile(path.join(dir, newMarker), '{');
  await check();
});
