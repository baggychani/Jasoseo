'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { recovery, ADOPTING } = require('../update-recovery');
const { claimData, cleanOldName } = require('../old-name');
const storage = require('../sync-storage');
const { createDeviceLock } = require('../sync-lock');
const { manifest, assetName } = require('../setup-update');

const put = (file, text = '') => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };
const read = file => fs.readFileSync(file, 'utf8');

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'jasoseorab old '));
  t.after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 3 }));
  const app = path.join(root, 'Programs', 'Jasoseorab'), data = path.join(root, 'Jasoseorab');
  const oldApp = path.join(root, 'Programs', 'Jasoseol'), oldData = path.join(root, 'Jasoseol');
  put(path.join(oldApp, 'installed.json'), '{"version":"1.4.0"}');
  put(path.join(oldApp, 'server.js'));
  put(path.join(oldData, 'config.json'), '{"machineId":"m1"}');
  put(path.join(oldData, 'chatgpt.json'), '{"token":"가상"}');
  put(path.join(oldData, 'data', 'projects', 'a.json'), '첫 글');
  put(path.join(oldData, 'data', 'files', 'a', '증빙 서류.pdf'), '첨부');
  put(path.join(oldData, 'updates', 'v1.5.0-Jasoseol-Setup.exe'), '설치 파일');
  return { app, data, oldApp, oldData, store: recovery(app, data, 'v1.5.0', oldData) };
}

test('글과 설정을 새 폴더로 복사하고, 새 프로그램이 켜지기 전에 다시 설치하면 최신 글로 다시 채운다', t => {
  const { data, oldData, store } = fixture(t);
  put(path.join(data, 'chatgpt.json'), '{}'); // 저장소에서 직접 켜서 먼저 생긴 폴더
  store.adopt();
  assert.equal(read(path.join(data, 'data', 'projects', 'a.json')), '첫 글');
  assert.equal(read(path.join(data, 'data', 'files', 'a', '증빙 서류.pdf')), '첨부');
  assert.equal(read(path.join(data, 'chatgpt.json')), '{"token":"가상"}');
  assert.equal(fs.existsSync(path.join(data, 'updates')), false);
  assert.equal(read(path.join(oldData, 'data', 'projects', 'a.json')), '첫 글');

  // 설치가 도중에 끊겨 옛 프로그램으로 더 쓴 경우
  put(path.join(oldData, 'data', 'projects', 'a.json'), '고친 글');
  store.adopt();
  assert.equal(read(path.join(data, 'data', 'projects', 'a.json')), '고친 글');

  // 새 프로그램이 켜진 뒤에는 옛 자료로 덮지 않는다.
  claimData(data);
  put(path.join(data, 'data', 'projects', 'a.json'), '새 프로그램에서 쓴 글');
  store.adopt();
  store.abandon();
  assert.equal(read(path.join(data, 'data', 'projects', 'a.json')), '새 프로그램에서 쓴 글');
});

test('설치에 실패하면 복사본만 지우고 옛 프로그램에 이유를 남긴다', t => {
  const { data, oldData, store } = fixture(t);
  store.adopt();
  store.abandon();
  assert.deepEqual(fs.readdirSync(data), []);
  assert.equal(read(path.join(oldData, 'data', 'projects', 'a.json')), '첫 글');
  assert.equal(JSON.parse(read(path.join(oldData, 'update-failure.json'))).tag, 'v1.5.0');
});

test('새 프로그램이 켜지면 옛 폴더를 없애고 옛 자료는 백업으로 남긴다', async t => {
  const { app, data, oldApp, oldData, store } = fixture(t);
  store.adopt();
  claimData(data);
  const pins = [];
  await cleanOldName({ app, data, log() {}, pins: async dir => { pins.push(dir); throw new Error('시험'); } });
  assert.deepEqual(pins, [app]);
  assert.ok(fs.existsSync(oldApp) && fs.existsSync(oldData));
  await cleanOldName({ app, data, log() {}, pins: async () => {} });
  assert.equal(fs.existsSync(oldApp) || fs.existsSync(oldData), false);
  const [kept] = fs.readdirSync(path.join(data, 'data-backups'));
  assert.match(kept, /^before-rename-/);
  assert.deepEqual(fs.readdirSync(path.join(data, 'data-backups', kept)).sort(), ['config.json', 'data']);
  assert.equal(read(path.join(data, 'data', 'projects', 'a.json')), '첫 글');
  await cleanOldName({ app, data, log() {}, pins: async dir => pins.push(dir) });
  assert.equal(pins.length, 1);
});

test('설치본이 아닌 같은 이름의 폴더는 지우지 않는다', async t => {
  const { app, data, oldApp, oldData } = fixture(t);
  fs.rmSync(path.join(oldApp, 'installed.json'));
  put(path.join(data, 'config.json'), '{"machineId":"another"}');
  await cleanOldName({ app, data, log() {}, pins: async () => {} });
  assert.equal(fs.existsSync(oldApp), true);
  assert.equal(read(path.join(oldData, 'data', 'projects', 'a.json')), '첫 글');
});

test('옛 잠금이 있으면 전환 전까지 같은 파일을 쓰고 두 잠금이 겹치면 덮어쓰지 않는다', async t => {
  const { oldData } = fixture(t);
  const dir = path.join(oldData, 'data');
  const lock = createDeviceLock({ id: 'm1', name: '시험' });
  put(path.join(dir, 'jasoseol.lock'), JSON.stringify({ id: 'm1', held: false, at: 1 }));
  lock.writeLock({ held: true }, dir);
  assert.equal(lock.readLock(dir).held, true);
  put(path.join(dir, 'jasoseorab.lock'), JSON.stringify({ id: 'm2', name: '노트북', held: true, at: 1 }));
  assert.throws(() => lock.readLock(dir), { status: 409 });
  assert.throws(() => lock.requireOwner(dir), { status: 409 });
  assert.throws(() => lock.writeLock({ held: true }, dir), { status: 409 });
  assert.equal(JSON.parse(read(path.join(dir, 'jasoseorab.lock'))).id, 'm2');

  const shared = path.join(oldData, 'shared');
  for (const name of ['projects', 'files']) fs.mkdirSync(path.join(shared, name), { recursive: true });
  put(path.join(shared, 'jasoseorab.storage.json'), '{"app":"Jasoseorab","version":1,"id":"x"}');
  assert.equal((await storage.inspect(shared, { destination: true })).marker.id, 'x');
  assert.equal(storage.targetPath(shared), shared);
});

test('설치 파일과 서명에 같은 버전의 자소서랍 파일명을 쓴다', () => {
  assert.equal(assetName('v1.5.0'), 'Jasoseorab-Setup-1.5.0.exe');
  assert.match(String(manifest('v1.5.0', 3, 'abc')), /\nJasoseorab-Setup-1\.5\.0\.exe\n/);
});
