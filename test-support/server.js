'use strict';

const { spawn } = require('node:child_process');
const { once } = require('node:events');
const fs = require('node:fs/promises');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');

// 실제 설정과 동기화 폴더를 읽지 않는 테스트 전용 서버.
async function startServer(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'jasoseorab-test-'));
  const dataDir = path.join(root, 'data');
  const probe = net.createServer().listen(0, '127.0.0.1');
  await once(probe, 'listening');
  const { port } = probe.address();
  await new Promise(resolve => probe.close(resolve));
  const url = 'http://127.0.0.1:' + port;
  const child = spawn(process.execPath, ['server.js'], {
    cwd: path.resolve(__dirname, '..'), windowsHide: true,
    env: { ...process.env, PORT: String(port), JASOSEORAB_CONFIG: path.join(root, 'config.json'),
      JASOSEORAB_LOCAL: dataDir, JASOSEORAB_DATA: dataDir, LOCALAPPDATA: root },
  });
  t.after(async () => {
    if (child.exitCode === null && child.signalCode === null) {
      const exit = once(child, 'exit');
      child.kill();
      await exit;
    }
    await fs.rm(root, { recursive: true, force: true, maxRetries: 3 });
  });
  await new Promise((resolve, reject) => {
    let output = '';
    const timer = setTimeout(() => reject(new Error(output || '서버 시작 시간 초과')), 10000);
    const collect = chunk => {
      output += chunk;
      if (output.includes('실행 중 → http://localhost:' + port)) { clearTimeout(timer); resolve(); }
    };
    child.stdout.on('data', collect);
    child.stderr.on('data', collect);
    child.once('error', e => { clearTimeout(timer); reject(e); });
    child.once('exit', () => { clearTimeout(timer); reject(new Error(output)); });
  });
  async function api(method, route, body) {
    const response = await fetch(url + '/api' + route, {
      method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
    const data = await response.json();
    if (!response.ok) throw Object.assign(new Error(data.error), { status: response.status, data });
    return data;
  }
  return { api, dataDir, url };
}
module.exports = { startServer };
