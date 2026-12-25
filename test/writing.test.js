'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { isSubmitted, qEmpty, setAnswer, parseLimit, parseQuestions, byteLen, byteSamples, detectByteRule, moveComments } = require('../public/writing');

const defaults = Object.freeze({ unit: 'bytes', min: 0, max: 1000, enc: 'utf8', nl: 1 });

test('첫 입력·전체 삭제·복원은 본문과 수정 시각만 갱신한다', () => {
  const q = { content: '', memo: '개요' };
  assert.ok(qEmpty(q));
  for (const [content, empty] of [['가', false], ['', true], [' \t\r\n　', true], ['복원한 글', false]]) {
    q.updatedAt = 0;
    setAnswer(q, content);
    assert.equal(qEmpty(q), empty);
    assert.ok(q.updatedAt > 0);
    assert.deepEqual(q, { content, memo: '개요', updatedAt: q.updatedAt });
  }
});

test('이전 버전의 문항 정보는 본문 유무나 지원서의 제출 여부에 영향을 주지 않는다', () => {
  const q = { content: '원문', status: 'done', hasWritten: true };
  setAnswer(q, '');
  assert.ok(qEmpty(q));
  setAnswer(q, '다시 쓴 글');
  assert.ok(!qEmpty(q));
  assert.equal(q.status, 'done');
  for (const status of ['writing', 'hold', 'submitted', 'passed', 'failed']) {
    assert.equal(isSubmitted({ status, questions: [q] }), !['writing', 'hold'].includes(status));
  }
});

test('지원서의 두 예문으로 한글·줄바꿈 비용 네 조합을 구별한다', () => {
  for (const [enc, nl, counts] of [
    ['utf8', 1, [33, 38]], ['utf8', 2, [33, 39]],
    ['euckr', 1, [23, 27]], ['euckr', 2, [23, 28]],
  ]) {
    assert.deepEqual(byteSamples.map(s => byteLen(s.replace('\n', '\r\n'), enc, nl)), counts);
    assert.deepEqual(detectByteRule(counts), { enc, nl });
  }
  for (const pair of [[], [33], [0, 0], [23, 38], [33, 37], [23, 27.5], [NaN, 39]]) {
    assert.equal(detectByteRule(pair), null);
  }
});

test('번호로 구분한 문항은 질문 원문과 개별 분량을 유지한다', () => {
  const list = parseQuestions('1번. 지원 동기 (공백 제외 500자)\r\n왜 지원했나요?\r\n\r\nQ2. 경험\n내용\n(1,400바이트)\n[문항 3]\n앞으로의 계획\n④ 기타');
  assert.deepEqual(list.map(q => q.title), ['지원 동기 (공백 제외 500자)', '경험', '앞으로의 계획', '기타']);
  assert.equal(list[1].prompt, '내용\n(1,400바이트)');
  assert.deepEqual(list.map(q => {
    const l = parseLimit(q.title + ' ' + q.prompt, defaults);
    return [l.unit, l.max];
  }), [['charsNoSpace', 500], ['bytes', 1400], ['bytes', 1000], ['bytes', 1000]]);
  assert.deepEqual(parseQuestions('  \n'), []);
  assert.deepEqual(parseQuestions('지원 동기\n(500자 이내)\n협업 경험'), [
    { title: '지원 동기', prompt: '(500자 이내)' }, { title: '협업 경험', prompt: '' },
  ]);
});

test('공고의 분량 표기를 문항별로 인식한다', () => {
  for (const [text, unit, min, max] of [
    ['지원 동기를 작성해주세요.\n(300자 이상 500자 이하)', 'chars', 300, 500],
    ['최소 300자, 최대 1,000자', 'chars', 300, 1000],
    ['최소: 100글자 / 최대: 500글자 (띄어쓰기 제외)', 'charsNoSpace', 100, 500],
    ['공백을 제외한 300~500자', 'charsNoSpace', 300, 500],
    ['300자에서 500자까지 (공백 포함)', 'chars', 300, 500],
    ['５００～１，２００자 (공백: 미포함)', 'charsNoSpace', 500, 1200],
    ['교육 계획 (800바이트 이상)', 'bytes', 800, 0],
    ['최소 200자', 'chars', 200, 0],
    ['100자 초과, 500자 미만', 'chars', 101, 499],
    ['최소 1자, 최대 500자', 'chars', 1, 500],
    ['최대 1,500Bytes (한글 1자당 3byte)', 'bytes', 0, 1500],
    ['공백 제외 500자(한글 1자=3바이트)', 'charsNoSpace', 0, 500],
    ['한글 1자=3바이트 이하로 계산. 400자 이내', 'chars', 0, 400],
  ]) {
    assert.deepEqual(parseLimit(text, defaults), { ...defaults, unit, min, max }, text);
  }
});

test('분량이 없거나 단순 환산 안내라면 지원서 기본값을 유지한다', () => {
  const chars = { ...defaults, unit: 'charsNoSpace', min: 80, max: 360 };
  for (const text of ['한글 1글자 = 3바이트, 영어 1자 = 1Byte', '한글 3바이트, 영문 1바이트', '2026 자격증 취득 현황', '지원 동기']) {
    assert.deepEqual(parseLimit(text, chars), chars, text);
  }
  assert.deepEqual(parseLimit('공백 포함 500자 이내', chars), { ...chars, unit: 'chars', min: 0, max: 500 });
});

test('같은 구절이 반복돼도 첨삭 위치는 선택한 범위를 기준으로 이동한다', () => {
  const q = { content: '경험 경험', comments: [{ start: 0, quote: '경험' }, { start: 3, quote: '경험' }] };
  moveComments(q, '경험', { start: 0, end: 3 });
  assert.deepEqual(q.comments, [{ start: -1, quote: '경험' }, { start: 0, quote: '경험' }]);
});

function change(q, after, inputType, start, end = start) {
  moveComments(q, after, { inputType, start, end });
  q.content = after;
  for (const c of q.comments) {
    if (c.start >= 0) {
      assert.ok(c.quote);
      assert.equal(after.slice(c.start, c.start + c.quote.length), c.quote);
    }
  }
}

test('첨삭 마지막 글자를 삭제하고 중간을 교체해도 최초 인용문과 현재 범위를 유지한다', () => {
  const quote = '다국어 지원 웹사이트';
  const q = { content: '📌' + quote + ' 구축', comments: [{ start: 2, quote }] };
  change(q, '📌다국어 지원 웹사이 구축', 'deleteContentBackward', 2 + quote.length);
  assert.deepEqual(q.comments[0], { start: 2, quote: '다국어 지원 웹사이', originalQuote: quote });
  change(q, '📌다국어 서비스 웹사이 구축', 'insertFromPaste', 6, 8);
  assert.deepEqual(q.comments[0], { start: 2, quote: '다국어 서비스 웹사이', originalQuote: quote });
  change(q, '📌다국어 지원 웹사이 구축', 'historyUndo');
  change(q, '📌' + quote + ' 구축', 'insertText', 2 + quote.length - 1);
  assert.deepEqual(q.comments[0], { start: 2, quote });
});

test('한글 조합의 삽입·재조합·삭제 및 묶음 실행 취소가 첨삭 범위를 따른다', () => {
  const quote = '다국어 지원 웹사이트';
  const q = { content: quote, comments: [{ start: 0, quote }] };
  let caret = 4;
  for (const syllables of ['ㅇ', '이', '잊', '이재', '이잼', '이재며', '이재명', '이재며', '이재명']) {
    const next = '다국어 ' + syllables + '지원 웹사이트';
    change(q, next, 'insertCompositionText', caret);
    caret = 4 + syllables.length;
    assert.deepEqual(q.comments[0], { start: 0, quote: next, originalQuote: quote });
  }
  const last = q.content;
  change(q, quote, 'historyUndo');
  assert.deepEqual(q.comments[0], { start: 0, quote });
  change(q, last, 'historyRedo');
  assert.deepEqual(q.comments[0], { start: 0, quote: last, originalQuote: quote });
  change(q, quote, 'deleteByCut', 4, 7);
  assert.deepEqual(q.comments[0], { start: 0, quote });
});

test('반복 글자는 삭제 방향을 구분하고 완전 삭제 뒤 실행 취소로만 원래 위치를 복구한다', () => {
  const original = [{ start: 0, quote: '가' }, { start: 1, quote: '가' }, { start: 2, quote: '가' }];
  for (const [direction, expected] of [['Backward', [-1, 0, 1]], ['Forward', [0, -1, 1]]]) {
    const q = { content: '가가가', comments: structuredClone(original) };
    change(q, '가가', 'deleteContent' + direction, 1);
    assert.deepEqual(q.comments.map(c => c.start), expected);
    change(q, '가가가', 'historyUndo');
    assert.deepEqual(q.comments, original);
    change(q, '가가', 'historyRedo');
    assert.deepEqual(q.comments.map(c => c.start), expected);
    change(q, '가가가', 'insertText', 1);
    assert.equal(q.comments[expected.indexOf(-1)].start, -1);
  }
});

test('경계 밖에서 입력한 글은 제외하고, 전체 교체는 다른 문구에 연결하지 않는다', () => {
  const q = { content: '지원', comments: [{ start: 0, quote: '지원' }] };
  change(q, '첫 지원', 'insertText', 0);
  change(q, '첫 지원 경험', 'insertText', 4);
  assert.deepEqual(q.comments[0], { start: 2, quote: '지원' });
  change(q, '첫 활동 경험', 'insertFromPaste', 2, 4);
  assert.deepEqual(q.comments[0], { start: -1, quote: '지원' });
});
