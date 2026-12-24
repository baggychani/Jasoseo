'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { startServer } = require('../test-support/server');
const { today } = require('../data-files');
const storage = require('../sync-storage');
const { createDeviceLock } = require('../sync-lock');

test('복구 요청 한 번으로 목록에 남고, 중복 복구와 같은 ID 충돌에도 양쪽 내용을 보존한다', async t => {
  const { api } = await startServer(t);
  for (const kind of ['spec', 'material']) {
    const route = '/' + kind + 's';
    const item = { id: 'abc', name: '복구', title: '기록' };
    const state = () => api('GET', route + '/state');
    const trash = async () => (await api('GET', '/trash'))[kind + 's'];
    const save = async list => api('PUT', route, { base: (await state()).version, list });
    await save([item]);
    await save([]);
    const entry = { kind, key: (await trash())[0].key };
    const result = kind === 'spec' ? await api('POST', '/trash/restore', entry)
      : (await api('POST', '/trash/restore-batch', { items: [entry] })).restored[0];
    assert.equal(result.version, (await state()).version);
    assert.deepEqual((await state()).list, [item]);
    assert.deepEqual(await trash(), []);
    await api('POST', '/trash/restore', entry);
    assert.deepEqual((await state()).list, [item]);
    await save([]);
    await save([{ ...item, name: '다른 값' }]);
    await assert.rejects(api('POST', '/trash/restore', { kind, key: (await trash())[0].key }), { status: 409 });
    assert.equal((await state()).list[0].name, '다른 값');
    assert.equal((await trash())[0][kind].name, '복구');
  }
});

test('소유 지원서가 없는 파일은 휴지통에서 직접 저장하고 원래 위치 복구는 막는다', async t => {
  const { api, url } = await startServer(t);
  const p = await api('POST', '/projects', { name: '첨부', questions: [] });
  const route = '/projects/' + p.id;
  const response = await fetch(url + '/api' + route + '/files?name=a.txt', { method: 'POST', body: 'abc' });
  assert.ok(response.ok);
  await response.json();
  await api('DELETE', route + '/files/a.txt');
  await api('DELETE', route);
  const trash = await api('GET', '/trash');
  assert.deepEqual(trash.purgedProjects, []);
  const purged = await api('POST', '/trash/purge', { kind: 'project', key: trash.projects[0].key });
  assert.deepEqual(purged.purgedProjects, [p.id]);
  const key = trash.files[0].key;
  await assert.rejects(api('POST', '/trash/restore', { kind: 'file', key }), { status: 409 });
  assert.equal((await api('GET', '/trash')).files.length, 1);
  const file = await fetch(url + '/api/trash/files/' + encodeURIComponent(key) + '?download=1');
  assert.match(file.headers.get('content-disposition'), /^attachment/);
  assert.equal(await file.text(), 'abc');
});

test('백업 폴더 오류 시 저장 성공과 경고를 함께 반환하고 다음 버전으로 수정할 수 있다', async t => {
  const { api, url, dataDir } = await startServer(t);
  const dailyPath = path.join(dataDir, 'backups', today());
  await fs.writeFile(dailyPath, 'blocked', { flag: 'wx' });
  const list = [{ id: 'one' }];
  const r = await fetch(url + '/api/specs', { method: 'PUT', body: JSON.stringify({ base: '', list }) });
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('x-jaso-backup'), 'pending');
  const { version } = await r.json();
  assert.equal((await api('GET', '/specs/state')).version, version);
  const p = await api('POST', '/projects', { name: '첫 저장', questions: [] });
  await fs.unlink(dailyPath);
  await api('PUT', '/specs', { base: version, list: [...list, { id: 'two' }] });
  const next = await api('PUT', '/projects/' + p.id, { ...p, name: '다시 저장' });
  assert.equal(next.name, '다시 저장');
  assert.equal((await api('GET', '/projects')).length, 1);
  assert.equal(JSON.parse(await fs.readFile(path.join(dailyPath, 'specs.json'))).length, 2);
  await assert.rejects(api('POST', '/projects/' + p.id + '/exports', { updatedAt: -1 }), { status: 409 });
  assert.equal((await api('POST', '/projects/' + p.id + '/exports', { updatedAt: next.updatedAt })).version, 1);
});

test('보관 기간 단축은 삭제 예상 개수와 이전 설정을 확인해야 반영한다', async t => {
  const { api, dataDir } = await startServer(t);
  const file = path.join(dataDir, 'trash', 'specs-deleted.jsonl');
  await fs.writeFile(file, JSON.stringify({ t: Date.now() - 10 * 86400000, spec: { id: 's' } }) + '\n');
  const change = confirmation => api('PUT', '/trash/settings', { days: 7, confirmation });
  const expected = { previous: 30, days: 7, count: 1, version: (await api('GET', '/trash')).version };
  await assert.rejects(change(), e => {
    assert.deepEqual(e.data.retention, expected);
    return e.status === 409;
  });
  await assert.rejects(change({ ...expected, count: 0 }), { status: 409 });
  // 개수는 같아도 확인하지 않은 다른 항목이 들어오면 다시 동의를 받는다.
  await fs.writeFile(file, JSON.stringify({ t: Date.now() - 10 * 86400000, spec: { id: 'other' } }) + '\n');
  await assert.rejects(change(expected), { status: 409 });
  expected.version = (await api('GET', '/trash')).version;
  assert.equal((await api('GET', '/trash')).specs.length, 1);
  await change(expected);
  // 목록 보기(GET)는 지우지 않고, 화면이 따로 요청하는 정리에서만 지운다.
  assert.equal((await api('GET', '/trash')).specs.length, 1);
  assert.equal((await api('POST', '/trash/expire', {})).removed, 1);
  assert.equal((await api('GET', '/trash')).specs.length, 0);
  await api('PUT', '/trash/settings', { days: 0 });
  await assert.rejects(change(), { status: 409 });
});

test('같은 파일 수, 이름, 크기에도 첨부 내용이 다르면 다른 기기에서 인수를 기다린다', async t => {
  const { api, dataDir } = await startServer(t);
  await api('PUT', '/specs', { list: [{ id: 'abc' }], base: '' });
  const dir = path.join(dataDir, 'files', 'spec_abc');
  await fs.mkdir(dir, { recursive: true });
  const file = path.join(dir, 'a.txt');
  await fs.writeFile(file, 'ABC');
  const before = await storage.attachmentHashes(dataDir);
  const first = await api('GET', '/specs/state');
  const lock = createDeviceLock({ id: 'other', name: 'second' });
  await fs.writeFile(path.join(dataDir, storage.LOCK), JSON.stringify({ id: 'one', held: false, at: Date.now(), ...before }));
  await fs.writeFile(file, 'XYZ');
  await fs.utimes(file, 1000, 1000);
  const second = await api('GET', '/specs/state');
  assert.deepEqual(first.files, second.files);
  assert.notEqual(first.fileVersions.abc, second.fileVersions.abc);
  assert.notEqual(before.filesDigest, await storage.attachmentHash(dataDir));
  assert.equal((await lock.claim(dataDir)).state, 'waiting');
  await fs.rename(file, path.join(dir, 'renamed.txt'));
  assert.notEqual((await api('GET', '/specs/state')).fileVersions.abc, second.fileVersions.abc);
});
