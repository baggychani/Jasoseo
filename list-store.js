'use strict';

const fsp = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const { writeJSONAtomic, replaceFile, newId, stamp, createDailyBackup, httpError } = require('./data-files');

const listHash = bytes => crypto.createHash('sha1').update(bytes).digest('hex').slice(0, 16);
const validList = list => Array.isArray(list) && list.every(x => x && typeof x.id === 'string');

function createListStore({ root, dirs, daily = createDailyBackup(dirs, console.warn) }) {
  // ---------- 목록 데이터: 소재 창고 · 자격·스펙 ----------
  // 둘 다 파일 하나에 배열로 저장. 버전 = 파일 내용 해시(컴퓨터 시계와 무관)로 충돌 검사.
  // 지운 항목: trash/<이름>-deleted.jsonl 한 줄씩 { t, <item>: 항목 }
  const LISTS = {
    materials: { file: path.join(root, 'materials.json'), item: 'material', what: '소재 목록' },
    specs: { file: path.join(root, 'specs.json'), item: 'spec', what: '자격·스펙 목록' },
  };
  function listDef(k) {
    const d = LISTS[k];
    if (!d) throw httpError(400, '잘못된 목록');
    return d;
  }

  const TRASH_LIST = (k) => path.join(dirs.trash, `${k}-deleted.jsonl`);
  const trashKey = (k, x) => `${x.t}-${x[LISTS[k].item].id}`;

  // 목록과 버전은 반드시 같은 읽기에서 얻는다. 파일이 아예 없는 경우만 최초 상태다.
  async function readListState(k) {
    const def = listDef(k);
    let bytes;
    try { bytes = await fsp.readFile(def.file); }
    catch (e) {
      if (e.code === 'ENOENT') return { list: [], version: '' };
      throw e;
    }
    const list = JSON.parse(bytes.toString('utf8'));
    if (!validList(list)) throw httpError(409, `${def.what} 파일 형식이 올바르지 않아 저장을 중단했습니다.`);
    return { list, version: listHash(bytes) };
  }
  const readList = async k => (await readListState(k)).list;

  // 기존 목록의 갱신에는 버전이 필요하다. 구버전 배열은 최초 등록에만 허용한다.
  async function saveList(k, body, opts = {}) {
    const def = listDef(k);
    const list = Array.isArray(body) ? body : body?.list;
    if (!validList(list)) throw httpError(400, `${def.what} 형식 오류`);
    const { list: prev, version: cur } = await readListState(k);
    const base = typeof body.base === 'string' ? body.base : '';
    if (base !== cur) {
      // 어느 쪽을 고르든 잃지 않게, 진 쪽 목록을 trash에 통째로 보관
      const overwrite = opts.force && typeof body.base === 'string';
      const keep = overwrite ? { name: 'overwritten', data: prev } : { name: 'conflict', data: list };
      await writeJSONAtomic(path.join(dirs.trash, `${k}-${keep.name}-${stamp()}-${newId()}.json`), keep.data);
      if (!overwrite) {
        const e = httpError(409, `다른 곳에서 먼저 수정된 ${def.what}입니다`);
        e.data = { conflict: true, server: prev, version: cur };
        throw e;
      }
    }
    const removed = prev.filter((m) => !list.some((x) => x.id === m.id));
    if (removed.length) {
      const line = removed.map((m) => JSON.stringify({ t: Date.now(), [def.item]: m })).join('\n') + '\n';
      await fsp.mkdir(dirs.trash, { recursive: true });
      await fsp.appendFile(TRASH_LIST(k), line, 'utf8');
    }
    const written = await writeJSONAtomic(def.file, list);
    await daily.save(def.file, `${k}.json`, list);
    return { ok: true, version: listHash(written) };
  }

  async function readTrashList(k) {
    const item = listDef(k).item;
    let raw = '';
    try { raw = await fsp.readFile(TRASH_LIST(k), 'utf8'); } catch (e) { if (e.code !== 'ENOENT') throw e; }
    const out = [];
    for (const line of raw.split('\n')) {
      if (!line.trim()) continue;
      try { const x = JSON.parse(line); if (x?.[item]?.id) out.push(x); } catch { /* 깨진 줄은 건너뜀 */ }
    }
    return out;
  }

  async function writeTrashList(k, list) {
    const tmp = `${TRASH_LIST(k)}.${newId()}.tmp`;
    await fsp.writeFile(tmp, list.map((x) => JSON.stringify(x)).join('\n') + (list.length ? '\n' : ''), 'utf8');
    try { await replaceFile(tmp, TRASH_LIST(k)); }
    catch (e) { await fsp.rm(tmp, { force: true }).catch(() => {}); throw e; }
  }

  return { readList, readListState, saveList, readTrashList, writeTrashList, trashKey };
}

module.exports = { createListStore };
