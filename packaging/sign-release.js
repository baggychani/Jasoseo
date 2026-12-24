'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const { appVersion, releaseNotes } = require('./release-notes');
const { sha256, assetName, manifest } = require('../setup-update');
const key = require('../release-key');

// 1.4.0까지의 설치본은 이 이름과 이 이름으로 만든 서명만 찾는다. 두 PC가 모두 새 이름의 버전으로 올라오면
// release.yml의 옛 이름 사본과 함께 지운다.
const LEGACY_ASSET = 'Jasoseol-Setup.exe';

async function sign(file) {
  const digest = await sha256(file);
  if (digest !== process.env.TESTED_SHA256) throw new Error('시험한 설치 파일과 다릅니다.');
  const signed = name => {
    const bytes = manifest('v' + appVersion(), fs.statSync(file).size, digest, name);
    const signature = crypto.sign(null, bytes, process.env.RELEASE_KEY);
    if (!crypto.verify(null, bytes, key, signature)) throw new Error('서명 키가 앱과 다릅니다.');
    return signature.toString('base64');
  };
  process.stdout.write(releaseNotes() + '\nSHA-256 · ' + digest +
    '\n\n<!-- jasoseorab-ed25519:' + signed() + ' -->\n<!-- jasoseol-ed25519:' + signed(LEGACY_ASSET) + ' -->\n');
}

sign('dist/' + assetName(appVersion())).catch(() => {
  console.error('시험한 설치 파일의 해시 또는 릴리스 서명을 확인하지 못했습니다.');
  process.exitCode = 1;
});
