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
  // 삭제할지 묻는 동안 지금 화면을 찍어 둔다. 쓰고 나면 close로 치운다.
  function openTear() {
    if (calm() || document.hidden) return null;
    let paper = null, closed = false, wanted = false;
    const ready = loadTear().then(tear => tear.capture()).then(got => {
      if (closed) got.close(true);
      else paper = got;
      return paper;
    }).catch(quiet);
    // 묻는 동안 창 크기가 바뀌면 찍어 둔 그림이 맞지 않으니 바로 치운다.
    const drop = () => paper?.close(true).catch(quiet);
    addEventListener('resize', drop);
    return {
      // 준비되는 사이 마우스를 치웠다면 마지막 상태만 따른다.
      peek(on) {
        wanted = on;
        ready.then(() => { if (paper?.fits() && !closed) return paper.peek(wanted); }).catch(quiet);
      },
      take: () => {
        removeEventListener('resize', drop);
        return Promise.race([ready, new Promise(resolve => setTimeout(resolve, 1500, null))]);
      },
      close(now) {
        closed = true;
        removeEventListener('resize', drop);
        paper?.close(now).catch(quiet);
      },
    };
  }

  // 종이로 화면을 바꾼다. 종이를 쓸 수 없으면 원래 전환을 쓴다. update는 종이를 썼는지 받아 한 번만 실행된다.
  async function paperSheet(tear, move, fallback, update) {
    const paper = await tear?.take();
    if (!paper || active || document.hidden || !paper.fits()) {
      tear?.close(true);
      return fallback(() => update(false));
    }
    let result, ok = false;
    const apply = () => result ??= Promise.resolve(true).then(update);
    const stop = new AbortController();
    const hide = () => { if (document.hidden) stop.abort(); };
    const skip = () => stop.abort();
    active = { skipTransition: skip };
    addEventListener('resize', skip);
    document.addEventListener('visibilitychange', hide);
    try {
      await paper[move](apply, stop.signal);
      ok = true;
    } catch (e) {
      quiet(e);
    } finally {
      removeEventListener('resize', skip);
      document.removeEventListener('visibilitychange', hide);
      active = null;
      // 찢은 종이는 되돌릴 때 다시 쓴다.
      if (!ok || move === 'join') tear.close(true);
    }
    return apply();
  }
  const tearSheet = (tear, update) => paperSheet(tear, 'play', liftSheet, update);
  const joinSheet = (tear, update) => paperSheet(tear, 'join', placeSheet, update);

  // ---------- 줄 파쇄 (휴지통의 완전히 삭제) ----------
  // 지운 줄만 세로로 잘려 떨어지고, 남은 줄은 올라와 빈자리를 메운다.
  const SHREDS = 150; // 여러 줄을 한꺼번에 지울 때 나눠 쓰는 조각 수
  // from은 자르기 시작하는 화면 x. 조각들이 다 떨어지면 끝난다.
  function shredRows(layer, rows, from) {
    const base = layer.getBoundingClientRect();
    const falls = [];
    rows.forEach((row, line) => {
      const box = row.getBoundingClientRect(), style = getComputedStyle(row);
      const copy = row.cloneNode(true);
      copy.className = 'trow shred-copy';
      copy.style.cssText = `width:${box.width}px;height:${box.height}px;background-color:${style.backgroundColor}`;
      // 가리키는 줄에서만 보이는 버튼과 남은 날짜도 지금 보이는 대로 옮긴다.
      const [was, now] = [row, copy].map(el => el.querySelector('.tr-end'));
      [...was.children].forEach((el, i) => { now.children[i].style.opacity = getComputedStyle(el).opacity; });
      // 방금 파쇄된 버튼은 빈자리로 둔다.
      const spent = now.querySelector('gc-delete-button'), gap = document.createElement('span');
      gap.style.width = `${was.querySelector('gc-delete-button').offsetWidth}px`;
      spent.replaceWith(gap);

      const count = Math.round(Math.min(box.width / 13, Math.max(9, SHREDS / rows.length)));
      const width = box.width / count;
      for (let i = 0; i < count; i++) {
        const strip = document.createElement('div'), face = document.createElement('div');
        strip.className = 'shred';
        strip.style.cssText = `left:${box.left - base.left + i * width}px;top:${box.top - base.top}px;width:${width}px;height:${box.height}px`;
        const part = copy.cloneNode(true);
        part.style.marginLeft = `${-i * width}px`;
        face.append(part);
        strip.append(face, document.createElement('i'));
        layer.append(strip);

        const far = Math.abs(box.left + (i + .5) * width - from) / box.width;
        const any = spread => (Math.random() - .5) * 2 * spread;
        const sway = any(1), turn = any(1);
        falls.push(strip.animate([
          { transform: 'none', easing: 'cubic-bezier(.2,.7,.4,1)' },
          { offset: .2, transform: `translate3d(${sway * 1.5}px,${3 + Math.random() * 7}px,0) rotate(${turn * 2.5}deg)`, easing: 'cubic-bezier(.5,.05,.85,.65)' },
          { offset: .62, opacity: 1 },
          { transform: `translate3d(${sway * 34}px,${105 + Math.random() * 75}px,0) rotate(${turn * 48}deg) rotateX(${any(70)}deg) rotateY(${any(200)}deg)`, opacity: 0 },
        ], { duration: 680 + Math.random() * 200, delay: Math.min(1, far) * 190 + Math.min(line, 8) * 28 + Math.random() * 35, fill: 'both' }).finished);
      }
    });
    return Promise.allSettled(falls);
  }

  // keyOf가 같은 줄은 원래 자리에서 새 자리로 미끄러진다. update는 한 번만 실행한다.
  async function dropRows({ list, page, gone, keyOf, from, empties, update }) {
    const view = list.getBoundingClientRect();
    const seen = [...list.querySelectorAll('.trow')].filter(row => {
      const box = row.getBoundingClientRect();
      return gone(row) && box.bottom > view.top && box.top < Math.min(view.bottom, innerHeight);
    });
    if (!seen.length || calm() || document.hidden) return update();
    const tops = () => new Map([...list.querySelectorAll('.trash-sec, .trow')].map(el => [keyOf(el), { el, top: el.getBoundingClientRect().top }]));

    const layer = document.createElement('div');
    layer.className = 'shreds';
    layer.setAttribute('aria-hidden', 'true');
    layer.inert = true;
    page.append(layer);
    // 목록 위로 스크롤되어 가려진 부분은 조각에서도 가린다.
    layer.style.clipPath = `inset(${Math.max(0, view.top - layer.getBoundingClientRect().top)}px 0 0)`;
    const done = shredRows(layer, seen, from).then(() => layer.remove());

    if (empties) {
      // 마지막 줄까지 지우면 다 떨어진 뒤에 빈 화면으로 바꾼다.
      for (const el of list.children) el.style.visibility = 'hidden';
      await done;
      update();
      list.animate({ opacity: [0, 1] }, { duration: 260, easing: 'ease-out' });
      return;
    }
    const before = tops(), scroll = list.scrollTop;
    update();
    list.scrollTop = scroll;
    const shift = new Map();
    for (const [key, { el, top }] of tops()) {
      const old = before.get(key);
      const by = old ? old.top - top : 0;
      const parent = el.matches('.trow') ? shift.get(el.closest('.trash-sec')) || 0 : 0;
      shift.set(el, by);
      if (Math.abs(by - parent) > .5) {
        el.animate({ transform: [`translateY(${by - parent}px)`, 'none'] },
          { duration: 380, delay: 300, easing: 'cubic-bezier(.3,.75,.25,1)', fill: 'backwards' });
      }
    }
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

  return { switchTheme, liftSheet, placeSheet, openTear, tearSheet, joinSheet, dropRows, skipTransition };
})();
