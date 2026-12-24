'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const motion = import('../public/kongi-motion.js');

// 실제 타이머를 기다리지 않고 화면을 그리는 순서대로 진행한다.
async function setup(name, intro = false) {
  const { KongiMotion, timings } = await motion;
  const m = new KongiMotion(name, 0, intro);
  let now = 0;
  return {
    m, times: timings[name],
    point: (inside, x = 0, y = 0) => m.point(inside, x, y, now),
    click: () => m.click(now),
    play(ms) {
      const end = now + ms;
      const poses = [];
      while (now < end) {
        now = Math.min(end, now + 25);
        poses.push(m.frame(now));
      }
      return poses;
    },
  };
}

test('입장을 중단하지 않고 클릭 하나만 기억한다', async () => {
  const { m, times, play, click } = await setup('pencil', true);
  click();
  click();
  play(times.duration - 25);
  assert.equal(m.phase, 'intro');
  play(25);
  assert.equal(m.phase, 'click');
  play(200);
  click();
  play(times.clickDuration - 200);
  assert.equal(m.phase, 'idle');
  assert.equal(m.pose.tap, 0);
});

test('깨어 있을 때 4초 안에 눈을 깜빡이고 시선과 자세도 바뀐다', async () => {
  for (const scene of ['pencil', 'plane']) {
    const { m, play } = await setup(scene);
    const poses = play(4000);
    assert.ok(poses.some(p => p.blink === 1));
    assert.ok(poses.some(p => Math.abs(p.habit) > 0.8));
    // 먼저 시작한 시선 이동이 끝난 뒤에 큰 동작이 나올 수 있다.
    assert.ok(play(24000).some(p => p.special > 0.8));
    assert.equal(m.phase, 'idle');
  }
});

test('거울 앞에서는 8초 안에 윙크하고, 들키면 이쪽을 보다가 거울을 다시 훔쳐본다', async () => {
  const { m, times, play, point } = await setup('mirror');
  assert.ok(play(10000).some(p => p.special > 0.95));
  point(true, 0.5);
  play(times.reactionDuration);
  assert.equal(m.phase, 'hold');
  assert.ok(play(4000).some(p => p.check > 0.95));
  point(false);
  play(times.exitDuration);
  assert.equal(m.phase, 'idle');
});

test('모든 장면에서 포인터가 남으면 클릭 후 호버를 유지하고 나가면 해제한다', async () => {
  for (const scene of ['sleep', 'pencil', 'plane', 'mirror']) {
    const { m, times, play, point, click } = await setup(scene);
    point(true);
    assert.equal(m.phase, 'hover');
    play(times.reactionDuration);
    assert.equal(m.phase, 'hold');
    point(true, -1, 1);
    play(700);
    assert.ok(m.pose.dx < -0.9 && m.pose.dy > 0.9);
    click();
    play(400);
    assert.ok(scene === 'pencil' ? m.pose.hiddenTap > 0 && m.pose.tap === 0 : m.pose.tap > 0);
    play(times.clickDuration - 400);
    assert.equal(m.phase, 'hold');
    play(500);
    point(false);
    assert.equal(m.phase, 'exit');
    play(150);
    point(true);
    assert.equal(m.phase, 'hold');
    play(550);
    assert.equal(m.pose.hoverWeight, 1);
    point(false);
    play(times.exitDuration);
    assert.equal(m.phase, 'idle');
    assert.equal(m.pose.hoverWeight, 0);
  }
});

test('몽당연필 뒤에서 한 번씩 더 크게 내다보고 마우스가 떠나면 살피고 나온다', async () => {
  const { m, times, play, point, click } = await setup('pencil');
  point(true);
  play(times.reactionDuration);
  const first = play(3500);
  assert.equal(Math.max(...first.map(p => p.check)), 0.68);
  assert.equal(m.pose.check, 0);
  const second = play(7500);
  assert.ok(second.some(p => p.check === 1 && p.blink === 1));
  assert.equal(m.phase, 'hold');
  click();
  play(400);
  point(false);
  play(times.clickDuration - 400);
  assert.equal(m.phase, 'exit');
  assert.ok(play(times.exitDuration - 25).some(p => p.check > 0.8));
  play(25);
  assert.equal(m.phase, 'idle');
});

test('연필 옆으로 이미 내다보고 있으면 숨는 동작을 되풀이하지 않는다', async () => {
  const { m, times, play, point } = await setup('pencil');
  point(true);
  play(times.reactionDuration);
  for (let i = 0; i < 120 && m.pose.check < 0.65; i++) play(25);
  assert.ok(m.pose.check >= 0.65);
  point(false);
  assert.ok(play(times.exitDuration / 2).every(p => p.check >= 0.65));
  play(times.exitDuration / 2);
  assert.equal(m.phase, 'idle');
});

test('장시간 호버하면 세 번째에 오른쪽으로 나오고 이후에는 좌우를 번갈아 살핀다', async () => {
  const { m, play, point } = await setup('pencil');
  point(true);
  const directions = [];
  let last = 0;
  for (const { check } of play(120000)) {
    if (last === 0 && check !== 0) directions.push(Math.sign(check));
    last = check;
  }
  assert.deepEqual(directions.slice(0, 3), [1, 1, -1]);
  assert.ok(directions.length > 12);
  assert.ok(!directions.join(',').includes('-1,-1'));
  for (let i = 0; i <= directions.length - 4; i++) {
    assert.ok(directions.slice(i, i + 4).includes(-1));
  }
  assert.equal(m.phase, 'hold');
});

test('오른쪽으로 내다보다가 마우스가 떠나면 왼쪽을 다시 확인하지 않는다', async () => {
  const { m, times, play, point } = await setup('pencil');
  point(true);
  for (let i = 0; i < 800 && m.pose.check !== -1; i++) play(25);
  assert.equal(m.pose.check, -1);
  point(false);
  const leaving = play(times.exitDuration);
  assert.equal(leaving[0].check, -1);
  assert.ok(leaving.every(p => p.check <= 0));
  assert.equal(m.phase, 'idle');
  assert.equal(m.pose.check, 0);
});

test('잠든 채 머무르면 한참 뒤에 살짝 다시 확인하고 일찍 떠나면 눈을 감는다', async () => {
  const { m, times, play, point } = await setup('sleep');
  point(true);
  play(640);
  const reaction = m.pose.reaction;
  point(false);
  play(200);
  assert.equal(m.pose.reaction, reaction);
  assert.ok(m.pose.hoverWeight > 0 && m.pose.hoverWeight < 1);
  play(times.exitDuration - 200);
  assert.equal(m.phase, 'idle');
  point(true);
  play(times.reactionDuration);
  assert.ok(play(7200).every(p => p.check === 0));
  assert.ok(play(7800).some(p => p.check > 0.9));
  assert.equal(m.phase, 'hold');
});

test('비행 중 클릭하고 바로 떠나면 다시 마우스를 따라가지 않는다', async () => {
  const { m, times, play, point, click } = await setup('plane');
  point(true);
  play(times.reactionDuration);
  click();
  play(400);
  point(false);
  assert.equal(m.phase, 'click');
  play(times.clickDuration - 400);
  assert.equal(m.phase, 'idle');
  assert.equal(m.pose.hoverWeight, 0);
});
