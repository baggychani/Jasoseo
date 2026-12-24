'use strict';

// 설치기와 별도의 실행 파일로 검사한다. 원본 데이터에는 쓰지 않고 시험용 사본만 연다.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { setTimeout: sleep } = require('node:timers/promises');
const read = file => JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
const write = (file, value) => {
  fs.writeFileSync(file + '.tmp', JSON.stringify(value));
  fs.renameSync(file + '.tmp', file);
};

// 이름을 바꾸기 전에 쓰던 폴더(Jasoseol)에서 가져올 것. 받아 둔 설치 파일, 복구본, 미리보기는 다시 만들 수 있다.
const SKIP = new Set(['updates', 'rollback', 'thumbs', 'update-failure.json']);
// 옛 폴더에서 복사했지만 새 프로그램이 아직 한 번도 켜지지 않았다는 표시. 새 서버가 켜질 때 지운다(old-name.js).
const ADOPTING = 'moving-from-old-name';

// fs.cpSync는 Windows에서 한글 파일 이름을 만나면 멈추는 Node.js 버전이 있어 직접 복사하고 크기를 확인한다.
function copyTree(from, to) {
  const stat = fs.statSync(from);
  if (stat.isDirectory()) {
    fs.mkdirSync(to, { recursive: true });
    for (const name of fs.readdirSync(from)) copyTree(path.join(from, name), path.join(to, name));
    return;
  }
  fs.copyFileSync(from, to);
  fs.utimesSync(to, stat.atime, stat.mtime);
  if (fs.statSync(to).size !== stat.size) throw new Error('자료를 새 폴더로 모두 옮기지 못했어요.');
}

// staged: 설치하기 전에 확인할 새 프로그램을 풀어 둔 폴더
function recovery(app, data, tag, oldData, staged = app) {
  const adopting = path.join(data, ADOPTING);
  const oldNames = () => oldData && fs.existsSync(oldData) ? fs.readdirSync(oldData).filter(name => !SKIP.has(name)) : [];
  // 옛 폴더는 그대로 두고 복사한다. 설치가 도중에 실패하면 옛 프로그램이 원래 자료로 계속 켜진다.
  function adopt() {
    const names = oldNames();
    const owned = ['config.json', 'data'].some(name => fs.existsSync(path.join(data, name)));
    if (!names.length || (owned && !fs.existsSync(adopting))) return;
    fs.mkdirSync(data, { recursive: true });
    fs.writeFileSync(adopting, '');
    for (const name of names) {
      const to = path.join(data, name);
      fs.rmSync(to, { recursive: true, force: true, maxRetries: 3 });
      copyTree(path.join(oldData, name), to);
    }
  }
  // 새 이름의 폴더로 처음 설치하다 실패한 경우. 복사본만 지우고, 다시 켜질 옛 프로그램에 이유를 남긴다.
  function abandon() {
    if (fs.existsSync(adopting)) {
      for (const name of oldNames()) fs.rmSync(path.join(data, name), { recursive: true, force: true, maxRetries: 3 });
      fs.rmSync(adopting);
    }
    if (oldNames().length) {
      write(path.join(oldData, 'update-failure.json'), { tag, error: '새 버전을 설치하지 못해 쓰던 버전을 그대로 두었어요. 다시 설치할 수 있어요.' });
    }
  }
  const backup = path.join(data, 'rollback');
  const program = path.join(backup, 'program');
  const marker = path.join(backup, 'pending.json');
  const failure = path.join(data, 'update-failure.json');
  const metadata = path.join(app, 'installed.json');
  const supported = name => /^(?:runtime|public|installed\.json|THIRD-PARTY-NOTICES\.txt|[^\\/]+\.(?:js|bat|ps1|vbs))$/i.test(name);
  function copy(from, to) {
    for (const name of fs.readdirSync(from).filter(supported)) {
      fs.cpSync(path.join(from, name), path.join(to, name), { recursive: true, force: true });
    }
  }
  function removeBackup() {
    if (fs.existsSync(backup) && !fs.lstatSync(backup).isSymbolicLink() &&
        fs.existsSync(path.join(backup, 'jasoseorap-snapshot'))) {
      fs.rmSync(backup, { recursive: true, force: true, maxRetries: 3 });
    }
  }
  function save() {
    if (!fs.existsSync(metadata)) return;
    if (fs.existsSync(marker)) throw new Error('지난 업데이트 복구를 먼저 마쳐 주세요.');
    removeBackup();
    fs.mkdirSync(data, { recursive: true });
    fs.mkdirSync(backup);
    fs.writeFileSync(path.join(backup, 'jasoseorap-snapshot'), '');
    fs.mkdirSync(program);
    copy(app, program);
    fs.copyFileSync(__filename, path.join(backup, 'recover.js'));
    write(marker, { tag, app, version: read(metadata).version, installer: process.ppid, stage: 'copy' });
  }
  function restore(resume) {
    if (!fs.existsSync(marker)) return;
    const state = read(marker);
    if (state.app.toLowerCase() !== app.toLowerCase()) throw new Error('복구 경로를 확인해 주세요.');
    if (resume) {
      let running = false;
      try { process.kill(state.installer, 0); running = true; } catch {}
      if (running) throw new Error('설치가 진행 중입니다.');
    }
    const reason = state.error || '프로그램 설치가 중단됐어요.';
    try {
      copy(program, app);
      if (read(metadata).version !== state.version) throw new Error('버전 확인 실패');
      write(failure, { tag: state.tag, error: reason + ' 이전 버전 ' + state.version + '으로 복구했어요. 다시 설치할 수 있어요.' });
      fs.unlinkSync(marker);
    } catch (e) {
      write(failure, { tag: state.tag, error: reason + ' 자동 복구에 실패했어요. 복구본 위치 ' + backup });
      throw e;
    }
  }
  async function verify() {
    const state = fs.existsSync(marker) ? read(marker) : null;
    if (state) write(marker, { ...state, stage: 'verify' });
    try {
      if ('v' + read(path.join(staged, 'installed.json')).version !== tag) throw new Error('설치한 버전이 다릅니다.');
      await probe(staged, data, tag);
    } catch (e) {
      if (state) write(marker, { ...state, error: e.message });
      throw e;
    }
  }
  function finish() {
    if (!fs.existsSync(marker)) return;
    fs.unlinkSync(marker);
    fs.rmSync(failure, { force: true });
    removeBackup();
  }
  return { save, adopt, verify, restore, finish, abandon };
}

async function probe(app, data, tag) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jasoseorap-verify-'));
  let child;
  try {
    const source = path.join(data, 'data', 'projects');
    const projects = path.join(dir, 'projects');
    fs.mkdirSync(projects);
    if (fs.existsSync(source)) {
      for (const file of fs.readdirSync(source).filter(f => f.endsWith('.json'))) {
        fs.copyFileSync(path.join(source, file), path.join(projects, file));
      }
    }
    const test = net.createServer().listen(0, '127.0.0.1');
    await once(test, 'listening');
    const port = test.address().port;
    await new Promise(resolve => test.close(resolve));
    child = spawn(path.join(app, 'runtime', 'node.exe'), [path.join(app, 'server.js')], {
      cwd: app, windowsHide: true, stdio: 'ignore',
      env: { ...process.env, PORT: String(port), LOCALAPPDATA: dir, JASOSEORAP_DATA: dir,
        JASOSEORAP_LOCAL: dir, JASOSEORAP_CONFIG: path.join(dir, 'config.json') },
    });
    let failed = false;
    child.on('error', () => { failed = true; });
    const get = async route => {
      const response = await fetch('http://127.0.0.1:' + port + route, { signal: AbortSignal.timeout(5000) });
      if (!response.ok) throw new Error('지원서를 열지 못했어요.');
      return response.json();
    };
    const end = Date.now() + 20000;
    do {
      if (failed || child.exitCode !== null) break;
      await sleep(200);
      const ping = await get('/api/ping').catch(() => null);
      if (!ping) continue;
      if (ping.app !== 'Jasoseorap' || 'v' + ping.version !== tag) throw new Error('실행 버전을 확인하지 못했어요.');
      const list = await get('/api/projects');
      if (!Array.isArray(list) || (await get('/api/info')).broken?.length) throw new Error('지원서 사본을 읽지 못했어요.');
      if ((await get('/changes.json'))[0]?.version !== ping.version) throw new Error('업데이트 안내 버전이 다릅니다.');
      return;
    } while (Date.now() < end);
    throw new Error('새 버전이 정상적으로 시작되지 않았어요.');
  } finally {
    if (child?.pid && child.exitCode === null) {
      const exited = once(child, 'exit');
      child.kill();
      await exited;
    }
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
  }
}

module.exports = { recovery, ADOPTING };
if (require.main === module) {
  const [, , mode, app, data, tag, oldData, staged] = process.argv;
  const store = recovery(app, data, tag, oldData, staged);
  Promise.resolve().then(() => mode === 'resume' ? store.restore(true) : store[mode]())
    .catch(e => { console.error(e.message); process.exitCode = 1; });
}
