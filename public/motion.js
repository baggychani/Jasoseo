'use strict';

const AppMotion = (() => {
  let switching = false;

  // 이전 화면은 고정하고 새 화면을 버튼의 중심에서 가장 먼 모서리까지 펼친다.
  async function switchTheme(button, update) {
    if (switching) return;
    if (!document.startViewTransition || !CSS.registerProperty ||
        matchMedia('(prefers-reduced-motion: reduce)').matches) return update();

    const rect = button.getBoundingClientRect();
    const x = rect.left + rect.width / 2;
    const y = rect.top + rect.height / 2;
    const radius = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y));
    const root = document.documentElement;
    root.style.setProperty('--theme-origin', `${x}px ${y}px`);
    root.style.setProperty('--theme-radius', `${Math.ceil(radius) + 55}px`);
    root.classList.add('changing-theme');
    switching = true;
    const focused = button === document.activeElement;
    let applied = false;
    function apply() {
      if (applied) return;
      applied = true;
      update();
      if (focused) $('[data-act="theme-toggle"]')?.focus({ preventScroll: true });
    }
    try {
      const transition = document.startViewTransition(apply);
      transition.ready.catch(() => {}); // 가려진 탭에서는 애니메이션만 건너뛴다.
      await transition.finished;
    } catch {
      apply();
    } finally {
      root.classList.remove('changing-theme');
      root.style.removeProperty('--theme-origin');
      root.style.removeProperty('--theme-radius');
      switching = false;
    }
  }

  return { switchTheme };
})();
