'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { startServer } = require('../test-support/server');
const storage = require('../sync-storage');

test('폴더를 바꾼 다른 창의 오래된 목록 요청은 강제 저장·종료 저장에서도 거부한다', async t => {
  const { api, dataDir, preview, connect } = await fixture(t);
  const connection = await connect(await preview());
  assert.ok(connection.folderId);
  for (const list of ['/materials', '/specs']) {
    const state = await api('GET', list + '/state');
    assert.equal(state.folderId, connection.folderId);
    assert.equal(state.dataDir, connection.dir);
    for (const method of ['PUT', 'POST']) {
      for (const wrong of [{ dataDir }, { dataDir: state.dataDir, folderId: 'other' }]) {
        await assert.rejects(api(method, list + '?force=1', { ...wrong, list: [{ id: 'wrong' }], base: '' }), { status: 409 });
      }
    }
    assert.deepEqual(await api('GET', list), []);
  }
});

test('150자 중복 이름과 옛 버전의 긴 이름은 내려받기·삭제·휴지통 복구가 된다', async t => {
  const { api, dataDir, url } = await startServer(t);
  const project = await api('POST', '/projects', { name: '지원서', questions: [] });
  const route = '/projects/' + project.id + '/files';
  const name = '가'.repeat(146) + '.txt';
  const upload = async body => {
    const res = await fetch(url + '/api' + route + '?name=' + encodeURIComponent(name), { method: 'POST', body });
    assert.ok(res.ok);
    return (await res.json()).name;
  };
  assert.equal(await upload('원본'), name);
  const second = await upload('두 번째');
  assert.equal(second.length, 150);
  assert.ok(second.endsWith(' (2).txt'));
  const legacy = '가'.repeat(146) + ' (2).txt';
  await fs.writeFile(path.join(dataDir, 'files', project.id, legacy), '기존 첨부');
  for (const [file, text] of [[second, '두 번째'], [legacy, '기존 첨부']]) {
    const item = route + '/' + encodeURIComponent(file);
    assert.equal(await (await fetch(url + '/api' + item)).text(), text);
    await api('DELETE', item);
    const trash = (await api('GET', '/trash')).files.find(f => f.name === file);
    assert.ok(trash);
    assert.equal(await (await fetch(url + '/api/trash/files/' + encodeURIComponent(trash.key))).text(), text);
    await api('POST', '/trash/restore', { kind: 'file', key: trash.key });
  }
  const names = await api('GET', route);
  assert.equal(names.length, 3);
  assert.ok(names.every(file => file.name.length <= 150));
});

async function fixture(t) {
  const { api, dataDir } = await startServer(t);
  const drive = path.join(path.dirname(dataDir), 'Drive');
  await fs.mkdir(drive);
  const target = path.join(drive, 'Jasoseorab');
  const preview = () => api('POST', '/sync/preview', { path: drive });
  const connect = (pv, use = 'here', overwrite = false) =>
    api('POST', '/sync/connect', { path: drive, preview: pv.preview, use, overwrite });
  const disconnect = () => api('POST', '/sync/disconnect', {});
  return { api, dataDir, drive, target, preview, connect, disconnect };
}

test('일반 projects는 보존하고 전용 폴더만 연결한다. 낯선 파일·변경된 미리보기·잘못된 방향은 거부한다', async t => {
  const { api, drive, target, preview, connect, disconnect } = await fixture(t);
  const ordinary = path.join(drive, 'projects');
  await fs.mkdir(ordinary);
  await fs.writeFile(path.join(ordinary, 'work.txt'), '외부 작업');
  const pv = await preview();
  assert.equal(path.relative(pv.target, target), '');
  await assert.rejects(connect(pv, 'there'), { status: 409 });
  await fs.mkdir(path.join(target, 'projects'), { recursive: true });
  const unrelated = path.join(target, 'projects', 'README.txt');
  await fs.writeFile(unrelated, '외부 자료');
  await assert.rejects(connect(pv), { status: 409 });
  assert.equal(await fs.readFile(unrelated, 'utf8'), '외부 자료');
  await fs.rename(target, path.join(drive, 'other'));
  await api('POST', '/projects', { name: '지원서', questions: [{ content: '초안' }] });
  await assert.rejects(connect(pv), { status: 409 });
  await connect(await preview());
  assert.equal(await fs.readFile(path.join(ordinary, 'work.txt'), 'utf8'), '외부 작업');
  assert.equal(JSON.parse(await fs.readFile(path.join(target, storage.MARKER))).app, 'Jasoseorab');
  await disconnect();
  const existing = await preview();
  await assert.rejects(connect(existing), { status: 409 });
  await fs.rename(path.join(target, 'projects'), path.join(drive, 'moved'));
  await assert.rejects(connect(existing, 'there'), { status: 409 });
  assert.equal((await api('GET', '/projects')).length, 1);
});

test('기존 폴더의 소재만 있어도 보호하며, 사용 중·동기화 중·손상된 잠금은 연결과 해제에서 우회하지 않는다', async t => {
  const { api, target, preview, connect, disconnect } = await fixture(t);
  await api('PUT', '/materials', { list: [{ id: 'm' }], base: '' });
  await connect(await preview());
  await disconnect();
  const pv = await preview();
  assert.equal(pv.there.projects, 0);
  assert.equal(pv.there.materials, 1);
  assert.equal(pv.there.hasData, true);
  const file = path.join(target, storage.LOCK);
  const foreign = JSON.stringify({ id: 'other', name: '동료', held: true, at: Date.now() });
  const previous = await fs.readFile(file);
  const delayed = JSON.stringify({ ...JSON.parse(previous), id: 'other', filesHash: 'still-downloading' });
  for (const lock of [foreign, delayed, JSON.stringify({ id: 'other', at: Date.now(), held: false, hash: 'not-ready' }), '{']) {
    await fs.writeFile(file, lock);
    for (const use of ['here', 'there']) {
      await assert.rejects(connect(pv, use, true), e => e.status === (lock === '{' ? 409 : 423));
      assert.equal(await fs.readFile(file, 'utf8'), lock);
    }
  }
  await fs.writeFile(file, previous);
  await connect(pv, 'there');
  await fs.writeFile(file, foreign);
  await assert.rejects(disconnect(), { status: 423 });
  assert.equal(await fs.readFile(file, 'utf8'), foreign);
  assert.equal((await api('GET', '/info')).sync.on, true);
});

test('첨부 열거·복사 실패 시 이전 본문과 첨부를 보존하고 불완전한 사본으로 연결 해제하지 않는다', async t => {
  const { api, dataDir, target, preview, connect, disconnect } = await fixture(t);
  const project = await api('POST', '/projects', { name: '첫 버전', questions: [] });
  const folder = path.join(dataDir, 'files', project.id);
  const attachment = path.join(folder, 'a.txt');
  await fs.mkdir(folder);
  await fs.writeFile(attachment, '기존 첨부');
  await connect(await preview());
  await api('PUT', '/projects/' + project.id, { ...project, name: '다음 버전' });
  const oldName = async () => JSON.parse(await fs.readFile(path.join(dataDir, 'projects', project.id + '.json'))).name;
  const source = await storage.inspect(target);
  const fail = () => { throw Object.assign(new Error('읽기 실패'), { code: 'EIO' }); };
  for (const method of ['readdir', 'copyFile']) {
    const original = fs[method];
    const mocked = t.mock.method(fs, method, (p, ...args) => String(p).includes(path.join(target, 'files')) ? fail() : original(p, ...args));
    try { await assert.rejects(storage.mirror(source, dataDir, () => {}), /읽기 실패/); }
    finally { mocked.mock.restore(); }
    assert.equal(await oldName(), '첫 버전');
    assert.equal(await fs.readFile(attachment, 'utf8'), '기존 첨부');
  }
  const files = path.join(target, 'files');
  const moved = path.join(path.dirname(target), 'moved');
  await fs.rename(files, moved);
  await assert.rejects(disconnect(), { status: 409 });
  assert.equal((await api('GET', '/info')).sync.on, true);
  assert.equal(await oldName(), '첫 버전');
  await fs.rename(moved, files);
  await disconnect();
  assert.equal(await oldName(), '다음 버전');
  assert.equal(await fs.readFile(attachment, 'utf8'), '기존 첨부');
});

test('연결 설정 저장 실패 시 로컬과 전용 폴더 양쪽을 복구하고 명시한 덮어쓰기만 진행한다', async t => {
  const { api, dataDir, target, preview, connect, disconnect } = await fixture(t);
  const p = await api('POST', '/projects', { name: '드라이브 저장본', questions: [] });
  await connect(await preview());
  await disconnect();
  await api('PUT', '/projects/' + p.id, { ...p, name: '수정된 로컬본' });
  const name = async root => JSON.parse(await fs.readFile(path.join(root, 'projects', p.id + '.json'))).name;
  const obstacle = path.join(path.dirname(dataDir), 'config.json.tmp');
  await fs.mkdir(obstacle);
  for (const use of ['here', 'there']) {
    await assert.rejects(connect(await preview(), use, true));
    assert.equal(await name(dataDir), '수정된 로컬본');
    assert.equal(await name(target), '드라이브 저장본');
    assert.equal((await api('GET', '/info')).sync.on, false);
  }
  await fs.rmdir(obstacle);
  await connect(await preview(), 'here', true);
  assert.equal(await name(target), '수정된 로컬본');
});

test('구형 폴더에서 가져오다 실패하면 새로 만든 식별자와 잠금을 되돌려 다시 연결할 수 있다', async t => {
  const { dataDir, target, preview, connect } = await fixture(t);
  for (const d of ['projects', 'history', 'backups']) await fs.mkdir(path.join(target, d), { recursive: true });
  const project = JSON.stringify({ id: 'p', questions: [] });
  const file = path.join(target, 'projects', 'p.json');
  await fs.writeFile(file, project);
  const obstacle = path.join(path.dirname(dataDir), 'config.json.tmp');
  await fs.mkdir(obstacle);
  await assert.rejects(connect(await preview(), 'there'));
  for (const name of [storage.MARKER, storage.LOCK]) await assert.rejects(fs.stat(path.join(target, name)), { code: 'ENOENT' });
  assert.equal(await fs.readFile(file, 'utf8'), project);
  await fs.rmdir(obstacle);
  assert.ok((await connect(await preview(), 'there')).folderId);
  assert.equal(await fs.readFile(path.join(dataDir, 'projects', 'p.json'), 'utf8'), project);
});

test('목록은 파일과 같은 버전을 반환하고 이전 버전과 잘못된 배열을 거부한다', async t => {
  const { api, dataDir } = await startServer(t);
  for (const kind of ['materials', 'specs']) {
    const route = '/' + kind;
    const list = [{ id: 'a', name: '새 자료' }];
    const saved = await api('PUT', route, { list, base: '' });
    const state = await api('GET', route + '/state');
    assert.equal(saved.version, state.version);
    assert.deepEqual(state.list, list);
    await assert.rejects(api('PUT', route, []), { status: 409 });
    await assert.rejects(api('PUT', route, { list: [], base: '' }), e =>
      e.status === 409 && e.data.version === saved.version && e.data.server[0].name === '새 자료');
    const file = path.join(dataDir, kind + '.json');
    await fs.writeFile(file, '{}');
    await assert.rejects(api('PUT', route, { list: [], base: saved.version }), { status: 409 });
    assert.equal(await fs.readFile(file, 'utf8'), '{}');
  }
});

test('손상된 지원서는 원본 보관과 대조에 성공한 경우에만 교체한다', async t => {
  const { api, dataDir } = await startServer(t);
  const p = await api('POST', '/projects', { name: '수정', questions: [] });
  const file = path.join(dataDir, 'projects', p.id + '.json');
  const trash = path.join(dataDir, 'trash');
  const broken = Buffer.from([123, 34, 88, 255]);
  await fs.writeFile(file, broken);
  await fs.rename(trash, trash + '-original');
  await fs.writeFile(trash, '대체 파일');
  await assert.rejects(api('PUT', '/projects/' + p.id, p), { status: 409 });
  assert.deepEqual(await fs.readFile(file), broken);
  await fs.unlink(trash);
  await fs.rename(trash + '-original', trash);
  await api('PUT', '/projects/' + p.id, p);
  const [backup] = (await fs.readdir(trash)).filter(x => x.startsWith('broken-project-'));
  assert.deepEqual(await fs.readFile(path.join(trash, backup)), broken);
  assert.equal(JSON.parse(await fs.readFile(file)).id, p.id);
});

test('폴더 이름을 바꾼 뒤 예전 경로로 열린 창의 목록 저장도 같은 폴더면 받는다', async t => {
  const { api, target, drive, dataDir } = await fixture(t);
  const old = path.join(drive, '자소서데이터');
  await fs.mkdir(old);
  await api('POST', '/projects', { name: '회사' });
  const pv = await api('POST', '/sync/preview', { path: drive });
  assert.equal(pv.target, old);
  const { folderId } = await api('POST', '/sync/connect', { path: drive, preview: pv.preview, use: 'here' });
  assert.equal((await api('POST', '/sync/rename-folder', {})).dir, target);
  assert.deepEqual(await fs.readdir(drive), ['Jasoseorab']);
  const { version } = await api('GET', '/materials/state');
  const save = extra => api('PUT', '/materials', { base: version, list: [{ id: 'm', title: '소재' }], dataDir: old, ...extra });
  await assert.rejects(save({}), { status: 409 });
  await assert.rejects(save({ folderId: 'other' }), { status: 409 });
  await save({ folderId });
  assert.equal(JSON.parse(await fs.readFile(path.join(target, 'materials.json')))[0].title, '소재');
  assert.equal(JSON.parse(await fs.readFile(path.join(path.dirname(dataDir), 'config.json'))).dataDir, target);
});
