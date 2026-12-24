// 창을 복제하면 sessionStorage도 복사되므로 문서가 시작될 때마다 새 소유자를 쓴다.
// 자동 저장·충돌 처리는 자기 키만 정리하고 복구 후보는 선택 시에만 개별 처리한다.
(function () {
  'use strict';
  const LOCK = 'jasoseorab-draft:';
  const OLD_LOCK = 'jasoseol-draft:'; // 이름을 바꾸기 전 버전에서 열어 둔 창
  const HISTORY = 'history-pending:';
  const OLD_LIST = 'list-draft:'; // 폴더를 기록하지 않던 버전. 자동 복구하지 않는다.
  const LIST = 'list-draft-v2:'; // 옛 버전이 새 임시본을 다른 폴더에 자동 저장하지 않도록 별도 키를 쓴다.

  function create({ storage, owner, locks, listFolder = () => '' }) {
    const key = id => 'draft:' + id + ':' + owner;
    const listKey = kind => LIST + kind + ':' + owner + ':' + encodeURIComponent(listFolder());
    // 다른 창이 실제로 열려 있을 때만 잠긴다. 비정상 종료 시에도 브라우저가 해제한다.
    if (locks?.request) locks.request(LOCK + owner, () => new Promise(() => {})).catch(() => {});
    function write(name, value) {
      try { storage().setItem(name, JSON.stringify(value)); return true; }
      catch { return false; }
    }
    function clear(name) {
      try { storage().removeItem(name); } catch { /* 저장소 접근이 차단된 경우 */ }
    }
    function unchanged(entry) {
      try { return storage().getItem(entry.key) === entry.raw; } catch { return false; }
    }
    function remove(entry) {
      if (!unchanged(entry)) return false;
      clear(entry.key);
      return true;
    }
    async function scan() {
      const drafts = [], history = [], lists = [], names = [];
      try {
        const db = storage();
        for (let i = 0; i < db.length; i++) {
          const name = db.key(i);
          if (name?.startsWith('draft:') || name?.startsWith(HISTORY) || name?.startsWith(LIST) || name?.startsWith(OLD_LIST)) names.push(name);
        }
      } catch { return { drafts, history, lists }; }
      let active;
      try { if (locks?.query) active = new Set((await locks.query()).held.map(lock => lock.name)); }
      catch { /* 열린 창을 확인할 수 없으면 목록을 자동으로 저장하지 않는다. */ }
      for (const name of names) {
        try {
          const parts = name.split(':');
          const writer = parts[2];
          if (writer === owner || active?.has(LOCK + writer) || active?.has(OLD_LOCK + writer)) continue;
          if (name.startsWith(LIST) && (!listFolder() || parts.length !== 4 || parts[3] !== encodeURIComponent(listFolder()))) continue;
          const raw = storage().getItem(name);
          const value = JSON.parse(raw);
          if (name.startsWith(LIST) || name.startsWith(OLD_LIST)) {
            if (writer && value?.kind === parts[1] && ['materials', 'specs'].includes(value.kind) &&
                typeof value.base === 'string' && Array.isArray(value.list) && value.list.every(x => typeof x?.id === 'string')) {
              lists.push({ key: name, raw, value, legacy: name.startsWith(OLD_LIST), verified: !!active });
            }
          } else if (name.startsWith(HISTORY)) {
            if (writer && value?.id === parts[1] && typeof value.content === 'string') history.push({ key: name, raw, value });
          } else if (value?.project?.id === parts[1] && Array.isArray(value.project.questions) &&
              (!value.pastes || Array.isArray(value.pastes))) {
            // draft:<id>는 구버전이 남긴 임시본이다.
            drafts.push({ key: name, raw, value });
          }
        } catch { /* 손상된 한 건 때문에 나머지 복구 후보를 가리지 않는다. */ }
      }
      drafts.sort((a, b) => (b.value.t || 0) - (a.value.t || 0));
      history.sort((a, b) => a.value.t - b.value.t);
      lists.sort((a, b) => (b.value.t || 0) - (a.value.t || 0));
      return { drafts, history, lists };
    }
    return {
      scan, unchanged, remove,
      save: value => write(key(value.project.id), value),
      clear: id => clear(key(id)),
      queue: record => write(HISTORY + record.id + ':' + owner, record),
      acknowledge: record => clear(HISTORY + record.id + ':' + owner),
      saveList: value => !!listFolder() && write(listKey(value.kind), value),
      clearList: kind => clear(listKey(kind)),
    };
  }

  if (typeof module === 'object' && module.exports) module.exports = { create };
  else globalThis.JasoDrafts = { create };
})();
