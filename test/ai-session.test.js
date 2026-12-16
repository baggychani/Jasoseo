'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

test('ChatGPT 초안과 진행 중인 요청은 지원서별로, 선택 구절은 문항별로 유지한다', async () => {
  const storage = new Map(), pending = [], events = {};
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
    S: { prefs: {} }, store: storage, fetch: async () => ({ ok: false }), AbortController,
    requestAnimationFrame: () => 1, cancelAnimationFrame() {},
  });
  vm.runInContext(fs.readFileSync(require.resolve('../public/ai.js'), 'utf8'), page);
  await new Promise(resolve => setImmediate(resolve));
  vm.runInContext('AI.connected = true; AI.models = [];', page);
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
  assert.equal(storage.get('ai-chat:A').length, 1);
  open(a);
  pending[1].write('다른 답변');
  pending[1].done();
  await second;
  assert.doesNotMatch(log.innerHTML, /다른 답변|중지 후 도착한 글/);
  open(b);
  assert.match(log.innerHTML, /다른 답변/);
  assert.equal(send.title, '보내기');
  assert.equal(storage.get('ai-chat:B')[1].text, '다른 답변');
});
