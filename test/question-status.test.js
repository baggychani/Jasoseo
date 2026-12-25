'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { questionState, setAnswer } = require('../public/writing');
const { startServer } = require('../test-support/server');

const writing = { status: 'writing' };
const empty = { key: 'empty', label: '작성 전', editable: false };
const cleared = { key: 'cleared', label: '본문 없음', editable: false };
const draft = { key: 'draft', label: '초안', editable: true };
const submitted = { key: 'done', label: '완료', editable: false };

test('메모·공백·줄바꿈만으로 작성이 시작되지 않고 실제 본문을 지우면 별도로 표시한다', () => {
  const q = { content: '', memo: '개요', status: 'draft' };
  assert.deepEqual(questionState(writing, q), empty);
  setAnswer(q, ' \t\r\n　');
  assert.deepEqual(questionState(writing, structuredClone(q)), empty);
  setAnswer(q, '  가', 'insertCompositionText');
  assert.deepEqual(questionState(writing, q), draft);
  setAnswer(q, '  ');
  assert.deepEqual(questionState(writing, q), cleared);
  setAnswer(q, '');
  assert.deepEqual(questionState(writing, structuredClone(q)), cleared);
  setAnswer(q, '복원한 글');
  assert.deepEqual(questionState(writing, q), draft);
});

test('옛 문항은 본문 수정 시각으로 구분하고 새 양식에는 이전 선택을 적용하지 않는다', () => {
  assert.deepEqual(questionState(writing, { content: '', updatedAt: 0, status: 'todo' }), empty);
  assert.deepEqual(questionState(writing, { content: '', updatedAt: 1000, status: 'done' }), cleared);
  assert.deepEqual(questionState(writing, { content: '가져온 답변', status: 'todo' }), draft);
  const q = { content: '', status: 'done' };
  setAnswer(q, '새 답변', 'insertFromPaste');
  assert.deepEqual(questionState(writing, q), draft);
});

test('전체 삭제를 취소한 경우만 퇴고·완료를 되살리고 새로 쓰거나 붙여넣으면 초안으로 시작한다', () => {
  for (const status of ['revise', 'done']) {
    const q = { content: '원문', status };
    setAnswer(q, '', 'deleteContentBackward');
    assert.deepEqual(questionState(writing, q), cleared);
    assert.ok(!JSON.stringify(q).includes('원문'));
    setAnswer(q, '원문', 'historyUndo');
    assert.equal(questionState(writing, q).key, status);
    setAnswer(q, '', 'historyRedo');
    assert.deepEqual(questionState(writing, q), cleared);
    setAnswer(q, '원문', 'insertFromPaste');
    assert.deepEqual(questionState(writing, q), draft);
    q.status = status;
    setAnswer(q, '');
    setAnswer(q, '다른 글', 'historyUndo');
    assert.deepEqual(questionState(writing, q), draft);
  }
});

test('제출·합격·불합격은 빈 문항까지 완료로 잠그고, 다시 작성하거나 보류하면 원래 단계를 쓴다', async t => {
  const { api } = await startServer(t);
  const clearedQuestion = { content: '이전 글', status: 'done' };
  setAnswer(clearedQuestion, '');
  let p = await api('POST', '/projects', { status: 'writing', name: '문항 상태', questions: [
    { content: '', status: 'draft' }, clearedQuestion,
    ...['draft', 'revise', 'done'].map(status => ({ content: '답변', status })),
  ] });
  const route = '/projects/' + p.id;
  const original = structuredClone(p.questions);
  const states = project => project.questions.map(q => questionState(project, q));
  const before = [empty, cleared, draft, { key: 'revise', label: '퇴고 중', editable: true },
    { key: 'done', label: '완료', editable: true }];
  assert.deepEqual(states(p), before);
  for (const status of ['passed', 'failed', 'hold', 'submitted', 'passed', 'writing']) {
    await api('PUT', route, { ...p, status });
    p = await api('GET', route);
    assert.deepEqual(states(p), ['writing', 'hold'].includes(status) ? before : original.map(() => submitted));
    assert.deepEqual(p.questions, original);
  }
  const versions = await api('GET', route + '/versions');
  const version = versions.find(v => v.status === 'submitted');
  const restored = await api('POST', route + '/versions/' + version.id + '/restore', { updatedAt: p.updatedAt });
  assert.deepEqual(states(restored), original.map(() => submitted));
  assert.deepEqual(states({ ...restored, status: 'writing' }), before);
});
