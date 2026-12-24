'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

function editor(view) {
  const S = { dataDir: 'folder', materials: [], specs: [], route: { view, [view === 'specs' ? 'sid' : 'mid']: 'a' } };
  const project = { id: 'p', questions: [{ id: 'q', materialIds: [] }] };
  const localStorage = Object.create({
    setItem(k, v) { this[k] = v; }, getItem(k) { return this[k]; }, removeItem(k) { delete this[k]; },
  });
  const ctx = {
    S, localStorage, project, ACTIONS: {}, window: { addEventListener() {} },
    EditorSave: { async insertListItem(type, item) { S[type].push(item); } },
    findProject: () => project, markDirty() { project.dirty = true; },
    $: () => null, render() {}, renderNav() {}, toast() {}, materialSaved() {}, setTimeout: () => 0, clearTimeout() {},
    dirtyLists: [], markListDirty(type) { ctx.dirtyLists.push(type); },
  };
  ctx.drafts = vm.runInNewContext(fs.readFileSync(require.resolve('../public/library-drafts.js'), 'utf8') + '\nLibraryDrafts', ctx);
  return ctx;
}

test('스펙은 빈 양식을 떠나면 버리고, 입력한 초안만 같은 데이터 폴더에서 복구한다', async () => {
  const { drafts, S, localStorage } = editor('specs');
  drafts.start('specs', { id: 'a' });
  await drafts.save();
  assert.equal(S.specs.length, 0);
  assert.equal(Object.keys(localStorage).length, 0);
  delete S.route.sid;
  drafts.leaveBlank();
  assert.equal(drafts.get('a'), undefined);
  S.route.sid = 'a';
  const item = { id: 'a', name: 'TEPS', language: '영어' };
  drafts.start('specs', item);
  drafts.update(item, true);
  S.dataDir = 'elsewhere';
  drafts.load();
  assert.equal(drafts.get('a'), undefined);
  S.dataDir = 'folder';
  drafts.load();
  assert.equal(drafts.get('a').language, '영어');
  assert.equal(S.specs.length, 0);
  await Promise.all([drafts.save(), drafts.save()]);
  assert.equal(S.specs.length, 1);
  assert.equal(S.specs[0].draft, undefined);
  assert.equal(Object.keys(localStorage).length, 0);
});

test('소재는 저장에 실패하면 초안을 남기고, 저장된 뒤에만 목록에 넣고 원래 문항과 연결한다', async () => {
  const { S, drafts, EditorSave, project } = editor('materials');
  const item = { id: 'a', title: '수업' };
  drafts.start('materials', item, { pid: 'p', qid: 'q' });
  await drafts.resume();
  assert.equal(S.materials.length, 0); // 빈 소재는 저장하지 않는다
  drafts.update(item, true);
  const insert = EditorSave.insertListItem;
  EditorSave.insertListItem = async () => { throw new Error('저장 실패'); };
  await assert.rejects(drafts.resume());
  assert.deepEqual(project.questions[0].materialIds, []);
  assert.equal(S.materials.length, 0);
  drafts.load();
  assert.equal(drafts.get('a').title, '수업');
  EditorSave.insertListItem = insert;
  await drafts.resume();
  assert.deepEqual(project.questions[0].materialIds, ['a']);
  assert.equal(project.dirty, true);
  assert.equal(S.materials.length, 1);
  assert.equal(S.materials[0].draft, undefined);
});

test('소재를 저장하는 사이에 더 쓴 글도 목록에 남고, 쓰던 객체가 그대로 이어진다', async () => {
  const ctx = editor('materials'), { S, drafts, EditorSave } = ctx;
  const item = { id: 'a', notes: '첫 줄' };
  drafts.start('materials', item);
  drafts.update(item, true);
  const insert = EditorSave.insertListItem;
  EditorSave.insertListItem = async (type, sent) => {
    item.notes = '첫 줄 그리고 더';
    drafts.update(item, true);
    await insert(type, sent);
  };
  await drafts.resume();
  assert.equal(S.materials[0], item);
  assert.equal(S.materials[0].notes, '첫 줄 그리고 더');
  assert.deepEqual(ctx.dirtyLists, ['materials']);
  assert.equal(Object.keys(ctx.localStorage).length, 0);
});
