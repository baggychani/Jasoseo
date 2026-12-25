'use strict';

const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const run = promisify(execFile);
const { API, REMOTES, isRemote } = require('./repository');
const HOUR = 60 * 60 * 1000;
// GitHub은 로그인 없이 한 시간에 60번까지만 받는다. 창을 자주 열어도 이 간격 안에서는 다시 묻지 않는다.
const CHECK_GAP = 3 * 60 * 1000;

async function latestTag(request = fetch) {
  const response = await request(API + 'latest', {
    headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'Jasoseorab-updater' },
    redirect: 'error', signal: AbortSignal.timeout(12000),
  });
  if (response.status === 404) return null; // 아직 정식 릴리스가 없음
  if (!response.ok) throw new Error('GitHub HTTP ' + response.status);
  const release = await response.json();
  if (release.draft !== false || release.prerelease !== false) return null;
  return release.tag_name;
}

function releaseStore(cwd) {
  async function git(...args) {
    const { stdout } = await run('git', ['-c', 'credential.interactive=false', ...args], {
      cwd, windowsHide: true, timeout: 90000,
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never' },
    });
    return stdout.trimEnd();
  }

  async function cleanHead() {
    if (await git('rev-parse', '--show-prefix') ||
        await git('branch', '--show-current') !== 'main' ||
        !isRemote(await git('config', '--get', 'remote.origin.url'))) {
      throw new Error('공식 저장소의 main 설치본에서만 업데이트합니다.');
    }
    if (await git('status', '--porcelain', '--untracked-files=normal')) {
      throw new Error('로컬 변경이 있어 업데이트를 보류합니다.');
    }
    return git('rev-parse', 'HEAD');
  }

  async function prepare(tag) {
    if (typeof tag !== 'string' || !tag || tag.length > 255 || /[:*\0]/.test(tag)) {
      throw new Error('릴리스 태그 형식 오류');
    }
    const base = await cleanHead();
    const ref = 'refs/tags/' + tag;
    await git('check-ref-format', ref);
    // 사용자가 관리하는 태그, FETCH_HEAD, 작업 폴더를 바꾸지 않고 커밋만 받는다.
    const target = 'refs/jasoseorab/latest';
    // 저장소 이름을 바꾸기 전에는 새 이름이 없고, 바꾼 뒤에는 옛 이름을 믿을 수 없다. 새 이름부터 차례로 받는다.
    for (const [i, remote] of REMOTES.entries()) {
      try {
        await git('fetch', '--no-tags', '--no-write-fetch-head', '--no-recurse-submodules', remote, '+' + ref + ':' + target);
        break;
      } catch (e) { if (i === REMOTES.length - 1) throw e; }
    }
    const commit = await git('rev-parse', '--verify', target + '^{commit}');
    if (base === commit) return null;
    const ancestor = await git('merge-base', base, commit);
    if (ancestor === commit) return null;
    if (ancestor !== base) throw new Error('현재 작업과 릴리스의 이력이 갈라져 업데이트를 보류합니다.');
    const files = (await git('ls-tree', '-r', '--name-only', '-z', commit)).split('\0');
    if (!['server.js', 'auto-update.js', 'keep-alive.ps1', 'public/index.html'].every(f => files.includes(f)) ||
        files.some(f => /^(?:data(?:[-.][^/]*)?\/|logs\/|(?:config|chatgpt)\.json|.*\.lnk$)/i.test(f))) {
      throw new Error('릴리스 파일 구성이 올바르지 않습니다.');
    }
    return { tag, base, commit };
  }

  async function apply({ base, commit }) {
    if (await cleanHead() !== base) throw new Error('준비 후 설치본이 변경됐습니다.');
    await git('-c', 'merge.autoStash=false', 'merge', '--ff-only', '--no-overwrite-ignore', commit);
  }
  return { prepare, apply };
}

// 기기 연동 잠금과 독립적으로 창마다 사용 여부를 확인한다. 강제 종료된 창은 3분 뒤 만료된다.
function createUpdater({ store, log, restart, latest = latestTag, now = Date.now, failure = null }) {
  const windows = new Map();
  const ready = new Map();
  const started = now();
  let lastTick = now(), lastRequest = now(), lastCheck = -Infinity, pending = null, busy = false, openedOnce = false;
  function activity() { lastRequest = now(); }
  function presence(id, closed, ticket = '') {
    const opened = !closed && !windows.has(id);
    if (opened) openedOnce = true;
    if (closed) { windows.delete(id); ready.delete(id); }
    else {
      windows.set(id, now());
      if (ticket) ready.set(id, { ticket, time: now() });
    }
    activity();
    if (opened && !pending && now() - lastCheck >= CHECK_GAP) check();
    return { pending: pending?.tag || null, checking: busy, failed: failedNow(),
      ...(pending?.summary ? { summary: pending.summary } : {}) };
  }
  // 방금 설치하지 못한 이유. 다시 받는 중에도 알리고, 더 새로운 버전이 나오면 지운다.
  const failedNow = () => (failure && (!pending || pending.tag === failure.tag) ? failure.error : null);
  async function check() {
    if (busy) return;
    busy = true;
    lastCheck = now();
    try {
      const tag = await latest();
      pending = tag ? await store.prepare(tag) : null;
      if (failure?.transient) failure = null;
      if (pending) log('업데이트 준비 완료', tag);
    } catch (e) {
      if (!failure || failure.transient) failure = { tag: pending?.tag, error: e.message, transient: true };
      log('업데이트 확인 보류', e.message);
    } finally { busy = false; }
  }
  function expire() {
    for (const [id, seen] of windows) if (now() - seen >= 180000) { windows.delete(id); ready.delete(id); }
  }
  // 화면에서 "지금 업데이트"를 눌렀을 때. 다른 창에는 저장하지 않은 글이 있을 수 있어 닫힌 뒤에만 시작한다.
  function apply(id, ticket, tag) {
    expire();
    if (busy || !pending) return '업데이트를 준비하는 중이에요. 잠시 뒤 다시 눌러 주세요.';
    if (tag && tag !== pending.tag) return '업데이트 버전이 바뀌었습니다. 다시 확인해 주세요.';
    if ([...windows.keys()].some(other => other !== id && (!ticket || ready.get(other)?.ticket !== ticket ||
        now() - ready.get(other).time > 15000))) return '다른 자소서랍 창의 저장을 기다리고 있어요.';
    busy = true;
    restart(pending);
    return null;
  }
  function tick() {
    // 절전에서 막 깨어나면 열려 있는 창도 오래 소식이 없던 것처럼 보인다. 창이 다시 알릴 때까지 기다린다.
    const slept = now() - lastTick >= 60000;
    lastTick = now();
    if (slept) for (const id of windows.keys()) windows.set(id, now());
    expire();
    if (!openedOnce || busy || !pending || windows.size || now() - lastRequest < 10000) return;
    // 실패한 버전을 창을 닫을 때마다 되풀이해 설치하지 않는다.
    if (failedNow()) return;
    busy = true;
    restart(pending);
  }
  function start(delayFirstCheck) {
    if (delayFirstCheck) lastCheck = started;
    const due = () => { if (now() - lastCheck >= HOUR) check(); };
    setTimeout(due, 3000).unref();
    setInterval(due, 1000).unref();
    setInterval(tick, 2000).unref();
  }
  return { activity, presence, check, apply, tick, start };
}

module.exports = { latestTag, releaseStore, createUpdater };
