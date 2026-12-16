'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { startServer } = require('../test-support/server');
const { createSession } = require('../public/compare');
const { moveComments } = require('../public/writing');

test('같은 길이로 연속 붙여넣기, 자동 저장 직전 원문, 중복 재전송, 비교 및 백업', async t => {
  const { api, url } = await startServer(t);
  const a = '첫 수업에서 질문했습니다.';
  const b = '첫 수업에서 답변했습니다.';
  const c = '첫 수업에서 소개했습니다.';
  const d = '첫 수업에서 설명했습니다.';
  const p = await api('POST', '/projects', { name: '예시', questions: [{ content: a }] });
  const path = '/projects/' + p.id;
  const qid = p.questions[0].id;
  p.questions[0].content = b;
  const mid = await api('PUT', path, p);
  const records = [{ qid, content: b, id: 'paste-1' }, { qid, content: c, id: 'paste-2' }];
  mid.questions[0].content = d;
  const saved = await api('PUT', path, { ...mid, _pasteRecords: records });
  assert.equal(saved._pasteRecords, undefined);
  assert.deepEqual(await api('GET', path), saved);
  await api('POST', path, { ...saved, _pasteRecords: records });
  const history = await api('GET', path + '/history/' + qid);
  assert.deepEqual(history.filter(x => x.type === 'paste').map(x => x.content), [c, b]);
  const session = createSession(history[0].content, saved.questions[0].content);
  assert.equal(session.apply(), c);
  assert.equal(session.undo(), d);

  const zip = await fetch(url + '/api/backup');
  assert.equal(zip.status, 200);
  assert.equal(zip.headers.get('content-type'), 'application/zip');
  const bytes = Buffer.from(await zip.arrayBuffer());
  assert.ok(bytes.includes(Buffer.from('data/history/' + p.id + '/' + qid + '.jsonl')));
  assert.ok(bytes.includes(Buffer.from(c)));
  assert.ok(!bytes.includes(Buffer.from('config.json')));
});

test('잘못된 붙여넣기 기록은 본문을 덮어쓰기 전에 거부한다', async t => {
  const { api } = await startServer(t);
  const p = await api('POST', '/projects', { name: '예시', questions: [{ content: '기존 답변' }] });
  const path = '/projects/' + p.id;
  await assert.rejects(api('PUT', path, { ...p, questions: [], _pasteRecords: [{}] }), { status: 400 });
  assert.deepEqual(await api('GET', path), p);
});

test('이전 버전의 창도 첨삭을 지우지 않고, 명시적으로 빈 메모를 저장하면 삭제된다', async t => {
  const { api } = await startServer(t);
  const original = { start: 0, quote: '참여', text: '바로 이 부분' };
  const p = await api('POST', '/projects', { name: '예시', questions: [{ content: '참여 활동', comments: [original] }] });
  const route = '/projects/' + p.id;
  delete p.questions[0].comments;
  p.questions[0].content = '수업 참여 활동';
  const saved = await api('PUT', route, p);
  assert.deepEqual(saved.questions[0].comments, [{ ...original, start: 3 }]);
  delete saved.questions[0].comments;
  saved.questions[0].content = '수업 참 활동';
  const edited = await api('PUT', route, saved);
  assert.deepEqual(edited.questions[0].comments, [{ ...original, start: 3, quote: '참', originalQuote: '참여' }]);
  assert.deepEqual(await api('GET', route), edited);
  edited.questions[0].comments = [];
  assert.deepEqual((await api('PUT', route, edited)).questions[0].comments, []);
});

test('구버전에서 메모 서식을 생략해도 보존하되 평문 변경과 명시적 초기화는 존중한다', async t => {
  const { api } = await startServer(t);
  const memo = '경험 정리';
  const memoRich = { version: 1, lines: [{ level: 0, soft: false, runs: [[memo, 1]] }] };
  const p = await api('POST', '/projects', { name: '가상 지원서', memo, memoRich, questions: [{ memo, memoRich }] });
  const route = '/projects/' + p.id;
  delete p.memoRich;
  delete p.questions[0].memoRich;
  const saved = await api('PUT', route, p);
  assert.deepEqual(saved.memoRich, memoRich);
  assert.deepEqual(saved.questions[0].memoRich, memoRich);
  saved.memoRich = null;
  saved.questions[0].memo = '새 내용';
  delete saved.questions[0].memoRich;
  const edited = await api('PUT', route, saved);
  assert.equal(edited.memoRich, null);
  assert.equal(edited.questions[0].memoRich, undefined);
});

test('전체 붙여넣기는 유일한 인용문만 따라가고 중복 인용문은 임의 선택하지 않는다', () => {
  const q = { content: '교실에서 사진을 골랐다.', comments: [{ start: 5, quote: '사진' }] };
  moveComments(q, '함께 사진을 봤다.', { start: 0, end: q.content.length });
  assert.equal(q.comments[0].start, 3);
  q.content = '함께 사진을 봤다.';
  moveComments(q, '사진 한 장과 사진 두 장', { start: 0, end: q.content.length });
  assert.equal(q.comments[0].start, -1);
});

test('첨삭 인용문 앞의 이모지 입력, 뒤쪽 편집과 인용문 삭제를 구분한다', () => {
  const q = { content: '첫 수업.\n두 번째 수업.', comments: [{ start: 2, quote: '수업', text: '사례 추가' }] };
  for (const [next, start] of [['📌첫 수업.\n두 번째 수업.', 4], ['📌첫 수업.\n두 번째 수업!', 4], ['📌첫 활동.\n두 번째 수업!', -1]]) {
    moveComments(q, next);
    q.content = next;
    assert.equal(q.comments[0].start, start);
    assert.equal(q.comments[0].quote, '수업');
  }
});
