'use strict';

const { execFile } = require('node:child_process');
const path = require('node:path');
const run = require('node:util').promisify(execFile);

function applyIcon() {
  return run('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File',
    path.join(__dirname, 'window-icon.ps1'), '-Apply'], { windowsHide: true, timeout: 20000 });
}

// 서버가 처음 보는 창이 연결되면 작업표시줄 아이콘을 지정한다. 서버가 다시 켜지면 열려 있던 창도 처음 보는 창이 된다.
function createWindowIcon({ log, apply = applyIcon }) {
  const seen = new Set();
  let queue = Promise.resolve();
  return (id, closed) => {
    if (closed) seen.delete(id);
    if (closed || seen.has(id)) return queue;
    seen.add(id);
    queue = queue.then(apply).catch(e => log('작업표시줄 아이콘 지정 실패', e.message));
    return queue;
  };
}

module.exports = { createWindowIcon };
