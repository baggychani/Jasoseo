'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { pruneBackups } = require('../device-sync');
const { OPEN_EXT } = require('../attachment-store');
const { logTime } = require('../data-files');

test('자동 백업은 최근 5개와 30일 안의 것을 남기고, 직접 만든 폴더는 건드리지 않는다', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'jasoseorap-backups-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const now = Date.UTC(2026, 11, 18);
  const name = (label, daysAgo, i) =>
    `${label}-${new Date(now - daysAgo * 86400000).toISOString().replace(/[:.]/g, '-')}-id${i}`;
  const old = [100, 90, 80, 70, 60, 50, 40].map((d, i) => name('before-sync', d, i));
  const recent = [10, 5].map((d, i) => name('before-sync', d, 'r' + i));
  const other = [name('sync-folder-before', 200, 'x'), 'data-로컬백업-20261201', 'before-sync-메모'];
  for (const n of [...old, ...recent, ...other]) await fs.mkdir(path.join(dir, n));
  assert.equal(await pruneBackups(dir, 'before-sync', undefined, now), 4);
  const left = new Set(await fs.readdir(dir));
  for (const n of [...recent, ...other, ...old.slice(-3)]) assert.ok(left.has(n), n);
  for (const n of old.slice(0, 4)) assert.ok(!left.has(n), n);
  // 최근 5개 안이면 오래돼도 남긴다
  assert.equal(await pruneBackups(dir, 'sync-folder-before', undefined, now), 0);
});

test('열기는 스스로 실행되지 않는 형식만 바로 연다', () => {
  for (const f of ['성적표.pdf', 'a.HWP', '사진.jpeg', '자소서.docx', '증명.zip']) assert.ok(OPEN_EXT.test(f), f);
  for (const f of ['a.exe', 'b.chm', 'c.msc', 'd.iso', 'e.xll', 'f.docm', 'g.xlsm', 'h.html', 'i.svg', 'j.lnk', '확장자없음'])
    assert.ok(!OPEN_EXT.test(f), f);
});

test('로그 시각은 이 컴퓨터 시간대와 시차를 함께 적는다', () => {
  const s = logTime(new Date(Date.UTC(2026, 11, 17, 19, 23, 10, 5)));
  assert.match(s, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}[+-]\d{2}:\d{2}$/);
  assert.equal(new Date(s).getTime(), Date.UTC(2026, 11, 17, 19, 23, 10, 5));
});

test('이미 지운 지원서를 또 지우면 내부 경로 대신 404와 한국어 안내를 보낸다', async t => {
  const { startServer } = require('../test-support/server');
  const { api } = await startServer(t);
  const project = await api('POST', '/projects', { name: '지원서 D', questions: [{ content: '본문' }] });
  await api('DELETE', `/projects/${project.id}`);
  await assert.rejects(api('DELETE', `/projects/${project.id}`), e => {
    assert.equal(e.status, 404);
    assert.doesNotMatch(e.message, /ENOENT|[\\/]/);
    return true;
  });
});

test('ChatGPT 로그인 정보는 예전 문서 폴더 위치에서 이 컴퓨터 전용 폴더로 옮긴다', async t => {
  const { createChatGPT } = require('../chatgpt');
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'jasoseorap-gpt-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const legacy = path.join(root, 'code'), dir = path.join(root, 'local', 'Jasoseorap');
  await fs.mkdir(legacy);
  await fs.writeFile(path.join(legacy, 'chatgpt.json'), JSON.stringify({ hostId: 'urn:uuid:00000000-0000-0000-0000-000000000000', marker: '가상' }));
  createChatGPT({ dir, legacyDir: legacy, appName: 'test' });
  await assert.rejects(fs.stat(path.join(legacy, 'chatgpt.json')));
  const moved = JSON.parse(await fs.readFile(path.join(dir, 'chatgpt.json'), 'utf8'));
  assert.equal(moved.marker, '가상');
  assert.equal(moved.hostId, 'urn:uuid:00000000-0000-0000-0000-000000000000');
});

test('엑셀로 내보낼 때 수식처럼 시작하는 값은 글자로 남긴다', () => {
  const src = require('node:fs').readFileSync(require.resolve('../public/specs.js'), 'utf8');
  const body = src.match(/const cell = \(v\) => \{[\s\S]*?\n  \};/)[0];
  const cell = new Function(body + '\nreturn cell;')();
  assert.equal(cell('=HYPERLINK("x")'), `"'=HYPERLINK(""x"")"`);
  assert.equal(cell('+1'), "'+1");
  assert.equal(cell('@SUM(A1)'), "'@SUM(A1)");
  assert.equal(cell('-3+2'), "'-3+2");
  assert.equal(cell('TOEIC 900'), 'TOEIC 900');
  assert.equal(cell(null), '');
});
