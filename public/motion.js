'use strict';

const AppMotion = (() => {
  let active;
  const skipTransition = () => active?.skipTransition();

  async function transition(name, update) {
    const root = document.documentElement;
    root.classList.add(name);
    let result;
    const apply = () => result ??= Promise.resolve().then(update);
    try {
      active = document.startViewTransition(apply);
      active.ready.catch(() => {}); // 가려진 탭에서는 애니메이션만 건너뛴다.
      await active.finished;
    } catch {
      await apply();
    } finally {
      root.classList.remove(name);
      active = null;
    }
  }

  function sheet(name, update) {
    // 종이가 놓이는 도중 바로 뒤로 가면 이전 스냅샷을 붙들지 않는다.
    if (active) {
      skipTransition();
      return update();
    }
    if (!document.startViewTransition ||
        matchMedia('(prefers-reduced-motion: reduce)').matches) return update();
    return transition(name, update);
  }
  const liftSheet = update => sheet('lifting-sheet', update);
  const placeSheet = update => sheet('placing-sheet', update);

  // ---------- 화면 찢기 (지원서 삭제) ----------
  // 연출은 덤이다. 준비가 늦거나 실패하면 null을 돌려주고 원래 전환으로 넘어간다.
  const calm = () => matchMedia('(prefers-reduced-motion: reduce), (forced-colors: active)').matches;
  const quiet = e => { console.warn('[화면 찢기]', e); return null; };
  const loadTear = () => import('/tear.js');
  function prepareTear() {
    if (!calm()) loadTear().then(tear => tear.prepare()).catch(quiet);
  }
  function captureTear() {
    if (calm() || document.hidden) return Promise.resolve(null);
    const late = new Promise(resolve => setTimeout(resolve, 1500, null));
    return Promise.race([loadTear().then(tear => tear.capture()).catch(quiet), late]);
  }
  async function tearSheet(captured, update) {
    const paper = await captured;
    if (!paper || active || document.hidden || !paper.fits()) return liftSheet(update);
    let result;
    const apply = () => result ??= Promise.resolve().then(update);
    const stop = new AbortController();
    const hide = () => { if (document.hidden) stop.abort(); };
    const skip = () => stop.abort();
    active = { skipTransition: skip };
    addEventListener('resize', skip);
    document.addEventListener('visibilitychange', hide);
    try {
      await paper.play(apply, stop.signal);
    } catch (e) {
      quiet(e);
    } finally {
      removeEventListener('resize', skip);
      document.removeEventListener('visibilitychange', hide);
      active = null;
      paper.dispose();
    }
    return apply();
  }

  // 이전 화면은 고정하고 새 화면을 버튼의 중심에서 가장 먼 모서리까지 펼친다.
  async function switchTheme(button, update) {
    if (active) return;
    if (!document.startViewTransition || !CSS.registerProperty ||
        matchMedia('(prefers-reduced-motion: reduce)').matches) return update();

    const rect = button.getBoundingClientRect();
    const x = rect.left + rect.width / 2;
    const y = rect.top + rect.height / 2;
    const radius = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y));
    const root = document.documentElement;
    root.style.setProperty('--theme-origin', `${x}px ${y}px`);
    root.style.setProperty('--theme-radius', `${Math.ceil(radius) + 55}px`);
    const focused = button === document.activeElement;
    try {
      await transition('changing-theme', () => {
        update();
        if (focused) $('[data-act="theme-toggle"]')?.focus({ preventScroll: true });
      });
    } finally {
      root.style.removeProperty('--theme-origin');
      root.style.removeProperty('--theme-radius');
    }
  }

  return { switchTheme, liftSheet, placeSheet, prepareTear, captureTear, tearSheet, skipTransition };
})();
