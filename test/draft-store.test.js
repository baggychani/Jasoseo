'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const JasoDrafts = require('../public/draft-store');

function memory() {
  const map = new Map();
  return {
    get length() { return map.size; },
    key: i => [...map.keys()][i],
    getItem: k => map.get(k) ?? null,
    setItem: (k, v) => map.set(k, v),
    removeItem: k => map.delete(k),
  };
}

test('열린 창의 임시본을 건드리지 않고 이전 형식과 닫힌 창의 후보를 구분한다', async () => {
  const db = memory(), live = new Set();
  const locks = {
    request: async (name, hold) => { live.add(name); await hold(); },
    query: async () => ({ held: [...live].map(name => ({ name })) }),
  };
  const open = owner => JasoDrafts.create({ storage: () => db, owner, locks });
  const a = open('a'), b = open('b'), c = open('c');
  const draft = t => ({ t, project: { id: 'p', questions: [{ content: String(t) }] } });
  db.setItem('draft:p', JSON.stringify(draft(1)));
  a.save(draft(2));
  b.save(draft(3));
  c.save(draft(4));
  c.clear('p');
  assert.deepEqual((await c.scan()).drafts.map(d => d.value.t), [1]);
  live.delete('jasoseorab-draft:a');
  live.delete('jasoseorab-draft:b');
  // 업데이트 전에 열렸던 창도 실제로 닫힌 뒤에만 복구 대상으로 본다.
  live.add('jasoseol-draft:a');
  assert.deepEqual((await c.scan()).drafts.map(d => d.value.t), [3, 1]);
  live.delete('jasoseol-draft:a');
  const { drafts } = await c.scan();
  assert.deepEqual(drafts.map(d => d.value.t), [3, 2, 1]);
  assert.ok(c.remove(drafts[1]));
  db.setItem('draft:p', JSON.stringify(draft(5)));
  assert.equal(c.remove(drafts[2]), false);
  assert.deepEqual((await c.scan()).drafts.map(d => d.value.t), [5, 3]);
});

// 저장 모듈의 외부 명령과 브라우저 이벤트만 사용한다. 화면과 서버는 실행하지 않는다.
function browser(db, owner, api, { dataDir = 'folder', folderId = '', locks = { query: async () => ({ held: [] }) } } = {}) {
  const noop = () => {};
  const events = {};
  const question = { id: 'q', content: '직전' };
  const project = { id: 'p', questions: [question] };
  const S = {
    projects: [project], materials: [], specs: [], current: { pid: 'p', qid: 'q' },
    dataDir, listFolderId: folderId, matVersion: '', specVersion: '',
    edited: new Set(['p/q']), dirty: new Set(), recoveryDrafts: new Map(), prefs: {},
  };
  let id = 0;
  const context = {
    localStorage: db, JasoDrafts, crypto: { randomUUID: () => owner }, navigator: { sendBeacon: () => true, locks },
    structuredClone, render: noop, closeModal: noop, editingModal: noop, openModal: html => { context.modal = html; },
    fmtTime: String, esc: String, deleteButton: () => '',
    events, Blob, S, project, question, api, ACTIONS: {}, setTimeout: noop, clearTimeout: noop,
    findProject: pid => S.projects.find(p => p.id === pid),
    curProject: () => project, curQuestion: () => question,
    uid: () => String(++id), pad: String, toast: noop, $$: () => [],
    window: { addEventListener: (name, fn) => { events[name] = fn; } },
    document: { visibilityState: 'visible', addEventListener: noop },
  };
  const source = fs.readFileSync(require.resolve('../public/editor-save.js'), 'utf8');
  vm.runInNewContext(source + '\nObject.assign(globalThis, EditorSave);', context);
  return context;
}

test('저장 대기와 버전 요청 중 이어 쓴 본문을 별도 이탈 기록에 남긴다', async () => {
  const db = memory(), requests = [];
  let finishSave, finishVersion;
  const app = browser(db, 'a', async (method, route, data) => {
    requests.push(JSON.parse(JSON.stringify(data)));
    if (requests.length === 1) return new Promise(resolve => { finishSave = resolve; });
    if (data.type === 'manual') return new Promise(resolve => { finishVersion = resolve; });
    return { updatedAt: 4 };
  });
  app.markDirty(app.project);
  const pending = app.checkpoint('저장한 시점');
  const wait = () => new Promise(resolve => setImmediate(resolve));
  await wait();
  assert.equal(app.hasPendingWrites(), true);
  app.question.content = '저장 대기 중';
  app.markDirty(app.project);
  finishSave({ updatedAt: 2 });
  await wait();
  assert.equal(requests[1].content, '직전');
  app.question.content = '버전 요청 중';
  app.markDirty(app.project);
  finishVersion({});
  await pending;
  assert.ok(app.S.edited.has('p/q'));
  await app.leaveCurrent();
  await app.saveAll();
  assert.equal(requests.at(-1).type, 'auto');
  assert.equal(requests.at(-1).content, '버전 요청 중');
  assert.equal(app.hasPendingWrites(), false);
  assert.equal(db.length, 0);
});

test('먼저 저장한 요청의 응답은 그 뒤 붙여넣은 기록을 지우지 않는다', async () => {
  const db = memory(), sent = [];
  let acknowledge;
  const app = browser(db, 'a', async (method, route, data) => {
    sent.push(Array.from(data._pasteRecords, record => record.content));
    if (sent.length === 1) return new Promise(resolve => { acknowledge = resolve; });
    return { updatedAt: 3 };
  });
  function paste(text) {
    app.rememberPaste(app.project, app.question);
    app.question.content = text;
    app.markDirty(app.project);
  }
  paste('첫 교체');
  const first = app.saveNow();
  await new Promise(resolve => setImmediate(resolve));
  paste('두 번째 교체');
  acknowledge({ updatedAt: 2 });
  await first;
  assert.equal(app.hasPendingWrites(), true);
  assert.equal(db.length, 1);
  await app.saveNow();
  assert.deepEqual(sent, [['직전'], ['첫 교체']]);
  assert.equal(db.length, 0);
});

test('실패한 자동 기록은 재실행 때 원문 그대로 재시도하고 성공 뒤에만 지운다', async () => {
  const db = memory();
  const first = browser(db, 'a', async () => { throw new Error('오프라인'); });
  await first.leaveCurrent();
  await first.saveAll();
  assert.equal(first.hasPendingWrites(), true);
  assert.equal(db.length, 1);
  const writes = [];
  const next = browser(db, 'b', async (method, route, value) => { writes.push(value.content); });
  next.question.content = '서버의 다른 글';
  await next.loadRecoveryDrafts();
  await next.saveAll();
  assert.deepEqual(writes, ['직전']);
  assert.equal(db.length, 0);
});

test('소재 저장이 진행 중이면 다시 불러오지 않고 창 종료를 경고한다', async () => {
  let resolveSave, calls = 0;
  const app = browser(memory(), 'a', () => {
    calls++;
    return new Promise(resolve => { resolveSave = resolve; });
  });
  app.S.edited.clear();
  app.markListDirty('materials');
  const pending = app.saveList('materials');
  await new Promise(resolve => setImmediate(resolve));
  await app.events.focus();
  assert.equal(calls, 1);
  let warned = false;
  app.events.beforeunload({ preventDefault: () => { warned = true; } });
  assert.ok(warned);
  resolveSave({ version: 'new' });
  await pending;
  assert.equal(app.hasPendingWrites(), false);
});

test('종료 시 전송만 접수된 자동 기록은 다음 실행에서 확인할 때까지 유지한다', async () => {
  const db = memory(), app = browser(db, 'a', async () => {});
  app.events.beforeunload({ preventDefault: () => assert.fail('본문 저장 후에는 종료를 막지 않는다') });
  assert.equal(db.length, 1);
  const next = browser(db, 'b', async () => {});
  await next.loadRecoveryDrafts();
  await next.saveAll();
  assert.equal(db.length, 0);
});

test('한 문항의 기록 전송이 실패해도 다른 문항 기록은 순서대로 저장한다', async () => {
  const db = memory(), sent = [];
  let retry = false;
  const app = browser(db, 'writer', async (method, route, data) => {
    if (!retry && route.endsWith('/q')) throw new Error('실패');
    sent.push(data.content);
  });
  await app.leaveCurrent();
  app.project.questions.push({ id: 'other', content: '두 번째 문항' });
  app.S.current.qid = 'other';
  app.S.edited.add('p/other');
  await app.leaveCurrent();
  await app.saveAll();
  assert.deepEqual(sent, ['두 번째 문항']);
  assert.ok(app.hasPendingWrites());
  retry = true;
  await app.saveAll();
  assert.deepEqual(sent, ['두 번째 문항', '직전']);
  assert.equal(app.hasPendingWrites(), false);
});

test('창을 닫을 때 보내지 못한 목록은 닫힌 창의 것만 복구 후보로 나온다', async () => {
  const db = memory(), live = new Set();
  const locks = {
    request: async (name, hold) => { live.add(name); await hold(); },
    query: async () => ({ held: [...live].map(name => ({ name })) }),
  };
  const open = owner => JasoDrafts.create({ storage: () => db, owner, locks, listFolder: () => 'id:folder' });
  const a = open('a'), b = open('b');
  assert.ok(a.saveList({ kind: 'materials', t: 1, base: 'v1', list: [{ id: 'm' }] }));
  assert.deepEqual((await b.scan()).lists, []);
  live.delete('jasoseorab-draft:a');
  const { lists } = await b.scan();
  assert.equal(lists.length, 1);
  assert.equal(lists[0].value.base, 'v1');
  assert.ok(b.remove(lists[0]));
  assert.deepEqual((await b.scan()).lists, []);
  b.saveList({ kind: 'specs', t: 2, base: 'v2', list: [] });
  b.clearList('specs');
  assert.equal(db.length, 0);
});

test('창을 닫을 때 한도를 넘어 못 보낸 지원서·목록은 임시본으로 남고 다음에 열면 이어서 저장한다', async () => {
  const db = memory(), sent = [];
  const closing = browser(db, 'a', async () => { throw new Error('창을 닫는 중'); });
  const beacons = [];
  closing.navigator.sendBeacon = url => { beacons.push(url); return false; }; // 64KB 초과와 같은 결과
  closing.S.materials = [{ id: 'm1', text: '새 소재' }];
  closing.S.matVersion = 'v1';
  closing.markMatDirty();
  closing.question.content = '닫기 직전';
  closing.markDirty(closing.project);
  db.removeItem('draft:p:a');
  const event = { preventDefault() {} };
  closing.events.beforeunload(event);
  assert.equal(event.returnValue, '');
  assert.ok(beacons.includes('/api/projects/p'));
  assert.ok(beacons.includes('/api/materials'));
  assert.equal(JSON.parse(db.getItem('draft:p:a')).project.questions[0].content, '닫기 직전');
  const key = 'list-draft-v2:materials:a:dir%3Afolder';
  assert.deepEqual(JSON.parse(db.getItem(key)).list, [{ id: 'm1', text: '새 소재' }]);

  const reopened = browser(db, 'b', async (method, route, data) => {
    sent.push([method, route, JSON.parse(JSON.stringify(data))]);
    return { version: 'v2' };
  });
  reopened.S.matVersion = 'v1';
  assert.equal(await reopened.recoverListDrafts(), true);
  await reopened.saveAll();
  assert.deepEqual(sent.find(([, route]) => route === '/materials'),
    ['PUT', '/materials', { base: 'v1', dataDir: 'folder', list: [{ id: 'm1', text: '새 소재' }], _window: 'b' }]);
  assert.equal(reopened.S.matVersion, 'v2');
  assert.equal(db.getItem(key), null);
  assert.equal(await reopened.recoverListDrafts(), false);
});

for (const kind of ['materials', 'specs']) {
  test(`${kind} 저장이 진행 중일 때 추가 입력하고 창을 닫아도 마지막 변경이 남는다`, async () => {
    const db = memory(), sent = [];
    let done;
    const page = browser(db, 'a', async (_, url, body) => {
      sent.push(body.list[0].name);
      return new Promise(resolve => { done = resolve; });
    });
    page.S.edited.clear();
    page.S[kind] = [{ id: 'x', name: '처음' }];
    page.markListDirty(kind);
    const pending = page.saveList(kind);
    await new Promise(resolve => setImmediate(resolve));
    page.S[kind][0].name = '마지막';
    page.markListDirty(kind);
    page.navigator.sendBeacon = () => assert.fail('저장 중 중복 전송');
    page.events.beforeunload({ preventDefault() {} });
    assert.deepEqual(sent, ['처음']);
    assert.equal(JSON.parse(db.getItem(db.key(0))).list[0].name, '마지막');
    done({ version: 'v1' });
    await pending;
    assert.equal(JSON.parse(db.getItem(db.key(0))).base, 'v1');
    const next = browser(db, 'b', async (_, url, body) => {
      assert.equal(body.base, 'v1');
      sent.push(body.list[0].name);
      return { version: 'v2' };
    });
    next.S.matVersion = next.S.specVersion = 'v1';
    assert.ok(await next.recoverListDrafts());
    await next.saveAll();
    assert.deepEqual(sent, ['처음', '마지막']);
    assert.equal(db.length, 0);
  });
}

test('경로만 쓰는 폴더와 고유 번호가 있는 폴더의 미전송 목록을 서로 섞지 않는다', async () => {
  const db = memory(), writes = [];
  const api = async (_, url, body) => {
    writes.push([body.dataDir, body.folderId, body.list[0].name]);
    return { version: 'v1' };
  };
  for (const [dataDir, folderId] of [['A', ''], ['B', 'one']]) {
    const page = browser(db, 'writer', api, { dataDir, folderId });
    page.S.materials = [{ id: 'id', name: dataDir }];
    page.markMatDirty();
  }
  for (const [dataDir, folderId] of [['', ''], ['C', ''], ['B', 'two'], ['B', '']]) {
    const next = browser(db, 'new', api, { dataDir, folderId });
    assert.equal(await next.recoverListDrafts(), false);
    assert.equal(next.listRecoveryButton('materials'), '');
    assert.equal(next.S.materials.length, 0);
  }
  assert.deepEqual(writes, []);
  assert.equal(db.length, 2);
  const next = browser(db, 'b', api, { dataDir: 'B', folderId: 'one' });
  await next.recoverListDrafts();
  await next.saveAll();
  assert.deepEqual(writes, [['B', 'one', 'B']]);
  assert.equal(db.length, 1);
});

test('복구 요청에 실패하면 원래 사본을 유지하고 성공한 뒤에만 치운다', async () => {
  const db = memory(), writer = browser(db, 'writer');
  writer.S.materials = [{ id: '1', title: '남겨 둘 글' }];
  writer.markMatDirty();
  const key = db.key(0), before = db.getItem(key);
  let offline = true;
  const page = browser(db, 'new', async () => {
    if (offline) throw new Error('서버 끊김');
    return { version: '저장' };
  });
  assert.ok(await page.recoverListDrafts());
  await page.saveAll();
  assert.equal(db.getItem(key), before);
  assert.equal(page.hasPendingWrites(), true);
  offline = false;
  await page.saveAll();
  assert.equal(db.length, 0);
});

test('여러 창의 미전송 목록은 선택한 사본만 복구하며 다른 사본은 남긴다', async () => {
  const db = memory(), sent = [];
  for (const owner of ['첫째', '둘째']) {
    const page = browser(db, owner);
    page.S.specs = [{ id: 'id', name: owner }];
    page.markListDirty('specs');
  }
  let fail = true;
  const next = browser(db, 'reader', async (_, url, body) => {
    if (fail) throw new Error('저장 실패');
    sent.push(body.list[0].name);
    return { version: 'v2' };
  });
  assert.equal(await next.recoverListDrafts(), false);
  assert.equal(db.length, 2);
  assert.equal(next.S.specs.length, 0);
  const button = { dataset: { kind: 'specs', index: '1' } };
  next.ACTIONS['list-drafts'](button);
  assert.match(next.modal, /첫째/);
  assert.match(next.modal, /둘째/);
  next.ACTIONS['list-draft-restore'](button);
  await next.saveAll();
  assert.equal(db.length, 2);
  fail = false;
  await next.saveAll();
  assert.equal(db.length, 1);
  assert.equal(sent.length, 1);
  assert.notEqual(JSON.parse(db.getItem(db.key(0))).list[0].name, sent[0]);
  next.ACTIONS['list-draft-discard']({ dataset: { kind: 'specs', index: '0' } });
  assert.equal(db.length, 0);
});

test('폴더 정보 없는 이전 버전 임시본과 열린 창을 구별할 수 없는 목록은 자동 저장하지 않는다', async () => {
  const db = memory();
  db.setItem('list-draft:materials:older', JSON.stringify({ kind: 'materials', base: '', list: [{ id: '1' }] }));
  const writer = browser(db, 'writer');
  writer.S.specs = [{ id: '2' }];
  writer.markListDirty('specs');
  const next = browser(db, 'reader', () => assert.fail('다른 폴더에 자동 저장'), { locks: null });
  assert.equal(await next.recoverListDrafts(), false);
  assert.equal(next.S.materials.length + next.S.specs.length, 0);
  next.ACTIONS['list-drafts']({ dataset: { kind: 'materials' } });
  assert.match(next.modal, /원래 폴더를 확인할 수 없습니다/);
  assert.match(next.listRecoveryButton('specs'), /1개/);
  assert.equal(db.length, 2);
});

test('종료 전 전송이 접수된 목록은 다음에 서버와 같을 때만 자동 정리한다', async () => {
  const db = memory(), writer = browser(db, 'writer');
  writer.S.edited.clear();
  writer.S.materials = [{ id: 'item', notes: '저장됨' }];
  writer.markMatDirty();
  writer.events.beforeunload({ preventDefault() {} });
  assert.equal(db.length, 1);
  const next = browser(db, 'reader', () => assert.fail('이미 저장한 내용을 중복 전송'));
  next.S.matVersion = 'new';
  next.S.materials = [{ id: 'item', notes: '다른 수정' }];
  assert.equal(await next.recoverListDrafts(), false);
  assert.match(next.listRecoveryButton('materials'), /1개/);
  next.S.materials = writer.S.materials;
  assert.equal(await next.recoverListDrafts(), false);
  assert.equal(db.length, 0);
});

test('두 창이 같은 목록을 복구할 때 이미 반영된 내용은 다시 덮어쓰지 않는다', async () => {
  const db = memory(), writer = browser(db, 'a');
  writer.S.materials = [{ id: '1', notes: '동일한 글' }];
  writer.markMatDirty();
  const reader = browser(db, 'b', async () => {
    throw Object.assign(new Error('충돌'), { status: 409, data: { conflict: true, server: writer.S.materials, version: 'ok' } });
  });
  await reader.recoverListDrafts();
  await reader.saveAll();
  assert.equal(reader.hasPendingWrites(), false);
  assert.ok(!reader.S.conflict);
  assert.equal(reader.S.matVersion, 'ok');
  assert.equal(db.length, 0);
});

test('선택한 목록 복구 중 충돌이 나도 원래 사본을 보관하고 강제 저장에도 폴더 정보를 보낸다', async () => {
  const db = memory(), folder = { dataDir: 'B', folderId: 'marker' };
  const writer = browser(db, 'a', null, folder);
  writer.S.materials = [{ id: '1', notes: '임시본' }];
  writer.markMatDirty();
  const sent = [];
  const reader = browser(db, 'b', async (_, url, body) => {
    sent.push([url, body.dataDir, body.folderId]);
    if (url.endsWith('?force=1')) return { version: 'ok' };
    throw Object.assign(new Error('충돌'), { status: 409, data: { conflict: true, server: [], version: 'new' } });
  }, folder);
  reader.S.matVersion = 'new';
  assert.equal(await reader.recoverListDrafts(), false);
  const restore = () => reader.ACTIONS['list-draft-restore']({ dataset: { kind: 'materials', index: '0' } });
  restore();
  await reader.saveAll();
  assert.equal(reader.S.conflict.kind, 'materials');
  await reader.ACTIONS['conflict-theirs']();
  assert.equal(db.length, 1);
  assert.match(reader.listRecoveryButton('materials'), /1개/);
  restore();
  await reader.saveAll();
  await reader.ACTIONS['conflict-mine']();
  assert.deepEqual(sent.at(-1), ['/materials?force=1', 'B', 'marker']);
  assert.equal(db.length, 0);
});
