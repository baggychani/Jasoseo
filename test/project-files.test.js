'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

test('파일 탭을 열기 전에 개수를 읽고, 변경 뒤 늦게 도착한 응답으로 되돌리지 않는다', async () => {
  const a = { id: 'a' }, b = { id: 'b' };
  let current = a;
  const requests = [], badge = {}, S = { fileCount: {} };
  const noop = () => {};
  const context = vm.createContext({
    S, ACTIONS: {}, curProject: () => current, findProject: id => [a, b].find(p => p.id === id),
    window: { addEventListener: noop },
    document: { addEventListener: noop, createElement: () => ({ addEventListener: noop }), body: { appendChild: noop } },
    api: (method, url) => new Promise(resolve => requests.push({ url, resolve })),
    $: () => null, $$: () => [badge], fmt: String,
  });
  const src = fs.readFileSync(require.resolve('../public/project-files.js'), 'utf8');
  const files = vm.runInContext(src + '\nProjectFiles;', context);
  const entering = files.enter(a);
  assert.equal(files.load(a), entering);
  assert.equal(requests.length, 1);
  assert.equal(requests[0].url, '/projects/a/files');
  const first = { name: 'first.pdf', size: 10, t: 1 }, second = { ...first, name: 'second.pdf' };
  requests[0].resolve([first, second]);
  await entering;
  assert.equal(badge.textContent, '2');
  const slow = files.load(a, true);
  const deleted = files.changed(a.id);
  requests[2].resolve([first]);
  await deleted;
  requests[1].resolve([first, second]);
  await slow;
  assert.equal(badge.textContent, '1');
  assert.equal(files.list(a).length, 1);
  const restored = files.changed(a.id);
  current = b;
  const switched = files.enter(b);
  requests[4].resolve([]);
  await switched;
  requests[3].resolve([first, second]);
  await restored;
  assert.equal(badge.textContent, '');
  assert.equal(S.fileCount.a, 2);
  assert.equal(S.fileCount.b, 0);
});
