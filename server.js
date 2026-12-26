// 자소서랍 — 자기소개서 작성 도구 (로컬 서버, 의존성 없음)
// 실행: node server.js  →  http://localhost:4321
'use strict';

const http = require('http');
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const crypto = require('crypto');
const { pickFolder, openFolder } = require('./folder-window');
const { createAttachmentStore } = require('./attachment-store');
const { createChatGPT, AiError, CALLBACK_PATH } = require('./chatgpt');
const { createProjectStore } = require('./project-store');
const { projectPdf } = require('./project-pdf');
const { createDeviceSync, pruneBackups } = require('./device-sync');
const { createUpdater, releaseStore } = require('./auto-update');
const { readInstall, setupStore } = require('./setup-update');
const { createWindowIcon } = require('./window-icon');
const { claimData, cleanOldName, previousFolder } = require('./old-name');
const { createListStore } = require('./list-store');
const { createTrashStore } = require('./trash-store');
const { createPhoneNotes } = require('./phone-notes');
const { newId, safeId, stamp, httpError, today, logTime, createDailyBackup } = require('./data-files');

const SERVER_REVISION = 12; // 설치 파일(exe) 설치와 업데이트
const PORT = Number(process.env.PORT) || 4321;
const ROOT = __dirname;
const PUBLIC = path.join(ROOT, 'public');
// exe로 설치하면 글과 설정을 프로그램 폴더 밖에 둔다. 업데이트하거나 제거해도 남는다.
const INSTALL = readInstall(ROOT);
const HOME = INSTALL && process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, 'Jasoseorab') : ROOT;
fs.mkdirSync(HOME, { recursive: true });
if (INSTALL) claimData(HOME);

// ---------- 설정 (config.json: 컴퓨터마다 따로, .gitignore) ----------
// { "machineId": "...", "dataDir": "G:\\내 드라이브\\Jasoseorab" }
// 시험용 환경변수: JASOSEORAB_CONFIG(설정 파일), JASOSEORAB_LOCAL(이 컴퓨터 데이터 폴더), JASOSEORAB_NAME(컴퓨터 이름),
//                 JASOSEORAB_DATA(연동 없이 이 폴더를 바로 씀)
const CONFIG_FILE = process.env.JASOSEORAB_CONFIG ? path.resolve(process.env.JASOSEORAB_CONFIG) : path.join(HOME, 'config.json');
function loadConfig() {
  try {
    return JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8').replace(/^\uFEFF/, ''));
  } catch (e) {
    if (e.code !== 'ENOENT') console.error(logTime(), '[config.json 읽기 실패]', e.message);
    return {};
  }
}
function saveConfig(next = CONFIG) {
  const tmp = `${CONFIG_FILE}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(next, null, 2), 'utf8');
  fs.renameSync(tmp, CONFIG_FILE);
}
const CONFIG = loadConfig();
if (!CONFIG.machineId) { CONFIG.machineId = crypto.randomUUID(); saveConfig(); }

// 이 컴퓨터의 데이터 폴더. 기기 연동 중에는 동기화 폴더의 최신 사본을 여기 둠(동기화 폴더가 망가져도 남게).
const LOCAL_DATA = process.env.JASOSEORAB_LOCAL ? path.resolve(process.env.JASOSEORAB_LOCAL) : path.join(HOME, 'data');
const LOCAL_BACKUPS = path.join(path.dirname(LOCAL_DATA), 'data-backups'); // 연결·끊기 전에 바뀌는 쪽을 보관
const FIXED_DATA = process.env.JASOSEORAB_DATA ? path.resolve(process.env.JASOSEORAB_DATA) : '';

// 기기 연동을 바꿀 때 모든 저장소와 이력 캐시를 한 번에 교체한다.
// 개별 요청은 시작할 때 선택된 저장소 묶음만 사용한다.
let stores;
function openStores(folder) {
  const root = path.resolve(folder);
  const dirs = Object.fromEntries(
    ['projects', 'history', 'backups', 'trash', 'files'].map(name => [name, path.join(root, name)]),
  );
  const daily = createDailyBackup(dirs, log);
  const projectStore = createProjectStore({ dirs, log, daily });
  const lists = createListStore({ root, dirs, daily });
  const trash = createTrashStore({ root, dirs, projectStore, lists, filesDir: attachments.filesDir,
    listFiles: attachments.listFiles, deleteFile: attachments.deleteFile, ownerExists: attachments.ownerExists, log });
  const phone = createPhoneNotes({ root, dirs, projectStore, lists, trash, log });
  return { root, dirs, projectStore, lists, trash, daily, phone };
}

function log(...a) { console.log(logTime(), ...a); }

// ---------- 파일 유틸 ----------
// 동기화 폴더 자체는 절대 새로 만들지 않음: 로그인 직후 드라이브가 아직 안 붙었을 때
// 빈 폴더로 시작해서 "자료가 다 사라진 것처럼" 보이지 않게. (그때는 화면에 '폴더를 찾을 수 없어요')
async function ensureDirs() {
  if (stores.root !== LOCAL_DATA && !fs.existsSync(stores.root)) return false;
  for (const d of Object.values(stores.dirs)) await fsp.mkdir(d, { recursive: true });
  return true;
}

const sync = createDeviceSync({
  machineId: CONFIG.machineId, connected: !FIXED_DATA && !!CONFIG.dataDir,
  currentDir: () => stores.root, localDir: LOCAL_DATA, backupsDir: LOCAL_BACKUPS, log,
  commitDir(target) {
    const next = { ...CONFIG };
    if (target) next.dataDir = target;
    else delete next.dataDir;
    const replacement = openStores(target || LOCAL_DATA);
    saveConfig(next);
    stores = replacement;
  },
});
const serial = sync.write;

// 첨부 미리보기 대기열은 유지하고, 새 작업의 파일 경로는 그때의 저장소를 따라간다.
const attachments = createAttachmentStore({
  getDirs: () => stores.dirs, projectFile: id => stores.projectStore.projectFile(id),
  readSpecs: () => stores.lists.readList('specs'), readMaterials: () => stores.lists.readList('materials'), serial, log,
});
stores = openStores(FIXED_DATA || CONFIG.dataDir || LOCAL_DATA);
// 미리보기 캐시 정리는 응답을 늦추거나 실패시키지 않는다.
const cleanThumbs = () => attachments.cleanThumbs().catch((e) => log('미리보기 캐시 정리 실패', e.message));

setInterval(() => {
  if (!stores.daily.waiting || !sync.writable) return;
  serial(() => stores.daily.retry()).catch(e => log('일일 백업 재시도 실패', e.code));
}, 60000).unref();

// 6시간마다 휴지통 보관 기간 확인. 기기 연동 중에는 이 컴퓨터가 사용 중일 때만 실행한다.
function expireTrash() {
  if (!sync.writable) return;
  serial(() => stores.trash.purgeTrash()).then((n) => { if (n) cleanThumbs(); }).catch((e) => log('휴지통 정리 실패', e.message));
}
setInterval(expireTrash, 6 * 60 * 60 * 1000).unref();

// 핸드폰에서 고친 글은 연동 폴더 옆에 따로 쌓인다(phone-notes.js). 드라이브에서 읽는 일은 저장을 막지 않게 대기열 밖에서 하고,
// 원본에 넣을 때만 대기열을 쓴다. 드라이브가 느리면 화면을 기다리게 하지 않고 뒤에서 이어 한다.
// 핸드폰 글이 들어오는 날마다, 넣기 전의 지원서·소재·스펙 한 벌을 이 컴퓨터에 따로 둔다. 두지 못하면 넣지 않고 다음에 다시 한다.
async function keepBeforePhone(root) {
  const label = 'before-phone', now = stamp();
  await fsp.mkdir(LOCAL_BACKUPS, { recursive: true });
  if ((await fsp.readdir(LOCAL_BACKUPS)).some(n => n.startsWith(`${label}-${now.slice(0, 10)}`))) return;
  const work = path.join(LOCAL_BACKUPS, `making-${label}-${newId()}`);
  try {
    await fsp.cp(path.join(root, 'projects'), path.join(work, 'projects'), { recursive: true });
    for (const name of ['materials.json', 'specs.json']) {
      await fsp.copyFile(path.join(root, name), path.join(work, name)).catch(e => { if (e.code !== 'ENOENT') throw e; });
    }
    await fsp.rename(work, path.join(LOCAL_BACKUPS, `${label}-${now}-${newId()}`));
  } finally { await fsp.rm(work, { recursive: true, force: true }).catch(() => {}); }
  await pruneBackups(LOCAL_BACKUPS, label, log);
}
let takingPhone = null;
function takePhone() {
  if (!sync.connected || !sync.writable) return null;
  takingPhone ??= (async () => {
    const mine = stores, notes = await mine.phone.read(sync.folderId);
    if (!notes.length && !(await mine.phone.state()).settle) return;
    await serial(async () => {
      if (stores !== mine || !sync.connected) return;
      if (notes.length) await keepBeforePhone(mine.root);
      await mine.phone.apply(notes);
    });
  })().catch(e => log('핸드폰에서 고친 글 확인 실패', e.message)).finally(() => { takingPhone = null; });
  let timer;
  return Promise.race([takingPhone, new Promise(resolve => { timer = setTimeout(resolve, 2500); })]).finally(() => clearTimeout(timer));
}

// ---------- 기기 연동과 Windows 폴더 선택 ----------
// /api/sync/... — 잠금과 상관없이 늘 열림
async function syncApi(req, res, parts, m) {
  const r = parts[1] || '';
  if (r === '' && m === 'GET') return send(res, 200, { ...sync.info(), candidates: sync.candidates() });
  if (m !== 'POST') throw httpError(404, '없는 API');
  const body = r === 'release' ? {} : await readBody(req);
  if (r === 'pick') return send(res, 200, await pickFolder());
  if (r === 'preview') return send(res, 200, await sync.preview(body.path));
  if (r === 'connect') return send(res, 200, await sync.connect(body));
  if (r === 'disconnect') return send(res, 200, await sync.disconnect(body.useLocal === true, body.empty === true));
  if (r === 'takeover') return send(res, 200, await sync.takeover());
  if (r === 'conflict') return send(res, 200, await sync.conflictFiles(body.path));
  if (r === 'repair') return send(res, 200, await sync.repairConflict(body.path, body.token));
  if (r === 'rename-folder') return send(res, 200, await sync.renameFolder());
  if (r === 'release') { sync.releaseSoon(); return send(res, 200, { ok: true }); }
  if (r === 'active') return send(res, 200, sync.active());
  if (r === 'open-folder') { await openFolder(stores.root); return send(res, 200, { ok: true }); }
  throw httpError(404, '없는 API');
}

// ---------- HTTP ----------
function send(res, status, body, type = 'application/json; charset=utf-8') {
  const data = typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body);
  if (stores.daily.waiting) res.setHeader('X-Jaso-Backup', 'pending');
  res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store' });
  res.end(data);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > 20 * 1024 * 1024) {
        reject(httpError(413, '요청이 너무 큽니다'));
        req.destroy();
      } else chunks.push(c);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      if (!raw) return resolve({});
      try { resolve(JSON.parse(raw)); } catch { reject(httpError(400, 'JSON 형식 오류')); }
    });
    req.on('error', reject);
  });
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.json': 'application/json; charset=utf-8',
};

async function serveStatic(req, res, pathname) {
  let rel;
  try { rel = decodeURIComponent(pathname); } catch { return send(res, 400, 'Bad request', 'text/plain'); }
  if (rel === '/' || rel === '') rel = '/index.html';
  const file = path.normalize(path.join(PUBLIC, rel));
  if (!file.startsWith(PUBLIC + path.sep)) return send(res, 403, 'Forbidden', 'text/plain');
  try {
    const data = await fsp.readFile(file);
    send(res, 200, data, MIME[path.extname(file)] || 'application/octet-stream');
  } catch {
    send(res, 404, 'Not found', 'text/plain');
  }
}

async function api(req, res, pathname, query) {
  const { root, projectStore, lists, trash, phone } = stores;
  const m = req.method;
  const force = query.get('force') === '1';
  const parts = pathname.split('/').filter(Boolean).slice(1); // 'api' 제거

  if (parts[0] === 'project-pdf' && parts.length === 1 && m === 'POST') {
    if (!/^application\/json\s*(?:;|$)/i.test(req.headers['content-type'] || '')) throw httpError(415, 'JSON 요청이 필요합니다.');
    const ac = new AbortController();
    res.once('close', () => { if (!res.writableFinished) ac.abort(); });
    const body = await readBody(req);
    const pdf = await projectPdf(body, ac.signal, {
      limits: query.get('limits') !== '0', lines: query.get('lines') !== '0', pages: query.get('pages') === '1',
    });
    if (ac.signal.aborted) return;
    const filename = require('./public/transfer-document').filename(body, 'pdf', today());
    res.setHeader('Content-Disposition', `attachment; filename="jasoseo.pdf"; filename*=UTF-8''${encodeURIComponent(filename.toWellFormed()).replaceAll("'", '%27')}`);
    return send(res, 200, pdf, 'application/pdf');
  }

  if (parts[0] === 'projects' && parts.length === 1) {
    if (m === 'GET') {
      await takePhone(); // 앱을 열거나 창으로 돌아올 때 핸드폰에서 고친 글까지 보이게
      return send(res, 200, await projectStore.listProjects());
    }
    if (m === 'POST') {
      const body = await readBody(req);
      return send(res, 200, await serial(() => projectStore.createProject(body)));
    }
  }

  if (parts[0] === 'projects' && parts.length === 2) {
    const id = safeId(parts[1]);
    if (m === 'GET') {
      const p = await projectStore.readProject(id);
      return p ? send(res, 200, p) : send(res, 404, { error: '없는 지원서' });
    }
    if (m === 'PUT' || m === 'POST') {
      const body = await readBody(req);
      return send(res, 200, await serial(async () => {
        // _window: 핸드폰 글이 함께 저장됐다는 응답을 받으면 최신 지원서를 다시 불러오는 창의 번호
        const { _window, ...project } = { ...body, id };
        const merged = typeof _window === 'string' && !force ? await phone.rebaseProject(project, _window) : null;
        const saved = await projectStore.updateProject(id, project, force);
        merged?.(saved.updatedAt);
        return merged ? { ...saved, _merged: true } : saved;
      }));
    }
    if (m === 'DELETE') {
      const key = await serial(() => projectStore.deleteProject(id));
      return send(res, 200, { ok: true, key });
    }
  }

  // 복원 시 클라이언트의 본문은 받지 않고 서버에 보관된 버전만 적용한다.
  if (parts[0] === 'projects' && parts[2] === 'versions') {
    const pid = safeId(parts[1]);
    if (!fs.existsSync(projectStore.projectFile(pid))) throw httpError(404, '없는 지원서입니다.');
    if (m === 'GET' && parts.length === 3) return send(res, 200, await projectStore.listProjectVersions(pid));
    if (m === 'GET' && parts.length === 4) return send(res, 200, await projectStore.readProjectVersion(pid, parts[3]));
    if (m === 'POST' && parts.length === 5 && parts[4] === 'restore') {
      const updatedAt = (await readBody(req))?.updatedAt;
      if (!Number.isSafeInteger(updatedAt)) throw httpError(400, '복원 전 지원서의 저장 시각이 필요합니다.');
      return send(res, 200, await serial(() => projectStore.restoreVersion(pid, parts[3], updatedAt)));
    }
  }

  if (parts[0] === 'projects' && parts[2] === 'exports' && parts.length === 3 && m === 'POST') {
    const id = safeId(parts[1]);
    const { updatedAt } = await readBody(req);
    return send(res, 200, await serial(() => projectStore.recordExport(id, updatedAt)));
  }

  if (parts[0] === 'projects' && parts[2] === 'history' && parts.length === 4) {
    const pid = safeId(parts[1]);
    const qid = safeId(parts[3]);
    if (m === 'GET') return send(res, 200, (await projectStore.readHistory(pid, qid)).reverse());
    if (m === 'POST') {
      const body = await readBody(req);
      const entry = await serial(() => projectStore.recordHistory(pid, qid, body));
      return send(res, 200, { entry });
    }
  }

  // /api/projects/:pid/files[/:name[/open|/reveal]] — 지원서별 파일
  // /api/specs/:sid/files[...] — 자격·스펙별 파일 (files/spec_<id>/)
  // /api/materials/:mid/files[...] — 소재 글에 넣은 사진과 파일 (files/mat_<id>/)
  if (['projects', 'specs', 'materials'].includes(parts[0]) && parts[1] && (parts[2] === 'files' || parts[2] === 'files-folder' || parts[2] === 'thumb')) {
    const owner = parts[0] === 'projects' ? safeId(parts[1]) : parts[0] === 'specs' ? attachments.specOwner(parts[1]) : attachments.materialOwner(parts[1]);
    if (parts[2] === 'files-folder' && parts.length === 3 && m === 'POST') {
      const dir = attachments.filesDir(owner);
      await fsp.mkdir(dir, { recursive: true });
      await openFolder(dir);
      return send(res, 200, { ok: true });
    }
    let name = '';
    try { name = parts[3] ? decodeURIComponent(parts[3]) : ''; } catch { throw httpError(400, '잘못된 파일 이름'); }
    if (parts[2] === 'files' && parts.length === 3) {
      if (m === 'GET') return send(res, 200, await attachments.listFiles(owner));
      if (m === 'POST') return send(res, 200, await attachments.receiveFile(req, owner, query.get('name')));
    }
    if (parts[2] === 'thumb' && parts.length === 4 && m === 'GET') return attachments.serveThumb(res, owner, name, query.has('v'), query.get('page'));
    if (parts[2] === 'files' && parts.length === 4) {
      if (m === 'GET') return attachments.serveFile(res, owner, name, query.get('download') === '1', req, query.has('v'));
      if (m === 'DELETE') { await serial(() => attachments.deleteFile(owner, name)); return send(res, 200, { ok: true }); }
    }
    if (parts[2] === 'files' && parts.length === 5 && m === 'POST' && (parts[4] === 'open' || parts[4] === 'reveal')) {
      await attachments.openFile(owner, name, parts[4] === 'reveal');
      return send(res, 200, { ok: true });
    }
  }

  // 소재 창고 · 자격·스펙: 목록 통째로 (base = 화면이 마지막으로 본 버전)
  if ((parts[0] === 'materials' || parts[0] === 'specs') && parts.length === 1) {
    if (m === 'GET') return send(res, 200, await lists.readList(parts[0]));
    if (m === 'PUT' || m === 'POST') {
      const body = await readBody(req);
      return send(res, 200, await serial(async () => {
        // 이름만 바뀐 같은 폴더면 예전 경로로 열린 창의 저장도 받는다.
        const same = body?.folderId && body.folderId === sync.folderId;
        if ((!same && body?.dataDir !== undefined && body.dataDir !== root) ||
            (body?.folderId !== undefined && body.folderId !== sync.folderId)) {
          throw httpError(409, '자료 폴더가 바뀌어 저장을 멈췄습니다. 원래 폴더에서 변경을 복구해 주세요.');
        }
        const merged = typeof body?._window === 'string' && !force ? await phone.rebaseList(parts[0], body, body._window) : null;
        const saved = await lists.saveList(parts[0], body, { force });
        merged?.(saved.version);
        if (merged) saved._merged = true;
        if (parts[0] === 'materials') await trash.returnUsedFiles().catch(e => {
          saved.materialRecoveryPending = true;
          log('휴지통에서 파일을 돌려놓지 못함', e.message);
        });
        return saved;
      }));
    }
  }
  // 글에서 뺀 사진과 파일을 휴지통으로 옮긴다. 대상을 정하지 않으면 예전에 남은 것까지 모두 살핀다.
  if (parts[0] === 'materials' && parts[1] === 'tidy' && parts.length === 2 && m === 'POST') {
    const { id, names } = await readBody(req);
    if (id !== undefined && (!Array.isArray(names) || !names.every(n => typeof n === 'string'))) throw httpError(400, '잘못된 파일 이름');
    return send(res, 200, { moved: await serial(() => trash.tidyMaterials(id && safeId(id), id && names)) });
  }
  if ((parts[0] === 'materials' || parts[0] === 'specs') && parts[1] === 'state' && parts.length === 2 && m === 'GET') {
    const out = await lists.readListState(parts[0]);
    out.dataDir = root;
    out.folderId = sync.folderId;
    if (parts[0] === 'specs') {
      out.fileVersions = {};
      out.files = await attachments.specFileCounts(out.fileVersions);
    }
    return send(res, 200, out);
  }

  // 핸드폰에서 고친 글: 들어온 글과 골라야 할 글
  if (parts[0] === 'phone' && parts.length <= 2) {
    if (m === 'GET' && !parts[1]) { await takePhone(); return send(res, 200, { ...await phone.state(), dataDir: root }); }
    if (m === 'POST' && ['choose', 'undo'].includes(parts[1])) {
      const body = await readBody(req);
      await serial(() => phone[parts[1]](body));
      return send(res, 200, await phone.state());
    }
  }

  // 휴지통
  if (parts[0] === 'trash') {
    const r = parts[1] || '';
    const result = body => send(res, 200, { ...body, purgedProjects: [...trash.purgedProjects], dataDir: root });
    if (m === 'GET' && r === 'project' && parts.length === 2) {
      return send(res, 200, await trash.previewProject(query.get('key')));
    }
    if (m === 'GET' && (r === 'files' || r === 'thumb') && parts.length === 3) {
      let key;
      try { key = decodeURIComponent(parts[2]); } catch { throw httpError(400, '잘못된 파일 이름'); }
      const source = await trash.previewFile(key);
      return attachments.serveTrashFile(res, source, req, r === 'thumb' ? query.get('page') || '1' : null, r === 'files' && query.get('download') === '1');
    }
    // 목록 보기(GET)는 아무것도 지우지 않는다. 보관 기간 정리는 화면이 POST /trash/expire로 따로 요청한다.
    if (r === '' && m === 'GET') {
      return result({ ...(await trash.listTrash()), days: (await trash.readSettings()).trashDays });
    }
    if (m === 'POST' || m === 'PUT') {
      const body = await readBody(req);
      // 핸드폰에서 버린 글을 PC에서 되살리면 핸드폰에도 알린다. 알리지 못해도 되살린 글은 그대로 둔다.
      const tellPhone = async ({ project, material, spec }) => {
        const [kind, item] = project ? ['project', project] : material ? ['material', material] : ['spec', spec];
        if (item?.id) await phone.returned(kind, item.id).catch(e => log('핸드폰에 되살린 글을 알리지 못함', e.message));
      };
      if (r === 'restore') return send(res, 200, await serial(async () => {
        const back = await trash.restoreItem(body.kind, body.key);
        await tellPhone(back);
        return back;
      }));
      if (r === 'restore-batch') return send(res, 200, await serial(async () => {
        const out = await trash.restoreItems(body.items);
        for (const back of out.restored) await tellPhone(back);
        return out;
      }));
      if (r === 'expire') { const removed = await serial(() => trash.purgeTrash()); if (removed) await cleanThumbs(); return result({ removed }); }
      if (r === 'purge') {
        const action = await serial(() => trash.purgeItem(body.kind, body.key));
        if (action === 'removed') await cleanThumbs();
        return result({ ok: true, recovered: action === 'recovered' });
      }
      if (r === 'purge-batch') { const out = await serial(() => trash.purgeItems(body.items)); if (out.removed) await cleanThumbs(); return result(out); }
      if (r === 'empty') { const out = await serial(() => trash.emptyTrash(body.version)); if (out.removed) await cleanThumbs(); return result(out); }
      if (r === 'settings') {
        const days = Number(body.days);
        if (!Number.isInteger(days) || days < 0 || days > 3650) throw httpError(400, '보관 기간을 확인해 주세요.');
        await serial(() => trash.setTrashDays(days, body.confirmation));
        return send(res, 200, { days });
      }
    }
  }

  if (parts[0] === 'backup' && parts.length === 1 && m === 'GET') {
    const { createBackup } = require('./backup');
    const archive = await serial(() => createBackup(root));
    return archive.send(res);
  }
  // 현재 지원서·소재·스펙만 내보내는 기존 JSON
  if (parts[0] === 'export' && m === 'GET') {
    const all = { exportedAt: new Date().toISOString(), projects: await projectStore.listProjects(), materials: await lists.readList('materials'), specs: await lists.readList('specs') };
    res.writeHead(200, {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Disposition': `attachment; filename="jasoseorab-backup-${today()}.json"`,
    });
    return res.end(JSON.stringify(all, null, 2));
  }

  // 실행기(launch.ps1)가 "진짜 이 앱 서버가 떠 있는지" 확인하는 용도
  if (parts[0] === 'ping' && m === 'GET') {
    return send(res, 200, { ok: true, app: 'Jasoseorab', revision: SERVER_REVISION, autoUpdate: !!updater, version: VERSION, boot: BOOT });
  }

  if (parts[0] === 'info' && m === 'GET') {
    return send(res, 200, {
      dataDir: root, local: LOCAL_DATA, sync: sync.info(), revision: SERVER_REVISION,
      purgedProjects: [...trash.purgedProjects],
      trashDays: (await trash.readSettings().catch(() => ({}))).trashDays ?? 30,
      broken: await projectStore.brokenProjects(), // 읽을 수 없어서 목록에서 뺀 지원서 파일
    });
  }

  throw httpError(404, '없는 API');
}

// ---------- ChatGPT 연결 (chatgpt.js) ----------
// 데이터 폴더와 상관없음 (잠금 없이 열림). 토큰은 화면으로 안 보냄
// 로그인 정보는 OneDrive 등으로 백업되지 않는 이 컴퓨터 전용 폴더에 둔다(미리보기 캐시와 같은 곳).
const GPT_DIR = process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, 'Jasoseorab') : path.dirname(CONFIG_FILE);
fs.mkdirSync(GPT_DIR, { recursive: true });
const GPT = createChatGPT({ dir: GPT_DIR, legacyDir: path.dirname(CONFIG_FILE),
  oldDir: process.env.LOCALAPPDATA && previousFolder(GPT_DIR), appName: '자소서랍', log });
const { extractSpec } = require('./spec-extract');

async function aiApi(req, res, parts, m) {
  const r = parts[1] || '';
  if (r === '' && m === 'GET') return send(res, 200, GPT.status());
  if (r === 'models' && m === 'GET') return send(res, 200, { models: await GPT.models(), model: await GPT.pickModel() });
  if (r === 'spec-extract') {
    if (m !== 'POST' || parts.length !== 2) throw httpError(404, '없는 API');
    if (!/^application\/json\s*(?:;|$)/i.test(req.headers['content-type'] || '')) throw httpError(415, 'JSON 요청이 필요합니다.');
    if (Number(req.headers['content-length']) > 17 * 1024 * 1024) throw httpError(413, '이미지 전체 용량을 줄여 주세요.');
    const ac = new AbortController();
    res.once('close', () => { if (!res.writableFinished) ac.abort(); });
    const body = await readBody(req);
    if (ac.signal.aborted) return;
    const result = await extractSpec(body, GPT.readSpecImages, ac.signal);
    if (!ac.signal.aborted) send(res, 200, result);
    return;
  }
  if (m !== 'POST' && m !== 'PUT') throw httpError(404, '없는 API');
  const body = await readBody(req);
  if (r === 'login') return send(res, 200, await GPT.loginStart(PORT, { open: body.open === true }));
  if (r === 'logout') return send(res, 200, await GPT.logout());
  if (r === 'model') return send(res, 200, GPT.setModel(body.model));
  if (r !== 'chat') throw httpError(404, '없는 API');
  // 질문: 화면이 만든 문맥(instructions)과 대화(input). 답은 한 줄에 하나씩 JSON 조각 ({ d } … { done } 또는 { error, code })
  const { instructions, input } = body;
  const okMsg = (x) => x && (x.role === 'user' || x.role === 'assistant') && typeof x.text === 'string' && x.text.length <= 60000;
  if (typeof instructions !== 'string' || instructions.length > 300000) throw httpError(400, '문맥이 너무 길어요.');
  if (!Array.isArray(input) || !input.length || input.length > 120 || !input.every(okMsg) || input.at(-1).role !== 'user' || !input.at(-1).text.trim())
    throw httpError(400, '질문을 확인해 주세요.');
  res.writeHead(200, { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-store' });
  const ac = new AbortController();
  res.on('close', () => { if (!res.writableFinished) ac.abort(); }); // 화면이 멈추면(연결 끊김) 위쪽 요청도 멈춤
  const out = (o) => { if (!ac.signal.aborted) res.write(JSON.stringify(o) + '\n'); };
  try {
    const a = await GPT.chat({ instructions, input }, (d) => out({ d }), ac.signal);
    out({ done: true, model: a.model });
  } catch (e) {
    if (!ac.signal.aborted) {
      if (!(e instanceof AiError)) log('ChatGPT 오류', e.stack || e);
      out({ error: e instanceof AiError ? e.message : '답을 받지 못했어요.', code: e.code || 'other' });
    }
  }
  res.end();
}

const callbackPage = ({ ok, message }) => `<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>자소서랍 · ChatGPT</title>
<style>:root{color-scheme:light dark}body{margin:0;min-height:100vh;display:grid;place-items:center;font-family:"Pretendard Variable",-apple-system,"Segoe UI","Malgun Gothic",sans-serif;background:Canvas;color:CanvasText}
main{text-align:center;padding:24px}h1{font-size:20px;margin:0 0 8px}p{margin:0;color:GrayText;font-size:14px}</style></head>
<body><main><h1>${message.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)}</h1><p id="p">${ok ? '이 창은 닫아도 돼요.' : '이 창을 닫고 앱에서 다시 시작해 주세요.'}</p><p><a href="/" id="back" hidden>앱으로 돌아가기</a></p></main>
<script>
let inplace=false;try{inplace=sessionStorage.getItem('js-ai-inplace')==='1';sessionStorage.removeItem('js-ai-inplace')}catch{}
try{new BroadcastChannel('js-ai').postMessage('changed')}catch{}
if(inplace){document.getElementById('back').hidden=false;document.getElementById('p').textContent=${ok ? "'앱으로 돌아가는 중…'" : "'앱으로 돌아가서 다시 시작해 주세요.'"};${ok ? "setTimeout(()=>location.replace('/'),700)" : ''}}
${ok ? "else{document.getElementById('p').textContent='이 탭은 닫고 앱으로 돌아가세요.';setTimeout(()=>window.close(),900)}" : ''}
</script></body></html>`;

// 잠금과 상관없이 늘 열리는 API
const FREE_API = new Set(['ping', 'info', 'sync', 'ai']);
const LOCAL_HOSTS = new Set([`localhost:${PORT}`, `127.0.0.1:${PORT}`]);
const LOCAL_ORIGINS = new Set([...LOCAL_HOSTS].map((h) => `http://${h}`));

// 감시자가 다시 띄울 수 있는 설치본만 갱신한다. 수동 실행과 테스트 서버는 그대로 둔다.
const releases = INSTALL ? setupStore({ version: INSTALL.version, dir: path.join(HOME, 'updates') }) : releaseStore(ROOT);
// 설치하지 못한 이유는 다시 켜진 서버가 한 번 읽어 화면에 알린다.
const UPDATE_FAILURE = path.join(HOME, 'update-failure.json');
function takeUpdateFailure() {
  try {
    const failure = JSON.parse(fs.readFileSync(UPDATE_FAILURE, 'utf8'));
    fs.rmSync(UPDATE_FAILURE);
    return failure;
  } catch { return null; }
}
const BOOT = crypto.randomUUID();
const VERSION = /APP_VERSION = '([^']+)'/.exec(fs.readFileSync(path.join(PUBLIC, 'app.js'), 'utf8'))?.[1] || '';
const updater = process.env.JASOSEORAB_WATCHED === '1' && !FIXED_DATA && !process.env.PORT
  ? createUpdater({ store: releases, log, restart: restartForUpdate, failure: takeUpdateFailure() }) : null;
function restartForUpdate(release) {
  server.close(async () => {
    try {
      await sync.drain();
      await releases.apply(release);
      log('자동 업데이트 완료', release.tag);
    } catch (e) {
      log('업데이트 보류', e.message);
      try { fs.writeFileSync(UPDATE_FAILURE, JSON.stringify({ tag: release.tag, error: e.message })); } catch (err) { log('업데이트 실패 기록 못 함', err.message); }
    } finally {
      process.exitCode = 42;
    }
  });
  // 끝나지 않는 연결(ChatGPT 답변 등) 때문에 멈춰 있지 않게 한다. 저장은 그 전에 끝난다.
  setTimeout(() => server.closeAllConnections(), 10000).unref();
}

// 개발판과 시험 서버(PORT를 정한 경우)는 자소서랍 창의 아이콘을 건드리지 않는다.
const windowIcon = process.platform === 'win32' && !process.env.PORT ? createWindowIcon({ log }) : null;

const server = http.createServer(async (req, res) => {
  const { pathname, searchParams } = new URL(req.url, 'http://localhost');
  try {
    // 다른 웹사이트가 이 서버에 요청을 보내지 못하게 (파일 열기·올리기가 생겨서 특히)
    const hostOk = LOCAL_HOSTS.has(String(req.headers.host || '').toLowerCase());
    // ChatGPT 로그인에서 돌아옴: OpenAI 화면에서 넘어오는 이동이라 출발지는 따지지 않음
    // (앱이 만든 일회용 state가 맞아야만 처리하므로 다른 사이트가 시킬 수 없음)
    if (hostOk && pathname === CALLBACK_PATH && req.method === 'GET') {
      const r = await GPT.callback(searchParams).catch((e) => ({ ok: false, message: e.message || '로그인하지 못했어요.' }));
      res.writeHead(r.ok ? 200 : 400, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      return res.end(callbackPage(r));
    }
    if (!hostOk || (req.headers.origin && !LOCAL_ORIGINS.has(String(req.headers.origin).toLowerCase()))) {
      return send(res, 403, { error: '이 컴퓨터의 앱 화면에서만 쓸 수 있어요' });
    }
    updater?.activity();
    if (pathname === '/api/update/window' && req.method === 'POST') {
      const id = searchParams.get('id');
      if (!/^[a-z0-9]{1,48}$/.test(id || '')) throw httpError(400, '잘못된 창 번호');
      windowIcon?.(id, searchParams.has('closed'));
      if (searchParams.has('retry')) updater?.check();
      return send(res, 200, { enabled: !!updater, ...updater?.presence(id, searchParams.has('closed'), searchParams.get('ready')) });
    }
    if (pathname === '/api/update/apply' && req.method === 'POST') {
      const refused = updater ? updater.apply(searchParams.get('id'), searchParams.get('ticket'), searchParams.get('tag')) : '이 설치본은 자동으로 업데이트할 수 없어요.';
      return refused ? send(res, 409, { error: refused }) : send(res, 200, { ok: true });
    }
    if (pathname.startsWith('/api/')) {
      const parts = pathname.split('/').filter(Boolean).slice(1);
      if (parts[0] === 'sync') return await syncApi(req, res, parts, req.method);
      if (parts[0] === 'ai') {
        try { return await aiApi(req, res, parts, req.method); }
        catch (e) { if (e instanceof AiError) throw httpError(e.status, e.message); throw e; }
      }
      const handle = () => api(req, res, pathname, searchParams);
      // 화면이 틈틈이 묻는 요청이 쉬고 있는 사용 표시를 다시 잡지 않게 한다.
      if (parts[0] === 'phone' && req.method === 'GET' && !sync.writable) return send(res, 200, { idle: true });
      if (FREE_API.has(parts[0])) return await handle();
      return await sync.withData(req.method !== 'GET', handle);
    }
    else await serveStatic(req, res, pathname);
  } catch (e) {
    if (!e.status) console.error(logTime(), '[요청 처리 실패]', req.method, pathname, e);
    // 상태 코드가 없는 오류는 내부 문구(영어, 파일 경로 포함)를 화면에 보내지 않는다. 자세한 내용은 로그에만.
    const status = e.status || (e.code === 'ENOENT' ? 404 : 500);
    const error = e.status ? e.message || '서버 오류' : status === 404 ? '찾을 수 없습니다. 다른 곳에서 지웠거나 옮겼을 수 있어요.' : '서버에서 처리하지 못했습니다. 잠시 뒤 다시 시도해 주세요.';
    if (!res.headersSent) send(res, status, { error, ...(e.status ? e.data || {} : {}) });
    else res.end();
  }
});

// 예상 못 한 에러 하나로 서버 전체가 죽지 않게 함 (기록만 남기고 계속 실행)
process.on('uncaughtException', (e) => console.error(logTime(), '[uncaughtException]', e));
process.on('unhandledRejection', (e) => console.error(logTime(), '[unhandledRejection]', e));

server.on('error', (e) => {
  if (e.code === 'EADDRINUSE') {
    // 이미 다른 창/프로세스에서 실행 중 → 그대로 쓰면 됨
    console.log(`포트 ${PORT}에서 이미 실행 중입니다 → http://localhost:${PORT}`);
    process.exit(3);
  }
  console.error(logTime(), '[server error]', e);
});
server.keepAliveTimeout = 65 * 1000;
server.once('close', sync.dispose);

// 연동 폴더는 다른 기기가 사용 중이거나 동기화 도중일 수 있다. 시작할 때 만들지 않는다.
(sync.connected ? Promise.resolve(fs.existsSync(stores.root)) : ensureDirs())
  .then((ok) => {
    server.listen(PORT, '127.0.0.1', () => {
      log(`자소서랍 실행 중 → http://localhost:${PORT}`);
      if (INSTALL && windowIcon) cleanOldName({ app: ROOT, data: HOME, log });
      updater?.start(process.env.JASOSEORAB_UPDATE_DELAY === '1');
      setTimeout(() => { expireTrash(); attachments.pregenThumbs().catch(() => {}).then(cleanThumbs); }, 3000);
      const { on, provider, me } = sync.info();
      log(`데이터 폴더: ${stores.root}${on ? ` (기기 연동: ${provider}, 이 컴퓨터 ${me})` : ''}${ok ? '' : ' — 아직 찾을 수 없음'}`);
    });
  })
  .catch((e) => {
    console.error(logTime(), '[시작 실패]', e);
    process.exit(1);
  });
