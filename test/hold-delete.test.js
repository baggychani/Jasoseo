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
  // 휴지통 비우기를 누르는 도중 다른 창에서 추가한 항목이 화면에 나타나도 실행하지 않는다.
  el.dataset.listVersion = 'before';
  listeners.pointerdown(pointer); tick(1450); el.dataset.listVersion = 'changed'; tick(100); listeners.pointerup(pointer);
  assert.equal(calls, 0);
  listeners.keydown(key('Enter')); tick(1499);
  assert.equal(calls, 0);
  tick(1); tick(1500); listeners.keyup(key('Enter'));
  await Promise.resolve();
  assert.equal(calls, 1);
  listeners.pointerdown(pointer); tick(1500); listeners.pointerup(pointer);
  assert.equal(calls, 2);
});

for (const [variant, duration] of [['shred', 1500], ['last-thread', 4000]]) {
  test(`${variant}은 ${duration}ms 연속으로 누를 때만 확정하고, 취소·화면 전환·창 닫기 때는 실행하지 않는다`,
    () => checkHold(variant, duration));
}

function checkHold(variant, duration) {
  // 동작 줄이기 모드로 SVG와 무관하게 실제 컴포넌트의 입력과 이벤트를 검증한다.
  const window = new EventTarget(), document = new EventTarget();
  const location = { hash: '#/p/first' };
  const button = { classList: { toggle() {} }, setPointerCapture() {}, querySelectorAll() { return []; } };
  const parts = { button, div: { style: {} }, output: {}, '.art': { setAttribute() {} } };
  let DeleteButton, frame, now = 0;
  class Host extends EventTarget {
    isConnected = true;
    attachShadow() { return this.shadowRoot = { querySelector: name => parts[name] }; }
    getAttribute(name) { return { variant, duration: String(duration) }[name] ?? null; }
    closest() { return null; }
    getClientRects() { return [1]; }
  }
  vm.runInNewContext(fs.readFileSync(require.resolve('../public/gc-delete-button.js'), 'utf8'), {
    document, window, location, CustomEvent, AbortController, HTMLElement: Host,
    customElements: { get() {}, define(name, ctor) { DeleteButton = ctor; } },
    matchMedia: () => Object.assign(new EventTarget(), { matches: true }),
    performance: { now: () => now }, requestAnimationFrame: fn => { frame = fn; },
    cancelAnimationFrame: () => { frame = null; },
  });
  function tick(ms) {
    now += ms;
    const next = frame;
    frame = null;
    next?.(now);
  }
  const control = new DeleteButton();
  let progress, confirmed = 0;
  control.addEventListener('gc-progress', e => { progress = e.detail.progress; });
  control.addEventListener('gc-confirm', () => { confirmed++; });
  control.connectedCallback();
  const pointer = { pointerId: 1, isPrimary: true, button: 0 };
  const enter = { key: 'Enter', preventDefault() {} };
  button.onpointerdown(pointer);
  tick(duration / 2);
  assert.equal(progress, 0.5);
  tick(duration / 2 - 1);
  button.onpointerup(pointer);
  assert.equal(progress, 0);
  button.onkeydown(enter);
  tick(1000);
  const esc = Object.assign(new Event('keydown', { cancelable: true }), { key: 'Escape' });
  window.dispatchEvent(esc);
  assert.ok(esc.defaultPrevented);
  assert.equal(progress, 0);
  button.onpointerdown(pointer);
  location.hash = '#/p/second';
  tick(1600);
  assert.equal(progress, 0);
  assert.equal(confirmed, 0);

  button.onkeydown(enter);
  tick(duration);
  button.onkeydown({ ...enter, repeat: true });
  tick(1600);
  button.onkeyup(enter);
  assert.equal(confirmed, 1);
  button.onpointerdown(pointer);
  now += duration; // 완료 프레임보다 손을 떼는 이벤트가 먼저 도착한 경우
  button.onpointerup(pointer);
  tick(50);
  assert.equal(confirmed, 2);
  button.onpointerdown(pointer);
  control.disconnectedCallback();
  tick(duration + 500);
  assert.equal(confirmed, 2);
}
