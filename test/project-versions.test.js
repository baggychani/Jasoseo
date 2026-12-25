'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { startServer } = require('../test-support/server');

const example = {
  name: '가상 지원서', role: '강사', memo: '지원서 메모', status: 'writing',
  defaultLimit: { unit: 'chars', max: 500 },
  questions: [
    { title: '동기', prompt: '지원 동기', content: '첫 답변', memo: '개요', materialIds: ['m1'] },
    { title: '계획', content: '', memo: '나중에 쓸 문항', limit: { unit: 'bytes', max: 900 } },
  ],
};

test('본문이 같아도 충돌 양쪽의 설정과 메모를 보관하고, 강제 저장 시 중복되지 않는다', async (t) => {
  const { api } = await startServer(t);
  const base = await api('POST', '/projects', example);
  const route = '/projects/' + base.id;
  const server = await api('PUT', route, { ...base, memo: '다른 곳에서 바꿈' });
  const mine = structuredClone(base);
  mine.questions[1].memo = '이쪽 메모';
  mine.questions[1].limit.max = 400;
  mine.questions.reverse();
  await assert.rejects(api('PUT', route, mine), e => {
    assert.equal(e.status, 409);
    assert.equal(e.data.conflict, true);
    assert.deepEqual(e.data.server, server);
    return true;
  });
  assert.deepEqual(await api('GET', route), server);
  const versions = await api('GET', route + '/versions');
  assert.equal(versions.length, 2);
  for (const [type, expected] of [['conflict-server', server], ['conflict-mine', mine]]) {
    const v = versions.find(x => x.type === type);
    assert.equal(v.questionCount, 2);
    assert.ok(!('project' in v));
    assert.deepEqual((await api('GET', route + '/versions/' + v.id)).project, expected);
  }
  const forced = await api('PUT', route + '?force=1', mine);
  assert.deepEqual(await api('GET', route + '/versions'), versions);
  const source = versions.find(x => x.type === 'conflict-server');
  const restored = await api('POST', route + '/versions/' + source.id + '/restore', { updatedAt: forced.updatedAt });
  assert.deepEqual(restored, { ...server, updatedAt: restored.updatedAt });
  const backup = (await api('GET', route + '/versions')).find(x => x.type === 'before-restore');
  assert.deepEqual((await api('GET', route + '/versions/' + backup.id)).project, forced);
});

test('제출본은 재편집 후에도 불변이고, 전체 복원과 실제 재제출을 구별한다', async (t) => {
  const { api } = await startServer(t);
  const legacy = structuredClone(example);
  legacy.questions[0].status = 'revise';
  legacy.questions[0].hasWritten = true;
  const p = await api('POST', '/projects', legacy);
  const route = '/projects/' + p.id;
  assert.deepEqual(await api('GET', route + '/versions'), []);
  const submitted = await api('PUT', route, { ...p, status: 'submitted' });
  assert.deepEqual(submitted.questions, p.questions);
  const [v] = await api('GET', route + '/versions');
  assert.equal(v.type, 'submitted');
  const source = route + '/versions/' + v.id;
  const edited = await api('PUT', route, { ...submitted, memo: '제출 후 변경', questions: [] });
  const current = await api('PUT', route, { ...edited, status: 'writing' });
  assert.deepEqual(await api('GET', route + '/versions'), [v]);
  const restored = await api('POST', source + '/restore', { updatedAt: current.updatedAt, project: edited });
  assert.ok(restored.updatedAt > current.updatedAt);
  assert.deepEqual(restored, { ...submitted, updatedAt: restored.updatedAt });
  assert.deepEqual(await api('GET', route), restored);
  const resumed = await api('PUT', route, { ...restored, status: 'writing' });
  await api('PUT', route, { ...resumed, status: 'submitted', memo: '다시 제출' });
  const versions = await api('GET', route + '/versions');
  assert.equal(versions.filter(x => x.type === 'submitted').length, 2);
  assert.deepEqual((await api('GET', source)).project, submitted);
});

test('기존 제출 완료·합격·불합격 지원서의 첫 수정 전 원본을 한 번만 보관한다', async (t) => {
  const { api, dataDir } = await startServer(t);
  for (const status of ['submitted', 'passed', 'failed']) {
    const p = await api('POST', '/projects', example);
    const route = '/projects/' + p.id;
    const legacy = { ...p, status };
    await fs.writeFile(path.join(dataDir, 'projects', p.id + '.json'), JSON.stringify(legacy));
    const next = await api('PUT', route, { ...legacy, memo: '첫 수정' });
    await api('PUT', route, { ...next, memo: '두 번째 수정' });
    const versions = await api('GET', route + '/versions');
    assert.equal(versions.length, 1);
    assert.equal(versions[0].type, 'submitted');
    assert.deepEqual((await api('GET', route + '/versions/' + versions[0].id)).project, legacy);
  }
});

test('다른 지원서 기록, 오래된 화면, 삭제된 지원서, 변조된 기록은 복원을 거부한다', async (t) => {
  const { api, dataDir } = await startServer(t);
  const p = await api('POST', '/projects', { ...example, status: 'submitted' });
  const other = await api('POST', '/projects', example);
  const route = '/projects/' + p.id;
  const [v] = await api('GET', route + '/versions');
  const restore = '/versions/' + v.id + '/restore';
  await assert.rejects(api('POST', '/projects/' + other.id + restore, other), { status: 404 });
  await assert.rejects(api('POST', route + restore, {}), { status: 400 });
  const current = await api('PUT', route, { ...p, memo: '이미 바뀐 지원서' });
  await assert.rejects(api('POST', route + restore + '?force=1', p), { status: 409 });
  assert.deepEqual(await api('GET', route + '/versions'), [v]);
  const file = path.join(dataDir, 'history', p.id, 'versions', v.id + '.json');
  await fs.writeFile(file, JSON.stringify({ ...v, project: { ...p, memo: '변조' } }));
  await assert.rejects(api('POST', route + restore, current), { status: 422 });
  assert.deepEqual(await api('GET', route), current);
  await api('DELETE', route);
  await assert.rejects(api('POST', route + restore, current), { status: 404 });
  await assert.rejects(api('PUT', route + '?force=1', current), { status: 410 });
  await assert.rejects(api('GET', route), { status: 404 });
});
