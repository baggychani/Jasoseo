'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const noop = () => {};
const script = name => fs.readFileSync(require.resolve('../public/' + name + '.js'), 'utf8');

function page() {
  const nodes = {}, events = {};
  const root = nodes['#modal-root'] = { children: [] };
  const document = {
    addEventListener: (name, fn) => { (events[name] ||= []).push(fn); },
    querySelector: key => nodes[key], querySelectorAll: () => [],
    documentElement: { style: { setProperty: noop }, dataset: {} },
    body: { classList: { toggle: noop, add: noop }, appendChild: noop },
    createElement: () => ({ addEventListener: noop, select: noop, remove: noop }),
    execCommand: () => false,
  };
  nodes['#app'] = {};
  nodes['#toast'] = {};
  const ctx = vm.createContext({
    document, window: { addEventListener: document.addEventListener, innerWidth: 1200 }, navigator: {},
    JasoWriting: {}, NAV_I: {}, requestAnimationFrame: noop, setTimeout: noop, clearTimeout: noop,
    structuredClone, deleteButton: () => '', markDirty: noop, saveNow: noop, location: { hash: '#/p/A/q' },
    FormData: class { get() { return null; } },
  });
  const run = code => vm.runInContext(code, ctx);
  run(script('app'));
  const S = run('S'), actions = run('ACTIONS');
  const emit = (k, e) => events[k].forEach(fn => fn(e));
  return { ctx, run, nodes, root, S, actions, emit };
}

test('시작 중 자료 폴더가 바뀌면 복구를 멈추고 같은 폴더에서만 임시본을 읽는다', async () => {
  const { ctx, nodes, S } = page();
  ctx.watchUpdates = ctx.applyEditorPrefs = noop;
  nodes['#main'] = {};
  let folderId = 'other';
  ctx.api = async (_, url) => {
    if (url === '/info') return { revision: 9, dataDir: 'folder', sync: { folderId: 'right' } };
    if (url === '/projects') return [];
    return { list: [], version: '', dataDir: 'folder', folderId };
  };
  const called = [];
  ctx.SpecFiles = { setCounts: noop };
  ctx.EditorSave = {
    loadRecoveryDrafts: noop,
    recoverListDrafts() { called.push([S.dataDir, S.listFolderId]); },
  };
  ctx.LibraryDrafts = { adoptOldFolder: noop, load: noop, resume: async () => {} };
  ctx.aiPurgeChats = ctx.route = ctx.restoreUpdateForm = noop;
  ctx.MaterialFiles = { tidy: noop };
  ctx.WhatsNew = { showAfterUpdate: noop };
  ctx.PhoneNotes = { start: noop };
  await ctx.init();
  assert.match(nodes['#main'].innerHTML, /자료 폴더가 바뀌었습니다/);
  assert.deepEqual(called, []);
  folderId = 'right';
  await ctx.init();
  assert.deepEqual(called, [['folder', 'right']]);
});

test('소재 저장 뒤 파일이 복구되지 않았으면 휴지통 확인을 안내한다', async () => {
  const { ctx, nodes } = page();
  ctx.Blob = Blob;
  ctx.fetch = async () => ({
    ok: true, headers: { get: noop }, json: async () => ({ materialRecoveryPending: true }),
  });
  await ctx.api('PUT', '/materials');
  assert.match(nodes['#toast'].textContent, /휴지통/);
});

test('설정은 원래 지원서에만 저장한다. 순서 이동은 양식과 함께 저장한다', () => {
  const { ctx, run, nodes, root, S, actions, emit } = page();
  run(script('project-forms'));
  ctx.renderProject = noop;
  ctx.render = noop;
  const p = { id: 'A', name: 'A', defaultLimit: {}, questions: [{ id: 'q', title: 'old', limit: {} }, { id: 'r' }] };
  const b = { id: 'B', name: 'B', questions: [{ id: 'b' }] };
  S.projects = [p, b];
  S.current = { pid: 'A', qid: 'q' };
  S.route = { view: 'project', pid: 'A', qid: 'q' };
  let submit;
  const button = { addEventListener: noop, style: { setProperty: noop } };
  const form = {
    dataset: { form: 'question', qid: 'q' }, isConnected: true,
    addEventListener(k, fn) { if (k === 'submit') submit = fn; },
    closest: key => key === '.modal-back' ? button : null, querySelector: () => button, querySelectorAll: () => [],
    elements: { namedItem: () => ({ value: 'edited', checked: false, setCustomValidity: noop }) },
    requestSubmit: () => submit({ preventDefault: noop }),
  };
  nodes['#modal-root form[data-form]'] = form;
  root.children = [form];
  const move = { dataset: { d: '1' }, closest: () => form };
  const save = () => emit('keydown', { ctrlKey: true, code: 'KeyS', key: 's', preventDefault: noop, target: form });
  actions['question-settings']();
  actions['q-move'](move);
  assert.equal(p.questions[0].id, 'q');
  assert.match(ctx.modalDiscardMessage(), /저장하지 않고/);
  actions['q-move']({ ...move, dataset: { d: '-1' } });
  assert.equal(ctx.modalDiscardMessage(), '');
  actions['q-move'](move);
  S.current = { pid: 'B', qid: 'b' };
  actions['q-move'](move);
  actions['q-delete'](move);
  save();
  assert.equal(b.questions[0].id, 'b');
  assert.equal(p.questions[0].title, 'old');
  S.current = { pid: 'A', qid: 'q' };
  save();
  assert.equal(p.questions[1].title, 'edited');
  assert.equal(p.questions[1].prompt, 'edited');
  form.dataset = { form: 'project' };
  actions['project-settings']();
  S.current.pid = 'B';
  save();
  assert.equal(b.name, 'B');
  S.current.pid = 'A';
  save();
  assert.equal(p.name, 'edited');
});

test('복사 실패와 첨삭 취소를 알리고, 내보내기는 저장 충돌 중에도 먼저 미리보기를 연다', async () => {
  const { ctx, run, nodes, root, S, actions } = page();
  await ctx.copyText('text');
  assert.match(nodes['#toast'].textContent, /복사하지 못했습니다/);
  nodes['#note-dialog'] = { dataset: { changed: 'true' } };
  root.innerHTML = 'keep';
  ctx.confirm = () => false;
  actions['modal-close']();
  assert.equal(root.innerHTML, 'keep');
  S.current = { pid: 'A' };
  S.projects = [{ id: 'A', name: 'first', questions: [] }];
  let exports = 0, file;
  ctx.api = () => { exports++; };
  ctx.requireSaved = async () => { throw new Error('충돌'); };
  ctx.download = name => { file = name; };
  await run("ACTIONS['export-project']()");
  assert.equal(exports, 0);
  assert.equal(file, undefined);
  assert.equal(ctx.location.hash, '#/export/A');
});

test('PDF 인쇄는 저장과 독립적이고 원본이나 선택이 바뀌면 중단한다. 저장은 알림 없이 한 번만 한다', async () => {
  const { ctx, run, nodes, S } = page();
  const format = { value: 'jasoseo' }, buttons = {};
  let ready, change, prints = 0, downloads = 0, saves = 0;
  const form = {
    isConnected: true, elements: { namedItem: name => name === 'format' ? format : null },
    querySelector: key => buttons[key] ||= {},
    addEventListener: (_, handler) => { change = () => handler({ target: { name: 'format' } }); },
  };
  const sheet = { querySelector: () => null, replaceChildren: noop };
  const scroller = { getBoundingClientRect: () => ({ top: 0 }), scrollTo: noop };
  const stage = { dataset: {}, querySelector: key => ({
    '.xfer-rail': form, '.xfer-sheet': sheet, '.xfer-scroller': scroller,
  })[key] || {} };
  const root = { isConnected: true, dataset: {}, querySelector: () => stage };
  nodes['#main'] = { querySelector: () => root };
  ctx.MutationObserver = class { observe() {} };
  ctx.navSvg = () => '';
  ctx.LOGO = '';
  ctx.JasoseoFile = require('../public/jasoseo-file');
  ctx.TransferDocument = require('../public/transfer-document');
  ctx.createTransferPages = () => ({ reset: noop, load: (_, options, done) => { ready = done; } });
  const source = { id: 'A', updatedAt: 1, name: '기관', questions: [{ title: '동기' }] };
  S.projects = [source];
  S.route = { mode: 'export', pid: 'A' };
  ctx.api = async method => {
    if (method === 'GET') return source;
    saves++;
    return { exportedAt: Date.now(), version: 1 };
  };
  ctx.window.print = () => prints++;
  ctx.requireSaved = noop;
  ctx.download = () => downloads++;
  run(script('transfer'));
  run('renderTransfer()');
  const print = buttons['.xfer-print'];
  assert.equal(print.hidden, true);
  format.value = 'pdf';
  change();
  assert.equal(print.hidden, false);
  assert.match(stage.innerHTML, /type="submit"[^>]*>[^<]*<\/button>\s*<button type="button" class="btn xfer-print"[^>]*>인쇄/);
  await Promise.all([print.onclick(), print.onclick()]);
  assert.deepEqual([prints, downloads, saves], [1, 0, 0]);
  ready('pdf');
  await print.onclick();
  assert.deepEqual([prints, downloads, saves], [2, 0, 0]);
  form.onsubmit({ preventDefault: noop });
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual([prints, downloads, saves], [2, 1, 1]);
  assert.equal(nodes['#toast'].textContent, undefined);
  const pending = print.onclick();
  change();
  await pending;
  assert.equal(prints, 2);
  source.updatedAt++;
  await print.onclick();
  assert.equal(prints, 2);
  assert.equal(print.hidden, true);
  assert.equal(buttons['.xfer-reload'].hidden, false);
});

test('스펙 입력의 Tab 순서와 자동 만료일 갱신, 직접 입력한 만료일 보존', () => {
  const { run } = page();
  run(script('specs'));
  const field = run("specFieldHtml({ grade: '3급' }, SPEC_KINDS.cert.fields[1])");
  assert.match(field, /sf-copy" tabindex="-1"/);
  const update = run('updateLanguageExpiry');
  const x = { kind: 'lang', name: 'TEPS', date: '2024-02-10' };
  update(x, ['date']);
  assert.equal(x.expires, '2026-02-09');
  x.date = '2025-04-11';
  update(x, ['date']);
  assert.equal(x.expires, '2027-04-10');
  x.expires = '2028-01-02';
  update(x, ['expires'], true);
  x.date = '2026-03-11';
  update(x, ['date']);
  assert.equal(x.expires, '2028-01-02');
  const manual = { ...x, expires: '2030-01-01' };
  update(manual, ['date']);
  assert.equal(manual.expires, '2030-01-01');
});

test('스펙 파일을 읽는 동안 개수와 추가 버튼을 먼저 표시하고 빈 카드만 교체한다', async () => {
  const { run, ctx, nodes, S } = page();
  run(script('specs'));
  run(script('project-files'));
  run(script('spec-files'));
  S.route = { view: 'specs', sid: 'x' };
  S.specs = [{ id: 'x' }];
  ctx.UPLOAD_I = '';
  ctx.AttachmentControls = { remove: () => '' };
  const count = nodes['#spec-fcount'] = {};
  let cards, renders = 0;
  const files = nodes['#spec-files'] = {
    dataset: {}, querySelectorAll: () => [],
    querySelector: selector => selector === '.fc-items' ? cards : null,
    set innerHTML(html) {
      renders++;
      this.html = html;
      cards = html.includes('class="fc-items"') ? {} : null;
    },
  };
  const specFiles = run('SpecFiles');
  specFiles.setCounts({ x: 4 });
  ctx.api = async () => Array.from({ length: 4 }, (_, i) => ({ name: i + '.txt', size: 12 }));
  const loading = specFiles.load('x');
  assert.equal(count.textContent, 4);
  assert.match(files.html, /파일 추가/);
  assert.equal(cards.innerHTML.match(/fc-skel/g).length, 4);
  await loading;
  assert.equal(renders, 1);
  assert.equal(cards.innerHTML.match(/spec-file-view/g).length, 4);
  assert.doesNotMatch(cards.innerHTML, /fc-skel/);
  ctx.api = async () => [];
  await specFiles.load('x', true);
  assert.equal(count.textContent, '');
  assert.match(files.html, /원본 파일 올리기/);
});

test('파일 개수가 같아도 버전이 바뀌면 목록 캐시를 비운다', async () => {
  const { run, ctx } = page();
  run(script('spec-files'));
  const files = run('SpecFiles');
  files.setCounts({ x: 1 }, { x: 'a' });
  ctx.api = async () => [{ name: 'old.pdf' }];
  await files.readList('x');
  assert.equal(files.cached('x')[0].name, 'old.pdf');
  assert.equal(files.setCounts({ x: 1 }, { x: 'b' }), true);
  assert.equal(files.cached('x'), undefined);
  assert.equal(files.missing()[0], 'x');
});

test('증빙을 한 폴더에 저장할 때 이름과 크기가 같아도 모두 보존한다', async () => {
  const { ctx, run, nodes, actions } = page();
  const saved = new Map();
  ctx.liveItems = () => [{ id: 'AAA', kind: 'cert' }, { id: 'BBB', kind: 'cert' }];
  ctx.SpecFiles = {
    specFileUrl: id => id,
    cached: () => [{ name: '증빙.txt', size: 3 }],
    missing: () => [],
  };
  ctx.window.showDirectoryPicker = async () => ({
    name: 'folder',
    getFileHandle: async (name, options) => {
      if (!options && !saved.has(name)) throw Object.assign(new Error(), { name: 'NotFoundError' });
      return { createWritable: async () => name };
    },
  });
  ctx.fetch = async id => ({ ok: true, body: { pipeTo: async name => saved.set(name, id) } });
  let select;
  nodes['#fb-query'] = { addEventListener: noop };
  nodes['.fb'] = { addEventListener: (event, fn) => { select = fn; } };
  run(script('specs'));
  run(script('spec-file-browser'));
  await run('renderSpecFilesView(document)');
  select({ target: { id: 'fb-all', checked: true } });
  await actions['fb-save']();
  assert.deepEqual([...saved], [['증빙.txt', 'AAA'], ['증빙 (2).txt', 'BBB']]);
});

test('소재를 삭제하는 동안 문항 연결을 숨기고 같은 ID를 되살리면 연결이 나타난다', async () => {
  const { ctx, run, actions, S } = page();
  ctx.navSvg = () => '';
  ctx.saveList = async () => {};
  ctx.markMatDirty = noop;
  run(script('materials'));
  const m = { id: 'm' };
  S.projects = [{ id: 'p', questions: [{ id: 'q', materialIds: ['m'] }] }];
  S.current = { pid: 'p', qid: 'q' };
  S.materials = [m];
  assert.equal(run('materialCount()'), 1);
  await actions['delete-material']({ dataset: { mid: 'm' }, isConnected: true });
  assert.equal(run('materialCount()'), 0);
  S.materials.push(m);
  assert.equal(run('materialCount()'), 1);
});

test('답변 검색은 쉼표와 공백을 섞어도 모든 검색어를 포함한 문항만 강조한다', () => {
  const { nodes, run, S } = page();
  run(script('search'));
  let input;
  nodes['#main'] = {};
  nodes['#search-input'] = { addEventListener: (_, fn) => { input = fn; } };
  const results = nodes['#search-results'] = { replaceChildren() { this.innerHTML = ''; } };
  S.projects = [{ id: 'p', name: '예시', questions: [
    { id: 'q1', title: '경험', content: '리더십 및 봉사 활동' },
    { id: 'q2', title: '성격', content: '봉사' },
  ] }];
  S.searchQuery = '';
  run('renderSearch()');
  function search(value) { input({ target: { value } }); return results.innerHTML; }
  const result = search('리더십 봉사');
  assert.match(result, /1개 문항/);
  assert.match(result, /<mark>리더십<\/mark> 및 <mark>봉사<\/mark>/);
  assert.equal(search('리더십, 봉사'), result);
  assert.equal(search(', 리더십，、 봉사,, 봉사 '), result);
  assert.match(search('리더십, 봉사, 갈등'), /결과가 없습니다/);
  assert.equal(search(' ,，、 '), '');
});

test('모달은 첫 입력에 포커스를 주고 변경된 값만 닫기 전에 확인한 뒤 실행 버튼으로 돌아간다', async () => {
  const { ctx, root, nodes, emit } = page();
  ctx.queueMicrotask = queueMicrotask;
  ctx.CustomEvent = class { constructor(type, init) { this.type = type; this.detail = init.detail; } };
  const doc = ctx.document, title = {};
  function focus() { doc.activeElement = this; }
  const opener = { isConnected: true, focus };
  const input = { value: '원래', defaultValue: '원래', focus, closest: () => null, getClientRects: () => [1] };
  let closed;
  const dialog = nodes['#modal-root .modal'] = {
    isConnected: true, contains: () => false, hasAttribute: () => false, setAttribute: noop,
    querySelector: () => title, querySelectorAll: () => [{ disabled: true }, input],
    dispatchEvent: event => { closed = event; },
  };
  nodes['#modal-root form[data-form]'] = { dataset: {}, querySelectorAll: () => [input] };
  nodes['#app'].contains = el => el === opener;
  opener.focus();
  ctx.openModal('입력창');
  root.children = [dialog];
  await Promise.resolve();
  assert.equal(doc.activeElement, input);
  input.value = '변경';
  let prompts = 0;
  ctx.confirm = () => { prompts++; return false; };
  const esc = () => emit('keydown', { key: 'Escape', preventDefault: noop, target: input });
  esc();
  assert.equal(prompts, 1);
  assert.equal(nodes['#app'].inert, true);
  input.value = input.defaultValue;
  esc();
  assert.equal(prompts, 1);
  assert.equal(nodes['#app'].inert, false);
  root.children = [];
  doc.activeElement = doc.body;
  await Promise.resolve();
  assert.equal(doc.activeElement, opener);
  assert.equal(closed.type, 'modal-closed');
  assert.equal(closed.detail.saved, false);
});

test('모달 단축키는 한글 입력 중 Esc를 무시하고 증빙 전송이나 배경 저장을 실행하지 않는다', () => {
  const { ctx, nodes, root, emit, S } = page();
  S.route = { view: 'project' };
  nodes['#app'].inert = true;
  const panel = nodes['spec-extract'] = {};
  root.children = [panel];
  let prevented = 0;
  const key = { target: panel, preventDefault: () => prevented++ };
  emit('keydown', { ...key, key: 'Escape', isComposing: true });
  assert.equal(nodes['#app'].inert, true);
  emit('keydown', { ...key, key: 'ㄴ', code: 'KeyS', ctrlKey: true });
  assert.equal(prevented, 1);
  assert.match(nodes['#toast'].textContent, /원본을 확인/);
  const value = { value: '수정', defaultValue: '인식' };
  ctx.document.querySelectorAll = selector => selector.includes('extract-row') ? [value] : [];
  assert.match(ctx.modalDiscardMessage(), /판독 결과/);
  value.value = '인식';
  assert.equal(ctx.modalDiscardMessage(), '');
});

test('저장하지 않은 설정을 유지하면 뒤로 가기와 새로고침도 편집 상태를 보호한다', () => {
  const { ctx, root, nodes, emit } = page();
  const checkbox = { type: 'checkbox', checked: true, defaultChecked: false };
  const select = { tagName: 'SELECT', selectedIndex: 1, options: [{}, { defaultSelected: true }] };
  const form = nodes['#modal-root form[data-form]'] = { dataset: {}, querySelectorAll: () => [checkbox, select] };
  const dialog = nodes['#modal-root .modal'] = { isConnected: true, querySelector: () => form };
  root.children = [dialog];
  ctx.confirm = () => false;
  let restored;
  ctx.history = { replaceState: (state, title, url) => { restored = url; } };
  emit('hashchange', { oldURL: '#/p/A/q' });
  assert.equal(restored, '#/p/A/q');
  const event = { preventDefault() { this.prevented = true; } };
  emit('beforeunload', event);
  assert.equal(event.prevented, true);
  checkbox.checked = false;
  assert.equal(ctx.modalDiscardMessage(), '');
  select.selectedIndex = 0;
  assert.match(ctx.modalDiscardMessage(), /저장하지 않고/);
});
