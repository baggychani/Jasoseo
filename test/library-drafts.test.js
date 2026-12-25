'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

function editor(view) {
  const S = { dataDir: 'folder', materials: [], specs: [], route: { view, [view === 'specs' ? 'sid' : 'mid']: 'a' } };
  const project = { id: 'p', questions: [{ id: 'q', materialIds: [] }] };
  const localStorage = Object.create({
    setItem(k, v) { this[k] = v; }, getItem(k) { return Object.hasOwn(this, k) ? this[k] : null; }, removeItem(k) { delete this[k]; },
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

test('저장이 끝났는데 남은 소재 임시본은 치우고, 더 쓴 글이 있을 때만 이어받는다', () => {
  const ctx = editor('materials'), { S, drafts, localStorage } = ctx;
  const key = 'jaso-library:folder:a';
  const leave = item => localStorage.setItem(key, JSON.stringify({ type: 'materials', item: { id: 'a', draft: true, ...item } }));
  S.materials = [{ id: 'a', notes: '저장된 글', updatedAt: 5 }];
  leave({ notes: '저장된 글', updatedAt: 5 });
  drafts.load();
  assert.equal(localStorage.getItem(key), null);
  assert.deepEqual(ctx.dirtyLists, []);

  // 치우지 않으면 소재를 지운 뒤 다시 켰을 때 되살아난다.
  S.materials = [];
  drafts.load();
  assert.equal(drafts.get('a'), undefined);

  S.materials = [{ id: 'a', notes: '저장된 글', updatedAt: 5 }];
  leave({ notes: '저장된 글에 더 쓴 글', updatedAt: 9 });
  drafts.load();
  assert.equal(S.materials[0].notes, '저장된 글에 더 쓴 글');
  assert.equal(S.materials[0].draft, undefined);
  assert.deepEqual(ctx.dirtyLists, ['materials']);
  assert.ok(localStorage.getItem(key));
  drafts.load();
  assert.equal(localStorage.getItem(key), null);
  assert.deepEqual(ctx.dirtyLists, ['materials']);
});

const dir = name => encodeURIComponent('C:\\Users\\me\\AppData\\Local\\' + name + '\\data');
const old = dir('Jasoseol'), now = dir('Jasoseorab');

test('옛 이름의 자료 폴더에 적어 둔 브라우저 기록을 새 폴더로 한 번만 옮긴다', () => {
  const { S, drafts, localStorage } = editor('specs');
  const get = key => localStorage.getItem(key);
  localStorage.setItem(`jaso-library:${old}:a`, JSON.stringify({ type: 'specs', item: { id: 'a', name: 'TEPS', draft: true } }));
  localStorage.setItem(`ai-chat:${old}:p`, '[1]');
  localStorage.setItem(`ai-chat:${now}:p`, '[2]');
  localStorage.setItem(`ai-scope:${old}`, '"current"');
  localStorage.setItem('ai-chat:elsewhere:p', '[3]');
  S.dataDir = 'folder';
  drafts.adoptOldFolder();
  assert.equal(get(`ai-chat:${old}:p`), '[1]');
  S.dataDir = decodeURIComponent(now);
  drafts.adoptOldFolder();
  drafts.adoptOldFolder();
  assert.equal(get(`ai-chat:${now}:p`), '[1,2]');
  assert.equal(get(`ai-scope:${now}`), '"current"');
  assert.equal(get(`ai-chat:${old}:p`), null);
  assert.equal(get('ai-chat:elsewhere:p'), '[3]');
  drafts.load();
  assert.equal(drafts.get('a').name, 'TEPS');
});

test('한 건이 손상되거나 저장되지 않아도 뒤의 대화와 전송 범위를 처리한다', () => {
  const { S, drafts, localStorage: db } = editor('specs');
  S.dataDir = decodeURIComponent(now);
  const bad = `ai-chat:${old}:bad`, retry = `ai-chat:${old}:retry`;
  db.setItem(bad, '{');
  db.setItem(retry, '[1]');
  db.setItem(`ai-chat:${old}:p`, '[1,2]');
  db.setItem(`ai-chat:${now}:p`, '[1,2,3]');
  db.setItem(`ai-scope:${old}`, '"full"');
  db.setItem(`ai-scope:${now}`, '"prompt"');
  const write = db.setItem;
  db.setItem = function (key, value) {
    if (key === `ai-chat:${now}:retry`) throw new Error('저장 공간 부족');
    write.call(this, key, value);
  };
  drafts.adoptOldFolder();
  assert.equal(db.getItem(bad), '{');
  assert.equal(db.getItem(`ai-chat:${now}:bad`), null);
  assert.equal(db.getItem(retry), '[1]');
  assert.equal(db.getItem(`ai-chat:${now}:p`), '[1,2,3]');
  assert.equal(db.getItem(`ai-chat:${old}:p`), null);
  assert.equal(db.getItem(`ai-scope:${now}`), '"prompt"');
  db.setItem = write;
  drafts.adoptOldFolder();
  assert.equal(db.getItem(retry), null);
  assert.equal(db.getItem(`ai-chat:${now}:retry`), '[1]');
});

test('두 폴더에서 다르게 쓴 초안은 둘 다 남기고 중간에 멈춰도 초안과 대화를 중복하지 않는다', () => {
  const { S, drafts, localStorage: db } = editor('specs');
  S.dataDir = decodeURIComponent(now);
  const spec = (id, name) => JSON.stringify({ type: 'specs', item: { id, name, draft: true } });
  db.setItem(`jaso-library:${old}:a`, spec('a', '옛 기록'));
  db.setItem(`jaso-library:${now}:a`, spec('a', '새 기록'));
  for (const folder of [old, now]) db.setItem(`jaso-library:${folder}:b`, spec('b', '동일'));
  db.setItem(`ai-chat:${old}:p`, '[1]');
  db.setItem(`ai-chat:${now}:p`, '[2]');
  const remove = db.removeItem;
  db.removeItem = () => { throw new Error('원본 정리 실패'); };
  drafts.adoptOldFolder();
  db.removeItem = remove;
  drafts.adoptOldFolder();
  drafts.load();
  assert.equal(drafts.get('a').name, '새 기록');
  assert.equal(drafts.get('b').name, '동일');
  const keys = Object.keys(db).filter(key => key.startsWith('jaso-library:'));
  assert.equal(keys.length, 3);
  const copy = keys.find(key => !/:[ab]$/.test(key));
  assert.equal(drafts.get(copy.split(':').at(-1)).name, '옛 기록');
  assert.equal(db.getItem(`ai-chat:${now}:p`), '[1,2]');
  assert.ok(!Object.keys(db).some(key => key.includes(old)));
});

test('연동 폴더 이름을 바꾸면 서버가 알려 준 이전 경로의 초안과 대화만 옮긴다', () => {
  const { S, drafts, localStorage: db } = editor('specs');
  const before = 'G:\\내 드라이브\\자소서데이터', from = encodeURIComponent(before);
  S.dataDir = 'G:\\내 드라이브\\Jasoseorab';
  db.setItem(`jaso-library:${from}:a`, JSON.stringify({ type: 'specs', item: { id: 'a', name: 'TEPS', draft: true } }));
  db.setItem(`ai-chat:${from}:p`, '[1]');
  drafts.adoptOldFolder(null);
  assert.equal(db.getItem(`ai-chat:${from}:p`), '[1]');
  drafts.adoptOldFolder(before);
  assert.equal(db.getItem(`ai-chat:${from}:p`), null);
  assert.equal(db.getItem(`ai-chat:${encodeURIComponent(S.dataDir)}:p`), '[1]');
  drafts.load();
  assert.equal(drafts.get('a').name, 'TEPS');
});
