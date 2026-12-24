'use strict';

// 1.4.0 이하에서 직접 설치할 때만 이전 프로그램과 자료 폴더를 찾아 정리한다.
const fs = require('node:fs');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { ADOPTING } = require('./update-recovery');
const OLD = 'Jasoseol';
const previousFolder = current => path.join(path.dirname(current), OLD);

// 새 프로그램이 켜졌으므로 이제부터 새 폴더가 원본이다. 이 표시가 남아 있으면 다음 설치 때 옛 자료로 다시 채운다.
function claimData(data) {
  fs.rmSync(path.join(data, ADOPTING), { force: true });
}

// 작업표시줄에 고정한 아이콘은 옛 프로그램 폴더를 가리킨다. 폴더를 지우기 전에 새 위치로 고친다.
function movePins(app) {
  return promisify(execFile)('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File',
    path.join(app, 'window-icon.ps1'), '-MovePins', previousFolder(app)], { windowsHide: true, timeout: 20000 });
}

function moveOld(app, data) {
  // 설치 파일이나 옛 프로그램이 아직 쓰는 중이면 이름을 바꾸지 못하고 오류가 난다. 그때는 다시 시도한다.
  const program = previousFolder(app), trash = path.join(data, 'old-program');
  if (fs.existsSync(path.join(program, 'installed.json')) && fs.existsSync(path.join(program, 'server.js'))) {
    fs.rmSync(trash, { recursive: true, force: true, maxRetries: 3 });
    fs.renameSync(program, trash);
  }
  fs.rmSync(trash, { recursive: true, force: true, maxRetries: 3 });

  // 옛 자료는 지우지 않고 백업 폴더로 옮긴다. 로그인 정보와 다시 만들 수 있는 파일만 지운다.
  const old = previousFolder(data);
  if (!fs.lstatSync(old, { throwIfNoEntry: false })?.isDirectory()) return;
  // 이름만 같은 다른 폴더는 옮기지 않는다. 이어받은 설정에서 같은 기기인지 확인한다.
  const machine = dir => {
    try { return JSON.parse(fs.readFileSync(path.join(dir, 'config.json'), 'utf8').replace(/^\uFEFF/, '')).machineId; }
    catch { return null; }
  };
  const id = machine(old);
  if (!id || id !== machine(data)) return;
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
  const left = [previousFolder(app), previousFolder(data), path.join(data, 'old-program')];
  if (!left.some(dir => fs.existsSync(dir))) return;
  try { await pins(app); }
  catch (e) { log('작업표시줄에 고정한 아이콘을 옮기지 못해 옛 폴더를 그대로 두었습니다', e.message); return; }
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

module.exports = { claimData, cleanOldName, previousFolder };
