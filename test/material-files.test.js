'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { startServer } = require('../test-support/server');
const { html, append, withoutEmbeds, model } = require('../public/note-editor.js');
const { embed, read, plain, changeList, caret } = model;

test('소재에 넣은 파일은 삭제와 복구를 따라가고, 영구 삭제할 때만 지운다', async t => {
  const { api, url, dataDir } = await startServer(t);
  const upload = id => fetch(`${url}/api/materials/${id}/files?name=${encodeURIComponent('현장.png')}`, { method: 'POST', body: '그림' });
  assert.equal((await upload('m1')).status, 404); // 목록에 없는 소재에는 올리지 않는다
  const item = { id: 'm1', title: '봉사', notes: '글\n[[사진: 현장.png]]\n' };
  const saved = await api('PUT', '/materials', { base: '', list: [item] });
  assert.equal((await (await upload('m1')).json()).name, '현장.png');
  assert.equal((await (await upload('m1')).json()).name, '현장 (2).png');
  const src = `${url}/api/materials/m1/files/${encodeURIComponent('현장.png')}`;
  await api('PUT', '/materials', { base: saved.version, list: [] });
  assert.equal((await fetch(src)).status, 200); // 휴지통 미리보기
  await api('POST', '/trash/restore', { kind: 'material', key: (await api('GET', '/trash')).materials[0].key });
  assert.deepEqual(await api('GET', '/materials'), [item]);
  assert.equal(await (await fetch(src)).text(), '그림');
  const { version } = await api('GET', '/materials/state');
  await api('PUT', '/materials', { base: version, list: [] });
  await api('POST', '/trash/empty', { version: (await api('GET', '/trash')).version });
  assert.equal((await fetch(src)).status, 404);
  assert.equal(fs.existsSync(path.join(dataDir, 'files', 'mat_m1')), false);
});

test('소재 글보다 휴지통 사진이 늦게 도착해도 만료·비우기·개별 삭제에서 복구한다', async t => {
  const { api, dataDir } = await startServer(t);
  const trash = path.join(dataDir, 'trash', 'files');
  const original = path.join(dataDir, 'files', 'mat_m1');
  const key = name => 'mat_m1-2000-01-01T00-00-00-000Z-' + name;
  const names = ['expire.png', 'empty.png', 'purge.png', 'batch.png'];
  const notes = names.map(name => '[[사진: ' + name + '|60%]]').join('\n');
  await api('PUT', '/materials', { base: '', list: [{ id: 'm1', notes }] });
  fs.mkdirSync(trash, { recursive: true });
  fs.writeFileSync(path.join(trash, key('unused.png')), 'used before');
  for (const name of names) {
    const action = name.split('.')[0];
    const item = { kind: 'file', key: key(name) };
    const src = path.join(trash, key(name));
    fs.writeFileSync(src, name);
    if (action === 'expire') assert.equal((await api('POST', '/trash/expire', {})).removed, 1);
    if (action === 'empty') {
      const r = await api('POST', '/trash/empty', { version: (await api('GET', '/trash')).version });
      assert.equal(r.removed, 0);
      assert.equal(r.recovered, 1);
    }
    if (action === 'purge') assert.equal((await api('POST', '/trash/purge', item)).recovered, true);
    if (action === 'batch') assert.equal((await api('POST', '/trash/purge-batch', { items: [item] })).recovered, 1);
    assert.equal(fs.readFileSync(path.join(original, name), 'utf8'), name);
    assert.equal(fs.existsSync(src), false);
  }
  assert.deepEqual(fs.readdirSync(trash), []);
});

test('소재 파일 복구가 실패하거나 소재 목록이 사라지면 휴지통 원본을 보관한다', async t => {
  const { api, dataDir } = await startServer(t);
  const original = path.join(dataDir, 'files', 'mat_m1', 'a.png');
  const trash = path.join(dataDir, 'trash', 'files');
  const item = { kind: 'file', key: 'mat_m1-2000-01-01T00-00-00-000Z-a.png' };
  await api('PUT', '/materials', { base: '', list: [{ id: 'm1', notes: '[[사진: a.png]]' }] });
  fs.mkdirSync(trash, { recursive: true });
  fs.mkdirSync(original, { recursive: true });
  fs.writeFileSync(path.join(trash, item.key), 'original');
  const { version, list } = await api('GET', '/materials/state');
  const saved = await api('PUT', '/materials', { base: version, list });
  assert.equal(saved.materialRecoveryPending, true);
  assert.equal(saved.version, (await api('GET', '/materials/state')).version);
  await assert.rejects(api('POST', '/trash/expire', {}), { status: 409 });
  await assert.rejects(api('POST', '/trash/purge', item), { status: 409 });
  const out = await api('POST', '/trash/empty', { version: (await api('GET', '/trash')).version });
  assert.equal(out.failed.length, 1);
  assert.equal(out.removed, 0);
  fs.rmdirSync(original);
  fs.renameSync(path.join(dataDir, 'materials.json'), path.join(dataDir, 'delayed.json'));
  await assert.rejects(api('POST', '/trash/expire', {}), { status: 409 });
  assert.equal(fs.readFileSync(path.join(trash, item.key), 'utf8'), 'original');
  fs.renameSync(path.join(dataDir, 'delayed.json'), path.join(dataDir, 'materials.json'));
  await api('POST', '/trash/expire', {});
  assert.equal(fs.readFileSync(original, 'utf8'), 'original');
});

test('삭제한 소재를 아직 되살릴 수 있으면 늦게 도착한 첨부도 함께 돌아온다', async t => {
  const { api, dataDir } = await startServer(t);
  const saved = await api('PUT', '/materials', { base: '', list: [{ id: 'm-2', notes: '[[파일: doc.pdf]]' }] });
  await api('PUT', '/materials', { base: saved.version, list: [] });
  const dir = path.join(dataDir, 'trash', 'files');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'mat_m-2-2000-01-01T00-00-00-000Z-doc.pdf'), 'pdf');
  assert.equal((await api('POST', '/trash/expire', {})).removed, 0);
  const { materials } = await api('GET', '/trash');
  await api('POST', '/trash/restore', { kind: 'material', key: materials[0].key });
  assert.equal(fs.readFileSync(path.join(dataDir, 'files', 'mat_m-2', 'doc.pdf'), 'utf8'), 'pdf');
});

test('글 사이의 사진은 평문 한 줄로 남고 문장 가운데에 넣으면 앞뒤를 나눈다', () => {
  const next = embed(read('앞뒤'), { row: 0, col: 1 }, ['a [1].png', '확인서.pdf']);
  assert.equal(plain(next.lines), '앞\n[[사진: a [1].png]]\n[[파일: 확인서.pdf]]\n뒤');
  assert.deepEqual(next.sel, caret(3, 0));
  // 서식 정보가 없는 옛 버전의 평문에서도 같은 줄로 읽는다
  const files = { url: name => '/f/' + encodeURIComponent(name) };
  assert.equal((html(plain(next.lines), null, files).match(/note-embed /g) || []).length, 2);
  assert.doesNotMatch(html(plain(next.lines)), /<img/);
  assert.equal(withoutEmbeds(plain(next.lines)), '앞\n뒤');
  assert.equal(append('글', null, ['a.jpg']).text, '글\n[[사진: a.jpg]]\n');
  const all = { anchor: { row: 0, col: 0 }, focus: { row: 3, col: 1 } };
  assert.equal(plain(changeList(next.lines, all, 'list')), '- 앞\n[[사진: a [1].png]]\n[[파일: 확인서.pdf]]\n- 뒤');
});

test('사진 이름의 태그와 따옴표는 실행 가능한 HTML이 되지 않는다', () => {
  const out = html('[[사진: "><img src=x onerror=alert(1)>.png]]', null, { url: encodeURIComponent });
  assert.doesNotMatch(out, /<img src=x|onerror=alert\(1\)>\.png">/);
  assert.equal((out.match(/<img/g) || []).length, 1);
});

test('사진 크기는 이름 뒤의 비율로 남고 이름은 그대로 읽는다', () => {
  const files = { url: name => '/f/' + encodeURIComponent(name) };
  const text = plain([model.embedLine('a.png', 60)]);
  assert.equal(text, '[[사진: a.png|60%]]');
  const out = html(text, null, files);
  assert.match(out, /data-name="a\.png" data-src="\/f\/a\.png"[^>]* style="width:60%"/);
  assert.equal(withoutEmbeds('글\n' + text), '글');
});

test('소재에 넣은 PDF를 Windows에서 쪽 그림으로 보여 준다', { skip: process.platform !== 'win32' || !process.env.JASO_TEST_PDF }, async t => {
  const { api, url } = await startServer(t);
  await api('PUT', '/materials', { base: '', list: [{ id: 'm1', title: '봉사', notes: '' }] });
  const objects = ['<</Type/Catalog/Pages 2 0 R>>', '<</Type/Pages/Kids[3 0 R]/Count 1>>', '<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>'];
  let pdf = '%PDF-1.4\n';
  const offsets = objects.map((body, i) => { const at = pdf.length; pdf += `${i + 1} 0 obj${body}endobj\n`; return at; });
  const xref = pdf.length;
  pdf += `xref\n0 4\n0000000000 65535 f \n${offsets.map(at => String(at).padStart(10, '0') + ' 00000 n \n').join('')}trailer<</Size 4/Root 1 0 R>>\nstartxref\n${xref}\n%%EOF`;
  const name = encodeURIComponent('계획서.pdf');
  assert.equal((await fetch(`${url}/api/materials/m1/files?name=${name}`, { method: 'POST', body: pdf })).status, 200);
  const page = await fetch(`${url}/api/materials/m1/thumb/${name}?page=1`);
  assert.equal(page.status, 200);
  assert.equal(page.headers.get('X-Pdf-Pages'), '1');
  assert.deepEqual([...new Uint8Array(await page.arrayBuffer())].slice(0, 2), [0xff, 0xd8]);
});

test('글에서 뺀 사진과 파일은 휴지통으로 가고, 되살리면 글 끝에 다시 들어간다', async t => {
  const { api, url, dataDir } = await startServer(t);
  const dir = path.join(dataDir, 'files', 'mat_m1');
  const put = async (name, body = name) => {
    const res = await fetch(`${url}/api/materials/m1/files?name=${encodeURIComponent(name)}`, { method: 'POST', body });
    assert.equal(res.status, 200);
  };
  const save = async change => {
    const { list, version } = await api('GET', '/materials/state');
    await api('PUT', '/materials', { base: version, list: [{ ...list[0], id: 'm1', ...change }] });
  };
  await save({ title: '봉사', notes: '' });
  for (const name of ['뺀 것.png', '확인서.pdf', '쓰는 것.png', '예전 칸.png', '방금 올린 것.png']) await put(name);
  const kept = { notes: '글 [[사진: 쓰는 것.png|60%]] 가운데', action: '[[사진: 예전 칸.png]]' };
  await save(kept);

  // 화면이 뺐다고 해도 저장된 글에 남아 있으면 그대로 두고, 막 올린 것은 건드리지 않는다.
  assert.equal((await api('POST', '/materials/tidy', {})).moved, 0);
  assert.equal((await api('POST', '/materials/tidy', { id: 'm1', names: ['뺀 것.png', '쓰는 것.png', '예전 칸.png'] })).moved, 1);
  await assert.rejects(api('POST', '/materials/tidy', { id: 'm1' }), { status: 400 });
  assert.deepEqual(fs.readdirSync(dir).sort(), ['방금 올린 것.png', '쓰는 것.png', '예전 칸.png', '확인서.pdf'].sort());
  let [file] = (await api('GET', '/trash')).files;
  assert.equal(file.name, '뺀 것.png');
  assert.equal(file.project, '봉사');

  // 실행 취소나 다른 기기의 글이 그 사진을 다시 쓰면 제자리로 돌아온다.
  await save({ notes: kept.notes + '\n[[사진: 뺀 것.png]]' });
  assert.equal(fs.readFileSync(path.join(dir, '뺀 것.png'), 'utf8'), '뺀 것.png');
  assert.equal((await api('GET', '/trash')).files.length, 0);

  await save({ notes: '첫 줄' });
  await api('POST', '/materials/tidy', { id: 'm1', names: ['뺀 것.png', '확인서.pdf'] });
  const { files } = await api('GET', '/trash');
  const { restored, failed } = await api('POST', '/trash/restore-batch', { items: files.map(({ key }) => ({ kind: 'file', key })) });
  assert.deepEqual(failed, []);
  const state = await api('GET', '/materials/state');
  assert.equal(restored[1].previousVersion, restored[0].version);
  assert.equal(restored[1].version, state.version);
  assert.deepEqual(state.list[0].notes.split('\n').filter(Boolean).sort(), ['[[사진: 뺀 것.png]]', '[[파일: 확인서.pdf]]', '첫 줄']);

  // 소재가 휴지통에 있으면 사진만 먼저 되살리지 않는다.
  await save({ notes: '' });
  await api('POST', '/materials/tidy', { id: 'm1', names: ['확인서.pdf'] });
  await api('PUT', '/materials', { base: (await api('GET', '/materials/state')).version, list: [] });
  [file] = (await api('GET', '/trash')).files;
  await assert.rejects(api('POST', '/trash/restore', { kind: 'file', key: file.key }), { status: 409 });
});

test('예전에 뺀 채 남은 파일은 앱을 열 때 휴지통으로 가고, 지운 소재의 파일은 그대로 둔다', async () => {
  const { createTrashStore } = require('../trash-store');
  const moved = [];
  const old = { size: 1, t: Date.now() - 86400000, changed: Date.now() - 86400000 };
  const store = createTrashStore({
    root: '', dirs: { trash: '' }, projectStore: {}, log() {},
    lists: { readList: async () => [{ id: 'm1', notes: '[[사진: a.png]]' }] },
    listFiles: async owner => owner === 'mat_m1' ? [{ name: 'a.png', ...old }, { name: 'b.png', ...old }, { name: 'c.png', ...old, changed: Date.now() }] : assert.fail(owner),
    deleteFile: async (owner, name) => { moved.push(owner + '/' + name); },
  });
  assert.equal(await store.tidyMaterials(), 1);
  assert.deepEqual(moved, ['mat_m1/b.png']);
});
