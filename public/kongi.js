import { paintKongi, scenes } from './kongi-art.js';
import { KongiMotion, still } from './kongi-motion.js';

const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');

class JasoKongi extends HTMLElement {
  static observedAttributes = ['scene'];

  #canvas = document.createElement('canvas');
  #theme = new MutationObserver(() => this.#draw());
  #visibility = new IntersectionObserver(([entry]) => {
    this.#inView = entry.isIntersecting;
    this.#resume();
  });
  #inView = false;
  #scene;
  #motion;
  #hit;
  #restHit;
  #animation;
  #timer;

  connectedCallback() {
    if (!this.#canvas.parentNode) {
      this.#canvas.width = 288;
      this.#canvas.height = 240;
      this.#canvas.setAttribute('aria-hidden', 'true');
      this.append(this.#canvas);
    }
    this.#theme.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    this.#visibility.observe(this);
    document.addEventListener('visibilitychange', this.#reset);
    reducedMotion.addEventListener('change', this.#reset);
    this.addEventListener('pointerenter', this.#point);
    this.addEventListener('pointermove', this.#point);
    this.addEventListener('pointerleave', this.#leave);
    this.addEventListener('pointercancel', this.#leave);
    this.#selectScene();
  }

  disconnectedCallback() {
    this.#theme.disconnect();
    this.#visibility.disconnect();
    document.removeEventListener('visibilitychange', this.#reset);
    reducedMotion.removeEventListener('change', this.#reset);
    this.removeEventListener('pointerenter', this.#point);
    this.removeEventListener('pointermove', this.#point);
    this.removeEventListener('pointerleave', this.#leave);
    this.removeEventListener('pointercancel', this.#leave);
    this.#inView = false;
    this.#stop();
  }

  attributeChangedCallback() {
    if (this.isConnected && this.#canvas.parentNode) this.#selectScene();
  }

  #selectScene() {
    const name = this.getAttribute('scene');
    if (!Object.hasOwn(scenes, name)) return;
    const changed = this.#scene !== scenes[name];
    this.#scene = scenes[name];
    this.#reset(changed);
  }

  #reset = (playIntro = false) => {
    this.#stop();
    if (!this.#scene) return;
    this.#hit = this.#restHit = null;
    this.#motion =
      document.hidden || reducedMotion.matches ? null : new KongiMotion(this.#scene.name, performance.now(), playIntro === true);
    this.#draw();
    this.#resume();
  };

  #draw() {
    if (!this.#scene) return;
    const motion = this.#motion;
    this.#hit = paintKongi(this.#canvas, this.#scene, motion?.pose ?? still, document.documentElement.dataset.theme === 'dark');
    if (motion?.phase === 'idle' || (motion?.phase === 'hover' && motion.pose.reaction === 0)) this.#restHit = this.#hit;
  }

  #stop() {
    clearTimeout(this.#timer);
    cancelAnimationFrame(this.#animation);
  }

  #resume() {
    this.#stop();
    if (!this.isConnected || !this.#motion || !this.#inView) return;
    this.#animation = requestAnimationFrame(this.#tick);
  }

  #tick = now => {
    this.#motion.frame(now);
    this.#draw();
    // 호흡과 비행은 천천히, 짧은 반응은 촘촘하게 그린다.
    this.#timer = setTimeout(
      () => {
        this.#animation = requestAnimationFrame(this.#tick);
      },
      this.#motion.fast ? 20 : this.#scene.name === 'sleep' ? 82 : 53,
    );
  };

  #leave = event => {
    if (!this.#motion || event.pointerType === 'touch') return;
    const rect = this.getBoundingClientRect();
    const x = (event.clientX - rect.left) / rect.width - 0.5;
    const y = (event.clientY - rect.top) / rect.height - 0.5;
    this.#motion.point(false, x * 2, y * 2, performance.now());
    this.#resume();
  };

  #point = event => {
    const motion = this.#motion;
    if (!motion || !this.#hit || !this.#inView || event.pointerType === 'touch' || event.buttons) return;
    const rect = this.getBoundingClientRect();
    const u = (event.clientX - rect.left) / rect.width;
    const v = (event.clientY - rect.top) / rect.height;
    const current = this.#hit(u, v);
    // 숨었을 때 원래 자리와 옮겨 간 몸체를 모두 인정한다. 가장자리에는 약간의 여유를 둔다.
    const radius = motion.inside ? 1.1 : 1;
    const original = this.#restHit?.(u, v) ?? current;
    const onBody = Math.hypot(current.x, current.y) <= radius;
    const onOrigin = motion.phase !== 'idle' && Math.hypot(original.x, original.y) <= radius;
    const aim = onBody ? current : original;
    const before = motion.inside;
    motion.point(onBody || onOrigin, aim.x, aim.y, performance.now());
    if (motion.inside !== before) this.#resume();
  };

  playClick() {
    if (!this.#motion || !this.isConnected) return;
    this.#motion.click(performance.now());
    this.#resume();
  }
}

customElements.define('jaso-kongi', JasoKongi);
