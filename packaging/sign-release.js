'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const { appVersion, releaseNotes } = require('./release-notes');
const { sha256, assetName, manifest } = require('../setup-update');
const key = require('../release-key');

async function signRelease(file, env, publicKey = key) {
  const digest = await sha256(file);
  if (digest !== env.TESTED_SHA256) throw new Error('시험한 설치 파일과 다릅니다.');
  const version = appVersion(), size = fs.statSync(file).size;
  const bytes = manifest('v' + version, size, digest);
  const signature = crypto.sign(null, bytes, env.RELEASE_KEY);
  if (!crypto.verify(null, bytes, publicKey, signature)) throw new Error('서명 키가 앱과 다릅니다.');
  return releaseNotes(version) + '\nSHA-256 · ' + digest + '\n\n<!-- jasoseorab-ed25519:' + signature.toString('base64') + ' -->\n';
}

async function main() {
  process.stdout.write(await signRelease('dist/' + assetName(appVersion()), process.env));
}

module.exports = { signRelease };
if (require.main === module) main().catch(() => {
  console.error('시험한 설치 파일의 해시 또는 릴리스 서명을 확인하지 못했습니다.');
  process.exitCode = 1;
});
