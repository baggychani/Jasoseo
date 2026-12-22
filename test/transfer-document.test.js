'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { pack } = require('../public/jasoseo-file');
const { html, text } = require('../public/transfer-document');
const { byteLen } = require('../public/writing');

const application = {
  name: '가상 기관 & 재단', role: '기획 <교육>', deadline: '2027-01-01T00:00',
  url: 'https://example.org/apply?step=1&part=2',
  defaultLimit: { unit: 'charsNoSpace', min: 200, max: 500 },
  questions: [
    { title: '동기', prompt: '첫 줄\n두 번째 줄', content: '공유할 답변', comments: [{ quote: '인용문' }] },
    { title: '질문 </h3>', prompt: '<script>글자</script>', content: '<img src=x>', memo: '비공개',
      limit: { unit: 'bytes', min: 0, max: 1000, enc: 'euckr', nl: 2 } },
  ],
};

test('빈 양식은 분량과 연도·시각을 보존하고 두 형식 모두 답변을 넣거나 세지 않는다', () => {
  const file = pack(application);
  for (const output of [html(file), text(file, '시각', () => assert.fail('답변 측정'))]) {
    assert.match(output, /2027\. 01\. 01\. 00:00 마감/);
    assert.match(output, /200~500자 · 공백 제외/);
    assert.match(output, /1,000바이트 이내 · 한글 2B · 줄바꿈 2B/);
    assert.doesNotMatch(output, /공유할 답변|img src|인용문|비공개|example\.org/);
  }
});

test('미리보기와 PDF 원본은 파일에 적힌 태그를 글자로 표시한다', () => {
  const output = html(pack(application, { answers: true, link: true }));
  assert.match(output, /공유할 답변/);
  assert.match(output, /&lt;script&gt;글자&lt;\/script&gt;/);
  assert.match(output, /&lt;img src=x&gt;/);
  assert.match(output, /step=1&amp;part=2/);
  assert.doesNotMatch(output, /<script|<img|인용문|비공개/);
});

test('답변을 포함한 TXT에서 기존 작성량을 표시하고 줄바꿈을 통일한다', () => {
  const file = pack(application, { answers: true });
  const output = text(file, '내보내기 버전 · v0012', (answer, limit) => limit.unit === 'bytes'
    ? byteLen(answer, limit.enc, limit.nl) : [...answer.replace(/\s/g, '')].length);
  assert.match(output, /v0012/);
  assert.match(output, /작성 5자 · 200~500자/);
  assert.match(output, /작성 11바이트/);
  assert.match(output, /첫 줄\r\n두 번째 줄/);
  assert.doesNotMatch(output, /(?<!\r)\n|인용문|비공개|example\.org/);
});
