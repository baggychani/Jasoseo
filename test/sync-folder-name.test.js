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

const project = text => JSON.stringify({ id: 'p', questions: [{ id: 'q', content: text }] });

function setup(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'jasoseorab-folder-'));
  const parent = path.join(root, 'My Drive');
  const old = path.join(parent, storage.OLD_FOLDER), now = path.join(parent, storage.FOLDER);
  for (const dir of ['projects', 'history', 'files/p', 'backups', 'trash']) fs.mkdirSync(path.join(old, dir), { recursive: true });
  fs.writeFileSync(path.join(old, 'projects/p.json'), project('처음'));
  fs.writeFileSync(path.join(old, 'files/p/증빙.pdf'), 'pdf');
  fs.writeFileSync(path.join(old, storage.MARKERS[1]), JSON.stringify({ app: 'Jasoseol', version: 1, id: 'folder' }));
  fs.writeFileSync(path.join(old, storage.OLD_LOCK), JSON.stringify({ id: 'before', name: '집', at: 1, held: false }));
  const all = [];
  function pc(id, { fail = {}, dir } = {}) {
    const home = path.join(root, id), localDir = path.join(home, 'data'), config = path.join(home, 'config');
    fs.mkdirSync(home, { recursive: true });
    // 실제 앱처럼 설정 파일에서 폴더를 읽는다.
    let current = dir || (fs.existsSync(config) ? fs.readFileSync(config, 'utf8') : old);
    const sync = createDeviceSync({ machineId: id, connected: true, currentDir: () => current, localDir,
      backupsDir: path.join(home, 'data-backups'), log() {},
      commitDir(next) { if (fail.commit) throw new Error('설정 저장 실패'); fs.writeFileSync(config, next || ''); current = next || localDir; } });
    all.push(sync);
    const open = () => sync.withData(true, async () => 'ok').catch(e => e.data?.sync?.state || Promise.reject(e));
    const settle = async () => { const state = await open(); return state === 'reload' ? open() : state; };
    const save = text => sync.withData(true, () => { const at = current; return sync.write(() => fs.writeFileSync(path.join(at, 'projects/p.json'), project(text))); });
    return { sync, open, settle, save, fail, home, localDir, current: () => current,
      backups: label => { try { return fs.readdirSync(path.join(home, 'data-backups')).filter(n => n.startsWith(label)); } catch { return []; } } };
  }
  t.after(() => { all.forEach(s => s.dispose()); fs.rmSync(root, { recursive: true, force: true, maxRetries: 3 }); });
  const read = (dir = now) => fs.readFileSync(path.join(dir, 'projects/p.json'), 'utf8');
  return { root, parent, old, now, pc, read };
}

test('이름을 바꾸면 글과 첨부가 그대로 옮겨지고, 다른 컴퓨터는 같은 폴더를 스스로 찾아간다', async t => {
  const s = setup(t), other = s.pc('other'), me = s.pc('me');
  await other.save('다른 컴퓨터의 글');
  await other.sync.drain();
  await me.save('내 글');
  assert.equal(me.sync.info().renameTo, storage.FOLDER);
  const info = await me.sync.renameFolder();
  assert.deepEqual(fs.readdirSync(s.parent), [storage.FOLDER]);
  assert.equal(info.dir, s.now);
  assert.equal(info.renameTo, null);
  assert.equal(info.previousDir, s.old);
  assert.equal(info.folderId, 'folder');
  assert.equal(s.read(), project('내 글'));
  assert.equal(fs.readFileSync(path.join(s.now, 'files/p/증빙.pdf'), 'utf8'), 'pdf');
  assert.equal(me.backups('before-folder-rename-').length, 1);
  assert.ok(storage.isRetired(s.now));
  await me.save('바꾼 뒤의 글');
  // 이 컴퓨터가 쓰는 동안 다른 컴퓨터는 새 자리에서 차례를 기다린다.
  assert.equal(await other.open(), 'busy');
  assert.equal(other.current(), s.now);
  await me.sync.drain();
  assert.equal(await other.open(), 'reload');
  assert.equal(await other.open(), 'ok');
  assert.equal(other.sync.info().previousDir, s.old);
  await other.save('이어 쓴 글');
  assert.equal(s.read(), project('이어 쓴 글'));
  await other.sync.drain();
  assert.equal(await s.pc('me').settle(), 'ok');
  assert.equal(await s.pc('me').sync.info().previousDir, s.old);
  assert.deepEqual(fs.readdirSync(s.parent), [storage.FOLDER]);
});

test('쓰던 중에 이름이 바뀌어도 막히지 않고, 처리 중인 저장이 옛 폴더를 다시 만들지 않는다', async t => {
  const s = setup(t), me = s.pc('me');
  await me.save('글');
  let finish;
  const slow = me.sync.withData(true, async () => { await new Promise(r => { finish = r; }); });
  await new Promise(r => setImmediate(r));
  while (!finish) await new Promise(r => setTimeout(r, 5));
  fs.renameSync(s.old, s.now);
  assert.equal(await me.open(), 'missing');
  assert.equal(me.current(), s.old);
  finish();
  await slow;
  assert.equal(await me.open(), 'reload');
  assert.equal(await me.settle(), 'ok');
  assert.equal(me.current(), s.now);
  assert.ok(!fs.existsSync(s.old));
});

test('식별 번호가 다르거나 덜 내려온 폴더로는 따라가지 않는다', async t => {
  const s = setup(t), me = s.pc('me');
  await me.save('글');
  await me.sync.drain();
  fs.renameSync(s.old, s.now);
  const marker = path.join(s.now, storage.MARKER), good = fs.readFileSync(marker);
  const refused = async () => { assert.equal(await me.open(), 'missing'); assert.equal(me.current(), s.old); };
  fs.writeFileSync(marker, JSON.stringify({ app: 'Jasoseorab', version: 1, id: 'stranger' }));
  await refused();
  fs.unlinkSync(marker);
  await refused();
  fs.writeFileSync(marker, good);
  fs.renameSync(path.join(s.now, 'projects'), path.join(s.root, 'later'));
  await refused();
  fs.renameSync(path.join(s.root, 'later'), path.join(s.now, 'projects'));
  // 폴더는 왔지만 글이 옛 내용이면 따라간 다음 기다린다.
  fs.writeFileSync(path.join(s.now, 'projects/p.json'), project('예전 글'));
  assert.equal(await me.open(), 'waiting');
  assert.equal(me.current(), s.now);
  assert.equal(s.read(me.localDir), project('글'));
  fs.writeFileSync(path.join(s.now, 'projects/p.json'), project('글'));
  assert.equal(await me.settle(), 'ok');
});

test('식별 번호를 기억하지 않는 1.4.1 이하에서 올라온 컴퓨터는 옛 폴더가 사라졌을 때만, 사본을 남기고 따라간다', async t => {
  const s = setup(t), me = s.pc('me');
  await me.save('글');
  await me.sync.renameFolder();
  await me.sync.drain();
  const late = s.pc('late', { dir: s.old });
  fs.cpSync(s.now, late.localDir, { recursive: true, filter: f => !/\.lock$|storage\.json$/.test(f) });
  fs.mkdirSync(s.old);
  assert.equal(await late.open(), 'waiting');
  assert.equal(late.current(), s.old);
  assert.equal(late.sync.info().twin, s.now);
  fs.rmdirSync(s.old);
  assert.equal(await late.settle(), 'ok');
  assert.equal(late.current(), s.now);
  assert.equal(late.backups('before-open-').length, 1);
  assert.equal(late.sync.info().folderId, 'folder');
});

test('쓰는 중이거나 새 이름이 이미 있거나 실패하면 아무것도 바꾸지 않는다', async t => {
  const s = setup(t), me = s.pc('me'), other = s.pc('other');
  await other.save('쓰는 중');
  await assert.rejects(me.sync.renameFolder(), { status: 423 });
  await other.sync.drain();
  assert.equal(await me.settle(), 'ok');
  fs.mkdirSync(s.now);
  await assert.rejects(me.sync.renameFolder(), /이미/);
  fs.rmdirSync(s.now);
  me.fail.commit = true;
  await assert.rejects(me.sync.renameFolder(), /설정 저장 실패/);
  me.fail.commit = false;
  assert.deepEqual(fs.readdirSync(s.parent), [storage.OLD_FOLDER]);
  assert.equal(await me.settle(), 'ok');
  assert.equal(s.read(s.old), project('쓰는 중'));
  await me.sync.renameFolder();
  assert.equal(s.read(), project('쓰는 중'));
  await assert.rejects(me.sync.renameFolder(), { status: 409 });
});

test('1.4.0 이하는 이름을 바꾼 폴더를 직접 골라도 열거나 쓰지 못한다', async t => {
  const s = setup(t), me = s.pc('me');
  await me.save('글');
  await me.sync.renameFolder();
  await me.sync.drain();
  const old = oldVersion.createDeviceLock({ id: 'old', name: '옛 버전' });
  await assert.rejects(old.claim(s.now, true), { status: 409 });
  assert.equal(s.read(), project('글'));
});

test('새로 연결할 때 옛 폴더가 있으면 그것을 쓰고, 없을 때만 새 이름으로 만든다', t => {
  const s = setup(t), empty = path.join(s.root, 'empty');
  fs.mkdirSync(empty);
  assert.equal(storage.targetPath(empty), path.join(empty, 'Jasoseorab'));
  assert.equal(storage.targetPath(s.parent), s.old);
  fs.mkdirSync(s.now); // 손으로 만든 빈 폴더
  assert.equal(storage.targetPath(s.parent), s.old);
  fs.rmdirSync(s.now);
  fs.renameSync(s.old, s.now);
  assert.equal(storage.targetPath(s.parent), s.now);
  assert.equal(storage.targetPath(s.now), s.now);
});

test('이름을 바꾸는 중 어느 파일 작업에서 꺼져도 다시 열리고 글이 하나로 남는다', async t => {
  const code = `
    const fs = require('node:fs'), { createDeviceSync } = require('./device-sync');
    const [old, home, stop] = process.argv.slice(1), config = home + '/config';
    let current = old;
    const sync = createDeviceSync({ machineId: 'me', connected: true, currentDir: () => current, localDir: home + '/data',
      backupsDir: home + '/data-backups', commitDir(next) { fs.writeFileSync(config + '.tmp', next); fs.renameSync(config + '.tmp', config); current = next; }, log() {} });
    sync.withData(true, async () => {}).then(() => {
      let n = 0;
      for (const target of [fs, fs.promises]) for (const name of Object.keys(target)) {
        if (!/^(writeFile|rename|unlink|rm|mkdir|copyFile|open|utimes|mkdtemp)(Sync)?$/.test(name)) continue;
        const real = target[name];
        target[name] = function (...args) { if (++n === Number(stop)) process.exit(9); return real.apply(this, args); };
      }
      return sync.renameFolder();
    }).then(() => process.exit(0), e => { console.error(e); process.exit(1); });`;
  let steps = 0;
  for (let stop = 1, status = 9; status === 9; stop++) {
    const s = setup(t), home = path.join(s.root, 'me');
    fs.mkdirSync(home);
    const result = spawnSync(process.execPath, ['-e', code, s.old, home, String(stop)], { cwd: path.join(__dirname, '..'), windowsHide: true });
    status = result.status;
    assert.ok(status === 9 || status === 0, String(result.stderr));
    const me = s.pc('me');
    assert.equal(await me.settle(), 'ok', `${stop}번째 작업`);
    assert.equal([s.old, s.now].filter(dir => fs.existsSync(dir)).length, 1);
    assert.equal(s.read(me.current()), project('처음'));
    if (me.current() === s.old) await me.sync.renameFolder();
    assert.equal(s.read(), project('처음'));
    steps = stop;
  }
  assert.ok(steps > 20);
});
