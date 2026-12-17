'use strict';

const { execFile } = require('node:child_process');
const path = require('node:path');
const run = require('node:util').promisify(execFile);
const { httpError } = require('./data-files');

// 경로는 PowerShell 명령에 삽입하지 않고 -File의 인수로 전달한다.
async function folderWindow(mode, target) {
  const args = ['-NoProfile', '-STA', '-ExecutionPolicy', 'Bypass', '-File',
    path.join(__dirname, 'folder-window.ps1'), '-Mode', mode];
  if (target) args.push('-Target', target);
  try {
    const { stdout } = await run('powershell.exe', args, {
      windowsHide: true, timeout: mode === 'pick' ? 0 : 12000,
    });
    return stdout.trimEnd();
  } catch {
    throw httpError(500, mode === 'pick' ? '폴더 선택 창을 열지 못했습니다.' : '탐색기에서 폴더를 열지 못했습니다.');
  }
}

async function pickFolder() {
  return { path: (await folderWindow('pick')) || null };
}

function openFolder(target, reveal = false) {
  return folderWindow(reveal ? 'reveal' : 'open', target);
}

module.exports = { pickFolder, openFolder };
