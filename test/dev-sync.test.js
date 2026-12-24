'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { repository } = require('../dev/sync');

// 실제 개발 폴더나 GitHub에 접근하지 않고 로컬에 두 저장소를 만든다.
function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'jasoseorab dev '));
  t.after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 3 }));
  const source = path.join(root, 'remote'), app = path.join(root, 'local');
  const git = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=Test',
    '-c', 'user.email=test@example.org', '-c', 'commit.gpgSign=false', ...args],
  { cwd, windowsHide: true, encoding: 'utf8', stdio: 'pipe' }).trim();
  function publish(file, text) {
    fs.writeFileSync(path.join(source, file), text);
    git(source, 'add', '-f', file);
    git(source, 'commit', '-qm', text);
  }
  git(root, 'init', '-q', '-b', 'main', source);
  fs.mkdirSync(path.join(source, 'public'));
  fs.mkdirSync(path.join(source, 'dev'));
  for (const file of ['dev/launch.ps1', 'dev/server.js', 'public/index.html']) fs.writeFileSync(path.join(source, file), '');
  fs.writeFileSync(path.join(source, '.gitignore'), 'config.json\ndata-dev/\n');
  git(source, 'add', '.');
  publish('server.js', 'one');
  git(root, 'clone', '-q', source, app);
  const remote = 'https://github.com/baggychani/Jasoseo.git';
  git(app, 'remote', 'set-url', 'origin', remote);
  git(app, 'config', 'url.' + source.replaceAll('\\', '/') + '.insteadOf', remote);
  publish('server.js', 'two');
  return { app, source, publish, git: (...args) => git(app, ...args), ...repository(app),
    read: file => fs.readFileSync(path.join(app, file), 'utf8'),
    write: (file, text) => fs.writeFileSync(path.join(app, file), text) };
}

test('개발판은 깨끗한 main만 최신화하며 개인 설정과 진행 중인 Git 작업을 보호한다', t => {
  const { sync, describe, git, publish, read, write } = fixture(t);
  write('config.json', 'personal');
  write('.git/MERGE_HEAD', git('rev-parse', 'HEAD') + '\n');
  assert.equal(sync(), 'blocked');
  assert.equal(read('server.js'), 'one');
  git('merge', '--quit');
  assert.equal(describe(sync()), 'main 최신');
  assert.equal(read('server.js'), 'two');
  assert.equal(read('config.json'), 'personal');
  publish('config.json', 'remote');
  assert.equal(sync(), 'blocked');
  assert.equal(read('config.json'), 'personal');
});

test('커밋 전 변경, 새 파일, 다른 브랜치가 있으면 원격 변경 수만 표시한다', t => {
  const { sync, describe, git, write, read } = fixture(t);
  git('switch', '-qc', 'feature');
  assert.equal(describe(sync()), '다른 브랜치 · 원격 변경 1건');
  assert.equal(read('server.js'), 'one');
  git('switch', '-q', 'main');
  write('draft.txt', 'untracked');
  assert.equal(describe(sync()), '로컬 수정 있음 · 원격 변경 1건');
  assert.equal(read('server.js'), 'one');
  git('add', 'draft.txt');
  assert.equal(describe(sync()), '로컬 수정 있음 · 원격 변경 1건');
  write('server.js', 'local');
  assert.equal(describe(sync()), '로컬 수정 있음 · 원격 변경 1건');
  assert.equal(read('server.js'), 'local');
  assert.equal(read('draft.txt'), 'untracked');
});

test('이력이 갈라지거나 원격에 연결하지 못하면 현재 로컬 커밋을 유지한다', t => {
  const { sync, describe, git, write, read, source } = fixture(t);
  write('server.js', 'local');
  git('commit', '-qam', 'local');
  const head = git('rev-parse', 'HEAD');
  assert.equal(describe(sync()), '로컬 커밋 1건 · 원격 변경 1건');
  fs.renameSync(source, source + '-offline');
  assert.match(describe(sync()), /원격 확인 실패/);
  git('remote', 'set-url', 'origin', 'unrelated');
  assert.equal(sync(), 'local');
  assert.equal(git('rev-parse', 'HEAD'), head);
  assert.equal(read('server.js'), 'local');
});
