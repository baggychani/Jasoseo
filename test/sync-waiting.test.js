'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createDeviceSync } = require('../device-sync');
const { fingerprint } = require('../sync-lock');
const storage = require('../sync-storage');

const project = id => JSON.stringify({ id, name: id, questions: [{ id: 'q', content: '글' }] });

function setup(t, { dirs = ['projects', 'history', 'backups', 'trash'], lock, local } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'jasoseol-wait-'));
  const drive = path.join(root, 'My Drive', '자소서데이터'), localDir = path.join(root, 'data');
  for (const d of dirs) fs.mkdirSync(path.join(drive, d), { recursive: true });
  fs.mkdirSync(drive, { recursive: true });
  if (dirs.includes('projects')) fs.writeFileSync(path.join(drive, 'projects', 'a.json'), project('a'));
  if (lock) fs.writeFileSync(path.join(drive, storage.LOCK), JSON.stringify({ name: '노트북', at: Date.now(), held: false, ...lock }));
  for (const [name, body] of Object.entries(local || {})) {
    fs.mkdirSync(path.dirname(path.join(localDir, name)), { recursive: true });
    fs.writeFileSync(path.join(localDir, name), body);
  }
  let current = drive;
  const sync = createDeviceSync({ machineId: 'me', connected: true, currentDir: () => current, localDir,
    backupsDir: path.join(root, 'data-backups'), commitDir: d => { current = d || localDir; }, log() {} });
  t.after(() => { sync.dispose(); fs.rmSync(root, { recursive: true, force: true }); });
  const open = () => sync.withData(true, async () => 'ok').catch(e => e.data?.sync || Promise.reject(e));
  const tree = () => fs.readdirSync(drive, { recursive: true }).sort();
  return { root, drive, localDir, sync, open, tree, current: () => current };
}

// 첨부와 자격·스펙이 생기기 전 버전의 지문
function oldHash(drive) {
  return crypto.createHash('sha1').update('projects/a.json\0').update(fs.readFileSync(path.join(drive, 'projects', 'a.json')))
    .update('materials.json\0').digest('hex').slice(0, 20);
}

test('첨부 폴더가 없던 버전의 Drive 폴더는 기다리지 않고 열고 글을 그대로 둔다', async t => {
  for (const lock of [null, { id: 'me' }, { id: 'other' }, { id: 'other', held: true, at: 1 }]) {
    const s = setup(t, { lock });
    assert.equal(await s.open(), 'ok');
    assert.equal(fs.readFileSync(path.join(s.drive, 'projects', 'a.json'), 'utf8'), project('a'));
    assert.ok(fs.existsSync(path.join(s.drive, 'files')));
  }
});

test('옛 버전이 남긴 지문도 같은 내용이면 받아들이고, 다르면 이유를 알리며 기다린다', async t => {
  const same = setup(t);
  fs.writeFileSync(path.join(same.drive, storage.LOCK), JSON.stringify({ id: 'other', name: '노트북', held: false, at: Date.now(), hash: oldHash(same.drive) }));
  assert.notEqual(oldHash(same.drive), await fingerprint(same.drive));
  assert.equal(await same.open(), 'ok');

  const partial = setup(t, { lock: { id: 'other', hash: 'different' }, local: { 'projects/b.json': project('b') } });
  const before = partial.tree();
  const info = await partial.open();
  assert.deepEqual([info.state, info.reason, info.other.name], ['waiting', 'changes', '노트북']);
  assert.deepEqual(partial.tree(), before);
  // 직접 열면 바뀌기 전의 이 컴퓨터 사본을 남긴다.
  assert.equal((await partial.sync.takeover()).state, 'ok');
  assert.equal(await partial.open(), 'ok');
  const backups = path.join(partial.root, 'data-backups');
  assert.ok(fs.existsSync(path.join(backups, fs.readdirSync(backups)[0], 'projects', 'b.json')));
});

test('첨부를 쓴 흔적이 있거나 지원서가 이 컴퓨터보다 적으면 기다리되 직접 열 수 있다', async t => {
  const cases = [
    { lock: { id: 'other', filesHash: 'x' } },
    { local: { 'files/p/a.pdf': 'x' } },
    { local: { 'projects/b.json': project('b') } },
  ];
  for (const options of cases) {
    const s = setup(t, options);
    const before = s.tree();
    assert.deepEqual([(await s.open()).reason, s.tree()], ['files', before]);
    assert.equal((await s.sync.takeover()).state, 'ok');
    assert.equal(await s.open(), 'ok');
  }
  const marked = setup(t);
  await storage.mark(marked.drive);
  assert.equal((await marked.open()).reason, 'files');
});

test('지원서 폴더가 없으면 Drive에 아무것도 만들지 않고 이 컴퓨터 사본으로 나갈 수 있다', async t => {
  for (const local of [{ 'projects/b.json': project('b') }, null]) {
    const s = setup(t, { dirs: [], local });
    const info = await s.open();
    assert.deepEqual([info.reason, info.localCopy], ['projects', !!local]);
    assert.equal((await s.sync.takeover()).state, 'waiting');
    if (!local) await assert.rejects(s.sync.disconnect(true));
    await s.sync.disconnect(true, !local);
    assert.equal(s.current(), s.localDir);
    assert.deepEqual(s.tree(), []);
    assert.deepEqual(fs.readdirSync(path.join(s.localDir, 'projects')), local ? ['b.json'] : []);
    assert.equal(await s.open(), 'ok');
  }
});
