'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const fsp = fs.promises;
const path = require('node:path');
const crypto = require('node:crypto');
const { startServer } = require('../test-support/server');

test('휴지통에서 복구 없이 지원서와 첨부를 읽고, 영구 삭제 후에는 열지 못한다', async t => {
  const { api, url } = await startServer(t);
  assert.ok((await api('GET', '/info')).revision >= 8);
  const question = { title: '지원 동기', prompt: '지원 이유는?', content: '첫 단락\n\n두 번째 단락' };
  const project = await api('POST', '/projects', { name: '미리보기', questions: [question] });
  const files = `/projects/${project.id}/files`;
  for (const name of ['증빙 자료.txt', '서류.html', '사진.png']) {
    const file = encodeURIComponent(name);
    const res = await fetch(`${url}/api${files}?name=${file}`, { method: 'POST', body: name });
    assert.equal(res.status, 200);
    await res.json();
    if (name !== '사진.png') await api('DELETE', `${files}/${file}`);
  }
  await api('DELETE', '/projects/' + project.id);
  const trash = await api('GET', '/trash');
  const snapshot = '/trash/project?key=' + encodeURIComponent(trash.projects[0].key);
  const src = ext => url + '/api/trash/files/' + encodeURIComponent(trash.files.find(f => f.name.endsWith(ext)).key);
  assert.deepEqual((await api('GET', snapshot)).questions, [question]);
  assert.equal((await api('GET', files))[0].name, '사진.png');
  const preview = await fetch(src('.txt'));
  assert.equal(await preview.text(), '증빙 자료.txt');
  assert.match(preview.headers.get('Cache-Control'), /no-store/);
  assert.equal((await fetch(src('.html'))).status, 415);
  assert.equal((await fetch(src('.txt').replace('/files/', '/thumb/') + '?page=1')).status, 415);
  assert.deepEqual(await api('GET', '/projects'), []);
  assert.deepEqual(await api('GET', '/trash'), trash);
  await api('POST', '/trash/empty', { version: trash.version });
  await assert.rejects(api('GET', snapshot), { status: 404 });
  assert.equal((await fetch(src('.txt'))).status, 404);
});

test('휴지통 비우기는 마지막으로 본 목록이 바뀌었거나 확인 정보가 없으면 거절한다', async t => {
  const { api } = await startServer(t);
  const save = async list => api('PUT', '/materials', { base: (await api('GET', '/materials/state')).version, list });
  const a = { id: 'a' }, b = { id: 'b' };
  await save([a, b]);
  await save([b]);
  const before = await api('GET', '/trash');
  await save([]);
  const after = await api('GET', '/trash');
  assert.notEqual(after.version, before.version);
  await assert.rejects(api('POST', '/trash/empty', {}), { status: 409 });
  await assert.rejects(api('POST', '/trash/empty', { version: before.version }), { status: 409 });
  assert.deepEqual(await api('GET', '/trash'), after);
  assert.equal((await api('POST', '/trash/empty', { version: after.version })).removed, 2);
  assert.equal((await api('GET', '/trash')).materials.length, 0);
});

test('휴지통 목록의 손상된 줄은 다른 항목 복구·추가·비우기 후에도 원본 바이트가 남는다', async t => {
  const { api, dataDir } = await startServer(t);
  for (const kind of ['spec', 'material']) {
    const key = kind + 's', file = path.join(dataDir, 'trash', key + '-deleted.jsonl');
    const row = { t: Date.now(), [kind]: { id: 'good' } };
    const invalid = Buffer.concat([Buffer.from('손상\r\n{"t":1,"' + kind + '":{"id":"'), Buffer.from([0xff]), Buffer.from('"}}\n{"partial"')]);
    await fsp.writeFile(file, Buffer.concat([Buffer.from(JSON.stringify(row) + '\n'), invalid]));
    const current = await api('GET', '/trash');
    assert.equal(current[key].length, 1);
    assert.ok(current.damaged >= 3);
    const restored = await api('POST', '/trash/restore', { kind, key: current[key][0].key });
    assert.deepEqual(await fsp.readFile(file), invalid);
    await api('PUT', '/' + key, { base: restored.version, list: [] });
    const again = await api('GET', '/trash');
    assert.equal(again[key].length, 1);
    assert.equal((await api('POST', '/trash/empty', { version: again.version })).removed, 1);
    assert.deepEqual(await fsp.readFile(file), Buffer.concat([invalid, Buffer.from('\n')]));
  }
});

test('지원서 삭제 요청이 늦게 도착해도 다시 휴지통에 넣은 지원서의 첨부를 지우지 않는다', async t => {
  const { api, dataDir } = await startServer(t);
  const p = await api('POST', '/projects', { name: '첨부 확인', questions: [] });
  const dir = path.join(dataDir, 'files', p.id);
  await fsp.mkdir(dir, { recursive: true });
  await fsp.writeFile(path.join(dir, 'attached.txt'), 'kept');
  await api('DELETE', '/projects/' + p.id);
  const [{ key }] = (await api('GET', '/trash')).projects;
  const old = 'project-' + p.id + '-2000-01-01T00-00-00-000Z.json';
  await fsp.copyFile(path.join(dataDir, 'trash', key), path.join(dataDir, 'trash', old));
  const purge = () => api('POST', '/trash/purge', { kind: 'project', key: old });
  assert.deepEqual((await purge()).purgedProjects, []);
  await assert.rejects(purge(), { status: 404 });
  assert.equal(await fsp.readFile(path.join(dir, 'attached.txt'), 'utf8'), 'kept');
  await api('POST', '/trash/purge', { kind: 'project', key });
  assert.equal(fs.existsSync(dir), false);
});

test('이전 서버는 선택한 항목만 개별 처리하고, 새 서버의 일괄 삭제 실패는 중복 실행하지 않는다', async () => {
  const S = { serverRevision: 6 };
  const requests = [];
  const api = async (method, url, body) => {
    requests.push([method, url, body.key]);
    if (url.endsWith('-batch')) throw new Error('연결 끊김');
    if (body.key === 'b') throw new Error('처리 실패');
    return { ok: true };
  };
  const src = fs.readFileSync(require.resolve('../public/trash.js'), 'utf8');
  const request = vm.runInNewContext(src + '\nrequestTrashSelection;', { S, api, ACTIONS: {} });
  const items = [{ kind: 'file', key: 'a' }, { kind: 'project', key: 'b' }];
  const purge = await request('purge', items);
  assert.equal(purge.removed, 1);
  assert.equal(purge.failed[0].key, 'b');
  assert.deepEqual(requests.splice(0), [['POST', '/trash/purge', 'a'], ['POST', '/trash/purge', 'b']]);
  const restore = await request('restore', items);
  assert.equal(restore.restored[0].key, 'a');
  assert.deepEqual(requests.splice(0), [['POST', '/trash/restore', 'b'], ['POST', '/trash/restore', 'a']]);
  S.serverRevision = 7;
  await assert.rejects(request('purge', items), /연결 끊김/);
  assert.deepEqual(requests, [['POST', '/trash/purge-batch', undefined]]);
});

test('휴지통에서 여러 항목을 한 번에 복구하고 부분 실패를 분리해 반환한다', async (t) => {
  const { api, url } = await startServer(t);
  const project = await api('POST', '/projects', { name: '지원서 A', questions: [{ content: '초안' }] });
  const m1 = { id: 'm1', title: '소재 1' };
  const m2 = { id: 'm2', title: '소재 2' };
  await api('PUT', '/materials', { base: '', list: [m1, m2] });
  const { version: mv } = await api('GET', '/materials/state');
  // 두 소재 삭제 → 휴지통으로 이동
  await api('PUT', '/materials', { base: mv, list: [] });

  // 파일 두 개 올린 뒤 둘 다 삭제
  for (const name of ['first.txt', 'second.txt']) {
    const res = await fetch(`${url}/api/projects/${project.id}/files?name=${encodeURIComponent(name)}`, {
      method: 'POST',
      body: name,
    });
    assert.equal(res.status, 200);
    await api('DELETE', `/projects/${project.id}/files/${encodeURIComponent(name)}`);
  }
  // 지원서도 삭제
  await api('DELETE', `/projects/${project.id}`);

  const trash = await api('GET', '/trash');
  assert.equal(trash.projects.length, 1);
  assert.equal(trash.files.length, 2);
  assert.equal(trash.materials.length, 2);

  // 중복 항목 + 없는 항목을 섞어 일괄 복구 (지원서·파일 1개·소재 1개 + 없는 항목)
  const batch = await api('POST', '/trash/restore-batch', {
    items: [
      { kind: 'file', key: trash.files[0].key },
      { kind: 'project', key: trash.projects[0].key },
      { kind: 'project', key: trash.projects[0].key }, // 중복은 1번만 처리
      { kind: 'material', key: trash.materials[0].key },
      { kind: 'file', key: 'missing-2026-01-01T00-00-00-000Z-nope.txt' },
    ],
  });

  assert.equal(batch.restored.length, 3);
  assert.equal(batch.restored[0].kind, 'project'); // 지원서가 파일보다 먼저 복구됨
  assert.equal(batch.failed.length, 1);
  assert.equal(batch.failed[0].kind, 'file');

  // 복구되지 않은 파일 1개와 소재 1개만 휴지통에 남아야 함
  const after = await api('GET', '/trash');
  assert.equal(after.projects.length, 0);
  assert.equal(after.files.length, 1);
  assert.equal(after.materials.length, 1);

  const files = await api('GET', `/projects/${project.id}/files`);
  assert.equal(files.length, 1);
});

test('휴지통에서 선택한 항목만 영구 삭제하고 나머지는 유지한다', async (t) => {
  const { api, url } = await startServer(t);
  assert.ok((await api('GET', '/info')).revision >= 7);
  const project = await api('POST', '/projects', { name: '지원서 B', questions: [{ content: '본문' }] });
  for (const name of ['a.txt', 'b.txt', 'c.txt']) {
    const res = await fetch(`${url}/api/projects/${project.id}/files?name=${encodeURIComponent(name)}`, {
      method: 'POST',
      body: name,
    });
    assert.equal(res.status, 200);
    await api('DELETE', `/projects/${project.id}/files/${encodeURIComponent(name)}`);
  }

  const trash = await api('GET', '/trash');
  assert.equal(trash.files.length, 3);

  // 앞의 2개만 영구 삭제 + 잘못된 항목 1개 포함
  const purged = await api('POST', '/trash/purge-batch', {
    items: [
      { kind: 'file', key: trash.files[0].key },
      { kind: 'file', key: trash.files[1].key },
      { kind: 'invalid', key: 'bad' },
    ],
  });
  assert.equal(purged.removed, 2);
  assert.equal(purged.failed.length, 1);

  const remain = await api('GET', '/trash');
  assert.equal(remain.files.length, 1);
  assert.equal(remain.files[0].key, trash.files[2].key);

  // 빈 배열은 400 거부
  const emptyRes = await fetch(`${url}/api/trash/purge-batch`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ items: [] }),
  });
  assert.equal(emptyRes.status, 400);
});

test('영구 삭제하면 지금 없는 PDF의 미리보기 캐시를 지우고 남은 PDF의 그림은 둔다', async (t) => {
  const { api, url, dataDir } = await startServer(t);
  const thumbs = path.join(path.dirname(dataDir), 'Jasoseorab', 'thumbs');
  const project = await api('POST', '/projects', { name: '지원서 C', questions: [{ content: '본문' }] });
  for (const name of ['keep.pdf', 'gone.pdf']) {
    const res = await fetch(`${url}/api/projects/${project.id}/files?name=${encodeURIComponent(name)}`, { method: 'POST', body: '%PDF-1.4 ' + name });
    assert.equal(res.status, 200);
  }
  // Windows는 업로드 직후 비동기로 썸네일을 만든다. 렌더링 중에는 임시 그림을
  // 정리하지 않으므로 같은 작업의 응답을 기다린다. 가짜 PDF라 결과는 404다.
  await Promise.all(['keep.pdf', 'gone.pdf'].map(async name => {
    const response = await fetch(`${url}/api/projects/${project.id}/thumb/${name}`);
    assert.equal(response.status, 404);
  }));
  // 서버와 같은 규칙으로 남아 있는 PDF의 캐시 이름을 만든다.
  const src = path.join(dataDir, 'files', project.id, 'keep.pdf');
  const st = await fsp.stat(src);
  const keep = crypto.createHash('sha1').update(`${path.resolve(src)}|${st.size}|${st.mtimeMs}|${st.ctimeMs}`).digest('hex').slice(0, 32) + '.jpg';
  await fsp.mkdir(thumbs, { recursive: true });
  await fsp.writeFile(path.join(thumbs, keep), 'jpg');
  await fsp.writeFile(path.join(thumbs, 'orphan0000000000000000000000000.jpg'), 'jpg');
  await fsp.writeFile(path.join(thumbs, 'page-old.jpg'), 'jpg');

  await api('DELETE', `/projects/${project.id}/files/gone.pdf`);
  const trash = await api('GET', '/trash');
  await api('POST', '/trash/purge', { kind: 'file', key: trash.files[0].key });

  assert.deepEqual((await fsp.readdir(thumbs)).sort(), [keep]);
});
