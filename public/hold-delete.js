'use strict';

// 파쇄가 끝났을 때만 실행한다. 일반 클릭 라우터에서는 건너뛴다.
function shredButton(action, label, { data = {}, hint, disabled = false } = {}) {
  const attrs = Object.entries(data).map(([key, value]) => `data-${key}="${esc(value)}"`).join(' ');
  return `<gc-delete-button variant="shred" duration="1500" strips="14" cancel="smooth"
    data-act="${action}" data-hold-delete label="${esc(label)}" ${attrs}
    title="1.5초 동안 누르세요 · ${esc(hint)}" ${disabled ? 'disabled' : ''}></gc-delete-button>`;
}

document.addEventListener('gc-confirm', async ({ target }) => {
  const panel = target.closest('.specs');
  if (!panel || panel.inert || target.disabled || !target.isConnected) return;
  panel.inert = true;
  try {
    await ACTIONS[target.dataset.act](target);
  } catch (e) {
    toast('삭제하지 못했습니다. ' + e.message, 'error');
  } finally {
    panel.inert = false;
    if (target.isConnected) target.reset();
  }
});

// 삭제 명령은 일반 클릭 라우터를 거치지 않는다. 같은 버튼을 계속 누른 시간만 센다.
const deleteButton = (() => {
  const duration = 1500;
  const bin = '<svg aria-hidden="true" viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.55" stroke-linecap="round" stroke-linejoin="round"><path d="M3 5.5h14m-9.5 0V4A1.5 1.5 0 0 1 9 2.5h2A1.5 1.5 0 0 1 12.5 4v1.5M5 6l.8 10a1.5 1.5 0 0 0 1.5 1.4h5.4a1.5 1.5 0 0 0 1.5-1.4L15 6M8.5 9v5m3-5v5"/></svg>';
  const selector = 'button[data-hold-delete]';
  let active = null;

  function button(action, label, { iconOnly = false, data = {}, hint = '', disabled = false } = {}) {
    const attrs = Object.entries(data).map(([key, value]) => `data-${key}="${esc(value)}"`).join(' ');
    const caption = bin + (iconOnly ? '' : esc(label));
    const help = '1.5초 동안 누르세요' + (hint ? ' · ' + hint : '');
    return `<button type="button" class="hold-delete${iconOnly ? ' compact' : ''}" data-act="${action}" data-hold-delete ${attrs}
      aria-label="${esc(label)}" title="${esc(label)} · ${esc(help)}" aria-description="${esc(help)}" ${disabled ? 'disabled' : ''}>
      <span class="hd-label">${caption}</span><span class="hd-water" aria-hidden="true"></span>
      <span class="hd-label hd-lit" aria-hidden="true">${caption}</span></button>`;
  }

  function cancel() {
    if (!active) return;
    const { el, frame, pointer } = active;
    active = null;
    cancelAnimationFrame(frame);
    el.classList.remove('holding');
    el.style.removeProperty('--level');
    if (pointer != null && el.hasPointerCapture(pointer)) el.releasePointerCapture(pointer);
  }

  async function complete(el) {
    cancel();
    el.disabled = true;
    el.setAttribute('aria-busy', 'true');
    try {
      await ACTIONS[el.dataset.act](el);
    } catch (e) {
      toast('삭제하지 못했습니다. ' + e.message, 'error');
    } finally {
      el.disabled = el.dataset.holdDisabled === '1';
      el.removeAttribute('aria-busy');
    }
  }

  function stillValid({ el, route, listVersion }) {
    return el.isConnected && !el.disabled && !el.closest('[inert]') &&
      el.getClientRects().length && !document.hidden && location.hash === route && el.dataset.listVersion === listVersion;
  }

  function start(el, pointer, key) {
    if (!el || el.disabled || el.closest('[inert]') || active) return;
    const hold = { el, pointer, key, start: performance.now(), route: location.hash, listVersion: el.dataset.listVersion };
    active = hold;
    el.classList.add('holding');
    if (pointer != null) el.setPointerCapture(pointer);
    function tick() {
      if (active !== hold) return;
      if (!stillValid(hold)) return cancel();
      const fraction = (performance.now() - hold.start) / duration;
      if (fraction >= 1) return void complete(el);
      el.style.setProperty('--level', (fraction * 100).toFixed(2) + '%');
      hold.frame = requestAnimationFrame(tick);
    }
    tick();
  }

  function release() {
    const { el, start } = active;
    // 프레임 사이에 1.5초를 채운 뒤 손을 떼어도 실행한다.
    if (performance.now() - start >= duration && stillValid(active)) return void complete(el);
    cancel();
    if (el.isConnected) toast(performance.now() - start < 400 ? '삭제하려면 버튼을 1.5초 동안 누르세요.' : '삭제를 취소했습니다.');
  }

  document.addEventListener('pointerdown', e => {
    if (active) cancel();
    if (e.isPrimary && e.button === 0) start(e.target.closest(selector), e.pointerId, null);
  });
  document.addEventListener('pointermove', e => {
    if (active?.pointer !== e.pointerId) return;
    const box = active.el.getBoundingClientRect();
    if (!(e.buttons & 1) || e.clientX < box.left || e.clientX > box.right ||
        e.clientY < box.top || e.clientY > box.bottom) cancel();
  });
  document.addEventListener('pointerup', e => { if (active?.pointer === e.pointerId) release(); });
  for (const type of ['lostpointercapture', 'pointercancel']) {
    document.addEventListener(type, e => { if (active?.pointer === e.pointerId) cancel(); });
  }
  document.addEventListener('contextmenu', e => {
    if (e.target.closest(selector)) e.preventDefault();
  });
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && active) {
      e.preventDefault();
      cancel();
      return;
    }
    if (e.isComposing || e.ctrlKey || e.metaKey || e.altKey || !['Enter', ' '].includes(e.key)) return;
    const el = e.target.closest(selector);
    if (!el) return;
    e.preventDefault();
    if (!e.repeat) start(el, null, e.key);
  }, true);
  document.addEventListener('keyup', e => { if (active?.key === e.key) release(); }, true);
  document.addEventListener('focusout', e => { if (active?.key && active.el === e.target) cancel(); });
  document.addEventListener('visibilitychange', cancel);
  window.addEventListener('blur', cancel);
  window.addEventListener('hashchange', cancel);
  return button;
})();
