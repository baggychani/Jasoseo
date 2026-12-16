'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs/promises');
const { startServer } = require('../test-support/server');

test('전용 폴더로 이동한 뒤 저장·첨부·휴지통·내보내기가 같은 폴더를 사용한다', async t => {
  const { api, url, dataDir } = await startServer(t);
  const drive = path.join(path.dirname(dataDir), 'Drive');
  await fs.mkdir(drive);
  const project = await api('POST', '/projects', { name: '기본', questions: [{ content: '내용' }] });
  const pv = await api('POST', '/sync/preview', { path: drive });
  await api('POST', '/sync/connect', { path: drive, preview: pv.preview, use: 'here' });
  const route = '/projects/' + project.id;
  await api('PUT', route, { ...project, name: '연동 이후' });
  const materials = [{ id: 'm', title: '시험 소재' }], specs = [{ id: 's', name: '시험 자격' }];
  await api('PUT', '/materials', { base: '', list: materials });
  await api('PUT', '/specs', { base: '', list: specs });
  for (const owner of [route, '/specs/s']) {
    const file = await fetch(url + '/api' + owner + '/files?name=a.txt', { method: 'POST', body: owner });
    assert.equal(file.status, 200);
    await file.json();
    assert.equal((await api('GET', owner + '/files'))[0].name, 'a.txt');
  }
  assert.equal((await api('GET', '/specs/state')).files.s, 1);
  await api('DELETE', route + '/files/a.txt');
  const { files } = await api('GET', '/trash');
  assert.equal(files.length, 1);
  await api('POST', '/trash/restore', { kind: 'file', key: files[0].key });
  await api('PUT', '/trash/settings', { days: 90 });
  const snapshot = await api('GET', '/export');
  assert.equal(snapshot.projects[0].name, '연동 이후');
  assert.deepEqual(snapshot.materials, materials);
  assert.deepEqual(snapshot.specs, specs);
  assert.equal(JSON.parse(await fs.readFile(path.join(dataDir, 'projects', project.id + '.json'))).name, '기본');
  await api('POST', '/sync/disconnect', {});
  assert.deepEqual((await api('GET', '/export')).projects, snapshot.projects);
  assert.equal((await api('GET', '/trash')).days, 90);
  assert.equal(await fs.readFile(path.join(dataDir, 'files', project.id, 'a.txt'), 'utf8'), route);
});
