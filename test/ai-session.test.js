'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

test('ChatGPT 초안과 진행 중인 요청은 지원서별로, 선택 구절은 문항별로 유지한다', async () => {
  const storage = new Map(), pending = [], events = {};
  storage.del = key => storage.delete(key);
  const ta = { style: {}, classList: { contains: () => true } };
  const send = { dataset: { ai: 'send' }, setAttribute() {}, closest: () => send };
  const selection = { querySelector: () => ({}) };
  const wrap = { dataset: {}, classList: { toggle() {} } }, log = {}, ed = {};
  const body = {
    contains: el => el === send,
    set innerHTML(html) { wrap.dataset.aiKey = html.match(/data-ai-key="([^"]+)"/)?.[1]; },
  };
  const nodes = { '#ed': ed, '#tab-body': body, '.ai-ta': ta, '.ai-send': send, '.ai-sel': selection, '.ai-wrap': wrap, '.ai-log': log };
  const project = id => ({ id, questions: ['1', '2'].map(n => ({ id: n, content: id + n, limit: { unit: 'none' } })) });
  const a = project('A'), b = project('B');
  let p, q;
  const page = vm.createContext({
    ACTIONS: {}, deleteButton: () => '',
    Event, window: { addEventListener() {}, dispatchEvent() {} }, document: { addEventListener(k, fn) { events[k] = fn; } },
    $: s => nodes[s.replace(/^#tab-body /, '')], esc: String, curProject: () => p, curQuestion: () => q,
    S: { prefs: {}, dataDir: 'demo' }, store: storage, fetch: async () => ({ ok: false }), AbortController,
    requestAnimationFrame: () => 1, cancelAnimationFrame() {},
  });
  vm.runInContext(fs.readFileSync(require.resolve('../public/ai.js'), 'utf8'), page);
  await new Promise(resolve => setImmediate(resolve));
  vm.runInContext('AI.connected = true; AI.models = [];', page);
  const instructions = page.aiInstructions;
  page.aiInstructions = (p, q) => p.id + q.id;
  page.aiStream = (request, write, signal) => new Promise(done => pending.push({ request, write, signal, done }));
  function open(project, i = 0) {
    p = project; q = p.questions[i]; ed.value = q.content;
    page.renderAiTab(body);
  }
  function type(value) { ta.value = value; events.input({ target: ta }); }

  open(a);
  type('첫 질문');
  page.aiReadSel(Object.assign(ed, { selectionStart: 0, selectionEnd: 2 }));
  open(a, 1);
  assert.equal(selection.hidden, true);
  open(b);
  assert.equal(ta.value, '');
  assert.equal(selection.hidden, true);
  type('다른 질문');
  open(a);
  assert.equal(ta.value, '첫 질문');
  const first = page.aiSend(ta.value);
  assert.match(pending[0].request.input[0].text, /선택한 부분: A1/);
  open(b);
  assert.equal(ta.value, '다른 질문');
  assert.equal(send.title, '보내기');
  const second = page.aiSend(ta.value);
  assert.doesNotMatch(pending[1].request.input[0].text, /선택한 부분|첫 질문/);
  open(a);
  assert.equal(send.title, '멈추기');
  events.click({ target: send });
  assert.equal(pending[0].signal.aborted, true);
  assert.equal(pending[1].signal.aborted, false);
  open(b);
  pending[0].write('중지 후 도착한 글');
  pending[0].done();
  await first;
  assert.equal(send.title, '멈추기');
  assert.equal(storage.get('ai-chat:demo:A').length, 1);
  open(a);
  pending[1].write('다른 답변');
  pending[1].done();
  await second;
  assert.doesNotMatch(log.innerHTML, /다른 답변|중지 후 도착한 글/);
  open(b);
  assert.match(log.innerHTML, /다른 답변/);
  assert.equal(send.title, '보내기');
  assert.equal(storage.get('ai-chat:demo:B')[1].text, '다른 답변');

  page.aiInstructions = instructions;
  const session = page.aiSession(b);
  const picker = page.aiScopePicker(session.scope);
  assert.match(picker, /전송 범위<select/);
  assert.doesNotMatch(picker, /ai-scope-note|질문과 선택 구절 포함/);
  await events.change({ target: { dataset: { aiChange: 'scope' }, value: 'current' } });
  assert.equal(session.scope, 'current');
  assert.equal(storage.get('ai-scope:demo'), 'current');
  b.memo = '비공개 메모';
  b.questions[1].content = '다른 문항의 비공개 본문';
  const narrow = page.aiSend('지금 문항');
  const payload = JSON.stringify(pending[2].request);
  assert.match(payload, /B1/);
  assert.doesNotMatch(payload, /비공개|다른 답변|다른 질문/);
  pending[2].done();
  await narrow;
  session.scope = 'prompt';
  const only = page.aiSend('그냥 질문');
  assert.doesNotMatch(JSON.stringify(pending[3].request), /B1|지금 문항|보던 문항|비공개/);
  page.S.dataDir = 'copy';
  assert.equal(page.aiSession(b).msgs.length, 0);
  storage.set('ai-chat:copy:B', [{ role: 'user', text: '별도 폴더' }]);
  page.S.dataDir = 'demo';
  page.aiPurgeChats(['B']);
  assert.ok(pending[3].signal.aborted);
  pending[3].done();
  await only;
  assert.equal(storage.has('ai-chat:demo:B'), false);
  assert.ok(storage.has('ai-chat:demo:A'));
  assert.ok(storage.has('ai-chat:copy:B'));
});

test('제목 없는 소재는 첫 줄로 부르고, 사진과 파일 표시는 ChatGPT에 보내지 않는다', () => {
  const material = { id: 'm', title: '', tags: [], notes: '야학에서 가르쳤다\n[[사진: 교실.png|60%]]\n출석률이 올랐다' };
  const page = vm.createContext({
    ACTIONS: {}, Event, window: { addEventListener() {}, dispatchEvent() {} }, document: { addEventListener() {} }, fetch: async () => ({ ok: false }),
    $: () => null, S: { prefs: {}, materials: [material], specs: [] }, NoteEditor: require('../public/note-editor'), MAT_FIELDS: [['action', '내가 한 일']],
    materialName: m => m.title || m.notes.split('\n')[0], UNIT_LABEL: {}, P_STATUS: {}, fmt: String, measure: () => 0,
  });
  vm.runInContext(fs.readFileSync(require.resolve('../public/ai.js'), 'utf8'), page);
  const q = { id: 'q', title: '협업', prompt: '', content: '', status: 'draft', limit: { unit: 'none' }, materialIds: ['m'] };
  const text = page.aiInstructions({ name: '기관', questions: [q] }, q);
  assert.match(text, /- 연결한 소재: 야학에서 가르쳤다\n/);
  assert.match(text, /### 야학에서 가르쳤다\n- 메모: 야학에서 가르쳤다\n출석률이 올랐다\n/);
  assert.doesNotMatch(text, /\[\[사진/);
});
