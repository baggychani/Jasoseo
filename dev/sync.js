'use strict';

// 개발판을 새로 켤 때만 main을 확인한다. 페이지를 새로고침할 때는 로컬 상태만 읽는다.
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const ROOT = path.resolve(__dirname, '..');
const MAIN = 'refs/remotes/origin/main';
const remote = /^https:\/\/github\.com\/baggychani\/Jasoseo(?:\.git)?\/?$/i;

function repository(cwd) {
  const git = (...args) => execFileSync('git', ['--no-optional-locks', '-c', 'credential.interactive=false', ...args], {
    cwd, encoding: 'utf8', windowsHide: true, stdio: 'pipe',
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never' },
    timeout: args[0] === 'fetch' ? 5000 : undefined,
  }).trimEnd();

  function snapshot() {
    const lines = git('status', '--porcelain=v2', '--branch', '--untracked-files=normal').split('\n');
    return {
      branch: lines.find(s => s.startsWith('# branch.head '))?.slice(14),
      head: lines.find(s => s.startsWith('# branch.oid '))?.slice(13),
      dirty: lines.some(s => !s.startsWith('# ')),
    };
  }

  function sync() {
    try {
      if (git('rev-parse', '--show-prefix') || !remote.test(git('config', '--get', 'remote.origin.url'))) return 'local';
      const before = snapshot();
      git('fetch', '--no-tags', '--no-write-fetch-head', '--no-recurse-submodules',
        'origin', 'refs/heads/main:' + MAIN);
      const target = git('rev-parse', '--verify', MAIN);
      // 내려받는 사이 작업을 시작했거나 브랜치를 바꿨을 수도 있다.
      if (before.branch !== 'main' || before.dirty || before.head === target) return 'checked';
      const dir = git('rev-parse', '--absolute-git-dir');
      if (['MERGE_HEAD', 'CHERRY_PICK_HEAD', 'REVERT_HEAD', 'rebase-merge', 'rebase-apply', 'sequencer', 'BISECT_START']
        .some(name => fs.existsSync(path.join(dir, name)))) return 'blocked';
      if (git('merge-base', before.head, target) !== before.head) return 'checked';
      const files = git('ls-tree', '-r', '--name-only', '-z', target).split('\0');
      if (!['dev/launch.ps1', 'dev/server.js', 'server.js', 'public/index.html'].every(name => files.includes(name)) ||
          files.some(name => /^(?:data(?:[-.][^/]*)?\/|logs\/|(?:config|chatgpt)\.json|.*\.lnk$)/i.test(name))) return 'blocked';
      const now = snapshot();
      if (now.dirty || now.branch !== 'main' || now.head !== before.head) return 'blocked';
      try {
        git('-c', 'merge.autoStash=false', 'merge', '--ff-only', '--no-overwrite-ignore', target);
        return 'checked';
      } catch { return 'blocked'; }
    } catch { return 'offline'; }
  }

  function describe(result) {
    try {
      const { branch, dirty } = snapshot();
      const labels = [];
      if (branch !== 'main') labels.push('다른 브랜치');
      if (dirty) labels.push('로컬 수정 있음');
      if (result === 'checked' || result === 'blocked') {
        const [ahead, behind] = git('rev-list', '--left-right', '--count', 'HEAD...' + MAIN).split(/\s+/).map(Number);
        if (ahead) labels.push(`로컬 커밋 ${ahead}건`);
        if (behind) labels.push(`원격 변경 ${behind}건`);
        if (result === 'blocked') labels.push('동기화 보류');
      } else {
        labels.push(result === 'offline' ? '원격 확인 실패' : '원격 미확인');
      }
      return labels.join(' · ') || 'main 최신';
    } catch { return 'Git 상태 확인 불가'; }
  }

  return { sync, describe };
}

if (require.main === module) process.stdout.write(repository(ROOT).sync());
module.exports = { repository };
