'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { createChatGPT } = require('../chatgpt');
const { extractSpec } = require('../spec-extract');

// 1픽셀 테스트 이미지. 실제 문서, 네트워크, 사용자 설정을 사용하지 않는다.
const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
const jpeg = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEAYABgAAD/2wBDAAMCAgMCAgMDAwMEAwMEBQgFBQQEBQoHBwYIDAoMDAsKCwsNDhIQDQ4RDgsLEBYQERMUFRUVDA8XGBYUGBIUFRT/2wBDAQMEBAUEBQkFBQkUDQsNFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBT/wAARCAABAAEDASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwD8qqKKKAP/2Q==';
const body = { kind: 'cert', images: [png] };
const answer = (fields) => async () => ({ model: 'test', text: JSON.stringify(fields) });

test('형식·실제 이미지 헤더·해상도·개수·용량을 외부 호출 전에 검사한다', async () => {
  const huge = Buffer.from(png.split(',')[1], 'base64');
  huge.writeUInt32BE(7000, 16);
  const read = test.mock.fn();
  for (const images of [[], [null], Array(5).fill(png), ['https://example.invalid/file'], ['file:///C:/local'],
    [png + '!'], [png.replace('png', 'jpeg')], [jpeg.replace('jpeg', 'png')], ['data:image/jpeg;base64,aGVsbG8=']]) {
    await assert.rejects(extractSpec({ kind: 'cert', images }, read), { status: 400 });
  }
  await assert.rejects(extractSpec({ kind: '__proto__', images: [png] }, read), { status: 400 });
  for (const image of [huge.toString('base64'), 'A'.repeat(5600000)]) {
    await assert.rejects(extractSpec({ kind: 'cert', images: ['data:image/png;base64,' + image] }, read), { status: 413 });
  }
  assert.equal(read.mock.callCount(), 0);
});

test('종류별 반환 필드를 제한하고 날짜와 만료일을 임의로 추정하지 않는다', async () => {
  const samples = {
    cert: { name: '한국어교원', grade: '2급', issuer: '가상기관', date: '2024-02-29', number: 'AB-2024-001' },
    lang: { language: '영어', name: 'OPIc', score: 'IH', number: '001234', date: '2025-07-01', expires: '2027-06-30' },
    award: { name: '말하기 대회', grade: '대상' },
    edu: { name: '글쓰기 연수', hours: '24시간', date: '2026-05-04', end: '2026-05-07' },
    activity: { name: '가상 봉사단', date: '2020-04', end: '2022-03', issuer: '봉사' },
    school: { name: '가상대학교', grade: '국어학', major2: '경영학', minor: '경제학', score: '4.1 / 4.5', date: '2019-03' },
  };
  for (const [kind, fields] of Object.entries(samples)) {
    const result = await extractSpec({ kind, images: [jpeg] }, answer({
      number: '555-666', ...fields, kind: 'malicious', person: '개인정보', notes: '추가 메모', noExpiry: true, id: 'x',
    }));
    assert.deepEqual(result, { kind, fields, model: 'test' });
  }
});

test('학력만 상위 소속을 빼고 실제 전공명이 학부인 경우 보존한다', async () => {
  const extract = fields => extractSpec({ kind: 'school', images: [png] }, answer(fields)).then(r => r.fields);
  assert.deepEqual(await extract({ name: '가상대학교', grade: '인문대학 철학과', major2: '인문대학 언어학과', minor: '사회과학대학 > 사회학과' }),
    { name: '가상대학교', grade: '철학과', major2: '언어학과', minor: '사회학과' });
  assert.deepEqual(await extract({ grade: '컴퓨터공학부', major2: '공과대학 / 건축학부 건축학전공', minor: '인문대학철학과' }),
    { grade: '컴퓨터공학부', major2: '건축학전공', minor: '철학과' });
  assert.deepEqual(await extract({ grade: '사회과학대학 국제 지역학과', major2: '공과대학 전기전자공학부' }),
    { grade: '국제 지역학과', major2: '전기전자공학부' });
  const result = await extractSpec({ kind: 'activity', images: [png] }, answer({ grade: '인문대학 학생회장' }));
  assert.equal(result.fields.grade, '인문대학 학생회장');
});

test('학력 판독 지침에 최하위 전공 구분을 명시한다', async () => {
  await extractSpec({ kind: 'school', images: [png] }, async ({ instructions }) => {
    assert.match(instructions, /단과대학/);
    assert.match(instructions, /학부 자체/);
    return { text: '{"grade":"철학과"}' };
  });
});

test('개인 식별 정보, 잘못된 날짜, HTML·수식, 빈 응답은 자동 채움에서 제외한다', async () => {
  for (const data of [
    { number: '000000-0000000', grade: '010-0000-0000', name: 'name@example.org', issuer: '성명: 예시' },
    { date: '2023-02-29', expires: '2028-02-31' }, { date: '2026-01-01', expires: '2025-11-20' },
    { name: '<em>값</em>', grade: '=SUM(1)', issuer: '이름\n복사', number: '미기재' }, { name: '가'.repeat(121) },
    { issuer: { x: '샘플' }, notes: '메모' }, {}, null, [{ name: '여러 대상' }],
  ]) await assert.rejects(extractSpec(body, answer(data)), { status: 422 });
  await assert.rejects(extractSpec({ ...body, kind: 'activity' }, answer({ date: '2026-11-01' })), { status: 422 });
  await assert.rejects(extractSpec(body, async () => ({ text: '잘못된 형식' })), { status: 422 });
});

test('서비스 오류 원문은 노출하지 않고 요청 취소를 전파한다', async () => {
  for (const status of [400, 401, 429, 503]) {
    const fail = async () => { throw Object.assign(new Error('원문 노출 금지'), { status }); };
    await assert.rejects(extractSpec(body, fail), e => !e.message.includes('원문') && e.status === (status === 400 ? 502 : status));
  }
  const stop = new AbortController();
  const read = test.mock.fn(async (input, signal) => {
    stop.abort();
    signal.throwIfAborted();
  });
  await assert.rejects(extractSpec(body, read, stop.signal), { status: 499 });
  await assert.rejects(extractSpec(body, read, stop.signal), { status: 499 });
  assert.equal(read.mock.callCount(), 1);
});

test('가상 ChatGPT 스트림에서 증빙만 전달하고 기존 텍스트 대화도 유지한다', async t => {
  const calls = [], logs = [];
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    if (url.endsWith('/models')) return Response.json({ data: [{ id: 'mock' }] });
    assert.ok(url.endsWith('/responses'));
    calls.push(JSON.parse(init.body));
    const delta = ['{"name":"실험 자격증"}', '텍스트 응답', 'A'.repeat(4200)][calls.length - 1];
    const frame = event => 'data: ' + JSON.stringify(event) + '\r\n\r\n';
    return new Response(frame({ type: 'response.output_text.delta', delta }) + frame({ type: 'response.completed' }));
  });
  t.mock.method(fs, 'readFileSync', () => JSON.stringify({ tokens: { access: 'fake', expiresAt: Date.now() + 3600000 } }));
  t.mock.method(fs, 'writeFileSync', () => {});
  t.mock.method(fs, 'renameSync', () => {});
  const gpt = createChatGPT({ dir: 'dummy', appName: 'test', log: (...args) => logs.push(args) });
  const out = await extractSpec({ kind: 'cert', images: [jpeg, png], instructions: '추가 지시문', notes: '사적인 메모' }, gpt.readSpecImages);
  assert.deepEqual(out, { kind: 'cert', model: 'mock', fields: { name: '실험 자격증' } });
  assert.equal(calls[0].store, false);
  assert.equal(calls[0].input.length, 1);
  assert.doesNotMatch(JSON.stringify(calls[0]), /추가 지시문|사적인 메모/);
  assert.deepEqual(calls[0].input[0].content.slice(1), [jpeg, png].map(image_url => ({ type: 'input_image', image_url, detail: 'auto' })));
  const parts = [];
  await gpt.chat({ instructions: '질문', input: [{ role: 'user', text: '글' }] }, chunk => parts.push(chunk));
  assert.deepEqual(parts, ['텍스트 응답']);
  assert.deepEqual(calls[1].input, [{ role: 'user', content: '글' }]);
  await assert.rejects(extractSpec(body, gpt.readSpecImages), { status: 422 });
  assert.deepEqual(logs, []);
});
