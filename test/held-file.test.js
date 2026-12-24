'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createDeviceLock } = require('../sync-lock');
const { createListStore } = require('../list-store');

const held = () => Object.assign(new Error('잡고 있음'), { code: 'EPERM' });

test('드라이브나 백신이 파일을 잠깐 잡고 있어도 사용 표시와 휴지통 목록을 바꾼다', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'jasoseorab-held-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const lock = createDeviceLock({ id: 'me', name: '이 기기' });
  lock.writeLock({ held: true }, root, true);

  const { renameSync } = fs;
  let left = 2;
  t.mock.method(fs, 'renameSync', (...args) => { if (left-- > 0) throw held(); return renameSync(...args); });
  lock.writeLock({ held: false }, root);
  assert.equal(lock.readLock(root).held, false);

  // 계속 잡혀 있으면 원래 표시를 남기고 알린다.
  left = Infinity;
  assert.throws(() => lock.writeLock({ held: true }, root), { code: 'EPERM' });
  assert.equal(lock.readLock(root).held, false);

  const trash = path.join(root, 'trash');
  fs.mkdirSync(trash);
  const lists = createListStore({ root, dirs: { trash, backups: path.join(root, 'backups') } });
  const { rename } = fs.promises;
  let once = 1;
  t.mock.method(fs.promises, 'rename', async (...args) => { if (once-- > 0) throw held(); return rename(...args); });
  const item = { t: 1, material: { id: 'a' } };
  await lists.writeTrashList('materials', [item]);
  assert.deepEqual(await lists.readTrashList('materials'), [item]);
  assert.deepEqual(fs.readdirSync(trash), ['materials-deleted.jsonl']);
});
