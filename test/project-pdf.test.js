'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { startServer } = require('../test-support/server');
const { pack } = require('../public/jasoseo-file');
const { projectPdf } = require('../project-pdf');

const p = {
  name: '테스트 기관', role: '교육', deadline: '2026-12-30T13:00',
  questions: [{ title: '지원 동기', prompt: '지원한 이유를 적어 주세요.', content: '한글 답변\n'.repeat(80) }],
};

test('PDF는 검증한 지원서 파일만 받는다. HTML이나 숨은 답변을 받지 않는다', async t => {
  const { api, url } = await startServer(t);
  const file = pack(p);
  await assert.rejects(api('POST', '/project-pdf', { ...file, html: '<script>' }), { status: 400 });
  file.project.questions[0].content = '양식에 몰래 넣은 본문';
  await assert.rejects(api('POST', '/project-pdf', file), { status: 400 });
  const response = await fetch(url + '/api/project-pdf', { method: 'POST', body: 'text' });
  assert.equal(response.status, 415);
  assert.deepEqual(await api('GET', '/projects'), []);
});

test('PDF 변환은 한 번에 하나만 실행하고 중단되면 다음 요청을 받는다', async () => {
  const file = pack(p);
  const canceled = projectPdf(file, AbortSignal.abort());
  await assert.rejects(projectPdf(file, AbortSignal.abort()), { status: 429 });
  await assert.rejects(canceled, { status: 503 });
  await assert.rejects(projectPdf(null, AbortSignal.abort()), { status: 400 });
});

// 설치된 Chrome 또는 Edge를 실제로 실행하는 통합 검증만 선택해서 추가한다.
test('설치된 브라우저로 한글 글꼴을 내장한 여러 쪽 PDF를 만든다', { skip: process.env.JASO_TEST_PDF !== '1' }, async t => {
  const { url, api } = await startServer(t);
  const res = await fetch(url + '/api/project-pdf', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(pack(p, { answers: true })),
  });
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('content-type'), 'application/pdf');
  assert.equal(res.headers.get('cache-control'), 'no-store');
  const pdf = Buffer.from(await res.arrayBuffer()).toString('latin1');
  assert.match(pdf, /^%PDF-/);
  assert.match(pdf, /Pretendard/);
  assert.match(pdf, /\/ToUnicode/);
  assert.ok(pdf.match(/\/Type\s*\/Page\b/g)?.length >= 2);
  assert.deepEqual(await api('GET', '/projects'), []);
});
