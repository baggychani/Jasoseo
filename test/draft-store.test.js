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
function browser(db, owner, api) {
  const noop = () => {};
  const events = {};
  const question = { id: 'q', content: '직전' };
  const project = { id: 'p', questions: [question] };
  const S = {
    projects: [project], materials: [], specs: [], current: { pid: 'p', qid: 'q' },
    edited: new Set(['p/q']), dirty: new Set(), recoveryDrafts: new Map(), prefs: {},
  };
  let id = 0;
  const context = {
    localStorage: db, JasoDrafts, crypto: { randomUUID: () => owner }, navigator: { sendBeacon: () => true },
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
  const open = owner => JasoDrafts.create({ storage: () => db, owner, locks });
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
  assert.deepEqual(JSON.parse(db.getItem('list-draft:materials:a')).list, [{ id: 'm1', text: '새 소재' }]);

  const reopened = browser(db, 'b', async (method, route, data) => {
    sent.push([method, route, JSON.parse(JSON.stringify(data))]);
    return { version: 'v2' };
  });
  assert.equal(await reopened.recoverListDrafts(), true);
  await reopened.saveAll();
  assert.deepEqual(sent.find(([, route]) => route === '/materials'),
    ['PUT', '/materials', { base: 'v1', list: [{ id: 'm1', text: '새 소재' }] }]);
  assert.equal(reopened.S.matVersion, 'v2');
  assert.equal(db.getItem('list-draft:materials:a'), null);
  assert.equal(await reopened.recoverListDrafts(), false);
});
