'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const noop = () => {};
function motion(reduce = false) {
  const document = { hidden: false, addEventListener: noop, removeEventListener: noop };
  return vm.runInNewContext(fs.readFileSync(require.resolve('../public/motion.js'), 'utf8') + ';AppMotion', {
    document, AbortController, console: { warn: noop }, setTimeout, addEventListener: noop, removeEventListener: noop,
    matchMedia: () => ({ matches: reduce }), innerHeight: 800,
  });
}

const papers = {
  '준비 실패': null,
  '창 크기가 바뀜': { fits: () => false },
  '정상': { fits: () => true, move: update => update() },
  '갱신 전에 멈춤': { fits: () => true, move: async () => { throw new Error('WebGL'); } },
  '갱신 뒤에 멈춤': { fits: () => true, move: async update => { await update(); throw new Error('WebGL'); } },
};
function tearOf(paper) {
  const tear = { closed: 0, take: async () => paper && { ...paper, play: paper.move, join: paper.move }, close: () => { tear.closed++; } };
  return tear;
}

for (const sheet of ['tearSheet', 'joinSheet']) {
  test(`${sheet}: 종이를 쓰지 못해도 화면 갱신은 꼭 한 번 실행한다`, async () => {
    for (const [name, paper] of Object.entries(papers)) {
      let updates = 0;
      const tear = tearOf(paper);
      await motion()[sheet](tear, async () => { updates++; });
      assert.equal(updates, 1, name);
      // 잘 찢은 종이만 되돌릴 때 쓰려고 남긴다.
      assert.equal(tear.closed, name === '정상' && sheet === 'tearSheet' ? 0 : 1, name);
    }
    let updates = 0;
    await motion()[sheet](null, async () => { updates++; });
    assert.equal(updates, 1, '움직임 줄이기');
  });
}

test('갱신 오류는 숨기지 않는다', async () => {
  const tear = tearOf(papers['정상']);
  await assert.rejects(motion().tearSheet(tear, async () => { throw new Error('갱신 실패'); }), /갱신 실패/);
  assert.equal(tear.closed, 1);
});

test('지울 줄이 화면에 없거나 동작을 줄인 환경에서는 바로 한 번만 갱신한다', async () => {
  const row = top => ({ getBoundingClientRect: () => ({ top, bottom: top + 58 }) });
  const listOf = rows => ({ querySelectorAll: () => rows, getBoundingClientRect: () => ({ top: 0, bottom: 600 }) });
  for (const [reduce, rows, gone] of [[false, [row(700)], true], [false, [row(10)], false], [true, [row(10)], true]]) {
    let updates = 0;
    await motion(reduce).dropRows({ list: listOf(rows), gone: () => gone, update: () => { updates++; } });
    assert.equal(updates, 1);
  }
});
