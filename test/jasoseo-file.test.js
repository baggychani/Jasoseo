'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { MAX_BYTES, pack, parse, repairs, toProject } = require('../public/jasoseo-file');
const { startServer } = require('../test-support/server');

const base = { unit: 'bytes', min: 10, max: 1200, enc: 'euckr', nl: 2 };
const chars = { unit: 'charsNoSpace', min: 0, max: 500, enc: 'utf8', nl: 1 };
const full = { answers: true, link: true };
const source = {
  id: '비공개', name: '예시 재단', role: '교육', deadline: '2028-02-29T23:59',
  url: 'https://example.org/공고?no=17', defaultLimit: { ...base, memo: '비공개' },
  status: 'submitted', pinned: true, memo: '비공개', memoRich: { html: '비공개' },
  files: ['비공개'], updatedAt: 1, history: ['비공개'],
  questions: [
    { id: '비공개', title: '지원 동기', prompt: '질문\n원문', content: '답변 1 😄\n  다음 줄',
      status: 'done', comments: [{ quote: '비공개' }], memo: '비공개', materialIds: ['비공개'] },
    { title: '경험', prompt: '', content: '', limit: { ...chars, extra: '비공개' }, memoRich: '비공개' },
  ],
};

test('양식은 공유할 필드만 새로 만들고 답변이나 링크를 읽지 않는다', () => {
  const p = structuredClone(source);
  const privateField = { get() { assert.fail('선택하지 않은 필드를 읽음'); } };
  Object.defineProperty(p, 'url', privateField);
  Object.defineProperty(p.questions[0], 'content', privateField);
  const file = pack(p);
  assert.deepEqual(file, {
    format: 'jasoseo', version: 1, answers: false,
    project: {
      name: p.name, role: p.role, deadline: p.deadline, defaultLimit: base,
      questions: [
        { title: '지원 동기', prompt: '질문\n원문', limit: base },
        { title: '경험', prompt: '', limit: chars },
      ],
    },
  });
  assert.deepEqual(parse(JSON.stringify(file)), file);
  assert.equal(toProject(file, full).questions[0].content, '');
});

test('보낼 때와 받을 때 답변과 링크를 독립적으로 선택하고 메모·첨삭·상태를 옮기지 않는다', () => {
  for (const answers of [true, false]) for (const link of [true, false]) {
    const file = pack(source, { answers, link });
    const json = JSON.stringify(file, null, 2);
    assert.doesNotMatch(json, /비공개/);
    assert.equal('url' in file.project, link);
    for (const q of file.project.questions) assert.equal('content' in q, answers);
    const parsed = parse('\uFEFF' + json);
    const blank = toProject(parsed);
    assert.equal(blank.url, '');
    assert.equal(blank.questions[0].content, '');
    const p = toProject(parsed, full);
    assert.equal(p.url, link ? source.url : '');
    assert.equal(p.questions[0].content, answers ? source.questions[0].content : '');
    assert.equal(p.status, 'writing');
    assert.equal(p.pinned, false);
    assert.equal('id' in p, false);
    assert.equal('updatedAt' in p, false);
    for (const q of p.questions) {
      assert.equal('id' in q, false);
      assert.equal('status' in q, false);
      assert.equal('hasWritten' in q, false);
      assert.equal(q.memo, '');
      assert.equal(q.memoRich, null);
      assert.deepEqual(q.comments, []);
      assert.deepEqual(q.materialIds, []);
    }
    assert.deepEqual(pack(p, { answers, link }), file);
    p.questions[0].limit.max = 7;
    p.questions[0].comments.push({});
    assert.equal(p.defaultLimit.max, 1200);
    assert.deepEqual(p.questions[1].comments, []);
    assert.deepEqual(parsed, file);
  }
});

test('문항이 없거나 일부 설정만 저장한 예전 지원서도 읽는다', () => {
  const blank = pack({ name: '빈 양식', url: 'http://localhost:8080', questions: [] }, { link: true });
  const imported = toProject(parse(JSON.stringify(blank)), { link: true });
  assert.deepEqual(imported.questions, []);
  assert.deepEqual(pack(imported, { link: true }), blank);
  const p = pack({ name: '기존', defaultLimit: { unit: 'chars', max: 600 },
    questions: [{}, { limit: { unit: 'none' } }, { limit: { min: 250, max: 0 } }] }).project;
  assert.deepEqual(p.defaultLimit, { unit: 'chars', min: 0, max: 600, enc: 'utf8', nl: 1 });
  assert.deepEqual(p.questions[0].limit, p.defaultLimit);
  assert.deepEqual(p.questions[1].limit, { ...p.defaultLimit, unit: 'none', max: 0 });
  assert.equal(p.questions[2].limit.min, 250);
});

test('예전에 잘못 저장된 마감과 분량이 있어도 내보내고 원본은 바꾸지 않는다', () => {
  const p = structuredClone(source);
  p.deadline = '20261-12-30T10:00';
  p.defaultLimit = { ...base, min: 1500 };
  p.questions[1].limit = { ...chars, min: 900 };
  const before = structuredClone(p);
  const file = pack(p, full);
  assert.equal(file.project.deadline, '');
  assert.deepEqual(file.project.defaultLimit, { ...base, min: 0 });
  assert.deepEqual(file.project.questions[0].limit, { ...base, min: 0 });
  assert.deepEqual(file.project.questions[1].limit, chars);
  assert.equal(file.project.questions[0].content, source.questions[0].content);
  assert.deepEqual(parse(JSON.stringify(file)), file);
  assert.deepEqual(p, before);
  assert.deepEqual(repairs(p), { deadline: true, limit: true });
  assert.deepEqual(repairs(source), { deadline: false, limit: false });
});

test('백업, 잘못된 구조, 숨은 답변·메모, 잘못된 날짜와 분량은 미리보기 전에 거른다', () => {
  for (const raw of ['일반 텍스트', '[]', 'null', '{"projects":[],"materials":[],"specs":[]}']) {
    assert.throws(() => parse(raw), /jasoseo/);
  }
  for (const change of [
    f => f.version++, f => f.answers = 'false', f => f.answers = true, f => f.project.memo = '메모',
    f => f.project.name = ' ', f => f.project.role = {}, f => f.project.questions = {},
    f => f.project.questions.push(null), f => f.project.questions[0].prompt = 42,
    f => f.project.questions[0].content = '숨은 답변', f => f.project.questions[0].comments = [],
    f => f.project.deadline = '202612-03-01', f => f.project.deadline = '2027-02-29',
    f => f.project.deadline = '2026-01-01T24:00', f => f.project.defaultLimit.nl = 3,
    f => f.project.defaultLimit.min = 1500, f => f.project.defaultLimit.max = -1,
    f => f.project.defaultLimit.unit = 'unknown', f => f.project.questions[0].limit.enc = 'other',
    f => f.project.questions[0].limit.min = 1.5, f => f.project.questions[0].limit.max = '800',
  ]) {
    const file = pack(source);
    change(file);
    assert.throws(() => parse(JSON.stringify(file)), String(change));
    assert.throws(() => toProject(file, full), String(change));
  }
});

test('로그인 정보가 있거나 http, https 이외의 주소는 가져오지 않는다', () => {
  for (const url of ['data:text/plain,hi', 'file:///tmp', 'javascript:void(0)', '//example.org',
    'https://name:pass@example.org', 'https://', 'https://exa\nmple.org']) {
    const file = pack(source);
    file.project.url = url;
    assert.throws(() => parse(JSON.stringify(file)), /링크/);
    assert.throws(() => pack({ ...source, url }, { link: true }), /링크/);
  }
});

test('한글 파일 크기는 UTF-8 바이트로 검사하고 문항 수를 제한한다', () => {
  const content = '한'.repeat(Math.ceil(MAX_BYTES / 3));
  const p = { name: '예시', questions: [{ content }] };
  assert.throws(() => pack(p, full), /5MB/);
  assert.throws(() => parse(content), /5MB/);
  assert.throws(() => pack({ ...p, questions: Array(501).fill({}) }), /500개/);
  assert.doesNotThrow(() => pack(p));
});

test('같은 이름의 양식과 답변을 새 지원서로 각각 추가해도 원본이 유지된다', async t => {
  const { api } = await startServer(t);
  const original = await api('POST', '/projects', toProject(pack(source, full), full));
  const file = parse(JSON.stringify(pack(original, full)));
  const template = await api('POST', '/projects', toProject(file));
  const copy = await api('POST', '/projects', toProject(file, full));
  const projects = [original, template, copy];
  assert.equal(new Set(projects.map(p => p.id)).size, 3);
  assert.equal(new Set(projects.flatMap(p => p.questions.map(q => q.id))).size, 6);
  assert.equal(template.questions[0].content, '');
  assert.deepEqual(pack(copy, full), file);
  assert.deepEqual(await api('GET', '/projects/' + original.id), original);
});
