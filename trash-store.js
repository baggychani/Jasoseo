'use strict';

const fs = require('node:fs');
const fsp = fs.promises;
const path = require('node:path');
const NoteEditor = require('./public/note-editor');
const { readJSON, writeJSONAtomic, ID_RE, safeId, httpError } = require('./data-files');
const { isDeepStrictEqual } = require('node:util');
const { SPEC_OWNER, MATERIAL_OWNER, freeName, safeFileName } = require('./attachment-store');

// ---------- 휴지통 ----------
// 지운 지원서: trash/project-<id>-<시각>.json (수정 기록 history/<id>, 파일 files/<id>는 그대로 둠 → 되살리면 같이 돌아옴)
// 지운 파일: trash/files/<지원서 id>-<시각>-<이름>
// 지운 소재·자격·스펙: trash/materials-deleted.jsonl, trash/specs-deleted.jsonl 한 줄씩
//   (자격·스펙과 소재에 넣어 둔 파일 files/spec_<id>, files/mat_<id>는 그대로 둠 → 되살리면 같이 돌아옴)
// 소재 글에서 뺀 사진과 파일: 다른 지운 파일처럼 trash/files/mat_<소재 id>-<시각>-<이름>
// settings.json의 trashDays일이 지나면 완전히 지움 (0이면 자동으로 안 지움). 날짜별 backups/는 건드리지 않음
const STAMP_RE = '(\\d{4}-\\d\\d-\\d\\dT\\d\\d-\\d\\d-\\d\\d-\\d{3}Z)';
const TRASH_PROJECT_RE = new RegExp(`^project-([A-Za-z0-9_-]+)-${STAMP_RE}\\.json$`);
const TRASH_FILE_RE = new RegExp(`^([A-Za-z0-9_]+)-${STAMP_RE}-(.+)$`);
const stampTime = (s) => Date.parse(s.replace(/T(\d\d)-(\d\d)-(\d\d)-(\d{3})Z$/, 'T$1:$2:$3.$4Z')) || 0;
const TRASH_KIND = { material: 'materials', spec: 'specs' }; // 휴지통 항목 종류 → 목록


function createTrashStore({ root, dirs, projectStore, lists, filesDir, listFiles, deleteFile, ownerExists, log }) {
  const { readList, readTrashList, writeTrashList, trashKey } = lists;
  const { projectFile } = projectStore;
  const settingsFile = path.join(root, 'settings.json');

  async function readSettings() {
    return { trashDays: 30, ...(await readJSON(settingsFile, {})) };
  }

  async function setTrashDays(days, confirmation) {
    const settings = await readSettings();
    const previous = settings.trashDays;
    if (days > 0 && (!previous || days < previous)) {
      const t = await listTrash();
      const cutoff = Date.now() - days * 86400000;
      const count = Object.values(t).flat().filter(item => item.deletedAt < cutoff).length;
      if (confirmation?.days !== days || confirmation.previous !== previous || confirmation.count !== count) {
        const error = httpError(409, '보관 기간 단축을 확인해 주세요.');
        error.data = { retention: { previous, days, count } };
        throw error;
      }
    }
    await writeJSONAtomic(settingsFile, { ...settings, trashDays: days });
  }

  async function listTrash() {
    const projects = [], files = [];
    const names = new Map((await projectStore.listProjects()).map((p) => [p.id, p.name]));
    const trashedSpecs = await readTrashList('specs');
    for (const x of trashedSpecs) names.set(SPEC_OWNER + x.spec.id, x.spec.name || '자격·스펙');
    for (const m of [...(await readTrashList('materials')).map((x) => x.material), ...await readList('materials')]) names.set(MATERIAL_OWNER + m.id, m.title || '소재');
    for (const sp of await readList('specs')) names.set(SPEC_OWNER + sp.id, sp.name || '자격·스펙');
    for (const f of await fsp.readdir(dirs.trash).catch(() => [])) {
      const m = f.match(TRASH_PROJECT_RE);
      if (!m) continue;
      const p = await readJSON(path.join(dirs.trash, f), null).catch(() => null);
      names.set(m[1], names.get(m[1]) || p?.name);
      projects.push({ key: f, id: m[1], name: p?.name || '(읽을 수 없는 지원서)', role: p?.role || '', questions: (p?.questions || []).length, deletedAt: stampTime(m[2]) });
    }
    const fdir = path.join(dirs.trash, 'files');
    for (const f of await fsp.readdir(fdir).catch(() => [])) {
      const m = f.match(TRASH_FILE_RE);
      if (!m) continue;
      const st = await fsp.stat(path.join(fdir, f)).catch(() => null);
      if (st?.isFile()) files.push({ key: f, pid: m[1], project: names.get(m[1]) || '', name: m[3], size: st.size, deletedAt: stampTime(m[2]) });
    }
    const materials = (await readTrashList('materials')).map((x) => ({ key: trashKey('materials', x), title: x.material.title || '', material: x.material, deletedAt: x.t }));
    const specs = trashedSpecs.map((x) => ({ key: trashKey('specs', x), name: x.spec.name || '', kind: x.spec.kind || '', spec: x.spec, deletedAt: x.t }));
    const byTime = (a, b) => b.deletedAt - a.deletedAt;
    return { projects: projects.sort(byTime), files: files.sort(byTime), materials: materials.sort(byTime), specs: specs.sort(byTime) };
  }

  // ---------- 소재 글에서 뺀 사진과 파일 ----------
  // 소재 글 어디에든 '[[사진: 이름]]'이나 '[[파일: 이름]]'이 남아 있으면 쓰는 중이다.
  function usesFile(material, name) {
    const text = Object.values(material).filter(v => typeof v === 'string').join('\n').normalize('NFC');
    const mark = ': ' + name.normalize('NFC');
    return text.includes(mark + ']]') || text.includes(mark + '|');
  }

  // 저장된 글을 기준으로 안 쓰는 것만 휴지통으로 옮긴다. 화면이 방금 뺐다고 알린 이름(names)은 바로,
  // 그런 말이 없는 예전 것은 막 올려서 아직 글에 저장되지 않았을 수 있는 10분 동안은 두고 본다.
  async function tidyMaterials(id, names) {
    let moved = 0;
    for (const m of await readList('materials')) {
      const owner = MATERIAL_OWNER + m.id;
      if ((id && m.id !== id) || !ID_RE.test(owner)) continue;
      for (const f of await listFiles(owner)) {
        if (usesFile(m, f.name)) continue;
        if (names ? !names.includes(f.name) : Date.now() - Math.max(f.t, f.changed) < 10 * 60000) continue;
        await deleteFile(owner, f.name);
        moved++;
      }
    }
    return moved;
  }

  // 휴지통으로 보낸 뒤 다른 창이나 기기에서 그 사진이 든 글을 저장하면 제자리로 돌려놓는다.
  async function returnUsedFiles() {
    const fdir = path.join(dirs.trash, 'files');
    const keys = (await fsp.readdir(fdir).catch(() => [])).filter(f => f.startsWith(MATERIAL_OWNER)).sort().reverse(); // 최근 것부터
    if (!keys.length) return;
    const list = await readList('materials');
    for (const key of keys) {
      const [, owner, , name] = key.match(TRASH_FILE_RE) || [];
      const m = owner && list.find(x => MATERIAL_OWNER + x.id === owner);
      if (!m || !usesFile(m, name)) continue;
      const to = path.join(filesDir(owner), name);
      if (fs.existsSync(to)) continue;
      await fsp.mkdir(filesDir(owner), { recursive: true });
      await fsp.rename(path.join(fdir, key), to);
      log(`휴지통: 다시 쓰는 파일을 돌려놓음 ${owner}/${name}`);
    }
  }

  // 되살린 파일은 글에 있어야 보인다. 빠진 자리는 알 수 없으므로 글 끝에 넣는다.
  async function putBackInText(id, name) {
    const { list, version } = await lists.readListState('materials');
    const i = list.findIndex(m => m.id === id);
    if (usesFile(list[i], name)) return { material: list[i], previousVersion: version, version };
    const { text, rich } = NoteEditor.append(list[i].notes || '', list[i].notesRich, [name]);
    const material = { ...list[i], notes: text, notesRich: rich, updatedAt: Date.now() };
    const saved = await lists.saveList('materials', { base: version, list: list.with(i, material) });
    return { material, previousVersion: version, version: saved.version };
  }

  // 삭제 시점의 스냅샷을 읽는다. 복구하거나 원본 폴더를 만들지 않는다.
  async function previewProject(key) {
    if (!key || !TRASH_PROJECT_RE.test(key)) throw httpError(400, '잘못된 지원서');
    const file = path.join(dirs.trash, key);
    if (!(await fsp.lstat(file).catch(() => null))?.isFile()) throw httpError(404, '휴지통에 없는 지원서');
    const p = await readJSON(file, null).catch(() => null);
    if (!p) throw httpError(422, '지원서를 읽을 수 없습니다');
    return {
      deadline: p.deadline, memo: p.memo,
      questions: (p.questions || []).map(({ title, prompt, content }) => ({ title, prompt, content })),
    };
  }

  async function previewFile(key) {
    const match = key.match(TRASH_FILE_RE);
    if (!match || match[3] !== safeFileName(match[3]) || key !== path.basename(key)) {
      throw httpError(400, '잘못된 파일 이름');
    }
    const file = path.join(dirs.trash, 'files', key);
    const st = await fsp.lstat(file).catch(() => null);
    if (!st?.isFile()) throw httpError(404, '휴지통에 없는 파일');
    return { file, name: match[3], st };
  }

  // 이 서버에서 실제 영구 삭제에 성공한 ID만 같은 보관함의 브라우저에 알린다.
  const purgedProjects = new Set();
  // 하나 완전히 지우기
  async function purgeItem(kind, key) {
    key = String(key || '');
    if (kind === 'project') {
      const m = key.match(TRASH_PROJECT_RE);
      if (!m) throw httpError(400, '잘못된 항목');
      await fsp.rm(path.join(dirs.trash, key), { force: true });
      // 같은 지원서가 살아 있지 않으면 수정 기록·파일도 지움
      if (!fs.existsSync(projectFile(m[1]))) {
        await fsp.rm(path.join(dirs.history, safeId(m[1])), { recursive: true, force: true });
        await fsp.rm(filesDir(m[1]), { recursive: true, force: true });
        purgedProjects.add(m[1]);
      }
    } else if (kind === 'file') {
      if (!TRASH_FILE_RE.test(key) || key !== path.basename(key)) throw httpError(400, '잘못된 항목');
      await fsp.rm(path.join(dirs.trash, 'files', key), { force: true });
    } else if (TRASH_KIND[kind]) {
      const k = TRASH_KIND[kind];
      const all = await readTrashList(k);
      const x = all.find((y) => trashKey(k, y) === key);
      if (!x) return;
      const rest = all.filter((y) => y !== x);
      await writeTrashList(k, rest);
      // 같은 항목이 살아 있지도, 휴지통에 또 있지도 않으면 넣어 둔 파일도 지움
      const { id } = x[kind], owner = (k === 'specs' ? SPEC_OWNER : MATERIAL_OWNER) + id;
      const alive = (await readList(k)).some((item) => item.id === id) || rest.some((y) => y[kind].id === id);
      if (!alive && ID_RE.test(owner)) await fsp.rm(filesDir(owner), { recursive: true, force: true });
    } else throw httpError(400, '잘못된 종류');
    log(`휴지통: 완전히 삭제 ${kind} ${key}`);
  }

  async function restoreItem(kind, key) {
    key = String(key || '');
    if (kind === 'project') {
      const m = key.match(TRASH_PROJECT_RE);
      if (!m || !fs.existsSync(path.join(dirs.trash, key))) throw httpError(404, '휴지통에 없는 항목');
      if (fs.existsSync(projectFile(m[1]))) throw httpError(409, '같은 지원서가 이미 있어요');
      await fsp.rename(path.join(dirs.trash, key), projectFile(m[1]));
      log(`휴지통: 지원서 되살림 ${m[1]}`);
      return { project: await projectStore.readProject(m[1]) };
    }
    if (kind === 'file') {
      const m = key.match(TRASH_FILE_RE);
      const src = path.join(dirs.trash, 'files', path.basename(key));
      if (!m || !fs.existsSync(src)) throw httpError(404, '휴지통에 없는 항목');
      if (!await ownerExists(m[1])) throw httpError(409, '원래 지원서나 소재, 스펙을 먼저 복구해 주세요. 원본이 없으면 미리보기에서 파일을 저장해 주세요.');
      const dir = filesDir(m[1]);
      await fsp.mkdir(dir, { recursive: true });
      const name = freeName(dir, safeFileName(m[3]));
      await fsp.rename(src, path.join(dir, name));
      let text = {};
      if (m[1].startsWith(MATERIAL_OWNER)) {
        try { text = await putBackInText(m[1].slice(MATERIAL_OWNER.length), name); }
        catch (e) { await fsp.rename(path.join(dir, name), src); throw e; }
      }
      log(`휴지통: 파일 되살림 ${m[1]}/${name}`);
      return { pid: m[1], name, ...text };
    }
    if (TRASH_KIND[kind]) {
      const k = TRASH_KIND[kind];
      const list = await readTrashList(k);
      const x = list.find(y => trashKey(k, y) === key);
      const state = await lists.readListState(k);
      const id = x?.[kind].id ?? key.match(/^\d+-(.+)$/)?.[1];
      const existing = state.list.find(item => item.id === id);
      if (!x && !existing) throw httpError(404, '휴지통에 없는 항목');
      if (existing && x && !isDeepStrictEqual(existing, x[kind])) {
        throw httpError(409, '같은 ID의 다른 내용이 있어 휴지통에 보관했습니다.');
      }
      // 한 번에 한 요청만 처리한다. 목록 저장 후 정리가 실패해도 재시도 시 중복되지 않는다.
      const restored = existing || x[kind];
      let version = state.version;
      if (!existing) {
        const saved = await lists.saveList(k, { base: state.version, list: [restored, ...state.list] });
        version = saved.version;
      }
      if (x) await writeTrashList(k, list.filter(y => y !== x));
      return { [kind]: restored, previousVersion: state.version, version };
    }
    throw httpError(400, '잘못된 종류');
  }

  // 여러 항목 한꺼번에 복구·완전 삭제 (중복 제거, 지원서·스펙을 파일보다 먼저 복구)
  function normalizeBatch(items) {
    if (!Array.isArray(items) || !items.length) throw httpError(400, '선택한 항목이 없습니다');
    const seen = new Set();
    const out = [];
    for (const raw of items) {
      const kind = String(raw?.kind || '');
      const key = String(raw?.key || '');
      const id = `${kind}\0${key}`;
      if (seen.has(id)) continue;
      seen.add(id);
      out.push({ kind, key });
    }
    return out;
  }

  async function restoreItems(items) {
    const order = { project: 0, spec: 1, material: 2, file: 3 };
    const list = normalizeBatch(items).sort((a, b) => (order[a.kind] ?? 9) - (order[b.kind] ?? 9));
    const restored = [], failed = [];
    for (const { kind, key } of list) {
      try {
        restored.push({ kind, key, ...(await restoreItem(kind, key)) });
      } catch (e) {
        failed.push({ kind, key, error: e.message || '복구하지 못했습니다' });
      }
    }
    return { restored, failed };
  }

  async function purgeItems(items) {
    const list = normalizeBatch(items);
    let removed = 0;
    const failed = [];
    for (const { kind, key } of list) {
      try {
        await purgeItem(kind, key);
        removed++;
      } catch (e) {
        failed.push({ kind, key, error: e.message || '지우지 못했습니다' });
      }
    }
    return { removed, failed };
  }

  // 보관 기간이 지난 것 지우기 (all이면 전부 = 휴지통 비우기)
  async function purgeTrash(all = false) {
    const { trashDays } = await readSettings();
    if (!all && !(trashDays > 0)) return 0;
    const cut = all ? Infinity : Date.now() - trashDays * 86400000;
    const t = await listTrash();
    let n = 0;
    for (const p of t.projects) if (p.deletedAt < cut) { await purgeItem('project', p.key); n++; }
    for (const f of t.files) if (f.deletedAt < cut) { await purgeItem('file', f.key); n++; }
    for (const [kind, k] of Object.entries(TRASH_KIND)) {
      for (const x of await readTrashList(k)) if (x.t < cut) { await purgeItem(kind, trashKey(k, x)); n++; }
    }
    return n;
  }

  return { readSettings, setTrashDays, purgedProjects, listTrash, previewProject, previewFile, purgeTrash, purgeItem, purgeItems, restoreItem, restoreItems, tidyMaterials, returnUsedFiles };
}

module.exports = { createTrashStore };
