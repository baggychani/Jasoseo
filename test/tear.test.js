'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const noop = () => {};
function motion() {
  const document = { hidden: false, addEventListener: noop, removeEventListener: noop };
  return vm.runInNewContext(fs.readFileSync(require.resolve('../public/motion.js'), 'utf8') + ';AppMotion', {
    document, AbortController, console: { warn: noop }, setTimeout, addEventListener: noop, removeEventListener: noop,
    matchMedia: () => ({ matches: false }),
  });
}

test('화면을 찢지 못해도 삭제 뒤의 화면 갱신은 꼭 한 번 실행한다', async () => {
  const papers = {
    '준비 실패': null,
    '창 크기가 바뀜': { fits: () => false },
    '정상': { fits: () => true, play: update => update(), dispose: noop },
    '갱신 전에 멈춤': { fits: () => true, play: async () => { throw new Error('WebGL'); }, dispose: noop },
    '갱신 뒤에 멈춤': { fits: () => true, play: async update => { await update(); throw new Error('WebGL'); }, dispose: noop },
  };
  for (const [name, paper] of Object.entries(papers)) {
    let updates = 0;
    await motion().tearSheet(Promise.resolve(paper), async () => { updates++; });
    assert.equal(updates, 1, name);
  }
});

test('찢은 뒤에는 종이를 치우고, 갱신 오류는 숨기지 않는다', async () => {
  let disposed = 0;
  const paper = { fits: () => true, play: update => update(), dispose: () => { disposed++; } };
  await assert.rejects(motion().tearSheet(paper, async () => { throw new Error('갱신 실패'); }), /갱신 실패/);
  assert.equal(disposed, 1);
});
