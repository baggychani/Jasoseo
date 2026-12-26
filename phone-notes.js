'use strict';

// 핸드폰에서 고친 글을 이 폴더의 원본에 넣는다.
// 핸드폰은 원본을 읽기만 하고, 고친 내용은 연동 폴더 옆의 Jasoseorab-Phone에 매번 새 파일로 남긴다.
// PC는 그 폴더에 아무것도 쓰거나 지우지 않는다. 처리한 번호와 결과는 history/phone-notes/에 덧붙인다.
//
// 지키는 것
// - 핸드폰이 고치기 시작할 때 본 값(base)이 지금 값과 같을 때만 바꾼다. 다르면 지금 값을 두고 핸드폰 값을 보관해 사용자에게 묻는다.
// - 넣기 전 값 → 원본 → 처리 결과 순서로 쓴다. 도중에 꺼져 다시 읽어도 글이 사라지거나 두 번 들어가지 않는다.
// - 핸드폰에서 버린 글은 핸드폰이 본 뒤로 PC에서 바뀌지 않았을 때만 휴지통으로 옮긴다. 완전히 지우지는 않는다.
// - 알 수 없는 형식이나 다른 폴더의 파일은 처리한 것으로 표시하지 않고 그대로 둔다.
const fsp = require('node:fs/promises');
const path = require('node:path');
const JasoWriting = require('./public/writing');
const JasoDeadline = require('./public/deadline');
const NoteEditor = require('./public/note-editor');
const { ID_RE, httpError } = require('./data-files');

const MAILBOX = 'Jasoseorab-Phone';
const MAX_BYTES = 8 * 1024 * 1024;
const DAY = 24 * 60 * 60 * 1000; // 앞 파일이 하루가 지나도 오지 않으면 더 기다리지 않는다
const NOTE_ID = /^[A-Za-z0-9_-]{8,64}$/;

const text = v => typeof v === 'string';
const plain = v => !!v && typeof v === 'object' && !Array.isArray(v);
const strings = v => Array.isArray(v) && v.every(text);
const ids = v => strings(v) && v.every(id => ID_RE.test(id));
const fields = (names, rest) => ({ ...Object.fromEntries(names.split(' ').map(name => [name, text])), ...rest });
const FIELDS = {
  project: fields('name role deadline url memo status', { pinned: v => typeof v === 'boolean', defaultLimit: plain }),
  question: fields('title prompt content memo status', { limit: plain, materialIds: ids }),
  material: fields('title period role situation action result lesson notes', { tags: strings }),
  spec: fields('kind name language grade major2 minor score issuer number date end expires hours notes'),
};
// 서식은 글과 짝으로 다닌다. 글이 원본이고, 서식만 따로 묻지 않는다.
const RICH = {
  project: ['memo'], question: ['memo'], material: ['situation', 'action', 'result', 'lesson', 'notes'], spec: ['notes'],
};
const richOf = (type, field) => RICH[type].includes(field) ? field + 'Rich' : null;
const LISTS = { material: 'materials', spec: 'specs' };
const LOCKED = ['title', 'prompt', 'content', 'limit']; // 제출한 지원서에서는 화면에서도 바꾸지 못하는 칸
// 겹치면 묻지 않고 PC의 것을 두는 칸. 고정 표시와, PC 화면에서 없앤 문항별 작성 단계다.
const quiet = (type, field) => field === 'pinned' || (type === 'question' && field === 'status');
const LIMIT = { unit: 'bytes', min: 0, max: 1000, enc: 'utf8', nl: 1 };
const EMPTY = {
  project: { status: 'writing', defaultLimit: LIMIT, pinned: false }, question: { status: 'draft', limit: LIMIT, materialIds: [] },
  material: { tags: [] }, spec: {},
};
const emptyOf = (type, field) => structuredClone(EMPTY[type][field] ?? '');

function canon(v) {
  if (text(v)) return v.replace(/\r\n?/g, '\n');
  if (Array.isArray(v)) return v.map(canon);
  if (plain(v)) return Object.fromEntries(Object.keys(v).sort().filter(k => v[k] !== undefined).map(k => [k, canon(v[k])]));
  return v;
}
const blank = v => v === undefined || v === null || v === '' || v === false || (Array.isArray(v) && !v.length);
const equal = (a, b) => (blank(a) && blank(b)) || JSON.stringify(canon(a)) === JSON.stringify(canon(b));
// 저장된 파일에 없는 칸은 화면이 채우는 기본값과 같은 것으로 본다.
function same(type, field, a, b) {
  const base = EMPTY[type][field];
  const fill = v => plain(base) ? { ...base, ...(v || {}) } : v ?? base;
  return equal(fill(a), fill(b));
}

// 받아들일 수 없는 형식이면 null
function parse(raw) {
  if (raw?.app !== 'Jasoseorab' || raw.version !== 1 || !NOTE_ID.test(raw.id) || !text(raw.kind)) return null;
  if (raw.after != null && !NOTE_ID.test(raw.after)) return null;
  const [type, what, extra] = raw.kind.split('.');
  if (!Object.hasOwn(FIELDS, type) || extra !== undefined) return null;
  const note = { id: raw.id, kind: raw.kind, type, after: raw.after || null, at: Number.isFinite(raw.at) ? raw.at : 0 };
  for (const key of type === 'question' ? ['projectId', 'questionId'] : type === 'project' ? ['projectId'] : ['itemId']) {
    if (!text(raw[key]) || !ID_RE.test(raw[key])) return null;
    note[key] = raw[key];
  }
  const known = FIELDS[type];
  // 버린 글(base)과 새로 만들거나 되살릴 글(next)은 한 벌이 통째로 온다.
  const whole = { create: 'next', restore: 'next', trash: 'base' }[what];
  if (whole) {
    if (!plain(raw[whole]) || (what === 'restore' && type === 'question')) return null;
    const item = structuredClone(raw[whole]);
    if (Object.keys(item).some(k => Object.hasOwn(known, k) && !blank(item[k]) && !known[k](item[k]))) return null;
    if (type === 'project') {
      item.questions ??= [];
      if (!Array.isArray(item.questions) || item.questions.some(q => !plain(q) || !text(q.id) || !ID_RE.test(q.id))) return null;
    }
    return { ...note, [what]: true, [whole]: item };
  }
  // 핸드폰에서 고른 글: base는 고를 때 보인 PC 글, next는 핸드폰 글이다. of는 그 글을 보낸 번호다.
  if (what === 'choose') {
    const { field, use } = raw, value = raw.next ?? emptyOf(type, field), rich = plain(raw.rich) ? structuredClone(raw.rich) : null;
    if (!text(field) || !Object.hasOwn(known, field) || !['phone', 'now'].includes(use) || !known[field](value)) return null;
    return { ...note, choose: true, field, use, of: text(raw.of) ? raw.of : null, seen: structuredClone(raw.base ?? null),
      next: { [field]: structuredClone(value), ...(richOf(type, field) && rich && { [richOf(type, field)]: rich }) } };
  }
  let { base, next } = raw;
  if (raw.kind === 'question.content') { base = { content: base }; next = { content: next }; }
  else if (what !== 'update') return null;
  if (!plain(base) || !plain(next) || !Object.keys(next).length) return null;
  base = structuredClone(base); next = structuredClone(next);
  for (const k of Object.keys(next)) {
    const word = k.endsWith('Rich') ? k.slice(0, -4) : '';
    if (RICH[type].includes(word)) {
      if (!Object.hasOwn(next, word) || (next[k] !== null && !plain(next[k]))) return null;
      continue;
    }
    if (!Object.hasOwn(known, k)) return null;
    if (next[k] === null) next[k] = emptyOf(type, k); // 핸드폰은 없는 칸을 null로 적는다
    if (!known[k](next[k])) return null;
  }
  return { ...note, base, next };
}

// 핸드폰이 마지막으로 본 뒤 PC에서 바뀌지 않았는지. 새로 달린 첨삭 메모나 새 문항도 바뀐 것으로 본다.
function untouched(type, now, base) {
  const added = (a, b) => (a || []).some(x => !(b || []).some(y => y.id === x.id));
  if (Object.keys(FIELDS[type]).some(f => !quiet(type, f) && !same(type, f, now[f], base[f]))) return false;
  if (type === 'question') return !added(now.comments, base.comments);
  return type !== 'project' || (!added(now.questions, base.questions) &&
    (now.questions || []).every(q => untouched('question', q, base.questions.find(x => x.id === q.id))));
}

function createPhoneNotes({ root, dirs, projectStore, lists, trash, log }) {
  const mailbox = path.join(path.dirname(root), MAILBOX);
  const resultsDir = path.join(dirs.history, 'phone-notes');
  const beforeDir = path.join(resultsDir, 'before');

  // ---------- 기록 파일 ----------
  // 둘 다 한 줄에 하나씩 덧붙이고 고쳐 쓰지 않는다. 번호가 같으면 마지막 줄을 쓴다.
  // YYYY-MM.jsonl: 처리 결과. 핸드폰도 읽는다. result는 applied(넣음) | kept(keep에 적은 칸은 고르기를 기다림) | chosen(골랐음)
  // before/YYYY-MM.jsonl: 넣기 전 값. 되돌릴 때 쓴다.
  const cache = new Map();
  async function rows(dir) {
    let names;
    try { names = (await fsp.readdir(dir)).filter(n => /^\d{4}-\d{2}\.jsonl$/.test(n)).sort(); }
    catch (e) { if (e.code === 'ENOENT') return new Map(); throw e; }
    const all = new Map();
    for (const name of names) {
      const file = path.join(dir, name), s = await fsp.stat(file), key = s.size + ':' + s.mtimeMs;
      if (cache.get(file)?.key !== key) {
        const list = [];
        for (const line of (await fsp.readFile(file, 'utf8')).split('\n')) {
          if (!line.trim()) continue;
          try { const row = JSON.parse(line); if (text(row?.id)) list.push(row); } catch { /* 쓰다가 끊긴 줄. 그 글은 다시 확인한다. */ }
        }
        cache.set(file, { key, list });
      }
      for (const row of cache.get(file).list) { all.delete(row.id); all.set(row.id, row); }
    }
    return all;
  }
  async function append(dir, row) {
    const day = new Date(row.t), file = path.join(dir, `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, '0')}.jsonl`);
    await fsp.mkdir(dir, { recursive: true });
    const handle = await fsp.open(file, 'a+');
    try {
      const { size } = await handle.stat(), last = Buffer.alloc(1);
      if (size) await handle.read(last, 0, 1, size - 1);
      // 이전 쓰기가 줄 중간에 끊겼어도 다음 기록이 깨진 줄에 붙지 않게 한다.
      await handle.appendFile((size && last[0] !== 10 ? '\n' : '') + JSON.stringify(row) + '\n', 'utf8');
      await handle.sync();
    } finally { await handle.close(); }
  }
  const results = () => rows(resultsDir);
  // 시계가 되돌아가도 앞선 기록보다 이른 시각을 적지 않아 순서가 뒤바뀌지 않는다.
  const nextTime = known => [...known.values()].reduce((m, r) => Math.max(m, (r.t || 0) + 1), Date.now());
  async function record(known, row) {
    row = { ...row, t: nextTime(known) };
    await append(resultsDir, row);
    known.delete(row.id);
    known.set(row.id, row);
  }
  async function keepBefore(id, changes) {
    if ((await rows(beforeDir)).has(id)) return; // 도중에 꺼졌다가 다시 넣는 중
    await append(beforeDir, { id, t: Date.now(), changes });
  }
  const where = ({ projectId, questionId, itemId }) => ({ projectId, questionId, itemId });

  // ---------- 핸드폰이 남긴 파일 읽기 ----------
  // 드라이브에서 내려받느라 오래 걸릴 수 있으므로 저장 대기열 밖에서 부른다.
  const seen = new Map();
  let unread = [];
  async function read(folderId) {
    let names;
    try { names = (await fsp.readdir(mailbox)).filter(n => /\.json$/i.test(n)); }
    catch (e) { if (['ENOENT', 'ENOTDIR'].includes(e.code)) { unread = []; return []; } throw e; }
    const known = await results(), byId = new Map(), bad = [];
    for (const name of [...seen.keys()]) if (!names.includes(name)) seen.delete(name);
    for (const name of names) {
      const id = /^note-\d+-([A-Za-z0-9_-]{8,64})\.json$/.exec(name)?.[1];
      if (id && known.has(id)) { seen.delete(name); continue; }
      const file = path.join(mailbox, name);
      let entry = seen.get(name);
      try {
        const s = await fsp.stat(file), key = s.size + ':' + s.mtimeMs;
        if (entry?.key !== key) {
          if (!s.isFile() || s.size > MAX_BYTES) throw new Error('크기나 종류가 맞지 않음');
          entry = { key, mtime: s.mtimeMs, raw: JSON.parse((await fsp.readFile(file, 'utf8')).replace(/^\uFEFF/, '')) };
          seen.set(name, entry);
        }
      } catch (e) {
        if (e.code === 'ENOENT') continue;
        seen.delete(name); // 아직 덜 받은 파일일 수 있어 다음에 다시 읽는다
        bad.push(name);
        continue;
      }
      if (!folderId || entry.raw?.folderId !== folderId) continue; // 다른 자료 폴더에서 온 글
      const note = parse(entry.raw);
      if (!note) { bad.push(name); continue; }
      if (known.has(note.id)) continue;
      const twin = byId.get(note.id);
      // 드라이브가 같은 파일을 두 벌로 보여 줄 수 있다. 내용이 다르면 어느 쪽도 고르지 않는다.
      if (twin) { if (!equal(twin.raw, entry.raw)) { twin.clash = true; bad.push(name); } continue; }
      byId.set(note.id, { ...note, raw: entry.raw, mtime: entry.mtime });
    }
    unread = bad;
    return [...byId.values()].filter(n => !n.clash).sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : 1));
  }

  // ---------- 원본에 넣기 ----------
  // change = { field, before, after, richBefore, richAfter }
  function change(type, item, field, values) {
    const rich = richOf(type, field);
    return { field, before: structuredClone(item[field] ?? null), after: values[field],
      ...(rich && { richBefore: structuredClone(item[rich] ?? null), richAfter: values[rich] ?? null }) };
  }
  // 글이 바뀌면 옛 서식은 맞지 않는다. 함께 온 서식을 쓰고, 없으면 비운다.
  function put(type, item, { field, after, richAfter }) {
    if (field === 'content') {
      item.content = String(item.content || '');
      JasoWriting.moveComments(item, after || '');
      JasoWriting.setAnswer(item, after || '');
      return;
    }
    if (after === null) delete item[field]; else item[field] = structuredClone(after);
    const rich = richOf(type, field);
    if (rich && (richAfter || item[rich])) item[rich] = structuredClone(richAfter ?? null);
  }
  const embedsGone = (type, field, now, next) => type === 'material' && !!richOf(type, field) &&
    NoteEditor.embedNames(now || '').some(name => !NoteEditor.embedNames(next).includes(name));

  // 핸드폰 값을 넣을 칸과 사용자에게 물어볼 칸을 나눈다.
  function sort(type, now, { base, next }, locked) {
    const set = [], keep = [];
    let reason = '';
    for (const field of Object.keys(next)) {
      if (!Object.hasOwn(FIELDS[type], field)) continue; // 서식은 글과 함께 처리한다
      const rich = richOf(type, field), untouched = same(type, field, now[field], base[field]);
      if (same(type, field, now[field], next[field])) {
        if (rich && next[rich] && untouched && equal(now[rich], base[rich]) && !equal(now[rich], next[rich])) set.push(field);
        continue;
      }
      const why = !untouched ? 'both'
        : locked && LOCKED.includes(field) ? 'submitted'
        : embedsGone(type, field, now[field], next[field]) ? 'photo'
        : field === 'deadline' && !JasoDeadline.isValid(next[field]) ? 'invalid' : '';
      if (!why) set.push(field);
      else if (!quiet(type, field)) { keep.push(field); reason ||= why; }
    }
    return { set, keep, reason };
  }
  // 사용자가 고를 때까지 핸드폰 값을 그대로 들고 있는다.
  function outcome(note, keep, reason) {
    const want = {};
    for (const field of keep) {
      want[field] = note.next[field];
      const rich = richOf(note.type, field);
      if (rich && note.next[rich]) want[rich] = note.next[rich];
    }
    return keep.length ? { result: 'kept', keep, want, reason } : { result: 'applied' };
  }
  // 넣을 곳이 PC에서 지워졌다. 쓴 글이 있으면 보여 주고, 상태나 분량만 바꾼 것이면 기록만 한다.
  function gone(note) {
    const keep = Object.keys(note.next).filter(f => FIELDS[note.type][f] === text && !['status', 'kind', 'language'].includes(f) && note.next[f]?.trim());
    return keep.length ? { ...outcome(note, keep, 'gone'), title: note.next.title || note.next.name || '' } : { result: 'chosen', reason: 'gone' };
  }

  async function keepText(note, content, label) {
    if ((await projectStore.readHistory(note.projectId, note.questionId)).some(h => h.id === note.id)) return;
    await projectStore.addHistory(note.projectId, note.questionId, { id: note.id, type: 'phone', label, content });
  }
  // 문항 본문은 수정 기록에, 그 밖의 칸은 지원서 전체를 보관본에 남긴 뒤 저장한다.
  async function saveProject(id, prev, next, changes, archived) {
    await keepBefore(id, changes);
    if (changes.some(c => c.field !== 'content') && !archived?.has(prev.id)) {
      await projectStore.archiveProject(prev, 'before-phone', '핸드폰에서 고친 내용을 넣기 직전');
      archived?.add(prev.id);
    }
    return (await projectStore.updateProject(prev.id, next)).updatedAt;
  }
  async function saveItem(id, type, prev, item, changes) {
    const { list, version } = await lists.readListState(LISTS[type]), at = list.findIndex(x => x.id === prev.id);
    if (at < 0 || !equal(list[at], prev)) throw httpError(409, '그 사이 목록이 바뀌었어요. 다시 확인해 주세요.');
    await keepBefore(id, changes);
    item.updatedAt = Date.now();
    const saved = await lists.saveList(LISTS[type], { base: version, list: list.with(at, item) });
    return { from: version, to: saved.version };
  }
  const nameOf = item => item.title || item.name || '';
  const isTrashed = async (type, id) => LISTS[type] ? (await lists.readTrashList(LISTS[type])).findLast(x => x[type].id === id)
    : (await fsp.readdir(dirs.trash).catch(e => { if (e.code === 'ENOENT') return []; throw e; })).filter(n => n.startsWith(`project-${id}-`) && n.length === `project-${id}-`.length + 29).sort().at(-1);
  const opOf = note => ({ id: note.id, kind: note.kind, at: note.at, ...where(note) });

  async function makeProject({ projectId, next: { updatedAt, ...next } }) {
    if (next.deadline != null && !JasoDeadline.isValid(next.deadline)) next.deadline = '';
    await projectStore.updateProject(projectId, { ...next, id: projectId });
  }
  // PC에서 그 뒤에 고친 글이면 버리지 않고 핸드폰에 돌려준다(chosen · changed).
  async function trashProject(note, prev) {
    const { projectId: pid, questionId: qid, type, base } = note;
    if (type === 'project') {
      if (!untouched(type, prev, base)) return { result: 'chosen', reason: 'changed', title: prev.name };
      const key = await projectStore.deleteProject(pid);
      remember(pid, { ...opOf(note), from: prev.updatedAt, to: null, gone: prev, key });
      return { result: 'applied', title: prev.name };
    }
    const item = prev.questions.find(q => q.id === qid);
    if (!item) return { result: 'applied', existed: true, saved: prev.updatedAt };
    const reason = JasoWriting.isSubmitted(prev) ? 'submitted' : untouched(type, item, base) ? '' : 'changed';
    if (reason) return { result: 'chosen', reason, title: item.title };
    await projectStore.archiveProject(prev, 'before-phone', '핸드폰에서 문항을 빼기 직전');
    const { updatedAt } = await projectStore.updateProject(pid, { ...structuredClone(prev), questions: prev.questions.filter(q => q !== item) });
    remember(pid, { ...opOf(note), from: prev.updatedAt, to: updatedAt, gone: item });
    return { result: 'applied', title: item.title, saved: updatedAt };
  }
  // 핸드폰에서 버렸다가 되돌린 글. 휴지통에 있으면 그대로 꺼내고, 이미 비웠으면 핸드폰에 있던 글로 다시 만든다.
  async function restore(note) {
    const { type } = note, k = LISTS[type], found = await isTrashed(type, note.itemId || note.projectId);
    if (!found) {
      if (type === 'project') await makeProject(note);
      else await addItem(note);
    } else {
      const back = await trash.restoreItem(type, k ? lists.trashKey(k, found) : found);
      if (k) remember(k, { ...opOf(note), from: back.previousVersion, to: back.version, add: structuredClone(back[type]) });
    }
    return { result: 'applied', title: nameOf(note.next) };
  }

  async function applyProject(note, archived) {
    const { projectId: pid, questionId: qid, type } = note;
    const prev = await projectStore.readProject(pid);
    if (type === 'project' && note.create) {
      // 결과를 적기 전에 꺼졌다면 이미 만들어져 있다. PC에서 지운 지원서도 되살리지 않는다.
      if (prev || await isTrashed(type, pid)) return { result: 'applied', existed: true };
      await makeProject(note);
      return { result: 'applied' };
    }
    if (note.restore) return prev ? { result: 'applied', existed: true } : restore(note);
    if (note.trash) return prev ? trashProject(note, prev) : { result: 'applied', existed: true };
    if (!prev) return gone(note);
    const next = structuredClone(prev);
    if (type === 'question' && note.create) {
      if (next.questions.some(q => q.id === qid)) return { result: 'applied', existed: true };
      const add = { ...note.next, id: qid };
      next.questions.push(add);
      const { updatedAt } = await projectStore.updateProject(pid, next);
      remember(pid, { ...opOf(note), from: prev.updatedAt, to: updatedAt, add: structuredClone(add) });
      return { result: 'applied' };
    }
    const item = type === 'question' ? next.questions.find(q => q.id === qid) : next;
    if (!item) {
      if (note.next.content?.trim()) await keepText(note, note.next.content, '핸드폰에서 고친 글');
      return gone(note);
    }
    const { set, keep, reason } = sort(type, item, note, type === 'question' && JasoWriting.isSubmitted(next));
    if ([...set, ...keep].includes('content')) {
      const now = String(item.content || ''), history = await projectStore.readHistory(pid, qid);
      if (set.includes('content') && now.trim() && history.at(-1)?.content !== now && !history.some(h => h.id === note.id)) {
        await projectStore.addHistory(pid, qid, { type: 'guard', label: '핸드폰에서 고친 글을 넣기 직전', content: now });
      }
      await keepText(note, note.next.content, keep.includes('content') ? '핸드폰에서 고친 글 · 고르기 전' : '핸드폰에서 고친 글');
    }
    if (set.length) {
      const changes = set.map(field => change(type, item, field, note.next));
      for (const c of changes) put(type, item, c);
      remember(pid, { ...opOf(note), from: prev.updatedAt, to: await saveProject(note.id, prev, next, changes, archived), changes });
    }
    return outcome(note, keep, reason);
  }

  async function addItem(note) {
    const k = LISTS[note.type], { list, version } = await lists.readListState(k);
    const add = { createdAt: Date.now(), updatedAt: Date.now(), ...note.next, id: note.itemId };
    const saved = await lists.saveList(k, { base: version, list: [add, ...list] });
    remember(k, { ...opOf(note), from: version, to: saved.version, add: structuredClone(add) });
  }
  async function applyItem(note) {
    const { type, itemId } = note, k = LISTS[type], { list, version } = await lists.readListState(k);
    const prev = list.find(x => x.id === itemId);
    if (note.create) {
      if (prev || await isTrashed(type, itemId)) return { result: 'applied', existed: true };
      await addItem(note);
      return { result: 'applied' };
    }
    if (note.restore) return prev ? { result: 'applied', existed: true } : restore(note);
    if (note.trash) {
      if (!prev) return { result: 'applied', existed: true };
      if (!untouched(type, prev, note.base)) return { result: 'chosen', reason: 'changed', title: nameOf(prev) };
      const saved = await lists.saveList(k, { base: version, list: list.filter(x => x !== prev) });
      remember(k, { ...opOf(note), from: version, to: saved.version, gone: structuredClone(prev) });
      return { result: 'applied', title: nameOf(prev) };
    }
    if (!prev) return gone(note);
    const item = structuredClone(prev), { set, keep, reason } = sort(type, item, note, false);
    if (set.length) {
      const changes = set.map(field => change(type, item, field, note.next));
      for (const c of changes) put(type, item, c);
      remember(k, { ...opOf(note), ...await saveItem(note.id, type, prev, item, changes), changes });
    }
    return outcome(note, keep, reason);
  }

  const sameTarget = (a, b) => a.projectId === b.projectId && a.questionId === b.questionId && a.itemId === b.itemId &&
    a.kind.split('.')[0] === b.kind.split('.')[0];
  // 핸드폰이 같은 칸을 이어서 고쳤다면 마지막 글만 묻는다. 앞의 글은 수정 기록과 처리 기록에 남는다.
  async function replaceOlder(known, note) {
    if (!note.next || !note.base) return;
    for (const old of [...known.values()]) {
      if (old.result !== 'kept' || !sameTarget(old, note)) continue;
      const keep = old.keep.filter(f => !Object.hasOwn(note.next, f) || !same(note.type, f, old.want[f], note.base[f]));
      if (keep.length < old.keep.length) await record(known, { ...old, keep, result: keep.length ? 'kept' : 'chosen', use: 'newer' });
    }
  }

  // 휴지통으로 간 글에 남아 있던 물음은 더 묻지 않는다. 핸드폰 글은 처리 기록에 남는다.
  async function dropAsks(known, note) {
    for (const row of [...known.values()]) {
      if (row.result === 'kept' && (sameTarget(row, note) || (note.type !== 'question' && note.projectId && row.projectId === note.projectId))) {
        await record(known, { ...row, keep: [], result: 'chosen', use: 'trash' });
      }
    }
  }
  // 핸드폰에서 고른 글. PC 화면에서 고른 것과 똑같이 넣는다.
  // 그 사이 PC에서 다시 고쳤거나 제출했으면 넣지 않고(chosen) 계속 묻는다. PC에서 이미 골랐으면 나중에 고른 쪽을 따른다.
  async function applyChoice(known, note) {
    const { field, use, type, next } = note, kept = [...known.values()].filter(r => sameTarget(r, note) && r.want && Object.hasOwn(r.want, field));
    const row = kept.find(r => r.id === note.of) || kept.at(-1), at = await find(note), { item } = at;
    const asking = row?.result === 'kept' && row.keep.includes(field), settled = !!item && same(type, field, item[field], next[field]);
    if (use === 'phone' && !settled) {
      const reason = !item ? 'gone' : lockedNow(at, field) ? 'submitted' : !same(type, field, item[field], note.seen) ? 'changed'
        : field === 'deadline' && !JasoDeadline.isValid(next.deadline) ? 'invalid' : !asking && row && row.t > note.at ? 'late' : '';
      if (reason) return { result: 'chosen', reason };
      await usePhone(`${note.id}-${field}`, at, field, next);
    }
    if (asking) await picked(known, row, at, field, use);
    return { result: 'applied' };
  }

  // 저장 대기열 안에서, 이 컴퓨터가 폴더를 쓰는 중일 때만 부른다.
  const failed = new Set();
  async function apply(notes) {
    const known = await results(), archived = new Set();
    let left = notes.filter(n => !known.has(n.id)), count = 0;
    for (let moved = true; moved && left.length;) {
      moved = false;
      const later = [];
      for (const note of left) {
        if (note.after && !known.has(note.after) && Date.now() - note.mtime < DAY) { later.push(note); continue; }
        try {
          const result = note.choose ? await applyChoice(known, note) : LISTS[note.type] ? await applyItem(note) : await applyProject(note, archived);
          await replaceOlder(known, note);
          if (note.trash && result.result === 'applied') await dropAsks(known, note);
          await record(known, { ...opOf(note), ...result });
          moved = true; count++;
        } catch (e) {
          if (e.syncConflict || e.status === 423) throw e;
          // 이 글만 다음에 다시 넣는다. 이어서 고친 글도 그때까지 기다린다.
          if (!failed.has(note.id)) log('핸드폰에서 고친 글을 넣지 못함 · 다음에 다시', note.id, e.message);
          failed.add(note.id);
        }
      }
      left = later;
    }
    for (const row of (await open(known)).settled) await record(known, row);
    if (count) log(`핸드폰에서 고친 글 ${count}개를 확인함`);
    return count;
  }

  // ---------- 열린 창의 저장 ----------
  // 창이 열려 있는 동안 핸드폰 글이 들어오면 그 창은 이전 버전을 저장하려 한다. 그 사이에 바뀐 것이 핸드폰 글뿐이면,
  // 창에서 손대지 않은 칸은 핸드폰 글을 살리고, 창에서도 고친 칸은 창의 글을 두고 핸드폰 글을 물어본다.
  // 다른 창이나 다른 컴퓨터의 저장이 섞여 있으면 원래의 저장 충돌 안내로 넘어간다.
  // 창이 합친 모습을 다시 불러오기 전에 이어서 저장할 수 있으므로, 그 창이 한 저장도 함께 기억한다.
  const ops = new Map();
  function remember(key, op) {
    const list = ops.get(key) || [];
    list.push(op);
    if (list.length > 200) list.shift();
    ops.set(key, list);
  }
  function between(key, from, to, window) {
    const list = ops.get(key) || [], out = [];
    for (let i = list.findLastIndex(op => op.from === from); i >= 0 && i < list.length && list[i].from === from; i++) {
      if (list[i].window === undefined) out.push(list[i]);
      else if (list[i].window !== window) return null;
      from = list[i].to;
      if (from === to) return out;
    }
    return null;
  }
  async function rebaseChanges(type, op, item) {
    for (const c of op.changes) {
      const rich = richOf(type, c.field), formatOnly = same(type, c.field, c.before, c.after);
      if (item && same(type, c.field, item[c.field], c.after) && (!formatOnly || equal(item[rich], c.richAfter))) continue;
      if (item && same(type, c.field, item[c.field], c.before) && (!formatOnly || equal(item[rich], c.richBefore))) {
        put(type, item, c);
        continue;
      }
      if (formatOnly || quiet(type, c.field)) continue;
      const known = await results(), row = known.get(op.id), want = { ...row?.want, [c.field]: c.after };
      if (row?.keep?.includes(c.field)) continue; // 이미 묻고 있다
      if (rich && c.richAfter) want[rich] = c.richAfter;
      await record(known, { ...opOf(op), ...row, result: 'kept', reason: item ? 'both' : 'gone', keep: [...new Set([...(row?.keep || []), c.field])], want });
    }
  }
  // 핸드폰에서 버린 글을 열려 있던 창에서 고치고 있었다. 버리지 않고 핸드폰에 돌려준다.
  async function keepAlive(op) {
    const known = await results(), row = known.get(op.id);
    if (row) await record(known, { ...row, result: 'chosen', reason: 'changed' });
  }
  // 합칠 것이 있었으면 저장한 뒤 새 버전을 넘겨받을 함수를 돌려준다.
  async function rebaseProject(body, window) {
    let now = await projectStore.readProject(body.id);
    if (!now && Array.isArray(body.questions)) {
      const op = between(body.id, body.updatedAt, null, window)?.at(-1);
      if (!op || untouched('project', body, op.gone)) return null;
      now = (await trash.restoreItem('project', op.key)).project;
      remember(body.id, { from: null, to: now.updatedAt });
      await keepAlive(op);
    }
    if (!now || body.updatedAt === now.updatedAt || !Array.isArray(body.questions)) return null;
    const steps = between(body.id, body.updatedAt, now.updatedAt, window);
    if (!steps) return null;
    for (const op of steps) {
      const question = op.questionId && body.questions.find(q => q.id === op.questionId);
      if (op.gone && question) {
        if (untouched('question', question, op.gone)) body.questions = body.questions.filter(q => q !== question);
        else await keepAlive(op);
      }
      if (op.changes) await rebaseChanges(op.questionId ? 'question' : 'project', op, op.questionId ? question : body);
      else if (op.add && !question) body.questions.push(structuredClone(op.add));
    }
    body.updatedAt = now.updatedAt;
    return to => remember(body.id, { from: now.updatedAt, to, window });
  }
  async function rebaseList(k, body, window) {
    const { version } = await lists.readListState(k);
    if (!Array.isArray(body?.list) || typeof body.base !== 'string' || body.base === version) return null;
    const steps = between(k, body.base, version, window);
    if (!steps) return null;
    for (const op of steps) {
      const item = body.list.find(x => x.id === op.itemId), type = k === 'materials' ? 'material' : 'spec';
      if (op.gone && item) {
        if (untouched(type, item, op.gone)) body.list = body.list.filter(x => x !== item);
        else await keepAlive(op);
      }
      if (op.changes) await rebaseChanges(type, op, item);
      else if (op.add && !item) body.list.unshift(structuredClone(op.add));
    }
    body.base = version;
    return to => remember(k, { from: version, to, window });
  }

  // ---------- 고르기 · 되돌리기 ----------
  // once: 여러 글을 한꺼번에 볼 때 같은 파일을 거듭 읽지 않게 하는 임시 보관
  async function find(row, once = new Map()) {
    const type = row.kind.split('.')[0], key = LISTS[type] || row.projectId;
    if (!once.has(key)) once.set(key, await (LISTS[type] ? lists.readList(key) : projectStore.readProject(key)));
    if (LISTS[type]) return { type, item: once.get(key).find(x => x.id === row.itemId) };
    const project = once.get(key);
    const index = type === 'question' && project ? project.questions.findIndex(q => q.id === row.questionId) : -1;
    return { type, project, index, item: type === 'project' ? project : project?.questions[index] };
  }
  const lockedNow = ({ type, project }, field) => type === 'question' && !!project && JasoWriting.isSubmitted(project) && LOCKED.includes(field);

  // 화면이 어느 글인지 보여 줄 때 쓰는 이름과 위치
  const describe = (row, { type, project, index, item }) => ({
    id: row.id, at: row.at, type, ...where(row), project: project?.name || '', number: index >= 0 ? index + 1 : null,
    title: item?.title || (type === 'project' ? '' : item?.name) || row.title || '', limit: type === 'question' ? item?.limit : undefined,
  });
  async function open(known, once = new Map()) {
    const asks = [], settled = [];
    for (const row of known.values()) {
      if (row.result !== 'kept') continue;
      const at = await find(row, once), { type, project, item } = at;
      // PC에서 직접 같은 글로 고쳤다면 물을 것이 없다.
      const keep = row.keep.filter(f => !item || !same(type, f, item[f], row.want[f]));
      if (keep.length < row.keep.length) settled.push({ ...row, keep, result: keep.length ? 'kept' : 'chosen', use: 'same' });
      // PC에서 지웠던 글을 되살렸으면 두 글을 견주어 고른다.
      for (const field of keep) asks.push({
        ...describe(row, at), field, reason: !item ? 'gone' : row.reason === 'gone' ? 'both' : row.reason, locked: !!item && lockedNow(at, field),
        now: item ? item[field] ?? emptyOf(type, field) : null, nowAt: item?.updatedAt || project?.updatedAt || 0, want: row.want[field],
      });
    }
    return { asks, settled };
  }
  // recent: 최근 2주 동안 들어온 글과 고른 글. 들어온 글은 넣기 전 값, 고른 글은 고르지 않은 쪽까지 다시 볼 수 있다.
  async function state() {
    const once = new Map(), known = await results(), { asks, settled } = await open(known, once), before = await rows(beforeDir), recent = [];
    for (const row of [...known.values()].filter(r => r.t > Date.now() - 14 * DAY && !r.existed).slice(-30).reverse()) {
      const at = await find(row, once), base = { ...describe(row, at), t: row.t };
      const what = row.kind.split('.')[1];
      if (what === 'choose') continue; // 고른 글은 원래 글의 줄에 함께 보인다
      if (what === 'trash') { recent.push({ ...base, act: row.result === 'applied' ? row.undone ? 'returned' : 'trash' : 'stayed' }); continue; }
      if (what === 'restore') { recent.push({ ...base, act: 'restore' }); continue; }
      if (what === 'create') { if (row.result === 'applied') recent.push(base); continue; }
      for (const c of before.get(row.id)?.changes || []) {
        if (quiet(at.type, c.field) || row.keep?.includes(c.field) || row.picked?.[c.field] || row.undone?.includes(c.field)) continue;
        recent.push({ ...base, field: c.field, now: c.before ?? emptyOf(at.type, c.field), want: c.after,
          undo: !!at.item && !lockedNow(at, c.field) && same(at.type, c.field, at.item[c.field], c.after) });
      }
      for (const [field, { use, now }] of Object.entries(row.picked || {})) recent.push({ ...base, field, use, now, want: row.want[field] });
    }
    return { asks, recent, settle: settled.length > 0, unread: unread.length };
  }

  async function write(id, { type, project, index, item }, changes) {
    id += '-' + Date.now().toString(36); // 같은 글을 여러 번 고르거나 되돌려도 그때그때의 값을 남긴다
    const next = structuredClone(LISTS[type] ? item : project), to = type === 'question' ? next.questions[index] : next;
    for (const c of changes) put(type, to, c);
    if (LISTS[type]) await saveItem(id, type, item, next, changes);
    else await saveProject(id, project, next, changes);
  }

  async function usePhone(id, at, field, want) {
    const { type, project, item } = at;
    if (field === 'content' && String(item.content || '').trim()) {
      await projectStore.addHistory(project.id, item.id, { type: 'guard', label: '핸드폰 글로 바꾸기 직전', content: item.content });
    }
    await write(id, at, [change(type, item, field, want)]);
  }
  async function picked(known, row, { item }, field, use) {
    const keep = row.keep.filter(f => f !== field);
    await record(known, { ...row, keep, result: keep.length ? 'kept' : 'chosen',
      picked: { ...row.picked, [field]: { use, now: item ? item[field] ?? null : null } } });
  }

  // seen: 화면에 보여 준 지금 값. 그 사이 바뀌었으면 넣지 않고 다시 보여 준다.
  async function choose({ id, field, use, seen }) {
    if (!['phone', 'now'].includes(use)) throw httpError(400, '둘 중 하나를 골라 주세요.');
    const known = await results(), row = known.get(id);
    if (row?.result !== 'kept' || !row.keep.includes(field)) throw httpError(409, '이미 고른 글이에요.');
    const at = await find(row), { type, item } = at;
    if (item && !same(type, field, item[field], seen)) throw httpError(409, '그 사이 PC의 글이 바뀌었어요. 다시 보고 골라 주세요.');
    if (use === 'phone') {
      if (!item) throw httpError(409, 'PC에서 지운 글이라 넣을 곳이 없어요. 휴지통에서 되살린 뒤 다시 골라 주세요.');
      if (lockedNow(at, field)) throw httpError(409, '제출한 지원서예요. 상태를 ‘작성 중’으로 바꾼 뒤 다시 골라 주세요.');
      if (field === 'deadline' && !JasoDeadline.isValid(row.want.deadline)) throw httpError(409, '마감 날짜가 올바르지 않아 넣을 수 없어요.');
      await usePhone(`${id}-${field}`, at, field, row.want);
    }
    await picked(known, row, at, field, use);
  }

  // 핸드폰 글을 넣기 전으로 되돌린다. 그 뒤에 다시 고쳤으면 새로 쓴 글을 지키려고 되돌리지 않는다.
  async function undo({ id, field }) {
    const known = await results(), row = known.get(id), c = (await rows(beforeDir)).get(id)?.changes.find(x => x.field === field);
    if (!row || !c || row.keep?.includes(field) || row.undone?.includes(field)) throw httpError(409, '이미 되돌렸거나 되돌릴 기록이 없어요.');
    const at = await find(row), { type, item } = at;
    if (!item) throw httpError(409, 'PC에서 지운 글이라 되돌릴 수 없어요.');
    if (lockedNow(at, field)) throw httpError(409, '제출한 지원서예요. 상태를 ‘작성 중’으로 바꾼 뒤 되돌려 주세요.');
    // 되돌린 뒤 표시하기 전에 꺼졌다면 표시만 남긴다.
    if (!same(type, field, item[field], c.before)) {
      if (!same(type, field, item[field], c.after)) throw httpError(409, '그 뒤에 다시 고친 글이라 되돌리지 않았어요. 필요한 글은 복사해 쓸 수 있어요.');
      await write(`${id}-undo`, at, [{ field, before: c.after, after: c.before, richBefore: c.richAfter, richAfter: c.richBefore }]);
    }
    await record(known, { ...row, undone: [...(row.undone || []), field] });
  }

  // PC의 휴지통에서 꺼낸 글이 핸드폰에서 버린 것이면 적어 둔다. 핸드폰은 이것을 보고 그 글을 다시 꺼낸다.
  async function returned(type, id) {
    const known = await results();
    const row = [...known.values()].findLast(r => r.kind === type + '.trash' && (r.itemId || r.projectId) === id);
    if (row?.result === 'applied' && !row.undone) await record(known, { ...row, undone: ['trash'] });
  }

  return { mailbox, read, apply, rebaseProject, rebaseList, state, choose, undo, returned };
}

module.exports = { createPhoneNotes, MAILBOX, parse, same };
