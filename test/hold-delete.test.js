'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

test('삭제는 1.5초 연속 누를 때 한 번만 실행하고 이탈·창 전환·Esc에 취소한다', async () => {
  const listeners = {};
  const on = (name, fn) => { listeners[name] = fn; };
  let now = 0, frame, calls = 0;
  const tick = ms => { now += ms; frame?.(); };
  const noop = () => {};
  const el = {
    disabled: false, dataset: { act: 'remove' }, isConnected: true,
    closest: s => s.startsWith('button') ? el : null,
    getClientRects: () => [1], getBoundingClientRect: () => ({ left: 0, top: 0, right: 20, bottom: 20 }),
    style: { setProperty: noop, removeProperty: noop }, classList: { add: noop, remove: noop },
    setPointerCapture: noop, hasPointerCapture: () => false, setAttribute: noop, removeAttribute: noop,
  };
  vm.runInNewContext(fs.readFileSync(require.resolve('../public/hold-delete.js'), 'utf8'), {
    window: { addEventListener: on }, document: { addEventListener: on }, location: { hash: '#/' },
    performance: { now: () => now }, requestAnimationFrame: fn => { frame = fn; },
    cancelAnimationFrame: () => { frame = null; }, toast: noop, ACTIONS: { remove: () => { calls++; } },
  });
  const pointer = { target: el, pointerId: 3, button: 0, isPrimary: true };
  const key = key => ({ target: el, key, preventDefault: noop });
  listeners.pointerdown(pointer); tick(1499); listeners.pointerup(pointer); tick(500);
  listeners.pointerdown(pointer); tick(200);
  listeners.pointermove({ ...pointer, buttons: 1, clientX: 24, clientY: 9 }); tick(2000);
  listeners.pointerdown(pointer); listeners.blur(); tick(2000);
  listeners.keydown(key(' ')); tick(100); listeners.keydown(key('Escape')); tick(2000);
  assert.equal(calls, 0);
  listeners.keydown(key('Enter')); tick(1499);
  assert.equal(calls, 0);
  tick(1); tick(1500); listeners.keyup(key('Enter'));
  await Promise.resolve();
  assert.equal(calls, 1);
  listeners.pointerdown(pointer); tick(1500); listeners.pointerup(pointer);
  assert.equal(calls, 2);
});
