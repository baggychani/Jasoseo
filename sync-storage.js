'use strict';

// 동기화 대상 확인과 사본 교체. 현재 서버가 쓰는 전역 경로와 독립적으로 동작한다.
const fs = require('node:fs');
const fsp = fs.promises;
const path = require('node:path');
const crypto = require('node:crypto');
const { ignoreDataFile, newId, HELD } = require('./data-files');

const FOLDER = 'Jasoseorab';
const OLD_FOLDER = '자소서데이터'; // 1.4.2 이하가 만든 이름. 그대로 써도 되고 기기 연동 창에서 바꿀 수도 있다.
const MARKER = 'jasoseorab.storage.json';
const LOCK = 'jasoseorab.lock';
const MARKERS = [MARKER, 'jasoseol.storage.json'];
const LOCKS = [LOCK, 'jasoseol.lock'];
// 1.4.0 이하는 jasoseol.lock만 보고, 없으면 아무도 쓰지 않는다고 여겨 저장한다. 그래서 새 이름으로 바꾼 뒤에도
// 그 자리에 읽을 수 없는 표시를 남긴다. 옛 버전은 이 파일을 만나면 열기, 저장, 직접 인수, 새 연결을 모두 멈춘다.
// id, held, at이 있으면 옛 버전이 사용 표시로 읽으므로 넣지 않는다. 1.4.0 이하를 쓰는 PC가 하나도 없을 때만 지울 수 있다.
const OLD_LOCK = LOCKS[1];
const RETIRED = JSON.stringify({
  app: 'Jasoseorab', retired: true, use: LOCK,
  message: '이 폴더는 자소서랍 새 버전에서 쓰고 있습니다. 1.4.0 이하에서는 글이 덮이지 않도록 열리지 않습니다. 이 컴퓨터에 최신 버전을 설치해 주세요. 이 파일은 지우지 마세요.',
  download: 'https://github.com/baggychani/Jasoseorab/releases/latest',
}, null, 2);
function isRetired(dir) {
  const file = path.join(dir, OLD_LOCK);
  if (!fs.lstatSync(file, { throwIfNoEntry: false })?.isFile()) return false;
  try { const x = JSON.parse(fs.readFileSync(file, 'utf8')); return x?.app === 'Jasoseorab' && x.retired === true; }
  catch (e) { if (e instanceof SyntaxError || e.code === 'ENOENT') return false; throw e; }
}
// expected: 바꿔도 되는 지금 내용. 없으면 파일이 없을 때만 만든다.
function retire(dir, expected = null) {
  const file = path.join(dir, OLD_LOCK), tmp = `${file}.${newId()}.tmp`;
  try {
    fs.writeFileSync(tmp, RETIRED, { flag: 'wx', flush: true });
    const same = expected ? fs.lstatSync(file, { throwIfNoEntry: false })?.isFile() && fs.readFileSync(file).equals(expected)
      : !fs.lstatSync(file, { throwIfNoEntry: false });
    if (!same) throw conflict();
    renameHeld(tmp, file);
  } finally { fs.rmSync(tmp, { force: true }); }
}
// 드라이브가 파일을 올리는 중이면 잠깐 바꿀 수 없다. 도중에 다른 요청이 끼어들면 안 되는 곳이라 멈춰서 기다린다.
function renameHeld(from, to) {
  for (let i = 0; ; i++) {
    try { return fs.renameSync(from, to); }
    catch (e) {
      if (i >= 5 || !HELD.includes(e.code)) throw e;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 40 * (i + 1));
    }
  }
}
const liveLocks = dir => isRetired(dir) ? [LOCK] : LOCKS;
const present = (dir, names) => names.map(name => path.join(dir, name)).find(file => fs.existsSync(file));
const DIRS = ['projects', 'history', 'files', 'backups', 'trash'];
const LISTS = ['materials.json', 'specs.json'];
const ROOT_FILES = [...LISTS, 'settings.json'];
const fail = message => Object.assign(new Error(message), { status: 409 });
const conflict = () => Object.assign(fail('기기 사용 표시나 폴더 식별 정보가 겹치거나 올바르지 않습니다. 동기화가 끝난 후 다시 확인해 주세요.'), { syncConflict: true, data: { syncConflict: true } });
const metadataNames = [...MARKERS, ...LOCKS];

// Drive의 " (1)"이나 동기화 서비스가 붙인 기기 이름도 별개의 사용 표시일 수 있다.
function controlFiles(dir) {
  let names;
  try { names = fs.readdirSync(dir); }
  catch (e) { if (e.code === 'ENOENT') return []; throw e; }
  return names.filter(name => {
    const lower = name.toLowerCase();
    return metadataNames.includes(name) || LOCKS.some(lock => lower.startsWith(lock.slice(0, -5))) &&
      (lower.endsWith('.lock') || lower.endsWith('.json') && lower.includes('storage'));
  });
}
function checkCopies(dir) {
  if (controlFiles(dir).some(name => !metadataNames.includes(name))) throw conflict();
}

// 동기화가 덜 끝났을 때 두 이름이 함께 보일 수 있다. 어느 쪽에도 임의로 우선권을 주지 않는다.
function singleFile(dir, names) {
  let found;
  for (const name of names) {
    const file = path.join(dir, name);
    const info = fs.lstatSync(file, { throwIfNoEntry: false });
    if (!info) continue;
    if (found || !info.isFile()) throw conflict();
    found = file;
  }
  return found;
}

function parseMarker(bytes) {
  let marker;
  try { marker = JSON.parse(bytes.toString('utf8')); } catch { throw conflict(); }
  if (!['Jasoseorab', 'Jasoseol'].includes(marker?.app) || marker.version !== 1 ||
      typeof marker.id !== 'string' || !marker.id.trim()) throw conflict();
  return marker;
}

function metadata(dir) {
  checkCopies(dir);
  const markerFile = singleFile(dir, MARKERS);
  const locks = liveLocks(dir), lockFile = singleFile(dir, locks);
  if (!lockFile && locks !== LOCKS) throw conflict(); // 새 사용 표시가 아직 내려오지 않았다
  const bytes = markerFile && fs.readFileSync(markerFile);
  return { markerFile, lockFile, bytes, marker: bytes && parseMarker(bytes) };
}

// 새 이름을 선점한 다른 기기의 파일을 덮지 않는다. 공간 부족 등으로 쓰다가
// 중단되면 이 호출이 만든 불완전한 파일만 치운다.
function createMetadata(file, contents) {
  const fd = fs.openSync(file, 'wx');
  try {
    fs.writeFileSync(fd, contents);
    fs.fsyncSync(fd);
  } catch (error) {
    const created = fs.fstatSync(fd, { bigint: true });
    const current = fs.lstatSync(file, { bigint: true, throwIfNoEntry: false });
    if (current && current.ino === created.ino && current.dev === created.dev && current.isFile()) {
      const partial = fs.readFileSync(file);
      if (partial.equals(Buffer.from(contents).subarray(0, partial.length))) fs.unlinkSync(file);
    }
    throw error;
  } finally { fs.closeSync(fd); }
}

const markerFile = dir => singleFile(dir, MARKERS) || path.join(dir, MARKER);
const lockFile = dir => metadata(dir).lockFile || path.join(dir, LOCK);
const hash = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const under = (parent, item) => {
  const rel = path.relative(parent, item);
  return !rel || (!path.isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + path.sep));
};
const stat = async file => {
  try { return await fsp.lstat(file); }
  catch (e) { if (e.code === 'ENOENT') return null; throw e; }
};

// 일반 폴더의 projects/는 자소서랍과 무관할 수 있다. 이름이 다른 기존 전용 폴더는
// 앱 식별 파일이나 이 앱의 잠금 파일이 있는 경우에만 직접 선택할 수 있다.
// 옛 이름의 폴더가 이미 있으면 그 폴더를 쓴다. 새 이름으로 하나 더 만들면 글이 둘로 갈라진다.
const isApp = dir => !!present(dir, [...MARKERS, ...LOCKS]);
function targetPath(dir) {
  if ([FOLDER, OLD_FOLDER].includes(path.basename(dir)) || isApp(dir)) return dir;
  const both = [FOLDER, OLD_FOLDER].map(name => path.join(dir, name));
  return both.find(isApp) || both.find(item => fs.existsSync(item)) || both[0];
}
// 같은 위치에 있는 다른 이름의 연동 폴더
function siblingOf(dir) {
  const name = path.basename(dir);
  const other = name === FOLDER ? OLD_FOLDER : name === OLD_FOLDER ? FOLDER : null;
  const sibling = other && path.join(path.dirname(dir), other);
  return sibling && isApp(sibling) ? sibling : null;
}

// 다른 컴퓨터가 폴더 이름을 바꿨는지 확인한다. 쓰던 자리가 비었고, 옆에 같은 식별 번호의 폴더가 온전히 있을 때만 그 폴더다.
// 식별 번호를 적어 두지 않던 1.4.1 이하에서 막 올라온 컴퓨터는 옛 폴더가 통째로 사라진 경우에만 인정한다.
function renamedTo(dir, folderId) {
  const gone = !fs.existsSync(path.join(dir, 'projects'));
  if (!gone && (!folderId || controlFiles(dir).length)) return null;
  const to = siblingOf(dir);
  if (!to || !fs.existsSync(path.join(to, 'projects'))) return null;
  let marker, lockFile;
  try { ({ marker, lockFile } = metadata(to)); }
  catch (e) { if (e.syncConflict) return null; throw e; } // 아직 받는 중일 수 있다. 다음에 다시 본다.
  if (!marker || !lockFile || (folderId ? marker.id !== folderId : path.basename(to) !== FOLDER || fs.existsSync(dir))) return null;
  return { dir: to, folderId: marker.id };
}

async function resolveTarget(selected, protectedDirs) {
  if (typeof selected !== 'string' || !path.isAbsolute(selected) || !(await stat(selected))?.isDirectory()) {
    throw fail('연결할 폴더를 찾을 수 없습니다.');
  }
  const target = targetPath(await fsp.realpath(selected));
  const info = await stat(target);
  if (info && !info.isDirectory()) throw fail('연결 대상이 폴더가 아니거나 바로가기입니다.');
  for (const dir of protectedDirs) {
    const base = (await stat(dir)) ? await fsp.realpath(dir) : path.resolve(dir);
    if (under(base, target) || under(target, base)) throw fail('현재 데이터나 백업 폴더와 겹치지 않는 경로를 선택해 주세요.');
  }
  return target;
}

function json(bytes, file) {
  try { return JSON.parse(bytes.toString('utf8')); }
  catch { throw fail(`${file} 파일을 읽을 수 없어 원본을 유지했습니다.`); }
}

// 폴더를 찾지 못한 경우와 도중에 목록을 읽지 못한 경우를 구분한다.
// 잠금의 갱신 시각은 데이터 변경이 아니므로 미리보기 지문에서는 제외한다.
async function inspect(root, { allowMissing = false, destination = false } = {}) {
  const summary = { projects: 0, questions: 0, chars: 0, materials: 0, specs: 0, files: 0, last: 0, hasData: false };
  const info = await stat(root);
  if (!info && allowMissing) return { root, summary, entries: [], revision: 'missing' };
  if (!info?.isDirectory()) throw fail('데이터 폴더를 확인할 수 없습니다.');
  checkCopies(root);
  const locks = liveLocks(root);
  let marker, hasLock = false;
  const entries = [];
  async function walk(rel) {
    const dir = path.join(root, rel);
    const names = (await fsp.readdir(dir)).sort();
    for (const name of names) {
      const key = rel ? rel + '/' + name : name;
      const file = path.join(dir, name);
      const s = await fsp.lstat(file);
      if (!s.isDirectory() && !s.isFile()) throw fail(`연결된 경로나 특수 파일이 있어 복사를 중단했습니다. ${key}`);
      if (s.isFile() && ignoreDataFile(key)) continue;
      if (!rel && LOCKS.includes(name)) {
        if (!s.isFile()) throw conflict();
        if (!locks.includes(name)) continue;
        if (hasLock) throw conflict();
        hasLock = true;
        continue;
      }
      if (!rel && MARKERS.includes(name)) {
        if (marker || !s.isFile()) throw conflict();
        marker = parseMarker(await fsp.readFile(file));
        continue;
      }
      if (!rel && !(s.isDirectory() ? DIRS : ROOT_FILES).includes(name)) {
        throw fail(`자소서랍에서 관리하지 않는 항목이 있어 중단했습니다. ${name}`);
      }
      if (rel === 'projects' && (!s.isFile() || !/^[A-Za-z0-9_-]{1,64}\.json$/.test(name))) {
        throw fail(`지원서 폴더에 확인할 수 없는 항목이 있습니다. ${name}`);
      }
      if (s.isDirectory()) {
        entries.push({ key, dir: true });
        await walk(key);
        continue;
      }
      const entry = { key, size: s.size, modified: s.mtimeMs };
      if (rel === 'projects' || !rel) {
        const bytes = await fsp.readFile(file);
        entry.digest = hash(bytes);
        const data = json(bytes, key);
        if (rel === 'projects') {
          if (data?.id !== name.slice(0, -5) || !Array.isArray(data.questions) || data.questions.some(q => !q || typeof q.id !== 'string')) {
            throw fail(`지원서 형식을 확인할 수 없습니다. ${name}`);
          }
          summary.projects++;
          summary.questions += data.questions.length;
          summary.chars += data.questions.reduce((n, q) => n + String(q.content || '').length, 0);
          summary.last = Math.max(summary.last, Number(data.updatedAt) || 0);
        } else if (LISTS.includes(name)) {
          if (!Array.isArray(data) || data.some(x => !x || typeof x.id !== 'string')) throw fail(`목록 형식을 확인할 수 없습니다. ${name}`);
          summary[name.slice(0, -5)] = data.length;
        }
      }
      if (key.startsWith('files/')) {
        summary.files++;
        entry.digest = await digestFile(file, s);
      }
      entries.push(entry);
    }
  }
  await walk('');
  const has = name => entries.some(e => e.key === name);
  // 구 버전 폴더는 앱 잠금 또는 실제 지원서와 앱 폴더 구조를 함께 확인한다.
  const legacy = has('projects') && (hasLock || (summary.projects > 0 && has('history') && has('backups')));
  if (destination && !marker && !legacy && (entries.length || hasLock)) {
    throw fail('기존 자소서랍 폴더임을 확인할 수 없습니다. 다른 빈 폴더를 골라 주세요.');
  }
  if (destination && marker && (!has('projects') || !has('files'))) throw fail('지원서 또는 첨부 폴더가 아직 동기화되지 않았습니다.');
  summary.hasData = Boolean(marker || legacy || entries.some(e => !e.dir));
  return { root, summary, marker, entries, revision: hash(JSON.stringify([marker, entries])) };
}

// 큰 파일은 스트리밍하고 같은 프로세스에서 변경되지 않은 파일의 지문만 재사용한다.
const digests = new Map();
const signature = s => [s.dev, s.ino, s.size, s.mtimeMs, s.ctimeMs].join(':');
async function digestFile(file, stat) {
  const key = signature(stat);
  if (digests.get(file)?.key === key) return digests.get(file).digest;
  const h = crypto.createHash('sha256');
  for await (const chunk of fs.createReadStream(file)) h.update(chunk);
  if (signature(await fsp.lstat(file)) !== key) throw fail('읽는 동안 첨부가 변경되었습니다. 다시 시도해 주세요.');
  const digest = h.digest('hex');
  if (digests.size >= 8192) digests.delete(digests.keys().next().value);
  digests.set(file, { key, digest });
  return digest;
}

// 이전 기기도 읽을 수 있도록 경로·크기 지문을 함께 기록한다.
async function attachmentHashes(root) {
  const entries = [];
  async function walk(rel) {
    const names = (await fsp.readdir(path.join(root, rel))).sort();
    for (const name of names) {
      const key = rel + '/' + name;
      const s = await fsp.lstat(path.join(root, key));
      if (s.isDirectory()) await walk(key);
      else if (!s.isFile()) throw fail('첨부 폴더에 특수 파일이 있습니다.');
      else if (!ignoreDataFile(key)) {
        entries.push([key, s.size, await digestFile(path.join(root, key), s)]);
      }
    }
  }
  await walk('files');
  // 1.4.1은 소문자 .tmp를 무시한다. 기존 두 필드는 그 형식을 유지한다.
  const legacy = entries.filter(([key]) => !key.endsWith('.tmp'));
  return {
    filesHash: hash(JSON.stringify(legacy.map(([name, size]) => [name, size]))),
    filesDigest: hash(JSON.stringify(legacy)),
    ...(legacy.length === entries.length ? {} : { allFilesDigest: hash(JSON.stringify(entries)) }),
  };
}

async function attachmentHash(root) {
  const files = await attachmentHashes(root);
  return files.allFilesDigest || files.filesDigest;
}

async function mark(root) {
  if (singleFile(root, MARKERS)) throw conflict();
  const bytes = Buffer.from(JSON.stringify({ app: 'Jasoseorab', version: 1, id: crypto.randomUUID() }));
  createMetadata(path.join(root, MARKER), bytes);
  return bytes;
}

async function verify(source) {
  if ((await inspect(source.root)).revision !== source.revision) throw fail('복사 중 원본이 변경되었습니다. 다시 확인해 주세요.');
}

// 조회한 항목만 비어 있는 새 위치에 복사한다. 열거·복사·검증 실패 시 기존 사본은 손대지 않는다.
async function copySnapshot(source, to, filter = () => true) {
  await fsp.mkdir(to, { recursive: true });
  for (const entry of source.entries) {
    if (!filter(entry)) continue;
    const dest = path.join(to, entry.key);
    if (entry.dir) { await fsp.mkdir(dest, { recursive: true }); continue; }
    const from = path.join(source.root, entry.key);
    const s = await fsp.lstat(from);
    if (!s.isFile() || s.size !== entry.size || s.mtimeMs !== entry.modified) throw fail('복사 중 원본이 변경되었습니다.');
    await fsp.copyFile(from, dest, fs.constants.COPYFILE_EXCL | fs.constants.COPYFILE_FICLONE);
    const copied = await fsp.stat(dest);
    if (copied.size !== entry.size || (entry.digest && await digestFile(dest, copied) !== entry.digest)) {
      throw fail(`파일 사본 검증에 실패했습니다. ${entry.key}`);
    }
    await fsp.utimes(dest, s.atime, s.mtime);
  }
  await verify(source);
}

async function mirror(source, local, checkOwner, { switching = false, commit = () => {} } = {}) {
  const prev = await stat(local);
  if (prev && !prev.isDirectory()) throw fail('로컬 사본 경로를 확인할 수 없습니다.');
  if (!source.entries.some(e => e.key === 'projects') || !source.entries.some(e => e.key === 'files')) {
    throw fail('지원서 또는 첨부 폴더를 확인할 수 없어 기존 사본을 유지했습니다.');
  }
  if (!switching && prev && !source.summary.projects && (await inspect(local)).summary.projects) {
    throw fail('동기화 폴더에 지원서가 없어 기존 사본을 유지했습니다.');
  }
  const stage = await fsp.mkdtemp(local + '.mirror-');
  const old = stage + '-old';
  try {
    await copySnapshot(source, stage);
    checkOwner();
    if (prev) await fsp.rename(local, old);
    let promoted = false;
    try {
      await fsp.rename(stage, local);
      promoted = true;
      checkOwner();
      commit();
    } catch (e) {
      if (promoted) await fsp.rename(local, stage);
      if (prev) await fsp.rename(old, local);
      throw e;
    }
  } finally {
    await fsp.rm(stage, { recursive: true, force: true }).catch(() => {});
  }
  if (prev) await fsp.rm(old, { recursive: true, force: true }).catch(() => {});
}

// 대상의 잠금 파일은 그 자리에 두고, 완성된 항목만 교체한다.
// 이전 폴더에만 있는 이력·날짜별 백업·첨부·휴지통도 보존한다.
async function publish(source, target, checkOwner, commit) {
  const work = await fsp.mkdtemp(target.root + '.swap-');
  const stage = path.join(work, 'next');
  const old = path.join(work, 'old');
  let keep = false;
  try {
    await copySnapshot(source, stage);
    const keys = new Set(source.entries.map(e => e.key));
    await copySnapshot(target, stage, e =>
      !keys.has(e.key) && ['history', 'backups', 'files', 'trash'].includes(e.key.split('/')[0]));
    await fsp.mkdir(old);
    await verify(source);
    const undo = [];
    try {
      for (const name of [...DIRS, ...ROOT_FILES]) {
        checkOwner();
        const live = path.join(target.root, name);
        for (const [a, b] of [[live, path.join(old, name)], [path.join(stage, name), live]]) {
          if (!await stat(a)) continue;
          await fsp.rename(a, b);
          undo.push([b, a]);
        }
      }
      checkOwner();
      if (!target.marker) {
        await mark(target.root);
        undo.push([path.join(target.root, MARKER), path.join(work, MARKER)]);
      }
      checkOwner();
      commit();
    } catch (err) {
      for (const [a, b] of undo.reverse()) {
        try { await fsp.rename(a, b); } catch { keep = true; }
      }
      if (keep) throw fail(`연결을 되돌리던 중 중단했습니다. 이전 자료가 보관된 폴더는 ${work}입니다.`);
      throw err;
    }
  } finally {
    if (!keep) await fsp.rm(work, { recursive: true, force: true }).catch(() => {});
  }
}

module.exports = {
  FOLDER, OLD_FOLDER, siblingOf, renamedTo, renameHeld, LOCK, MARKER, LOCKS, MARKERS, OLD_LOCK, liveLocks, isRetired, retire, lockFile, markerFile, metadata, controlFiles, checkCopies, createMetadata, conflict,
  targetPath, resolveTarget, inspect, attachmentHashes, attachmentHash, mark, copySnapshot, mirror, publish, hash,
};
