'use strict';

const fs = require('node:fs');
const fsp = fs.promises;
const path = require('node:path');
const { readJSON, writeJSONAtomic, ID_RE, safeId, httpError } = require('./data-files');
const { SPEC_OWNER, freeName, safeFileName } = require('./attachment-store');

// ---------- 휴지통 ----------
// 지운 지원서: trash/project-<id>-<시각>.json (수정 기록 history/<id>, 파일 files/<id>는 그대로 둠 → 되살리면 같이 돌아옴)
// 지운 파일: trash/files/<지원서 id>-<시각>-<이름>
// 지운 소재·자격·스펙: trash/materials-deleted.jsonl, trash/specs-deleted.jsonl 한 줄씩
//   (자격·스펙에 넣어 둔 파일 files/spec_<id>는 그대로 둠 → 되살리면 같이 돌아옴)
// settings.json의 trashDays일이 지나면 완전히 지움 (0이면 자동으로 안 지움). 날짜별 backups/는 건드리지 않음
const STAMP_RE = '(\\d{4}-\\d\\d-\\d\\dT\\d\\d-\\d\\d-\\d\\d-\\d{3}Z)';
const TRASH_PROJECT_RE = new RegExp(`^project-([A-Za-z0-9_-]+)-${STAMP_RE}\\.json$`);
const TRASH_FILE_RE = new RegExp(`^([A-Za-z0-9_]+)-${STAMP_RE}-(.+)$`);
const stampTime = (s) => Date.parse(s.replace(/T(\d\d)-(\d\d)-(\d\d)-(\d{3})Z$/, 'T$1:$2:$3.$4Z')) || 0;
const TRASH_KIND = { material: 'materials', spec: 'specs' }; // 휴지통 항목 종류 → 목록


function createTrashStore({ root, dirs, projectStore, lists, filesDir, log }) {
  const { readList, readTrashList, writeTrashList, trashKey } = lists;
  const { projectFile } = projectStore;
  const settingsFile = path.join(root, 'settings.json');

  async function readSettings() {
    return { trashDays: 30, ...(await readJSON(settingsFile, {})) };
  }

  async function setTrashDays(days) {
    await writeJSONAtomic(settingsFile, { ...(await readSettings()), trashDays: days });
  }

  async function listTrash() {
    const projects = [], files = [];
    const names = new Map((await projectStore.listProjects()).map((p) => [p.id, p.name]));
    const trashedSpecs = await readTrashList('specs');
    for (const x of trashedSpecs) names.set(SPEC_OWNER + x.spec.id, x.spec.name || '자격·스펙');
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
      // 자격·스펙: 같은 항목이 살아 있지도, 휴지통에 또 있지도 않으면 넣어 둔 파일도 지움
      if (k === 'specs') {
        const id = x.spec.id;
        const alive = (await readList('specs')).some((sp) => sp.id === id) || rest.some((y) => y.spec.id === id);
        if (!alive && ID_RE.test(SPEC_OWNER + id)) await fsp.rm(filesDir(SPEC_OWNER + id), { recursive: true, force: true });
      }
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
      const dir = filesDir(m[1]);
      await fsp.mkdir(dir, { recursive: true });
      const name = freeName(dir, safeFileName(m[3]));
      await fsp.rename(src, path.join(dir, name));
      log(`휴지통: 파일 되살림 ${m[1]}/${name}`);
      return { pid: m[1], name };
    }
    if (TRASH_KIND[kind]) {
      // 화면이 목록에 다시 넣고 저장함. 여기서는 휴지통에서만 뺌
      const k = TRASH_KIND[kind];
      const list = await readTrashList(k);
      const x = list.find((y) => trashKey(k, y) === key);
      if (!x) throw httpError(404, '휴지통에 없는 항목');
      await writeTrashList(k, list.filter((y) => y !== x));
      return { [kind]: x[kind] };
    }
    throw httpError(400, '잘못된 종류');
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

  return { readSettings, setTrashDays, listTrash, purgeTrash, purgeItem, restoreItem };
}

module.exports = { createTrashStore };
