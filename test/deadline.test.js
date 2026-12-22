'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const vm = require('node:vm');
const { isValid } = require('../public/deadline');
const { startServer } = require('../test-support/server');

test('마감은 빈 값 또는 네 자리 연도의 실제 날짜와 선택적 시·분만 받는다', () => {
  for (const s of ['', '0001-01-01', '2000-02-29', '2028-02-29T00:00', '2027-01-02T09:17', '9999-12-31T23:59']) {
    assert.equal(isValid(s), true, s);
  }
  for (const s of [undefined, null, 0, ['2026-12-20'], '0000-01-01', '2026-12', '202612-01-01',
    '1900-02-29', '2026-02-29', '2026-04-31', '2026-13-01', 'T12:00', '2026-12-20T24:00',
    '2026-12-20T00:60', '2026-12-20T10:00Z', '2026-12-20T00:00:00']) {
    assert.equal(isValid(s), false, String(s));
  }
});

test('새 지원서와 설정은 연도 상한을 공유하고 불완전한 날짜나 시간만 입력하면 막는다', async () => {
  const ctx = vm.createContext({
    ACTIONS: {}, fv: (form, name) => form[name], esc: s => s, opt: () => '', pad: String,
  });
  for (const file of ['deadline', 'project-forms']) {
    vm.runInContext(await fs.readFile(require.resolve('../public/' + file), 'utf8'), ctx);
  }
  const { projectFields, bindDeadline, validateDeadline } = vm.runInContext('ProjectForms', ctx);
  for (const p of [undefined, { deadline: '2026-12-20T00:00' }]) {
    assert.match(projectFields(p), /name="dl-date"[^>]*max="9999-12-31"/);
  }
  const date = {
    value: '', setCustomValidity(message) { this.message = message; },
    reportValidity() { return !this.badInput && !this.message; },
  };
  const hour = { name: 'dl-hour', value: '' };
  const minute = { name: 'dl-min', value: '00' };
  const form = {
    'dl-date': date, 'dl-hour': hour, 'dl-min': minute,
    addEventListener(type, fn) { this[type] = fn; },
  };
  bindDeadline(form);
  assert.equal(validateDeadline(form), true);
  date.badInput = true;
  assert.equal(validateDeadline(form), false);
  date.badInput = false;
  hour.value = '00';
  form.change({ target: hour });
  assert.equal(minute.disabled, false);
  assert.match(date.message, /날짜/);
  assert.equal(validateDeadline(form), false);
  date.value = '202612-12-20';
  assert.equal(validateDeadline(form), false);
  date.value = '2026-12-20';
  assert.equal(validateDeadline(form), true);
  hour.value = '';
  form.input({ target: hour });
  assert.equal(minute.disabled, true);
  assert.equal(date.required, false);
});

test('서버는 잘못된 새 마감을 거절하고 예전 마감의 본문 편집과 날짜 수정, 복원을 허용한다', async t => {
  const { api, dataDir } = await startServer(t);
  const input = { name: '테스트', questions: [{ title: '동기' }] };
  for (const deadline of ['202612-12-20', '2026-02-29', '2026-12-20T25:00', null]) {
    await assert.rejects(api('POST', '/projects', { ...input, deadline }), { status: 400 });
  }
  assert.deepEqual(await api('GET', '/projects'), []);
  const p = await api('POST', '/projects', { ...input, deadline: '' });
  const route = '/projects/' + p.id;
  await assert.rejects(api('PUT', route, { ...p, deadline: '202612-12-20' }), { status: 400 });
  assert.deepEqual(await api('GET', route), p);
  const old = { ...p, status: 'submitted', deadline: '202612-12-20' };
  await fs.writeFile(path.join(dataDir, 'projects', p.id + '.json'), JSON.stringify(old));
  old.questions[0].content = '본문 추가';
  const saved = await api('PUT', route, old);
  assert.equal(saved.deadline, old.deadline);
  const fixed = await api('PUT', route, { ...saved, deadline: '2026-12-20T23:59' });
  assert.equal(fixed.deadline, '2026-12-20T23:59');
  assert.equal(fixed.questions[0].content, '본문 추가');
  const [legacy] = await api('GET', route + '/versions');
  const restored = await api('POST', route + '/versions/' + legacy.id + '/restore', { updatedAt: fixed.updatedAt });
  assert.equal(restored.deadline, old.deadline);
});
