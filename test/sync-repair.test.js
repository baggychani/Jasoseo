'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createDeviceSync } = require('../device-sync');
const oldVersion = require('../test-support/sync-lock-1.4.0');
const storage = require('../sync-storage');

const [LOCK, OLD] = storage.LOCKS, [MARKER, OLD_MARKER] = storage.MARKERS;
const project = text => JSON.stringify({ id: 'p', questions: [{ id: 'q', content: text }] });

function setup(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'jasoseorab-repair-'));
  const drive = path.join(root, 'My Drive', '자소서데이터');
  const file = name => path.join(drive, name);
  for (const dir of ['projects', 'history', 'files', 'backups', 'trash']) fs.mkdirSync(file(dir), { recursive: true });
  fs.writeFileSync(file('projects/p.json'), project('처음'));
  fs.writeFileSync(file(OLD_MARKER), JSON.stringify({ app: 'Jasoseol', version: 1, id: 'folder' }));
  fs.writeFileSync(file(OLD), JSON.stringify({ id: 'other', name: '집', at: 1, held: false }));
  const all = [];
  function pc(id) {
    const home = path.join(root, id), localDir = path.join(home, 'data');
    fs.mkdirSync(home, { recursive: true });
    let current = drive;
    const sync = createDeviceSync({ machineId: id, connected: true, currentDir: () => current, localDir,
      backupsDir: path.join(home, 'data-backups'), commitDir: dir => { current = dir || localDir; }, log() {} });
    all.push(sync);
    const save = text => sync.withData(true, () => sync.write(() => fs.writeFileSync(path.join(current, 'projects/p.json'), project(text))));
    const state = () => sync.withData(true, async () => 'ok').catch(e => e.data?.sync?.state || Promise.reject(e));
    return { sync, save, state, home, localDir, current: () => current };
  }
  t.after(() => { all.forEach(s => s.dispose()); fs.rmSync(root, { recursive: true, force: true, maxRetries: 3 }); });
  const read = (dir = drive) => fs.readFileSync(path.join(dir, 'projects/p.json'), 'utf8');
  return { drive, file, pc, read, get: name => JSON.parse(fs.readFileSync(file(name))) };
}

test('이름을 바꾼 폴더는 1.4.0 이하에서 열기·저장·직접 인수가 모두 막힌다', async t => {
  const s = setup(t), me = s.pc('me');
  const old = oldVersion.createDeviceLock({ id: 'old', name: '옛 버전' });
  await me.save('새 글');
  assert.equal((await old.claim(s.drive)).state, 'busy');
  await me.sync.drain();
  assert.ok(storage.isRetired(s.drive));
  const before = fs.readFileSync(s.file(OLD));
  for (const step of [() => old.claim(s.drive), () => old.claim(s.drive, true), async () => old.requireOwner(s.drive), async () => old.readLock(s.drive)]) {
    await assert.rejects(step(), { status: 409 });
  }
  assert.deepEqual(fs.readFileSync(s.file(OLD)), before);
  assert.equal(s.read(), project('새 글'));
  // 막는 표시가 사라지면 다음에 쓰기 전에 다시 만든다.
  fs.unlinkSync(s.file(OLD));
  await me.save('더 쓴 글');
  await assert.rejects(old.claim(s.drive, true), { status: 409 });
});

test('처음 바꾸기 직전의 전체 사본을 한 번만 남긴다', async t => {
  const s = setup(t), me = s.pc('me');
  await me.save('바꾸기 전 글');
  await me.sync.drain();
  await me.save('나중 글');
  await me.sync.drain();
  const kept = fs.readdirSync(path.join(me.home, 'data-backups')).filter(name => name.startsWith('before-sync-upgrade-'));
  assert.equal(kept.length, 1);
  assert.equal(s.read(path.join(me.home, 'data-backups', kept[0])), project('바꾸기 전 글'));
});

test('이 컴퓨터가 이미 넘긴 옛 표시가 되돌아오면 저절로 다시 막고, 다른 기기가 새로 쓴 표시면 멈춘다', async t => {
  const s = setup(t), me = s.pc('me');
  await me.save('글');
  const mine = fs.readFileSync(s.file(OLD));
  await me.sync.drain();
  for (const bytes of [mine, Buffer.from(JSON.stringify({ id: 'other', name: '집', at: 1, held: false }))]) {
    fs.writeFileSync(s.file(OLD), bytes);
    assert.equal(await me.state(), 'ok');
    assert.ok(storage.isRetired(s.drive));
    await me.sync.drain();
  }
  const fresh = JSON.stringify({ id: 'other', name: '집', at: Date.now(), held: true });
  fs.writeFileSync(s.file(OLD), fresh);
  assert.equal(await me.state(), 'conflict');
  assert.equal(fs.readFileSync(s.file(OLD), 'utf8'), fresh);
});

const breakages = {
  '되살아난 옛 표시': s => fs.writeFileSync(s.file(OLD), JSON.stringify({ id: 'third', name: '학교', at: 5, held: false })),
  '충돌 사본': s => fs.copyFileSync(s.file(LOCK), s.file('jasoseorab (1).lock')),
  '식별 파일 사본': s => fs.writeFileSync(s.file('jasoseorab.storage (1).json'), JSON.stringify({ app: 'Jasoseorab', version: 1, id: 'stranger' })),
  '사라진 표시': s => fs.unlinkSync(s.file(LOCK)),
  '모두 사라짐': s => { for (const name of [LOCK, OLD, MARKER]) fs.unlinkSync(s.file(name)); },
  '깨진 표시': s => fs.writeFileSync(s.file(LOCK), ''),
  '깨진 식별 파일': s => fs.writeFileSync(s.file(MARKER), '{'),
};

test('꼬인 폴더는 확인한 목록 그대로일 때만 정리하고, 자료는 그대로 둔 채 다시 열린다', async t => {
  for (const [name, damage] of Object.entries(breakages)) {
    const s = setup(t), me = s.pc('me');
    await me.save('지킬 글');
    await me.sync.drain();
    damage(s);
    assert.equal(await me.state(), 'conflict', name);
    const { token, files } = await me.sync.conflictFiles();
    assert.ok(files.every(f => f.name !== OLD || name === '되살아난 옛 표시'), name);
    const extra = s.file('jasoseorab (9).lock');
    fs.writeFileSync(extra, '{}');
    await assert.rejects(me.sync.repairConflict(undefined, token), { status: 409 });
    fs.unlinkSync(extra);
    const originals = files.map(f => [f.name, fs.readFileSync(s.file(f.name))]);
    await me.sync.repairConflict(undefined, token);
    assert.deepEqual(fs.readdirSync(s.drive).filter(f => /lock|storage/.test(f)).sort(), [OLD, LOCK, MARKER].sort(), name);
    assert.ok(storage.isRetired(s.drive), name);
    assert.equal(s.get(MARKER).id, 'folder', name);
    const backups = path.join(me.home, 'data-backups');
    const kept = fs.readdirSync(backups).find(f => f.startsWith('before-sync-repair-'));
    for (const [file, bytes] of originals) assert.deepEqual(fs.readFileSync(path.join(backups, kept, file)), bytes, name);
    assert.equal(s.read(), project('지킬 글'));
    assert.equal(await me.state(), 'ok', name);
    await me.save('이어 쓴 글');
    await me.sync.drain();
    assert.equal(await s.pc('second').state(), 'ok', name);
  }
});

test('정리해도 다른 컴퓨터가 쓰는 중이면 그 표시를 남기고, 자료가 덜 내려왔으면 기다린다', async t => {
  const busy = setup(t), a = busy.pc('me');
  await a.save('글');
  await a.sync.drain();
  fs.writeFileSync(busy.file('jasoseorab (1).lock'), JSON.stringify({ id: 'other', name: '집', at: Date.now() - 1000, held: true }));
  await a.sync.repairConflict(undefined, (await a.sync.conflictFiles()).token);
  assert.equal(await a.state(), 'busy');
  assert.equal(busy.get(LOCK).id, 'other');

  const late = setup(t), b = late.pc('me');
  await b.save('글');
  await b.sync.drain();
  fs.unlinkSync(late.file(LOCK));
  fs.writeFileSync(late.file('projects/p.json'), project('예전 글'));
  await b.sync.repairConflict(undefined, (await b.sync.conflictFiles()).token);
  assert.equal(await b.state(), 'waiting');
  assert.equal(late.read(b.localDir), project('글'));
});

test('꼬인 채로 연결을 끊으면 폴더에는 아무것도 쓰지 않고, 나중에 정리한 뒤 다시 연결할 수 있다', async t => {
  const s = setup(t), me = s.pc('me');
  await me.save('마지막 글');
  await me.sync.drain();
  breakages['충돌 사본'](s);
  assert.equal(await me.state(), 'conflict');
  assert.equal(me.sync.info().localCopy, true);
  const tree = () => fs.readdirSync(s.drive, { recursive: true, withFileTypes: true }).filter(e => e.isFile())
    .map(e => [e.name, fs.readFileSync(path.join(e.parentPath, e.name), 'utf8')]).sort();
  const before = tree();
  await assert.rejects(me.sync.disconnect(false), { status: 409 });
  await me.sync.disconnect(true);
  assert.deepEqual(tree(), before);
  assert.equal(me.current(), me.localDir);
  await me.save('혼자 쓴 글');
  assert.deepEqual(tree(), before);
  await assert.rejects(me.sync.preview(s.drive), e => e.data.syncConflict);
  await me.sync.repairConflict(s.drive, (await me.sync.conflictFiles(s.drive)).token);
  const preview = await me.sync.preview(s.drive);
  await me.sync.connect({ path: s.drive, use: 'here', overwrite: true, preview: preview.preview });
  assert.equal(s.read(), project('혼자 쓴 글'));
});

test('전환 중 어느 파일 작업에서 꺼져도 다시 열리고 글이 남는다', async t => {
  const code = `
    const fs = require('node:fs'), { createDeviceSync } = require('./device-sync');
    const [drive, localDir, backupsDir, stop] = process.argv.slice(1);
    const sync = createDeviceSync({ machineId: 'me', connected: true, currentDir: () => drive, localDir, backupsDir, commitDir() {}, log() {} });
    sync.withData(true, async () => {}).then(() => {
      let n = 0;
      for (const target of [fs, fs.promises]) for (const name of Object.keys(target)) {
        if (!/^(writeFile|rename|unlink|rm|mkdir|copyFile|open|utimes|mkdtemp)(Sync)?$/.test(name)) continue;
        const real = target[name];
        target[name] = function (...args) { if (++n === Number(stop)) process.exit(9); return real.apply(this, args); };
      }
      return sync.drain();
    }).then(() => process.exit(0));`;
  for (let stop = 1, status = 9; status === 9; stop++) {
    const s = setup(t), home = path.join(s.drive, '..', '..', 'me');
    fs.mkdirSync(home);
    ({ status } = spawnSync(process.execPath, ['-e', code, s.drive, path.join(home, 'data'), path.join(home, 'data-backups'), String(stop)],
      { cwd: path.join(__dirname, '..'), windowsHide: true }));
    assert.ok(status === 9 || status === 0, String(status));
    const me = s.pc('me');
    assert.equal(await me.state(), 'ok', `${stop}번째 작업`);
    assert.equal(s.read(), project('처음'));
  }
});
