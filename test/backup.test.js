'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { Writable } = require('node:stream');
const { crc32 } = require('node:zlib');
const { createBackup } = require('../backup');

async function fixture(t) {
  const prefix = path.join(os.tmpdir(), 'jasoseorab-backup-test-');
  const root = await fsp.mkdtemp(prefix);
  t.after(async () => {
    assert.equal(path.dirname(path.resolve(root)), path.resolve(os.tmpdir()));
    assert.ok(root.startsWith(prefix));
    await fsp.rm(root, { recursive: true, force: true });
  });
  const put = async (rel, value) => {
    const file = path.join(root, rel);
    await fsp.mkdir(path.dirname(file), { recursive: true });
    await fsp.writeFile(file, value);
  };
  return { root, put };
}

// ZIP 끝의 목록에서 각 파일을 찾아 로컬 헤더와 실제 내용까지 대조한다.
function readZip(buf) {
  const end = buf.length - 22;
  assert.equal(buf.readUInt32LE(end), 0x06054b50);
  const count = buf.readUInt16LE(end + 10);
  let offset = buf.readUInt32LE(end + 16);
  assert.equal(offset + buf.readUInt32LE(end + 12), end);
  const files = new Map();
  for (let i = 0; i < count; i++) {
    assert.equal(buf.readUInt32LE(offset), 0x02014b50);
    const start = buf.readUInt32LE(offset + 42);
    assert.equal(buf.readUInt32LE(start), 0x04034b50);
    assert.equal(buf.readUInt16LE(start + 6), 0x800);
    assert.equal(buf.readUInt16LE(start + 8), 0);
    assert.deepEqual(buf.subarray(offset + 6, offset + 32), buf.subarray(start + 4, start + 30));
    const size = buf.readUInt32LE(offset + 24);
    const nameSize = buf.readUInt16LE(offset + 28);
    const name = buf.toString('utf8', offset + 46, offset + 46 + nameSize);
    const pos = start + 30 + nameSize;
    assert.equal(buf.toString('utf8', start + 30, pos), name);
    const bytes = buf.subarray(pos, pos + size);
    assert.equal(crc32(bytes), buf.readUInt32LE(start + 14));
    assert.equal(files.has(name), false);
    files.set(name, bytes);
    offset += 46 + nameSize;
  }
  assert.equal(offset, end);
  return files;
}

test('전체 ZIP에 한국어 파일, 이력, 제출본, 휴지통을 보존하고 설정·잠금·임시본을 제외한다', async (t) => {
  const { root, put } = await fixture(t);
  const sample = {
    'projects/p.json': '{"name":"가상 지원서"}', 'materials.json': '[]', 'specs.json': '[]',
    'history/p/q.jsonl': '{"content":"첫 원고"}\n', 'history/p/versions/1.json': '{"status":"submitted"}',
    'backups/2026-12-01/project-p.json': '{}', 'settings.json': '{"trashDays":30}',
    'files/p/한국어 수업.pdf': Buffer.alloc(230001, 77), 'files/spec_a/자격증.png': Buffer.from([0, 255, 92]),
    'trash/files/p-시간-공고.txt': '', 'trash/materials-deleted.jsonl': '{}\n',
    'files/p/사진.TMP': '첨부 1', 'files/p/서류.tmp': '첨부 2', 'trash/files/p-시간-서류.tmp': '첨부 3',
  };
  for (const [name, bytes] of Object.entries(sample)) await put(name, bytes);
  for (const name of ['chatgpt.json', 'jasoseorab.lock', 'config.json', 'files/p/.upload-abc.tmp', 'projects/a.json.1234.tmp']) {
    await put(name, '비공개');
  }
  const zip = await createBackup(root);
  t.after(zip.dispose);
  const chunks = [];
  const res = new Writable({ write(chunk, _, cb) { chunks.push(chunk); cb(); } });
  res.writeHead = (code, headers) => {
    assert.equal(code, 200);
    assert.equal(headers['Content-Length'], zip.size);
    assert.equal(headers['Content-Type'], 'application/zip');
  };
  await zip.send(res);
  const buf = Buffer.concat(chunks);
  assert.equal(buf.length, zip.size);
  const files = readZip(buf);
  for (const [name, bytes] of Object.entries(sample)) assert.deepEqual(files.get('data/' + name), Buffer.from(bytes));
  assert.equal([...files.keys()].filter(k => !k.endsWith('/')).length, Object.keys(sample).length + 1);
  assert.match(files.get('복구안내.txt').toString(), /stop\.bat/);
  await assert.rejects(fsp.stat(zip.path), { code: 'ENOENT' });
});

test('첨부 폴더 링크는 따라가지 않고 백업 전체를 중단한다', async (t) => {
  const { root, put } = await fixture(t);
  await put('other/chatgpt.json', '가상 로그인');
  const link = path.join(root, 'files');
  try {
    await fsp.symlink(path.join(root, 'other'), link, 'junction');
  } catch (e) {
    if (e.code !== 'EPERM') throw e;
    // 폴더 링크 생성 권한이 없는 환경은 링크의 lstat 결과만 대체한다.
    await fsp.mkdir(link);
    const original = fsp.lstat;
    t.mock.method(fsp, 'lstat', async (file) => file === link
      ? { isDirectory: () => false, isFile: () => false, isSymbolicLink: () => true }
      : original(file));
  }
  await assert.rejects(createBackup(root), /링크/);
});

test('백업 중 파일이 추가되면 불완전한 ZIP 파일을 제공하지 않는다', async (t) => {
  const { root, put } = await fixture(t);
  await put('projects/a.json', '{}');
  const original = fsp.open;
  t.mock.method(fsp, 'open', async (file, ...args) => {
    if (file === path.join(root, 'projects/a.json')) await put('projects/b.json', '{}');
    return original(file, ...args);
  });
  await assert.rejects(createBackup(root), /변경/);
});

test('다운로드가 중간에 끊겨도 임시 ZIP을 정리한다', async (t) => {
  const { root, put } = await fixture(t);
  await put('projects/a.json', '{}');
  const zip = await createBackup(root);
  t.after(zip.dispose);
  const res = new Writable({ write(chunk, _, cb) { cb(new Error('중단')); } });
  res.writeHead = () => {};
  await assert.rejects(zip.send(res), /중단/);
  await assert.rejects(fsp.stat(zip.path), { code: 'ENOENT' });
});
