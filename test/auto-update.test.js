'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { latestTag, releaseStore, createUpdater } = require('../auto-update');

test('GitHub의 최신 정식 릴리스만 선택하고 없거나 접속하지 못하면 구분한다', async () => {
  const latest = (changes = {}) => latestTag(async url => {
    assert.equal(url, 'https://api.github.com/repositories/1478845850/releases/latest');
    return Response.json({ tag_name: 'v2', draft: false, prerelease: false, ...changes });
  });
  assert.equal(await latest(), 'v2');
  assert.equal(await latest({ draft: true }), null);
  assert.equal(await latest({ prerelease: true }), null);
  assert.equal(await latestTag(async () => new Response(null, { status: 404 })), null);
  await assert.rejects(latestTag(async () => new Response(null, { status: 403 })), /403/);
});

test('여러 창과 마지막 저장을 기다리고, 끊긴 창은 만료시키며 한 번만 재시작한다', async () => {
  let now = 0, offline = true;
  const restarts = [];
  const updater = createUpdater({
    now: () => now, log() {}, restart: job => restarts.push(job),
    latest: async () => { if (offline) throw new Error('offline'); return 'v2'; },
    store: { prepare: async tag => ({ tag }) },
  });
  await updater.check();
  now += 20000;
  updater.tick();
  assert.deepEqual(restarts, []);
  offline = false;
  await updater.check();
  assert.equal(updater.presence('one').pending, 'v2');
  updater.presence('two');
  updater.presence('one', true);
  for (let i = 0; i < 17; i++) { now += 10000; updater.tick(); }
  updater.activity();
  now += 10000;
  updater.presence('three');
  updater.presence('three', true);
  now += 9000;
  updater.tick();
  updater.activity();
  now += 9000;
  updater.tick();
  assert.deepEqual(restarts, []);
  now += 1000;
  updater.tick();
  updater.tick();
  assert.deepEqual(restarts, [{ tag: 'v2' }]);
});

test('창을 열면 바로 확인하되 자주 묻지 않고, 다른 창이 없을 때만 바로 설치한다', async () => {
  let now = 0, calls = 0, tag = null;
  const restarts = [];
  const create = failure => createUpdater({
    now: () => now, log() {}, restart: job => restarts.push(job.tag), failure,
    latest: async () => { calls++; return tag; }, store: { prepare: async t => ({ tag: t }) },
  });
  const settle = () => new Promise(resolve => setImmediate(resolve));
  const updater = create();
  assert.deepEqual(updater.presence('a'), { pending: null, checking: true, failed: null });
  assert.match(updater.apply('a'), /준비/);
  await settle();
  for (const id of ['b', 'c', 'd']) { updater.presence(id); updater.presence(id, true); }
  assert.equal(calls, 1);
  tag = 'v3';
  now += 180000;
  updater.presence('a');
  assert.equal(calls, 1);
  updater.presence('b');
  await settle();
  assert.equal(calls, 2);
  assert.equal(updater.presence('b').pending, 'v3');
  assert.match(updater.apply('b'), /다른 자소서랍 창/);
  updater.presence('a', true);
  assert.equal(updater.apply('b'), null);
  assert.match(updater.apply('b'), /준비/);
  assert.deepEqual(restarts, ['v3']);

  // 방금 실패한 버전은 창을 닫아도 되풀이하지 않지만, 직접 누르면 다시 시도한다.
  const retry = create({ tag: 'v3', error: '이유' });
  retry.presence('a');
  await settle();
  assert.equal(retry.presence('a').failed, '이유');
  retry.presence('a', true);
  now += 20000;
  retry.tick();
  assert.equal(restarts.length, 1);
  assert.equal(retry.apply('a'), null);
  assert.equal(restarts.length, 2);
});

test('절전에서 깨어난 직후에는 열려 있던 창을 닫힌 것으로 보지 않는다', async () => {
  let now = 0;
  const restarts = [];
  const updater = createUpdater({
    now: () => now, log() {}, restart: job => restarts.push(job.tag),
    latest: async () => 'v2', store: { prepare: async tag => ({ tag }) },
  });
  updater.presence('a');
  await new Promise(resolve => setImmediate(resolve));
  updater.tick();
  now += 8 * 3600 * 1000;
  for (let i = 0; i < 10; i++, now += 2000) updater.tick();
  assert.deepEqual(restarts, []);
  updater.presence('a');
  // 정말로 사라진 창은 평소대로 3분 뒤에 잊는다.
  for (let i = 0; i < 100; i++, now += 2000) updater.tick();
  assert.deepEqual(restarts, ['v2']);
});

// 네트워크에 접속하지 않고 실제 Git으로 원격 릴리스와 별도의 설치본을 만든다.
async function fixture(t, name = 'Jasoseo') {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'jasoseorab update '));
  t.after(() => fs.rm(root, { recursive: true, force: true, maxRetries: 3 }));
  const source = path.join(root, 'remote');
  const app = path.join(root, 'app');
  const url = name => `https://github.com/baggychani/${name}.git`, remote = url('Jasoseo');
  const git = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.org',
    '-c', 'commit.gpgSign=false', '-c', 'tag.gpgSign=false', ...args],
  { cwd, windowsHide: true, encoding: 'utf8', stdio: 'pipe' }).trim();
  const publish = async (tag, file = 'server.js') => {
    await fs.writeFile(path.join(source, file), tag);
    git(source, 'add', '-f', file);
    git(source, 'commit', '-qm', tag);
    git(source, 'tag', '-a', tag, '-m', tag);
  };
  git(root, 'init', '-q', '-b', 'main', source);
  await fs.mkdir(path.join(source, 'public'));
  for (const file of ['public/index.html', 'keep-alive.ps1', 'auto-update.js', 'data-files.js']) {
    await fs.writeFile(path.join(source, file), '');
  }
  await fs.writeFile(path.join(source, '.gitignore'), 'data/\nconfig.json\nlogs/\n');
  git(source, 'add', '.');
  await publish('v1');
  git(root, 'clone', '-q', source, app);
  git(app, 'remote', 'set-url', 'origin', remote);
  // name: 지금 저장소 이름. 다른 이름은 없는 저장소로 만든다.
  for (const each of ['Jasoseorab', 'Jasoseo']) {
    git(app, 'config', 'url.' + (each === name ? source : path.join(root, 'none-' + each)).replaceAll('\\', '/') + '.insteadOf', url(each));
  }
  await publish('v2');
  return { store: releaseStore(app), app, publish, git: (...args) => git(app, ...args) };
}

test('태그까지만 적용하고 개인 파일, 설정과 로컬 태그를 보존하며 이전 버전으로 돌아가지 않는다', async t => {
  const { app, store, publish, git } = await fixture(t);
  await publish('future');
  await fs.mkdir(path.join(app, 'data'));
  await fs.writeFile(path.join(app, 'data', 'draft'), '작성 중');
  await fs.writeFile(path.join(app, 'config.json'), '{}');
  const read = file => fs.readFile(path.join(app, file), 'utf8');
  const job = await store.prepare('v2');
  assert.equal(await read('server.js'), 'v1');
  await store.apply(job);
  assert.equal(await read('server.js'), 'v2');
  assert.equal(await read('data/draft'), '작성 중');
  assert.equal(await read('config.json'), '{}');
  assert.equal(git('tag'), 'v1');
  assert.equal(await store.prepare('v2'), null);
  assert.equal(await store.prepare('v1'), null);
});

test('변경된 작업 폴더, 개인 설정을 포함한 릴리스, 잘못된 태그와 다른 브랜치를 거부한다', async t => {
  const { app, store, publish, git } = await fixture(t);
  await assert.rejects(store.prepare('v2:main'), /태그/);
  await publish('bad', 'config.json');
  await assert.rejects(store.prepare('bad'), /파일 구성/);
  const job = await store.prepare('v2');
  await fs.writeFile(path.join(app, 'server.js'), '내 작업');
  await assert.rejects(store.apply(job), /로컬 변경/);
  await assert.rejects(store.prepare('v2'), /로컬 변경/);
  assert.equal(await fs.readFile(path.join(app, 'server.js'), 'utf8'), '내 작업');
  git('switch', '-c', 'dev');
  await assert.rejects(store.prepare('v2'), /main/);
});

test('저장소 이름을 바꾼 뒤에도 옛 주소나 새 주소로 설치한 PC가 업데이트를 받는다', async t => {
  const { store, git } = await fixture(t, 'Jasoseorab');
  assert.equal((await store.prepare('v2')).tag, 'v2');
  git('remote', 'set-url', 'origin', 'https://github.com/baggychani/Jasoseorab');
  assert.equal((await store.prepare('v2')).tag, 'v2');
  for (const other of ['https://github.com/someone/Jasoseorab.git', 'https://github.com/baggychani/Jasoseorab2.git', 'http://github.com/baggychani/Jasoseorab.git']) {
    git('remote', 'set-url', 'origin', other);
    await assert.rejects(store.prepare('v2'), /공식 저장소/);
  }
});
