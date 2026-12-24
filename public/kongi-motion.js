// 콩이의 시간과 입력만 다룬다. 각 자세를 그리는 방법은 kongi-art.js에 있다.
const unit = t => Math.min(1, Math.max(0, t));
const ease = t => unit(t) ** 2 * (3 - 2 * unit(t));
const mix = (a, b, t) => a + (b - a) * t;
const pulse = t => ease(t * 3.5) * ease((1 - t) * 4);
const between = (min, max) => min + Math.random() * (max - min);

// 시간은 밀리초, exitDelay는 해제 동작 중 원래 자세로 돌아가기 전에 기다릴 비율이다.
// special은 가끔 하는 큰 동작의 간격이다. 없으면 10~25초를 쓴다.
export const timings = {
  pencil: { duration: 2190, reactionDuration: 900, exitDuration: 1450, exitDelay: 0.51, clickDuration: 1580 },
  sleep: { duration: 2430, reactionDuration: 2650, exitDuration: 500, exitDelay: 0, clickDuration: 1760 },
  plane: { duration: 1890, reactionDuration: 1640, exitDuration: 880, exitDelay: 0.32, clickDuration: 1690 },
  mirror: { duration: 3500, reactionDuration: 1250, exitDuration: 760, exitDelay: 0.3, clickDuration: 2100, special: [4200, 7600] },
};

export const still = {
  intro: 1,
  reaction: 0,
  hoverWeight: 0,
  tap: 0,
  hiddenTap: 0,
  exit: 0,
  dx: 0,
  dy: 0,
  breath: 0,
  blink: 0,
  inkFrame: 0,
  energy: 0,
  time: 0,
  idle: 0,
  habit: 0,
  special: 0,
  check: 0,
};

export class KongiMotion {
  phase = 'idle';
  inside = false;
  pose = { ...still };
  fast = false;

  #name;
  #epoch;
  #since;
  #previous;
  #from;
  #lastTick;
  #queued = false;
  #x = 0;
  #y = 0;
  #blinkAt;
  #double;
  #blinkLength;
  #habitAt;
  #habitDirection = 1;
  #specialAt;
  #checkAt;
  #checkLength;
  #side = 1;
  #checks = 0;
  #nextRight = 3;

  constructor(name, now, playIntro = true) {
    this.#name = name;
    this.#epoch = now + (playIntro ? timings[name].duration : 0);
    this.#lastTick = now;
    this.#begin(playIntro ? 'intro' : 'idle', now);
    this.frame(now);
  }

  #begin(phase, now) {
    this.#previous = this.phase;
    this.#from = this.pose;
    this.phase = phase;
    this.#since = now;
    if (phase === 'idle' || phase === 'hold') {
      this.#scheduleBlink(now);
      this.#habitAt = now + between(1800, 3400);
      this.#scheduleSpecial(now);
    }
    if (phase === 'hold') {
      this.#checks = 0;
      this.#nextRight = 3;
      this.#scheduleCheck(now);
    }
  }

  #scheduleSpecial(now) {
    this.#specialAt = now + between(...(timings[this.#name].special ?? [10000, 25000]));
  }

  #scheduleBlink(now) {
    this.#blinkAt = now + between(2000, 3800);
    this.#double = Math.random() < 0.22;
    this.#blinkLength = !this.#double && Math.random() < 0.2 ? 340 : 220;
  }

  #scheduleCheck(now) {
    const first = ++this.#checks === 1;
    const name = this.#name;
    this.#checkAt = now + (name === 'sleep' ? between(7200, 13800) : first ? between(1400, 2200) : between(2350, 5100));
    this.#checkLength = name === 'sleep' ? 1180 : first ? 1230 : between(1300, 2250);
    if (name !== 'pencil') return;
    // 두 번 왼쪽으로 살핀 다음엔 연필을 밀고 오른쪽(-)으로 나온다.
    // 이후에는 왼쪽을 한 번에서 세 번 살필 때마다 반대편도 확인한다.
    if (this.#checks === this.#nextRight) {
      this.#side = -1;
      this.#checkLength = between(1850, 2300);
      this.#nextRight += Math.floor(between(2, 5));
    } else {
      this.#side = first ? 0.68 : this.#checks === 2 ? 1 : between(0.73, 1);
    }
  }

  point(inside, x, y, now) {
    const entered = inside && !this.inside;
    this.inside = inside;
    this.#x = Math.max(-1, Math.min(1, x));
    this.#y = Math.max(-1, Math.min(1, y));
    if (entered && this.phase === 'idle') this.#begin('hover', now);
    else if (entered && this.phase === 'exit') this.#begin('hold', now);
    else if (!inside && (this.phase === 'hold' || (this.phase === 'hover' && this.#name === 'sleep'))) this.#begin('exit', now);
  }

  click(now) {
    if (this.phase === 'intro') this.#queued = true;
    else if (this.phase !== 'click') this.#begin('click', now);
  }

  #advance(now) {
    const elapsed = now - this.#since;
    const scene = timings[this.#name];
    if (this.phase === 'intro' && elapsed >= scene.duration) {
      this.#begin(this.#queued ? 'click' : this.inside ? 'hover' : 'idle', now);
      this.#queued = false;
    } else if (this.phase === 'hover' && elapsed >= scene.reactionDuration) {
      this.#begin(this.inside ? 'hold' : 'exit', now);
    } else if (this.phase === 'exit' && elapsed >= scene.exitDuration) {
      this.#begin('idle', now);
    } else if (this.phase === 'click' && elapsed >= scene.clickDuration) {
      this.#begin(this.inside ? 'hold' : this.#hiddenClick() ? 'exit' : 'idle', now);
    }
  }

  #hiddenClick() {
    return this.#name === 'pencil' && this.#from.hoverWeight > 0.75 && this.#from.reaction > 0.52;
  }

  #habits(now, pose) {
    const awake = this.#name !== 'sleep' && !(this.phase === 'hold' && this.#name === 'pencil');
    const t = now - this.#blinkAt;
    if (awake && t > -100) {
      const second = this.#double ? this.#blinkLength + 115 : 0;
      const blink = (t >= second ? t - second : t) / this.#blinkLength;
      pose.blink = pulse(blink);
      this.fast = true;
      if (t >= second + this.#blinkLength) this.#scheduleBlink(now);
    }
    if (this.phase === 'hold') {
      const check = (now - this.#checkAt) / this.#checkLength;
      pose.check = this.#side * pulse(check);
      if (this.#name === 'pencil') {
        // 첫눈은 짧게 마주치고, 두 번째는 눈을 깜빡이며 확인한다.
        pose.blink = this.#checks === 2 ? Math.max(pulse((check - 0.32) / 0.14), pulse((check - 0.53) / 0.14)) : 0;
      }
      if (check > 0) this.fast = true;
      if (check >= 1) this.#scheduleCheck(now);
      return;
    }
    // 가끔 큰 동작을 할 때 시선 이동을 겹치지 않는다.
    if (now >= this.#specialAt && !this.pose.habit) {
      const t = (now - this.#specialAt) / 2050;
      pose.special = pulse(t);
      if (t >= 1) {
        this.#scheduleSpecial(now);
        this.#habitAt = now + between(2000, 4000);
      }
    } else if (now >= this.#habitAt) {
      const t = (now - this.#habitAt) / 1450;
      pose.habit = this.#habitDirection * pulse(t);
      if (t >= 1) {
        this.#habitAt = now + between(1500, 3400);
        this.#habitDirection *= -1;
      }
    }
  }

  frame(now) {
    this.#advance(now);
    const { phase, pose: last } = this;
    const from = this.#from,
      scene = timings[this.#name];
    const elapsed = Math.max(0, now - this.#since);
    const pose = { ...still, time: Math.max(0, now - this.#epoch) / 1000 };
    const follow = 1 - Math.exp(-Math.max(0, now - this.#lastTick) / 115);
    this.#lastTick = now;
    pose.dx = mix(last.dx, this.#x, follow);
    pose.dy = mix(last.dy, this.#y, follow);
    this.fast = phase !== 'hold' && phase !== 'idle';
    if (phase === 'intro') {
      pose.intro = unit(elapsed / scene.duration);
      pose.energy = 1 - pose.intro ** 12;
    } else if (phase === 'hover') {
      pose.reaction = unit(elapsed / scene.reactionDuration);
      pose.hoverWeight = 1;
      pose.energy = Math.sin(Math.PI * pose.reaction);
    } else if (phase === 'exit') {
      pose.exit = unit(elapsed / scene.exitDuration);
      pose.reaction = from.reaction;
      pose.hoverWeight = from.hoverWeight * (1 - ease((pose.exit - scene.exitDelay) / (1 - scene.exitDelay)));
      pose.check = from.check * (1 - ease(pose.exit / 0.3));
      if (this.#name === 'pencil') {
        // 내다보던 쪽에서 먼저 살핀다. 오른쪽에서는 연필을 놓으며 제자리로 간다.
        if (from.check < 0) {
          pose.check = from.check * (1 - ease((pose.exit - 0.3) / 0.41));
        } else if (from.check > 0) {
          pose.check = mix(from.check, 0.84, ease(pose.exit / 0.54)) * (1 - ease((pose.exit - 0.54) / 0.24));
        } else if (pose.exit > 0.31) {
          pose.check = 0.84 * Math.sin(Math.PI * unit((pose.exit - 0.31) / 0.47));
        }
      }
      pose.energy = this.#name === 'sleep' ? 0 : 0.6 * Math.sin(Math.PI * pose.exit);
    } else if (phase === 'click') {
      const t = unit(elapsed / scene.clickDuration);
      const settle = ease(t / 0.14);
      if (this.#hiddenClick()) {
        pose.hiddenTap = t;
        pose.reaction = mix(from.reaction, 1, settle);
        pose.hoverWeight = 1;
      } else {
        pose.tap = t;
        pose.reaction = from.reaction;
        pose.hoverWeight = from.hoverWeight * (1 - settle);
      }
      pose.check = from.check * (1 - settle);
      pose.energy = Math.sqrt(Math.sin(Math.PI * t));
    } else {
      this.#habits(now, pose);
      if (phase === 'hold') {
        const blend = this.#previous === 'hover' ? 1 : ease(elapsed / 415);
        pose.reaction = 1;
        pose.hoverWeight = mix(from.hoverWeight, 1, blend);
        pose.check += from.check * (1 - blend);
        const tracking = (this.#name === 'plane' || this.#name === 'mirror') && Math.abs(this.#x - pose.dx) + Math.abs(this.#y - pose.dy) > 0.03;
        this.fast ||= blend < 1 || tracking;
      }
    }
    const settle = ease(elapsed / 400);
    pose.idle = phase === 'idle' ? mix(from.idle, 1, settle) : from.idle * (1 - settle);
    if (phase !== 'idle') {
      pose.habit = from.habit * (1 - settle);
      pose.special = from.special * (1 - settle);
    }
    pose.breath = Math.sin((now * Math.PI * 2) / 5100) * (1 - pose.energy);
    pose.inkFrame = Math.floor(now / (pose.energy > 0.1 ? 125 : 400));
    this.pose = pose;
    return pose;
  }
}
