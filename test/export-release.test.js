'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pack, parse, toProject } = require('../public/jasoseo-file');
const { filename, html, text } = require('../public/transfer-document');
const { recovery } = require('../update-recovery');
const { createUpdater } = require('../auto-update');
const { appVersion } = require('../packaging/release-notes');
const { signRelease } = require('../packaging/sign-release');
const { assetName, manifest, sha256 } = require('../setup-update');

test('정식 릴리스에는 버전이 붙은 자소서랍 설치 파일의 서명만 넣는다', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jasoseorab-sign-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const tag = 'v' + appVersion(), file = path.join(dir, assetName(tag));
  fs.writeFileSync(file, '시험용 설치 파일');
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  const digest = await sha256(file), size = fs.statSync(file).size;
  const env = { RELEASE_KEY: privateKey, TESTED_SHA256: digest };
  const notes = await signRelease(file, env, publicKey);
  assert.doesNotMatch(notes, /jasoseol/i);
  const signature = notes.match(/<!-- jasoseorab-ed25519:(\S+) -->/)[1];
  assert.ok(crypto.verify(null, manifest(tag, size, digest), publicKey, Buffer.from(signature, 'base64')));
  await assert.rejects(signRelease(file, env, crypto.generateKeyPairSync('ed25519').publicKey), /서명 키/);
  fs.appendFileSync(file, '변경');
  await assert.rejects(signRelease(file, env, publicKey), /시험한 설치 파일/);
});

test('분량을 끈 세 형식은 실제 기준을 제외하고, .jasoseo는 기존 형식으로 다시 읽는다', () => {
  const p = { name: '기관', defaultLimit: { max: 2500 }, questions: [
    { title: '동기', content: '답변', limit: { unit: 'chars', max: 123 } }, { title: '경험', content: '  \n' },
  ] };
  const options = { limits: false, answers: true, lines: false };
  const f = pack(p, options);
  const project = toProject(parse(JSON.stringify(f)), options);
  assert.equal(project.defaultLimit.unit, 'none');
  assert.ok(project.questions.every(q => q.limit.unit === 'none' && !q.limit.max));
  assert.equal(p.questions[0].limit.max, 123);
  for (const output of [html(f, options), text(f, '', () => assert.fail('불필요한 측정'), options)]) {
    assert.match(output, /답변/);
    assert.doesNotMatch(output, /123|2,500|공백 포함|제한 없음|기본 분량|xfer-lines/);
  }
  assert.equal(html(f, { lines: true }).match(/xfer-lines/g).length, 1);
});

test('세 형식 파일명에서 회사, 직무, 내용, 날짜, 번호를 유지하고 사용할 수 없는 문자를 제거한다', () => {
  const f = pack({ name: '회사/이름', role: '기획:교육', questions: [] });
  for (const ext of ['pdf', 'txt', 'jasoseo']) {
    assert.equal(filename(f, ext, '20261224', 'v0001'), '회사 이름_기획 교육_양식_20261224_v0001.' + ext);
  }
  f.project.name = '?'.repeat(100);
  assert.match(filename(f, 'pdf', '20261224'), /^지원서_/);
  f.project.name = '한'.repeat(400);
  assert.ok(Buffer.byteLength(filename(f, 'pdf', '20261224', 'v0050')) < 255);
});

test('같은 요청으로 모든 창이 저장한 뒤에만 즉시 설치하고 실패한 버전을 자동 반복하지 않는다', async () => {
  const changes = [];
  let time = 0;
  const u = createUpdater({ now: () => time, latest: async () => 'v2', store: { prepare: async tag => ({ tag }) },
    log() {}, restart: job => changes.push(job.tag), failure: { tag: 'v2', error: '오류' } });
  await u.check();
  u.presence('a'); u.presence('b', false, 'old');
  assert.ok(u.apply('a', 'new'));
  time += 4000000;
  u.tick();
  assert.deepEqual(changes, []);
  u.presence('a'); u.presence('b', false, 'new');
  assert.equal(u.apply('a', 'new', 'v2'), null);
  assert.deepEqual(changes, ['v2']);
});

test('업데이트 도중 중단되거나 검사 실패 시 이전 버전과 데이터를 보존한다', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jasoseorab-restore-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const data = path.join(dir, 'home'), app = path.join(dir, 'app');
  fs.mkdirSync(data); fs.mkdirSync(app);
  const write = (name, value) => fs.writeFileSync(path.join(app, name), value);
  write('installed.json', '{"version":"1.1.2"}');
  write('server.js', 'original');
  fs.writeFileSync(path.join(data, 'config.json'), 'unchanged');
  const r = recovery(app, data, 'v1.2.0');
  r.save();
  write('server.js', 'new');
  await assert.rejects(r.verify(), /버전/);
  r.restore();
  assert.equal(fs.readFileSync(path.join(app, 'server.js'), 'utf8'), 'original');
  assert.match(fs.readFileSync(path.join(data, 'update-failure.json'), 'utf8'), /1.1.2/);
  assert.equal(fs.readFileSync(path.join(data, 'config.json'), 'utf8'), 'unchanged');
  r.save();
  r.finish();
  assert.equal(fs.existsSync(path.join(data, 'rollback')), false);
});
