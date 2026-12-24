// 홈 문구나 앱 상태에 의존하지 않는 콩이 작화. 좌표는 각 장면의 중심 기준이다.
import { createKongiArt } from './kongi-character.js';

const brush = createKongiArt();
const { rng, seq, points, cross, cubic, series, grain, deep, gold } = brush;
const PI = Math.PI,
  TAU = 2 * PI,
  { sin, cos, abs, pow } = Math;
const mix = (a, b, t) => a + (b - a) * t;
const cap = t => Math.max(0, Math.min(1, t));
const step = (t, a, b) => cap((t - a) / (b - a));
const fade = (t, a, b) => {
  let k = step(t, a, b);
  return k * k * (3 - 2 * k);
};
const wave = (t, a, b) => sin(PI * step(t, a, b));
const lerp = (a, b, t) => [mix(a[0], b[0], t), mix(a[1], b[1], t)];
const eachEdge = (ps, fn) => ps.forEach((p, i) => fn(p, ps[(i + 1) % ps.length], i));
const ink = '#202433', cobalt = '#344cc9';
let accent, dark, cel, bodyTransform;
let wobble;
function edge(a, b, w, col = ink, s = 0, alpha = 1) {
  const n = Math.max(4, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 4));
  brush.gesture(ctx,
    points(n, t => lerp(a, b, t)),
    w,
    col,
    s + 941,
    0.63,
    alpha,
  );
}
// 윤곽선은 모서리에서 멀어질수록 크게 휜다. 면과 그림자의 좌표는 고정한다.
function contour(ps, w, col, id, amount = 1, alpha = 1) {
  const n = ps.length - 1;
  const lengths = [0];
  for (let i = 1; i <= n; i++) {
    lengths.push(lengths[i - 1] + Math.hypot(ps[i][0] - ps[i - 1][0], ps[i][1] - ps[i - 1][1]));
  }
  const l = lengths[n];
  if (l < 0.1) return;
  const strength = wobble * amount * Math.min(1, l / 32);
  if (!strength) {
    brush.gesture(ctx, ps, w, col, id, 0.63, alpha);
    return;
  }
  const r = rng(Math.imul(id + 447, 89453177) ^ Math.imul(cel + 111, 196314165));
  const soft = seq(Math.ceil(l / 15) + 2, () => 2 * r() - 1);
  const fine = seq(Math.ceil(l / 5.5) + 2, () => 2 * r() - 1);
  const noise = (v, d) => {
    const j = Math.floor(d),
      f = d - j;
    return mix(v[j], v[j + 1], f * f * (3 - 2 * f));
  };
  const line = [],
    extra = [];
  let offset = 0;
  ps.forEach(([x, y], i) => {
    const left = ps[Math.max(0, i - 1)],
      right = ps[Math.min(n, i + 1)];
    const dx = right[0] - left[0],
      dy = right[1] - left[1],
      len = Math.hypot(dx, dy) || 1;
    const d = lengths[i],
      pin = 0.08 + 0.92 * cap(Math.min(d, l - d) / 6);
    const k = strength * pin;
    const z = k * (1.36 * noise(soft, d / 15) + 0.8 * noise(fine, d / 5.5) + 0.47 * (r() - 0.5));
    offset = offset * 0.66 + (r() - 0.5) * 1.62;
    const trace = z * 0.45 + k * (offset + sin(d / 8 + id) * 1.26);
    line.push([x - (dy * z) / len, y + (dx * z) / len]);
    extra.push([x - (dy * trace) / len, y + (dx * trace) / len]);
  });
  brush.stroke(ctx, line, col, w * (1 + 0.12 * strength * (r() - 0.5)), alpha);
  brush.stroke(ctx, extra, col, Math.max(0.55, w * 0.41), alpha * 0.62 * grain);
}
function outline(a, b, w, col, id, amount = 1, alpha = 1) {
  const n = Math.max(5, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 2.9));
  contour(
    points(n, t => lerp(a, b, t)),
    w,
    col,
    id,
    amount,
    alpha,
  );
}
function shade(x, y, w, h, strength) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(w, h);
  const grd = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
  grd.addColorStop(0, '#37325f');
  grd.addColorStop(0.5, '#3c41657a');
  grd.addColorStop(1, '#34345300');
  brush.oval(ctx, 0, 0, 1, 1, 0, grd, strength);
  ctx.restore();
}
function spark(x, y, size, a = 0, col = gold) {
  if (size < 0.2) return;
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(a);
  ctx.scale(size / 12, size / 12);
  let ps = series(
    [0, -13],
    [0.7, -4],
    [2, -1],
    [10, -0.6],
    [3, 1],
    [1.3, 3],
    [0.3, 13],
    [-1, 4],
    [-2, 1],
    [-10, 0],
    [-2, -2],
    [-1.4, -4],
    [0, -13],
  );
  brush.fill(ctx, ps, col);
  brush.gesture(ctx,
    ps.filter((_, i) => i % 4 === 0),
    1.25,
    accent,
    12,
    0.44,
  );
  ctx.restore();
}
function ramp(a, b, colors) {
  const g = ctx.createLinearGradient(a[0], a[1], b[0], b[1]);
  colors.forEach((c, i) => g.addColorStop(i / (colors.length - 1), c));
  return g;
}
function hatch(ps, o, u, v, n, seed, col, width = 0.8, alpha = 0.5, skew = 1) {
  if (!grain) return;
  ctx.save();
  brush.path(ctx, ps, true);
  ctx.clip();
  const r = rng(seed),
    P = (x, y) => [o[0] + (u[0] - o[0]) * x + (v[0] - o[0]) * y, o[1] + (u[1] - o[1]) * x + (v[1] - o[1]) * y];
  for (let i = 0; i < n; i++) {
    let x = (i + r() * 0.7) / n,
      y = r() * 0.45 - 0.26,
      d = 0.5 + r() * 0.84;
    brush.stroke(ctx,
      [P(x, y), P(x - 0.03 * skew, y + d * 0.42), P(x - 0.08 * skew, y + d)],
      col,
      width * (0.6 + r()),
      alpha * grain * (0.25 + r() * 0.7),
    );
  }
  ctx.restore();
}
// 연필심을 기준으로 육각형 몸통을 회전하고 카메라를 향한 면만 그린다.
function pencil(x, y, angle, elev, roll, size = 1) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(size, size);
  const ax = [sin(angle) * cos(elev), -cos(angle) * cos(elev), sin(elev)];
  const right = [cos(angle), sin(angle), 0],
    front = cross(ax, right);
  function P(l, r, t) {
    const v = seq(3, i => ax[i] * l * 0.9 + r * (front[i] * cos(t) + right[i] * sin(t)));
    const k = 820 / (820 - v[2]);
    return [v[0] * k, v[1] * k];
  }
  const ring = (l, r, a = -PI / 2, b = PI / 2, n = 28) => points(n, t => P(l, r, mix(a, b, t)));
  function tube(l0, r0, l1, r1, colors, withOutline = true) {
    const base = ring(l0, r0),
      top = ring(l1, r1),
      ps = [...base, ...top.slice().reverse()];
    const a = top[0],
      b = top.at(-1),
      d = base[0];
    brush.fill(ctx, ps, ramp(a, b, colors));
    brush.tooth(ctx, ps, a, b, d, 0.86);
    if (withOutline) {
      outline(d, a, 1.95, deep, 25 + l0);
      outline(base.at(-1), b, 2.1, deep, 14 + l0);
      contour(base, 1.35, deep, 113 + l0, 0.48);
    }
    return ps;
  }
  // 깎인 나무와 연필심
  tube(6, 4.2, 44, 22.4, ['#ffce8b', '#fff1c4', '#ffdc98', '#e8a065', '#af6a4a']);
  const sr = rng(661);
  for (let i = 0; i < 28; i++) {
    let t = sr() * 3 - 1.5,
      s = 8 + sr() * 26;
    brush.stroke(ctx,
      [P(s, s * 0.48 + 1, t), P(s + 4 + sr() * 4, (s + 6) * 0.48 + 1, t + 0.045)],
      i % 3 ? '#984c32' : '#fffae4',
      sr() * 0.92 + 0.35,
      (0.2 + sr() * 0.4) * grain,
    );
  }
  tube(0.6, 1.25, 11.8, 7.25, ['#263573', '#5260ac', '#243479', '#151f51', '#121739']);
  contour(ring(11.8, 7.25), 1.2, ink, 61, 0.48);
  edge(P(3, 2, -0.52), P(8, 5, -0.52), 1.2, '#d1cdf5', 0, 0.68);
  const faceColors = [
    ['#ffe98a', '#ffd056'],
    ['#ffcb38', '#efa329'],
    ['#ec8a30', '#cc5929'],
  ];
  const sides = [];
  for (let i = -3; i < 3; i++) {
    let th = roll + (i * PI) / 3;
    if (cos(th) < -0.01) continue;
    const Q = (u, l) => {
      let a = P(l, 22.5, th - PI / 6),
        b = P(l, 22.5, th + PI / 6);
      return lerp(a, b, u);
    };
    const grove = points(12, t => Q(t, 43 - 6.9 * sin(PI * t) + 1.85 * cos(t * PI + i * 2)));
    const lt = Q(0, 112),
      rt = Q(1, 112),
      lb = grove[0],
      rb = grove.at(-1);
    const panel = [...grove, rt, lt];
    const tone = i < 0 ? 0 : i > 0 ? 2 : 1;
    sides.push({ panel, grove, lt, rt, lb, rb, tone, Q, th });
  }
  sides.sort((a, b) => abs(b.th) - abs(a.th));
  sides.forEach(({ panel, grove, lt, rt, lb, rb, tone, Q, th }) => {
    brush.fill(ctx, panel, ramp(lt, rb, faceColors[tone]));
    brush.tooth(ctx, panel, Q(0, 112), Q(1, 112), Q(0, 36), 0.9);
    hatch(
      panel,
      Q(-0.14, 37),
      Q(-0.14, 117),
      Q(1.18, 37),
      tone === 2 ? 32 : 18,
      363 + tone,
      tone === 0 ? '#fffdef' : '#8a3923',
      0.85,
      tone === 2 ? 0.62 : 0.29,
      1.22,
    );
    outline(lb, lt, tone === 0 ? 2.25 : 1.1, ink, 312 + tone, tone === 0 ? 1.12 : 0.52, tone === 0 ? 1 : 0.63);
    outline(rb, rt, tone === 2 ? 2.25 : 1, ink, 315 + tone, tone === 2 ? 1.12 : 0.52, tone === 2 ? 1 : 0.53);
    contour(grove, 1.5, '#613128', 83 + tone, 0.72, 0.89);
    if (tone === 0) {
      edge(Q(0.42, 55), Q(0.42, 94), 2.45, '#fffdea', 884, 0.81);
      edge(Q(0.49, 98), Q(0.51, 103), 2.1, '#fffdea', 664, 0.91);
    }
    if (tone === 1) {
      edge(Q(0.1, 51), Q(0.1, 106), 1.12, '#ffef8f', 63, 0.9);
    }
  });
  // 지우개와 금속 띠
  tube(109, 22, 128, 22, ['#25358c', '#94b7ff', '#526fe3', '#344cbf', '#20367c']);
  for (let l of [111, 124]) {
    tube(l, 22.8, l + 3, 22.8, ['#6782e5', '#c9e1ff', '#779fff', '#4258c4', '#222b72']);
    contour(ring(l + 3, 22.8), 0.9, deep, 18 + l, 0.34, 0.88);
  }
  for (let i = -6; i <= 6; i++) {
    edge(P(115.4, 22, i * 0.213), P(121.8, 22, i * 0.213), i < 0 ? 1.14 : 1.08, i < 0 ? '#d3dcff' : '#151d5f', i + 84, 0.6);
  }
  const rubber = tube(127.5, 20.4, 143, 20.4, ['#fa9082', '#ffb4a4', '#ff9485', '#ed7373', '#bd4d65']);
  hatch(rubber, P(127, 21, 0.1), P(127, 21, 1.57), P(143, 21, 0.1), 10, 351, '#832947', 0.8, 0.52, 1.5);
  const sideA = points(8, t => P(143 + 5 * sin((t * PI) / 2), 15.4 + 5 * cos((t * PI) / 2), -PI / 2));
  const sideB = points(8, t => P(143 + 5 * sin((t * PI) / 2), 15.4 + 5 * cos((t * PI) / 2), PI / 2));
  const lid = ring(148, 15.6, -PI / 2, -1.5 * PI);
  const capLine = [...sideA, ...lid, ...sideB.slice().reverse()];
  const capPs = [...capLine, ...ring(142.6, 20.5).reverse()];
  brush.fill(ctx, capPs, ramp(sideA[0], sideB[0], ['#ffac94', '#ffbb9e', '#ff8b7e', '#d65f71']));
  brush.tooth(ctx, capPs, sideA[0], sideB[0], P(160, 21, -PI / 2), 0.8);
  const top = ring(148, 15.6, 0, TAU, 38);
  brush.fill(ctx, top, '#ffcfac', 0.9);
  contour(capLine, 2.1, deep, 99, 0.92);
  brush.gesture(ctx, ring(146.9, 17, -1.39, -0.28, 8), 1.64, '#fff6d3', 99, 0.22, 0.85);
  edge(P(132, 20.4, -0.69), P(139, 20.4, -0.7), 2.15, '#ffe0c8', 137, 0.9);
  ctx.restore();
}
// 평소에는 연필심을 중심으로 화면 안에서만 기울어진다. 같은 윤곽선을 쓰는 동안
// 육각면과 나뭇결은 한 장만 보관하고, 입장·클릭으로 시점이 변하면 직접 그린다.
let pencilLayer,
  pencilCel = -1;
function restingPencil(x, y, tilt) {
  if (!pencilLayer) {
    pencilLayer = document.createElement('canvas');
    pencilLayer.width = 144;
    pencilLayer.height = 360;
  }
  if (pencilCel !== cel) {
    const sceneContext = ctx;
    try {
      ctx = pencilLayer.getContext('2d');
      ctx.resetTransform();
      ctx.clearRect(0, 0, pencilLayer.width, pencilLayer.height);
      ctx.lineCap = ctx.lineJoin = 'round';
      ctx.setTransform(2.4, 0, 0, 2.4, 72, 336);
      pencil(0, 0, 0, 0.36, -0.04, 0.96);
      pencilCel = cel;
    } finally {
      ctx = sceneContext;
    }
  }
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(tilt);
  ctx.drawImage(pencilLayer, -30, -140, 60, 150);
  ctx.restore();
}

function drawKongi(x, y, r, pose) {
  bodyTransform = brush.drawKongi(ctx, x, y, r, pose, dark);
}

function bounceMarks(x, y, amount, side) {
  if (amount < 0.05) return;
  const pen = dark ? '#ffda7c' : '#b66a17';
  edge([x, y], [x + side * 11 * amount, y - 8 * amount], 3.2, pen, 32, amount);
  edge([x, y + 9], [x + side * 13 * amount, y + 11], 3, pen, 31, amount);
}

// 접힌 날개 사이에 콩이를 그려 앞쪽 날개만 몸에 겹친다.
function paperPlane(x, y, tilt, bank, scale, time, motion, forward, rock, panic) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(tilt);
  ctx.scale(scale, scale);
  const project = (x, y, z) => {
    const h = cos(bank) * y + sin(bank) * z;
    const d = cos(bank) * z - sin(bank) * y;
    const k = 640 / (640 - d);
    return [x * k, h * k];
  };
  const tip = project(111, -6, 0),
    far = project(-76, -8, -102),
    a = project(-52, 0, -7),
    keel = project(-37, 48, 0),
    b = project(-52, 0, 7),
    near = project(-76, -8, 94);
  function fold(p, q, colors, weight) {
    const ps = [p, q, tip],
      mid = lerp(q, tip, 0.18);
    brush.fill(ctx, ps, ramp(p, mid, colors));
    brush.tooth(ctx, ps, p, q, tip, 0.64);
    hatch(ps, q, tip, p, 35, 873, '#4b60b7', 0.87, weight, 1.5);
    const side = p === far ? 0 : p === a ? 1 : p === keel ? 2 : 3;
    eachEdge(ps, (start, end, i) => {
      if (side === 3 && i > 0) return;
      outline(start, end, 2.08, ink, side * 5 + 72 + i, side === 1 ? 0.68 : 1.02);
    });
  }
  fold(far, a, ['#fff9dd', '#f6efda', '#bdc9ea'], 0.26);
  fold(a, keel, ['#243d9e', '#182364'], 0.3);
  const { reaction: u, dx, dy, breath, blink, tap: v, hoverWeight, idle, habit, special, check, time: clock } = motion;
  const glance = fade(u, 0, 0.17) * hoverWeight;
  const drift = (idle + glance) * sin((TAU * (clock - 0.23)) / 3.9);
  const offset = project(-22 + 18 * forward, -42 + 4 * forward - 0.85 * breath - 8 * wave(v, 0.13, 0.34) - 2 * drift, 0);
  const tw = wave(time, 0.44, 0.92);
  drawKongi(offset[0], offset[1], 50, {
    look: mix(0.39 - 0.29 * habit, dx * 0.6, glance) - panic * (0.28 + 0.26 * rock),
    nod: -0.05 + glance * dy * 0.42 + 0.24 * forward + panic * 0.17 + 0.25 * habit - 0.27 * special,
    lean: 0.13 - 0.18 * tw + 0.33 * forward - 0.1 * rock + 0.052 * drift + glance * (dx * 0.13 + 0.2 * check),
    bend: -0.34 - 0.3 * tw - 0.36 * rock + 0.08 * breath + 0.19 * (idle + glance) * sin(clock * 3.5 - 1.2),
    squish: 1 + breath * 0.016 - 0.06 * forward,
    feet: false,
    alarm: panic,
    blink: Math.max(blink, wave(time, 0.73, 0.81) ** 2, hoverWeight * wave(u, 0.74, 0.88) ** 2, wave(v, 0.75, 0.88) ** 2),
  });
  fold(keel, b, ['#2c3b90', '#3954ce', '#83a0fa'], 0.52);
  edge(lerp(keel, b, 0.13), lerp(keel, tip, 0.73), 1.28, '#95b4ff', 88);
  fold(near, b, ['#fff0c8', '#fffae8', '#fffbed'], 0.07);
  const pt = (f, d) => lerp(lerp(near, b, d), tip, f);
  for (let i = 1; i <= 4; i++) {
    let v = i / 5;
    brush.gesture(ctx,
      points(14, t => pt(t * 0.76 + 0.012, v)),
      1,
      '#728ada',
      71 + i,
      0.44,
      0.65,
    );
  }
  brush.gesture(ctx,
    points(14, t => pt(0.1, 0.03 + 0.91 * t)),
    1.36,
    '#ec9466',
    112,
    0.28,
    0.77,
  );
  let scrib = series(
    [0.16, 0.58],
    [0.19, 0.76],
    [0.28, 0.71],
    [0.24, 0.45],
    [0.19, 0.12],
    [0.17, 0.62],
    [0.32, 0.67],
    [0.39, 0.71],
    [0.33, 0.37],
    [0.39, 0.46],
    [0.44, 0.58],
    [0.44, 0.78],
    [0.5, 0.53],
  );
  brush.gesture(ctx,
    scrib.map(([u, v]) => pt(u, v)),
    1.63,
    cobalt,
    123,
    0.38,
  );
  outline(near, tip, 2.27, deep, 141, 1.12);
  outline(b, tip, 2.04, deep, 97, 0.94);
  ctx.restore();
}
// 동작별로 t는 시작 0부터 마지막 자세 1까지 진행한다.
const pencilLine = dark => (dark ? '#b3bed6' : '#303544');
const scratch = series([-97, 58], [-81, 66], [-56, 41], [-73, 40], [-91, 39], [-80, 65], [-56, 54], [-46, 49], [-35, 60], [-29, 48]);
for (let i = 1; i <= 125; i++) {
  const k = i / 125,
    a = PI / 2 - k * TAU * 2.65,
    l = 4 + 20 * k;
  scratch.push([-29 + l * cos(a) - 4 * k, 44 - 8 * k + sin(a) * l * 0.84]);
}
const last = scratch.at(-1);
scratch.push(...cubic(last, [last[0] + 4, last[1] + 20], [-10, 60], [4, 55], 24).slice(1));
function birth({
  intro: t,
  reaction: u,
  hoverWeight: h,
  tap: v,
  dx,
  dy,
  breath,
  blink,
  idle,
  time,
  habit,
  special,
  check,
  exit,
  hiddenTap,
  energy,
}) {
  // 오른쪽을 살필 때는 연필을 왼쪽으로 밀어 틈을 만든 다음 고개를 내민다.
  // 다시 숨을 때는 얼굴이 먼저 사라지고 연필이 한 박자 늦게 돌아온다.
  const flinch = h * wave(u, 0.02, 0.21);
  const hide = h * fade(u, 0.14, 0.72);
  const push = hide * fade(-check, 0, 0.7);
  const left = hide * Math.max(0, check);
  const peek = left - 0.84 * hide * fade(-check, 0.16, 1);
  const scan = wave(exit, 0.47, 0.85);
  const glance = h * (fade(u, 0, 0.14) - fade(u, 0.26, 0.44));
  const tuck = hide - 0.14 * left;
  const sway = idle * sin(time * 1.83);
  const wiggle = wave(hiddenTap, 0, 0.84) * sin(TAU * hiddenTap * 4);
  const startle = wave(hiddenTap, 0, 0.55);
  // 살짝 물러섰다 이마로 연필을 톡 민다. 연필이 튀어 오르면 콩이도 뒤늦게 폴짝 뛴다.
  const windup = wave(v, 0.02, 0.18);
  const bump = wave(v, 0.14, 0.34);
  const toss = wave(v, 0.235, 0.61) + 0.29 * wave(v, 0.61, 0.78) + 0.08 * wave(v, 0.78, 0.89);
  const leap = wave(v, 0.31, 0.59);
  const alarm = fade(v, 0.24, 0.34) - fade(v, 0.56, 0.7);
  const cursor =
    72 * fade(t, 0.035, 0.237) + 125 * (0.65 * step(t, 0.237, 0.562) + 0.35 * fade(t, 0.237, 0.562)) + 24 * fade(t, 0.562, 0.638);
  const j = Math.min(scratch.length - 1, Math.floor(cursor));
  let [x, y] = lerp(scratch[j], scratch[Math.min(j + 1, scratch.length - 1)], cursor - j);
  const lift = fade(t, 0.61, 0.86),
    dip = wave(t, 0.61, 0.91);
  const rise = fade(t, 0.42, 0.68),
    hop = wave(t, 0.53, 0.83),
    bounce = wave(t, 0.83, 0.96);
  x += lift * 22 + dip * 3 - 26 * tuck + 17 * toss + 3 * wiggle - 5 * push;
  y -= 13 * lift + 14 * dip + 8 * (1 - fade(t, 0, 0.06)) - 19 * tuck + 24 * toss + 7 * startle + 2 * sway;
  const tilt =
    Math.max(
      Math.acos(cap((y + 88) / 154)),
      0.49 + 0.19 * sin(10 * t) * wave(t, 0.02, 0.63) + 0.003 * (56 - y) + 0.29 * wave(t, 0.25, 0.59) + 0.05 * dip - 0.25 * tuck,
    ) -
    0.35 * toss +
    0.027 * sway +
    0.13 * wiggle -
    0.31 * push;
  const bodyX = -31 + 45 * hide - 32 * peek - flinch * 3 - 6 * windup + 16 * bump - 8 * leap + 3.6 * sway + 4 * wiggle;
  const squash =
    1 -
    0.19 * wave(t, 0.41, 0.56) +
    0.083 * hop -
    0.13 * wave(t, 0.77, 0.88) +
    0.029 * breath -
    0.13 * flinch -
    0.12 * hide +
    0.05 * abs(peek) -
    0.11 * startle -
    0.048 * special -
    0.11 * windup -
    0.1 * bump +
    0.09 * leap -
    0.15 * wave(v, 0.56, 0.7);
  const radius = 48 * rise + 1.2 * bounce - 6 * hide;
  const bodyY = mix(44, 67 - radius * squash, rise) - hop * 11 - bounce * 3 - 18 * leap;
  shade(bodyX, 69, 56 - 10 * leap, 7, 0.28 * rise - 0.1 * leap);
  shade(x, 59, 28 - 10 * toss, 4, 0.26 - 0.13 * lift - 0.07 * toss);
  if (j > 0) {
    const tail = scratch
      .slice(0, Math.min(72, j) + 1)
      .map(([px, py], i) => [
        px + (bodyX + 31) * (i / 72) ** 2,
        py - 26 * leap * (i / 72) ** 2 + (idle + hide) * (1 - i / 72) * sin(time * 2.65 + i * 0.044) * (4 + 6 * special),
      ]);
    brush.gesture(ctx, tail, 2.55, pencilLine(dark), 83, 0.75);
    if (j > 72 && t < 0.73) brush.gesture(ctx, scratch.slice(71, j + 1), 3.65, pencilLine(dark), 78, 0.8, 1 - fade(t, 0.53, 0.73));
  }
  if (rise > 0) {
    drawKongi(bodyX, bodyY, radius, {
      look:
        mix(0.14 + 0.21 * fade(t, 0.69, 0.95), dx * 0.55, glance) -
        0.51 * hide +
        0.34 * scan +
        0.2 * habit -
        0.35 * special +
        0.16 * dx * abs(peek),
      nod:
        -0.19 * fade(t, 0.71, 0.93) +
        0.08 +
        dy * (glance + abs(peek)) * 0.34 -
        0.28 * toss -
        0.26 * habit +
        0.19 * special +
        0.04 * sway,
      lean:
        0.18 * (1 - lift) -
        0.11 * hop -
        0.08 * bounce -
        0.31 * peek +
        0.09 * hide +
        0.32 * bump -
        0.26 * leap +
        0.07 * sway +
        0.15 * habit -
        0.24 * special +
        0.13 * wiggle,
      blink: Math.max(
        blink,
        1 - fade(t, 0.58, 0.68),
        wave(t, 0.78, 0.86) ** 2,
        hide * (1 - fade(abs(peek), 0, 0.38)),
        wave(exit, 0.78, 0.94) ** 2,
        bump ** 4,
        wave(v, 0.64, 0.84),
      ),
      alarm,
      spin: (1 - rise) * 1.8,
      squish: squash,
      bend:
        -0.48 * hop +
        wave(t, 0.81, 0.94) * 0.2 +
        0.46 * flinch -
        0.4 * peek +
        0.12 * breath +
        0.7 * leap -
        0.5 * bump +
        0.36 * wiggle +
        0.19 * (idle + hide) * sin(2.4 * time - 0.6),
    });
  }
  const pop = (fade(t, 0.61, 0.75) + wave(t, 0.61, 0.8) * 0.32) * (1 - tuck) * (1 - alarm);
  bounceMarks(35, 47, wave(v, 0.225, 0.37), 1);
  spark(-64, -54 - 3 * pop, 9.8 * pop, -0.15);
  spark(-88, -34, 4.7 * fade(t, 0.72, 0.88) * (1 - tuck), 0.13, dark ? '#90abff' : '#829aff');
  if (pop > 0.01) {
    const col = dark ? '#a3c2ff' : cobalt;
    edge([-86, -4], [-86 - 9 * pop, -4 - 4 * pop], 2.1, col, 79);
    edge([-89, 8], [-89 - 9 * pop, 8 + pop], 2.1, col, 15);
  }
  if (t === 1 && v === 0 && energy === 0) {
    restingPencil(x, y, tilt);
    return;
  }
  pencil(
    x,
    y,
    tilt,
    0.22 + 0.14 * lift + 0.08 * sin(t * 32) * wave(t, 0.12, 0.55) + 0.36 * toss,
    -0.04 + 0.23 * sin(t * 33) * wave(t, 0.12, 0.62) - 0.18 * dip - 0.48 * toss,
    0.96,
  );
}
function zed(x, y, r, rot, alpha) {
  const ps = [
    [-0.52, -0.5],
    [0.48, -0.52],
    [-0.46, 0.5],
    [0.54, 0.48],
  ].map(([a, b]) => [r * a, r * b]);
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(rot);
  ctx.globalAlpha *= alpha;
  brush.gesture(ctx, ps, 0.195 * r, dark ? '#b9ceff' : '#354bb8', 102, 0.36);
  ctx.restore();
}
const looseEnd = series(
  [-107, 55],
  [-90, 64],
  [-78, 44],
  [-89, 43],
  [-105, 44],
  [-92, 71],
  [-68, 62],
  [-54, 57],
  [-60, 45],
  [-41, 43],
);
function snooze({ intro: t, reaction: u, hoverWeight: h, tap: v, dx, dy, breath: idleBreath, check, time, habit, special }) {
  // 잠결에 포인터 쪽 눈만 반쯤 뜬다. 머리카락이 먼저 움직이고 몸은 천천히 따라온다.
  const stir = h * (fade(u, 0.05, 0.2) - fade(u, 0.64, 0.97) + 0.3 * check);
  const open = h * (fade(u, 0.1, 0.2) - fade(u, 0.36, 0.58) + 0.55 * wave(u, 0.5, 0.76) ** 2 + 0.6 * check);
  const slump = h * wave(u, 0.76, 0.98) + 0.36 * wave(v, 0.69, 0.95) + 0.75 * special;
  // 바닥에 붙어 잠결에 살짝 움찔한다. 간지럼은 표정으로 보여 준다.
  const laugh = fade(v, 0.04, 0.16) - fade(v, 0.58, 0.81);
  const shake = laugh * sin(TAU * v * 4.2);
  const giggle = laugh * (0.5 - 0.5 * cos(TAU * (v - 0.02) * 6));
  const zzz = (1 - h * (fade(u, 0.02, 0.19) - fade(u, 0.8, 0.99) + 0.6 * check)) * (1 - fade(v, 0, 0.07) + fade(v, 0.8, 0.99));
  const drowse = 1 - fade(t, 0.11, 0.21) + fade(t, 0.5, 0.78);
  const snap = wave(t, 0.135, 0.39),
    drop = wave(t, 0.59, 0.87),
    rise = wave(t, 0.78, 1);
  const breath = sin(t * PI * 4) * drowse + idleBreath * 1.15;
  const awake = 1 - drowse,
    angle =
      0.17 * drowse +
      0.2 * drop -
      0.14 * snap -
      0.06 * rise +
      (dx * 0.19 - 0.16) * stir +
      0.07 * slump -
      0.07 * laugh +
      0.1 * shake +
      0.035 * habit;
  const sy =
    0.88 +
    0.12 * awake -
    0.1 * drop +
    0.042 * rise +
    0.022 * breath +
    0.08 * snap -
    0.13 * wave(t, 0.04, 0.15) -
    0.07 * wave(t, 0.34, 0.46) +
    0.1 * stir -
    0.058 * slump +
    0.033 * giggle -
    0.025 * wave(v, 0, 0.13);
  const air = pow(wave(t, 0.15, 0.4), 1.4) * 8;
  const y = 68 - 60 * sy - air;
  shade(-3, 70, 85 - air, 11, 0.32 - air * 0.007);
  brush.gesture(ctx,
    looseEnd.map(([x, y], i) => [
      x + sin(t * TAU + i * 0.08) * 2,
      y - air * (i / 72) ** 3 - 2.4 * laugh * sin(i * 0.08 + v * TAU * 4) + 2 * breath * cos(i * 0.055),
    ]),
    2.9,
    pencilLine(dark),
    852,
    0.85,
  );
  drawKongi(-6 - 1.8 * shake, y, 61, {
    lean: angle,
    nod: 0.32 * drowse - 0.15 * snap + 0.14 * drop + (dy * 0.28 - 0.31) * stir - 0.15 * laugh,
    look: mix(0.22 + 0.18 * awake, dx * 0.52, stir) - 0.09 * laugh + 0.07 * shake,
    laugh,
    peek: (dx < 0 ? -1 : 1) * 0.63 * open,
    blink: Math.max(fade(drowse, 0.38, 0.86), wave(t, 0.39, 0.48) ** 3),
    squish: sy,
    bend:
      0.2 * breath -
      0.44 * snap +
      0.75 * drop -
      0.18 * rise +
      h * (-0.63 * wave(u, 0, 0.19) + 0.26 * wave(u, 0.19, 0.33)) +
      0.45 * slump +
      0.28 * shake +
      0.17 * habit,
    spin: 0.2 * snap - 0.14 * drop,
    nap: drowse,
    smile: true,
  });
  bounceMarks(-84, -16, 0.45 * laugh * (0.6 + 0.4 * giggle), -1);
  bounceMarks(72, -20, 0.45 * laugh * (1 - 0.4 * giggle), 1);
  const drift = fade(t, 0.51, 0.99),
    dissolve = fade(t, 0.07, 0.21);
  // 입장 마지막의 두 Z가 호흡에 맞춰 번갈아 떠오른다.
  if (t === 1) {
    for (const offset of [0.25, 0.75]) {
      const phase = (time / 3.9 + offset) % 1;
      const alpha = fade(phase, 0, 0.2) - fade(phase, 0.78, 1);
      zed(60 + phase * 40, -7.5 - phase * 50 - 2 * breath, 9.5 + 10 * phase, -0.385 + 0.74 * phase, alpha * zzz);
    }
  } else {
    zed(70, -20 + 14 * (1 - drift) * (t > 0.5) - 17 * dissolve * (t < 0.5) - 3 * breath, 12, -0.2, drowse * zzz);
    zed(
      90,
      -45 + 29 * (1 - drift) * (t > 0.5) - 21 * dissolve * (t < 0.5) - 2 * breath,
      17,
      0.17,
      (t < 0.5 ? 1 - dissolve : fade(t, 0.71, 0.96)) * zzz,
    );
  }
  if (snap > 0.01) {
    const a = fade(t, 0.12, 0.19) * (1 - fade(t, 0.28, 0.39));
    spark(72, -38, 11 * a, 0.05);
    edge([-75, -12], [-75 - 12 * a, -12 - 8 * a], 2.6, accent, 61, a);
    edge([-80, 0], [-80 - 14 * a, 0 - a], 2.3, accent, 65, a);
  }
}
const trail = series([-128, 33], [-103, 64], [-65, 38], [-91, 26], [-113, 16], [-133, 62], [-84, 71], [-62, 75], [-40, 49], [-30, 31]);
function glide(motion) {
  const { intro: t, reaction: u, hoverWeight: h, tap: v, dx, time, idle, check, special } = motion;
  const watching = h * fade(u, 0, 0.6);
  const flying = cap(idle + watching);
  const bob = flying * sin((TAU * time) / 3.9);
  const pitch = flying * sin((TAU * time) / 4.7) * 0.045 - 0.04 * special;
  // 몸이 먼저 앞으로 쏠리고, 기수가 뒤늦게 숙여지며 두 번 작게 흔들린다.
  const forward = h * (fade(u, 0.1, 0.33) - fade(u, 0.39, 0.54) - 0.32 * wave(u, 0.54, 0.75) + 0.26 * check);
  const rock =
    h * (wave(u, 0.2, 0.56) - 0.48 * wave(u, 0.56, 0.73) + 0.21 * wave(u, 0.73, 0.86) - 0.08 * wave(u, 0.86, 1)) +
    watching * (0.18 * check + 0.12 * dx);
  // 클릭하면 기체가 크게 기울고, 콩이가 반대쪽으로 몸을 젖혀 중심을 잡는다.
  const panic = fade(v, 0.02, 0.13) - fade(v, 0.56, 0.8);
  const turbulence = sin(TAU * 3 * v) * (1 - v) ** 1.45;
  const swing = rock + 1.95 * turbulence;
  const arrive = 1 - (1 - step(t, 0.02, 0.72)) ** 3;
  const bank = 0.48 + 0.21 * sin(t * TAU * 1.6) * wave(t, 0.01, 0.81) + 0.09 * swing + 0.035 * bob;
  const lift = wave(t, 0.1, 0.65),
    settle = wave(t, 0.57, 0.88);
  const offset = -195 * (1 - arrive) + 7 * wave(t, 0.37, 0.76);
  const px = 8 + offset + 7 * turbulence,
    py = 8 - 14 * lift + 6 * settle + 4 * swing - 5 * wave(v, 0.2, 0.47) + 6 * bob;
  shade(offset, 83, 92 - 19 * lift + 3 * rock + 4 * bob, 8, 0.19 - 0.08 * lift + 0.025 * bob);
  ctx.save();
  ctx.setLineDash([5.3, 6.2]);
  ctx.lineDashOffset = 40 * (1 - arrive);
  brush.stroke(ctx, trail.slice(0, Math.max(1, Math.floor(trail.length * fade(t, 0.05, 0.76)))), dark ? '#94b2ff' : cobalt, 2.1, 0.93);
  ctx.restore();
  paperPlane(
    px,
    py,
    -0.27 - 0.32 * wave(t, 0, 0.44) + 0.16 * wave(t, 0.37, 0.73) - 0.045 * wave(t, 0.67, 0.91) + 0.37 * swing + pitch,
    bank,
    0.68 + 0.32 * arrive - 0.07 * panic,
    t,
    motion,
    forward - 0.52 * turbulence,
    swing,
    panic,
  );
  spark(67, -60, 10 * fade(t, 0.57, 0.77) * (1 - panic) + 3 * wave(t, 0.57, 0.83), 0.09);
  spark(90, -77, 4.8 * fade(t, 0.69, 0.88) * (1 - panic), -0.18, dark ? '#bcccff' : '#8ca7fd');
  const dash = fade(t, 0.46, 0.64);
  if (dash > 0) {
    edge([-85, -12], [-85 - 24 * dash, -12 + 5 * dash], 2.25, accent, 54, dash);
    edge([-85, -2], [-85 - 14 * dash, -2 + 4 * dash], 1.75, accent, 87, dash);
  }
}

// 거울은 오른쪽이 조금 가까운 전신 거울이다. u는 좌우 -1~1, y는 바닥 기준 좌표다.
const mirrorX = 64;
function mirrorArch(half, top, bottom, shift = 0) {
  const P = (x, y) => [mirrorX + shift + x, y * (1 + 0.0011 * x) - 0.055 * x];
  const spring = top + half * 0.98;
  return [
    ...points(12, t => P(-half, mix(bottom, spring, t))),
    ...points(26, t => P(-half * cos(PI * t), spring - half * 0.98 * sin(PI * t))).slice(1),
    ...points(12, t => P(half, mix(spring, bottom, t))).slice(1),
  ];
}
const mirrorBack = mirrorArch(43, -87, 67, 6),
  mirrorFrame = mirrorArch(43, -86, 68),
  mirrorGlass = mirrorArch(33.5, -76, 58);
function mirror(gleam, reflect) {
  shade(mirrorX + 4, 69, 58, 6, 0.3);
  edge([mirrorX + 34, -20], [mirrorX + 50, 66], 4.6, deep, 7);
  edge([mirrorX + 34, -20], [mirrorX + 50, 66], 2.4, '#e59b38', 7);
  brush.fill(ctx, mirrorBack, ramp([20, 0], [114, 0], ['#d98531', '#a9552c']));
  contour([...mirrorBack, mirrorBack[0]], 2, deep, 211, 0.3);
  brush.fill(ctx, mirrorFrame, ramp([24, -80], [108, 60], ['#ffe794', '#ffcf4b', '#f0a52f']));
  brush.tooth(ctx, mirrorFrame, [20, -90], [110, -90], [20, 72], 0.86);
  hatch(mirrorFrame, [16, -90], [118, -96], [16, 74], 34, 517, '#a34f23', 0.85, 0.36, 1.2);

  brush.fill(ctx, mirrorGlass, ramp([36, -72], [92, 58], ['#f4f8ff', '#d5e2fb', '#b3c6ef']));
  ctx.save();
  brush.path(ctx, mirrorGlass, true);
  ctx.clip();
  // 비친 바닥과 콩이. 그 위에 유리의 푸른 기와 빛줄기를 얹는다.
  brush.fill(ctx, [[20, 45], [110, 39], [110, 72], [20, 72]], '#8fa5d8', 0.42);
  reflect();
  brush.fill(ctx, mirrorGlass, '#a9c1f5', 0.13);
  const streak = (x, w, alpha) => brush.fill(ctx, [[x + 34, -90], [x + 34 + w, -90], [x + w - 34, 70], [x - 34, 70]], '#ffffff', alpha);
  streak(39, 9, 0.3);
  streak(53, 3.5, 0.26);
  if (gleam > 0 && gleam < 1) {
    streak(mix(-26, 134, gleam), 17, 0.6);
    streak(mix(-26, 134, gleam) + 23, 5, 0.48);
  }
  ctx.restore();
  brush.tooth(ctx, mirrorGlass, [24, -80], [106, -80], [24, 62], 0.2);
  contour([...mirrorGlass, mirrorGlass[0]], 1.7, '#7b3c22', 233, 0.25, 0.92);
  contour([...mirrorFrame, mirrorFrame[0]], 2.3, deep, 219, 0.4);
  brush.gesture(ctx, mirrorArch(38.5, -81, 60).slice(3, 24), 2.1, '#fffbe2', 88, 0.42, 0.9);
}
const wrap = a => Math.atan2(sin(a), cos(a));
const curl = series([-112, 60], [-100, 70], [-86, 58], [-93, 50], [-101, 43], [-107, 59], [-88, 62], [-76, 64], [-66, 58], [-58, 50]);
function preen({ intro: t, reaction: u, hoverWeight: h, tap: v, dx, dy, breath, blink, idle, habit, special, check, time }) {
  // 거울 뒤에서 두 번 폴짝여 나오고, 달라진 제 모습에 놀란 뒤 한 바퀴 돌아 윙크한다.
  const out = 0.46 * fade(t, 0.05, 0.19) + 0.54 * fade(t, 0.21, 0.35);
  const seen = fade(t, 0.31, 0.43);
  const lookIn = fade(t, 0.36, 0.44) - fade(t, 0.52, 0.58);
  const wow = fade(t, 0.4, 0.45) - fade(t, 0.52, 0.58);
  const squat = wave(t, 0.52, 0.61) + wave(v, 0.02, 0.17);
  const turn = fade(t, 0.575, 0.76) + fade(v, 0.13, 0.52);
  const jump = wave(t, 0.58, 0.75) + wave(v, 0.14, 0.5);
  const land = wave(t, 0.74, 0.84) + wave(v, 0.49, 0.63);
  // 들킨 순간 흠칫 돌아보고, 그대로 보고 있으면 가끔 거울을 곁눈질한다.
  const flinch = h * wave(u, 0.02, 0.3);
  const facing = h * fade(u, 0.05, 0.3) * (1 - fade(check, 0.05, 0.8));
  const charm = fade(special, 0.25, 0.75);
  const wink = Math.max(charm, fade(t, 0.8, 0.85) - fade(t, 0.95, 1), fade(v, 0.62, 0.69) - fade(v, 0.88, 0.98));
  const shine = Math.max(charm, wave(t, 0.76, 1), wave(v, 0.55, 0.98));
  const sway = idle * sin(time * 1.7);
  const closer = Math.max(lookIn, 0.7 * special);

  const bodyX = mix(66, -44, out) + 10 * closer - 5 * flinch + 1.6 * sway + 3 * habit;
  const hops = wave(t, 0.05, 0.19) + wave(t, 0.21, 0.35);
  const squash =
    1 + 0.022 * breath + 0.07 * hops - 0.12 * wave(t, 0.17, 0.24) - 0.12 * wave(t, 0.33, 0.41) - 0.15 * squat + 0.08 * jump - 0.13 * land - 0.06 * flinch;
  const r = mix(39, 47, out);
  const lift = 13 * hops + 22 * jump + 5 * flinch;
  const base = 0.56 + 0.05 * sway - 0.3 * habit + 0.06 * special;
  const look = mix(base, dx * 0.5 - 0.06, facing);
  const pose = {
    nod: mix(0.02 + 0.09 * closer - 0.13 * habit - 0.1 * charm, dy * 0.32, facing) - 0.1 * jump,
    lean: 0.03 + 0.15 * closer + 0.09 * hops - 0.1 * flinch + 0.12 * habit + 0.025 * sway - 0.11 * wink - 0.05 * facing,
    bend: 0.1 * breath - 0.4 * hops + 0.5 * land - 0.55 * jump + 0.4 * flinch + 0.3 * habit + 0.16 * (idle + h) * sin(2.4 * time - 0.6),
    squish: squash,
    blink: Math.max(blink, wink, wave(t, 0.455, 0.5) ** 2, h * wave(u, 0.62, 0.86) ** 0.6, jump ** 3),
    peek: wink,
    alarm: Math.max(wow, 0.8 * flinch),
  };
  const body = () => {
    shade(bodyX, 69, 54 - 0.7 * lift, 7, (0.29 - 0.006 * lift) * fade(out, 0.1, 0.8));
    const grow = fade(t, 0.24, 0.4);
    if (grow > 0) {
      const tail = curl.map(([x, y], i) => {
        const k = i / (curl.length - 1);
        return [mix(-58, x, grow) + (bodyX + 44) * k, y - lift * k ** 2 + (idle + h) * (1 - k) * 3 * sin(time * 2.4 + i * 0.05)];
      });
      brush.gesture(ctx, tail, 2.55, pencilLine(dark), 83, 0.75);
    }
    drawKongi(bodyX, 67 - 5 * (1 - out) - r * squash - lift, r, { ...pose, look: wrap(look - TAU * turn) });
  };

  const behind = t < 0.3;
  if (behind) body();
  // 유리에 스치는 빛은 평소 5초에 한 번, 반짝이는 순간에는 바로 지나간다.
  const passing = t < 1 ? step(t, 0.76, 0.97) : v > 0 ? step(v, 0.56, 0.9) : idle * step((time / 5.2) % 1, 0.62, 0.86);
  mirror(passing, () => {
    if (seen <= 0) return;
    const size = 32;
    ctx.save();
    ctx.translate(mirrorX + 1 - 74 * (1 - seen) - 0.75 * (bodyX + 44), 0);
    ctx.scale(-1, 1);
    shade(0, 54, 34, 5, 0.32);
    // 콩이가 이쪽을 보면 거울 속 콩이는 고개를 돌린 것처럼 보인다.
    brush.drawKongi(ctx, 0, 53 - size * squash - lift * 0.66, size, { ...pose, look: wrap(0.88 - 0.9 * look + TAU * turn) }, false);
    ctx.restore();
  });
  if (!behind) body();

  // 큰 별은 숨 쉬듯, 작은 별은 엇갈려 켜졌다 꺼진다.
  const on = fade(t, 0.76, 0.9) * (1 - 0.75 * facing);
  const twinkle = (period, offset) => cap(0.44 + 0.56 * cos(TAU * (time / period + offset)));
  const blue = dark ? '#a9c0ff' : '#829aff';
  const pop = 1 + 0.55 * shine;
  const star = (x, y, size, a, col) => size > 1.2 && spark(x, y, size, a, col); // 점처럼 보일 만큼 작으면 그리지 않는다.
  star(-83, -48 - 2 * shine, on * pop * (5 + 5 * twinkle(2.6, 0)), 0.12 * sin(time * 1.3) - 0.1);
  star(-105, 0, on * pop * 5.4 * twinkle(2.1, 0.42), 0.14, blue);
  star(-6, -72, on * pop * 6.4 * twinkle(3.1, 0.62), 0.1, blue);
  star(10, -47, on * pop * 4.6 * twinkle(2.3, 0.15), -0.12);
  star(111, -79, on * pop * (3 + 5 * twinkle(2.9, 0.3)), 0.08);
  star(87, -45, on * pop * 5.2 * twinkle(2.7, 0.8), -0.08, '#fff7cf');
  if (shine > 0.05) {
    for (const [a, l] of [[-2.5, 11], [-1.72, 12], [-1.36, 9]]) {
      const near = 63 + 5 * shine;
      const at = d => [bodyX + d * cos(a), 20 + d * sin(a)];
      edge(at(near), at(near + l * shine), 2.5, dark ? '#ffda7c' : '#e59a22', 61, shine);
    }
  }
}

// 프레임마다 같은 크기의 캔버스 안에서 장면별 여백을 맞춘다.
export const scenes = {
  pencil: {
    name: 'pencil',
    draw: birth,
    x: 5,
    y: -2,
    width: 237,
  },
  sleep: {
    name: 'sleep',
    draw: snooze,
    x: -2,
    y: -8,
    width: 226,
  },
  plane: {
    name: 'plane',
    draw: glide,
    x: 0,
    y: -8,
    width: 266,
  },
  mirror: {
    name: 'mirror',
    draw: preen,
    x: 4,
    y: -10,
    width: 238,
  },
};

// 얇은 낙서 선이 작은 화면에서 깜빡이지 않도록 크게 그린 뒤 축소한다.
const buffer = document.createElement('canvas');
buffer.width = 432;
buffer.height = 360;
let ctx = buffer.getContext('2d');
export function paintKongi(canvas, scene, motion, darkTheme) {
  const output = canvas.getContext('2d');
  if (!ctx || !output) return;
  bodyTransform = null;
  dark = darkTheme;
  accent = dark ? '#d8dff9' : ink;
  cel = motion.inkFrame % 9;
  wobble = mix(0.23, scene.name === 'sleep' && motion.intro === 1 ? 0.62 : 1.1, motion.energy);
  const scale = buffer.width / scene.width;
  ctx.resetTransform();
  ctx.clearRect(0, 0, buffer.width, buffer.height);
  ctx.setTransform(scale, 0, 0, scale, buffer.width / 2 - scene.x * scale, buffer.height / 2 - scene.y * scale);
  ctx.lineCap = ctx.lineJoin = 'round';
  scene.draw(motion);
  output.clearRect(0, 0, canvas.width, canvas.height);
  output.imageSmoothingQuality = 'high';
  output.drawImage(buffer, 0, 0, canvas.width, canvas.height);
  // 렌더링할 때의 역행렬로 비행기의 회전과 호흡에 따른 몸체 변형까지 반영한다.
  const inverse = bodyTransform;
  if (!inverse) return null;
  return (x, y) => {
    const local = inverse.transformPoint({ x: x * buffer.width, y: y * buffer.height });
    return { x: local.x / 60, y: local.y / 60 };
  };
}
