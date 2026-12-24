// 홈 애니메이션과 정지 그림의 공통 작화. 종이 질감과 직전 자세의 경로를 재사용한다.
// 개발 도구가 이 함수를 그대로 내보내므로 외부 모듈이나 앱의 상태에 의존하지 않는다.
export function createKongiArt() {
  const { sin, cos, sqrt } = Math, TAU = 2 * Math.PI;
  const norm = a => {
    let l = Math.hypot(...a) || 1;
    return a.map(k => k / l);
  };
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const seq = (n, fn) => Array.from({ length: n }, (_, i) => fn(i));
  const points = (n, fn) => seq(n + 1, i => fn(i / n, i));
  function rng(s) {
    return () => {
      s = (Math.imul(1664525, s) + 1013904223) >>> 0;
      return s / 4294967296;
    };
  }
  const KONGI_EYE = '#FFFDEA';
  const deep = '#151925',
    cream = '#fff8de',
    gold = '#ffbc39';
  const grain = 0.9;
  function path(ctx, ps, close = false) {
    ctx.beginPath();
    ctx.moveTo(ps[0][0], ps[0][1]);
    for (let i = 1; i < ps.length; i++) ctx.lineTo(ps[i][0], ps[i][1]);
    if (close) ctx.closePath();
  }
  function stroke(ctx, ps, col, w = 1, alpha = 1, close = false) {
    if (ps.length < 2 || alpha <= 0) return;
    ctx.save();
    ctx.globalAlpha *= alpha;
    path(ctx, ps, close);
    ctx.strokeStyle = col;
    ctx.lineWidth = w;
    ctx.stroke();
    ctx.restore();
  }
  function fill(ctx, ps, col, alpha = 1) {
    ctx.save();
    ctx.globalAlpha *= alpha;
    path(ctx, ps, true);
    ctx.fillStyle = col;
    ctx.fill();
    ctx.restore();
  }
  function oval(ctx, x, y, rx, ry, rot, col, alpha = 1) {
    if (rx <= 0 || ry <= 0) return;
    ctx.save();
    ctx.globalAlpha *= alpha;
    ctx.beginPath();
    ctx.ellipse(x, y, rx, ry, rot, 0, TAU);
    ctx.fillStyle = col;
    ctx.fill();
    ctx.restore();
  }
  function gesture(ctx, ps, w, col, seed = 72, rough = 0.65, alpha = 1) {
    if (ps.length < 2) return;
    let r = rng(seed),
      k = grain * rough;
    const jitter = f =>
      ps.map(([x, y], i) => [x + k * f * ((r() - 0.5) * 1.1 + sin(i * 0.74 + f)), y + k * f * ((r() - 0.5) * 1.1 + cos(i * 0.46 - f))]);
    stroke(ctx, jitter(0.62), col, w, alpha);
    stroke(ctx, jitter(1.75), col, Math.max(0.46, w * 0.38), alpha * grain * 0.57);
  }
  function cubic(a, b, c, d, n = 22) {
    return points(n, t => a.map((v, i) => v * (1 - t) ** 3 + 3 * b[i] * t * (1 - t) ** 2 + 3 * c[i] * t * t * (1 - t) + d[i] * t ** 3));
  }
  function series(...ps) {
    let all = [];
    for (let i = 0; i < ps.length - 1; i += 3) all.push(...cubic(...ps.slice(i, i + 4), 24).slice(i ? 1 : 0));
    return all;
  }
  // 표면의 색연필 결은 한 번만 만들고, 각 면의 기울기에 맞춰 입힌다.
  function makeGrain() {
    const tex = document.createElement('canvas');
    tex.width = tex.height = 256;
    const g = tex.getContext('2d'),
      r = rng(556);
    g.lineCap = 'round';
    g.scale(0.5, 0.5);
    for (let i = 0; i < 7100; i++) {
      let x = r() * 532 - 10,
        y = r() * 532 - 10,
        k = r(),
        d = 1 + r() ** 3 * 28;
      g.beginPath();
      g.moveTo(x, y);
      g.lineTo(x + d * 0.67, y - d * (0.7 + r() * 0.4));
      g.lineWidth = 0.28 + r() ** 3 * 2.55;
      g.strokeStyle = k < 0.61 ? '#fff9e6' : '#16204a';
      g.globalAlpha = 0.09 + r() ** 2 * 0.38;
      g.stroke();
    }
    for (let i = 0; i < 13500; i++) {
      g.fillStyle = i % 3 ? '#fffbed' : '#111637';
      g.globalAlpha = r() ** 3 * 0.82;
      g.fillRect(r() * 512, r() * 512, 0.5 + r() * 2.35, 0.5 + r() * 2.4);
    }
    return tex;
  }
  let paper;
  function tooth(ctx, ps, origin, u, v, alpha = 0.8) {
    if (!grain) return;
    ctx.save();
    path(ctx, ps, true);
    ctx.clip();
    ctx.transform(u[0] - origin[0], u[1] - origin[1], v[0] - origin[0], v[1] - origin[1], origin[0], origin[1]);
    ctx.globalAlpha *= alpha * grain;
    ctx.drawImage((paper ??= makeGrain()), -0.28, -0.28, 1.56, 1.56);
    ctx.restore();
  }

  // 구의 표면을 감싸는 낙서 선. 고개를 돌리면 뒷면의 선은 가려진다.
  const threads = (() => {
    const r = rng(2187);
    return seq(54, i => {
      const normal = norm([r() - 0.5, r() - 0.5, r() - 0.5]);
      const u = norm(cross(normal, [1, 0, 0])),
        v = cross(normal, u);
      const h = i < 12 ? 0 : r() * 1.76 - 0.88;
      const radius = (i < 10 ? 1.035 + r() * 0.078 : 1.006 + r() * 0.026) * sqrt(1 - h * h);
      const off = r() * TAU;
      const ps = points(82, t => {
        const theta = TAU * t + off,
          a = cos(theta),
          b = sin(theta);
        const size = radius * (1 + 0.022 * cos(theta * 4 + off) + 0.014 * sin(theta * 7 - off) + r() * 0.015);
        return normal.map((n, j) => n * h + size * (u[j] * a + v[j] * b));
      });
      return { ps, w: i < 10 ? 0.94 + r() * 1.12 : 1 + r() * 2.5, tone: i % 6 };
    });
  })();
  const tuft = series([-2, 3], [-3, -21], [17, -36], [21, -24], [24, -12], [1, -18], [-6, -27], [-13, -35], [-19, -34], [-23, -31]);
  const bodyShape = spin =>
    points(94, t => {
      let a = t * TAU,
        f = 58.85 + 0.7 * sin(a * 8 + spin) + 1.4 * cos(a * 5 + spin) + 0.5 * sin(a * 13);
      return [f * cos(a), f * sin(a)];
    });
  const restingShape = bodyShape(0);

  // 눈을 깜빡이거나 숨만 쉴 때는 고개 방향이 같으므로 직전의 낙서 경로를 다시 쓴다.
  let lastYaw, lastPitch;
  function projectThreads(yaw, pitch) {
    if (yaw === lastYaw && pitch === lastPitch) return;
    const cy = cos(yaw),
      sy = sin(yaw),
      cx = cos(pitch),
      sx = sin(pitch);
    for (const thread of threads) {
      const line = new Path2D();
      let visible = false;
      for (const [a, b, c] of thread.ps) {
        const d = c * cy - a * sy;
        const z = d * cx - b * sx;
        if (z < -0.04) {
          visible = false;
          continue;
        }
        const k = 60 * (1 + 0.023 * z);
        const x = (a * cy + c * sy) * k,
          y = (b * cx + d * sx) * k;
        if (visible) line.lineTo(x, y);
        else line.moveTo(x, y);
        visible = true;
      }
      thread.line = line;
    }
    lastYaw = yaw;
    lastPitch = pitch;
  }

  // 콩이의 기본 형태는 반지름 60인 구다. 소품을 그리는 장면과 표정을 분리한다.
  function drawKongi(ctx, x, y, r, pose = {}, dark = false) {
    const { look = 0.24, nod = 0.03, lean = 0, squish = 1, spin = 0, feet = true, bend = 0 } = pose;
    if (r < 0.1) return null;
    ctx.save();
    ctx.lineCap = ctx.lineJoin = 'round';
    ctx.translate(x, y);
    ctx.rotate(lean);
    ctx.scale(r / 60 / sqrt(squish), (r / 60) * squish);
    const hitTransform = ctx.getTransform().inverse();
    if (feet) {
      oval(ctx, -24, 54, 15, 7, -0.16, deep);
      oval(ctx, 25, 54, 14, 7, 0.14, deep);
      gesture(ctx,
        [
          [-34, 53],
          [-28, 51],
          [-24, 51],
        ],
        1.45,
        '#9fa8be',
      );
      gesture(ctx,
        [
          [19, 52],
          [23, 51],
          [27, 52],
        ],
        1.22,
        '#9fa8be',
      );
    }
    ctx.save();
    ctx.translate(-6, -48);
    ctx.rotate(bend + lean * 0.12);
    gesture(ctx, tuft, 3.1, dark ? '#c2cadc' : '#292c38', 33, 0.83);
    gesture(ctx,
      tuft.slice(13, 54).map(([a, b]) => [a + 1, b + 0.78]),
      1.08,
      '#67728a',
      34,
      0.9,
    );
    ctx.restore();
    // 흑연색을 바탕으로 빛이 닿는 부분에만 푸른 기를 남긴다.
    const material = ctx.createRadialGradient(-24, -34, 1, -12, -18, 82);
    ['#707b96', '#444e67', '#303646', '#232736', '#181b24'].forEach((col, i) => material.addColorStop(i / 4, col));
    const shape = spin ? bodyShape(spin) : restingShape;
    fill(ctx, shape, material);
    const ay = look + spin,
      ax = nod + spin * 0.24;
    projectThreads(ay, ax);
    const tones = ['#151823', '#22242e', '#6d7791', '#353b4b', '#121620', '#939bb2'];
    const back = dark ? '#a3adc1' : '#242736';
    ctx.save();
    threads.forEach(({ line, w, tone }, i) => {
      ctx.strokeStyle = i < 10 ? back : tones[tone];
      ctx.lineWidth = w;
      ctx.globalAlpha = i < 10 ? 0.96 : 0.2 + 0.59 * grain;
      ctx.stroke(line);
    });
    ctx.restore();
    ctx.save();
    path(ctx, shape, true);
    ctx.clip();
    const sh = ctx.createLinearGradient(-32, -58, 25, 52);
    sh.addColorStop(0, '#cfddff68');
    sh.addColorStop(0.27, '#8497c326');
    sh.addColorStop(0.58, '#141a2716');
    sh.addColorStop(1, '#0d10189e');
    ctx.fillStyle = sh;
    ctx.fillRect(-65, -65, 130, 130);
    const center = ctx.createRadialGradient(36 * look, 6 + 30 * nod, 4, 36 * look, 6 + 30 * nod, 48);
    center.addColorStop(0, '#252933de');
    center.addColorStop(0.55, '#23263173');
    center.addColorStop(1, '#26293500');
    ctx.fillStyle = center;
    ctx.fillRect(-66, -66, 132, 132);
    ctx.restore();
    tooth(ctx, shape, [-63 + 8 * sin(ay), -61], [64, -64 + 9 * sin(ax)], [-63, 65], 0.88);
    gesture(ctx, series([-48, -32], [-42, -43], [-30, -52], [-15, -53]), 1.85, '#d5dcef', 77, 0.83, 0.8);
    gesture(ctx, series([-50, -26], [-48, -33], [-34, -42], [-29, -43]), 1.23, '#d8e2ff', 721, 0.57, 0.76);
    // 한 바퀴 돌 때 뒤통수에는 얼굴이 보이지 않는다.
    if (cos(look) > 0) drawFace(ctx, look, nod, pose);
    ctx.restore();
    return hitTransform;
  }

  function drawFace(ctx, look, nod, { blink = 0, nap = 0, peek = 0, smile = true, laugh = 0, alarm = 0, compact = false }) {
    const faceX = 48 * sin(look) * cos(nod),
      faceY = 50 * sin(nod) + 3;
    ctx.save();
    ctx.translate(faceX, faceY);
    ctx.rotate(-look * nod * 0.68);
    ctx.scale(cos(look * 0.85), cos(nod * 0.85));
    for (const sign of [-1, 1]) {
      const open = Math.max(1 - blink, sign * peek);
      const dx = sign * 19.6,
        dy = sign * 1.1;
      if (laugh > 0.18) {
        // 웃느라 두 눈을 꼭 감는다.
        gesture(ctx,
          [
            [dx + sign * 7, dy - 7 * laugh],
            [dx - sign * 6, dy],
            [dx + sign * 7, dy + 5 * laugh],
          ],
          4,
          KONGI_EYE,
          21,
          0.3,
        );
      } else if (open > 0.15) {
        oval(ctx, dx, dy, 5.55 + 2.6 * alarm, (11.45 + 2 * alarm) * open, sign * 0.035, KONGI_EYE);
        oval(ctx, dx - 0.36, dy - 0.6, 4.9, 11.1 * open, -sign * 0.06, KONGI_EYE, 0.91);
      } else {
        const h = nap ? 6 : -5.7;
        gesture(ctx, cubic([dx - 7.6, dy], [dx - 3.4, dy + h], [dx + 4, dy + h], [dx + 8.2, dy - 0.5], 11), 3.8, KONGI_EYE, 77, 0.3);
      }
      for (let j = 0; j < 3; j++) {
        const px = sign * 32 + (j - 1) * 4.5;
        stroke(ctx,
          [
            [px + 1.5, 10],
            [px - 1.5, 14],
          ],
          '#ffc460',
          compact ? 4.2 : 2.4,
          0.9,
        );
      }
    }
    if (laugh > 0.18) {
      const r = 6 + 5 * laugh;
      fill(ctx, cubic([-r, 10], [-r, 11 + 17 * laugh], [r, 11 + 17 * laugh], [r, 10]), cream);
      oval(ctx, 0, 11 + 10 * laugh, 4 * laugh, 2.7 * laugh, 0, gold);
    } else if (alarm > 0.1) oval(ctx, 0, 16, 3.4 + 2.1 * alarm, 3 + 3.8 * alarm, 0, cream);
    else if (nap > 0.4) oval(ctx, 0, 15, 2.7, 3.8, 0, cream);
    else if (smile) {
      // 24px 메뉴에서는 미소와 볼이 축소할 때 사라지지 않도록 선을 굵게 그린다.
      if (compact) ctx.scale(1.4, 1.25);
      gesture(ctx, cubic([-5.3, 10], [-3.5, 16.2], [3.4, 16.8], [5.7, 9.4], 12), compact ? 4.6 : 2.7, cream, 29, 0.22);
    }
    ctx.restore();
  }

  return { rng, seq, points, cross, cubic, series, grain, deep, gold, path, stroke, fill, oval, gesture, tooth, drawKongi };
}
