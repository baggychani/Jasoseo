'use strict';

// 핸드폰에서 고친 글 넣기. 모든 글은 지어낸 것이고 임시 폴더만 쓴다.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { createProjectStore } = require('../project-store');
const { createListStore } = require('../list-store');
const { createPhoneNotes, MAILBOX } = require('../phone-notes');

const FOLDER = 'folder-1', P = 'p1', Q = 'q1';
const FIRST = '동네 도서관에서 어린이 낭독 모임을 도왔습니다.';
const PHONE = '동네 도서관에서 여섯 달 동안 어린이 낭독 모임을 도왔습니다.';
const PC = '동네 도서관에서 어린이 낭독 모임을 돕고 목록을 만들었습니다.';

// fail(단계)가 참이면 그 쓰기 직전에 앱이 꺼진 것으로 친다.
async function setup(t, { question, project } = {}) {
  const drive = await fs.mkdtemp(path.join(os.tmpdir(), 'jasoseorab-phone-'));
  t.after(() => fs.rm(drive, { recursive: true, force: true, maxRetries: 3 }));
  const root = path.join(drive, 'Jasoseorab'), box = path.join(drive, MAILBOX);
  const dirs = Object.fromEntries(['projects', 'history', 'backups', 'trash', 'files'].map(n => [n, path.join(root, n)]));
  for (const dir of [...Object.values(dirs), box]) await fs.mkdir(dir, { recursive: true });
  const logs = [];
  const open = (wrap = x => x) => {
    const projectStore = wrap(createProjectStore({ dirs, log: (...a) => logs.push(a) }));
    const lists = wrap(createListStore({ root, dirs }));
    return { projectStore, lists, phone: createPhoneNotes({ root, dirs, projectStore, lists, log: (...a) => logs.push(a.join(' ')) }) };
  };
  const pc = open();
  await pc.projectStore.updateProject(P, { name: '구름빵집', role: '제빵', status: 'writing', memo: '',
    questions: [{ id: Q, title: '지원 동기', prompt: '', content: FIRST, status: 'draft', ...question }, { id: 'q2', title: '경험', content: '둘째 답변' }], ...project });
  let n = 0;
  const id = () => (++n).toString(16).padStart(24, '0');
  // 핸드폰처럼 새 파일만 만든다.
  async function send(note, name) {
    const full = { app: 'Jasoseorab', version: 1, folderId: FOLDER, id: id(), device: 'd'.repeat(12), after: null, at: 1_800_000_000_000 + n, ...note };
    await fs.writeFile(path.join(box, name || `note-${full.at}-${full.id}.json`), JSON.stringify(full, null, 2));
    return full;
  }
  const answer = (base, next, more) => send({ kind: 'question.content', projectId: P, questionId: Q, base, next, ...more });
  const take = async (phone = pc.phone) => phone.apply(await phone.read(FOLDER));
  const project_ = () => pc.projectStore.readProject(P);
  const content = async () => (await project_()).questions[0].content;
  const past = async () => (await pc.projectStore.readHistory(P, Q)).map(h => h.content);
  async function type(next) { // PC 화면에서 고쳐 저장
    const p = await project_();
    p.questions[0].content = next;
    return pc.projectStore.updateProject(P, p);
  }
  async function results() {
    const dir = path.join(dirs.history, 'phone-notes'), out = new Map();
    for (const f of (await fs.readdir(dir).catch(() => [])).filter(f => f.endsWith('.jsonl')).sort()) {
      for (const line of (await fs.readFile(path.join(dir, f), 'utf8')).split('\n').filter(Boolean)) {
        try { const row = JSON.parse(line); out.set(row.id, row); } catch { /* 끊긴 줄 */ }
      }
    }
    return out;
  }
  return { ...pc, root, box, dirs, logs, open, send, answer, take, project: project_, content, past, type, results };
}

test('핸드폰에서만 고친 답변은 PC에 들어오고, 넣기 전 글과 핸드폰 글이 모두 수정 기록에 남는다', async t => {
  const s = await setup(t), note = await s.answer(FIRST, PHONE);
  assert.equal(await s.take(), 1);
  assert.equal(await s.content(), PHONE);
  assert.deepEqual((await s.past()).slice(-2), [FIRST, PHONE]);
  const row = (await s.results()).get(note.id);
  assert.equal(row.result, 'applied');
  assert.equal((await s.project()).questions[1].content, '둘째 답변');
  assert.deepEqual((await s.phone.state()).asks, []);
});

test('같은 글을 몇 번 읽거나 앱을 다시 켜도 한 번만 넣고, 그 뒤 PC에서 되돌린 글을 다시 덮지 않는다', async t => {
  const s = await setup(t);
  const note = await s.answer(FIRST, PHONE);
  await s.take();
  await s.type(FIRST);
  const before = await s.project(), history = await s.past();
  for (const phone of [s.phone, s.open().phone]) assert.equal(await s.take(phone), 0);
  // 드라이브가 같은 파일을 다른 이름으로 한 벌 더 보여 주는 경우
  await fs.copyFile(path.join(s.box, `note-${note.at}-${note.id}.json`), path.join(s.box, `note-${note.at}-${note.id} (1).json`));
  assert.equal(await s.take(s.open().phone), 0);
  assert.deepEqual(await s.project(), before);
  assert.deepEqual(await s.past(), history);
});

test('양쪽에서 고치면 PC 글을 그대로 두고, 두 글의 전체 내용을 함께 내준다', async t => {
  const s = await setup(t), note = await s.answer(FIRST, PHONE);
  await s.type(PC);
  await s.take();
  assert.equal(await s.content(), PC);
  assert.ok((await s.past()).includes(PHONE));
  const { asks: [ask, ...rest] } = await s.phone.state();
  assert.equal(rest.length, 0);
  assert.equal(ask.now, PC);
  assert.equal(ask.want, PHONE);
  assert.equal(ask.reason, 'both');
  assert.deepEqual([ask.project, ask.number, ask.title], ['구름빵집', 1, '지원 동기']);
  assert.deepEqual((await s.results()).get(note.id).keep, ['content']);
  // 앱을 껐다 켜도, 핸드폰 파일이 지워져도 고르기 전까지 남는다.
  await fs.rm(s.box, { recursive: true });
  assert.equal((await s.open().phone.state()).asks[0].want, PHONE);
});

for (const use of ['phone', 'now']) test(`고르기: ${use === 'phone' ? '핸드폰 글' : 'PC 글'}을 골라도 다른 글은 수정 기록에 남는다`, async t => {
  const s = await setup(t), note = await s.answer(FIRST, PHONE);
  await s.type(PC);
  await s.take();
  await assert.rejects(s.phone.choose({ id: note.id, field: 'content', use, seen: FIRST }), { status: 409 });
  await s.phone.choose({ id: note.id, field: 'content', use, seen: PC });
  assert.equal(await s.content(), use === 'phone' ? PHONE : PC);
  const past = await s.past();
  assert.ok(past.includes(PHONE));
  assert.ok(use === 'now' || past.includes(PC));
  assert.equal((await s.results()).get(note.id).result, 'chosen');
  const { asks, recent } = await s.phone.state();
  assert.deepEqual(asks, []);
  assert.deepEqual(recent.map(r => [r.use, r.now, r.want]), [[use, PC, PHONE]]); // 고른 뒤에도 두 글을 다시 볼 수 있다
  await assert.rejects(s.phone.choose({ id: note.id, field: 'content', use, seen: PC }), { status: 409 });
  assert.equal(await s.take(s.open().phone), 0);
});

// 쓰기 하나하나의 직전과 직후에 꺼진 것으로 치고, 다시 켰을 때의 모습이 한 번에 끝난 것과 같은지 본다.
const WRITES = ['addHistory', 'archiveProject', 'updateProject', 'saveList'];
function crashing(at) {
  let n = 0;
  const wrap = store => Object.fromEntries(Object.entries(store).map(([name, fn]) => [name, !WRITES.includes(name) ? fn : async (...a) => {
    if (++n === at) throw Object.assign(new Error('꺼짐'), { status: 423 });
    const out = await fn(...a);
    if (++n === at) throw Object.assign(new Error('꺼짐'), { status: 423 });
    return out;
  }]));
  return { wrap, reached: () => n >= at };
}
const tidy = v => JSON.parse(JSON.stringify(v, (k, x) => ['updatedAt', 'createdAt', 't', 'id'].includes(k) ? undefined : x));

for (const conflict of [false, true]) test(`넣는 도중 어디에서 꺼져도 글이 사라지거나 두 번 들어가지 않는다 (${conflict ? '양쪽에서 고침' : '핸드폰에서만 고침'})`, async t => {
  async function start(sub) {
    const s = await setup(sub);
    if (conflict) await s.type(PC);
    await s.lists.saveList('materials', { list: [{ id: 'm1', title: '빵집 이야기', notes: '처음 메모' }] });
    await s.answer(FIRST, PHONE);
    await s.send({ kind: 'project.update', projectId: P, base: { memo: '' }, next: { memo: '핸드폰 메모', memoRich: null } });
    await s.send({ kind: 'question.create', projectId: P, questionId: 'q3', base: null, next: { id: 'q3', title: '새 문항', content: '새 답변' } });
    await s.send({ kind: 'material.update', itemId: 'm1', base: { notes: '처음 메모' }, next: { notes: '핸드폰에서 고친 메모' } });
    return s;
  }
  const view = async s => tidy({ project: await s.project(), materials: await s.lists.readList('materials'), past: await s.past(),
    results: [...(await s.results()).values()].map(r => [r.kind, r.result]), asks: (await s.phone.state()).asks.map(a => [a.now, a.want]) });
  const clean = await start(t);
  await clean.take();
  const want = await view(clean);
  assert.equal(want.project.questions[0].content, conflict ? PC : PHONE);
  let at = 1;
  for (;; at++) {
    const s = await start(t), crash = crashing(at);
    await s.take(s.open(crash.wrap).phone).catch(e => assert.equal(e.message, '꺼짐'));
    if (!crash.reached()) break;
    await s.take(s.open().phone);
    assert.deepEqual(await view(s), want, `${at}번째 지점`);
  }
  assert.ok(at > 8, '꺼지는 지점을 모두 지나야 한다: ' + at);
});

test('처리 기록을 쓰다 끊긴 줄이 있어도 다음 기록과 글이 온전하다', async t => {
  const s = await setup(t);
  const note = await s.answer(FIRST, PHONE);
  await s.take();
  const dir = path.join(s.dirs.history, 'phone-notes'), [file] = (await fs.readdir(dir)).filter(f => f.endsWith('.jsonl'));
  const bytes = await fs.readFile(path.join(dir, file));
  await fs.writeFile(path.join(dir, file), bytes.subarray(0, -20));
  const history = path.join(s.dirs.history, P, Q + '.jsonl');
  await fs.appendFile(history, '{"id":"끊긴');
  const again = s.open().phone;
  await s.take(again);
  assert.equal((await s.results()).get(note.id).result, 'applied'); // 끊긴 줄에 붙지 않고 온전한 줄로 다시 적힌다
  assert.equal(await s.content(), PHONE);
  assert.equal((await s.past()).filter(c => c === PHONE).length, 1);
  const next = await s.answer(PHONE, PHONE + ' 끝.');
  await s.take(again);
  assert.equal((await s.results()).get(next.id).result, 'applied');
  assert.equal((await s.past()).at(-1), PHONE + ' 끝.');
});

test('핸드폰에서 이어 고친 글은 순서대로 넣고, 앞 글이 아직 오지 않으면 기다린다', async t => {
  const s = await setup(t);
  const two = PHONE + ' 두 번째.', three = PHONE + ' 세 번째.';
  const first = 'a'.repeat(24);
  const b = await s.answer(PHONE, two, { after: first });
  await s.answer(two, three, { after: b.id });
  const other = await s.send({ kind: 'question.content', projectId: P, questionId: 'q2', base: '둘째 답변', next: '둘째 고침' });
  assert.equal(await s.take(), 1); // 이어진 글이 아닌 것은 기다리지 않는다
  assert.ok((await s.results()).has(other.id));
  assert.equal(await s.content(), FIRST);
  await s.answer(FIRST, PHONE, { id: first });
  assert.equal(await s.take(), 3);
  assert.equal(await s.content(), three);
  assert.deepEqual((await s.phone.state()).asks, []);
});

test('핸드폰에서 이어 고친 글이 PC 글과 겹치면 마지막 글만 묻고, 앞의 글은 기록에 남는다', async t => {
  const s = await setup(t), last = PHONE + ' 다시 고침.';
  await s.type(PC);
  const a = await s.answer(FIRST, PHONE);
  await s.take();
  await s.answer(PHONE, last, { after: a.id });
  await s.take();
  const { asks } = await s.phone.state();
  assert.deepEqual(asks.map(x => x.want), [last]);
  assert.equal((await s.results()).get(a.id).result, 'chosen');
  assert.ok((await s.past()).includes(PHONE) && (await s.past()).includes(last));
  // PC에서 직접 핸드폰 글과 같게 고치면 더 묻지 않는다.
  await s.type(last);
  await s.take();
  assert.ok([...(await s.results()).values()].every(r => r.result === 'chosen'));
});

test('이미 같은 글이면 고치기 전 글이 달라도 묻지 않고, 줄바꿈과 빈 칸의 표기 차이도 겹침으로 보지 않는다', async t => {
  const s = await setup(t, { question: { content: '첫 줄\r\n둘째 줄' } });
  await s.send({ kind: 'question.update', projectId: P, questionId: Q, base: { memo: null, status: null, limit: null, materialIds: null },
    next: { memo: '핸드폰 메모', memoRich: null, status: 'revise', limit: { unit: 'chars', min: 0, max: 700, enc: 'utf8', nl: 1 }, materialIds: ['m1'] } });
  await s.answer('첫 줄\n둘째 줄', '첫 줄\n고친 줄');
  await s.send({ kind: 'project.update', projectId: P, base: { role: '예전 값' }, next: { role: '제빵' } });
  await s.take();
  assert.deepEqual([...(await s.results()).values()].map(r => r.result), ['applied', 'applied', 'applied']);
  const q = (await s.project()).questions[0];
  assert.deepEqual([q.content, q.memo, q.status, q.limit.max, q.materialIds], ['첫 줄\n고친 줄', '핸드폰 메모', 'revise', 700, ['m1']]);
});

test('한 번에 온 여러 칸은 칸마다 견주어 겹친 칸만 묻고, 지원서 전체는 보관본에 남긴다', async t => {
  const s = await setup(t);
  const p = await s.project();
  await s.projectStore.updateProject(P, { ...p, role: 'PC에서 바꾼 직무' });
  const note = await s.send({ kind: 'project.update', projectId: P, base: { role: '제빵', deadline: '', pinned: false },
    next: { role: '핸드폰에서 바꾼 직무', deadline: '2027-01-31T18:00', pinned: true } });
  await s.take();
  const now = await s.project();
  assert.deepEqual([now.role, now.deadline, now.pinned], ['PC에서 바꾼 직무', '2027-01-31T18:00', true]);
  // PC에서 보이지 않는 문항 단계가 서로 달라도 묻거나 알리지 않는다.
  await s.send({ kind: 'question.update', projectId: P, questionId: Q, base: { status: 'revise' }, next: { status: 'done' } });
  await s.take();
  const { asks, recent } = await s.phone.state();
  assert.deepEqual(recent.map(r => r.field), ['deadline']);
  assert.deepEqual(asks.map(a => [a.field, a.now, a.want]), [['role', 'PC에서 바꾼 직무', '핸드폰에서 바꾼 직무']]);
  const [version] = await s.projectStore.listProjectVersions(P);
  assert.equal(version.type, 'before-phone');
  await s.phone.choose({ id: note.id, field: 'role', use: 'phone', seen: 'PC에서 바꾼 직무' });
  assert.equal((await s.project()).role, '핸드폰에서 바꾼 직무');
  // 보관본으로 넣기 전 모습 전체를 되살릴 수 있다.
  const back = await s.projectStore.restoreVersion(P, version.id, (await s.project()).updatedAt);
  assert.deepEqual([back.role, back.deadline || ''], ['PC에서 바꾼 직무', '']);
});

test('제출한 지원서의 답변은 바꾸지 않고 핸드폰 글을 보관해 보여 준다', async t => {
  const s = await setup(t);
  await s.projectStore.updateProject(P, { ...await s.project(), status: 'submitted' });
  const note = await s.answer(FIRST, PHONE);
  await s.take();
  assert.equal(await s.content(), FIRST);
  const { asks: [ask] } = await s.phone.state();
  assert.deepEqual([ask.reason, ask.locked, ask.want], ['submitted', true, PHONE]);
  await assert.rejects(s.phone.choose({ id: note.id, field: 'content', use: 'phone', seen: FIRST }), { status: 409 });
  await s.projectStore.updateProject(P, { ...await s.project(), status: 'writing' });
  await s.phone.choose({ id: note.id, field: 'content', use: 'phone', seen: FIRST });
  assert.equal(await s.content(), PHONE);
});

test('PC에서 지운 문항이나 지원서로 온 글은 되살리지 않고 내용을 보여 준다', async t => {
  const s = await setup(t);
  const p = await s.project();
  await s.projectStore.updateProject(P, { ...p, questions: p.questions.slice(1) });
  const note = await s.answer(FIRST, PHONE);
  await s.send({ kind: 'question.update', projectId: P, questionId: Q, base: { status: 'draft' }, next: { status: 'done' } });
  await s.take();
  assert.deepEqual((await s.project()).questions.map(q => q.id), ['q2']);
  assert.ok((await s.past()).includes(PHONE));
  const { asks } = await s.phone.state();
  assert.deepEqual(asks.map(a => [a.reason, a.now, a.want]), [['gone', null, PHONE]]); // 상태만 바꾼 것은 묻지 않는다
  await s.phone.choose({ id: note.id, field: 'content', use: 'now' });
  await s.projectStore.deleteProject(P);
  await s.answer(FIRST, PHONE + ' 또.');
  await s.send({ kind: 'project.create', projectId: P, base: null, next: { id: P, name: '되살리면 안 됨', questions: [] } });
  await s.take();
  assert.equal(await s.project(), null);
  assert.deepEqual((await s.phone.state()).asks.map(a => a.want), [PHONE + ' 또.']);
});

test('소재와 스펙: 사진 줄이 빠지면 묻고, 나머지는 넣으며 넣기 전 값으로 되돌릴 수 있다', async t => {
  const s = await setup(t);
  const photo = '앞 글\n[[사진: 빵.png|50%]]\n뒷글', rich = { v: 1 };
  await s.lists.saveList('materials', { list: [{ id: 'm1', title: '빵집 이야기', notes: photo, notesRich: rich, tags: ['끈기'], situation: '상황' }] });
  const cut = await s.send({ kind: 'material.update', itemId: 'm1', base: { notes: photo }, next: { notes: '앞 글\n뒷글', notesRich: null } });
  const tag = await s.send({ kind: 'material.update', itemId: 'm1', base: { tags: ['끈기'], situation: '상황', situationRich: null },
    next: { tags: ['끈기', '빵'], situation: '고친 상황', situationRich: null } });
  await s.send({ kind: 'spec.create', itemId: 's1', base: null, next: { id: 's1', kind: 'lang', name: '고양이어 능력시험', score: '3급' } });
  await s.send({ kind: 'spec.create', itemId: 's1', base: null, next: { id: 's1', name: '덮으면 안 됨' } });
  await s.take();
  let [m] = await s.lists.readList('materials');
  assert.deepEqual([m.notes, m.notesRich, m.tags, m.situation], [photo, rich, ['끈기', '빵'], '고친 상황']);
  assert.deepEqual((await s.lists.readList('specs')).map(x => x.name), ['고양이어 능력시험']);
  const { asks, recent } = await s.phone.state();
  assert.deepEqual(asks.map(a => [a.id, a.reason]), [[cut.id, 'photo']]);
  assert.deepEqual(recent.filter(r => r.id === tag.id).map(r => [r.field, r.now, r.want, r.undo]),
    [['tags', ['끈기'], ['끈기', '빵'], true], ['situation', '상황', '고친 상황', true]]);
  for (const field of ['tags', 'situation']) await s.phone.undo({ id: tag.id, field });
  [m] = await s.lists.readList('materials');
  assert.deepEqual([m.tags, m.situation], [['끈기'], '상황']);
  await assert.rejects(s.phone.undo({ id: tag.id, field: 'tags' }), { status: 409 });
  assert.equal(await s.take(s.open().phone), 0); // 되돌린 글을 다시 넣지 않는다
});

test('되돌리기: 답변은 넣기 전으로 돌아가고, 그 뒤에 새로 쓴 글이 있으면 되돌리지 않는다', async t => {
  const s = await setup(t);
  const note = await s.answer(FIRST, PHONE);
  await s.take();
  await s.phone.undo({ id: note.id, field: 'content' });
  assert.equal(await s.content(), FIRST);
  assert.ok((await s.past()).includes(PHONE));
  const again = await s.answer(FIRST, PHONE);
  await s.take();
  await s.type(PC);
  await assert.rejects(s.phone.undo({ id: again.id, field: 'content' }), { status: 409 });
  assert.equal(await s.content(), PC);
});

test('다른 폴더, 모르는 형식, 덜 받은 파일은 건드리지 않고 처리한 것으로 적지 않는다', async t => {
  const s = await setup(t), before = await s.project();
  await s.answer(FIRST, PHONE, { folderId: 'other' });
  await s.answer(FIRST, PHONE, { version: 2 });
  await s.answer(FIRST, PHONE, { kind: 'question.delete' });
  await s.answer(FIRST, 7);
  await s.send({ kind: 'project.update', projectId: P, base: { questions: [] }, next: { questions: [] } });
  await s.send({ kind: 'project.update', projectId: '../밖', base: { name: '' }, next: { name: '' } });
  await s.answer(FIRST, PHONE, { id: 'c'.repeat(24) });
  await s.send({ ...{ kind: 'question.content', projectId: P, questionId: Q }, base: FIRST, next: '번호가 같은 다른 글', id: 'c'.repeat(24) }, 'copy.json');
  const partial = path.join(s.box, `note-1800000000099-${'b'.repeat(24)}.json`);
  const whole = JSON.stringify({ app: 'Jasoseorab', version: 1, folderId: FOLDER, id: 'b'.repeat(24), after: null, at: 1, kind: 'question.content', projectId: P, questionId: Q, base: FIRST, next: PHONE });
  await fs.writeFile(partial, whole.slice(0, 80));
  const files = (await fs.readdir(s.box)).sort();
  assert.equal(await s.take(), 0);
  assert.deepEqual(await s.project(), before);
  assert.equal((await s.results()).size, 0);
  assert.equal((await s.phone.state()).unread, 7);
  // 마저 받으면 그때 넣는다. 핸드폰이 만든 파일은 그대로 있다.
  await fs.writeFile(partial, whole);
  assert.equal(await s.take(), 1);
  assert.equal(await s.content(), PHONE);
  assert.deepEqual((await fs.readdir(s.box)).sort(), files);
});

test('넣지 못한 글 하나가 다른 글을 막지 않고, 다음에 다시 넣는다', async t => {
  const s = await setup(t);
  await fs.writeFile(path.join(s.dirs.projects, 'broken.json'), '{');
  await s.send({ kind: 'question.content', projectId: 'broken', questionId: Q, base: '', next: '나중에 들어갈 글' });
  await s.answer(FIRST, PHONE);
  assert.equal(await s.take(), 1);
  assert.equal(await s.content(), PHONE);
  await s.take();
  assert.equal(s.logs.filter(l => String(l).includes('넣지 못함')).length, 1);
  await fs.writeFile(path.join(s.dirs.projects, 'broken.json'), JSON.stringify({ id: 'broken', questions: [{ id: Q, content: '' }], updatedAt: 1 }));
  assert.equal(await s.take(), 1);
  assert.equal((await s.projectStore.readProject('broken')).questions[0].content, '나중에 들어갈 글');
});

test('열려 있던 창의 저장: 손대지 않은 칸은 핸드폰 글을 살리고, 창에서 고친 칸은 창의 글을 두고 묻는다', async t => {
  const s = await setup(t);
  const window = structuredClone(await s.project());
  await s.answer(FIRST, PHONE);
  await s.send({ kind: 'question.content', projectId: P, questionId: 'q2', base: '둘째 답변', next: '핸드폰에서 고친 둘째' });
  await s.send({ kind: 'question.create', projectId: P, questionId: 'q3', base: null, next: { id: 'q3', title: '새 문항', content: '새 답변' } });
  await s.send({ kind: 'project.update', projectId: P, base: { memo: '' }, next: { memo: '핸드폰 메모', memoRich: null } });
  await s.take();
  window.questions[1].content = '창에서 고친 둘째';
  const old = window.updatedAt, saved = await s.phone.rebaseProject(window, 'w1');
  saved((await s.projectStore.updateProject(P, window)).updatedAt);
  const now = await s.project();
  assert.deepEqual(now.questions.map(q => q.content), [PHONE, '창에서 고친 둘째', '새 답변']);
  assert.equal(now.memo, '핸드폰 메모');
  assert.deepEqual((await s.phone.state()).asks.map(a => [a.now, a.want]), [['창에서 고친 둘째', '핸드폰에서 고친 둘째']]);
  // 합친 모습을 다시 불러오기 전에 같은 창이 이어서 저장해도 핸드폰 글과 창의 글이 모두 남는다. 다른 창은 충돌 안내로 간다.
  const next = { ...structuredClone(window), updatedAt: old, questions: structuredClone(window.questions.slice(0, 2)), memo: '' };
  next.questions[0].content = FIRST;
  next.questions[1].content = '창에서 또 고친 둘째';
  assert.equal(await s.phone.rebaseProject(structuredClone(next), 'w2'), null);
  assert.ok(await s.phone.rebaseProject(next, 'w1'));
  assert.deepEqual([next.questions.map(q => q.content), next.memo], [[PHONE, '창에서 또 고친 둘째', '새 답변'], '핸드폰 메모']);
});

test('열려 있던 창의 저장: 사이에 다른 창의 저장이 섞였으면 원래의 충돌 안내로 넘긴다', async t => {
  const s = await setup(t);
  const window = structuredClone(await s.project());
  await s.answer(FIRST, PHONE);
  await s.take();
  await s.type(PC);
  assert.equal(await s.phone.rebaseProject(window, 'w1'), null);
  await assert.rejects(s.projectStore.updateProject(P, window), { status: 409 });
  assert.equal(await s.content(), PC);
});

test('열려 있던 창의 목록 저장도 핸드폰에서 고친 소재를 덮지 않는다', async t => {
  const s = await setup(t);
  const { version } = await s.lists.saveList('materials', { list: [{ id: 'm1', title: '하나', notes: '처음' }, { id: 'm2', title: '둘', notes: '그대로' }] });
  const window = { base: version, list: structuredClone(await s.lists.readList('materials')) };
  await s.send({ kind: 'material.update', itemId: 'm1', base: { notes: '처음', title: '하나' }, next: { notes: '핸드폰 메모', title: '핸드폰 제목' } });
  await s.send({ kind: 'material.create', itemId: 'm3', base: null, next: { id: 'm3', title: '핸드폰에서 만든 소재' } });
  await s.take();
  window.list[0].title = '창 제목';
  window.list[1].notes = '창에서 고침';
  assert.ok(await s.phone.rebaseList('materials', window, 'w1'));
  await s.lists.saveList('materials', window);
  const list = await s.lists.readList('materials');
  assert.deepEqual(list.map(m => [m.id, m.title, m.notes]), [['m3', '핸드폰에서 만든 소재', undefined], ['m1', '창 제목', '핸드폰 메모'], ['m2', '둘', '창에서 고침']]);
  assert.deepEqual((await s.phone.state()).asks.map(a => [a.field, a.now, a.want]), [['title', '창 제목', '핸드폰 제목']]);
});

test('안드로이드판이 실제로 만든 파일을 모두 넣으면 핸드폰이 기대하는 모습이 된다', async t => {
  const sample = require('../test-support/phone-notes.json'), s = await setup(t);
  await s.projectStore.deleteProject(P);
  for (const p of sample.projects) await fs.writeFile(path.join(s.dirs.projects, p.id + '.json'), JSON.stringify(p));
  for (const [name, note] of Object.entries(sample.files)) await fs.writeFile(path.join(s.box, name), JSON.stringify(note));
  await s.take();
  const plain = (k, v) => ['updatedAt', 'createdAt'].includes(k) ? undefined : v;
  const sorted = list => JSON.parse(JSON.stringify([...list].sort((a, b) => a.id < b.id ? -1 : 1), plain));
  assert.deepEqual(sorted(await s.projectStore.listProjects()), sorted(sample.expected.projects));
  for (const k of ['materials', 'specs']) assert.deepEqual(sorted(await s.lists.readList(k)), sorted(sample.expected[k]));
  assert.deepEqual([(await s.phone.state()).asks.length, (await s.results()).size], [0, Object.keys(sample.files).length]);
});

test('서버: 연동한 뒤에만 핸드폰 글을 넣고, 열려 있던 창의 저장과 고르기까지 이어진다. 핸드폰 폴더는 건드리지 않는다', async t => {
  const { api, dataDir } = await require('../test-support/server').startServer(t);
  const drive = path.join(path.dirname(dataDir), 'Drive'), box = path.join(drive, MAILBOX);
  await fs.mkdir(box, { recursive: true });
  const made = await api('POST', '/projects', { name: '구름빵집', questions: [{ title: '하나', content: FIRST }, { title: '둘', content: '둘째 답변' }] });
  const route = '/projects/' + made.id, [q1, q2] = made.questions;
  let n = 0;
  const send = async (folderId, q, base, next) => {
    const id = (++n).toString(16).padStart(24, '0');
    await fs.writeFile(path.join(box, `note-${1_800_000_000_000 + n}-${id}.json`), JSON.stringify({ app: 'Jasoseorab', version: 1, folderId, id,
      device: 'd'.repeat(12), after: null, at: 1_800_000_000_000 + n, kind: 'question.content', projectId: made.id, questionId: q.id, base, next }));
    return id;
  };
  await fs.mkdir(path.join(path.dirname(dataDir), MAILBOX)); // 연동하지 않은 폴더 옆은 보지 않는다
  assert.deepEqual((await api('GET', '/phone')).asks, []);
  const { preview } = await api('POST', '/sync/preview', { path: drive });
  await api('POST', '/sync/connect', { path: drive, preview, use: 'here' });
  const { folderId } = await api('GET', '/sync');

  const open = await api('GET', route); // 열려 있는 창이 본 지원서
  await send(folderId, q1, FIRST, PHONE);
  const conflict = await send(folderId, q2, '둘째 답변', '핸드폰에서 고친 둘째');
  assert.equal((await api('GET', '/projects'))[0].questions[0].content, PHONE);

  // 그날 처음 넣기 전의 글 한 벌이 이 컴퓨터에 남는다.
  const backups = path.join(path.dirname(dataDir), 'data-backups');
  const copies = async () => (await fs.readdir(backups)).filter(f => f.includes('phone'));
  const [copy] = await copies();
  assert.match(copy, /^before-phone-/);
  assert.equal(JSON.parse(await fs.readFile(path.join(backups, copy, 'projects', made.id + '.json'), 'utf8')).questions[0].content, FIRST);

  open.questions[1].content = '창에서 고친 둘째';
  await assert.rejects(api('PUT', route, open), { status: 409 }); // 이 기능을 모르는 옛 창은 원래의 충돌 안내를 받는다
  const saved = await api('PUT', route, { ...open, _window: 'w1' });
  assert.equal(saved._merged, true);
  const now = await api('GET', route);
  assert.deepEqual(now.questions.map(q => q.content), [PHONE, '창에서 고친 둘째']);
  assert.ok(!('_window' in now) && !('_merged' in now));

  const { asks: [ask] } = await api('GET', '/phone');
  assert.deepEqual([ask.id, ask.now, ask.want], [conflict, '창에서 고친 둘째', '핸드폰에서 고친 둘째']);
  const after = await api('POST', '/phone/choose', { id: ask.id, field: 'content', use: 'phone', seen: ask.now });
  assert.deepEqual(after.asks, []);
  assert.equal((await api('GET', route)).questions[1].content, '핸드폰에서 고친 둘째');
  assert.ok((await api('GET', `${route}/history/${q2.id}`)).some(h => h.content === '창에서 고친 둘째'));
  assert.equal((await fs.readdir(box)).length, n);
  // 연동을 끊어도 넣은 글과 기록이 이 컴퓨터에 함께 남는다. 그 뒤에 온 글은 넣지 않는다.
  await api('POST', '/sync/disconnect', {});
  await send(folderId, q1, PHONE, '끊은 뒤에 온 글');
  assert.deepEqual((await api('GET', '/projects'))[0].questions.map(q => q.content), [PHONE, '핸드폰에서 고친 둘째']);
  assert.ok((await fs.readdir(path.join(dataDir, 'history', 'phone-notes'))).length);
});
