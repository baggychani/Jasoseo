'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { compare, applyChange, createSession } = require('../public/compare.js');

// 좌우 본문, 각 행, 강조 조각의 합과 인덱스가 항상 원문과 일치해야 한다.
function verify(result) {
  for (const [from, source, target] of [['left', result.base, result.current], ['right', result.current, result.base]]) {
    let end = 0;
    for (const row of result.rows) {
      const side = row[from];
      assert.equal(side.start, end);
      assert.equal(side.text, source.slice(end, side.end));
      assert.equal(side.parts.map(p => p.text).join(''), side.text);
      assert.equal(row.left.parts.filter(p => p.type === 'equal').map(p => p.text).join(''),
        row.right.parts.filter(p => p.type === 'equal').map(p => p.text).join(''));
      end = side.end;
    }
    assert.equal(end, source.length);
    assert.equal(result.mapOffset(from, 0, 'before'), 0);
    assert.equal(result.mapOffset(from, source.length), target.length);
    let last = 0;
    for (let i = 0; i <= source.length; i += Math.max(1, Math.floor(source.length / 100))) {
      const before = result.mapOffset(from, i, 'before');
      const after = result.mapOffset(from, i);
      assert.ok(last <= before && before <= after && after <= target.length);
      last = after;
    }
  }
  // 기존 좌표에 맞춰 뒤에서부터 모두 반영하면 기준본과 같아야 한다.
  let text = result.current;
  for (const { id, rowIndex, left, right } of [...result.changes].reverse()) {
    assert.equal(result.rows[rowIndex].changeId, id);
    text = text.slice(0, right.start) + left.text + text.slice(right.end);
  }
  assert.equal(text, result.base);
}

test('브라우저 스크립트로도 DOM이나 모듈 로더 없이 동작한다', () => {
  const context = {};
  vm.runInNewContext(fs.readFileSync(require.resolve('../public/compare.js'), 'utf8'), context);
  assert.equal(context.JasoCompare.compare('원문', '수정').changes.length, 1);
});

test('한국어 조사만 바뀐 어절을 글자 단위로 강조한다', () => {
  const result = compare('학당에서 만났습니다.', '학당으로 만났습니다.');
  verify(result);
  const { left, right } = result.changes[0];
  assert.deepEqual(left.parts[1], { type: 'delete', text: '에서' });
  assert.deepEqual(right.parts[1], { type: 'insert', text: '으로' });
  assert.equal(left.parts[0].text, '학당');
});

test('결합 이모지와 분해된 자모를 쪼개지 않는다', () => {
  const result = compare('👩‍🏫 한', '👩‍💻 할');
  verify(result);
  assert.deepEqual(result.changes[0].left.parts.map(p => p.text), ['👩‍🏫', ' ', '한']);
});

test('비슷한 두 문장 사이에 새 문장이 끼어도 변경 행을 정렬한다', () => {
  const base = '뉴델리 교실에서 공부했습니다.\n다음 활동입니다.';
  const current = '뉴델리 교실에서 수업했습니다.\n새로운 문장입니다.\n다음 활동도 있습니다.';
  const result = compare(base, current);
  verify(result);
  assert.deepEqual(result.rows.map(row => row.type), ['replace', 'insert', 'replace']);
  assert.equal(applyChange(result, 1), '뉴델리 교실에서 수업했습니다.\n다음 활동도 있습니다.');
  assert.equal(result.current, current);
});

test('문장과 문단 단위 전환, 앞뒤 순환, 선택 적용, 실행 취소', () => {
  const base = '학교에서 가르쳤습니다. 교재를 썼습니다.\n공통 문단';
  const current = '학당에서 가르쳤습니다. 교재를 보완했습니다.\n공통 문단';
  const session = createSession(base, current);
  assert.equal(session.activeId, 0);
  assert.equal(session.next().id, 1);
  assert.equal(session.next().id, 0);
  assert.equal(session.prev().id, 1);
  assert.equal(session.apply(), '학당에서 가르쳤습니다. 교재를 썼습니다.\n공통 문단');
  assert.equal(session.apply(), base);
  assert.equal(session.active, null);
  assert.equal(session.undo(), '학당에서 가르쳤습니다. 교재를 썼습니다.\n공통 문단');
  assert.equal(session.undo(), current);
  assert.equal(session.canUndo, false);
  assert.equal(session.setGranularity('paragraph').changes.length, 1);
  assert.equal(session.apply(), base);
  assert.equal(session.undo(), current);
});

test('버전, 다른 문항, 외부 첨삭 원문을 교체해도 작성 중인 글은 유지된다', () => {
  const session = createSession('제출본', '현재 글');
  for (const text of ['다른 문항', '첨삭 <자료>\n다음 문장', '']) {
    session.setBase(text);
    assert.equal(session.result.current, '현재 글');
    assert.equal(session.result.base, text);
  }
  session.apply();
  session.setCurrent('직접 편집');
  assert.equal(session.canUndo, false);
  assert.equal(session.undo(), '직접 편집');
  assert.throws(() => session.select(-1), RangeError);
  assert.throws(() => session.apply(9), RangeError);
  assert.throws(() => session.setBase(null), TypeError);
});

test('추가된 마지막 문장의 공백과 줄바꿈을 함께 반영한다', () => {
  for (const separator of [' ', '\r\n', '\n']) {
    const base = '첫 문장.', current = base + separator + '끝 문장.';
    for (const [a, b] of [[base, current], [current, base]]) {
      const result = compare(a, b);
      verify(result);
      assert.equal(result.changes.length, 1);
      assert.equal(applyChange(result, 0), a);
    }
  }
});

test('문단 끝의 새 문장 하나만 뺄 때 남은 문장의 간격과 개행을 유지한다', () => {
  for (const suffix of ['', '\n다음 문단.', '\r\n다음 문단.']) {
    const result = compare('첫 문장.' + suffix, '첫 문장. 둘째 문장. 셋째 문장.' + suffix);
    verify(result);
    assert.equal(result.changes.length, 2);
    assert.equal(applyChange(result, 0), '첫 문장. 셋째 문장.' + suffix);
    assert.equal(applyChange(result, 1), '첫 문장. 둘째 문장.' + suffix);
  }
});

test('동기 스크롤에서 삽입 구간의 양끝과 뒤의 공통 문장 위치를 환산한다', () => {
  const result = compare('첫 문장. 끝 문장.', '첫 문장. 삽입. 끝 문장.');
  const x = result.base.indexOf('끝'), y = result.current.indexOf('끝');
  assert.equal(result.mapOffset('left', x, 'before'), x);
  assert.equal(result.mapOffset('left', x), y);
  assert.equal(result.mapOffset('right', x + 1), x);
  assert.equal(result.mapOffset('right', y + 2), x + 2);
  verify(result);
});

test('빈 글과 동일한 글에는 적용할 변화가 없다', () => {
  for (const text of ['', '한글\r\n \t\n', '   ']) {
    const session = createSession(text, text);
    assert.equal(session.next(), null);
    assert.equal(session.prev(), null);
    assert.equal(session.apply(), text);
    assert.equal(session.result.changes.length, 0);
    verify(session.result);
  }
});

test('다양한 개행·반복 문장·공백·유니코드에서 원문과 좌표를 보존한다', () => {
  let seed = 20261216;
  const pick = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
  const tokens = ['', '\n', '\r\n', '\r', '   ', '\t', '학교.', '학교. ', '글?', '👋🏽', 'É', '가', '<x>'];
  const make = () => Array.from({ length: Math.floor(pick() * 18) }, () => tokens[Math.floor(pick() * tokens.length)]).join('');
  for (let i = 0; i < 200; i++) {
    const a = make(), b = make();
    verify(compare(a, b, { granularity: i % 2 ? 'paragraph' : 'sentence' }));
  }
});

test('긴 글의 연산량을 제한해도 적용과 원문 복원은 유지된다', () => {
  for (const [a, b] of [['가'.repeat(8000), '나'.repeat(8000)], ['가\n'.repeat(20000), '나\n'.repeat(20000)], ['가'.repeat(150000), '나']]) {
    const result = compare(a, b);
    assert.equal(result.coarse, true);
    verify(result);
    assert.equal(applyChange(result, 0), a);
  }
});
