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

function recovery(app, data, tag) {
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
        fs.existsSync(path.join(backup, 'jasoseol-snapshot'))) {
      fs.rmSync(backup, { recursive: true, force: true, maxRetries: 3 });
    }
  }
  function save() {
    if (!fs.existsSync(metadata)) return;
    if (fs.existsSync(marker)) throw new Error('지난 업데이트 복구를 먼저 마쳐 주세요.');
    removeBackup();
    fs.mkdirSync(data, { recursive: true });
    fs.mkdirSync(backup);
    fs.writeFileSync(path.join(backup, 'jasoseol-snapshot'), '');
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
      if ('v' + read(metadata).version !== tag) throw new Error('설치한 버전이 다릅니다.');
      await probe(app, data, tag);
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
  return { save, verify, restore, finish };
}

async function probe(app, data, tag) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jasoseol-verify-'));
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
      env: { ...process.env, PORT: String(port), LOCALAPPDATA: dir, JASOSEOL_DATA: dir,
        JASOSEOL_LOCAL: dir, JASOSEOL_CONFIG: path.join(dir, 'config.json') },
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
      if (ping.app !== 'Jasoseol' || 'v' + ping.version !== tag) throw new Error('실행 버전을 확인하지 못했어요.');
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

module.exports = { recovery };
if (require.main === module) {
  const [, , mode, app, data, tag] = process.argv;
  const store = recovery(app, data, tag);
  Promise.resolve().then(() => mode === 'resume' ? store.restore(true) : store[mode]())
    .catch(e => { console.error(e.message); process.exitCode = 1; });
}
