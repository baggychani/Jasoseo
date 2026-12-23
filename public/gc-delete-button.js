'use strict';

// Gichan Design System · 자가 파쇄 / 마지막 한 올
(() => {
  if (customElements.get('gc-delete-button')) return;
  const mark = `<svg width="1.2em" height="1.2em" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path d="M3 6h18M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2M5 6l1 14a1 1 0 0 0 1 1h10a1 1 0 0 0 1-1l1-14M10 10v7m4-7v7"/>
  </svg>`;
  const unlink = `<g fill="none" stroke="currentColor" stroke-width="2.1">
    <path d="M-4-3l-4 4a5 5 0 0 0 7 7l4-4M4 3l4-4a5 5 0 0 0-7-7l-4 4M-9-9l3 3M6 6l3 3"/>
  </g>`;
  const clamp = (n, min, max) => Math.min(max, Math.max(min, n));
  const plain = matchMedia('(prefers-reduced-motion: reduce), (forced-colors: active)');
  const label = '지원서 삭제';
  const ramp = (p, a, b) => clamp((p - a) / (b - a), 0, 1);
  const ease = (p, a, b) => {
    const t = ramp(p, a, b);
    return t * t * (3 - 2 * t);
  };
  const move = (node, transform) => node.setAttribute('transform', transform);

  const bin = `<g stroke="currentColor" stroke-width="2.1" fill="none">
    <path d="M-7 -4L-6 8Q-6 9 -5 9H5Q6 9 6 8L7 -4 M-2 -2V5 M2 -2V5"/>
    <path class="lid" d="M-9 -6H9 M-3 -6V-8Q-3 -9 -2 -9H2Q3 -9 3 -8V-6"/>
  </g>`;
  const border = 'M60 1H155Q164 1 164 10V44Q164 53 155 53H10Q1 53 1 44V10Q1 1 10 1Z';

  function shred(svg, { strips, caption }) {
    // Each ribbon clips a copy of the original artwork, including its lettering.
    const width = 165 / strips;
    svg.innerHTML = `
      <defs>
        <g id="sheet">
          <rect width="165" height="54" rx="9" class="sheet"/>
          <g transform="translate(30 27)">${bin}</g>
          <text x="98" y="27" font-size="20" text-anchor="middle" dominant-baseline="central" fill="white">${label}</text>
        </g>
        <clipPath id="intact"><rect width="165" height="54"/></clipPath>
        <linearGradient id="fold" x2=".12" y2="1">
          <stop stop-opacity=".42"/><stop offset=".27" stop-opacity=".04"/>
          <stop offset=".56" stop-color="white" stop-opacity=".28"/>
          <stop offset=".84" stop-opacity=".04"/><stop offset="1" stop-opacity=".23"/>
        </linearGradient>
        <linearGradient id="reverse" x2="0" y2="1">
          <stop stop-color="var(--ink)"/>
          <stop offset="1" stop-color="var(--paper)"/>
        </linearGradient>
      </defs>
      <path class="stitches" d="${border}" opacity=".27" stroke-dasharray="2 5"/>
      <g class="ribbons">${Array.from(
        { length: strips },
        (_, i) => `
        <g>
          <clipPath id="strip-${i}"><path/></clipPath>
          <path fill="black" opacity=".13" transform="translate(1 1.4)"/>
          <g clip-path="url(#strip-${i})">
            <use href="#sheet"/><path fill="url(#fold)"/>
            <path fill="url(#reverse)" opacity=".8"/>
          </g>
        </g>`,
      ).join('')}
      </g>
      <use href="#sheet" clip-path="url(#intact)"/>
      <g class="cutter">
        <rect x="-4" y="-2.5" width="173" height="5" rx="2.5"/>
        <path d="M0 -1H165" stroke="white" opacity=".38"/>
      </g>
      <path class="tick" d="M-9 0L-3 6L9 -7" stroke-width="3"/>`;
    const text = svg.querySelector('#sheet text');
    text.textContent = caption;
    if (caption === '휴지통 비우기') {
      move(svg.querySelector('#sheet > g'), 'translate(25 27)');
      text.setAttribute('x', 96);
    } else if (caption.length > 6) text.setAttribute('font-size', 17);
    const paper = svg.querySelector('#intact rect');
    const cutter = svg.querySelector('.cutter');
    const tick = svg.querySelector('.tick');
    const stripsGroup = svg.querySelector('.ribbons');
    const ribbons = Array.from(stripsGroup.children, (node, i) => ({
      node,
      paths: [...node.querySelectorAll('path')],
      x: (i + 0.5) * width,
    }));
    // Sample once per take. Scrubbing and lifting the pointer retrace the same paths.
    let previous;
    const prepare = (variation) => {
      const phase = variation * 2 * Math.PI;
      const order = variation < 0.5 ? 0.382 : 0.618;
      ribbons.forEach((ribbon, i) => {
        // Space releases across the cut instead of sweeping left to right.
        const slot = (i * order + variation) % 1;
        ribbon.bend = Math.sin(i * 1.92 + 1 + phase);
        ribbon.drift = Math.cos(i * 3.65 + 0.8 - phase);
        ribbon.spin = Math.sin(i * 4.18 + phase * 3);
        ribbon.sway = Math.cos(i * 2.03 - phase * 2);
        ribbon.start = 0.59 + 0.2 * slot + 0.012 * ribbon.spin;
        ribbon.end = Math.min(1, ribbon.start + 0.265 + 0.06 * ribbon.sway);
      });
      previous = variation;
    };
    return (p, variation) => {
      if (variation !== previous) prepare(variation);
      const y = 54 * (1 - ramp(p, 0.06, 0.6));
      const curl = ease(p, 0.055, 0.55);
      const blade = ease(p, 0, 0.06) * (1 - ease(p, 0.76, 0.82));
      paper.setAttribute('height', y);
      cutter.style.display = blade ? '' : 'none';
      move(cutter, `translate(82.5 ${y}) scale(${blade}) translate(-82.5 0)`);
      move(tick, `translate(82.5 27) scale(${Number(p === 1)})`);
      stripsGroup.style.display = p > 0.06 && p < 1 ? '' : 'none';
      if (p <= 0.06 || p === 1) return;
      ribbons.forEach(
        ({
          node,
          paths: [clip, shadow, light, back],
          x,
          bend,
          drift,
          spin,
          sway,
          start,
          end: finish,
        }) => {
          const fall = ramp(p, start, finish);
          const w = width / 2 - ease(p, 0.055, 0.33) * 1.1;
          const offset = curl * (7 + 4 * drift);
          // Keep the uncut end at the blade while the lower end hangs loose.
          const extension = Math.max(0, offset - y);
          const top = Math.max(0, y - offset);
          const roll = fall * Math.PI * (0.84 + 0.61 * spin);
          const flutter = Math.sin(roll + bend * 2 + p * 6);
          const bow = curl * (2.4 * bend + 2.7 * (x / 82.5 - 1) + 1.7 * flutter);
          const tip = 54 + curl * (4 * drift - 5);
          const mid = top + (tip - top) * 0.63;
          const end = x + bow;
          const lip = curl * (2.7 + 2.3 * flutter);
          const tilt = bend * 2 * curl;
          const edge = `Q${end} ${tip + lip} ${end + w} ${tip + tilt}`;
          const d = `M${x - w} ${top} C${x - w} ${mid} ${end - w - bow * 1.5} ${mid} ${end - w} ${tip}
          ${edge} C${end + w - bow * 1.5} ${mid} ${x + w} ${mid} ${x + w} ${top}Z`;
          clip.setAttribute('d', d);
          light.setAttribute('d', d);
          shadow.setAttribute('d', d);
          back.setAttribute('d', `M${end - w} ${tip} ${edge} Q${end} ${tip - lip} ${end - w} ${tip}Z`);
          // Each strip tumbles about its long axis while gravity accelerates the fall.
          const face = Math.cos(roll);
          const dx = fall * (bend * 17 + 6 * flutter) + 6 * sway * Math.sin(Math.PI * fall);
          const dy = offset - extension / 2 + (11 + 4 * drift) * fall + (30 + 3 * bend) * fall ** 2;
          const pitch =
            1 +
            extension / 54 -
            (0.3 + 0.17 * sway) * Math.sin(fall * Math.PI * (0.91 + 0.26 * spin)) ** 2;
          move(
            node,
            `translate(${x + dx} ${27 + dy}) rotate(${fall * (54 * drift + 11 * flutter)})
          scale(${face} ${pitch}) translate(${-x} -27)`,
          );
          node.style.opacity = 1 - ease(fall, 0.46 + 0.08 * spin, 0.88);
        },
      );
    };
  }

  function lastThread(svg, { strands, duration, tint, caption }) {
    const middle = (strands - 1) / 2;
    const frayMs = Math.min(1500, duration * 0.36);
    svg.innerHTML = `
      <g class="halves">
        <path/><path/>
        <g class="icon">${unlink}</g><text/>
      </g>
      <g class="join"><path d="M71 2V52" stroke-width="3" stroke="var(--tint)"/>
        <path class="seam" d="M71 3V51" stroke-dasharray="2 4"/></g>
      <g class="threads">${Array.from(
        { length: strands },
        () => '<g><path/><circle r="1.65"/><circle r="1.65"/></g>',
      ).join('')}
      </g>
      <path class="snap" d="M67 17L64 11M74 17L78 10M67 37L64 43M74 37L78 44"/>`;
    const [left, right] = svg.querySelectorAll('.halves > path');
    const icon = svg.querySelector('.icon');
    const label = svg.querySelector('text');
    label.textContent = caption;
    const seam = svg.querySelector('.join');
    const snap = svg.querySelector('.snap');
    const threads = Array.from(svg.querySelector('.threads').children, (node, i) => {
      // Alternate top and bottom. Extra hold time belongs to the final strand.
      const order = i < middle ? i * 2 : (strands - 1 - i) * 2 + 1;
      const u = order / (strands - 2);
      const y = 8 + (38 * i) / (strands - 1);
      return {
        node,
        path: node.children[0],
        a: node.children[1],
        b: node.children[2],
        y,
        center: i === middle,
        sign: i % 2 ? -1 : 1,
        breakAt: i === middle ? duration : frayMs * (0.16 + 0.36 * u + 0.48 * u * u),
        // The anchor follows the curved face of its half as the fabric stretches.
        weight: ease(1 - Math.abs(y - 27) / 21, 0, 1),
      };
    });
    const spring = (ms, period, decay) =>
      Math.sin((2 * Math.PI * ms) / period) * Math.exp(-ms / decay) * (1 - ease(ms, 450, 600));

    return (p, after) => {
      const elapsed = p * duration;
      const fray = ramp(elapsed, 0, frayMs);
      const hold = ramp(elapsed, frayMs, duration);
      const open = ease(fray, 0, 0.21);
      const taut = ease(hold, 0.055, 0.4);
      // At the limit the thread hardly lengthens. The sides yield under each
      // pull, ease back, then brace harder for the next one.
      const first = ease(hold, 0.36, 0.48);
      const second = ease(hold, 0.56, 0.7);
      const final = ease(hold, 0.76, 0.94);
      const effort =
        0.68 * (first - ease(hold, 0.48, 0.56)) + 0.86 * (second - ease(hold, 0.7, 0.78)) + final;
      const release = ease(after, 0, 145);
      const kick = 23 * spring(after, 245, 150);
      const strain = effort * (0.7 * Math.sin(elapsed / 17) + 0.25 * Math.sin(elapsed / 9));
      const flex = (3.6 * effort + strain) * (1 - release);
      const reach = ease(hold, 0, 0.39);
      if (tint) {
        const warmth =
          (0.1 * fray ** 2 + 0.17 * reach + 0.16 * first + 0.23 * second + 0.34 * final) *
          (1 - ease(after, 40, 490));
        svg.style.setProperty('--red', (6 + 21 * warmth).toFixed(2) + '%');
        svg.style.setProperty('--contrast', (15 * warmth).toFixed(2) + '%');
      }
      // The last strand draws the two inner edges into points. On release the pieces
      // fly apart, regain their width and overshoot their resting positions.
      const load = 7 * open + 8 * ease(fray, 0.12, 1) + 25 * reach;
      const pull = load * (1 - release) + 26 * release + kick + flex;
      const spread =
        (4 * ease(fray, 0, 1) + 11 * reach) * (1 - release) + 6 * release + kick + 1.45 * flex;
      const pinch = (6 + 0.8 * flex) * taut * (1 - ease(after, 0, 65)) - 3 * spring(after, 180, 95);
      const l = 71 - pull,
        r = 71 + pull;
      const cut = 5 * open;
      left.setAttribute(
        'd',
        `M${l - cut} 1H${10 - spread}q-9 0 -9 9v34q0 9 9 9H${l - cut}
        q${cut} 0 ${cut} ${-cut}V48c0 -7 ${pinch} -14 ${pinch} -21s${-pinch} -14 ${-pinch} -21
        V${1 + cut}q0 ${-cut} ${-cut} ${-cut}Z`,
      );
      right.setAttribute(
        'd',
        `M${r + cut} 1H${190 + spread}q9 0 9 9v34q0 9 -9 9H${r + cut}
        q${-cut} 0 ${-cut} ${-cut}V48c0 -7 ${-pinch} -14 ${-pinch} -21s${pinch} -14 ${pinch} -21
        V${1 + cut}q0 ${-cut} ${cut} ${-cut}Z`,
      );
      move(
        icon,
        `translate(${(1 - spread + l + pinch) / 2 + 7 * (1 - open)} 27) rotate(${-kick * 0.65 + flex})`,
      );
      move(
        label,
        `translate(${(199 + spread + r - pinch) / 2} 27) rotate(${kick * 0.43 - flex * 0.65})`,
      );
      seam.style.opacity = 1 - ease(fray, 0, 0.07);
      snap.style.opacity = p === 1 ? 1 - ease(after, 70, 310) : 0;
      move(snap, `translate(71 27) scale(${0.3 + 1.1 * ease(after, 0, 137)}) translate(-71 -27)`);
      threads.forEach(({ node, path, a, b, y, sign, center, breakAt, weight }) => {
        const x = l - 4 + pinch * weight,
          z = 142 - x;
        const ms = elapsed - breakAt + after;
        const broken = ms >= 0;
        if (!broken) {
          // A slack loop straightens and thins as the last strand bears the load.
          const bend = center
            ? open * (4 + 10 * ease(hold, 0, 0.09)) * (1 - taut) + 1.7 * strain
            : sign * 6 * open * (1 - ease(elapsed, 0, breakAt));
          path.setAttribute('d', `M${x} ${y}Q71 ${y + bend} ${z} ${y}`);
        } else {
          const retract = ease(ms, 0, center ? 80 : 65);
          const tail = (69 - x) * (1 - retract) + (center ? 11 : 7) * retract;
          const whip = sign * ((center ? 17 : 7) * spring(ms, 153, 105) + 4 * retract);
          path.setAttribute(
            'd',
            `M${x} ${y}q${tail * 0.55} ${-whip} ${tail} ${whip}
            M${z} ${y}q${-tail * 0.55} ${whip} ${-tail} ${-whip}`,
          );
        }
        if (center)
          path.style.strokeWidth =
            1.6 + 1.1 * ease(fray, 0.64, 1) - 1.25 * taut - 0.06 * flex + 0.6 * release;
        move(a, `translate(${x} ${y})`);
        move(b, `translate(${z} ${y})`);
        node.style.opacity = open * (1 - (center ? 0.18 : 0.55) * ease(ms, 0, 110));
      });
      return p === 1 && after < 600;
    };
  }

  class DeleteButton extends HTMLElement {
    #button;
    #fill;
    #output;
    #draw;
    #life;
    #duration;
    #hold = null;
    #frame = 0;
    #value = 0;
    #variation = 0;

    constructor() {
      super();
      const root = this.attachShadow({ mode: 'open' });
      const caption = `<span>${mark}${label}</span>`;
      root.innerHTML = `<style>
        :host { position:relative; display:inline-block; width:8.25em; height:2.7em; vertical-align:middle; }
        :host([variant="last-thread"]) {width:10em}
        button {
          background:var(--gc-surface,white); color:var(--gc-danger,#ba1424);
          border:1px solid var(--gc-edge,var(--gc-fill,#ed3645)); border-radius:8px;
          cursor:pointer; display:grid; position:relative; overflow:hidden; width:100%; height:100%;
          padding:0; font:inherit; font-size:var(--gc-text-size,inherit); font-weight:var(--gc-weight,750);
          user-select:none; -webkit-user-select:none; -webkit-touch-callout:none; touch-action:none;
          -webkit-tap-highlight-color:transparent;
        }
        button:focus-visible {outline:2px solid var(--gc-focus,#305bff);outline-offset:3px}
        button:disabled {cursor:default;opacity:.43}
        button:not(.drawn):hover {border-color:currentColor}
        span,div {display:flex;align-items:center;justify-content:center;gap:.35em;pointer-events:none}
        div {position:absolute;inset:-1px;background:var(--gc-fill,#ed3645);color:white;clip-path:inset(0 100% 0 0)}
        output {position:absolute;inset:0;clip-path:inset(50%);width:1px;height:1px;overflow:hidden;white-space:nowrap}
        button.drawn {overflow:visible; border:0; background:transparent}
        button.drawn > span, button.drawn > div {display:none}
        .art {
          --ink:var(--gc-fill,#ed3645);
          --paper:var(--gc-surface,white);
          --tint:color-mix(in srgb, var(--ink) var(--red,6%), var(--paper));
          display:none; position:absolute; inset:0; width:100%; height:100%;
          pointer-events:none; overflow:visible; stroke-linecap:round; stroke-linejoin:round;
        }
        .drawn .art {display:block}
        .art text {font-family:inherit; font-weight:var(--gc-weight,750)}
        .halves {color:color-mix(in srgb, var(--gc-text,#10121a) var(--contrast,0%), currentColor)}
        .halves text {font-size:var(--gc-label-size,20px);text-anchor:middle;dominant-baseline:central;fill:currentColor}
        .halves > path {fill:var(--tint);stroke:var(--ink);stroke-width:1.6}
        .threads circle {fill:currentColor}
        .snap,.threads path,.seam {fill:none;stroke:currentColor;stroke-width:1.6}
        .stitches,.tick {fill:none; stroke:var(--ink); stroke-width:1.8}
        .tick {stroke-width:3}
        #sheet {color:white}
        .sheet {fill:color-mix(in srgb, var(--ink) 86%, black)}
        .cutter {fill:var(--gc-text,#212332)}
        @media(forced-colors:active){div{forced-color-adjust:none;background:Highlight;color:HighlightText}}
      </style><button type="button" aria-label="${label}" aria-describedby="help">
        ${caption}<div aria-hidden="true">${caption}</div>
        <svg class="art" aria-hidden="true" viewBox="0 0 165 54" preserveAspectRatio="none"></svg>
      </button><output id="help"></output>`;
      const b = root.querySelector('button');
      this.#button = b;
      this.#fill = root.querySelector('div');
      this.#output = root.querySelector('output');
      b.oncontextmenu = e => e.preventDefault();
      b.onpointerdown = e => {
        if (!e.isPrimary || e.button !== 0 || this.#hold) return;
        b.setPointerCapture(e.pointerId);
        this.#begin(e.pointerId);
      };
      b.onpointermove = e => {
        if (this.#hold?.key !== e.pointerId) return;
        const r = b.getBoundingClientRect();
        if (!(e.buttons & 1) || e.clientX < r.left || e.clientX > r.right ||
            e.clientY < r.top || e.clientY > r.bottom) this.#cancel();
      };
      b.onpointerup = e => this.#release(e.pointerId);
      b.onpointercancel = b.onlostpointercapture = e => {
        if (this.#hold?.key === e.pointerId) this.#cancel();
      };
      b.onkeydown = e => {
        if (e.isComposing || e.ctrlKey || e.metaKey || e.altKey || ![' ', 'Enter'].includes(e.key)) return;
        e.preventDefault();
        if (!e.repeat && !this.#hold) this.#begin(e.key);
      };
      b.onkeyup = e => this.#release(e.key);
      b.onblur = () => this.#cancel();
    }

    connectedCallback() {
      this.#life = new AbortController();
      const { signal } = this.#life;
      const caption = this.getAttribute('label') || label;
      const thread = this.getAttribute('variant') === 'last-thread';
      if (thread) {
        this.shadowRoot.querySelector('.art').setAttribute('viewBox', '0 0 200 54');
        for (const icon of this.#button.querySelectorAll('span svg')) {
          icon.setAttribute('viewBox', '-12 -12 24 24');
          icon.innerHTML = unlink;
        }
      }
      if (caption !== label) {
        this.#button.setAttribute('aria-label', caption);
        for (const span of this.#button.querySelectorAll('span')) span.lastChild.textContent = caption;
      }
      this.#button.disabled = this.disabled;
      const configure = () => {
        const read = (key, fallback, low, high) => clamp(Number(this.getAttribute(key)) || fallback, low, high);
        this.#duration = thread ? read('duration', 4000, 500, 8000) : read('duration', 1500, 500, 3000);
        const strips = Math.round(read('strips', 14, 6, 22));
        const custom = (thread || this.getAttribute('variant') === 'shred') && !plain.matches;
        // 긴 목록에서 수백 개의 SVG 조각을 미리 만들지 않는다.
        const lazy = this.getAttribute('defer-art') != null;
        let draw;
        this.#draw = custom ? (progress, after = 0) => {
          this.#button.classList.toggle('drawn', !lazy || progress > 0);
          if (lazy && !progress) return;
          const svg = this.shadowRoot.querySelector('.art');
          draw ??= thread ? lastThread(svg, { strands: 5, duration: this.#duration, tint: true, caption })
                          : shred(svg, { strips, caption });
          return draw(progress, thread ? after : this.#variation);
        } : null;
        if (!custom) this.#button.classList.toggle('drawn', false);
        this.reset();
      };
      configure();
      plain.addEventListener('change', configure, { signal });
      window.addEventListener('blur', () => this.#cancel(), { signal });
      window.addEventListener('hashchange', () => this.#cancel(), { signal });
      window.addEventListener('keydown', e => {
        if (e.key === 'Escape' && this.#hold) {
          e.preventDefault(); // 먼저 누르기만 취소하고 설정창과 입력값은 유지한다.
          this.#cancel();
        }
      }, { signal, capture: true });
      document.addEventListener('visibilitychange', () => {
        if (document.hidden) this.#cancel();
      }, { signal });
    }

    disconnectedCallback() {
      this.#life.abort();
      cancelAnimationFrame(this.#frame);
      this.#hold = null;
    }

    get disabled() { return this.getAttribute('disabled') != null; }
    set disabled(value) {
      this.toggleAttribute('disabled', !!value);
      this.#button.disabled = !!value;
      if (value && this.#hold) this.reset();
    }

    reset() {
      cancelAnimationFrame(this.#frame);
      this.#hold = null;
      this.#paint(0);
      this.#output.value = `${this.title} Esc로 취소할 수 있습니다.`;
    }

    #emit(name) {
      this.dispatchEvent(new CustomEvent(name, { bubbles: true, detail: { progress: this.#value } }));
    }

    #paint(progress) {
      this.#value = progress;
      if (this.#draw) this.#draw(progress);
      else this.#fill.style.clipPath = 'inset(0 ' + (1 - progress) * 100 + '% 0 0)';
      this.#emit('gc-progress');
    }

    #begin(key) {
      if (this.disabled || this.closest('[inert]')) return;
      cancelAnimationFrame(this.#frame);
      this.#hold = { key, start: performance.now(), route: location.hash };
      this.#variation = Math.random();
      this.#output.value = '';
      this.#paint(0);
      this.#emit('gc-start');
      this.#frame = requestAnimationFrame(() => this.#tick());
    }

    #tick() {
      const hold = this.#hold;
      if (!hold) return;
      if (this.disabled || document.hidden || location.hash !== hold.route || !this.isConnected ||
          this.closest('[inert]') || !this.getClientRects().length) return this.#cancel();
      this.#paint(clamp((performance.now() - hold.start) / this.#duration, 0, 1));
      if (this.#hold !== hold) return;
      if (this.#value < 1) {
        this.#frame = requestAnimationFrame(() => this.#tick());
      } else {
        this.#hold = null;
        this.#output.value = '길게 누르기 완료';
        if (this.#draw && this.getAttribute('variant') === 'last-thread') {
          const start = performance.now();
          const settle = now => {
            if (this.#draw?.(1, Math.max(0, now - start))) this.#frame = requestAnimationFrame(settle);
          };
          this.#frame = requestAnimationFrame(settle);
        }
        this.#emit('gc-confirm');
      }
    }

    #release(key) {
      if (this.#hold?.key !== key) return;
      // 마지막 프레임 전에 손을 떼어도 실제 누른 시간이 기준이다.
      if (performance.now() - this.#hold.start < this.#duration) return this.#cancel();
      cancelAnimationFrame(this.#frame);
      this.#tick();
    }

    #cancel() {
      if (!this.#hold) return;
      cancelAnimationFrame(this.#frame);
      this.#hold = null;
      this.#output.value = '취소되었습니다.';
      const from = this.#value;
      const start = performance.now();
      const duration = from && !plain.matches && this.getAttribute('cancel') !== 'instant' ? 420 : 0;
      const rewind = now => {
        const t = duration ? clamp((now - start) / duration, 0, 1) : 1;
        this.#paint(from * (1 - ease(t, 0, 1)));
        if (t < 1) this.#frame = requestAnimationFrame(rewind);
        else this.#emit('gc-cancel');
      };
      rewind(start);
    }
  }
  customElements.define('gc-delete-button', DeleteButton);
})();
