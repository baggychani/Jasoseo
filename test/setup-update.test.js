'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const { isNewer, readInstall, setupStore, manifest } = require('../setup-update');
const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');

const base = 'https://github.com/baggychani/Jasoseo/releases/download/v1.0.1/';

async function fixture(t, { data = Buffer.from('설치 파일'), asset = {}, badSignature = false, exit = 0 } = {}) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'jasoseorab setup '));
  t.after(() => fs.rm(root, { recursive: true, force: true, maxRetries: 3 }));
  const dir = path.join(root, 'updates');
  const calls = [], runs = [];
  const digest = 'sha256:' + crypto.createHash('sha256').update('설치 파일').digest('hex');
  const signature = crypto.sign(null, manifest(badSignature ? 'v1.0.2' : 'v1.0.1', Buffer.byteLength('설치 파일'), digest.slice(7)), privateKey);
  const store = setupStore({ publicKey,
    version: '1.0.0', dir,
    request: async url => {
      calls.push(url);
      if (url.startsWith('https://api.github.com/')) {
        return Response.json({ tag_name: 'v1.0.1', prerelease: false, draft: false,
          body: '<!-- jasoseorab-ed25519:' + signature.toString('base64') + ' -->',
          assets: [{ name: 'Jasoseorab-Setup-1.0.1.exe', size: Buffer.byteLength('설치 파일'), digest,
          browser_download_url: base + 'Jasoseorab-Setup-1.0.1.exe', ...asset }] });
      }
      return new Response(data);
    },
    run: file => { runs.push(file); const child = new EventEmitter(); setImmediate(() => child.emit('exit', exit)); return child; },
  });
  return { store, dir, calls, runs };
}

test('버전은 숫자로 비교하고 더 높은 정식 버전만 새 버전으로 본다', () => {
  for (const tag of ['v1.0.1', 'v1.0.10', 'v1.1.0', '2.0.0']) assert.equal(isNewer(tag, '1.0.0'), true, tag);
  for (const tag of ['v1.0.0', 'v0.9.9', 'v1.0', 'latest', 'v1.0.1-beta', null]) assert.equal(isNewer(tag, '1.0.0'), false, String(tag));
  assert.equal(isNewer('v1.0.9', '1.0.10'), false);
});

test('저장소에서 실행하면 설치본으로 보지 않는다', async t => {
  assert.equal(readInstall(path.resolve(__dirname, '..')), null);
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'jasoseorab setup '));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  await fs.writeFile(path.join(root, 'installed.json'), '{"version":"1.0.0"}');
  assert.deepEqual(readInstall(root), { version: '1.0.0' });
});

test('확인한 설치 파일은 한 번만 받고, 바뀌었거나 설치에 실패하면 알린다', async t => {
  const { store, dir, calls, runs } = await fixture(t);
  assert.equal(await store.prepare('v1.0.0'), null);
  assert.equal(calls.length, 0);
  const job = await store.prepare('v1.0.1');
  assert.equal(calls.length, 2);
  await store.prepare('v1.0.1');
  assert.equal(calls.length, 3);
  await store.apply(job);
  assert.deepEqual(runs, [job.file]);
  await fs.writeFile(job.file, '다른 파일');
  await assert.rejects(store.apply(job), /바뀌었/);
  assert.equal(runs.length, 1);
  await store.prepare('v1.0.0');
  await assert.rejects(fs.access(dir));

  const failed = await fixture(t, { exit: 1 });
  await assert.rejects(failed.store.apply(await failed.store.prepare('v1.0.1')), /종료 코드 1/);
});

test('검증값이 다르거나 없고, 다른 주소이거나 설치 파일이 없는 릴리스는 받지 않는다', async t => {
  for (const options of [
    { badSignature: true }, { data: Buffer.from('설치 파읽') }, { data: Buffer.alloc(1000) }, { asset: { digest: null } },
    { asset: { name: 'other.exe' } }, { asset: { browser_download_url: 'https://example.org/Jasoseorab-Setup-1.0.1.exe' } },
    { asset: { size: 1024 ** 3 } },
    ...['someone/Jasoseo/releases/download/v1.0.1', 'baggychani/a/b/releases/download/v1.0.1', 'baggychani/Jasoseo/releases/download/v1.0.2', 'baggychani//releases/download/v1.0.1']
      .map(at => ({ asset: { browser_download_url: `https://github.com/${at}/Jasoseorab-Setup-1.0.1.exe` } })),
  ]) {
    const { store, dir, runs } = await fixture(t, options);
    await assert.rejects(store.prepare('v1.0.1'));
    assert.deepEqual((await fs.readdir(dir).catch(() => [])).filter(f => f.endsWith('.exe')), []);
    assert.equal(runs.length, 0);
  }
});

test('저장소 이름을 바꾸기 전이든 뒤든 같은 번호로 묻고 서명된 설치 파일을 받는다', async t => {
  for (const name of ['Jasoseo', 'Jasoseorab', 'another.name']) {
    const { store, calls } = await fixture(t, { asset: { browser_download_url: `https://github.com/baggychani/${name}/releases/download/v1.0.1/Jasoseorab-Setup-1.0.1.exe` } });
    assert.equal((await store.prepare('v1.0.1')).tag, 'v1.0.1');
    assert.equal(calls[0], 'https://api.github.com/repositories/1478845850/releases/tags/v1.0.1');
  }
});

test('이미 설치된 앱이 새 버전을 받도록 서명 내용의 형식을 유지한다', () => {
  assert.equal(manifest('v1.4.3', 7, 'ab').toString(), 'baggychani/Jasoseo\nwindows-x64\nv1.4.3\nJasoseorab-Setup-1.4.3.exe\n7\nab');
});
