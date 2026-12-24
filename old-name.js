'use strict';

// 1.4.0까지 쓰던 이름(Jasoseol)의 폴더를 정리한다. 글과 설정은 설치할 때 이미 새 폴더로 복사했다(update-recovery.js).
// 새 이름으로 두 PC가 모두 올라온 뒤에는 이 파일과 update-recovery.js의 adopt를 함께 지워도 된다.
const fs = require('node:fs');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { ADOPTING } = require('./update-recovery');
const OLD = 'Jasoseol';

// 새 프로그램이 켜졌으므로 이제부터 새 폴더가 원본이다. 이 표시가 남아 있으면 다음 설치 때 옛 자료로 다시 채운다.
function claimData(data) {
  fs.rmSync(path.join(data, ADOPTING), { force: true });
}

// 작업표시줄에 고정한 아이콘은 옛 프로그램 폴더를 가리킨다. 폴더를 지우기 전에 새 위치로 고친다.
function movePins(app) {
  return promisify(execFile)('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File',
    path.join(app, 'window-icon.ps1'), '-MovePins', path.join(path.dirname(app), OLD)], { windowsHide: true, timeout: 20000 });
}

function moveOld(app, data) {
  // 설치 파일이나 옛 프로그램이 아직 쓰는 중이면 이름을 바꾸지 못하고 오류가 난다. 그때는 다시 시도한다.
  const program = path.join(path.dirname(app), OLD), trash = path.join(data, 'old-program');
  if (fs.existsSync(path.join(program, 'installed.json')) && fs.existsSync(path.join(program, 'server.js'))) {
    fs.rmSync(trash, { recursive: true, force: true, maxRetries: 3 });
    fs.renameSync(program, trash);
  }
  fs.rmSync(trash, { recursive: true, force: true, maxRetries: 3 });

  // 옛 자료는 지우지 않고 백업 폴더로 옮긴다. 로그인 정보와 다시 만들 수 있는 파일만 지운다.
  const old = path.join(path.dirname(data), OLD);
  if (!fs.existsSync(old)) return;
  const backups = path.join(data, 'data-backups');
  fs.mkdirSync(backups, { recursive: true });
  const kept = path.join(backups, 'before-rename-' + new Date().toISOString().replace(/[:.]/g, '-'));
  fs.renameSync(old, kept);
  for (const name of ['updates', 'rollback', 'thumbs', 'chatgpt.json', 'update-failure.json']) {
    fs.rmSync(path.join(kept, name), { recursive: true, force: true, maxRetries: 3 });
  }
  if (!fs.readdirSync(kept).length) fs.rmdirSync(kept);
}

async function cleanOldName({ app, data, log, pins = movePins, wait = 10000, tries = 30 }) {
  const left = [path.join(path.dirname(app), OLD), path.join(path.dirname(data), OLD), path.join(data, 'old-program')];
  if (!left.some(dir => fs.existsSync(dir))) return;
  try { await pins(app); }
  catch (e) { log('작업표시줄에 고정한 아이콘을 옮기지 못했습니다', e.message); }
  for (let i = 1; ; i++) {
    try {
      moveOld(app, data);
      log('옛 이름의 폴더를 정리했습니다.');
      return;
    } catch (e) {
      if (i >= tries) { log('옛 이름의 폴더 정리를 다음 실행으로 미룹니다', e.message); return; }
    }
    await new Promise(resolve => setTimeout(resolve, wait).unref());
  }
}

module.exports = { claimData, cleanOldName };
