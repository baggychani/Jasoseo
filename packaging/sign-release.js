'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const { appVersion, releaseNotes } = require('./release-notes');
const { sha256, manifest } = require('../setup-update');
const key = require('../release-key');

async function sign(file) {
  const digest = await sha256(file);
  if (digest !== process.env.TESTED_SHA256) throw new Error('시험한 설치 파일과 다릅니다.');
  const bytes = manifest('v' + appVersion(), fs.statSync(file).size, digest);
  const signature = crypto.sign(null, bytes, process.env.JASOSEOL_RELEASE_KEY);
  if (!crypto.verify(null, bytes, key, signature)) throw new Error('서명 키가 앱과 다릅니다.');
  process.stdout.write(releaseNotes() + '\nSHA-256 · ' + digest +
    '\n\n<!-- jasoseol-ed25519:' + signature.toString('base64') + ' -->\n');
}

sign('dist/Jasoseol-Setup.exe').catch(() => {
  console.error('시험한 설치 파일의 해시 또는 릴리스 서명을 확인하지 못했습니다.');
  process.exitCode = 1;
});
