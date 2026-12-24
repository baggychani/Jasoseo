'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const { appVersion, readChanges, releaseNotes } = require('../packaging/release-notes');
const { isNewer } = require('../setup-update');

function page({ seen = null, prefs = null, projects = [], blocked = false, version = '1.2.0', list, fail = false } = {}) {
  const saved = { whatsNewSeen: seen, prefs }, opened = [];
  const items = {}, picker = { addEventListener(type, fn) { this[type] = fn; } };
  const nodes = { '#modal-root': { children: blocked ? [1] : [] }, '#wn-version': picker, '#wn-items': items };
  const ctx = vm.createContext({
    APP_VERSION: version, ACTIONS: {}, S: { projects }, esc: String, toast() {},
    opt: (value, label) => `<option value="${value}">${label}</option>`,
    store: { get: (k, fb) => saved[k] ?? fb, set: (k, v) => { saved[k] = v; } },
    $: key => nodes[key],
    openModal: html => opened.push(html),
    fetch: async () => ({ ok: !fail, json: async () => list }),
  });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../public/whats-new.js'), 'utf8') + ';globalThis.api = WhatsNew;', ctx);
  return { saved, opened, show: () => ctx.api.showAfterUpdate(), manual: ctx.ACTIONS['whats-new'],
    select(value) { picker.change({ target: { value } }); return items.innerHTML; } };
}
const list = ['1.10.0', '1.2.0', '1.1.0', '1.0.4'].map(version => ({ version, items: [{ title: 'T' + version, text: '' }] }));
const shown = html => [...html.matchAll(/<b>T([^<]+)<\/b>/g)].map(m => m[1]);

test('업데이트 뒤 한 번만 띄우고 건너뛴 버전은 선택 목록에서 새 소식으로 구분한다', async () => {
  const p = page({ seen: '1.0.4', list });
  await p.show();
  await p.show();
  assert.equal(p.opened.length, 1);
  assert.deepEqual(shown(p.opened[0]), ['1.2.0']);
  assert.match(p.opened[0], /1\.2\.0 \(현재\)/);
  assert.match(p.opened[0], /1\.1\.0 \(새 소식\)/);
  assert.doesNotMatch(p.opened[0], /1\.0\.4 \(새 소식\)/);
  assert.doesNotMatch(p.opened[0], /1\.10\.0/);
  assert.deepEqual(shown(p.select('1.1.0')), ['1.1.0']);
  assert.deepEqual(shown(p.select('1.0.4')), ['1.0.4']);
  assert.deepEqual(shown(p.select('1.2.0')), ['1.2.0']);
});

test('지난 내역이 많아도 선택한 한 버전의 내용만 그린다', async () => {
  const history = Array.from({ length: 200 }, (_, i) => {
    const version = i === 0 ? '4.3.12' : '3.0.' + (200 - i);
    return { version, items: [{ title: 'T' + version, text: '변경 내용' }] };
  });
  const p = page({ list: history, version: '4.3.12' });
  await p.manual();
  assert.equal(p.opened[0].match(/<option /g).length, history.length);
  assert.deepEqual(shown(p.opened[0]), ['4.3.12']);
  assert.deepEqual(shown(p.select('3.0.1')), ['3.0.1']);
  assert.deepEqual(shown(p.select('4.3.12')), ['4.3.12']);
  assert.equal(p.opened.length, 1);
  assert.equal(p.saved.whatsNewSeen, null);
});

test('이 기능이 없던 버전에서 오면 지금 버전만 보여 주고, 처음 설치했으면 띄우지 않는다', async () => {
  const old = page({ projects: [{}], list });
  await old.show();
  assert.deepEqual(shown(old.opened[0]), ['1.2.0']);
  const first = page({ list });
  await first.show();
  assert.equal(first.opened.length, 0);
  assert.equal(first.saved.whatsNewSeen, '1.2.0');
});

test('다른 창이 떠 있거나 불러오지 못하면 다음에 열 때 보여 준다', async () => {
  for (const state of [{ blocked: true }, { fail: true }]) {
    const p = page({ seen: '1.1.0', list, ...state });
    await p.show();
    assert.equal(p.opened.length, 0);
    assert.equal(p.saved.whatsNewSeen, '1.1.0');
  }
});

test('지금 버전의 바뀐 점이 맨 위에 있고 릴리스 설명에 들어간다', () => {
  const changes = readChanges();
  assert.equal(changes[0].version, appVersion(), '버전을 올리면 public/changes.json에 바뀐 점을 적어야 합니다.');
  changes.slice(1).forEach((c, i) => assert.ok(isNewer(changes[i].version, c.version), '새 버전부터 차례로 적습니다.'));
  for (const c of changes) assert.ok(c.items.length && c.items.every(i => i.title && i.text));
  assert.match(releaseNotes(), new RegExp(changes[0].items[0].title));
  assert.throws(() => releaseNotes('9.9.9'), /바뀐 점이 없습니다/);
});
