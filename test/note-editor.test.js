'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { html, model } = require('../public/note-editor.js');
const { read, plain, format, changeList, replace, enter, marker, caret, maskAt } = model;
const range = (row, col, endRow, endCol) => ({ anchor: { row, col }, focus: { row: endRow, col: endCol } });
const rich = lines => JSON.parse(JSON.stringify({ version: 1, lines }));

test('브라우저에서 의존성 없이 NoteEditor를 제공한다', () => {
  const page = {};
  vm.runInNewContext(fs.readFileSync(require.resolve('../public/note-editor.js'), 'utf8'), page);
  assert.equal(typeof page.NoteEditor.mount, 'function');
  assert.equal(page.NoteEditor.html('새 메모'), html('새 메모'));
});

test('기존 평문에서 공백, 여러 줄, 빈 줄, 한글 자모, 목록 표시를 유지한다', () => {
  const text = '  안녕 👋🏾  \n\n- 문항\n  - 소제목\n    - 가\n\t끝\n';
  const lines = read(text);
  assert.equal(plain(lines), text);
  assert.deepEqual(lines.map(line => line.level), [0, 0, 1, 2, 3, 0, 0]);
  assert.deepEqual(read(text, rich(lines)), lines);
  assert.equal(plain(read('첫 줄\r\n둘째 줄')), '첫 줄\n둘째 줄');
});

test('원문과 저장 서식의 태그·속성 문자열은 실행 가능한 HTML이 되지 않는다', () => {
  const text = '<img src=x onerror="x"> & </div><script>alert(1)</script>';
  const lines = format(read(text), range(0, 0, 0, text.length), 1);
  const saved = rich(lines);
  saved.lines[0].style = 'position:fixed';
  saved.lines[0].onclick = 'alert(2)';
  const rendered = html(text, saved);
  assert.match(rendered, /<b>&lt;img/);
  assert.doesNotMatch(rendered, /<script|<img|position:fixed|onclick|<style/);
  saved.lines[0].level = '1" onmouseover="alert(1)';
  assert.equal(html(text, saved), html(text));
  assert.equal(html(text, '<b onclick=x>악성 태그</b>'), html(text));
  assert.equal(html('새 원문', rich(lines)), html('새 원문'));
});

test('선택 방향을 보존한 부분 서식과 중첩된 굵게·기울임·밑줄·취소선 토글', () => {
  const text = '세종학당\n준비 자료';
  const selected = range(1, 2, 0, 2);
  let lines = read(text);
  for (const flag of [1, 2, 4, 8]) lines = format(lines, selected, flag);
  assert.equal(maskAt(lines, selected), 15);
  assert.deepEqual(lines[0].runs, [['세종', 0], ['학당', 15]]);
  assert.deepEqual(lines[1].runs, [['준비', 15], [' 자료', 0]]);
  assert.match(html(text, rich(lines)), /<s><u><i><b>학당<\/b><\/i><\/u><\/s>/);
  for (const flag of [1, 2, 4, 8]) lines = format(lines, selected, flag);
  assert.deepEqual(lines, read(text));
});

test('행 시작의 - 뒤 공백만 글머리로 변환하고 이후 내용은 유지한다', () => {
  const result = marker(read('  -항목'), caret(0, 3));
  assert.equal(plain(result.lines), '  - 항목');
  assert.equal(result.lines[0].level, 2);
  assert.deepEqual(result.sel, caret(0, 0));
  assert.equal(marker(read('중간-'), caret(0, 3)), null);
  assert.equal(marker(read('---'), caret(0, 3)), null);
});

test('여러 줄 들여쓰기·내어쓰기와 세 단계 이상 목록을 지원한다', () => {
  const sel = range(0, 0, 2, 0);
  let lines = changeList(read('가\n나\n다'), sel, 'list');
  for (let i = 0; i < 8; i++) lines = changeList(lines, sel, 'in');
  assert.deepEqual(lines.map(line => line.level), [6, 6, 0]);
  lines = changeList(lines, sel, 'out');
  assert.deepEqual(lines.map(line => line.level), [5, 5, 0]);
  lines = changeList(lines, sel, 'list');
  assert.equal(plain(lines), '가\n나\n다');
});

test('Enter는 같은 깊이에서 이어 쓰고 빈 항목에서 목록을 끝낸다', () => {
  const lines = read('    - 세종학당');
  const split = enter(lines, caret(0, 2), false, 0);
  assert.equal(plain(split.lines), '    - 세종\n    - 학당');
  const blank = enter(split.lines, caret(1, 2), false, 0);
  assert.equal(plain(blank.lines), '    - 세종\n    - 학당\n    - ');
  const exit = enter(blank.lines, blank.sel, false, 0);
  assert.equal(plain(exit.lines), '    - 세종\n    - 학당\n');
  assert.equal(exit.lines[2].level, 0);
});

test('Shift+Enter는 같은 항목 안에서 줄을 바꾸며 들여쓰기와 저장 후 복원이 유지된다', () => {
  const split = enter(read('- 세종학당'), caret(0, 2), true, 0);
  assert.equal(plain(split.lines), '- 세종\n학당');
  const lines = changeList(split.lines, split.sel, 'in');
  assert.equal(plain(lines), '  - 세종\n학당');
  assert.deepEqual(lines.map(line => line.level), [2, 2]);
  assert.equal(lines[1].soft, true);
  assert.deepEqual(read(plain(lines), rich(lines)), lines);
  const next = enter(lines, caret(1, 2), false, 0);
  assert.equal(plain(next.lines), '  - 세종\n학당\n  - ');
});

test('여러 줄을 평문으로 교체해도 양끝과 남은 서식 및 선택 위치가 보존된다', () => {
  const before = format(read('앞 삭제\n삭제 뒤'), range(0, 0, 1, 4), 1);
  const after = replace(before, range(0, 2, 1, 2), '새 글\r\n- 항목', 0, 'paste');
  assert.equal(plain(after.lines), '앞 새 글\n- 항목 뒤');
  assert.deepEqual(after.lines[0].runs, [['앞 ', 1], ['새 글', 0]]);
  assert.deepEqual(after.lines[1].runs, [['항목', 0], [' 뒤', 1]]);
  assert.deepEqual(after.sel, caret(1, 2));
  assert.equal(plain(before), '앞 삭제\n삭제 뒤');
});
