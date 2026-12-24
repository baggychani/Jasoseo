'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createWindowIcon } = require('../window-icon');

const ROOT = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(ROOT, file));

test('처음 보는 창마다 한 번만 아이콘을 지정하고, 실패해도 다음 창은 계속한다', async () => {
  const logs = [];
  let runs = 0;
  const icon = createWindowIcon({ log: (...text) => logs.push(text.join(' ')), apply: async () => { if (++runs === 1) throw new Error('시험'); } });
  await icon('a');
  assert.match(logs[0], /지정 실패 시험/);
  await icon('a');
  assert.equal(runs, 1);
  await icon('b');
  assert.equal(runs, 2);
  await icon('b', true);
  assert.equal(runs, 2);
  await icon('b');
  assert.equal(runs, 3);
});

test('바로가기, 설치 파일, 창이 같은 아이콘 파일을 쓴다', () => {
  const names = ['window-icon.ps1', 'install.ps1', 'packaging/jasoseorap.iss']
    .flatMap(file => String(read(file)).match(/public\\app[\w-]*\.ico/g));
  assert.equal(new Set(names).size, 1);
  // app.ico와 app-2.ico는 옛 바로가기가 가리키므로 지우지 않는다. 그림은 같아야 한다.
  for (const old of ['public/app.ico', 'public/app-2.ico']) assert.deepEqual(read(names[0].replace('\\', '/')), read(old));
});
